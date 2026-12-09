import { parseBuiltinTransitionId } from '../editor/transitionTypes';

export const SERVER_DIRECT_TEMPLATE_IDS: ReadonlySet<string> = new Set([
  'zuoren-explainer-scan-focus',
  'zuoren-explainer-flow-steps',
  'zuoren-explainer-data-counter',
  'zuoren-explainer-quote-card',
  'zuoren-explainer-strike-refute',
  'zuoren-explainer-bar-chart',
  'zuoren-explainer-line-chart',
  'zuoren-explainer-pie-chart',
  'zuoren-explainer-table',
  'zuoren-explainer-map-route',
]);

const GLOBAL_READ_TOOL_NAMES: Record<string, true> = {
  load_skill: true,
  ToolSearch: true,
};

const READ_ONLY_TOOL_NAMES = new Set([
  'read_timeline', 'list_templates', 'search_templates', 'list_audio',
  'read_script', 'view_timeline_frames', 'view_asset_frames', 'browse_library',
  'read_captions', 'read_project', 'read_transcript', 'find_transcript',
  'search_media', 'search_stock_media', 'search_fonts', 'analyze_music', 'inspect_music', 'music_edit_plan', 'music_image_plan',
  'read_agent_artifact', 'browse_local_media',
  'track_export', 'verify_export',
]);

const DRAFT_EDIT_TOOL_NAMES = new Set([
  'add_motion_graphic', 'update_item_props', 'move_item', 'set_item_timing',
  'duplicate_item', 'remove_item', 'split_item', 'add_audio', 'clear_timeline',
  'set_aspect_ratio', 'manage_timelines', 'edit_track', 'apply_script',
  'edit_item', 'manage_effects', 'edit_captions', 'update_watermark',
  'manage_markers', 'apply_caption_avoidance', 'place_graphics_in_safe_zone', 'auto_reframe',
  'apply_layout', 'manage_link_group',
  'manage_design_style',
  'import_timeline',
  'export_jianying_draft',
]);

const SERVER_DIRECT_READ_TOOL_NAMES: Record<string, true> = {
  read_timeline: true,
  read_agent_artifact: true,
  read_script: true,
  read_captions: true,
  read_project: true,
  read_transcript: true,
  find_transcript: true,
  browse_local_media: true,
  request_asset_download: true,
  view_timeline_frames: true,
  view_asset_frames: true,
  search_fonts: true,
  browse_library: true,
  list_templates: true,
  search_templates: true,
  probe_media: true,
};

const SERVER_DIRECT_EDIT_TOOL_NAMES: Record<string, true> = {
  update_item_props: true,
  move_item: true,
  set_item_timing: true,
  duplicate_item: true,
  remove_item: true,
  split_item: true,
  clear_timeline: true,
  set_aspect_ratio: true,
  manage_timelines: true,
  edit_track: true,
  apply_script: true,
  edit_captions: true,
  update_watermark: true,
  manage_markers: true,
  apply_layout: true,
  manage_link_group: true,
  export_jianying_draft: true,
  import_timeline: true,
  import_asset: true,
  import_assets: true,
  import_folder: true,
  import_media: true,
  finalize_uploaded_asset: true,
  manage_media_pool: true,
  manage_versions: true,
  edit_item: true,
};

const SERVER_DIRECT_BROWSER_ACTIONS: Record<string, true> = {
  preset_apply: true,
  preset_delete: true,
  preset_list: true,
  preset_rename: true,
  preset_save: true,
  bilingual: true,
};

export function isExternalGlobalReadTool(name: string): boolean {
  return GLOBAL_READ_TOOL_NAMES[name] === true;
}

export function isExternalReadTool(name: string): boolean {
  return READ_ONLY_TOOL_NAMES.has(name);
}

export function isExternalDraftTool(name: string): boolean {
  return isExternalReadTool(name) || DRAFT_EDIT_TOOL_NAMES.has(name);
}

function isOwnedDesignStyleMutation(
  name: string,
  args?: Readonly<Record<string, unknown>>,
): boolean {
  if (name !== 'manage_design_style') return false;
  const action = typeof args?.action === 'string' ? args.action : '';
  return action === 'save'
    || action === 'delete'
    || (action === 'update' && typeof args?.presetId === 'string' && !!args.presetId.trim());
}

/** Data-only tools that can execute against a server-side EditorCore draft.
 * This is intentionally explicit: every newly added tool remains browser-only
 * until its runtime dependencies and side effects are reviewed. */
export function isExternalServerDirectTool(name: string): boolean {
  return SERVER_DIRECT_READ_TOOL_NAMES[name] === true
    || SERVER_DIRECT_EDIT_TOOL_NAMES[name] === true;
}

function isRecordObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isOfflineEditItemCall(args: Readonly<Record<string, unknown>>): boolean {
  if (Array.isArray(args.adds)) {
    for (const entry of args.adds) {
      if (!isRecordObject(entry)) continue;
      const type = String(entry.type ?? '');
      const assetId = String(entry.assetId ?? '');
      if (type === 'effect') return false;
      if (type === 'transition' && !parseBuiltinTransitionId(assetId)) return false;
      if (type === 'motion-graphic' && assetId.startsWith('library:motion-graphic:')) {
        const tplId = assetId.slice('library:motion-graphic:'.length);
        if (!SERVER_DIRECT_TEMPLATE_IDS.has(tplId)) return false;
      }
      if (type === 'audio' && assetId.startsWith('library:sound:')) return false;
    }
  }
  if (Array.isArray(args.updates)) {
    for (const entry of args.updates) {
      if (!isRecordObject(entry)) continue;
      const type = String(entry.type ?? '');
      if (type === 'effect') return false;
      if (type === 'transition' && entry.assetId !== undefined && !parseBuiltinTransitionId(String(entry.assetId))) return false;
      if (entry.effectId !== undefined || entry.propertyOverrides !== undefined) return false;
    }
  }
  if (Array.isArray(args.deletes)) {
    for (const entry of args.deletes) {
      if (!isRecordObject(entry)) continue;
      const type = String(entry.type ?? '');
      if (!type || type === 'effect') return false;
    }
  }
  return true;
}

/** Some otherwise data-only tools multiplex browser-backed actions. */
export function isExternalServerDirectCall(
  name: string,
  args: Readonly<Record<string, unknown>>,
): boolean {
  if (!isExternalServerDirectTool(name)) return false;
  if (name === 'edit_item') return isOfflineEditItemCall(args);
  if (name !== 'edit_captions') return true;
  const action = typeof args.action === 'string' ? args.action.trim() : '';
  if (SERVER_DIRECT_BROWSER_ACTIONS[action] === true || action === 'bilingual') return false;
  const mode = typeof args.mode === 'string' ? args.mode.trim() : '';
  return action !== 'language_mode' || mode !== 'bilingual';
}

/** Real-project operations (generation, export, import, transcription, analysis
 * writes) — not available in isolated draft sessions; they act on the live
 * project and require a one-shot approval bound to the exact tool args and operation. Every
 * tool outside the draft/global-read whitelist is real: internal and external
 * agents see the same tool surface, only the confirmation gate differs. */
export function isExternalRealTool(
  name: string,
  args?: Readonly<Record<string, unknown>>,
): boolean {
  if (isOwnedDesignStyleMutation(name, args)) return true;
  return !isExternalDraftTool(name) && !isExternalGlobalReadTool(name);
}
