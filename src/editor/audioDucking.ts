import { resolveTrackId, timelineTrackIds, trackKind, type TimelineItem, type TimelineState, type TrackId } from './types';
import { isTrackEffectivelyMuted } from './audioRouting';

export const DEFAULT_DUCK_DB = -10;
export const DEFAULT_DUCK_ATTACK_MS = 120;
export const DEFAULT_DUCK_RELEASE_MS = 350;
export const SPEECH_GAP_MERGE_MS = 280;

export interface DuckingParams {
  duckDb: number;
  attackMs: number;
  releaseMs: number;
}

export function clampDuckDb(raw: unknown, fallback = DEFAULT_DUCK_DB): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(-60, Math.min(0, Math.round(n * 100) / 100));
}

export function clampDuckAttackMs(raw: unknown, fallback = DEFAULT_DUCK_ATTACK_MS): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(10, Math.min(2000, Math.round(n)));
}

export function clampDuckReleaseMs(raw: unknown, fallback = DEFAULT_DUCK_RELEASE_MS): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(20, Math.min(4000, Math.round(n)));
}

/** Merge overlapping or near-adjacent frame intervals separated by < mergeGapFrames. */
export function mergeSpeechFrameIntervals(
  raw: ReadonlyArray<readonly [number, number]>,
  mergeGapFrames: number,
): Array<readonly [number, number]> {
  const valid = raw
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a)
    .map(([a, b]) => [a, b] as const)
    .sort((l, r) => l[0] - r[0] || l[1] - r[1]);
  if (!valid.length) return [];
  const merged: Array<[number, number]> = [[valid[0]![0], valid[0]![1]]];
  for (let i = 1; i < valid.length; i += 1) {
    const [a, b] = valid[i]!;
    const last = merged[merged.length - 1]!;
    if (a <= last[1] + mergeGapFrames) {
      last[1] = Math.max(last[1], b);
    } else {
      merged.push([a, b]);
    }
  }
  return merged;
}

/**
 * Extract active speech/audio trigger intervals (in timeline frames) from a set of clips.
 * When a clip carries transcript word timestamps, active (non-deleted) words produce
 * phrase intervals bridged across brief <280ms gaps so music breathes upward on real pauses.
 */
export function extractSpeechIntervals(
  items: readonly TimelineItem[],
  fps: number,
): Array<readonly [number, number]> {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  const mergeGapFrames = (SPEECH_GAP_MERGE_MS / 1000) * safeFps;
  const raw: Array<readonly [number, number]> = [];
  for (const item of items) {
    if (!item.src || item.pictureDisabled === true) continue;
    const clipStart = item.startFrame;
    const clipEnd = item.startFrame + item.durationInFrames;
    if (clipEnd <= clipStart) continue;
    const words = item.transcriptStale !== true && Array.isArray(item.transcript) ? item.transcript : null;
    if (words && words.length > 0) {
      const rate = Number.isFinite(item.playbackRate) && (item.playbackRate ?? 1) > 0 ? (item.playbackRate ?? 1) : 1;
      const srcIn = item.srcInFrame ?? 0;
      let addedWords = false;
      for (const word of words) {
        if (!Number.isFinite(word.start) || !Number.isFinite(word.end)) continue;
        const wStart = clipStart + ((word.start / 1000) * safeFps - srcIn) / rate;
        const wEnd = clipStart + ((word.end / 1000) * safeFps - srcIn) / rate;
        const clampedStart = Math.max(clipStart, wStart);
        const clampedEnd = Math.min(clipEnd, wEnd);
        if (clampedEnd > clampedStart) {
          raw.push([clampedStart, clampedEnd]);
          addedWords = true;
        }
      }
      if (!addedWords) raw.push([clipStart, clipEnd]);
    } else {
      raw.push([clipStart, clipEnd]);
    }
  }
  return mergeSpeechFrameIntervals(raw, mergeGapFrames);
}

/**
 * Smooth cosine-eased dB sidechain ducking gain at `frame`.
 * Look-ahead attack starts half an attack window before speech onset so vocals sit cleanly on top.
 */
export function sampleSidechainDuckGain(
  intervals: readonly (readonly [number, number])[],
  frame: number,
  fps: number,
  opts: DuckingParams,
): number {
  if (!intervals.length || opts.duckDb >= -1e-4) return 1;
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  const attackFrames = Math.max(0.5, (opts.attackMs / 1000) * safeFps);
  const releaseFrames = Math.max(0.5, (opts.releaseMs / 1000) * safeFps);
  const halfAttack = attackFrames * 0.5;
  let minDb = 0;

  for (const [start, end] of intervals) {
    const attackStart = start - halfAttack;
    const releaseEnd = end + releaseFrames;
    if (frame < attackStart || frame > releaseEnd) continue;
    let env = 0;
    if (frame < start + halfAttack) {
      const t = Math.max(0, Math.min(1, (frame - attackStart) / attackFrames));
      env = 0.5 - 0.5 * Math.cos(Math.PI * t);
    } else if (frame <= end) {
      env = 1;
    } else {
      const t = Math.max(0, Math.min(1, (frame - end) / releaseFrames));
      env = 0.5 + 0.5 * Math.cos(Math.PI * t);
    }
    const db = opts.duckDb * env;
    if (db < minDb) minDb = db;
  }

  return minDb >= -1e-6 ? 1 : 10 ** (minDb / 20);
}

export interface TimelineDuckingResolver {
  trackDuckGain: (trackId: TrackId, frame: number) => number;
  itemDuckGain: (item: TimelineItem, frame: number) => number;
  hasItemDucking: (item: TimelineItem) => boolean;
}

export function createTimelineDuckingResolver(
  state: TimelineState,
  options: { forceMuted?: boolean; anySolo?: boolean } = {},
): TimelineDuckingResolver {
  const fps = Number.isFinite(state.fps) && state.fps > 0 ? state.fps : 30;
  const isHidden = (trackId: TrackId) => Boolean(state.tracks?.[trackId]?.hidden);
  const isMuted = (trackId: TrackId) => isTrackEffectivelyMuted(
    state,
    trackId,
    options.forceMuted ?? false,
    options.anySolo,
  );
  const isTrackAudible = (trackId: TrackId) => !isHidden(trackId) && !isMuted(trackId);

  const trackSpeechCache = new Map<string, Array<readonly [number, number]>>();
  const getTrackSpeechIntervals = (targetTrackId: TrackId): Array<readonly [number, number]> => {
    let cached = trackSpeechCache.get(targetTrackId);
    if (!cached) {
      if (!isTrackAudible(targetTrackId)) {
        cached = [];
      } else {
        const triggerItems = state.items.filter((it) => it.track === targetTrackId);
        cached = extractSpeechIntervals(triggerItems, fps);
      }
      trackSpeechCache.set(targetTrackId, cached);
    }
    return cached;
  };

  let anchorClipRanges: Array<readonly [number, number]> | null = null;
  const getLegacyAnchorRanges = (): Array<readonly [number, number]> => {
    if (!anchorClipRanges) {
      anchorClipRanges = state.items
        .filter((it) => state.tracks?.[it.track]?.role === 'anchor'
          && isTrackAudible(it.track)
          && !!it.src
          && it.pictureDisabled !== true)
        .map((it) => [it.startFrame, it.startFrame + it.durationInFrames] as const);
    }
    return anchorClipRanges;
  };

  let anchorSpeechIntervals: Array<readonly [number, number]> | null = null;
  const getAnchorSpeechIntervals = (): Array<readonly [number, number]> => {
    if (!anchorSpeechIntervals) {
      const anchorItems = state.items.filter((it) => state.tracks?.[it.track]?.role === 'anchor' && isTrackAudible(it.track));
      anchorSpeechIntervals = extractSpeechIntervals(anchorItems, fps);
    }
    return anchorSpeechIntervals;
  };

  const resolveTriggerIntervals = (ref: string | undefined): Array<readonly [number, number]> => {
    if (!ref) return [];
    const resolved = resolveTrackId(state, ref) ?? (timelineTrackIds(state).includes(ref) ? ref : null);
    if (resolved) return getTrackSpeechIntervals(resolved);
    // Fallback: if ref matches a track kind hint like 'anchor', use anchor tracks
    if (ref === 'anchor') return getAnchorSpeechIntervals();
    const audioTrack = timelineTrackIds(state).find((id) => trackKind(state, id) === 'audio' && id === ref);
    return audioTrack ? getTrackSpeechIntervals(audioTrack) : [];
  };

  const trackDuckGain = (trackId: TrackId, frame: number): number => {
    const config = state.tracks?.[trackId];
    const routing = config?.audioRouting;
    if (routing?.duckByTrack) {
      const intervals = resolveTriggerIntervals(routing.duckByTrack);
      return sampleSidechainDuckGain(intervals, frame, fps, {
        duckDb: clampDuckDb(routing.duckDepthDb, DEFAULT_DUCK_DB),
        attackMs: clampDuckAttackMs(routing.duckAttackMs, DEFAULT_DUCK_ATTACK_MS),
        releaseMs: clampDuckReleaseMs(routing.duckReleaseMs, DEFAULT_DUCK_RELEASE_MS),
      });
    }
    if (config?.role !== 'follower') return 1;
    const hasEnvelope = routing?.duckAttackMs !== undefined || routing?.duckReleaseMs !== undefined;
    if (!hasEnvelope) {
      const ranges = getLegacyAnchorRanges();
      if (!ranges.some(([from, to]) => frame >= from && frame < to)) return 1;
      return 10 ** ((routing?.duckDepthDb ?? -12) / 20);
    }
    return sampleSidechainDuckGain(getAnchorSpeechIntervals(), frame, fps, {
      duckDb: clampDuckDb(routing?.duckDepthDb, -12),
      attackMs: clampDuckAttackMs(routing?.duckAttackMs, DEFAULT_DUCK_ATTACK_MS),
      releaseMs: clampDuckReleaseMs(routing?.duckReleaseMs, DEFAULT_DUCK_RELEASE_MS),
    });
  };

  const hasItemDucking = (item: TimelineItem): boolean => Boolean(item.duckByTrack);

  const itemDuckGain = (item: TimelineItem, frame: number): number => {
    if (!item.duckByTrack) return 1;
    const intervals = resolveTriggerIntervals(item.duckByTrack);
    return sampleSidechainDuckGain(intervals, frame, fps, {
      duckDb: clampDuckDb(item.duckDb, DEFAULT_DUCK_DB),
      attackMs: clampDuckAttackMs(item.duckAttackMs, DEFAULT_DUCK_ATTACK_MS),
      releaseMs: clampDuckReleaseMs(item.duckReleaseMs, DEFAULT_DUCK_RELEASE_MS),
    });
  };

  return { trackDuckGain, itemDuckGain, hasItemDucking };
}
