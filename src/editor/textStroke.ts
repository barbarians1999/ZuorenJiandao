export type TextStrokeQuality = 'high' | 'preview';

export interface TextStrokeSpec {
  /** Visible outer stroke thickness in CSS px (beyond the glyph fill edge). */
  widthPx: number;
  color: string;
  /** Stroke opacity in 0..1 (defaults to 1). */
  opacity?: number;
  /** When true, punch out the glyph interior so only the outer stroke renders. */
  hollow?: boolean;
  /** Rendering tier: `'high'` (default, export-grade circular AA) or `'preview'` (fast live playback). */
  quality?: TextStrokeQuality;
}

export interface TextStrokeOffset {
  dx: number;
  dy: number;
}

export interface TextStrokeStage {
  radiusPx: number;
  offsets: readonly TextStrokeOffset[];
}

export interface TextStrokeFilterModel {
  outerWidthPx: number;
  color: string;
  opacity: number;
  hollow: boolean;
  quality: TextStrokeQuality;
  coreDilatePx: number;
  preGate: {
    slope: number;
    intercept: number;
  } | null;
  stages: readonly TextStrokeStage[];
  aa: {
    blurPx: number;
    slope: number;
    intercept: number;
  } | null;
  region: {
    x: string;
    y: string;
    width: string;
    height: string;
  };
}

const MAX_STAGE1_RADIUS_PX = 1.2;
const MAX_GROWTH_RATIO = 1.55;
const MAX_STAGE1_CHORD_PX = 0.85;
const TARGET_MAX_INDENT_PX = 0.14;

function round3(value: number): number {
  return Number(value.toFixed(3));
}

function clampEvenCount(rawCount: number, min: number, max: number): number {
  const even = Math.ceil(rawCount / 2) * 2;
  return Math.min(max, Math.max(min, even));
}

function circularOffsets(radius: number, count: number, phaseRad: number): TextStrokeOffset[] {
  const offsets: TextStrokeOffset[] = [];
  for (let index = 0; index < count; index += 1) {
    const angle = phaseRad + (index * 2 * Math.PI) / count;
    offsets.push({
      dx: round3(Math.cos(angle) * radius),
      dy: round3(Math.sin(angle) * radius),
    });
  }
  return offsets;
}

/**
 * Decompose an arbitrary outer radius into hole-free, geometrically growing circular
 * Minkowski dilation stages. Each stage radius stays strictly below 2× the accumulated
 * prior radius so shifted copies always overlap with zero interior donut holes.
 */
function buildCircularDilationStages(totalRadiusPx: number): TextStrokeStage[] {
  let radii: number[];
  if (totalRadiusPx <= MAX_STAGE1_RADIUS_PX) {
    radii = [round3(totalRadiusPx)];
  } else {
    let stageCount = 2;
    while (MAX_STAGE1_RADIUS_PX * Math.pow(1 + MAX_GROWTH_RATIO, stageCount - 1) < totalRadiusPx) {
      stageCount += 1;
    }
    const r1 = stageCount === 2
      ? Math.min(MAX_STAGE1_RADIUS_PX, Math.max(0.6, totalRadiusPx / 2))
      : MAX_STAGE1_RADIUS_PX;
    const stepMultiplier = Math.pow(totalRadiusPx / r1, 1 / (stageCount - 1));
    radii = [round3(r1)];
    let accRadius = radii[0]!;
    for (let k = 1; k < stageCount - 1; k += 1) {
      const nextAcc = accRadius * stepMultiplier;
      const stepRadius = round3(nextAcc - accRadius);
      radii.push(stepRadius);
      accRadius += stepRadius;
    }
    radii.push(round3(Math.max(0.001, totalRadiusPx - accRadius)));
  }

  const stages: TextStrokeStage[] = [];
  let accumulatedPrior = 0;
  for (let stageIndex = 0; stageIndex < radii.length; stageIndex += 1) {
    const r = radii[stageIndex]!;
    let count: number;
    if (accumulatedPrior === 0) {
      const rawN = r <= 0 ? 8 : Math.PI / Math.asin(Math.min(1, MAX_STAGE1_CHORD_PX / (2 * r)));
      count = clampEvenCount(rawN, 8, 14);
    } else {
      const maxChord = Math.sqrt(8 * accumulatedPrior * TARGET_MAX_INDENT_PX);
      const rawN = r <= 0 ? 10 : Math.PI / Math.asin(Math.min(1, maxChord / (2 * r)));
      count = clampEvenCount(rawN, 10, 24);
    }
    const phaseRad = stageIndex % 2 === 1 ? Math.PI / count : 0;
    stages.push({
      radiusPx: r,
      offsets: circularOffsets(r, count, phaseRad),
    });
    accumulatedPrior += r;
  }
  return stages;
}

function buildPreviewCircularDilationStages(totalRadiusPx: number): {
  coreDilatePx: number;
  stages: TextStrokeStage[];
} {
  if (totalRadiusPx <= 2.4) {
    return {
      coreDilatePx: 0,
      stages: [{ radiusPx: round3(totalRadiusPx), offsets: circularOffsets(totalRadiusPx, 8, 0) }],
    };
  }
  const r1 = round3(totalRadiusPx * 0.42);
  const r2 = round3(Math.max(0.001, totalRadiusPx - r1));
  const coreDilatePx = r1 > 1.8 ? round3(r1 * 0.55) : 0;
  return {
    coreDilatePx,
    stages: [
      { radiusPx: r1, offsets: circularOffsets(r1, 8, 0) },
      { radiusPx: r2, offsets: circularOffsets(r2, 8, Math.PI / 8) },
    ],
  };
}

/**
 * Build a multi-stage circular Euclidean dilation + pre-gate + isotropic Gaussian AA
 * model for spike-free, smooth outer text strokes and hollow outlines.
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

  const quality: TextStrokeQuality = spec.quality === 'preview' ? 'preview' : 'high';
  if (quality === 'preview') {
    const previewDilation = buildPreviewCircularDilationStages(outerWidthPx);
    const padPct = outerWidthPx <= 4
      ? 35
      : Math.min(80, Math.ceil(35 + (outerWidthPx - 4) * 2.5));
    return {
      outerWidthPx,
      color,
      opacity,
      hollow: spec.hollow === true,
      quality,
      coreDilatePx: previewDilation.coreDilatePx,
      preGate: null,
      stages: previewDilation.stages,
      aa: null,
      region: {
        x: `-${padPct}%`,
        y: `-${padPct}%`,
        width: `${100 + padPct * 2}%`,
        height: `${100 + padPct * 2}%`,
      },
    };
  }

  const padPct = outerWidthPx <= 4
    ? 35
    : Math.min(120, Math.ceil(35 + (outerWidthPx - 4) * 3.5));

  return {
    outerWidthPx,
    color,
    opacity,
    hollow: spec.hollow === true,
    quality,
    coreDilatePx: 0,
    preGate: { slope: 1.8, intercept: -0.22 },
    stages: buildCircularDilationStages(outerWidthPx),
    aa: {
      blurPx: round3(Math.min(0.65, Math.max(0.35, outerWidthPx * 0.45))),
      slope: 1.4,
      intercept: -0.2,
    },
    region: {
      x: `-${padPct}%`,
      y: `-${padPct}%`,
      width: `${100 + padPct * 2}%`,
      height: `${100 + padPct * 2}%`,
    },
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
