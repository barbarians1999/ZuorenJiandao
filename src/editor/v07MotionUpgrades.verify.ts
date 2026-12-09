import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { appearanceAt } from './clipFade';
import { FILTER_KEYFRAME_PROPS } from './keyframeRegistry';
import { keyframeResetBatch } from './keyframeReset';
import { quantizeLocalFrame } from './posterizeTime';
import {
  createTimelineDuckingResolver,
  extractSpeechIntervals,
  sampleSidechainDuckGain,
} from './audioDucking';
import { hasActiveLayerEffects } from './layerStyling';
import { isUniversalTextureFxEligibleItem, isUniversalTextureFxId } from './universalTextureFx';
import { buildCustomPathGeometry, validateVectorShapeProps } from './vectorShapes';
import type { TimelineItem, TimelineState } from './types';
import { parseTransformArg } from '../agent/tools/edit-item-visual';
import { staticEffectPreviewStatus } from '../gl/previewAdapter';
import { EXPLAINER_TEMPLATES } from '../library/explainerTemplates';
import { compileAudioSchedule } from '../../shared/timeline-media-schedule.mjs';
// @ts-expect-error untyped mjs helper
import { planDirectCutExport } from '../../remotion/direct-cut.mjs';

// 1. 2.5D perspective / tilt / skew & filter keyframes
{
  const neutral: TimelineItem = {
    id: 'img-neutral',
    name: 'Neutral',
    kind: 'image',
    track: 'V1',
    startFrame: 0,
    durationInFrames: 90,
    src: '/media/a.png',
    transform: { x: 10, y: 20, scale: 1.1 },
  };
  const neutralApp = appearanceAt(neutral, 0, false);
  assert.ok(!(neutralApp.foregroundStyle.transform ?? '').includes('perspective('),
    '2D-only transform keeps fast legacy CSS transform without perspective');
  assert.equal(neutralApp.foregroundStyle.filter, undefined);

  const tilted: TimelineItem = {
    ...neutral,
    id: 'img-tilted',
    transform: { x: 0, y: 0, perspective: 800, rotateX: 0, rotateY: -20, skewX: 4, skewY: -2 },
    keyframes: {
      rotateX: [
        { frame: 0, value: 0 },
        { frame: 30, value: 20 },
      ],
      brightness: [
        { frame: 0, value: 0.6 },
        { frame: 30, value: 1.4 },
      ],
      blur: [
        { frame: 0, value: 0 },
        { frame: 30, value: 10 },
      ],
    },
  };
  const mid = appearanceAt(tilted, 15, false);
  const tr = mid.foregroundStyle.transform ?? '';
  const fl = mid.foregroundStyle.filter ?? '';
  assert.ok(tr.includes('perspective(800px)'), 'includes perspective');
  assert.ok(tr.includes('rotateX(10deg)'), 'interpolates rotateX');
  assert.ok(tr.includes('rotateY(-20deg)'), 'applies rotateY');
  assert.ok(tr.includes('skew(4deg, -2deg)'), 'applies skewX/skewY');
  assert.ok(fl.includes('brightness(1)') || fl.includes('brightness(1.0'), 'interpolates filter brightness');
  assert.ok(fl.includes('blur(5px)'), 'interpolates filter blur');

  const validT = parseTransformArg({ perspective: 800, rotateX: 25, skewX: 10 }, { width: 1920, height: 1080 });
  assert.ok(validT.transform, 'parseTransformArg accepts valid 2.5D transform values');
  assert.equal(validT.transform!.perspective, 800);
  assert.equal(validT.transform!.rotateX, 25);
  assert.equal(validT.transform!.skewX, 10);
  const badT = parseTransformArg({ perspective: 150 }, { width: 1920, height: 1080 });
  assert.ok(badT.error, 'parseTransformArg rejects out-of-range perspective');

  const reset = keyframeResetBatch('img-tilted', FILTER_KEYFRAME_PROPS);
  assert.ok(reset.actions.some((a) => a.type === 'setFilters'), 'resetting filter keyframes emits setFilters neutral patch');
}

// 2. Layer posterizeFps quantization + Direct-Cut refusal on v0.7 features
{
  assert.equal(quantizeLocalFrame(5, 30, undefined), 5);
  assert.equal(quantizeLocalFrame(0, 30, 12), 0);
  assert.equal(quantizeLocalFrame(1, 30, 12), 0);
  assert.equal(quantizeLocalFrame(2, 30, 12), 0);
  assert.equal(quantizeLocalFrame(3, 30, 12), 3);
  assert.equal(quantizeLocalFrame(4, 30, 12), 3);
  assert.equal(quantizeLocalFrame(6, 30, 12), 5);

  const stateWithTilt = {
    fps: 30,
    width: 1920,
    height: 1080,
    items: [{
      id: 'v1',
      name: 'v1',
      kind: 'video',
      track: 'V1',
      src: '/media/sample.mp4',
      startFrame: 0,
      srcInFrame: 0,
      durationInFrames: 60,
      width: 1920,
      height: 1080,
      transform: { rotateY: 15 },
    }],
  };
  assert.equal(planDirectCutExport({ state: stateWithTilt }).eligible, false, 'direct-cut refuses 2.5D tilted clips');
}

// 3. Universal print & film texture FX
{
  const shaderEffectsSrc = readFileSync(new URL('../gl/fx/shaderEffects.ts', import.meta.url), 'utf8');
  assert.ok(shaderEffectsSrc.includes("key: 'flicker'") && shaderEffectsSrc.includes("key: 'warmth'"),
    'film grain shader definition includes flicker and warmth controls');
  const universalIds = ['builtin:fx-film-grain', 'builtin:fx-halftone-print', 'builtin:fx-archival-vignette', 'builtin:fx-ink-roughen'] as const;
  const mockRegistry = Object.fromEntries(universalIds.map((id) => [id, {}]));
  for (const id of universalIds) {
    assert.ok(shaderEffectsSrc.includes(`'${id}'`), `registered ${id} in shaderEffects`);
    assert.ok(isUniversalTextureFxId(id), `marked universal ${id}`);
  }
  assert.equal(isUniversalTextureFxEligibleItem({ kind: 'text' }), true);
  assert.equal(isUniversalTextureFxEligibleItem({ kind: 'solid' }), true);
  assert.equal(isUniversalTextureFxEligibleItem({ kind: 'sequence' }), true);
  assert.equal(isUniversalTextureFxEligibleItem({ kind: 'audio' }), false);
  assert.equal(hasActiveLayerEffects({ kind: 'text', effects: [{ id: 'f1', assetId: 'builtin:fx-halftone-print', overrides: {} }] }), true);

  const status = staticEffectPreviewStatus({
    targetId: 't1',
    effects: [{ assetId: 'builtin:fx-halftone-print' }],
    registeredEffects: mockRegistry,
    texturable: false,
  });
  assert.equal(status, null, 'universal texture FX on non-raster layers produces no unsupported-FX fallback status');
}

// 4. Vector custom path + Map route explainer kit
{
  const pathErr = validateVectorShapeProps({
    shapeKind: 'path',
    pathPoints: [[0.1, 0.2], [0.5, 0.3], [0.85, 0.75]],
    pathSmooth: true,
    showEndArrow: true,
    showHeadDot: true,
  });
  assert.equal(pathErr, null);
  const geom = buildCustomPathGeometry([[0.1, 0.2], [0.5, 0.3], [0.85, 0.75]], 1920, 1080, true);
  assert.ok(geom.d.startsWith('M ') && geom.totalLen > 100, 'builds curved spline SVG path');
  assert.ok(EXPLAINER_TEMPLATES.some((t) => t.id === 'zuoren-explainer-map-route'), 'registers zuoren-explainer-map-route kit');
}

// 5. Smooth sidechain audio ducking with transcript word pauses & compileAudioSchedule
{
  const voiceClip: TimelineItem = {
    id: 'voice1',
    name: 'Voice',
    kind: 'audio',
    track: 'A1',
    src: '/media/voice.wav',
    startFrame: 0,
    durationInFrames: 120,
    transcript: [
      { text: '句一', start: 500, end: 1000 },
      { text: '紧接', start: 1120, end: 1500 },
      { text: '停顿后', start: 2200, end: 2700 },
    ],
  };
  const intervals = extractSpeechIntervals([voiceClip], 30);
  assert.equal(intervals.length, 2, 'merges short intra-phrase pauses (<280ms) while preserving long pauses (>=280ms)');
  assert.equal(intervals[0]![0], 15);
  assert.equal(intervals[0]![1], 45);
  assert.equal(intervals[1]![0], 66);
  assert.equal(intervals[1]![1], 81);

  const midSpeech = sampleSidechainDuckGain(intervals, 30, 30, { duckDb: -10, attackMs: 120, releaseMs: 350 });
  const expectedFloor = 10 ** (-10 / 20);
  assert.ok(Math.abs(midSpeech - expectedFloor) < 1e-4, 'reaches full duck depth during active speech');
  const inPause = sampleSidechainDuckGain(intervals, 58, 30, { duckDb: -10, attackMs: 120, releaseMs: 350 });
  assert.ok(inPause > midSpeech * 1.4, 'releases smoothly upward during pause');

  const bgmClip: TimelineItem = {
    id: 'bgm1',
    name: 'BGM',
    kind: 'audio',
    track: 'A2',
    src: '/media/bgm.wav',
    startFrame: 0,
    durationInFrames: 120,
    duckByTrack: 'A1',
    duckDb: -10,
    duckAttackMs: 120,
    duckReleaseMs: 350,
  };
  const state: TimelineState = {
    fps: 30,
    width: 1920,
    height: 1080,
    selectedId: null,
    trackOrder: ['A1', 'A2'],
    tracks: {
      A1: { kind: 'audio', role: 'anchor' },
      A2: { kind: 'audio', role: 'follower', audioRouting: { duckDepthDb: -18 } },
    },
    items: [voiceClip, bgmClip],
  };
  const resolver = createTimelineDuckingResolver(state);
  assert.ok(Math.abs(resolver.itemDuckGain(bgmClip, 30) - expectedFloor) < 1e-4, 'clip-level duckDb overrides track without double-ducking');
  const scheduled = compileAudioSchedule(state);
  const bgmSeg = scheduled.audioSegments.find((s) => s.itemId === 'bgm1');
  assert.ok(bgmSeg && bgmSeg.duckIntervals?.length === 2, 'compileAudioSchedule emits speech-pause duckIntervals');
  assert.ok((bgmSeg!.duckAttackSec ?? 0) > 0 && (bgmSeg!.duckReleaseSec ?? 0) > 0, 'compileAudioSchedule emits smooth attack/release seconds');
}

console.log('✓ v07MotionUpgrades: 2.5D transform, filter keyframes, posterizeFps, universal FX, path/map kit, and smooth sidechain ducking verified');
