import assert from 'node:assert/strict';
import { analyzeExportRoutePreflight } from './exportPreflight';
import type { TimelineState } from '../editor/types';

const baseState = (): TimelineState => ({
  fps: 30,
  width: 1920,
  height: 1080,
  selectedId: null,
  trackOrder: ['C1', 'T1', 'M1', 'V2', 'V1', 'A1'],
  tracks: {
    C1: { kind: 'caption', captions: { enabled: true, template: 'plain', pacing: 'phrase', words: [] } },
    T1: { kind: 'video', visualRole: 'text' },
    M1: { kind: 'video', visualRole: 'effect' },
    V2: { kind: 'video' },
    V1: { kind: 'video' },
    A1: { kind: 'audio', role: 'anchor' },
  },
  items: [
    {
      id: 'v1', name: 'v1', kind: 'video', track: 'V1', startFrame: 0, durationInFrames: 150,
      src: '/media/uploads/a.mp4', srcInFrame: 0, fadeInFrames: 8,
      mask: { type: 'ellipse', x: 0.1, y: 0.1, width: 0.8, height: 0.8, feather: 0.05 },
      effects: [
        { id: 'gb', assetId: 'builtin:fx-local-gaussian-blur', overrides: { strength: 80 } },
        { id: 'lm', assetId: 'builtin:fx-local-mosaic', overrides: { block_size: 20 } },
        { id: 'lut', assetId: 'builtin:slog3-s709', overrides: { intensity: 1 } },
      ],
    },
    {
      id: 'v2', name: 'v2', kind: 'video', track: 'V1', startFrame: 150, durationInFrames: 150,
      src: '/media/uploads/b.mp4', srcInFrame: 30,
    },
  ],
  transitions: [
    { id: 'tr_audio', type: 'audio-cross-fade', durationInFrames: 16, outgoingItemId: 'v1', incomingItemId: 'v2', trackId: 'V1' },
  ],
});

// 1. All native features (blur, local mosaic, ellipse mask, LUT, fadeInFrames, audio crossfade) -> fast
{
  const pre = analyzeExportRoutePreflight(baseState(), 'h264', 30);
  assert.equal(pre.mode, 'fast');
  assert.equal(pre.compatFrames, 0);
  assert.deepEqual(pre.reasons, []);
}

// 2. Adding a 20-frame page-curl transition -> segmented hybrid (only transition is compat)
{
  const st = baseState();
  st.transitions = [
    { id: 'tr_curl', type: 'page-curl', durationInFrames: 20, outgoingItemId: 'v1', incomingItemId: 'v2', trackId: 'V1' },
  ];
  const pre = analyzeExportRoutePreflight(st, 'h264', 30);
  assert.equal(pre.mode, 'segmented');
  assert.equal(pre.compatFrames, 20);
  assert.deepEqual(pre.reasons, ['transitions']);
}

// 3. Adding a 2-layer PiP overlay on V2 stays fast; 5 simultaneous video layers triggers segmented hybrid
{
  const st = baseState();
  st.items.push({
    id: 'pip', name: 'pip', kind: 'video', track: 'V2', startFrame: 180, durationInFrames: 30,
    src: '/media/uploads/c.mp4', srcInFrame: 0,
  });
  const preFastPip = analyzeExportRoutePreflight(st, 'h264', 30);
  assert.equal(preFastPip.mode, 'fast');
  assert.equal(preFastPip.compatFrames, 0);

  st.trackOrder = ['C1', 'T1', 'M1', 'V5', 'V4', 'V3', 'V2', 'V1', 'A1'];
  for (const tid of ['V3', 'V4', 'V5']) {
    st.tracks![tid] = { kind: 'video' };
    st.items.push({
      id: `pip_${tid}`, name: `pip_${tid}`, kind: 'video', track: tid, startFrame: 180, durationInFrames: 30,
      src: '/media/uploads/c.mp4', srcInFrame: 0,
    });
  }
  const pre5 = analyzeExportRoutePreflight(st, 'h264', 30);
  assert.equal(pre5.mode, 'segmented');
  assert.equal(pre5.compatFrames, 30);
  assert.deepEqual(pre5.reasons, ['overlapping-base-video']);
}

// 3b. Transformed static mosaic + non-overlapping text track stays fast; overlapping overlay below mosaic triggers compat
{
  const st = baseState();
  st.items.push({
    id: 'm1', name: 'm1', kind: 'mosaic', track: 'M1', startFrame: 10, durationInFrames: 40,
    transform: { x: 20, y: -20, scaleX: 0.5, scaleY: 0.5 },
    mosaic: { shape: 'rectangle', centerX: 0.5, centerY: 0.5, width: 0.3, height: 0.3, strength: 60, feather: 0, opacity: 1 },
  });
  st.items.push({
    id: 't_later', name: 't_later', kind: 'text', track: 'T1', startFrame: 100, durationInFrames: 30,
    props: { text: 'later' },
  });
  assert.equal(analyzeExportRoutePreflight(st, 'h264', 30).mode, 'fast');

  // Text below mosaic (on V2) overlapping in time -> compat
  st.items.push({
    id: 't_under', name: 't_under', kind: 'text', track: 'V2', startFrame: 20, durationInFrames: 15,
    props: { text: 'under' },
  });
  const preBad = analyzeExportRoutePreflight(st, 'h264', 30);
  assert.equal(preBad.mode, 'segmented');
  assert.ok(preBad.reasons.includes('composition-mosaic'));
}

// 4. Non-H.264 codec -> full compat
{
  const pre = analyzeExportRoutePreflight(baseState(), 'prores', 30);
  assert.equal(pre.mode, 'compat');
  assert.deepEqual(pre.reasons, ['render-mode']);
}

// 5. Long timeline with word-pop captions triggers animatedCaptionWarning
{
  const st = baseState();
  st.items[1].durationInFrames = 2100;
  st.tracks!.C1!.captions!.motionPreset = 'word-pop';
  const pre = analyzeExportRoutePreflight(st, 'h264', 30);
  assert.equal(pre.animatedCaptionWarning, true);
}

// 6. Video clip with linear volume-only OR spatial keyframes stays fast; unsupported keyframe props (borderRadius) trigger compat
{
  const st = baseState();
  st.items[0].keyframes = {
    volume: [
      { frame: 0, value: 1, easing: 'linear' },
      { frame: 30, value: 0.3, easing: 'linear' },
    ],
  };
  const preFast = analyzeExportRoutePreflight(st, 'h264', 30);
  assert.equal(preFast.mode, 'fast');

  st.items[0].keyframes.scale = [
    { frame: 0, value: 1, easing: 'linear' },
    { frame: 30, value: 1.2, easing: 'linear' },
  ];
  const preSpatialFast = analyzeExportRoutePreflight(st, 'h264', 30);
  assert.equal(preSpatialFast.mode, 'fast');

  st.items[0].keyframes.borderRadius = [
    { frame: 0, value: 0, easing: 'linear' },
    { frame: 30, value: 24, easing: 'linear' },
  ];
  const preCompat = analyzeExportRoutePreflight(st, 'h264', 30);
  assert.equal(preCompat.mode, 'segmented');
  assert.ok(preCompat.reasons.includes('video-clip-effects'));
}

// 7. Plan A additions + unified holistic upgrades: gif, rotation, borderRadius, backgroundFill, mosaic fade, clean bottom underlay, and valid ZoomEffect stay fast;
// invalid zoom shapes/combos emit accurate spanDetails
{
  const stFast = baseState();
  stFast.trackOrder = ['C1', 'T1', 'M1', 'V1', 'BG', 'A1'];
  stFast.tracks!.BG = { kind: 'video', visualRole: 'effect' };
  stFast.items[0].transform = { rotation: 12, borderRadius: 20 };
  stFast.items[1].backgroundFill = true;
  stFast.items.push(
    { id: 'bg', name: 'bg', kind: 'solid', track: 'BG', startFrame: 0, durationInFrames: 120, props: { color: '#112233' } },
    { id: 'g', name: 'g', kind: 'gif', track: 'T1', startFrame: 20, durationInFrames: 30, src: '/media/uploads/x.gif' },
    {
      id: 'mf', name: 'mf', kind: 'mosaic', track: 'M1', startFrame: 150, durationInFrames: 60,
      fadeInFrames: 10, fadeOutFrames: 10,
      mosaic: { shape: 'rectangle', centerX: 0.5, centerY: 0.5, width: 0.2, height: 0.2, strength: 60, feather: 0, opacity: 1 },
    },
  );
  const preFast = analyzeExportRoutePreflight(stFast, 'h264', 30);
  assert.equal(preFast.mode, 'fast');
  assert.equal(preFast.compatFrames, 0);
  assert.deepEqual(preFast.spanDetails, []);

  const stZoomFast = baseState();
  stZoomFast.items[1].zoom = { magnification: 1.4 };
  const preZoomFast = analyzeExportRoutePreflight(stZoomFast, 'h264', 30);
  assert.equal(preZoomFast.mode, 'fast');

  const stSeg = baseState();
  stSeg.items[1].zoom = { magnification: 1.4, shape: 'unknown-shape' as any };
  const preSeg = analyzeExportRoutePreflight(stSeg, 'h264', 30);
  assert.equal(preSeg.mode, 'segmented');
  assert.equal(preSeg.compatFrames, 150);
  assert.equal(preSeg.spanDetails.length, 1);
  assert.equal(preSeg.spanDetails[0]?.fromSeconds, 5);
  assert.equal(preSeg.spanDetails[0]?.toSeconds, 10);
  assert.deepEqual(preSeg.spanDetails[0]?.itemNames, ['v2']);
  assert.deepEqual(preSeg.spanDetails[0]?.reasons, ['video-clip-effects']);
}

// 8. Nested sequences flatten cleanly in preflight when project + timelineId are supplied, and >30% compat ratio can be computed
{
  const child = {
    id: 'sub1',
    name: 'Sub 1',
    order: 0,
    fps: 30,
    width: 1920,
    height: 1080,
    trackOrder: ['V2', 'V1'],
    tracks: { V2: { kind: 'video' }, V1: { kind: 'video' } },
    items: [
      { id: 's1', name: '底纸', kind: 'solid', track: 'V1', startFrame: 0, durationInFrames: 300, props: { paperPreset: 'crimson-archive' } },
      { id: 'i1', name: '插图', kind: 'image', track: 'V2', startFrame: 0, durationInFrames: 300, src: '/media/uploads/pic.png' },
    ],
  };
  const root = {
    id: 'root',
    name: 'Root',
    order: 1,
    fps: 30,
    width: 1920,
    height: 1080,
    trackOrder: ['V1'],
    tracks: { V1: { kind: 'video' } },
    items: [
      { id: 'seq1', name: '第一幕', kind: 'sequence', timelineId: 'sub1', track: 'V1', startFrame: 0, durationInFrames: 300 },
    ],
  };
  const project = { version: 2, activeTimelineId: 'root', assets: [], timelines: [child, root] };
  const preNested = analyzeExportRoutePreflight(root as any, 'h264', 30, undefined, 1, project as any, 'root');
  assert.equal(preNested.mode, 'fast');
  assert.equal(preNested.compatFrames, 0);
}

console.log('[verify] exportPreflight passed');
