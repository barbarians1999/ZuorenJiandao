import assert from 'node:assert/strict';
import { filmstripCompositeDrawPlan, filmstripDrawPlan, planFilmstripSegments } from './filmstripLayout.ts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const long = filmstripDrawPlan({
  durationMs: 600_000,
  frameCount: 32,
  cellWidth: 172,
  cellHeight: 96,
  fps: 30,
  px: 0.5,
  srcInFrame: 0,
  durationInFrames: 18_000,
  playbackRate: 1,
  widthPx: 9_000,
  heightPx: 40,
});
assert.ok(long.length > 32, 'long source intervals repeat crisp thumbnail tiles at timeline scale');
assert.equal(long[0]?.x, 0, 'the visible filmstrip starts at the clip edge');
assert.ok(
  Math.abs(long.at(-1)!.x + long.at(-1)!.width - 9_000) < 0.01,
  'the visible filmstrip covers the full timeline clip width',
);
for (const tile of long) {
  const sourceAspect = tile.sourceWidth / 96;
  const displayAspect = tile.width / tile.height;
  assert.ok(Math.abs(sourceAspect - displayAspect) < 0.0001, 'thumbnail crops preserve source aspect ratio');
}

const zoomedOut = filmstripDrawPlan({
  durationMs: 8_000,
  frameCount: 12,
  cellWidth: 172,
  cellHeight: 96,
  fps: 30,
  px: 0.02,
  srcInFrame: 0,
  durationInFrames: 240,
  playbackRate: 1,
  widthPx: 4.8,
  heightPx: 36,
});
assert.equal(zoomedOut.length, 1, 'zoomed-out short clips coalesce redundant samples instead of drawing blurred slivers');

const trimmedAndRetimed = filmstripDrawPlan({
  durationMs: 60_000,
  frameCount: 12,
  cellWidth: 172,
  cellHeight: 96,
  fps: 30,
  px: 1,
  srcInFrame: 400,
  durationInFrames: 100,
  playbackRate: 2,
  widthPx: 100,
  heightPx: 36,
});
assert.ok(trimmedAndRetimed.length > 0, 'trimmed and retimed clips still show source frames');
assert.ok(trimmedAndRetimed.every((tile) => tile.x >= 0 && tile.x + tile.width <= 100.001), 'tiles stay inside the visible clip');
assert.ok(trimmedAndRetimed.every((tile) => tile.frameIndex >= 2 && tile.frameIndex <= 5), 'crop maps to the correct source-time region');
assert.ok(trimmedAndRetimed.some((tile) => tile.frameIndex !== trimmedAndRetimed[0]?.frameIndex), 'a crop crossing a sample boundary shows both neighboring source frames');

const frozenTail = filmstripDrawPlan({
  durationMs: 1_000,
  frameCount: 12,
  cellWidth: 172,
  cellHeight: 96,
  fps: 30,
  px: 1,
  srcInFrame: 30,
  durationInFrames: 20,
  playbackRate: 1,
  widthPx: 20,
  heightPx: 36,
});
assert.ok(frozenTail.some((tile) => tile.x + tile.width > 0), 'frozen tail remains represented after source duration');
assert.ok(frozenTail.every((tile) => tile.frameIndex === 11), 'frozen tail reuses the last sampled source frame');

console.log('Filmstrip layout checks passed.');

// Hengshui 3 regression: long 20-minute source split into clips must never display out-of-range
// overview samples (e.g. 93.85s deleted frame inside a 78.03s..91.84s clip).
{
  const durationMs = 1_201_333;
  const fps = 30;
  const overviewFrames = 32;
  const cellWidth = 170;
  const cellHeight = 96;
  const clip3StartFrame = 78.03 * fps;
  const clip3Dur = 452;
  const clip3Rate = 0.9163716814159292;
  const clip3EndFrame = clip3StartFrame + clip3Dur * clip3Rate; // ~91.84s
  const widthPx = 452 * 0.4;
  const heightPx = 30;

  const overviewOnlyTiles = filmstripCompositeDrawPlan({
    durationMs,
    fps,
    px: 0.4,
    srcInFrame: clip3StartFrame,
    durationInFrames: clip3Dur,
    playbackRate: clip3Rate,
    widthPx,
    heightPx,
    clipSrcStartFrame: clip3StartFrame,
    clipSrcEndFrame: clip3EndFrame,
    strips: [{
      stripIndex: 0,
      stripStartMs: 0,
      stripEndMs: durationMs,
      frameCount: overviewFrames,
      cellWidth,
      cellHeight,
    }],
  });
  assert.equal(overviewOnlyTiles.length, 0, 'overview strip with no in-range sample must not draw deleted-scene frames');

  const plannedSegments = planFilmstripSegments({
    durationMs,
    overviewFrameCount: overviewFrames,
    cellWidth,
    cellHeight,
    fps,
    px: 0.4,
    playbackRate: clip3Rate,
    heightPx,
    clipSrcStartFrame: clip3StartFrame,
    clipSrcEndFrame: clip3EndFrame,
    visibleSrcStartFrame: clip3StartFrame,
    visibleSrcEndFrame: clip3EndFrame,
  });
  assert.deepEqual(plannedSegments, [
    { startMs: 64_000, endMs: 80_000, frameCount: 8 },
    { startMs: 80_000, endMs: 96_000, frameCount: 8 },
  ], 'Hengshui 3 clip [78.03s..91.84s] requests grid-aligned 16s chunks covering [64s..96s]');

  const segTiles = filmstripCompositeDrawPlan({
    durationMs,
    fps,
    px: 0.4,
    srcInFrame: clip3StartFrame,
    durationInFrames: clip3Dur,
    playbackRate: clip3Rate,
    widthPx,
    heightPx,
    clipSrcStartFrame: clip3StartFrame,
    clipSrcEndFrame: clip3EndFrame,
    strips: plannedSegments.map((seg, stripIndex) => ({
      stripIndex,
      stripStartMs: seg.startMs,
      stripEndMs: seg.endMs,
      frameCount: seg.frameCount,
      cellWidth,
      cellHeight,
    })),
  });
  assert.ok(segTiles.length > 0, 'segment strips populate clip thumbnails');
  assert.equal(segTiles[0]?.x, 0, 'composite tiles start flush at clip left edge');
  assert.ok(
    Math.abs(segTiles.at(-1)!.x + segTiles.at(-1)!.width - widthPx) < 0.01,
    'composite tiles cover 100% of clip width',
  );
  for (const tile of segTiles) {
    if (tile.stripIndex === 0) {
      assert.equal(tile.frameIndex, 7, 'chunk [64s..80s] only permits frame 7 (79s) inside [78.03s..91.84s]');
    } else {
      assert.equal(tile.stripIndex, 1);
      assert.ok(tile.frameIndex >= 0 && tile.frameIndex <= 5, 'chunk [80s..96s] excludes 93s/95s deleted frames');
    }
  }

  // Short video fast-path returns [] detail segments.
  const shortSegments = planFilmstripSegments({
    durationMs: 60_000,
    overviewFrameCount: 15,
    cellWidth,
    cellHeight,
    fps,
    px: 1,
    playbackRate: 1,
    heightPx,
    clipSrcStartFrame: 0,
    clipSrcEndFrame: 60 * fps,
    visibleSrcStartFrame: 0,
    visibleSrcEndFrame: 60 * fps,
  });
  assert.equal(shortSegments.length, 0, 'short media (<=4s/sample) stays on overview strip with zero extra requests');

  // Ultra-zoomed-out full clip stays on overview strip (0 detail requests).
  const ultraZoomedOut = planFilmstripSegments({
    durationMs,
    overviewFrameCount: overviewFrames,
    cellWidth,
    cellHeight,
    fps,
    px: 0.05,
    playbackRate: 1,
    heightPx,
    clipSrcStartFrame: 0,
    clipSrcEndFrame: 1200 * fps,
    visibleSrcStartFrame: 0,
    visibleSrcEndFrame: 1200 * fps,
  });
  assert.equal(ultraZoomedOut.length, 0, 'ultra-zoomed-out full clip reuses overview strip with zero detail requests');

  // Zoomed-out long clip needing detail switches to coarse LOD and caps chunks <= 6.
  const zoomedOutLong = planFilmstripSegments({
    durationMs,
    overviewFrameCount: overviewFrames,
    cellWidth,
    cellHeight,
    fps,
    px: 0.25,
    playbackRate: 1,
    heightPx,
    clipSrcStartFrame: 0,
    clipSrcEndFrame: 600 * fps,
    visibleSrcStartFrame: 0,
    visibleSrcEndFrame: 600 * fps,
  });
  assert.ok(zoomedOutLong.length > 0 && zoomedOutLong.length <= 6, `zoomed-out long clip caps segments <= 6 (got ${zoomedOutLong.length})`);

  // Micro-clip falling between 2s grid samples (80.2s..80.6s, between 79s and 81s) gets a 1-frame midpoint segment.
  const microSegments = planFilmstripSegments({
    durationMs,
    overviewFrameCount: overviewFrames,
    cellWidth,
    cellHeight,
    fps,
    px: 4,
    playbackRate: 1,
    heightPx,
    clipSrcStartFrame: 80.2 * fps,
    clipSrcEndFrame: 80.6 * fps,
    visibleSrcStartFrame: 80.2 * fps,
    visibleSrcEndFrame: 80.6 * fps,
  });
  assert.equal(microSegments.length, 1);
  assert.equal(microSegments[0]?.frameCount, 1);
  const microMidMs = (microSegments[0]!.startMs + microSegments[0]!.endMs) / 2;
  assert.ok(microMidMs >= 80_200 && microMidMs <= 80_600, `micro-clip sample (${microMidMs}ms) lies strictly inside [80200..80600]`);

  // Chunk boundary with zero in-range samples in left chunk ([79.5s..91.84s] has no sample in [64s..80s]).
  const boundarySegments = planFilmstripSegments({
    durationMs,
    overviewFrameCount: overviewFrames,
    cellWidth,
    cellHeight,
    fps,
    px: 0.4,
    playbackRate: 1,
    heightPx,
    clipSrcStartFrame: 79.5 * fps,
    clipSrcEndFrame: 91.84 * fps,
    visibleSrcStartFrame: 79.5 * fps,
    visibleSrcEndFrame: 91.84 * fps,
  });
  assert.deepEqual(boundarySegments, [{ startMs: 80_000, endMs: 96_000, frameCount: 8 }], 'left chunk with zero in-range samples is excluded');
  const boundaryWidth = (91.84 - 79.5) * fps * 0.4;
  const boundaryTiles = filmstripCompositeDrawPlan({
    durationMs,
    fps,
    px: 0.4,
    srcInFrame: 79.5 * fps,
    durationInFrames: (91.84 - 79.5) * fps,
    playbackRate: 1,
    widthPx: boundaryWidth,
    heightPx,
    clipSrcStartFrame: 79.5 * fps,
    clipSrcEndFrame: 91.84 * fps,
    strips: boundarySegments.map((seg, stripIndex) => ({
      stripIndex,
      stripStartMs: seg.startMs,
      stripEndMs: seg.endMs,
      frameCount: seg.frameCount,
      cellWidth,
      cellHeight,
    })),
  });
  assert.equal(boundaryTiles[0]?.x, 0, 'right-chunk-only clip starts flush at x=0');
  assert.ok(Math.abs(boundaryTiles.at(-1)!.x + boundaryTiles.at(-1)!.width - boundaryWidth) < 0.01);
  console.log('Hengshui 3 regression & LOD filmstrip layout checks passed.');
}

// Video and detached audio share a src-keyed preview cache, including stripUrl.
// Mock only that data hook; render the actual component and waveform functions.
const sharedPreview = {
  peaks: [0.2, 0.6, 0.4, 0.8], peaksPerSecond: 1, durationMs: 4_000,
  stripUrl: '/fixture-strip.jpg',
  stripMetadata: { frameCount: 4, cellWidth: 172, cellHeight: 96, durationMs: 4_000 },
  waveformStatus: 'ready', filmstripStatus: 'ready',
};
const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, watch: null }, plugins: [{
    name: 'filmstrip-shared-preview-fixture', enforce: 'pre',
    resolveId(source, importer) {
      if (source === '../../media/clipPreview' && importer?.replace(/\\/g, '/').endsWith('/ClipMediaLayers.tsx'))
        return '\0filmstrip-shared-preview-fixture';
    },
    load(id) {
      if (id === '\0filmstrip-shared-preview-fixture') return `
        export { filmstripBackground, peaksPath } from '/src/media/clipPreview.ts';
        export const useClipPreview = () => (${JSON.stringify(sharedPreview)});
      `;
    },
  }] });
try {
  const { ClipMediaLayers } = await vite.ssrLoadModule('/src/components/timeline/ClipMediaLayers.tsx');
  const props = { px: 1, fps: 30, height: 48, clipStartFrame: 0, durationInFrames: 120,
    srcInFrame: 0, playbackRate: 1, visibleWindow: { startFrame: 0, endFrame: 120 } };
  const item = { id: 'video', kind: 'video', name: 'Source', track: 'V1', src: '/media/uploads/source.mp4',
    startFrame: 0, durationInFrames: 120 };
  const videoMarkup = renderToStaticMarkup(createElement(ClipMediaLayers, { ...props, item }));
  const audioMarkup = renderToStaticMarkup(createElement(ClipMediaLayers, {
    ...props, item: { ...item, id: 'audio', kind: 'audio', track: 'A1', audioDetached: true },
  }));
  assert.match(videoMarkup, /<canvas\b/, 'video clips retain their thumbnail filmstrip');
  assert.match(videoMarkup, /cc-clip-wave on-video/, 'video clips retain the audio waveform');
  assert.doesNotMatch(audioMarkup, /<canvas\b/, 'same-source detached audio must not mount a video filmstrip');
  assert.match(audioMarkup, /cc-clip-wave/, 'same-source detached audio keeps its waveform');
  assert.doesNotMatch(audioMarkup, /on-video/, 'audio waveform keeps its full-height audio layout');
  console.log('Filmstrip shared video/audio cache rendering checks passed.');

  const { resolvePeaksPerSecond, peaksPath, soundEffectPreview } = await vite.ssrLoadModule('/src/media/clipPreview.ts');
  // Long media cached with stale peaksPerSecond=100 must recover real sample rate (~4.56/s for 44m) so waveforms past 2:00 stay active.
  const longPeaks = Array.from({ length: 12_005 }, (_, i) => (i > 6_000 ? 0.55 : 0.25));
  const recoveredRate = resolvePeaksPerSecond(longPeaks, 100, 2_632_133);
  assert.ok(recoveredRate > 4 && recoveredRate < 5, `recovered rate expected ~4.56, got ${recoveredRate}`);
  const latePath = peaksPath(
    { peaks: longPeaks, peaksPerSecond: 100, durationMs: 2_632_133, stripUrl: null, waveformStatus: 'ready', filmstripStatus: 'not-requested' },
    { widthPx: 240, height: 32, fps: 30, srcInFrame: 50_000, durationInFrames: 1800, playbackRate: 1 },
  );
  assert.ok(latePath.startsWith('M') && latePath.endsWith('Z'), 'peaksPath builds closed filled waveform ribbon');
  const ys = [...latePath.matchAll(/,([\d.]+)/g)].map((m) => Number(m[1]));
  assert.ok(ys.length >= 4 && Math.max(...ys) - Math.min(...ys) > 8, 'waveforms past 2:00 preserve real amplitude instead of flat baseline');

  const sfxPreview = soundEffectPreview('/sound-effects/simple-whoosh.mp3');
  assert.ok(sfxPreview && sfxPreview.peaks.length > 0 && sfxPreview.peaksPerSecond > 10, 'built-in sound effects expose real peaks without fake hash textures');
  console.log('Long-media waveform recovery & built-in sound-effect peak checks passed.');
} finally {
  await vite.close();
}
