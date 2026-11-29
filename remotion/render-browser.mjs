import { openBrowser, selectComposition } from '@remotion/renderer';
import { resolveRenderMemorySettings } from './performance.mjs';

export const browserExecutable = () => process.env.CC_BROWSER_EXECUTABLE || undefined;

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
  const browser = await openBrowserImpl('chrome', {
    browserExecutable: browserExecutable(),
    chromiumOptions: { gl },
  });
  let closePromise;
  const closeBrowser = () => closePromise ??= Promise.resolve(browser.close({ silent: true })).catch(() => undefined);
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
