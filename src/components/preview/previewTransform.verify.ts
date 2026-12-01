import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { TimelineItem, TimelineState } from '../../editor/types';
import { appearanceAt } from '../../editor/clipFade';
import * as previewTransformModule from './previewTransform';
import {
  cyclePreviewCandidate,
  edgeCropPreviewTransform,
  edgeResizeClipMask,
  edgeResizeCompositionMosaic,
  effectivePreviewTransform,
  hitPreviewCandidates,
  movePreviewTransform,
  previewCandidateGeometry,
  resizeCompositionMosaic,
  rotatePreviewTransform,
  scalePreviewTransform,
  shouldSelectedItemPreemptCaptions,
  uniformScaleAxesPreviewTransform,
  visiblePreviewCandidates,
  type PreviewPoint,
} from './previewTransform';

const visualItem = (
  id: string,
  track: string,
  patch: Partial<TimelineItem> = {},
): TimelineItem => ({
  id,
  track,
  startFrame: 0,
  durationInFrames: 90,
  kind: 'image',
  name: id,
  src: `/media/${id}.png`,
  width: 1920,
  height: 1080,
  ...patch,
});

const stateOf = (patch: Partial<TimelineState> = {}): TimelineState => ({
  fps: 30,
  width: 1080,
  height: 1920,
  fit: 'contain',
  selectedId: null,
  trackOrder: ['V2', 'V1', 'A1'],
  tracks: {
    V2: { kind: 'video' },
    V1: { kind: 'video' },
    A1: { kind: 'audio' },
  },
  items: [],
  ...patch,
});

// 圆角必须落在素材实际可见矩形，而不是铺满整个项目画布。
// 1:1 画布 contain 一个 16:9 横屏素材时，可见矩形为整数像素 1080×608。
{
  const geometryApi = previewTransformModule as unknown as {
    visibleVisualFrameRect?: (
      canvas: { width: number; height: number },
      source: { width: number; height: number },
      fit: 'contain' | 'cover',
    ) => { x: number; y: number; width: number; height: number };
    clampVisualBorderRadius?: (
      borderRadius: number,
      frame: { width: number; height: number },
    ) => number;
  };
  assert.equal(typeof geometryApi.visibleVisualFrameRect, 'function', '应提供素材可见矩形的共用几何');
  assert.equal(typeof geometryApi.clampVisualBorderRadius, 'function', '应按素材短边约束圆角');
  if (geometryApi.visibleVisualFrameRect && geometryApi.clampVisualBorderRadius) {
    const frame = geometryApi.visibleVisualFrameRect(
      { width: 1080, height: 1080 },
      { width: 1920, height: 1080 },
      'contain',
    );
    assert.deepEqual(frame, { x: 0, y: 236, width: 1080, height: 608 });
    assert.equal(geometryApi.clampVisualBorderRadius(405, frame), 304);
  }
}

{
  const { objectFitInsideVisualFrame } = previewTransformModule as unknown as {
    objectFitInsideVisualFrame: (fit: 'contain' | 'cover', knownSourceDimensions?: boolean) => 'cover' | 'fill' | 'contain';
  };
  assert.equal(objectFitInsideVisualFrame('contain'), 'fill', 'contain box is already fitted; fill avoids a second letterbox');
  assert.equal(objectFitInsideVisualFrame('contain', false), 'contain', 'unknown source dimensions stay contain instead of stretching into canvas aspect');
  assert.equal(objectFitInsideVisualFrame('cover'), 'cover');
  assert.equal(objectFitInsideVisualFrame('cover', false), 'cover');
}

// A wrong paint-order mirror would select the background instead of the card.
{
  const v1 = visualItem('v1', 'V1');
  const early = visualItem('early', 'V2', { startFrame: 0 });
  const late = visualItem('late', 'V2', { startFrame: 10 });
  const audio = visualItem('audio', 'A1', { kind: 'audio' });
  const hidden = visualItem('hidden', 'VH');
  const locked = visualItem('locked', 'VL');
  const expired = visualItem('expired', 'V2', { durationInFrames: 5 });
  const state = stateOf({
    items: [v1, early, late, audio, hidden, locked, expired],
    trackOrder: ['VH', 'VL', 'V2', 'V1', 'A1'],
    tracks: {
      VH: { kind: 'video', hidden: true },
      VL: { kind: 'video', locked: true },
      V2: { kind: 'video' },
      V1: { kind: 'video' },
      A1: { kind: 'audio' },
    },
  });
  assert.deepEqual(
    visiblePreviewCandidates(state, 15).map(({ item }) => item.id),
    ['late', 'early', 'v1'],
    '候选顺序必须与合成层相反：最上层优先，同轨后开始的片段在上',
  );
}

// 9:16 canvas containing a 16:9 source produces a centered integer 1080×608 box.
{
  const item = visualItem('wide', 'V1');
  const state = stateOf({ items: [item] });
  const [candidate] = visiblePreviewCandidates(state, 0);
  assert.ok(candidate);
  const geometry = previewCandidateGeometry(state, candidate);
  assert.deepEqual(geometry.baseRect, { x: 0, y: 656, width: 1080, height: 608 });

  const cropped = visualItem('cropped', 'V1', {
    transform: { crop: { left: 0.25, right: 0.25 } },
  });
  const cropState = stateOf({ items: [cropped] });
  const cropGeometry = previewCandidateGeometry(cropState, visiblePreviewCandidates(cropState, 0)[0]!);
  assert.deepEqual(cropGeometry.baseRect, { x: 270, y: 656, width: 540, height: 608 });

  const bottomCropped = visualItem('bottom', 'V1', {
    transform: { crop: { bottom: 800 / 1920 } },
  });
  const bottomState = stateOf({ items: [bottomCropped] });
  const bottomGeometry = previewCandidateGeometry(bottomState, visiblePreviewCandidates(bottomState, 0)[0]!);
  assert.deepEqual(
    bottomGeometry.baseRect,
    { x: 0, y: 656, width: 1080, height: 464 },
    'Crop Bottom uses canvas pixels; outline meets the clipped picture, not a leftover strip',
  );
}

// Rotation is around the composition center (CSS 50% 50%), so that point stays put.
{
  const item = visualItem('wide', 'V1', { transform: { rotation: 90 } });
  const state = stateOf({ items: [item] });
  const geometry = previewCandidateGeometry(state, visiblePreviewCandidates(state, 0)[0]!);
  assert.equal(geometry.center.x, 540);
  assert.equal(geometry.center.y, 960);
  const appearance = appearanceAt(item, 0, false, { width: 1080, height: 1920 });
  assert.equal(appearance.foregroundStyle.transformOrigin, '50% 50%');
  assert.equal(appearance.foregroundStyle.transformBox, 'border-box');
}

// Background fill renders a contained sharp foreground even when the timeline's normal fit is cover.
// The transform outline must follow that foreground instead of disappearing against the canvas edge.
{
  const item = visualItem('background-fill', 'V1', { backgroundFill: true });
  const state = stateOf({ fit: 'cover', items: [item] });
  const geometry = previewCandidateGeometry(state, visiblePreviewCandidates(state, 0)[0]!);
  assert.deepEqual(geometry.baseRect, { x: 0, y: 656, width: 1080, height: 608 });
}

// A transient zero-size canvas during window resize must not leak NaN geometry.
{
  const item = visualItem('zero-canvas', 'V1');
  const state = stateOf({ width: 0, height: 0, items: [item] });
  const geometry = previewCandidateGeometry(state, visiblePreviewCandidates(state, 0)[0]!);
  assert.deepEqual(geometry.baseRect, { x: 0, y: 0, width: 0, height: 0 });
  assert.ok(geometry.corners.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
}

// Keyframes override the static transform at the current item-local frame.
{
  const item = visualItem('keyed', 'V1', {
    startFrame: 10,
    transform: { x: 3, y: 4, scale: 1.2, scaleX: 1.2, scaleY: 1.2, rotation: 5 },
    keyframes: {
      x: [{ frame: 0, value: 10 }, { frame: 20, value: 30 }],
      rotation: [{ frame: 0, value: 170 }, { frame: 20, value: 190 }],
    },
  });
  assert.deepEqual(effectivePreviewTransform(item, 20), {
    x: 20,
    y: 4,
    scale: 1.2,
    scaleX: 1.2,
    scaleY: 1.2,
    rotation: 180,
  });
}

// Hit testing must invert rotation, not test only the axis-aligned bounds.
{
  const item = visualItem('rotated', 'V1', {
    width: 1000,
    height: 500,
    transform: { rotation: 90 },
  });
  const state = stateOf({ width: 1000, height: 1000, items: [item] });
  assert.deepEqual(hitPreviewCandidates(state, 0, { x: 500, y: 50 }).map(({ item: hit }) => hit.id), ['rotated']);
  assert.deepEqual(hitPreviewCandidates(state, 0, { x: 50, y: 500 }), []);
}

// Repeated clicks within four UI pixels cycle through the unchanged hit stack.
{
  const candidates = [
    { item: visualItem('top', 'V2'), transform: { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, rotation: 0 }, localFrame: 0 },
    { item: visualItem('bottom', 'V1'), transform: { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, rotation: 0 }, localFrame: 0 },
  ];
  const first = cyclePreviewCandidate(null, { x: 100, y: 100 }, candidates, 4)!;
  assert.equal(first.id, 'top');
  const second = cyclePreviewCandidate(first.next, { x: 103, y: 102 }, candidates, 4)!;
  assert.equal(second.id, 'bottom');
  const third = cyclePreviewCandidate(second.next, { x: 103, y: 102 }, candidates, 4)!;
  assert.equal(third.id, 'top');
  const reset = cyclePreviewCandidate(third.next, { x: 110, y: 100 }, candidates, 4)!;
  assert.equal(reset.id, 'top', '超出容差后从最上层重新开始');
}

// Pointer-space movement maps to composition percentages independently per axis.
assert.deepEqual(
  movePreviewTransform(
    { x: 5, y: -5, scale: 1, scaleX: 1, scaleY: 1, rotation: 0 },
    { x: 54, y: 96 },
    { width: 540, height: 960 },
  ),
  { x: 15, y: 5 },
);

{
  const { previewClientDelta, previewPointerFromClient } = previewTransformModule;
  const startClient = { x: 420, y: 510 };
  const identity = { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, rotation: 0 };
  const afterInspector = { left: 100, top: 200, width: 360, height: 640 };
  // Click empty canvas then the clip: inspector mounts (320px), canvas recenters
  // downward. Overlay-relative coords would see ~120px of fake Y motion.
  const staleUiDelta = {
    x: (startClient.x - afterInspector.left) - (startClient.x - 100),
    y: (startClient.y - afterInspector.top) - (startClient.y - 80),
  };
  assert.equal(staleUiDelta.y, -120);
  assert.deepEqual(
    movePreviewTransform(identity, staleUiDelta, { width: 360, height: 640 }),
    { x: 0, y: -18.75 },
    'cached overlay origin would jump the clip up when the inspector opens',
  );
  const liveDelta = previewClientDelta(startClient, startClient);
  assert.deepEqual(liveDelta, { x: 0, y: 0 });
  assert.deepEqual(
    movePreviewTransform(identity, liveDelta, { width: afterInspector.width, height: afterInspector.height }),
    { x: 0, y: 0 },
    'a stationary click must not write x/y when the canvas recenters',
  );
  const dragged = previewClientDelta(startClient, { x: 420, y: 558 });
  assert.deepEqual(
    movePreviewTransform(identity, dragged, { width: 480, height: 480 }),
    { x: 0, y: 10 },
  );
  const mapped = previewPointerFromClient(startClient, afterInspector, { width: 1080, height: 1920 });
  assert.equal(mapped.ui.x, 320);
  assert.equal(mapped.ui.y, 310);
}

// Uniform scale uses distance from center and respects the usable minimum.
assert.equal(scalePreviewTransform(1, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }), 2);
assert.equal(scalePreviewTransform(1, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0 }), 0.05);
assert.equal(scalePreviewTransform(9, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }), 10);

// Corner drag keeps both axes linked.
assert.deepEqual(
  uniformScaleAxesPreviewTransform({ scaleX: 1, scaleY: 1 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }),
  { scale: 2, scaleX: 2, scaleY: 2 },
);
// Edge drag crops (covers) — drag right edge from full frame to x=960 on 1920 canvas → right half hidden.
{
  const identity = { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, rotation: 0 };
  const half = edgeCropPreviewTransform(
    { width: 1920, height: 1080 },
    identity,
    undefined,
    { x: 960, y: 540 },
    'e',
  );
  assert.ok(half.crop, '右边内收应产生 crop');
  assert.ok(Math.abs((half.crop?.right ?? 0) - 0.5) < 1e-6, '右半被遮住 right≈0.5');
  assert.equal(half.crop?.left ?? 0, 0, '左边 inset 不变');
  const leftIn = edgeCropPreviewTransform(
    { width: 1920, height: 1080 },
    identity,
    undefined,
    { x: 480, y: 540 },
    'w',
  );
  assert.ok(Math.abs((leftIn.crop?.left ?? 0) - 0.25) < 1e-6, '左边内收 left≈0.25');
  assert.equal(leftIn.crop?.right ?? 0, 0, '右边 inset 不变');
}

const pointAt = (degrees: number): PreviewPoint => {
  const radians = degrees * Math.PI / 180;
  return { x: Math.cos(radians), y: Math.sin(radians) };
};

// Crossing the atan2 boundary should add two degrees, not jump by -358.
assert.ok(Math.abs(rotatePreviewTransform(10, { x: 0, y: 0 }, pointAt(179), pointAt(-179)) - 12) < 1e-9);

// Bare arrow keys nudge a selected visual clip in the same x/y transform model
// used by the preview drag handles and Inspector values.
const keyboardPreviewNudgePlan = (
  previewTransformModule as unknown as {
    keyboardPreviewNudgePlan?: (
      item: TimelineItem,
      absoluteFrame: number,
      direction: 'left' | 'right' | 'up' | 'down',
    ) => unknown;
  }
).keyboardPreviewNudgePlan;
assert.equal(typeof keyboardPreviewNudgePlan, 'function', '预览变换层应提供方向键微移计划');
if (keyboardPreviewNudgePlan) {
  const item = visualItem('keyboard', 'V1', { transform: { x: 4, y: -2 } });
  assert.deepEqual(keyboardPreviewNudgePlan(item, 20, 'left'), {
    itemId: 'keyboard',
    transform: { x: 3 },
  });
  assert.deepEqual(keyboardPreviewNudgePlan(item, 20, 'down'), {
    itemId: 'keyboard',
    transform: { y: -1 },
  });

  const keyed = visualItem('keyboard-keyed', 'V1', {
    startFrame: 10,
    keyframes: { x: [{ frame: 0, value: 0 }, { frame: 20, value: 10 }] },
  });
  assert.deepEqual(keyboardPreviewNudgePlan(keyed, 20, 'right'), {
    itemId: 'keyboard-keyed',
    keyframe: { prop: 'x', localFrame: 10, value: 6 },
  });
  assert.equal(
    keyboardPreviewNudgePlan({ ...item, kind: 'audio' }, 20, 'right'),
    null,
    '纯音频片段没有预览画面位置，方向键应回退到原快捷键',
  );
  assert.equal(
    keyboardPreviewNudgePlan(item, item.startFrame + item.durationInFrames, 'right'),
    null,
    '播放头离开片段后，即使预览层仍有焦点也应回退到原快捷键',
  );
}

const editorActionsSource = readFileSync(new URL('../../shortcuts/useEditorActions.ts', import.meta.url), 'utf8');
assert.match(editorActionsSource, /keyboardPreviewNudgePlan/, '全局方向键动作应接入预览微移计划');
assert.match(
  editorActionsSource,
  /previewCanvasHasKeyboardFocus/,
  '只有预览画布处于键盘操作焦点时才可覆盖方向键原有功能',
);
assert.match(editorActionsSource, /setItemTransform/, '普通片段方向键微移后应写回 Inspector 共用 transform');
assert.match(editorActionsSource, /setItemKeyframe/, '已有位置关键帧时应写回当前帧关键帧');
const overlaySource = readFileSync(new URL('./PreviewTransformOverlay.tsx', import.meta.url), 'utf8');
assert.match(overlaySource, /tabIndex=\{0\}/, '预览变换层应可获得键盘焦点');
assert.match(overlaySource, /event\.currentTarget\.focus\(/, '在预览里点选片段时应激活方向键微移模式');
assert.match(
  overlaySource,
  /previewClientDelta\(gesture\.startClient/,
  'move/scale/rotate must use viewport client delta, not a cached overlay origin',
);

// Tight geometry for solid shape masks, text clips, and mosaic overlays (Bug #2).
{
  const solidShape: TimelineItem = {
    id: 'shape-rect',
    track: 'V1',
    startFrame: 0,
    durationInFrames: 90,
    kind: 'solid',
    name: '矩形',
    props: { color: '#ff0000' },
    mask: { type: 'rectangle', x: 0.25, y: 0.3, width: 0.5, height: 0.25, feather: 0 },
  };
  const shapeState = stateOf({ width: 1000, height: 1000, items: [solidShape] });
  const shapeGeom = previewCandidateGeometry(shapeState, visiblePreviewCandidates(shapeState, 0)[0]!);
  assert.deepEqual(shapeGeom.baseRect, { x: 250, y: 300, width: 500, height: 250 });
  assert.deepEqual(hitPreviewCandidates(shapeState, 0, { x: 500, y: 400 }).map(({ item }) => item.id), ['shape-rect']);
  assert.deepEqual(hitPreviewCandidates(shapeState, 0, { x: 50, y: 50 }), [], '点在形状外时不应误中全屏纯色层');

  const resizedMask = edgeResizeClipMask(
    shapeState,
    effectivePreviewTransform(solidShape, 0),
    solidShape.mask!,
    { x: 900, y: 400 },
    'e',
  );
  assert.ok(Math.abs(resizedMask.x - 0.25) < 1e-9, '拖动右边时左边必须固定');
  assert.ok(Math.abs(resizedMask.width - 0.65) < 1e-9);
  const clampedMask = edgeResizeClipMask(
    shapeState,
    effectivePreviewTransform(solidShape, 0),
    solidShape.mask!,
    { x: 100, y: 400 },
    'e',
  );
  assert.ok(clampedMask.width >= 0.01 - 1e-9, '遮罩收缩不得突破最小宽度');
}

{
  const shortText: TimelineItem = {
    id: 'text-short',
    track: 'V1',
    startFrame: 0,
    durationInFrames: 90,
    kind: 'text',
    name: '文字',
    props: { text: '你好世界', fontSize: 64 },
  };
  const multiText: TimelineItem = {
    ...shortText,
    id: 'text-multi',
    props: { text: '第一行内容\n第二行内容', fontSize: 64 },
  };
  const textState = stateOf({ width: 1080, height: 1920, items: [shortText, multiText] });
  const shortGeom = previewCandidateGeometry(textState, visiblePreviewCandidates(textState, 0).find((c) => c.item.id === 'text-short')!);
  const multiGeom = previewCandidateGeometry(textState, visiblePreviewCandidates(textState, 0).find((c) => c.item.id === 'text-multi')!);
  assert.ok(shortGeom.baseRect.width < 1080, '短文字框宽度必须贴合文本而不是占满整画布宽度');
  assert.ok(shortGeom.baseRect.height < 1920, '短文字框高度必须贴合文本而不是占满整画布高度');
  assert.ok(multiGeom.baseRect.height > shortGeom.baseRect.height, '换行文字框高度必须随行数增长');
}

{
  const mosaicItem: TimelineItem = {
    id: 'mosaic-1',
    track: 'V1',
    startFrame: 0,
    durationInFrames: 90,
    kind: 'mosaic',
    name: '马赛克',
    transform: { crop: { left: 0.4, right: 0.4, top: 0.4, bottom: 0.4 } },
    mosaic: { shape: 'rectangle', centerX: 0.5, centerY: 0.5, width: 0.4, height: 0.2, strength: 70, feather: 0, opacity: 1 },
  };
  const mosaicState = stateOf({ width: 1000, height: 1000, items: [mosaicItem] });
  const mosaicGeom = previewCandidateGeometry(mosaicState, visiblePreviewCandidates(mosaicState, 0)[0]!);
  assert.deepEqual(mosaicGeom.baseRect, { x: 300, y: 400, width: 400, height: 200 }, '马赛克选中框必须忽略无效的 transform.crop 并贴合 mosaic 区域');
  const resizedMosaic = edgeResizeCompositionMosaic(
    mosaicState,
    effectivePreviewTransform(mosaicItem, 0),
    mosaicItem.mosaic!,
    { x: 900, y: 500 },
    'e',
  );
  assert.ok(Math.abs((resizedMosaic.centerX - resizedMosaic.width / 2) - 0.3) < 1e-9, '马赛克拖动右边时左边必须固定');
  assert.ok(Math.abs(resizedMosaic.width - 0.6) < 1e-9);

  // Corner dragging on an off-center / transformed mosaic must keep the opposite corner fixed and never invert direction.
  const offCenterMosaic: TimelineItem = {
    ...mosaicItem,
    transform: { x: -20, y: -15 },
    mosaic: { shape: 'rectangle', centerX: 0.25, centerY: 0.25, width: 0.2, height: 0.2, strength: 70, feather: 0, opacity: 1 },
  };
  const offCenterState = stateOf({ width: 1000, height: 1000, items: [offCenterMosaic] });
  const offCenterTransform = effectivePreviewTransform(offCenterMosaic, 0);
  // Original edges: left=0.15, right=0.35, top=0.15, bottom=0.35; transform shift (-200, -150).
  // Dragging se corner outward in composition space to (250, 300) => local (450, 450) => (0.45, 0.45).
  const seGrown = resizeCompositionMosaic(offCenterState, offCenterTransform, offCenterMosaic.mosaic!, { x: 250, y: 300 }, 'se');
  assert.ok(Math.abs((seGrown.centerX - seGrown.width / 2) - 0.15) < 1e-9, '拖动右下角放大时左上角 X 必须固定');
  assert.ok(Math.abs((seGrown.centerY - seGrown.height / 2) - 0.15) < 1e-9, '拖动右下角放大时左上角 Y 必须固定');
  assert.ok(seGrown.width > offCenterMosaic.mosaic!.width && seGrown.height > offCenterMosaic.mosaic!.height, '向外拖动右下角必须放大而非缩小');

  // Dragging nw corner outward to (-150, -100) => local (50, 50) => (0.05, 0.05) keeps se (0.35, 0.35) fixed.
  const nwGrown = resizeCompositionMosaic(offCenterState, offCenterTransform, offCenterMosaic.mosaic!, { x: -150, y: -100 }, 'nw');
  assert.ok(Math.abs((nwGrown.centerX + nwGrown.width / 2) - 0.35) < 1e-9, '拖动左上角放大时右下角 X 必须固定');
  assert.ok(Math.abs((nwGrown.centerY + nwGrown.height / 2) - 0.35) < 1e-9, '拖动左上角放大时右下角 Y 必须固定');
  assert.ok(nwGrown.width > offCenterMosaic.mosaic!.width && nwGrown.height > offCenterMosaic.mosaic!.height, '向外拖动左上角必须放大而非反向缩小');

  // Dragging ne corner inward keeps sw (0.15, 0.35) fixed and shrinks.
  const neShrunk = resizeCompositionMosaic(offCenterState, offCenterTransform, offCenterMosaic.mosaic!, { x: 50, y: 100 }, 'ne');
  assert.ok(Math.abs((neShrunk.centerX - neShrunk.width / 2) - 0.15) < 1e-9, '拖动右上角时左下角 X 必须固定');
  assert.ok(Math.abs((neShrunk.centerY + neShrunk.height / 2) - 0.35) < 1e-9, '拖动右上角时左下角 Y 必须固定');
  assert.ok(neShrunk.width < offCenterMosaic.mosaic!.width && neShrunk.height < offCenterMosaic.mosaic!.height, '向内拖动右上角必须缩小');
}

// Selected mosaic / overlay items must preempt unselected captions; untransformed bottom-track base video yields to captions.
{
  const baseVideo: TimelineItem = {
    id: 'base-v1', track: 'V1', startFrame: 0, durationInFrames: 90,
    kind: 'video', name: '底片', src: '/media/base.mp4', width: 1920, height: 1080,
  };
  const upperVideo: TimelineItem = {
    ...baseVideo, id: 'pip-v2', track: 'V2',
  };
  const scaledBaseVideo: TimelineItem = {
    ...baseVideo, id: 'scaled-v1', transform: { scale: 0.6 },
  };
  const mosaicItem: TimelineItem = {
    id: 'mosaic-v1', track: 'V1', startFrame: 0, durationInFrames: 90,
    kind: 'mosaic', name: '独立马赛克',
    mosaic: { shape: 'rectangle', centerX: 0.5, centerY: 0.85, width: 0.3, height: 0.12, strength: 60, feather: 0, opacity: 1 },
  };
  const state = stateOf({
    width: 1920,
    height: 1080,
    trackOrder: ['V2', 'V1', 'A1'],
    items: [baseVideo, upperVideo, scaledBaseVideo, mosaicItem],
  });
  const candidates = visiblePreviewCandidates(state, 0);
  const byId = (id: string) => candidates.find((c) => c.item.id === id)!;
  assert.equal(shouldSelectedItemPreemptCaptions(state, byId('base-v1')), false, '未变换的底轨主视频应允许直接点击上方字幕');
  assert.equal(shouldSelectedItemPreemptCaptions(state, byId('scaled-v1')), true, '缩放/移位后的画中画视频选中后应优先响应自身拖拽');
  assert.equal(shouldSelectedItemPreemptCaptions(state, byId('pip-v2')), true, '上轨视频选中后应优先响应自身拖拽');
  assert.equal(shouldSelectedItemPreemptCaptions(state, byId('mosaic-v1')), true, '选中马赛克后即使与字幕位置重叠也必须优先拖拽马赛克');
}

// Clip lacking item.width/height must fall back to its linked portrait pool asset instead of defaulting to 16:9 canvas aspect.
{
  const unprobedPortraitClip: TimelineItem = {
    id: 'portrait-fallback',
    track: 'V1',
    startFrame: 0,
    durationInFrames: 90,
    kind: 'image',
    name: 'Portrait Note',
    src: '/media/portrait-note.png',
    sourceAssetId: 'asset-portrait-note',
  };
  const landscapeState = stateOf({
    width: 1920,
    height: 1080,
    fit: 'contain',
    assets: [{
      id: 'asset-portrait-note',
      name: 'Portrait Note',
      kind: 'image',
      src: '/media/portrait-note.png',
      durationInFrames: 90,
      width: 1080,
      height: 1920,
    }],
    items: [unprobedPortraitClip],
  });
  const geo = previewCandidateGeometry(landscapeState, visiblePreviewCandidates(landscapeState, 0)[0]!);
  assert.deepEqual(geo.baseRect, { x: 656, y: 0, width: 608, height: 1080 }, 'missing clip dimensions recover portrait 9:16 rect from linked pool asset');
}

console.log('previewTransform.verify: ok (候选/画框/关键帧/命中/循环/移动/缩放/旋转/方向键微移)');
