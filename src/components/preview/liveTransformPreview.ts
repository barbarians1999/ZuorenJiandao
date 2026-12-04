import { parseCompositionMosaic, type CompositionMosaic } from '../../editor/compositionMosaic';
import { upsertKeyframe } from '../../editor/keyframes';
import type { ClipMask, ClipTransform, KeyframeProp, TimelineItem, TimelineState } from '../../editor/types';

export interface LiveKeyframePreviewEntry {
  prop: KeyframeProp;
  frame: number;
  value: number;
}

export interface LiveItemTransformPreview {
  itemId: string;
  transformPatch?: ClipTransform;
  keyframeEntries?: readonly LiveKeyframePreviewEntry[];
  mask?: ClipMask;
  compositionMosaicPatch?: Partial<CompositionMosaic>;
}

export function applyLiveTransformToItem(
  current: TimelineItem,
  live: LiveItemTransformPreview | null,
): TimelineItem {
  if (!live || current.id !== live.itemId) return current;
  let next = { ...current };
  if (live.transformPatch && Object.keys(live.transformPatch).length > 0) {
    next.transform = { ...next.transform, ...live.transformPatch };
  }
  if (live.keyframeEntries && live.keyframeEntries.length > 0) {
    const keyframes = { ...next.keyframes };
    for (const entry of live.keyframeEntries) {
      keyframes[entry.prop] = upsertKeyframe(keyframes[entry.prop], entry.frame, entry.value);
    }
    next.keyframes = keyframes;
  }
  if (live.mask) {
    next.mask = live.mask;
  }
  if (live.compositionMosaicPatch && next.kind === 'mosaic') {
    const parsed = parseCompositionMosaic(next.mosaic);
    if (parsed) {
      const updated = parseCompositionMosaic({ ...parsed, ...live.compositionMosaicPatch });
      if (updated) next = { ...next, mosaic: updated };
    }
  }
  return next;
}

export function applyLiveItemTransformPreview(
  state: TimelineState,
  live: LiveItemTransformPreview | null,
): TimelineState {
  if (!live) return state;
  const idx = state.items.findIndex((it) => it.id === live.itemId);
  if (idx < 0) return state;
  const current = state.items[idx]!;
  const next = applyLiveTransformToItem(current, live);
  if (next === current) return state;
  const items = state.items.slice();
  items[idx] = next;
  return { ...state, items };
}
