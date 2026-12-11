import assert from 'node:assert/strict';
import { planOverlayHybridExport } from '../../shared/export-route-plan.mjs';
import { analyzeExportRoutePreflight } from './exportPreflight';
import type { ProjectDoc, TimelineState } from '../editor/types';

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

// 9. v0.7.1 fast-path expansions:
// - Sequence with builtin:fx-film-grain + builtin:fx-archival-vignette flattens cleanly (fast)
// - Video with blur + brightness keyframes (array bezier easing) stays fast
// - Video with archivalCard + dropShadow + rotation + keyframes.x stays fast
// - Video under covering 2D cameraRig (expoOut scale) stays fast
// - Declined plan (>85% compat) still preserves spanDetails and all reasons
{
  const child = {
    id: 'sub_fx',
    name: 'Sub FX',
    order: 0,
    fps: 30,
    width: 1920,
    height: 1080,
    trackOrder: ['T1', 'V1'],
    tracks: { T1: { kind: 'video' }, V1: { kind: 'video' } },
    items: [
      {
        id: 'v_dyn',
        name: 'v_dyn',
        kind: 'video',
        track: 'V1',
        startFrame: 0,
        durationInFrames: 120,
        src: '/media/uploads/a.mp4',
        filters: { brightness: 0.76, contrast: 1.18, saturate: 0 },
        keyframes: {
          blur: [
            { frame: 0, value: 10, easing: [0.16, 1, 0.3, 1] },
            { frame: 18, value: 0 },
          ],
          brightness: [
            { frame: 0, value: 0.48, easing: [0.16, 1, 0.3, 1] },
            { frame: 18, value: 0.76 },
          ],
        },
      },
      {
        id: 'v_card',
        name: 'v_card',
        kind: 'video',
        track: 'T1',
        startFrame: 20,
        durationInFrames: 60,
        src: '/media/uploads/b.mp4',
        transform: { scale: 0.4, x: 15, y: -10, rotation: 1.4, opacity: 1 },
        keyframes: {
          x: [{ frame: 0, value: 15, easing: [0.7, 0, 0.84, 0] }, { frame: 50, value: 3 }],
          opacity: [{ frame: 0, value: 1 }, { frame: 44, value: 1 }, { frame: 59, value: 0 }],
        },
        props: {
          archivalCard: true,
          archivalBw: 100,
          archivalBorder: 'thin-paper',
          dropShadow: true,
          dropShadowBlur: 26,
          dropShadowOpacity: 48,
          dropShadowOffsetY: 12,
        },
      },
    ],
  };
  const root = {
    id: 'root_fx',
    name: 'Root FX',
    order: 1,
    fps: 30,
    width: 1920,
    height: 1080,
    trackOrder: ['V1'],
    tracks: { V1: { kind: 'video' } },
    items: [
      {
        id: 'seq_fx',
        name: '带质感序列',
        kind: 'sequence',
        timelineId: 'sub_fx',
        track: 'V1',
        startFrame: 0,
        durationInFrames: 120,
        effects: [
          { id: 'fg', assetId: 'builtin:fx-film-grain', overrides: { amount: 0.16, size: 1.2, flicker: 0.06, warmth: 0.08 } },
          { id: 'av', assetId: 'builtin:fx-archival-vignette', overrides: { amount: 0.52, softness: 0.55, roundness: 1.15 } },
        ],
      },
    ],
  };
  const project = { version: 2, activeTimelineId: 'root_fx', assets: [], timelines: [child, root] };
  const preSeqFx = analyzeExportRoutePreflight(root as any, 'h264', 30, undefined, 1, project as any, 'root_fx');
  assert.equal(preSeqFx.mode, 'fast');
  assert.equal(preSeqFx.compatFrames, 0);

  const camState: TimelineState = {
    fps: 30,
    width: 1920,
    height: 1080,
    selectedId: null,
    trackOrder: ['CAM', 'V1'],
    tracks: { CAM: { kind: 'video' }, V1: { kind: 'video' } },
    items: [
      {
        id: 'cam1',
        name: '虚拟镜头 · 电影稳推',
        kind: 'solid',
        track: 'CAM',
        startFrame: 0,
        durationInFrames: 180,
        props: { cameraRig: true, cameraScope: 'all-below' },
        keyframes: { scale: [{ frame: 0, value: 1, easing: 'expoOut' }, { frame: 179, value: 1.08 }] },
      },
      {
        id: 'v_cam',
        name: 'v_cam',
        kind: 'video',
        track: 'V1',
        startFrame: 0,
        durationInFrames: 180,
        src: '/media/uploads/a.mp4',
      },
    ],
  };
  const preCam = analyzeExportRoutePreflight(camState, 'h264', 30);
  assert.equal(preCam.mode, 'fast');
  assert.equal(preCam.compatFrames, 0);

  // Declined plan (>85% compat) retains spanDetails and all reasons
  const declinedState: TimelineState = {
    fps: 30,
    width: 1920,
    height: 1080,
    selectedId: null,
    trackOrder: ['V1'],
    tracks: { V1: { kind: 'video' } },
    items: [
      {
        id: 'v_3d',
        name: '透视片段',
        kind: 'video',
        track: 'V1',
        startFrame: 0,
        durationInFrames: 100,
        src: '/media/uploads/a.mp4',
        transform: { rotateX: 12 },
      },
    ],
  };
  const preDeclined = analyzeExportRoutePreflight(declinedState, 'h264', 30);
  assert.equal(preDeclined.mode, 'compat');
  assert.deepEqual(preDeclined.reasons, ['transform-3d']);
  assert.equal(preDeclined.spanDetails.length, 1);
  assert.deepEqual(preDeclined.spanDetails[0]?.itemNames, ['透视片段']);
}

// 9. Silent effect-drop regression guards
{
  type ProjectTimeline = ProjectDoc['timelines'][number];
  const childTl: ProjectTimeline = {
    fps: 30,
    width: 1920,
    height: 1080,
    id: 'tl_child',
    name: 'Child',
    order: 1,
    selectedId: null,
    trackOrder: ['V1'],
    tracks: { V1: { kind: 'video' } },
    items: [
      { id: 'cv1', name: 'cv1', kind: 'video', track: 'V1', startFrame: 0, durationInFrames: 90, src: '/media/uploads/a.mp4' },
    ],
  };

  const makeSeqParent = (seqPatch: Record<string, unknown>, extraItems: TimelineState['items'] = []): { project: ProjectDoc; state: TimelineState } => {
    const mainTl: ProjectTimeline = {
      fps: 30,
      width: 1920,
      height: 1080,
      id: 'tl_main',
      name: 'Main',
      order: 0,
      selectedId: null,
      trackOrder: ['V2', 'V1'],
      tracks: { V2: { kind: 'video' }, V1: { kind: 'video' } },
      items: [
        {
          id: 'seq1',
          name: 'seq1',
          kind: 'sequence',
          track: 'V1',
          startFrame: 0,
          durationInFrames: 90,
          timelineId: 'tl_child',
          ...seqPatch,
        } as TimelineState['items'][number],
        ...extraItems,
      ],
    };
    const project = {
      id: 'proj_seq_guard',
      name: 'Guard',
      activeTimelineId: 'tl_main',
      timelines: [mainTl, childTl],
    } as unknown as ProjectDoc;
    return { project, state: mainTl };
  };

  // Nested sequence with filters, posterizeFps, layerOutlineEnabled, or parentId must NOT be flattened
  for (const patch of [
    { filters: { brightness: 0.7 } },
    { posterizeFps: 12 },
    { props: { layerOutlineEnabled: true, layerOutlineColor: '#ffffff' } },
    { transform: { parentId: 'cam1' } },
  ]) {
    const extra: TimelineState['items'] = patch.transform?.parentId
      ? [{ id: 'cam1', name: 'cam1', kind: 'solid', track: 'V2', startFrame: 0, durationInFrames: 90, props: { cameraRig: true } }]
      : [];
    const { project, state } = makeSeqParent(patch, extra);
    const pf = analyzeExportRoutePreflight(state, 'h264', 30, undefined, 1, project, 'tl_main');
    assert.equal(pf.mode, 'compat');
    assert.ok(pf.reasons.includes('nested-sequence'), `expected nested-sequence compat for ${JSON.stringify(patch)}`);
  }

  // Video with posterizeFps routes to compat span (video-clip-effects) instead of fast path
  const posterVideoState: TimelineState = {
    fps: 30,
    width: 1920,
    height: 1080,
    selectedId: null,
    trackOrder: ['V1'],
    tracks: { V1: { kind: 'video' } },
    items: [
      { id: 'vp', name: '抽帧视频', kind: 'video', track: 'V1', startFrame: 0, durationInFrames: 90, src: '/media/uploads/a.mp4', posterizeFps: 12 },
    ],
  };
  const pfPoster = analyzeExportRoutePreflight(posterVideoState, 'h264', 30);
  assert.equal(pfPoster.mode, 'compat');
  assert.ok(pfPoster.reasons.includes('video-clip-effects'));

  // Animated image overlay & GIF overlay with filter keyframes are NOT promoted to sprite / overlayVideo
  const filterKfState: TimelineState = {
    fps: 30,
    width: 1920,
    height: 1080,
    selectedId: null,
    trackOrder: ['V2', 'V1'],
    tracks: { V2: { kind: 'video' }, V1: { kind: 'video' } },
    items: [
      { id: 'bg', name: 'bg', kind: 'video', track: 'V1', startFrame: 0, durationInFrames: 120, src: '/media/uploads/a.mp4' },
      {
        id: 'img_blur_kf',
        name: 'img_blur_kf',
        kind: 'image',
        track: 'V2',
        startFrame: 0,
        durationInFrames: 90,
        src: '/media/uploads/img.png',
        keyframes: {
          x: [{ frame: 0, value: 0 }, { frame: 60, value: 10 }],
          blur: [{ frame: 0, value: 0 }, { frame: 60, value: 8 }],
        },
      },
      {
        id: 'gif_blur_kf',
        name: 'gif_blur_kf',
        kind: 'gif',
        track: 'V2',
        startFrame: 90,
        durationInFrames: 30,
        src: '/media/uploads/anim.gif',
        keyframes: {
          blur: [{ frame: 0, value: 0 }, { frame: 29, value: 8 }],
        },
      },
    ],
  };
  const filterPlan = planOverlayHybridExport({
    state: filterKfState, codec: 'h264', allowCompatSpans: true, allowImageSprites: true,
  } as Parameters<typeof planOverlayHybridExport>[0]) as {
    eligible: boolean;
    overlaySprites?: unknown[];
    overlayVideos?: Array<{ id?: string }>;
  };
  assert.equal(filterPlan.eligible, true);
  assert.equal(filterPlan.overlaySprites?.length ?? 0, 0, 'image with filter keyframes must stay on browser overlay plates');
  assert.equal((filterPlan.overlayVideos ?? []).some((v) => v.id === 'gif_blur_kf'), false, 'gif with filter keyframes must stay on browser overlay plates');

  // Full-canvas solid with 2.5D rotateX must NOT occlude underlying video clips
  const tiltedSolidState: TimelineState = {
    fps: 30,
    width: 1920,
    height: 1080,
    selectedId: null,
    trackOrder: ['V2', 'V1'],
    tracks: { V2: { kind: 'video' }, V1: { kind: 'video' } },
    items: [
      { id: 'bgv', name: 'bgv', kind: 'video', track: 'V1', startFrame: 0, durationInFrames: 120, src: '/media/uploads/a.mp4' },
      { id: 'tilted', name: 'tilted', kind: 'solid', track: 'V2', startFrame: 0, durationInFrames: 120, props: { color: '#1a1a1a' }, transform: { rotateX: 15 } },
    ],
  };
  const tiltedPlan = planOverlayHybridExport({ state: tiltedSolidState, codec: 'h264', allowCompatSpans: true }) as {
    eligible: boolean;
    baseSegments?: Array<{ kind?: string }>;
    _rebuildForExtraCompat?: (extra: Array<{ from: number; to: number; compatAudio: boolean; reason: string }>) => {
      eligible: boolean;
      reason?: string;
      compatFrames?: number;
    };
  };
  assert.equal(tiltedPlan.eligible, true);
  assert.equal((tiltedPlan.baseSegments ?? []).some((s) => s.kind === 'video'), true, '2.5D tilted solid must not occlude base video');

  // _rebuildForExtraCompat must return eligible: true when within 85% compat threshold, and eligible: false when exceeding it
  const rebuiltSmall = tiltedPlan._rebuildForExtraCompat?.([{ from: 0, to: 15, compatAudio: true, reason: 'source-metadata' }]);
  assert.equal(rebuiltSmall?.eligible, true, '_rebuildForExtraCompat must return eligible: true when compatFrames <= 85%');
  assert.equal(rebuiltSmall?.compatFrames, 15);
  const rebuiltLarge = tiltedPlan._rebuildForExtraCompat?.([{ from: 0, to: 110, compatAudio: true, reason: 'source-metadata' }]);
  assert.equal(rebuiltLarge?.eligible, false, '_rebuildForExtraCompat must decline when compatFrames > 85%');
  assert.equal(rebuiltLarge?.reason, 'source-metadata');
}

console.log('[verify] exportPreflight passed');
