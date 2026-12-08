import type { McpToolExposureMode } from './mcp-tool-exposure.ts';

export function mcpServerInstructions(
  skillBaseline: string,
  exposureMode: McpToolExposureMode,
): string {
  return [
    'Zuoren Jiandao is a local video editor, not an embedded AI chat. Plan, translate, write JSX and run models in Codex; use this MCP only for deterministic editor operations. Cloud generation and software-internal model/API configuration are unavailable.',
    `Prefer the bundled zrjd CLI (enable via Settings -> 外部 Agent 接入 (MCP & CLI) -> "一键启用 zrjd", then run zrjd status / zrjd inspect / zrjd batch / zrjd frames) for batch media import, timeline edits, compact audits, and contact-sheet frame checks (repo docs baseline: ${skillBaseline}).`,
    'Bind this MCP transport with target_project before editing (pass readOnly=true for a lockless read-only mount alongside active writers). A connected browser is preferred; an existing stored project can use the offline fallback when no browser owns it.',
    'The target response and openchatcut_status report bindingMode. Offline bindings expose server-direct data, local media import/upload, media pool, manage_versions, list_edit_sessions, and generic clip placement tools and require approvalMode="auto".',
    exposureMode === 'progressive'
      ? 'This client negotiated progressive tool exposure. Call ToolSearch for list_edit_sessions and recover_edit_session before browser session recovery; tools/list_changed is sent when the visible set grows.'
      : 'This client uses the compatibility tool surface. All currently available tools are listed.',
    'Read-only inspection tools (`read_timeline`, `read_captions`, `view_timeline_frames`, `read_project`, etc.) can be called without `begin_edit_session` (no write lock) to inspect the committed project, or with an active `editSessionId` to read/render that draft. For edits, call `begin_edit_session` first, pass `editSessionId` to every mutating editor tool, then call `review_edit_session` (or pass `autoCommit: true` for a single-step edit when auto-approve is active). For multi-agent chapter workflows, edit independent temporary projects in parallel and assemble them via `manage_timelines(action="import_from_project")`. Do not claim success until status is applied.',
    'Manual approval and visual/canvas inspection, GL effect/transition, network, preset, render, and export tools require opening the returned editorUrl.',
    'Offline review atomically commits the complete draft. A browser takeover or stored-project change makes the session stale with no partial edit.',
    'If the original MCP owner disconnects, call list_edit_sessions and recover_edit_session. Terminal stale, cancelled, or failed sessions cannot be reused; start a new edit session.',
    'Project lifecycle control tools (`list_projects`, `create_project`, `delete_project` with optional `permanent: true`, `restore_project`, `duplicate_project`, `rename_project`, `target_project` including switching projects) are available directly on the MCP control plane.',
    'A permanently stale MCP binding rejects further editor calls without closing the transport. Close it and initialize a new MCP connection before rebinding.',
  ].join(' ');
}
