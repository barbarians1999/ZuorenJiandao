import { resolveClipScaleAxes, uniformScalePatch } from './clipTransformScale';
import type { ClipFilters, ClipTransform, KeyframeProp, TimelineItem } from './types';

export interface KeyframePropertyDefinition {
  id: KeyframeProp;
  label: string;
  valueRange: readonly [number, number];
  editorRange: readonly [number, number];
  step: number;
  defaultValue: number;
  supports: (item: TimelineItem) => boolean;
  getBaseValue: (item: TimelineItem) => number;
  toTransformPatch?: (value: number) => ClipTransform;
  toFiltersPatch?: (value: number) => ClipFilters;
  format: (value: number) => string;
}

const visual = (item: TimelineItem) => item.kind !== 'audio';
const filterVisual = (item: TimelineItem) => item.kind !== 'audio' && item.kind !== 'mosaic';
const roundableVisual = (item: TimelineItem) => item.kind !== 'audio' && item.kind !== 'text' && item.kind !== 'mosaic';
const audible = (item: TimelineItem) => item.kind === 'audio' || item.kind === 'video';
const maskVisual = (item: TimelineItem) => item.kind !== 'audio' && !!item.mask;
const compact = (value: number) => String(Number(value.toFixed(2)));
const percent = (value: number) => `${compact(value)}%`;
const scaleRange = {
  valueRange: [0, 10] as const,
  editorRange: [0.1, 3] as const,
  step: 0.05,
  defaultValue: 1,
  format: (value: number) => `${compact(value * 100)}%`,
};

export const KEYFRAME_PROPERTY_REGISTRY: Record<KeyframeProp, KeyframePropertyDefinition> = {
  scale: {
    id: 'scale', label: '缩放比例', ...scaleRange, supports: visual,
    getBaseValue: (item) => {
      const { scaleX, scaleY } = resolveClipScaleAxes(item.transform);
      return Math.abs(scaleX - scaleY) < 1e-6 ? scaleX : (item.transform?.scale ?? scaleX);
    },
    // Uniform control keeps axes linked and clears prior non-uniform residue.
    toTransformPatch: (scale) => uniformScalePatch(scale),
  },
  scaleX: {
    id: 'scaleX', label: '横向缩放', ...scaleRange, supports: visual,
    getBaseValue: (item) => resolveClipScaleAxes(item.transform).scaleX,
    toTransformPatch: (scaleX) => ({ scaleX }),
  },
  scaleY: {
    id: 'scaleY', label: '纵向缩放', ...scaleRange, supports: visual,
    getBaseValue: (item) => resolveClipScaleAxes(item.transform).scaleY,
    toTransformPatch: (scaleY) => ({ scaleY }),
  },
  x: {
    id: 'x', label: '水平', valueRange: [-400, 400], editorRange: [-100, 100],
    step: 1, defaultValue: 0, supports: visual,
    getBaseValue: (item) => item.transform?.x ?? 0,
    toTransformPatch: (x) => ({ x }), format: percent,
  },
  y: {
    id: 'y', label: '垂直', valueRange: [-400, 400], editorRange: [-100, 100],
    step: 1, defaultValue: 0, supports: visual,
    getBaseValue: (item) => item.transform?.y ?? 0,
    toTransformPatch: (y) => ({ y }), format: percent,
  },
  rotation: {
    id: 'rotation', label: '旋转', valueRange: [-3600, 3600], editorRange: [-180, 180],
    step: 1, defaultValue: 0, supports: visual,
    getBaseValue: (item) => item.transform?.rotation ?? 0,
    toTransformPatch: (rotation) => ({ rotation }),
    format: (value) => `${compact(value)}°`,
  },
  opacity: {
    id: 'opacity', label: '透明', valueRange: [0, 1], editorRange: [0, 1],
    step: 0.01, defaultValue: 1, supports: visual,
    getBaseValue: (item) => item.transform?.opacity ?? 1,
    toTransformPatch: (opacity) => ({ opacity }),
    format: (value) => `${compact(value * 100)}%`,
  },
  borderRadius: {
    id: 'borderRadius', label: '圆角', valueRange: [0, 1000], editorRange: [0, 500],
    step: 1, defaultValue: 0, supports: roundableVisual,
    getBaseValue: (item) => item.transform?.borderRadius ?? 0,
    toTransformPatch: (borderRadius) => ({ borderRadius }),
    format: (value) => `${compact(value)}px`,
  },
  perspective: {
    id: 'perspective', label: '透视景深', valueRange: [200, 4000], editorRange: [200, 3000],
    step: 25, defaultValue: 1000, supports: visual,
    getBaseValue: (item) => item.transform?.perspective ?? 1000,
    toTransformPatch: (perspective) => ({ perspective }),
    format: (value) => `${compact(value)}px`,
  },
  rotateX: {
    id: 'rotateX', label: 'X轴倾斜', valueRange: [-75, 75], editorRange: [-75, 75],
    step: 1, defaultValue: 0, supports: visual,
    getBaseValue: (item) => item.transform?.rotateX ?? 0,
    toTransformPatch: (rotateX) => ({ rotateX }),
    format: (value) => `${compact(value)}°`,
  },
  rotateY: {
    id: 'rotateY', label: 'Y轴倾斜', valueRange: [-75, 75], editorRange: [-75, 75],
    step: 1, defaultValue: 0, supports: visual,
    getBaseValue: (item) => item.transform?.rotateY ?? 0,
    toTransformPatch: (rotateY) => ({ rotateY }),
    format: (value) => `${compact(value)}°`,
  },
  skewX: {
    id: 'skewX', label: '水平斜切', valueRange: [-45, 45], editorRange: [-45, 45],
    step: 1, defaultValue: 0, supports: visual,
    getBaseValue: (item) => item.transform?.skewX ?? 0,
    toTransformPatch: (skewX) => ({ skewX }),
    format: (value) => `${compact(value)}°`,
  },
  skewY: {
    id: 'skewY', label: '垂直斜切', valueRange: [-45, 45], editorRange: [-45, 45],
    step: 1, defaultValue: 0, supports: visual,
    getBaseValue: (item) => item.transform?.skewY ?? 0,
    toTransformPatch: (skewY) => ({ skewY }),
    format: (value) => `${compact(value)}°`,
  },
  brightness: {
    id: 'brightness', label: '亮度', valueRange: [0, 2], editorRange: [0, 2],
    step: 0.05, defaultValue: 1, supports: filterVisual,
    getBaseValue: (item) => item.filters?.brightness ?? 1,
    toFiltersPatch: (brightness) => ({ brightness }),
    format: (value) => `${compact(value * 100)}%`,
  },
  contrast: {
    id: 'contrast', label: '对比', valueRange: [0, 2], editorRange: [0, 2],
    step: 0.05, defaultValue: 1, supports: filterVisual,
    getBaseValue: (item) => item.filters?.contrast ?? 1,
    toFiltersPatch: (contrast) => ({ contrast }),
    format: (value) => `${compact(value * 100)}%`,
  },
  saturate: {
    id: 'saturate', label: '饱和', valueRange: [0, 2], editorRange: [0, 2],
    step: 0.05, defaultValue: 1, supports: filterVisual,
    getBaseValue: (item) => item.filters?.saturate ?? 1,
    toFiltersPatch: (saturate) => ({ saturate }),
    format: (value) => `${compact(value * 100)}%`,
  },
  blur: {
    id: 'blur', label: '模糊', valueRange: [0, 30], editorRange: [0, 30],
    step: 0.5, defaultValue: 0, supports: filterVisual,
    getBaseValue: (item) => item.filters?.blur ?? 0,
    toFiltersPatch: (blur) => ({ blur }),
    format: (value) => `${compact(value)}px`,
  },
  maskX: {
    id: 'maskX', label: '遮罩左侧', valueRange: [0, 1], editorRange: [0, 1],
    step: 0.01, defaultValue: 0, supports: maskVisual,
    getBaseValue: (item) => item.mask?.x ?? 0,
    format: percent,
  },
  maskY: {
    id: 'maskY', label: '遮罩顶部', valueRange: [0, 1], editorRange: [0, 1],
    step: 0.01, defaultValue: 0, supports: maskVisual,
    getBaseValue: (item) => item.mask?.y ?? 0,
    format: percent,
  },
  maskWidth: {
    id: 'maskWidth', label: '遮罩宽度', valueRange: [0.001, 1], editorRange: [0.001, 1],
    step: 0.01, defaultValue: 1, supports: maskVisual,
    getBaseValue: (item) => item.mask?.width ?? 1,
    format: percent,
  },
  maskHeight: {
    id: 'maskHeight', label: '遮罩高度', valueRange: [0.001, 1], editorRange: [0.001, 1],
    step: 0.01, defaultValue: 1, supports: maskVisual,
    getBaseValue: (item) => item.mask?.height ?? 1,
    format: percent,
  },
  maskFeather: {
    id: 'maskFeather', label: '羽化', valueRange: [0, 0.5], editorRange: [0, 0.5],
    step: 0.005, defaultValue: 0, supports: maskVisual,
    getBaseValue: (item) => item.mask?.feather ?? 0,
    format: percent,
  },
  volume: {
    id: 'volume', label: '音量', valueRange: [0, 2], editorRange: [0, 2],
    step: 0.05, defaultValue: 1, supports: audible,
    getBaseValue: (item) => item.volume ?? 1,
    format: (value) => `${compact(value * 100)}%`,
  },
};

export const KEYFRAME_PROPS = Object.freeze(
  Object.keys(KEYFRAME_PROPERTY_REGISTRY) as KeyframeProp[],
);

export const TRANSFORM_3D_KEYFRAME_PROPS = Object.freeze([
  'perspective',
  'rotateX',
  'rotateY',
  'skewX',
  'skewY',
] as const satisfies readonly KeyframeProp[]);

export const FILTER_KEYFRAME_PROPS = Object.freeze([
  'brightness',
  'contrast',
  'saturate',
  'blur',
] as const satisfies readonly KeyframeProp[]);

const TRANSFORM_3D_SET = new Set<string>(TRANSFORM_3D_KEYFRAME_PROPS);
const FILTER_KEYFRAME_SET = new Set<string>(FILTER_KEYFRAME_PROPS);

export function is3dTransformKeyframeProp(prop: string): boolean {
  return TRANSFORM_3D_SET.has(prop);
}

export function isFilterKeyframeProp(prop: string): boolean {
  return FILTER_KEYFRAME_SET.has(prop);
}

export const getKeyframePropertyDefinition = (
  prop: KeyframeProp,
): KeyframePropertyDefinition => KEYFRAME_PROPERTY_REGISTRY[prop];

export const supportsKeyframeProperty = (
  item: TimelineItem,
  prop: KeyframeProp,
): boolean => KEYFRAME_PROPERTY_REGISTRY[prop].supports(item);

export function coerceKeyframeValue(prop: KeyframeProp, value: number): number {
  const [min, max] = KEYFRAME_PROPERTY_REGISTRY[prop].valueRange;
  return Math.min(max, Math.max(min, value));
}
