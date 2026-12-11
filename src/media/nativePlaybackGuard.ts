const GUARDED_MEDIA_ELEMENTS = new WeakSet<HTMLMediaElement>();
const WATCHDOG_PRESERVE_METADATA_SEEK = new WeakMap<HTMLMediaElement, string>();
const MAX_IN_FLIGHT_SEEK_MS = 2500;

/**
 * Append a non-fragment hash when none exists so Remotion's `<Html5Video>`
 * does not append a `#t=start,end` media fragment that truncates playback
 * when a clip's source offset exceeds the edited timeline duration or rate > 1.
 */
export function withOpenEndedPreviewHash(src: string): string {
  if (!src || src.startsWith('data:') || src.includes('#')) return src;
  return `${src}#preview`;
}

/**
 * Provide sufficient wall-clock decode headroom before Remotion's
 * `seek-due-to-shift` aborts and restarts an in-flight GOP seek.
 */
export function nativeAcceptableTimeShiftSeconds(
  clipPlaybackRate?: number,
  globalPlaybackRate?: number,
): number {
  const clipRate = Number.isFinite(clipPlaybackRate) && (clipPlaybackRate ?? 1) > 0
    ? (clipPlaybackRate ?? 1)
    : 1;
  const globalRate = Number.isFinite(globalPlaybackRate) && (globalPlaybackRate ?? 1) > 0
    ? (globalPlaybackRate ?? 1)
    : 1;
  const effectiveRate = Math.max(0.25, clipRate * globalRate);
  return Math.max(2.2, 2.2 * effectiveRate);
}

function findCurrentTimeDescriptor(el: HTMLMediaElement): PropertyDescriptor | undefined {
  if (typeof HTMLMediaElement !== 'undefined') {
    const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
    if (desc?.get && desc?.set) return desc;
  }
  let proto: object | null = el;
  while (proto && proto !== Object.prototype) {
    const desc = Object.getOwnPropertyDescriptor(proto, 'currentTime');
    if (desc?.get && desc?.set) return desc;
    proto = Object.getPrototypeOf(proto);
  }
  return undefined;
}

function promotePreload(el: HTMLMediaElement): void {
  const src = el.currentSrc || el.src || '';
  if (!src || src.startsWith('data:')) return;
  try {
    if (el.preload !== 'auto') el.preload = 'auto';
  } catch {
    // Ignore read-only preload stubs in non-DOM test doubles.
  }
}

/** Strip any `#preview` fragment and unwrap `/api/preview-proxy-file?src=...` to its original source URL. */
export function extractOriginalPreviewSrc(src: string | undefined): string | undefined {
  if (!src) return undefined;
  const withoutHash = src.split('#')[0] ?? src;
  const qIndex = withoutHash.indexOf('?');
  if (qIndex >= 0) {
    const base = withoutHash.slice(0, qIndex);
    if (base.endsWith('/api/preview-proxy-file')) {
      const params = new URLSearchParams(withoutHash.slice(qIndex + 1));
      const raw = params.get('src');
      return raw || withoutHash;
    }
  }
  return withoutHash;
}

/** Release decoded media buffers, hardware decoder sessions, and HTTP sockets held by a video element without blocking UI scrub frames. */
export function releaseNativeVideoElement(video: HTMLVideoElement | null | undefined): void {
  if (!video) return;
  try {
    video.pause();
    video.removeAttribute('src');
    const schedule = typeof globalThis.setTimeout === 'function' ? globalThis.setTimeout : null;
    if (schedule) {
      schedule(() => {
        try {
          if (!video.isConnected && !video.getAttribute('src')) {
            video.load();
          }
        } catch {
          // Ignore teardown errors on detached nodes
        }
      }, 0);
    } else {
      video.load();
    }
  } catch {
    // Ignore teardown errors on detached nodes
  }
}

/**
 * Detect whether a `<video>` lives inside a Remotion premounted/postmounted
 * `<Sequence>` wrapper (`opacity: 0; pointer-events: none`) so the stall
 * watchdog does not abort an in-flight premount right before the clip cuts in.
 */
export function isVideoHiddenBySequence(video: HTMLVideoElement | null | undefined): boolean {
  if (!video || typeof (video as { parentElement?: unknown }).parentElement !== 'object') return false;
  let node: HTMLElement | null = (video as { parentElement?: HTMLElement | null }).parentElement ?? null;
  let depth = 0;
  while (node && depth < 40) {
    if (node.tagName === 'BODY' || node.tagName === 'HTML') break;
    const style = node.style;
    const ariaHidden = typeof node.getAttribute === 'function' ? node.getAttribute('aria-hidden') : null;
    if (
      style
      && ariaHidden !== 'true'
      && ((style.opacity === '0' && style.pointerEvents === 'none') || style.display === 'none')
    ) {
      return true;
    }
    node = node.parentElement ?? null;
    depth += 1;
  }
  return false;
}

export function attachNativeVideoStallWatchdog(
  video: HTMLVideoElement,
  options: {
    onFallback: (reason: string) => void;
    onReady?: () => void;
    onRecoverElement?: (reason: string) => void;
    isPremounted?: () => boolean;
    retryDelayMs?: number;
    fallbackDelayMs?: number;
  },
): () => void {
  const retryDelayMs = options.retryDelayMs ?? 1500;
  const fallbackDelayMs = options.fallbackDelayMs ?? 2000;
  const maxBudgetMs = retryDelayMs + fallbackDelayMs;
  const premountPollMs = Math.min(150, Math.max(20, retryDelayMs));
  let timer: ReturnType<typeof setTimeout> | null = null;
  let retried = false;
  let progressResets = 0;
  let stallStartedAtMs: number | null = null;
  let settled = false;
  let disposed = false;
  let awaitingWatchdogEmptied = false;
  let awaitingWatchdogLoadStart = false;
  let watchdogReloadSrc = '';
  let pendingReapplyCleanup: (() => void) | null = null;

  const isVideoStalled = () => video.readyState < 2 || video.seeking === true;

  const clearWatchdogReloadState = (clearReapply = false) => {
    awaitingWatchdogEmptied = false;
    awaitingWatchdogLoadStart = false;
    WATCHDOG_PRESERVE_METADATA_SEEK.delete(video);
    if (clearReapply && pendingReapplyCleanup) {
      pendingReapplyCleanup();
      pendingReapplyCleanup = null;
    }
  };

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const resetStallClock = (resetRetry = false) => {
    progressResets = 0;
    stallStartedAtMs = null;
    if (resetRetry) retried = false;
    clearTimer();
  };

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    clearTimer();
    clearWatchdogReloadState(true);
    video.removeEventListener('loadstart', onLoadStart);
    video.removeEventListener('loadedmetadata', onLoadedMetadata);
    video.removeEventListener('loadeddata', onReady);
    video.removeEventListener('canplay', onReady);
    video.removeEventListener('canplaythrough', onReady);
    video.removeEventListener('playing', onReady);
    video.removeEventListener('seeking', onSeeking);
    video.removeEventListener('seeked', onSeeked);
    video.removeEventListener('progress', onProgress);
    video.removeEventListener('stalled', onStalledOrWaiting);
    video.removeEventListener('waiting', onStalledOrWaiting);
    video.removeEventListener('emptied', onEmptied);
    video.removeEventListener('error', onError);
  };

  const triggerFallback = (reason: string) => {
    if (settled || disposed) return;
    settled = true;
    cleanup();
    options.onFallback(reason);
    if (reason === 'video-decode-stalled' || reason === 'media-error') {
      options.onRecoverElement?.(reason);
    }
  };

  const checkZeroDimensions = (): boolean => {
    if (video.readyState >= 1 && video.videoWidth === 0 && video.videoHeight === 0) {
      triggerFallback('zero-video-dimensions');
      return true;
    }
    return false;
  };

  const scheduleWatch = () => {
    if (disposed || settled || timer !== null) return;
    const src = video.currentSrc || video.src || '';
    if (!src || !isVideoStalled()) return;
    if (options.isPremounted?.()) {
      // Do not burn the visible stall budget or call destructive video.load()
      // while the clip is still premounted off-screen.
      stallStartedAtMs = null;
      timer = setTimeout(() => {
        timer = null;
        if (disposed || settled || video.isConnected === false) return;
        if (checkZeroDimensions()) return;
        if (!isVideoStalled()) {
          resetStallClock(true);
          options.onReady?.();
          return;
        }
        scheduleWatch();
      }, premountPollMs);
      return;
    }
    const now = Date.now();
    if (stallStartedAtMs === null) stallStartedAtMs = now;
    const remainingBudgetMs = Math.max(0, maxBudgetMs - (now - stallStartedAtMs));
    const requestedDelay = retried ? fallbackDelayMs : retryDelayMs;
    const delay = Math.min(requestedDelay, remainingBudgetMs);
    timer = setTimeout(() => {
      timer = null;
      if (disposed || settled || video.isConnected === false) return;
      if (checkZeroDimensions()) return;
      if (!isVideoStalled()) {
        resetStallClock(true);
        options.onReady?.();
        return;
      }
      if (options.isPremounted?.()) {
        stallStartedAtMs = null;
        scheduleWatch();
        return;
      }
      const elapsed = stallStartedAtMs !== null ? Date.now() - stallStartedAtMs : maxBudgetMs;
      if (!retried && elapsed < maxBudgetMs) {
        retried = true;
        // Never wipe buffered state with .load() while Chromium is actively seeking or streaming.
        if (video.readyState >= 1 && (video.seeking || video.networkState === 2)) {
          scheduleWatch();
          return;
        }
        const targetTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
        const savedRate = Number.isFinite(video.playbackRate) && video.playbackRate > 0 ? video.playbackRate : 1;
        const wasPlaying = video.paused === false;
        const reloadStartedAt = Date.now();
        clearWatchdogReloadState(true);
        const onReapply = () => {
          pendingReapplyCleanup = null;
          if (disposed || settled) return;
          if (checkZeroDimensions()) return;
          try {
            if (video.playbackRate !== savedRate) {
              video.playbackRate = savedRate;
            }
            const reloadElapsedSec = Math.max(0, (Date.now() - reloadStartedAt) / 1000);
            const compensated = wasPlaying && reloadElapsedSec >= 0.05
              ? targetTime + reloadElapsedSec * savedRate
              : targetTime;
            const duration = video.duration;
            const clamped = Number.isFinite(duration) && duration > 0
              ? Math.min(Math.max(0, duration - 0.001), Math.max(0, compensated))
              : Math.max(0, compensated);
            if (clamped > 0 && Math.abs(video.currentTime - clamped) > 0.02) {
              video.currentTime = clamped;
            }
            if (wasPlaying && video.paused) {
              const playPromise = video.play?.();
              playPromise?.catch?.(() => {});
            }
          } catch { /* ignore */ }
        };
        video.addEventListener('loadedmetadata', onReapply, { once: true });
        pendingReapplyCleanup = () => video.removeEventListener('loadedmetadata', onReapply);
        // Chromium dispatches abort/emptied/loadstart asynchronously after video.load(),
        // so keep reload tracking armed until those queued events actually arrive.
        watchdogReloadSrc = video.currentSrc || video.src || '';
        awaitingWatchdogEmptied = true;
        awaitingWatchdogLoadStart = true;
        WATCHDOG_PRESERVE_METADATA_SEEK.set(video, watchdogReloadSrc);
        try {
          video.load();
        } catch {
          clearWatchdogReloadState(false);
          // Ignore load failures; fallback timer below handles unrecovered stalls.
        }
        scheduleWatch();
        return;
      }
      triggerFallback('video-decode-stalled');
    }, delay);
  };

  const onLoadStart = () => {
    const currentSrc = video.currentSrc || video.src || '';
    if (awaitingWatchdogLoadStart && (!currentSrc || !watchdogReloadSrc || currentSrc === watchdogReloadSrc)) {
      awaitingWatchdogLoadStart = false;
      awaitingWatchdogEmptied = false;
      WATCHDOG_PRESERVE_METADATA_SEEK.delete(video);
      return;
    }
    clearWatchdogReloadState(true);
    resetStallClock(true);
    if (isVideoStalled()) scheduleWatch();
  };

  const onLoadedMetadata = () => {
    clearWatchdogReloadState(false);
    if (checkZeroDimensions()) return;
    if (isVideoStalled()) scheduleWatch();
  };

  const onReady = () => {
    clearWatchdogReloadState(false);
    if (checkZeroDimensions()) return;
    if (!isVideoStalled()) {
      resetStallClock(true);
      options.onReady?.();
    } else {
      scheduleWatch();
    }
  };

  const onSeeking = () => {
    if (isVideoStalled()) scheduleWatch();
  };

  const onSeeked = () => {
    if (checkZeroDimensions()) return;
    if (!isVideoStalled()) {
      resetStallClock(true);
      options.onReady?.();
    } else {
      scheduleWatch();
    }
  };

  const onProgress = () => {
    if (disposed || settled || !isVideoStalled()) return;
    if (options.isPremounted?.()) return;
    if (timer !== null && progressResets < 1) {
      const elapsed = stallStartedAtMs !== null ? Date.now() - stallStartedAtMs : 0;
      if (elapsed < retryDelayMs) {
        progressResets += 1;
        clearTimer();
        scheduleWatch();
      }
    }
  };

  const onStalledOrWaiting = () => {
    if (isVideoStalled()) scheduleWatch();
  };

  const onEmptied = () => {
    if (awaitingWatchdogEmptied) {
      awaitingWatchdogEmptied = false;
      return;
    }
    resetStallClock(false);
  };

  const onError = () => {
    if (disposed || settled || video.isConnected === false) return;
    const src = video.currentSrc || video.src || '';
    if (!src) return;
    triggerFallback('media-error');
  };

  video.addEventListener('loadstart', onLoadStart);
  video.addEventListener('loadedmetadata', onLoadedMetadata);
  video.addEventListener('loadeddata', onReady);
  video.addEventListener('canplay', onReady);
  video.addEventListener('canplaythrough', onReady);
  video.addEventListener('playing', onReady);
  video.addEventListener('seeking', onSeeking);
  video.addEventListener('seeked', onSeeked);
  video.addEventListener('progress', onProgress);
  video.addEventListener('stalled', onStalledOrWaiting);
  video.addEventListener('waiting', onStalledOrWaiting);
  video.addEventListener('emptied', onEmptied);
  video.addEventListener('error', onError);

  if (!checkZeroDimensions() && isVideoStalled()) {
    scheduleWatch();
  }

  return cleanup;
}

/**
 * Idempotently harden a native `<video>` or shared `<audio>` element for
 * timeline playback:
 * 1. Promote `preload` to `'auto'` for real media URLs so premounted tags buffer.
 * 2. Coalesce `readyState === 0` (`HAVE_NOTHING`) `currentTime` writes until
 *    `loadedmetadata` arrives so Remotion does not thrash 30Hz seeks.
 * 3. Coalesce small sequential `currentTime` writes while `el.seeking === true`
 *    so Remotion's `seek-due-to-shift` never aborts an in-flight keyframe seek.
 */
export function attachNativeMediaElementGuard(el: HTMLMediaElement | null): void {
  if (!el) return;
  promotePreload(el);
  if (GUARDED_MEDIA_ELEMENTS.has(el)) return;
  GUARDED_MEDIA_ELEMENTS.add(el);

  let pendingMetadataSeek: number | null = null;
  let pendingMetadataSeekAtMs: number | null = null;
  let pendingSeekSrc: string | null = null;
  let metadataSeekScheduled = false;
  let inFlightSeekTarget: number | null = null;
  let inFlightSeekStartedAtMs: number | null = null;
  let deferredSeekTarget: number | null = null;
  let deferredSeekAtMs: number | null = null;
  let deferredSeekTimer: ReturnType<typeof setTimeout> | null = null;

  const descriptor = findCurrentTimeDescriptor(el);
  const nativeGet = descriptor?.get;
  const nativeSet = descriptor?.set;

  const clearDeferredTimer = () => {
    if (deferredSeekTimer !== null) {
      clearTimeout(deferredSeekTimer);
      deferredSeekTimer = null;
    }
  };

  const resetInFlightSeek = () => {
    clearDeferredTimer();
    inFlightSeekTarget = null;
    inFlightSeekStartedAtMs = null;
    deferredSeekTarget = null;
    deferredSeekAtMs = null;
  };

  const effectiveRate = () => {
    const rate = el.playbackRate;
    return Number.isFinite(rate) && rate > 0 ? rate : 1;
  };
  const coalesceWindowSeconds = () => Math.max(2.0, effectiveRate() * 2.5);
  const isInFlightSeekStale = () => (
    inFlightSeekStartedAtMs !== null && Date.now() - inFlightSeekStartedAtMs >= MAX_IN_FLIGHT_SEEK_MS
  );
  const compensateSeekLatency = (target: number, recordedAtMs: number | null, rate: number): number => {
    if (el.paused !== false || recordedAtMs === null) return target;
    const elapsedSeconds = Math.max(0, (Date.now() - recordedAtMs) / 1000);
    // Ignore sub-50ms synchronous jitter so deterministic unit tests and normal frames stay exact.
    if (elapsedSeconds < 0.05) return target;
    return target + elapsedSeconds * rate;
  };

  const flushDeferredSeek = () => {
    clearDeferredTimer();
    const pending = deferredSeekTarget;
    const pendingAtMs = deferredSeekAtMs;
    if (pending === null || el.readyState < 1 || !nativeGet || !nativeSet) {
      deferredSeekTarget = null;
      deferredSeekAtMs = null;
      if (!el.seeking) {
        inFlightSeekTarget = null;
        inFlightSeekStartedAtMs = null;
      }
      return;
    }
    const rate = effectiveRate();
    const compensatedPending = compensateSeekLatency(pending, pendingAtMs, rate);
    if (el.seeking && !isInFlightSeekStale()) {
      const drift = inFlightSeekTarget !== null ? Math.abs(compensatedPending - inFlightSeekTarget) : 0;
      if (drift <= coalesceWindowSeconds() * 1.5) {
        deferredSeekTimer = setTimeout(flushDeferredSeek, 1500);
        return;
      }
    }
    deferredSeekTarget = null;
    deferredSeekAtMs = null;
    const duration = el.duration;
    const clampedTarget = Number.isFinite(duration) && duration > 0
      ? Math.min(Math.max(0, duration - 0.001), Math.max(0, compensatedPending))
      : Math.max(0, compensatedPending);
    const current = Number(nativeGet.call(el));
    const threshold = el.paused ? 0.04 : Math.max(0.8, rate * 0.75);
    if (!Number.isFinite(current) || Math.abs(current - clampedTarget) > threshold) {
      inFlightSeekTarget = clampedTarget;
      inFlightSeekStartedAtMs = Date.now();
      nativeSet.call(el, clampedTarget);
      if (el.seeking) {
        deferredSeekTimer = setTimeout(flushDeferredSeek, 1500);
      } else {
        inFlightSeekTarget = null;
        inFlightSeekStartedAtMs = null;
      }
      return;
    }
    inFlightSeekTarget = null;
    inFlightSeekStartedAtMs = null;
  };

  const onLoadedMetadata = () => {
    metadataSeekScheduled = false;
    const target = pendingMetadataSeek;
    const recordedAtMs = pendingMetadataSeekAtMs;
    pendingMetadataSeek = null;
    pendingMetadataSeekAtMs = null;
    pendingSeekSrc = null;
    if (target === null || el.readyState < 1 || !nativeGet || !nativeSet) return;
    const compensatedTarget = compensateSeekLatency(target, recordedAtMs, effectiveRate());
    const duration = el.duration;
    const clampedTarget = Number.isFinite(duration) && duration > 0
      ? Math.min(Math.max(0, duration - 0.001), Math.max(0, compensatedTarget))
      : Math.max(0, compensatedTarget);
    const current = Number(nativeGet.call(el));
    if (!Number.isFinite(current) || Math.abs(current - clampedTarget) > 0.02) {
      inFlightSeekTarget = clampedTarget;
      inFlightSeekStartedAtMs = Date.now();
      nativeSet.call(el, clampedTarget);
      if (!el.seeking) {
        inFlightSeekTarget = null;
        inFlightSeekStartedAtMs = null;
      }
    }
  };

  const resetMetadataSeek = () => {
    pendingMetadataSeek = null;
    pendingMetadataSeekAtMs = null;
    pendingSeekSrc = null;
    if (metadataSeekScheduled) {
      metadataSeekScheduled = false;
      el.removeEventListener('loadedmetadata', onLoadedMetadata);
    }
  };

  el.addEventListener('seeked', flushDeferredSeek);
  el.addEventListener('error', () => {
    WATCHDOG_PRESERVE_METADATA_SEEK.delete(el);
    resetInFlightSeek();
  });
  el.addEventListener('abort', resetInFlightSeek);
  el.addEventListener('play', () => {
    const now = Date.now();
    if (pendingMetadataSeek !== null && pendingMetadataSeekAtMs === null) {
      pendingMetadataSeekAtMs = now;
    }
    if (deferredSeekTarget !== null && deferredSeekAtMs === null) {
      deferredSeekAtMs = now;
    }
  });
  el.addEventListener('pause', () => {
    pendingMetadataSeekAtMs = null;
    deferredSeekAtMs = null;
  });
  el.addEventListener('emptied', () => {
    const preservedSrc = WATCHDOG_PRESERVE_METADATA_SEEK.get(el);
    if (preservedSrc !== undefined) {
      WATCHDOG_PRESERVE_METADATA_SEEK.delete(el);
      const currentSrc = el.currentSrc || el.src || '';
      if (currentSrc && preservedSrc && currentSrc !== preservedSrc) {
        resetMetadataSeek();
      }
    } else {
      resetMetadataSeek();
    }
    resetInFlightSeek();
  });
  el.addEventListener('loadstart', () => {
    const currentSrc = el.currentSrc || el.src || '';
    if (pendingMetadataSeek !== null && currentSrc !== '' && currentSrc !== pendingSeekSrc) {
      resetMetadataSeek();
      WATCHDOG_PRESERVE_METADATA_SEEK.delete(el);
    }
    resetInFlightSeek();
    promotePreload(el);
  });

  if (!descriptor || descriptor.configurable === false || !nativeGet || !nativeSet) {
    return;
  }

  try {
    Object.defineProperty(el, 'currentTime', {
      configurable: true,
      enumerable: descriptor.enumerable ?? false,
      get() {
        if (el.readyState === 0 && pendingMetadataSeek !== null) {
          return pendingMetadataSeek;
        }
        if (el.seeking && deferredSeekTarget !== null && !isInFlightSeekStale()) {
          return deferredSeekTarget;
        }
        return nativeGet.call(el);
      },
      set(value: number) {
        if (!Number.isFinite(value)) return;
        const normalized = Math.max(0, value);
        if (el.readyState === 0) {
          const firstWhileUnloaded = pendingMetadataSeek === null;
          pendingMetadataSeek = normalized;
          pendingMetadataSeekAtMs = el.paused === false ? Date.now() : null;
          pendingSeekSrc = el.currentSrc || el.src || '';
          if (!metadataSeekScheduled) {
            metadataSeekScheduled = true;
            el.addEventListener('loadedmetadata', onLoadedMetadata, { once: true });
          }
          if (firstWhileUnloaded) {
            nativeSet.call(el, normalized);
          }
          return;
        }
        resetMetadataSeek();
        if (
          el.seeking
          && !isInFlightSeekStale()
          && inFlightSeekTarget !== null
          && Math.abs(normalized - inFlightSeekTarget) <= coalesceWindowSeconds()
        ) {
          deferredSeekTarget = normalized;
          deferredSeekAtMs = el.paused === false ? Date.now() : null;
          if (deferredSeekTimer === null) {
            deferredSeekTimer = setTimeout(flushDeferredSeek, 1500);
          }
          return;
        }
        clearDeferredTimer();
        deferredSeekTarget = null;
        deferredSeekAtMs = null;
        inFlightSeekTarget = normalized;
        inFlightSeekStartedAtMs = Date.now();
        nativeSet.call(el, normalized);
        if (!el.seeking) {
          inFlightSeekTarget = null;
          inFlightSeekStartedAtMs = null;
        }
      },
    });
  } catch {
    // Keep element functional if runtime locks own-property currentTime redefinition.
  }
}
