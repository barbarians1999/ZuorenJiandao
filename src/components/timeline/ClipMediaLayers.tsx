import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { TimelineItem } from '../../editor/types';
import { filmstripBackground, peaksPath, useClipPreview } from '../../media/clipPreview';
import {
  filmstripCompositeDrawPlan,
  planFilmstripSegments,
  type FilmstripSegmentRequest,
  type FilmstripStripSource,
} from '../../media/filmstripLayout';
import type { FilmstripMetadata } from '../../media/clipPreview';
import { onStripUrlRevoked, useFilmstripSegments } from '../../media/filmstripSegments';
import type { TimelineFrameWindow } from './timelineUtil';
import { clipMediaGeometry, type ClipMediaGeometry } from './clipMediaGeometry';

// Media preview layer within the clip: The video track displays thumbnail frame bars and the sound waves of the clip's own audio track.
// Data comes from /api/waveform, /api/filmstrip (see src/media/clipPreview.ts); geometry button
// srcIn/playbackRate/px mapping, so the frames and waves are in the right position after cropping, speed changing, and timeline scaling.
// The layer is under the label (z-index 0), the pointer is not blocked, and the drag/cropping feel remains unchanged.

const STRIP_RATIO = 0.62; // Video with sound: upper 62% frame bar, lower 38% sound wave
const MAX_STRIP_IMAGE_CACHE = 96;
const stripImageCache = new Map<string, HTMLImageElement>();
const EMPTY_WANTED_SEGMENTS: readonly FilmstripSegmentRequest[] = Object.freeze([]);
const EMPTY_ACTIVE_STRIPS: readonly ActiveFilmstripStrip[] = Object.freeze([]);

onStripUrlRevoked((url) => {
  stripImageCache.delete(url);
});

const staggeredQueue: Array<() => void> = [];
let staggeredRaf = 0;

let sharedLatestZoomPx = 0;
let sharedSettledZoomPx = 0;
let sharedZoomTimer: number | null = null;
const sharedZoomListeners = new Set<(px: number) => void>();

function useSettledZoomPx(px: number): number {
  const [settled, setSettled] = useState(px);
  useEffect(() => {
    sharedLatestZoomPx = px;
    if (sharedSettledZoomPx === 0) sharedSettledZoomPx = px;
    const onSettled = (nextPx: number) => setSettled(nextPx);
    sharedZoomListeners.add(onSettled);
    if (px === sharedSettledZoomPx) {
      setSettled((prev) => (prev === px ? prev : px));
    } else {
      if (sharedZoomTimer !== null) window.clearTimeout(sharedZoomTimer);
      sharedZoomTimer = window.setTimeout(() => {
        sharedZoomTimer = null;
        sharedSettledZoomPx = sharedLatestZoomPx;
        for (const listener of sharedZoomListeners) listener(sharedSettledZoomPx);
      }, 80);
    }
    return () => {
      sharedZoomListeners.delete(onSettled);
      if (sharedZoomListeners.size === 0 && sharedZoomTimer !== null) {
        window.clearTimeout(sharedZoomTimer);
        sharedZoomTimer = null;
      }
    };
  }, [px]);
  return settled;
}

function flushStaggeredQueue() {
  staggeredRaf = 0;
  const deadline = performance.now() + 4.5;
  let ran = 0;
  while (staggeredQueue.length > 0 && (ran === 0 || (ran < 3 && performance.now() < deadline))) {
    const task = staggeredQueue.shift()!;
    ran += 1;
    task();
  }
  if (staggeredQueue.length > 0) {
    staggeredRaf = requestAnimationFrame(flushStaggeredQueue);
  }
}

function enqueueStaggeredTask(task: () => void): () => void {
  staggeredQueue.push(task);
  if (!staggeredRaf) staggeredRaf = requestAnimationFrame(flushStaggeredQueue);
  return () => {
    const idx = staggeredQueue.indexOf(task);
    if (idx >= 0) staggeredQueue.splice(idx, 1);
  };
}

function acquireStripImage(stripUrl: string): HTMLImageElement {
  const cached = stripImageCache.get(stripUrl);
  if (cached) {
    stripImageCache.delete(stripUrl);
    stripImageCache.set(stripUrl, cached);
    return cached;
  }
  const image = new Image();
  image.decoding = 'async';
  image.src = stripUrl;
  stripImageCache.set(stripUrl, image);
  if (stripImageCache.size > MAX_STRIP_IMAGE_CACHE) {
    const oldest = stripImageCache.keys().next().value;
    if (oldest) stripImageCache.delete(oldest);
  }
  return image;
}

interface FilmstripStyle {
  backgroundImage: string;
  backgroundSize: string;
  backgroundPositionX: string;
}

interface ActiveFilmstripStrip {
  stripUrl: string;
  stripStartMs: number;
  stripEndMs: number;
  metadata: FilmstripMetadata;
}

interface FilmstripPaintParams {
  stripsKey: string;
  activeStrips: readonly ActiveFilmstripStrip[];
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
}

function FilmstripLayer({
  geometry,
  heightPx,
  hasWave,
  strip,
  stripUrl,
  metadata,
  activeStrips,
  durationMs,
  clipSrcStartFrame,
  clipSrcEndFrame,
  fps,
  px,
  playbackRate,
}: {
  geometry: ClipMediaGeometry;
  heightPx: number;
  hasWave: boolean;
  strip: FilmstripStyle | null;
  stripUrl: string | null;
  metadata?: FilmstripMetadata;
  activeStrips: readonly ActiveFilmstripStrip[];
  durationMs: number;
  clipSrcStartFrame: number;
  clipSrcEndFrame: number;
  fps: number;
  px: number;
  playbackRate: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const paintParamsRef = useRef<FilmstripPaintParams | null>(null);
  const scheduleRef = useRef<(() => void) | null>(null);
  const lastPaintedRef = useRef<{
    stripsKey: string;
    px: number;
    clipSrcStartFrame: number;
    clipSrcEndFrame: number;
  } | null>(null);
  const zoomTimerRef = useRef<number | null>(null);

  const stripsKey = useMemo(
    () => activeStrips.map((s) => `${s.stripUrl}:${s.stripStartMs}:${s.stripEndMs}:${s.metadata.frameCount}`).join('|'),
    [activeStrips],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeStrips.length || !(durationMs > 0)) return;
    paintParamsRef.current = {
      stripsKey,
      activeStrips,
      durationMs,
      fps,
      px,
      srcInFrame: geometry.srcInFrame,
      durationInFrames: geometry.durationInFrames,
      playbackRate,
      widthPx: geometry.widthPx,
      heightPx,
      clipSrcStartFrame,
      clipSrcEndFrame,
    };
    // Static strips can number in the hundreds; avoid an accelerated layer per tiny canvas.
    const context = canvas.getContext('2d');
    if (!context) return;
    const images = activeStrips.map((s) => acquireStripImage(s.stripUrl));
    let disposed = false;
    let raf = 0;

    const paint = () => {
      raf = 0;
      const params = paintParamsRef.current;
      if (disposed || !params) return;
      if (!(params.widthPx > 0 && params.heightPx > 0)) return;

      const readyEntries: Array<{
        image: HTMLImageElement;
        strip: ActiveFilmstripStrip;
        source: FilmstripStripSource;
      }> = [];
      for (let i = 0; i < params.activeStrips.length; i += 1) {
        const s = params.activeStrips[i]!;
        const img = images[i];
        if (
          img
          && img.complete
          && img.naturalWidth >= s.metadata.frameCount * s.metadata.cellWidth
          && img.naturalHeight >= s.metadata.cellHeight
        ) {
          readyEntries.push({
            image: img,
            strip: s,
            source: {
              stripIndex: readyEntries.length,
              stripStartMs: s.stripStartMs,
              stripEndMs: s.stripEndMs,
              frameCount: s.metadata.frameCount,
              cellWidth: s.metadata.cellWidth,
              cellHeight: s.metadata.cellHeight,
            },
          });
        }
      }

      const allImagesSettled = images.every((img) => img.complete);
      const sameClipBounds = lastPaintedRef.current?.clipSrcStartFrame === params.clipSrcStartFrame
        && lastPaintedRef.current?.clipSrcEndFrame === params.clipSrcEndFrame;
      if (readyEntries.length === 0 && !allImagesSettled && sameClipBounds) {
        return;
      }

      const scale = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
      const backingWidth = Math.max(1, Math.round(params.widthPx * scale));
      const backingHeight = Math.max(1, Math.round(params.heightPx * scale));
      if (canvas.width !== backingWidth) canvas.width = backingWidth;
      if (canvas.height !== backingHeight) canvas.height = backingHeight;
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, params.widthPx, params.heightPx);

      if (readyEntries.length > 0) {
        const tiles = filmstripCompositeDrawPlan({
          durationMs: params.durationMs,
          fps: params.fps,
          px: params.px,
          srcInFrame: params.srcInFrame,
          durationInFrames: params.durationInFrames,
          playbackRate: params.playbackRate,
          widthPx: params.widthPx,
          heightPx: params.heightPx,
          clipSrcStartFrame: params.clipSrcStartFrame,
          clipSrcEndFrame: params.clipSrcEndFrame,
          strips: readyEntries.map((entry) => entry.source),
        });
        for (const tile of tiles) {
          const entry = readyEntries[tile.stripIndex];
          if (!entry) continue;
          context.drawImage(
            entry.image,
            tile.frameIndex * entry.strip.metadata.cellWidth, 0,
            tile.sourceWidth, entry.strip.metadata.cellHeight,
            tile.x, tile.y, tile.width, tile.height,
          );
        }
      }
      lastPaintedRef.current = {
        stripsKey: params.stripsKey,
        px: params.px,
        clipSrcStartFrame: params.clipSrcStartFrame,
        clipSrcEndFrame: params.clipSrcEndFrame,
      };
    };

    const schedule = () => {
      if (disposed || raf) return;
      raf = requestAnimationFrame(paint);
    };
    scheduleRef.current = schedule;

    const onLoad = () => schedule();
    const pendingImages: HTMLImageElement[] = [];
    let hasCompletedImage = false;
    for (const img of images) {
      if (!img.complete) {
        img.addEventListener('load', onLoad, { once: true });
        pendingImages.push(img);
      } else {
        hasCompletedImage = true;
      }
    }
    if (hasCompletedImage || pendingImages.length === 0) schedule();
    return () => {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      if (scheduleRef.current === schedule) scheduleRef.current = null;
      for (const img of pendingImages) img.removeEventListener('load', onLoad);
    };
  }, [stripsKey, activeStrips, durationMs]);

  useEffect(() => {
    paintParamsRef.current = activeStrips.length && durationMs > 0
      ? {
          stripsKey,
          activeStrips,
          durationMs,
          fps,
          px,
          srcInFrame: geometry.srcInFrame,
          durationInFrames: geometry.durationInFrames,
          playbackRate,
          widthPx: geometry.widthPx,
          heightPx,
          clipSrcStartFrame,
          clipSrcEndFrame,
        }
      : null;
    if (zoomTimerRef.current !== null) {
      window.clearTimeout(zoomTimerRef.current);
      zoomTimerRef.current = null;
    }
    let cancelStagger: (() => void) | null = null;
    const canvas = canvasRef.current;
    const hasBitmap = !!canvas && canvas.width > 0 && canvas.height > 0;
    const onlyZoomChanged = hasBitmap
      && lastPaintedRef.current?.stripsKey === stripsKey
      && lastPaintedRef.current?.clipSrcStartFrame === clipSrcStartFrame
      && lastPaintedRef.current?.clipSrcEndFrame === clipSrcEndFrame
      && lastPaintedRef.current?.px !== px;
    if (onlyZoomChanged) {
      zoomTimerRef.current = window.setTimeout(() => {
        zoomTimerRef.current = null;
        cancelStagger = enqueueStaggeredTask(() => {
          cancelStagger = null;
          scheduleRef.current?.();
        });
      }, 80);
    } else {
      scheduleRef.current?.();
    }
    return () => {
      if (zoomTimerRef.current !== null) {
        window.clearTimeout(zoomTimerRef.current);
        zoomTimerRef.current = null;
      }
      cancelStagger?.();
      cancelStagger = null;
    };
  }, [
    stripsKey,
    activeStrips,
    durationMs,
    fps,
    px,
    geometry.srcInFrame,
    geometry.durationInFrames,
    geometry.widthPx,
    heightPx,
    playbackRate,
    clipSrcStartFrame,
    clipSrcEndFrame,
  ]);

  return (
    <div
      className="cc-clip-filmstrip"
      aria-hidden
      style={{
        position: 'absolute', left: geometry.leftPx, width: geometry.widthPx, top: 0,
        height: hasWave ? `${STRIP_RATIO * 100}%` : '100%',
        zIndex: 0, pointerEvents: 'none', overflow: 'hidden', opacity: 0.92,
        backgroundRepeat: 'no-repeat',
        ...(metadata || !strip ? {} : strip),
      }}
    >
      {metadata && stripUrl && <canvas ref={canvasRef} style={{ display: 'block', width: '100%', height: '100%' }} />}
    </div>
  );
}

function WaveLayer({ geometry, viewBoxWidth, height, path, strip, video }: {
  geometry: ClipMediaGeometry;
  viewBoxWidth: number;
  height: number;
  path: string;
  strip: boolean;
  video: boolean;
}) {
  return (
    <svg
      aria-hidden
      className={`cc-clip-wave${video ? ' on-video' : ''}`}
      viewBox={`0 0 ${viewBoxWidth.toFixed(1)} ${height.toFixed(1)}`}
      preserveAspectRatio="none"
      style={{
        position: 'absolute', left: geometry.leftPx, width: geometry.widthPx, bottom: 0,
        height: strip ? `${(1 - STRIP_RATIO) * 100}%` : '100%',
        zIndex: 0, pointerEvents: 'none', overflow: 'hidden',
      }}
    >
      <path d={path} />
    </svg>
  );
}

export const ClipMediaLayers = memo(function ClipMediaLayers({ item, px, fps, height, clipStartFrame, durationInFrames,
  srcInFrame, playbackRate, visibleWindow }: {
  item: TimelineItem;
  px: number;
  /** The height of the fragment content area (px), the amplitude of the sound wave path is calculated based on it */
  height: number;
  fps: number;
  clipStartFrame: number;
  durationInFrames: number;
  srcInFrame: number;
  playbackRate: number;
  visibleWindow: TimelineFrameWindow;
}) {
  const preview = useClipPreview(item.src, item.kind, item.sourceRevision);
  const geometry = clipMediaGeometry({
    clipStartFrame, durationInFrames, srcInFrame, playbackRate, px, visibleWindow,
  });
  const isVideo = item.kind === 'video';
  const hasStrip = isVideo && !!preview?.stripUrl;
  const hasWave = (preview?.peaks.length ?? 0) > 0;
  const waveH = hasStrip && hasWave ? Math.max(6, height * (1 - STRIP_RATIO)) : height;
  const geoWidthPx = geometry?.widthPx ?? 0;
  const geoSrcInFrame = geometry?.srcInFrame ?? 0;
  const geoDurationInFrames = geometry?.durationInFrames ?? 0;
  const safeRate = Math.max(0.01, playbackRate || 1);
  const clipSrcStartFrame = srcInFrame;
  const clipSrcEndFrame = srcInFrame + durationInFrames * safeRate;
  const stripHeightPx = hasWave ? height * STRIP_RATIO : height;
  const stripMeta = preview?.stripMetadata;
  const filmstripEnabled = isVideo && !!preview?.stripUrl && !!stripMeta && !!geometry && height > 0;

  const settledPx = useSettledZoomPx(px);
  const lastWaveRef = useRef<{ path: string; widthPx: number; px: number } | null>(null);

  const lastWantedSegmentsRef = useRef<readonly ReturnType<typeof planFilmstripSegments>[number][]>(EMPTY_WANTED_SEGMENTS);
  const zoomSettling = px !== settledPx;
  const wantedSegments = useMemo(() => {
    if (!filmstripEnabled || !stripMeta) return EMPTY_WANTED_SEGMENTS;
    if (zoomSettling && lastWantedSegmentsRef.current.length > 0) {
      return lastWantedSegmentsRef.current;
    }
    const next = planFilmstripSegments({
      durationMs: stripMeta.durationMs,
      overviewFrameCount: stripMeta.frameCount,
      cellWidth: stripMeta.cellWidth,
      cellHeight: stripMeta.cellHeight,
      fps,
      px: settledPx,
      playbackRate: safeRate,
      heightPx: stripHeightPx,
      clipSrcStartFrame,
      clipSrcEndFrame,
      visibleSrcStartFrame: geoSrcInFrame,
      visibleSrcEndFrame: geoSrcInFrame + geoDurationInFrames * safeRate,
    });
    lastWantedSegmentsRef.current = next;
    return next;
  }, [
    filmstripEnabled,
    stripMeta,
    zoomSettling,
    fps,
    settledPx,
    safeRate,
    stripHeightPx,
    clipSrcStartFrame,
    clipSrcEndFrame,
    geoSrcInFrame,
    geoDurationInFrames,
  ]);

  const loadedSegments = useFilmstripSegments(
    item.src,
    item.sourceRevision,
    wantedSegments,
    filmstripEnabled,
  );

  const activeStrips = useMemo<readonly ActiveFilmstripStrip[]>(() => {
    if (!filmstripEnabled || !preview?.stripUrl || !stripMeta) return EMPTY_ACTIVE_STRIPS;
    if (wantedSegments.length > 0 && loadedSegments.length > 0) {
      return loadedSegments.map((seg) => ({
        stripUrl: seg.stripUrl,
        stripStartMs: seg.startMs,
        stripEndMs: seg.endMs,
        metadata: seg.metadata,
      }));
    }
    return [{
      stripUrl: preview.stripUrl,
      stripStartMs: 0,
      stripEndMs: stripMeta.durationMs,
      metadata: stripMeta,
    }];
  }, [filmstripEnabled, preview?.stripUrl, stripMeta, wantedSegments.length, loadedSegments]);

  const zoomPending = px !== settledPx && !!lastWaveRef.current?.path;
  const computedWave = useMemo(() => {
    if (zoomPending && lastWaveRef.current) {
      return lastWaveRef.current;
    }
    const path = preview && geoWidthPx > 0 && hasWave && height > 0
      ? peaksPath(preview, {
          widthPx: geoWidthPx, height: waveH, fps,
          srcInFrame: geoSrcInFrame, durationInFrames: geoDurationInFrames, playbackRate,
        })
      : '';
    return { path, widthPx: geoWidthPx, px };
  }, [zoomPending, preview, geoWidthPx, geoSrcInFrame, geoDurationInFrames, hasWave, height, waveH, fps, playbackRate, px]);
  if (!zoomPending) {
    lastWaveRef.current = computedWave.path ? computedWave : null;
  }

  if (!preview || !geometry || height <= 0) return null;

  const strip = isVideo ? filmstripBackground(preview, {
    px, fps, srcInFrame: geometry.srcInFrame, playbackRate,
  }) : null;

  return (
    <>
      {hasStrip && <FilmstripLayer
        geometry={geometry}
        heightPx={stripHeightPx}
        hasWave={hasWave}
        strip={strip}
        stripUrl={preview.stripUrl}
        metadata={preview.stripMetadata}
        activeStrips={activeStrips}
        durationMs={preview.stripMetadata?.durationMs ?? preview.durationMs}
        clipSrcStartFrame={clipSrcStartFrame}
        clipSrcEndFrame={clipSrcEndFrame}
        fps={fps}
        px={px}
        playbackRate={playbackRate}
      />}
      {computedWave.path && (
        <WaveLayer
          geometry={geometry}
          viewBoxWidth={computedWave.widthPx > 0 ? computedWave.widthPx : geoWidthPx}
          height={waveH}
          path={computedWave.path}
          strip={hasStrip}
          video={isVideo}
        />
      )}
    </>
  );
});
