import { spawn, spawnSync } from 'node:child_process';
import { openBrowser, selectComposition } from '@remotion/renderer';
import { resolveRenderMemorySettings } from './performance.mjs';

export const browserExecutable = () => process.env.CC_BROWSER_EXECUTABLE || undefined;

const activeBrowserPids = new Set();
let exitReaperInstalled = false;

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function forceKillProcessTreeSync(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } catch { /* ignore */ }
    return;
  }
  try {
    spawnSync('pkill', ['-KILL', '-P', String(pid)], { stdio: 'ignore' });
  } catch { /* ignore */ }
  try {
    process.kill(pid, 'SIGKILL');
  } catch { /* ignore */ }
}

async function forceKillProcessTree(pid) {
  if (!isPidAlive(pid)) return;
  if (process.platform === 'win32') {
    await new Promise((resolve) => {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.once('close', () => resolve());
      killer.once('error', () => resolve());
    });
    return;
  }
  await new Promise((resolve) => {
    const pkill = spawn('pkill', ['-KILL', '-P', String(pid)], { stdio: 'ignore' });
    pkill.once('close', () => resolve());
    pkill.once('error', () => resolve());
  });
  try {
    process.kill(pid, 'SIGKILL');
  } catch { /* ignore */ }
}

function ensureExitReaper() {
  if (exitReaperInstalled) return;
  exitReaperInstalled = true;
  process.once('exit', () => {
    for (const pid of activeBrowserPids) forceKillProcessTreeSync(pid);
    activeBrowserPids.clear();
  });
}

function browserPidOf(browser) {
  try {
    const pid = typeof browser?.process === 'function' ? browser.process()?.pid : undefined;
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

export function registerManagedBrowser(browser) {
  const pid = browserPidOf(browser);
  if (pid !== null) {
    ensureExitReaper();
    activeBrowserPids.add(pid);
  }
  return browser;
}

/** Close a Remotion headless browser with a bounded grace period and process-tree kill fallback. */
export async function closeBrowserSafely(browser, { graceMs = 4_000 } = {}) {
  if (!browser) return;
  const pid = browserPidOf(browser);
  let timer;
  try {
    await Promise.race([
      Promise.resolve(browser.close?.({ silent: true })).catch(() => undefined),
      new Promise((resolve) => {
        timer = setTimeout(resolve, graceMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (pid !== null) {
      if (isPidAlive(pid)) await forceKillProcessTree(pid);
      activeBrowserPids.delete(pid);
    }
  }
}

// Shared by movie and still rendering. Keep environment-specific browser
// ownership and cancellation here, separate from bundling and media encoding.
const RENDER_GL_OVERRIDES = new Set(['angle', 'angle-egl', 'egl', 'vulkan', 'swangle', 'null']);
export function resolveRenderGlBackend(platform = process.platform, options = {}) {
  const override = process.env.CC_RENDER_GL;
  // CLI/environment values are strings; Remotion expects actual null to omit
  // GL switches. Passing the string "null" is not the default-browser backend.
  if (override && RENDER_GL_OVERRIDES.has(override)) return override === 'null' ? null : override;
  if (options?.accelMode === 'compat') {
    return platform === 'darwin' ? 'angle' : 'swangle';
  }
  if (platform === 'win32') return 'angle';
  return platform === 'linux' ? 'angle-egl' : 'angle';
}

/** Own one browser across selection and rendering; close it once, including
 * cancellation during selection. Tests substitute the existing renderer seam. */
export async function withAbortableCompositionSelection({
  signal,
  selectionOptions,
  run,
  glBackend,
  accelMode,
  openBrowserImpl = openBrowser,
  selectCompositionImpl = selectComposition,
}) {
  signal?.throwIfAborted();
  const gl = glBackend !== undefined
    ? glBackend
    : accelMode !== undefined
      ? resolveRenderGlBackend(process.platform, { accelMode })
      : resolveRenderGlBackend();
  const browser = registerManagedBrowser(await openBrowserImpl('chrome', {
    browserExecutable: browserExecutable(),
    chromiumOptions: { gl },
  }));
  let closePromise;
  const closeBrowser = () => closePromise ??= closeBrowserSafely(browser);
  const onAbort = () => { void closeBrowser(); };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    signal?.throwIfAborted();
    const composition = await selectCompositionImpl({ ...resolveRenderMemorySettings(), ...selectionOptions, puppeteerInstance: browser });
    signal?.throwIfAborted();
    return await run(composition, browser);
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await closeBrowser();
  }
}
