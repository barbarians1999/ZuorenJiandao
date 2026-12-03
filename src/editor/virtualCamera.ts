import { resolveClipScaleAxes } from './clipTransformScale';
import { sampleKeyframes } from './keyframes';
import { timelineTrackIds, type ItemKeyframes, type TimelineItem, type TimelineState } from './types';

export type CameraScope = 'bound' | 'all-below';

export interface CameraRigSurface {
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
}

export interface CameraPresetDefinition {
  id: string;
  label: string;
  description: string;
  defaultScope: CameraScope;
  buildKeyframes: (durationInFrames: number) => ItemKeyframes;
}

const MAX_RIG_DEPTH = 4;

const lastFrameOf = (durationInFrames: number): number => Math.max(1, Math.round(durationInFrames) - 1);

export const CAMERA_PRESETS: Record<string, CameraPresetDefinition> = {
  static: {
    id: 'static',
    label: '自由镜头（手动关键帧）',
    description: '默认静止容器，自行调整位置、缩放、旋转关键帧',
    defaultScope: 'bound',
    buildKeyframes: () => ({}),
  },
  'gallery-pan': {
    id: 'gallery-pan',
    label: '画廊横移',
    description: '微幅放大后从左到右丝滑横移，适合多画框/长卷展示',
    defaultScope: 'bound',
    buildKeyframes: (durationInFrames) => {
      const end = lastFrameOf(durationInFrames);
      return {
        scale: [
          { frame: 0, value: 1.06, easing: 'quartInOut' },
          { frame: end, value: 1.06 },
        ],
        x: [
          { frame: 0, value: 6, easing: 'quartInOut' },
          { frame: end, value: -6 },
        ],
      };
    },
  },
  'slow-push': {
    id: 'slow-push',
    label: '电影稳推',
    description: '先快后慢稳稳推进焦点（1.0x -> 1.18x）',
    defaultScope: 'bound',
    buildKeyframes: (durationInFrames) => {
      const end = lastFrameOf(durationInFrames);
      return {
        scale: [
          { frame: 0, value: 1, easing: 'expoOut' },
          { frame: end, value: 1.18 },
        ],
      };
    },
  },
  'slow-pull': {
    id: 'slow-pull',
    label: '电影拉远',
    description: '由近及远平顺拉开视野（1.18x -> 1.0x）',
    defaultScope: 'bound',
    buildKeyframes: (durationInFrames) => {
      const end = lastFrameOf(durationInFrames);
      return {
        scale: [
          { frame: 0, value: 1.18, easing: 'expoOut' },
          { frame: end, value: 1 },
        ],
      };
    },
  },
  'pan-left': {
    id: 'pan-left',
    label: '向左跟拍',
    description: '镜头向左平顺移动，形成内容向右掠过的视觉流',
    defaultScope: 'bound',
    buildKeyframes: (durationInFrames) => {
      const end = lastFrameOf(durationInFrames);
      return {
        scale: [{ frame: 0, value: 1.08 }],
        x: [
          { frame: 0, value: -7, easing: 'quartInOut' },
          { frame: end, value: 7 },
        ],
      };
    },
  },
  'pan-right': {
    id: 'pan-right',
    label: '向右跟拍',
    description: '镜头向右平顺移动，适合画册或时间线左移浏览',
    defaultScope: 'bound',
    buildKeyframes: (durationInFrames) => {
      const end = lastFrameOf(durationInFrames);
      return {
        scale: [{ frame: 0, value: 1.08 }],
        x: [
          { frame: 0, value: 7, easing: 'quartInOut' },
          { frame: end, value: -7 },
        ],
      };
    },
  },
};

export const CAMERA_PRESET_ORDER: readonly string[] = [
  'gallery-pan',
  'slow-push',
  'slow-pull',
  'pan-right',
  'pan-left',
  'static',
];

export function isVirtualCameraItem(
  item: Pick<TimelineItem, 'kind' | 'props'> | null | undefined,
): boolean {
  return item?.kind === 'solid' && item.props?.cameraRig === true;
}

export function resolveCameraScope(item: Pick<TimelineItem, 'props'> | null | undefined): CameraScope {
  return item?.props?.cameraScope === 'all-below' ? 'all-below' : 'bound';
}

export function clampParallax(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(3, value));
}

export function validateVirtualCameraProps(props: Record<string, unknown>): string | null {
  if (props.cameraRig !== undefined && typeof props.cameraRig !== 'boolean') {
    return 'cameraRig must be a boolean';
  }
  if (props.cameraScope !== undefined && props.cameraScope !== 'bound' && props.cameraScope !== 'all-below') {
    return 'cameraScope must be "bound" or "all-below"';
  }
  if (props.cameraPreset !== undefined && (typeof props.cameraPreset !== 'string' || !props.cameraPreset.trim())) {
    return 'cameraPreset must be a non-empty string';
  }
  return null;
}

function isControllerActiveAt(
  controller: Pick<TimelineItem, 'startFrame' | 'durationInFrames' | 'pictureDisabled' | 'track'>,
  state: Pick<TimelineState, 'tracks'>,
  globalFrame: number,
): boolean {
  if (controller.pictureDisabled) return false;
  if (state.tracks?.[controller.track]?.hidden) return false;
  return globalFrame >= controller.startFrame
    && globalFrame < controller.startFrame + controller.durationInFrames;
}

export function evaluateItemSurfaceAtFrame(item: TimelineItem, localFrame: number): CameraRigSurface {
  const kf = (prop: 'x' | 'y' | 'rotation' | 'scale' | 'scaleX' | 'scaleY'): number | undefined => {
    const curve = item.keyframes?.[prop];
    return curve?.length ? sampleKeyframes(curve, localFrame) : undefined;
  };
  const { scaleX, scaleY } = resolveClipScaleAxes(item.transform, {
    scale: kf('scale'),
    scaleX: kf('scaleX'),
    scaleY: kf('scaleY'),
  });
  return {
    x: kf('x') ?? item.transform?.x ?? 0,
    y: kf('y') ?? item.transform?.y ?? 0,
    rotation: kf('rotation') ?? item.transform?.rotation ?? 0,
    scaleX: Math.max(0.05, scaleX),
    scaleY: Math.max(0.05, scaleY),
  };
}

export function applyParallaxToSurface(surface: CameraRigSurface, parallax: number): CameraRigSurface {
  const p = clampParallax(parallax);
  if (p === 0) return { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
  if (Math.abs(p - 1) < 1e-6) return surface;
  return {
    x: surface.x * p,
    y: surface.y * p,
    rotation: surface.rotation * p,
    scaleX: Math.max(0.05, 1 + (surface.scaleX - 1) * p),
    scaleY: Math.max(0.05, 1 + (surface.scaleY - 1) * p),
  };
}

const isIdentitySurface = (s: CameraRigSurface): boolean =>
  Math.abs(s.x) < 1e-5
  && Math.abs(s.y) < 1e-5
  && Math.abs(s.rotation) < 1e-5
  && Math.abs(s.scaleX - 1) < 1e-5
  && Math.abs(s.scaleY - 1) < 1e-5;

export function formatCameraRigTransform(surfaces: readonly CameraRigSurface[]): string | undefined {
  const parts = surfaces
    .filter((s) => !isIdentitySurface(s))
    .map((s) => `translate(${s.x}%, ${s.y}%) rotate(${s.rotation}deg) scale(${s.scaleX}, ${s.scaleY})`);
  return parts.length ? parts.join(' ') : undefined;
}

interface CameraRigIndex {
  byId: Map<string, TimelineItem>;
  broadcastCams: TimelineItem[];
}

const cameraRigIndexCache = new WeakMap<readonly TimelineItem[], CameraRigIndex>();

function getCameraRigIndex(items: readonly TimelineItem[]): CameraRigIndex {
  let cached = cameraRigIndexCache.get(items);
  if (cached) return cached;
  const byId = new Map<string, TimelineItem>();
  const broadcastCams: TimelineItem[] = [];
  for (const entry of items) {
    byId.set(entry.id, entry);
    if (isVirtualCameraItem(entry) && resolveCameraScope(entry) === 'all-below') {
      broadcastCams.push(entry);
    }
  }
  cached = { byId, broadcastCams };
  cameraRigIndexCache.set(items, cached);
  return cached;
}

/** O(1) fast check so timelines without virtual cameras or parent rigs skip per-frame subscriptions completely. */
export function hasPotentialCameraRig(
  state: Pick<TimelineState, 'items' | 'tracks' | 'trackOrder'> | null | undefined,
  item: TimelineItem,
): boolean {
  if (!state) return false;
  if (item.transform?.parentId?.trim()) return true;
  if (isVirtualCameraItem(item)) return false;
  return getCameraRigIndex(state.items).broadcastCams.length > 0;
}

/** Collect ancestor controllers `[outermost, ..., directParent]` active at `globalFrame`. */
export function collectItemCameraAncestors(
  state: Pick<TimelineState, 'items' | 'tracks' | 'trackOrder'>,
  item: TimelineItem,
  globalFrame: number,
): TimelineItem[] {
  const { byId, broadcastCams: allBroadcastCams } = getCameraRigIndex(state.items);
  const visited = new Set<string>([item.id]);
  const chainInnerFirst: TimelineItem[] = [];

  let current: TimelineItem = item;
  for (let hop = 0; hop < MAX_RIG_DEPTH; hop += 1) {
    const parentId = current.transform?.parentId?.trim();
    if (!parentId || visited.has(parentId)) break;
    visited.add(parentId);
    const parent = byId.get(parentId);
    if (!parent) break;
    if (isControllerActiveAt(parent, state, globalFrame)) {
      chainInnerFirst.push(parent);
    }
    current = parent;
  }

  // Outermost explicit ancestor sits at root; apply any active 'all-below' virtual cameras strictly above it.
  const ordered = chainInnerFirst.reverse();
  if (isVirtualCameraItem(item)) return ordered;
  if (!allBroadcastCams.length) return ordered;

  const trackOrder = timelineTrackIds(state as TimelineState);
  const rootItem = ordered[0] ?? item;
  const rootTrackIdx = trackOrder.indexOf(rootItem.track);
  if (rootTrackIdx > 0) {
    const broadcastCams = allBroadcastCams
      .filter((candidate) => (
        !visited.has(candidate.id)
        && isControllerActiveAt(candidate, state, globalFrame)
      ))
      .map((cam) => ({ cam, idx: trackOrder.indexOf(cam.track) }))
      .filter((entry) => entry.idx >= 0 && entry.idx < rootTrackIdx)
      .sort((a, b) => a.idx - b.idx)
      .map((entry) => entry.cam);
    return [...broadcastCams, ...ordered];
  }
  return ordered;
}

export function resolveItemCameraRigAt(
  state: Pick<TimelineState, 'items' | 'tracks' | 'trackOrder'> | null | undefined,
  item: TimelineItem,
  globalFrame: number,
): {
  surfaces: CameraRigSurface[];
  cssTransform?: string;
  controllerIds: string[];
} {
  if (!state) return { surfaces: [], controllerIds: [] };
  const ancestors = collectItemCameraAncestors(state, item, globalFrame);
  if (!ancestors.length) return { surfaces: [], controllerIds: [] };

  const parallax = clampParallax(item.transform?.parallax);
  const surfaces: CameraRigSurface[] = [];
  for (const controller of ancestors) {
    const localFrame = Math.max(0, Math.round(globalFrame) - controller.startFrame);
    const baseSurface = evaluateItemSurfaceAtFrame(controller, localFrame);
    const scaled = applyParallaxToSurface(baseSurface, parallax);
    if (!isIdentitySurface(scaled)) surfaces.push(scaled);
  }
  return {
    surfaces,
    cssTransform: formatCameraRigTransform(surfaces),
    controllerIds: ancestors.map((c) => c.id),
  };
}

export function createVirtualCameraItem(opts: {
  id: string;
  track: string;
  startFrame: number;
  durationInFrames: number;
  name?: string;
  scope?: CameraScope;
  preset?: string;
}): TimelineItem {
  const presetDef = CAMERA_PRESETS[opts.preset ?? 'gallery-pan'] ?? CAMERA_PRESETS['gallery-pan']!;
  const duration = Math.max(1, Math.round(opts.durationInFrames));
  const keyframes = presetDef.buildKeyframes(duration);
  const scope = opts.scope ?? presetDef.defaultScope;
  return {
    id: opts.id,
    track: opts.track,
    startFrame: Math.max(0, Math.round(opts.startFrame)),
    durationInFrames: duration,
    name: opts.name?.trim() || `虚拟镜头 · ${presetDef.label}`,
    kind: 'solid',
    props: {
      cameraRig: true,
      cameraScope: scope,
      cameraPreset: presetDef.id,
    },
    ...(Object.keys(keyframes).length ? { keyframes } : {}),
  };
}
