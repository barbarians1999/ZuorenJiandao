import assert from 'node:assert/strict';
import {
  requestPreviewProxy,
  retryPreviewProxy,
  resolvePreviewSrc,
  projectForPreview,
  memoizePreviewProjectDoc,
  memoizePreviewTimelineState,
  orderPreviewVideoSources,
  isPreviewSourceSilent,
  isPreviewSourceAlpha,
  isBrowserPlayableNativeAlpha,
  subscribePreviewSourceMeta,
  getPreviewSourceMetaVersion,
  previewProxyState,
  reportPreviewPlaybackFailure,
  forcePreviewProxy,
  retryPreviewProxies,
  setBackgroundProxyPaused,
  getProxySessionSummary,
  resetClientPreviewProxyCache,
} from './previewMedia';
import { resetPlaybackActivityForTests, setPlaybackBusy } from './playbackActivity';
import { setPreviewSourceMode } from './qualityPolicy';
import { docFromTimeline } from '../persist/projectStore';

const source = '/media/uploads/preview-force-check.mp4';
let calls = 0;
globalThis.fetch = async () => {
  calls++;
  return Response.json({
    source: { src: source, durationMs: 1_000, width: 640, height: 360, codec: 'h264', longGop: false },
    proxy: calls === 1
      ? { status: 'not-needed', reason: 'source-compatible' }
      : { status: 'ready', reason: 'forced', previewSrc: '/api/preview-proxy-file?src=check' },
  });
};

await requestPreviewProxy(source);
await requestPreviewProxy(source, true);
await requestPreviewProxy(source, true);
assert.equal(calls, 2, 'forced proxy generation is retried once and cached after it is ready');

const failedSource = '/media/uploads/failed-proxy.mp4';
const urls: string[] = [];
globalThis.fetch = async (input) => {
  urls.push(String(input));
  return Response.json({ source: { src: failedSource }, proxy: urls.length === 1
    ? { status: 'failed', reason: 'disk-full', error: 'disk full' }
    : { status: 'ready', reason: 'retry', previewSrc: '/proxy-retried.mp4' } });
};
await requestPreviewProxy(failedSource, true);
await requestPreviewProxy(failedSource, true);
await requestPreviewProxy(failedSource);
assert.equal(urls.length, 1, 'failed proxy does not automatically regenerate');
await Promise.all([retryPreviewProxy(failedSource), retryPreviewProxy(failedSource)]);
assert.equal(urls.length, 2, 'concurrent explicit retries share one request');
assert.match(urls[1], /force=1&retry=1/);
setPreviewSourceMode('proxy');
assert.equal(resolvePreviewSrc(source, { status: 'loading', reason: 'preparing' }), source);
assert.equal(resolvePreviewSrc(source, { status: 'failed', reason: 'failed', error: 'x' }), source);
assert.equal(resolvePreviewSrc(source, { status: 'ready', reason: 'ready', previewSrc: '/proxy.mp4' }), '/proxy.mp4');
setPreviewSourceMode('original');
assert.equal(resolvePreviewSrc(source, { status: 'ready', reason: 'ready', previewSrc: '/proxy.mp4' }), source);
const state = { fps: 30, width: 1920, height: 1080, selectedId: null, fit: 'contain' as const,
  items: [{ id: 'v', name: 'original', kind: 'video' as const, track: 'V1', src: source, startFrame: 0, durationInFrames: 60 }] };
const project = docFromTimeline(state);
const child = { ...project.timelines[0], id: 'nested', items: [{ ...state.items[0], id: 'child' }] };
project.timelines.push(child);
const saved = JSON.stringify(project);
const view = projectForPreview(project, new Map([[source, '/proxy.mp4']]));
assert.equal(JSON.stringify(project), saved, 'persistent document / undo / export input stays unchanged');
assert.equal(view.timelines[1].items[0].src, '/proxy.mp4', 'nested timeline gets view-only substitution');
assert.equal(project.timelines[1].items[0].src, source);
assert.notEqual(view.timelines[0].items[0], project.timelines[0].items[0]);

const alphaSource = '/media/uploads/alpha-overlay.webm';
let alphaCalls = 0;
globalThis.fetch = async () => {
  alphaCalls++;
  return Response.json({
    source: { src: alphaSource, durationMs: 1_000, width: 1280, height: 720, codec: 'vp9', longGop: false, hasAlpha: true },
    proxy: { status: 'not-needed', reason: 'alpha-channel-preserved' },
  });
};
await requestPreviewProxy(alphaSource, true);
await requestPreviewProxy(alphaSource, true);
assert.equal(alphaCalls, 1, 'alpha-channel-preserved result is cached without redundant forced retries');
setPreviewSourceMode('proxy');
assert.equal(
  resolvePreviewSrc(alphaSource, { status: 'not-needed', reason: 'alpha-channel-preserved' }),
  alphaSource,
  'smooth proxy mode keeps original transparent source rather than black opaque fallback',
);

const firstUrls = new Map([[source, '/proxy.mp4']]);
const secondUrls = new Map([[source, '/proxy.mp4']]);
const changedUrls = new Map([[source, '/proxy-v2.mp4']]);
const memoProject1 = memoizePreviewProjectDoc(null, project, firstUrls);
const memoProject2 = memoizePreviewProjectDoc(memoProject1, project, secondUrls);
assert.equal(memoProject2.output, memoProject1.output, 'unchanged URL map preserves ProjectDoc reference across playing transitions');
const memoProject3 = memoizePreviewProjectDoc(memoProject2, project, changedUrls);
assert.notEqual(memoProject3.output, memoProject1.output, 'updated URL map derives a fresh ProjectDoc view');

const memoState1 = memoizePreviewTimelineState(null, state, firstUrls);
const memoState2 = memoizePreviewTimelineState(memoState1, state, secondUrls);
assert.equal(memoState2.output, memoState1.output, 'unchanged URL map preserves TimelineState reference');

const silentOverlay = '/media/uploads/silent-overlay.webm';
const silentProxyUrl = '/api/preview-proxy-file?src=%2Fmedia%2Fuploads%2Fsilent-overlay.webm&format=webm&revision=1';
globalThis.fetch = async () => Response.json({
  source: { src: silentOverlay, durationMs: 1000, width: 1920, height: 1080, codec: 'vp9', longGop: true, hasAlpha: true, hasAudio: false },
  proxy: { status: 'ready', reason: 'high-resolution-alpha', previewSrc: silentProxyUrl },
});
await requestPreviewProxy(silentOverlay);
assert.equal(isPreviewSourceSilent(silentOverlay), true, 'silent overlay original src is marked silent');
assert.equal(isPreviewSourceSilent(silentProxyUrl), true, 'silent overlay alpha proxy url is marked silent');

const audibleVideo = '/media/uploads/audible-clip.mp4';
globalThis.fetch = async () => Response.json({
  source: { src: audibleVideo, durationMs: 1000, width: 1280, height: 720, codec: 'h264', longGop: false, hasAlpha: false, hasAudio: true },
  proxy: { status: 'not-needed', reason: 'source-compatible' },
});
await requestPreviewProxy(audibleVideo);
assert.equal(isPreviewSourceSilent(audibleVideo), false, 'audible video is not marked silent');

assert.equal(isPreviewSourceAlpha('/media/uploads/overlay.webm'), true);
assert.equal(isPreviewSourceAlpha('/media/uploads/overlay.alpha.webm'), true);
assert.equal(isPreviewSourceAlpha('/api/preview-proxy-file?src=x.mov&format=webm&revision=1'), true);
assert.equal(isPreviewSourceAlpha('/media/uploads/clip.mp4'), false);
assert.equal(isBrowserPlayableNativeAlpha('/media/uploads/overlay.webm'), true);
assert.equal(isBrowserPlayableNativeAlpha('/api/preview-proxy-file?src=x.mov&format=webm&revision=1'), true);
assert.equal(isBrowserPlayableNativeAlpha('/media/uploads/clip.mp4'), false);

const alphaMovSrc = '/media/uploads/prores-alpha.mov';
const proxyAlphaMovSrc = '/api/preview-proxy-file?src=%2Fmedia%2Fuploads%2Fprores-alpha.mov&format=webm&revision=2';
globalThis.fetch = async () => Response.json({
  source: { src: alphaMovSrc, durationMs: 1000, width: 1280, height: 720, codec: 'prores', longGop: false, hasAlpha: true, hasAudio: false },
  proxy: { status: 'ready', reason: 'unstable-codec', previewSrc: proxyAlphaMovSrc },
});
await requestPreviewProxy(alphaMovSrc);
assert.equal(isPreviewSourceAlpha(alphaMovSrc), true, 'probed MOV with alpha is flagged alpha');
assert.equal(isBrowserPlayableNativeAlpha(alphaMovSrc), false, 'unproxied MOV is not routed directly to native Html5Video');
assert.equal(isBrowserPlayableNativeAlpha(proxyAlphaMovSrc), true, 'proxied MOV WebM is routed to native Html5Video');

const silentNotNeededSrc = '/media/uploads/silent-small-overlay.webm';
let metaNotifications = 0;
const versionBefore = getPreviewSourceMetaVersion();
const unsubscribeMeta = subscribePreviewSourceMeta(() => { metaNotifications += 1; });
globalThis.fetch = async () => Response.json({
  source: { src: silentNotNeededSrc, durationMs: 1000, width: 640, height: 360, codec: 'vp9', longGop: false, hasAlpha: true, hasAudio: false },
  proxy: { status: 'not-needed', reason: 'alpha-channel-preserved' },
});
await requestPreviewProxy(silentNotNeededSrc);
unsubscribeMeta();
assert.ok(metaNotifications >= 1, 'metadata subscribers are notified when silent/alpha probe resolves even with status=not-needed');
assert.ok(getPreviewSourceMetaVersion() > versionBefore, 'meta version bumps on silent/alpha probe resolution');

const unorderedItems = [
  { id: 'late', name: 'late', kind: 'video' as const, track: 'V1', src: '/media/uploads/000-far-late.mp4', startFrame: 9000, durationInFrames: 300 },
  { id: 'early-past', name: 'early-past', kind: 'video' as const, track: 'V1', src: '/media/uploads/aaa-early.mp4', startFrame: 0, durationInFrames: 200 },
  { id: 'at-playhead', name: 'at-playhead', kind: 'video' as const, track: 'V1', src: '/media/uploads/zzz-current.mp4', startFrame: 400, durationInFrames: 300 },
  { id: 'next-up', name: 'next-up', kind: 'video' as const, track: 'V1', src: '/media/uploads/mmm-next.mp4', startFrame: 700, durationInFrames: 200 },
];
assert.deepEqual(
  orderPreviewVideoSources(unorderedItems, 450),
  [
    '/media/uploads/zzz-current.mp4',
    '/media/uploads/mmm-next.mp4',
    '/media/uploads/000-far-late.mp4',
    '/media/uploads/aaa-early.mp4',
  ],
  'playhead-active and upcoming clips prioritize ahead of alphabetically earlier far-away or already-passed clips',
);

// Deferred probeOnly upgrades cleanly to a full proxy request and respects playback busy gating.
resetPlaybackActivityForTests();
setPreviewSourceMode('auto');
const deferredSrc = '/media/uploads/far-away-clip.mp4';
const deferredUrls: string[] = [];
globalThis.fetch = async (input) => {
  const url = String(input);
  deferredUrls.push(url);
  if (url.includes('probeOnly=1')) {
    return Response.json({
      source: { src: deferredSrc, durationMs: 60_000, width: 3840, height: 2160, codec: 'h264', longGop: false, hasAlpha: false, hasAudio: false },
      proxy: { status: 'deferred', reason: 'deferred-offscreen' },
    });
  }
  return Response.json({
    source: { src: deferredSrc, durationMs: 60_000, width: 3840, height: 2160, codec: 'h264', longGop: false, hasAlpha: false, hasAudio: false },
    proxy: { status: 'ready', reason: 'high-resolution', previewSrc: '/api/preview-proxy-file?src=far-away-clip' },
  });
};
await requestPreviewProxy(deferredSrc, false, false, true);
assert.equal(deferredUrls.length, 1);
assert.match(deferredUrls[0]!, /probeOnly=1/);
assert.equal(isPreviewSourceSilent(deferredSrc), true, 'probeOnly still resolves silent/alpha metadata');
assert.equal(previewProxyState(deferredSrc).status, 'not-needed', 'deferred offscreen clip does not show loading');

setPlaybackBusy({ playing: true }, 0);
const pausedAutoPromise = requestPreviewProxy(deferredSrc, false, false, false);
await Promise.resolve();
assert.equal(deferredUrls.length, 1, 'queued auto-proxy waits while playback is busy');
setPlaybackBusy({ playing: false }, 0);
await pausedAutoPromise;
assert.equal(deferredUrls.length, 2, 'queued auto-proxy resumes automatically when playback becomes idle');
assert.doesNotMatch(deferredUrls[1]!, /probeOnly=1/);
resetPlaybackActivityForTests();

// Transient decode stall on a ready proxy must NOT mark it permanently failed.
const readyClip = '/media/uploads/ready-clip.mp4';
globalThis.fetch = async () => Response.json({
  source: { src: readyClip, durationMs: 10_000, width: 1920, height: 1080, codec: 'h264', longGop: false },
  proxy: { status: 'ready', reason: 'high-hd-bitrate', previewSrc: '/api/preview-proxy-file?src=ready-clip' },
});
await requestPreviewProxy(readyClip);
reportPreviewPlaybackFailure(readyClip, 'video-decode-stalled');
assert.equal(previewProxyState(readyClip).status, 'ready', 'transient stall preserves healthy ready proxy');
reportPreviewPlaybackFailure(readyClip, 'zero-video-dimensions');
assert.equal(previewProxyState(readyClip).status, 'failed', 'real decode failure marks ready proxy failed for recovery');

// Async control helpers (force, pause, retry) update session summary and proxy state cleanly
const asyncClip = '/media/uploads/async-clip.mp4';
const controlPayloads: Array<Record<string, unknown>> = [];
globalThis.fetch = async (_input, init) => {
  const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
  controlPayloads.push(body);
  const paused = body.action === 'pause';
  return Response.json({
    paused,
    playbackPaused: false,
    userPaused: paused,
    resolution: '720p',
    summary: {
      total: 1, queued: paused ? 1 : 0, probing: 0, running: paused ? 0 : 1,
      ready: 0, failed: 0, skipped: 0,
      paused, playbackPaused: false, userPaused: paused, resolution: '720p',
      activeSrc: paused ? null : asyncClip, activeProgress: paused ? null : 35,
    },
    items: [{
      src: asyncClip,
      proxy: paused
        ? { status: 'queued', reason: 'forced-by-user' }
        : { status: 'running', reason: 'forced-by-user', progress: 35 },
      forced: true,
    }],
  });
};
setPreviewSourceMode('proxy');
await forcePreviewProxy(asyncClip);
assert.equal(controlPayloads[0]?.action, 'force');
assert.equal(getProxySessionSummary().activeProgress, 35);
const asyncState = previewProxyState(asyncClip);
assert.equal(asyncState.status, 'loading');
if (asyncState.status === 'loading') assert.equal(asyncState.progress, 35);

await setBackgroundProxyPaused(true);
assert.equal(getProxySessionSummary().userPaused, true);
await retryPreviewProxies([asyncClip]);
assert.equal(controlPayloads.at(-1)?.action, 'retry');
resetClientPreviewProxyCache();
assert.equal(getProxySessionSummary().total, 0);

// Broken proxy reporting notifies server and blocks stale server sync from resurrecting the exact broken URL.
const brokenProxyClip = '/media/uploads/broken-proxy-clip.mp4';
const brokenProxyUrlV1 = '/api/preview-proxy-file?src=%2Fmedia%2Fuploads%2Fbroken-proxy-clip.mp4&revision=100';
const fixedProxyUrlV2 = '/api/preview-proxy-file?src=%2Fmedia%2Fuploads%2Fbroken-proxy-clip.mp4&revision=200';
const brokenControlCalls: Array<Record<string, unknown>> = [];
let serveFixedProxy = false;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.startsWith('/api/preview-proxy/control')) {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    brokenControlCalls.push(body);
    if (body.action === 'retry') serveFixedProxy = true;
    const proxy = body.action === 'playback-failed'
      ? { status: 'ready', reason: 'high-hd-bitrate', previewSrc: brokenProxyUrlV1 }
      : { status: 'ready', reason: 'retry', previewSrc: serveFixedProxy ? fixedProxyUrlV2 : brokenProxyUrlV1 };
    return Response.json({
      paused: false,
      playbackPaused: false,
      userPaused: false,
      resolution: '720p',
      summary: {
        total: 1, queued: 0, probing: 0, running: 0, ready: 1, failed: 0, skipped: 0,
        paused: false, playbackPaused: false, userPaused: false, resolution: '720p',
        activeSrc: null, activeProgress: null,
      },
      items: [{
        src: brokenProxyClip,
        source: { src: brokenProxyClip, durationMs: 10_000, width: 1920, height: 1080, codec: 'h264', longGop: false },
        proxy,
        forced: false,
      }],
    });
  }
  return Response.json({
    source: { src: brokenProxyClip, durationMs: 10_000, width: 1920, height: 1080, codec: 'h264', longGop: false },
    proxy: { status: 'ready', reason: 'high-hd-bitrate', previewSrc: brokenProxyUrlV1 },
  });
};
await requestPreviewProxy(brokenProxyClip);
assert.equal(previewProxyState(brokenProxyClip).status, 'ready');
reportPreviewPlaybackFailure(brokenProxyClip, 'proxy-decode-stalled');
await Promise.resolve();
await Promise.resolve();
assert.equal(previewProxyState(brokenProxyClip).status, 'failed', 'stale ready response with same broken URL cannot resurrect broken proxy');
assert.equal(brokenControlCalls.some((c) => c.action === 'playback-failed'), true, 'client notifies server of playback-failed proxy');
await retryPreviewProxies([brokenProxyClip]);
const recoveredState = previewProxyState(brokenProxyClip);
assert.equal(recoveredState.status, 'ready', 'explicit retry producing a new revision URL recovers cleanly');
if (recoveredState.status === 'ready') {
  assert.equal(recoveredState.previewSrc, fixedProxyUrlV2);
}
resetClientPreviewProxyCache();

console.log('previewMedia.verify: ok');
