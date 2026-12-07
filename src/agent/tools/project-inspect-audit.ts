import {
  captionTrackEntries,
  captionsOnTrack,
  defaultTrackId,
  resolveTrackId,
  timelineDuration,
  timelineTrackIds,
  trackAlias,
  trackKind,
  type ProjectDoc,
  type Timeline,
  type TimelineItem,
  type TimelineState,
} from '../../editor/types';
import {
  CAPTION_MAX_CHARS_PER_LINE,
  CAPTION_MAX_VISUAL_LINES,
  paginate,
  type CaptionsData,
} from '../../captions/types';
import { isManualCaptionEntry } from '../../captions/manualCaptions';
import { orderedCaptionSourceEntries } from '../../captions/sourceOrder';
import { applyWordOverrides, resolveCaptionWordIndices, resolveCaptionWordRefs, resolveCaptionWords } from '../../captions/resolve';
import { captionStyleFor } from '../../captions/styles';
import { effectivePreset } from '../../captions/renderStyles';

export interface InspectRangeIssue {
  readonly startFrame: number;
  readonly endFrame: number;
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly durationSeconds: number;
}

export interface InspectCaptionIssue {
  readonly index: number;
  readonly text: string;
  readonly startSeconds: number | null;
  readonly endSeconds: number | null;
  readonly reasons: readonly string[];
  readonly widthEquivalent: number;
}

export interface InspectAudioTrackDigest {
  readonly id: string;
  readonly alias: string | null;
  readonly name: string | null;
  readonly itemCount: number;
  readonly startFrame: number | null;
  readonly endFrame: number | null;
  readonly muted: boolean;
  readonly locked: boolean;
}

export interface InspectTimelineBrief {
  readonly id: string;
  readonly name: string;
  readonly order: number;
  readonly active: boolean;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly totalFrames: number;
  readonly durationSeconds: number;
  readonly itemCount: number;
}

const DISALLOWED_EDGE_PUNCTUATION = /^[，。、；：（）()【】\[\]《》,.!?:;…·]+|[，。、；：（）()【】\[\],.:;…·]+$/;
const ALLOWED_EDGE_CHARS = new Set(['？', '！', '“', '”', '—']);

/**
 * Compute CJK full-width equivalent character width:
 * ASCII letters/digits/spaces count as 0.55, CJK & full-width punctuation count as 1.0.
 */
export function fullWidthEquivalentLength(text: string): number {
  let width = 0;
  for (const ch of text) {
    if (ch === '\n' || ch === '\r') continue;
    const code = ch.codePointAt(0) ?? 0;
    width += code <= 0x00ff ? 0.55 : 1.0;
  }
  return Math.round(width * 100) / 100;
}

export function findCaptionTextIssues(
  text: string,
  maxCaptionWidth = 22,
): { readonly reasons: string[]; readonly widthEquivalent: number } {
  const reasons: string[] = [];
  if (/[\r\n]/.test(text)) {
    reasons.push('contains-newline');
  }
  const widthEquivalent = fullWidthEquivalentLength(text);
  if (widthEquivalent > maxCaptionWidth) {
    reasons.push(`over-width(${widthEquivalent}>${maxCaptionWidth})`);
  }
  const trimmed = text.trim();
  if (trimmed) {
    const first = trimmed[0] ?? '';
    const last = trimmed[trimmed.length - 1] ?? '';
    const badStart = DISALLOWED_EDGE_PUNCTUATION.test(first) && !ALLOWED_EDGE_CHARS.has(first) && first !== '《';
    const pairedBookTitleEnd = last === '》' && trimmed.includes('《');
    const badEnd = DISALLOWED_EDGE_PUNCTUATION.test(last) && !ALLOWED_EDGE_CHARS.has(last) && !pairedBookTitleEnd;
    if (badStart || badEnd) {
      reasons.push('edge-punctuation');
    }
  }
  return { reasons, widthEquivalent };
}

export function roundSeconds(frames: number, fps: number): number {
  return Math.round((frames / fps) * 1000) / 1000;
}

export function computeTrackGapsAndOverlaps(
  items: readonly { readonly startFrame?: number; readonly durationInFrames?: number }[],
  fps: number,
): { gaps: InspectRangeIssue[]; overlaps: InspectRangeIssue[] } {
  const sorted = [...items]
    .filter((it) => typeof it.startFrame === 'number' && typeof it.durationInFrames === 'number')
    .sort((a, b) => (a.startFrame ?? 0) - (b.startFrame ?? 0));
  if (!sorted.length) return { gaps: [], overlaps: [] };

  const gaps: InspectRangeIssue[] = [];
  const overlaps: InspectRangeIssue[] = [];
  let maxEnd = sorted[0]!.startFrame ?? 0;
  for (const item of sorted) {
    const start = item.startFrame ?? 0;
    const dur = Math.max(0, item.durationInFrames ?? 0);
    const end = start + dur;
    if (start > maxEnd) {
      gaps.push({
        startFrame: maxEnd,
        endFrame: start,
        startSeconds: roundSeconds(maxEnd, fps),
        endSeconds: roundSeconds(start, fps),
        durationSeconds: roundSeconds(start - maxEnd, fps),
      });
    } else if (start < maxEnd && dur > 0) {
      const overlapEnd = Math.min(maxEnd, end);
      if (overlapEnd > start) {
        overlaps.push({
          startFrame: start,
          endFrame: overlapEnd,
          startSeconds: roundSeconds(start, fps),
          endSeconds: roundSeconds(overlapEnd, fps),
          durationSeconds: roundSeconds(overlapEnd - start, fps),
        });
      }
    }
    maxEnd = Math.max(maxEnd, end);
  }
  return { gaps, overlaps };
}

function resolveInspectCaptions(
  state: TimelineState,
  requestedCaptionTrack: string | undefined,
  maxCaptionWidth: number,
) {
  const requested = (requestedCaptionTrack ?? '').trim();
  const target = requested ? resolveTrackId(state, requested, 'caption') : defaultTrackId(state, 'caption');
  const c: CaptionsData | null = target ? captionsOnTrack(state, target) : state.captions ?? null;
  const trackId = target ?? captionTrackEntries(state)[0]?.id ?? null;
  const alias = trackId ? trackAlias(state, trackId) : null;

  if (!c) {
    return {
      enabled: false,
      trackId,
      trackAlias: alias,
      template: null,
      fontSize: null,
      fontSizePx: null,
      strokeWidth: null,
      fontFamily: null,
      layout: null,
      cueCount: 0,
      maxWidthThreshold: maxCaptionWidth,
      overWidthCount: 0,
      punctuationIssueCount: 0,
      lineBreakCount: 0,
      issues: [] as InspectCaptionIssue[],
    };
  }

  const { id: _id, label: _label, labelZh: _labelZh, hint: _hint, ...effective } = effectivePreset(c);
  const fontSizePx = state.height > 0 ? Math.round(effective.fontSize * state.height * 100) / 100 : null;

  const cues: Array<{ index: number; text: string; startMs: number | null; endMs: number | null }> = [];
  if (c.enabled) {
    const manualCues: Array<{ index: number; text: string; startMs: number | null; endMs: number | null }> = [];
    if (c.sourceEntries?.length) {
      for (const entry of orderedCaptionSourceEntries(c.sourceEntries)) {
        if (!isManualCaptionEntry(entry)) continue;
        (entry.words ?? []).forEach((word, index) => {
          manualCues.push({
            index,
            text: word.text,
            startMs: typeof word.start === 'number' ? word.start : null,
            endMs: typeof word.end === 'number' ? word.end : null,
          });
        });
      }
    }
    if (manualCues.length > 0) {
      cues.push(...manualCues);
    } else {
      const words = resolveCaptionWords(c, state.items, state.fps);
      if (words.length > 0) {
        const indices = resolveCaptionWordIndices(c, state.items, state.fps);
        const wordRefs = resolveCaptionWordRefs(c, state.items, state.fps);
        const applied = applyWordOverrides(words, indices, c.wordOverrides, wordRefs);
        const wordsPerPage = captionStyleFor(c.template).wordsPerPage;
        const allManual = Boolean(c.sourceEntries?.length) && (c.sourceEntries?.every(isManualCaptionEntry) ?? false);
        const pages = allManual
          ? applied.words.map((w) => ({ words: [w], start: w.start, end: w.end }))
          : paginate(
              applied.words,
              c.pacing,
              wordsPerPage,
              applied.breakBefore,
              CAPTION_MAX_CHARS_PER_LINE,
              CAPTION_MAX_VISUAL_LINES,
            );
        pages.forEach((p, idx) => {
          cues.push({
            index: idx,
            text: p.words.map((w) => w.text).join(''),
            startMs: typeof p.start === 'number' ? p.start : null,
            endMs: typeof p.end === 'number' ? p.end : null,
          });
        });
      }
    }
  }

  const issues: InspectCaptionIssue[] = [];
  let overWidthCount = 0;
  let punctuationIssueCount = 0;
  let lineBreakCount = 0;
  for (const cue of cues) {
    const check = findCaptionTextIssues(cue.text, maxCaptionWidth);
    if (!check.reasons.length) continue;
    if (check.reasons.some((r) => r.startsWith('over-width'))) overWidthCount += 1;
    if (check.reasons.includes('edge-punctuation')) punctuationIssueCount += 1;
    if (check.reasons.includes('contains-newline')) lineBreakCount += 1;
    if (issues.length < 25) {
      issues.push({
        index: cue.index,
        text: cue.text.length > 60 ? `${cue.text.slice(0, 57)}...` : cue.text,
        startSeconds: cue.startMs !== null ? Math.round((cue.startMs / 1000) * 1000) / 1000 : null,
        endSeconds: cue.endMs !== null ? Math.round((cue.endMs / 1000) * 1000) / 1000 : null,
        reasons: check.reasons,
        widthEquivalent: check.widthEquivalent,
      });
    }
  }

  return {
    enabled: c.enabled === true,
    trackId,
    trackAlias: alias,
    template: c.template ?? null,
    fontSize: typeof effective.fontSize === 'number' ? effective.fontSize : null,
    fontSizePx,
    strokeWidth: typeof effective.strokeWidth === 'number' ? effective.strokeWidth : null,
    fontFamily: typeof effective.fontFamily === 'string' ? effective.fontFamily : null,
    layout: c.layout ? { ...c.layout } : null,
    cueCount: cues.length,
    maxWidthThreshold: maxCaptionWidth,
    overWidthCount,
    punctuationIssueCount,
    lineBreakCount,
    issues,
  };
}

function itemsOverlapRange(it: TimelineItem, from?: number, to?: number): boolean {
  const start = it.startFrame;
  const end = it.startFrame + it.durationInFrames;
  if (from != null && end <= from) return false;
  if (to != null && start >= to) return false;
  return true;
}

export function buildServerInspectPayload(input: {
  readonly projectId: string | null;
  readonly doc: ProjectDoc;
  readonly targetTimeline: Timeline;
  readonly maxCaptionWidth?: number;
  readonly captionTrackId?: string;
  readonly includeTimelineList?: boolean;
  readonly fromFrame?: number;
  readonly toFrame?: number;
  readonly offlineSrcs: ReadonlySet<string>;
}): Record<string, unknown> {
  const { doc, targetTimeline, offlineSrcs } = input;
  const state = targetTimeline as TimelineState;
  const fps = state.fps > 0 ? state.fps : 30;
  const maxCaptionWidth = typeof input.maxCaptionWidth === 'number' && input.maxCaptionWidth > 0
    ? input.maxCaptionWidth
    : 22;

  const scopedItems = (input.fromFrame != null || input.toFrame != null)
    ? state.items.filter((it) => itemsOverlapRange(it, input.fromFrame, input.toFrame))
    : state.items;

  const trackIds = timelineTrackIds(state);
  const tracks = trackIds.map((id) => {
    const alias = trackAlias(state, id);
    const kind = trackKind(state, id);
    const cfg = state.tracks?.[id];
    const trackItems = scopedItems.filter((it) => it.track === id);
    const allTrackItems = state.items.filter((it) => it.track === id);
    const starts = trackItems.map((it) => it.startFrame);
    const ends = trackItems.map((it) => it.startFrame + it.durationInFrames);
    const stats = kind === 'caption' ? { gaps: [], overlaps: [] } : computeTrackGapsAndOverlaps(allTrackItems, fps);
    return {
      id,
      alias,
      trackType: kind,
      name: cfg?.name ?? null,
      itemCount: trackItems.length,
      startFrame: starts.length ? Math.min(...starts) : null,
      endFrame: ends.length ? Math.max(...ends) : null,
      locked: cfg?.locked ?? false,
      hidden: kind === 'caption' ? !captionsOnTrack(state, id)?.enabled : (cfg?.hidden ?? false),
      muted: cfg?.muted ?? false,
      gapCount: stats.gaps.length,
      overlapCount: stats.overlaps.length,
      ...(stats.gaps.length ? { gaps: stats.gaps.slice(0, 25) } : {}),
      ...(stats.overlaps.length ? { overlaps: stats.overlaps.slice(0, 25) } : {}),
    };
  });

  const v1Track = tracks.find((t) => t.alias === 'V1' || t.id === 'track_v1')
    ?? tracks.find((t) => t.trackType === 'video');
  const v1AllItems = v1Track ? state.items.filter((it) => it.track === v1Track.id) : [];
  const v1Stats = computeTrackGapsAndOverlaps(v1AllItems, fps);

  const audioTracks: InspectAudioTrackDigest[] = tracks
    .filter((t) => t.trackType === 'audio')
    .map((t) => ({
      id: t.id,
      alias: t.alias,
      name: t.name,
      itemCount: t.itemCount,
      startFrame: t.startFrame,
      endFrame: t.endFrame,
      muted: t.muted,
      locked: t.locked,
    }));

  const totalFrames = timelineDuration(state);
  const durationSeconds = roundSeconds(totalFrames, fps);

  const timelinesAll: InspectTimelineBrief[] = input.includeTimelineList === false
    ? []
    : doc.timelines.map((t) => {
        const tf = timelineDuration(t as TimelineState);
        const tfps = t.fps > 0 ? t.fps : 30;
        return {
          id: t.id,
          name: t.name,
          order: t.order,
          active: t.id === doc.activeTimelineId,
          fps: tfps,
          width: t.width,
          height: t.height,
          totalFrames: tf,
          durationSeconds: roundSeconds(tf, tfps),
          itemCount: t.items.length,
        };
      });

  const maxTimelinesInline = 80;
  const timelinesTruncated = timelinesAll.length > maxTimelinesInline;
  const timelines = timelinesTruncated
    ? timelinesAll.slice(0, maxTimelinesInline)
    : timelinesAll;

  return {
    ok: true,
    view: 'inspect',
    projectId: input.projectId,
    activeTimelineId: doc.activeTimelineId,
    totalTimelineCount: doc.timelines.length,
    ...(input.includeTimelineList === false
      ? {}
      : {
          timelines,
          ...(timelinesTruncated ? { timelinesTruncated: true } : {}),
        }),
    timeline: {
      id: targetTimeline.id,
      name: targetTimeline.name,
      fps,
      width: state.width,
      height: state.height,
      totalFrames,
      durationSeconds,
      totalItemCount: state.items.length,
      tracks,
      audioTracks,
      v1Health: {
        clipCount: v1AllItems.length,
        gapCount: v1Stats.gaps.length,
        overlapCount: v1Stats.overlaps.length,
        gaps: v1Stats.gaps.slice(0, 25),
        overlaps: v1Stats.overlaps.slice(0, 25),
      },
    },
    mediaPool: {
      assetCount: doc.assets.length,
      offlineAssetCount: doc.assets.filter((asset) => !!asset.src && offlineSrcs.has(asset.src)).length,
      folderCount: (doc.mediaFolders ?? []).length,
    },
    captions: resolveInspectCaptions(state, input.captionTrackId, maxCaptionWidth),
  };
}
