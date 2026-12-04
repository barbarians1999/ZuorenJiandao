import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  getPreviewSourceMode,
  getQualityMode,
  shouldAutoRequestPreviewProxy,
  shouldPreferMasterPreview,
  subscribeQualityMode,
} from './qualityPolicy';
import type { ProjectDoc, TimelineItem, TimelineState } from '../editor/types';
import { resolveTimelineRenderPlan } from '../editor/sequenceGraph';
import { isPreviewable } from './clipPreview';
import { isPlaybackBusy, subscribePlaybackActivity } from './playbackActivity';

export interface PreviewProxySource {
  src: string;
  durationMs: number;
  width: number;
  height: number;
  codec: string;
  longGop: boolean;
  hasAlpha?: boolean;
  hasAudio?: boolean;
}

export type PreviewProxyReadiness =
  | { status: 'not-needed'; reason: string }
  | { status: 'deferred'; reason: string }
  | { status: 'ready'; reason: string; previewSrc: string }
  | { status: 'failed'; reason: string; error: string };

export interface PreviewProxyResponse {
  source: PreviewProxySource;
  proxy: PreviewProxyReadiness;
}

export type PreviewProxyState = Exclude<PreviewProxyReadiness, { status: 'deferred' }>
  | { status: 'loading'; reason: string }
  | { status: 'unavailable'; reason: string };

interface ProxyEntry {
  response: PreviewProxyResponse | null;
  promise: Promise<void> | null;
  controller: AbortController | null;
  listeners: Set<() => void>;
  force: boolean;
  probeOnly: boolean;
}

const proxyEntries = new Map<string, ProxyEntry>();

function proxyEntry(src: string): ProxyEntry {
  let entry = proxyEntries.get(src);
  if (!entry) {
    entry = { response: null, promise: null, controller: null, listeners: new Set(), force: false, probeOnly: false };
    proxyEntries.set(src, entry);
  }
  return entry;
}

function notify(entry: ProxyEntry): void {
  for (const listener of entry.listeners) listener();
}

async function responseError(response: Response): Promise<string> {
  const body = await response.json().catch(() => null) as { error?: unknown } | null;
  return typeof body?.error === 'string' ? body.error : `preview proxy request failed (${response.status})`;
}

function failedResponse(src: string, error: unknown): PreviewProxyResponse {
  return {
    source: { src, durationMs: 0, width: 0, height: 0, codec: '', longGop: false },
    proxy: {
      status: 'failed',
      reason: 'proxy-request-failed',
      error: error instanceof Error ? error.message : String(error),
    },
  };
}

function isUpgradeableNotNeeded(proxy: PreviewProxyReadiness | undefined): boolean {
  return proxy?.status === 'not-needed' && proxy.reason !== 'alpha-channel-preserved';
}

const silentPreviewUrls = new Set<string>();
const alphaPreviewUrls = new Set<string>();
let metaVersion = 0;
const metaListeners = new Set<() => void>();

function emitPreviewMeta(): void {
  metaVersion += 1;
  for (const listener of metaListeners) listener();
}

export function subscribePreviewSourceMeta(listener: () => void): () => void {
  metaListeners.add(listener);
  return () => { metaListeners.delete(listener); };
}

export function getPreviewSourceMetaVersion(): number {
  return metaVersion;
}

function recordAudioPresence(src: string, response: PreviewProxyResponse | null): void {
  const hasAudio = response?.source.hasAudio;
  const previewSrc = response?.proxy.status === 'ready' ? response.proxy.previewSrc : undefined;
  let changed = false;
  if (hasAudio === false) {
    if (!silentPreviewUrls.has(src)) { silentPreviewUrls.add(src); changed = true; }
    if (previewSrc && !silentPreviewUrls.has(previewSrc)) { silentPreviewUrls.add(previewSrc); changed = true; }
  } else if (hasAudio === true) {
    if (silentPreviewUrls.delete(src)) changed = true;
    if (previewSrc && silentPreviewUrls.delete(previewSrc)) changed = true;
  }
  if (changed) emitPreviewMeta();
}

function recordAlphaPresence(src: string, response: PreviewProxyResponse | null): void {
  const hasAlpha = response?.source.hasAlpha;
  const previewSrc = response?.proxy.status === 'ready' ? response.proxy.previewSrc : undefined;
  let changed = false;
  if (hasAlpha === true) {
    if (!alphaPreviewUrls.has(src)) { alphaPreviewUrls.add(src); changed = true; }
    if (previewSrc && !alphaPreviewUrls.has(previewSrc)) { alphaPreviewUrls.add(previewSrc); changed = true; }
  } else if (hasAlpha === false) {
    if (alphaPreviewUrls.delete(src)) changed = true;
    if (previewSrc && alphaPreviewUrls.delete(previewSrc)) changed = true;
  }
  if (changed) emitPreviewMeta();
}

export function isPreviewSourceSilent(src: string | undefined): boolean {
  return Boolean(src && silentPreviewUrls.has(src));
}

export function isPreviewSourceAlpha(src: string | undefined): boolean {
  if (!src) return false;
  if (alphaPreviewUrls.has(src)) return true;
  const withoutHash = src.split('#')[0] ?? src;
  const [base = '', query = ''] = withoutHash.split('?');
  if (/(?:^|&)format=webm(?:&|$)/i.test(query)) return true;
  return base.toLowerCase().endsWith('.webm');
}

export function isBrowserPlayableNativeVideo(src: string | undefined): boolean {
  if (!src) return false;
  const withoutHash = src.split('#')[0] ?? src;
  const [base = ''] = withoutHash.split('?');
  const lower = base.toLowerCase();
  if (lower.startsWith('blob:') || lower.startsWith('data:video/mp4') || lower.startsWith('data:video/webm')) return true;
  if (lower === '/api/preview-proxy-file') return true;
  return lower.endsWith('.mp4') || lower.endsWith('.m4v') || lower.endsWith('.webm') || lower.endsWith('.ogv');
}

export function isBrowserPlayableNativeAlpha(src: string | undefined): boolean {
  if (!src || !isPreviewSourceAlpha(src)) return false;
  const withoutHash = src.split('#')[0] ?? src;
  const [base = '', query = ''] = withoutHash.split('?');
  if (/(?:^|&)format=webm(?:&|$)/i.test(query)) return true;
  if (/\.(?:mov|avi|mxf|mkv)$/i.test(base)) return false;
  return true;
}

export function usePreviewSourceSilent(src: string | undefined): boolean {
  useSyncExternalStore(subscribePreviewSourceMeta, getPreviewSourceMetaVersion, getPreviewSourceMetaVersion);
  return isPreviewSourceSilent(src);
}

export function usePreviewSourceAlpha(src: string | undefined): boolean {
  useSyncExternalStore(subscribePreviewSourceMeta, getPreviewSourceMetaVersion, getPreviewSourceMetaVersion);
  return isPreviewSourceAlpha(src);
}

const MAX_AUTO_PROXY_CONCURRENCY = 1;
const MAX_AUTO_PROBE_CONCURRENCY = 2;
const AUTO_PROXY_WINDOW_LIMIT = 24;
const pendingAutoProxies = new Map<string, () => void>();
const pendingAutoProbes = new Map<string, () => void>();
let activeAutoProxies = 0;
let activeAutoProbes = 0;

function startNextAutoProxy(): void {
  if (isPlaybackBusy() || activeAutoProxies >= MAX_AUTO_PROXY_CONCURRENCY) return;
  const next = pendingAutoProxies.entries().next().value as [string, () => void] | undefined;
  if (!next) return;
  pendingAutoProxies.delete(next[0]);
  next[1]();
}

function startNextAutoProbe(): void {
  if (isPlaybackBusy() || activeAutoProbes >= MAX_AUTO_PROBE_CONCURRENCY) return;
  const next = pendingAutoProbes.entries().next().value as [string, () => void] | undefined;
  if (!next) return;
  pendingAutoProbes.delete(next[0]);
  next[1]();
}

subscribePlaybackActivity(() => {
  if (!isPlaybackBusy()) {
    startNextAutoProbe();
    startNextAutoProxy();
  }
});

function reprioritizeMap(map: Map<string, () => void>, orderedSources: readonly string[]): void {
  if (map.size <= 1) return;
  const reordered = new Map<string, () => void>();
  for (const src of orderedSources) {
    const start = map.get(src);
    if (start) {
      reordered.set(src, start);
      map.delete(src);
    }
  }
  for (const [src, start] of map) {
    reordered.set(src, start);
  }
  map.clear();
  for (const [src, start] of reordered) {
    map.set(src, start);
  }
}

function reprioritizePendingAutoProxies(orderedSources: readonly string[]): void {
  reprioritizeMap(pendingAutoProxies, orderedSources);
  reprioritizeMap(pendingAutoProbes, orderedSources);
}

function enqueueQueuedRequest<T>(
  queue: Map<string, () => void>,
  isFull: () => boolean,
  onStart: () => void,
  onDone: () => void,
  src: string,
  signal: AbortSignal,
  task: () => Promise<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      if (queue.get(src) === start) queue.delete(src);
      reject(signal.reason);
    };
    const start = () => {
      signal.removeEventListener('abort', onAbort);
      onStart();
      void Promise.resolve().then(task).then(resolve, reject).finally(onDone);
    };
    queue.set(src, start);
    signal.addEventListener('abort', onAbort, { once: true });
    if (!isFull()) {
      const next = queue.entries().next().value as [string, () => void] | undefined;
      if (next) {
        queue.delete(next[0]);
        next[1]();
      }
    }
  });
}

function enqueueAutoProxy<T>(src: string, signal: AbortSignal, task: () => Promise<T>): Promise<T> {
  return enqueueQueuedRequest(
    pendingAutoProxies,
    () => isPlaybackBusy() || activeAutoProxies >= MAX_AUTO_PROXY_CONCURRENCY,
    () => { activeAutoProxies += 1; },
    () => { activeAutoProxies -= 1; startNextAutoProxy(); },
    src,
    signal,
    task,
  );
}

function enqueueAutoProbe<T>(src: string, signal: AbortSignal, task: () => Promise<T>): Promise<T> {
  return enqueueQueuedRequest(
    pendingAutoProbes,
    () => isPlaybackBusy() || activeAutoProbes >= MAX_AUTO_PROBE_CONCURRENCY,
    () => { activeAutoProbes += 1; },
    () => { activeAutoProbes -= 1; startNextAutoProbe(); },
    src,
    signal,
    task,
  );
}

async function loadProxy(src: string, force: boolean, entry: ProxyEntry, retry = false, probeOnly = false): Promise<void> {
  if (entry.promise) {
    await entry.promise;
    const needsUpgrade = (force && !entry.force && isUpgradeableNotNeeded(entry.response?.proxy))
      || (!probeOnly && entry.probeOnly && entry.response?.proxy.status === 'deferred');
    if (needsUpgrade) await loadProxy(src, force, entry, false, false);
    return;
  }
  const hasUsableCached = !retry && entry.response && (
    probeOnly
    || (entry.response.proxy.status !== 'deferred' && (!force || !isUpgradeableNotNeeded(entry.response.proxy)))
  );
  if (hasUsableCached) return;
  const effectiveProbeOnly = !force && !retry && probeOnly;
  entry.force = force;
  entry.probeOnly = effectiveProbeOnly;
  entry.response = null;
  notify(entry);
  const query = `src=${encodeURIComponent(src)}${force ? '&force=1' : ''}${retry ? '&retry=1' : ''}${effectiveProbeOnly ? '&probeOnly=1' : ''}`;
  const controller = new AbortController();
  entry.controller = controller;
  const runFetch = () => fetch(`/api/preview-proxy?${query}`, { signal: controller.signal });
  const request = (force || retry)
    ? runFetch()
    : effectiveProbeOnly
      ? enqueueAutoProbe(src, controller.signal, runFetch)
      : enqueueAutoProxy(src, controller.signal, runFetch);
  entry.promise = request
    .then(async (response) => {
      if (!response.ok) throw new Error(await responseError(response));
      entry.response = await response.json() as PreviewProxyResponse;
      recordAudioPresence(src, entry.response);
      recordAlphaPresence(src, entry.response);
    })
    .catch((error) => {
      if (!controller.signal.aborted) entry.response = failedResponse(src, error);
    })
    .finally(() => {
      if (entry.controller === controller) entry.controller = null;
      entry.promise = null;
      notify(entry);
    });
  await entry.promise;
}

export function requestPreviewProxy(src: string, force = false, retry = false, probeOnly = false): Promise<void> {
  if (!isPreviewable(src)) return Promise.resolve();
  return loadProxy(src, force, proxyEntry(src), retry, probeOnly);
}

/** Explicit user action only: failed results remain cached until this is called. */
export function retryPreviewProxy(src: string): Promise<void> {
  return requestPreviewProxy(src, true, true);
}

export function reportPreviewPlaybackFailure(src: string, error = 'preview media failed to play'): void {
  if (!isPreviewable(src)) return;
  const entry = proxyEntry(src);
  if (entry.response?.proxy.status !== 'ready') {
    if (entry.response?.proxy.status !== 'failed') void requestPreviewProxy(src, true);
    return;
  }
  entry.response = {
    ...entry.response,
    proxy: { status: 'failed', reason: 'proxy-playback-failed', error },
  };
  notify(entry);
}

export function mediaPosterUrl(src: string | undefined): string | undefined {
  return isPreviewable(src) ? `/api/media-poster?src=${encodeURIComponent(src)}` : undefined;
}

export function previewProxyState(src: string | undefined, autoRequest = shouldAutoRequestPreviewProxy()): PreviewProxyState {
  if (!isPreviewable(src)) return { status: 'unavailable', reason: 'non-local-source' };
  const entry = proxyEntry(src);
  if (!entry.response) {
    if (!autoRequest) return { status: 'not-needed', reason: 'preview-source-original' };
    return entry.promise && !entry.probeOnly
      ? { status: 'loading', reason: 'checking-source' }
      : { status: 'not-needed', reason: 'deferred-offscreen' };
  }
  if (entry.response.proxy.status === 'deferred') {
    return { status: 'not-needed', reason: entry.response.proxy.reason };
  }
  return entry.response.proxy;
}

const stateFor = previewProxyState;

function subscribe(sources: readonly string[], listener: () => void): () => void {
  for (const src of sources) proxyEntry(src).listeners.add(listener);
  return () => {
    for (const src of sources) {
      const entry = proxyEntries.get(src);
      if (!entry) continue;
      entry.listeners.delete(listener);
      if (!entry.listeners.size && entry.promise) {
        entry.controller?.abort();
        if (proxyEntries.get(src) === entry) proxyEntries.delete(src);
      }
    }
  };
}

function useQualitySnapshot() {
  // Separate stable snapshots: getSnapshot must return a cached value, or
  // useSyncExternalStore re-renders forever on every new object literal.
  const mode = useSyncExternalStore(subscribeQualityMode, getQualityMode, getQualityMode);
  const preview = useSyncExternalStore(subscribeQualityMode, getPreviewSourceMode, getPreviewSourceMode);
  return { mode, preview };
}

const EMPTY_SOURCES: string[] = [];

function useStableSources(sources: readonly string[]): string[] {
  const key = sources.join('\u0000');
  return useMemo(() => (key ? key.split('\u0000') : EMPTY_SOURCES), [key]);
}

/**
 * Order previewable video sources by proximity to `priorityFrame` (clips under the
 * playhead first, then upcoming clips in timeline order, then earlier clips, then
 * secondary nested sequences) so large opening/upcoming videos never stall behind
 * alphabetically earlier far-away clips.
 */
export function orderPreviewVideoSources(
  items: readonly TimelineItem[],
  priorityFrame = 0,
  extraItems: readonly TimelineItem[] = [],
): string[] {
  const anchor = Number.isFinite(priorityFrame) ? Math.max(0, priorityFrame) : 0;
  const primaryStats = new Map<string, { score: number; firstStart: number }>();
  for (const item of items) {
    if (item.kind !== 'video' || !isPreviewable(item.src)) continue;
    const src = item.src!;
    const start = item.startFrame;
    const end = start + Math.max(1, item.durationInFrames);
    const score = start <= anchor && end > anchor
      ? 0
      : start >= anchor
        ? start - anchor
        : 1_000_000_000 + (anchor - end);
    const existing = primaryStats.get(src);
    if (!existing) {
      primaryStats.set(src, { score, firstStart: start });
    } else {
      if (score < existing.score) existing.score = score;
      if (start < existing.firstStart) existing.firstStart = start;
    }
  }
  const ordered = [...primaryStats.entries()]
    .sort((a, b) => (a[1].score - b[1].score) || (a[1].firstStart - b[1].firstStart) || a[0].localeCompare(b[0]))
    .map(([src]) => src);

  if (extraItems.length) {
    const extraStats = new Map<string, number>();
    for (const item of extraItems) {
      if (item.kind !== 'video' || !isPreviewable(item.src)) continue;
      const src = item.src!;
      if (primaryStats.has(src)) continue;
      const existing = extraStats.get(src);
      if (existing === undefined || item.startFrame < existing) {
        extraStats.set(src, item.startFrame);
      }
    }
    const orderedExtra = [...extraStats.entries()]
      .sort((a, b) => (a[1] - b[1]) || a[0].localeCompare(b[0]))
      .map(([src]) => src);
    ordered.push(...orderedExtra);
  }
  return ordered;
}

function useProxySources(
  subscriptionSources: readonly string[],
  orderedSources: readonly string[],
  playing = false,
): number {
  const [revision, setRevision] = useState(0);
  const quality = useQualitySnapshot();
  useEffect(() => {
    const bump = () => setRevision((value) => value + 1);
    return subscribe(subscriptionSources, bump);
  }, [subscriptionSources]);
  useEffect(() => {
    // Only fetch proxies when idle/paused and policy/source mode expects them.
    // Defer background auto-proxy probing slightly so initial video, poster, and waveform requests win connection slots.
    if (playing || !shouldAutoRequestPreviewProxy(quality.mode, quality.preview) || !orderedSources.length) return undefined;
    const force = quality.preview === 'proxy';
    if (force) {
      for (const src of orderedSources) void requestPreviewProxy(src, true);
      return undefined;
    }
    reprioritizePendingAutoProxies(orderedSources);
    const timer = window.setTimeout(() => {
      reprioritizePendingAutoProxies(orderedSources);
      orderedSources.forEach((src, index) => {
        void requestPreviewProxy(src, false, false, index >= AUTO_PROXY_WINDOW_LIMIT);
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [orderedSources, playing, quality.mode, quality.preview]);
  // Re-resolve preview src when quality/preview-source mode flips even if proxy cache is quiet.
  useEffect(() => {
    setRevision((value) => value + 1);
  }, [quality.mode, quality.preview]);
  return revision;
}

function sameUrlMap(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) {
    if (b.get(key) !== value) return false;
  }
  return true;
}

function hasReadyForcedProxy(src: string): boolean {
  const entry = proxyEntries.get(src);
  return Boolean(entry?.force && entry.response?.proxy.status === 'ready');
}

export function resolvePreviewSrc(src: string | undefined, proxy: PreviewProxyState): string | undefined {
  if (shouldPreferMasterPreview() && src) return src;
  return proxy.status === 'ready' ? proxy.previewSrc : src;
}

/** Derive a view document, never write proxy URLs back into persisted editing state. */
export function projectForPreview(project: ProjectDoc, sources: ReadonlyMap<string, string>): ProjectDoc {
  return { ...project, timelines: project.timelines.map((timeline) => ({ ...timeline,
    items: timeline.items.map((item) => {
      const src = item.kind === 'video' && item.src ? sources.get(item.src) : undefined;
      return src && src !== item.src ? { ...item, src } : item;
    }),
  })) };
}

export function usePreviewMediaSource(src: string | undefined, enabled = true) {
  const rawSource = isPreviewable(src) ? src : '';
  const source = enabled ? rawSource : '';
  const sources = useMemo(() => source ? [source] : [], [source]);
  const revision = useProxySources(sources, sources);
  const proxy = stateFor(source || undefined, shouldAutoRequestPreviewProxy());
  const previewSrc = resolvePreviewSrc(src, proxy);
  return {
    sourceSrc: src,
    previewSrc,
    posterSrc: mediaPosterUrl(rawSource || undefined),
    proxy,
    requestFallback: useCallback(() => {
      if (source) reportPreviewPlaybackFailure(source);
    }, [source]),
    revision,
  };
}

export function memoizePreviewTimelineState(
  previous: { input: TimelineState; urls: Map<string, string>; output: TimelineState } | null,
  state: TimelineState,
  urls: Map<string, string>,
): { input: TimelineState; urls: Map<string, string>; output: TimelineState } {
  if (previous && previous.input === state && sameUrlMap(previous.urls, urls)) {
    return previous;
  }
  const output: TimelineState = {
    ...state,
    items: state.items.map((item) => {
      if (item.kind !== 'video' || !item.src) return item;
      const previewSrc = urls.get(item.src);
      return previewSrc && previewSrc !== item.src ? { ...item, src: previewSrc } : item;
    }),
  };
  return { input: state, urls, output };
}

export function memoizePreviewProjectDoc(
  previous: { input: ProjectDoc; urls: Map<string, string>; output: ProjectDoc } | null,
  project: ProjectDoc,
  urls: Map<string, string>,
): { input: ProjectDoc; urls: Map<string, string>; output: ProjectDoc } {
  if (previous && previous.input === project && sameUrlMap(previous.urls, urls)) {
    return previous;
  }
  return { input: project, urls, output: projectForPreview(project, urls) };
}

export function usePreviewTimelineState(
  state: TimelineState,
  options?: { playing?: boolean; priorityFrame?: number },
) {
  const playing = options?.playing ?? false;
  const priorityFrame = options?.priorityFrame ?? 0;
  const rawOrderedSources = useMemo(
    () => orderPreviewVideoSources(state.items, priorityFrame),
    [state.items, priorityFrame],
  );
  const orderedSources = useStableSources(rawOrderedSources);
  const rawSubscriptionSources = useMemo(() => [...orderedSources].sort(), [orderedSources]);
  const subscriptionSources = useStableSources(rawSubscriptionSources);
  const revision = useProxySources(subscriptionSources, orderedSources, playing);
  const resolvedCacheRef = useRef<Map<string, string>>(new Map());
  const memoRef = useRef<{ input: TimelineState; urls: Map<string, string>; output: TimelineState } | null>(null);
  const previewState = useMemo<TimelineState>(() => {
    void revision; // recompute when the proxy cache bumps (proxies live in module state)
    const nextCache = new Map<string, string>();
    const autoRequest = shouldAutoRequestPreviewProxy();
    for (const src of orderedSources) {
      if (playing && resolvedCacheRef.current.has(src) && !hasReadyForcedProxy(src)) {
        nextCache.set(src, resolvedCacheRef.current.get(src)!);
      } else {
        const proxy = stateFor(src, autoRequest);
        nextCache.set(src, resolvePreviewSrc(src, proxy) ?? src);
      }
    }
    resolvedCacheRef.current = nextCache;
    memoRef.current = memoizePreviewTimelineState(memoRef.current, state, nextCache);
    return memoRef.current.output;
  }, [state, orderedSources, revision, playing]);
  const proxies = orderedSources.map((src) => ({ src, proxy: stateFor(src, shouldAutoRequestPreviewProxy()) }));
  return {
    state: previewState,
    proxies,
    requestFallback: (src: string) => { reportPreviewPlaybackFailure(src); },
  };
}

/** Resolve preview proxies across the complete reachable nested-sequence graph. */
export function usePreviewProjectDoc(
  project: ProjectDoc,
  timelineId: string,
  options?: { playing?: boolean; priorityFrame?: number },
) {
  const playing = options?.playing ?? false;
  const priorityFrame = options?.priorityFrame ?? 0;
  const plan = useMemo(() => resolveTimelineRenderPlan(project, timelineId), [project, timelineId]);
  const reachable = useMemo(() => new Set(plan.timelineIds), [plan.timelineIds]);
  const activeTimeline = useMemo(
    () => project.timelines.find((timeline) => timeline.id === timelineId),
    [project.timelines, timelineId],
  );
  const rawOrderedSources = useMemo(() => orderPreviewVideoSources(
    activeTimeline?.items ?? [],
    priorityFrame,
    project.timelines
      .filter((timeline) => timeline.id !== timelineId && reachable.has(timeline.id))
      .flatMap((timeline) => timeline.items),
  ), [activeTimeline, priorityFrame, project.timelines, timelineId, reachable]);
  const orderedSources = useStableSources(rawOrderedSources);
  const rawSubscriptionSources = useMemo(() => [...orderedSources].sort(), [orderedSources]);
  const subscriptionSources = useStableSources(rawSubscriptionSources);
  const revision = useProxySources(subscriptionSources, orderedSources, playing);
  const resolvedCacheRef = useRef<Map<string, string>>(new Map());
  const memoRef = useRef<{ input: ProjectDoc; urls: Map<string, string>; output: ProjectDoc } | null>(null);
  const previewProject = useMemo<ProjectDoc>(() => {
    void revision; // recompute when the proxy cache bumps (proxies live in module state)
    const nextCache = new Map<string, string>();
    const autoRequest = shouldAutoRequestPreviewProxy();
    for (const src of orderedSources) {
      if (playing && resolvedCacheRef.current.has(src) && !hasReadyForcedProxy(src)) {
        nextCache.set(src, resolvedCacheRef.current.get(src)!);
      } else {
        nextCache.set(src, resolvePreviewSrc(src, stateFor(src, autoRequest)) ?? src);
      }
    }
    resolvedCacheRef.current = nextCache;
    memoRef.current = memoizePreviewProjectDoc(memoRef.current, project, nextCache);
    return memoRef.current.output;
  }, [project, revision, orderedSources, playing]);
  const state = previewProject.timelines.find((timeline) => timeline.id === timelineId)!;
  return {
    project: previewProject,
    state,
    plan,
    proxies: orderedSources.map((src) => ({ src, proxy: stateFor(src, shouldAutoRequestPreviewProxy()) })),
    requestFallback: (src: string) => { reportPreviewPlaybackFailure(src); },
  };
}
