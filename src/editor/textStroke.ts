export interface TextStrokeSpec {
  /** Visible outer stroke thickness in CSS px (beyond the glyph fill edge). */
  widthPx: number;
  color: string;
  /** Stroke opacity in 0..1 (defaults to 1). */
  opacity?: number;
}

export interface TextStrokeOffset {
  dx: number;
  dy: number;
}

export interface TextStrokeFilterModel {
  outerWidthPx: number;
  color: string;
  opacity: number;
  coreDilatePx: number;
  stage1Offsets: readonly TextStrokeOffset[];
  stage2Offsets: readonly TextStrokeOffset[];
  region: {
    x: string;
    y: string;
    width: string;
    height: string;
  };
}

const STAGE1_RATIO = 0.42;
const STAGE2_RATIO = 0.58;
const STAGE1_COUNT = 8;
const STAGE2_COUNT = 16;
const STAGE1_EXPONENT = 0.55;
const STAGE2_EXPONENT = 0.58;
const CORE_THRESHOLD_PX = 2.5;
const CORE_RATIO = 0.35;

function round3(value: number): number {
  return Number(value.toFixed(3));
}

function superellipseOffsets(radius: number, count: number, exponent: number): TextStrokeOffset[] {
  const offsets: TextStrokeOffset[] = [];
  for (let index = 0; index < count; index += 1) {
    const angle = (index * 2 * Math.PI) / count;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    offsets.push({
      dx: round3(Math.sign(cos) * Math.pow(Math.abs(cos), exponent) * radius),
      dy: round3(Math.sign(sin) * Math.pow(Math.abs(sin), exponent) * radius),
    });
  }
  return offsets;
}

/**
 * Build a two-stage Minkowski superellipse dilation model for crisp, spike-free text strokes.
 * Using continuous sub-pixel offsets preserves sharp corner definition without miter-join burrs
 * or jagged edge stepping.
 */
export function buildTextStrokeFilterModel(spec: TextStrokeSpec | null | undefined): TextStrokeFilterModel | null {
  if (!spec || typeof spec.widthPx !== 'number' || !Number.isFinite(spec.widthPx) || spec.widthPx <= 0) {
    return null;
  }
  const color = typeof spec.color === 'string' && spec.color.trim() ? spec.color.trim() : '#000000';
  const rawOpacity = spec.opacity === undefined ? 1 : spec.opacity;
  if (!Number.isFinite(rawOpacity) || rawOpacity <= 0) return null;
  const opacity = Math.max(0, Math.min(1, rawOpacity));
  const outerWidthPx = round3(spec.widthPx);
  if (outerWidthPx <= 0) return null;

  return {
    outerWidthPx,
    color,
    opacity,
    coreDilatePx: outerWidthPx > CORE_THRESHOLD_PX ? round3(outerWidthPx * CORE_RATIO) : 0,
    stage1Offsets: superellipseOffsets(outerWidthPx * STAGE1_RATIO, STAGE1_COUNT, STAGE1_EXPONENT),
    stage2Offsets: superellipseOffsets(outerWidthPx * STAGE2_RATIO, STAGE2_COUNT, STAGE2_EXPONENT),
    region: { x: '-35%', y: '-35%', width: '170%', height: '170%' },
  };
}

export function sanitizeSvgId(rawId: string): string {
  return rawId.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/** Split a CSS shadow list on top-level commas while preserving `rgb(...)`/`rgba(...)` arguments. */
export function splitCssShadowLayers(shadow: string | undefined): string[] {
  if (!shadow || shadow.trim().toLowerCase() === 'none') return [];
  const layers: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < shadow.length; index += 1) {
    const character = shadow[index];
    if (character === '(') depth += 1;
    else if (character === ')') depth = Math.max(0, depth - 1);
    else if (character === ',' && depth === 0) {
      const slice = shadow.slice(start, index).trim();
      if (slice) layers.push(slice);
      start = index + 1;
    }
  }
  const tail = shadow.slice(start).trim();
  if (tail) layers.push(tail);
  return layers;
}

/** Convert CSS `text-shadow` layers to CSS `filter: drop-shadow(...)` calls so shadows sit behind the stroke. */
export function cssTextShadowToDropShadows(textShadow: string | undefined): string[] {
  return splitCssShadowLayers(textShadow)
    .map((layer) => layer.replace(/^\s*inset\s+/i, '').trim())
    .filter(Boolean)
    .map((layer) => `drop-shadow(${layer})`);
}

/** Combine an optional SVG stroke filter reference with converted `drop-shadow(...)` layers. */
export function composeTextFilterCss(filterId: string | null | undefined, textShadow?: string): string | undefined {
  if (!filterId) return undefined;
  const parts = [`url(#${filterId})`, ...cssTextShadowToDropShadows(textShadow)];
  return parts.join(' ');
}
