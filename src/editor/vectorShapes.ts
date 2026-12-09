import { LAYER_STYLING_PROP_KEYS, validateLayerStylingProps } from './layerStyling';

export type VectorShapeKind =
  | 'line'
  | 'rect'
  | 'arrow'
  | 'path'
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
  pathPoints: Array<[number, number]>;
  pathSmooth: boolean;
  showEndArrow: boolean;
  showHeadDot: boolean;
  drawDurationSec: number;
  drawStartSec: number;
}

export const VECTOR_SHAPE_KINDS: ReadonlyArray<{ id: VectorShapeKind; label: string }> = [
  { id: 'line', label: '精细直线' },
  { id: 'rect', label: '矩形边框' },
  { id: 'arrow', label: '指向箭头' },
  { id: 'path', label: '自定义路径' },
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
    || value === 'path'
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
  path: {
    pathPoints: [[0.18, 0.65], [0.42, 0.42], [0.65, 0.52], [0.84, 0.28]],
    pathSmooth: true,
    showEndArrow: true,
    showHeadDot: true,
    color: '#c83228',
    strokeWidth: 5,
    dashPattern: 'solid',
    arrowHeadSize: 18,
    opacity: 100,
    drawDurationSec: 1.4,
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
  'pathPoints',
  'pathSmooth',
  'showEndArrow',
  'showHeadDot',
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

const DEFAULT_PATH_POINTS: Array<[number, number]> = [
  [0.18, 0.65],
  [0.42, 0.42],
  [0.65, 0.52],
  [0.84, 0.28],
];

function parsePathPoints(raw: unknown, fallback: Array<[number, number]> = DEFAULT_PATH_POINTS): Array<[number, number]> {
  if (!Array.isArray(raw) || raw.length < 2) return fallback;
  const pts: Array<[number, number]> = [];
  for (const entry of raw.slice(0, 64)) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const x = Number(entry[0]);
    const y = Number(entry[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    pts.push([Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))]);
  }
  return pts.length >= 2 ? pts : fallback;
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
    pathPoints: parsePathPoints(props.pathPoints, defaults.pathPoints ?? DEFAULT_PATH_POINTS),
    pathSmooth: props.pathSmooth !== false,
    showEndArrow: props.showEndArrow !== false,
    showHeadDot: props.showHeadDot !== false,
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

export interface CustomPathGeometry {
  d: string;
  totalLen: number;
  sampleAt: (t: number) => { x: number; y: number; angleDeg: number };
}

/** Build smooth Catmull-Rom or straight polyline SVG path + arc-length sampler for shapeKind="path". */
export function buildCustomPathGeometry(
  points: ReadonlyArray<readonly [number, number]>,
  canvasW: number,
  canvasH: number,
  smooth = true,
): CustomPathGeometry {
  const pts = (points.length >= 2 ? points : DEFAULT_PATH_POINTS).map(([nx, ny]) => ({
    x: nx * canvasW,
    y: ny * canvasH,
  }));
  const dense: Array<{ x: number; y: number }> = [{ ...pts[0]! }];
  let d = `M ${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)}`;
  if (!smooth) {
    for (let i = 1; i < pts.length; i += 1) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      d += ` L ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      for (let s = 1; s <= 16; s += 1) {
        const t = s / 16;
        dense.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    }
  } else {
    for (let i = 0; i < pts.length - 1; i += 1) {
      const p0 = pts[Math.max(0, i - 1)]!;
      const p1 = pts[i]!;
      const p2 = pts[i + 1]!;
      const p3 = pts[Math.min(pts.length - 1, i + 2)]!;
      const c1x = p1.x + (p2.x - p0.x) / 6;
      const c1y = p1.y + (p2.y - p0.y) / 6;
      const c2x = p2.x - (p3.x - p1.x) / 6;
      const c2y = p2.y - (p3.y - p1.y) / 6;
      d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
      for (let s = 1; s <= 24; s += 1) {
        const t = s / 24;
        const u = 1 - t;
        dense.push({
          x: u * u * u * p1.x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * p2.x,
          y: u * u * u * p1.y + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * p2.y,
        });
      }
    }
  }
  const cumLen = [0];
  let totalLen = 0;
  for (let i = 1; i < dense.length; i += 1) {
    totalLen += Math.hypot(dense[i]!.x - dense[i - 1]!.x, dense[i]!.y - dense[i - 1]!.y);
    cumLen.push(totalLen);
  }
  const safeTotal = Math.max(1, totalLen);
  return {
    d,
    totalLen: safeTotal,
    sampleAt: (rawT: number) => {
      const target = Math.max(0, Math.min(1, rawT)) * safeTotal;
      let idx = 1;
      while (idx < cumLen.length - 1 && cumLen[idx]! < target) idx += 1;
      const prevL = cumLen[idx - 1] ?? 0;
      const nextL = cumLen[idx] ?? safeTotal;
      const localT = Math.max(0, Math.min(1, (target - prevL) / Math.max(1e-4, nextL - prevL)));
      const a = dense[idx - 1] ?? dense[0]!;
      const b = dense[idx] ?? a;
      return {
        x: a.x + (b.x - a.x) * localT,
        y: a.y + (b.y - a.y) * localT,
        angleDeg: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI,
      };
    },
  };
}

export function vectorShapeBounds(
  shape: ResolvedVectorShape,
  canvasW: number,
  canvasH: number,
  minHitPx = 24,
): { x: number; y: number; width: number; height: number } {
  if (canvasW <= 0 || canvasH <= 0) return { x: 0, y: 0, width: 0, height: 0 };
  if (shape.kind === 'path') {
    const pad = Math.max(minHitPx / 2, shape.strokeWidth / 2 + shape.arrowHeadSize * 0.6 + 6);
    const xs = shape.pathPoints.map(([nx]) => nx * canvasW);
    const ys = shape.pathPoints.map(([, ny]) => ny * canvasH);
    const minX = Math.min(...xs) - pad;
    const minY = Math.min(...ys) - pad;
    const maxX = Math.max(...xs) + pad;
    const maxY = Math.max(...ys) + pad;
    return {
      x: minX,
      y: minY,
      width: Math.max(minHitPx, maxX - minX),
      height: Math.max(minHitPx, maxY - minY),
    };
  }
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
    return `shapeKind must be "line", "rect", "arrow", "path", "converge-arrows", "diverge-arrows", or "bracket-arrow" (got ${String(props.shapeKind)})`;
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
  if (props.pathPoints !== undefined) {
    if (!Array.isArray(props.pathPoints) || props.pathPoints.length < 2 || props.pathPoints.length > 64) {
      return 'shape pathPoints must be an array of 2..64 normalized [x, y] pairs in 0..1';
    }
    for (const pt of props.pathPoints) {
      if (!Array.isArray(pt) || pt.length !== 2 || typeof pt[0] !== 'number' || typeof pt[1] !== 'number'
        || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1]) || pt[0] < 0 || pt[0] > 1 || pt[1] < 0 || pt[1] > 1) {
        return 'each pathPoints entry must be [x, y] with finite normalized numbers in 0..1';
      }
    }
  }
  for (const boolKey of ['pathSmooth', 'showEndArrow', 'showHeadDot'] as const) {
    if (props[boolKey] !== undefined && typeof props[boolKey] !== 'boolean') {
      return `shape prop "${boolKey}" must be a boolean`;
    }
  }
  return null;
}
