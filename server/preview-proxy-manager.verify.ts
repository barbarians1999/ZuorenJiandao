import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PreviewProxyManager } from './preview-proxy-manager';
import type { PreviewSourceProbe } from './preview-proxy';

const root = await mkdtemp(join(tmpdir(), 'zuoren-proxy-mgr-'));
try {
  const lightSrc = '/media/uploads/light.mp4';
  const heavySrc = '/media/uploads/heavy-4k.mp4';
  const secondHeavySrc = '/media/uploads/second-4k.mp4';
  const brokenSrc = '/media/uploads/broken.mp4';
  const files = new Map<string, string>();
  for (const name of ['light.mp4', 'heavy-4k.mp4', 'second-4k.mp4', 'broken.mp4']) {
    const file = join(root, name);
    await writeFile(file, 'dummy');
    files.set(`/media/uploads/${name}`, file);
  }

  let activeProtected: string[] = [];
  const touched: string[] = [];
  const encodeOrder: string[] = [];
  let releaseGate: (() => void) | null = null;
  let blockHeavyOnce = true;

  const manager = new PreviewProxyManager({
    resolveSrc: async (src) => {
      const file = files.get(src);
      if (!file) return null;
      return { name: src.split('/').pop()!, file, source: { size: 100, mtimeMs: 1 } };
    },
    cachePath: (name, _source, kind, ext) => join(root, `${name}.${kind}.${ext}`),
    atomicBuild: async (path, build) => {
      const tmp = `${path}.tmp`;
      await build(tmp);
      await rename(tmp, path);
    },
    retainPath: () => () => {},
    touchAccess: (path) => { touched.push(path); },
    setActiveSources: (srcs) => { activeProtected = [...srcs]; },
    logError: () => {},
    getResolution: () => '720p',
    playbackResumeDelayMs: 0,
    probeSource: async (file): Promise<PreviewSourceProbe> => {
      if (file.endsWith('light.mp4')) {
        return {
          durationMs: 10_000, width: 1920, height: 1080, codec: 'h264',
          longGop: false, unstableCodec: false, bitrate: 4_000_000,
          hasBFrames: true, maxKeyframeGapSeconds: 2, frameRate: 30, hasAlpha: false, hasAudio: true,
        };
      }
      if (file.endsWith('broken.mp4')) {
        throw new Error('Invalid data found when processing input');
      }
      return {
        durationMs: 30_000, width: 3840, height: 2160, codec: 'h264',
        longGop: false, unstableCodec: false, bitrate: 25_000_000,
        hasBFrames: true, maxKeyframeGapSeconds: 2, frameRate: 30, hasAlpha: false, hasAudio: true,
      };
    },
    buildProxy: async (file, output, signal, opts) => {
      encodeOrder.push(file);
      opts?.onProgress?.(50);
      if (file.endsWith('heavy-4k.mp4') && blockHeavyOnce) {
        blockHeavyOnce = false;
        await new Promise<void>((resolve) => { releaseGate = resolve; });
      }
      if (signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      await writeFile(output, 'proxy-bytes');
    },
  });

  // 1. Sync returns immediately without waiting for slow ffmpeg, and updates active protected sources.
  const initial = await manager.syncSession({
    sources: [lightSrc, secondHeavySrc, heavySrc],
    activeSources: [lightSrc, secondHeavySrc, heavySrc],
    mode: 'proxy',
    playing: false,
  });
  assert.deepEqual(activeProtected, [lightSrc, secondHeavySrc, heavySrc]);
  assert.equal(initial.items.length, 3);

  // Wait briefly for probes & first encode to start on secondHeavySrc
  await new Promise((r) => setTimeout(r, 80));
  const mid = manager.getStatus([lightSrc, secondHeavySrc, heavySrc]);
  const lightItem = mid.items.find((i) => i.src === lightSrc);
  const secondItem = mid.items.find((i) => i.src === secondHeavySrc);
  assert.equal(lightItem?.proxy.status, 'not-needed', 'lightweight 1080p clip is skipped automatically');
  assert.equal(secondItem?.proxy.status, 'ready', 'playhead-ordered first heavy clip completes');
  assert.ok(touched.length >= 1, 'ready proxy touches access time');

  // Verify progress reporting on blocked heavySrc
  const runningSnap = manager.getStatus([heavySrc]);
  assert.equal(runningSnap.items[0]?.proxy.status, 'running');
  if (runningSnap.items[0]?.proxy.status === 'running') {
    assert.equal(runningSnap.items[0].proxy.progress, 50);
  }

  // 2. Playback pause gates new tasks until playback becomes idle
  manager.setPlaybackBusy(true);
  const pausedSnap = await manager.syncSession({
    sources: [brokenSrc],
    mode: 'proxy',
    playing: true,
  });
  assert.equal(pausedSnap.playbackPaused, true);
  assert.equal(pausedSnap.items[0]?.proxy.status, 'queued');
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(manager.getStatus([brokenSrc]).items[0]?.proxy.status, 'queued', 'probes/encodes pause while playing');

  // Unblock in-flight heavySrc and stop playback -> brokenSrc runs and reports friendly Chinese error
  releaseGate?.();
  manager.setPlaybackBusy(false);
  await new Promise((r) => setTimeout(r, 80));
  const afterIdle = manager.getStatus([heavySrc, brokenSrc]);
  assert.equal(afterIdle.items[0]?.proxy.status, 'ready');
  assert.equal(afterIdle.items[1]?.proxy.status, 'failed');
  if (afterIdle.items[1]?.proxy.status === 'failed') {
    assert.match(afterIdle.items[1].proxy.friendlyError, /无法解码/);
  }

  // 3. Force a lightweight clip and pause/resume control
  manager.setUserPaused(true);
  await manager.forceSources([lightSrc]);
  assert.equal(manager.getStatus([lightSrc]).items[0]?.proxy.status, 'queued', 'user pause holds forced queue');
  manager.setUserPaused(false);
  await new Promise((r) => setTimeout(r, 80));
  const forcedLight = manager.getStatus([lightSrc]).items[0];
  assert.equal(forcedLight?.proxy.status, 'ready', 'forced lightweight clip generates proxy when resumed');

  // 3b. Client playback-failed report marks entry failed, survives intervening syncSession(),
  //     and retry (even without explicit srcs) unlinks & rebuilds the broken proxy file.
  const lightProxyFile = join(root, 'light.mp4.proxy-720-v2.mp4');
  assert.equal(existsSync(lightProxyFile), true);
  const encodeCountBefore = encodeOrder.length;
  const failedSnap = await manager.markPlaybackFailed([lightSrc], 'media-error');
  const failedLight = failedSnap.items.find((i) => i.src === lightSrc);
  assert.equal(failedLight?.proxy.status, 'failed');
  if (failedLight?.proxy.status === 'failed') {
    assert.equal(failedLight.proxy.reason, 'proxy-playback-failed');
  }
  // An intervening syncSession (e.g. user pauses or seeks) must NOT resurrect the broken proxy file back to ready.
  const syncedAfterFail = await manager.syncSession({
    sources: [heavySrc, lightSrc],
    mode: 'proxy',
    playing: false,
  });
  const syncedLight = syncedAfterFail.items.find((i) => i.src === lightSrc);
  assert.equal(syncedLight?.proxy.status, 'failed', 'syncSession must not resurrect a playback-failed proxy from disk');
  if (syncedLight?.proxy.status === 'failed') {
    assert.equal(syncedLight.proxy.reason, 'proxy-playback-failed');
  }
  await manager.retrySources();
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(encodeOrder.length > encodeCountBefore, 'retrying all failed proxies unlinks old file and re-encodes');
  assert.equal(manager.getStatus([lightSrc]).items[0]?.proxy.status, 'ready');

  // 4. Reset after cache clear wipes in-memory items cleanly
  manager.resetAfterCacheClear();
  assert.equal(existsSync(lightProxyFile), true);
  assert.equal(manager.getStatus([lightSrc]).items[0]?.proxy.status, 'not-needed');

  manager.dispose();
  console.log('preview-proxy-manager.verify: async sync, smart skip, playback pause, progress, and force passed');
} finally {
  await rm(root, { recursive: true, force: true });
}
