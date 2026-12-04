import type { Tool } from '@modelcontextprotocol/sdk/types.js';

export const MCP_CONTROL_TOOLS: Tool[] = [
  {
    name: 'openchatcut_status',
    description: 'Show connected OpenChatCut editors, this transport session binding, and capability status.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'list_projects',
    description: 'List OpenChatCut projects, newest first.',
    inputSchema: {
      type: 'object',
      properties: {
        includeDeleted: { type: 'boolean' },
        editorBaseUrl: { type: 'string' },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'create_project',
    description: 'Create an empty OpenChatCut project with one active timeline and one video track.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        compositionWidth: { type: 'number' },
        compositionHeight: { type: 'number' },
        fps: { type: 'number' },
        editorBaseUrl: { type: 'string' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'delete_project',
    description: 'Delete an OpenChatCut project (soft-delete to trash by default, or pass permanent=true to permanently purge the project document, versions, and chat history). Blocked if an active edit session occupies the project.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Project id or unique prefix from list_projects.' },
        permanent: { type: 'boolean', description: 'When true, permanently purge the project from disk/database instead of soft-deleting (default false).' },
        expectedName: { type: 'string', description: 'Optional safety check: must match the target project name or deletion is rejected.' },
        force: { type: 'boolean', description: 'Allow permanent deletion even when the project is open in an idle editor window (still blocked while an active edit session is running).' },
      },
      required: ['projectId'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'restore_project',
    description: 'Restore a soft-deleted OpenChatCut project so it reappears in list_projects.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Soft-deleted project id or unique prefix.' },
        editorBaseUrl: { type: 'string' },
      },
      required: ['projectId'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'duplicate_project',
    description: 'Duplicate an OpenChatCut project (defaults to the bound project if projectId is omitted).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Source project id or unique prefix; defaults to the session bound project.' },
        name: { type: 'string', description: 'Display name for the copied project.' },
        editorBaseUrl: { type: 'string' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'rename_project',
    description: 'Rename or update the description of an OpenChatCut project (defaults to the bound project if projectId is omitted).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Target project id or unique prefix; defaults to the session bound project.' },
        name: { type: 'string', description: 'New project display name.' },
        description: { type: ['string', 'null'], description: 'New project description, or null to clear it.' },
        editorBaseUrl: { type: 'string' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'target_project',
    description: 'Bind or switch this MCP transport to a live browser editor, or to an existing stored project through the offline fallback (pass readOnly=true for a lockless read-only mount that never conflicts with active writers).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        editorBaseUrl: { type: 'string' },
        openInEditor: { type: 'boolean', description: 'When a Dashboard window is connected and this project is not yet open in an editor, automatically open it in the editor window (default true when Dashboard is open; set false to force background offline mount).' },
        readOnly: { type: 'boolean', description: 'Mount the stored project in lockless read-only mode (supports read_timeline, read_captions, view_timeline_frames, read_project without acquiring or blocking any write lock).' },
      },
      required: ['projectId'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'get_editor_url',
    description: 'Return the OpenChatCut editor URL for this session project or an explicitly named project.',
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string' }, editorBaseUrl: { type: 'string' } },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'export_preview_frames',
    description: 'Headless windowless still frame export (PNG/JPG) without opening any editor window or edit session. Renders specified seconds/frames from a stored projectId, projectFile JSON, or latest project and returns saved image file paths.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Stored project id (defaults to session bound project if omitted).' },
        projectFile: { type: 'string', description: 'Optional local JSON file path containing a ProjectDoc or TimelineState.' },
        latest: { type: 'boolean', description: 'When true and projectId/projectFile omitted, exports from the most recently updated project.' },
        timelineId: { type: 'string' },
        frames: { type: 'array', items: { type: 'number' }, description: 'Exact timeline frame indices to export.' },
        seconds: { type: 'array', items: { type: 'number' }, description: 'Exact timeline timestamps in seconds to export.' },
        fromSeconds: { type: 'number' },
        toSeconds: { type: 'number' },
        count: { type: 'number', description: 'Evenly sampled frame count when frames/seconds omitted (default 6).' },
        format: { type: 'string', enum: ['png', 'jpg', 'jpeg'], description: 'Output image format (default png).' },
        fullResolution: { type: 'boolean', description: 'Render at full canvas resolution (default true).' },
        grid: { type: 'boolean', description: 'Also write contact-sheet.jpg when exporting >= 2 frames.' },
        outputDir: { type: 'string', description: 'Directory to save exported image files (uses temp directory if omitted).' },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

export const MCP_CONTROL_TOOL_NAMES: Record<string, true> = Object.fromEntries(
  MCP_CONTROL_TOOLS.map((tool) => [tool.name, true]),
);
