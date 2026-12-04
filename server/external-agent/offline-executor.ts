import type { AgentContext } from '../../src/agent/context.js';
import { execAgentRuntimeTool } from '../../src/agent/tools/agent-runtime-tools.js';
import { execCaptionsTool } from '../../src/agent/tools/captions-tools.js';
import { CORE_DATA_TOOL_NAMES, execCoreDataTool } from '../../src/agent/tools/core-data-tools.js';
import { resolveUpdateItemPropsArgs } from '../../src/agent/fontResolver.js';
import { execMarkersTool } from '../../src/agent/tools/markers-tools.js';
import { execReadProjectTool } from '../../src/agent/tools/read-project-tools.js';
import { execScriptTool } from '../../src/agent/tools/script-tools.js';
import { execFindTranscript } from '../../src/agent/tools/transcript-find.js';
import { execReadTranscript } from '../../src/agent/tools/transcript-read.js';
import { execTimelineTool } from '../../src/agent/tools/timeline-tools.js';
import { execTrackTool } from '../../src/agent/tools/track-tools.js';
import { execWatermarkTool } from '../../src/agent/tools/watermark-tools.js';
import { execTimelineImportTool } from '../../src/agent/tools/timeline-import-tools.js';
import { execMediaPoolTool } from '../../src/agent/tools/media-pool-tools.js';
import { execLayoutTool } from '../../src/agent/tools/layout-tools.js';
import { execMulticamTool } from '../../src/agent/tools/multicam-tools.js';
import { captionCues, mediaItems } from '../../src/agent/tools/jianying-export-tool.js';
import { exportJianyingDraft } from './jianying-export.ts';
import { execOfflineEditItemTool } from './offline-edit-item.ts';
import { execOfflineFramesTool, OFFLINE_FRAMES_TOOL_NAMES } from './offline-frames-tools.ts';
import { execOfflineMediaTool, OFFLINE_MEDIA_TOOL_NAMES } from './offline-media-tools.ts';
import { execOfflineVersionTool } from './offline-version-tools.ts';

type Args = Record<string, unknown>;

/**
 * Execute only the dependency-closed tools reviewed for server-side EditorCore use.
 * This separate dispatch keeps GL, preview, IndexedDB, generation, and
 * render modules out of the desktop server bundle.
 */
export async function executeOfflineTool(
  name: string,
  args: Args,
  ctx: AgentContext,
  options?: { origin?: string },
): Promise<unknown> {
  if (OFFLINE_MEDIA_TOOL_NAMES.has(name)) return execOfflineMediaTool(name, args, ctx, options?.origin ?? '');
  if (OFFLINE_FRAMES_TOOL_NAMES.has(name)) return execOfflineFramesTool(name, args, ctx, options?.origin ?? '');
  if (name === 'manage_media_pool') return execMediaPoolTool(name, args, ctx);
  if (name === 'manage_versions') return execOfflineVersionTool(name, args, ctx);
  if (name === 'edit_item') return execOfflineEditItemTool(name, args, ctx);
  if (name === 'read_agent_artifact') return execAgentRuntimeTool(name, args, ctx);
  if (CORE_DATA_TOOL_NAMES.has(name)) {
    const nextArgs = name === 'update_item_props' ? await resolveUpdateItemPropsArgs(args, ctx) : args;
    return execCoreDataTool(name, nextArgs, ctx);
  }
  if (name === 'manage_timelines') return execTimelineTool(name, args, ctx);
  if (name === 'edit_track') return execTrackTool(name, args, ctx);
  if (name === 'read_script' || name === 'apply_script') return execScriptTool(name, args, ctx);
  if (name === 'read_captions' || name === 'edit_captions') return execCaptionsTool(name, args, ctx);
  if (name === 'update_watermark') return execWatermarkTool(name, args, ctx);
  if (name === 'manage_markers') return execMarkersTool(name, args, ctx);
  if (name === 'apply_layout') return execLayoutTool(name, args, ctx);
  if (name === 'manage_link_group') return execMulticamTool(name, args, ctx);
  if (name === 'export_jianying_draft') {
    const state = ctx.getState();
    return exportJianyingDraft({
      draftName: typeof args.draftName === 'string' && args.draftName.trim() ? args.draftName.trim().slice(0, 60) : '',
      draftsDir: typeof args.draftsDir === 'string' && args.draftsDir.trim() ? args.draftsDir.trim() : '',
      fps: state.fps,
      items: mediaItems(state.items).map((item) => ({
        kind: item.kind,
        src: item.src ?? '',
        startFrame: item.startFrame,
        durationInFrames: item.durationInFrames,
        volume: item.volume,
        name: item.name,
      })),
      captions: captionCues(state, state.captions),
    });
  }
  if (name === 'read_project') return execReadProjectTool(name, args, ctx);
  if (name === 'read_transcript') return execReadTranscript(args, ctx);
  if (name === 'find_transcript') return execFindTranscript(args, ctx);
  if (name === 'import_timeline') return execTimelineImportTool(name, args, ctx);
  return { error: `offline tool ${name} is not implemented` };
}
