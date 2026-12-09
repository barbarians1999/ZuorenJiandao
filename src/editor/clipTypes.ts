import type { TranscriptCarrier, TranscriptVariant } from '../transcript/types.js';
import type { TrackId } from './trackTypes.js';
import type { CompositionMosaic } from './compositionMosaic.js';

/** per-clip color/blur adjustments (CSS filter) — special effects (blur)/LUT(color) */
export interface ClipFilters {
  /** 1 = normal */
  brightness?: number;
  contrast?: number;
  saturate?: number;
  /** gaussian blur radius in px (0 = none) */
  blur?: number;
}

/** one sparse reframe keyframe (ReframeCurveV1: named scalar channels) */
export interface ReframeKeyframe {
  /** effect-local frame */
  frame: number;
  /** 0..1 composition-normalized focal point */
  focalPointX: number;
  focalPointY: number;
  /** zoom magnification at this keyframe (0.05..16) */
  magnification: number;
}

/** ReframeCurveV1 — the sparse-keyframe model for zoom (focal/mag) */
export interface ReframeCurveV1 {
  version: 1;
  timebase: 'effect-frame';
  coordinateSpace: 'composition-normalized';
  keyframes: ReframeKeyframe[];
}

/** builtin:zoom — parametric animated zoom (shape curve) or a reframe curve */
export type ZoomShape =
  | 'hold' | 'punch' | 'slow-push' | 'instant' | 'zoom-out' | 'ease-in' | 'bounce'
  | 'snap' | 'pulse' | 'whip-in';
// zh labels: 4 base curves + extended library curves
export const ZOOM_SHAPE_LABELS: Record<ZoomShape, string> = {
  punch: '冲击',
  hold: '推进拉回',
  'slow-push': '慢推',
  instant: '瞬时',
  'zoom-out': '拉远',
  'ease-in': '缓入推近',
  bounce: '弹性推近',
  snap: '快切推近',
  pulse: '心跳脉冲',
  'whip-in': '甩入推近',
};
/** library display order */
export const ZOOM_SHAPE_ORDER: readonly ZoomShape[] = [
  'punch', 'hold', 'slow-push', 'instant', 'zoom-out', 'ease-in', 'bounce',
  'snap', 'pulse', 'whip-in',
];
export interface ZoomEffect {
  /** peak magnification (1..16, default 1.5) */
  magnification?: number;
  /** 0..1 focal point the zoom pushes toward */
  focalPointX?: number;
  focalPointY?: number;
  shape?: ZoomShape;
  easeInFrames?: number;
  easeOutFrames?: number;
  /** sparse keyframes (__openchatcutReframeCurve); overrides the shape curve */
  reframeCurve?: ReframeCurveV1;
  /** Plugin scaling curve: 0..1 (can reach 1.5 overshoot) envelope, linear sampling of the entire clip.
   * Priority: reframeCurve > envelope > shape. */
  envelope?: number[];
  /** Plugin curve display name (script/inspector); used when there is no shape */
  label?: string;
}

/** easing of a generic keyframe SEGMENT (this keyframe → the next): named CSS
 * curves or a cubic-bezier control tuple [x1,y1,x2,y2]. Default linear.
 * (PRD §4.5 "bezier easing"; storage format is customized.) */
export type KeyframeEasing =
  | 'linear'
  | 'easeIn'
  | 'easeOut'
  | 'easeInOut'
  | 'cubicOut'
  | 'cubicIn'
  | 'expoOut'
  | 'quartInOut'
  | 'springOut'
  | [number, number, number, number];

/** one generic transform keyframe. `frame` is the item-LOCAL edited frame
 * (0 = clip start), so keyframes travel with the clip when it moves. */
export interface Keyframe {
  frame: number;
  value: number;
  easing?: KeyframeEasing;
}

/** keyframable properties (PRD §4.5: Position/scale/transparency/rotation can be K frames; volume is the audio/video volume envelope) */
export type KeyframeProp = 'x' | 'y' | 'scale' | 'scaleX' | 'scaleY' | 'rotation' | 'opacity' | 'borderRadius'
  | 'perspective' | 'rotateX' | 'rotateY' | 'skewX' | 'skewY'
  | 'brightness' | 'contrast' | 'saturate' | 'blur'
  | 'maskX' | 'maskY' | 'maskWidth' | 'maskHeight' | 'maskFeather' | 'volume';
/** per-prop sparse keyframe curves on an item (sorted by frame — reducer invariant) */
export type ItemKeyframes = Partial<Record<KeyframeProp, Keyframe[]>>;

/** Edge insets in composition pixels at the current canvas size.
 * Cropped pixels are not drawn (fully transparent). Stored as 0..1 fractions of
 * canvas width (left/right) or height (top/bottom). Rendered as clip-path inset
 * BEFORE translate/rotate/scale, so the cropped window then moves/scales as one
 * unit — named layouts (apply_layout) rely on exactly this composition order. */
export interface FlexCrop {
  left?: number;
  top?: number;
  right?: number;
  bottom?: number;
}

/** Static or keyframed composition-space mask. Coordinates are normalized to the canvas.
 * Feather is normalized to the shorter canvas edge (0 = a hard edge). */
export interface ClipMask {
  type: 'rectangle' | 'ellipse' | 'circle' | 'polygon' | 'image';
  x: number;
  y: number;
  width: number;
  height: number;
  feather?: number;
  /** Corner radius normalized to min(maskWidthPx, maskHeightPx) in 0..0.5 (rectangle / polygon). */
  cornerRadius?: number;
  /** Polygon vertices in normalized 0..1 composition coordinates (3..16 points). */
  points?: Array<[number, number]>;
  /** Invert the mask so outside is revealed and inside is hidden. */
  invert?: boolean;
  /** Image mask source URL or data URI (used when type === 'image'). */
  maskSrc?: string;
  /** Optional media-pool asset id backing maskSrc. */
  maskAssetId?: string;
  /** How image mask pixels map to visibility: 'luminance' (white visible) or 'alpha'. */
  maskChannel?: 'luminance' | 'alpha';
}

export type ClipBlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'soft-light'
  | 'hard-light'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'difference'
  | 'luminosity';

/** per-clip visual transform (scale/position/rotation) — scale tab */
export interface ClipTransform {
  /** Uniform scale 1 = 100%. Fallback when scaleX/scaleY are unset. */
  scale?: number;
  /** Horizontal scale 1 = 100%. Overrides `scale` on the X axis when set. */
  scaleX?: number;
  /** Vertical scale 1 = 100%. Overrides `scale` on the Y axis when set. */
  scaleY?: number;
  /** horizontal offset as percent of canvas width (-100..100) */
  x?: number;
  /** vertical offset as percent of canvas height (-100..100) */
  y?: number;
  /** rotation in degrees */
  rotation?: number;
  /** 2.5D CSS perspective depth in px (200..4000, default 1000) */
  perspective?: number;
  /** 2.5D pitch tilt around X axis in degrees (-75..75) */
  rotateX?: number;
  /** 2.5D yaw tilt around Y axis in degrees (-75..75) */
  rotateY?: number;
  /** 2.5D horizontal skew in degrees (-45..45) */
  skewX?: number;
  /** 2.5D vertical skew in degrees (-45..45) */
  skewY?: number;
  /** static layer opacity (0..1); keyframed opacity overrides this value */
  opacity?: number;
  /** clipped layer corner radius in composition pixels */
  borderRadius?: number;
  /** crop the full-canvas layer to a sub-rect (split-screen / for PiP) */
  crop?: FlexCrop;
  /** CSS mix-blend-mode for layer compositing */
  blendMode?: ClipBlendMode;
  /** Optional parent clip / virtual camera id for hierarchical rigging */
  parentId?: string;
  /** 2.5D parallax multiplier relative to active camera/parent motion (0 = HUD locked, 1 = rigid) */
  parallax?: number;
}

/** one per-clip WebGL effect instance (effects[] entry with an assetId
 * + property overrides). assetId keys the FX registry (src/gl/fx/effects.ts);
 * overrides map property name → value (clamped to the effect's range at render). */
export type ClipEffectValue = number | number[];

export interface ClipEffectMosaicTrack {
  sourceIdentity: string;
  sourceWidth: number;
  sourceHeight: number;
  points: Array<{ sourceFrame: number; x: number; y: number }>;
}

export interface ClipEffect {
  id: string;
  assetId: string;
  overrides?: Record<string, ClipEffectValue>;
  /** Experimental source-frame-local path for the built-in local mosaic. */
  mosaicTrack?: ClipEffectMosaicTrack;
}

export interface TimelineItem extends TranscriptCarrier {
  id: string;
  /** Explicit directional main-clip attachment; temporal overlap alone is not ownership. */
  mainClipId?: string;
  track: TrackId;
  startFrame: number;
  durationInFrames: number;
  name: string;
  kind: 'motion-graphic' | 'audio' | 'video' | 'image' | 'text' | 'gif' | 'svg' | 'solid' | 'sequence' | 'mosaic';
  // motion-graphic fields:
  templateId?: string;
  code?: string;
  /** Template/text props and optional preview/export picture motion settings:
   * visualEntrance, visualExit, visualEntranceFrames, visualExitFrames.
   * Missing/unknown motion ids resolve to none; sound and source time are unchanged. */
  props?: Record<string, unknown>;
  /** natural box size the template designs against */
  width?: number;
  height?: number;
  // audio / video / image / gif / svg source:
  src?: string;
  /** Immutable source identity copied from the pool asset so clips survive pool removal. */
  readonly sourceFilename?: string;
  /** Desktop-only absolute source path; never exposed through agent read APIs or portable packages. */
  readonly originalFilePath?: string;
  /** Stable media-pool identity; unlike src, this remains unambiguous across duplicates and relinks. */
  sourceAssetId?: string;
  /** Revision copied from the pool asset when this clip was placed or relinked. */
  sourceRevision?: string;
  /** Source byte identity copied from the pool asset for detached clip snapshots. */
  sourceContentHash?: string;
  /** Nested sequence reference. Required when kind='sequence'; absent on legacy items. */
  timelineId?: string;
  /** Optional internal animation frame offset & unclipped source duration (e.g. flattened nested clips). */
  frameOffset?: number;
  sourceDurationInFrames?: number;
  /** Disable this clip's picture (transparent) and audio (silent) while preserving timeline position and duration. */
  pictureDisabled?: boolean;
  /** Persistent multicam membership; copied by split so angle identity survives edits. */
  multicamGroupId?: string;
  multicamAngleId?: string;
  /** 0..1 playback volume (default 1) — audio + video */
  volume?: number;
  /** Sidechain ducking trigger track (e.g. "A1") for smooth auto-ducking during speech. */
  duckByTrack?: TrackId;
  /** Sidechain ducking attenuation depth in dB (-60..0, default -10). */
  duckDb?: number;
  /** Sidechain attack time in ms (10..2000, default 120). */
  duckAttackMs?: number;
  /** Sidechain release time in ms (20..4000, default 350). */
  duckReleaseMs?: number;
  /** The source audio has been placed on a separate timeline clip. */
  audioDetached?: boolean;
  /** source in-point (frames) for video/audio trimming or a nested sequence source window */
  srcInFrame?: number;
  /** fade in/out durations (frames): opacity ramp for visual clips, volume ramp
   * for audio (edit_item fade, stored in seconds → frames). */
  fadeInFrames?: number;
  fadeOutFrames?: number;
  /** static transform for visual clips (scale/transform: scale, position, rotate) */
  transform?: ClipTransform;
  /** Optional layer-local posterize frame rate (e.g. 12 or 8 fps) for stepped collage motion. */
  posterizeFps?: number;
  /** generic transform keyframes (PRD §4.5 Pen tool): per-prop curves in item-local
   * edit frames. A keyframed prop overrides its static transform value; opacity
   * multiplies onto fades. Visual clips only. */
  keyframes?: ItemKeyframes;
  /** color/blur adjustments for visual clips (special effects/LUT) */
  filters?: ClipFilters;
  /** static rectangular or elliptical composition-space mask */
  mask?: ClipMask;
  /** Independent adjustment region, applied to the complete lower-track picture. */
  mosaic?: CompositionMosaic;
  /** blurred cover copy behind the contained clip */
  backgroundFill?: boolean;
  /** user-selected background blur/dimming intensity, 0..100 percent */
  backgroundFillStrength?: number;
  /** animated zoom (builtin:zoom) — shape curve or reframe keyframes */
  zoom?: ZoomEffect;
  /** per-clip WebGL effect stack (effects[]: builtin:fx-* / lut) */
  effects?: ClipEffect[];
  /** Playback speed: 1 = normal, 2 = 2× faster. Retiming keeps the source span,
   * so durationInFrames scales by 1/rate. Applies to video/audio/sequence items. */
  playbackRate?: number;
  /** text-only translation / correction variants of `transcript`. Each keys words
   * by their SOURCE index and carries only text — timing always comes from the
   * source word, so a variant never re-times a clip. Captions pick which
   * to display via CaptionsData.captionVariantId. */
  variants?: TranscriptVariant[];
  /** Explicit review marker attached during legacy project migration when cut timing needs user check. */
  legacyTimingReview?: {
    caseCode: 'L2' | 'L3' | 'L4' | 'L5';
    summary: string;
    estimatedDeltaFrames?: number;
  };
  /**
   * AI Voice Isolation (isolate_voice / DeepFilterNet3).
   * `src` stays the original media; playback uses denoisedSrc for audio when set.
   */
  denoisedSrc?: string | null;
  /** isolation strength 0–100 (atten-lim-db), default 100 */
  denoiseStrength?: number | null;
}
