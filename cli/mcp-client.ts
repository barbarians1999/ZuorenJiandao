import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface DiscoveryFile {
  readonly app?: string;
  readonly version?: string;
  readonly pid?: number;
  readonly origin?: string;
  readonly mcpEndpoint?: string;
  readonly tokenPath?: string;
  readonly tokenEnvVar?: string;
}

export interface ConnectionOptions {
  readonly url?: string;
  readonly token?: string;
  readonly profileId?: string;
  readonly home?: string;
  readonly clientName?: string;
  readonly clientVersion?: string;
}

export interface ResolvedConnection {
  readonly endpoint: string;
  readonly token: string;
  readonly origin: string | null;
  readonly discoveryPath: string;
  readonly appVersion: string | null;
  readonly source: 'explicit' | 'discovery';
}

export class ZrjdError extends Error {
  readonly code: string;
  readonly detail?: unknown;

  constructor(code: string, message: string, detail?: unknown) {
    super(message);
    this.name = 'ZrjdError';
    this.code = code;
    this.detail = detail;
  }
}

export function resolveDiscoveryPath(options: { home?: string; profileId?: string } = {}): string {
  const home = options.home ?? process.env.ZRJD_HOME?.trim() ?? homedir();
  const profileId = options.profileId?.trim() || process.env.ZRJD_PROFILE?.trim() || '';
  const root = profileId
    ? join(home, '.openchatcut', 'dev-profiles', profileId)
    : join(home, '.openchatcut');
  return join(root, 'discovery.json');
}

export function resolveDefaultTokenPath(options: { home?: string; profileId?: string } = {}): string {
  const home = options.home ?? process.env.ZRJD_HOME?.trim() ?? homedir();
  const profileId = options.profileId?.trim() || process.env.ZRJD_PROFILE?.trim() || '';
  const root = profileId
    ? join(home, '.openchatcut', 'dev-profiles', profileId)
    : join(home, '.openchatcut');
  return join(root, 'mcp-token');
}

function normalizeEndpoint(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (trimmed.endsWith('/api/external-mcp/mcp') || trimmed.endsWith('/mcp')) return trimmed;
  return `${trimmed}/api/external-mcp/mcp`;
}

export async function resolveConnectionConfig(options: ConnectionOptions = {}): Promise<ResolvedConnection> {
  const home = options.home ?? process.env.ZRJD_HOME?.trim() ?? homedir();
  const discoveryPath = resolveDiscoveryPath({ home, profileId: options.profileId });
  const explicitUrl = options.url?.trim() || process.env.ZRJD_URL?.trim() || '';
  const explicitToken = options.token?.trim() || process.env.OPENCHATCUT_MCP_TOKEN?.trim() || '';

  let discovery: DiscoveryFile | null = null;
  try {
    const raw = await readFile(discoveryPath, 'utf8');
    discovery = JSON.parse(raw) as DiscoveryFile;
  } catch {
    discovery = null;
  }

  const endpoint = explicitUrl
    ? normalizeEndpoint(explicitUrl)
    : typeof discovery?.mcpEndpoint === 'string' && discovery.mcpEndpoint.trim()
      ? discovery.mcpEndpoint.trim()
      : '';

  if (!endpoint) {
    throw new ZrjdError(
      'not-running',
      `未检测到正在运行的左人剪刀服务（未找到 ${discoveryPath}）。请先启动左人剪刀桌面端或开发服务，或通过 --url 指定地址。`,
    );
  }

  let token = explicitToken;
  if (!token) {
    const candidateTokenPaths = [
      typeof discovery?.tokenPath === 'string' && discovery.tokenPath.trim() ? discovery.tokenPath.trim() : null,
      resolveDefaultTokenPath({ home, profileId: options.profileId }),
    ].filter((value): value is string => Boolean(value));

    for (const tokenFile of candidateTokenPaths) {
      try {
        const rawToken = (await readFile(tokenFile, 'utf8')).trim();
        if (rawToken) {
          token = rawToken;
          break;
        }
      } catch {
        // try next token path
      }
    }
  }

  if (!token) {
    throw new ZrjdError(
      'missing-token',
      '未找到左人剪刀访问令牌。请确认软件已初始化完成，或通过 --token / OPENCHATCUT_MCP_TOKEN 提供令牌。',
    );
  }

  let origin: string | null = typeof discovery?.origin === 'string' ? discovery.origin : null;
  if (!origin) {
    try {
      origin = new URL(endpoint).origin;
    } catch {
      origin = null;
    }
  }

  return {
    endpoint,
    token,
    origin,
    discoveryPath,
    appVersion: typeof discovery?.version === 'string' ? discovery.version : null,
    source: explicitUrl ? 'explicit' : 'discovery',
  };
}

export interface McpToolSpec {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema?: Record<string, unknown>;
  readonly annotations?: Record<string, unknown>;
}

interface JsonRpcResponse {
  readonly jsonrpc?: string;
  readonly id?: number | string | null;
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly code?: number; readonly message?: string; readonly data?: unknown };
}

function parseSsePayloads(rawText: string): JsonRpcResponse[] {
  const messages: JsonRpcResponse[] = [];
  const blocks = rawText.split(/\r?\n\r?\n/);
  for (const block of blocks) {
    const dataLines = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart());
    if (!dataLines.length) continue;
    const joined = dataLines.join('\n').trim();
    if (!joined || joined === '[DONE]') continue;
    try {
      messages.push(JSON.parse(joined) as JsonRpcResponse);
    } catch {
      // ignore non-JSON keepalive comments/events
    }
  }
  return messages;
}

function extractToolPayload(result: Record<string, unknown>): unknown {
  if (result.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const content = Array.isArray(result.content) ? result.content : [];
  for (const part of content) {
    if (part && typeof part === 'object' && (part as Record<string, unknown>).type === 'text') {
      const text = (part as Record<string, unknown>).text;
      if (typeof text === 'string') {
        try {
          return JSON.parse(text);
        } catch {
          return text;
        }
      }
    }
  }
  return result;
}

function extractToolErrorMessage(payload: unknown): string {
  if (typeof payload === 'string' && payload.trim()) return payload.trim();
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const rec = payload as Record<string, unknown>;
    if (typeof rec.error === 'string' && rec.error.trim()) return rec.error.trim();
    if (typeof rec.message === 'string' && rec.message.trim()) return rec.message.trim();
  }
  try {
    return JSON.stringify(payload);
  } catch {
    return String(payload);
  }
}

export class ZrjdMcpClient {
  readonly endpoint: string;
  readonly token: string;
  readonly clientName: string;
  readonly clientVersion: string;
  sessionId: string | null = null;
  private nextId = 1;
  private activeEditSessionId: string | null = null;
  private activeProjectId: string | null = null;

  constructor(options: {
    endpoint: string;
    token: string;
    clientName?: string;
    clientVersion?: string;
  }) {
    this.endpoint = options.endpoint;
    this.token = options.token;
    this.clientName = options.clientName ?? 'zrjd-cli';
    this.clientVersion = options.clientVersion ?? '1.0.0';
  }

  get trackedEditSessionId(): string | null {
    return this.activeEditSessionId;
  }

  get trackedProjectId(): string | null {
    return this.activeProjectId;
  }

  trackEditSession(editSessionId: string | null): void {
    this.activeEditSessionId = editSessionId;
  }

  trackProject(projectId: string | null): void {
    this.activeProjectId = projectId;
  }

  private async postJsonRpc(
    method: string,
    params: Record<string, unknown> | undefined,
    isNotification = false,
  ): Promise<Record<string, unknown>> {
    const id = isNotification ? undefined : this.nextId++;
    const body = JSON.stringify({
      jsonrpc: '2.0',
      ...(id !== undefined ? { id } : {}),
      method,
      ...(params !== undefined ? { params } : {}),
    });

    const headers: Record<string, string> = {
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.token}`,
    };
    if (this.sessionId) {
      headers['Mcp-Session-Id'] = this.sessionId;
    }

    let response: Response;
    try {
      response = await fetch(this.endpoint, {
        method: 'POST',
        headers,
        body,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      throw new ZrjdError(
        'connection-failed',
        `无法连接到左人剪刀 (${this.endpoint})：${msg}。请确认软件正在运行。`,
      );
    }

    const headerSessionId = response.headers.get('mcp-session-id');
    if (headerSessionId && !this.sessionId) {
      this.sessionId = headerSessionId;
    }

    if (response.status === 401 || response.status === 403) {
      throw new ZrjdError('unauthorized', '左人剪刀拒绝了连接令牌（401/403），请确认令牌是否匹配当前软件实例。');
    }

    if (isNotification && (response.status === 202 || response.status === 204)) {
      return {};
    }

    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    const rawText = await response.text();

    if (!response.ok) {
      let detail = rawText.trim();
      try {
        const parsed = JSON.parse(rawText) as { error?: { message?: string } | string };
        if (typeof parsed.error === 'string') detail = parsed.error;
        else if (parsed.error?.message) detail = parsed.error.message;
      } catch {
        // keep raw text
      }
      throw new ZrjdError('http-error', `左人剪刀接口返回错误 (${response.status})：${detail || response.statusText}`);
    }

    if (!rawText.trim()) return {};

    let payload: JsonRpcResponse | undefined;
    if (contentType.includes('text/event-stream')) {
      const events = parseSsePayloads(rawText);
      payload = id !== undefined
        ? events.find((ev) => ev.id === id) ?? events[events.length - 1]
        : events[events.length - 1];
    } else {
      payload = JSON.parse(rawText) as JsonRpcResponse;
    }

    if (!payload) {
      throw new ZrjdError('empty-response', `调用 ${method} 时未收到有效 JSON-RPC 响应。`);
    }
    if (payload.error) {
      throw new ZrjdError(
        'rpc-error',
        payload.error.message || `MCP 调用失败 (${payload.error.code ?? 'unknown'})`,
        payload.error.data,
      );
    }
    return payload.result ?? {};
  }

  async initialize(): Promise<Record<string, unknown>> {
    const result = await this.postJsonRpc('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: this.clientName, version: this.clientVersion },
    });
    await this.postJsonRpc('notifications/initialized', undefined, true);
    return result;
  }

  async listTools(): Promise<McpToolSpec[]> {
    const result = await this.postJsonRpc('tools/list', {});
    const tools = result.tools;
    return Array.isArray(tools) ? (tools as McpToolSpec[]) : [];
  }

  async callTool<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const result = await this.postJsonRpc('tools/call', {
      name,
      arguments: args,
    });
    const payload = extractToolPayload(result);

    if (name === 'target_project' && result.isError !== true && typeof args.projectId === 'string') {
      this.activeProjectId = args.projectId;
    } else if (name === 'begin_edit_session' && result.isError !== true && payload && typeof payload === 'object') {
      const sid = (payload as Record<string, unknown>).editSessionId;
      if (typeof sid === 'string' && sid.trim()) this.activeEditSessionId = sid;
    } else if ((name === 'review_edit_session' || name === 'discard_edit_session') && result.isError !== true) {
      const targetSid = typeof args.editSessionId === 'string' ? args.editSessionId : null;
      if (!targetSid || targetSid === this.activeEditSessionId) {
        this.activeEditSessionId = null;
      }
    }

    if (result.isError === true) {
      throw new ZrjdError('tool-error', extractToolErrorMessage(payload), payload);
    }
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const rec = payload as Record<string, unknown>;
      if (typeof rec.error === 'string' && rec.error.trim() && rec.ok !== true) {
        throw new ZrjdError('tool-error', rec.error.trim(), payload);
      }
    }
    return payload as T;
  }

  async discardTrackedSessionBestEffort(): Promise<void> {
    const editSessionId = this.activeEditSessionId;
    if (!editSessionId) return;
    this.activeEditSessionId = null;
    try {
      await this.callTool('discard_edit_session', { editSessionId });
    } catch {
      // Best-effort cleanup only
    }
  }

  async close(): Promise<void> {
    const sid = this.sessionId;
    this.sessionId = null;
    if (!sid) return;
    try {
      await fetch(this.endpoint, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Mcp-Session-Id': sid,
        },
      });
    } catch {
      // Ignore disconnect errors on shutdown
    }
  }
}

export async function withMcpSession<T>(
  options: ConnectionOptions,
  fn: (client: ZrjdMcpClient, conn: ResolvedConnection) => Promise<T>,
): Promise<T> {
  const conn = await resolveConnectionConfig(options);
  const client = new ZrjdMcpClient({
    endpoint: conn.endpoint,
    token: conn.token,
    clientName: options.clientName ?? 'zrjd-cli',
    clientVersion: options.clientVersion ?? readCliPackageVersion(),
  });

  let cleanupPromise: Promise<void> | null = null;
  const cleanup = async () => {
    if (cleanupPromise) return cleanupPromise;
    cleanupPromise = (async () => {
      await client.discardTrackedSessionBestEffort();
      await client.close();
    })();
    return cleanupPromise;
  };

  const onSignal = (signal: NodeJS.Signals) => {
    void cleanup().finally(() => {
      process.exit(signal === 'SIGINT' ? 130 : 143);
    });
  };

  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  try {
    await client.initialize();
    return await fn(client, conn);
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await cleanup();
  }
}

export function readCliPackageVersion(): string {
  const candidates = [
    new URL('../package.json', import.meta.url),
    new URL('../../package.json', import.meta.url),
  ];
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as { version?: unknown };
      if (typeof parsed.version === 'string' && parsed.version.trim()) {
        return parsed.version.trim();
      }
    } catch {
      // try next candidate
    }
  }
  return '0.6.12';
}
