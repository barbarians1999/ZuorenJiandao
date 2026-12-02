import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProxyAgent } from 'undici';
import { collectCodePoints, selectGoogleFontShards } from '../shared/google-font-shards.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_CONCURRENT_DOWNLOADS = 6;
const DOWNLOAD_TIMEOUT_MS = 25_000;
const DOWNLOAD_ATTEMPTS = 3;
const BACKOFF_MS = [400, 1200];

const normalizeKey = (value) => String(value ?? '')
  .toLowerCase()
  .normalize('NFKC')
  .replace(/[\s_\-·.,'"`]+/g, '');

// Mirrors src/fonts/localFonts.ts + generic families so bundled/system-generic fonts never trigger prefetch.
const OFFLINE_FAMILIES = new Set([
  'inter',
  'notosanssc', 'notosanscjksc', 'sourcehansanssc', 'sourcehansanscn', '思源黑体', '黑体', '无衬线体',
  'smileysans', '得意黑',
  'qingsongshouxietiyi', '轻松手写体一', '轻松手写体',
  'qingsongshouxietisanp', '轻松手写体三',
  'pangmenzhengdaobiaotiti', '庞门正道标题体', '庞门正道',
  'pangmenzhengdaoqingsongti', '庞门正道轻松体',
  'huxiaobonanshenti', '胡晓波男神体',
  'huxiaobosaobaoti', '胡晓波骚包体',
  'huxiaobozhenshuaiti', '胡晓波真帅体',
  'douyinmeihaoti', '抖音美好体',
  'serif', 'sansserif', 'monospace', 'cursive', 'fantasy',
  'systemui', 'uisansserif', 'uiserif', 'uimonospace', 'uirounded',
  'applesystem', 'blinkmacsystemfont', 'segoeui', 'helveticaneue', 'helvetica',
  'arial', 'timesnewroman', 'couriernew', 'georgia',
  'geist', 'ioskeleymono',
]);

// Canonical Google families + CJK aliases matching src/fonts/googleFontCatalog.ts.
const GOOGLE_ALIASES = new Map([
  ['lxgwwenkaitc', 'LXGW WenKai TC'],
  ['lxgwwenkai', 'LXGW WenKai TC'],
  ['霞鹜文楷', 'LXGW WenKai TC'],
  ['楷体', 'LXGW WenKai TC'],
  ['文楷', 'LXGW WenKai TC'],
  ['手写楷书', 'LXGW WenKai TC'],
  ['notoserifsc', 'Noto Serif SC'],
  ['notoserifcjksc', 'Noto Serif SC'],
  ['sourcehanserifsc', 'Noto Serif SC'],
  ['sourcehanserifcn', 'Noto Serif SC'],
  ['思源宋体', 'Noto Serif SC'],
  ['思源宋体cn', 'Noto Serif SC'],
  ['宋体', 'Noto Serif SC'],
  ['衬线体', 'Noto Serif SC'],
  ['中文衬线', 'Noto Serif SC'],
  ['书宋', 'Noto Serif SC'],
  ['notoseriftc', 'Noto Serif TC'],
  ['notoserifcjktc', 'Noto Serif TC'],
  ['sourcehanseriftc', 'Noto Serif TC'],
  ['思源宋體', 'Noto Serif TC'],
  ['繁体宋体', 'Noto Serif TC'],
  ['zcoolqingkehuangyou', 'ZCOOL QingKe HuangYou'],
  ['站酷庆科黄油体', 'ZCOOL QingKe HuangYou'],
]);

let cachedInfoMap = null;
let cachedKeyMap = null;

async function loadGoogleFontInfoMap(serveUrl) {
  if (cachedInfoMap) return { infoMap: cachedInfoMap, keyMap: cachedKeyMap };
  const candidates = [
    serveUrl ? path.join(serveUrl, 'fonts', 'google-font-info.json') : null,
    path.join(REPO_ROOT, 'assets', 'fonts', 'google-font-info.json'),
    process.resourcesPath ? path.join(process.resourcesPath, 'dist', 'fonts', 'google-font-info.json') : null,
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      if (!existsSync(candidate)) continue;
      const parsed = JSON.parse(await readFile(candidate, 'utf8'));
      const keyMap = new Map(GOOGLE_ALIASES);
      for (const family of Object.keys(parsed)) {
        keyMap.set(normalizeKey(family), family);
      }
      cachedInfoMap = parsed;
      cachedKeyMap = keyMap;
      return { infoMap: cachedInfoMap, keyMap: cachedKeyMap };
    } catch {
      // Try next metadata location
    }
  }
  return { infoMap: {}, keyMap: GOOGLE_ALIASES };
}

export function googleFontCacheDir() {
  const customRoot = process.env.OPENCHATCUT_DATA_DIR?.trim();
  const root = customRoot || path.join(os.homedir(), '.openchatcut');
  return path.join(root, 'google-fonts-cache');
}

export function googleFontCacheFilename(url) {
  return `${createHash('sha256').update(String(url)).digest('hex')}.woff2`;
}

function collectStringsInProps(value, into, depth = 0) {
  if (value == null || depth > 6) return;
  if (typeof value === 'string') {
    collectCodePoints(value, into);
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectStringsInProps(entry, into, depth + 1);
    return;
  }
  if (typeof value === 'object') {
    for (const child of Object.values(value)) collectStringsInProps(child, into, depth + 1);
  }
}

function collectFontUsageFromTimeline(tl, keyMap, usageByFamily) {
  if (!tl || typeof tl !== 'object') return;
  const record = (rawFamily, rawWeight, text, extraCode) => {
    if (typeof rawFamily !== 'string' || !rawFamily.trim()) return;
    const first = rawFamily.split(',')[0]?.trim().replace(/^["']|["']$/g, '') ?? '';
    const key = normalizeKey(first);
    if (!key || OFFLINE_FAMILIES.has(key)) return;
    const canonical = keyMap.get(key);
    if (!canonical) return;
    let entry = usageByFamily.get(canonical);
    if (!entry) {
      entry = { weights: new Set(), usedChars: new Set() };
      usageByFamily.set(canonical, entry);
    }
    const w = typeof rawWeight === 'number' ? rawWeight : Number(rawWeight);
    entry.weights.add(Number.isFinite(w) && w > 0 ? w : 400);
    if (typeof text === 'string') collectCodePoints(text, entry.usedChars);
    if (typeof extraCode === 'string') {
      for (const ch of extraCode) {
        const cp = ch.codePointAt(0);
        if (cp !== undefined && cp > 0x7f) entry.usedChars.add(cp);
      }
    }
  };

  for (const item of tl.items ?? []) {
    if (!item || (item.kind !== 'text' && item.kind !== 'motion-graphic')) continue;
    const props = item.props ?? {};
    if (typeof props.fontFamily === 'string' && !props.fontAssetId) {
      if (item.kind === 'text') {
        record(props.fontFamily, props.fontWeight, props.text ?? '');
      } else {
        const buf = new Set();
        collectStringsInProps(props, buf);
        record(props.fontFamily, props.fontWeight, String.fromCodePoint(...buf), item.code);
      }
    }
    if (item.kind === 'motion-graphic' && typeof item.code === 'string') {
      const re = /font(?:Family|-family)\s*[:=]\s*['"]([^'"]+)['"]/gi;
      let m;
      while ((m = re.exec(item.code)) !== null) {
        const buf = new Set();
        collectStringsInProps(props, buf);
        record(m[1], props.fontWeight, String.fromCodePoint(...buf), item.code);
      }
    }
  }

  const captionConfigs = [];
  if (tl.captions?.enabled) captionConfigs.push(tl.captions);
  for (const track of Object.values(tl.tracks ?? {})) {
    if (track?.captions?.enabled) captionConfigs.push(track.captions);
  }
  for (const captions of captionConfigs) {
    const baseStyle = captions.styleOverride ?? {};
    const baseFamily = baseStyle.fontFamily ?? 'Noto Sans SC';
    const baseWeight = baseStyle.fontWeight ?? 700;
    const baseAssetId = baseStyle.fontAssetId ?? null;
    const cueFonts = captions.cueFonts ?? {};
    const hasCueOverrides = Object.keys(cueFonts).length > 0;
    for (const srcEntry of captions.sourceEntries ?? []) {
      const laneFamily = srcEntry.style?.fontFamily ?? baseFamily;
      const laneWeight = srcEntry.style?.fontWeight ?? baseWeight;
      const laneAssetId = srcEntry.style?.fontAssetId ?? baseAssetId;
      const laneTexts = [
        ...(srcEntry.words ?? []).map((w) => w.text ?? ''),
        ...(srcEntry.displayCueEdits ?? []).flatMap((e) => (e.parts ?? []).map((p) => p.text ?? '')),
      ].join('');
      if (!laneAssetId && laneFamily) record(laneFamily, laneWeight, laneTexts);
      if (hasCueOverrides) {
        for (const cueFont of Object.values(cueFonts)) {
          if (cueFont && !cueFont.fontAssetId && cueFont.fontFamily) {
            record(cueFont.fontFamily, laneWeight, laneTexts);
          }
        }
      }
    }
  }
}

function resolveEnvProxyUrl() {
  return (
    process.env.PROXY_URL
    ?? process.env.HTTPS_PROXY
    ?? process.env.https_proxy
    ?? process.env.HTTP_PROXY
    ?? process.env.http_proxy
    ?? ''
  ).trim();
}

async function downloadShardToFile(url, destFile, proxyDispatcher, signal) {
  let lastError;
  for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt += 1) {
    const attemptSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)])
      : AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
    const tmpFile = `${destFile}.${randomUUID()}.tmp`;
    try {
      const res = await fetch(url, {
        signal: attemptSignal,
        ...(proxyDispatcher ? { dispatcher: proxyDispatcher } : {}),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length) throw new Error('empty font shard');
      await writeFile(tmpFile, buf);
      await rename(tmpFile, destFile);
      return;
    } catch (error) {
      lastError = error;
      await rm(tmpFile, { force: true }).catch(() => {});
      if (signal?.aborted) throw error;
      if (attempt < DOWNLOAD_ATTEMPTS) {
        await new Promise((r) => setTimeout(r, BACKOFF_MS[attempt - 1] ?? 1200));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function runPool(items, concurrency, worker) {
  if (!items.length) return;
  let cursor = 0;
  const count = Math.min(concurrency, items.length);
  await Promise.all(Array.from({ length: count }, async () => {
    while (cursor < items.length) {
      const item = items[cursor];
      cursor += 1;
      await worker(item);
    }
  }));
}

export async function linkGoogleFontCacheIntoServeDir(serveUrl, cacheDir = googleFontCacheDir()) {
  if (!serveUrl) return;
  await mkdir(cacheDir, { recursive: true });
  const linkPath = path.join(serveUrl, 'fonts', 'google-cache');
  await mkdir(path.dirname(linkPath), { recursive: true });
  try {
    await rm(linkPath, { recursive: true, force: true });
    await symlink(cacheDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
  } catch {
    await mkdir(linkPath, { recursive: true });
    await cp(cacheDir, linkPath, { recursive: true });
  }
}

/**
 * Prefetch only the needed unicode/weight `.woff2` shards for unbound Google fonts onto disk cache
 * and return `{ cacheDir, cacheMap }` so headless Chrome tabs load fonts locally from `localhost`.
 */
export async function prefetchGoogleFontsForTimeline(state, { project, serveUrl, signal } = {}) {
  const { infoMap, keyMap } = await loadGoogleFontInfoMap(serveUrl);
  const usageByFamily = new Map();
  collectFontUsageFromTimeline(state, keyMap, usageByFamily);
  if (project?.timelines?.length) {
    const visited = new Set([state?.id]);
    const walk = (tl) => {
      for (const item of tl?.items ?? []) {
        if (item?.kind !== 'nested-sequence' || !item.timelineId || visited.has(item.timelineId)) continue;
        visited.add(item.timelineId);
        const child = project.timelines.find((t) => t.id === item.timelineId);
        if (child) {
          collectFontUsageFromTimeline(child, keyMap, usageByFamily);
          walk(child);
        }
      }
    };
    walk(state);
  }

  if (!usageByFamily.size) return { cacheDir: null, cacheMap: {} };

  const neededShards = [];
  const seenUrls = new Set();
  for (const [family, usage] of usageByFamily.entries()) {
    const meta = infoMap[family];
    if (!meta) continue;
    const shards = selectGoogleFontShards(meta, {
      weights: [...usage.weights],
      usedChars: usage.usedChars.size > 0 ? usage.usedChars : undefined,
    });
    for (const shard of shards) {
      if (seenUrls.has(shard.url)) continue;
      seenUrls.add(shard.url);
      neededShards.push(shard);
    }
  }

  if (!neededShards.length) return { cacheDir: null, cacheMap: {} };

  const cacheDir = googleFontCacheDir();
  await mkdir(cacheDir, { recursive: true });

  const missing = [];
  const cacheMap = {};
  for (const shard of neededShards) {
    const filename = googleFontCacheFilename(shard.url);
    const localPath = path.join(cacheDir, filename);
    let cachedOk = false;
    try {
      cachedOk = (await stat(localPath)).size > 0;
    } catch {
      cachedOk = false;
    }
    if (cachedOk) {
      cacheMap[shard.url] = `/fonts/google-cache/${filename}`;
    } else {
      missing.push({ shard, filename, localPath });
    }
  }

  if (missing.length) {
    const proxyUrl = resolveEnvProxyUrl();
    const dispatcher = proxyUrl ? new ProxyAgent(proxyUrl) : undefined;
    try {
      await runPool(missing, MAX_CONCURRENT_DOWNLOADS, async ({ shard, filename, localPath }) => {
        try {
          await downloadShardToFile(shard.url, localPath, dispatcher, signal);
          cacheMap[shard.url] = `/fonts/google-cache/${filename}`;
        } catch (err) {
          if (signal?.aborted) throw err;
          console.warn(`[google-font-cache] prefetch failed for ${shard.family} (${shard.weight}/${shard.subset}): ${err instanceof Error ? err.message : String(err)}`);
        }
      });
    } finally {
      await dispatcher?.close().catch(() => {});
    }
  }

  if (serveUrl && Object.keys(cacheMap).length) {
    await linkGoogleFontCacheIntoServeDir(serveUrl, cacheDir);
  }
  return { cacheDir, cacheMap };
}
