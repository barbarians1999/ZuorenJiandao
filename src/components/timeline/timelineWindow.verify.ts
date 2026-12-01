import assert from 'node:assert/strict';
import type { TimelineItem, TimelineState, TransitionItem } from '../../editor/types';
import { clipMediaGeometry } from './clipMediaGeometry';
import {
  MAX_RULER_TICKS,
  MAX_TIME_ZOOM,
  PX_PER_FRAME,
  buildTimelineIndexes,
  fmtRuler,
  fmtRulerFrames,
  intersectFrameRange,
  rulerTickSpec,
  rulerTickWindow,
  timelineFrameWindow,
  timelinePinnedItemIds,
  visibleTimelineItems,
} from './timelineUtil';

const item = (id: string, startFrame: number, durationInFrames: number): TimelineItem => ({
  id,
  track: 'video-main',
  startFrame,
  durationInFrames,
  name: id,
  kind: 'video',
});

const transition: TransitionItem = {
  id: 'transition-a-c',
  type: 'cross-dissolve',
  durationInFrames: 12,
  outgoingItemId: 'a',
  incomingItemId: 'c',
  trackId: 'video-main',
};

const state: TimelineState = {
  fps: 30,
  width: 1920,
  height: 1080,
  selectedId: 'a',
  selectedIds: ['a'],
  items: [item('a', 0, 20), item('b', 300, 20), item('c', 5_000, 20)],
  transitions: [transition],
};

{
  const window = timelineFrameWindow(1_000, 1_000, 2, 200);
  assert.deepEqual(window, { startFrame: 294, endFrame: 994 });
  assert.deepEqual(intersectFrameRange(280, 40, window), { startFrame: 294, endFrame: 320 });
  assert.equal(intersectFrameRange(0, 20, window), null);
}

{
  const indexes = buildTimelineIndexes(state);
  assert.equal(indexes.itemById.get('b')?.startFrame, 300);
  assert.equal(indexes.transitionByIncomingId.get('c')?.id, transition.id);
  const pinned = timelinePinnedItemIds(['a'], [], state.transitions ?? []);
  assert.deepEqual([...pinned], ['a', 'c'], 'transition counterpart stays pinned');
  const visible = visibleTimelineItems(
    indexes.itemWindowsByTrack.get('video-main'),
    { startFrame: 290, endFrame: 330 },
    pinned,
    indexes.itemById,
    indexes.itemOrderById,
    'video-main',
  );
  assert.deepEqual(visible.map((candidate) => candidate.id), ['a', 'b', 'c']);
}

{
  const ticks = rulerTickWindow({ startFrame: 0, endFrame: 10_000_000 }, 10_000_000, 30, 9);
  const minorCount = Number.isFinite(ticks.minorStride)
    ? Math.ceil(ticks.majorCount * 9 / ticks.minorStride)
    : 0;
  assert.ok(ticks.majorCount + minorCount <= MAX_RULER_TICKS);
}

{
  const geometry = clipMediaGeometry({
    clipStartFrame: 100,
    durationInFrames: 30 * 60 * 60 * 3,
    srcInFrame: 240,
    playbackRate: 1.5,
    px: 2,
    visibleWindow: { startFrame: 108_100, endFrame: 108_700 },
  });
  assert.ok(geometry);
  assert.equal(geometry.widthPx, 1_200, 'media work is bounded to visible pixels');
  assert.equal(geometry.durationInFrames, 600);
  assert.equal(geometry.srcInFrame, 162_240, 'visible offset maps through playback rate');
}

{
  assert.equal(fmtRuler(0, 30), '00:00');
  assert.equal(fmtRuler(15 * 30, 30), '00:15');
  assert.equal(fmtRuler(45 * 30, 30), '00:45');
  assert.equal(fmtRuler(60 * 30, 30), '01:00');
  assert.equal(fmtRuler(3665 * 30, 30), '01:01:05');
  assert.equal(fmtRuler(15, 30), '00:00.50');
  assert.equal(fmtRuler(60 * 30 + 15, 30), '01:00.50');
  assert.equal(fmtRuler(0, 30, true), '00:00.00');
  assert.equal(fmtRuler(60 * 30, 30, true), '01:00.00');
}

{
  const maxPx = MAX_TIME_ZOOM * PX_PER_FRAME;
  const maxSpec = rulerTickSpec(maxPx, 30);
  assert.equal(maxSpec.frameMode, true);
  assert.equal(maxSpec.majorFrames, 1, 'max zoom shows every single frame');
  assert.equal(maxSpec.minorTicksPerMajor, 0);

  const midSpec = rulerTickSpec(12, 30);
  assert.equal(midSpec.frameMode, true);
  assert.equal(midSpec.majorFrames, 5);
  assert.equal(midSpec.minorFrames, 1);
  assert.equal(midSpec.minorTicksPerMajor, 4);

  const secSpec = rulerTickSpec(1.2, 30);
  assert.equal(secSpec.frameMode, false);
  assert.equal(secSpec.majorFrames, 60);

  assert.equal(fmtRulerFrames(0, 30), '00:00:00f');
  assert.equal(fmtRulerFrames(31, 30), '00:01:01f');
  assert.equal(fmtRulerFrames(3665 * 30 + 12, 30), '01:01:05:12f');
}
