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
  | { status: 'failed'; reason: string; error: string; friendlyError?: string };

export interface PreviewProxyResponse {
  source: PreviewProxySource;
  proxy: PreviewProxyReadiness;
}

export type PreviewProxyState = Exclude<PreviewProxyReadiness, { status: 'deferred' }>
  | { status: 'loading'; reason: string; phase?: 'queued' | 'probing' | 'running'; progress?: number }
  | { status: 'unavailable'; reason: string };

export interface PreviewProxySessionSummary {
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
  resolution: '720p' | '540p';
  activeSrc: string | null;
  activeProgress: number | null;
}

type ServerManagedProxyStatus =
  | { status: 'not-needed'; reason: string }
  | { status: 'queued'; reason: string }
  | { status: 'probing'; reason: string }
  | { status: 'running'; reason: string; progress: number }
  | { status: 'ready'; reason: string; previewSrc: string }
  | { status: 'failed'; reason: string; error: string; friendlyError?: string };

interface ServerManagedProxyItem {
  src: string;
  source?: PreviewProxySource;
  proxy: ServerManagedProxyStatus;
  forced?: boolean;
}

interface ServerProxySnapshot {
  paused: boolean;
  playbackPaused: boolean;
  userPaused: boolean;
  resolution: '720p' | '540p';
  summary: PreviewProxySessionSummary;
  items: ServerManagedProxyItem[];
}

interface ProxyEntry {
  response: PreviewProxyResponse | null;
  loadingState: { status: 'loading'; reason: string; phase?: 'queued' | 'probing' | 'running'; progress?: number } | null;
  promise: Promise<void> | null;
  controller: AbortController | null;
  listeners: Set<() => void>;
  force: boolean;
  probeOnly: boolean;
  signature: string;
}

const proxyEntries = new Map<string, ProxyEntry>();
const hardFailedPlaybackSrcs = new Set<string>();
const brokenProxyUrls = new Map<string, string>();

function proxyEntry(src: string): ProxyEntry {
  let entry = proxyEntries.get(src);
  if (!entry) {
    entry = {
      response: null,
      loadingState: null,
      promise: null,
      controller: null,
      listeners: new Set(),
      force: false,
      probeOnly: false,
      signature: '',
    };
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
      friendlyError: '请求后台代理失败，可点击重试或直接播原片',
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
const POLL_INTERVAL_MS = 1200;
const pendingAutoProxies = new Map<string, () => void>();
const pendingAutoProbes = new Map<string, () => void>();
let activeAutoProxies = 0;
let activeAutoProbes = 0;

const DEFAULT_SESSION_SUMMARY: PreviewProxySessionSummary = {
  total: 0,
  queued: 0,
  probing: 0,
  running: 0,
  ready: 0,
  failed: 0,
  skipped: 0,
  paused: false,
  playbackPaused: false,
  userPaused: false,
  resolution: '720p',
  activeSrc: null,
  activeProgress: null,
};

let sessionSummary: PreviewProxySessionSummary = DEFAULT_SESSION_SUMMARY;
const summaryListeners = new Set<() => void>();
let activeProjectSources: string[] = [];
const singlePreviewSources = new Map<string, number>();
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let syncInFlight = false;
let syncDirty = false;
let sessionRevision = 0;
let lastSentPlaybackBusy: boolean | null = null;

function emitSessionSummary(): void {
  for (const listener of summaryListeners) listener();
}

export function subscribeProxySessionSummary(listener: () => void): () => void {
  summaryListeners.add(listener);
  return () => { summaryListeners.delete(listener); };
}

export function getProxySessionSummary(): PreviewProxySessionSummary {
  return sessionSummary;
}

export function usePreviewProxySummary(): PreviewProxySessionSummary {
  return useSyncExternalStore(subscribeProxySessionSummary, getProxySessionSummary, getProxySessionSummary);
}

function stopAsyncPoll(): void {
  if (pollTimer !== null) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

function currentTrackedSources(): string[] {
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const src of activeProjectSources) {
    if (!seen.has(src)) {
      seen.add(src);
      merged.push(src);
    }
  }
  for (const src of singlePreviewSources.keys()) {
    if (!seen.has(src)) {
      seen.add(src);
      merged.push(src);
    }
  }
  return merged;
}

function statusSignature(status: ServerManagedProxyStatus, forced: boolean): string {
  if (status.status === 'ready') return `ready:${status.previewSrc}:${forced}`;
  if (status.status === 'running') return `running:${status.progress}:${forced}`;
  if (status.status === 'failed') return `failed:${status.reason}:${status.error}:${forced}`;
  return `${status.status}:${status.reason}:${forced}`;
}

function applyServerSnapshot(snapshot: ServerProxySnapshot, expectedRevision: number): void {
  if (expectedRevision !== sessionRevision) return;
  if (!snapshot || typeof snapshot !== 'object' || !snapshot.summary || !Array.isArray(snapshot.items)) return;

  sessionSummary = snapshot.summary;
  emitSessionSummary();

  for (const item of snapshot.items) {
    const entry = proxyEntry(item.src);
    const forced = Boolean(item.forced);
    // Never let a stale server sync resurrect the exact proxy URL that already failed playback.
    if (item.proxy.status === 'ready' && brokenProxyUrls.get(item.src) === item.proxy.previewSrc) {
      continue;
    }
    const nextSig = statusSignature(item.proxy, forced);
    const changed = entry.signature !== nextSig;
    entry.signature = nextSig;
    entry.force = forced;

    if (item.proxy.status === 'queued' || item.proxy.status === 'probing' || item.proxy.status === 'running') {
      entry.loadingState = {
        status: 'loading',
        reason: item.proxy.reason,
        phase: item.proxy.status,
        ...(item.proxy.status === 'running' ? { progress: item.proxy.progress } : {}),
      };
      entry.response = null;
    } else {
      entry.loadingState = null;
      entry.response = {
        source: item.source ?? entry.response?.source ?? {
          src: item.src, durationMs: 0, width: 0, height: 0, codec: '', longGop: false,
        },
        proxy: item.proxy,
      };
      if (item.proxy.status === 'ready') {
        hardFailedPlaybackSrcs.delete(item.src);
        brokenProxyUrls.delete(item.src);
      }
      recordAudioPresence(item.src, entry.response);
      recordAlphaPresence(item.src, entry.response);
    }
    if (changed) notify(entry);
  }

  scheduleAsyncPollIfNeeded(snapshot.summary);
}

function scheduleAsyncPollIfNeeded(summary: PreviewProxySessionSummary): void {
  stopAsyncPoll();
  const pendingCount = summary.queued + summary.probing + summary.running;
  if (pendingCount <= 0 || summary.userPaused || isPlaybackBusy()) return;
  if (typeof globalThis.fetch !== 'function') return;
  const revAtSchedule = sessionRevision;
  pollTimer = setTimeout(() => {
    pollTimer = null;
    void pollAsyncProxyStatus(revAtSchedule);
  }, POLL_INTERVAL_MS);
}

async function pollAsyncProxyStatus(expectedRevision: number): Promise<void> {
  if (expectedRevision !== sessionRevision || typeof globalThis.fetch !== 'function') return;
  const sources = currentTrackedSources();
  if (!sources.length) return;
  try {
    const response = await fetch('/api/preview-proxy/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sources }),
    });
    if (!response.ok) return;
    const snapshot = await response.json() as ServerProxySnapshot;
    applyServerSnapshot(snapshot, expectedRevision);
  } catch {
    // Ignore transient poll errors; next sync or user action will recover.
  }
}

async function runAsyncSyncNow(): Promise<void> {
  if (typeof globalThis.fetch !== 'function') return;
  if (syncInFlight) {
    syncDirty = true;
    return;
  }
  const sources = currentTrackedSources();
  if (!sources.length) {
    stopAsyncPoll();
    sessionSummary = DEFAULT_SESSION_SUMMARY;
    emitSessionSummary();
    return;
  }
  syncInFlight = true;
  const revAtStart = sessionRevision;
  try {
    const response = await fetch('/api/preview-proxy/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sources,
        ...(activeProjectSources.length ? { activeSources: activeProjectSources } : {}),
        mode: getPreviewSourceMode(),
        playing: isPlaybackBusy(),
      }),
    });
    if (!response.ok) return;
    const snapshot = await response.json() as ServerProxySnapshot;
    applyServerSnapshot(snapshot, revAtStart);
  } catch {
    // Ignore sync errors in offline/mocked environments.
  } finally {
    syncInFlight = false;
    if (syncDirty) {
      syncDirty = false;
      void runAsyncSyncNow();
    }
  }
}

function scheduleAsyncSync(delayMs = 150): void {
  if (syncTimer !== null) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void runAsyncSyncNow();
  }, delayMs);
}

async function sendProxyControl(payload: Record<string, unknown>): Promise<void> {
  if (typeof globalThis.fetch !== 'function') return;
  const revAtStart = sessionRevision;
  try {
    const response = await fetch('/api/preview-proxy/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) return;
    const snapshot = await response.json() as ServerProxySnapshot;
    applyServerSnapshot(snapshot, revAtStart);
  } catch {
    // Ignore transient control error
  }
}

export function forcePreviewProxy(srcs: string | readonly string[]): Promise<void> {
  const list = (typeof srcs === 'string' ? [srcs] : [...srcs]).filter(isPreviewable);
  if (!list.length) return Promise.resolve();
  for (const src of list) {
    const entry = proxyEntry(src);
    entry.force = true;
    entry.loadingState = { status: 'loading', reason: 'forced-by-user', phase: 'queued' };
    notify(entry);
  }
  return sendProxyControl({ action: 'force', srcs: list });
}

export function retryPreviewProxies(srcs?: readonly string[]): Promise<void> {
  const list = srcs?.filter(isPreviewable);
  if (list?.length) {
    for (const src of list) brokenProxyUrls.delete(src);
  } else {
    brokenProxyUrls.clear();
  }
  return sendProxyControl({ action: 'retry', ...(list?.length ? { srcs: list } : {}) });
}

export function setBackgroundProxyPaused(paused: boolean): Promise<void> {
  if (paused) stopAsyncPoll();
  return sendProxyControl({ action: paused ? 'pause' : 'resume' });
}

export function resetClientPreviewProxyCache(): void {
  sessionRevision += 1;
  stopAsyncPoll();
  if (syncTimer !== null) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  hardFailedPlaybackSrcs.clear();
  brokenProxyUrls.clear();
  for (const entry of proxyEntries.values()) {
    entry.controller?.abort();
    entry.controller = null;
    entry.promise = null;
    entry.response = null;
    entry.loadingState = null;
    entry.force = false;
    entry.signature = '';
    notify(entry);
  }
  sessionSummary = DEFAULT_SESSION_SUMMARY;
  emitSessionSummary();
  if (currentTrackedSources().length) {
    scheduleAsyncSync(50);
  }
}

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
  const busy = isPlaybackBusy();
  if (!busy) {
    startNextAutoProbe();
    startNextAutoProxy();
  }
  if (lastSentPlaybackBusy !== busy && currentTrackedSources().length > 0) {
    lastSentPlaybackBusy = busy;
    if (busy) stopAsyncPoll();
    void sendProxyControl({ action: 'playback', playing: busy });
  }
});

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
  brokenProxyUrls.delete(src);
  return requestPreviewProxy(src, true, true);
}

export function reportPreviewPlaybackFailure(src: string, error = 'preview media failed to play'): void {
  if (!isPreviewable(src)) return;
  const entry = proxyEntry(src);
  const isStallOnly = error === 'video-decode-stalled';
  if (entry.response?.proxy.status !== 'ready') {
    if (!isStallOnly) hardFailedPlaybackSrcs.add(src);
    if (entry.response?.proxy.status !== 'failed' && !entry.force) {
      void forcePreviewProxy(src);
    }
    return;
  }
  // Never permanently kill a healthy ready proxy because of a single transient stall/seek jitter.
  if (isStallOnly) {
    console.warn(`[preview-proxy] transient decode stall on ready proxy for ${src}; keeping ready proxy`);
    return;
  }
  hardFailedPlaybackSrcs.add(src);
  brokenProxyUrls.set(src, entry.response.proxy.previewSrc);
  entry.response = {
    ...entry.response,
    proxy: {
      status: 'failed',
      reason: 'proxy-playback-failed',
      error,
      friendlyError: '代理视频解码失败，已暂切回原片，可点击重试',
    },
  };
  entry.loadingState = null;
  entry.signature = `failed:proxy-playback-failed:${error}:${entry.force}`;
  notify(entry);
  void sendProxyControl({ action: 'playback-failed', srcs: [src], error });
}

export function mediaPosterUrl(src: string | undefined): string | undefined {
  return isPreviewable(src) ? `/api/media-poster?src=${encodeURIComponent(src)}` : undefined;
}

export function previewProxyState(src: string | undefined, autoRequest = shouldAutoRequestPreviewProxy()): PreviewProxyState {
  if (!isPreviewable(src)) return { status: 'unavailable', reason: 'non-local-source' };
  const entry = proxyEntry(src);
  if (entry.loadingState && (autoRequest || entry.force)) {
    return entry.loadingState;
  }
  if (!entry.response) {
    if (!autoRequest && !entry.force) return { status: 'not-needed', reason: 'preview-source-original' };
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
  trackAsProject = true,
): number {
  const [revision, setRevision] = useState(0);
  const quality = useQualitySnapshot();
  useEffect(() => {
    const bump = () => setRevision((value) => value + 1);
    return subscribe(subscriptionSources, bump);
  }, [subscriptionSources]);
  useEffect(() => {
    if (trackAsProject) {
      activeProjectSources = [...orderedSources];
      if (!orderedSources.length) {
        if (!singlePreviewSources.size) {
          stopAsyncPoll();
          sessionSummary = DEFAULT_SESSION_SUMMARY;
          emitSessionSummary();
        }
        return undefined;
      }
    } else {
      for (const src of orderedSources) {
        singlePreviewSources.set(src, (singlePreviewSources.get(src) ?? 0) + 1);
      }
    }
    if (orderedSources.length && !playing) {
      scheduleAsyncSync(150);
    }
    return () => {
      if (!trackAsProject) {
        for (const src of orderedSources) {
          const count = singlePreviewSources.get(src) ?? 0;
          if (count <= 1) singlePreviewSources.delete(src);
          else singlePreviewSources.set(src, count - 1);
        }
      }
    };
  }, [orderedSources, playing, quality.mode, quality.preview, trackAsProject]);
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
  const revision = useProxySources(sources, sources, false, false);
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
      if (playing && resolvedCacheRef.current.has(src) && !hardFailedPlaybackSrcs.has(src)) {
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
    requestFallback: (src: string, reason?: string) => { reportPreviewPlaybackFailure(src, reason); },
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
  const revision = useProxySources(subscriptionSources, orderedSources, playing, true);
  const resolvedCacheRef = useRef<Map<string, string>>(new Map());
  const memoRef = useRef<{ input: ProjectDoc; urls: Map<string, string>; output: ProjectDoc } | null>(null);
  const previewProject = useMemo<ProjectDoc>(() => {
    void revision; // recompute when the proxy cache bumps (proxies live in module state)
    const nextCache = new Map<string, string>();
    const autoRequest = shouldAutoRequestPreviewProxy();
    for (const src of orderedSources) {
      if (playing && resolvedCacheRef.current.has(src) && !hardFailedPlaybackSrcs.has(src)) {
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
    requestFallback: (src: string, reason?: string) => { reportPreviewPlaybackFailure(src, reason); },
  };
}
