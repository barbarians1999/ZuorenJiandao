import type { ClipMask, KeyframeProp, TimelineItem } from './types';
import { sampleKeyframes } from './keyframes';

export const DEFAULT_CLIP_MASK: ClipMask = {
  type: 'rectangle',
  x: 0,
  y: 0,
  width: 1,
  height: 1,
  feather: 0,
};

export interface ClipMaskCanvas {
  width: number;
  height: number;
}

/** A frame-resolved mask carries the pixel radii needed by SVG/canvas renderers. */
export interface ResolvedClipMask extends ClipMask {
  feather: number;
  featherPx: number;
  cornerRadius: number;
  cornerRadiusPx: number;
}

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
const percent = (value: number): string => `${Number((value * 100).toFixed(4))}%`;

function buildTornPaperMaskDataUrl(): string {
  // Deterministic torn-edge white shape on black background for luminance masking.
  const pts: string[] = [];
  const steps = 28;
  const jitter = (i: number, amp: number) => Math.sin(i * 2.37 + 0.8) * amp + Math.cos(i * 4.13) * (amp * 0.55);
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    pts.push(`${(6 + t * 88).toFixed(2)},${(7 + jitter(i, 1.35)).toFixed(2)}`);
  }
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    pts.push(`${(94 + jitter(i + 31, 1.25)).toFixed(2)},${(7 + t * 86).toFixed(2)}`);
  }
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    pts.push(`${(94 - t * 88).toFixed(2)},${(93 + jitter(i + 67, 1.35)).toFixed(2)}`);
  }
  for (let i = 1; i < steps; i += 1) {
    const t = i / steps;
    pts.push(`${(6 + jitter(i + 97, 1.25)).toFixed(2)},${(93 - t * 86).toFixed(2)}`);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none"><rect width="100" height="100" fill="#000"/><polygon points="${pts.join(' ')}" fill="#fff"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function buildTvScreenMaskDataUrl(): string {
  // Slight barrel-curved CRT television screen bezel (white inside, black outside).
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none"><rect width="100" height="100" fill="#000"/><path d="M 10,14 Q 50,8 90,14 Q 95,50 90,86 Q 50,92 10,86 Q 5,50 10,14 Z" fill="#fff"/></svg>';
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const TORN_PAPER_MASK_DATA_URL = buildTornPaperMaskDataUrl();
export const TV_WINDOW_MASK_DATA_URL = buildTvScreenMaskDataUrl();

export type MaskPresetId =
  | 'rectangle'
  | 'rounded'
  | 'circle'
  | 'ellipse'
  | 'slant-right'
  | 'slant-left'
  | 'trapezoid'
  | 'diamond'
  | 'free-quad'
  | 'torn-paper'
  | 'tv-window';

export const CLIP_MASK_PRESETS: ReadonlyArray<{ id: MaskPresetId; label: string }> = [
  { id: 'rectangle', label: '矩形' },
  { id: 'rounded', label: '圆角矩形' },
  { id: 'circle', label: '正圆' },
  { id: 'ellipse', label: '椭圆' },
  { id: 'slant-right', label: '右斜切窗' },
  { id: 'slant-left', label: '左斜切窗' },
  { id: 'trapezoid', label: '梯形画框' },
  { id: 'diamond', label: '菱形' },
  { id: 'free-quad', label: '自由四角' },
  { id: 'torn-paper', label: '撕纸毛边' },
  { id: 'tv-window', label: '复古电视窗' },
];

export function createClipMaskPreset(preset: MaskPresetId, base?: ClipMask | null): ClipMask {
  const feather = base?.feather ?? 0;
  const invert = base?.invert === true ? true : undefined;
  const common = {
    ...(feather > 0 ? { feather } : {}),
    ...(invert ? { invert: true } : {}),
  };
  switch (preset) {
    case 'rectangle':
      return { type: 'rectangle', x: 0.15, y: 0.15, width: 0.7, height: 0.7, ...common };
    case 'rounded':
      return { type: 'rectangle', x: 0.15, y: 0.15, width: 0.7, height: 0.7, cornerRadius: 0.14, ...common };
    case 'circle':
      return { type: 'circle', x: 0.25, y: 0.15, width: 0.5, height: 0.7, ...common };
    case 'ellipse':
      return { type: 'ellipse', x: 0.2, y: 0.2, width: 0.6, height: 0.6, ...common };
    case 'slant-right':
      return {
        type: 'polygon', x: 0.12, y: 0.1, width: 0.76, height: 0.8,
        points: [[0.22, 0.1], [0.88, 0.1], [0.78, 0.9], [0.12, 0.9]],
        ...common,
      };
    case 'slant-left':
      return {
        type: 'polygon', x: 0.12, y: 0.1, width: 0.76, height: 0.8,
        points: [[0.12, 0.1], [0.78, 0.1], [0.88, 0.9], [0.22, 0.9]],
        ...common,
      };
    case 'trapezoid':
      return {
        type: 'polygon', x: 0.12, y: 0.12, width: 0.76, height: 0.76,
        points: [[0.24, 0.12], [0.76, 0.12], [0.88, 0.88], [0.12, 0.88]],
        ...common,
      };
    case 'diamond':
      return {
        type: 'polygon', x: 0.16, y: 0.08, width: 0.68, height: 0.84,
        points: [[0.5, 0.08], [0.84, 0.5], [0.5, 0.92], [0.16, 0.5]],
        ...common,
      };
    case 'free-quad':
      return {
        type: 'polygon', x: 0.18, y: 0.14, width: 0.64, height: 0.72,
        points: [[0.18, 0.14], [0.82, 0.18], [0.78, 0.86], [0.2, 0.82]],
        cornerRadius: 0.04,
        ...common,
      };
    case 'torn-paper':
      return {
        type: 'image', x: 0.12, y: 0.1, width: 0.76, height: 0.8,
        maskSrc: TORN_PAPER_MASK_DATA_URL, maskChannel: 'luminance',
        ...common,
      };
    case 'tv-window':
      return {
        type: 'image', x: 0.16, y: 0.12, width: 0.68, height: 0.76,
        maskSrc: TV_WINDOW_MASK_DATA_URL, maskChannel: 'luminance',
        ...common,
      };
  }
}

export function isValidClipMaskType(value: unknown): value is ClipMask['type'] {
  return value === 'rectangle'
    || value === 'ellipse'
    || value === 'circle'
    || value === 'polygon'
    || value === 'image';
}

function normalizePolygonPoints(rawPoints: unknown, fallbackBox: { x: number; y: number; width: number; height: number }): Array<[number, number]> | null {
  if (rawPoints === undefined) {
    const x1 = clamp(fallbackBox.x, 0, 0.999);
    const y1 = clamp(fallbackBox.y, 0, 0.999);
    const x2 = clamp(x1 + fallbackBox.width, x1 + 0.001, 1);
    const y2 = clamp(y1 + fallbackBox.height, y1 + 0.001, 1);
    return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
  }
  if (!Array.isArray(rawPoints) || rawPoints.length < 3 || rawPoints.length > 16) return null;
  const out: Array<[number, number]> = [];
  for (const pt of rawPoints) {
    if (!Array.isArray(pt) || pt.length < 2) return null;
    const px = Number(pt[0]);
    const py = Number(pt[1]);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
    out.push([clamp(px, 0, 1), clamp(py, 0, 1)]);
  }
  return out;
}

/** Keep mask geometry serializable and inside the composition. */
export function normalizeClipMask(mask: ClipMask | undefined): ClipMask | null {
  if (!mask || !isValidClipMaskType(mask.type)) return null;
  if (![mask.x, mask.y, mask.width, mask.height, mask.feather ?? 0, mask.cornerRadius ?? 0].every(Number.isFinite)) {
    return null;
  }
  let x = clamp(mask.x, 0, 0.999);
  let y = clamp(mask.y, 0, 0.999);
  let width = clamp(mask.width, 0.001, 1 - x);
  let height = clamp(mask.height, 0.001, 1 - y);
  // A half-short-edge radius is already enough to dissolve a whole narrow mask;
  // keep the serialized range finite and predictable for untrusted project data.
  const feather = clamp(mask.feather ?? 0, 0, 0.5);
  const cornerRadius = mask.cornerRadius === undefined ? undefined : clamp(mask.cornerRadius, 0, 0.5);
  const invert = mask.invert === true ? true : undefined;

  let points: Array<[number, number]> | undefined;
  if (mask.type === 'polygon') {
    const normalizedPoints = normalizePolygonPoints(mask.points, { x, y, width, height });
    if (!normalizedPoints) return null;
    let minX = 1;
    let maxX = 0;
    let minY = 1;
    let maxY = 0;
    for (const [px, py] of normalizedPoints) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    if (maxX - minX < 0.001 || maxY - minY < 0.001) return null;
    x = minX;
    y = minY;
    width = maxX - minX;
    height = maxY - minY;
    points = normalizedPoints;
  }

  let maskSrc: string | undefined;
  let maskAssetId: string | undefined;
  let maskChannel: 'luminance' | 'alpha' | undefined;
  if (mask.type === 'image') {
    maskSrc = typeof mask.maskSrc === 'string' && mask.maskSrc.trim() ? mask.maskSrc.trim() : undefined;
    maskAssetId = typeof mask.maskAssetId === 'string' && mask.maskAssetId.trim() ? mask.maskAssetId.trim() : undefined;
    if (!maskSrc && !maskAssetId) return null;
    if (mask.maskChannel === 'alpha' || mask.maskChannel === 'luminance') {
      maskChannel = mask.maskChannel;
    }
  }

  return {
    type: mask.type,
    x,
    y,
    width,
    height,
    // Preserve legacy serialized masks byte-for-byte when optional fields were absent;
    // all consumers treat omitted fields as their zero/false defaults.
    ...(mask.feather === undefined ? {} : { feather }),
    ...(cornerRadius !== undefined && cornerRadius > 0 ? { cornerRadius } : {}),
    ...(points ? { points } : {}),
    ...(invert ? { invert } : {}),
    ...(maskSrc ? { maskSrc } : {}),
    ...(maskAssetId ? { maskAssetId } : {}),
    ...(maskChannel ? { maskChannel } : {}),
  };
}

export const MASK_KEYFRAME_PROPS = ['maskX', 'maskY', 'maskWidth', 'maskHeight', 'maskFeather'] as const satisfies readonly KeyframeProp[];

function remapPolygonPoints(
  points: ReadonlyArray<readonly [number, number]>,
  fromBox: { x: number; y: number; width: number; height: number },
  toBox: { x: number; y: number; width: number; height: number },
): Array<[number, number]> {
  const fw = Math.max(0.001, fromBox.width);
  const fh = Math.max(0.001, fromBox.height);
  return points.map(([px, py]) => [
    clamp(toBox.x + ((px - fromBox.x) / fw) * toBox.width, 0, 1),
    clamp(toBox.y + ((py - fromBox.y) / fh) * toBox.height, 0, 1),
  ]);
}

/** Resolve static mask geometry and the five animated mask channels at a local frame. */
export function resolveMaskAt(
  item: Pick<TimelineItem, 'mask' | 'keyframes'>,
  localFrame: number,
  canvas: ClipMaskCanvas,
): ResolvedClipMask | undefined {
  const base = item.mask && normalizeClipMask(item.mask);
  if (!base) return undefined;
  const sample = (prop: KeyframeProp, fallback: number): number => {
    const kfs = item.keyframes?.[prop];
    return kfs?.length ? sampleKeyframes(kfs, localFrame) : fallback;
  };
  const sampledX = clamp(sample('maskX', base.x), 0, 0.999);
  const sampledY = clamp(sample('maskY', base.y), 0, 0.999);
  const sampledW = clamp(sample('maskWidth', base.width), 0.001, 1 - sampledX);
  const sampledH = clamp(sample('maskHeight', base.height), 0.001, 1 - sampledY);
  const sampledFeather = sample('maskFeather', base.feather ?? 0);
  const points = base.type === 'polygon' && base.points
    ? (Math.abs(sampledX - base.x) < 1e-7
        && Math.abs(sampledY - base.y) < 1e-7
        && Math.abs(sampledW - base.width) < 1e-7
        && Math.abs(sampledH - base.height) < 1e-7
        ? base.points
        : remapPolygonPoints(base.points, base, { x: sampledX, y: sampledY, width: sampledW, height: sampledH }))
    : undefined;
  const normalized = normalizeClipMask({
    ...base,
    x: sampledX,
    y: sampledY,
    width: sampledW,
    height: sampledH,
    feather: sampledFeather,
    ...(points ? { points } : {}),
  });
  if (!normalized) return undefined;
  const shortSide = Math.max(0, Math.min(canvas.width, canvas.height));
  const cornerRadius = normalized.cornerRadius ?? 0;
  const maskMinSide = Math.max(0, Math.min(normalized.width * canvas.width, normalized.height * canvas.height));
  return {
    ...normalized,
    feather: normalized.feather ?? 0,
    featherPx: (normalized.feather ?? 0) * shortSide,
    cornerRadius,
    cornerRadiusPx: cornerRadius * maskMinSide,
  };
}

/** Build an SVG path string (in pixel coordinates) for a polygon with optional rounded corners. */
export function buildPolygonSvgPath(
  pointsPx: ReadonlyArray<readonly [number, number]>,
  cornerRadiusPx = 0,
): string {
  const n = pointsPx.length;
  if (n < 3) return '';
  if (!(cornerRadiusPx > 0.25)) {
    return pointsPx.map(([x, y], index) => `${index === 0 ? 'M' : 'L'} ${Number(x.toFixed(2))} ${Number(y.toFixed(2))}`).join(' ') + ' Z';
  }
  const segments: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const prev = pointsPx[(i - 1 + n) % n]!;
    const curr = pointsPx[i]!;
    const next = pointsPx[(i + 1) % n]!;
    const v1x = prev[0] - curr[0];
    const v1y = prev[1] - curr[1];
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    const r = Math.min(cornerRadiusPx, len1 * 0.45, len2 * 0.45);
    if (r <= 0.25 || len1 <= 1e-4 || len2 <= 1e-4) {
      const cmd = i === 0 ? 'M' : 'L';
      segments.push(`${cmd} ${Number(curr[0].toFixed(2))} ${Number(curr[1].toFixed(2))}`);
    } else {
      const sx = curr[0] + (v1x / len1) * r;
      const sy = curr[1] + (v1y / len1) * r;
      const ex = curr[0] + (v2x / len2) * r;
      const ey = curr[1] + (v2y / len2) * r;
      segments.push(`${i === 0 ? 'M' : 'L'} ${Number(sx.toFixed(2))} ${Number(sy.toFixed(2))}`);
      segments.push(`Q ${Number(curr[0].toFixed(2))} ${Number(curr[1].toFixed(2))} ${Number(ex.toFixed(2))} ${Number(ey.toFixed(2))}`);
    }
  }
  segments.push('Z');
  return segments.join(' ');
}

function resolveMaskCircleGeometry(mask: ClipMask, canvas: ClipMaskCanvas) {
  const cw = Math.max(1, canvas.width);
  const ch = Math.max(1, canvas.height);
  const cx = (mask.x + mask.width / 2) * cw;
  const cy = (mask.y + mask.height / 2) * ch;
  const r = Math.min(mask.width * cw, mask.height * ch) / 2;
  return { cx, cy, r };
}

/** CSS clip-path shared by the Remotion preview and server renderer. */
export function clipMaskPath(mask: ClipMask | undefined, canvas?: ClipMaskCanvas): string | undefined {
  const normalized = mask && normalizeClipMask(mask);
  if (!normalized) return undefined;
  if ((normalized.feather ?? 0) > 0 || normalized.invert === true || normalized.type === 'image') return undefined;
  const cw = canvas && canvas.width > 0 ? canvas.width : 1920;
  const ch = canvas && canvas.height > 0 ? canvas.height : 1080;
  const cornerRadius = normalized.cornerRadius ?? 0;
  const cornerRadiusPx = cornerRadius * Math.min(normalized.width * cw, normalized.height * ch);
  if (normalized.type === 'rectangle') {
    const top = percent(normalized.y);
    const right = percent(1 - normalized.x - normalized.width);
    const bottom = percent(1 - normalized.y - normalized.height);
    const left = percent(normalized.x);
    return cornerRadiusPx > 0.25
      ? `inset(${top} ${right} ${bottom} ${left} round ${Number(cornerRadiusPx.toFixed(2))}px)`
      : `inset(${top} ${right} ${bottom} ${left})`;
  }
  if (normalized.type === 'circle') {
    const rPx = Math.min(normalized.width * cw, normalized.height * ch) / 2;
    return `circle(${Number(rPx.toFixed(2))}px at ${percent(normalized.x + normalized.width / 2)} ${percent(normalized.y + normalized.height / 2)})`;
  }
  if (normalized.type === 'polygon' && normalized.points) {
    if (cornerRadiusPx <= 0.25) {
      return `polygon(${normalized.points.map(([px, py]) => `${percent(px)} ${percent(py)}`).join(', ')})`;
    }
    const ptsPx = normalized.points.map(([px, py]) => [px * cw, py * ch] as const);
    return `path('${buildPolygonSvgPath(ptsPx, cornerRadiusPx)}')`;
  }
  return `ellipse(${percent(normalized.width / 2)} ${percent(normalized.height / 2)} at ${percent(normalized.x + normalized.width / 2)} ${percent(normalized.y + normalized.height / 2)})`;
}

function traceMaskCanvasPath(
  ctx: CanvasRenderingContext2D,
  mask: ClipMask,
  width: number,
  height: number,
  cornerRadiusPx: number,
): void {
  const x = mask.x * width;
  const y = mask.y * height;
  const w = mask.width * width;
  const h = mask.height * height;
  ctx.beginPath();
  if (mask.type === 'rectangle') {
    if (cornerRadiusPx > 0.25 && typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, w, h, Math.min(cornerRadiusPx, w / 2, h / 2));
    } else {
      ctx.rect(x, y, w, h);
    }
  } else if (mask.type === 'circle') {
    const { cx, cy, r } = resolveMaskCircleGeometry(mask, { width, height });
    ctx.arc(cx, cy, Math.max(0.5, r), 0, Math.PI * 2);
  } else if (mask.type === 'polygon' && mask.points?.length) {
    const ptsPx = mask.points.map(([px, py]) => [px * width, py * height] as const);
    if (cornerRadiusPx > 0.25 && typeof Path2D !== 'undefined') {
      const svgPath = buildPolygonSvgPath(ptsPx, cornerRadiusPx);
      // Trace into the context by iterating segments when Path2D clip isn't combined,
      // or use simple rounded corners directly on ctx:
      const n = ptsPx.length;
      for (let i = 0; i < n; i += 1) {
        const prev = ptsPx[(i - 1 + n) % n]!;
        const curr = ptsPx[i]!;
        const next = ptsPx[(i + 1) % n]!;
        const v1x = prev[0] - curr[0];
        const v1y = prev[1] - curr[1];
        const v2x = next[0] - curr[0];
        const v2y = next[1] - curr[1];
        const len1 = Math.hypot(v1x, v1y);
        const len2 = Math.hypot(v2x, v2y);
        const r = Math.min(cornerRadiusPx, len1 * 0.45, len2 * 0.45);
        if (r <= 0.25 || len1 <= 1e-4 || len2 <= 1e-4) {
          if (i === 0) ctx.moveTo(curr[0], curr[1]);
          else ctx.lineTo(curr[0], curr[1]);
        } else {
          const sx = curr[0] + (v1x / len1) * r;
          const sy = curr[1] + (v1y / len1) * r;
          const ex = curr[0] + (v2x / len2) * r;
          const ey = curr[1] + (v2y / len2) * r;
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
          ctx.quadraticCurveTo(curr[0], curr[1], ex, ey);
        }
      }
      ctx.closePath();
      void svgPath;
    } else {
      ptsPx.forEach(([px, py], idx) => {
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
    }
  } else {
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  }
}

/** Apply the same static mask to a 2D staging canvas used by GLSL transitions. */
export function clipMaskCanvas(
  ctx: CanvasRenderingContext2D,
  mask: ClipMask | undefined,
  width: number,
  height: number,
): void {
  const normalized = mask && normalizeClipMask(mask);
  if (!normalized) return;
  // Feathered, inverted, and image masks are composited after painting; retaining
  // this hard-edge path is the fast path used by both preview and GL staging.
  if ((normalized.feather ?? 0) > 0 || normalized.invert === true || normalized.type === 'image') return;
  const cornerRadiusPx = (normalized.cornerRadius ?? 0) * Math.min(normalized.width * width, normalized.height * height);
  traceMaskCanvasPath(ctx, normalized, width, height, cornerRadiusPx);
  ctx.clip();
}

/** Apply a feathered / inverted alpha mask to an already-painted staging canvas. */
export function applyClipMaskFeatherCanvas(
  ctx: CanvasRenderingContext2D,
  mask: ResolvedClipMask | ClipMask | undefined,
  width: number,
  height: number,
  reusableMaskCanvas?: HTMLCanvasElement,
): void {
  const normalized = normalizeClipMask(mask);
  if (!normalized) return;
  const needsPostComposite = (normalized.feather ?? 0) > 0 || normalized.invert === true;
  if (!needsPostComposite) return;
  const featherPx = mask && 'featherPx' in mask
    ? mask.featherPx
    : (normalized.feather ?? 0) * Math.max(0, Math.min(width, height));
  const cornerRadiusPx = mask && 'cornerRadiusPx' in mask
    ? mask.cornerRadiusPx
    : (normalized.cornerRadius ?? 0) * Math.min(normalized.width * width, normalized.height * height);
  const maskCanvas = reusableMaskCanvas ?? document.createElement('canvas');
  const canvasWidth = Math.max(1, Math.round(width));
  const canvasHeight = Math.max(1, Math.round(height));
  if (maskCanvas.width !== canvasWidth) maskCanvas.width = canvasWidth;
  if (maskCanvas.height !== canvasHeight) maskCanvas.height = canvasHeight;
  const maskCtx = maskCanvas.getContext('2d');
  if (!maskCtx) return;
  maskCtx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
  maskCtx.save();
  if (featherPx > 0) maskCtx.filter = `blur(${featherPx}px)`;
  if (normalized.invert) {
    maskCtx.fillStyle = '#fff';
    maskCtx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);
    maskCtx.globalCompositeOperation = 'destination-out';
  } else {
    maskCtx.fillStyle = '#fff';
  }
  if (normalized.type !== 'image') {
    traceMaskCanvasPath(maskCtx, normalized, width, height, cornerRadiusPx);
    maskCtx.fill();
  }
  maskCtx.restore();
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.globalAlpha = 1;
  ctx.drawImage(maskCanvas, 0, 0, width, height);
  ctx.restore();
}
