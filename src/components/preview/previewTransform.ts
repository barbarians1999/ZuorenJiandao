import { isBackgroundFillActive } from '../../editor/backgroundFill';
import { normalizeClipMask, resolveMaskAt } from '../../editor/clipMask';
import { resolveVectorShape, vectorShapeBounds } from '../../editor/vectorShapes';
import { isVirtualCameraItem, resolveItemCameraRigAt } from '../../editor/virtualCamera';
import { compositionMosaicRect, parseCompositionMosaic, type CompositionMosaic } from '../../editor/compositionMosaic';
import { measureTextClipRect, resolveTextAnchorPoint } from './previewTextGeometry';
import { computeScanFocusLayout } from '../../library/explainerTemplates';
import {
  flexCropVisibleRect,
  compactFlexCrop,
  normalizedFlexCrop,
  PREVIEW_CROP_MIN_SPAN,
} from '../../editor/flexCrop';
import { resolveClipScaleAxes } from '../../editor/clipTransformScale';
import { coerceKeyframeValue } from '../../editor/keyframeRegistry';
import { sampleKeyframes } from '../../editor/keyframes';
import {
  clampVisualBorderRadius,
  objectFitInsideVisualFrame,
  resolveVisualSourceDimensions,
  visibleVisualFrameRect,
} from '../../editor/visualFrameGeometry';
import {
  isVisualItemKind,
  timelineTrackIds,
  trackKind,
  type ClipMask,
  type FlexCrop,
  type ClipTransform,
  type KeyframeProp,
  type TimelineItem,
  type TimelineState,
} from '../../editor/types';

export {
  flexCropEdgeMax,
  flexCropInsetPatch,
  compactFlexCrop,
  hasFlexCrop,
  normalizedFlexCrop,
  PREVIEW_CROP_MIN_SPAN,
  type FlexCropEdge,
} from '../../editor/flexCrop';

export interface PreviewPoint { x: number; y: number }
export interface PreviewSize { width: number; height: number }
export interface PreviewRect extends PreviewPoint, PreviewSize {}

/** Edge of the selection box (local axes after rotation). */
export type PreviewScaleEdge = 'n' | 's' | 'e' | 'w';
export type PreviewResizeHandle = PreviewScaleEdge | 'nw' | 'ne' | 'se' | 'sw';

export interface EffectivePreviewTransform {
  x: number;
  y: number;
  /** Uniform fallback (legacy / linked axes). */
  scale: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
}

export interface PreviewCandidate {
  item: TimelineItem;
  transform: EffectivePreviewTransform;
  localFrame: number;
}

export interface ClickCycleState {
  point: PreviewPoint;
  candidateIds: string[];
  index: number;
}

export interface PreviewCandidateGeometry {
  baseRect: PreviewRect;
  center: PreviewPoint;
  corners: readonly [PreviewPoint, PreviewPoint, PreviewPoint, PreviewPoint];
}

export { clampVisualBorderRadius, objectFitInsideVisualFrame, visibleVisualFrameRect };

export type PreviewNudgeDirection = 'left' | 'right' | 'up' | 'down';

export type KeyboardPreviewNudgePlan =
  | { itemId: string; transform: Pick<ClipTransform, 'x' | 'y'> }
  | { itemId: string; keyframe: { prop: 'x' | 'y'; localFrame: number; value: number } };

const valueAtFrame = (item: TimelineItem, prop: KeyframeProp, localFrame: number): number | undefined => {
  const keyframes = item.keyframes?.[prop];
  return keyframes?.length ? sampleKeyframes(keyframes, localFrame) : undefined;
};

export function effectivePreviewTransform(item: TimelineItem, absoluteFrame: number): EffectivePreviewTransform {
  const localFrame = Math.max(0, Math.round(absoluteFrame) - item.startFrame);
  const keyframed = {
    scale: valueAtFrame(item, 'scale', localFrame),
    scaleX: valueAtFrame(item, 'scaleX', localFrame),
    scaleY: valueAtFrame(item, 'scaleY', localFrame),
  };
  const { scaleX, scaleY } = resolveClipScaleAxes(item.transform, keyframed);
  const uniform = Math.abs(scaleX - scaleY) < 1e-6
    ? scaleX
    : (keyframed.scale ?? item.transform?.scale ?? scaleX);
  return {
    x: valueAtFrame(item, 'x', localFrame) ?? item.transform?.x ?? 0,
    y: valueAtFrame(item, 'y', localFrame) ?? item.transform?.y ?? 0,
    scale: uniform,
    scaleX,
    scaleY,
    rotation: valueAtFrame(item, 'rotation', localFrame) ?? item.transform?.rotation ?? 0,
  };
}

export function visiblePreviewCandidates(state: TimelineState, absoluteFrame: number): PreviewCandidate[] {
  const visualTracks = timelineTrackIds(state).filter((id) => trackKind(state, id) === 'video');
  const paintOrder = state.items
    .filter((item) => (
      isVisualItemKind(item.kind)
      && visualTracks.includes(item.track)
      && item.pictureDisabled !== true
      && !state.tracks?.[item.track]?.hidden
      && !state.tracks?.[item.track]?.locked
      && absoluteFrame >= item.startFrame
      && absoluteFrame < item.startFrame + item.durationInFrames
    ))
    .sort((a, b) => (
      a.track === b.track
        ? a.startFrame - b.startFrame
        : visualTracks.indexOf(b.track) - visualTracks.indexOf(a.track)
    ));

  return paintOrder.reverse().map((item) => ({
    item,
    localFrame: Math.max(0, Math.round(absoluteFrame) - item.startFrame),
    transform: effectivePreviewTransform(item, absoluteFrame),
  }));
}

function intersectPreviewRects(a: PreviewRect, b: PreviewRect): PreviewRect {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return { x: x1, y: y1, width: 0, height: 0 };
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

function previewBaseRect(state: TimelineState, item: TimelineItem, localFrame = 0): PreviewRect {
  if (state.width <= 0 || state.height <= 0) return { x: 0, y: 0, width: 0, height: 0 };
  const canvas = { x: 0, y: 0, width: state.width, height: state.height };
  if (item.kind === 'mosaic') {
    const region = parseCompositionMosaic(item.mosaic);
    return region ? compositionMosaicRect(region, state.width, state.height) : canvas;
  }
  const crop = item.transform?.crop;
  if (item.kind === 'solid') {
    if (isVirtualCameraItem(item)) {
      return {
        x: state.width * 0.08,
        y: state.height * 0.08,
        width: state.width * 0.84,
        height: state.height * 0.84,
      };
    }
    const vectorShape = resolveVectorShape(item.props);
    if (vectorShape) {
      const bounds = vectorShapeBounds(vectorShape, state.width, state.height, 24);
      return crop ? intersectPreviewRects(bounds, flexCropVisibleRect(crop, state.width, state.height, canvas)) : bounds;
    }
    const mask = item.mask ? resolveMaskAt(item, localFrame, { width: state.width, height: state.height }) : undefined;
    const content = mask
      ? {
          x: mask.x * state.width,
          y: mask.y * state.height,
          width: Math.max(1, mask.width * state.width),
          height: Math.max(1, mask.height * state.height),
        }
      : canvas;
    return crop ? intersectPreviewRects(content, flexCropVisibleRect(crop, state.width, state.height, canvas)) : content;
  }
  if (item.kind === 'text') {
    const content = measureTextClipRect(state, item);
    return crop ? intersectPreviewRects(content, flexCropVisibleRect(crop, state.width, state.height, canvas)) : content;
  }
  if (item.kind === 'motion-graphic' && item.templateId === 'zuoren-explainer-scan-focus') {
    const layout = computeScanFocusLayout(item.props, state.width, state.height);
    const pad = 24;
    const minX = Math.min(layout.x0, layout.mx, layout.ex);
    const maxX = Math.max(layout.x1, layout.mx, layout.ex);
    const minY = Math.min(layout.y0, layout.my, layout.ey);
    const maxY = Math.max(layout.y1, layout.my, layout.ey);
    const extraLeft = layout.hasLabelCard && layout.pointsLeft ? 340 : pad;
    const extraRight = layout.hasLabelCard && !layout.pointsLeft ? 340 : pad;
    const extraY = layout.hasLabelCard ? 64 : pad;
    const x1 = Math.max(0, minX - extraLeft);
    const y1 = Math.max(0, minY - extraY);
    const x2 = Math.min(state.width, maxX + extraRight);
    const y2 = Math.min(state.height, maxY + extraY);
    const content = { x: x1, y: y1, width: Math.max(40, x2 - x1), height: Math.max(40, y2 - y1) };
    return crop ? intersectPreviewRects(content, flexCropVisibleRect(crop, state.width, state.height, canvas)) : content;
  }
  const source = resolveVisualSourceDimensions(
    item,
    state.assets,
    { width: state.width, height: state.height },
  );
  const content = visibleVisualFrameRect(
    { width: state.width, height: state.height },
    { width: source.width, height: source.height },
    isBackgroundFillActive(state, item) ? 'contain' : (state.fit ?? 'contain'),
  );
  if (!crop) return content;
  return flexCropVisibleRect(crop, state.width, state.height, content);
}

const rotatePoint = (point: PreviewPoint, center: PreviewPoint, degrees: number): PreviewPoint => {
  const radians = degrees * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const x = point.x - center.x;
  const y = point.y - center.y;
  return { x: center.x + x * cos - y * sin, y: center.y + x * sin + y * cos };
};

export function previewTransformOrigin(
  state: Pick<TimelineState, 'width' | 'height' | 'fit'>,
  item: Pick<TimelineItem, 'kind' | 'width' | 'height' | 'props'>,
): PreviewPoint {
  if (item.kind === 'text') return resolveTextAnchorPoint(state, item);
  return { x: state.width / 2, y: state.height / 2 };
}

const applyTransform = (
  state: Pick<TimelineState, 'width' | 'height'>,
  point: PreviewPoint,
  transform: EffectivePreviewTransform,
  origin: PreviewPoint = { x: state.width / 2, y: state.height / 2 },
): PreviewPoint => {
  // Same origin as CSS `transformOrigin` on the full-canvas layer.
  const scaled = {
    x: origin.x + (point.x - origin.x) * transform.scaleX,
    y: origin.y + (point.y - origin.y) * transform.scaleY,
  };
  const rotated = rotatePoint(scaled, origin, transform.rotation);
  return {
    x: rotated.x + transform.x / 100 * state.width,
    y: rotated.y + transform.y / 100 * state.height,
  };
};

export function previewCandidateGeometry(state: TimelineState, candidate: PreviewCandidate): PreviewCandidateGeometry {
  const baseRect = previewBaseRect(state, candidate.item, candidate.localFrame);
  const origin = previewTransformOrigin(state, candidate.item);
  const canvasCenter = { x: state.width / 2, y: state.height / 2 };
  const rig = resolveItemCameraRigAt(state, candidate.item, candidate.item.startFrame + candidate.localFrame);
  const applyFullPoint = (raw: PreviewPoint): PreviewPoint => {
    let pt = applyTransform(state, raw, candidate.transform, origin);
    for (let i = rig.surfaces.length - 1; i >= 0; i -= 1) {
      const s = rig.surfaces[i]!;
      pt = applyTransform(state, pt, { ...s, scale: s.scaleX }, canvasCenter);
    }
    return pt;
  };
  const rawCorners = [
    { x: baseRect.x, y: baseRect.y },
    { x: baseRect.x + baseRect.width, y: baseRect.y },
    { x: baseRect.x + baseRect.width, y: baseRect.y + baseRect.height },
    { x: baseRect.x, y: baseRect.y + baseRect.height },
  ] as const;
  const corners = rawCorners.map(applyFullPoint) as unknown as PreviewCandidateGeometry['corners'];
  const rawCenter = { x: baseRect.x + baseRect.width / 2, y: baseRect.y + baseRect.height / 2 };
  return { baseRect, center: applyFullPoint(rawCenter), corners };
}

const inverseTransform = (
  state: Pick<TimelineState, 'width' | 'height'>,
  point: PreviewPoint,
  transform: EffectivePreviewTransform,
  origin: PreviewPoint = { x: state.width / 2, y: state.height / 2 },
): PreviewPoint => {
  const translated = {
    x: point.x - transform.x / 100 * state.width,
    y: point.y - transform.y / 100 * state.height,
  };
  const rotated = rotatePoint(translated, origin, -transform.rotation);
  const safeX = Math.abs(transform.scaleX) < 1e-6 ? 1e-6 : transform.scaleX;
  const safeY = Math.abs(transform.scaleY) < 1e-6 ? 1e-6 : transform.scaleY;
  return {
    x: origin.x + (rotated.x - origin.x) / safeX,
    y: origin.y + (rotated.y - origin.y) / safeY,
  };
};

export function hitPreviewCandidates(state: TimelineState, absoluteFrame: number, point: PreviewPoint): PreviewCandidate[] {
  const canvasCenter = { x: state.width / 2, y: state.height / 2 };
  return visiblePreviewCandidates(state, absoluteFrame).filter((candidate) => {
    if (isVirtualCameraItem(candidate.item)) return false;
    const rect = previewBaseRect(state, candidate.item, candidate.localFrame);
    if (!rect.width || !rect.height) return false;
    const rig = resolveItemCameraRigAt(state, candidate.item, candidate.item.startFrame + candidate.localFrame);
    let mapped = point;
    for (const s of rig.surfaces) {
      mapped = inverseTransform(state, mapped, { ...s, scale: s.scaleX }, canvasCenter);
    }
    const origin = previewTransformOrigin(state, candidate.item);
    const local = inverseTransform(state, mapped, candidate.transform, origin);
    return local.x >= rect.x && local.x <= rect.x + rect.width
      && local.y >= rect.y && local.y <= rect.y + rect.height;
  });
}

const sameIds = (a: readonly string[], b: readonly string[]): boolean => (
  a.length === b.length && a.every((id, index) => id === b[index])
);

export function cyclePreviewCandidate(
  previous: ClickCycleState | null,
  point: PreviewPoint,
  candidates: readonly PreviewCandidate[],
  tolerance: number,
): { id: string; next: ClickCycleState } | null {
  if (!candidates.length) return null;
  const candidateIds = candidates.map(({ item }) => item.id);
  const repeated = !!previous
    && Math.hypot(point.x - previous.point.x, point.y - previous.point.y) <= tolerance
    && sameIds(previous.candidateIds, candidateIds);
  const index = repeated ? (previous.index + 1) % candidateIds.length : 0;
  return {
    id: candidateIds[index]!,
    next: { point, candidateIds, index },
  };
}

export function movePreviewTransform(
  start: EffectivePreviewTransform,
  deltaPreview: PreviewPoint,
  previewSize: PreviewSize,
): Pick<ClipTransform, 'x' | 'y'> {
  const dx = previewSize.width > 0 ? deltaPreview.x / previewSize.width * 100 : 0;
  const dy = previewSize.height > 0 ? deltaPreview.y / previewSize.height * 100 : 0;
  return {
    x: coerceKeyframeValue('x', start.x + dx),
    y: coerceKeyframeValue('y', start.y + dy),
  };
}

/**
 * Map a viewport client point onto the current preview canvas.
 * Always pass the live getBoundingClientRect() — a cached overlay origin
 * treats inspector open/close (canvas recenter) as a drag.
 */
export function previewPointerFromClient(
  client: PreviewPoint,
  canvas: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  composition: Pick<TimelineState, 'width' | 'height'>,
): { ui: PreviewPoint; composition: PreviewPoint } {
  const ui = { x: client.x - canvas.left, y: client.y - canvas.top };
  return {
    ui,
    composition: {
      x: canvas.width > 0 ? ui.x / canvas.width * composition.width : 0,
      y: canvas.height > 0 ? ui.y / canvas.height * composition.height : 0,
    },
  };
}

/** Screen-space pointer delta. Overlay translation/resize must not count. */
export function previewClientDelta(startClient: PreviewPoint, currentClient: PreviewPoint): PreviewPoint {
  return { x: currentClient.x - startClient.x, y: currentClient.y - startClient.y };
}

/**
 * Build one keyboard nudge against the exact transform value currently shown by
 * the preview and Inspector. Existing x/y curves receive a keyframe at the
 * playhead; un-keyframed clips update their static transform instead.
 */
export function keyboardPreviewNudgePlan(
  item: TimelineItem,
  absoluteFrame: number,
  direction: PreviewNudgeDirection,
  step = 1,
): KeyboardPreviewNudgePlan | null {
  if (!isVisualItemKind(item.kind)) return null;
  const prop: 'x' | 'y' = direction === 'left' || direction === 'right' ? 'x' : 'y';
  const delta = direction === 'left' || direction === 'up' ? -step : step;
  const localFrame = Math.round(absoluteFrame) - item.startFrame;
  if (localFrame < 0 || localFrame >= item.durationInFrames) return null;
  const keyframes = item.keyframes?.[prop];
  const current = effectivePreviewTransform(item, absoluteFrame)[prop];
  const value = coerceKeyframeValue(prop, current + delta);
  if (keyframes?.length) return { itemId: item.id, keyframe: { prop, localFrame, value } };
  return { itemId: item.id, transform: { [prop]: value } };
}

export function scalePreviewTransform(
  startScale: number,
  center: PreviewPoint,
  startPoint: PreviewPoint,
  currentPoint: PreviewPoint,
): number {
  const startDistance = Math.hypot(startPoint.x - center.x, startPoint.y - center.y);
  if (startDistance < 1e-6) return Math.max(0.05, coerceKeyframeValue('scale', startScale));
  const distance = Math.hypot(currentPoint.x - center.x, currentPoint.y - center.y);
  return Math.max(0.05, coerceKeyframeValue('scale', startScale * distance / startDistance));
}

/** Corner drag: both axes grow by the same distance factor (keeps aspect). */
export function uniformScaleAxesPreviewTransform(
  start: Pick<EffectivePreviewTransform, 'scaleX' | 'scaleY'>,
  center: PreviewPoint,
  startPoint: PreviewPoint,
  currentPoint: PreviewPoint,
): Pick<ClipTransform, 'scale' | 'scaleX' | 'scaleY'> {
  const startDistance = Math.hypot(startPoint.x - center.x, startPoint.y - center.y);
  const factor = startDistance < 1e-6
    ? 1
    : Math.hypot(currentPoint.x - center.x, currentPoint.y - center.y) / startDistance;
  const scaleX = Math.max(0.05, coerceKeyframeValue('scaleX', start.scaleX * factor));
  const scaleY = Math.max(0.05, coerceKeyframeValue('scaleY', start.scaleY * factor));
  const linked = Math.abs(scaleX - scaleY) < 1e-6;
  return linked
    ? { scale: scaleX, scaleX, scaleY }
    : { scaleX, scaleY };
}

const projectOnAxis = (
  center: PreviewPoint,
  point: PreviewPoint,
  axis: PreviewPoint,
): number => {
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return dx * axis.x + dy * axis.y;
};

/**
 * Edge drag: crop (cover/hide) the dragged-over region — not stretch.
 * Pointer is inverse-transformed into layer space; that edge of the crop window
 * snaps to the pointer while the opposite inset stays fixed.
 * Example: drag right edge left → increase crop.right, right side is masked out.
 */
export function edgeCropPreviewTransform(
  state: Pick<TimelineState, 'width' | 'height'>,
  transform: EffectivePreviewTransform,
  startCrop: FlexCrop | undefined,
  currentPoint: PreviewPoint,
  edge: PreviewScaleEdge,
): { crop: FlexCrop | undefined } {
  if (state.width <= 0 || state.height <= 0) {
    return { crop: compactFlexCrop(normalizedFlexCrop(startCrop)) };
  }
  const start = normalizedFlexCrop(startCrop);
  const local = inverseTransform(state, currentPoint, transform);
  const min = PREVIEW_CROP_MIN_SPAN;
  let { left, top, right, bottom } = start;
  if (edge === 'e') {
    const xPx = Math.round(local.x);
    const minX = Math.round((left + min) * state.width);
    const fx = Math.min(state.width, Math.max(minX, xPx));
    right = (state.width - fx) / state.width;
  } else if (edge === 'w') {
    const xPx = Math.round(local.x);
    const maxX = Math.round((1 - right - min) * state.width);
    const fx = Math.min(maxX, Math.max(0, xPx));
    left = fx / state.width;
  } else if (edge === 's') {
    const yPx = Math.round(local.y);
    const minY = Math.round((top + min) * state.height);
    const fy = Math.min(state.height, Math.max(minY, yPx));
    bottom = (state.height - fy) / state.height;
  } else {
    const yPx = Math.round(local.y);
    const maxY = Math.round((1 - bottom - min) * state.height);
    const fy = Math.min(maxY, Math.max(0, yPx));
    top = fy / state.height;
  }
  return { crop: compactFlexCrop({ left, top, right, bottom }) };
}

const clampUnit = (value: number, min = 0, max = 1): number => Math.max(min, Math.min(max, value));

/**
 * Resize a `solid` shape item's clip mask from an edge handle while keeping the opposite edge fixed.
 */
export function edgeResizeClipMask(
  state: Pick<TimelineState, 'width' | 'height'>,
  transform: EffectivePreviewTransform,
  startMask: ClipMask,
  currentPoint: PreviewPoint,
  edge: PreviewScaleEdge,
): ClipMask {
  const base = normalizeClipMask(startMask) ?? startMask;
  if (state.width <= 0 || state.height <= 0) return base;
  const local = inverseTransform(state, currentPoint, transform);
  const nx = clampUnit(local.x / state.width);
  const ny = clampUnit(local.y / state.height);
  const minSpan = 0.01;
  let left = clampUnit(base.x);
  let right = clampUnit(base.x + base.width);
  let top = clampUnit(base.y);
  let bottom = clampUnit(base.y + base.height);
  if (edge === 'e') {
    right = clampUnit(nx, Math.min(1, left + minSpan), 1);
    if (right - left < minSpan) left = Math.max(0, right - minSpan);
  } else if (edge === 'w') {
    left = clampUnit(nx, 0, Math.max(0, right - minSpan));
    if (right - left < minSpan) right = Math.min(1, left + minSpan);
  } else if (edge === 's') {
    bottom = clampUnit(ny, Math.min(1, top + minSpan), 1);
    if (bottom - top < minSpan) top = Math.max(0, bottom - minSpan);
  } else {
    top = clampUnit(ny, 0, Math.max(0, bottom - minSpan));
    if (bottom - top < minSpan) bottom = Math.min(1, top + minSpan);
  }
  const next: ClipMask = {
    ...base,
    x: left,
    y: top,
    width: Math.max(minSpan, right - left),
    height: Math.max(minSpan, bottom - top),
  };
  return normalizeClipMask(next) ?? next;
}

/**
 * Resize a composition mosaic item's region from an edge or corner handle without touching `transform.crop`.
 */
export function resizeCompositionMosaic(
  state: Pick<TimelineState, 'width' | 'height'>,
  transform: EffectivePreviewTransform,
  startMosaic: CompositionMosaic,
  currentPoint: PreviewPoint,
  handle: PreviewResizeHandle,
): CompositionMosaic {
  if (state.width <= 0 || state.height <= 0) return startMosaic;
  const local = inverseTransform(state, currentPoint, transform);
  const nx = clampUnit(local.x / state.width);
  const ny = clampUnit(local.y / state.height);
  const minSpan = 0.02;
  let left = clampUnit(startMosaic.centerX - startMosaic.width / 2);
  let right = clampUnit(startMosaic.centerX + startMosaic.width / 2);
  let top = clampUnit(startMosaic.centerY - startMosaic.height / 2);
  let bottom = clampUnit(startMosaic.centerY + startMosaic.height / 2);
  if (handle.includes('e')) {
    right = clampUnit(nx, Math.min(1, left + minSpan), 1);
    if (right - left < minSpan) left = Math.max(0, right - minSpan);
  }
  if (handle.includes('w')) {
    left = clampUnit(nx, 0, Math.max(0, right - minSpan));
    if (right - left < minSpan) right = Math.min(1, left + minSpan);
  }
  if (handle.includes('s')) {
    bottom = clampUnit(ny, Math.min(1, top + minSpan), 1);
    if (bottom - top < minSpan) top = Math.max(0, bottom - minSpan);
  }
  if (handle.includes('n')) {
    top = clampUnit(ny, 0, Math.max(0, bottom - minSpan));
    if (bottom - top < minSpan) bottom = Math.min(1, top + minSpan);
  }
  const width = clampUnit(right - left, 0.01, 1);
  const height = clampUnit(bottom - top, 0.01, 1);
  return {
    ...startMosaic,
    centerX: clampUnit(left + width / 2, 0, 1),
    centerY: clampUnit(top + height / 2, 0, 1),
    width,
    height,
  };
}

/**
 * Resize a composition mosaic item's region from an edge handle without touching `transform.crop`.
 */
export function edgeResizeCompositionMosaic(
  state: Pick<TimelineState, 'width' | 'height'>,
  transform: EffectivePreviewTransform,
  startMosaic: CompositionMosaic,
  currentPoint: PreviewPoint,
  edge: PreviewScaleEdge,
): CompositionMosaic {
  return resizeCompositionMosaic(state, transform, startMosaic, currentPoint, edge);
}

/** @deprecated Prefer edgeCropPreviewTransform — edge handles crop, they do not stretch. */
export function edgeScalePreviewTransform(
  start: Pick<EffectivePreviewTransform, 'scaleX' | 'scaleY' | 'rotation'>,
  center: PreviewPoint,
  startPoint: PreviewPoint,
  currentPoint: PreviewPoint,
  edge: PreviewScaleEdge,
): Pick<ClipTransform, 'scaleX' | 'scaleY'> {
  const rad = start.rotation * Math.PI / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const axisX = { x: cos, y: sin };
  const axisY = { x: -sin, y: cos };
  const horizontal = edge === 'e' || edge === 'w';
  const axis = horizontal ? axisX : axisY;
  const startProj = Math.abs(projectOnAxis(center, startPoint, axis));
  if (startProj < 1e-6) {
    return horizontal
      ? { scaleX: Math.max(0.05, start.scaleX) }
      : { scaleY: Math.max(0.05, start.scaleY) };
  }
  const factor = Math.abs(projectOnAxis(center, currentPoint, axis)) / startProj;
  if (horizontal) {
    return { scaleX: Math.max(0.05, coerceKeyframeValue('scaleX', start.scaleX * factor)) };
  }
  return { scaleY: Math.max(0.05, coerceKeyframeValue('scaleY', start.scaleY * factor)) };
}

const angle = (center: PreviewPoint, point: PreviewPoint): number => (
  Math.atan2(point.y - center.y, point.x - center.x) * 180 / Math.PI
);

export function rotatePreviewTransform(
  startRotation: number,
  center: PreviewPoint,
  startPoint: PreviewPoint,
  currentPoint: PreviewPoint,
): number {
  const delta = ((angle(center, currentPoint) - angle(center, startPoint) + 540) % 360) - 180;
  return coerceKeyframeValue('rotation', startRotation + delta);
}

const OVERLAY_PREEMPT_KINDS = new Set<TimelineItem['kind']>([
  'mosaic',
  'text',
  'solid',
  'image',
  'gif',
  'svg',
  'motion-graphic',
]);

/**
 * Whether a selected item's preview bounding box should take pointer priority
 * over unselected captions on the canvas (e.g., mosaic, text, stickers, PiP).
 * An untransformed full-frame base video on the bottom track yields to captions
 * so users can still click subtitles while inspecting the main video.
 */
export function shouldSelectedItemPreemptCaptions(
  state: TimelineState,
  candidate: PreviewCandidate,
): boolean {
  if (OVERLAY_PREEMPT_KINDS.has(candidate.item.kind)) return true;
  const visualTracks = timelineTrackIds(state).filter((id) => trackKind(state, id) === 'video');
  const bottomTrack = visualTracks.at(-1);
  if (bottomTrack && candidate.item.track !== bottomTrack) return true;
  const { transform, item } = candidate;
  return (
    Math.abs(transform.x) > 1e-3
    || Math.abs(transform.y) > 1e-3
    || Math.abs(transform.scaleX - 1) > 1e-3
    || Math.abs(transform.scaleY - 1) > 1e-3
    || Math.abs(transform.rotation) > 1e-3
    || Boolean(item.transform?.crop)
  );
}

/** Midpoints of the four edges in composition space (after transform). */
export function previewEdgeMidpoints(
  corners: readonly [PreviewPoint, PreviewPoint, PreviewPoint, PreviewPoint],
): Record<PreviewScaleEdge, PreviewPoint> {
  const mid = (a: PreviewPoint, b: PreviewPoint): PreviewPoint => ({
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  });
  return {
    n: mid(corners[0], corners[1]),
    e: mid(corners[1], corners[2]),
    s: mid(corners[2], corners[3]),
    w: mid(corners[3], corners[0]),
  };
}
