import type { AspectFit, MediaAsset, TimelineItem } from './types';
import { timelineItemAssetId } from './mediaAssetUsage';

export interface VisualFrameSize {
  width: number;
  height: number;
}

export interface VisualFrameRect extends VisualFrameSize {
  x: number;
  y: number;
}

export interface ResolvedVisualSourceDimensions extends VisualFrameSize {
  known: boolean;
}

const finitePositive = (value: number, fallback: number): number => (
  Number.isFinite(value) && value > 0 ? value : fallback
);

const positiveDimension = (value: unknown): number | undefined => (
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
);

/** Resolve source dimensions from the clip, falling back to its linked pool asset before using canvas dimensions. */
export function resolveVisualSourceDimensions(
  item: TimelineItem,
  assets: readonly MediaAsset[] | undefined,
  fallback: VisualFrameSize,
): ResolvedVisualSourceDimensions {
  if (item.kind === 'solid') {
    return { width: fallback.width, height: fallback.height, known: true };
  }
  const itemW = positiveDimension(item.width);
  const itemH = positiveDimension(item.height);
  if (itemW !== undefined && itemH !== undefined) {
    return { width: itemW, height: itemH, known: true };
  }
  if (assets?.length) {
    const assetId = timelineItemAssetId(item, assets);
    const asset = assetId ? assets.find((candidate) => candidate.id === assetId) : undefined;
    const assetW = positiveDimension(asset?.width);
    const assetH = positiveDimension(asset?.height);
    if (assetW !== undefined && assetH !== undefined) {
      return { width: assetW, height: assetH, known: true };
    }
  }
  return { width: fallback.width, height: fallback.height, known: false };
}

/** The full source frame after object-fit, including cover overflow. */
export function renderedVisualFrameRect(
  canvas: VisualFrameSize,
  source: VisualFrameSize,
  fit: AspectFit,
): VisualFrameRect {
  const canvasWidth = finitePositive(canvas.width, 0);
  const canvasHeight = finitePositive(canvas.height, 0);
  if (!canvasWidth || !canvasHeight) return { x: 0, y: 0, width: 0, height: 0 };
  const sourceWidth = finitePositive(source.width, canvasWidth);
  const sourceHeight = finitePositive(source.height, canvasHeight);
  const scale = fit === 'cover'
    ? Math.max(canvasWidth / sourceWidth, canvasHeight / sourceHeight)
    : Math.min(canvasWidth / sourceWidth, canvasHeight / sourceHeight);
  // Whole composition pixels so Crop Top/Bottom and the orange box step 1px.
  // Unrounded contain of 16:9 on 9:16 is y=656.25, h=607.5 — browsers paint that
  // box on integers while the overlay kept the fractions, so the cut drifted.
  const width = Math.round(sourceWidth * scale);
  const height = Math.round(sourceHeight * scale);
  return {
    x: Math.round((canvasWidth - width) / 2),
    y: Math.round((canvasHeight - height) / 2),
    width,
    height,
  };
}

/**
 * The visible source rectangle inside the composition before clip transforms.
 * `contain` keeps the source aspect; `cover` exposes the canvas-sized crop.
 */
export function visibleVisualFrameRect(
  canvas: VisualFrameSize,
  source: VisualFrameSize,
  fit: AspectFit,
): VisualFrameRect {
  const rendered = renderedVisualFrameRect(canvas, source, fit);
  return fit === 'cover'
    ? { x: 0, y: 0, width: finitePositive(canvas.width, 0), height: finitePositive(canvas.height, 0) }
    : rendered;
}

/**
 * Replaced media inside {@link visibleVisualFrameRect} already sits in the
 * contain/cover box. `contain` again letterboxes when the file's real aspect
 * differs from stored width/height (often 5–15px top/bottom) while the orange
 * outline hugs the metadata box. `fill` paints to that box; `cover` stays cover.
 */
export function objectFitInsideVisualFrame(
  fit: AspectFit,
  knownSourceDimensions = true,
): 'cover' | 'fill' | 'contain' {
  if (fit === 'cover') return 'cover';
  return knownSourceDimensions ? 'fill' : 'contain';
}

/** CSS normalizes over-large radii too, but resolving here keeps preview/export geometry explicit. */
export function clampVisualBorderRadius(
  borderRadius: number,
  frame: VisualFrameSize,
): number {
  if (!Number.isFinite(borderRadius) || borderRadius <= 0) return 0;
  return Math.min(borderRadius, Math.max(0, Math.floor(Math.min(frame.width, frame.height) / 2)));
}
