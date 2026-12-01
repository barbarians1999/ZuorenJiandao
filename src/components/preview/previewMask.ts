import { appearanceAt } from '../../editor/clipFade';
import { normalizeClipMask, resolveMaskAt } from '../../editor/clipMask';
import { resolveItemCameraRigAt } from '../../editor/virtualCamera';
import type { ClipMask, KeyframeProp, TimelineItem, TimelineState } from '../../editor/types';
import type { PreviewPoint } from './previewTransform';

type Canvas = Pick<TimelineState, 'width' | 'height'>;
type CanvasOrState = Canvas | TimelineState;
const isTimelineState = (value: CanvasOrState): value is TimelineState => (
  'items' in value && Array.isArray((value as TimelineState).items)
);
type Surface = ReturnType<typeof appearanceAt>['transformSurfaces'][number];
export type MaskHandle = 'move' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw' | `v${number}`;
export const MASK_HANDLES: readonly Exclude<MaskHandle, 'move' | `v${number}`>[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
export const MASK_CHANNELS = { x: 'maskX', y: 'maskY', width: 'maskWidth', height: 'maskHeight' } as const;

function transformPoint(point: PreviewPoint, canvas: Canvas, surface: Surface, inverse: boolean): PreviewPoint {
  const cx = canvas.width / 2, cy = canvas.height / 2;
  const radians = surface.rotation * Math.PI / 180 * (inverse ? -1 : 1);
  const cos = Math.cos(radians), sin = Math.sin(radians);
  let x = point.x - cx, y = point.y - cy;
  if (inverse) {
    x -= surface.x / 100 * canvas.width;
    y -= surface.y / 100 * canvas.height;
    return { x: cx + (x * cos - y * sin) / surface.scaleX, y: cy + (x * sin + y * cos) / surface.scaleY };
  }
  x *= surface.scaleX; y *= surface.scaleY;
  return { x: cx + x * cos - y * sin + surface.x / 100 * canvas.width,
    y: cy + x * sin + y * cos + surface.y / 100 * canvas.height };
}

/** Same transform order/origin as ClipWrapper and continuous video reuse. Zoom
 * and crop are INSIDE/beside the mask, so neither changes mask coordinates. */
export function previewMaskPoint(canvasOrState: CanvasOrState, item: TimelineItem, localFrame: number, point: PreviewPoint, inverse = false): PreviewPoint | null {
  if (!(canvasOrState.width > 0 && canvasOrState.height > 0)) return null;
  const rigSurfaces = isTimelineState(canvasOrState)
    ? resolveItemCameraRigAt(canvasOrState, item, item.startFrame + localFrame).surfaces
    : [];
  const surfaces = [
    ...rigSurfaces,
    ...appearanceAt(item, localFrame, false, canvasOrState).transformSurfaces,
  ];
  if (surfaces.some((s) => ![s.x, s.y, s.rotation, s.scaleX, s.scaleY].every(Number.isFinite)
    || Math.abs(s.scaleX) < 1e-6 || Math.abs(s.scaleY) < 1e-6)) return null;
  // CSS applies the rightmost transform first; inverse applies the leftmost first.
  return (inverse ? surfaces : [...surfaces].reverse()).reduce((p, s) => transformPoint(p, canvasOrState, s, inverse), point);
}

export function previewMaskGeometry(canvas: CanvasOrState, item: TimelineItem, localFrame: number) {
  const mask = resolveMaskAt(item, localFrame, canvas);
  if (!mask) return null;
  const at = (x: number, y: number) => previewMaskPoint(canvas, item, localFrame, { x: x * canvas.width, y: y * canvas.height });
  const left = mask.x, right = mask.x + mask.width, top = mask.y, bottom = mask.y + mask.height;
  const cx = (left + right) / 2, cy = (top + bottom) / 2;
  const raw = { nw: [left, top], n: [cx, top], ne: [right, top], e: [right, cy],
    se: [right, bottom], s: [cx, bottom], sw: [left, bottom], w: [left, cy] } as const;
  const handles = {} as Record<Exclude<MaskHandle, 'move' | `v${number}`>, PreviewPoint>;
  for (const key of MASK_HANDLES) {
    const p = at(...raw[key]);
    if (!p) return null;
    handles[key] = p;
  }
  let outline: PreviewPoint[];
  let vertices: Array<{ handle: `v${number}`; point: PreviewPoint }> | undefined;
  if (mask.type === 'polygon' && mask.points?.length) {
    outline = [];
    vertices = [];
    for (let i = 0; i < mask.points.length; i += 1) {
      const [px, py] = mask.points[i]!;
      const mapped = at(px, py);
      if (!mapped) return null;
      outline.push(mapped);
      vertices.push({ handle: `v${i}`, point: mapped });
    }
  } else if (mask.type === 'circle') {
    const r = Math.min(mask.width * canvas.width, mask.height * canvas.height) / 2;
    const cxPx = cx * canvas.width;
    const cyPx = cy * canvas.height;
    outline = Array.from({ length: 64 }, (_, index) => {
      const angle = index * Math.PI * 2 / 64;
      return previewMaskPoint(canvas, item, localFrame, {
        x: cxPx + Math.cos(angle) * r,
        y: cyPx + Math.sin(angle) * r,
      })!;
    });
  } else if (mask.type === 'ellipse') {
    outline = Array.from({ length: 64 }, (_, index) => {
      const angle = index * Math.PI * 2 / 64;
      return at(cx + Math.cos(angle) * mask.width / 2, cy + Math.sin(angle) * mask.height / 2)!;
    });
  } else {
    outline = [handles.nw, handles.ne, handles.se, handles.sw];
  }
  return { mask, handles, outline, ...(vertices ? { vertices } : {}) };
}

/** Client DELTA, not absolute pointer position: opening/recentering the
 * inspector and grabbing a padded handle must not move or snap the mask. */
export function previewMaskDelta(canvas: CanvasOrState, item: TimelineItem, localFrame: number,
  clientDelta: PreviewPoint, preview: { width: number; height: number }): PreviewPoint | null {
  if (!(preview.width > 0 && preview.height > 0)) return null;
  const origin = previewMaskPoint(canvas, item, localFrame, { x: 0, y: 0 }, true);
  const end = previewMaskPoint(canvas, item, localFrame, {
    x: clientDelta.x / preview.width * canvas.width, y: clientDelta.y / preview.height * canvas.height,
  }, true);
  return origin && end ? { x: (end.x - origin.x) / canvas.width, y: (end.y - origin.y) / canvas.height } : null;
}

export function dragPreviewMask(start: ClipMask, handle: MaskHandle, delta: PreviewPoint): ClipMask {
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
  const min = .001;

  const vertexMatch = /^v(\d+)$/.exec(handle);
  if (vertexMatch && start.type === 'polygon' && start.points?.length) {
    const idx = Number(vertexMatch[1]);
    if (idx >= 0 && idx < start.points.length) {
      const nextPoints = start.points.map(([px, py], i): [number, number] => (
        i === idx ? [clamp(px + delta.x, 0, 1), clamp(py + delta.y, 0, 1)] : [px, py]
      ));
      const candidate = normalizeClipMask({ ...start, points: nextPoints });
      return candidate ?? start;
    }
  }

  if (handle === 'move') {
    const dx = clamp(delta.x, -start.x, 1 - (start.x + start.width));
    const dy = clamp(delta.y, -start.y, 1 - (start.y + start.height));
    const x = clamp(start.x + delta.x, 0, 1 - start.width);
    const y = clamp(start.y + delta.y, 0, 1 - start.height);
    if (start.type === 'polygon' && start.points?.length) {
      return {
        ...start,
        x,
        y,
        points: start.points.map(([px, py]): [number, number] => [clamp(px + dx, 0, 1), clamp(py + dy, 0, 1)]),
      };
    }
    return { ...start, x, y };
  }

  let left = start.x, right = start.x + start.width, top = start.y, bottom = start.y + start.height;
  if (handle.includes('w')) left = clamp(left + delta.x, 0, right - min);
  if (handle.includes('e')) right = clamp(right + delta.x, left + min, 1);
  if (handle.includes('n')) top = clamp(top + delta.y, 0, bottom - min);
  if (handle.includes('s')) bottom = clamp(bottom + delta.y, top + min, 1);
  const nextWidth = right - left;
  const nextHeight = bottom - top;
  if (start.type === 'polygon' && start.points?.length) {
    const fw = Math.max(min, start.width);
    const fh = Math.max(min, start.height);
    const nextPoints = start.points.map(([px, py]): [number, number] => [
      clamp(left + ((px - start.x) / fw) * nextWidth, 0, 1),
      clamp(top + ((py - start.y) / fh) * nextHeight, 0, 1),
    ]);
    return { ...start, x: left, y: top, width: nextWidth, height: nextHeight, points: nextPoints };
  }
  return { ...start, x: left, y: top, width: nextWidth, height: nextHeight };
}

function pointsChanged(a?: ReadonlyArray<readonly [number, number]>, b?: ReadonlyArray<readonly [number, number]>): boolean {
  if (!a || !b || a.length !== b.length) return a !== b;
  return a.some((pt, i) => Math.abs(pt[0] - b[i]![0]) >= 1e-9 || Math.abs(pt[1] - b[i]![1]) >= 1e-9);
}

/** Only touched geometry channels are written; preserve feather/type and
 * existing curves. An animated channel receives a keyframe at the playhead. */
export function previewMaskWrites(item: TimelineItem, localFrame: number, start: ClipMask, next: ClipMask,
  touched: ReadonlySet<keyof typeof MASK_CHANNELS> = new Set()) {
  const mask = { ...item.mask! };
  let staticChanged = false;
  const keyframes: Array<{ prop: KeyframeProp; frame: number; value: number }> = [];
  for (const key of Object.keys(MASK_CHANNELS) as Array<keyof typeof MASK_CHANNELS>) {
    if (Math.abs(next[key] - start[key]) < 1e-9 && !touched.has(key)) continue;
    const prop = MASK_CHANNELS[key];
    if (item.keyframes?.[prop]?.length) keyframes.push({ prop, frame: localFrame, value: next[key] });
    else { mask[key] = next[key]; staticChanged = true; }
  }
  if (next.type === 'polygon' && next.points && pointsChanged(next.points, start.points)) {
    const anyBoxKeyframe = (Object.values(MASK_CHANNELS) as KeyframeProp[]).some((p) => Boolean(item.keyframes?.[p]?.length));
    if (!anyBoxKeyframe) {
      mask.points = next.points;
      staticChanged = true;
    } else {
      // Preserve vertex shape changes normalized into the static polygon base even when box keyframes exist.
      const nw = Math.max(0.001, next.width);
      const nh = Math.max(0.001, next.height);
      const basePts = next.points.map(([px, py]): [number, number] => [
        Math.max(0, Math.min(1, (mask.x ?? 0) + ((px - next.x) / nw) * (mask.width ?? 1))),
        Math.max(0, Math.min(1, (mask.y ?? 0) + ((py - next.y) / nh) * (mask.height ?? 1))),
      ]);
      if (pointsChanged(basePts, item.mask?.points)) {
        mask.points = basePts;
        staticChanged = true;
      }
    }
  }
  return { mask: staticChanged ? normalizeClipMask(mask) : null, keyframes };
}

export function previewMaskTarget(state: TimelineState, frame: number): TimelineItem | null {
  if ((state.selectedIds?.length ?? 0) > 1 || state.width <= 0 || state.height <= 0) return null;
  const item = state.items.find((entry) => entry.id === state.selectedId);
  const track = item && state.tracks?.[item.track];
  return item?.mask && item.kind !== 'audio' && !track?.hidden && !track?.locked
    && frame >= item.startFrame && frame < item.startFrame + item.durationInFrames ? item : null;
}
