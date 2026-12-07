import { LAYER_STYLING_PROP_KEYS, validateLayerStylingProps } from './layerStyling';

export type VectorShapeKind =
  | 'line'
  | 'rect'
  | 'arrow'
  | 'converge-arrows'
  | 'diverge-arrows'
  | 'bracket-arrow';

export type VectorDashPattern = 'solid' | 'dashed' | 'dotted';
export type VectorFlowDirection = 'right' | 'left' | 'up' | 'down';
export type VectorBranchStyle = 'curved' | 'elbow';

export interface ResolvedVectorShape {
  kind: VectorShapeKind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  strokeWidth: number;
  dashPattern: VectorDashPattern;
  opacity: number;
  cornerRadius: number;
  fillColor: string;
  fillOpacity: number;
  arrowHeadSize: number;
  bidirectional: boolean;
  direction: VectorFlowDirection;
  branchCount: number;
  branchStyle: VectorBranchStyle;
  drawDurationSec: number;
  drawStartSec: number;
}

export const VECTOR_SHAPE_KINDS: ReadonlyArray<{ id: VectorShapeKind; label: string }> = [
  { id: 'line', label: '精细直线' },
  { id: 'rect', label: '矩形边框' },
  { id: 'arrow', label: '指向箭头' },
  { id: 'converge-arrows', label: '汇聚箭头' },
  { id: 'diverge-arrows', label: '发散箭头' },
  { id: 'bracket-arrow', label: '括弧合并' },
];

export function isTopologyVectorShape(kind: VectorShapeKind): boolean {
  return kind === 'converge-arrows' || kind === 'diverge-arrows' || kind === 'bracket-arrow';
}

export function isVectorShapeKind(value: unknown): value is VectorShapeKind {
  return value === 'line'
    || value === 'rect'
    || value === 'arrow'
    || value === 'converge-arrows'
    || value === 'diverge-arrows'
    || value === 'bracket-arrow';
}

export const VECTOR_SHAPE_DEFAULTS: Record<VectorShapeKind, Partial<ResolvedVectorShape>> = {
  line: {
    x1: 0.25,
    y1: 0.5,
    x2: 0.75,
    y2: 0.5,
    color: '#d4af37',
    strokeWidth: 2,
    dashPattern: 'solid',
    opacity: 100,
    drawDurationSec: 0,
    drawStartSec: 0,
  },
  rect: {
    x: 0.25,
    y: 0.25,
    width: 0.5,
    height: 0.5,
    color: '#d4af37',
    strokeWidth: 3,
    dashPattern: 'solid',
    cornerRadius: 4,
    fillColor: '#000000',
    fillOpacity: 0,
    opacity: 100,
    drawDurationSec: 0,
    drawStartSec: 0,
  },
  arrow: {
    x1: 0.25,
    y1: 0.5,
    x2: 0.75,
    y2: 0.5,
    color: '#d4af37',
    strokeWidth: 3,
    dashPattern: 'solid',
    arrowHeadSize: 16,
    bidirectional: false,
    opacity: 100,
    drawDurationSec: 0,
    drawStartSec: 0,
  },
  'converge-arrows': {
    x: 0.22,
    y: 0.24,
    width: 0.56,
    height: 0.34,
    color: '#d4af37',
    strokeWidth: 4,
    dashPattern: 'solid',
    arrowHeadSize: 18,
    direction: 'down',
    branchCount: 3,
    branchStyle: 'curved',
    drawDurationSec: 0.6,
    drawStartSec: 0,
    opacity: 100,
  },
  'diverge-arrows': {
    x: 0.22,
    y: 0.24,
    width: 0.56,
    height: 0.34,
    color: '#d4af37',
    strokeWidth: 4,
    dashPattern: 'solid',
    arrowHeadSize: 18,
    direction: 'up',
    branchCount: 3,
    branchStyle: 'curved',
    drawDurationSec: 0.6,
    drawStartSec: 0,
    opacity: 100,
  },
  'bracket-arrow': {
    x: 0.25,
    y: 0.26,
    width: 0.42,
    height: 0.36,
    color: '#d4af37',
    strokeWidth: 4,
    dashPattern: 'solid',
    arrowHeadSize: 18,
    direction: 'right',
    branchCount: 2,
    branchStyle: 'curved',
    drawDurationSec: 0.6,
    drawStartSec: 0,
    opacity: 100,
  },
};

export const VECTOR_SHAPE_PROP_KEYS = [
  'shapeKind',
  'x1',
  'y1',
  'x2',
  'y2',
  'x',
  'y',
  'width',
  'height',
  'color',
  'strokeWidth',
  'dashPattern',
  'opacity',
  'cornerRadius',
  'fillColor',
  'fillOpacity',
  'arrowHeadSize',
  'bidirectional',
  'direction',
  'branchCount',
  'branchStyle',
  'drawDurationSec',
  'drawStartSec',
] as const;

const ALLOWED_VECTOR_SHAPE_KEYS = new Set([
  ...VECTOR_SHAPE_PROP_KEYS,
  ...LAYER_STYLING_PROP_KEYS,
]);

const clamp = (value: unknown, fallback: number, min: number, max: number): number => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
};

const hexOr = (value: unknown, fallback: string): string => (
  typeof value === 'string' && value.trim() ? value.trim() : fallback
);

function parseDirection(raw: unknown, fallback: VectorFlowDirection): VectorFlowDirection {
  return raw === 'right' || raw === 'left' || raw === 'up' || raw === 'down' ? raw : fallback;
}

function parseBranchStyle(raw: unknown, fallback: VectorBranchStyle): VectorBranchStyle {
  return raw === 'curved' || raw === 'elbow' ? raw : fallback;
}

export function resolveVectorShape(props: Record<string, unknown> = {}): ResolvedVectorShape | null {
  const rawKind = props.shapeKind;
  if (!isVectorShapeKind(rawKind)) return null;
  const defaults = VECTOR_SHAPE_DEFAULTS[rawKind];
  const dashPattern: VectorDashPattern =
    props.dashPattern === 'dashed' || props.dashPattern === 'dotted' ? props.dashPattern : 'solid';
  return {
    kind: rawKind,
    x1: clamp(props.x1, defaults.x1 ?? 0.25, 0, 1),
    y1: clamp(props.y1, defaults.y1 ?? 0.5, 0, 1),
    x2: clamp(props.x2, defaults.x2 ?? 0.75, 0, 1),
    y2: clamp(props.y2, defaults.y2 ?? 0.5, 0, 1),
    x: clamp(props.x, defaults.x ?? 0.25, 0, 1),
    y: clamp(props.y, defaults.y ?? 0.25, 0, 1),
    width: clamp(props.width, defaults.width ?? 0.5, 0.01, 1),
    height: clamp(props.height, defaults.height ?? 0.5, 0.01, 1),
    color: hexOr(props.color, defaults.color ?? '#d4af37'),
    strokeWidth: clamp(props.strokeWidth, defaults.strokeWidth ?? 2, 1, 20),
    dashPattern,
    opacity: clamp(props.opacity, defaults.opacity ?? 100, 0, 100),
    cornerRadius: clamp(props.cornerRadius, defaults.cornerRadius ?? 0, 0, 80),
    fillColor: hexOr(props.fillColor, defaults.fillColor ?? '#000000'),
    fillOpacity: clamp(props.fillOpacity, defaults.fillOpacity ?? 0, 0, 100),
    arrowHeadSize: clamp(props.arrowHeadSize, defaults.arrowHeadSize ?? 16, 6, 48),
    bidirectional: props.bidirectional === true,
    direction: parseDirection(props.direction, defaults.direction ?? 'right'),
    branchCount: Math.round(clamp(props.branchCount, defaults.branchCount ?? 3, 2, 6)),
    branchStyle: parseBranchStyle(props.branchStyle, defaults.branchStyle ?? 'curved'),
    drawDurationSec: clamp(props.drawDurationSec, defaults.drawDurationSec ?? 0, 0, 15),
    drawStartSec: clamp(props.drawStartSec, defaults.drawStartSec ?? 0, 0, 60),
  };
}

export interface TopologyPathSegment {
  d: string;
  stage: 'primary' | 'secondary';
}

export interface TopologyGeometry {
  paths: TopologyPathSegment[];
  arrowheads: Array<{ points: string }>;
  box: { x: number; y: number; width: number; height: number };
}

export function buildTopologyGeometry(
  shape: ResolvedVectorShape,
  canvasW: number,
  canvasH: number,
): TopologyGeometry {
  const bx = shape.x * canvasW;
  const by = shape.y * canvasH;
  const bw = Math.max(12, shape.width * canvasW);
  const bh = Math.max(12, shape.height * canvasH);
  const dir = shape.direction;

  const pt = (u: number, v: number): { x: number; y: number } => {
    if (dir === 'left') return { x: bx + (1 - u) * bw, y: by + v * bh };
    if (dir === 'down') return { x: bx + v * bw, y: by + u * bh };
    if (dir === 'up') return { x: bx + v * bw, y: by + (1 - u) * bh };
    return { x: bx + u * bw, y: by + v * bh };
  };

  const flowSpan = dir === 'left' || dir === 'right' ? bw : bh;
  const headPx = shape.arrowHeadSize;
  const headU = Math.min(0.28, headPx / Math.max(24, flowSpan));
  const tipBackU = Math.max(0.55, 1 - headU * 0.72);

  const vec = dir === 'left'
    ? { dx: -1, dy: 0 }
    : dir === 'down'
      ? { dx: 0, dy: 1 }
      : dir === 'up'
        ? { dx: 0, dy: -1 }
        : { dx: 1, dy: 0 };
  const perp = { dx: -vec.dy, dy: vec.dx };

  const makeHead = (tipU: number, tipV: number): { points: string } => {
    const t = pt(tipU, tipV);
    const b1x = t.x - vec.dx * headPx + perp.dx * (headPx * 0.48);
    const b1y = t.y - vec.dy * headPx + perp.dy * (headPx * 0.48);
    const b2x = t.x - vec.dx * headPx - perp.dx * (headPx * 0.48);
    const b2y = t.y - vec.dy * headPx - perp.dy * (headPx * 0.48);
    return {
      points: `${t.x.toFixed(1)},${t.y.toFixed(1)} ${b1x.toFixed(1)},${b1y.toFixed(1)} ${b2x.toFixed(1)},${b2y.toFixed(1)}`,
    };
  };

  const fmt = (p: { x: number; y: number }) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
  const paths: TopologyPathSegment[] = [];
  const arrowheads: Array<{ points: string }> = [];

  if (shape.kind === 'converge-arrows') {
    const n = Math.max(2, Math.min(6, shape.branchCount));
    const uMerge = 0.6;
    const pMerge = pt(uMerge, 0.5);
    for (let i = 0; i < n; i += 1) {
      const vi = i / (n - 1);
      const p0 = pt(0, vi);
      if (Math.abs(vi - 0.5) < 1e-4) {
        paths.push({ d: `M ${fmt(p0)} L ${fmt(pMerge)}`, stage: 'primary' });
      } else if (shape.branchStyle === 'elbow') {
        const e1 = pt(0.32, vi);
        const e2 = pt(0.32, 0.5);
        paths.push({ d: `M ${fmt(p0)} L ${fmt(e1)} L ${fmt(e2)} L ${fmt(pMerge)}`, stage: 'primary' });
      } else {
        const c1 = pt(0.32, vi);
        const c2 = pt(0.30, 0.5);
        paths.push({ d: `M ${fmt(p0)} C ${fmt(c1)}, ${fmt(c2)}, ${fmt(pMerge)}`, stage: 'primary' });
      }
    }
    const pEnd = pt(tipBackU, 0.5);
    paths.push({ d: `M ${fmt(pMerge)} L ${fmt(pEnd)}`, stage: 'secondary' });
    arrowheads.push(makeHead(1, 0.5));
  } else if (shape.kind === 'diverge-arrows') {
    const n = Math.max(2, Math.min(6, shape.branchCount));
    const uSplit = 0.38;
    const pStart = pt(0, 0.5);
    const pSplit = pt(uSplit, 0.5);
    paths.push({ d: `M ${fmt(pStart)} L ${fmt(pSplit)}`, stage: 'primary' });
    for (let i = 0; i < n; i += 1) {
      const vi = i / (n - 1);
      const pEnd = pt(tipBackU, vi);
      if (Math.abs(vi - 0.5) < 1e-4) {
        paths.push({ d: `M ${fmt(pSplit)} L ${fmt(pEnd)}`, stage: 'secondary' });
      } else if (shape.branchStyle === 'elbow') {
        const e1 = pt(0.64, 0.5);
        const e2 = pt(0.64, vi);
        paths.push({ d: `M ${fmt(pSplit)} L ${fmt(e1)} L ${fmt(e2)} L ${fmt(pEnd)}`, stage: 'secondary' });
      } else {
        const c1 = pt(0.66, 0.5);
        const c2 = pt(0.66, vi);
        paths.push({ d: `M ${fmt(pSplit)} C ${fmt(c1)}, ${fmt(c2)}, ${fmt(pEnd)}`, stage: 'secondary' });
      }
      arrowheads.push(makeHead(1, vi));
    }
  } else {
    // bracket-arrow: curly brace or square bracket merging into a pointing arrow
    if (shape.branchStyle === 'elbow') {
      const pTop = pt(0, 0.04);
      const pTopCorner = pt(0.24, 0.04);
      const pBotCorner = pt(0.24, 0.96);
      const pBot = pt(0, 0.96);
      const pMid = pt(0.24, 0.5);
      paths.push({ d: `M ${fmt(pTop)} L ${fmt(pTopCorner)} L ${fmt(pMid)}`, stage: 'primary' });
      paths.push({ d: `M ${fmt(pBot)} L ${fmt(pBotCorner)} L ${fmt(pMid)}`, stage: 'primary' });
      paths.push({ d: `M ${fmt(pMid)} L ${fmt(pt(tipBackU, 0.5))}`, stage: 'secondary' });
    } else {
      const pTop = pt(0, 0.04);
      const pBot = pt(0, 0.96);
      const pApex = pt(0.36, 0.5);
      paths.push({
        d: `M ${fmt(pTop)} C ${fmt(pt(0.24, 0.04))}, ${fmt(pt(0.14, 0.46))}, ${fmt(pApex)}`,
        stage: 'primary',
      });
      paths.push({
        d: `M ${fmt(pBot)} C ${fmt(pt(0.24, 0.96))}, ${fmt(pt(0.14, 0.54))}, ${fmt(pApex)}`,
        stage: 'primary',
      });
      paths.push({ d: `M ${fmt(pApex)} L ${fmt(pt(tipBackU, 0.5))}`, stage: 'secondary' });
    }
    arrowheads.push(makeHead(1, 0.5));
  }

  return {
    paths,
    arrowheads,
    box: { x: bx, y: by, width: bw, height: bh },
  };
}

export function vectorShapeBounds(
  shape: ResolvedVectorShape,
  canvasW: number,
  canvasH: number,
  minHitPx = 24,
): { x: number; y: number; width: number; height: number } {
  if (canvasW <= 0 || canvasH <= 0) return { x: 0, y: 0, width: 0, height: 0 };
  if (shape.kind === 'rect' || isTopologyVectorShape(shape.kind)) {
    const rawW = shape.width * canvasW;
    const rawH = shape.height * canvasH;
    const extraPad = isTopologyVectorShape(shape.kind) ? Math.max(0, shape.arrowHeadSize * 0.6 + shape.strokeWidth) : 0;
    const width = Math.max(minHitPx, rawW + extraPad);
    const height = Math.max(minHitPx, rawH + extraPad);
    const x = shape.x * canvasW - (width - rawW) / 2;
    const y = shape.y * canvasH - (height - rawH) / 2;
    return { x, y, width, height };
  }
  const px1 = shape.x1 * canvasW;
  const py1 = shape.y1 * canvasH;
  const px2 = shape.x2 * canvasW;
  const py2 = shape.y2 * canvasH;
  const pad = Math.max(minHitPx / 2, shape.strokeWidth / 2 + (shape.kind === 'arrow' ? shape.arrowHeadSize * 0.6 : 4));
  const minX = Math.min(px1, px2) - pad;
  const minY = Math.min(py1, py2) - pad;
  const maxX = Math.max(px1, px2) + pad;
  const maxY = Math.max(py1, py2) + pad;
  return {
    x: minX,
    y: minY,
    width: Math.max(minHitPx, maxX - minX),
    height: Math.max(minHitPx, maxY - minY),
  };
}

export function validateVectorShapeProps(props: Record<string, unknown>): string | null {
  if (!isVectorShapeKind(props.shapeKind)) {
    return `shapeKind must be "line", "rect", "arrow", "converge-arrows", "diverge-arrows", or "bracket-arrow" (got ${String(props.shapeKind)})`;
  }
  for (const key of Object.keys(props)) {
    if (!ALLOWED_VECTOR_SHAPE_KEYS.has(key)) {
      return `unsupported shape prop "${key}". Supported: ${[...ALLOWED_VECTOR_SHAPE_KEYS].join(', ')}`;
    }
  }
  const layerErr = validateLayerStylingProps(props);
  if (layerErr) return layerErr;
  for (const unitKey of ['x1', 'y1', 'x2', 'y2', 'x', 'y', 'width', 'height'] as const) {
    if (props[unitKey] !== undefined) {
      const n = props[unitKey];
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1) {
        return `shape prop "${unitKey}" must be a normalized finite number in 0..1`;
      }
    }
  }
  if (props.strokeWidth !== undefined) {
    const sw = props.strokeWidth;
    if (typeof sw !== 'number' || !Number.isFinite(sw) || sw < 1 || sw > 20) {
      return 'shape strokeWidth must be a finite number in 1..20 (px)';
    }
  }
  if (props.dashPattern !== undefined && props.dashPattern !== 'solid' && props.dashPattern !== 'dashed' && props.dashPattern !== 'dotted') {
    return `shape dashPattern must be "solid", "dashed", or "dotted" (got ${String(props.dashPattern)})`;
  }
  if (props.direction !== undefined && props.direction !== 'right' && props.direction !== 'left' && props.direction !== 'up' && props.direction !== 'down') {
    return `shape direction must be "right", "left", "up", or "down" (got ${String(props.direction)})`;
  }
  if (props.branchStyle !== undefined && props.branchStyle !== 'curved' && props.branchStyle !== 'elbow') {
    return `shape branchStyle must be "curved" or "elbow" (got ${String(props.branchStyle)})`;
  }
  if (props.branchCount !== undefined) {
    const bc = props.branchCount;
    if (typeof bc !== 'number' || !Number.isFinite(bc) || bc < 2 || bc > 6) {
      return 'shape branchCount must be a finite number in 2..6';
    }
  }
  if (props.drawDurationSec !== undefined) {
    const dd = props.drawDurationSec;
    if (typeof dd !== 'number' || !Number.isFinite(dd) || dd < 0 || dd > 15) {
      return 'shape drawDurationSec must be a finite number in 0..15';
    }
  }
  if (props.drawStartSec !== undefined) {
    const ds = props.drawStartSec;
    if (typeof ds !== 'number' || !Number.isFinite(ds) || ds < 0 || ds > 60) {
      return 'shape drawStartSec must be a finite number in 0..60';
    }
  }
  for (const numKey of ['opacity', 'cornerRadius', 'fillOpacity', 'arrowHeadSize'] as const) {
    if (props[numKey] !== undefined && (typeof props[numKey] !== 'number' || !Number.isFinite(props[numKey]))) {
      return `shape prop "${numKey}" must be a finite number`;
    }
  }
  return null;
}
