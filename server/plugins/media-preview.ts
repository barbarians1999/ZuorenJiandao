import type { Plugin } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, extname, join } from 'node:path';
import { isSafeUploadName, resolveUploadFile, serveDiskFile, uploadDir, uploadReadDirs } from '../media-dir.ts';
import { derivativeQueue, type DerivativePriority, type DerivativeWork } from '../derivative-queue.ts';
import { handlePreviewProxy, handlePreviewProxyFile, PREVIEW_PROXY_KIND, previewProxyKindFor } from '../preview-proxy.ts';
import {
  getPreviewProxyMaxBytes,
  getPreviewProxyResolution,
  getPreviewProxyTtlDays,
  getTimelineAssetCacheMaxBytes,
  normalizePreviewProxyResolution,
  type PreviewProxyResolution,
} from '../preview-proxy-config.ts';
import { PreviewProxyManager, type PreviewSourceHit } from '../preview-proxy-manager.ts';
import { capturePreviewGenerationEpoch, invalidatePreviewGenerations, isPreviewGenerationCurrent } from '../preview-cache-epoch.ts';
import { editorCredentialAuthorized } from '../editor-auth.ts';
import {
  PEAKS_PER_SECOND, probe, computePeaks, buildFilmstrip, buildFilmstripSegment,
  buildFrame, filmstripSpec, resolveActualPeaksPerSecond, type FilmstripSegmentSpec,
} from './media-preview-transforms.ts';

const PREVIEW_TRANSFORM_VERSION = 'preview-v3';
const PREVIEW_GC_INTERVAL_MS = 5 * 60_000;
const PREVIEW_GC_AFTER_WRITE_MS = 30_000;
const TOUCH_ATIME_THROTTLE_MS = 60 * 60_000;
const DAY_MS = 86_400_000;
const activePreviewPaths = new Map<string, number>();
const recentPreviewPaths = new Map<string, number>();
const activeTmpPaths = new Set<string>();
const activeProjectPrefixes = new Set<string>();
const lastTouchedAt = new Map<string, number>();
let previewCleanupTimer: ReturnType<typeof setTimeout> | undefined;
let previewCleanupRunning = false;

function retainPreviewPath(path: string): () => void {
  activePreviewPaths.set(path, (activePreviewPaths.get(path) ?? 0) + 1);
  return () => {
    recentPreviewPaths.set(path, Date.now());
    const count = activePreviewPaths.get(path) ?? 0;
    if (count > 1) activePreviewPaths.set(path, count - 1);
    else activePreviewPaths.delete(path);
  };
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}
/** Derivative endpoints spawn ffmpeg/ffprobe per request; gate them on the
 * same loopback + local-Host shape as the media reads they derive from. */
function requireEditorRead(req: IncomingMessage, res: ServerResponse): boolean {
  if (editorCredentialAuthorized(req, false)) return true;
  req.resume();
  sendJson(res, 403, { error: 'local editor request required' });
  return false;
}
function uploadNameFromSrc(src: string): string | null {
  const clean = decodeURIComponent((src.split('?')[0] ?? '').trim());
  const m = clean.match(/^\/media\/uploads\/([^/]+)$/);
  if (!m) return null;
  return isSafeUploadName(m[1]) ? m[1] : null;
}
function previewDir(root = uploadDir()): string {
  return join(root, '.preview');
}

export interface PreviewSourceFingerprint { size: number; mtimeMs: number }

export function previewFingerprint(source: PreviewSourceFingerprint): string {
  return `${PREVIEW_TRANSFORM_VERSION}-${Math.max(0, Math.floor(source.size))}-${Math.max(0, Math.floor(source.mtimeMs * 1000))}`;
}

export function previewCachePath(
  name: string,
  source: PreviewSourceFingerprint,
  kind: string,
  ext: string,
): string {
  const safeName = name.replace(/[^a-zA-Z0-9_.-]/g, '_');
  return join(previewDir(), `${safeName}.${previewFingerprint(source)}.${kind}.${ext}`);
}

export interface PreviewCacheEntry { path: string; bytes: number; lastAccessedAt: number }
export type PreviewDerivativePool = 'proxy' | 'timeline' | 'orphan-tmp';

const PROXY_DERIVATIVE_PATTERN = /\.(?:proxy(?:-(?:720|540)(?:-alpha)?-v\d+)?(?:\.(?:mp4|webm)|-status\.json))$/;
const TIMELINE_DERIVATIVE_PATTERN = /\.(?:peaks(?:-v\d+)?\.json|strip(?:-v\d+)?(?:-seg-\d+-\d+-\d+)?\.jpg(?:\.spec\.json)?|frame-\d+\.jpg|poster\.jpg|probe-v\d+\.json)$/;
const ORPHAN_TMP_PATTERN = /\.tmp(?:\.[^.]+)?$/i;

export function classifyPreviewDerivative(name: string): PreviewDerivativePool | null {
  if (ORPHAN_TMP_PATTERN.test(name)) return 'orphan-tmp';
  if (PROXY_DERIVATIVE_PATTERN.test(name)) return 'proxy';
  if (TIMELINE_DERIVATIVE_PATTERN.test(name)) return 'timeline';
  return null;
}

export function isPreviewDerivative(name: string): boolean {
  const pool = classifyPreviewDerivative(name);
  return pool === 'proxy' || pool === 'timeline';
}

export function setActivePreviewSources(srcs: readonly string[]): void {
  activeProjectPrefixes.clear();
  for (const src of srcs) {
    const name = uploadNameFromSrc(src);
    if (!name) continue;
    const safeName = name.replace(/[^a-zA-Z0-9_.-]/g, '_');
    activeProjectPrefixes.add(`${safeName}.`);
  }
}

function isProtectedByPrefix(filePath: string, prefixes: ReadonlySet<string>): boolean {
  if (!prefixes.size) return false;
  const fileName = basename(filePath);
  for (const prefix of prefixes) {
    if (fileName.startsWith(prefix)) return true;
  }
  return false;
}

/** Update NTFS/POSIX access time without changing mtime (keeps `&revision=` URLs stable). */
export function touchPreviewAccess(path: string): void {
  const now = Date.now();
  const prev = lastTouchedAt.get(path);
  if (prev !== undefined && now - prev < TOUCH_ATIME_THROTTLE_MS) return;
  lastTouchedAt.set(path, now);
  void stat(path)
    .then((info) => {
      if (now - Math.max(info.atimeMs, info.mtimeMs) < TOUCH_ATIME_THROTTLE_MS) return undefined;
      return utimes(path, new Date(now), new Date(Math.floor(info.mtimeMs)));
    })
    .catch(() => {});
}

export interface SelectPoolEvictionsOptions {
  maxBytes: number;
  ttlMs?: number;
  protectedPaths?: ReadonlySet<string>;
  protectedPrefixes?: ReadonlySet<string>;
  now?: number;
}

export function selectPoolEvictions(
  entries: PreviewCacheEntry[],
  options: SelectPoolEvictionsOptions,
): string[] {
  const now = options.now ?? Date.now();
  const ttlMs = options.ttlMs ?? 0;
  const protectedPaths = options.protectedPaths ?? new Set<string>();
  const protectedPrefixes = options.protectedPrefixes ?? new Set<string>();
  const removedSet = new Set<string>();
  const removed: string[] = [];

  const isProtected = (entry: PreviewCacheEntry): boolean => (
    protectedPaths.has(entry.path)
    || now - entry.lastAccessedAt < PREVIEW_GC_INTERVAL_MS
    || isProtectedByPrefix(entry.path, protectedPrefixes)
  );

  // 1. Expire stale non-active entries beyond TTL first.
  if (ttlMs > 0) {
    for (const entry of entries) {
      if (isProtected(entry)) continue;
      if (now - entry.lastAccessedAt > ttlMs) {
        removedSet.add(entry.path);
        removed.push(entry.path);
      }
    }
  }

  // 2. Enforce pool byte cap via LRU over remaining non-protected entries.
  let total = entries.reduce((sum, entry) => (removedSet.has(entry.path) ? sum : sum + entry.bytes), 0);
  if (total > options.maxBytes) {
    for (const entry of [...entries].sort((a, b) => a.lastAccessedAt - b.lastAccessedAt)) {
      if (total <= options.maxBytes) break;
      if (removedSet.has(entry.path) || isProtected(entry)) continue;
      removedSet.add(entry.path);
      removed.push(entry.path);
      total -= entry.bytes;
    }
  }
  return removed;
}

export function selectPreviewEvictions(
  entries: PreviewCacheEntry[],
  maxBytes: number,
  protectedPaths: ReadonlySet<string> = new Set(),
  now = Date.now(),
): string[] {
  return selectPoolEvictions(entries, { maxBytes, protectedPaths, now });
}

interface DetailedPreviewEntry extends PreviewCacheEntry {
  pool: PreviewDerivativePool;
}

async function scanPreviewEntries(): Promise<DetailedPreviewEntry[]> {
  const entries: DetailedPreviewEntry[] = [];
  const seenPaths = new Set<string>();
  for (const root of uploadReadDirs()) {
    const dir = previewDir(root);
    const names = await readdir(dir).catch(() => [] as string[]);
    const rows = await Promise.all(names.map(async (name) => {
      const pool = classifyPreviewDerivative(name);
      if (!pool) return null;
      const path = join(dir, name);
      if (seenPaths.has(path)) return null;
      seenPaths.add(path);
      const info = await stat(path).catch(() => null);
      return info?.isFile()
        ? { path, bytes: info.size, lastAccessedAt: Math.max(info.atimeMs, info.mtimeMs), pool }
        : null;
    }));
    entries.push(...rows.filter((entry): entry is DetailedPreviewEntry => entry !== null));
  }
  return entries;
}

export async function cleanOrphanTmpFiles(minAgeMs = 0): Promise<{ removed: number; freedBytes: number }> {
  const now = Date.now();
  const entries = await scanPreviewEntries();
  let removed = 0;
  let freedBytes = 0;
  await Promise.all(entries.map(async (entry) => {
    if (entry.pool !== 'orphan-tmp' || activeTmpPaths.has(entry.path)) return;
    const info = await stat(entry.path).catch(() => null);
    if (!info || now - info.mtimeMs < minAgeMs) return;
    try {
      await unlink(entry.path);
      removed += 1;
      freedBytes += info.size;
    } catch { /* already gone */ }
  }));
  return { removed, freedBytes };
}

async function prunePreviewCache(): Promise<void> {
  if (previewCleanupRunning) return;
  if (previewCleanupTimer) clearTimeout(previewCleanupTimer);
  previewCleanupTimer = undefined;
  previewCleanupRunning = true;
  try {
    await cleanOrphanTmpFiles(PREVIEW_GC_INTERVAL_MS);
    const now = Date.now();
    for (const [path, usedAt] of recentPreviewPaths) {
      if (now - usedAt >= PREVIEW_GC_INTERVAL_MS) recentPreviewPaths.delete(path);
    }
    const protectedPaths = new Set([...activePreviewPaths.keys(), ...recentPreviewPaths.keys()]);
    const allEntries = await scanPreviewEntries();
    const proxyEntries = allEntries.filter((entry) => entry.pool === 'proxy');
    const timelineEntries = allEntries.filter((entry) => entry.pool === 'timeline');
    const ttlDays = getPreviewProxyTtlDays();
    const victims = [
      ...selectPoolEvictions(proxyEntries, {
        maxBytes: getPreviewProxyMaxBytes(),
        ttlMs: ttlDays > 0 ? ttlDays * DAY_MS : 0,
        protectedPaths,
        protectedPrefixes: activeProjectPrefixes,
        now,
      }),
      ...selectPoolEvictions(timelineEntries, {
        maxBytes: getTimelineAssetCacheMaxBytes(),
        ttlMs: 0,
        protectedPaths,
        protectedPrefixes: activeProjectPrefixes,
        now,
      }),
    ];
    await Promise.all(victims.map(async (path) => {
      const info = await stat(path).catch(() => null);
      if (info && !activePreviewPaths.has(path) && !recentPreviewPaths.has(path)
        && !isProtectedByPrefix(path, activeProjectPrefixes)
        && Date.now() - Math.max(info.atimeMs, info.mtimeMs) >= PREVIEW_GC_INTERVAL_MS) {
        await unlink(path).catch(() => {});
      }
    }));
  } finally {
    previewCleanupRunning = false;
  }
}

export interface PreviewCacheStats {
  proxy: { count: number; bytes: number; maxBytes: number; ttlDays: number; resolution: PreviewProxyResolution };
  timeline: { count: number; bytes: number; maxBytes: number };
  orphanTmp: { count: number; bytes: number };
  activeProtectedBytes: number;
  totalBytes: number;
  cacheDir: string;
}

export async function getPreviewCacheStats(): Promise<PreviewCacheStats> {
  const entries = await scanPreviewEntries();
  let proxyCount = 0;
  let proxyBytes = 0;
  let timelineCount = 0;
  let timelineBytes = 0;
  let orphanCount = 0;
  let orphanBytes = 0;
  let activeProtectedBytes = 0;
  for (const entry of entries) {
    if (entry.pool === 'proxy') {
      proxyCount += 1;
      proxyBytes += entry.bytes;
      if (isProtectedByPrefix(entry.path, activeProjectPrefixes)) activeProtectedBytes += entry.bytes;
    } else if (entry.pool === 'timeline') {
      timelineCount += 1;
      timelineBytes += entry.bytes;
    } else {
      orphanCount += 1;
      orphanBytes += entry.bytes;
    }
  }
  return {
    proxy: {
      count: proxyCount,
      bytes: proxyBytes,
      maxBytes: getPreviewProxyMaxBytes(),
      ttlDays: getPreviewProxyTtlDays(),
      resolution: getPreviewProxyResolution(),
    },
    timeline: {
      count: timelineCount,
      bytes: timelineBytes,
      maxBytes: getTimelineAssetCacheMaxBytes(),
    },
    orphanTmp: {
      count: orphanCount,
      bytes: orphanBytes,
    },
    activeProtectedBytes,
    totalBytes: proxyBytes + timelineBytes + orphanBytes,
    cacheDir: previewDir(),
  };
}

export async function cleanupPreviewCache(options: {
  scope?: 'inactive' | 'expired' | 'orphan-tmp' | 'all';
  includeTimelineAssets?: boolean;
} = {}): Promise<{ removed: number; freedBytes: number }> {
  const scope = options.scope ?? 'inactive';
  const includeTimeline = Boolean(options.includeTimelineAssets);
  let removed = 0;
  let freedBytes = 0;
  const tmpResult = await cleanOrphanTmpFiles(0);
  removed += tmpResult.removed;
  freedBytes += tmpResult.freedBytes;
  if (scope === 'orphan-tmp') return { removed, freedBytes };

  const now = Date.now();
  const entries = await scanPreviewEntries();
  const ttlDays = getPreviewProxyTtlDays();
  const ttlMs = ttlDays > 0 ? ttlDays * DAY_MS : 0;

  for (const entry of entries) {
    if (entry.pool === 'orphan-tmp') continue;
    if (activePreviewPaths.has(entry.path)) continue;
    if (entry.pool === 'timeline' && !includeTimeline) continue;
    if (scope === 'inactive' && isProtectedByPrefix(entry.path, activeProjectPrefixes)) continue;
    if (scope === 'expired') {
      if (entry.pool !== 'proxy' || isProtectedByPrefix(entry.path, activeProjectPrefixes)) continue;
      if (ttlMs <= 0 || now - entry.lastAccessedAt <= ttlMs) continue;
    }
    try {
      await unlink(entry.path);
      removed += 1;
      freedBytes += entry.bytes;
    } catch { /* already gone */ }
  }
  return { removed, freedBytes };
}

function schedulePreviewCacheCleanup(): void {
  if (previewCleanupTimer) return;
  previewCleanupTimer = setTimeout(() => {
    previewCleanupTimer = undefined;
    void prunePreviewCache();
  }, PREVIEW_GC_AFTER_WRITE_MS);
  previewCleanupTimer.unref();
}

async function atomicPreviewBuild(path: string, build: (tmp: string) => Promise<void>): Promise<void> {
  await mkdir(previewDir(), { recursive: true });
  const extension = extname(path);
  const tmp = `${path}.${randomUUID()}.tmp${extension}`;
  const generation = capturePreviewGenerationEpoch(path);
  activeTmpPaths.add(tmp);
  try {
    await build(tmp);
    if (!isPreviewGenerationCurrent(generation)) throw new Error('preview source was deleted during generation');
    await rename(tmp, path);
    if (!isPreviewGenerationCurrent(generation)) throw new Error('preview source was deleted during rename');
    schedulePreviewCacheCleanup();
  } catch (error) {
    await unlink(tmp).catch(() => {});
    if (!isPreviewGenerationCurrent(generation)) await unlink(path).catch(() => {});
    throw error;
  } finally {
    activeTmpPaths.delete(tmp);
  }
}

export async function deleteMediaPreviewDerivatives(name: string): Promise<number> {
  if (!isSafeUploadName(name)) return 0;
  invalidatePreviewGenerations(name);
  const cacheName = name.replace(/[^a-zA-Z0-9_.-]/g, '_');
  let removed = 0;
  for (const root of uploadReadDirs()) {
    const dir = previewDir(root);
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const candidate of names) {
      if (!candidate.startsWith(`${cacheName}.`) || !isPreviewDerivative(candidate)) continue;
      try {
        await unlink(join(dir, candidate));
        removed += 1;
      } catch { /* already removed */ }
    }
  }
  return removed;
}

async function readCachedPreview(path: string): Promise<Buffer> {
  const release = retainPreviewPath(path);
  try {
    return await readFile(path);
  } finally {
    release();
  }
}


async function resolveSourceBySrc(src: string): Promise<PreviewSourceHit | null> {
  const name = uploadNameFromSrc(src);
  if (!name) return null;
  const file = resolveUploadFile(name);
  if (!file || !existsSync(file)) return null;
  const source = await stat(file).catch(() => null);
  if (!source?.isFile()) return null;
  return { name, file, source: { size: source.size, mtimeMs: source.mtimeMs } };
}

async function resolveReq(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const name = uploadNameFromSrc(url.searchParams.get('src') ?? '');
  if (!name) { sendJson(res, 400, { error: 'src must be /media/uploads/<name>' }); return null; }
  const file = resolveUploadFile(name);
  if (!file || !existsSync(file)) { sendJson(res, 404, { error: 'media not found' }); return null; }
  const source = await stat(file);
  return { name, file, source: { size: source.size, mtimeMs: source.mtimeMs } };
}

async function readJsonBody(req: IncomingMessage, maxBytes = 1024 * 1024): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) throw new Error('request body too large');
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('JSON object body expected');
  }
  return parsed as Record<string, unknown>;
}

export async function runDerivative<T>(
  _req: IncomingMessage,
  res: ServerResponse,
  key: string,
  work: DerivativeWork<T>,
  protectedPath = key,
  retainUntilComplete = false,
  priority: DerivativePriority = 'normal',
): Promise<T> {
  const lease = derivativeQueue.acquire(key, async (signal) => {
    const release = retainPreviewPath(protectedPath);
    try {
      return await work(signal);
    } finally {
      release();
    }
  }, { priority });
  const release = () => lease.release();
  if (!retainUntilComplete) res.once('close', release);
  try {
    return await lease.promise;
  } finally {
    res.removeListener('close', release);
    lease.release();
  }
}

function handleDerivativeError(
  res: ServerResponse,
  logError: (message: string) => void,
  label: string,
  error: unknown,
): void {
  if (res.destroyed || res.writableEnded) return;
  const message = error instanceof Error ? error.message : String(error);
  logError(`[${label}] ${message}`);
  sendJson(res, /spawn|ENOENT/i.test(message) ? 503 : 500, { error: message });
}

async function serveCachedFile(req: IncomingMessage, res: ServerResponse, cache: string): Promise<void> {
  const release = retainPreviewPath(cache);
  try {
    touchPreviewAccess(cache);
    await serveDiskFile(req, res, cache);
  } finally {
    release();
  }
}

async function handleWaveform(req: IncomingMessage, res: ServerResponse, logError: (message: string) => void) {
  try {
    const hit = await resolveReq(req, res);
    if (!hit) return;
    // Bump waveform derivative so old long-file caches with wrong peaksPerSecond=100 never get reused.
    const cache = previewCachePath(hit.name, hit.source, 'peaks-v2', 'json');
    if (!existsSync(cache)) {
      await runDerivative(req, res, cache, async (signal) => {
        if (existsSync(cache)) return;
        const probeResult = await probe(hit.file, signal);
        const peaks = probeResult.hasAudio ? await computePeaks(hit.file, probeResult.durationMs, signal) : [];
        const body = !probeResult.hasAudio
          ? { peaks: [], peaksPerSecond: PEAKS_PER_SECOND, durationMs: probeResult.durationMs }
          : {
              peaks,
              peaksPerSecond: resolveActualPeaksPerSecond(peaks.length, probeResult.durationMs),
              durationMs: probeResult.durationMs,
            };
        await atomicPreviewBuild(cache, (tmp) => writeFile(tmp, JSON.stringify(body)));
      }, cache, false, 'low');
    }
    if (res.destroyed) return;
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.end(await readCachedPreview(cache));
  } catch (error) {
    handleDerivativeError(res, logError, 'waveform', error);
  }
}

interface CachedFilmstripSpec {
  frameCount: number;
  cellWidth: number;
  cellHeight: number;
  durationMs: number;
}

function isValidFilmstripSpec(value: unknown): value is CachedFilmstripSpec {
  if (!value || typeof value !== 'object') return false;
  const spec = value as Partial<CachedFilmstripSpec>;
  return typeof spec.frameCount === 'number' && Number.isFinite(spec.frameCount) && spec.frameCount > 0
    && typeof spec.cellWidth === 'number' && Number.isFinite(spec.cellWidth) && spec.cellWidth > 0
    && typeof spec.cellHeight === 'number' && Number.isFinite(spec.cellHeight) && spec.cellHeight > 0
    && typeof spec.durationMs === 'number' && Number.isFinite(spec.durationMs) && spec.durationMs > 0;
}

async function readCachedFilmstripSpec(specCache: string): Promise<CachedFilmstripSpec | null> {
  if (!existsSync(specCache)) return null;
  try {
    const parsed: unknown = JSON.parse(await readFile(specCache, 'utf8'));
    return isValidFilmstripSpec(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function readCachedSegmentSpec(specCache: string): Promise<FilmstripSegmentSpec | null> {
  if (!existsSync(specCache)) return null;
  try {
    const parsed: unknown = JSON.parse(await readFile(specCache, 'utf8'));
    if (!isValidFilmstripSpec(parsed)) return null;
    const seg = parsed as Partial<FilmstripSegmentSpec>;
    if (
      typeof seg.startMs !== 'number' || !Number.isFinite(seg.startMs) || seg.startMs < 0
      || typeof seg.endMs !== 'number' || !Number.isFinite(seg.endMs) || seg.endMs <= seg.startMs
    ) return null;
    return { ...parsed, startMs: seg.startMs, endMs: seg.endMs };
  } catch {
    return null;
  }
}

async function handleFilmstrip(req: IncomingMessage, res: ServerResponse, logError: (message: string) => void) {
  try {
    const hit = await resolveReq(req, res);
    if (!hit) return;
    const url = new URL(req.url ?? '/', 'http://localhost');
    const rawStartMs = url.searchParams.get('startMs');
    const rawEndMs = url.searchParams.get('endMs');
    const rawFrames = url.searchParams.get('frames');

    if (rawStartMs !== null || rawEndMs !== null) {
      const startMsNum = rawStartMs !== null && rawStartMs.trim() !== '' ? Number(rawStartMs) : Number.NaN;
      const endMsNum = rawEndMs !== null && rawEndMs.trim() !== '' ? Number(rawEndMs) : Number.NaN;
      const framesNum = rawFrames === null ? 8 : (rawFrames.trim() !== '' ? Number(rawFrames) : Number.NaN);
      if (
        !Number.isFinite(startMsNum) || startMsNum < 0
        || !Number.isFinite(endMsNum) || endMsNum <= startMsNum
        || !Number.isFinite(framesNum) || !Number.isInteger(framesNum) || framesNum < 1 || framesNum > 16
      ) {
        sendJson(res, 400, { error: 'invalid filmstrip segment parameters' });
        return;
      }
      const reqStartMs = Math.max(0, Math.round(startMsNum));
      const reqEndMs = Math.round(endMsNum);
      const reqFrames = framesNum;

      const overviewCache = previewCachePath(hit.name, hit.source, 'strip-v2', 'jpg');
      const overviewSpecCache = `${overviewCache}.spec.json`;
      let baseSpec = await readCachedFilmstripSpec(overviewSpecCache);
      if (!baseSpec) {
        const previewInfo = await runDerivative(req, res, `${overviewCache}.spec`, async (signal) => {
          const existing = await readCachedFilmstripSpec(overviewSpecCache);
          if (existing) return { spec: existing };
          const result = await probe(hit.file, signal);
          if (!result.width || !result.height) throw new Error('not a video');
          const nextSpec = filmstripSpec(result);
          await atomicPreviewBuild(overviewSpecCache, (tmp) => writeFile(tmp, JSON.stringify(nextSpec))).catch(() => undefined);
          return { spec: nextSpec };
        }, `${overviewCache}.spec`, false, 'low');
        baseSpec = previewInfo.spec;
      }

      const startMs = Math.min(reqStartMs, Math.max(0, baseSpec.durationMs - 1));
      const endMs = Math.min(reqEndMs, baseSpec.durationMs);
      if (!(endMs > startMs)) {
        sendJson(res, 400, { error: 'filmstrip segment outside media duration' });
        return;
      }

      const cache = previewCachePath(hit.name, hit.source, `strip-v2-seg-${startMs}-${endMs}-${reqFrames}`, 'jpg');
      const specCache = `${cache}.spec.json`;
      let spec = existsSync(cache) ? await readCachedSegmentSpec(specCache) : null;
      if (!spec) {
        const segSpec: FilmstripSegmentSpec = {
          frameCount: reqFrames,
          cellWidth: baseSpec.cellWidth,
          cellHeight: baseSpec.cellHeight,
          durationMs: baseSpec.durationMs,
          startMs,
          endMs,
        };
        await runDerivative(req, res, cache, async (signal) => {
          if (existsSync(cache) && (await readCachedSegmentSpec(specCache))) return;
          const activeProxy = previewCachePath(hit.name, hit.source, previewProxyKindFor(getPreviewProxyResolution(), false), 'mp4');
          const fallbackProxy = previewCachePath(hit.name, hit.source, PREVIEW_PROXY_KIND, 'mp4');
          const proxyFile = existsSync(activeProxy) ? activeProxy : fallbackProxy;
          await atomicPreviewBuild(cache, async (tmp) => {
            if (existsSync(proxyFile)) {
              const releaseProxy = retainPreviewPath(proxyFile);
              try {
                await buildFilmstripSegment(proxyFile, segSpec, tmp, signal);
                return;
              } catch (error) {
                if (signal.aborted) throw error;
              } finally {
                releaseProxy();
              }
            }
            await buildFilmstripSegment(hit.file, segSpec, tmp, signal);
          });
          await atomicPreviewBuild(specCache, (tmp) => writeFile(tmp, JSON.stringify(segSpec))).catch(() => undefined);
        }, cache, false, 'low');
        spec = segSpec;
      }
      if (res.destroyed) return;
      res.statusCode = 200;
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('X-Filmstrip-Frame-Count', String(spec.frameCount));
      res.setHeader('X-Filmstrip-Cell-Width', String(spec.cellWidth));
      res.setHeader('X-Filmstrip-Cell-Height', String(spec.cellHeight));
      res.setHeader('X-Filmstrip-Duration-Ms', String(spec.durationMs));
      res.setHeader('X-Filmstrip-Start-Ms', String(spec.startMs));
      res.setHeader('X-Filmstrip-End-Ms', String(spec.endMs));
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.end(await readCachedPreview(cache));
      return;
    }

    // Bump only the filmstrip derivative: old posters and waveform caches stay warm.
    const cache = previewCachePath(hit.name, hit.source, 'strip-v2', 'jpg');
    const specCache = `${cache}.spec.json`;
    let spec = existsSync(cache) ? await readCachedFilmstripSpec(specCache) : null;
    if (!spec) {
      const previewInfo = await runDerivative(req, res, `${cache}.spec`, async (signal) => {
        const result = await probe(hit.file, signal);
        if (!result.width || !result.height) throw new Error('not a video');
        const nextSpec = filmstripSpec(result);
        await atomicPreviewBuild(specCache, (tmp) => writeFile(tmp, JSON.stringify(nextSpec))).catch(() => undefined);
        return { probeResult: result, spec: nextSpec };
      }, `${cache}.spec`, false, 'low');
      spec = previewInfo.spec;
      if (!existsSync(cache)) {
        await runDerivative(req, res, cache, async (signal) => {
          if (existsSync(cache)) return;
          await atomicPreviewBuild(cache, (tmp) => buildFilmstrip(
            hit.file, previewInfo.probeResult, tmp, signal, previewInfo.spec,
          ));
        }, cache, false, 'low');
      }
    }
    if (res.destroyed) return;
    res.statusCode = 200;
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('X-Filmstrip-Frame-Count', String(spec.frameCount));
    res.setHeader('X-Filmstrip-Cell-Width', String(spec.cellWidth));
    res.setHeader('X-Filmstrip-Cell-Height', String(spec.cellHeight));
    res.setHeader('X-Filmstrip-Duration-Ms', String(spec.durationMs));
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.end(await readCachedPreview(cache));
  } catch (error) {
    handleDerivativeError(res, logError, 'filmstrip', error);
  }
}

async function handleMediaFrame(req: IncomingMessage, res: ServerResponse, logError: (message: string) => void) {
  try {
    const hit = await resolveReq(req, res);
    if (!hit) return;
    const rawTime = new URL(req.url ?? '/', 'http://localhost').searchParams.get('time');
    const requested = rawTime === null ? Number.NaN : Number(rawTime);
    if (!Number.isFinite(requested) || requested < 0) {
      sendJson(res, 400, { error: 'time must be a non-negative number' });
      return;
    }
    const cache = previewCachePath(hit.name, hit.source, `frame-${Math.round(requested * 1000)}`, 'jpg');
    if (!existsSync(cache)) {
      await runDerivative(req, res, cache, async (signal) => {
        if (existsSync(cache)) return;
        const probeResult = await probe(hit.file, signal);
        if (!probeResult.width || !probeResult.height) throw new Error('not a video');
        const time = Math.min(requested, Math.max(0, probeResult.durationMs / 1000 - 0.001));
        await atomicPreviewBuild(cache, (tmp) => buildFrame(hit.file, time, tmp, signal));
      }, cache, false, 'high');
    }
    if (res.destroyed) return;
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    await serveCachedFile(req, res, cache);
  } catch (error) {
    handleDerivativeError(res, logError, 'media-frame', error);
  }
}

async function handleMediaPoster(req: IncomingMessage, res: ServerResponse, logError: (message: string) => void) {
  try {
    const hit = await resolveReq(req, res);
    if (!hit) return;
    const cache = previewCachePath(hit.name, hit.source, 'poster', 'jpg');
    if (!existsSync(cache)) {
      await runDerivative(req, res, cache, async (signal) => {
        if (existsSync(cache)) return;
        const probeResult = await probe(hit.file, signal);
        if (!probeResult.width || !probeResult.height) throw new Error('not a video');
        const time = Math.min(1, Math.max(0, probeResult.durationMs / 2000));
        await atomicPreviewBuild(cache, (tmp) => buildFrame(hit.file, time, tmp, signal));
      }, cache, false, 'high');
    }
    if (res.destroyed) return;
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    await serveCachedFile(req, res, cache);
  } catch (error) {
    handleDerivativeError(res, logError, 'media-poster', error);
  }
}

export function mediaPreviewPlugin(): Plugin {
  return {
    name: 'openchatcut-media-preview',
    configureServer(server) {
      const logError = (message: string) => server.config.logger.error(message);
      const proxyDeps = {
        resolve: resolveReq, cachePath: previewCachePath, atomicBuild: atomicPreviewBuild,
        runDerivative, serveCached: serveCachedFile, sendJson, logError,
        handleError: (res: ServerResponse, label: string, error: unknown) => handleDerivativeError(res, logError, label, error),
      };
      const proxyManager = new PreviewProxyManager({
        resolveSrc: resolveSourceBySrc,
        cachePath: previewCachePath,
        atomicBuild: atomicPreviewBuild,
        retainPath: retainPreviewPath,
        touchAccess: touchPreviewAccess,
        setActiveSources: setActivePreviewSources,
        logError,
      });
      void cleanOrphanTmpFiles(0).then(() => prunePreviewCache());
      const cleanupTimer = setInterval(() => { void prunePreviewCache(); }, PREVIEW_GC_INTERVAL_MS);
      cleanupTimer.unref?.();
      server.httpServer?.once('close', () => {
        clearInterval(cleanupTimer);
        proxyManager.dispose();
      });
      server.middlewares.use('/api/waveform', (req, res) => {
        if (requireEditorRead(req, res)) void handleWaveform(req, res, logError);
      });
      server.middlewares.use('/api/filmstrip', (req, res) => {
        if (requireEditorRead(req, res)) void handleFilmstrip(req, res, logError);
      });
      server.middlewares.use('/api/media-frame', (req, res) => {
        if (requireEditorRead(req, res)) void handleMediaFrame(req, res, logError);
      });
      server.middlewares.use('/api/media-poster', (req, res) => {
        if (requireEditorRead(req, res)) void handleMediaPoster(req, res, logError);
      });
      server.middlewares.use('/api/preview-cache/stats', (req, res) => {
        if (!requireEditorRead(req, res)) return;
        void getPreviewCacheStats()
          .then((stats) => sendJson(res, 200, stats))
          .catch((error) => handleDerivativeError(res, logError, 'preview-cache-stats', error));
      });
      server.middlewares.use('/api/preview-cache/cleanup', (req, res) => {
        if (!requireEditorRead(req, res)) return;
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'method not allowed' });
          return;
        }
        void (async () => {
          const body = await readJsonBody(req);
          const scope = body.scope === 'expired' || body.scope === 'orphan-tmp' || body.scope === 'all'
            ? body.scope
            : 'inactive';
          const includeTimelineAssets = body.includeTimelineAssets === true;
          if (scope === 'all') proxyManager.resetAfterCacheClear();
          const result = await cleanupPreviewCache({ scope, includeTimelineAssets });
          const stats = await getPreviewCacheStats();
          sendJson(res, 200, { ...result, stats });
        })().catch((error) => handleDerivativeError(res, logError, 'preview-cache-cleanup', error));
      });
      // Register /api/preview-proxy/* subroutes BEFORE /api/preview-proxy prefix matcher.
      server.middlewares.use('/api/preview-proxy/sync', (req, res) => {
        if (!requireEditorRead(req, res)) return;
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'method not allowed' });
          return;
        }
        void (async () => {
          const body = await readJsonBody(req);
          const sources = Array.isArray(body.sources) ? body.sources.filter((s): s is string => typeof s === 'string') : [];
          const activeSources = Array.isArray(body.activeSources)
            ? body.activeSources.filter((s): s is string => typeof s === 'string')
            : undefined;
          const mode = body.mode === 'original' ? 'original' : 'proxy';
          const resolution = typeof body.resolution === 'string'
            ? normalizePreviewProxyResolution(body.resolution)
            : undefined;
          const playing = typeof body.playing === 'boolean' ? body.playing : undefined;
          const snapshot = await proxyManager.syncSession({ sources, activeSources, mode, resolution, playing });
          sendJson(res, 200, snapshot);
        })().catch((error) => handleDerivativeError(res, logError, 'preview-proxy-sync', error));
      });
      server.middlewares.use('/api/preview-proxy/status', (req, res) => {
        if (!requireEditorRead(req, res)) return;
        void (async () => {
          let sources: string[] | undefined;
          if (req.method === 'POST') {
            const body = await readJsonBody(req);
            if (Array.isArray(body.sources)) {
              sources = body.sources.filter((s): s is string => typeof s === 'string');
            }
          }
          sendJson(res, 200, proxyManager.getStatus(sources));
        })().catch((error) => handleDerivativeError(res, logError, 'preview-proxy-status', error));
      });
      server.middlewares.use('/api/preview-proxy/control', (req, res) => {
        if (!requireEditorRead(req, res)) return;
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'method not allowed' });
          return;
        }
        void (async () => {
          const body = await readJsonBody(req);
          const action = typeof body.action === 'string' ? body.action : '';
          const srcs = Array.isArray(body.srcs)
            ? body.srcs.filter((s): s is string => typeof s === 'string')
            : typeof body.src === 'string'
              ? [body.src]
              : [];
          if (action === 'playback') {
            proxyManager.setPlaybackBusy(body.playing === true);
            sendJson(res, 200, proxyManager.getStatus());
            return;
          }
          if (action === 'pause') {
            proxyManager.setUserPaused(true);
            sendJson(res, 200, proxyManager.getStatus());
            return;
          }
          if (action === 'resume') {
            proxyManager.setUserPaused(false);
            sendJson(res, 200, proxyManager.getStatus());
            return;
          }
          if (action === 'force') {
            sendJson(res, 200, await proxyManager.forceSources(srcs));
            return;
          }
          if (action === 'retry') {
            sendJson(res, 200, await proxyManager.retrySources(srcs.length ? srcs : undefined));
            return;
          }
          if (action === 'playback-failed') {
            const error = typeof body.error === 'string' && body.error.trim() ? body.error.trim() : undefined;
            sendJson(res, 200, await proxyManager.markPlaybackFailed(srcs, error));
            return;
          }
          sendJson(res, 400, { error: 'unknown preview proxy control action' });
        })().catch((error) => handleDerivativeError(res, logError, 'preview-proxy-control', error));
      });
      server.middlewares.use('/api/preview-proxy-file', (req, res) => {
        if (requireEditorRead(req, res)) void handlePreviewProxyFile(req, res, proxyDeps);
      });
      server.middlewares.use('/api/preview-proxy', (req, res) => {
        if (requireEditorRead(req, res)) void handlePreviewProxy(req, res, proxyDeps);
      });
    },
  };
}
