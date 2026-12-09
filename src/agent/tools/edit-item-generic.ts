// Pure validation for generic edit_item adds/updates/deletes; kept separate from
// edit-item-tools.ts so unit checks avoid its GL .frag dependency.
// Committers delegate to EditorCommands, preserving atomic-batch semantics.
import type {
  ClipMask, ItemKeyframes, Keyframe, KeyframeProp, MediaAsset, TimelineItem, TimelineState,
} from '../../editor/types';
import {
  defaultTrackId,
  resolveTrackId,
  selectedIdsOf,
  timelineTrackIds,
  trackAlias,
  trackKind,
} from '../../editor/types';
import { isValidEasing } from '../../editor/keyframes';
import { validateBackgroundFillUpdate } from './edit-item-background-fill';
import { getKeyframePropertyDefinition, KEYFRAME_PROPS, supportsKeyframeProperty } from '../../editor/keyframeRegistry';
import { planSlip } from '../../editor/slip';
import { rejectUnknownFields } from './edit-item-fields';
import { flexCropMergePatch } from '../../editor/flexCrop';
import { validateImageStylingProps } from '../../editor/imageStyling';
import { CLIP_MASK_PRESETS, createClipMaskPreset, normalizeClipMask, type MaskPresetId } from '../../editor/clipMask';
import { LAYER_STYLING_PROP_KEYS, validateLayerStylingProps } from '../../editor/layerStyling';
import { CAMERA_PRESETS, validateVirtualCameraProps } from '../../editor/virtualCamera';
import { PAPER_BACKGROUND_PRESETS } from '../../editor/paperBackgrounds';
import { ALLOWED_TEXT_PROP_KEYS, prepareTextPropPatch, TEXT_STYLE_PRESETS, validateTextClipProps } from '../../editor/textStyles';
import {
  isVectorShapeKind,
  resolveVectorShape,
  validateVectorShapeProps,
  VECTOR_SHAPE_DEFAULTS,
  VECTOR_SHAPE_KINDS,
  VECTOR_SHAPE_PROP_KEYS,
  type VectorShapeKind,
} from '../../editor/vectorShapes';
import { clampNum, parseFiltersArg, parseTransformArg } from './edit-item-visual';
import { validateMediaSourceUpdate } from './edit-item-media-ops';
import { validateSourceFrameUpdate, validateSourceWindow } from './edit-item-source-window';
import { validatePoolAssetReplacement } from './edit-item-pool-replacement';
import { slipFailureToOpResult, type OpResult } from './edit-item-generic-result';
export { didYouMean, rejectUnknownFields } from './edit-item-fields';
export { validateMediaSourceUpdate } from './edit-item-media-ops';
export { applyGeneric, type GenericCommands } from './edit-item-generic-actions';

export const GENERIC_ITEM_KINDS: ReadonlySet<string> = new Set([
  'video', 'image', 'audio', 'gif', 'svg', 'motion-graphic', 'text', 'solid', 'sequence',
]);

/** Pool-asset kinds that edit_item.adds can place as a clip.
 *  motion-graphic: pool assets from submit_motion_graphic / create_motion_graphic_from_code
 *  (library MG still uses library:motion-graphic:* via validateMgAdd).
 *  text/solid are authored via validateAuthoredAdd (no assetId). */
export const GENERIC_ADD_KINDS: ReadonlySet<string> = new Set(['video', 'image', 'gif', 'svg', 'audio', 'motion-graphic']);

/** Authored non-pool clips agents can create without an assetId. */
export const AUTHORED_ADD_KINDS: ReadonlySet<string> = new Set(['text', 'solid', 'shape', 'camera']);

const finiteNum = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

const CSS_EASING_ALIASES: Record<string, Keyframe['easing']> = {
  'ease-in': 'easeIn',
  'ease-out': 'easeOut',
  'ease-in-out': 'easeInOut',
  'cubic-out': 'cubicOut',
  'cubic-in': 'cubicIn',
  'slow-in-fast-out': 'cubicIn',
  'expo-out': 'expoOut',
  'fast-out-slow-stop': 'expoOut',
  'fast-out-slow-in': 'expoOut',
  'smooth-stop': 'expoOut',
  decelerate: 'cubicOut',
  'quart-in-out': 'quartInOut',
  cinematic: 'quartInOut',
  'spring-out': 'springOut',
  'back-out': 'springOut',
  backOut: 'springOut',
  overshoot: 'springOut',
};

const MASK_PRESET_ID_SET = new Set<string>(CLIP_MASK_PRESETS.map((p) => p.id));

function parseMaskArg(raw: unknown): { mask?: ClipMask | null; error?: string } {
  if (raw === null) return { mask: null };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'mask must be null (clear) or an object {type|preset, x?, y?, width?, height?, feather?, cornerRadius?, points?, invert?, maskSrc?, maskAssetId?, maskChannel?}' };
  }
  const src = raw as Record<string, unknown>;
  let base: Record<string, unknown> = src;
  if (typeof src.preset === 'string') {
    if (!MASK_PRESET_ID_SET.has(src.preset)) {
      return { error: `unknown mask.preset "${src.preset}". Supported: ${[...MASK_PRESET_ID_SET].join(', ')}` };
    }
    const presetMask = createClipMaskPreset(src.preset as MaskPresetId);
    const { preset: _preset, ...overrides } = src;
    base = { ...presetMask, ...overrides };
  }
  const candidateWidth = finiteNum(base.width) ?? 0.7;
  const candidateHeight = finiteNum(base.height) ?? 0.7;
  const rawX = finiteNum(base.x)
    ?? (finiteNum(base.centerX) !== undefined ? finiteNum(base.centerX)! - candidateWidth / 2 : undefined)
    ?? 0.15;
  const rawY = finiteNum(base.y)
    ?? (finiteNum(base.centerY) !== undefined ? finiteNum(base.centerY)! - candidateHeight / 2 : undefined)
    ?? 0.15;
  const candidate: ClipMask = {
    type: (base.type ?? base.shape) as ClipMask['type'],
    x: rawX,
    y: rawY,
    width: candidateWidth,
    height: candidateHeight,
    ...(base.feather !== undefined ? { feather: Number(base.feather) } : {}),
    ...(base.cornerRadius !== undefined ? { cornerRadius: Number(base.cornerRadius) } : {}),
    ...(base.points !== undefined ? { points: base.points as ClipMask['points'] } : {}),
    ...(base.invert !== undefined ? { invert: Boolean(base.invert) } : {}),
    ...(base.maskSrc !== undefined ? { maskSrc: String(base.maskSrc) } : {}),
    ...(base.maskAssetId !== undefined ? { maskAssetId: String(base.maskAssetId) } : {}),
    ...(base.maskChannel !== undefined ? { maskChannel: base.maskChannel as ClipMask['maskChannel'] } : {}),
  };
  const normalized = normalizeClipMask(candidate);
  if (!normalized) {
    return { error: 'invalid mask geometry (check type: rectangle/ellipse/circle/polygon/image, points 3..16 vertices, or maskSrc/maskAssetId)' };
  }
  return { mask: normalized };
}

function normalizeEasing(easing: unknown): unknown {
  return typeof easing === 'string' ? CSS_EASING_ALIASES[easing] ?? easing : easing;
}

const LIFTED_VISUAL_TRANSFORM_KEYS = new Set([
  'opacity', 'borderRadius', 'blendMode', 'parallax',
  'perspective', 'rotateX', 'rotateY', 'skewX', 'skewY',
]);

/**
 * Lift common transform keys (opacity/borderRadius/blendMode/parallax) mistakenly
 * placed inside `props` on visual media clips into `transform` so AI callers
 * do not fail whole batches over a predictable nesting mix-up.
 */
function hoistVisualPropsToTransform(props: Record<string, unknown>): {
  cleanProps?: Record<string, unknown>;
  liftedTransform?: Record<string, unknown>;
} {
  const cleanProps: Record<string, unknown> = {};
  const liftedTransform: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    if (LIFTED_VISUAL_TRANSFORM_KEYS.has(key)) liftedTransform[key] = value;
    else cleanProps[key] = value;
  }
  return {
    ...(Object.keys(cleanProps).length ? { cleanProps } : {}),
    ...(Object.keys(liftedTransform).length ? { liftedTransform } : {}),
  };
}

function findItem(items: TimelineItem[], id: unknown): TimelineItem | null {
  const q = String(id ?? '');
  if (!q) return null;
  return items.find((it) => it.id === q || it.id.startsWith(q)) ?? null;
}

/** Reject unknown fields with actionable edit_item errors. */
const GENERIC_UPDATE_KEYS: Record<string, true> = {
  type: true,
  itemId: true,
  id: true,
  track: true,
  trackId: true,
  startFrame: true,
  fromFrame: true,
  durationInFrames: true,
  srcInFrame: true,
  sourceStartFrame: true,
  sourceDurationInFrames: true,
  assetId: true,
  props: true,
  volume: true,
  fadeInSeconds: true,
  fadeOutSeconds: true,
  keyframes: true,
  filters: true,
  transform: true,
  posterizeFps: true,
  duckByTrack: true,
  duckDb: true,
  duckAttackMs: true,
  duckReleaseMs: true,
  mask: true,
  blendMode: true,
  parentId: true,
  parallax: true,
  backgroundFill: true,
  backgroundFillStrength: true,
  speed: true,
  playbackRate: true,
  clearKeyframes: true,
  disabled: true,
  pictureDisabled: true,
};

const GENERIC_ADD_KEYS: Record<string, true> = {
  type: true,
  assetId: true,
  track: true,
  trackId: true,
  startFrame: true,
  fromFrame: true,
  durationInFrames: true,
  props: true,
  transform: true,
  posterizeFps: true,
  duckByTrack: true,
  duckDb: true,
  duckAttackMs: true,
  duckReleaseMs: true,
  mask: true,
  blendMode: true,
  parentId: true,
  parallax: true,
  sourceStartFrame: true,
  sourceDurationInFrames: true,
  sourceStartSeconds: true,
  sourceEndSeconds: true,
  sourceStartMs: true,
  sourceEndMs: true,
};

const AUTHORED_ADD_KEYS: Record<string, true> = {
  type: true,
  track: true,
  trackId: true,
  startFrame: true,
  fromFrame: true,
  durationInFrames: true,
  name: true,
  props: true,
  transform: true,
  posterizeFps: true,
  duckByTrack: true,
  duckDb: true,
  duckAttackMs: true,
  duckReleaseMs: true,
  mask: true,
  blendMode: true,
  parentId: true,
  parallax: true,
  // text
  text: true,
  fontFamily: true,
  fontAssetId: true,
  fontSize: true,
  fontStyle: true,
  color: true,
  fontWeight: true,
  align: true,
  anchor: true,
  textDecoration: true,
  letterSpacing: true,
  lineHeight: true,
  textStylePreset: true,
  strokeColor: true,
  strokeWidth: true,
  shadowEnabled: true,
  shadowColor: true,
  shadowOpacity: true,
  shadowBlur: true,
  shadowOffsetX: true,
  shadowOffsetY: true,
  backgroundColor: true,
  backgroundOpacity: true,
  backgroundPadding: true,
  backgroundPaddingX: true,
  backgroundPaddingY: true,
  backgroundRadius: true,
  accentBarPosition: true,
  accentBarColor: true,
  accentBarWidth: true,
  entrance: true,
  entranceFrames: true,
  exit: true,
  exitFrames: true,
  strikeAnimated: true,
  strikeColor: true,
  strikeThickness: true,
  strikeStartSec: true,
  strikeDurationSec: true,
  highlightAnimated: true,
  highlightColor: true,
  highlightOpacity: true,
  highlightHeightPct: true,
  highlightStartSec: true,
  highlightDurationSec: true,
  underlineMode: true,
  underlineColor: true,
  underlineThickness: true,
  underlineOffsetPx: true,
  underlineLineTimesSec: true,
  underlineDurationSec: true,
  // universal layer shadow & outline
  ...Object.fromEntries([...LAYER_STYLING_PROP_KEYS].map((k) => [k, true])),
  // solid paper presets
  paperPreset: true,
  paperCenterColor: true,
  paperMidColor: true,
  paperEdgeColor: true,
  paperLineColor: true,
  paperGrain: true,
  paperVignette: true,
  paperAccentLine: true,
  // vector shapes
  ...Object.fromEntries(VECTOR_SHAPE_PROP_KEYS.map((k) => [k, true])),
  // virtual camera rig
  cameraPreset: true,
  cameraScope: true,
  keyframes: true,
};
const SLIP_UPDATE_KEYS: Record<string, true> = {
  type: true,
  itemId: true,
  id: true,
  operation: true,
  deltaInFrames: true,
};

// keyframes arg: {x|y|scale|rotation|opacity|volume: [{frame,value,easing?}…]} — boundary
// validation for LLM output (prop whitelist, finite frame ≥0, value in range, easing shape).
function parseKeyframesArg(raw: unknown): { keyframes?: ItemKeyframes; error?: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'keyframes must be an object mapping prop → [{frame,value,easing?}]' };
  }
  const out: ItemKeyframes = {};
  for (const [prop, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!KEYFRAME_PROPS.includes(prop as KeyframeProp)) {
      return { error: `keyframes prop must be one of ${KEYFRAME_PROPS.join('/')}, got "${prop}"` };
    }
    if (!Array.isArray(list)) return { error: `keyframes.${prop} must be an array` };
    const [lo, hi] = getKeyframePropertyDefinition(prop as KeyframeProp).valueRange;
    const kfs: Keyframe[] = [];
    for (const entry of list) {
      const k = (entry ?? {}) as Record<string, unknown>;
      const frame = finiteNum(k.frame);
      const value = finiteNum(k.value);
      if (frame === undefined || frame < 0) return { error: `keyframes.${prop}: frame must be a finite number ≥ 0` };
      if (value === undefined || value < lo || value > hi) {
        // Real-life lessons: The model was rejected when sending x/y according to px - the unit is the canvas percentage, and the error is pointed out
        const unitNote = prop === 'x' || prop === 'y' ? ' (x/y are % of canvas, NOT px; 100 = one full canvas width/height)' : '';
        return { error: `keyframes.${prop}: value must be a finite number in ${lo}..${hi}${unitNote}` };
      }
      const easing = normalizeEasing(k.easing);
      if (easing !== undefined && !isValidEasing(easing)) {
        return { error: `keyframes.${prop}: easing must be linear/easeIn/easeOut/easeInOut/cubicOut/springOut or [x1,y1,x2,y2]` };
      }
      kfs.push({ frame: Math.round(frame), value, ...(easing !== undefined ? { easing } : {}) });
    }
    if (kfs.length) out[prop as KeyframeProp] = kfs;
  }
  if (!Object.keys(out).length) return { error: 'keyframes has no keyframe entries' };
  return { keyframes: out };
}

function resolveUpdateItemId(state: TimelineState, entry: Record<string, unknown>): string | null {
  const raw = entry.itemId ?? entry.id;
  const token = raw === undefined || raw === null ? '' : String(raw).trim();
  const wantsSelected = token === ''
    || /^(selected|selection|selectedclip|selected_clip)$/i.test(token);
  if (wantsSelected) {
    const ids = selectedIdsOf(state);
    return ids[ids.length - 1] ?? state.selectedId ?? null;
  }
  return token;
}

// Move (track/startFrame|fromFrame), trim (duration/srcIn), props, volume, fades (seconds→frames).
// A pool assetId update is an atomic replacement; other fields update the live clip.
export function validateGenericUpdate(
  state: TimelineState,
  entry: Record<string, unknown>,
  assets: readonly MediaAsset[] = state.assets ?? [],
): OpResult {
  if (entry.assetId !== undefined) return validatePoolAssetReplacement(state, assets, entry);
  const unknown = rejectUnknownFields(entry, GENERIC_UPDATE_KEYS);
  if (unknown) return { error: unknown };

  const itemRef = resolveUpdateItemId(state, entry);
  const it = findItem(state.items, itemRef);
  if (!it) {
    return {
      error: itemRef
        ? `item not found: ${itemRef}`
        : 'no clip selected — pass itemId from read_project.timeline.selectedId',
    };
  }
  const plan: OpResult = { ok: true, kind: it.kind, plan: 'genericUpdate', itemId: it.id };

  const trackRaw = entry.track ?? entry.trackId;
  if (trackRaw !== undefined) {
    const kind = it.kind === 'audio' ? 'audio' : 'video';
    const track = resolveTrackId(state, trackRaw, kind);
    if (!track) return { error: `no compatible ${kind} track "${String(trackRaw)}"` };
    plan.track = track;
  }
  // fromFrame is canonical; startFrame remains an alias for local and legacy tools.
  const start = finiteNum(entry.startFrame) ?? finiteNum(entry.fromFrame);
  if (start !== undefined) plan.startFrame = Math.max(0, Math.round(start));
  const sourceTiming = validateSourceFrameUpdate(it, entry);
  if (sourceTiming.error) return sourceTiming;
  Object.assign(plan, sourceTiming);
  let liftedTransformFromProps: Record<string, unknown> | undefined;
  if (entry.props !== undefined) {
    if (entry.props === null || typeof entry.props !== 'object' || Array.isArray(entry.props)) {
      return { error: 'props must be a plain object' };
    }
    const propPatch = entry.props as Record<string, unknown>;
    if (it.kind === 'text') {
      const textErr = validateTextClipProps(propPatch);
      if (textErr) return { error: textErr };
      plan.props = prepareTextPropPatch(it.props, propPatch);
    } else if (it.kind === 'solid') {
      const mergedSolid = { ...(it.props ?? {}), ...propPatch };
      if (mergedSolid.cameraRig === true) {
        const camErr = validateVirtualCameraProps(mergedSolid);
        if (camErr) return { error: camErr };
      } else if (resolveVectorShape(mergedSolid)) {
        const shapeErr = validateVectorShapeProps(mergedSolid);
        if (shapeErr) return { error: shapeErr };
      } else {
        const layerErr = validateLayerStylingProps(propPatch);
        if (layerErr) return { error: layerErr };
      }
      plan.props = propPatch;
    } else if (it.kind === 'image' || it.kind === 'video' || it.kind === 'svg' || it.kind === 'gif') {
      const hoisted = hoistVisualPropsToTransform(propPatch);
      liftedTransformFromProps = hoisted.liftedTransform;
      if (hoisted.cleanProps) {
        const styleErr = validateImageStylingProps(hoisted.cleanProps);
        if (styleErr) return { error: styleErr };
        plan.props = hoisted.cleanProps;
      }
    } else {
      const layerErr = validateLayerStylingProps(propPatch);
      if (layerErr) return { error: layerErr };
      plan.props = propPatch;
    }
  }
  if (finiteNum(entry.volume) !== undefined) plan.volume = Math.max(0, Math.min(2, finiteNum(entry.volume)!));
  const fps = state.fps || 30;
  const toFrames = (v: unknown): number | undefined =>
    finiteNum(v) !== undefined ? Math.max(0, Math.round(finiteNum(v)! * fps)) : undefined;
  if (toFrames(entry.fadeInSeconds) !== undefined) plan.fadeInFrames = toFrames(entry.fadeInSeconds);
  if (toFrames(entry.fadeOutSeconds) !== undefined) plan.fadeOutFrames = toFrames(entry.fadeOutSeconds);
  if (entry.keyframes !== undefined) {
    // generic keyframes (PRD §4.5), item-local frames — per-prop support by clip
    // kind (visual: x/y/scale/rotation/opacity; audio/video: volume). The reducer
    // silently drops unsupported props, so reject here with a real error.
    const parsed = parseKeyframesArg(entry.keyframes);
    if (parsed.error) return { error: parsed.error };
    for (const prop of Object.keys(parsed.keyframes!) as KeyframeProp[]) {
      if (!supportsKeyframeProperty(it, prop)) {
        return { error: `keyframes.${prop} is not supported on a ${it.kind} clip` };
      }
    }
    plan.keyframes = parsed.keyframes;
  }
  if (entry.filters !== undefined) {
    const visual = it.kind === 'video' || it.kind === 'image' || it.kind === 'gif' || it.kind === 'svg'
      || it.kind === 'text' || it.kind === 'solid' || it.kind === 'motion-graphic';
    if (!visual) return { error: `filters not supported on ${it.kind} clips` };
    const parsed = parseFiltersArg(entry.filters);
    if (parsed.error) return { error: parsed.error };
    plan.filters = parsed.filters;
  }
  const hasTopLevelTransformAlias = entry.blendMode !== undefined || entry.parentId !== undefined || entry.parallax !== undefined || liftedTransformFromProps !== undefined;
  if (entry.transform !== undefined || hasTopLevelTransformAlias) {
    if (it.kind === 'audio') return { error: 'transform is not supported on audio clips' };
    const rawTransform: Record<string, unknown> = {
      ...(liftedTransformFromProps ?? {}),
      ...(entry.transform !== undefined && entry.transform !== null && typeof entry.transform === 'object' && !Array.isArray(entry.transform)
        ? (entry.transform as Record<string, unknown>)
        : {}),
      ...(entry.blendMode !== undefined ? { blendMode: entry.blendMode } : {}),
      ...(entry.parentId !== undefined ? { parentId: entry.parentId } : {}),
      ...(entry.parallax !== undefined ? { parallax: entry.parallax } : {}),
    };
    const parsed = parseTransformArg(
      entry.transform !== undefined && !hasTopLevelTransformAlias ? entry.transform : rawTransform,
      { width: state.width, height: state.height },
    );
    if (parsed.error) return { error: parsed.error };
    const patch = { ...parsed.transform };
    if (parsed.cropClear) {
      patch.crop = undefined;
    } else if (patch.crop) {
      patch.crop = flexCropMergePatch(it.transform?.crop, patch.crop).crop;
    }
    plan.transform = patch;
  }
  if (entry.mask !== undefined) {
    if (it.kind === 'audio') return { error: 'mask is not supported on audio clips' };
    const parsedMask = parseMaskArg(entry.mask);
    if (parsedMask.error) return { error: parsedMask.error };
    plan.mask = parsedMask.mask;
  }
  if (entry.posterizeFps !== undefined) {
    if (it.kind === 'audio') return { error: 'posterizeFps is not supported on audio clips' };
    if (entry.posterizeFps === null || entry.posterizeFps === 0) {
      plan.posterizeFps = null;
    } else {
      const pf = finiteNum(entry.posterizeFps);
      if (pf === undefined || pf < 1 || pf > 30) {
        return { error: 'posterizeFps must be null/0 (disabled) or a finite number in 1..30 (fps)' };
      }
      plan.posterizeFps = Math.round(pf * 100) / 100;
    }
  }
  if (entry.duckByTrack !== undefined || entry.duckDb !== undefined || entry.duckAttackMs !== undefined || entry.duckReleaseMs !== undefined) {
    if (it.kind !== 'audio' && it.kind !== 'video') {
      return { error: `duckByTrack/duckDb/duckAttackMs/duckReleaseMs only applies to audio/video clips (got ${it.kind})` };
    }
    if (entry.duckByTrack !== undefined) {
      if (entry.duckByTrack === null || entry.duckByTrack === '') {
        plan.duckByTrack = null;
      } else if (typeof entry.duckByTrack === 'string') {
        const triggerTrack = resolveTrackId(state, entry.duckByTrack);
        if (!triggerTrack) return { error: `duckByTrack track not found: ${entry.duckByTrack}` };
        if (triggerTrack === it.track) return { error: 'duckByTrack cannot reference the clip own track' };
        plan.duckByTrack = triggerTrack;
      } else {
        return { error: 'duckByTrack must be a track id/alias (e.g. "A1") or null' };
      }
    }
    if (entry.duckDb !== undefined) {
      if (entry.duckDb === null) {
        plan.duckDb = null;
      } else {
        const db = finiteNum(entry.duckDb);
        if (db === undefined) return { error: 'duckDb must be null or a finite number in -60..0' };
        plan.duckDb = clampNum(db, -60, 0);
      }
    }
    if (entry.duckAttackMs !== undefined) {
      if (entry.duckAttackMs === null) {
        plan.duckAttackMs = null;
      } else {
        const a = finiteNum(entry.duckAttackMs);
        if (a === undefined) return { error: 'duckAttackMs must be null or a finite number in 10..2000' };
        plan.duckAttackMs = Math.round(clampNum(a, 10, 2000));
      }
    }
    if (entry.duckReleaseMs !== undefined) {
      if (entry.duckReleaseMs === null) {
        plan.duckReleaseMs = null;
      } else {
        const r = finiteNum(entry.duckReleaseMs);
        if (r === undefined) return { error: 'duckReleaseMs must be null or a finite number in 20..4000' };
        plan.duckReleaseMs = Math.round(clampNum(r, 20, 4000));
      }
    }
  }
  const backgroundFill = validateBackgroundFillUpdate(
    state,
    it,
    entry.backgroundFill,
    entry.backgroundFillStrength,
    typeof plan.track === 'string' ? plan.track : undefined,
  );
  if (backgroundFill && 'error' in backgroundFill) return backgroundFill;
  if (backgroundFill) {
    plan.backgroundFill = backgroundFill.enabled;
    if (backgroundFill.strength !== undefined) plan.backgroundFillStrength = backgroundFill.strength;
  }
  const speedRaw = entry.speed ?? entry.playbackRate;
  if (speedRaw !== undefined) {
    if (it.kind !== 'video' && it.kind !== 'audio' && it.kind !== 'gif') {
      return { error: `speed/playbackRate only applies to video/audio/gif (got ${it.kind})` };
    }
    const n = finiteNum(speedRaw);
    if (n === undefined) return { error: 'speed must be a finite number (0.1..8)' };
    plan.speed = clampNum(n, 0.1, 8);
  }
  if (entry.clearKeyframes !== undefined) {
    if (entry.clearKeyframes === true) {
      plan.clearKeyframes = true;
    } else if (typeof entry.clearKeyframes === 'string' && KEYFRAME_PROPS.includes(entry.clearKeyframes as KeyframeProp)) {
      plan.clearKeyframes = entry.clearKeyframes as KeyframeProp;
    } else {
      return { error: `clearKeyframes must be true (all props) or one of ${KEYFRAME_PROPS.join('/')}` };
    }
  }

  if (entry.disabled !== undefined || entry.pictureDisabled !== undefined) {
    if (entry.disabled !== undefined && entry.pictureDisabled !== undefined
      && entry.disabled !== entry.pictureDisabled) {
      return { error: 'disabled and pictureDisabled cannot conflict' };
    }
    const disabledRaw = entry.disabled ?? entry.pictureDisabled;
    if (typeof disabledRaw !== 'boolean') {
      return { error: 'disabled/pictureDisabled must be a boolean' };
    }
    plan.pictureDisabled = disabledRaw;
  }

  const FIELDS = [
    'track', 'startFrame', 'durationInFrames', 'srcInFrame', 'props', 'volume',
    'fadeInFrames', 'fadeOutFrames', 'keyframes', 'filters', 'transform', 'posterizeFps', 'mask',
    'backgroundFill', 'backgroundFillStrength', 'speed', 'duckByTrack', 'duckDb', 'duckAttackMs', 'duckReleaseMs',
    'clearKeyframes', 'pictureDisabled',
  ];
  if (!FIELDS.some((k) => k in plan)) {
    return {
      error: 'update needs at least one of: track/trackId, startFrame/fromFrame, durationInFrames/sourceDurationInFrames, srcInFrame/sourceStartFrame, assetId, props, volume, fadeInSeconds, fadeOutSeconds, keyframes, clearKeyframes, filters, transform, mask, backgroundFill, backgroundFillStrength, speed, disabled/pictureDisabled',
    };
  }
  return plan;
}

export function validateSlipUpdate(state: TimelineState, entry: Record<string, unknown>): OpResult {
  if (entry.operation !== undefined && entry.operation !== 'slip') {
    if (entry.operation === 'replace_media' || entry.operation === 'relink_media') {
      return validateMediaSourceUpdate(state, entry);
    }
    return {
      ok: false,
      error: `update operation not supported: ${String(entry.operation)}`,
      code: 'unknown-operation',
      supported: ['slip', 'replace_media', 'relink_media'],
    };
  }
  const unknown = rejectUnknownFields(entry, SLIP_UPDATE_KEYS);
  if (unknown) return { error: unknown, code: 'unknown-field' };
  const itemRef = entry.itemId ?? entry.id;
  const item = findItem(state.items, itemRef);
  if (!item) {
    return { ok: false, error: `item not found: ${String(itemRef ?? '')}`, code: 'unknown-item' };
  }
  const deltaInFrames = finiteNum(entry.deltaInFrames);
  if (deltaInFrames === undefined) {
    return { ok: false, error: 'slip needs a finite deltaInFrames', code: 'invalid-delta' };
  }
  const result = planSlip(state, item.id, deltaInFrames);
  if (!result.ok) return slipFailureToOpResult(result);
  return { ...result, kind: item.kind, plan: 'slip', status: result.clamped ? 'clamped' : 'planned' };
}

// Delete any kind. Per-entry ripple closes the gap (independent of batch-level ripple).
// Delete operations accept either {id} or {itemId}.
const GENERIC_DELETE_KEYS: Record<string, true> = {
  type: true,
  itemId: true,
  id: true,
  ripple: true,
};
export function validateGenericDelete(state: TimelineState, entry: Record<string, unknown>): OpResult {
  const unknown = rejectUnknownFields(entry, GENERIC_DELETE_KEYS);
  if (unknown) return { error: unknown };
  const itemRef = entry.itemId ?? entry.id;
  const it = findItem(state.items, itemRef);
  if (!it) return { error: `item not found: ${String(itemRef ?? '')}` };
  return { ok: true, kind: it.kind, plan: 'genericDelete', itemId: it.id, ripple: entry.ripple === true };
}

const isHexColor = (value: unknown): value is string => (
  typeof value === 'string' && /^#([\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(value.trim())
);

function resolveRequestedOrDefaultTrack(
  state: TimelineState,
  rawTrack: unknown,
  family: 'video' | 'audio',
  useDefaultWhenOmitted: boolean,
): { track?: string; strictTrack: boolean; error?: string } {
  const hasExplicit = rawTrack !== undefined && rawTrack !== null && String(rawTrack).trim() !== '';
  if (hasExplicit) {
    const resolved = resolveTrackId(state, rawTrack, family);
    if (!resolved) {
      const available = timelineTrackIds(state)
        .filter((id) => trackKind(state, id) === family)
        .map((id) => `${trackAlias(state, id)}(${id})`)
        .join(', ');
      return {
        strictTrack: true,
        error: available
          ? `unknown or incompatible ${family} track "${String(rawTrack)}". Available ${family} tracks: ${available}`
          : `no ${family} track for placement — create one with edit_track first`,
      };
    }
    if (state.tracks?.[resolved]?.locked) {
      return { strictTrack: true, error: `track "${trackAlias(state, resolved)}" (${resolved}) is locked` };
    }
    return { track: resolved, strictTrack: true };
  }
  const def = defaultTrackId(state, family);
  if (!def) return { strictTrack: false, error: `no ${family} track for placement — create one with edit_track first` };
  return { track: useDefaultWhenOmitted ? def : undefined, strictTrack: false };
}

/**
 * Authored text / solid / shape adds — no pool assetId. Props land at creation so one
 * edit_item.adds entry can place a titled lower-third, paper solid, or vector shape.
 */
export function validateAuthoredAdd(
  state: TimelineState,
  entry: Record<string, unknown>,
): OpResult {
  const type = String(entry.type ?? '');
  if (!AUTHORED_ADD_KINDS.has(type)) {
    return { error: `authored add type not supported: ${type}`, supported: [...AUTHORED_ADD_KINDS] };
  }
  const unknown = rejectUnknownFields(entry, AUTHORED_ADD_KEYS);
  if (unknown) return { error: unknown };
  if (entry.assetId !== undefined) {
    return { error: `${type} is authored — do not pass assetId; set text/color/name props directly` };
  }
  const trackResolution = resolveRequestedOrDefaultTrack(state, entry.track ?? entry.trackId, 'video', false);
  if (trackResolution.error) return { error: trackResolution.error };
  const track = trackResolution.track;
  const startFrame = finiteNum(entry.startFrame) ?? finiteNum(entry.fromFrame);
  const durationInFrames = finiteNum(entry.durationInFrames);
  const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : undefined;
  const rawProps = entry.props !== undefined && entry.props !== null && typeof entry.props === 'object' && !Array.isArray(entry.props)
    ? { ...(entry.props as Record<string, unknown>) }
    : {};
  if (entry.props !== undefined && (entry.props === null || typeof entry.props !== 'object' || Array.isArray(entry.props))) {
    return { error: `${type} props must be a plain object` };
  }
  let addTransform: Record<string, unknown> | undefined;
  const hasTopTransform = entry.blendMode !== undefined || entry.parentId !== undefined || entry.parallax !== undefined;
  if (entry.transform !== undefined || hasTopTransform) {
    const rawT: Record<string, unknown> = {
      ...(entry.transform !== undefined && entry.transform !== null && typeof entry.transform === 'object' && !Array.isArray(entry.transform)
        ? (entry.transform as Record<string, unknown>)
        : {}),
      ...(entry.blendMode !== undefined ? { blendMode: entry.blendMode } : {}),
      ...(entry.parentId !== undefined ? { parentId: entry.parentId } : {}),
      ...(entry.parallax !== undefined ? { parallax: entry.parallax } : {}),
    };
    const parsedT = parseTransformArg(
      entry.transform !== undefined && !hasTopTransform ? entry.transform : rawT,
      { width: state.width, height: state.height },
    );
    if (parsedT.error) return { error: parsedT.error };
    addTransform = parsedT.transform as Record<string, unknown>;
  }
  let addMask: ClipMask | undefined;
  if (entry.mask !== undefined) {
    const parsedMask = parseMaskArg(entry.mask);
    if (parsedMask.error) return { error: parsedMask.error };
    if (parsedMask.mask) addMask = parsedMask.mask;
  }
  let addPosterizeFps: number | undefined;
  if (entry.posterizeFps !== undefined && entry.posterizeFps !== null && entry.posterizeFps !== 0) {
    const pf = finiteNum(entry.posterizeFps);
    if (pf === undefined || pf < 1 || pf > 30) {
      return { error: 'posterizeFps must be null/0 (disabled) or a finite number in 1..30 (fps)' };
    }
    addPosterizeFps = Math.round(pf * 100) / 100;
  }
  if (type === 'shape') {
    const rawKind = entry.shapeKind ?? rawProps.shapeKind ?? 'line';
    if (!isVectorShapeKind(rawKind)) {
      return { error: `shapeKind must be "line", "rect", "arrow", "path", "converge-arrows", "diverge-arrows", or "bracket-arrow" (got ${String(rawKind)})` };
    }
    const shapeKind: VectorShapeKind = rawKind;
    const flatShape: Record<string, unknown> = { shapeKind };
    for (const k of [...VECTOR_SHAPE_PROP_KEYS, ...LAYER_STYLING_PROP_KEYS] as const) {
      if (entry[k] !== undefined) flatShape[k] = entry[k];
    }
    const props: Record<string, unknown> = {
      ...VECTOR_SHAPE_DEFAULTS[shapeKind],
      ...rawProps,
      ...flatShape,
      shapeKind,
    };
    const shapeErr = validateVectorShapeProps(props);
    if (shapeErr) return { error: shapeErr };
    const defaultLabel = VECTOR_SHAPE_KINDS.find((k) => k.id === shapeKind)?.label ?? '矢量图形';
    return {
      ok: true,
      kind: 'solid',
      plan: 'addSolid',
      track,
      ...(trackResolution.strictTrack ? { strictTrack: true } : {}),
      color: String(props.color ?? '#d4af37'),
      props,
      name: name ?? defaultLabel,
      ...(addTransform ? { transform: addTransform } : {}),
      ...(addPosterizeFps !== undefined ? { posterizeFps: addPosterizeFps } : {}),
      ...(addMask ? { mask: addMask } : {}),
      ...(startFrame !== undefined ? { startFrame: Math.max(0, Math.round(startFrame)) } : {}),
      ...(durationInFrames !== undefined && durationInFrames > 0
        ? { durationInFrames: Math.round(durationInFrames) }
        : {}),
    };
  }
  if (type === 'camera') {
    const presetRaw = entry.cameraPreset ?? rawProps.cameraPreset ?? 'gallery-pan';
    const presetId = typeof presetRaw === 'string' && presetRaw.trim() ? presetRaw.trim() : 'gallery-pan';
    const presetDef = CAMERA_PRESETS[presetId];
    if (!presetDef) {
      return { error: `unknown cameraPreset "${presetId}"`, supported: Object.keys(CAMERA_PRESETS) };
    }
    const scope = entry.cameraScope ?? rawProps.cameraScope ?? 'all-below';
    const camProps: Record<string, unknown> = {
      ...rawProps,
      cameraRig: true,
      cameraScope: scope,
      cameraPreset: presetId,
    };
    const camErr = validateVirtualCameraProps(camProps);
    if (camErr) return { error: camErr };
    const dur = durationInFrames !== undefined && durationInFrames > 0
      ? Math.round(durationInFrames)
      : Math.round((state.fps || 30) * 5);
    let keyframes: ItemKeyframes | undefined;
    if (entry.keyframes !== undefined) {
      const parsedKf = parseKeyframesArg(entry.keyframes);
      if (parsedKf.error) return { error: parsedKf.error };
      keyframes = parsedKf.keyframes;
    } else {
      const built = presetDef.buildKeyframes(dur);
      if (Object.keys(built).length > 0) keyframes = built;
    }
    return {
      ok: true,
      kind: 'solid',
      plan: 'addSolid',
      track,
      ...(trackResolution.strictTrack ? { strictTrack: true } : {}),
      color: '#000000',
      props: camProps,
      ...(keyframes ? { keyframes } : {}),
      ...(addTransform ? { transform: addTransform } : {}),
      name: name ?? `虚拟镜头 · ${presetDef.label}`,
      ...(startFrame !== undefined ? { startFrame: Math.max(0, Math.round(startFrame)) } : {}),
      durationInFrames: dur,
    };
  }
  if (type === 'solid') {
    const presetRaw = typeof entry.paperPreset === 'string'
      ? entry.paperPreset
      : typeof rawProps.paperPreset === 'string' ? rawProps.paperPreset : undefined;
    const preset = presetRaw ? PAPER_BACKGROUND_PRESETS.find((p) => p.id === presetRaw) : undefined;
    if (presetRaw && presetRaw !== 'none' && presetRaw !== 'custom' && !preset) {
      return { error: `unknown paperPreset "${presetRaw}"` };
    }
    const flatPaper: Record<string, unknown> = {};
    for (const k of ['paperPreset', 'paperCenterColor', 'paperMidColor', 'paperEdgeColor', 'paperLineColor', 'paperGrain', 'paperVignette', 'paperAccentLine', ...LAYER_STYLING_PROP_KEYS] as const) {
      if (entry[k] !== undefined) flatPaper[k] = entry[k];
    }
    const color = isHexColor(entry.color) ? entry.color.trim() : preset?.colors[1] ?? (typeof rawProps.paperMidColor === 'string' ? rawProps.paperMidColor : '#1a1a1a');
    const props: Record<string, unknown> = {
      ...(preset ? {
        paperPreset: preset.id,
        color: preset.colors[1],
        paperGrain: preset.defaultGrain,
        paperVignette: preset.defaultVignette,
        paperAccentLine: preset.defaultAccentLine,
      } : {}),
      ...rawProps,
      ...flatPaper,
      color,
    };
    if (props.shapeKind !== undefined) {
      const shapeErr = validateVectorShapeProps(props);
      if (shapeErr) return { error: shapeErr };
    } else {
      const layerErr = validateLayerStylingProps(props);
      if (layerErr) return { error: layerErr };
    }
    return {
      ok: true,
      kind: 'solid',
      plan: 'addSolid',
      track,
      ...(trackResolution.strictTrack ? { strictTrack: true } : {}),
      color,
      props,
      ...(addTransform ? { transform: addTransform } : {}),
      ...(addPosterizeFps !== undefined ? { posterizeFps: addPosterizeFps } : {}),
      ...(addMask ? { mask: addMask } : {}),
      ...(name ? { name } : preset ? { name: preset.label } : {}),
      ...(startFrame !== undefined ? { startFrame: Math.max(0, Math.round(startFrame)) } : {}),
      ...(durationInFrames !== undefined && durationInFrames > 0
        ? { durationInFrames: Math.round(durationInFrames) }
        : {}),
    };
  }
  const text = typeof entry.text === 'string' && entry.text.trim()
    ? entry.text.trim()
    : (typeof rawProps.text === 'string' && rawProps.text.trim() ? rawProps.text.trim() : '文字');
  const presetId = typeof entry.textStylePreset === 'string'
    ? entry.textStylePreset
    : (typeof rawProps.textStylePreset === 'string' ? rawProps.textStylePreset : undefined);
  const presetColor = presetId ? TEXT_STYLE_PRESETS.find((p) => p.id === presetId)?.patch.color : undefined;
  const color = isHexColor(entry.color) ? entry.color.trim()
    : (isHexColor(rawProps.color) ? rawProps.color.trim() : (presetColor ?? '#ffffff'));
  const fontSize = finiteNum(entry.fontSize) ?? finiteNum(rawProps.fontSize);
  const fontWeight = finiteNum(entry.fontWeight) ?? finiteNum(rawProps.fontWeight);
  for (const key of ALLOWED_TEXT_PROP_KEYS) {
    if (key === 'text' || key === 'color' || key === 'fontSize' || key === 'fontWeight' || key === 'align') continue;
    if (entry[key] !== undefined) rawProps[key] = entry[key];
  }
  const textErr = validateTextClipProps(rawProps);
  if (textErr) return { error: textErr };
  const normalizedProps = prepareTextPropPatch(undefined, rawProps);
  const anchorVal = normalizedProps.anchor;
  const defaultAlign = anchorVal === 'top-left' || anchorVal === 'middle-left' ? 'left' : 'center';
  const align = entry.align === 'left' || entry.align === 'right' || entry.align === 'center'
    ? entry.align
    : (normalizedProps.align === 'left' || normalizedProps.align === 'right' || normalizedProps.align === 'center'
      ? normalizedProps.align
      : defaultAlign);
  return {
    ok: true,
    kind: 'text',
    plan: 'addText',
    track,
    ...(trackResolution.strictTrack ? { strictTrack: true } : {}),
    text,
    color,
    align,
    ...(Object.keys(normalizedProps).length ? { props: normalizedProps } : {}),
    ...(addTransform ? { transform: addTransform } : {}),
    ...(addPosterizeFps !== undefined ? { posterizeFps: addPosterizeFps } : {}),
    ...(addMask ? { mask: addMask } : {}),
    ...(name ? { name } : {}),
    ...(fontSize !== undefined && fontSize > 0 ? { fontSize } : {}),
    ...(fontWeight !== undefined && fontWeight > 0 ? { fontWeight } : {}),
    ...(startFrame !== undefined ? { startFrame: Math.max(0, Math.round(startFrame)) } : {}),
    ...(durationInFrames !== undefined && durationInFrames > 0
      ? { durationInFrames: Math.round(durationInFrames) }
      : {}),
  };
}

// Validate placement of an existing pool asset. submit/import only registers it;
// this resolves asset, track, and timing for addMediaItem. Optional duration trims
// a copied asset without requiring a post-placement lookup.
export function validateGenericAdd(
  state: TimelineState,
  assets: readonly MediaAsset[],
  entry: Record<string, unknown>,
): OpResult {
  const type = String(entry.type ?? '');
  if (AUTHORED_ADD_KINDS.has(type)) return validateAuthoredAdd(state, entry);
  if (!GENERIC_ADD_KINDS.has(type)) {
    return {
      error: `add type not supported: ${type}`,
      supported: [...GENERIC_ADD_KINDS, ...AUTHORED_ADD_KINDS],
    };
  }
  const unknown = rejectUnknownFields(entry, GENERIC_ADD_KEYS);
  if (unknown) return { error: unknown };
  const q = String(entry.assetId ?? '').trim();
  if (!q) return { error: `${type} add needs assetId (a pool asset id/prefix; see manage_media_pool action=list)` };
  const exact = assets.find((asset) => asset.id === q);
  const hits = exact ? [exact] : assets.filter((asset) => asset.id.startsWith(q));
  if (hits.length === 0) {
    return { error: `no pool asset matching "${q}"`, hint: 'manage_media_pool action=list shows asset ids/names' };
  }
  if (hits.length > 1) {
    return { error: `ambiguous asset prefix "${q}"`, candidates: hits.slice(0, 6).map((asset) => ({ id: asset.id, name: asset.name, kind: asset.kind })) };
  }
  const asset = hits[0]!;
  if (asset.kind !== type) {
    return { error: `asset ${asset.id} is kind=${asset.kind}, not ${type} — pass type:"${asset.kind}"` };
  }
  const family = type === 'audio' ? 'audio' : 'video';
  const trackResolution = resolveRequestedOrDefaultTrack(state, entry.track ?? entry.trackId, family, true);
  if (trackResolution.error || !trackResolution.track) {
    return { error: trackResolution.error ?? `no ${family} track for placement — create one with edit_track first` };
  }
  const track = trackResolution.track;
  const startFrame = finiteNum(entry.startFrame) ?? finiteNum(entry.fromFrame);
  const durationInFrames = finiteNum(entry.durationInFrames);
  const sourceWindow = validateSourceWindow(type, asset, state.fps || 30, entry, durationInFrames);
  if (sourceWindow?.error) return sourceWindow;
  if (entry.props !== undefined && (entry.props === null || typeof entry.props !== 'object' || Array.isArray(entry.props))) {
    return { error: `${type} props must be a plain object` };
  }
  const rawMediaProps = entry.props ? (entry.props as Record<string, unknown>) : undefined;
  let props = rawMediaProps;
  let liftedTransformFromProps: Record<string, unknown> | undefined;
  if (rawMediaProps && (type === 'image' || type === 'video' || type === 'svg' || type === 'gif')) {
    const hoisted = hoistVisualPropsToTransform(rawMediaProps);
    liftedTransformFromProps = hoisted.liftedTransform;
    props = hoisted.cleanProps;
    if (props) {
      const styleErr = validateImageStylingProps(props);
      if (styleErr) return { error: styleErr };
    }
  }
  let addTransform: Record<string, unknown> | undefined;
  const hasTopTransform = entry.blendMode !== undefined || entry.parentId !== undefined || entry.parallax !== undefined || liftedTransformFromProps !== undefined;
  if (entry.transform !== undefined || hasTopTransform) {
    if (type === 'audio') return { error: 'transform is not supported on audio clips' };
    const rawT: Record<string, unknown> = {
      ...(liftedTransformFromProps ?? {}),
      ...(entry.transform !== undefined && entry.transform !== null && typeof entry.transform === 'object' && !Array.isArray(entry.transform)
        ? (entry.transform as Record<string, unknown>)
        : {}),
      ...(entry.blendMode !== undefined ? { blendMode: entry.blendMode } : {}),
      ...(entry.parentId !== undefined ? { parentId: entry.parentId } : {}),
      ...(entry.parallax !== undefined ? { parallax: entry.parallax } : {}),
    };
    const parsedT = parseTransformArg(
      entry.transform !== undefined && !hasTopTransform ? entry.transform : rawT,
      { width: state.width, height: state.height },
    );
    if (parsedT.error) return { error: parsedT.error };
    addTransform = parsedT.transform as Record<string, unknown>;
  }
  let addMask: ClipMask | undefined;
  if (entry.mask !== undefined) {
    if (type === 'audio') return { error: 'mask is not supported on audio clips' };
    const parsedMask = parseMaskArg(entry.mask);
    if (parsedMask.error) return { error: parsedMask.error };
    if (parsedMask.mask) addMask = parsedMask.mask;
  }
  let addPosterizeFps: number | undefined;
  if (entry.posterizeFps !== undefined && entry.posterizeFps !== null && entry.posterizeFps !== 0) {
    if (type === 'audio') return { error: 'posterizeFps is not supported on audio clips' };
    const pf = finiteNum(entry.posterizeFps);
    if (pf === undefined || pf < 1 || pf > 30) {
      return { error: 'posterizeFps must be null/0 (disabled) or a finite number in 1..30 (fps)' };
    }
    addPosterizeFps = Math.round(pf * 100) / 100;
  }
  let addDucking: Record<string, unknown> | undefined;
  if (entry.duckByTrack !== undefined || entry.duckDb !== undefined || entry.duckAttackMs !== undefined || entry.duckReleaseMs !== undefined) {
    if (type !== 'audio' && type !== 'video') {
      return { error: `duckByTrack/duckDb/duckAttackMs/duckReleaseMs only applies to audio/video clips (got ${type})` };
    }
    addDucking = {};
    if (typeof entry.duckByTrack === 'string' && entry.duckByTrack.trim()) {
      const triggerTrack = resolveTrackId(state, entry.duckByTrack);
      if (!triggerTrack) return { error: `duckByTrack track not found: ${entry.duckByTrack}` };
      if (triggerTrack === track) return { error: 'duckByTrack cannot reference the clip own track' };
      addDucking.duckByTrack = triggerTrack;
    } else if (entry.duckByTrack !== undefined && entry.duckByTrack !== null && entry.duckByTrack !== '') {
      return { error: 'duckByTrack must be a track id/alias (e.g. "A1") or null' };
    }
    if (entry.duckDb !== undefined && entry.duckDb !== null) {
      const db = finiteNum(entry.duckDb);
      if (db === undefined) return { error: 'duckDb must be a finite number in -60..0' };
      addDucking.duckDb = clampNum(db, -60, 0);
    }
    if (entry.duckAttackMs !== undefined && entry.duckAttackMs !== null) {
      const a = finiteNum(entry.duckAttackMs);
      if (a === undefined) return { error: 'duckAttackMs must be a finite number in 10..2000' };
      addDucking.duckAttackMs = Math.round(clampNum(a, 10, 2000));
    }
    if (entry.duckReleaseMs !== undefined && entry.duckReleaseMs !== null) {
      const r = finiteNum(entry.duckReleaseMs);
      if (r === undefined) return { error: 'duckReleaseMs must be a finite number in 20..4000' };
      addDucking.duckReleaseMs = Math.round(clampNum(r, 20, 4000));
    }
  }
  if (sourceWindow) {
    return {
      ok: true,
      kind: type,
      plan: 'addMedia',
      assetId: asset.id,
      track,
  ...(trackResolution.strictTrack ? { strictTrack: true } : {}),
      ...sourceWindow,
      ...(props ? { props } : {}),
      ...(addTransform ? { transform: addTransform } : {}),
      ...(addPosterizeFps !== undefined ? { posterizeFps: addPosterizeFps } : {}),
      ...(addMask ? { mask: addMask } : {}),
      ...(addDucking ?? {}),
      ...(startFrame !== undefined ? { startFrame: Math.max(0, Math.round(startFrame)) } : {}),
    };
  }
  return {
    ok: true,
    kind: type,
    plan: 'addMedia',
    assetId: asset.id,
    track,
    ...(trackResolution.strictTrack ? { strictTrack: true } : {}),
    ...(props ? { props } : {}),
    ...(addTransform ? { transform: addTransform } : {}),
    ...(addPosterizeFps !== undefined ? { posterizeFps: addPosterizeFps } : {}),
    ...(addMask ? { mask: addMask } : {}),
    ...(addDucking ?? {}),
    ...(startFrame !== undefined ? { startFrame: Math.max(0, Math.round(startFrame)) } : {}),
    ...(durationInFrames !== undefined && durationInFrames > 0 ? { durationInFrames: Math.round(durationInFrames) } : {}),
  };
}
