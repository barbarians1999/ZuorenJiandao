import { readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const STALE_RENDER_TEMP_PREFIX = /^(?:react-motion-render|remotion-v\d+(?:\.\d+)*-assets|occ-export-qa-)/;

let activeRenders = 0;

export function activeRenderCount() {
  return activeRenders;
}

export function enterActiveRender() {
  activeRenders += 1;
}

export function leaveActiveRender() {
  activeRenders = Math.max(0, activeRenders - 1);
}

/**
 * Sweep orphaned Remotion / QA temporary directories from tmpdir when idle.
 * Never deletes directories while any export/still job is active, and by default
 * only removes directories older than `maxAgeMs` so unrelated runs are untouched.
 */
export async function sweepStaleRenderTempDirs({
  tmpRoot = os.tmpdir(),
  maxAgeMs = 30 * 60_000,
  nowMs = Date.now(),
  ignoreActiveGuard = false,
} = {}) {
  if (!ignoreActiveGuard && activeRenders > 0) {
    return { skipped: true, removed: 0, paths: [] };
  }
  let entries;
  try {
    entries = await readdir(tmpRoot, { withFileTypes: true });
  } catch {
    return { skipped: false, removed: 0, paths: [] };
  }
  const removed = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !STALE_RENDER_TEMP_PREFIX.test(entry.name)) continue;
    const fullPath = path.join(tmpRoot, entry.name);
    try {
      const info = await stat(fullPath);
      if (nowMs - info.mtimeMs < maxAgeMs) continue;
      if (!ignoreActiveGuard && activeRenders > 0) break;
      await rm(fullPath, { recursive: true, force: true });
      removed.push(fullPath);
    } catch {
      // Ignore locked/vanished temporary entries.
    }
  }
  return { skipped: false, removed: removed.length, paths: removed };
}
