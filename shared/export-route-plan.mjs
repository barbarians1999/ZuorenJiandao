/**
 * Shared pure H.264 hybrid/route capability planner used identically by:
 * - Browser export preflight UI (`src/export/exportPreflight.ts`)
 * - Server export capability & preflight API (`remotion/render.mjs` -> `POST /export/capabilities`)
 * - Native FFmpeg segmented-hybrid executor (`remotion/overlay-hybrid.mjs`)
 *
 * Pure track-geometry planner: ZERO Node builtins, ZERO filesystem calls, ZERO React hooks.
 */
import {
  neutralPictureProps,
  pictureAnimationTiming,
  pictureAnimationWindows,
  pictureOnlyProps,
} from './picture-animation-timing.mjs';
import {
  compileAudioSchedule,
  hasPotentialClipAudio,
  isVisualOverlayItemVisible,
  resolveAudioCrossfadePlans,
  resolveTrackRouting,
  trackKindForSchedule,
} from './timeline-media-schedule.mjs';

export const OVERLAY_KINDS = new Set(['text', 'solid', 'image', 'svg', 'gif', 'motion-graphic']);
export const SUPPORTED_HYBRID_TRANSITIONS = new Set(['cross-dissolve', 'dip-to-black']);
export const BASE_FILTER_KEYS = new Set(['brightness', 'contrast', 'saturate', 'blur']);
export const STATIC_OVERLAY_EFFECT_IDS = new Set([
  'builtin:fx-halftone-print',
  'builtin:fx-archival-vignette',
  'builtin:fx-ink-roughen',
]);
export const POST_SEQUENCE_EFFECT_IDS = new Set([
  'builtin:fx-film-grain',
  'builtin:fx-archival-vignette',
]);
export function hasTimeVaryingEffects(effects) {
  return Array.isArray(effects) && effects.some((fx) => fx && !STATIC_OVERLAY_EFFECT_IDS.has(fx.assetId));
}
export const LOCAL_GAUSSIAN_BLUR_ASSET_ID = 'builtin:fx-local-gaussian-blur';
export const LOCAL_MOSAIC_ASSET_ID = 'builtin:fx-local-mosaic';
export const PIXELATE_ASSET_ID = 'builtin:fx-pixelate';
export const RECT_MASK_ASSET_ID = 'builtin:fx-rect-mask';
export const CIRCLE_MASK_ASSET_ID = 'builtin:fx-circle-mask';
export const CUBE_LUT_ASSETS = {
  'builtin:slog3-s709': 'luts/Sony_Slog3_s709.cube',
  'builtin:canon-log3-709': 'luts/CinemaGamut_CanonLog3-to-Canon709_33_Ver.1.0.cube',
};
export const CLIP_EFFECT_KEYS = new Set(['id', 'assetId', 'overrides', 'mosaicTrack']);
export const LOCAL_GAUSSIAN_BLUR_OVERRIDE_KEYS = new Set(['center_x', 'center_y', 'width_ratio', 'height_ratio', 'strength', 'feather']);
export const LOCAL_MOSAIC_OVERRIDE_KEYS = new Set(['center_x', 'center_y', 'width_ratio', 'height_ratio', 'block_size', 'feather']);
export const PIXELATE_OVERRIDE_KEYS = new Set(['blockSize']);
export const RECT_MASK_OVERRIDE_KEYS = new Set(['center_x', 'center_y', 'width', 'height', 'corner_radius', 'feather', 'invert']);
export const CIRCLE_MASK_OVERRIDE_KEYS = new Set(['center_x', 'center_y', 'radius', 'feather', 'invert']);
export const LUT_OVERRIDE_KEYS = new Set(['intensity']);
const VALID_ZOOM_KEYS = new Set([
  'magnification',
  'focalPointX',
  'focalPointY',
  'shape',
  'easeInFrames',
  'easeOutFrames',
  'reframeCurve',
  'envelope',
  'label',
]);
const VALID_ZOOM_SHAPES = new Set([
  'punch',
  'hold',
  'slow-push',
  'instant',
  'zoom-out',
  'ease-in',
  'bounce',
  'snap',
  'pulse',
  'whip-in',
]);
const REFRAME_CURVE_KEYS = new Set(['version', 'keyframes']);
const REFRAME_KF_KEYS = new Set(['frame', 'magnification', 'focalPointX', 'focalPointY']);

export function mergeFrameRanges(ranges, minVal = 0, maxVal = Infinity) {
  const valid = [];
  for (const [rawA, rawB] of ranges ?? []) {
    const a = Math.max(minVal, Math.floor(rawA));
    const b = Math.min(maxVal, Math.ceil(rawB));
    if (b > a) valid.push([a, b]);
  }
  if (!valid.length) return [];
  valid.sort((l, r) => l[0] - r[0] || l[1] - r[1]);
  const out = [valid[0]];
  for (let i = 1; i < valid.length; i += 1) {
    const cur = valid[i];
    const last = out[out.length - 1];
    if (cur[0] <= last[1]) last[1] = Math.max(last[1], cur[1]);
    else out.push(cur);
  }
  return out;
}

export function subtractFrameRanges(ranges, exclusions) {
  if (!ranges?.length) return [];
  if (!exclusions?.length) return ranges.map(([a, b]) => [a, b]);
  let current = ranges.map(([a, b]) => [a, b]);
  for (const [exA, exB] of exclusions) {
    if (exB <= exA) continue;
    const next = [];
    for (const [a, b] of current) {
      if (exB <= a || exA >= b) {
        next.push([a, b]);
      } else {
        if (exA > a) next.push([a, exA]);
        if (exB < b) next.push([exB, b]);
      }
    }
    current = next;
    if (!current.length) break;
  }
  return current;
}

function intersectFrameRanges(rangesA, rangesB) {
  const out = [];
  for (const [a0, a1] of rangesA) {
    for (const [b0, b1] of rangesB) {
      const s = Math.max(a0, b0);
      const e = Math.min(a1, b1);
      if (e > s) out.push([s, e]);
    }
  }
  return mergeFrameRanges(out);
}

function isOpaqueCssColor(color) {
  if (typeof color !== 'string') return true;
  const c = color.trim().toLowerCase();
  if (!c) return true;
  if (c === 'transparent') return false;
  if (/^#[\da-f]{8}$/.test(c)) return c.slice(7) === 'ff';
  if (/^#[\da-f]{4}$/.test(c)) return c[4] === 'f';
  const rgba = /^rgba\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)\s*\)$/.exec(c);
  if (rgba) return Number(rgba[1]) >= 0.999;
  const hsla = /^hsla\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\s*\)$/.exec(c);
  if (hsla) return Number(hsla[1]) >= 0.999;
  return true;
}

export function resolveClipZoom(zoom) {
  if (!hasOwnKeys(zoom)) return null;
  if (typeof zoom !== 'object' || Array.isArray(zoom)) return null;
  for (const k of Object.keys(zoom)) {
    if (zoom[k] !== undefined && !VALID_ZOOM_KEYS.has(k)) return null;
  }
  const shape = zoom.shape ?? 'hold';
  if (typeof shape !== 'string' || !VALID_ZOOM_SHAPES.has(shape)) return null;
  const magnification = zoom.magnification === undefined ? 1.5 : Number(zoom.magnification);
  const focalPointX = zoom.focalPointX === undefined ? 0.5 : Number(zoom.focalPointX);
  const focalPointY = zoom.focalPointY === undefined ? 0.5 : Number(zoom.focalPointY);
  if (!Number.isFinite(magnification) || magnification < 0.05 || magnification > 16) return null;
  if (!Number.isFinite(focalPointX) || !Number.isFinite(focalPointY)) return null;
  if (zoom.easeInFrames !== undefined && (!Number.isFinite(Number(zoom.easeInFrames)) || Number(zoom.easeInFrames) < 0)) {
    return null;
  }
  if (zoom.easeOutFrames !== undefined && (!Number.isFinite(Number(zoom.easeOutFrames)) || Number(zoom.easeOutFrames) < 0)) {
    return null;
  }
  let cleanEnvelope;
  if (zoom.envelope !== undefined) {
    if (!Array.isArray(zoom.envelope) || zoom.envelope.length < 2 || zoom.envelope.length > 64) return null;
    cleanEnvelope = [];
    for (const v of zoom.envelope) {
      if (typeof v !== 'number' || !Number.isFinite(v)) return null;
      cleanEnvelope.push(v);
    }
  }
  let cleanReframe;
  if (zoom.reframeCurve !== undefined) {
    const rc = zoom.reframeCurve;
    if (!rc || typeof rc !== 'object' || Array.isArray(rc)) return null;
    for (const k of Object.keys(rc)) {
      if (rc[k] !== undefined && !REFRAME_CURVE_KEYS.has(k)) return null;
    }
    if (!Array.isArray(rc.keyframes) || rc.keyframes.length === 0 || rc.keyframes.length > 16) return null;
    const pts = [];
    for (const kf of rc.keyframes) {
      if (!kf || typeof kf !== 'object' || Array.isArray(kf)) return null;
      for (const k of Object.keys(kf)) {
        if (kf[k] !== undefined && !REFRAME_KF_KEYS.has(k)) return null;
      }
      if (![kf.frame, kf.magnification, kf.focalPointX, kf.focalPointY].every((v) => typeof v === 'number' && Number.isFinite(v))) {
        return null;
      }
      pts.push({
        frame: Number(kf.frame),
        magnification: clamp(Number(kf.magnification), 0.05, 16),
        focalPointX: Number(kf.focalPointX),
        focalPointY: Number(kf.focalPointY),
      });
    }
    pts.sort((a, b) => a.frame - b.frame);
    cleanReframe = { version: 1, keyframes: pts };
  }
  return {
    magnification,
    focalPointX,
    focalPointY,
    shape,
    ...(zoom.easeInFrames !== undefined ? { easeInFrames: Number(zoom.easeInFrames) } : {}),
    ...(zoom.easeOutFrames !== undefined ? { easeOutFrames: Number(zoom.easeOutFrames) } : {}),
    ...(cleanEnvelope ? { envelope: cleanEnvelope } : {}),
    ...(cleanReframe ? { reframeCurve: cleanReframe } : {}),
  };
}

export function resolveZoomEaseFrames(z, dur) {
  const shape = z.shape ?? 'hold';
  let easeIn;
  let easeOut;
  switch (shape) {
    case 'instant': easeIn = 0; easeOut = 0; break;
    case 'slow-push': easeIn = dur; easeOut = 0; break;
    case 'punch': easeIn = Math.round(dur * 0.2) || 8; easeOut = 0; break;
    case 'snap': easeIn = Math.round(dur * 0.1) || 4; easeOut = 0; break;
    case 'whip-in': easeIn = Math.round(dur * 0.18) || 6; easeOut = 0; break;
    case 'pulse': easeIn = Math.round(dur * 0.45) || 12; easeOut = Math.round(dur * 0.35) || 10; break;
    case 'zoom-out': easeIn = Math.round(dur * 0.35) || 10; easeOut = 0; break;
    case 'ease-in': easeIn = Math.round(dur * 0.55) || 12; easeOut = 0; break;
    case 'bounce': easeIn = Math.round(dur * 0.4) || 12; easeOut = Math.round(dur * 0.15) || 4; break;
    default: easeIn = 8; easeOut = 8;
  }
  if (z.easeInFrames !== undefined) easeIn = z.easeInFrames;
  if (z.easeOutFrames !== undefined) easeOut = z.easeOutFrames;
  return { easeIn: clamp(easeIn, 0, dur), easeOut: clamp(easeOut, 0, dur) };
}

function shapeZoomCurve(shape, t) {
  const c = clamp(t, 0, 1);
  if (shape === 'punch' || shape === 'snap') return 1 - Math.pow(1 - c, 3);
  if (shape === 'hold') return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
  if (shape === 'ease-in') return c * c * c;
  if (shape === 'whip-in') return 1 - Math.pow(1 - c, 5);
  if (shape === 'pulse') return clamp(Math.sin(c * Math.PI) * (1.15 - 0.15 * c), 0, 1);
  if (shape === 'bounce') {
    const s = 1.70158 * 1.2;
    const x = c - 1;
    return 1 + x * x * ((s + 1) * x + s);
  }
  return c;
}

export function sampleClipZoomAt(z, f, dur) {
  let focalX = z.focalPointX ?? 0.5;
  let focalY = z.focalPointY ?? 0.5;
  if (z.reframeCurve?.keyframes?.length) {
    const ks = z.reframeCurve.keyframes;
    if (f <= ks[0].frame) return { magnification: ks[0].magnification, focalX: ks[0].focalPointX, focalY: ks[0].focalPointY };
    const last = ks[ks.length - 1];
    if (f >= last.frame) return { magnification: last.magnification, focalX: last.focalPointX, focalY: last.focalPointY };
    for (let i = 0; i < ks.length - 1; i += 1) {
      const a = ks[i];
      const b = ks[i + 1];
      if (f >= a.frame && f <= b.frame) {
        const t = b.frame === a.frame ? 0 : (f - a.frame) / (b.frame - a.frame);
        return {
          magnification: a.magnification + (b.magnification - a.magnification) * t,
          focalX: a.focalPointX + (b.focalPointX - a.focalPointX) * t,
          focalY: a.focalPointY + (b.focalPointY - a.focalPointY) * t,
        };
      }
    }
  }
  const mag = z.magnification ?? 1.5;
  if (z.envelope && z.envelope.length >= 2) {
    const x = clamp(dur > 1 ? f / (dur - 1) : 1, 0, 1) * (z.envelope.length - 1);
    const i = Math.min(z.envelope.length - 2, Math.floor(x));
    const env = Math.max(0, z.envelope[i] + (z.envelope[i + 1] - z.envelope[i]) * (x - i));
    return { magnification: Math.max(0.05, 1 + (mag - 1) * env), focalX, focalY };
  }
  const shape = z.shape ?? 'hold';
  const { easeIn, easeOut } = resolveZoomEaseFrames(z, dur);
  let env;
  if (easeIn > 0 && f < easeIn) env = shapeZoomCurve(shape, f / easeIn);
  else if (easeOut > 0 && f > dur - easeOut) env = shapeZoomCurve(shape, (dur - f) / easeOut);
  else env = 1;
  env = clamp(env, 0, 1);
  if (shape === 'zoom-out') return { magnification: mag + (1 - mag) * env, focalX, focalY };
  return { magnification: 1 + (mag - 1) * env, focalX, focalY };
}

/** Collect parent/virtual-camera controllers overlapping `item` (matches src/editor/virtualCamera.ts). */
export function collectActiveCameraControllers(state, item) {
  if (!state || !item) return [];
  const items = Array.isArray(state.items) ? state.items : [];
  const tracks = state.tracks ?? {};
  const byId = new Map(items.map((entry) => [entry.id, entry]));
  const visited = new Set([item.id]);
  const chainInnerFirst = [];
  const itemEnd = item.startFrame + item.durationInFrames;

  const isCtrlActiveOverlapping = (ctrl) => (
    ctrl
    && ctrl.pictureDisabled !== true
    && !tracks[ctrl.track]?.hidden
    && ctrl.startFrame < itemEnd
    && ctrl.startFrame + ctrl.durationInFrames > item.startFrame
  );

  let current = item;
  for (let hop = 0; hop < 4; hop += 1) {
    const pid = typeof current?.transform?.parentId === 'string' ? current.transform.parentId.trim() : '';
    if (!pid || visited.has(pid)) break;
    visited.add(pid);
    const parent = byId.get(pid);
    if (!parent) break;
    if (isCtrlActiveOverlapping(parent)) chainInnerFirst.push(parent);
    current = parent;
  }

  const ordered = chainInnerFirst.reverse();
  if (item.props?.cameraRig === true) return ordered;

  const order = timelineTrackIds(state);
  const rootItem = ordered[0] ?? item;
  const rootIdx = order.indexOf(rootItem.track);
  if (rootIdx > 0) {
    const broadcast = items
      .filter((cand) => (
        cand
        && cand.kind === 'solid'
        && cand.props?.cameraRig === true
        && cand.props?.cameraScope === 'all-below'
        && !visited.has(cand.id)
        && isCtrlActiveOverlapping(cand)
      ))
      .map((cam) => ({ cam, idx: order.indexOf(cam.track) }))
      .filter((e) => e.idx >= 0 && e.idx < rootIdx)
      .sort((a, b) => a.idx - b.idx)
      .map((e) => e.cam);
    return [...broadcast, ...ordered];
  }
  return ordered;
}

function resolveFullCanvasOpaqueIntervals(item, tracks, transitionItemIds, width, height, rangeStart, rangeEnd) {
  if (!item || item.kind !== 'solid') return [];
  if (tracks[item.track]?.hidden || item.pictureDisabled === true) return [];
  if (!integer(item.startFrame) || !integer(item.durationInFrames, 1)) return [];
  if (item.props?.cameraRig === true) return [];
  if (item.props?.shapeKind && item.props.shapeKind !== 'none') return [];
  if (item.props?.layerShadowEnabled === true || item.props?.layerOutlineEnabled === true) return [];
  if (item.props?.paperPreset === 'none' || !item.props?.paperPreset) {
    if (!isOpaqueCssColor(item.props?.color ?? '#1a1a1a')) return [];
  }
  if ((item.props?.entrance && item.props.entrance !== 'none') || (item.props?.exit && item.props.exit !== 'none')) {
    return [];
  }
  if (pictureAnimationWindows(item).length > 0) return [];
  if (hasNonVolumeKeyframes(item.keyframes, { allowOpacity: true })) return [];
  if (hasOwnKeys(item.mask) || hasOwnKeys(item.zoom)) return [];
  if ((item.effects ?? []).some((fx) => fx && fx.assetId !== 'builtin:fx-halftone-print' && fx.assetId !== 'builtin:fx-archival-vignette')) {
    return [];
  }
  if (transitionItemIds.has(item.id)) return [];
  if ((item.filters?.blur ?? 0) > 0) return [];

  const t = item.transform;
  if (t && typeof t === 'object') {
    if (
      (t.x ?? 0) !== 0
      || (t.y ?? 0) !== 0
      || (t.rotation ?? 0) % 360 !== 0
      || (t.borderRadius ?? 0) !== 0
      || (t.scaleX ?? t.scale ?? 1) < 1
      || (t.scaleY ?? t.scale ?? 1) < 1
      || (t.opacity ?? 1) < 0.999
      || (t.blendMode && t.blendMode !== 'normal')
      || Math.abs(Number(t.rotateX ?? 0)) > 1e-4
      || Math.abs(Number(t.rotateY ?? 0)) > 1e-4
      || Math.abs(Number(t.skewX ?? 0)) > 1e-4
      || Math.abs(Number(t.skewY ?? 0)) > 1e-4
      || t.parentId
      || resolveFlexCrop(t.crop, width, height)
    ) {
      return [];
    }
  }

  const itemStart = item.startFrame;
  const itemEnd = itemStart + item.durationInFrames;
  const s = Math.max(rangeStart, itemStart);
  const e = Math.min(rangeEnd, itemEnd);
  if (e <= s) return [];

  const exclusions = [];
  const fi = Math.max(0, Math.ceil(Number(item.fadeInFrames ?? 0)));
  const fo = Math.max(0, Math.ceil(Number(item.fadeOutFrames ?? 0)));
  if (fi > 0) exclusions.push([itemStart, itemStart + fi]);
  if (fo > 0) exclusions.push([itemEnd - fo, itemEnd]);

  const opKfs = item.keyframes?.opacity;
  if (Array.isArray(opKfs) && opKfs.length > 0) {
    const sorted = [...opKfs]
      .filter((k) => k && Number.isFinite(k.frame) && Number.isFinite(k.value))
      .sort((a, b) => a.frame - b.frame);
    if (!sorted.length) return [];
    if (sorted[0].value < 0.999) exclusions.push([itemStart, itemStart + Math.max(1, Math.ceil(sorted[0].frame))]);
    for (let k = 0; k + 1 < sorted.length; k += 1) {
      if (sorted[k].value < 0.999 || sorted[k + 1].value < 0.999) {
        exclusions.push([itemStart + Math.floor(sorted[k].frame), itemStart + Math.ceil(sorted[k + 1].frame) + 1]);
      }
    }
    const tail = sorted[sorted.length - 1];
    if (tail.value < 0.999) exclusions.push([itemStart + Math.floor(tail.frame), itemEnd]);
  }
  return subtractFrameRanges([[s, e]], mergeFrameRanges(exclusions, s, e));
}

export const CLIP_MASK_KEYS = new Set(['type', 'x', 'y', 'width', 'height', 'feather']);
export const TRACK_ORDER_DEFAULT = ['V2', 'V1', 'A1', 'A2'];
export const MAX_SIMULTANEOUS_VIDEO_LAYERS = 4;
export const COMPAT_MIN_FAST_GAP_FRAMES = 15;

const integer = (value, min = 0) => Number.isInteger(value) && value >= min;
const finiteNonNegative = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const hasOwnKeys = (value) => value != null && typeof value === 'object' && Object.keys(value).some((k) => value[k] !== undefined);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const refusal = (reason, extra = undefined) => ({
  eligible: false,
  reason,
  renderRoute: null,
  ...(extra ?? {}),
});

export function trackKind(state, id) {
  return trackKindForSchedule(state, id);
}

export function timelineTrackIds(state) {
  const ids = Array.isArray(state.trackOrder) ? [...state.trackOrder] : [...TRACK_ORDER_DEFAULT];
  for (const id of Object.keys(state.tracks ?? {})) if (!ids.includes(id)) ids.push(id);
  for (const item of state.items ?? []) if (!ids.includes(item.track)) ids.push(item.track);
  return ids;
}

export function defaultVideoTrackId(state) {
  const ids = timelineTrackIds(state);
  const explicitMain = state.interaction?.mainTrackId;
  const resolvedMain = explicitMain && ids.includes(explicitMain) && trackKind(state, explicitMain) === 'video'
    ? explicitMain
    : ids.toReversed().find((candidate) => trackKind(state, candidate) === 'video') ?? null;
  const isTextOrEffect = (id) => {
    if (trackKind(state, id) !== 'video') return false;
    if (resolvedMain && id === resolvedMain) return false;
    const role = state.tracks?.[id]?.visualRole;
    if (role === 'text' || role === 'effect') return true;
    const onTrack = (state.items ?? []).filter((it) => it.track === id);
    return onTrack.length > 0 && onTrack.every((it) => it.kind === 'text');
  };
  const pictureIds = ids.filter((id) => trackKind(state, id) === 'video' && !isTextOrEffect(id));
  const candidates = ids.filter((id) => trackKind(state, id) === 'video');
  const v1 = candidates.find((id) => {
    const idx = candidates.indexOf(id);
    return `V${candidates.length - idx}` === 'V1' || id === 'V1';
  });
  if (v1 && !isTextOrEffect(v1)) return v1;
  return pictureIds.at(-1) ?? null;
}

const BG_FILL_STOPS = [
  { strength: 0, blurRatio: 0, minBlurPx: 0, maxBlurPx: 0, brightness: 1, saturate: 1 },
  { strength: 25, blurRatio: 0.02, minBlurPx: 14, maxBlurPx: 40, brightness: 0.82, saturate: 0.96 },
  { strength: 50, blurRatio: 0.035, minBlurPx: 24, maxBlurPx: 64, brightness: 0.72, saturate: 0.9 },
  { strength: 75, blurRatio: 0.05, minBlurPx: 34, maxBlurPx: 84, brightness: 0.68, saturate: 0.88 },
  { strength: 100, blurRatio: 0.065, minBlurPx: 44, maxBlurPx: 108, brightness: 0.64, saturate: 0.84 },
];

export function resolveBackgroundFillAppearance(item, width, height) {
  const rawStrength = item?.backgroundFillStrength;
  const strength = typeof rawStrength === 'number' && Number.isInteger(rawStrength) && rawStrength >= 0 && rawStrength <= 100
    ? rawStrength
    : 50;
  const foundIdx = BG_FILL_STOPS.findIndex((s) => strength <= s.strength);
  const upperIdx = foundIdx < 0 ? BG_FILL_STOPS.length - 1 : foundIdx;
  const upper = BG_FILL_STOPS[upperIdx];
  let def = upper;
  if (upperIdx > 0) {
    const lower = BG_FILL_STOPS[upperIdx - 1];
    const p = (strength - lower.strength) / (upper.strength - lower.strength);
    const lerp = (a, b) => a + (b - a) * p;
    def = {
      blurRatio: lerp(lower.blurRatio, upper.blurRatio),
      minBlurPx: lerp(lower.minBlurPx, upper.minBlurPx),
      maxBlurPx: lerp(lower.maxBlurPx, upper.maxBlurPx),
      brightness: lerp(lower.brightness, upper.brightness),
      saturate: lerp(lower.saturate, upper.saturate),
    };
  }
  const shortSide = Math.max(1, Math.min(width, height));
  const blurPx = Math.max(def.minBlurPx, Math.min(def.maxBlurPx, Math.round(shortSide * def.blurRatio)));
  return {
    blurPx,
    brightness: def.brightness,
    saturate: def.saturate,
    overscanScale: 1 + (blurPx * 4) / shortSide,
  };
}

export function hasNonVolumeKeyframes(keyframes, { allowOpacity = false } = {}) {
  if (!keyframes || typeof keyframes !== 'object') return false;
  return Object.entries(keyframes).some(([prop, frames]) => {
    if (prop === 'volume') return false;
    if (allowOpacity && prop === 'opacity') return false;
    return Array.isArray(frames) && frames.length > 0;
  });
}

/**
 * Recognize opacity keyframes that express a clean optional fade-in -> flat plateau -> optional fade-out
 * envelope, returning equivalent native FFmpeg fade windows and plateau opacity without per-frame React render.
 */
export function resolveOpacityKeyframeFade(keyframes, durationInFrames) {
  const raw = keyframes?.opacity;
  if (!Array.isArray(raw) || raw.length === 0) {
    return { handled: true, fadeIn: null, fadeOut: null, plateauOpacity: null };
  }
  const dur = Number(durationInFrames);
  if (!Number.isFinite(dur) || dur < 1) return { handled: false };
  const pts = [];
  for (const kf of raw) {
    if (!kf || !Number.isFinite(kf.frame) || !Number.isFinite(kf.value)) return { handled: false };
    const val = Number(kf.value);
    if (val < -1e-6 || val > 1 + 1e-6) return { handled: false };
    pts.push({ frame: Number(kf.frame), value: clamp(val, 0, 1) });
  }
  pts.sort((a, b) => a.frame - b.frame);
  if (pts.length === 1) {
    return { handled: true, fadeIn: null, fadeOut: null, plateauOpacity: pts[0].value };
  }

  let idx = 0;
  let fadeIn = null;
  let plateau = pts[0].value;
  if (pts[0].frame <= 1 && pts[0].value <= 0.02) {
    let inIdx = -1;
    for (let k = 1; k < pts.length; k++) {
      if (pts[k].value + 1e-4 < pts[k - 1].value) return { handled: false };
      if (pts[k].value > 0.02) {
        inIdx = k;
        break;
      }
    }
    if (inIdx < 1 || pts[inIdx].frame <= 0 || pts[inIdx].frame > dur + 1) {
      return { handled: false };
    }
    plateau = pts[inIdx].value;
    fadeIn = { from: 0, until: Math.min(dur, Math.round(pts[inIdx].frame)) };
    idx = inIdx;
  }

  while (idx + 1 < pts.length && Math.abs(pts[idx + 1].value - plateau) <= 1e-3) {
    idx += 1;
  }

  if (idx === pts.length - 1) {
    return { handled: true, fadeIn, fadeOut: null, plateauOpacity: plateau };
  }

  const outStart = Math.round(pts[idx].frame);
  if (outStart < (fadeIn ? fadeIn.until : 0) || outStart >= dur) {
    return { handled: false };
  }
  for (let k = idx + 1; k < pts.length; k++) {
    if (pts[k].value - 1e-4 > pts[k - 1].value) return { handled: false };
  }
  const tail = pts[pts.length - 1];
  if (tail.value > 0.02 || tail.frame < dur - 2 || tail.frame > dur + 2) {
    return { handled: false };
  }
  return {
    handled: true,
    fadeIn,
    fadeOut: { from: Math.max(0, outStart), until: dur },
    plateauOpacity: plateau,
  };
}

const MAX_VOLUME_KEYFRAMES = 4096;

export function resolveAudioVolumeKeyframes(keyframes) {
  const raw = keyframes?.volume;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  if (raw.length > MAX_VOLUME_KEYFRAMES) return { unsupported: true };
  const cleaned = [];
  for (const kf of raw) {
    if (!kf || !Number.isFinite(kf.frame) || !Number.isFinite(kf.value)) return { unsupported: true };
    if (kf.easing && kf.easing !== 'linear' && !isValidSpriteKeyframeEasing(kf.easing)) {
      return { unsupported: true };
    }
    cleaned.push({
      frame: Number(kf.frame),
      value: clamp(Number(kf.value), 0, 2),
      ...(kf.easing && kf.easing !== 'linear' ? { easing: kf.easing } : {}),
    });
  }
  cleaned.sort((a, b) => a.frame - b.frame);
  const linear = [];
  for (let i = 0; i < cleaned.length; i += 1) {
    const cur = cleaned[i];
    if (!cur.easing || i + 1 >= cleaned.length) {
      linear.push({ frame: cur.frame, value: cur.value });
      continue;
    }
    const next = cleaned[i + 1];
    const span = next.frame - cur.frame;
    if (span <= 1 || Math.abs(next.value - cur.value) < 1e-5) {
      linear.push({ frame: cur.frame, value: cur.value });
      continue;
    }
    const step = Math.max(3, Math.ceil(span / 24));
    for (let f = cur.frame; f < next.frame; f += step) {
      const val = clamp(evalKeyframeCurveAt([cur, next], cur.value, f), 0, 2);
      linear.push({ frame: f, value: val });
    }
    if (linear.length > MAX_VOLUME_KEYFRAMES) return { unsupported: true };
  }
  return linear.length > MAX_VOLUME_KEYFRAMES ? { unsupported: true } : linear;
}

export function hasAnyKeyframes(keyframes) {
  if (!keyframes || typeof keyframes !== 'object') return false;
  return Object.values(keyframes).some((frames) => Array.isArray(frames) && frames.length > 0);
}

export function resolveFlexCrop(crop, width, height) {
  if (!crop || typeof crop !== 'object') return null;
  const left = Math.max(0, Number(crop.left ?? 0));
  const top = Math.max(0, Number(crop.top ?? 0));
  const right = Math.max(0, Number(crop.right ?? 0));
  const bottom = Math.max(0, Number(crop.bottom ?? 0));
  if (left <= 0 && top <= 0 && right <= 0 && bottom <= 0) return null;
  const px = (fraction, axis) => (fraction <= 0 ? 0 : Math.min(axis, Math.max(1, Math.round(fraction * axis))));
  const lx = px(left, width);
  const ty = px(top, height);
  const rx = px(right, width);
  const by = px(bottom, height);
  return { x: lx, y: ty, width: Math.max(0, width - lx - rx), height: Math.max(0, height - ty - by) };
}

export function resolveStaticCompositionMosaic(item, width, height) {
  const m = item?.mosaic;
  if (!m || typeof m !== 'object' || (m.shape !== 'rectangle' && m.shape !== 'ellipse')) return null;
  const bounds = {
    centerX: [0, 1], centerY: [0, 1], width: [0.01, 1], height: [0.01, 1],
    strength: [1, 100], feather: [0, 100], opacity: [0, 1],
  };
  for (const [key, [min, max]] of Object.entries(bounds)) {
    const v = m[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) return null;
  }
  const fadeInFrames = Number(item.fadeInFrames ?? 0);
  const fadeOutFrames = Number(item.fadeOutFrames ?? 0);
  if (!Number.isFinite(fadeInFrames) || fadeInFrames < 0 || !Number.isFinite(fadeOutFrames) || fadeOutFrames < 0) {
    return null;
  }
  if (hasAnyKeyframes(item.keyframes) || hasOwnKeys(item.zoom) || (item.effects?.length ?? 0) > 0
    || item.backgroundFill || hasOwnKeys(item.mask) || item.filters) {
    return null;
  }
  if (!neutralPictureProps(item)) return null;
  let sx = 1;
  let sy = 1;
  let tx = 0;
  let ty = 0;
  let trOpacity = 1;
  if (item.transform && typeof item.transform === 'object') {
    const tr = item.transform;
    sx = Number(tr.scaleX ?? tr.scale ?? 1);
    sy = Number(tr.scaleY ?? tr.scale ?? 1);
    tx = Number(tr.x ?? 0);
    ty = Number(tr.y ?? 0);
    trOpacity = Number(tr.opacity ?? 1);
    if (Number(tr.rotation ?? 0) !== 0 || Number(tr.borderRadius ?? 0) !== 0
      || Number(tr.rotateX ?? 0) !== 0 || Number(tr.rotateY ?? 0) !== 0
      || Number(tr.skewX ?? 0) !== 0 || Number(tr.skewY ?? 0) !== 0
      || !Number.isFinite(sx) || !Number.isFinite(sy) || sx <= 0 || sy <= 0
      || !Number.isFinite(tx) || !Number.isFinite(ty)
      || !Number.isFinite(trOpacity) || trOpacity < 0 || trOpacity > 1
      || resolveFlexCrop(tr.crop, width, height)) {
      return null;
    }
    if (m.feather > 0 && Math.abs(sx - sy) > 1e-4) return null;
  }
  const effCx = width / 2 + (tx * width) / 100 + (m.centerX - 0.5) * width * sx;
  const effCy = height / 2 + (ty * height) / 100 + (m.centerY - 0.5) * height * sy;
  const rawW = m.width * width * sx;
  const rawH = m.height * height * sy;
  const rawX = effCx - rawW / 2;
  const rawY = effCy - rawH / 2;
  const x0 = Math.max(0, Math.round(rawX));
  const y0 = Math.max(0, Math.round(rawY));
  const x1 = Math.min(width, Math.round(rawX + rawW));
  const y1 = Math.min(height, Math.round(rawY + rawH));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 2 || h < 2) return null;
  const sigma = Math.max(1, Math.round(clamp(m.strength, 1, 100) * 0.24));
  const effFeather = m.feather > 0 ? m.feather * sx : 0;
  const effOpacity = m.opacity * trOpacity;
  return {
    kind: 'mosaic',
    shape: m.shape,
    x0,
    y0,
    w,
    h,
    localCx: effCx - x0,
    localCy: effCy - y0,
    halfW: rawW / 2,
    halfH: rawH / 2,
    sigma,
    feather: effFeather,
    opacity: effOpacity,
    fadeInFrames: Math.round(fadeInFrames),
    fadeOutFrames: Math.round(fadeOutFrames),
    startFrame: item.startFrame,
    endFrame: item.startFrame + item.durationInFrames,
    track: item.track,
  };
}

export function resolveBaseTransform(transform, canvasW, canvasH) {
  if (!transform || typeof transform !== 'object') return null;
  if (transform.blendMode && transform.blendMode !== 'normal') {
    return { unsupported: 'blend-mode' };
  }
  if (
    Math.abs(Number(transform.rotateX ?? 0)) > 1e-4
    || Math.abs(Number(transform.rotateY ?? 0)) > 1e-4
    || Math.abs(Number(transform.skewX ?? 0)) > 1e-4
    || Math.abs(Number(transform.skewY ?? 0)) > 1e-4
  ) {
    return { unsupported: 'transform-3d' };
  }
  const rotation = Number(transform.rotation ?? 0);
  const borderRadius = Math.max(0, Number(transform.borderRadius ?? 0));
  const scaleX = Number(transform.scaleX ?? transform.scale ?? 1);
  const scaleY = Number(transform.scaleY ?? transform.scale ?? 1);
  const x = Number(transform.x ?? 0);
  const y = Number(transform.y ?? 0);
  const opacity = clamp(Number(transform.opacity ?? 1), 0, 1);
  const crop = resolveFlexCrop(transform.crop, canvasW, canvasH);
  if (![rotation, borderRadius, scaleX, scaleY, x, y, opacity].every(Number.isFinite) || scaleX <= 0 || scaleY <= 0) {
    return { unsupported: 'transform-invalid' };
  }
  return { scaleX, scaleY, x, y, rotation, borderRadius, opacity, crop };
}

export function resolveBaseFilters(filters) {
  if (!filters || typeof filters !== 'object') return null;
  for (const key of Object.keys(filters)) {
    if (filters[key] !== undefined && !BASE_FILTER_KEYS.has(key)) return { unsupported: `filter:${key}` };
  }
  const brightness = Number(filters.brightness ?? 1);
  const contrast = Number(filters.contrast ?? 1);
  const saturate = Number(filters.saturate ?? 1);
  const blur = Number(filters.blur ?? 0);
  if (![brightness, contrast, saturate, blur].every(Number.isFinite) || brightness < 0 || contrast < 0 || saturate < 0 || blur < 0) {
    return { unsupported: 'filter-invalid' };
  }
  if (brightness === 1 && contrast === 1 && saturate === 1 && blur === 0) return null;
  return { brightness, contrast, saturate, blur };
}

export function resolveBaseClipEffects(effects) {
  if (!effects || (Array.isArray(effects) && effects.length === 0)) return [];
  if (!Array.isArray(effects)) return { unsupported: true };
  const resolved = [];
  for (const effect of effects) {
    if (!effect || typeof effect !== 'object') return { unsupported: true };
    for (const key of Object.keys(effect)) {
      if (effect[key] !== undefined && !CLIP_EFFECT_KEYS.has(key)) return { unsupported: true };
    }
    if (effect.mosaicTrack) return { unsupported: true };
    const o = effect.overrides ?? {};
    if (typeof o !== 'object' || Array.isArray(o)) return { unsupported: true };
    if (effect.assetId === LOCAL_GAUSSIAN_BLUR_ASSET_ID) {
      for (const key of Object.keys(o)) {
        if (o[key] !== undefined && !LOCAL_GAUSSIAN_BLUR_OVERRIDE_KEYS.has(key)) return { unsupported: true };
      }
      const centerX = Number(o.center_x ?? 0.5);
      const centerY = Number(o.center_y ?? 0.5);
      const widthRatio = Number(o.width_ratio ?? 0.35);
      const heightRatio = Number(o.height_ratio ?? 0.35);
      const strength = Number(o.strength ?? 70);
      const feather = Number(o.feather ?? 0);
      if (![centerX, centerY, widthRatio, heightRatio, strength, feather].every(Number.isFinite)
        || centerX < 0 || centerX > 1 || centerY < 0 || centerY > 1
        || widthRatio < 0.01 || widthRatio > 1 || heightRatio < 0.01 || heightRatio > 1
        || strength < 1 || strength > 100 || feather < 0 || feather > 100) {
        return { unsupported: true };
      }
      const sigma = Math.max(1, Math.round(clamp(strength, 1, 100) * 0.24));
      resolved.push({ kind: 'blur', centerX, centerY, widthRatio, heightRatio, sigma, feather });
    } else if (effect.assetId === LOCAL_MOSAIC_ASSET_ID) {
      for (const key of Object.keys(o)) {
        if (o[key] !== undefined && !LOCAL_MOSAIC_OVERRIDE_KEYS.has(key)) return { unsupported: true };
      }
      const centerX = Number(o.center_x ?? 0.5);
      const centerY = Number(o.center_y ?? 0.3);
      const widthRatio = Number(o.width_ratio ?? 0.2);
      const heightRatio = Number(o.height_ratio ?? 0.2);
      const blockSize = Number(o.block_size ?? 20);
      const feather = Number(o.feather ?? 4);
      if (![centerX, centerY, widthRatio, heightRatio, blockSize, feather].every(Number.isFinite)
        || centerX < 0 || centerX > 1 || centerY < 0 || centerY > 1
        || widthRatio < 0.01 || widthRatio > 1 || heightRatio < 0.01 || heightRatio > 1
        || blockSize < 1 || blockSize > 200 || feather < 0 || feather > 100) {
        return { unsupported: true };
      }
      resolved.push({ kind: 'local-mosaic', centerX, centerY, widthRatio, heightRatio, blockSize, feather });
    } else if (effect.assetId === PIXELATE_ASSET_ID) {
      for (const key of Object.keys(o)) {
        if (o[key] !== undefined && !PIXELATE_OVERRIDE_KEYS.has(key)) return { unsupported: true };
      }
      const blockSize = Number(o.blockSize ?? 12);
      if (!Number.isFinite(blockSize) || blockSize < 1 || blockSize > 200) {
        return { unsupported: true };
      }
      resolved.push({ kind: 'pixelate', blockSize });
    } else if (effect.assetId === RECT_MASK_ASSET_ID) {
      for (const key of Object.keys(o)) {
        if (o[key] !== undefined && !RECT_MASK_OVERRIDE_KEYS.has(key)) return { unsupported: true };
      }
      const centerX = Number(o.center_x ?? 0.5);
      const centerY = Number(o.center_y ?? 0.5);
      const widthRatio = Number(o.width ?? 0.5);
      const heightRatio = Number(o.height ?? 0.5);
      const cornerRadius = Number(o.corner_radius ?? 0);
      const feather = Number(o.feather ?? 2);
      const invert = Number(o.invert ?? 0);
      if (![centerX, centerY, widthRatio, heightRatio, cornerRadius, feather, invert].every(Number.isFinite)
        || centerX < 0 || centerX > 1 || centerY < 0 || centerY > 1
        || widthRatio < 0 || widthRatio > 1 || heightRatio < 0 || heightRatio > 1
        || cornerRadius < 0 || cornerRadius > 1000 || feather < 0 || feather > 200) {
        return { unsupported: true };
      }
      resolved.push({
        kind: 'shape-mask',
        shape: 'rectangle',
        centerX,
        centerY,
        widthRatio,
        heightRatio,
        cornerRadius,
        feather,
        invert: invert > 0.5,
      });
    } else if (effect.assetId === CIRCLE_MASK_ASSET_ID) {
      for (const key of Object.keys(o)) {
        if (o[key] !== undefined && !CIRCLE_MASK_OVERRIDE_KEYS.has(key)) return { unsupported: true };
      }
      const centerX = Number(o.center_x ?? 0.5);
      const centerY = Number(o.center_y ?? 0.5);
      const radius = Number(o.radius ?? 0.3);
      const feather = Number(o.feather ?? 2);
      const invert = Number(o.invert ?? 0);
      if (![centerX, centerY, radius, feather, invert].every(Number.isFinite)
        || centerX < 0 || centerX > 1 || centerY < 0 || centerY > 1
        || radius < 0 || radius > 1 || feather < 0 || feather > 200) {
        return { unsupported: true };
      }
      resolved.push({
        kind: 'shape-mask',
        shape: 'circle',
        centerX,
        centerY,
        radius,
        feather,
        invert: invert > 0.5,
      });
    } else if (CUBE_LUT_ASSETS[effect.assetId]) {
      for (const key of Object.keys(o)) {
        if (o[key] !== undefined && !LUT_OVERRIDE_KEYS.has(key)) return { unsupported: true };
      }
      const intensity = Number(o.intensity ?? 1);
      if (!Number.isFinite(intensity) || intensity < 0 || intensity > 1) return { unsupported: true };
      resolved.push({
        kind: 'lut3d',
        assetId: effect.assetId,
        cubeRelPath: CUBE_LUT_ASSETS[effect.assetId],
        intensity,
      });
    } else if (POST_SEQUENCE_EFFECT_IDS.has(effect.assetId)) {
      const postSpec = resolveAtmosphericPostEffect(effect);
      if (!postSpec) return { unsupported: true };
      resolved.push(postSpec);
    } else {
      return { unsupported: true };
    }
  }
  return resolved;
}

export function resolveBaseClipMask(mask, width, height) {
  if (!mask || !hasOwnKeys(mask)) return null;
  if (typeof mask !== 'object' || Array.isArray(mask)) return { unsupported: true };
  for (const key of Object.keys(mask)) {
    if (mask[key] !== undefined && !CLIP_MASK_KEYS.has(key)) return { unsupported: true };
  }
  if (mask.type !== 'rectangle' && mask.type !== 'ellipse') return { unsupported: true };
  const rawX = Number(mask.x);
  const rawY = Number(mask.y);
  const rawW = Number(mask.width);
  const rawH = Number(mask.height);
  const rawFeather = Number(mask.feather ?? 0);
  if (![rawX, rawY, rawW, rawH, rawFeather].every(Number.isFinite)) return { unsupported: true };
  const x = clamp(rawX, 0, 0.999);
  const y = clamp(rawY, 0, 0.999);
  const w = clamp(rawW, 0.001, 1 - x);
  const h = clamp(rawH, 0.001, 1 - y);
  const featherNorm = clamp(rawFeather, 0, 0.5);
  if (mask.type === 'rectangle' && x === 0 && y === 0 && w === 1 && h === 1 && featherNorm === 0) {
    return null;
  }
  return {
    shape: mask.type,
    rw: width,
    rh: height,
    localCx: (x + w / 2) * width,
    localCy: (y + h / 2) * height,
    halfW: (w * width) / 2,
    halfH: (h * height) / 2,
    feather: featherNorm * Math.min(width, height),
  };
}

const hasActiveVideoStyling = (props) => {
  if (!props || typeof props !== 'object') return false;
  return Number(props.bottomFade) > 0
    || Number(props.singleSideFade) > 0
    || Number(props.edgeFade) > 0
    || props.dropShadow === true
    || props.archivalCard === true
    || props.layerShadowEnabled === true
    || props.layerOutlineEnabled === true;
};

export function resolveAtmosphericPostEffect(effect) {
  if (!effect || typeof effect !== 'object' || effect.mosaicTrack) return null;
  const o = effect.overrides ?? {};
  if (typeof o !== 'object' || Array.isArray(o)) return null;
  const numVal = (raw, fallback, min, max) => {
    if (raw === undefined) return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? clamp(n, min, max) : NaN;
  };
  if (effect.assetId === 'builtin:fx-film-grain') {
    const amount = numVal(o.amount, 0.16, 0, 0.6);
    const size = numVal(o.size, 1.2, 0.5, 4);
    const flicker = numVal(o.flicker, 0.06, 0, 0.3);
    const warmth = numVal(o.warmth, 0.08, 0, 0.5);
    if (![amount, size, flicker, warmth].every(Number.isFinite)) return null;
    return { kind: 'film-grain', assetId: effect.assetId, amount, size, flicker, warmth };
  }
  if (effect.assetId === 'builtin:fx-archival-vignette') {
    const amount = numVal(o.amount, 0.52, 0, 1);
    const softness = numVal(o.softness, 0.55, 0.1, 1);
    const roundness = numVal(o.roundness, 1.15, 0.5, 2);
    if (![amount, softness, roundness].every(Number.isFinite)) return null;
    let tintColor = [0.18, 0.1, 0.05];
    if (o.tintColor !== undefined) {
      if (!Array.isArray(o.tintColor) || o.tintColor.length < 3) return null;
      const rgb = o.tintColor.slice(0, 3).map((v) => Number(v));
      if (!rgb.every(Number.isFinite)) return null;
      tintColor = rgb.map((v) => clamp(v, 0, 1));
    }
    return { kind: 'archival-vignette', assetId: effect.assetId, amount, softness, roundness, tintColor };
  }
  return null;
}

const VIDEO_SHADOW_PROP_KEYS = new Set([
  'dropShadow',
  'dropShadowBlur',
  'dropShadowOpacity',
  'dropShadowOffsetY',
  'archivalCard',
  'archivalTilt',
  'archivalBw',
  'archivalBorder',
]);
const IMAGE_STYLING_PROP_KEYS = new Set([
  'bottomFade',
  'singleSideFade',
  'fadeSide',
  'edgeFade',
  'dropShadow',
  'dropShadowBlur',
  'dropShadowOpacity',
  'dropShadowOffsetY',
  'archivalCard',
  'archivalTilt',
  'archivalBw',
  'archivalBorder',
]);

function stripKeysFromProps(props, excludedKeys) {
  if (!props || typeof props !== 'object') return props;
  let hasKey = false;
  for (const k of excludedKeys) {
    if (k in props) {
      hasKey = true;
      break;
    }
  }
  if (!hasKey) return props;
  const copy = {};
  for (const [k, v] of Object.entries(props)) {
    if (!excludedKeys.has(k)) copy[k] = v;
  }
  return copy;
}

function stripHandledVideoShadowProps(props) {
  return stripKeysFromProps(props, VIDEO_SHADOW_PROP_KEYS);
}

function stripHandledImageProps(props) {
  return stripKeysFromProps(props, IMAGE_STYLING_PROP_KEYS);
}

export function resolveVideoDropShadow(props, transform, clipMask, kfInfo) {
  if (!props || typeof props !== 'object') return { shadow: null, archivalCard: null };
  if (
    Number(props.bottomFade) > 0
    || Number(props.singleSideFade) > 0
    || Number(props.edgeFade) > 0
    || props.layerShadowEnabled === true
    || props.layerOutlineEnabled === true
  ) {
    return { unsupported: true };
  }
  let archivalCard = null;
  if (props.archivalCard === true) {
    if (clipMask || transform?.crop || (transform?.borderRadius ?? 0) > 0) {
      return { unsupported: true };
    }
    const sx = transform?.scaleX ?? 1;
    const sy = transform?.scaleY ?? 1;
    if (Math.abs(sx - sy) > 1e-4 || (kfInfo?.cleanKfs?.scaleX?.length ?? 0) > 0 || (kfInfo?.cleanKfs?.scaleY?.length ?? 0) > 0) {
      return { unsupported: true };
    }
    const rawTilt = props.archivalTilt !== undefined ? Number(props.archivalTilt) : -2.5;
    const rawBw = props.archivalBw !== undefined ? Number(props.archivalBw) : 100;
    if (!Number.isFinite(rawTilt) || !Number.isFinite(rawBw)) {
      return { unsupported: true };
    }
    const border = props.archivalBorder === 'dark-line' || props.archivalBorder === 'none' || props.archivalBorder === 'thin-paper'
      ? props.archivalBorder
      : 'thin-paper';
    archivalCard = {
      tilt: clamp(rawTilt, -12, 12),
      bw: clamp(rawBw, 0, 100),
      border,
    };
  }
  if (props.dropShadow !== true) return { shadow: null, archivalCard };
  const rawOpacity = props.dropShadowOpacity !== undefined && Number.isFinite(Number(props.dropShadowOpacity))
    ? clamp(Number(props.dropShadowOpacity), 0, 100)
    : 45;
  // Matches imageStyling.ts `(dropShadowOpacity / 100).toFixed(2)`: <= 0.5 rounds to "0.00".
  if (rawOpacity <= 0.5) return { shadow: null, archivalCard };
  if (clipMask) {
    return { unsupported: true };
  }
  const blur = props.dropShadowBlur !== undefined && Number.isFinite(Number(props.dropShadowBlur))
    ? clamp(Number(props.dropShadowBlur), 0, 80)
    : 26;
  const offsetY = props.dropShadowOffsetY !== undefined && Number.isFinite(Number(props.dropShadowOffsetY))
    ? clamp(Number(props.dropShadowOffsetY), -40, 60)
    : 12;
  return {
    shadow: {
      blur,
      offsetY,
      opacity: clamp(rawOpacity / 100, 0, 1),
    },
    archivalCard,
  };
}

export function resolveBaseVisualFade(item, stripProps = stripHandledVideoShadowProps) {
  const clipFadeIn = Number(item.fadeInFrames ?? 0);
  const clipFadeOut = Number(item.fadeOutFrames ?? 0);
  if (!Number.isFinite(clipFadeIn) || clipFadeIn < 0 || !Number.isFinite(clipFadeOut) || clipFadeOut < 0) {
    return { unsupported: 'video-visual-fade' };
  }
  const opFade = resolveOpacityKeyframeFade(item.keyframes, item.durationInFrames);
  if (!opFade.handled) {
    return { unsupported: 'video-visual-fade' };
  }
  const dur = item.durationInFrames;
  let picIn = null;
  let picOut = null;
  if (item.kind !== 'text') {
    const picProps = stripProps(item.props);
    const picItem = picProps === item.props ? item : { ...item, props: picProps };
    const hasPicAnim = item.kind === 'solid'
      ? pictureAnimationWindows(item).length > 0
      : !neutralPictureProps(picItem);
    if (item.kind !== 'solid' && hasPicAnim && !pictureOnlyProps(picProps)) {
      return { unsupported: 'video-clip-effects' };
    }
    const ent = picProps?.visualEntrance ?? 'none';
    const ex = picProps?.visualExit ?? 'none';
    if ((ent !== 'none' && ent !== 'fade') || (ex !== 'none' && ex !== 'fade')) {
      return { unsupported: 'video-clip-effects' };
    }
    const timing = hasPicAnim ? pictureAnimationTiming(item) : { entrance: null, exit: null };
    picIn = timing.entrance && timing.entrance.until > 0 && timing.entrance.from < dur
      ? { from: timing.entrance.from, until: timing.entrance.until }
      : null;
    picOut = timing.exit && timing.exit.until > 0 && timing.exit.from < dur
      ? { from: timing.exit.from, until: timing.exit.until }
      : null;
  }
  if ((clipFadeIn > 0 && picIn) || (clipFadeOut > 0 && picOut)) {
    return { unsupported: 'video-visual-fade' };
  }
  const explicitIn = picIn ?? (clipFadeIn > 0 ? { from: 0, until: Math.min(dur, Math.round(clipFadeIn)) } : null);
  const explicitOut = picOut ?? (clipFadeOut > 0 ? { from: Math.max(0, dur - Math.round(clipFadeOut)), until: dur } : null);
  if ((explicitIn && opFade.fadeIn) || (explicitOut && opFade.fadeOut)) {
    return { unsupported: 'video-visual-fade' };
  }
  const fadeIn = explicitIn ?? opFade.fadeIn;
  const fadeOut = explicitOut ?? opFade.fadeOut;
  const plateauOpacity = opFade.plateauOpacity;
  return (fadeIn || fadeOut || plateauOpacity !== null)
    ? {
      ...(fadeIn ? { fadeIn } : {}),
      ...(fadeOut ? { fadeOut } : {}),
      ...(plateauOpacity !== null ? { plateauOpacity } : {}),
    }
    : null;
}

const VALID_KEYFRAME_EASINGS = new Set([
  'linear', 'easeIn', 'easeOut', 'easeInOut', 'cubicOut', 'cubicIn', 'expoOut', 'quartInOut', 'springOut',
]);
const SPATIAL_SPRITE_KF_KEYS = new Set(['x', 'y', 'scale', 'scaleX', 'scaleY', 'rotation']);
const FILTER_KF_KEYS = new Set(['blur', 'brightness', 'contrast', 'saturate']);
const TEXT_ANCHOR_MARGIN_X = 96;
const TEXT_ANCHOR_MARGIN_Y = 96;
const SPRITE_MIN_ANIMATED_FRAMES = 15;
const SPRITE_STATIC_PLATEAU_MIN_FRAMES = 60;

function isValidSpriteKeyframeEasing(e) {
  if (e === undefined || VALID_KEYFRAME_EASINGS.has(e)) return true;
  return Array.isArray(e)
    && e.length === 4
    && e.every((n) => typeof n === 'number' && Number.isFinite(n))
    && e[0] >= 0 && e[0] <= 1 && e[2] >= 0 && e[2] <= 1;
}

function solveUnitBezierT(x, x1, x2) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bez = (c1, c2, t) => {
    const u = 1 - t;
    return 3 * u * u * t * c1 + 3 * u * t * t * c2 + t * t * t;
  };
  let lo = 0;
  let hi = 1;
  let t = x;
  for (let i = 0; i < 24; i += 1) {
    t = (lo + hi) / 2;
    if (bez(x1, x2, t) < x) lo = t;
    else hi = t;
  }
  return t;
}

export function evalKeyframeCurveAt(pts, fallback, frame) {
  if (!Array.isArray(pts) || pts.length === 0) return fallback;
  if (pts.length === 1 || frame <= pts[0].frame) return pts[0].value;
  const last = pts[pts.length - 1];
  if (frame >= last.frame) return last.value;
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[i + 1];
    if (frame >= a.frame && frame <= b.frame) {
      if (b.frame <= a.frame) return b.value;
      const p = clamp((frame - a.frame) / (b.frame - a.frame), 0, 1);
      const cp = !a.easing || a.easing === 'linear'
        ? null
        : Array.isArray(a.easing)
          ? a.easing
          : a.easing === 'easeIn' ? [0.42, 0, 1, 1]
          : a.easing === 'easeOut' ? [0, 0, 0.58, 1]
          : a.easing === 'easeInOut' ? [0.42, 0, 0.58, 1]
          : a.easing === 'cubicOut' ? [0.22, 1, 0.36, 1]
          : a.easing === 'cubicIn' ? [0.32, 0, 0.67, 0]
          : a.easing === 'expoOut' ? [0.16, 1, 0.3, 1]
          : a.easing === 'quartInOut' ? [0.76, 0, 0.24, 1]
          : a.easing === 'springOut' ? [0.34, 1.36, 0.64, 1]
          : null;
      if (!cp) return a.value + (b.value - a.value) * p;
      const t = solveUnitBezierT(p, cp[0], cp[2]);
      const u = 1 - t;
      const eased = 3 * u * u * t * cp[1] + 3 * u * t * t * cp[3] + t * t * t;
      return a.value + (b.value - a.value) * eased;
    }
  }
  return last.value;
}

function extractSpatialKeyframes(rawKf, baseTransform, dur, zoomSpec, { allowFilterKeyframes = false } = {}) {
  const cleanKfs = {};
  let hasSpatialMotion = false;
  let maxDimScale = Math.max(
    Math.abs(Number(baseTransform?.scaleX ?? baseTransform?.scale ?? 1)) || 0,
    Math.abs(Number(baseTransform?.scaleY ?? baseTransform?.scale ?? 1)) || 0,
  );
  const spatialAnimRanges = [];
  if (rawKf && typeof rawKf === 'object') {
    for (const [prop, list] of Object.entries(rawKf)) {
      if (!Array.isArray(list) || list.length === 0) continue;
      const isFilterKey = FILTER_KF_KEYS.has(prop);
      if (prop !== 'opacity' && prop !== 'volume' && !(allowFilterKeyframes && isFilterKey) && !SPATIAL_SPRITE_KF_KEYS.has(prop)) {
        return { unsupported: true };
      }
      if (prop === 'opacity' || prop === 'volume' || (allowFilterKeyframes && isFilterKey)) continue;
      if (list.length > 16) return { unsupported: true };
      const pts = [];
      for (const kf of list) {
        if (!kf || !Number.isFinite(kf.frame) || !Number.isFinite(kf.value) || !isValidSpriteKeyframeEasing(kf.easing)) {
          return { unsupported: true };
        }
        pts.push({
          frame: Number(kf.frame),
          value: Number(kf.value),
          ...(kf.easing && kf.easing !== 'linear' ? { easing: kf.easing } : {}),
        });
      }
      pts.sort((a, b) => a.frame - b.frame);
      cleanKfs[prop] = pts;
      for (let i = 0; i + 1 < pts.length; i += 1) {
        if (Math.abs(pts[i + 1].value - pts[i].value) > 1e-5) {
          hasSpatialMotion = true;
          spatialAnimRanges.push([Math.floor(pts[i].frame), Math.ceil(pts[i + 1].frame) + 1]);
        }
      }
      if (prop === 'scale' || prop === 'scaleX' || prop === 'scaleY') {
        const springMul = pts.some((p) => p.easing === 'springOut') ? 1.06 : 1;
        for (const p of pts) {
          maxDimScale = Math.max(maxDimScale, Math.abs(p.value) * springMul);
        }
      }
    }
  }
  if (zoomSpec) {
    if (zoomSpec.reframeCurve?.keyframes?.length) {
      const ks = zoomSpec.reframeCurve.keyframes;
      for (const k of ks) maxDimScale = Math.max(maxDimScale, k.magnification);
      for (let i = 0; i + 1 < ks.length; i += 1) {
        if (
          Math.abs(ks[i + 1].magnification - ks[i].magnification) > 1e-4
          || Math.abs(ks[i + 1].focalPointX - ks[i].focalPointX) > 1e-4
          || Math.abs(ks[i + 1].focalPointY - ks[i].focalPointY) > 1e-4
        ) {
          spatialAnimRanges.push([Math.floor(ks[i].frame), Math.ceil(ks[i + 1].frame) + 1]);
        }
      }
    } else if (zoomSpec.envelope && zoomSpec.envelope.length >= 2) {
      const envMax = Math.max(1, ...zoomSpec.envelope.map((v) => Math.max(0, 1 + ((zoomSpec.magnification ?? 1.5) - 1) * v)));
      maxDimScale = Math.max(maxDimScale, envMax);
      spatialAnimRanges.push([0, dur]);
    } else {
      const mag = Math.max(1, zoomSpec.magnification ?? 1.5);
      maxDimScale = Math.max(maxDimScale, mag);
      const { easeIn, easeOut } = resolveZoomEaseFrames(zoomSpec, dur);
      if (easeIn > 0) spatialAnimRanges.push([0, Math.min(dur, Math.ceil(easeIn) + 1)]);
      if (easeOut > 0) spatialAnimRanges.push([Math.max(0, Math.floor(dur - easeOut)), dur]);
    }
  }
  return {
    cleanKfs,
    hasSpatialMotion,
    maxDimScale,
    spatialAnimRanges: mergeFrameRanges(spatialAnimRanges, 0, dur),
  };
}

function clampFilterValue(prop, val) {
  return prop === 'blur' ? clamp(val, 0, 30) : clamp(val, 0, 2);
}

export function extractFilterKeyframes(rawKf, baseFilters, dur) {
  const cleanFilterKfs = {};
  let hasAny = false;
  let hasFilterMotion = false;
  if (rawKf && typeof rawKf === 'object') {
    for (const prop of FILTER_KF_KEYS) {
      const list = rawKf[prop];
      if (!Array.isArray(list) || list.length === 0) continue;
      if (list.length > 32) return { unsupported: true };
      const pts = [];
      for (const kf of list) {
        if (!kf || !Number.isFinite(kf.frame) || !Number.isFinite(kf.value) || !isValidSpriteKeyframeEasing(kf.easing)) {
          return { unsupported: true };
        }
        pts.push({
          frame: Number(kf.frame),
          value: clampFilterValue(prop, Number(kf.value)),
          ...(kf.easing && kf.easing !== 'linear' ? { easing: kf.easing } : {}),
        });
      }
      pts.sort((a, b) => a.frame - b.frame);
      cleanFilterKfs[prop] = pts;
      hasAny = true;
      for (let i = 0; i + 1 < pts.length; i += 1) {
        if (Math.abs(pts[i + 1].value - pts[i].value) > 1e-4) {
          hasFilterMotion = true;
        }
      }
    }
  }
  if (!hasAny) {
    return { hasFilterMotion: false, cleanFilterKfs: {}, constantFilters: baseFilters };
  }
  if (!hasFilterMotion) {
    const brightness = cleanFilterKfs.brightness ? cleanFilterKfs.brightness[0].value : (baseFilters?.brightness ?? 1);
    const contrast = cleanFilterKfs.contrast ? cleanFilterKfs.contrast[0].value : (baseFilters?.contrast ?? 1);
    const saturate = cleanFilterKfs.saturate ? cleanFilterKfs.saturate[0].value : (baseFilters?.saturate ?? 1);
    const blur = cleanFilterKfs.blur ? cleanFilterKfs.blur[0].value : (baseFilters?.blur ?? 0);
    const constantFilters = brightness === 1 && contrast === 1 && saturate === 1 && blur === 0
      ? null
      : { brightness, contrast, saturate, blur };
    return { hasFilterMotion: false, cleanFilterKfs: {}, constantFilters };
  }
  void dur;
  return { hasFilterMotion: true, cleanFilterKfs, constantFilters: baseFilters };
}

function resolveSimpleVideoCameraRig(state, item, transform, kfInfo, zoomSpec) {
  const ctrls = collectActiveCameraControllers(state, item);
  if (ctrls.length === 0) {
    return { handled: true, transform, kfInfo, hasCameraMotion: false };
  }
  if (ctrls.length > 1 || zoomSpec || kfInfo?.hasSpatialMotion) {
    return { handled: false };
  }
  const cam = ctrls[0];
  if (
    cam.startFrame > item.startFrame
    || cam.startFrame + cam.durationInFrames < item.startFrame + item.durationInFrames
  ) {
    return { handled: false };
  }
  if (
    cam.mask
    || cam.mosaic
    || hasOwnKeys(cam.zoom)
    || (cam.effects?.length ?? 0) > 0
    || Number(cam.fadeInFrames ?? 0) !== 0
    || Number(cam.fadeOutFrames ?? 0) !== 0
  ) {
    return { handled: false };
  }
  if (cam.keyframes && typeof cam.keyframes === 'object') {
    for (const [prop, list] of Object.entries(cam.keyframes)) {
      if (!Array.isArray(list) || list.length === 0) continue;
      if (prop !== 'volume' && !SPATIAL_SPRITE_KF_KEYS.has(prop)) {
        return { handled: false };
      }
    }
  }
  const camTf = resolveBaseTransform(cam.transform, state.width, state.height);
  if (camTf?.unsupported || camTf?.crop || (camTf?.borderRadius ?? 0) > 0 || (camTf?.opacity ?? 1) < 0.999) {
    return { handled: false };
  }
  const camKf = extractSpatialKeyframes(cam.keyframes, cam.transform, cam.durationInFrames, null);
  if (camKf?.unsupported) return { handled: false };

  const tx = transform?.x ?? 0;
  const ty = transform?.y ?? 0;
  const trot = transform?.rotation ?? 0;
  const tsx = transform?.scaleX ?? 1;
  const tsy = transform?.scaleY ?? 1;
  if (Math.abs(trot % 360) > 1e-4) return { handled: false };

  const camHasRotOrScaleMotion = Boolean(
    camKf.cleanKfs.rotation?.length
    || camKf.cleanKfs.scale?.length
    || camKf.cleanKfs.scaleX?.length
    || camKf.cleanKfs.scaleY?.length
    || Math.abs((camTf?.rotation ?? 0) % 360) > 1e-4,
  );
  if ((Math.abs(tx) > 1e-4 || Math.abs(ty) > 1e-4) && camHasRotOrScaleMotion) {
    return { handled: false };
  }

  const parallax = clamp(Number(item.transform?.parallax ?? 1), 0, 3);
  if (parallax === 0) {
    return { handled: true, transform, kfInfo, hasCameraMotion: false };
  }

  const camOffset = cam.startFrame - item.startFrame;
  const mapPts = (pts, mapVal) => pts.map((pt) => ({
    ...pt,
    frame: pt.frame + camOffset,
    value: mapVal(pt.value),
  }));

  const cx = (camTf?.x ?? 0) * parallax;
  const cy = (camTf?.y ?? 0) * parallax;
  const crot = (camTf?.rotation ?? 0) * parallax;
  const csx = Math.max(0.05, 1 + ((camTf?.scaleX ?? 1) - 1) * parallax);
  const csy = Math.max(0.05, 1 + ((camTf?.scaleY ?? 1) - 1) * parallax);

  const mergedTransform = {
    scaleX: tsx * csx,
    scaleY: tsy * csy,
    x: cx + csx * tx,
    y: cy + csy * ty,
    rotation: crot,
    borderRadius: transform?.borderRadius ?? 0,
    opacity: transform?.opacity ?? 1,
    crop: transform?.crop ?? null,
  };

  const mergedKfs = {};
  if (camKf.cleanKfs.x?.length) {
    mergedKfs.x = mapPts(camKf.cleanKfs.x, (v) => v * parallax + csx * tx);
  }
  if (camKf.cleanKfs.y?.length) {
    mergedKfs.y = mapPts(camKf.cleanKfs.y, (v) => v * parallax + csy * ty);
  }
  if (camKf.cleanKfs.rotation?.length) {
    mergedKfs.rotation = mapPts(camKf.cleanKfs.rotation, (v) => v * parallax);
  }
  const hasCamScaleX = Boolean(camKf.cleanKfs.scaleX?.length);
  const hasCamScaleY = Boolean(camKf.cleanKfs.scaleY?.length);
  const hasCamScale = Boolean(camKf.cleanKfs.scale?.length);
  if (hasCamScale && !hasCamScaleX && !hasCamScaleY && Math.abs(tsx - tsy) <= 1e-4) {
    mergedKfs.scale = mapPts(camKf.cleanKfs.scale, (v) => Math.max(0.05, 1 + (v - 1) * parallax) * tsx);
  } else {
    const srcX = hasCamScaleX ? camKf.cleanKfs.scaleX : hasCamScale ? camKf.cleanKfs.scale : null;
    const srcY = hasCamScaleY ? camKf.cleanKfs.scaleY : hasCamScale ? camKf.cleanKfs.scale : null;
    if (srcX) mergedKfs.scaleX = mapPts(srcX, (v) => Math.max(0.05, 1 + (v - 1) * parallax) * tsx);
    if (srcY) mergedKfs.scaleY = mapPts(srcY, (v) => Math.max(0.05, 1 + (v - 1) * parallax) * tsy);
  }

  return {
    handled: true,
    transform: mergedTransform,
    kfInfo: {
      cleanKfs: mergedKfs,
      hasSpatialMotion: camKf.hasSpatialMotion,
      maxDimScale: Math.max(kfInfo?.maxDimScale ?? 1, camKf.maxDimScale ?? 1),
      spatialAnimRanges: camKf.spatialAnimRanges ?? [],
    },
    hasCameraMotion: camKf.hasSpatialMotion,
  };
}

function resolveTextAnchorOriginRatio(item, width, height) {
  if (item.kind !== 'text') return { originXRatio: 0.5, originYRatio: 0.5 };
  const dw = item.width > 0 ? item.width : 1920;
  const dh = item.height > 0 ? item.height : 1080;
  const anchor = item.props?.anchor ?? 'center';
  const designOrigin = anchor === 'top-left'
    ? { x: TEXT_ANCHOR_MARGIN_X, y: TEXT_ANCHOR_MARGIN_Y }
    : anchor === 'middle-left'
      ? { x: TEXT_ANCHOR_MARGIN_X, y: dh / 2 }
      : { x: dw / 2, y: dh / 2 };
  if (width > 0 && height > 0) {
    const s = Math.min(width / dw, height / dh);
    return {
      originXRatio: (width / 2 + (designOrigin.x - dw / 2) * s) / width,
      originYRatio: (height / 2 + (designOrigin.y - dh / 2) * s) / height,
    };
  }
  return { originXRatio: designOrigin.x / dw, originYRatio: designOrigin.y / dh };
}

function resolveSpriteEligibility(item, width, height) {
  if (!item) return null;
  if (item.kind !== 'image' && item.kind !== 'svg' && item.kind !== 'solid' && item.kind !== 'text') return null;
  if ((item.kind === 'image' || item.kind === 'svg') && (typeof item.src !== 'string' || !item.src)) return null;
  if (!integer(item.startFrame, 0) || !integer(item.durationInFrames, 1)) return null;
  if (hasTimeVaryingEffects(item.effects) || hasOwnKeys(item.mask) || item.backgroundFill) return null;
  if (Number(item.posterizeFps ?? 0) > 0) return null;
  if (item.transform?.blendMode && item.transform.blendMode !== 'normal') return null;
  if (item.transform?.parentId) return null;
  if (
    Math.abs(Number(item.transform?.rotateX ?? 0)) > 1e-4
    || Math.abs(Number(item.transform?.rotateY ?? 0)) > 1e-4
    || Math.abs(Number(item.transform?.skewX ?? 0)) > 1e-4
    || Math.abs(Number(item.transform?.skewY ?? 0)) > 1e-4
  ) return null;
  if (item.props?.layerShadowEnabled === true || item.props?.layerOutlineEnabled === true || item.props?.cameraRig === true) return null;
  const filters = resolveBaseFilters(item.filters);
  if (filters?.unsupported) return null;

  if (item.kind === 'text') {
    const isLowerThird = item.props?.textStylePreset === 'lower-third';
    const ent = item.props?.entrance ?? (isLowerThird ? 'slide-left' : 'none');
    const ex = item.props?.exit ?? (isLowerThird ? 'fade' : 'none');
    if (ent !== 'none' || ex !== 'none') return null;
    if (item.props?.strikeAnimated === true || item.props?.textStylePreset === 'refute-strike') return null;
    if (item.props?.highlightAnimated === true || item.props?.textStylePreset === 'highlighter-mark') return null;
    if (item.props?.underlineMode === 'per-line-baseline') return null;
  } else if (item.kind === 'solid' && Number(item.props?.drawDurationSec ?? 0) > 0) {
    return null;
  }

  const crop = resolveFlexCrop(item.transform?.crop, width, height);
  const hasZoomKeys = hasOwnKeys(item.zoom);
  const zoomSpec = hasZoomKeys ? resolveClipZoom(item.zoom) : null;
  if (hasZoomKeys && !zoomSpec) return null;
  const borderRadius = Math.max(0, Number(item.transform?.borderRadius ?? 0));
  if (zoomSpec && (crop || borderRadius > 0)) return null;

  const kfInfo = extractSpatialKeyframes(item.keyframes, item.transform, item.durationInFrames, zoomSpec);
  if (kfInfo.unsupported) return null;

  const stripFn = (item.kind === 'image' || item.kind === 'svg') ? stripHandledImageProps : stripHandledVideoShadowProps;
  const rawFade = resolveBaseVisualFade(item, stripFn);
  if (rawFade?.unsupported) return null;
  const baseOpacity = item.keyframes?.opacity?.length
    ? clamp(Number(rawFade?.plateauOpacity ?? 1), 0, 1)
    : clamp(Number(item.transform?.opacity ?? 1), 0, 1);
  if (baseOpacity <= 0) return null;
  const visualFade = rawFade && (rawFade.fadeIn || rawFade.fadeOut)
    ? { ...(rawFade.fadeIn ? { fadeIn: rawFade.fadeIn } : {}), ...(rawFade.fadeOut ? { fadeOut: rawFade.fadeOut } : {}) }
    : null;

  const moving = [...kfInfo.spatialAnimRanges];
  if (visualFade?.fadeIn) moving.push([visualFade.fadeIn.from, visualFade.fadeIn.until]);
  if (visualFade?.fadeOut) moving.push([visualFade.fadeOut.from, visualFade.fadeOut.until]);
  const mergedMoving = mergeFrameRanges(moving, 0, item.durationInFrames);
  const totalAnimatedFrames = mergedMoving.reduce((acc, [a, b]) => acc + (b - a), 0);
  if (totalAnimatedFrames < SPRITE_MIN_ANIMATED_FRAMES) return null;

  const isPureAlphaSprite = !kfInfo.hasSpatialMotion && !zoomSpec;
  const refScale = isPureAlphaSprite
    ? 1
    : clamp(Math.min(0.88, kfInfo.maxDimScale > 0 ? kfInfo.maxDimScale : 1), 0.25, 0.88);
  const { originXRatio, originYRatio } = resolveTextAnchorOriginRatio(item, width, height);
  const baseTransform = {
    x: Number(item.transform?.x ?? 0),
    y: Number(item.transform?.y ?? 0),
    scale: Number(item.transform?.scale ?? 1),
    ...(item.transform?.scaleX !== undefined ? { scaleX: Number(item.transform.scaleX) } : {}),
    ...(item.transform?.scaleY !== undefined ? { scaleY: Number(item.transform.scaleY) } : {}),
    rotation: Number(item.transform?.rotation ?? 0),
    borderRadius,
  };
  const spriteItem = {
    ...item,
    zoom: undefined,
    fadeInFrames: 0,
    fadeOutFrames: 0,
    keyframes: undefined,
    props: item.props
      ? {
        ...item.props,
        ...(item.kind === 'image' || item.kind === 'svg'
          ? { visualEntrance: 'none', visualExit: 'none' }
          : { entrance: 'none', exit: 'none' }),
      }
      : item.props,
    transform: isPureAlphaSprite
      ? {
        ...baseTransform,
        opacity: 1,
        ...(item.transform?.crop ? { crop: item.transform.crop } : {}),
      }
      : {
        x: 0,
        y: 0,
        rotation: 0,
        scale: refScale,
        scaleX: refScale,
        scaleY: refScale,
        opacity: 1,
        ...(borderRadius > 0 ? { borderRadius } : {}),
        ...(item.transform?.crop ? { crop: item.transform.crop } : {}),
      },
  };

  return {
    item,
    dur: item.durationInFrames,
    isPureAlphaSprite,
    refScale,
    originXRatio,
    originYRatio,
    baseOpacity,
    visualFade,
    baseTransform,
    cleanKfs: kfInfo.cleanKfs,
    zoomSpec,
    mergedMoving,
    totalAnimatedFrames,
    spriteItem,
  };
}

export function resolveAnimatedOverlaySprite(item, width, height) {
  const info = resolveSpriteEligibility(item, width, height);
  if (!info) return null;
  return {
    kind: 'overlay-sprite',
    id: item.id,
    spriteKey: item.id,
    name: item.name,
    track: item.track,
    startFrame: item.startFrame,
    endFrame: item.startFrame + item.durationInFrames,
    durationInFrames: item.durationInFrames,
    sourceDurationInFrames: item.durationInFrames,
    clipFrameOffset: 0,
    animatedFrames: info.totalAnimatedFrames,
    isPureAlphaSprite: info.isPureAlphaSprite,
    refScale: info.refScale,
    originXRatio: info.originXRatio,
    originYRatio: info.originYRatio,
    baseOpacity: info.baseOpacity,
    visualFade: info.visualFade,
    transform: info.baseTransform,
    keyframes: info.cleanKfs,
    ...(info.zoomSpec ? { zoom: info.zoomSpec } : {}),
    spriteItem: info.spriteItem,
  };
}

export function resolveAnimatedImageSprite(item, width, height) {
  return resolveAnimatedOverlaySprite(item, width, height);
}

function splitAnimatedOverlaySprite(item, width, height, transitionItemIds) {
  const info = resolveSpriteEligibility(item, width, height);
  if (!info) return null;
  const full = resolveAnimatedOverlaySprite(item, width, height);
  if (transitionItemIds.has(item.id)) {
    return { sprites: [full], staticHolds: [], totalAnimatedFrames: info.totalAnimatedFrames };
  }

  const dur = info.dur;
  const gaps = subtractFrameRanges([[0, dur]], info.mergedMoving);
  const longHolds = gaps.filter(([a, b]) => b - a >= SPRITE_STATIC_PLATEAU_MIN_FRAMES);
  if (!longHolds.length) {
    return { sprites: [full], staticHolds: [], totalAnimatedFrames: info.totalAnimatedFrames };
  }

  const ox = info.originXRatio * width;
  const oy = info.originYRatio * height;
  const staticHolds = [];
  for (let hi = 0; hi < longHolds.length; hi += 1) {
    const [hA, hB] = longHolds[hi];
    const mid = Math.floor((hA + hB) / 2);
    const kfs = info.cleanKfs;
    const baseTr = info.baseTransform;
    let x = evalKeyframeCurveAt(kfs.x, baseTr.x, mid);
    let y = evalKeyframeCurveAt(kfs.y, baseTr.y, mid);
    let sx = evalKeyframeCurveAt(kfs.scaleX ?? kfs.scale, baseTr.scaleX ?? baseTr.scale, mid);
    let sy = evalKeyframeCurveAt(kfs.scaleY ?? kfs.scale, baseTr.scaleY ?? baseTr.scale, mid);
    const rot = evalKeyframeCurveAt(kfs.rotation, baseTr.rotation, mid);
    if (info.zoomSpec) {
      const z = sampleClipZoomAt(info.zoomSpec, mid, dur);
      const rad = (rot * Math.PI) / 180;
      const fx = z.focalX * width;
      const fy = z.focalY * height;
      const shiftX = (1 - z.magnification) * (sx * Math.cos(rad) * (fx - ox) - sy * Math.sin(rad) * (fy - oy));
      const shiftY = (1 - z.magnification) * (sx * Math.sin(rad) * (fx - ox) + sy * Math.cos(rad) * (fy - oy));
      x += width > 0 ? (shiftX / width) * 100 : 0;
      y += height > 0 ? (shiftY / height) * 100 : 0;
      sx *= z.magnification;
      sy *= z.magnification;
    }
    staticHolds.push({
      ...item,
      id: `${item.id}::hold${hi}`,
      startFrame: item.startFrame + hA,
      durationInFrames: hB - hA,
      zoom: undefined,
      keyframes: undefined,
      fadeInFrames: 0,
      fadeOutFrames: 0,
      props: item.props
        ? {
          ...item.props,
          ...(item.kind === 'image' || item.kind === 'svg'
            ? { visualEntrance: 'none', visualExit: 'none' }
            : { entrance: 'none', exit: 'none' }),
        }
        : item.props,
      transform: {
        x,
        y,
        rotation: rot,
        scale: (sx + sy) / 2,
        scaleX: sx,
        scaleY: sy,
        opacity: info.baseOpacity,
        ...(baseTr.borderRadius > 0 ? { borderRadius: baseTr.borderRadius } : {}),
        ...(item.transform?.crop ? { crop: item.transform.crop } : {}),
      },
    });
  }

  const animSpans = subtractFrameRanges([[0, dur]], longHolds);
  const sprites = [];
  for (let ai = 0; ai < animSpans.length; ai += 1) {
    const [cA, cB] = animSpans[ai];
    const segAnimFrames = intersectFrameRanges([[cA, cB]], info.mergedMoving)
      .reduce((acc, [a, b]) => acc + (b - a), 0);
    sprites.push({
      kind: 'overlay-sprite',
      id: ai === 0 && cA === 0 ? item.id : `${item.id}::sp${ai}`,
      spriteKey: item.id,
      name: item.name,
      track: item.track,
      startFrame: item.startFrame + cA,
      endFrame: item.startFrame + cB,
      durationInFrames: cB - cA,
      sourceDurationInFrames: dur,
      clipFrameOffset: cA,
      animatedFrames: segAnimFrames,
      isPureAlphaSprite: info.isPureAlphaSprite,
      refScale: info.refScale,
      originXRatio: info.originXRatio,
      originYRatio: info.originYRatio,
      baseOpacity: info.baseOpacity,
      visualFade: info.visualFade,
      transform: info.baseTransform,
      keyframes: info.cleanKfs,
      ...(info.zoomSpec ? { zoom: info.zoomSpec } : {}),
      spriteItem: info.spriteItem,
    });
  }
  return { sprites, staticHolds, totalAnimatedFrames: info.totalAnimatedFrames };
}

function isOverlayItemAnimated(it) {
  if (!it || typeof it !== 'object') return false;
  if (it.kind === 'motion-graphic' || it.kind === 'gif') return true;
  if (Number(it.fadeInFrames ?? 0) > 0 || Number(it.fadeOutFrames ?? 0) > 0) return true;
  if (hasOwnKeys(it.zoom) || hasTimeVaryingEffects(it.effects)) return true;
  if (it.kind === 'text') {
    const isLowerThird = it.props?.textStylePreset === 'lower-third';
    const ent = it.props?.entrance ?? (isLowerThird ? 'slide-left' : 'none');
    const ex = it.props?.exit ?? (isLowerThird ? 'fade' : 'none');
    if (
      ent !== 'none'
      || ex !== 'none'
      || it.props?.strikeAnimated === true
      || it.props?.textStylePreset === 'refute-strike'
      || it.props?.highlightAnimated === true
      || it.props?.textStylePreset === 'highlighter-mark'
      || it.props?.underlineMode === 'per-line-baseline'
    ) {
      return true;
    }
  } else if (it.kind === 'solid' && Number(it.props?.drawDurationSec ?? 0) > 0) {
    return true;
  } else if (pictureAnimationWindows(it).length > 0) {
    return true;
  }
  if (it.keyframes && typeof it.keyframes === 'object') {
    for (const kfList of Object.values(it.keyframes)) {
      if (!Array.isArray(kfList) || kfList.length < 2) continue;
      let lo;
      let hi;
      for (const k of kfList) {
        if (Number.isFinite(k?.value)) {
          if (lo === undefined || k.value < lo) lo = k.value;
          if (hi === undefined || k.value > hi) hi = k.value;
        }
      }
      if (lo !== undefined && hi !== undefined && hi - lo > 1e-5) return true;
    }
  }
  return false;
}

function isNeutralSequenceWrapper(seq, parentState) {
  if (!seq || seq.kind !== 'sequence') return false;
  const rate = Number(seq.playbackRate ?? 1);
  if (!Number.isFinite(rate) || rate !== 1) return false;
  if (seq.mask || seq.mosaic || hasOwnKeys(seq.zoom)) return false;
  if (Number(seq.posterizeFps ?? 0) > 0) return false;
  if (seq.transform?.parentId || collectActiveCameraControllers(parentState, seq).length > 0) return false;
  if ((seq.effects?.length ?? 0) > 0) {
    if (!seq.effects.every((fx) => resolveAtmosphericPostEffect(fx) !== null)) return false;
    const order = timelineTrackIds(parentState);
    const seqTrackIdx = order.indexOf(seq.track);
    const seqStart = seq.startFrame;
    const seqEnd = seqStart + seq.durationInFrames;
    const parentTracks = parentState.tracks ?? {};
    const hasOverlappingParentAbove = (parentState.items ?? []).some((other) => {
      if (!other || other === seq || other.pictureDisabled === true || parentTracks[other.track]?.hidden) return false;
      const k = trackKind(parentState, other.track);
      if (k === 'audio' || k === 'caption' || other.kind === 'audio') return false;
      if (other.props?.cameraRig === true) return false;
      const oIdx = order.indexOf(other.track);
      if (oIdx < 0 || seqTrackIdx < 0 || oIdx >= seqTrackIdx) return false;
      return other.startFrame < seqEnd && other.startFrame + other.durationInFrames > seqStart;
    });
    if (hasOverlappingParentAbove) return false;
  }
  if (hasAnyKeyframes(seq.keyframes) || hasActiveVideoStyling(seq.props) || !neutralPictureProps(seq)) return false;
  if (Number(seq.fadeInFrames ?? 0) !== 0 || Number(seq.fadeOutFrames ?? 0) !== 0) return false;
  const ent = seq.props?.visualEntrance ?? 'none';
  const ex = seq.props?.visualExit ?? 'none';
  if (ent !== 'none' || ex !== 'none') return false;
  const t = resolveBaseTransform(seq.transform, parentState.width, parentState.height);
  if (t?.unsupported) return false;
  if (t && (t.scaleX !== 1 || t.scaleY !== 1 || t.x !== 0 || t.y !== 0 || t.rotation !== 0 || t.borderRadius !== 0 || t.opacity !== 1 || t.crop !== null)) {
    return false;
  }
  const f = resolveBaseFilters(seq.filters);
  if (f) return false;
  return true;
}

function shiftWordsForSequence(words, offsetMs, clipStartMs, clipEndMs) {
  if (!Array.isArray(words)) return undefined;
  const out = [];
  for (const w of words) {
    if (!w || typeof w !== 'object') continue;
    const s = Number(w.start) + offsetMs;
    const e = Number(w.end) + offsetMs;
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= clipStartMs || s >= clipEndMs) continue;
    out.push({
      ...w,
      start: Math.max(clipStartMs, s),
      end: Math.min(clipEndMs, e),
    });
  }
  return out;
}

function shiftCaptionsForSequence(captions, seq, childFps, childItems, parentTrackOrder, seqTrackIdx, prefixId) {
  if (!captions || !captions.enabled) return null;
  const offsetFrames = seq.startFrame - Number(seq.srcInFrame ?? 0);
  const offsetMs = (offsetFrames / childFps) * 1000;
  const clipStartMs = (seq.startFrame / childFps) * 1000;
  const clipEndMs = ((seq.startFrame + seq.durationInFrames) / childFps) * 1000;
  const remapId = (id) => (id ? `${prefixId}::${id}` : id);
  const next = { ...captions };
  if (Array.isArray(captions.sources)) {
    next.sources = captions.sources.map(remapId);
  }
  if (Array.isArray(captions.sourceEntries)) {
    next.sourceEntries = captions.sourceEntries.map((entry) => ({
      ...entry,
      itemId: entry.words ? entry.itemId : remapId(entry.itemId),
      ...(entry.words ? { words: shiftWordsForSequence(entry.words, offsetMs, clipStartMs, clipEndMs) ?? [] } : {}),
    }));
  }
  if (Array.isArray(captions.translation)) {
    next.translation = captions.translation
      .map((tr) => ({
        ...tr,
        start: Number(tr.start) + offsetMs,
        end: Number(tr.end) + offsetMs,
      }))
      .filter((tr) => Number.isFinite(tr.start) && Number.isFinite(tr.end) && tr.end > clipStartMs && tr.start < clipEndMs)
      .map((tr) => ({
        ...tr,
        start: Math.max(clipStartMs, tr.start),
        end: Math.min(clipEndMs, tr.end),
      }));
  }
  void childItems;
  void parentTrackOrder;
  void seqTrackIdx;
  return next;
}

function shiftClipKeyframes(keyframes, cutLeft) {
  if (!keyframes || typeof keyframes !== 'object' || cutLeft === 0) return keyframes;
  const out = {};
  for (const [prop, list] of Object.entries(keyframes)) {
    if (!Array.isArray(list)) {
      out[prop] = list;
      continue;
    }
    out[prop] = list.map((kf) => (kf && Number.isFinite(kf.frame) ? { ...kf, frame: kf.frame - cutLeft } : kf));
  }
  return out;
}

/**
 * Transparently flatten eligible nested `sequence` compound clips into the parent timeline
 * for hybrid planning/plate generation, while isolating any parent transitions touching a
 * sequence into localized compat spans rendered from the unflattened `originalState`.
 */
export function expandTimelineSequencesForExport(state, project, rangeStart = 0, rangeEnd = Infinity, visited = new Set()) {
  if (!state || typeof state !== 'object' || !Array.isArray(state.items)) {
    return { state, preCompatSpans: [], postEffects: [] };
  }
  const hasSequence = state.items.some((it) => it && it.kind === 'sequence');
  if (!hasSequence || !project?.timelines?.length) {
    return { state, preCompatSpans: [], postEffects: [] };
  }
  if (visited.size >= 8) {
    return { state, preCompatSpans: [], postEffects: [] };
  }

  const timelineById = new Map(project.timelines.map((t) => [t.id, t]));
  const itemsById = new Map(state.items.map((it) => [it.id, it]));
  const preCompatSpans = [];
  const postEffects = [];
  const omittedTransitionIds = new Set();

  for (const tr of state.transitions ?? []) {
    if (!tr || tr.enabled === false || tr.type === 'audio-cross-fade') continue;
    const out = itemsById.get(tr.outgoingItemId);
    const inc = itemsById.get(tr.incomingItemId);
    if (out?.kind === 'sequence' || inc?.kind === 'sequence') {
      omittedTransitionIds.add(tr.id);
      if (out && inc && integer(out.startFrame) && integer(inc.startFrame)) {
        const L = integer(tr.durationInFrames, 2) ? tr.durationInFrames : 30;
        const half = Math.floor(L / 2);
        const s = Math.max(rangeStart, inc.startFrame - half);
        const e = Math.min(rangeEnd, inc.startFrame - half + L);
        if (e > s) {
          preCompatSpans.push({
            from: s,
            to: e,
            reason: 'transitions',
            compatAudio: false,
            ...(inc.name || out.name ? { itemName: inc.name || out.name } : {}),
          });
        }
      } else {
        const target = inc ?? out;
        if (target && integer(target.startFrame) && integer(target.durationInFrames, 1)) {
          const s = Math.max(rangeStart, target.startFrame);
          const e = Math.min(rangeEnd, target.startFrame + target.durationInFrames);
          if (e > s) {
            preCompatSpans.push({
              from: s,
              to: e,
              reason: 'transitions',
              compatAudio: false,
              ...(target.name ? { itemName: target.name } : {}),
            });
          }
        }
      }
    }
  }

  let trackOrder = timelineTrackIds(state);
  const tracks = { ...(state.tracks ?? {}) };
  const nextItems = [];
  const nextTransitions = (state.transitions ?? []).filter((tr) => tr && !omittedTransitionIds.has(tr.id));
  const mergedFxDefs = { ...(state.fxDefs ?? {}) };
  const assetMap = new Map();
  for (const a of [...(project.assets ?? []), ...(state.assets ?? [])]) {
    if (a && a.id) assetMap.set(a.id, a);
  }
  const childCaptionTracks = [];

  for (const item of state.items) {
    if (!item || item.kind !== 'sequence') {
      nextItems.push(item);
      continue;
    }
    const parentTrack = tracks[item.track];
    if (parentTrack?.hidden || item.pictureDisabled === true) continue;
    if (!integer(item.startFrame) || !integer(item.durationInFrames, 1)) {
      nextItems.push(item);
      continue;
    }
    const rawChild = item.timelineId ? timelineById.get(item.timelineId) : null;
    if (!rawChild || visited.has(rawChild.id)) {
      nextItems.push(item);
      continue;
    }
    if (
      rawChild.fps !== state.fps
      || rawChild.width !== state.width
      || rawChild.height !== state.height
      || (rawChild.fit ?? 'contain') !== (state.fit ?? 'contain')
      || !isNeutralSequenceWrapper(item, state)
    ) {
      nextItems.push(item);
      continue;
    }

    const nextVisited = new Set(visited);
    if (state.id) nextVisited.add(state.id);
    nextVisited.add(rawChild.id);
    const expandedChild = expandTimelineSequencesForExport(
      { ...rawChild, assets: rawChild.assets ?? project.assets },
      project,
      0,
      Infinity,
      nextVisited,
    );
    const child = expandedChild.state;
    const childSrcIn = Number(item.srcInFrame ?? 0);
    if (!finiteNonNegative(childSrcIn)) {
      nextItems.push(item);
      continue;
    }
    if (expandedChild.preCompatSpans.length > 0) {
      const seqStart = item.startFrame;
      const seqEnd = item.startFrame + item.durationInFrames;
      for (const sp of expandedChild.preCompatSpans) {
        const mappedFrom = Math.max(rangeStart, seqStart, seqStart + sp.from - childSrcIn);
        const mappedTo = Math.min(rangeEnd, seqEnd, seqStart + sp.to - childSrcIn);
        if (mappedTo > mappedFrom) {
          preCompatSpans.push({
            ...sp,
            from: mappedFrom,
            to: mappedTo,
          });
        }
      }
    }
    if ((expandedChild.postEffects?.length ?? 0) > 0) {
      const seqStart = item.startFrame;
      const seqEnd = item.startFrame + item.durationInFrames;
      for (const pe of expandedChild.postEffects) {
        const mappedFrom = Math.max(rangeStart, seqStart, seqStart + pe.from - childSrcIn);
        const mappedTo = Math.min(rangeEnd, seqEnd, seqStart + pe.to - childSrcIn);
        if (mappedTo > mappedFrom) {
          postEffects.push({
            ...pe,
            from: mappedFrom,
            to: mappedTo,
          });
        }
      }
    }
    if ((item.effects?.length ?? 0) > 0) {
      const seqStart = Math.max(rangeStart, item.startFrame);
      const seqEnd = Math.min(rangeEnd, item.startFrame + item.durationInFrames);
      if (seqEnd > seqStart) {
        for (const fx of item.effects) {
          const spec = resolveAtmosphericPostEffect(fx);
          if (spec) {
            postEffects.push({
              ...spec,
              from: seqStart,
              to: seqEnd,
            });
          }
        }
      }
    }

    if (child.fxDefs) Object.assign(mergedFxDefs, child.fxDefs);
    for (const a of child.assets ?? []) {
      if (a && a.id && !assetMap.has(a.id)) assetMap.set(a.id, a);
    }

    const childTrackOrder = timelineTrackIds(child);
    const childVisualTracks = childTrackOrder.filter((id) => trackKind(child, id) === 'video' && !child.tracks?.[id]?.hidden);
    const childMainTrackId = defaultVideoTrackId(child);
    const childTrackToSynth = new Map();
    const totalChildVis = childVisualTracks.length;
    const synthVisTrackIds = [];
    for (let i = 0; i < totalChildVis; i++) {
      const cTrackId = childVisualTracks[i];
      const rankFromBottom = totalChildVis - 1 - i;
      const synthId = `${item.track}__seq_v${rankFromBottom}`;
      childTrackToSynth.set(cTrackId, synthId);
      synthVisTrackIds.push(synthId);
      if (!tracks[synthId]) {
        tracks[synthId] = {
          kind: 'video',
          ...(cTrackId === childMainTrackId ? { sequenceMainTrack: true } : {}),
        };
      } else if (cTrackId === childMainTrackId) {
        tracks[synthId] = { ...tracks[synthId], sequenceMainTrack: true };
      }
    }

    // Insert synthetic child tracks at item.track's exact slot in parent trackOrder (top-to-bottom).
    const slotIdx = trackOrder.indexOf(item.track);
    const insertAt = slotIdx >= 0 ? slotIdx : trackOrder.length;
    const toInsert = [];
    for (const sid of synthVisTrackIds) {
      if (!trackOrder.includes(sid)) toInsert.push(sid);
    }

    const seqMuted = Boolean(parentTrack?.muted || item.audioDetached || Number(item.volume ?? 1) === 0);
    const seqVolume = Number.isFinite(Number(item.volume)) ? clamp(Number(item.volume), 0, 2) : 1;
    const childTracks = child.tracks ?? {};
    const anyChildAudioSolo = Object.entries(childTracks).some(([id, cfg]) => cfg?.soloed && (trackKind(child, id) === 'audio' || (child.items ?? []).some((ci) => ci.track === id && (ci.kind === 'video' || ci.kind === 'audio'))));
    const childAudioMuteState = (cTrackId) => Boolean(
      seqMuted
      || childTracks[cTrackId]?.hidden
      || childTracks[cTrackId]?.muted
      || (anyChildAudioSolo && !childTracks[cTrackId]?.soloed),
    );

    const S = item.startFrame;
    const D = item.durationInFrames;
    const seqEnd = S + D;
    const survivingChildIds = new Set();

    for (const cItem of child.items ?? []) {
      if (!cItem || typeof cItem !== 'object') continue;
      if (childTracks[cItem.track]?.hidden || cItem.pictureDisabled === true) continue;
      if (!integer(cItem.startFrame) || !integer(cItem.durationInFrames, 1)) continue;
      const rawPStart = S + cItem.startFrame - childSrcIn;
      const rawPEnd = rawPStart + cItem.durationInFrames;
      const pStart = Math.max(S, rawPStart);
      const pEnd = Math.min(seqEnd, rawPEnd);
      if (pEnd <= pStart) continue;

      const cutLeft = pStart - rawPStart;
      const cutRight = rawPEnd - pEnd;
      const newId = `${item.id}::${cItem.id}`;
      survivingChildIds.add(cItem.id);

      const fadeInFrames = cItem.fadeInFrames !== undefined ? Math.max(0, Number(cItem.fadeInFrames) - cutLeft) : undefined;
      const fadeOutFrames = cItem.fadeOutFrames !== undefined ? Math.max(0, Number(cItem.fadeOutFrames) - cutRight) : undefined;
      const keyframes = shiftClipKeyframes(cItem.keyframes, cutLeft);

      if (cItem.kind === 'audio') {
        if (seqMuted || childAudioMuteState(cItem.track)) continue;
        const synthAudioTrack = `__seq_a_${item.id}_${cItem.track}`;
        if (!tracks[synthAudioTrack]) {
          const origAudioCfg = childTracks[cItem.track] ?? {};
          tracks[synthAudioTrack] = {
            kind: 'audio',
            muted: false,
            ...(origAudioCfg.role ? { role: origAudioCfg.role } : {}),
            ...(origAudioCfg.audioRouting ? { audioRouting: origAudioCfg.audioRouting } : {}),
          };
          if (!trackOrder.includes(synthAudioTrack)) trackOrder.push(synthAudioTrack);
        }
        const rate = Number(cItem.playbackRate ?? 1);
        nextItems.push({
          ...cItem,
          id: newId,
          track: synthAudioTrack,
          startFrame: pStart,
          durationInFrames: pEnd - pStart,
          srcInFrame: Number(cItem.srcInFrame ?? 0) + cutLeft * rate,
          volume: Number(cItem.volume ?? 1) * seqVolume,
          ...(fadeInFrames !== undefined ? { fadeInFrames } : {}),
          ...(fadeOutFrames !== undefined ? { fadeOutFrames } : {}),
          ...(keyframes !== undefined ? { keyframes } : {}),
        });
        continue;
      }

      const targetVisTrack = childTrackToSynth.get(cItem.track);
      if (!targetVisTrack) continue;
      const rate = Number(cItem.playbackRate ?? 1);
      const isMedia = cItem.kind === 'video' || cItem.kind === 'gif';
      const muteVideoAudio = cItem.kind === 'video' && (seqMuted || childAudioMuteState(cItem.track));
      nextItems.push({
        ...cItem,
        id: newId,
        track: targetVisTrack,
        startFrame: pStart,
        durationInFrames: pEnd - pStart,
        ...(isMedia ? { srcInFrame: Number(cItem.srcInFrame ?? 0) + cutLeft * rate } : {}),
        ...(cItem.kind === 'motion-graphic' || cItem.kind === 'text'
          ? {
            frameOffset: Number(cItem.frameOffset ?? 0) + cutLeft,
            sourceDurationInFrames: cItem.sourceDurationInFrames ?? cItem.durationInFrames,
          }
          : {}),
        ...(cItem.kind === 'video'
          ? {
            volume: muteVideoAudio ? 0 : Number(cItem.volume ?? 1) * seqVolume,
            ...(muteVideoAudio ? { audioDetached: true } : {}),
          }
          : {}),
        ...(fadeInFrames !== undefined ? { fadeInFrames } : {}),
        ...(fadeOutFrames !== undefined ? { fadeOutFrames } : {}),
        ...(keyframes !== undefined ? { keyframes } : {}),
      });
    }

    // Preserve child internal transitions when both endpoints survived clipping inside [S, seqEnd).
    for (const cTr of child.transitions ?? []) {
      if (!cTr || cTr.enabled === false) continue;
      if (!survivingChildIds.has(cTr.outgoingItemId) || !survivingChildIds.has(cTr.incomingItemId)) continue;
      const synthVis = childTrackToSynth.get(cTr.trackId);
      nextTransitions.push({
        ...cTr,
        id: `${item.id}::${cTr.id}`,
        outgoingItemId: `${item.id}::${cTr.outgoingItemId}`,
        incomingItemId: `${item.id}::${cTr.incomingItemId}`,
        ...(synthVis ? { trackId: synthVis } : {}),
      });
    }

    // Preserve child captions shifted into parent timeline coordinates.
    const captionToInsert = [];
    if (child.captionsHidden !== true) {
      const childCapTrackIds = childTrackOrder.filter((id) => trackKind(child, id) === 'caption');
      for (const cCapId of childCapTrackIds) {
        if (childTracks[cCapId]?.hidden) continue;
        const rawCap = childTracks[cCapId]?.captions ?? (cCapId === 'C1' ? child.captions : undefined);
        const shiftedCap = shiftCaptionsForSequence(rawCap, item, state.fps, child.items, trackOrder, insertAt, item.id);
        if (!shiftedCap) continue;
        const synthCapId = `__seq_c_${item.id}_${cCapId}`;
        tracks[synthCapId] = { kind: 'caption', captions: shiftedCap };
        captionToInsert.push(synthCapId);
        childCaptionTracks.push({ synthCapId, seqStart: S, seqEnd, parentTrackOrderIdx: insertAt, seqName: item.name });
      }
      if (!childCapTrackIds.length && child.captions?.enabled) {
        const shiftedCap = shiftCaptionsForSequence(child.captions, item, state.fps, child.items, trackOrder, insertAt, item.id);
        if (shiftedCap) {
          const synthCapId = `__seq_c_${item.id}_C1`;
          tracks[synthCapId] = { kind: 'caption', captions: shiftedCap };
          captionToInsert.push(synthCapId);
          childCaptionTracks.push({ synthCapId, seqStart: S, seqEnd, parentTrackOrderIdx: insertAt, seqName: item.name });
        }
      }
    }

    const slotInsert = [...captionToInsert, ...toInsert];
    if (slotInsert.length > 0) {
      const idxNow = trackOrder.indexOf(item.track);
      const pos = idxNow >= 0 ? idxNow : trackOrder.length;
      trackOrder = [...trackOrder.slice(0, pos), ...slotInsert, ...trackOrder.slice(pos)];
    }
  }

  // If a child caption track sits below an active parent video item in trackOrder, mark only that overlap as compat.
  if (childCaptionTracks.length > 0) {
    for (const capInfo of childCaptionTracks) {
      const capIdx = trackOrder.indexOf(capInfo.synthCapId);
      if (capIdx <= 0) continue;
      for (const it of nextItems) {
        if (!it || it.kind !== 'video' || it.pictureDisabled === true || tracks[it.track]?.hidden) continue;
        const vIdx = trackOrder.indexOf(it.track);
        if (vIdx >= 0 && vIdx < capIdx) {
          const s = Math.max(rangeStart, capInfo.seqStart, it.startFrame);
          const e = Math.min(rangeEnd, capInfo.seqEnd, it.startFrame + it.durationInFrames);
          if (e > s) {
            preCompatSpans.push({
              from: s,
              to: e,
              reason: 'overlay-below-video',
              compatAudio: false,
              ...(capInfo.seqName ? { itemName: capInfo.seqName } : {}),
            });
          }
        }
      }
    }
  }

  return {
    state: {
      ...state,
      trackOrder,
      tracks,
      items: nextItems,
      transitions: nextTransitions,
      assets: [...assetMap.values()],
      ...(Object.keys(mergedFxDefs).length ? { fxDefs: mergedFxDefs } : {}),
    },
    preCompatSpans,
    postEffects,
  };
}

export function resolveBaseTimelineState({ state, project, timelineId }) {
  if (project && timelineId) {
    const timeline = project.timelines?.find((entry) => entry.id === timelineId);
    if (!timeline) return null;
    return { ...timeline, assets: project.assets ?? timeline.assets };
  }
  return state;
}

export function mergeCompatSpans(rawSpans, rangeStart, rangeEnd) {
  const clipped = [];
  const collectNames = (sp) => {
    const names = [];
    if (Array.isArray(sp.itemNames)) {
      for (const n of sp.itemNames) if (typeof n === 'string' && n.trim() && !names.includes(n.trim())) names.push(n.trim());
    }
    if (typeof sp.itemName === 'string' && sp.itemName.trim() && !names.includes(sp.itemName.trim())) {
      names.push(sp.itemName.trim());
    }
    return names;
  };
  for (const sp of rawSpans) {
    const from = Math.max(rangeStart, Math.floor(sp.from));
    const to = Math.min(rangeEnd, Math.ceil(sp.to));
    if (to <= from) continue;
    clipped.push({
      from,
      to,
      compatAudio: Boolean(sp.compatAudio),
      reasons: new Set(sp.reasons ? sp.reasons : sp.reason ? [sp.reason] : []),
      itemNames: new Set(collectNames(sp)),
    });
  }
  if (!clipped.length) return [];
  clipped.sort((a, b) => a.from - b.from || a.to - b.to);
  const merged = [];
  for (const sp of clipped) {
    const prev = merged.at(-1);
    if (prev && sp.from <= prev.to) {
      prev.to = Math.max(prev.to, sp.to);
      prev.compatAudio = prev.compatAudio || sp.compatAudio;
      for (const r of sp.reasons) prev.reasons.add(r);
      for (const n of sp.itemNames) prev.itemNames.add(n);
    } else {
      merged.push(sp);
    }
  }
  const coalesced = [];
  for (const sp of merged) {
    const prev = coalesced.at(-1);
    if (prev && sp.from - prev.to > 0 && sp.from - prev.to < COMPAT_MIN_FAST_GAP_FRAMES) {
      prev.to = sp.to;
      prev.compatAudio = prev.compatAudio || sp.compatAudio;
      for (const r of sp.reasons) prev.reasons.add(r);
      for (const n of sp.itemNames) prev.itemNames.add(n);
    } else {
      coalesced.push(sp);
    }
  }
  return coalesced.map((sp) => ({
    from: sp.from,
    to: sp.to,
    compatAudio: sp.compatAudio,
    reasons: [...sp.reasons],
    itemNames: [...sp.itemNames],
  }));
}

export function complementFastSpans(rangeStart, rangeEnd, compatSpans) {
  const out = [];
  let cursor = rangeStart;
  for (const sp of compatSpans) {
    if (sp.from > cursor) out.push({ from: cursor, to: sp.from });
    cursor = Math.max(cursor, sp.to);
  }
  if (cursor < rangeEnd) out.push({ from: cursor, to: rangeEnd });
  return out;
}

export function finalizeSegmentedGeometry({
  rangeStart, rangeEnd, frames, plannedTransitions, rawCompatSpans, allowCompatSpans,
}) {
  if (!allowCompatSpans) {
    const fastSpans = [{ from: rangeStart, to: rangeEnd }];
    return { compatSpans: [], fastSpans, compatFrames: 0, compatReasons: [] };
  }
  let workingCompat = mergeCompatSpans(rawCompatSpans, rangeStart, rangeEnd);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const rec of plannedTransitions) {
      if (workingCompat.some((c) => c.from < rec.winEnd && c.to > rec.winStart)) {
        const alreadyCovered = workingCompat.some((c) => c.from <= rec.winStart && c.to >= rec.winEnd);
        if (!alreadyCovered) {
          workingCompat.push({
            from: rec.winStart,
            to: rec.winEnd,
            compatAudio: false,
            reasons: ['transitions'],
            itemNames: [rec.incEntry?.item?.name || rec.outEntry?.item?.name].filter(Boolean),
          });
          workingCompat = mergeCompatSpans(workingCompat, rangeStart, rangeEnd);
          expanded = true;
        }
      }
    }
  }
  const fastSpans = complementFastSpans(rangeStart, rangeEnd, workingCompat);
  const compatFrames = workingCompat.reduce((sum, s) => sum + (s.to - s.from), 0);
  const reasonSet = new Set();
  for (const s of workingCompat) for (const r of s.reasons) reasonSet.add(r);
  void frames;
  return {
    compatSpans: workingCompat,
    fastSpans,
    compatFrames,
    compatReasons: [...reasonSet],
  };
}

export function buildBaseSegmentsForSpans({
  fastSpans, sortedVideos, transitionByOutgoingId, transitionByIncomingId,
}) {
  const baseSegments = [];
  const makeVideoSegment = (entry, segStart, segEnd) => {
    const { item, rate, transform, filters, dynamicFilters, visualFade, backgroundFill, localGaussianBlurs, clipMask } = entry;
    const isSolidBlack = !backgroundFill && (transform?.opacity === 0 || (!dynamicFilters && filters?.brightness === 0));
    return isSolidBlack
      ? { kind: 'black', timelineFrame: segStart, frames: segEnd - segStart }
      : {
        kind: 'video',
        timelineFrame: segStart,
        frames: segEnd - segStart,
        sourceFrame: (item.srcInFrame ?? 0) + (segStart - item.startFrame) * rate,
        playbackRate: rate,
        clipLocalStart: segStart - item.startFrame,
        src: item.src,
        transform,
        filters,
        ...(dynamicFilters ? { dynamicFilters } : {}),
        visualFade,
        ...(backgroundFill ? { backgroundFill } : {}),
        ...(localGaussianBlurs?.length ? { localGaussianBlurs } : {}),
        ...(clipMask ? { clipMask } : {}),
      };
  };

  for (const fastSpan of fastSpans) {
    let cursor = fastSpan.from;
    const spanEnd = fastSpan.to;
    for (const entry of sortedVideos) {
      const { item } = entry;
      const itemStart = item.startFrame;
      const itemEnd = itemStart + item.durationInFrames;
      const inTr = transitionByIncomingId.get(item.id);
      const outTr = transitionByOutgoingId.get(item.id);
      const effectiveEnd = outTr ? outTr.winEnd : itemEnd;
      if (effectiveEnd <= cursor || itemStart >= spanEnd) continue;
      if (itemStart > cursor) {
        const gapEnd = Math.min(spanEnd, itemStart);
        if (gapEnd > cursor) {
          baseSegments.push({ kind: 'black', timelineFrame: cursor, frames: gapEnd - cursor });
          cursor = gapEnd;
        }
      }
      const inTrInside = inTr && inTr.winStart >= fastSpan.from && inTr.winEnd <= spanEnd;
      const outTrInside = outTr && outTr.winStart >= fastSpan.from && outTr.winEnd <= spanEnd;
      const bodyStart = inTrInside ? inTr.winEnd : itemStart;
      const bodyEnd = outTrInside ? outTr.winStart : itemEnd;
      const segStart = Math.max(cursor, bodyStart);
      const segEnd = Math.min(spanEnd, bodyEnd);
      if (segEnd > segStart) {
        baseSegments.push(makeVideoSegment(entry, segStart, segEnd));
        cursor = segEnd;
      }
      if (outTrInside && outTr.winEnd > cursor && outTr.winStart < spanEnd) {
        const { outEntry, incEntry, L, half, winStart, winEnd, t } = outTr;
        baseSegments.push({
          kind: 'transition',
          transitionType: t.type,
          timelineFrame: winStart,
          frames: L,
          outgoingSeg: {
            kind: 'video',
            timelineFrame: winStart,
            frames: L,
            sourceFrame: (outEntry.item.srcInFrame ?? 0) + (winStart - outEntry.item.startFrame) * outEntry.rate,
            playbackRate: outEntry.rate,
            clipLocalStart: winStart - outEntry.item.startFrame,
            src: outEntry.item.src,
            transform: outEntry.transform,
            filters: outEntry.filters,
            visualFade: null,
            ...(outEntry.backgroundFill ? { backgroundFill: outEntry.backgroundFill } : {}),
            ...(outEntry.localGaussianBlurs?.length ? { localGaussianBlurs: outEntry.localGaussianBlurs } : {}),
            ...(outEntry.clipMask ? { clipMask: outEntry.clipMask } : {}),
          },
          incomingSeg: {
            kind: 'video',
            timelineFrame: winStart,
            frames: L,
            sourceFrame: (incEntry.item.srcInFrame ?? 0) - half * incEntry.rate,
            playbackRate: incEntry.rate,
            clipLocalStart: -half,
            src: incEntry.item.src,
            transform: incEntry.transform,
            filters: incEntry.filters,
            visualFade: null,
            ...(incEntry.backgroundFill ? { backgroundFill: incEntry.backgroundFill } : {}),
            ...(incEntry.localGaussianBlurs?.length ? { localGaussianBlurs: incEntry.localGaussianBlurs } : {}),
            ...(incEntry.clipMask ? { clipMask: incEntry.clipMask } : {}),
          },
        });
        cursor = winEnd;
      }
    }
    if (cursor < spanEnd) {
      baseSegments.push({ kind: 'black', timelineFrame: cursor, frames: spanEnd - cursor });
    }
  }
  return baseSegments;
}

export function planOverlayHybridExport({
  state: rawState,
  project,
  timelineId,
  codec = 'h264',
  scale = 1,
  frameRange,
  separateAudioTo,
  allowCompatSpans = false,
  allowImageSprites = true,
} = {}) {
  const originalState = resolveBaseTimelineState({ state: rawState, project, timelineId });
  if (!originalState || typeof originalState !== 'object' || !Array.isArray(originalState.items)) return refusal('invalid-state');
  if (codec !== 'h264' || separateAudioTo || !Number.isFinite(scale) || scale <= 0 || scale > 16) return refusal('render-mode');
  if (!integer(originalState.fps, 1) || !integer(originalState.width, 2) || !integer(originalState.height, 2)
    || originalState.width % 2 !== 0 || originalState.height % 2 !== 0) {
    return refusal('composition-geometry');
  }
  const outputWidth = Math.round(originalState.width * scale);
  const outputHeight = Math.round(originalState.height * scale);
  if (!integer(outputWidth, 2) || !integer(outputHeight, 2) || outputWidth % 2 !== 0 || outputHeight % 2 !== 0) {
    return refusal('output-geometry');
  }

  const endFrame = Math.max(originalState.fps, originalState.items.reduce((max, item) => Math.max(max, (item.startFrame ?? 0) + (item.durationInFrames ?? 0)), 0));
  const [from, to] = frameRange ?? [0, endFrame - 1];
  if (!integer(from) || !integer(to, from) || to >= endFrame) return refusal('frame-range');
  const rangeStart = from;
  const rangeEnd = to + 1;
  const frames = rangeEnd - rangeStart;

  const expanded = expandTimelineSequencesForExport(originalState, project, rangeStart, rangeEnd);
  const state = expanded.state;

  const trackIds = timelineTrackIds(state);
  const visualTrackIds = trackIds.filter((id) => trackKind(state, id) === 'video');
  const mainVideoTrackId = defaultVideoTrackId(state);
  const tracks = state.tracks ?? {};
  const transitionItemIds = new Set();
  for (const t of state.transitions ?? []) {
    if (!t || t.enabled === false || t.type === 'audio-cross-fade') continue;
    if (t.outgoingItemId) transitionItemIds.add(t.outgoingItemId);
    if (t.incomingItemId) transitionItemIds.add(t.incomingItemId);
  }

  // Step 1: Full-canvas opaque occlusion culling (top visual track -> bottom visual track).
  if (visualTrackIds.length > 0 && Array.isArray(state.items)) {
    const itemsByTrack = new Map(visualTrackIds.map((id) => [id, []]));
    for (let idx = 0; idx < state.items.length; idx += 1) {
      const it = state.items[idx];
      if (it && itemsByTrack.has(it.track)) itemsByTrack.get(it.track).push(idx);
    }
    const nextItems = [...state.items];
    let cumOpaqueAbove = [];
    for (const tid of visualTrackIds) {
      const trackIndices = itemsByTrack.get(tid) ?? [];
      if (cumOpaqueAbove.length > 0) {
        for (const idx of trackIndices) {
          const item = nextItems[idx];
          if (!item || item.kind === 'audio' || item.pictureDisabled === true) continue;
          if (!integer(item.startFrame) || !integer(item.durationInFrames, 1)) continue;
          const s = Math.max(rangeStart, item.startFrame);
          const e = Math.min(rangeEnd, item.startFrame + item.durationInFrames);
          if (e <= s) continue;
          const uncovered = subtractFrameRanges([[s, e]], cumOpaqueAbove);
          if (uncovered.length === 0) {
            if (item.kind === 'video' || item.kind === 'sequence') {
              nextItems[idx] = { ...item, _pictureOccluded: true };
            } else {
              nextItems[idx] = { ...item, pictureDisabled: true };
            }
          } else {
            const occluded = intersectFrameRanges([[s, e]], cumOpaqueAbove);
            if (occluded.length > 0) {
              nextItems[idx] = { ...item, _occludedRanges: occluded };
            }
          }
        }
      }
      const trackOpaque = [];
      for (const idx of trackIndices) {
        const intervals = resolveFullCanvasOpaqueIntervals(
          nextItems[idx],
          tracks,
          transitionItemIds,
          state.width,
          state.height,
          rangeStart,
          rangeEnd,
        );
        if (intervals.length > 0) trackOpaque.push(...intervals);
      }
      if (trackOpaque.length > 0) {
        cumOpaqueAbove = mergeFrameRanges([...cumOpaqueAbove, ...trackOpaque], rangeStart, rangeEnd);
      }
    }
    state.items = nextItems;
  }

  const visibleVideoItems = [];
  const allVisualVideoItems = [];
  const visibleOverlayItems = [];
  const visibleMosaicItems = [];
  const audioItems = [];
  const rawCompatSpans = [...expanded.preCompatSpans];
  if (!allowCompatSpans && rawCompatSpans.length > 0) {
    return refusal(rawCompatSpans[0].reason ?? 'nested-sequence');
  }
  const markCompat = (itemStart, itemDur, reason, compatAudio = false, itemName = undefined) => {
    const s = Math.max(rangeStart, itemStart);
    const e = Math.min(rangeEnd, itemStart + Math.max(1, itemDur));
    if (e > s) {
      rawCompatSpans.push({
        from: s,
        to: e,
        reason,
        compatAudio,
        ...(itemName ? { itemName } : {}),
      });
    }
  };

  for (const item of state.items) {
    if (!item || typeof item !== 'object') return refusal('invalid-item');
    const track = tracks[item.track];
    if (track?.hidden) continue;
    if (item.pictureDisabled === true) continue;
    if (!integer(item.startFrame) || !integer(item.durationInFrames, 1)) return refusal('item-timing');

    if (item.kind === 'sequence') {
      if (!allowCompatSpans) return refusal('nested-sequence');
      markCompat(item.startFrame, item.durationInFrames, 'nested-sequence', true, item.name);
      continue;
    }
    if (item.kind !== 'mosaic' && item.mosaic) {
      if (!allowCompatSpans) return refusal('composition-mosaic');
      markCompat(item.startFrame, item.durationInFrames, 'composition-mosaic', false, item.name);
    }

    if (item.kind === 'mosaic') {
      const resolved = resolveStaticCompositionMosaic(item, state.width, state.height);
      const cutInFadeIn = resolved && resolved.fadeInFrames > 0
        && resolved.startFrame < rangeStart && resolved.startFrame + resolved.fadeInFrames > rangeStart;
      const cutInFadeOut = resolved && resolved.fadeOutFrames > 0
        && resolved.endFrame - resolved.fadeOutFrames < rangeEnd && resolved.endFrame > rangeEnd;
      if (!resolved || cutInFadeIn || cutInFadeOut) {
        if (!allowCompatSpans) return refusal('composition-mosaic');
        markCompat(item.startFrame, item.durationInFrames, 'composition-mosaic', false, item.name);
      } else {
        visibleMosaicItems.push({ ...resolved, itemName: item.name });
      }
    } else if (item.kind === 'video') {
      const videoPictureActive = !item.pictureDisabled && !item._pictureOccluded;
      if (videoPictureActive) allVisualVideoItems.push(item);
      const rate = Number(item.playbackRate ?? 1);
      if (!Number.isFinite(rate) || rate < 0.25 || rate > 4.0) {
        if (!allowCompatSpans) return refusal('item-retimed');
        markCompat(item.startFrame, item.durationInFrames, 'item-retimed', hasPotentialClipAudio(item), item.name);
        continue;
      }
      const volKeyframes = resolveAudioVolumeKeyframes(item.keyframes);
      if (videoPictureActive) {
        let videoCompatReason = null;
        const hasBgFill = item.backgroundFill === true && Boolean(item.src) && (item.track === mainVideoTrackId || tracks[item.track]?.sequenceMainTrack === true);
        if (!item.src || !finiteNonNegative(item.srcInFrame ?? 0)) videoCompatReason = 'video-source';
        else if (item.transform?.blendMode && item.transform.blendMode !== 'normal') videoCompatReason = 'video-clip-effects';
        else if (Number(item.posterizeFps ?? 0) > 0) videoCompatReason = 'video-clip-effects';
        else if ((hasBgFill && (item.effects?.length ?? 0) > 0) || item.mosaic) {
          videoCompatReason = 'video-clip-effects';
        }
        const rawVisualFade = videoCompatReason ? null : resolveBaseVisualFade(item);
        if (!videoCompatReason && rawVisualFade?.unsupported) videoCompatReason = rawVisualFade.unsupported;
        const effectiveTransformInput = rawVisualFade?.plateauOpacity !== undefined
          ? { ...(item.transform ?? {}), opacity: rawVisualFade.plateauOpacity }
          : item.transform;
        let transform = videoCompatReason ? null : resolveBaseTransform(effectiveTransformInput, state.width, state.height);
        if (!videoCompatReason && transform?.unsupported) videoCompatReason = transform.unsupported;

        const hasZoomKeys = hasOwnKeys(item.zoom);
        const zoomSpec = !videoCompatReason && hasZoomKeys ? resolveClipZoom(item.zoom) : null;
        if (!videoCompatReason && hasZoomKeys && !zoomSpec) videoCompatReason = 'video-clip-effects';
        if (!videoCompatReason && zoomSpec && (transform?.crop || (transform?.borderRadius ?? 0) > 0 || hasBgFill)) {
          videoCompatReason = 'video-clip-effects';
        }
        let kfInfo = !videoCompatReason
          ? extractSpatialKeyframes(item.keyframes, item.transform, item.durationInFrames, zoomSpec, { allowFilterKeyframes: true })
          : null;
        if (!videoCompatReason && kfInfo?.unsupported) videoCompatReason = 'video-clip-effects';

        let hasCameraMotion = false;
        if (!videoCompatReason) {
          const camRes = resolveSimpleVideoCameraRig(state, item, transform, kfInfo, zoomSpec);
          if (!camRes.handled) {
            videoCompatReason = 'virtual-camera';
          } else {
            transform = camRes.transform;
            kfInfo = camRes.kfInfo;
            hasCameraMotion = camRes.hasCameraMotion;
          }
        }

        const clipMask = videoCompatReason ? null : resolveBaseClipMask(item.mask, state.width, state.height);
        if (!videoCompatReason && clipMask?.unsupported) videoCompatReason = 'video-clip-effects';
        const localGaussianBlurs = videoCompatReason ? null : resolveBaseClipEffects(item.effects);
        if (!videoCompatReason && localGaussianBlurs?.unsupported) videoCompatReason = 'video-clip-effects';
        const videoShadow = videoCompatReason ? null : resolveVideoDropShadow(item.props, transform, clipMask, kfInfo);
        if (!videoCompatReason && videoShadow?.unsupported) {
          videoCompatReason = 'video-clip-effects';
        }
        if (!videoCompatReason && videoShadow?.archivalCard) {
          if (hasBgFill) {
            videoCompatReason = 'video-clip-effects';
          } else {
            const tilt = videoShadow.archivalCard.tilt;
            if (Math.abs(tilt) > 1e-4) {
              transform = {
                scaleX: transform?.scaleX ?? 1,
                scaleY: transform?.scaleY ?? 1,
                x: transform?.x ?? 0,
                y: transform?.y ?? 0,
                rotation: (transform?.rotation ?? 0) + tilt,
                borderRadius: transform?.borderRadius ?? 0,
                opacity: transform?.opacity ?? 1,
                crop: transform?.crop ?? null,
              };
              if (kfInfo?.cleanKfs?.rotation?.length) {
                kfInfo = {
                  ...kfInfo,
                  cleanKfs: {
                    ...kfInfo.cleanKfs,
                    rotation: kfInfo.cleanKfs.rotation.map((k) => ({ ...k, value: k.value + tilt })),
                  },
                };
              }
            }
          }
        }
        const dynamicTransform = !videoCompatReason && (kfInfo?.hasSpatialMotion || hasCameraMotion || zoomSpec)
          ? {
            keyframes: kfInfo.cleanKfs,
            ...(zoomSpec ? { zoom: zoomSpec } : {}),
            durationInFrames: item.durationInFrames,
          }
          : null;
        const visualFade = rawVisualFade && (rawVisualFade.fadeIn || rawVisualFade.fadeOut)
          ? { ...(rawVisualFade.fadeIn ? { fadeIn: rawVisualFade.fadeIn } : {}), ...(rawVisualFade.fadeOut ? { fadeOut: rawVisualFade.fadeOut } : {}) }
          : null;
        const baseFilters = videoCompatReason ? null : resolveBaseFilters(item.filters);
        if (!videoCompatReason && baseFilters?.unsupported) videoCompatReason = baseFilters.unsupported;
        const filterKfInfo = !videoCompatReason
          ? extractFilterKeyframes(item.keyframes, baseFilters, item.durationInFrames)
          : null;
        if (!videoCompatReason && (filterKfInfo?.unsupported || (filterKfInfo?.hasFilterMotion && hasBgFill))) {
          videoCompatReason = 'video-clip-effects';
        }
        const filters = filterKfInfo ? filterKfInfo.constantFilters : baseFilters;
        const dynamicFilters = !videoCompatReason && filterKfInfo?.hasFilterMotion
          ? {
            keyframes: filterKfInfo.cleanFilterKfs,
            base: baseFilters,
            durationInFrames: item.durationInFrames,
          }
          : null;
        const backgroundFill = (!videoCompatReason && hasBgFill)
          ? resolveBackgroundFillAppearance(item, state.width, state.height)
          : null;

        if (videoCompatReason) {
          if (!allowCompatSpans) return refusal(videoCompatReason);
          markCompat(item.startFrame, item.durationInFrames, videoCompatReason, false, item.name);
        } else {
          visibleVideoItems.push({
            item,
            rate,
            transform,
            filters,
            ...(dynamicFilters ? { dynamicFilters } : {}),
            visualFade,
            backgroundFill,
            localGaussianBlurs,
            clipMask,
            ...(dynamicTransform ? { dynamicTransform } : {}),
            ...(videoShadow?.shadow ? { dropShadow: videoShadow.shadow } : {}),
            ...(videoShadow?.archivalCard ? { archivalCard: videoShadow.archivalCard } : {}),
          });
        }
      }
      if (hasPotentialClipAudio(item)) {
        if (!item.src || !finiteNonNegative(item.srcInFrame ?? 0)) {
          if (!allowCompatSpans) return refusal('video-audio-source');
          markCompat(item.startFrame, item.durationInFrames, 'video-audio-source', true, item.name);
        } else if (volKeyframes?.unsupported) {
          if (!allowCompatSpans) return refusal('audio-processing');
          markCompat(item.startFrame, item.durationInFrames, 'audio-processing', true, item.name);
        } else {
          audioItems.push(Array.isArray(volKeyframes) ? { ...item, _volumeKeyframes: volKeyframes } : item);
        }
      }
    } else if (item.kind === 'audio') {
      if (!item.src || !finiteNonNegative(item.srcInFrame ?? 0)) {
        if (!allowCompatSpans) return refusal('audio-source');
        markCompat(item.startFrame, item.durationInFrames, 'audio-source', true, item.name);
        continue;
      }
      const rate = Number(item.playbackRate ?? 1);
      if (!Number.isFinite(rate) || rate < 0.25 || rate > 4.0) {
        if (!allowCompatSpans) return refusal('audio-retimed');
        markCompat(item.startFrame, item.durationInFrames, 'audio-retimed', true, item.name);
        continue;
      }
      const volKeyframes = resolveAudioVolumeKeyframes(item.keyframes);
      if (hasNonVolumeKeyframes(item.keyframes) || (item.effects?.length ?? 0) > 0 || volKeyframes?.unsupported) {
        if (!allowCompatSpans) return refusal('audio-processing');
        markCompat(item.startFrame, item.durationInFrames, 'audio-processing', true, item.name);
        continue;
      }
      audioItems.push({ ...item, _volumeKeyframes: Array.isArray(volKeyframes) ? volKeyframes : null });
    } else if (OVERLAY_KINDS.has(item.kind)) {
      if (item.transform?.blendMode && item.transform.blendMode !== 'normal') {
        const hasBelowVideoOrMosaic = state.items.some((other) => {
          if (!other || other.id === item.id || other.pictureDisabled === true || tracks[other.track]?.hidden) return false;
          if (other.kind !== 'video' && other.kind !== 'mosaic') return false;
          return other.startFrame < item.startFrame + item.durationInFrames
            && other.startFrame + other.durationInFrames > item.startFrame;
        });
        if (hasBelowVideoOrMosaic) {
          if (!allowCompatSpans) return refusal('blend-mode');
          markCompat(item.startFrame, item.durationInFrames, 'blend-mode', false, item.name);
          continue;
        }
      }
      visibleOverlayItems.push(item);
    } else {
      if (!allowCompatSpans) return refusal(`unsupported-kind:${item.kind}`);
      markCompat(item.startFrame, item.durationInFrames, `unsupported-kind:${item.kind}`, false, item.name);
    }
  }

  // Promote eligible overlay sprites (`image | svg | solid | text`) and native `gif` overlays
  // into FFmpeg layers, prioritized by saved frames DESC within MAX_SIMULTANEOUS_VIDEO_LAYERS = 4.
  const candidateSprites = [];
  const candidateGifs = [];
  const staticHoldsBySourceId = new Map();
  const activeMiddleSpans = allVisualVideoItems.map((v) => [v.startFrame, v.startFrame + v.durationInFrames]);
  const fitsActiveLayerCap = (startF, endF) => {
    for (let f = Math.max(rangeStart, startF); f < Math.min(rangeEnd, endF); f += 1) {
      let countAtFrame = 0;
      for (const [a, b] of activeMiddleSpans) {
        if (f >= a && f < b) countAtFrame += 1;
      }
      if (countAtFrame >= MAX_SIMULTANEOUS_VIDEO_LAYERS) return false;
    }
    return true;
  };

  const referencedParentIds = new Set(
    (state.items ?? [])
      .map((entry) => (typeof entry?.transform?.parentId === 'string' ? entry.transform.parentId.trim() : ''))
      .filter(Boolean),
  );
  const pendingPromotions = [];
  if (allowImageSprites !== false) {
    for (const item of visibleOverlayItems) {
      if (!isVisualOverlayItemVisible(state, item)) continue;
      if (item.startFrame >= rangeEnd || item.startFrame + item.durationInFrames <= rangeStart) continue;
      if (referencedParentIds.has(item.id) || collectActiveCameraControllers(state, item).length > 0) continue;
      const split = splitAnimatedOverlaySprite(item, state.width, state.height, transitionItemIds);
      if (!split || !split.sprites.length) continue;
      pendingPromotions.push({
        type: 'sprite',
        itemId: item.id,
        animatedFrames: split.totalAnimatedFrames,
        sprites: split.sprites,
        staticHolds: split.staticHolds,
      });
    }
  }
  for (const item of visibleOverlayItems) {
    if (item.kind !== 'gif') continue;
    if (!isVisualOverlayItemVisible(state, item)) continue;
    if (item.startFrame >= rangeEnd || item.startFrame + item.durationInFrames <= rangeStart) continue;
    if (referencedParentIds.has(item.id) || collectActiveCameraControllers(state, item).length > 0) continue;
    const gifEntry = resolveEligibleGifOverlay(item, state.width, state.height);
    if (!gifEntry) continue;
    pendingPromotions.push({
      type: 'gif',
      itemId: item.id,
      animatedFrames: gifEntry.animatedFrames,
      gifEntry,
    });
  }

  pendingPromotions.sort((a, b) => b.animatedFrames - a.animatedFrames);
  for (const promo of pendingPromotions) {
    if (promo.type === 'sprite') {
      const allFit = promo.sprites.every((sp) => fitsActiveLayerCap(sp.startFrame, sp.endFrame));
      if (!allFit) continue;
      for (const sp of promo.sprites) {
        candidateSprites.push(sp);
        activeMiddleSpans.push([sp.startFrame, sp.endFrame]);
      }
      if (promo.staticHolds.length > 0) {
        staticHoldsBySourceId.set(promo.itemId, promo.staticHolds);
      }
    } else {
      const endF = promo.gifEntry.item.startFrame + promo.gifEntry.item.durationInFrames;
      if (!fitsActiveLayerCap(promo.gifEntry.item.startFrame, endF)) continue;
      candidateGifs.push(promo.gifEntry);
      activeMiddleSpans.push([promo.gifEntry.item.startFrame, endF]);
    }
  }

  // Hold-aware fixpoint sandwich & underlay-demotion guard across promoted sprites + native GIFs.
  if (candidateSprites.length > 0 || candidateGifs.length > 0) {
    const promotedMiddle = [
      ...candidateSprites.map((sp) => ({
        kind: 'sprite',
        id: sp.id,
        sourceId: sp.spriteKey ?? sp.id,
        track: sp.track,
        startFrame: sp.startFrame,
        endFrame: sp.endFrame,
        animatedFrames: sp.animatedFrames ?? (sp.endFrame - sp.startFrame),
        ref: sp,
      })),
      ...candidateGifs.map((g) => ({
        kind: 'gif',
        id: g.item.id,
        sourceId: g.item.id,
        track: g.item.track,
        startFrame: g.item.startFrame,
        endFrame: g.item.startFrame + g.item.durationInFrames,
        animatedFrames: g.animatedFrames ?? g.item.durationInFrames,
        ref: g,
      })),
    ];
    let changed = true;
    while (changed && promotedMiddle.length > 0) {
      changed = false;
      const promotedSourceIds = new Set(promotedMiddle.map((m) => m.sourceId));
      const effectiveOverlays = [];
      for (const ov of visibleOverlayItems) {
        if (promotedSourceIds.has(ov.id)) {
          const holds = staticHoldsBySourceId.get(ov.id);
          if (holds?.length) effectiveOverlays.push(...holds);
        } else {
          effectiveOverlays.push(ov);
        }
      }
      for (let ci = promotedMiddle.length - 1; ci >= 0; ci -= 1) {
        const cur = promotedMiddle[ci];
        const curIdx = visualTrackIds.indexOf(cur.track);
        let dropThis = curIdx < 0;
        let demotedStaticCount = 0;
        if (!dropThis) {
          for (const other of effectiveOverlays) {
            if (other.id === cur.id || other.id.startsWith(`${cur.sourceId}::hold`)) continue;
            const otherIdx = visualTrackIds.indexOf(other.track);
            if (otherIdx < 0) continue;
            const oStart = other.startFrame;
            const oEnd = oStart + other.durationInFrames;
            if (oStart >= cur.endFrame || oEnd <= cur.startFrame) continue;
            if (curIdx > otherIdx) {
              const otherMidAboveOrSame = allVisualVideoItems.some((v) => {
                const vIdx = visualTrackIds.indexOf(v.track);
                return vIdx >= 0 && vIdx <= otherIdx && v.startFrame < oEnd && v.startFrame + v.durationInFrames > oStart;
              }) || promotedMiddle.some((m2, j) => {
                if (j === ci) return false;
                const m2Idx = visualTrackIds.indexOf(m2.track);
                return m2Idx >= 0 && m2Idx <= otherIdx && m2.startFrame < oEnd && m2.endFrame > oStart;
              });
              if (otherMidAboveOrSame) {
                dropThis = true;
                break;
              }
            }
            if (curIdx <= otherIdx) {
              const vidStrictlyBelow = allVisualVideoItems.some((v) => {
                const vIdx = visualTrackIds.indexOf(v.track);
                return vIdx > otherIdx && v.startFrame < oEnd && v.startFrame + v.durationInFrames > oStart;
              });
              const mosaicBelow = visibleMosaicItems.some((m) => {
                if (m.startFrame >= oEnd || m.endFrame <= oStart) return false;
                const mIdx = visualTrackIds.indexOf(m.track);
                return mIdx < 0 || mIdx >= otherIdx;
              });
              if (vidStrictlyBelow || mosaicBelow) {
                dropThis = true;
                break;
              }
              const alreadyUnderVideo = allVisualVideoItems.some((v) => {
                const vIdx = visualTrackIds.indexOf(v.track);
                return vIdx >= 0 && vIdx <= otherIdx && v.startFrame < oEnd && v.startFrame + v.durationInFrames > oStart;
              });
              if (!alreadyUnderVideo) {
                if (isOverlayItemAnimated(other)) {
                  dropThis = true;
                  break;
                }
                demotedStaticCount += 1;
              }
            }
          }
          if (!dropThis && demotedStaticCount > 0 && (cur.animatedFrames ?? 0) < Math.max(45, demotedStaticCount * 20)) {
            dropThis = true;
          }
        }
        if (dropThis) {
          const dropSourceId = cur.sourceId;
          for (let k = promotedMiddle.length - 1; k >= 0; k -= 1) {
            if (promotedMiddle[k].sourceId === dropSourceId) {
              promotedMiddle.splice(k, 1);
            }
          }
          changed = true;
          break;
        }
      }
    }
    const survivedSpriteIds = new Set(promotedMiddle.filter((m) => m.kind === 'sprite').map((m) => m.id));
    const survivedGifIds = new Set(promotedMiddle.filter((m) => m.kind === 'gif').map((m) => m.id));
    for (let i = candidateSprites.length - 1; i >= 0; i -= 1) {
      if (!survivedSpriteIds.has(candidateSprites[i].id)) candidateSprites.splice(i, 1);
    }
    for (let i = candidateGifs.length - 1; i >= 0; i -= 1) {
      if (!survivedGifIds.has(candidateGifs[i].item.id)) candidateGifs.splice(i, 1);
    }
  }

  // Materialize static holds onto `state.items` for surviving split sprite sources.
  const promotedSpriteIdSet = new Set(candidateSprites.map((s) => s.id));
  const promotedSpriteSourceIdSet = new Set(candidateSprites.map((s) => s.spriteKey ?? s.id));
  const promotedGifIdSet = new Set(candidateGifs.map((g) => g.item.id));
  if (staticHoldsBySourceId.size > 0) {
    const replacedItems = [];
    let mutatedHolds = false;
    for (const item of state.items) {
      const holds = promotedSpriteSourceIdSet.has(item.id) ? staticHoldsBySourceId.get(item.id) : null;
      if (holds?.length) {
        replacedItems.push(...holds);
        mutatedHolds = true;
      } else {
        replacedItems.push(item);
      }
    }
    if (mutatedHolds) {
      state.items = replacedItems;
      visibleOverlayItems.length = 0;
      for (const item of state.items) {
        const track = tracks[item.track];
        if (!track?.hidden && item.pictureDisabled !== true && OVERLAY_KINDS.has(item.kind)) {
          visibleOverlayItems.push(item);
        }
      }
    }
  }

  // Split static full-span solid items at middle-layer (video + promoted sprite + native gif) boundaries.
  const middleLayers = [
    ...allVisualVideoItems.map((v) => ({ track: v.track, startFrame: v.startFrame, endFrame: v.startFrame + v.durationInFrames })),
    ...candidateSprites.map((s) => ({ track: s.track, startFrame: s.startFrame, endFrame: s.endFrame })),
    ...candidateGifs.map((g) => ({ track: g.item.track, startFrame: g.item.startFrame, endFrame: g.item.startFrame + g.item.durationInFrames })),
  ];
  if (middleLayers.length > 0) {
    const splitTransitionIds = new Map();
    const nextItems = [];
    for (const item of state.items) {
      const track = tracks[item.track];
      const canSplitSolid = item.kind === 'solid'
        && !track?.hidden
        && item.pictureDisabled !== true
        && isVisualOverlayItemVisible(state, item)
        && !hasAnyKeyframes(item.keyframes)
        && Number.isFinite(Number(item.durationInFrames))
        && item.durationInFrames > 1;
      if (!canSplitSolid) {
        nextItems.push(item);
        continue;
      }
      const s = item.startFrame;
      const e = s + item.durationInFrames;
      const solidIdx = visualTrackIds.indexOf(item.track);
      const fi = Math.max(0, Math.ceil(Number(item.fadeInFrames ?? 0)));
      const fo = Math.max(0, Math.ceil(Number(item.fadeOutFrames ?? 0)));
      const safeStart = s + fi;
      const safeEnd = e - fo;
      const cuts = new Set([s, e]);
      if (solidIdx >= 0 && safeEnd > safeStart) {
        for (const mid of middleLayers) {
          const mIdx = visualTrackIds.indexOf(mid.track);
          if (mIdx < 0 || mIdx > solidIdx) continue;
          if (mid.endFrame <= s || mid.startFrame >= e) continue;
          if (mid.startFrame > safeStart && mid.startFrame < safeEnd) cuts.add(mid.startFrame);
          if (mid.endFrame > safeStart && mid.endFrame < safeEnd) cuts.add(mid.endFrame);
        }
      }
      if (cuts.size <= 2) {
        nextItems.push(item);
        continue;
      }
      const sortedCuts = [...cuts].sort((a, b) => a - b);
      let lastPartId = item.id;
      for (let pi = 0; pi + 1 < sortedCuts.length; pi++) {
        const partStart = sortedCuts[pi];
        const partEnd = sortedCuts[pi + 1];
        const partId = pi === 0 ? item.id : `${item.id}::part${pi}`;
        const isFirst = pi === 0;
        const isLast = pi + 2 === sortedCuts.length;
        nextItems.push({
          ...item,
          id: partId,
          startFrame: partStart,
          durationInFrames: partEnd - partStart,
          fadeInFrames: isFirst ? item.fadeInFrames : 0,
          fadeOutFrames: isLast ? item.fadeOutFrames : 0,
        });
        lastPartId = partId;
      }
      if (lastPartId !== item.id) splitTransitionIds.set(item.id, lastPartId);
    }
    if (splitTransitionIds.size > 0) {
      state.items = nextItems;
      if (Array.isArray(state.transitions)) {
        state.transitions = state.transitions.map((t) => (
          t && splitTransitionIds.has(t.outgoingItemId)
            ? { ...t, outgoingItemId: splitTransitionIds.get(t.outgoingItemId) }
            : t
        ));
      }
      visibleOverlayItems.length = 0;
      for (const item of state.items) {
        const track = tracks[item.track];
        if (!track?.hidden && item.pictureDisabled !== true && OVERLAY_KINDS.has(item.kind)) {
          visibleOverlayItems.push(item);
        }
      }
    }
  }

  // Visual stacking check: classify overlays into top overlays, clean bottom underlays, or sandwiched compat.
  const underlayOverlayItems = [];
  const underlayItemIdSet = new Set();
  const topOverlayItems = [];
  for (const overlay of visibleOverlayItems) {
    if (promotedSpriteIdSet.has(overlay.id) || promotedGifIdSet.has(overlay.id)) continue;
    const ovIdx = visualTrackIds.indexOf(overlay.track);
    const ovStart = overlay.startFrame;
    const ovEnd = ovStart + overlay.durationInFrames;
    if (ovIdx < 0) {
      if (!allowCompatSpans) return refusal('overlay-below-video');
      markCompat(ovStart, overlay.durationInFrames, 'overlay-below-video', false, overlay.name);
      continue;
    }
    const overlappingMiddle = middleLayers.filter(
      (v) => v.startFrame < ovEnd && v.endFrame > ovStart,
    );
    const middleBelowOrSame = overlappingMiddle.filter((v) => {
      const vIdx = visualTrackIds.indexOf(v.track);
      return vIdx >= 0 && vIdx <= ovIdx;
    });
    if (middleBelowOrSame.length === 0) {
      topOverlayItems.push(overlay);
      continue;
    }
    const middleStrictlyBelow = overlappingMiddle.some((v) => {
      const vIdx = visualTrackIds.indexOf(v.track);
      return vIdx > ovIdx;
    });
    const mosaicBelowOrSame = visibleMosaicItems.some((m) => {
      if (m.startFrame >= ovEnd || m.endFrame <= ovStart) return false;
      const mIdx = visualTrackIds.indexOf(m.track);
      return mIdx < 0 || mIdx >= ovIdx;
    });
    if (!middleStrictlyBelow && !mosaicBelowOrSame) {
      underlayOverlayItems.push(overlay);
      underlayItemIdSet.add(overlay.id);
    } else {
      if (!allowCompatSpans) return refusal('overlay-below-video');
      for (const vid of middleBelowOrSame) {
        const s = Math.max(rangeStart, ovStart, vid.startFrame);
        const e = Math.min(rangeEnd, ovEnd, vid.endFrame);
        if (e > s) {
          rawCompatSpans.push({
            from: s,
            to: e,
            reason: 'overlay-below-video',
            compatAudio: false,
            ...(overlay.name ? { itemName: overlay.name } : {}),
          });
        }
      }
    }
  }

  const isTrackCaptionEnabled = (id) => state.captionsHidden !== true
    && trackKind(state, id) === 'caption'
    && !tracks[id]?.hidden
    && (tracks[id]?.captions?.enabled ?? (tracks[id]?.captions === undefined && id === 'C1' && state.captions?.enabled));
  const enabledCaptionTrackIndices = trackIds
    .map((id, idx) => (isTrackCaptionEnabled(id) ? idx : -1))
    .filter((idx) => idx >= 0);
  const maxCaptionTrackIdx = enabledCaptionTrackIndices.length > 0 ? Math.max(...enabledCaptionTrackIndices) : -1;
  const candidateMosaics = [];
  for (const mosaic of visibleMosaicItems) {
    const mVisIdx = visualTrackIds.indexOf(mosaic.track);
    const mTrackIdx = trackIds.indexOf(mosaic.track);
    let invalidZ = mVisIdx < 0 || (maxCaptionTrackIdx >= 0 && mTrackIdx <= maxCaptionTrackIdx);
    if (!invalidZ) {
      for (const ov of visibleOverlayItems) {
        if (underlayItemIdSet.has(ov.id)) continue;
        if (ov.startFrame < mosaic.endFrame && ov.startFrame + ov.durationInFrames > mosaic.startFrame) {
          const ovVisIdx = visualTrackIds.indexOf(ov.track);
          if (ovVisIdx < 0 || ovVisIdx >= mVisIdx) {
            invalidZ = true;
            break;
          }
        }
      }
    }
    if (invalidZ) {
      if (!allowCompatSpans) return refusal('composition-mosaic');
      markCompat(mosaic.startFrame, mosaic.endFrame - mosaic.startFrame, 'composition-mosaic', false, mosaic.itemName);
    } else {
      candidateMosaics.push(mosaic);
    }
  }

  const bottomToTopVideos = [...visibleVideoItems].sort(
    (a, b) => visualTrackIds.indexOf(b.item.track) - visualTrackIds.indexOf(a.item.track) || a.item.startFrame - b.item.startFrame,
  );
  const baseVideoItems = [];
  const overlayVideoItems = [];
  for (const gifEntry of candidateGifs) {
    overlayVideoItems.push(gifEntry);
  }
  for (const entry of bottomToTopVideos) {
    const it = entry.item;
    const itEnd = it.startFrame + it.durationInFrames;
    const vIdx = visualTrackIds.indexOf(it.track);
    const sameTrackOverlap = baseVideoItems.some(
      (b) => b.item.track === it.track && b.item.startFrame < itEnd && b.item.startFrame + b.item.durationInFrames > it.startFrame,
    );
    if (sameTrackOverlap) {
      if (!allowCompatSpans) return refusal('overlapping-base-video');
      markCompat(it.startFrame, it.durationInFrames, 'overlapping-base-video', false, it.name);
      continue;
    }
    const overlapsBase = baseVideoItems.some(
      (b) => b.item.startFrame < itEnd && b.item.startFrame + b.item.durationInFrames > it.startFrame,
    );
    const mosaicStrictlyBelow = candidateMosaics.some((m) => {
      const mIdx = visualTrackIds.indexOf(m.track);
      return mIdx > vIdx && m.startFrame < itEnd && m.endFrame > it.startFrame;
    });
    const overlapsUnderlay = underlayOverlayItems.some(
      (u) => u.startFrame < itEnd && u.startFrame + u.durationInFrames > it.startFrame,
    );
    if (!overlapsBase && !mosaicStrictlyBelow && !overlapsUnderlay && !entry.dropShadow && !entry.archivalCard && !entry.dynamicTransform) baseVideoItems.push(entry);
    else overlayVideoItems.push(entry);
  }

  const eligibleMosaics = [];
  for (const mosaic of candidateMosaics) {
    const mVisIdx = visualTrackIds.indexOf(mosaic.track);
    const baseAbove = baseVideoItems.some((b) => {
      const bIdx = visualTrackIds.indexOf(b.item.track);
      return bIdx >= 0 && bIdx < mVisIdx && b.item.startFrame < mosaic.endFrame && b.item.startFrame + b.item.durationInFrames > mosaic.startFrame;
    });
    if (baseAbove) {
      if (!allowCompatSpans) return refusal('composition-mosaic');
      markCompat(mosaic.startFrame, mosaic.endFrame - mosaic.startFrame, 'composition-mosaic', false, mosaic.itemName);
    } else {
      eligibleMosaics.push(mosaic);
    }
  }

  // Sweep line across all visual videos: native FFmpeg compositing supports up to MAX_SIMULTANEOUS_VIDEO_LAYERS.
  {
    const events = [];
    for (const v of allVisualVideoItems) {
      const s = Math.max(rangeStart, v.startFrame);
      const e = Math.min(rangeEnd, v.startFrame + v.durationInFrames);
      if (e > s) events.push([s, 1], [e, -1]);
    }
    events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let activeCount = 0;
    let overlapStart = null;
    for (let i = 0; i < events.length;) {
      const pos = events[i][0];
      while (i < events.length && events[i][0] === pos) {
        activeCount += events[i][1];
        i += 1;
      }
      if (activeCount > MAX_SIMULTANEOUS_VIDEO_LAYERS && overlapStart === null) overlapStart = pos;
      else if (activeCount <= MAX_SIMULTANEOUS_VIDEO_LAYERS && overlapStart !== null) {
        if (!allowCompatSpans) return refusal('overlapping-base-video');
        if (pos > overlapStart) {
          rawCompatSpans.push({ from: overlapStart, to: pos, reason: 'overlapping-base-video', compatAudio: false });
        }
        overlapStart = null;
      }
    }
  }

  const sortedVideos = [...baseVideoItems].sort((a, b) => a.item.startFrame - b.item.startFrame);
  const allOverlayVideos = overlayVideoItems
    .map((entry) => ({
      kind: 'overlay-video',
      id: entry.item.id,
      track: entry.item.track,
      startFrame: entry.item.startFrame,
      endFrame: entry.item.startFrame + entry.item.durationInFrames,
      srcInFrame: entry.item.srcInFrame ?? 0,
      rate: entry.rate,
      playbackRate: entry.rate,
      src: entry.item.src,
      ...(entry.isGif ? { isGif: true } : {}),
      transform: entry.transform,
      filters: entry.filters,
      ...(entry.dynamicFilters ? { dynamicFilters: entry.dynamicFilters } : {}),
      visualFade: entry.visualFade,
      ...(entry.backgroundFill ? { backgroundFill: entry.backgroundFill } : {}),
      localGaussianBlurs: entry.localGaussianBlurs,
      clipMask: entry.clipMask,
      ...(entry.dynamicTransform ? { dynamicTransform: entry.dynamicTransform } : {}),
      ...(entry.dropShadow ? { dropShadow: entry.dropShadow } : {}),
      ...(entry.archivalCard ? { archivalCard: entry.archivalCard } : {}),
    }))
    .sort((a, b) => visualTrackIds.indexOf(b.track) - visualTrackIds.indexOf(a.track) || a.startFrame - b.startFrame);

  const allItemsById = new Map((state.items ?? []).map((it) => [it.id, it]));
  const videoById = new Map(sortedVideos.map((entry) => [entry.item.id, entry]));
  const enabledTransitions = (state.transitions ?? []).filter((t) => t && t.enabled !== false);
  const visualTransitions = enabledTransitions.filter((t) => t.type !== 'audio-cross-fade');
  const audioTransitions = enabledTransitions.filter((t) => t.type === 'audio-cross-fade');

  const plannedTransitions = [];
  const transitionByOutgoingId = new Map();
  const transitionByIncomingId = new Map();
  const addTransitionCompatSpan = (t) => {
    const out = allItemsById.get(t.outgoingItemId);
    const inc = allItemsById.get(t.incomingItemId);
    const label = inc?.name || out?.name;
    if (out && inc && integer(out.startFrame) && integer(inc.startFrame)) {
      const L = integer(t.durationInFrames, 2) ? t.durationInFrames : 30;
      const half = Math.floor(L / 2);
      markCompat(inc.startFrame - half, L, 'transitions', false, label);
    } else if (out && integer(out.startFrame) && integer(out.durationInFrames, 1)) {
      markCompat(out.startFrame, out.durationInFrames, 'transitions', false, label);
    }
  };

  for (const t of visualTransitions) {
    if (!SUPPORTED_HYBRID_TRANSITIONS.has(t.type) || t.customFrag || !integer(t.durationInFrames, 2)) {
      if (!allowCompatSpans) return refusal('transitions');
      addTransitionCompatSpan(t);
      continue;
    }
    const outEntry = videoById.get(t.outgoingItemId);
    const incEntry = videoById.get(t.incomingItemId);
    if (!outEntry || !incEntry) {
      if (!allowCompatSpans) return refusal('transitions');
      addTransitionCompatSpan(t);
      continue;
    }
    const out = outEntry.item;
    const inc = incEntry.item;
    if (out.track !== inc.track || out.startFrame + out.durationInFrames !== inc.startFrame) {
      if (!allowCompatSpans) return refusal('transitions');
      addTransitionCompatSpan(t);
      continue;
    }
    const L = t.durationInFrames;
    const half = Math.floor(L / 2);
    const post = L - half;
    const seam = inc.startFrame;
    const winStart = seam - half;
    const winEnd = seam + post;
    if (winStart < out.startFrame || winEnd > inc.startFrame + inc.durationInFrames
      || winStart < rangeStart || winEnd > rangeEnd
      || outEntry.transform?.opacity === 0 || outEntry.filters?.brightness === 0
      || incEntry.transform?.opacity === 0 || incEntry.filters?.brightness === 0
      || (inc.srcInFrame ?? 0) < half * incEntry.rate - 1e-6
      || transitionByOutgoingId.has(out.id) || transitionByIncomingId.has(inc.id)) {
      if (!allowCompatSpans) return refusal('transitions');
      markCompat(winStart, L, 'transitions', false, inc.name || out.name);
      continue;
    }
    const overlapsFade = (vf, clipStart) => {
      if (!vf) return false;
      for (const w of [vf.fadeIn, vf.fadeOut]) {
        if (w && clipStart + w.until > winStart && clipStart + w.from < winEnd) return true;
      }
      return false;
    };
    if (
      overlapsFade(outEntry.visualFade, out.startFrame)
      || overlapsFade(incEntry.visualFade, inc.startFrame)
      || outEntry.dynamicFilters
      || incEntry.dynamicFilters
    ) {
      if (!allowCompatSpans) return refusal('transitions');
      markCompat(winStart, L, 'transitions', false, inc.name || out.name);
      continue;
    }
    const rec = { t, outEntry, incEntry, L, half, post, winStart, winEnd };
    plannedTransitions.push(rec);
    transitionByOutgoingId.set(out.id, rec);
    transitionByIncomingId.set(inc.id, rec);
  }
  plannedTransitions.sort((a, b) => a.winStart - b.winStart);
  for (let i = 1; i < plannedTransitions.length; i++) {
    if (plannedTransitions[i].winStart < plannedTransitions[i - 1].winEnd) {
      if (!allowCompatSpans) return refusal('transitions');
      markCompat(plannedTransitions[i].winStart, plannedTransitions[i].L, 'transitions', false, plannedTransitions[i].incEntry?.item?.name);
    }
  }

  const { compatSpans, fastSpans, compatFrames, compatReasons } = finalizeSegmentedGeometry({
    rangeStart,
    rangeEnd,
    frames,
    plannedTransitions,
    rawCompatSpans,
    allowCompatSpans,
  });

  if (compatFrames >= frames || (compatSpans.length > 0 && compatFrames / frames > 0.85)) {
    return refusal(compatReasons[0] ?? 'video-clip-effects', { compatSpans, compatReasons });
  }

  const baseSegments = buildBaseSegmentsForSpans({
    fastSpans,
    sortedVideos,
    transitionByOutgoingId,
    transitionByIncomingId,
  });

  const filterFastOverlayVideos = (spans) => allOverlayVideos.filter((ov) => (
    ov.endFrame > rangeStart
    && ov.startFrame < rangeEnd
    && spans.some((sp) => ov.endFrame > sp.from && ov.startFrame < sp.to)
  ));
  const filterFastOverlaySprites = (spans) => candidateSprites.filter((sp) => (
    sp.endFrame > rangeStart
    && sp.startFrame < rangeEnd
    && spans.some((fs) => sp.endFrame > fs.from && sp.startFrame < fs.to)
  ));
  const filterFastMosaics = (spans) => eligibleMosaics
    .filter((m) => (
      m.endFrame > rangeStart
      && m.startFrame < rangeEnd
      && spans.some((sp) => m.endFrame > sp.from && m.startFrame < sp.to)
    ))
    .sort((a, b) => visualTrackIds.indexOf(b.track) - visualTrackIds.indexOf(a.track) || a.startFrame - b.startFrame);
  const rawPostEffects = expanded.postEffects ?? [];
  const filterFastPostEffects = (spans) => {
    const out = [];
    for (const pe of rawPostEffects) {
      for (const sp of spans) {
        const from = Math.max(rangeStart, pe.from, sp.from);
        const to = Math.min(rangeEnd, pe.to, sp.to);
        if (to > from) out.push({ ...pe, from, to });
      }
    }
    return out;
  };

  const overlayVideos = filterFastOverlayVideos(fastSpans);
  const overlaySprites = filterFastOverlaySprites(fastSpans);

  const mosaics = filterFastMosaics(fastSpans);
  const postEffects = filterFastPostEffects(fastSpans);

  const audioRouting = resolveTrackRouting(state, {
    anchorItems: audioItems,
    rangeStart,
    rangeEnd,
  });
  const crossfadePlans = resolveAudioCrossfadePlans(audioItems, audioTransitions, state.assets ?? []);
  const { audioSegments } = compileAudioSchedule(state, {
    audioItems,
    audioTransitions,
    rangeStart,
    rangeEnd,
    crossfadePlans,
    routing: audioRouting,
  });

  const captionsEnabled = enabledCaptionTrackIndices.length > 0;
  const hasLegacyCaptions = state.captionsHidden !== true
    && Boolean(state.captions?.enabled)
    && !trackIds.some((id) => trackKind(state, id) === 'caption');
  const watermarkEnabled = Boolean(state.watermark?.enabled && state.watermark.text?.trim());
  const visibleTopOverlayInRange = topOverlayItems.some(
    (it) => isVisualOverlayItemVisible(state, it)
      && it.startFrame < rangeEnd
      && it.startFrame + it.durationInFrames > rangeStart,
  );
  const visibleUnderlayInRange = underlayOverlayItems.some(
    (it) => isVisualOverlayItemVisible(state, it)
      && it.startFrame < rangeEnd
      && it.startFrame + it.durationInFrames > rangeStart,
  );
  const underlayItemIds = visibleUnderlayInRange ? underlayOverlayItems.map((it) => it.id) : [];

  return {
    eligible: true,
    renderRoute: 'hybrid',
    hybridMode: compatSpans.length > 0 ? 'segmented-hybrid' : 'overlay-plates',
    fps: state.fps,
    width: state.width,
    height: state.height,
    outputWidth,
    outputHeight,
    fit: state.fit ?? 'contain',
    rangeStart,
    rangeEnd,
    frames,
    compatSpans,
    fastSpans,
    compatFrames,
    compatReasons,
    baseSegments,
    overlayVideos,
    overlaySprites,
    mosaics,
    postEffects,
    visualTrackIds,
    audioSegments,
    hasCaptions: captionsEnabled || hasLegacyCaptions,
    hasWatermark: watermarkEnabled,
    hasOverlays: visibleTopOverlayInRange || captionsEnabled || hasLegacyCaptions || watermarkEnabled,
    hasUnderlays: visibleUnderlayInRange,
    underlayItemIds,
    state,
    originalState,
    _rebuildForExtraCompat: (extraRawCompatSpans) => {
      const merged = finalizeSegmentedGeometry({
        rangeStart,
        rangeEnd,
        frames,
        plannedTransitions,
        rawCompatSpans: [...rawCompatSpans, ...extraRawCompatSpans],
        allowCompatSpans: true,
      });
      if (merged.compatFrames >= frames || (merged.compatSpans.length > 0 && merged.compatFrames / frames > 0.85)) {
        return refusal(merged.compatReasons[0] ?? 'source-metadata', {
          compatSpans: merged.compatSpans,
          compatReasons: merged.compatReasons,
        });
      }
      const rebuiltBaseSegments = buildBaseSegmentsForSpans({
        fastSpans: merged.fastSpans,
        sortedVideos,
        transitionByOutgoingId,
        transitionByIncomingId,
      });
      const rebuiltOverlayVideos = filterFastOverlayVideos(merged.fastSpans);
      return {
        eligible: true,
        ...merged,
        baseSegments: rebuiltBaseSegments,
        overlayVideos: rebuiltOverlayVideos,
        overlaySprites: filterFastOverlaySprites(merged.fastSpans),
        mosaics: filterFastMosaics(merged.fastSpans),
        postEffects: filterFastPostEffects(merged.fastSpans),
      };
    },
  };
}

export function formatCompatSpanDetails(compatSpans = [], fps = 30) {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  return compatSpans.map((sp) => ({
    fromFrame: sp.from,
    toFrame: sp.to,
    fromSeconds: Number((sp.from / safeFps).toFixed(1)),
    toSeconds: Number((sp.to / safeFps).toFixed(1)),
    reasons: [...(sp.reasons ?? [])],
    itemNames: [...(sp.itemNames ?? [])],
  }));
}

function hasAnimatedCaptionPreset(state, timelineFps, totalFrames) {
  if (state?.captionsHidden === true) return false;
  const trackEntries = [];
  for (const [id, tr] of Object.entries(state?.tracks ?? {})) {
    if (trackKind(state, id) === 'caption' && tr?.captions) {
      trackEntries.push({ id, captions: tr.captions, hidden: Boolean(tr.hidden) });
    }
  }
  if (!trackEntries.length && state?.captions) {
    trackEntries.push({ id: 'C1', captions: state.captions, hidden: Boolean(state?.tracks?.C1?.hidden) });
  }
  const longTimeline = totalFrames > timelineFps * 60;
  return trackEntries.some(({ captions, hidden }) => {
    if (!captions?.enabled || hidden) return false;
    const preset = captions.motionPreset;
    if (preset === 'word-pop' || preset === 'karaoke-pulse') return longTimeline;
    if (preset === 'fade-up' || preset === 'pop') {
      const cueCount = Array.isArray(captions.manualCues) && captions.manualCues.length > 0
        ? captions.manualCues.length
        : Array.isArray(captions.cues) && captions.cues.length > 0
          ? captions.cues.length
          : Array.isArray(captions.words) && captions.words.length > 0
            ? Math.ceil(captions.words.length / 6)
            : 0;
      return longTimeline || cueCount >= 40;
    }
    return false;
  });
}

function resolveEligibleGifOverlay(item, width, height) {
  if (!item || item.kind !== 'gif' || typeof item.src !== 'string' || !item.src) return null;
  if (!integer(item.startFrame, 0) || !integer(item.durationInFrames, 1)) return null;
  const rate = Number(item.playbackRate ?? 1);
  if (!Number.isFinite(rate) || rate < 0.25 || rate > 4.0) return null;
  if (!finiteNonNegative(item.srcInFrame ?? 0)) return null;
  if (item.backgroundFill || item.mosaic) return null;
  if (Number(item.posterizeFps ?? 0) > 0) return null;
  const rawVisualFade = resolveBaseVisualFade(item, stripHandledImageProps);
  if (rawVisualFade?.unsupported) return null;
  const effectiveTransformInput = rawVisualFade?.plateauOpacity !== undefined
    ? { ...(item.transform ?? {}), opacity: rawVisualFade.plateauOpacity }
    : item.transform;
  const transform = resolveBaseTransform(effectiveTransformInput, width, height);
  if (transform?.unsupported) return null;
  const hasZoomKeys = hasOwnKeys(item.zoom);
  const zoomSpec = hasZoomKeys ? resolveClipZoom(item.zoom) : null;
  if (hasZoomKeys && !zoomSpec) return null;
  if (zoomSpec && (transform?.crop || (transform?.borderRadius ?? 0) > 0)) return null;
  const kfInfo = extractSpatialKeyframes(item.keyframes, item.transform, item.durationInFrames, zoomSpec);
  if (kfInfo.unsupported) return null;
  const dynamicTransform = (kfInfo.hasSpatialMotion || zoomSpec)
    ? { keyframes: kfInfo.cleanKfs, ...(zoomSpec ? { zoom: zoomSpec } : {}), durationInFrames: item.durationInFrames }
    : null;
  const clipMask = resolveBaseClipMask(item.mask, width, height);
  if (clipMask?.unsupported) return null;
  const localGaussianBlurs = resolveBaseClipEffects(item.effects);
  if (localGaussianBlurs?.unsupported) return null;
  const filters = resolveBaseFilters(item.filters);
  if (filters?.unsupported) return null;
  const videoShadow = resolveVideoDropShadow(item.props, transform, clipMask);
  if (videoShadow?.unsupported || (videoShadow?.shadow && dynamicTransform)) return null;
  const visualFade = rawVisualFade && (rawVisualFade.fadeIn || rawVisualFade.fadeOut)
    ? { ...(rawVisualFade.fadeIn ? { fadeIn: rawVisualFade.fadeIn } : {}), ...(rawVisualFade.fadeOut ? { fadeOut: rawVisualFade.fadeOut } : {}) }
    : null;
  return {
    item,
    isGif: true,
    animatedFrames: item.durationInFrames,
    rate,
    transform,
    filters,
    visualFade,
    localGaussianBlurs,
    clipMask,
    ...(dynamicTransform ? { dynamicTransform } : {}),
    ...(videoShadow?.shadow ? { dropShadow: videoShadow.shadow } : {}),
  };
}

function collectHeavyOverlayWarnings(state, rangeStart, rangeEnd, timelineFps, mgTimingSummary, promotedIds = new Set()) {
  const warnings = [];
  const tracks = state?.tracks ?? {};
  const safeFps = Math.max(1, timelineFps);
  const items = state?.items ?? [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    if (tracks[item.track]?.hidden || item.pictureDisabled === true) continue;
    if (!integer(item.startFrame) || !integer(item.durationInFrames, 1)) continue;
    const s = Math.max(rangeStart, item.startFrame);
    const e = Math.min(rangeEnd, item.startFrame + item.durationInFrames);
    if (e <= s) continue;

    let animatedFrames = 0;
    if (item.kind === 'motion-graphic') {
      const mgEntry = mgTimingSummary?.byItemId?.[item.id];
      if (!mgEntry) continue;
      for (const [a, b] of mgEntry.animatedRanges ?? []) {
        const clippedStart = Math.max(s, a);
        const clippedEnd = Math.min(e, b);
        if (clippedEnd > clippedStart) animatedFrames += (clippedEnd - clippedStart);
      }
    } else if (item.kind === 'text' && !promotedIds.has(item.id)) {
      const isLowerThird = item.props?.textStylePreset === 'lower-third';
      const ent = item.props?.entrance ?? (isLowerThird ? 'slide-left' : 'none');
      const ex = item.props?.exit ?? (isLowerThird ? 'fade' : 'none');
      const dur = item.durationInFrames;
      if (ent !== 'none') animatedFrames += Math.min(dur, Math.max(1, Math.round(Number(item.props?.entranceFrames ?? 12))));
      if (ex !== 'none') animatedFrames += Math.min(dur, Math.max(1, Math.round(Number(item.props?.exitFrames ?? (isLowerThird ? 8 : 12)))));
      if (item.props?.strikeAnimated === true || item.props?.textStylePreset === 'refute-strike') {
        const rawDur = Number(item.props?.strikeDurationSec ?? 0.35);
        animatedFrames += Math.max(1, Math.ceil((Number.isFinite(rawDur) ? rawDur : 0.35) * safeFps));
      }
    }
    if (animatedFrames >= 300) {
      warnings.push({
        id: item.id,
        name: item.name || (item.kind === 'motion-graphic' ? '动态图表/动画组件' : '动态文字层'),
        kind: item.kind,
        animatedFrames,
        animatedSeconds: Number((animatedFrames / safeFps).toFixed(1)),
      });
    }
  }
  warnings.sort((a, b) => b.animatedFrames - a.animatedFrames);
  return warnings.slice(0, 8);
}

/**
 * Derive unified preflight summary from a planned `planOverlayHybridExport` (and optional probe result).
 * Guarantees identical route classification and compat span details between UI preflight and actual export.
 */
export function summarizeExportPreflight({
  state: rawState,
  project,
  timelineId,
  codec = 'h264',
  fps = 30,
  frameRange,
  scale = 1,
  hybridPlan,
  fallbackReason,
  probeStatus,
  mgTimingSummary,
} = {}) {
  const state = resolveBaseTimelineState({ state: rawState, project, timelineId }) ?? rawState;
  const timelineFps = Math.max(1, Number(state?.fps || fps || 30));
  const rawEnd = Math.max(
    timelineFps,
    (state?.items ?? []).reduce((max, it) => Math.max(max, (it?.startFrame ?? 0) + (it?.durationInFrames ?? 0)), 0),
  );
  const [from, to] = Array.isArray(frameRange) && frameRange.length === 2
    ? [Math.max(0, Math.floor(frameRange[0])), Math.min(rawEnd - 1, Math.floor(frameRange[1]))]
    : [0, rawEnd - 1];
  const totalFrames = Math.max(1, to >= from ? (to - from + 1) : rawEnd);
  const expandedForSummary = expandTimelineSequencesForExport(state, project, from, to + 1);
  const animatedCaptionWarning = hasAnimatedCaptionPreset(expandedForSummary.state, timelineFps, totalFrames);

  if (codec !== 'h264') {
    return {
      mode: 'compat',
      totalFrames,
      compatFrames: totalFrames,
      compatSeconds: Number((totalFrames / timelineFps).toFixed(1)),
      reasons: ['render-mode'],
      spanDetails: [],
      animatedCaptionWarning: false,
      heavyOverlayWarnings: [],
      ...(probeStatus ? { probeStatus } : {}),
    };
  }

  const plan = hybridPlan !== undefined
    ? hybridPlan
    : fallbackReason
      ? null
      : planOverlayHybridExport({
          state,
          project,
          timelineId,
          codec,
          scale,
          frameRange,
          allowCompatSpans: true,
        });

  const promotedIds = new Set([
    ...((plan?.overlaySprites ?? []).map((sp) => sp.spriteKey ?? sp.id)),
    ...((plan?.overlayVideos ?? []).map((ov) => ov.id)),
  ]);
  const heavyOverlayWarnings = collectHeavyOverlayWarnings(
    plan?.state ?? expandedForSummary.state,
    from,
    to + 1,
    timelineFps,
    mgTimingSummary,
    promotedIds,
  );

  if (!plan?.eligible) {
    const reasons = plan?.compatReasons?.length
      ? [...plan.compatReasons]
      : fallbackReason
        ? [fallbackReason]
        : plan?.reason
          ? [plan.reason]
          : ['render-mode'];
    return {
      mode: 'compat',
      totalFrames,
      compatFrames: totalFrames,
      compatSeconds: Number((totalFrames / timelineFps).toFixed(1)),
      reasons,
      spanDetails: plan?.compatSpans?.length ? formatCompatSpanDetails(plan.compatSpans, timelineFps) : [],
      animatedCaptionWarning,
      heavyOverlayWarnings,
      ...(probeStatus ? { probeStatus } : {}),
    };
  }

  const compatFrames = plan.compatFrames ?? 0;
  const spanDetails = formatCompatSpanDetails(plan.compatSpans ?? [], timelineFps);
  const reasons = [...(plan.compatReasons ?? [])];
  const mode = compatFrames === 0 ? 'fast' : 'segmented';
  return {
    mode,
    totalFrames: plan.frames ?? totalFrames,
    compatFrames,
    compatSeconds: Number((compatFrames / timelineFps).toFixed(1)),
    reasons,
    spanDetails,
    animatedCaptionWarning,
    heavyOverlayWarnings,
    ...(probeStatus ? { probeStatus } : {}),
  };
}
