import assert from 'node:assert/strict';
import {
  createClipMaskPreset,
  normalizeClipMask,
  resolveMaskAt,
  TORN_PAPER_MASK_DATA_URL,
  TV_WINDOW_MASK_DATA_URL,
} from './clipMask';
import { appearanceAt } from './clipFade';
import {
  CLIP_BLEND_MODES,
  hasActiveLayerEffects,
  isValidClipBlendMode,
  resolveLayerStyling,
  validateLayerStylingProps,
} from './layerStyling';
import { easeProgress, isValidEasing, sampleKeyframes } from './keyframes';
import {
  prepareTextPropPatch,
  resolveTextStyle,
  TITLE_ANIMATIONS,
  titleAnimationStyle,
  titleWords,
  validateTextClipProps,
} from './textStyles';
import {
  createVirtualCameraItem,
  isVirtualCameraItem,
  resolveItemCameraRigAt,
  validateVirtualCameraProps,
} from './virtualCamera';
import type { TimelineItem, TimelineState } from './types';
import { previewCandidateGeometry } from '../components/preview/previewTransform';
import { previewMaskPoint } from '../components/preview/previewMask';
import { validateAuthoredAdd } from '../agent/tools/edit-item-generic';
import { collectActiveCameraControllers, planOverlayHybridExport } from '../../shared/export-route-plan.mjs';
// @ts-expect-error — plain .mjs module has no .d.ts
import { buildOverlayOnlyState, buildSparseOverlayPlan } from '../../remotion/overlay-hybrid.mjs';
// @ts-expect-error — plain .mjs module has no .d.ts
import { timelineStillOptions } from '../../remotion/render-contract.mjs';
import {
  normalizeHeadlessFrameFormat,
  resolveHeadlessFrameIndices,
} from '../../server/headless-frame-export.ts';
import { parseDesktopHeadlessCli } from '../../desktop/headless-cli';

// 1. Arbitrary shape & image masks + keyframe interpolation
const slanted = createClipMaskPreset('slant-left');
assert.equal(slanted.type, 'polygon');
assert.equal(slanted.points?.length, 4);
const tvMask = normalizeClipMask({
  type: 'image',
  x: 0.1,
  y: 0.1,
  width: 0.8,
  height: 0.8,
  maskSrc: TV_WINDOW_MASK_DATA_URL,
  maskChannel: 'luminance',
  invert: true,
});
assert.ok(tvMask && tvMask.type === 'image' && tvMask.invert === true);
assert.ok(TORN_PAPER_MASK_DATA_URL.startsWith('data:image/svg+xml'));

const animatedPolyItem: TimelineItem = {
  id: 'poly-1',
  track: 'V1',
  startFrame: 0,
  durationInFrames: 60,
  name: '斜切画面',
  kind: 'solid',
  props: { color: '#ff0000' },
  mask: slanted,
  keyframes: {
    maskX: [
      { frame: 0, value: slanted.x, easing: 'expoOut' },
      { frame: 30, value: 0.35 },
    ],
  },
};
const resolvedMidPoly = resolveMaskAt(animatedPolyItem, 15, { width: 1920, height: 1080 });
assert.ok(resolvedMidPoly && resolvedMidPoly.type === 'polygon');
assert.ok(resolvedMidPoly.x > slanted.x, 'polygon maskX should animate toward target keyframe');
assert.equal(resolvedMidPoly.points?.length, 4);

// Legacy rectangle compatibility
const legacyRect = normalizeClipMask({ type: 'rectangle', x: 0.1, y: 0.2, width: 0.5, height: 0.6, feather: 0 });
assert.deepEqual(legacyRect, { type: 'rectangle', x: 0.1, y: 0.2, width: 0.5, height: 0.6, feather: 0 });

// 2. Universal layer shadow, outline & blend modes
for (const mode of ['normal', 'multiply', 'screen', 'overlay', 'luminosity'] as const) {
  assert.ok(CLIP_BLEND_MODES.some((entry) => entry.id === mode));
  assert.equal(isValidClipBlendMode(mode), true);
}
assert.equal(isValidClipBlendMode('invalid-blend'), false);

const styledItem: TimelineItem = {
  id: 'card-1',
  track: 'V2',
  startFrame: 0,
  durationInFrames: 90,
  name: '相纸卡片',
  kind: 'image',
  src: '/media/test.png',
  transform: { blendMode: 'multiply' },
  props: {
    layerShadowEnabled: true,
    layerShadowColor: '#120d0a',
    layerShadowOpacity: 50,
    layerShadowBlur: 24,
    layerShadowOffsetX: 6,
    layerShadowOffsetY: 14,
    layerOutlineEnabled: true,
    layerOutlineStyle: 'torn-paper',
    layerOutlineColor: '#f8f5ee',
    layerOutlineWidth: 10,
    layerOutlineOpacity: 95,
  },
};
assert.equal(validateLayerStylingProps(styledItem.props!), null);
assert.equal(hasActiveLayerEffects(styledItem), true);
const resolvedStyle = resolveLayerStyling(styledItem);
assert.equal(resolvedStyle.outline.style, 'torn-paper');
assert.equal(resolvedStyle.shadow.offsetX, 6);

// 3. Keyframe easing curves & text mask entrances
for (const easing of ['expoOut', 'cubicIn', 'quartInOut', 'springOut', [0.2, 0.9, 0.2, 1]] as const) {
  assert.equal(isValidEasing(easing), true);
}
const expoMid = easeProgress(0.25, 'expoOut');
assert.ok(expoMid > 0.7, `expoOut should launch rapidly; got ${expoMid}`);
const cubicInMid = easeProgress(0.25, 'cubicIn');
assert.ok(cubicInMid < 0.1, `cubicIn should accelerate slowly at start; got ${cubicInMid}`);
const quartMid = sampleKeyframes([
  { frame: 0, value: 0, easing: 'quartInOut' },
  { frame: 60, value: 100 },
], 30);
assert.ok(Math.abs(quartMid - 50) < 1e-6);

assert.ok(TITLE_ANIMATIONS.some((a) => a.id === 'baseline-up'));
assert.ok(TITLE_ANIMATIONS.some((a) => a.id === 'word-stagger'));
assert.ok(TITLE_ANIMATIONS.some((a) => a.id === 'highlighter'));
const hlStyle = titleAnimationStyle('highlighter', 0.35, 0);
assert.ok(typeof hlStyle.opacity === 'number' && hlStyle.opacity < 1, 'highlighter entrance should ramp opacity cleanly');
assert.ok(titleWords('你好 世界 test').length >= 3);

const hlProps = prepareTextPropPatch(undefined, { textStylePreset: 'highlighter-mark', highlightStartSec: 0.2, highlightDurationSec: 0.5 });
assert.equal(validateTextClipProps(hlProps), null);
const hlResolved = resolveTextStyle(hlProps);
assert.equal(hlResolved.highlightAnimated, true);

// 4. Virtual camera & 2.5D parallax rigging + cycle safety + preview/export parity
const cam = createVirtualCameraItem({
  id: 'cam-1',
  track: 'V3',
  startFrame: 0,
  durationInFrames: 90,
  scope: 'all-below',
  preset: 'gallery-pan',
});
assert.equal(isVirtualCameraItem(cam), true);
assert.equal(validateVirtualCameraProps(cam.props!), null);
// Override cam keyframes to simple known linear shift at frame 45
cam.keyframes = {
  x: [
    { frame: 0, value: 0 },
    { frame: 60, value: 10 },
  ],
  scale: [
    { frame: 0, value: 1 },
    { frame: 60, value: 1.2 },
  ],
};

const bgItem: TimelineItem = {
  id: 'bg-layer',
  track: 'V1',
  startFrame: 0,
  durationInFrames: 90,
  name: '远景',
  kind: 'solid',
  props: { color: '#222222' },
  transform: { parallax: 0.5 },
};
const fgItem: TimelineItem = {
  id: 'fg-layer',
  track: 'V2',
  startFrame: 0,
  durationInFrames: 90,
  name: '前景',
  kind: 'text',
  props: { text: '标题' },
  transform: { parentId: cam.id, parallax: 1.2 },
  mask: { type: 'circle', x: 0.25, y: 0.25, width: 0.5, height: 0.5, feather: 0 },
};
const hudItem: TimelineItem = {
  id: 'hud-layer',
  track: 'V2',
  startFrame: 0,
  durationInFrames: 90,
  name: 'HUD锁定',
  kind: 'text',
  props: { text: 'HUD' },
  transform: { parallax: 0 },
};
const cycA: TimelineItem = {
  id: 'cyc-a',
  track: 'V1',
  startFrame: 0,
  durationInFrames: 30,
  name: 'cycA',
  kind: 'solid',
  transform: { parentId: 'cyc-b' },
};
const cycB: TimelineItem = {
  id: 'cyc-b',
  track: 'V1',
  startFrame: 0,
  durationInFrames: 30,
  name: 'cycB',
  kind: 'solid',
  transform: { parentId: 'cyc-a' },
};

const rigState: TimelineState = {
  fps: 30,
  width: 1920,
  height: 1080,
  selectedId: null,
  trackOrder: ['V3', 'V2', 'V1'],
  tracks: {
    V3: { kind: 'video', visualRole: 'effect' },
    V2: { kind: 'video' },
    V1: { kind: 'video' },
  },
  items: [cam, fgItem, hudItem, bgItem, cycA, cycB],
};

const bgRig = resolveItemCameraRigAt(rigState, bgItem, 30); // cam is at +5%, 1.1x -> parallax 0.5 => +2.5%, 1.05x
assert.equal(bgRig.surfaces.length, 1);
assert.ok(Math.abs(bgRig.surfaces[0]!.x - 2.5) < 1e-4);
assert.ok(Math.abs(bgRig.surfaces[0]!.scaleX - 1.05) < 1e-4);

const fgRig = resolveItemCameraRigAt(rigState, fgItem, 30); // cam +5%, 1.1x -> parallax 1.2 => +6%, 1.12x (no double-apply despite all-below)
assert.equal(fgRig.surfaces.length, 1);
assert.ok(Math.abs(fgRig.surfaces[0]!.x - 6) < 1e-4);
assert.ok(Math.abs(fgRig.surfaces[0]!.scaleX - 1.12) < 1e-4);

const hudRig = resolveItemCameraRigAt(rigState, hudItem, 30);
assert.equal(hudRig.surfaces.length, 0);

// Cycle safety guard
const cycRig = resolveItemCameraRigAt(rigState, cycA, 15);
assert.ok(Array.isArray(cycRig.surfaces));

// Preview geometry & mask point include rig transform when TimelineState is passed
const geoWithCam = previewCandidateGeometry(rigState, {
  item: fgItem,
  localFrame: 30,
  transform: { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, rotation: 0 },
});
assert.ok(geoWithCam.center.x > 1920 / 2 + 50, `preview center should reflect camera +6% pan: ${geoWithCam.center.x}`);

const mappedCenter = previewMaskPoint(rigState, fgItem, 30, { x: 1920 / 2, y: 1080 / 2 });
assert.ok(mappedCenter && Math.abs(mappedCenter.x - (1920 / 2 + 0.06 * 1920)) < 1e-2);
assert.ok(appearanceAt(fgItem, 30, false, { width: 1920, height: 1080 }));

// Export planner & overlay hybrid keep camera rig active for video/overlay
const videoState: TimelineState = {
  ...rigState,
  items: [
    cam,
    fgItem,
    {
      id: 'vid-1',
      track: 'V1',
      startFrame: 0,
      durationInFrames: 90,
      name: '主视频',
      kind: 'video',
      src: '/media/uploads/sample.mp4',
      srcInFrame: 0,
      width: 1920,
      height: 1080,
    },
    {
      id: 'vid-2',
      track: 'V1',
      startFrame: 90,
      durationInFrames: 120,
      name: '后续视频',
      kind: 'video',
      src: '/media/uploads/sample2.mp4',
      srcInFrame: 0,
      width: 1920,
      height: 1080,
    },
  ],
};
assert.equal(collectActiveCameraControllers(videoState, videoState.items[2]!).length, 1);
assert.equal(collectActiveCameraControllers(videoState, videoState.items[3]!).length, 0);
const hybridPlan = planOverlayHybridExport({
  state: videoState,
  codec: 'h264',
  allowCompatSpans: true,
});
assert.equal(hybridPlan.eligible, true, `unexpected hybrid refusal: ${hybridPlan.reason}`);
assert.ok(hybridPlan.compatSpans?.some((span) => span.reasons.includes('virtual-camera')));

const overlayState = buildOverlayOnlyState(videoState, []);
const camInOverlay = overlayState.items.find((x: TimelineItem) => x.id === cam.id);
assert.equal(camInOverlay?.track, 'V3', 'virtual camera must remain on non-hidden track in buildOverlayOnlyState');
const sparsePlan = buildSparseOverlayPlan(overlayState, 0, 90);
assert.ok(sparsePlan.framesToRender.length > 50, `camera-rigged overlay should sample animated frames: got ${sparsePlan.framesToRender.length}`);

// MCP camera authored add validation
const camAdd = validateAuthoredAdd(rigState, {
  type: 'camera',
  cameraPreset: 'slow-push',
  cameraScope: 'bound',
  durationInFrames: 60,
});
assert.equal(camAdd.ok, true);
assert.equal(camAdd.kind, 'solid');
assert.equal((camAdd.props as Record<string, unknown>)?.cameraRig, true);

// 5. Headless frame extraction helpers & CLI flags
assert.deepEqual(normalizeHeadlessFrameFormat('png'), { ext: 'png', remotionImageFormat: 'png' });
assert.deepEqual(normalizeHeadlessFrameFormat('jpg'), { ext: 'jpg', remotionImageFormat: 'jpeg' });
assert.deepEqual(timelineStillOptions({ width: 1920, frameCount: 2, fullResolution: true, imageFormat: 'png' }), { scale: 1 });
assert.deepEqual(resolveHeadlessFrameIndices({ seconds: [0, 1.5, 99] }, 90, 30), [0, 45, 89]);

const cliRender = parseDesktopHeadlessCli(['--render-frames', '--project', 'proj1', '--seconds', '1,2.5', '--format', 'png', '--grid']);
assert.equal(cliRender.mode, 'render-frames');
if (cliRender.mode === 'render-frames') {
  assert.equal(cliRender.request.projectId, 'proj1');
  assert.deepEqual(cliRender.request.seconds, [1, 2.5]);
  assert.equal(cliRender.request.format, 'png');
  assert.equal(cliRender.request.grid, true);
}
assert.deepEqual(parseDesktopHeadlessCli(['--background']), { mode: 'background' });

console.log('creativeStudioUpgrades verify OK');
