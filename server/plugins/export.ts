import type { Plugin } from 'vite';
import {
  exportJobResultName,
  unlinkWithRetry,
} from './export-runtime.ts';
import {
  registerGenerationCleanupPolicy,
  registerGenerationRetentionGuard,
} from './generation-jobs.ts';
import { getStoredEntry } from './project-store.ts';
import { isUnresolvedExportRecovery } from './project-store-export-recovery.ts';
import { resolveUploadFile, uploadDir } from '../media-dir.ts';
import { sweepStaleRenderTempDirs } from '../../remotion/render-temp-cleanup.mjs';
import { setUploadsDirProvider } from './export-rendering.ts';
import {
  registerProjectRenderFramesRoute,
  registerRenderClipRoute,
  registerRenderStillRoute,
} from './export-render-routes.ts';
import {
  registerExportJobRoute,
  registerExportRoute,
} from './export-job-routes.ts';

export { EXPORT_FPS_OPTIONS, EXPORT_RESOLUTIONS, exportScale, validateVideoParams } from './export-plan.ts';
export type { ExportResolution } from './export-plan.ts';

async function retainUnresolvedExportRecovery(renderId: string): Promise<boolean> {
  const stored = await getStoredEntry(`export-recovery:${renderId}`);
  return stored.found && isUnresolvedExportRecovery(stored.value, renderId);
}

export function exportPlugin(): Plugin {
  registerGenerationCleanupPolicy('server-export', async (result) => {
    const name = exportJobResultName(result.path, result.assetId);
    if (!name) throw new Error(`refusing to clean invalid server export result ${result.path}`);
    const file = resolveUploadFile(name);
    if (file) await unlinkWithRetry(file);
  });
  registerGenerationRetentionGuard('server-export', retainUnresolvedExportRecovery);
  return {
    name: 'openchatcut-export',
    configureServer(server) {
      setUploadsDirProvider(uploadDir);
      void sweepStaleRenderTempDirs({ maxAgeMs: 15 * 60_000 }).catch(() => undefined);

      registerRenderStillRoute(server);
      registerProjectRenderFramesRoute(server);
      registerRenderClipRoute(server);
      registerExportJobRoute(server);
      registerExportRoute(server);
    },
  };
}
