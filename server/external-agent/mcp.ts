import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { setImmediate as delayImmediate } from 'node:timers/promises';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import {
  cancelEditorCallsForOwner,
  connectedProjectIds,
  editorBinding,
  editSessionOwnerMatches,
  editorStatuses,
  ExternalEditorCallError,
  hasActiveEditSessionForProject,
  invokeEditorTool,
  isProjectConnected,
  onRegisteredToolsChanged,
  registeredTools,
  type EditorBinding,
} from './broker.ts';
import { sameEditorIdentity } from './broker-registry.ts';
import {
  bindingMode,
  bindBrowserForCall,
  boundProjectId,
  markMcpSessionStale,
  projectForRead,
  requestedProjectId,
  targetMcpProject,
  validateBrowserBinding,
  validateOfflineBinding,
  type McpBindingSession,
} from './mcp-binding.ts';
import { MCP_CONTROL_TOOL_NAMES, MCP_CONTROL_TOOLS } from './mcp-controls.ts';
import { offlineExternalToolSchemas } from './offline-tools.ts';
import type { OfflineEditorBinding } from './offline-runtime.ts';
import {
  createExternalProject,
  deleteExternalProject,
  duplicateExternalProject,
  listExternalProjects,
  renameExternalProject,
  resolveExternalProjectMeta,
  restoreExternalProject,
} from './projects.ts';
import { activeExternalProjectOwner } from './project-edit-ownership.ts';
import { exportProjectPreviewFrames } from '../headless-frame-export.ts';
import { mcpServerInstructions } from './mcp-instructions.ts';
import { registerMcpPrompts } from './mcp-prompts.ts';
import { mcpSessionStatus } from './mcp-session-status.ts';
import { trackServerExportJobs } from './server-export-tracker.ts';
import {
  activateMcpToolExposure,
  activatedMcpToolNames,
  initialMcpToolExposure,
  mcpToolExposureStatus,
  mcpToolListDigest,
  projectMcpToolExposure,
  requestedMcpToolExposure,
  sendMcpToolListChangedIfChanged,
  type McpToolExposure,
} from './mcp-tool-exposure.ts';
import {
  mcpToolError,
  projectMcpReply,
  toMcpContent,
  toStructuredContent,
} from './mcp-result.ts';
export { toMcpContent, toStructuredContent } from './mcp-result.ts';

export const ZUOREN_SKILL_BASELINE = '0.6.13.0';
export const OPENCHATCUT_SKILL_BASELINE = ZUOREN_SKILL_BASELINE;
export const MCP_SESSION_IDLE_LIMIT_MS = 60 * 60 * 1000;
export const MCP_SESSION_COUNT_LIMIT = 64;
export const MCP_POST_BODY_LIMIT_BYTES = 2 * 1024 * 1024;

const PROJECT_SELECTOR = {
  type: 'string',
  description: 'OpenChatCut project id. It must match the project bound to this MCP transport session.',
};

const PROJECT_LIFECYCLE_CONTROLS = new Set([
  'list_projects',
  'create_project',
  'delete_project',
  'restore_project',
  'duplicate_project',
  'rename_project',
  'target_project',
  'get_editor_url',
]);

interface McpSession extends McpBindingSession {
  server: Server | null;
  transport: StreamableHTTPServerTransport;
  toolListDigest: string;
  exposure: McpToolExposure;
  lastUsed: number;
}

const sessions = new Map<string, McpSession>();

function editorUrl(args: Record<string, unknown>, projectId: string, fallbackBase: string): string {
  const base = String(args.editorBaseUrl ?? '').trim() || fallbackBase;
  return `${base.replace(/\/+$/, '')}/#/editor/${encodeURIComponent(projectId)}`;
}

function fullMcpTools(session?: McpSession): Tool[] {
  const browserTools = registeredTools();
  const hasConnectedBrowser = connectedProjectIds().length > 0;
  const catalog = session?.offline
    ? offlineExternalToolSchemas()
    : hasConnectedBrowser || session?.binding
      ? browserTools
      : offlineExternalToolSchemas();
  const editorTools = catalog.filter((tool) => MCP_CONTROL_TOOL_NAMES[tool.name] !== true).map((tool): Tool => ({
    name: tool.name,
    description: tool.description,
    annotations: tool.annotations,
    inputSchema: {
      ...tool.input_schema,
      properties: {
        ...tool.input_schema.properties,
        editorProjectId: PROJECT_SELECTOR,
      },
    },
  }));
  return [...MCP_CONTROL_TOOLS, ...editorTools];
}

export function mcpTools(session?: McpSession): Tool[] {
  const tools = fullMcpTools(session);
  return session
    ? projectMcpToolExposure(session.exposure, tools, MCP_CONTROL_TOOL_NAMES)
    : tools;
}
function currentToolList(session: McpSession): Tool[] {
  const tools = mcpTools(session);
  session.toolListDigest = mcpToolListDigest(tools);
  return tools;
}

function mcpStatus(session: McpSession): Record<string, unknown> {
  const tools = mcpTools(session);
  return mcpSessionStatus({
    connectedProjectIds: connectedProjectIds(),
    editors: editorStatuses(),
    binding: session.binding ?? session.offline?.binding() ?? null,
    bindingMode: bindingMode(session),
    toolCount: tools.length,
    exposure: mcpToolExposureStatus(session.exposure, tools.length, fullMcpTools(session).length),
  });
}

async function callControlTool(
  session: McpSession,
  name: string,
  args: Record<string, unknown>,
  baseUrl: string,
): Promise<unknown | undefined> {
  if (name === 'openchatcut_status') return mcpStatus(session);
  if (name === 'list_projects') {
    const projects = await listExternalProjects(args.includeDeleted === true);
    return projects.map((project) => ({
      ...project,
      editorUrl: editorUrl(args, project.id, baseUrl),
    }));
  }
  if (name === 'create_project') {
    const project = await createExternalProject(args);
    return { ...project, editorUrl: editorUrl(args, project.id, baseUrl) };
  }
  if (name === 'delete_project') {
    const projectId = requestedProjectId(args.projectId);
    if (!projectId) throw new ExternalEditorCallError('rejected', 'projectId is required');
    let meta: Awaited<ReturnType<typeof resolveExternalProjectMeta>>;
    try {
      meta = await resolveExternalProjectMeta(projectId, true);
    } catch (error) {
      throw new ExternalEditorCallError(
        'rejected',
        error instanceof Error ? error.message : String(error),
      );
    }
    const expectedName = typeof args.expectedName === 'string'
      ? args.expectedName.trim()
      : typeof args.confirmName === 'string'
        ? args.confirmName.trim()
        : '';
    if (expectedName && expectedName !== meta.name) {
      throw new ExternalEditorCallError(
        'rejected',
        `Project name confirmation mismatch: expected "${expectedName}", actual "${meta.name}".`,
      );
    }
    if (hasActiveEditSessionForProject(meta.id)) {
      throw new ExternalEditorCallError(
        'rejected',
        `Cannot delete project "${meta.name}" (${meta.id}): an active edit session is in progress. Discard or finish it first.`,
      );
    }
    for (const s of sessions.values()) {
      if (s.offline?.binding().projectId === meta.id && s.offline.hasActiveSession()) {
        throw new ExternalEditorCallError(
          'rejected',
          `Cannot delete project "${meta.name}" (${meta.id}): an active offline edit session is in progress. Discard or finish it first.`,
        );
      }
    }
    const activeLease = await activeExternalProjectOwner(meta.id);
    const myOfflineOwnerId = session.offline && !session.offline.isReadOnly() && session.offline.binding().projectId === meta.id
      ? session.offline.ownershipOwnerId()
      : null;
    if (activeLease?.ownerKind === 'offline' && activeLease.ownerId !== myOfflineOwnerId) {
      throw new ExternalEditorCallError(
        'rejected',
        `Cannot delete project "${meta.name}" (${meta.id}): another offline MCP session holds an active lease on it.`,
      );
    }
    if (args.permanent === true && isProjectConnected(meta.id) && args.force !== true) {
      throw new ExternalEditorCallError(
        'rejected',
        `Cannot permanently delete project "${meta.name}" (${meta.id}) while it is open in an editor window; close it or pass force=true.`,
      );
    }
    const activeOfflineId = session.offline?.binding().projectId ?? null;
    if (activeOfflineId === meta.id) {
      await session.offline?.dispose();
      session.offline = null;
    }
    try {
      const result = await deleteExternalProject(meta.id, { permanent: args.permanent === true });
      const clearedBrowser = Boolean(session.binding && session.binding.projectId === result.projectId);
      if (clearedBrowser) session.binding = null;
      if (clearedBrowser || activeOfflineId === result.projectId) {
        await sendMcpToolListChangedIfChanged(session, mcpTools(session));
      }
      return result;
    } catch (error) {
      throw new ExternalEditorCallError(
        'rejected',
        error instanceof Error ? error.message : String(error),
      );
    }
  }
  if (name === 'restore_project') {
    const projectId = requestedProjectId(args.projectId);
    if (!projectId) throw new ExternalEditorCallError('rejected', 'projectId is required');
    try {
      const restored = await restoreExternalProject(projectId);
      return { ok: true, ...restored, editorUrl: editorUrl(args, restored.id, baseUrl) };
    } catch (error) {
      throw new ExternalEditorCallError(
        'rejected',
        error instanceof Error ? error.message : String(error),
      );
    }
  }
  if (name === 'duplicate_project') {
    const projectId = requestedProjectId(args.projectId) ?? boundProjectId(session);
    if (!projectId) throw new ExternalEditorCallError('rejected', 'projectId is required (or target a project first)');
    try {
      const duplicated = await duplicateExternalProject(
        projectId,
        typeof args.name === 'string' ? args.name : undefined,
      );
      return {
        ok: true,
        sourceProjectId: duplicated.sourceProjectId,
        newProjectId: duplicated.project.id,
        name: duplicated.project.name,
        editorUrl: editorUrl(args, duplicated.project.id, baseUrl),
      };
    } catch (error) {
      throw new ExternalEditorCallError(
        'rejected',
        error instanceof Error ? error.message : String(error),
      );
    }
  }
  if (name === 'rename_project') {
    const projectId = requestedProjectId(args.projectId) ?? boundProjectId(session);
    if (!projectId) throw new ExternalEditorCallError('rejected', 'projectId is required (or target a project first)');
    const patch: { name?: string; description?: string | null } = {};
    if (typeof args.name === 'string') {
      if (!args.name.trim()) throw new ExternalEditorCallError('rejected', 'name must be a non-empty string');
      patch.name = args.name;
    }
    if (args.description === null || typeof args.description === 'string') {
      patch.description = args.description;
    }
    if (patch.name === undefined && patch.description === undefined) {
      throw new ExternalEditorCallError('rejected', 'rename_project requires name and/or description');
    }
    try {
      const updated = await renameExternalProject(projectId, patch);
      return { ok: true, ...updated, editorUrl: editorUrl(args, updated.id, baseUrl) };
    } catch (error) {
      throw new ExternalEditorCallError(
        'rejected',
        error instanceof Error ? error.message : String(error),
      );
    }
  }
  if (name === 'target_project') {
    const projectId = requestedProjectId(args.projectId);
    if (!projectId) throw new ExternalEditorCallError('rejected', 'projectId is required');
    const url = editorUrl(args, projectId, baseUrl);
    const binding = await targetMcpProject(session, projectId, url, {
      openInEditor: typeof args.openInEditor === 'boolean' ? args.openInEditor : undefined,
      readOnly: args.readOnly === true ? true : undefined,
    });
    await sendMcpToolListChangedIfChanged(session, mcpTools(session));
    return { ok: true, bindingMode: bindingMode(session), binding, editorUrl: url };
  }
  if (name === 'get_editor_url') {
    try {
      const projectId = projectForRead(session, args.projectId);
      return { projectId, editorUrl: editorUrl(args, projectId, baseUrl) };
    } catch (error) {
      if (error instanceof ExternalEditorCallError) throw error;
      throw new ExternalEditorCallError('rejected', error instanceof Error ? error.message : String(error));
    }
  }
  if (name === 'export_preview_frames') {
    const projectId = requestedProjectId(args.projectId) || boundProjectId(session) || undefined;
    return exportProjectPreviewFrames({
      ...(projectId ? { projectId } : {}),
      ...(typeof args.projectFile === 'string' ? { projectFile: args.projectFile } : {}),
      ...(args.latest === true ? { latest: true } : {}),
      ...(typeof args.timelineId === 'string' ? { timelineId: args.timelineId } : {}),
      ...(Array.isArray(args.frames) ? { frames: args.frames.map(Number).filter(Number.isFinite) } : {}),
      ...(Array.isArray(args.seconds) ? { seconds: args.seconds.map(Number).filter(Number.isFinite) } : {}),
      ...(typeof args.fromSeconds === 'number' ? { fromSeconds: args.fromSeconds } : {}),
      ...(typeof args.toSeconds === 'number' ? { toSeconds: args.toSeconds } : {}),
      ...(typeof args.count === 'number' ? { count: args.count } : {}),
      ...(typeof args.format === 'string' ? { format: args.format as 'png' | 'jpg' | 'jpeg' } : {}),
      ...(typeof args.fullResolution === 'boolean' ? { fullResolution: args.fullResolution } : {}),
      ...(typeof args.grid === 'boolean' ? { grid: args.grid } : {}),
      ...(typeof args.outputDir === 'string' ? { outputDir: args.outputDir } : {}),
    });
  }
  return undefined;
}

async function callTool(
  session: McpSession,
  name: string,
  rawArgs: unknown,
  baseUrl: string,
): Promise<unknown> {
  const args: Record<string, unknown> = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)
    ? { ...rawArgs as Record<string, unknown> }
    : {};
  if (session.staleReason) throw new ExternalEditorCallError('stale', session.staleReason);
  const allowRevisionDrift = name === 'get_edit_session'
    && Boolean(
      session.id
      && session.binding
      && editSessionOwnerMatches(session.id, session.binding, args.editSessionId),
    );
  if (session.offline) {
    if (MCP_CONTROL_TOOL_NAMES[name] === true) {
      const skipOfflineValidation = PROJECT_LIFECYCLE_CONTROLS.has(name)
        || (name === 'export_preview_frames' && typeof args.projectFile === 'string' && args.projectFile.trim());
      if (!skipOfflineValidation) {
        await validateOfflineBinding(session);
      }
      return callControlTool(session, name, args, baseUrl);
    }
    if (!session.id) throw new ExternalEditorCallError('failed', 'MCP session initialization is incomplete.');
    const requested = requestedProjectId(args.editorProjectId);
    const projectId = session.offline.binding().projectId;
    if (requested && requested !== projectId) {
      throw new ExternalEditorCallError('rejected', `This MCP session is bound to project ${projectId}.`);
    }
    delete args.editorProjectId;
    return session.offline.execute(name, args);
  }
  const carriesSession = typeof args.editSessionId === 'string' && args.editSessionId.trim().length > 0;
  if (name === 'track_export' && !carriesSession && MCP_CONTROL_TOOL_NAMES[name] !== true) {
    const requested = Number(args.timeoutSeconds);
    const bounded = { ...args, ...(args.action === 'wait' ? { timeoutSeconds: Math.min(45, requested > 0 ? requested : 45) } : {}) };
    return await trackServerExportJobs(bounded);
  }
  const currentEditor = session.binding ? editorBinding(session.binding.projectId) : null;
  const sessionRevisionSynced = Boolean(
    carriesSession
    && session.id
    && currentEditor
    && editSessionOwnerMatches(session.id, currentEditor, args.editSessionId),
  );
  const skipBrowserSwitchValidation = (
    name === 'target_project'
    && requestedProjectId(args.projectId) !== null
    && requestedProjectId(args.projectId) !== session.binding?.projectId
  ) || (PROJECT_LIFECYCLE_CONTROLS.has(name) && name !== 'target_project');
  if (!skipBrowserSwitchValidation) {
    validateBrowserBinding(
      session,
      allowRevisionDrift,
      MCP_CONTROL_TOOL_NAMES[name] !== true,
      carriesSession && !sessionRevisionSynced,
    );
  }
  const control = await callControlTool(session, name, args, baseUrl);
  if (control !== undefined) return control;
  if (!session.id) throw new ExternalEditorCallError('failed', 'MCP session initialization is incomplete.');
  const binding = bindBrowserForCall(session, args.editorProjectId, allowRevisionDrift);
  delete args.editorProjectId;
  if ((name === 'track_progress' || name === 'track_export') && args.action === 'wait') {
    const requested = Number(args.timeoutSeconds);
    args.timeoutSeconds = Math.min(45, requested > 0 ? requested : 45);
  }
  let result: unknown;
  try {
    result = await invokeEditorTool(session.id, binding, name, args);
  } catch (error) {
    if (
      name === 'track_export'
      && error instanceof ExternalEditorCallError
      && (error.outcome === 'cancelled' || error.outcome === 'stale')
    ) {
      return await trackServerExportJobs(args);
    }
    throw error;
  }
  if (!allowRevisionDrift && session.binding) {
    const refreshed = editorBinding(session.binding.projectId);
    if (
      refreshed
      && sameEditorIdentity(refreshed, session.binding)
      && (!carriesSession || editSessionOwnerMatches(session.id, refreshed, args.editSessionId))
    ) {
      session.binding = refreshed;
    }
  }
  return result;
}
function ensureMcpToolExposed(session: McpSession, name: string): void {
  if (mcpTools(session).some((tool) => tool.name === name)) return;
  throw new ExternalEditorCallError(
    'rejected',
    `Tool "${name}" is not exposed in this MCP session. Call ToolSearch or load_skill first.`,
  );
}

async function activateMcpResult(
  session: McpSession,
  toolName: string,
  result: unknown,
): Promise<unknown> {
  const catalog = fullMcpTools(session);
  const activatedTools = activatedMcpToolNames(toolName, result, catalog);
  const next = activateMcpToolExposure(
    session.exposure,
    toolName,
    result,
    catalog,
  );
  if (next !== session.exposure) {
    session.exposure = next;
    await sendMcpToolListChangedIfChanged(session, mcpTools(session));
  }
  return activatedTools.length && result && typeof result === 'object' && !Array.isArray(result)
    ? { ...result, activatedTools }
    : result;
}

function makeServer(baseUrl: string, session: McpSession): Server {
  const server = new Server(
    { name: 'openchatcut', version: '1.0.0' },
    {
      capabilities: { tools: { listChanged: true }, prompts: {} },
      instructions: mcpServerInstructions(ZUOREN_SKILL_BASELINE, session.exposure.mode),
    },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: currentToolList(session) }));
  registerMcpPrompts(server);
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      ensureMcpToolExposed(session, request.params.name);
      const rawResult = await callTool(
        session,
        request.params.name,
        request.params.arguments,
        baseUrl,
      );
      const activatedResult = await activateMcpResult(
        session,
        request.params.name,
        rawResult,
      );
      const result = projectMcpReply(activatedResult);
      return {
        content: toMcpContent(result),
        structuredContent: toStructuredContent(result),
      };
    } catch (error) {
      if (
        request.params.name !== 'get_edit_session'
        && error instanceof ExternalEditorCallError
        && error.outcome === 'stale'
      ) {
        markMcpSessionStale(session, error.message);
        // Release offline workers and project ownership separately from the
        // transport, so a fresh connection can recover without waiting for TTL.
        await session.offline?.dispose();
        // A stale editor binding is a tool-level error, not a transport
        // failure. Keep the connection alive to deliver this response and
        // reject later calls with the same reason. Only explicit disconnect,
        // idle expiry, or session-cap eviction should close the transport.
      }
      const result = mcpToolError(error);
      return {
        isError: true,
        content: toMcpContent(result),
        structuredContent: result,
      };
    }
  });
  return server;
}

function forgetSession(
  session: McpSession,
  outcome: 'cancelled' | 'stale' | 'failed',
  message: string,
): void {
  void session.offline?.dispose();
  const id = session.id;
  if (!id) return;
  if (sessions.get(id) === session) sessions.delete(id);
  cancelEditorCallsForOwner(id, outcome, message);
}

function evictSession(
  id: string,
  outcome: 'cancelled' | 'stale' | 'failed' = 'cancelled',
  message = 'MCP transport session was evicted before the editor call completed.',
): void {
  const session = sessions.get(id);
  if (!session) return;
  forgetSession(session, outcome, message);
  void delayImmediate()
    .then(() => (session.server ? session.server.close() : session.transport.close()))
    .catch(() => undefined);
}

export function pruneMcpSessions(now = Date.now()): void {
  for (const [id, session] of sessions) {
    if (now - session.lastUsed > MCP_SESSION_IDLE_LIMIT_MS) {
      evictSession(id, 'cancelled', 'MCP transport session expired while the editor call was pending.');
    }
  }
  if (sessions.size <= MCP_SESSION_COUNT_LIMIT) return;
  const oldest = [...sessions.entries()].sort((left, right) => left[1].lastUsed - right[1].lastUsed);
  for (const [id] of oldest.slice(0, sessions.size - MCP_SESSION_COUNT_LIMIT)) {
    evictSession(id, 'cancelled', 'MCP transport session was evicted by the session count limit.');
  }
}

setInterval(() => {
  try { pruneMcpSessions(); } catch { /* interval must not die */ }
}, 10 * 60 * 1000).unref?.();

onRegisteredToolsChanged(() => {
  for (const session of sessions.values()) {
    if (session.server && !session.offline) {
      void sendMcpToolListChangedIfChanged(session, mcpTools(session));
    }
  }
});

function sessionIdOf(req: IncomingMessage): string | null {
  const value = req.headers['mcp-session-id'];
  return typeof value === 'string' && value ? value : null;
}

function sendSessionError(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    jsonrpc: '2.0',
    error: { code: status === 404 ? -32001 : -32000, message },
    id: null,
  }));
}

async function readMcpPostBody(req: IncomingMessage): Promise<unknown> {
  const contentType = typeof req.headers['content-type'] === 'string'
    ? req.headers['content-type'].split(';', 1)[0]!.trim().toLowerCase()
    : '';
  if (contentType !== 'application/json') throw new Error('MCP POST requires application/json');
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MCP_POST_BODY_LIMIT_BYTES) throw new Error('MCP request body exceeds 2 MiB');
    chunks.push(buffer);
  }
  if (bytes === 0) throw new Error('MCP request body is empty');
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new Error('MCP request body is invalid JSON');
  }
}

async function startMcpSession(
  req: IncomingMessage,
  res: ServerResponse,
  baseUrl: string,
  parsedBody: unknown,
): Promise<void> {
  let session: McpSession;
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: randomUUID,
    onsessioninitialized: (sessionId) => {
      session.id = sessionId;
      session.lastUsed = Date.now();
      sessions.set(sessionId, session);
      // Defer pruning so the initialization callback stays fast and a
      // concurrent onsessioninitialized cannot race with the eviction loop.
      void delayImmediate().then(() => pruneMcpSessions(session.lastUsed));
    },
  });
  session = {
    id: null,
    server: null,
    transport,
    exposure: initialMcpToolExposure(requestedMcpToolExposure(req)),
    toolListDigest: '',
    binding: null,
    offline: null,
    staleReason: null,
    lastUsed: Date.now(),
  };
  const server = makeServer(baseUrl, session);
  session.server = server;
  transport.onclose = () => {
    forgetSession(
      session,
      'cancelled',
      'MCP transport session closed before the editor call completed.',
    );
  };
  await server.connect(transport);
  await transport.handleRequest(req, res, parsedBody);
  if (!transport.sessionId) await server.close();
}


export function mcpSessionsForTest(): Array<{
  id: string;
  lastUsed: number;
  binding: EditorBinding | OfflineEditorBinding | null;
  bindingMode: 'browser' | 'offline' | null;
  staleReason: string | null;
  exposure: McpToolExposure;
}> {
  return [...sessions.entries()].map(([id, session]) => ({
    id,
    lastUsed: session.lastUsed,
    binding: session.binding ? { ...session.binding } : session.offline?.binding() ?? null,
    bindingMode: bindingMode(session),
    staleReason: session.staleReason,
    exposure: session.exposure,
  }));
}

export function setMcpSessionLastUsedForTest(id: string, lastUsed: number): void {
  const session = sessions.get(id);
  if (session) session.lastUsed = lastUsed;
}

export async function resetMcpSessionsForTest(): Promise<void> {
  const disposals = [...sessions.values()].flatMap((session) =>
    session.offline ? [session.offline.dispose()] : []);
  for (const id of sessions.keys()) evictSession(id);
  await Promise.all(disposals);
}

export async function handleMcpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  baseUrl: string,
): Promise<void> {
  let parsedBody: unknown;
  if (req.method === 'POST') {
    try {
      parsedBody = await readMcpPostBody(req);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'invalid MCP request body';
      sendSessionError(res, /exceeds/.test(message) ? 413 : 400, message);
      return;
    }
  }
  const sessionId = sessionIdOf(req);
  if (sessionId) {
    const now = Date.now();
    pruneMcpSessions(now);
    const session = sessions.get(sessionId);
    if (!session) {
      sendSessionError(res, 404, 'MCP session not found or expired');
      return;
    }
    if (req.method === 'DELETE') {
      forgetSession(session, 'cancelled', 'MCP transport session closed before the editor call completed.');
      await delayImmediate();
      await session.transport.handleRequest(req, res);
      return;
    }
    session.lastUsed = now;
    await session.transport.handleRequest(req, res, parsedBody);
    return;
  }
  if (req.method !== 'POST') {
    sendSessionError(res, 400, 'MCP session id is required');
    return;
  }
  await startMcpSession(req, res, baseUrl, parsedBody);
}
