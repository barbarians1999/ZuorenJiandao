import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  attachNativeMediaElementGuard,
  attachNativeVideoStallWatchdog,
  extractOriginalPreviewSrc,
  isVideoHiddenBySequence,
  nativeAcceptableTimeShiftSeconds,
  releaseNativeVideoElement,
  withOpenEndedPreviewHash,
} from '../media/nativePlaybackGuard';
import { audioPlaybackWindows, selectActivePlayerAudioWindows } from './audioPlaybackWindow';
import { continuousVideoAudioGroups, sharedAudioVolume } from './transitionAudio';
import { isMatchingAudibleAudioElement, mediaUrlMatchesItemSrc } from '../components/timeline/usePlayheadPaint';
import type { TimelineItem, TimelineState } from './types';
import { GAUSSIAN_MOSAIC_ID, hasOnlyLocalGaussianBlur } from './mosaic';
import { applyLiveItemTransformPreview, applyLiveTransformToItem } from '../components/preview/liveTransformPreview';
import { previewLayerWindow, previewPremountFrames, previewTrackLayerWindow } from './compositionPlan';
import { createLiveItemTransformStore } from './LiveItemTransformContext';

// 1. Open-ended preview URL hash prevents Remotion #t=start,end early cutoffs.
assert.equal(withOpenEndedPreviewHash('/media/uploads/demo.mp4'), '/media/uploads/demo.mp4#preview');
assert.equal(
  withOpenEndedPreviewHash('/api/preview-proxy-file?src=%2Fmedia%2Fuploads%2F%E6%B5%8B%E8%AF%95.mp4&revision=1'),
  '/api/preview-proxy-file?src=%2Fmedia%2Fuploads%2F%E6%B5%8B%E8%AF%95.mp4&revision=1#preview',
);
assert.equal(withOpenEndedPreviewHash('/media/uploads/demo.mp4#t=0,5'), '/media/uploads/demo.mp4#t=0,5');
assert.equal(withOpenEndedPreviewHash('data:audio/mp3;base64,abc'), 'data:audio/mp3;base64,abc');

// 2. Acceptable time-shift headroom scales with playback rate and never drops below 2.2s.
assert.equal(nativeAcceptableTimeShiftSeconds(1, 1), 2.2);
assert.equal(nativeAcceptableTimeShiftSeconds(0.5, 1), 2.2);
assert.ok(Math.abs(nativeAcceptableTimeShiftSeconds(1.5, 1) - 3.3) < 1e-9);
assert.equal(nativeAcceptableTimeShiftSeconds(2, 2), 8.8);

// 3. Native media element guard upgrades preload and coalesces readyState===0 seeks.
{
  let nativeCurrentTime = 0;
  let nativeSetCalls = 0;

  class MockMediaElement {
    readyState = 0;
    duration = 120;
    preload = 'metadata';
    src = '/media/uploads/test.mp4';
    currentSrc = '/media/uploads/test.mp4';
    private readonly listeners = new Map<string, Set<() => void>>();

    get currentTime(): number {
      return nativeCurrentTime;
    }

    set currentTime(value: number) {
      nativeSetCalls += 1;
      nativeCurrentTime = value;
    }

    addEventListener(type: string, fn: () => void) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type)!.add(fn);
    }

    removeEventListener(type: string, fn: () => void) {
      this.listeners.get(type)?.delete(fn);
    }

    emit(type: string) {
      for (const fn of [...(this.listeners.get(type) ?? [])]) {
        fn();
      }
    }
  }

  const mockEl = new MockMediaElement();
  const el = mockEl as unknown as HTMLMediaElement;
  attachNativeMediaElementGuard(el);
  attachNativeMediaElementGuard(el); // idempotent

  assert.equal(el.preload, 'auto', 'metadata preload upgrades to auto for real media sources');

  for (let i = 0; i < 30; i += 1) {
    el.currentTime = 45 + i * 0.033;
  }
  assert.equal(nativeSetCalls, 1, '30 rapid readyState===0 writes only issue 1 initial native seek');
  assert.ok(Math.abs(el.currentTime - (45 + 29 * 0.033)) < 1e-6, 'getter exposes latest pending seek while unloaded');

  // Initial mount loadstart on the SAME src must not clear pendingMetadataSeek.
  mockEl.emit('loadstart');
  assert.ok(Math.abs(el.currentTime - (45 + 29 * 0.033)) < 1e-6, 'same-src loadstart preserves pending seek');

  // Simulate metadata arrival where Chromium had kept nativeCurrentTime at 0.
  nativeCurrentTime = 0;
  mockEl.readyState = 1;
  mockEl.emit('loadedmetadata');
  assert.equal(nativeSetCalls, 2, 'loadedmetadata applies the coalesced seek once');
  assert.ok(Math.abs(nativeCurrentTime - (45 + 29 * 0.033)) < 1e-6);

  // Subsequent normal seeks pass directly through.
  el.currentTime = 47;
  assert.equal(nativeSetCalls, 3);
  assert.equal(nativeCurrentTime, 47);

  // Shared-audio tag reuse resets via loadstart.
  mockEl.readyState = 0;
  mockEl.preload = 'metadata';
  mockEl.src = '/media/uploads/next.mp3';
  mockEl.currentSrc = '/media/uploads/next.mp3';
  mockEl.emit('loadstart');
  assert.equal(el.preload, 'auto');
  el.currentTime = 12;
  assert.equal(nativeSetCalls, 4);
  assert.equal(el.currentTime, 12);
}

// 4. Dense audio premount windows are capped so shared audio tags never exceed 32.
{
  const denseAudio: TimelineItem[] = Array.from({ length: 50 }, (_, idx) => ({
    id: `cut-${idx}`,
    name: `cut-${idx}`,
    kind: 'audio',
    track: 'A1',
    startFrame: idx * 3,
    durationInFrames: 3,
    src: '/media/uploads/speech.wav',
    srcInFrame: idx * 5,
  }));
  const windows = audioPlaybackWindows(denseAudio, denseAudio, [], undefined, 30, 30);
  const selected = selectActivePlayerAudioWindows(windows, 30, 6);
  const activeCount = selected.filter((w) => 30 >= w.activeFrom && 30 < w.to).length;
  const premountCount = selected.filter((w) => 30 < w.activeFrom).length;
  assert.equal(activeCount, 1, 'currently playing clip is always mounted');
  assert.ok(premountCount <= 6, `premount neighbors capped (${premountCount} <= 6)`);
  assert.ok(selected.length <= 7, 'total mounted tags stay well below 32');
}

// 5. Chinese filename matching & shared-slot disambiguation reject wrong cuts and <video> tags.
{
  assert.equal(
    mediaUrlMatchesItemSrc(
      'http://127.0.0.1:5199/media/uploads/%E8%A1%A1%E6%B0%B43-%E5%8E%9F%E5%A3%B0.wav#preview',
      '/media/uploads/衡水3-原声.wav',
    ),
    true,
  );
  assert.equal(
    mediaUrlMatchesItemSrc(
      'http://127.0.0.1:5199/api/preview-proxy-file?src=%2Fmedia%2Fuploads%2F%E6%B5%8B%E8%AF%95.mp4&revision=42#preview',
      '/media/uploads/测试.mp4',
    ),
    true,
  );
  assert.equal(mediaUrlMatchesItemSrc('data:audio/mp3;base64,xyz', '/media/uploads/a.mp3'), false);

  const item = {
    startFrame: 300,
    durationInFrames: 90,
    playbackRate: 1,
    srcInFrame: 600,
    src: '/media/uploads/中文配音.wav',
  };
  assert.equal(
    isMatchingAudibleAudioElement({
      tagName: 'VIDEO',
      paused: false,
      muted: false,
      seeking: false,
      readyState: 4,
      currentTime: 21,
      currentSrc: 'http://127.0.0.1:5199/media/uploads/%E4%B8%AD%E6%96%87%E9%85%8D%E9%9F%B3.wav',
      src: '/media/uploads/中文配音.wav',
    }, item, 30),
    false,
    'never match a <video> tag for audio clock sync',
  );
  assert.equal(
    isMatchingAudibleAudioElement({
      tagName: 'AUDIO',
      paused: false,
      muted: false,
      seeking: false,
      readyState: 4,
      currentTime: 5, // corresponds to frame -150, way outside [300..390]
      currentSrc: 'http://127.0.0.1:5199/media/uploads/%E4%B8%AD%E6%96%87%E9%85%8D%E9%9F%B3.wav',
      src: '/media/uploads/中文配音.wav',
    }, item, 30),
    false,
    'reject another shared <audio> tag from an earlier cut of the same file',
  );
  assert.equal(
    isMatchingAudibleAudioElement({
      tagName: 'AUDIO',
      paused: false,
      muted: false,
      seeking: false,
      readyState: 4,
      currentTime: 21, // sourceFrame 630 -> timelineFrame 330 (inside [300..390])
      currentSrc: 'http://127.0.0.1:5199/media/uploads/%E4%B8%AD%E6%96%87%E9%85%8D%E9%9F%B3.wav',
      src: '/media/uploads/中文配音.wav',
    }, item, 30),
    true,
    'matches the exact active <audio> tag for percent-encoded Chinese filenames',
  );
}

// 6. sharedAudioVolume & canShareAudio honor audioDetached and positive volume keyframes.
{
  const detachedPair: TimelineItem[] = [
    {
      id: 'v1', name: 'v1', kind: 'video', track: 'V1',
      startFrame: 0, durationInFrames: 60, src: '/a.mp4', srcInFrame: 0,
      audioDetached: true, volume: 0,
    },
    {
      id: 'v2', name: 'v2', kind: 'video', track: 'V1',
      startFrame: 60, durationInFrames: 60, src: '/a.mp4', srcInFrame: 60,
      audioDetached: false, volume: 1,
    },
  ];
  assert.equal(
    continuousVideoAudioGroups(detachedPair).length,
    0,
    'detached video clip must not share an audio group with an attached sibling',
  );
  assert.equal(
    sharedAudioVolume([detachedPair[0]!], false, () => 1),
    0,
    'audioDetached clip produces zero shared audio volume',
  );

  const keyframedSilentStart: TimelineItem = {
    id: 'v3', name: 'v3', kind: 'video', track: 'V1',
    startFrame: 0, durationInFrames: 60, src: '/a.mp4', srcInFrame: 0,
    volume: 0, keyframes: { volume: [{ frame: 0, value: 0 }, { frame: 30, value: 1 }] },
  };
  const volFn = sharedAudioVolume([keyframedSilentStart], false, () => 1);
  assert.equal(typeof volFn, 'function', 'volume:0 with positive keyframes stays audible');
  assert.equal((volFn as (f: number) => number)(30), 1);
}

// 7. Preview source extraction, stall watchdog, zero-dimension fallback, and direct React 19 teardown.
{
  assert.equal(extractOriginalPreviewSrc('/media/uploads/demo.mp4#preview'), '/media/uploads/demo.mp4');
  assert.equal(
    extractOriginalPreviewSrc('/api/preview-proxy-file?src=%2Fmedia%2Fuploads%2F%E8%BD%BB%E7%9B%88.mp4&revision=2#preview'),
    '/media/uploads/轻盈.mp4',
  );

  class FakeWatchdogVideo {
    readyState = 0;
    videoWidth = 1920;
    videoHeight = 1080;
    currentTime = 12;
    src = '/media/uploads/hevc.mp4';
    currentSrc = '/media/uploads/hevc.mp4';
    isConnected = true;
    loadCalls = 0;
    private readonly listeners = new Map<string, Set<() => void>>();

    addEventListener(type: string, fn: () => void, opts?: { once?: boolean }) {
      const wrapped = opts?.once ? () => { this.removeEventListener(type, wrapped); fn(); } : fn;
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type)!.add(wrapped);
    }

    removeEventListener(type: string, fn: () => void) {
      this.listeners.get(type)?.delete(fn);
    }

    emit(type: string) {
      for (const fn of [...(this.listeners.get(type) ?? [])]) fn();
    }

    load() { this.loadCalls += 1; }
  }

  // Zero video dimensions (e.g. unsupported HEVC track playing audio-only black frame) triggers immediate fallback.
  {
    const v = new FakeWatchdogVideo();
    v.videoWidth = 0;
    v.videoHeight = 0;
    const reasons: string[] = [];
    const dispose = attachNativeVideoStallWatchdog(v as unknown as HTMLVideoElement, {
      onFallback: (reason) => reasons.push(reason),
      retryDelayMs: 20,
      fallbackDelayMs: 30,
    });
    v.readyState = 1;
    v.emit('loadedmetadata');
    assert.deepEqual(reasons, ['zero-video-dimensions']);
    dispose();
  }

  // Stall recovery: 1 bounded load() retry, then fallback if still readyState < 2.
  {
    const v = new FakeWatchdogVideo();
    const reasons: string[] = [];
    const dispose = attachNativeVideoStallWatchdog(v as unknown as HTMLVideoElement, {
      onFallback: (reason) => reasons.push(reason),
      retryDelayMs: 25,
      fallbackDelayMs: 25,
    });
    await new Promise((resolve) => setTimeout(resolve, 90));
    assert.equal(v.loadCalls, 1, 'watchdog performs one bounded load() retry');
    assert.deepEqual(reasons, ['video-decode-stalled'], 'persistent stall escalates to proxy fallback');
    dispose();
  }

  // Healthy ready clip cancels watchdog cleanly without retry or fallback.
  {
    const v = new FakeWatchdogVideo();
    const reasons: string[] = [];
    const dispose = attachNativeVideoStallWatchdog(v as unknown as HTMLVideoElement, {
      onFallback: (reason) => reasons.push(reason),
      retryDelayMs: 25,
      fallbackDelayMs: 25,
    });
    v.readyState = 4;
    v.emit('loadeddata');
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(v.loadCalls, 0);
    assert.deepEqual(reasons, []);
    dispose();
  }

  const runtimeSource = readFileSync(new URL('./RuntimeVideo.tsx', import.meta.url), 'utf8');
  assert.match(runtimeSource, /releaseNativeVideoElement\(videoElRef\.current\)/,
    'RuntimeVideo must release unmounted <video> elements directly via element ref (React 19 clears containerRef.current before cleanup)');

  // releaseNativeVideoElement pauses + clears src synchronously without blocking the UI thread with synchronous load().
  let pausedCalls = 0;
  let removedSrc = false;
  let loadCalls = 0;
  const fakeVideo = {
    isConnected: false,
    src: '/media/uploads/slow.mp4',
    pause: () => { pausedCalls += 1; },
    removeAttribute: (name: string) => { if (name === 'src') removedSrc = true; },
    getAttribute: (name: string) => (name === 'src' && !removedSrc ? '/media/uploads/slow.mp4' : null),
    load: () => { loadCalls += 1; },
  };
  releaseNativeVideoElement(fakeVideo as unknown as HTMLVideoElement);
  assert.equal(pausedCalls, 1);
  assert.equal(removedSrc, true);
  assert.equal(loadCalls, 0, 'unmount does not synchronously stall on video.load()');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(loadCalls, 1, 'detached video.load() still runs asynchronously to free decoder slots');
}

// 8. In-flight seeking coalescing & stall watchdog protection during active seek.
{
  let nativeCurrentTime = 10;
  let nativeSetCalls = 0;

  class SeekingMediaElement {
    readyState = 2;
    seeking = false;
    networkState = 1;
    duration = 1200;
    preload = 'auto';
    src = '/media/uploads/long.mp4';
    currentSrc = '/media/uploads/long.mp4';
    private readonly listeners = new Map<string, Set<() => void>>();

    get currentTime(): number {
      return nativeCurrentTime;
    }

    set currentTime(value: number) {
      nativeSetCalls += 1;
      nativeCurrentTime = value;
      this.seeking = true;
    }

    addEventListener(type: string, fn: () => void) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type)!.add(fn);
    }

    removeEventListener(type: string, fn: () => void) {
      this.listeners.get(type)?.delete(fn);
    }

    emit(type: string) {
      for (const fn of [...(this.listeners.get(type) ?? [])]) {
        fn();
      }
    }
  }

  const mockEl = new SeekingMediaElement();
  const el = mockEl as unknown as HTMLMediaElement;
  attachNativeMediaElementGuard(el);

  // First seek enters seeking=true; subsequent small drift seeks within 1.5s coalesce until 'seeked'.
  el.currentTime = 500;
  assert.equal(nativeSetCalls, 1);
  assert.equal(mockEl.seeking, true);

  for (let i = 1; i <= 15; i += 1) {
    el.currentTime = 500 + i * 0.066; // simulating 2x playback drift while initial keyframe seek is still decoding
  }
  assert.equal(nativeSetCalls, 1, 'small sequential seeks while seeking=true must NOT abort in-flight Chromium seek');
  assert.ok(Math.abs(el.currentTime - (500 + 15 * 0.066)) < 1e-6, 'getter returns latest coalesced target while seeking');

  mockEl.seeking = false;
  mockEl.emit('seeked');
  assert.equal(nativeSetCalls, 2, 'seeked event flushes deferred seek target once');
  assert.ok(Math.abs(nativeCurrentTime - (500 + 15 * 0.066)) < 1e-6);

  // Large jump seek (>1.5s) overrides immediately even while seeking=true.
  el.currentTime = 900;
  assert.equal(nativeSetCalls, 3, 'large user jump >1.5s interrupts stale seek immediately');
  assert.equal(nativeCurrentTime, 900);
}

// 9. Watchdog skips destructive video.load() when metadata is loaded and element is still seeking/loading.
{
  class ActiveSeekWatchdogVideo {
    readyState = 1;
    seeking = true;
    networkState = 2; // NETWORK_LOADING
    videoWidth = 1920;
    videoHeight = 1080;
    currentTime = 420;
    src = '/media/uploads/long.mp4';
    currentSrc = '/media/uploads/long.mp4';
    isConnected = true;
    loadCalls = 0;
    private readonly listeners = new Map<string, Set<() => void>>();
    addEventListener(type: string, fn: () => void) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type)!.add(fn);
    }
    removeEventListener(type: string, fn: () => void) {
      this.listeners.get(type)?.delete(fn);
    }
    load() { this.loadCalls += 1; }
  }
  const v = new ActiveSeekWatchdogVideo();
  const reasons: string[] = [];
  const dispose = attachNativeVideoStallWatchdog(v as unknown as HTMLVideoElement, {
    onFallback: (reason) => reasons.push(reason),
    retryDelayMs: 15,
    fallbackDelayMs: 50,
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(v.loadCalls, 0, 'watchdog must not wipe buffers via load() while seeking or network-loading');
  assert.deepEqual(reasons, [], 'no premature fallback before fallbackDelayMs');
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(v.loadCalls, 0, 'still no destructive load() while stuck seeking');
  assert.deepEqual(reasons, ['video-decode-stalled'], 'persistent decode stall after full deadline escalates cleanly to proxy fallback');
  dispose();

  // 2x playback rate allows wider in-flight coalescing without aborting a slow 1s GOP seek.
  {
    let nativeTime2x = 100;
    let setCalls2x = 0;
    class Seeking2xMediaElement {
      readyState = 2;
      seeking = false;
      playbackRate = 2;
      paused = false;
      duration = 1200;
      preload = 'auto';
      src = '/media/uploads/long2x.mp4';
      currentSrc = '/media/uploads/long2x.mp4';
      private readonly listeners = new Map<string, Set<() => void>>();
      get currentTime() { return nativeTime2x; }
      set currentTime(value: number) {
        setCalls2x += 1;
        nativeTime2x = value;
        this.seeking = true;
      }
      addEventListener(type: string, fn: () => void) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type)!.add(fn);
      }
      removeEventListener(type: string, fn: () => void) { this.listeners.get(type)?.delete(fn); }
      emit(type: string) { for (const fn of [...(this.listeners.get(type) ?? [])]) fn(); }
    }
    const m2x = new Seeking2xMediaElement();
    const el2x = m2x as unknown as HTMLMediaElement;
    attachNativeMediaElementGuard(el2x);
    el2x.currentTime = 500;
    assert.equal(setCalls2x, 1);
    for (let i = 1; i <= 45; i += 1) {
      el2x.currentTime = 500 + i * 0.066; // ~3.0s drift over 1.5s wall time at 2x
    }
    assert.equal(setCalls2x, 1, '2x playback tolerates >1.5s drift during an active GOP seek without aborting');
    m2x.seeking = false;
    m2x.emit('seeked');
    assert.equal(setCalls2x, 2);
  }
}

// 10. hasOnlyLocalGaussianBlur predicate and LiveItemTransformPreview isolation.
{
  const blurClip: TimelineItem = {
    id: 'blur-1',
    name: 'blur',
    kind: 'video',
    track: 'V1',
    startFrame: 0,
    durationInFrames: 60,
    src: '/a.mp4',
    effects: [{ id: 'fx1', assetId: GAUSSIAN_MOSAIC_ID, overrides: {} }],
  };
  const mixedClip: TimelineItem = {
    ...blurClip,
    id: 'mixed-1',
    effects: [
      { id: 'fx1', assetId: GAUSSIAN_MOSAIC_ID, overrides: {} },
      { id: 'fx2', assetId: 'builtin:fx-color-invert', overrides: {} },
    ],
  };
  assert.equal(hasOnlyLocalGaussianBlur(blurClip), true);
  assert.equal(hasOnlyLocalGaussianBlur(mixedClip), false);
  assert.equal(hasOnlyLocalGaussianBlur({ ...blurClip, effects: [] }), false);

  const baseState: TimelineState = {
    fps: 30,
    width: 1920,
    height: 1080,
    selectedId: 'blur-1',
    selectedIds: ['blur-1'],
    items: [blurClip, mixedClip],
  };
  assert.equal(applyLiveItemTransformPreview(baseState, null), baseState, 'null live preview preserves referential identity');
  const nextState = applyLiveItemTransformPreview(baseState, {
    itemId: 'blur-1',
    transformPatch: { x: 12, y: -5, scale: 1.2 },
  });
  assert.notEqual(nextState, baseState);
  assert.equal(nextState.items[0]!.transform?.x, 12);
  assert.equal(nextState.items[0]!.transform?.scale, 1.2);
  assert.equal(nextState.items[1], mixedClip, 'untouched items keep identical object references');
  assert.equal(baseState.items[0]!.transform, undefined, 'source state stays immutable');

  // applyLiveTransformToItem only transforms matching itemId and leaves others referentially identical.
  assert.equal(applyLiveTransformToItem(mixedClip, { itemId: 'blur-1', transformPatch: { x: 99 } }), mixedClip);
  const patchedItem = applyLiveTransformToItem(blurClip, {
    itemId: 'blur-1',
    transformPatch: { rotation: 15 },
    keyframeEntries: [{ prop: 'opacity', frame: 10, value: 0.5 }],
  });
  assert.equal(patchedItem.transform?.rotation, 15);
  assert.equal(patchedItem.keyframes?.opacity?.[0]?.value, 0.5);
}

// 11. Asymmetric beforeRadius in previewLayerWindow & structural zero-recompute / mosaic-skip guards.
{
  const windows = [
    { key: 'past-far', from: 0, to: 50 },
    { key: 'past-near', from: 50, to: 92 },
    { key: 'active', from: 100, to: 150 },
    { key: 'future-near', from: 150, to: 200 },
    { key: 'future-far', from: 210, to: 250 },
  ];
  // Current frame 100, forward premount 75, tight beforeRadius 12 -> keeps past-near (distance 8) and future-near (50), skips past-far (50 > 12).
  assert.deepEqual(
    previewLayerWindow(windows, 100, 75, 2, 12),
    new Set(['past-near', 'active', 'future-near']),
    'tight beforeRadius avoids retaining stale past decoders during 2x forward playback',
  );

  const previewPanelSrc = readFileSync(new URL('../components/PreviewPanel.tsx', import.meta.url), 'utf8');
  assert.match(previewPanelSrc, /LiveItemTransformContext\.Provider/, 'PreviewPanel injects live transform preview via context instead of rebuilding playerInputProps');
  assert.doesNotMatch(previewPanelSrc, /state:\s*effectivePreviewState/, 'Player inputProps must keep stable preview.state during live transform drags');

  const mosaicSurfaceSrc = readFileSync(new URL('./CompositionMosaicSurface.tsx', import.meta.url), 'utf8');
  assert.match(mosaicSurfaceSrc, /if\s*\(!active\)\s*\{/, 'TimelineMosaicBarrier short-circuits inactive frames before appearance/filter evaluation');

  const blurSurfaceSrc = readFileSync(new URL('./PlayerLocalBlurSurface.tsx', import.meta.url), 'utf8');
  assert.match(blurSurfaceSrc, /MutationObserver/, 'PlayerLocalBlurOverlay observes async/swapped <video> nodes');
}

// 12. 2x playback premount headroom, seek-latency compensation, bounded stall watchdog, and isolated transform store.
{
  assert.equal(previewPremountFrames(30, 1, true), 0, 'headless render never premounts');
  assert.equal(previewPremountFrames(30, 1, false), 45, '1x playback gives 1.5s premount headroom');
  assert.ok(previewPremountFrames(30, 2, false) >= 150, '2x playback gives >= 2.5s wall-clock premount headroom (150 timeline frames)');

  // Seek-latency compensation in flushDeferredSeek during >1x playback.
  let nativeTimeLatency = 100;
  let setCallsLatency = 0;
  class Latency2xMediaElement {
    readyState = 2;
    seeking = false;
    playbackRate = 2;
    paused = false;
    duration = 1200;
    preload = 'auto';
    src = '/media/uploads/latency2x.mp4';
    currentSrc = '/media/uploads/latency2x.mp4';
    private readonly listeners = new Map<string, Set<() => void>>();
    get currentTime() { return nativeTimeLatency; }
    set currentTime(value: number) {
      setCallsLatency += 1;
      nativeTimeLatency = value;
      this.seeking = true;
    }
    addEventListener(type: string, fn: () => void) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type)!.add(fn);
    }
    removeEventListener(type: string, fn: () => void) { this.listeners.get(type)?.delete(fn); }
    emit(type: string) { for (const fn of [...(this.listeners.get(type) ?? [])]) fn(); }
  }
  const latEl = new Latency2xMediaElement();
  const wrappedLatEl = latEl as unknown as HTMLMediaElement;
  attachNativeMediaElementGuard(wrappedLatEl);
  wrappedLatEl.currentTime = 500;
  // Record a deferred seek at 501.4 while seeking, then let 120ms elapse before seeked fires.
  wrappedLatEl.currentTime = 501.4;
  await new Promise((resolve) => setTimeout(resolve, 120));
  latEl.seeking = false;
  latEl.emit('seeked');
  assert.equal(setCallsLatency, 2, 'seeked flushes deferred target after latency');
  assert.ok(
    nativeTimeLatency > 501.58,
    `2x flushDeferredSeek compensates seek latency (got ${nativeTimeLatency.toFixed(3)} > 501.58 instead of stale 501.4)`,
  );

  // Watchdog respects bounded total deadline even when progress events fire during active seek/loading.
  class BoundedProgressVideo {
    readyState = 1;
    seeking = true;
    networkState = 2;
    videoWidth = 1920;
    videoHeight = 1080;
    currentTime = 10;
    src = '/media/uploads/bounded.mp4';
    currentSrc = '/media/uploads/bounded.mp4';
    isConnected = true;
    private readonly listeners = new Map<string, Set<() => void>>();
    addEventListener(type: string, fn: () => void) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type)!.add(fn);
    }
    removeEventListener(type: string, fn: () => void) { this.listeners.get(type)?.delete(fn); }
    emit(type: string) { for (const fn of [...(this.listeners.get(type) ?? [])]) fn(); }
    load() {}
  }
  const bv = new BoundedProgressVideo();
  const bvReasons: string[] = [];
  const disposeBv = attachNativeVideoStallWatchdog(bv as unknown as HTMLVideoElement, {
    onFallback: (reason) => bvReasons.push(reason),
    retryDelayMs: 30,
    fallbackDelayMs: 40,
  });
  await new Promise((resolve) => setTimeout(resolve, 15));
  bv.emit('progress');
  await new Promise((resolve) => setTimeout(resolve, 15));
  bv.emit('progress');
  await new Promise((resolve) => setTimeout(resolve, 75));
  assert.deepEqual(bvReasons, ['video-decode-stalled'], 'progress events cannot postpone fallback past bounded deadline');
  disposeBv();

  const guardSrc = readFileSync(new URL('../media/nativePlaybackGuard.ts', import.meta.url), 'utf8');
  assert.match(guardSrc, /retryDelayMs\s*\?\?\s*1500/, 'default stall retry delay is 1500ms');
  assert.match(guardSrc, /fallbackDelayMs\s*\?\?\s*2000/, 'default stall fallback delay is 2000ms');

  // External live transform store keeps PreviewPanel & unrelated items off the 60fps drag hot path.
  const store = createLiveItemTransformStore();
  let notifications = 0;
  const unsub = store.subscribe(() => { notifications += 1; });
  const itemASnapshot = () => {
    const cur = store.getSnapshot();
    return cur && cur.itemId === 'item-a' ? cur : null;
  };
  const itemBSnapshot = () => {
    const cur = store.getSnapshot();
    return cur && cur.itemId === 'item-b' ? cur : null;
  };
  assert.equal(itemBSnapshot(), null);
  store.setPreview({ itemId: 'item-a', transformPatch: { x: 25 } });
  assert.equal(notifications, 1);
  assert.equal(itemASnapshot()?.transformPatch?.x, 25);
  assert.equal(itemBSnapshot(), null, 'unrelated item snapshot stays strictly null during live drag');
  unsub();

  const previewPanelSrc = readFileSync(new URL('../components/PreviewPanel.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(previewPanelSrc, /useState<LiveItemTransformPreview/, 'PreviewPanel must not hold liveTransformPreview in React state');
  assert.doesNotMatch(previewPanelSrc, /effectiveOverlayState/, 'PreviewPanel must not clone state.items on every drag rAF');
  assert.match(previewPanelSrc, /createLiveItemTransformStore/, 'PreviewPanel provides a stable external store to LiveItemTransformContext');
  const overlaySrc = readFileSync(new URL('../components/preview/PreviewTransformOverlay.tsx', import.meta.url), 'utf8');
  assert.match(overlaySrc, /const \[livePreview, setLivePreview\] = useState<LiveItemTransformPreview \| null>\(null\)/, 'PreviewTransformOverlay tracks live drag preview locally without scanning all candidates');
}

// 13. Round-2 audit regressions: watchdog load() emptied isolation, premount idle seek non-compensation, and per-track premounting.
{
  // 13a. Watchdog retry video.load() emitting 'emptied' must NOT reset stall clock or cancel fallback.
  class EmptiedWatchdogVideo {
    readyState = 0;
    videoWidth = 1920;
    videoHeight = 1080;
    currentTime = 5;
    src = '/media/uploads/emptied.mp4';
    currentSrc = '/media/uploads/emptied.mp4';
    isConnected = true;
    loadCalls = 0;
    private readonly listeners = new Map<string, Set<() => void>>();
    addEventListener(type: string, fn: () => void, opts?: { once?: boolean }) {
      const wrapped = opts?.once ? () => { this.removeEventListener(type, wrapped); fn(); } : fn;
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type)!.add(wrapped);
    }
    removeEventListener(type: string, fn: () => void) { this.listeners.get(type)?.delete(fn); }
    emit(type: string) { for (const fn of [...(this.listeners.get(type) ?? [])]) fn(); }
    load() {
      this.loadCalls += 1;
      this.emit('emptied');
    }
  }
  const ev = new EmptiedWatchdogVideo();
  const evReasons: string[] = [];
  const disposeEv = attachNativeVideoStallWatchdog(ev as unknown as HTMLVideoElement, {
    onFallback: (reason) => evReasons.push(reason),
    retryDelayMs: 25,
    fallbackDelayMs: 35,
  });
  await new Promise((resolve) => setTimeout(resolve, 95));
  assert.equal(ev.loadCalls, 1, 'watchdog performs one load() retry');
  assert.deepEqual(evReasons, ['video-decode-stalled'], 'emptied event from watchdog load() must not wipe stall clock or cancel fallback');
  disposeEv();

  // 13b. Premounted clip (paused=true, readyState=0) must NOT compensate premount idle time on loadedmetadata.
  let premountNativeTime = 0;
  class PremountMetadataMediaElement {
    readyState = 0;
    paused = true;
    playbackRate = 2;
    duration = 1200;
    preload = 'auto';
    src = '/media/uploads/premount.mp4';
    currentSrc = '/media/uploads/premount.mp4';
    private readonly listeners = new Map<string, Set<() => void>>();
    get currentTime() { return premountNativeTime; }
    set currentTime(value: number) { premountNativeTime = value; }
    addEventListener(type: string, fn: () => void, opts?: { once?: boolean }) {
      const wrapped = opts?.once ? () => { this.removeEventListener(type, wrapped); fn(); } : fn;
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type)!.add(wrapped);
    }
    removeEventListener(type: string, fn: () => void) { this.listeners.get(type)?.delete(fn); }
    emit(type: string) { for (const fn of [...(this.listeners.get(type) ?? [])]) fn(); }
  }
  const pmEl = new PremountMetadataMediaElement();
  const wrappedPmEl = pmEl as unknown as HTMLMediaElement;
  attachNativeMediaElementGuard(wrappedPmEl);
  wrappedPmEl.currentTime = 500;
  await new Promise((resolve) => setTimeout(resolve, 100));
  pmEl.paused = false;
  pmEl.emit('play');
  pmEl.readyState = 1;
  pmEl.emit('loadedmetadata');
  assert.equal(premountNativeTime, 500, 'premount idle wait does not shift clip start forward when loadedmetadata fires right at play');

  // 13c. Upper-track overlays/text must NOT push main-track video cuts out of the 2-neighbor premount window.
  const tracksMap = new Map([
    ['V1', [
      { key: 'v1-current', from: 0, to: 100, decoderSource: '/main.mp4' },
      { key: 'v1-next', from: 120, to: 200, decoderSource: '/main.mp4' },
    ]],
    ['V2', [
      { key: 'v2-overlay-1', from: 105, to: 115, decoderSource: '/overlay1.webm' },
      { key: 'v2-overlay-2', from: 110, to: 118, decoderSource: '/overlay2.webm' },
    ]],
  ]);
  const perTrackActive = previewTrackLayerWindow(tracksMap, 90, 150, 2, 12);
  assert.equal(perTrackActive.has('v1-next'), true, 'upper-track overlays cannot starve main-track video premount');
  assert.equal(perTrackActive.has('v2-overlay-1'), true);
}

// 14. Black-screen recovery regressions: premount immunity, guarded reload seek/rate/play preservation,
//     element remount recovery on stuck seeks, mid-clip stall re-arm, error event escalation, and beforeNeighbors cap.
{
  // 14a. isVideoHiddenBySequence identifies Remotion premount wrapper without misclassifying aria-hidden background fill.
  const premountWrapper = { tagName: 'DIV', style: { opacity: '0', pointerEvents: 'none' }, getAttribute: () => null, parentElement: null };
  const visibleWrapper = { tagName: 'DIV', style: { opacity: '1', pointerEvents: 'auto' }, getAttribute: () => null, parentElement: null };
  const bgFillWrapper = { tagName: 'DIV', style: { opacity: '0', pointerEvents: 'none' }, getAttribute: (n: string) => (n === 'aria-hidden' ? 'true' : null), parentElement: null };
  assert.equal(isVideoHiddenBySequence({ parentElement: premountWrapper } as unknown as HTMLVideoElement), true);
  assert.equal(isVideoHiddenBySequence({ parentElement: visibleWrapper } as unknown as HTMLVideoElement), false);
  assert.equal(isVideoHiddenBySequence({ parentElement: bgFillWrapper } as unknown as HTMLVideoElement), false);

  // 14b. Premounted video must NOT be aborted by video.load() or escalated while hidden off-screen;
  //      once visible, stall timer begins cleanly and invokes onRecoverElement if wedged.
  class PremountedStuckVideo {
    readyState = 0;
    videoWidth = 1920;
    videoHeight = 1080;
    currentTime = 30;
    playbackRate = 2;
    paused = false;
    duration = 300;
    src = '/api/preview-proxy-file?src=%2Fmedia%2Fuploads%2Fclip.mp4&revision=1#preview';
    currentSrc = '/api/preview-proxy-file?src=%2Fmedia%2Fuploads%2Fclip.mp4&revision=1#preview';
    isConnected = true;
    loadCalls = 0;
    playCalls = 0;
    private readonly listeners = new Map<string, Set<() => void>>();
    addEventListener(type: string, fn: () => void, opts?: { once?: boolean }) {
      const wrapped = opts?.once ? () => { this.removeEventListener(type, wrapped); fn(); } : fn;
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type)!.add(wrapped);
    }
    removeEventListener(type: string, fn: () => void) { this.listeners.get(type)?.delete(fn); }
    emit(type: string) { for (const fn of [...(this.listeners.get(type) ?? [])]) fn(); }
    load() {
      this.loadCalls += 1;
      this.paused = true;
      this.playbackRate = 1;
      this.emit('emptied');
    }
    play() {
      this.playCalls += 1;
      this.paused = false;
      return Promise.resolve();
    }
  }

  let hidden = true;
  const pv = new PremountedStuckVideo();
  const pvFallbacks: string[] = [];
  const pvRecoveries: string[] = [];
  const disposePv = attachNativeVideoStallWatchdog(pv as unknown as HTMLVideoElement, {
    isPremounted: () => hidden,
    onFallback: (reason) => pvFallbacks.push(reason),
    onRecoverElement: (reason) => pvRecoveries.push(reason),
    retryDelayMs: 25,
    fallbackDelayMs: 30,
  });
  await new Promise((resolve) => setTimeout(resolve, 90));
  assert.equal(pv.loadCalls, 0, 'watchdog must not call video.load() while clip is still premounted');
  assert.deepEqual(pvFallbacks, [], 'watchdog must not escalate while clip is premounted');
  assert.deepEqual(pvRecoveries, []);

  // Clip enters viewport -> stall timer starts and escalates through retry -> element remount recovery.
  hidden = false;
  await new Promise((resolve) => setTimeout(resolve, 110));
  assert.equal(pv.loadCalls, 1, 'visible stalled clip runs bounded load() retry');
  assert.deepEqual(pvFallbacks, ['video-decode-stalled']);
  assert.deepEqual(pvRecoveries, ['video-decode-stalled'], 'persistent stall triggers fresh element remount recovery');
  disposePv();

  // 14c. Guarded video.load() from watchdog preserves pendingMetadataSeek, restores playbackRate, and resumes play().
  let guardedNativeTime = 0;
  class GuardedReloadVideo {
    readyState = 0;
    videoWidth = 1920;
    videoHeight = 1080;
    playbackRate = 1.5;
    paused = false;
    duration = 600;
    preload = 'auto';
    src = '/media/uploads/reload.mp4#preview';
    currentSrc = '/media/uploads/reload.mp4#preview';
    isConnected = true;
    loadCalls = 0;
    playCalls = 0;
    private readonly listeners = new Map<string, Set<() => void>>();
    get currentTime() { return guardedNativeTime; }
    set currentTime(value: number) { guardedNativeTime = value; }
    addEventListener(type: string, fn: () => void, opts?: { once?: boolean }) {
      const wrapped = opts?.once ? () => { this.removeEventListener(type, wrapped); fn(); } : fn;
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type)!.add(wrapped);
    }
    removeEventListener(type: string, fn: () => void) { this.listeners.get(type)?.delete(fn); }
    emit(type: string) { for (const fn of [...(this.listeners.get(type) ?? [])]) fn(); }
    load() {
      this.loadCalls += 1;
      this.paused = true;
      this.playbackRate = 1;
      guardedNativeTime = 0;
      this.emit('emptied');
      this.emit('loadstart');
    }
    play() {
      this.playCalls += 1;
      this.paused = false;
      return Promise.resolve();
    }
  }
  const grv = new GuardedReloadVideo();
  const grvEl = grv as unknown as HTMLVideoElement;
  attachNativeMediaElementGuard(grvEl);
  grvEl.currentTime = 120;
  const grvFallbacks: string[] = [];
  let grvReadyCount = 0;
  const disposeGrv = attachNativeVideoStallWatchdog(grvEl, {
    onReady: () => { grvReadyCount += 1; },
    onFallback: (reason) => grvFallbacks.push(reason),
    retryDelayMs: 25,
    fallbackDelayMs: 80,
  });
  await new Promise((resolve) => setTimeout(resolve, 45));
  assert.equal(grv.loadCalls, 1, 'watchdog triggered soft reload');
  // Simulate metadata arriving after soft reload: pendingMetadataSeek must survive emptied, playbackRate & play() restored.
  grv.readyState = 1;
  grv.emit('loadedmetadata');
  assert.ok(guardedNativeTime >= 120, `guarded reload preserved target seek >= 120s (got ${guardedNativeTime})`);
  assert.equal(grv.playbackRate, 1.5, 'soft reload restored playbackRate');
  assert.equal(grv.playCalls, 1, 'soft reload resumed playback');
  grv.readyState = 4;
  grv.emit('playing');
  assert.ok(grvReadyCount >= 1);
  // After healthy playback, retried resets so a LATER mid-clip stall gets a fresh soft retry instead of skipping straight to fallback.
  grv.readyState = 0;
  grv.emit('waiting');
  await new Promise((resolve) => setTimeout(resolve, 45));
  assert.equal(grv.loadCalls, 2, 'healthy recovery resets retry budget for future mid-clip stalls');
  disposeGrv();

  // 14d. Watchdog catches direct media 'error' event without waiting for stall timeout.
  const errVideo = new PremountedStuckVideo();
  const errReasons: string[] = [];
  const disposeErr = attachNativeVideoStallWatchdog(errVideo as unknown as HTMLVideoElement, {
    onFallback: (reason) => errReasons.push(reason),
    retryDelayMs: 500,
    fallbackDelayMs: 500,
  });
  errVideo.emit('error');
  assert.deepEqual(errReasons, ['media-error'], 'native media error escalates immediately');
  disposeErr();

  // 14e. Asymmetric beforeNeighbors caps trailing past decoders to 1 per track while keeping 2 upcoming cuts.
  const forwardTrack = new Map([
    ['V1', [
      { key: 'past-2', from: 70, to: 80 },
      { key: 'past-1', from: 80, to: 95 },
      { key: 'active', from: 95, to: 110 },
      { key: 'next-1', from: 110, to: 130 },
      { key: 'next-2', from: 130, to: 150 },
    ]],
  ]);
  const forwardWindow = previewTrackLayerWindow(forwardTrack, 100, 60, 2, 30, 1);
  assert.equal(forwardWindow.has('past-1'), true);
  assert.equal(forwardWindow.has('past-2'), false, 'beforeNeighbors=1 drops older past decoder');
  assert.equal(forwardWindow.has('next-1'), true);
  assert.equal(forwardWindow.has('next-2'), true, 'keeps 2 upcoming premounts per track');

  // 14f. RuntimeVideo wires premount awareness, remount recovery, and direct error fallback.
  const runtimeSrc = readFileSync(new URL('./RuntimeVideo.tsx', import.meta.url), 'utf8');
  assert.match(runtimeSrc, /isVideoHiddenBySequence/, 'RuntimeVideo passes premount visibility check to stall watchdog');
  assert.match(runtimeSrc, /onRecoverElement/, 'RuntimeVideo triggers fresh element remount on persistent decode stall');
  assert.match(runtimeSrc, /key=\{`\$\{recoveryNonce\}:\$\{props\.src \?\? ''\}`\}/, 'Html5Video remounts cleanly on recovery or src swap');

  // 14g. Deep premount wrapper (>8 ancestors, e.g. styled + masked + nested sequence) and display:none stage are detected.
  let deepNode: Record<string, unknown> = {
    tagName: 'DIV',
    style: { opacity: '0', pointerEvents: 'none' },
    getAttribute: () => null,
    parentElement: null,
  };
  for (let i = 0; i < 15; i += 1) {
    deepNode = { tagName: 'DIV', style: { opacity: '1' }, getAttribute: () => null, parentElement: deepNode };
  }
  assert.equal(isVideoHiddenBySequence({ parentElement: deepNode } as unknown as HTMLVideoElement), true,
    'deeply nested premounted sequence wrapper (depth 15) must still be recognized');
  const displayNoneWrapper = { tagName: 'DIV', style: { display: 'none' }, getAttribute: () => null, parentElement: null };
  assert.equal(isVideoHiddenBySequence({ parentElement: displayNoneWrapper } as unknown as HTMLVideoElement), true);

  // 14h. Asynchronous emptied/loadstart from video.load() (matching real Chromium) must NOT reset retried
  //      into an infinite load() loop and must preserve pendingMetadataSeek across async emptied.
  let asyncNativeTime = 0;
  class AsyncReloadStuckVideo {
    readyState = 0;
    videoWidth = 1920;
    videoHeight = 1080;
    playbackRate = 1;
    paused = false;
    duration = 600;
    preload = 'auto';
    src = '/media/uploads/async-stuck.mp4#preview';
    currentSrc = '/media/uploads/async-stuck.mp4#preview';
    isConnected = true;
    loadCalls = 0;
    private readonly listeners = new Map<string, Set<() => void>>();
    get currentTime() { return asyncNativeTime; }
    set currentTime(value: number) { asyncNativeTime = value; }
    addEventListener(type: string, fn: () => void, opts?: { once?: boolean }) {
      const wrapped = opts?.once ? () => { this.removeEventListener(type, wrapped); fn(); } : fn;
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type)!.add(wrapped);
    }
    removeEventListener(type: string, fn: () => void) { this.listeners.get(type)?.delete(fn); }
    emit(type: string) { for (const fn of [...(this.listeners.get(type) ?? [])]) fn(); }
    load() {
      this.loadCalls += 1;
      this.paused = true;
      asyncNativeTime = 0;
      setTimeout(() => {
        this.emit('abort');
        this.emit('emptied');
        this.emit('loadstart');
      }, 4);
    }
  }
  const asv = new AsyncReloadStuckVideo();
  const asvEl = asv as unknown as HTMLVideoElement;
  attachNativeMediaElementGuard(asvEl);
  asvEl.currentTime = 42;
  asvEl.currentTime = 45; // second unloaded write updates pendingMetadataSeek only
  const asvFallbacks: string[] = [];
  const asvRecoveries: string[] = [];
  const disposeAsv = attachNativeVideoStallWatchdog(asvEl, {
    onFallback: (reason) => asvFallbacks.push(reason),
    onRecoverElement: (reason) => asvRecoveries.push(reason),
    retryDelayMs: 30,
    fallbackDelayMs: 40,
  });
  await new Promise((resolve) => setTimeout(resolve, 160));
  assert.equal(asv.loadCalls, 1, 'async emptied/loadstart from video.load() must not loop load() infinitely');
  assert.deepEqual(asvFallbacks, ['video-decode-stalled']);
  assert.deepEqual(asvRecoveries, ['video-decode-stalled']);
  assert.equal(asvEl.currentTime, 45, 'pendingMetadataSeek survives async emptied from watchdog load()');
  disposeAsv();

  // 14i. Mid-playback wedged 'seeking' event (without 'waiting') re-arms watchdog and recovers,
  //      and 'media-error' invokes onRecoverElement so original-source transient errors remount.
  {
    const seekStuck = new PremountedStuckVideo();
    seekStuck.readyState = 4;
    const seekRecoveries: string[] = [];
    const disposeSeek = attachNativeVideoStallWatchdog(seekStuck as unknown as HTMLVideoElement, {
      onFallback: () => {},
      onRecoverElement: (reason) => seekRecoveries.push(reason),
      retryDelayMs: 25,
      fallbackDelayMs: 30,
    });
    // Simulate mid-playback seek wedging at readyState=1, seeking=true without firing 'waiting'.
    seekStuck.readyState = 1;
    (seekStuck as unknown as { seeking: boolean }).seeking = true;
    seekStuck.emit('seeking');
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(seekStuck.loadCalls, 0, 'wedged active seek skips destructive load()');
    assert.deepEqual(seekRecoveries, ['video-decode-stalled'], 'wedged seeking event without waiting still recovers');
    disposeSeek();

    const errRemount = new PremountedStuckVideo();
    const errRec: string[] = [];
    const disposeErrRemount = attachNativeVideoStallWatchdog(errRemount as unknown as HTMLVideoElement, {
      onFallback: () => {},
      onRecoverElement: (reason) => errRec.push(reason),
      retryDelayMs: 200,
      fallbackDelayMs: 200,
    });
    errRemount.emit('error');
    assert.deepEqual(errRec, ['media-error'], 'direct media-error notifies onRecoverElement for original-source remount');
    disposeErrRemount();
  }
}

console.log('timelinePlaybackStability.verify: all playback stability regressions passed');
