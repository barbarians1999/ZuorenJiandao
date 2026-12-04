import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useCurrentFrame } from 'remotion';
import type { SelectedPreviewStatusListener } from '../gl/previewAdapter';
import { gaussianKernel } from '../gl/fx/gaussianBlur';
import { GAUSSIAN_MOSAIC_ID, listClipMosaics, mosaicEffectsAt, type MosaicRegion } from './mosaic';
import type { AspectFit, TimelineItem } from './types';

let cachedSupportsBackdropBlur: boolean | null = null;

export function supportsBackdropBlur(): boolean {
  if (cachedSupportsBackdropBlur !== null) return cachedSupportsBackdropBlur;
  if (typeof CSS === 'undefined' || typeof CSS.supports !== 'function') {
    return false;
  }
  cachedSupportsBackdropBlur = CSS.supports('backdrop-filter', 'blur(1px)')
    || CSS.supports('-webkit-backdrop-filter', 'blur(1px)');
  return cachedSupportsBackdropBlur;
}

function featherMaskStyle(region: MosaicRegion, width: number, height: number): React.CSSProperties | undefined {
  if (!(region.feather > 0)) return undefined;
  const boxW = Math.max(1, region.width * width);
  const boxH = Math.max(1, region.height * height);
  const featherX = Math.min(region.feather, boxW / 2);
  const featherY = Math.min(region.feather, boxH / 2);
  const pctX = Math.min(50, (featherX / boxW) * 100).toFixed(3);
  const pctY = Math.min(50, (featherY / boxH) * 100).toFixed(3);
  const maskImage = `linear-gradient(to right, transparent 0%, #000 ${pctX}%, #000 ${(100 - Number(pctX)).toFixed(3)}%, transparent 100%), linear-gradient(to bottom, transparent 0%, #000 ${pctY}%, #000 ${(100 - Number(pctY)).toFixed(3)}%, transparent 100%)`;
  return {
    maskImage,
    WebkitMaskImage: maskImage,
    maskComposite: 'intersect',
    WebkitMaskComposite: 'source-in',
  };
}

function TrackedBlurRegions({
  item,
  fit,
  width,
  height,
  frameOffset = 0,
  localFrameOverride,
  videoReady,
}: {
  item: TimelineItem;
  fit: AspectFit;
  width: number;
  height: number;
  frameOffset?: number;
  localFrameOverride?: number;
  videoReady: boolean;
}) {
  const currentFrame = useCurrentFrame();
  const localFrame = localFrameOverride ?? (currentFrame + frameOffset);
  const mappedEffects = useMemo(
    () => mosaicEffectsAt(item, localFrame, fit, { width, height }),
    [fit, height, item, localFrame, width],
  );
  const regions = useMemo(() => listClipMosaics(mappedEffects ?? []), [mappedEffects]);
  return <BlurRegionBoxes regions={regions} width={width} height={height} videoReady={videoReady} />;
}

function StaticBlurRegions({
  item,
  width,
  height,
  videoReady,
}: {
  item: TimelineItem;
  width: number;
  height: number;
  videoReady: boolean;
}) {
  const regions = useMemo(() => listClipMosaics(item), [item]);
  return <BlurRegionBoxes regions={regions} width={width} height={height} videoReady={videoReady} />;
}

const BlurRegionBoxes = memo(function BlurRegionBoxes({
  regions,
  width,
  height,
  videoReady,
}: {
  regions: ReturnType<typeof listClipMosaics>;
  width: number;
  height: number;
  videoReady: boolean;
}) {
  if (!regions.length) return null;
  return (
    <>
      {regions.map((entry) => {
        const { region } = entry;
        const sigma = gaussianKernel(region.strength).sigma;
        const blur = `blur(${sigma}px)`;
        const featherStyle = videoReady ? featherMaskStyle(region, width, height) : undefined;
        return (
          <div
            key={entry.id}
            data-mosaic-protection={videoReady ? undefined : 'true'}
            style={{
              position: 'absolute',
              left: `${(region.centerX - region.width / 2) * 100}%`,
              top: `${(region.centerY - region.height / 2) * 100}%`,
              width: `${region.width * 100}%`,
              height: `${region.height * 100}%`,
              pointerEvents: 'none',
              ...(videoReady
                ? {
                    backdropFilter: blur,
                    WebkitBackdropFilter: blur,
                    ...featherStyle,
                  }
                : {
                    backgroundColor: '#000',
                  }),
            }}
          />
        );
      })}
    </>
  );
});

export const PlayerLocalBlurOverlay = memo(function PlayerLocalBlurOverlay({
  item,
  fit,
  width,
  height,
  frameOffset = 0,
  localFrameOverride,
  onPreviewStatus,
}: {
  item: TimelineItem;
  fit: AspectFit;
  width: number;
  height: number;
  frameOffset?: number;
  localFrameOverride?: number;
  onPreviewStatus?: SelectedPreviewStatusListener;
}) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const isVideo = item.kind === 'video';
  const [videoReady, setVideoReady] = useState(!isVideo);
  const hasTracked = useMemo(
    () => (item.effects ?? []).some((effect) => effect.assetId === GAUSSIAN_MOSAIC_ID && Boolean(effect.mosaicTrack)),
    [item.effects],
  );

  useEffect(() => {
    if (!isVideo) {
      setVideoReady(true);
      return undefined;
    }
    const container = overlayRef.current?.parentElement;
    if (!container) {
      setVideoReady(false);
      return undefined;
    }
    let attachedVideo: HTMLVideoElement | null = null;
    const sync = () => {
      const target = attachedVideo;
      const ready = Boolean(target && target.readyState >= 2 && target.videoWidth > 0 && target.videoHeight > 0);
      setVideoReady((prev) => (prev === ready ? prev : ready));
    };
    const reset = () => setVideoReady(false);
    const detachVideo = (video: HTMLVideoElement | null) => {
      if (!video) return;
      video.removeEventListener('loadeddata', sync);
      video.removeEventListener('canplay', sync);
      video.removeEventListener('canplaythrough', sync);
      video.removeEventListener('playing', sync);
      video.removeEventListener('seeked', sync);
      video.removeEventListener('emptied', reset);
      video.removeEventListener('loadstart', sync);
    };
    const attachVideo = (video: HTMLVideoElement | null) => {
      if (video === attachedVideo) return;
      detachVideo(attachedVideo);
      attachedVideo = video;
      if (!video) {
        setVideoReady(false);
        return;
      }
      sync();
      video.addEventListener('loadeddata', sync);
      video.addEventListener('canplay', sync);
      video.addEventListener('canplaythrough', sync);
      video.addEventListener('playing', sync);
      video.addEventListener('seeked', sync);
      video.addEventListener('emptied', reset);
      video.addEventListener('loadstart', sync);
    };
    attachVideo(container.querySelector('video'));
    const observer = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => attachVideo(container.querySelector('video')))
      : null;
    observer?.observe(container, { childList: true, subtree: true });
    return () => {
      observer?.disconnect();
      detachVideo(attachedVideo);
    };
  }, [isVideo, item.id, item.src]);

  useEffect(() => {
    if (!onPreviewStatus) return undefined;
    const targetId = item.id;
    onPreviewStatus({
      kind: 'effect',
      targetId,
      adapter: 'gl-effect',
      phase: videoReady ? 'ready' : 'fallback',
      fallbackReason: videoReady ? undefined : 'media-loading',
    });
    return () => {
      onPreviewStatus({
        kind: 'effect',
        targetId,
        adapter: 'gl-effect',
        phase: 'inactive',
      });
    };
  }, [item.id, onPreviewStatus, videoReady]);

  return (
    <div
      ref={overlayRef}
      aria-hidden="true"
      data-player-local-blur="true"
      style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}
    >
      {hasTracked ? (
        <TrackedBlurRegions
          item={item}
          fit={fit}
          width={width}
          height={height}
          frameOffset={frameOffset}
          localFrameOverride={localFrameOverride}
          videoReady={videoReady}
        />
      ) : (
        <StaticBlurRegions
          item={item}
          width={width}
          height={height}
          videoReady={videoReady}
        />
      )}
    </div>
  );
});
