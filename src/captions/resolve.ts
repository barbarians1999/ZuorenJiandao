import type { CaptionsData, CaptionSourceEntry, CaptionWordOverride } from './types';
import type { TimelineItem } from '../editor/types';
import type { TranscriptWord } from '../transcript/types';
import { projectMediaWindowWords } from '../transcript/edit';
import { hasOperationalTranscript } from '../transcript/types';
import { isStableIdentity } from '../transcript/identity';
import { findVariantByLang, resolveVariantText } from '../transcript/variants';
import { orderedCaptionSourceEntries } from './sourceOrder';

export interface CaptionProjection {
  words: TranscriptWord[];
  indices: number[];
  wordRefs: string[];
  entries?: Map<CaptionSourceEntry, CaptionProjection>;
}

const emptyProjection = (): CaptionProjection => ({ words: [], indices: [], wordRefs: [] });
const encodeWordRef = (scope: readonly string[], generationId: string, wordId: string): string =>
  `cw2.${encodeURIComponent(JSON.stringify([...scope, generationId, wordId]))}`;

// Resolve words and indices strictly from each clip's real media window.
function projectItem(item: TimelineItem, src: TranscriptWord[], fps: number, laneId?: string): CaptionProjection {
  const projection = projectMediaWindowWords(src, fps, item);
  const scope = laneId ? ['lane', laneId] : ['item', item.id];
  const wordRefs = projection.indices.map((index) => {
    const wordId = item.transcript?.[index]?.id;
    return isStableIdentity(item.transcriptGenerationId) && isStableIdentity(wordId)
      ? encodeWordRef(scope, item.transcriptGenerationId, wordId)
      : '';
  });
  return { ...projection, wordRefs };
}

function mergedSourceItems(captions: CaptionsData, items: TimelineItem[]): TimelineItem[] | undefined {
  if (captions.sourceMode === 'timeline') {
    const all = items.filter((it) => hasOperationalTranscript(it));
    return all.length ? [...all].sort((a, b) => a.startFrame - b.startFrame || a.id.localeCompare(b.id)) : undefined;
  }
  if (captions.sources?.length) {
    const found = captions.sources.map((id) => items.find((it) => it.id === id))
      .filter((it): it is TimelineItem => hasOperationalTranscript(it));
    return found.length ? found : undefined;
  }
  return undefined;
}

const wordRefIndexMemo = new WeakMap<CaptionProjection, Map<string, number>>();
const manualEntryProjectionMemo = new WeakMap<CaptionSourceEntry, CaptionProjection>();
const itemEntryProjectionMemo = new WeakMap<TimelineItem, WeakMap<CaptionSourceEntry, Map<number, CaptionProjection>>>();
const captionProjectionMemo = new WeakMap<TimelineItem[], WeakMap<CaptionsData, Map<number, CaptionProjection>>>();

export function wordRefIndexMap(projection: CaptionProjection): ReadonlyMap<string, number> {
  let map = wordRefIndexMemo.get(projection);
  if (!map) {
    map = new Map();
    for (let i = 0; i < projection.wordRefs.length; i += 1) {
      const ref = projection.wordRefs[i]!;
      if (!map.has(ref)) map.set(ref, i);
    }
    wordRefIndexMemo.set(projection, map);
  }
  return map;
}

export function resolveEntryProjection(
  entry: CaptionSourceEntry,
  items: TimelineItem[],
  fps: number,
  itemsById?: ReadonlyMap<string, TimelineItem>,
): CaptionProjection {
  if (entry.words) {
    let cached = manualEntryProjectionMemo.get(entry);
    if (!cached) {
      cached = {
        words: entry.words.map((word) => ({ ...word })),
        indices: entry.words.map((_, index) => index),
        wordRefs: entry.words.map((word) => isStableIdentity(entry.id) && isStableIdentity(word.id)
          ? encodeWordRef(['lane', entry.id], 'manual', word.id) : ''),
      };
      manualEntryProjectionMemo.set(entry, cached);
    }
    return cached;
  }
  const item = itemsById ? itemsById.get(entry.itemId) : items.find((it) => it.id === entry.itemId);
  if (!hasOperationalTranscript(item)) return emptyProjection();
  let byEntry = itemEntryProjectionMemo.get(item);
  if (!byEntry) {
    byEntry = new WeakMap();
    itemEntryProjectionMemo.set(item, byEntry);
  }
  let byFps = byEntry.get(entry);
  if (!byFps) {
    byFps = new Map();
    byEntry.set(entry, byFps);
  }
  let cached = byFps.get(fps);
  if (!cached) {
    const variant = entry.variant
      ? findVariantByLang(item.variants ?? [], entry.variant.languageCode, entry.variant.variantKind)
      : undefined;
    cached = projectItem(item, variant ? resolveVariantText(item.transcript, variant) : item.transcript, fps, entry.id);
    byFps.set(fps, cached);
  }
  return cached;
}

function mergeProjections(projections: CaptionProjection[], sortEnd: boolean): CaptionProjection {
  const pairs = projections.flatMap(({ words, wordRefs }) => words.map((word, index) => ({ word, ref: wordRefs[index]! })));
  pairs.sort((a, b) => a.word.start - b.word.start || (sortEnd ? a.word.end - b.word.end : 0));
  return { words: pairs.map(({ word }) => word), indices: pairs.map((_, index) => index), wordRefs: pairs.map(({ ref }) => ref) };
}

/** One pure projection per caption snapshot, shared by pagination and identity lookup. */
export function resolveCaptionProjection(captions: CaptionsData, items: TimelineItem[], fps: number): CaptionProjection {
  let byCaptions = captionProjectionMemo.get(items);
  if (!byCaptions) {
    byCaptions = new WeakMap();
    captionProjectionMemo.set(items, byCaptions);
  }
  let byFps = byCaptions.get(captions);
  if (!byFps) {
    byFps = new Map();
    byCaptions.set(captions, byFps);
  }
  const cached = byFps.get(fps);
  if (cached) return cached;
  const computed = computeCaptionProjection(captions, items, fps);
  byFps.set(fps, computed);
  return computed;
}

function computeCaptionProjection(captions: CaptionsData, items: TimelineItem[], fps: number): CaptionProjection {
  if (captions.sourceEntries?.length) {
    const itemsById = new Map(items.map((item) => [item.id, item]));
    const projected = orderedCaptionSourceEntries(captions.sourceEntries)
      .filter((entry) => entry.visible !== false)
      .map((entry) => [entry, resolveEntryProjection(entry, items, fps, itemsById)] as const);
    return { ...mergeProjections(projected.map(([, projection]) => projection), true), entries: new Map(projected) };
  }
  const merged = mergedSourceItems(captions, items);
  if (merged) return mergeProjections(merged.map((item) => projectItem(item, item.transcript ?? [], fps)), false);
  if (captions.sourceMode === 'timeline' || captions.sources?.length) return emptyProjection();
  const item = captions.sourceItemId ? items.find((it) => it.id === captions.sourceItemId) : undefined;
  if (hasOperationalTranscript(item)) {
    const variant = captions.captionVariantId ? item.variants?.find((v) => v.id === captions.captionVariantId) : undefined;
    return projectItem(item, variant ? resolveVariantText(item.transcript, variant) : item.transcript, fps);
  }
  if (captions.sourceItemId) return emptyProjection();
  const offMs = ((captions.offsetFrames ?? 0) / fps) * 1000;
  const words = captions.words ?? [];
  return {
    words: words.map((word) => ({ ...word, start: word.start + offMs, end: word.end + offMs })),
    indices: words.map((_, index) => index),
    wordRefs: words.map((word) => isStableIdentity(word.id) ? encodeWordRef(['lane', 'standalone'], 'standalone', word.id) : ''),
  };
}

export function resolveEntryWords(entry: CaptionSourceEntry, items: TimelineItem[], fps: number): TranscriptWord[] {
  return resolveEntryProjection(entry, items, fps).words;
}

export function resolveEntryWordRefs(entry: CaptionSourceEntry, items: TimelineItem[], fps: number): string[] {
  return resolveEntryProjection(entry, items, fps).wordRefs;
}

export function resolveCaptionWords(captions: CaptionsData, items: TimelineItem[], fps: number): TranscriptWord[] {
  return resolveCaptionProjection(captions, items, fps).words;
}

export function resolveCaptionWordRefs(captions: CaptionsData, items: TimelineItem[], fps: number): string[] {
  return resolveCaptionProjection(captions, items, fps).wordRefs;
}

export function resolveCaptionWordIndices(captions: CaptionsData, items: TimelineItem[], fps: number): number[] {
  return resolveCaptionProjection(captions, items, fps).indices;
}

export interface AppliedCaptionWords {
  words: TranscriptWord[];
  indices: number[];
  wordRefs: string[];
  overrides: Array<CaptionWordOverride | undefined>;
  breakBefore: Set<number>;
}

// Apply display overrides before pagination. Stable refs take precedence; a
// numeric fallback is used only for legacy values that have no wordRef metadata.
export function applyWordOverrides(
  words: TranscriptWord[],
  indices: number[],
  overrides: Record<number, CaptionWordOverride> | undefined,
  wordRefs: string[] = [],
  prebuiltStable?: ReadonlyMap<string, CaptionWordOverride>,
): AppliedCaptionWords {
  const refCounts = new Map<string, number>();
  for (const ref of wordRefs) if (ref) refCounts.set(ref, (refCounts.get(ref) ?? 0) + 1);
  let stable = prebuiltStable;
  if (!stable) {
    const built = new Map<string, CaptionWordOverride>();
    for (const override of Object.values(overrides ?? {})) {
      if (override.wordRef && !built.has(override.wordRef)) built.set(override.wordRef, override);
    }
    stable = built;
  }
  const out: TranscriptWord[] = [];
  const outIndices: number[] = [];
  const outRefs: string[] = [];
  const applied: Array<CaptionWordOverride | undefined> = [];
  const breakBefore = new Set<number>();
  for (let position = 0; position < words.length; position++) {
    const legacy = overrides?.[indices[position]!];
    const ref = wordRefs[position];
    const override = (ref && refCounts.get(ref) === 1 ? stable.get(ref) : undefined)
      ?? (legacy?.wordRef ? undefined : legacy);
    if (override?.hidden) continue;
    if (override?.forceBreak && out.length > 0) breakBefore.add(out.length);
    const timingOffsetMs = override?.timingOffsetMs ?? 0;
    const word = words[position]!;
    out.push(override?.text || timingOffsetMs
      ? { ...word, ...(override?.text ? { text: override.text } : {}), start: word.start + timingOffsetMs, end: word.end + timingOffsetMs }
      : word);
    outIndices.push(indices[position]!);
    outRefs.push(ref ?? '');
    applied.push(override);
  }
  return { words: out, indices: outIndices, wordRefs: outRefs, overrides: applied, breakBefore };
}
