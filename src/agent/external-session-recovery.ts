import type { ExternalEditSession } from './external-edit-session';
import { ExternalEditSessionOutcomeError } from './external-edit-session';
import {
  EXTERNAL_ACTIVE_STATUSES,
  externalSessionId,
} from './external-bridge-session';

interface RecoveryDependencies {
  projectId: string;
  sessions: Map<string, ExternalEditSession>;
  currentRevision: () => string;
  info: (session: ExternalEditSession) => unknown;
  requireSession: (sessionId: string) => ExternalEditSession;
  discard: (session: ExternalEditSession) => Promise<unknown>;
  markStale: (session: ExternalEditSession) => Promise<void>;
}

const ACTIVE_STATUS_SET = new Set(['drafting', 'awaiting_review']);
const DEFAULT_LIST_SESSIONS_LIMIT = 50;
const MAX_LIST_SESSIONS_LIMIT = 200;

export function filterAndBoundEditSessions<T>(
  entries: readonly T[],
  args: Record<string, unknown> = {},
): T[] {
  const statusFilter = typeof args.status === 'string' ? args.status.trim() : '';
  const includeTerminal = args.includeTerminal !== false;
  const rawLimit = typeof args.limit === 'number' && Number.isFinite(args.limit)
    ? Math.floor(args.limit)
    : DEFAULT_LIST_SESSIONS_LIMIT;
  const limit = Math.max(1, Math.min(MAX_LIST_SESSIONS_LIMIT, rawLimit));

  const active: T[] = [];
  const terminal: T[] = [];
  for (const entry of entries) {
    const record = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : null;
    const status = typeof record?.status === 'string' ? record.status : '';
    const isActive = ACTIVE_STATUS_SET.has(status);
    if (statusFilter === 'active') {
      if (!isActive) continue;
    } else if (statusFilter && status !== statusFilter) {
      continue;
    }
    if (!includeTerminal && !isActive) continue;
    if (isActive) active.push(entry);
    else terminal.push(entry);
  }
  terminal.reverse();
  const combined = [...active, ...terminal];
  return combined.slice(0, limit);
}

export async function executeExternalSessionRecovery(
  name: 'list_edit_sessions' | 'recover_edit_session',
  rawArgs: Record<string, unknown>,
  args: Record<string, unknown>,
  binding: { projectId: string },
  dependencies: RecoveryDependencies,
): Promise<unknown> {
  if (binding.projectId !== dependencies.projectId) {
    throw new ExternalEditSessionOutcomeError(
      'stale',
      'The editor call belongs to a different project.',
    );
  }
  if (name === 'list_edit_sessions') {
    const projected = [...dependencies.sessions.values()].map(dependencies.info);
    return filterAndBoundEditSessions(projected, rawArgs);
  }
  const session = dependencies.requireSession(externalSessionId(rawArgs));
  if (!EXTERNAL_ACTIVE_STATUSES.has(session.status)) return dependencies.info(session);
  if (args.action === 'discard') return dependencies.discard(session);
  if (args.action !== 'resume') {
    throw new ExternalEditSessionOutcomeError('rejected', 'action must be "resume" or "discard".');
  }
  if (session.baseRevision !== dependencies.currentRevision()) {
    await dependencies.markStale(session);
    throw new ExternalEditSessionOutcomeError(
      'stale',
      `Edit session ${session.id} cannot be resumed because the project revision changed.`,
    );
  }
  return dependencies.info(session);
}

export async function discardOrphanedExternalSessions(
  sessionIds: readonly string[],
  sessions: Map<string, ExternalEditSession>,
  discard: (session: ExternalEditSession) => Promise<unknown>,
): Promise<void> {
  for (const sessionId of sessionIds) {
    const session = sessions.get(sessionId);
    if (!session || !EXTERNAL_ACTIVE_STATUSES.has(session.status)) continue;
    try {
      await discard(session);
    } catch {
      // Best-effort: a disconnected transport must not wedge begin_edit_session.
    }
  }
}
