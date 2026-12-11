import { existsSync } from 'node:fs';
import { unlink, writeFile } from 'node:fs/promises';
import {
  PREVIEW_PROBE_KIND,
  buildPreviewProxy,
  buildProxyFileUrl,
  friendlyProxyError,
  isTransientProxyError,
  previewProxyKindFor,
  previewProxyReason,
  previousFailure,
  probePreviewSource,
  readCachedProbe,
  sourcePayload,
  type PreviewSourceProbe,
  type ProxyPayload,
} from './preview-proxy.ts';
import { getPreviewProxyResolution, normalizePreviewProxyResolution, type PreviewProxyResolution } from './preview-proxy-config.ts';

export interface PreviewSourceHit {
  name: string;
  file: string;
  source: { size: number; mtimeMs: number };
}

export type ManagedProxyStatus =
  | { status: 'not-needed'; reason: string }
  | { status: 'queued'; reason: string }
  | { status: 'probing'; reason: string }
  | { status: 'running'; reason: string; progress: number }
  | { status: 'ready'; reason: string; previewSrc: string }
  | { status: 'failed'; reason: string; error: string; friendlyError: string };

export interface ManagedProxyItem {
  src: string;
  source?: ProxyPayload['source'];
  proxy: ManagedProxyStatus;
  forced: boolean;
}

export interface ProxySessionSummary {
  total: number;
  queued: number;
  probing: number;
  running: number;
  ready: number;
  failed: number;
  skipped: number;
  paused: boolean;
  playbackPaused: boolean;
  userPaused: boolean;
  resolution: PreviewProxyResolution;
  activeSrc: string | null;
  activeProgress: number | null;
}

export interface ProxySessionSnapshot {
  paused: boolean;
  playbackPaused: boolean;
  userPaused: boolean;
  resolution: PreviewProxyResolution;
  summary: ProxySessionSummary;
  items: ManagedProxyItem[];
}

export interface PreviewProxyManagerDependencies {
  resolveSrc: (src: string) => Promise<PreviewSourceHit | null>;
  cachePath: (name: string, source: PreviewSourceHit['source'], kind: string, ext: string) => string;
  atomicBuild: (path: string, build: (tmp: string) => Promise<void>) => Promise<void>;
  retainPath: (path: string) => () => void;
  touchAccess: (path: string) => void;
  setActiveSources: (srcs: readonly string[]) => void;
  logError: (message: string) => void;
  getResolution?: () => PreviewProxyResolution;
  probeSource?: (file: string, signal: AbortSignal) => Promise<PreviewSourceProbe>;
  buildProxy?: typeof buildPreviewProxy;
  playbackResumeDelayMs?: number;
}

interface InternalItemState {
  key: string;
  src: string;
  resolution: PreviewProxyResolution;
  forced: boolean;
  hit?: PreviewSourceHit;
  probe?: PreviewSourceProbe;
  source?: ProxyPayload['source'];
  proxy: ManagedProxyStatus;
  wantsProbe: boolean;
  wantsEncode: boolean;
  encodeReason?: string;
  addedSeq: number;
}

const MAX_PROBE_CONCURRENCY = 2;
const MAX_ENCODE_CONCURRENCY = 1;
const DEFAULT_PLAYBACK_RESUME_DELAY_MS = 400;

function keyFor(resolution: PreviewProxyResolution, src: string): string {
  return `${resolution}::${src}`;
}

function isPendingStatus(status: ManagedProxyStatus['status']): boolean {
  return status === 'queued' || status === 'probing' || status === 'running';
}

export class PreviewProxyManager {
  private readonly deps: PreviewProxyManagerDependencies;
  private readonly items = new Map<string, InternalItemState>();
  private readonly activeControllers = new Map<string, AbortController>();
  private readonly probeRunningKeys = new Set<string>();
  private readonly encodeRunningKeys = new Set<string>();
  private priorityOrder: string[] = [];
  private activeMode: 'proxy' | 'original' = 'proxy';
  private activeResolution: PreviewProxyResolution;
  private playbackBusy = false;
  private userPaused = false;
  private resumeTimer: ReturnType<typeof setTimeout> | undefined;
  private epoch = 0;
  private seq = 0;

  constructor(deps: PreviewProxyManagerDependencies) {
    this.deps = deps;
    this.activeResolution = deps.getResolution?.() ?? getPreviewProxyResolution();
  }

  private currentResolution(explicit?: PreviewProxyResolution): PreviewProxyResolution {
    if (explicit) return normalizePreviewProxyResolution(explicit);
    return this.deps.getResolution?.() ?? getPreviewProxyResolution();
  }

  private isPaused(): boolean {
    return this.playbackBusy || this.userPaused;
  }

  private pathsFor(hit: PreviewSourceHit, resolution: PreviewProxyResolution) {
    const standardKind = previewProxyKindFor(resolution, false);
    const alphaKind = previewProxyKindFor(resolution, true);
    return {
      probe: this.deps.cachePath(hit.name, hit.source, PREVIEW_PROBE_KIND, 'json'),
      standardProxy: this.deps.cachePath(hit.name, hit.source, standardKind, 'mp4'),
      standardStatus: this.deps.cachePath(hit.name, hit.source, `${standardKind}-status`, 'json'),
      alphaProxy: this.deps.cachePath(hit.name, hit.source, alphaKind, 'webm'),
      alphaStatus: this.deps.cachePath(hit.name, hit.source, `${alphaKind}-status`, 'json'),
    };
  }

  private getOrCreateEntry(src: string, resolution: PreviewProxyResolution): InternalItemState {
    const key = keyFor(resolution, src);
    let entry = this.items.get(key);
    if (!entry) {
      entry = {
        key,
        src,
        resolution,
        forced: false,
        proxy: { status: 'queued', reason: 'pending-probe' },
        wantsProbe: false,
        wantsEncode: false,
        addedSeq: this.seq++,
      };
      this.items.set(key, entry);
    }
    return entry;
  }

  private async refreshItemFromDisk(
    entry: InternalItemState,
    mode: 'proxy' | 'original',
    epochAtStart: number,
  ): Promise<void> {
    if (this.probeRunningKeys.has(entry.key) || this.encodeRunningKeys.has(entry.key)) {
      return;
    }
    const hit = await this.deps.resolveSrc(entry.src);
    if (this.epoch !== epochAtStart) return;
    if (!hit) {
      entry.wantsProbe = false;
      entry.wantsEncode = false;
      entry.proxy = { status: 'not-needed', reason: 'source-unavailable' };
      return;
    }
    const sourceChanged = entry.hit
      && (entry.hit.file !== hit.file || entry.hit.source.size !== hit.source.size || entry.hit.source.mtimeMs !== hit.source.mtimeMs);
    if (sourceChanged) {
      entry.probe = undefined;
      entry.source = undefined;
    }
    entry.hit = hit;
    const paths = this.pathsFor(hit, entry.resolution);

    if (!entry.probe) {
      const cachedProbe = await readCachedProbe(paths.probe);
      if (this.epoch !== epochAtStart) return;
      if (cachedProbe) {
        entry.probe = cachedProbe;
        entry.source = sourcePayload(entry.src, cachedProbe);
      }
    }

    if (entry.probe) {
      const preserveAlpha = Boolean(entry.probe.hasAlpha);
      const proxyPath = preserveAlpha ? paths.alphaProxy : paths.standardProxy;
      const statusPath = preserveAlpha ? paths.alphaStatus : paths.standardStatus;
      const reason = previewProxyReason(entry.probe, entry.forced);
      if (!reason) {
        entry.wantsProbe = false;
        entry.wantsEncode = false;
        entry.proxy = {
          status: 'not-needed',
          reason: preserveAlpha ? 'alpha-channel-preserved' : 'source-compatible',
        };
        return;
      }
      if (!sourceChanged && entry.proxy.status === 'failed' && entry.proxy.reason === 'proxy-playback-failed') {
        entry.wantsProbe = false;
        entry.wantsEncode = false;
        return;
      }
      if (existsSync(proxyPath)) {
        this.deps.touchAccess(proxyPath);
        const previewSrc = await buildProxyFileUrl(entry.src, proxyPath, preserveAlpha, entry.resolution);
        if (this.epoch !== epochAtStart) return;
        entry.wantsProbe = false;
        entry.wantsEncode = false;
        entry.proxy = { status: 'ready', reason, previewSrc };
        return;
      }
      if (!entry.forced) {
        const failed = await previousFailure(statusPath);
        if (this.epoch !== epochAtStart) return;
        if (failed) {
          entry.wantsProbe = false;
          entry.wantsEncode = false;
          entry.proxy = {
            status: 'failed',
            reason: failed.reason,
            error: failed.error,
            friendlyError: failed.friendlyError ?? friendlyProxyError(failed.error),
          };
          return;
        }
      }
      if (mode === 'original' && !entry.forced) {
        entry.wantsProbe = false;
        entry.wantsEncode = false;
        entry.proxy = { status: 'not-needed', reason: 'preview-source-original' };
        return;
      }
      entry.wantsProbe = false;
      entry.wantsEncode = true;
      entry.encodeReason = reason;
      if (entry.proxy.status !== 'running') {
        entry.proxy = { status: 'queued', reason };
      }
      return;
    }

    if (mode === 'original' && !entry.forced) {
      entry.wantsProbe = false;
      entry.wantsEncode = false;
      entry.proxy = { status: 'not-needed', reason: 'preview-source-original' };
      return;
    }
    entry.wantsProbe = true;
    entry.wantsEncode = false;
    if (entry.proxy.status !== 'probing') {
      entry.proxy = { status: 'queued', reason: 'pending-probe' };
    }
  }

  private priorityScore(entry: InternalItemState): number {
    const idx = this.priorityOrder.indexOf(entry.src);
    const base = idx >= 0 ? idx : 1_000_000 + entry.addedSeq;
    return entry.forced ? base - 2_000_000 : base;
  }

  private nextCandidate(predicate: (entry: InternalItemState) => boolean): InternalItemState | null {
    let best: InternalItemState | null = null;
    let bestScore = Infinity;
    for (const entry of this.items.values()) {
      if (entry.resolution !== this.activeResolution && !entry.forced) continue;
      if (!predicate(entry)) continue;
      const score = this.priorityScore(entry);
      if (score < bestScore) {
        bestScore = score;
        best = entry;
      }
    }
    return best;
  }

  private pump(): void {
    if (this.isPaused()) return;
    while (this.probeRunningKeys.size < MAX_PROBE_CONCURRENCY) {
      const next = this.nextCandidate(
        (entry) => entry.wantsProbe && !this.probeRunningKeys.has(entry.key) && !this.encodeRunningKeys.has(entry.key),
      );
      if (!next) break;
      this.startProbe(next);
    }
    while (this.encodeRunningKeys.size < MAX_ENCODE_CONCURRENCY) {
      const next = this.nextCandidate(
        (entry) => entry.wantsEncode && !this.encodeRunningKeys.has(entry.key) && !this.probeRunningKeys.has(entry.key),
      );
      if (!next) break;
      this.startEncode(next);
    }
  }

  private startProbe(entry: InternalItemState): void {
    const epochAtStart = this.epoch;
    const hit = entry.hit;
    if (!hit) {
      entry.wantsProbe = false;
      return;
    }
    const paths = this.pathsFor(hit, entry.resolution);
    const controller = new AbortController();
    this.activeControllers.set(entry.key, controller);
    this.probeRunningKeys.add(entry.key);
    entry.wantsProbe = false;
    entry.proxy = { status: 'probing', reason: 'probing-source' };
    const probeFn = this.deps.probeSource ?? probePreviewSource;

    void (async () => {
      try {
        const cached = await readCachedProbe(paths.probe);
        const probed = cached ?? await probeFn(hit.file, controller.signal);
        if (this.epoch !== epochAtStart || controller.signal.aborted) return;
        if (!cached) {
          await this.deps.atomicBuild(paths.probe, (tmp) => writeFile(tmp, JSON.stringify(probed))).catch(() => undefined);
        }
        entry.probe = probed;
        entry.source = sourcePayload(entry.src, probed);
        this.probeRunningKeys.delete(entry.key);
        await this.refreshItemFromDisk(entry, this.activeMode, epochAtStart);
      } catch (error) {
        if (this.epoch !== epochAtStart || controller.signal.aborted || isTransientProxyError(error, controller.signal)) {
          if (this.epoch === epochAtStart && entry.proxy.status === 'probing') {
            entry.proxy = { status: 'queued', reason: 'pending-probe' };
            entry.wantsProbe = true;
          }
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        const friendlyError = friendlyProxyError(message);
        this.deps.logError(`[preview-proxy-probe] ${entry.src}: ${message}`);
        entry.proxy = { status: 'failed', reason: 'probe-failed', error: message, friendlyError };
      } finally {
        if (this.activeControllers.get(entry.key) === controller) {
          this.activeControllers.delete(entry.key);
        }
        this.probeRunningKeys.delete(entry.key);
        if (this.epoch === epochAtStart) this.pump();
      }
    })();
  }

  private startEncode(entry: InternalItemState): void {
    const epochAtStart = this.epoch;
    const hit = entry.hit;
    const probe = entry.probe;
    if (!hit || !probe) {
      entry.wantsEncode = false;
      return;
    }
    const paths = this.pathsFor(hit, entry.resolution);
    const preserveAlpha = Boolean(probe.hasAlpha);
    const proxyPath = preserveAlpha ? paths.alphaProxy : paths.standardProxy;
    const statusPath = preserveAlpha ? paths.alphaStatus : paths.standardStatus;
    const reason = entry.encodeReason ?? previewProxyReason(probe, entry.forced) ?? 'proxy-required';

    const controller = new AbortController();
    this.activeControllers.set(entry.key, controller);
    this.encodeRunningKeys.add(entry.key);
    entry.wantsEncode = false;
    entry.proxy = { status: 'running', reason, progress: 0 };
    const buildFn = this.deps.buildProxy ?? buildPreviewProxy;
    const release = this.deps.retainPath(proxyPath);

    void (async () => {
      try {
        if (!existsSync(proxyPath)) {
          await this.deps.atomicBuild(proxyPath, (tmp) => buildFn(hit.file, tmp, controller.signal, {
            frameRate: probe.frameRate,
            preserveAlpha,
            sourceCodec: probe.codec,
            resolution: entry.resolution,
            sourceWidth: probe.width,
            sourceHeight: probe.height,
            audioCodec: probe.audioCodec,
            durationMs: probe.durationMs,
            onProgress: (progress) => {
              if (this.epoch === epochAtStart && entry.proxy.status === 'running') {
                entry.proxy = { status: 'running', reason, progress };
              }
            },
          }));
        }
        if (this.epoch !== epochAtStart || controller.signal.aborted) return;
        await unlink(statusPath).catch(() => {});
        this.deps.touchAccess(proxyPath);
        const previewSrc = await buildProxyFileUrl(entry.src, proxyPath, preserveAlpha, entry.resolution);
        if (this.epoch !== epochAtStart) return;
        entry.proxy = { status: 'ready', reason, previewSrc };
      } catch (error) {
        if (this.epoch !== epochAtStart || controller.signal.aborted) return;
        const message = error instanceof Error ? error.message : String(error);
        const friendlyError = friendlyProxyError(message);
        if (!isTransientProxyError(error, controller.signal)) {
          await this.deps.atomicBuild(statusPath, (tmp) => writeFile(tmp, JSON.stringify({
            reason,
            error: message,
            friendlyError,
          }))).catch(() => undefined);
        }
        this.deps.logError(`[preview-proxy] ${entry.src}: ${message}`);
        entry.proxy = { status: 'failed', reason, error: message, friendlyError };
      } finally {
        release();
        if (this.activeControllers.get(entry.key) === controller) {
          this.activeControllers.delete(entry.key);
        }
        this.encodeRunningKeys.delete(entry.key);
        if (this.epoch === epochAtStart) this.pump();
      }
    })();
  }

  private snapshotFor(srcs: readonly string[], resolution: PreviewProxyResolution): ProxySessionSnapshot {
    const items: ManagedProxyItem[] = [];
    let queued = 0;
    let probing = 0;
    let running = 0;
    let ready = 0;
    let failed = 0;
    let skipped = 0;
    let activeSrc: string | null = null;
    let activeProgress: number | null = null;

    for (const src of srcs) {
      const entry = this.items.get(keyFor(resolution, src));
      const proxy: ManagedProxyStatus = entry?.proxy ?? { status: 'not-needed', reason: 'untracked' };
      items.push({
        src,
        ...(entry?.source ? { source: entry.source } : {}),
        proxy,
        forced: Boolean(entry?.forced),
      });
      switch (proxy.status) {
        case 'queued': queued += 1; break;
        case 'probing': probing += 1; break;
        case 'running':
          running += 1;
          if (!activeSrc) {
            activeSrc = src;
            activeProgress = proxy.progress;
          }
          break;
        case 'ready': ready += 1; break;
        case 'failed': failed += 1; break;
        case 'not-needed': skipped += 1; break;
      }
    }

    return {
      paused: this.isPaused(),
      playbackPaused: this.playbackBusy,
      userPaused: this.userPaused,
      resolution,
      summary: {
        total: items.length,
        queued,
        probing,
        running,
        ready,
        failed,
        skipped,
        paused: this.isPaused(),
        playbackPaused: this.playbackBusy,
        userPaused: this.userPaused,
        resolution,
        activeSrc,
        activeProgress,
      },
      items,
    };
  }

  setPlaybackBusy(playing: boolean): void {
    if (playing) {
      if (this.resumeTimer) {
        clearTimeout(this.resumeTimer);
        this.resumeTimer = undefined;
      }
      this.playbackBusy = true;
      return;
    }
    if (!this.playbackBusy && !this.resumeTimer) return;
    if (this.resumeTimer) clearTimeout(this.resumeTimer);
    const delay = this.deps.playbackResumeDelayMs ?? DEFAULT_PLAYBACK_RESUME_DELAY_MS;
    if (delay <= 0) {
      this.playbackBusy = false;
      this.pump();
      return;
    }
    this.resumeTimer = setTimeout(() => {
      this.resumeTimer = undefined;
      this.playbackBusy = false;
      this.pump();
    }, delay);
    this.resumeTimer.unref?.();
  }

  setUserPaused(paused: boolean): void {
    this.userPaused = paused;
    if (!paused) this.pump();
  }

  async syncSession(input: {
    sources: readonly string[];
    activeSources?: readonly string[];
    mode?: 'proxy' | 'original';
    resolution?: PreviewProxyResolution;
    playing?: boolean;
  }): Promise<ProxySessionSnapshot> {
    const epochAtStart = this.epoch;
    const mode = input.mode === 'original' ? 'original' : 'proxy';
    const resolution = this.currentResolution(input.resolution);
    const uniqueSources = [...new Set(input.sources.filter(Boolean))];
    if (input.activeSources) {
      this.deps.setActiveSources(input.activeSources);
    }
    this.activeMode = mode;
    this.activeResolution = resolution;
    this.priorityOrder = uniqueSources;
    if (typeof input.playing === 'boolean') {
      this.setPlaybackBusy(input.playing);
    }

    await Promise.all(uniqueSources.map((src) => {
      const entry = this.getOrCreateEntry(src, resolution);
      return this.refreshItemFromDisk(entry, mode, epochAtStart);
    }));
    this.pump();
    return this.snapshotFor(uniqueSources, resolution);
  }

  getStatus(sources?: readonly string[], resolution?: PreviewProxyResolution): ProxySessionSnapshot {
    const res = this.currentResolution(resolution);
    const list = sources ? [...new Set(sources.filter(Boolean))] : this.priorityOrder;
    return this.snapshotFor(list, res);
  }

  async forceSources(srcs: readonly string[], resolution?: PreviewProxyResolution): Promise<ProxySessionSnapshot> {
    const epochAtStart = this.epoch;
    const res = this.currentResolution(resolution);
    const targets = [...new Set(srcs.filter(Boolean))];
    await Promise.all(targets.map(async (src) => {
      const entry = this.getOrCreateEntry(src, res);
      entry.forced = true;
      const hit = entry.hit ?? await this.deps.resolveSrc(src);
      if (this.epoch !== epochAtStart) return;
      if (hit) {
        entry.hit = hit;
        const paths = this.pathsFor(hit, res);
        await Promise.all([
          unlink(paths.standardStatus).catch(() => {}),
          unlink(paths.alphaStatus).catch(() => {}),
        ]);
      }
      if (!isPendingStatus(entry.proxy.status) && entry.proxy.status !== 'ready') {
        entry.proxy = { status: 'queued', reason: 'forced-by-user' };
      }
      await this.refreshItemFromDisk(entry, 'proxy', epochAtStart);
    }));
    this.pump();
    const snapshotSources = [...new Set([...this.priorityOrder, ...targets])];
    return this.snapshotFor(snapshotSources, res);
  }

  async retrySources(srcs?: readonly string[], resolution?: PreviewProxyResolution): Promise<ProxySessionSnapshot> {
    const epochAtStart = this.epoch;
    const res = this.currentResolution(resolution);
    const targets = srcs?.length
      ? [...new Set(srcs.filter(Boolean))]
      : [...this.items.values()]
          .filter((entry) => entry.resolution === res && entry.proxy.status === 'failed')
          .map((entry) => entry.src);

    await Promise.all(targets.map(async (src) => {
      const entry = this.getOrCreateEntry(src, res);
      const hit = entry.hit ?? await this.deps.resolveSrc(src);
      if (this.epoch !== epochAtStart) return;
      if (hit) {
        entry.hit = hit;
        const paths = this.pathsFor(hit, res);
        const unlinkBrokenProxy = entry.proxy.status === 'failed' && entry.proxy.reason === 'proxy-playback-failed';
        await Promise.all([
          unlink(paths.standardStatus).catch(() => {}),
          unlink(paths.alphaStatus).catch(() => {}),
          ...(unlinkBrokenProxy
            ? [unlink(paths.standardProxy).catch(() => {}), unlink(paths.alphaProxy).catch(() => {})]
            : []),
        ]);
      }
      entry.proxy = { status: 'queued', reason: 'retry' };
      await this.refreshItemFromDisk(entry, entry.forced ? 'proxy' : this.activeMode, epochAtStart);
    }));
    this.pump();
    const snapshotSources = [...new Set([...this.priorityOrder, ...targets])];
    return this.snapshotFor(snapshotSources, res);
  }

  async markPlaybackFailed(
    srcs: readonly string[],
    error = 'proxy playback failed',
    resolution?: PreviewProxyResolution,
  ): Promise<ProxySessionSnapshot> {
    const res = this.currentResolution(resolution);
    const targets = [...new Set(srcs.filter(Boolean))];
    for (const src of targets) {
      const entry = this.getOrCreateEntry(src, res);
      entry.wantsProbe = false;
      entry.wantsEncode = false;
      entry.proxy = {
        status: 'failed',
        reason: 'proxy-playback-failed',
        error,
        friendlyError: '代理视频解码失败，已暂切回原片，可点击重试',
      };
    }
    const snapshotSources = [...new Set([...this.priorityOrder, ...targets])];
    return this.snapshotFor(snapshotSources, res);
  }

  resetAfterCacheClear(): void {
    this.epoch += 1;
    for (const controller of this.activeControllers.values()) {
      controller.abort();
    }
    this.activeControllers.clear();
    this.probeRunningKeys.clear();
    this.encodeRunningKeys.clear();
    this.items.clear();
  }

  dispose(): void {
    if (this.resumeTimer) {
      clearTimeout(this.resumeTimer);
      this.resumeTimer = undefined;
    }
    this.resetAfterCacheClear();
  }
}
