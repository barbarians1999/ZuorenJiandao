import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildTextStrokeFilterModel } from './textStroke';
import { hasPotentialCameraRig, createVirtualCameraItem } from './virtualCamera';
import type { TimelineItem } from './types';
import { CAPTION_STYLE_BY_ID } from '../captions/styles';
import { canHoistCaptionStrokeFilter, captionNeedsWordActiveState } from '../captions/renderStyles';
import { gaussianBlurDefinition } from '../gl/fx/gaussianBlur';
import { fxPasses } from '../gl/fx/uniforms';
import { orderPreviewVideoSources } from '../media/previewMedia';

// 1. Preview vs export text stroke primitive budget
const previewStroke = buildTextStrokeFilterModel({ widthPx: 10, color: '#000', quality: 'preview' });
const highStroke = buildTextStrokeFilterModel({ widthPx: 10, color: '#000', quality: 'high' });
assert.ok(previewStroke && highStroke);
assert.equal(previewStroke.preGate, null, 'preview stroke must skip preGate');
assert.equal(previewStroke.aa, null, 'preview stroke must skip Gaussian AA');
const previewOffsetCount = previewStroke.stages.reduce((sum, stage) => sum + stage.offsets.length, 0);
const highOffsetCount = highStroke.stages.reduce((sum, stage) => sum + stage.offsets.length, 0);
assert.ok(previewOffsetCount <= 16, `preview stroke offsets (${previewOffsetCount}) must stay <= 16`);
assert.ok(highOffsetCount > previewOffsetCount, 'export-grade stroke retains higher-precision stages');

// 2. Caption line-level stroke hoisting & idle-frame invariants
assert.equal(canHoistCaptionStrokeFilter({ ...CAPTION_STYLE_BY_ID.plain, strokeWidth: 10 }, 'none'), true);
assert.equal(canHoistCaptionStrokeFilter(CAPTION_STYLE_BY_ID['bold-outline'], 'none'), true);
assert.equal(canHoistCaptionStrokeFilter(CAPTION_STYLE_BY_ID.story, 'none'), true);
assert.equal(canHoistCaptionStrokeFilter(CAPTION_STYLE_BY_ID['black-bar'], 'none'), false);
assert.equal(canHoistCaptionStrokeFilter(CAPTION_STYLE_BY_ID.bili, 'none'), false);
assert.equal(canHoistCaptionStrokeFilter(CAPTION_STYLE_BY_ID.plain, 'pop'), false);
assert.equal(captionNeedsWordActiveState(CAPTION_STYLE_BY_ID.plain), false);
assert.equal(captionNeedsWordActiveState(CAPTION_STYLE_BY_ID['bold-outline']), false);
assert.equal(captionNeedsWordActiveState(CAPTION_STYLE_BY_ID.story), true);
assert.equal(captionNeedsWordActiveState(CAPTION_STYLE_BY_ID.bili), true);

// 3. Multi-region local Gaussian blur fusion budget (3 regions share 2 blur passes)
const blurDef = gaussianBlurDefinition('copy', 'composite');
const fused = fxPasses([
  { def: blurDef, overrides: { strength: 100, center_x: 0.88, center_y: 0.06 } },
  { def: blurDef, overrides: { strength: 100, center_x: 0.18, center_y: 0.12 } },
  { def: blurDef, overrides: { strength: 100, center_x: 0.5, center_y: 0.91 } },
], 0);
assert.ok(fused.length <= 6, `3 same-strength local Gaussian blurs must fuse into <= 6 passes (got ${fused.length})`);
const blurPasses = fused.filter((pass) => Array.isArray(pass.uniforms?.u_direction));
assert.equal(blurPasses.length, 2, '3 same-strength local Gaussian blurs must run only 2 directional blur passes');

// 4. Playhead-prioritized preview proxy ordering & zero-cost virtual camera skip
const sampleItems: TimelineItem[] = Array.from({ length: 120 }, (_, index) => ({
  id: `item-${index}`,
  name: `clip-${index}`,
  kind: 'video',
  track: 'V1',
  src: `/media/uploads/${index === 1 ? 'f68da4dc' : `000${index}`}.mp4`,
  startFrame: index * 300,
  durationInFrames: 300,
}));
const ordered = orderPreviewVideoSources(sampleItems, 350);
assert.equal(ordered[0], '/media/uploads/f68da4dc.mp4', 'playhead-active large clip ranks first regardless of UUID order');

const noCamState = { items: sampleItems, trackOrder: ['V1'] };
assert.equal(hasPotentialCameraRig(noCamState, sampleItems[0]!), false, 'timelines without cameras/parents skip camera rig');

const withCamState = {
  items: [
    ...sampleItems,
    createVirtualCameraItem({ id: 'cam-1', track: 'V2', startFrame: 0, durationInFrames: 600, scope: 'all-below' }),
  ],
  trackOrder: ['V2', 'V1'],
};
assert.equal(hasPotentialCameraRig(withCamState, sampleItems[0]!), true, 'all-below virtual camera activates rig');

// 5. Structural guard: CameraRiggedSurface and LayerEffectsSurface keep zero-cost / preview fast paths
const cameraSurfaceSrc = readFileSync(resolve('src/editor/CameraRiggedSurface.tsx'), 'utf8');
assert.match(cameraSurfaceSrc, /hasPotentialCameraRig\(/, 'CameraRiggedSurface must short-circuit via hasPotentialCameraRig before useCurrentFrame');
const layerFxSrc = readFileSync(resolve('src/editor/LayerEffectsSurface.tsx'), 'utf8');
assert.match(layerFxSrc, /getRemotionEnvironment\(\)\.isRendering/, 'LayerEffectsSurface must separate preview vs export outline quality');

console.log('playbackPerformanceBudget.verify: all 5 playback hot-path budget gates passed');
