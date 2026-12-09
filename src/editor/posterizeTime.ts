export const POSTERIZE_FPS_PRESETS = [0, 12, 8, 6] as const;
export const MIN_POSTERIZE_FPS = 1;
export const MAX_POSTERIZE_FPS = 30;

/**
 * Normalize an optional layer posterize cadence (fps).
 * Returns undefined for disabled/default values (null, undefined, '', <= 0).
 */
export function normalizePosterizeFps(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const clamped = Math.max(MIN_POSTERIZE_FPS, Math.min(MAX_POSTERIZE_FPS, n));
  return Math.round(clamped * 100) / 100;
}

/**
 * Quantize an item-local frame to the target posterize cadence (e.g. 12fps on a 30fps timeline)
 * so layer keyframes, entrance/exit motions, and vector draws step like stop-motion cutouts
 * while outer virtual cameras continue running smoothly at project fps.
 */
export function quantizeLocalFrame(
  localFrame: number,
  projectFps: number,
  posterizeFps?: number,
): number {
  if (!posterizeFps || posterizeFps <= 0 || !Number.isFinite(posterizeFps)) return localFrame;
  const baseFps = Number.isFinite(projectFps) && projectFps > 0 ? projectFps : 30;
  if (posterizeFps >= baseFps || localFrame <= 0) return localFrame;
  const bucket = Math.floor((localFrame * posterizeFps) / baseFps);
  return Math.round((bucket * baseFps) / posterizeFps);
}
