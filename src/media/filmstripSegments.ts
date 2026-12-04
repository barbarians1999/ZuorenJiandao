import { useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchFilmstrip,
  isPreviewable,
  onStripUrlRevoked,
  requestDerivative,
  revokeStripObjectUrl,
  type FilmstripMetadata,
} from './clipPreview';
export { onStripUrlRevoked };
import type { FilmstripSegmentRequest } from './filmstripLayout';

export interface LoadedFilmstripSegment {
  startMs: number;
  endMs: number;
  stripUrl: string;
  metadata: FilmstripMetadata;
}

interface SegmentEntry {
  value: LoadedFilmstripSegment | null;
  failed: boolean;
  promise: Promise<void> | null;
  controller: AbortController | null;
  listeners: Set<() => void>;
}

const MAX_IDLE_SEGMENT_ENTRIES = 64;
const SEGMENT_FETCH_DEBOUNCE_MS = 140;
const EMPTY_SEGMENTS: readonly LoadedFilmstripSegment[] = Object.freeze([]);
const segmentEntries = new Map<string, SegmentEntry>();

function segmentKey(
  src: string,
  sourceRevision: string | undefined,
  req: FilmstripSegmentRequest,
): string {
  return `${src}\u0000${sourceRevision ?? 'legacy'}\u0000${req.startMs}-${req.endMs}-${req.frameCount}`;
}

function entryFor(key: string): SegmentEntry {
  const existing = segmentEntries.get(key);
  if (existing) {
    // Refresh insertion order for LRU eviction.
    segmentEntries.delete(key);
    segmentEntries.set(key, existing);
    return existing;
  }
  const created: SegmentEntry = {
    value: null,
    failed: false,
    promise: null,
    controller: null,
    listeners: new Set(),
  };
  segmentEntries.set(key, created);
  return created;
}

function evictIdleSegments(): void {
  const idle: string[] = [];
  for (const [key, entry] of segmentEntries) {
    if (!entry.listeners.size && !entry.promise) idle.push(key);
  }
  const overflow = Math.max(0, idle.length - MAX_IDLE_SEGMENT_ENTRIES);
  for (const key of idle.slice(0, overflow)) {
    const entry = segmentEntries.get(key);
    entry?.controller?.abort();
    revokeStripObjectUrl(entry?.value?.stripUrl);
    segmentEntries.delete(key);
  }
}

async function loadSegment(
  src: string,
  sourceRevision: string | undefined,
  req: FilmstripSegmentRequest,
  entry: SegmentEntry,
  signal: AbortSignal,
): Promise<void> {
  const query = new URLSearchParams({
    src,
    ...(sourceRevision ? { sourceRevision } : {}),
    startMs: String(req.startMs),
    endMs: String(req.endMs),
    frames: String(req.frameCount),
  }).toString();
  const result = await requestDerivative(signal, () => fetchFilmstrip(query, signal));
  if (signal.aborted) {
    revokeStripObjectUrl(result.url);
    return;
  }
  if (!result.url || !result.metadata) {
    revokeStripObjectUrl(result.url);
    entry.failed = true;
    return;
  }
  const startMs = result.metadata.startMs ?? req.startMs;
  const endMs = result.metadata.endMs ?? req.endMs;
  entry.failed = false;
  entry.value = {
    startMs,
    endMs,
    stripUrl: result.url,
    metadata: result.metadata,
  };
  for (const fn of entry.listeners) fn();
}

export function useFilmstripSegments(
  src: string | undefined,
  sourceRevision: string | undefined,
  requests: readonly FilmstripSegmentRequest[],
  enabled: boolean,
): readonly LoadedFilmstripSegment[] {
  const validSrc = enabled && isPreviewable(src) ? src : '';
  const requestKey = validSrc && requests.length > 0
    ? requests.map((req) => `${req.startMs}-${req.endMs}-${req.frameCount}`).join('|')
    : '';
  const requestsRef = useRef(requests);
  requestsRef.current = requests;
  const [rev, bump] = useState(0);

  useEffect(() => {
    if (!validSrc || !requestKey) return;
    const currentRequests = requestsRef.current;
    const subscribed: Array<{ key: string; entry: SegmentEntry; onChange: () => void }> = [];
    const pendingToFetch: Array<{ key: string; req: FilmstripSegmentRequest; entry: SegmentEntry }> = [];

    for (const req of currentRequests) {
      const key = segmentKey(validSrc, sourceRevision, req);
      const entry = entryFor(key);
      const onChange = () => bump((n) => n + 1);
      entry.listeners.add(onChange);
      subscribed.push({ key, entry, onChange });
      if (!entry.value && !entry.failed && !entry.promise) {
        pendingToFetch.push({ key, req, entry });
      }
    }

    let debounceTimer: number | null = null;
    if (pendingToFetch.length > 0) {
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        for (const { key, req, entry } of pendingToFetch) {
          if (entry.value || entry.failed || entry.promise || !entry.listeners.size) continue;
          const controller = new AbortController();
          entry.controller = controller;
          entry.promise = loadSegment(validSrc, sourceRevision, req, entry, controller.signal)
            .catch(() => {
              if (!controller.signal.aborted) entry.failed = true;
            })
            .finally(() => {
              if (entry.controller === controller) entry.controller = null;
              entry.promise = null;
              if (!entry.listeners.size) {
                if (!entry.value) {
                  if (segmentEntries.get(key) === entry) segmentEntries.delete(key);
                } else {
                  evictIdleSegments();
                }
              }
            });
        }
      }, SEGMENT_FETCH_DEBOUNCE_MS);
    }

    return () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      for (const { key, entry, onChange } of subscribed) {
        entry.listeners.delete(onChange);
        if (!entry.listeners.size && entry.promise) {
          entry.controller?.abort();
          if (segmentEntries.get(key) === entry) segmentEntries.delete(key);
        }
      }
      evictIdleSegments();
    };
  }, [validSrc, sourceRevision, requestKey]);

  return useMemo(() => {
    if (!validSrc || !requestKey) return EMPTY_SEGMENTS;
    const loaded: LoadedFilmstripSegment[] = [];
    for (const req of requestsRef.current) {
      const key = segmentKey(validSrc, sourceRevision, req);
      const entry = segmentEntries.get(key);
      if (entry?.value) loaded.push(entry.value);
    }
    return loaded.length > 0 ? loaded : EMPTY_SEGMENTS;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [validSrc, sourceRevision, requestKey, rev]);
}
