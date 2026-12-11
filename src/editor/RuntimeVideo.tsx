import { useCallback, useEffect, useRef, useState } from 'react';
import { Video as BrowserVideo, type VideoProps } from '@remotion/media';
import { getInputProps, Html5Video, OffthreadVideo, useRemotionEnvironment } from 'remotion';
import {
  isBrowserPlayableNativeAlpha,
  isBrowserPlayableNativeVideo,
  reportPreviewPlaybackFailure,
  usePreviewSourceAlpha,
} from '../media/previewMedia';
import {
  attachNativeMediaElementGuard,
  attachNativeVideoStallWatchdog,
  extractOriginalPreviewSrc,
  isVideoHiddenBySequence,
  nativeAcceptableTimeShiftSeconds,
  releaseNativeVideoElement,
  withOpenEndedPreviewHash,
} from '../media/nativePlaybackGuard';
import { usePreviewPlaybackRate } from './PreviewPlaybackContext';

const MAX_NATIVE_VIDEO_RECOVERIES = 2;
const MAX_PROXY_VIDEO_RECOVERIES = 1;

type RuntimeVideoProps = Pick<VideoProps,
  'src' | 'trimBefore' | 'trimAfter' | 'playbackRate' | 'volume' | 'style' | 'muted'> & {
  browserRenderer: boolean;
};

export function nativeVideoRendering(browserRenderer: boolean, environment: {
  isRendering: boolean;
  isClientSideRendering: boolean;
}, opaqueSource = false): boolean {
  return environment.isRendering && !environment.isClientSideRendering && !browserRenderer && opaqueSource;
}

export function usesSeparatePlainMediaAudio(
  kind: string,
  denoisedSrc: string | null | undefined,
  isPlayer: boolean,
): boolean {
  const still = kind === 'image' || kind === 'gif' || kind === 'svg';
  return !still && (Boolean(denoisedSrc) || isPlayer);
}

export function shouldUseNativePlayerVideo(args: {
  isPlayer: boolean;
  isRendering: boolean;
  browserRenderer: boolean;
  src: string | undefined;
  isAlpha: boolean;
  clipPlaybackRate?: number;
  globalPlaybackRate?: number;
}): boolean {
  if (!args.isPlayer || args.isRendering || args.browserRenderer) return false;
  if (args.isAlpha) return isBrowserPlayableNativeAlpha(args.src);
  if (isBrowserPlayableNativeVideo(args.src)) return true;
  const clipRate = Number.isFinite(args.clipPlaybackRate) && (args.clipPlaybackRate ?? 1) > 0 ? (args.clipPlaybackRate ?? 1) : 1;
  const globalRate = Number.isFinite(args.globalPlaybackRate) && (args.globalPlaybackRate ?? 1) > 0 ? (args.globalPlaybackRate ?? 1) : 1;
  return clipRate * globalRate > 1.001;
}

/** Keep production decoding unchanged. An explicitly enabled server experiment
 * can supply opaque sources for native extraction; it is not faster in our
 * current measurements and is disabled by default. Alpha/unknown media
 * keep the existing decoder; file extensions are not used to guess transparency.
 */
export function RuntimeVideo({ browserRenderer, style, ...props }: RuntimeVideoProps) {
  const environment = useRemotionEnvironment();
  const containerRef = useRef<HTMLDivElement>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const watchdogCleanupRef = useRef<(() => void) | null>(null);
  const srcRef = useRef(props.src);
  const recoveryCountRef = useRef(0);
  if (srcRef.current !== props.src) {
    srcRef.current = props.src;
    recoveryCountRef.current = 0;
  }
  const [recoveryNonce, setRecoveryNonce] = useState(0);
  const isAlpha = usePreviewSourceAlpha(props.src);
  const globalPlaybackRate = usePreviewPlaybackRate();

  const handleNativeVideoRef = useCallback((el: HTMLVideoElement | null) => {
    watchdogCleanupRef.current?.();
    watchdogCleanupRef.current = null;
    if (!el) {
      releaseNativeVideoElement(videoElRef.current);
      videoElRef.current = null;
      return;
    }
    videoElRef.current = el;
    attachNativeMediaElementGuard(el);
    if (environment.isPlayer) {
      watchdogCleanupRef.current = attachNativeVideoStallWatchdog(el, {
        isPremounted: () => isVideoHiddenBySequence(el),
        onReady: () => {
          recoveryCountRef.current = 0;
        },
        onFallback: (reason) => {
          const originalSrc = extractOriginalPreviewSrc(srcRef.current);
          if (originalSrc) reportPreviewPlaybackFailure(originalSrc, reason);
        },
        onRecoverElement: (reason) => {
          const current = srcRef.current ?? '';
          const isProxy = current.includes('/api/preview-proxy-file');
          // A proxy media-error already switches immediately back to the original source via onFallback.
          if (reason === 'media-error' && isProxy) return;
          const maxRecoveries = isProxy ? MAX_PROXY_VIDEO_RECOVERIES : MAX_NATIVE_VIDEO_RECOVERIES;
          if (recoveryCountRef.current < maxRecoveries) {
            recoveryCountRef.current += 1;
            setRecoveryNonce((value) => value + 1);
            return;
          }
          // If fresh element remounts still wedge on a proxy file, escalate so the
          // player drops back to the original source instead of staying black.
          if (isProxy) {
            const originalSrc = extractOriginalPreviewSrc(current);
            if (originalSrc) reportPreviewPlaybackFailure(originalSrc, 'proxy-decode-stalled');
          }
        },
      });
    }
  }, [environment.isPlayer]);

  useEffect(() => {
    const container = containerRef.current;
    return () => {
      watchdogCleanupRef.current?.();
      watchdogCleanupRef.current = null;
      const released = videoElRef.current;
      if (released) {
        releaseNativeVideoElement(videoElRef.current);
        videoElRef.current = null;
      }
      if (environment.isPlayer && container) {
        const leftover = container.querySelector('video');
        if (leftover && leftover !== released) releaseNativeVideoElement(leftover);
      }
    };
  }, [environment.isPlayer]);

  const localRender = environment.isRendering && !environment.isClientSideRendering && !browserRenderer;
  const sources = localRender ? getInputProps()._nativeOpaqueVideoSources : undefined;
  if (nativeVideoRendering(browserRenderer, environment, Array.isArray(sources) && sources.includes(props.src))) {
    return <OffthreadVideo {...props} style={style} />;
  }
  if (shouldUseNativePlayerVideo({
    isPlayer: environment.isPlayer,
    isRendering: environment.isRendering,
    browserRenderer,
    src: props.src,
    isAlpha,
    clipPlaybackRate: props.playbackRate,
    globalPlaybackRate,
  })) {
    return (
      <div ref={containerRef} style={{ width: '100%', height: '100%', display: 'contents' }}>
        <Html5Video
          key={`${recoveryNonce}:${props.src ?? ''}`}
          {...props}
          ref={handleNativeVideoRef}
          src={withOpenEndedPreviewHash(props.src)}
          acceptableTimeShiftInSeconds={nativeAcceptableTimeShiftSeconds(props.playbackRate, globalPlaybackRate)}
          style={style}
          pauseWhenBuffering={false}
          onError={() => {
            const originalSrc = extractOriginalPreviewSrc(srcRef.current);
            if (originalSrc) reportPreviewPlaybackFailure(originalSrc, 'media-error');
          }}
        />
      </div>
    );
  }
  const { objectFit, ...browserStyle } = style ?? {};
  return (
    <div ref={containerRef} style={{ width: '100%', height: '100%', display: 'contents' }}>
      <BrowserVideo {...props} style={browserStyle} objectFit={objectFit as VideoProps['objectFit']} />
    </div>
  );
}
