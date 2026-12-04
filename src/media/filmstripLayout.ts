export interface FilmstripLayoutInput {
  durationMs: number;
  frameCount: number;
  cellWidth: number;
  cellHeight: number;
  fps: number;
  px: number;
  srcInFrame: number;
  durationInFrames: number;
  playbackRate: number;
  widthPx: number;
  heightPx: number;
}

export interface FilmstripDrawTile {
  frameIndex: number;
  sourceWidth: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Lay out source frames at their real aspect ratio. Each sampled frame fills
 * its source-time interval with repeated, crisp tiles; when the timeline is
 * zoomed far out, adjacent samples are coalesced instead of squeezed into
 * narrow, blurry slivers.
 */
export function filmstripDrawPlan(input: FilmstripLayoutInput): FilmstripDrawTile[] {
  const {
    durationMs, frameCount, cellWidth, cellHeight, fps, px,
    srcInFrame, durationInFrames, playbackRate, widthPx, heightPx,
  } = input;
  if (
    !(durationMs > 0) || !(frameCount > 0) || !(cellWidth > 0) || !(cellHeight > 0)
    || !(fps > 0) || !(px > 0) || !(durationInFrames > 0) || !(widthPx > 0) || !(heightPx > 0)
  ) return [];
  if (![srcInFrame, playbackRate].every(Number.isFinite)) return [];

  const sourceFrames = (durationMs / 1000) * fps;
  if (!(sourceFrames > 0)) return [];
  const rate = Math.max(0.01, playbackRate || 1);
  const sourceStart = Math.max(0, srcInFrame);
  const sourceEnd = sourceStart + durationInFrames * rate;
  const aspect = cellWidth / cellHeight;
  const naturalTileWidth = heightPx * aspect;
  const sampleWidth = sourceFrames / frameCount;
  const sampleTimelineWidth = sampleWidth / rate * px;
  const groupSize = Math.max(1, Math.ceil((naturalTileWidth * 0.9) / Math.max(0.01, sampleTimelineWidth)));
  const tiles: FilmstripDrawTile[] = [];

  const appendInterval = (frameIndex: number, intervalStart: number, intervalEnd: number) => {
    const visibleStart = Math.max(sourceStart, intervalStart);
    const visibleEnd = Math.min(sourceEnd, intervalEnd);
    if (!(visibleEnd > visibleStart)) return;
    const xStart = Math.max(0, Math.min(widthPx, ((visibleStart - sourceStart) / rate) * px));
    const xEnd = Math.max(xStart, Math.min(widthPx, ((visibleEnd - sourceStart) / rate) * px));
    const span = xEnd - xStart;
    if (!(span > 0.25)) return;

    const tileWidth = Math.min(naturalTileWidth, span);
    const tileHeight = tileWidth / aspect;
    const y = (heightPx - tileHeight) / 2;
    for (let x = xStart; x < xEnd - 0.01; x += tileWidth) {
      const width = Math.min(tileWidth, xEnd - x);
      tiles.push({
        frameIndex,
        sourceWidth: cellWidth * (width / tileWidth),
        x,
        y,
        width,
        height: tileHeight,
      });
    }
  };

  for (let first = 0; first < frameCount; first += groupSize) {
    const after = Math.min(frameCount, first + groupSize);
    const intervalStart = first * sampleWidth;
    const intervalEnd = after === frameCount ? sourceFrames : after * sampleWidth;
    const visibleStart = Math.max(sourceStart, intervalStart);
    const visibleEnd = Math.min(sourceEnd, intervalEnd);
    if (!(visibleEnd > visibleStart)) continue;
    const center = (visibleStart + visibleEnd) / 2;
    const frameIndex = Math.max(first, Math.min(after - 1, Math.floor(center / sampleWidth)));
    appendInterval(frameIndex, intervalStart, intervalEnd);
  }

  // Clips may extend past the media's duration, in which case the editor
  // freezes the last frame. Keep that same behavior in the timeline strip.
  if (sourceEnd > sourceFrames && sourceStart < sourceEnd) {
    appendInterval(frameCount - 1, sourceFrames, sourceEnd);
  }

  return tiles;
}

export interface FilmstripSegmentRequest {
  startMs: number;
  endMs: number;
  frameCount: number;
}

export interface FilmstripStripSource {
  stripIndex: number;
  stripStartMs: number;
  stripEndMs: number;
  frameCount: number;
  cellWidth: number;
  cellHeight: number;
}

export interface FilmstripCompositeTile extends FilmstripDrawTile {
  stripIndex: number;
}

const OVERVIEW_DETAIL_THRESHOLD_MS = 4_000;
const LOD1_CHUNK_MS = 64_000;
const LOD1_FRAMES = 8;
const LOD2_CHUNK_MS = 16_000;
const LOD2_FRAMES = 8;
const MAX_SEGMENTS_PER_CLIP = 6;

export function hasSampleInRange(
  stripStartMs: number,
  stripEndMs: number,
  frameCount: number,
  rangeStartMs: number,
  rangeEndMs: number,
  toleranceMs = 20,
): boolean {
  if (!(stripEndMs > stripStartMs) || !(frameCount > 0) || !(rangeEndMs > rangeStartMs)) return false;
  const stepMs = (stripEndMs - stripStartMs) / frameCount;
  const lo = rangeStartMs - toleranceMs;
  const hi = rangeEndMs + toleranceMs;
  for (let i = 0; i < frameCount; i += 1) {
    const sampleMs = stripStartMs + (i + 0.5) * stepMs;
    if (sampleMs >= lo && sampleMs <= hi) return true;
  }
  return false;
}

export function planFilmstripSegments(input: {
  durationMs: number;
  overviewFrameCount: number;
  cellWidth: number;
  cellHeight: number;
  fps: number;
  px: number;
  playbackRate: number;
  heightPx: number;
  clipSrcStartFrame: number;
  clipSrcEndFrame: number;
  visibleSrcStartFrame: number;
  visibleSrcEndFrame: number;
}): FilmstripSegmentRequest[] {
  const {
    durationMs, overviewFrameCount, cellWidth, cellHeight, fps, px, playbackRate, heightPx,
    clipSrcStartFrame, clipSrcEndFrame, visibleSrcStartFrame, visibleSrcEndFrame,
  } = input;
  if (
    !(durationMs > 0) || !(overviewFrameCount > 0) || !(cellWidth > 0) || !(cellHeight > 0)
    || !(fps > 0) || !(px > 0) || !(heightPx > 0)
  ) return [];
  if (![playbackRate, clipSrcStartFrame, clipSrcEndFrame, visibleSrcStartFrame, visibleSrcEndFrame].every(Number.isFinite)) {
    return [];
  }

  const inMediaClipStartMs = Math.max(0, Math.min(durationMs, (clipSrcStartFrame / fps) * 1000));
  const inMediaClipEndMs = Math.max(inMediaClipStartMs, Math.min(durationMs, (clipSrcEndFrame / fps) * 1000));
  if (!(inMediaClipEndMs > inMediaClipStartMs)) return [];

  const visibleStartMs = Math.max(inMediaClipStartMs, Math.min(inMediaClipEndMs, (visibleSrcStartFrame / fps) * 1000));
  const visibleEndMs = Math.max(visibleStartMs, Math.min(inMediaClipEndMs, (visibleSrcEndFrame / fps) * 1000));
  if (!(visibleEndMs > visibleStartMs)) return [];

  const overviewSampleMs = durationMs / overviewFrameCount;
  const hasOverviewInClip = hasSampleInRange(0, durationMs, overviewFrameCount, inMediaClipStartMs, inMediaClipEndMs);
  const aspect = cellWidth / cellHeight;
  const naturalTileWidth = Math.max(8, heightPx * aspect);
  const rate = Math.max(0.01, playbackRate || 1);
  const tileSourceMs = ((naturalTileWidth / Math.max(0.001, px)) * rate / fps) * 1000;

  if (hasOverviewInClip && (overviewSampleMs <= OVERVIEW_DETAIL_THRESHOLD_MS || overviewSampleMs <= tileSourceMs * 1.35)) {
    return [];
  }

  const collectGridChunks = (chunkMs: number, frames: number): FilmstripSegmentRequest[] => {
    const firstIdx = Math.max(0, Math.floor(visibleStartMs / chunkMs));
    const lastIdx = Math.max(firstIdx, Math.floor(Math.max(visibleStartMs, visibleEndMs - 0.001) / chunkMs));
    const chunks: FilmstripSegmentRequest[] = [];
    for (let idx = firstIdx; idx <= lastIdx; idx += 1) {
      const segStartMs = idx * chunkMs;
      const segEndMs = Math.min(durationMs, (idx + 1) * chunkMs);
      if (!(segEndMs > segStartMs)) continue;
      const segFrames = Math.max(1, Math.min(frames, Math.round(((segEndMs - segStartMs) / chunkMs) * frames)));
      if (hasSampleInRange(segStartMs, segEndMs, segFrames, inMediaClipStartMs, inMediaClipEndMs)) {
        chunks.push({ startMs: segStartMs, endMs: segEndMs, frameCount: segFrames });
      }
    }
    return chunks;
  };

  const lod1StepMs = LOD1_CHUNK_MS / LOD1_FRAMES;
  const lod2StepMs = LOD2_CHUNK_MS / LOD2_FRAMES;
  const needLod1 = lod1StepMs < overviewSampleMs
    && (lod1StepMs <= tileSourceMs * 1.35 || Math.ceil((visibleEndMs - visibleStartMs) / LOD2_CHUNK_MS) > MAX_SEGMENTS_PER_CLIP);
  if (needLod1) {
    const lod1 = collectGridChunks(LOD1_CHUNK_MS, LOD1_FRAMES);
    if (lod1.length > 0) return lod1.slice(0, MAX_SEGMENTS_PER_CLIP);
  }

  if (lod2StepMs < overviewSampleMs) {
    const lod2 = collectGridChunks(LOD2_CHUNK_MS, LOD2_FRAMES);
    if (lod2.length > 0) {
      if (lod2.length > MAX_SEGMENTS_PER_CLIP) {
        const lod1 = collectGridChunks(LOD1_CHUNK_MS, LOD1_FRAMES);
        if (lod1.length > 0) return lod1.slice(0, MAX_SEGMENTS_PER_CLIP);
        return lod2.slice(0, MAX_SEGMENTS_PER_CLIP);
      }
      return lod2;
    }
  }

  // Micro-clip or edge segment where no grid sample lands inside [inMediaClipStartMs, inMediaClipEndMs]
  const rawMid = (inMediaClipStartMs + inMediaClipEndMs) / 2;
  const midMs = Math.max(inMediaClipStartMs, Math.min(inMediaClipEndMs, Math.round(rawMid / 100) * 100));
  let segStartMs = Math.max(0, Math.floor(midMs - 50));
  let segEndMs = Math.min(durationMs, Math.max(segStartMs + 1, Math.ceil(midMs + 50)));
  const segMid = (segStartMs + segEndMs) / 2;
  if (segMid < inMediaClipStartMs - 20 || segMid > inMediaClipEndMs + 20) {
    segStartMs = Math.max(0, Math.floor(inMediaClipStartMs));
    segEndMs = Math.min(durationMs, Math.max(segStartMs + 1, Math.ceil(inMediaClipEndMs)));
  }
  return [{ startMs: segStartMs, endMs: segEndMs, frameCount: 1 }];
}

export function filmstripCompositeDrawPlan(input: {
  durationMs: number;
  fps: number;
  px: number;
  srcInFrame: number;
  durationInFrames: number;
  playbackRate: number;
  widthPx: number;
  heightPx: number;
  clipSrcStartFrame: number;
  clipSrcEndFrame: number;
  strips: readonly FilmstripStripSource[];
}): FilmstripCompositeTile[] {
  const {
    durationMs, fps, px, srcInFrame, durationInFrames, playbackRate, widthPx, heightPx,
    clipSrcStartFrame, clipSrcEndFrame, strips,
  } = input;
  if (
    !(durationMs > 0) || !(fps > 0) || !(px > 0) || !(durationInFrames > 0)
    || !(widthPx > 0) || !(heightPx > 0) || !strips.length
  ) return [];
  if (![srcInFrame, playbackRate, clipSrcStartFrame, clipSrcEndFrame].every(Number.isFinite)) return [];

  const sourceFrames = (durationMs / 1000) * fps;
  if (!(sourceFrames > 0)) return [];
  const rate = Math.max(0.01, playbackRate || 1);
  const sourceStart = Math.max(0, srcInFrame);
  const sourceEnd = sourceStart + durationInFrames * rate;
  const clipStart = Math.max(0, clipSrcStartFrame);
  const clipEnd = Math.max(clipStart, clipSrcEndFrame);
  const inMediaClipStart = Math.max(0, Math.min(sourceFrames, clipStart));
  const inMediaClipEnd = Math.max(inMediaClipStart, Math.min(sourceFrames, clipEnd));

  const appendInterval = (
    tiles: FilmstripCompositeTile[],
    stripIndex: number,
    frameIndex: number,
    cellWidth: number,
    cellHeight: number,
    intervalStart: number,
    intervalEnd: number,
  ) => {
    const visibleStart = Math.max(sourceStart, intervalStart);
    const visibleEnd = Math.min(sourceEnd, intervalEnd);
    if (!(visibleEnd > visibleStart)) return;
    const xStart = Math.max(0, Math.min(widthPx, ((visibleStart - sourceStart) / rate) * px));
    const xEnd = Math.max(xStart, Math.min(widthPx, ((visibleEnd - sourceStart) / rate) * px));
    const span = xEnd - xStart;
    if (!(span > 0.05)) return;

    const aspect = cellWidth / cellHeight;
    const naturalTileWidth = heightPx * aspect;
    const tileWidth = Math.min(naturalTileWidth, span);
    const tileHeight = tileWidth / aspect;
    const y = (heightPx - tileHeight) / 2;
    for (let x = xStart; x < xEnd - 0.01; x += tileWidth) {
      const width = Math.min(tileWidth, xEnd - x);
      tiles.push({
        stripIndex,
        frameIndex,
        sourceWidth: cellWidth * (width / tileWidth),
        x,
        y,
        width,
        height: tileHeight,
      });
    }
  };

  if (!(inMediaClipEnd > inMediaClipStart)) {
    const eofStrip = strips.find((strip) => (
      strip.stripEndMs >= durationMs - 1
      && strip.frameCount > 0 && strip.cellWidth > 0 && strip.cellHeight > 0
    ));
    if (!eofStrip || !(sourceEnd > sourceStart)) return [];
    const tiles: FilmstripCompositeTile[] = [];
    appendInterval(
      tiles,
      eofStrip.stripIndex,
      eofStrip.frameCount - 1,
      eofStrip.cellWidth,
      eofStrip.cellHeight,
      sourceStart,
      sourceEnd,
    );
    return tiles;
  }

  interface SampleCandidate {
    stripIndex: number;
    frameIndex: number;
    sampleFrame: number;
    cellWidth: number;
    cellHeight: number;
  }

  const rawSamples: SampleCandidate[] = [];
  for (const strip of strips) {
    if (
      !(strip.stripEndMs > strip.stripStartMs) || !(strip.frameCount > 0)
      || !(strip.cellWidth > 0) || !(strip.cellHeight > 0)
    ) continue;
    const stripStartFrame = (strip.stripStartMs / 1000) * fps;
    const stripEndFrame = (strip.stripEndMs / 1000) * fps;
    const stepFrames = (stripEndFrame - stripStartFrame) / strip.frameCount;
    for (let frameIndex = 0; frameIndex < strip.frameCount; frameIndex += 1) {
      const sampleFrame = stripStartFrame + (frameIndex + 0.5) * stepFrames;
      if (sampleFrame >= inMediaClipStart - 0.5 && sampleFrame <= inMediaClipEnd + 0.5) {
        rawSamples.push({
          stripIndex: strip.stripIndex,
          frameIndex,
          sampleFrame,
          cellWidth: strip.cellWidth,
          cellHeight: strip.cellHeight,
        });
      }
    }
  }
  if (!rawSamples.length) return [];

  rawSamples.sort((a, b) => a.sampleFrame - b.sampleFrame || a.stripIndex - b.stripIndex || a.frameIndex - b.frameIndex);
  const samples: SampleCandidate[] = [];
  for (const candidate of rawSamples) {
    const prev = samples[samples.length - 1];
    if (!prev || candidate.sampleFrame - prev.sampleFrame >= 0.5) {
      samples.push(candidate);
    }
  }

  const count = samples.length;
  const intervalStarts = new Array<number>(count);
  const intervalEnds = new Array<number>(count);
  for (let i = 0; i < count; i += 1) {
    intervalStarts[i] = i === 0 ? inMediaClipStart : (samples[i - 1]!.sampleFrame + samples[i]!.sampleFrame) / 2;
    intervalEnds[i] = i === count - 1
      ? Math.max(inMediaClipEnd, clipEnd)
      : (samples[i]!.sampleFrame + samples[i + 1]!.sampleFrame) / 2;
  }

  const tiles: FilmstripCompositeTile[] = [];
  const naturalTileWidth = heightPx * (samples[0]!.cellWidth / samples[0]!.cellHeight);
  let first = 0;
  while (first < count) {
    let last = first;
    while (
      last + 1 < count
      && ((intervalEnds[last]! - intervalStarts[first]!) / rate) * px < naturalTileWidth * 0.9
    ) {
      last += 1;
    }
    const groupStart = intervalStarts[first]!;
    const groupEnd = intervalEnds[last]!;
    const visibleStart = Math.max(sourceStart, groupStart);
    const visibleEnd = Math.min(sourceEnd, groupEnd);
    if (visibleEnd > visibleStart) {
      const targetFrame = (visibleStart + visibleEnd) / 2;
      let chosen = samples[first]!;
      let bestDist = Math.abs(chosen.sampleFrame - targetFrame);
      for (let i = first + 1; i <= last; i += 1) {
        const candidate = samples[i]!;
        const dist = Math.abs(candidate.sampleFrame - targetFrame);
        if (dist < bestDist) {
          chosen = candidate;
          bestDist = dist;
        }
      }
      appendInterval(
        tiles,
        chosen.stripIndex,
        chosen.frameIndex,
        chosen.cellWidth,
        chosen.cellHeight,
        groupStart,
        groupEnd,
      );
    }
    first = last + 1;
  }

  return tiles;
}
