import type { AgentContext } from './context';
import { buildOperation, buildProposal, type Operation, type Proposal } from './proposal';
import { makeDraft, replayActions, type DraftEngine } from '../editor/store';
import type { ProjectDoc } from '../editor/types';
import { stripTransientSelection } from '../editor/selectionState';

export type ExternalEditSessionTerminalStatus =
  | 'applied'
  | 'rejected'
  | 'cancelled'
  | 'stale'
  | 'failed';

export type ExternalEditSessionStatus =
  | 'drafting'
  | 'awaiting_review'
  | ExternalEditSessionTerminalStatus;

export type ExternalApprovalMode = 'manual' | 'auto';

export interface ExternalEditSession {
  id: string;
  clientName: string;
  approvalMode: ExternalApprovalMode;
  status: ExternalEditSessionStatus;
  baseRevision: string;
  baseDoc: ProjectDoc;
  draft: DraftEngine | null;
  operations: Operation[];
  operationCount: number;
  proposal: Proposal | null;
  createdAt: number;
  updatedAt: number;
  appliedOperationCount?: number;
}
export interface ExternalDraftCheckpoint {
  version: 1;
  sessionId: string;
  clientName: string;
  approvalMode: ExternalApprovalMode;
  baseRevision: string;
  draftDoc: ProjectDoc;
  operations: Operation[];
  createdAt: number;
  updatedAt: number;
}


export class ExternalEditSessionOutcomeError extends Error {
  readonly outcome: Exclude<ExternalEditSessionTerminalStatus, 'applied'>;

  constructor(
    outcome: Exclude<ExternalEditSessionTerminalStatus, 'applied'>,
    message: string,
  ) {
    super(message);
    this.name = 'ExternalEditSessionOutcomeError';
    this.outcome = outcome;
  }
}

function resolveJsonValue(value: unknown, key: string): unknown {
  if (value && typeof value === 'object') {
    const toJSON = (value as { toJSON?: unknown }).toJSON;
    if (typeof toJSON === 'function') {
      return (toJSON as (k: string) => unknown).call(value, key);
    }
  }
  return value;
}

function isArrayIndexKey(key: string): boolean {
  if (!key.length) return false;
  const first = key.charCodeAt(0);
  if (first < 48 || first > 57) return false;
  const num = Number(key);
  return Number.isInteger(num) && num >= 0 && num < 4_294_967_295 && String(num) === key;
}

function sortedOwnJsonKeys(record: Record<string, unknown>): string[] {
  const rawKeys = Object.keys(record);
  let hasIndex = false;
  for (let i = 0; i < rawKeys.length; i += 1) {
    const code = rawKeys[i]!.charCodeAt(0);
    if (code >= 48 && code <= 57 && isArrayIndexKey(rawKeys[i]!)) {
      hasIndex = true;
      break;
    }
  }
  if (!hasIndex) return rawKeys.sort();
  // Match ES OwnPropertyKeys order after Object.fromEntries(keys.sort()):
  // array-index keys first in ascending numeric order, then remaining string keys sorted lexicographically.
  const indexKeys: string[] = [];
  const stringKeys: string[] = [];
  for (let i = 0; i < rawKeys.length; i += 1) {
    const key = rawKeys[i]!;
    if (isArrayIndexKey(key)) indexKeys.push(key);
    else stringKeys.push(key);
  }
  indexKeys.sort((a, b) => Number(a) - Number(b));
  stringKeys.sort();
  return [...indexKeys, ...stringKeys];
}

function isJsonOmitted(value: unknown): boolean {
  return value === undefined || typeof value === 'function' || typeof value === 'symbol';
}

function feedCanonicalHash(str: string, state: { hash: number }): void {
  let hash = state.hash;
  for (let index = 0; index < str.length; index += 1) {
    hash ^= str.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  state.hash = hash;
}

function hashResolvedValue(value: unknown, state: { hash: number }): void {
  if (value === null) {
    feedCanonicalHash('null', state);
    return;
  }
  const kind = typeof value;
  if (kind === 'boolean') {
    feedCanonicalHash(value ? 'true' : 'false', state);
    return;
  }
  if (kind === 'number') {
    feedCanonicalHash(Number.isFinite(value as number) ? String(value) : 'null', state);
    return;
  }
  if (kind === 'string') {
    feedCanonicalHash(JSON.stringify(value), state);
    return;
  }
  if (kind !== 'object') {
    // Top-level undefined/function/symbol behaves like null inside arrays, or empty outside.
    return;
  }
  if (Array.isArray(value)) {
    feedCanonicalHash('[', state);
    for (let index = 0; index < value.length; index += 1) {
      if (index > 0) feedCanonicalHash(',', state);
      const element = resolveJsonValue(value[index], String(index));
      if (isJsonOmitted(element)) {
        feedCanonicalHash('null', state);
      } else {
        hashResolvedValue(element, state);
      }
    }
    feedCanonicalHash(']', state);
    return;
  }
  const record = value as Record<string, unknown>;
  const keys = sortedOwnJsonKeys(record);
  feedCanonicalHash('{', state);
  let wrote = false;
  for (let index = 0; index < keys.length; index += 1) {
    const prop = keys[index]!;
    const propValue = resolveJsonValue(record[prop], prop);
    if (isJsonOmitted(propValue)) continue;
    if (wrote) feedCanonicalHash(',', state);
    wrote = true;
    feedCanonicalHash(JSON.stringify(prop), state);
    feedCanonicalHash(':', state);
    hashResolvedValue(propValue, state);
  }
  feedCanonicalHash('}', state);
}

export function revisionOf(doc: ProjectDoc): string {
  // The editor keeps selection outside the persistent document. Legacy files
  // may still contain it, so selection must not invalidate MCP ownership.
  const state = { hash: 0x811c9dc5 };
  hashResolvedValue(resolveJsonValue(stripTransientSelection(doc), ''), state);
  return `v${doc.version}-${(state.hash >>> 0).toString(16).padStart(8, '0')}`;
}

function normalizedClientName(value: unknown): string {
  if (typeof value !== 'string') return 'External Agent';
  const name = value.trim().slice(0, 40);
  return name || 'External Agent';
}

function normalizedApprovalMode(value: unknown): ExternalApprovalMode {
  if (value === undefined || value === 'manual') return 'manual';
  if (value === 'auto') return 'auto';
  throw new Error('approvalMode must be "manual" or "auto".');
}

export function isExternalEditSessionStale(session: ExternalEditSession, liveDoc: ProjectDoc): boolean {
  return session.baseRevision !== revisionOf(liveDoc);
}

export function createExternalEditSession(
  baseDoc: ProjectDoc,
  clientName?: unknown,
  approvalMode?: unknown,
): ExternalEditSession {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    clientName: normalizedClientName(clientName),
    approvalMode: normalizedApprovalMode(approvalMode),
    status: 'drafting',
    baseRevision: revisionOf(baseDoc),
    baseDoc,
    draft: makeDraft(baseDoc),
    operations: [],
    operationCount: 0,
    proposal: null,
    createdAt: now,
    updatedAt: now,
  };
}
export function checkpointExternalEditSession(
  session: ExternalEditSession,
): ExternalDraftCheckpoint {
  if (session.status !== 'drafting' || !session.draft) {
    throw new Error(`Edit session ${session.id} is ${session.status}, not drafting.`);
  }
  return {
    version: 1,
    sessionId: session.id,
    clientName: session.clientName,
    approvalMode: session.approvalMode,
    baseRevision: session.baseRevision,
    draftDoc: session.draft.getDoc(),
    operations: session.operations,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  };
}

export function restoreDraftingExternalEditSession(
  checkpoint: ExternalDraftCheckpoint,
  baseDoc: ProjectDoc,
): ExternalEditSession {
  return {
    id: checkpoint.sessionId,
    clientName: normalizedClientName(checkpoint.clientName),
    approvalMode: normalizedApprovalMode(checkpoint.approvalMode),
    status: 'drafting',
    baseRevision: checkpoint.baseRevision,
    baseDoc,
    draft: makeDraft(checkpoint.draftDoc),
    operations: checkpoint.operations,
    operationCount: checkpoint.operations.length,
    proposal: null,
    createdAt: checkpoint.createdAt,
    updatedAt: checkpoint.updatedAt,
  };
}

/** Rebase a drafting edit session onto a newer live doc after a mid-session real-project commit. */
export function rebaseExternalEditSession(
  session: ExternalEditSession,
  nextBaseDoc: ProjectDoc,
): ExternalEditSession {
  if (session.status !== 'drafting' || !session.draft) return session;
  const nextDraftDoc = session.operations.length
    ? replayActions(nextBaseDoc, session.operations.flatMap((operation) => operation.actions))
    : nextBaseDoc;
  return {
    ...session,
    baseDoc: nextBaseDoc,
    baseRevision: revisionOf(nextBaseDoc),
    draft: makeDraft(nextDraftDoc),
    updatedAt: Date.now(),
  };
}

/** Draft contexts deliberately omit live project navigation/rename callbacks.
 *  The session's approvalMode still reaches the external real-tool gate, so
 *  auto (YOLO) sessions skip that external-client confirmation. */
export function externalDraftContext(session: ExternalEditSession, live: AgentContext): AgentContext {
  if (!session.draft) throw new Error(`Edit session ${session.id} is no longer writable.`);
  return {
    commands: session.draft.commands,
    getState: session.draft.getState,
    getDoc: session.draft.getDoc,
    getCreativeMode: live.getCreativeMode,
    setCreativeMode: live.setCreativeMode,
    templates: live.templates,
    audio: live.audio,
    getProjectId: live.getProjectId,
    loadProjectDoc: live.loadProjectDoc,
    getOfflineMediaSrcs: live.getOfflineMediaSrcs,
    getApprovalMode: () => session.approvalMode,
  };
}

/** Isolate one tool call so a throwing tool cannot leave a half-written draft. */
export function forkExternalEditSession(session: ExternalEditSession): ExternalEditSession {
  if (session.status !== 'drafting' || !session.draft) {
    throw new Error(`Edit session ${session.id} is ${session.status}, not drafting.`);
  }
  return { ...session, draft: makeDraft(session.draft.getDoc()) };
}

/** Capture only EditorCore actions; the live project remains untouched. */
export function captureExternalToolActions(
  session: ExternalEditSession,
  tool: string,
  args: Record<string, unknown>,
): ExternalEditSession {
  if (!session.draft) throw new Error(`Edit session ${session.id} is no longer writable.`);
  const actions = session.draft.takeActions();
  const operations = actions.length
    ? [...session.operations, buildOperation(tool, args, actions)]
    : session.operations;
  return { ...session, operations, operationCount: operations.length, updatedAt: Date.now() };
}

export function reviewExternalEditSession(
  session: ExternalEditSession,
  summary?: unknown,
): ExternalEditSession {
  if (session.status !== 'drafting' || !session.draft) {
    throw new Error(`Edit session ${session.id} is ${session.status}, not drafting.`);
  }
  if (!session.operationCount) throw new Error('The edit session has no staged project changes to review.');
  const text = typeof summary === 'string' ? summary.trim() : '';
  const proposal = buildProposal(session.operations, text, session.baseDoc, session.draft.getState());
  return {
    ...session,
    status: 'awaiting_review',
    draft: null,
    proposal: { ...proposal, title: session.clientName },
    updatedAt: Date.now(),
  };
}

export function restoreExternalEditSession(input: {
  sessionId: string;
  clientName: string;
  approvalMode?: ExternalApprovalMode;
  status?: 'awaiting_review' | ExternalEditSessionTerminalStatus | 'discarded';
  baseRevision: string;
  createdAt: number;
  appliedOperationCount?: number;
  operationCount: number;
  proposal: Proposal | null;
}, fallbackDoc: ProjectDoc): ExternalEditSession {
  const status = input.status === 'discarded' ? 'cancelled' : input.status ?? 'awaiting_review';
  return {
    id: input.sessionId,
    clientName: input.clientName,
    approvalMode: normalizedApprovalMode(input.approvalMode),
    status,
    baseRevision: input.baseRevision,
    baseDoc: input.proposal?.baseDoc ?? fallbackDoc,
    draft: null,
    operations: input.proposal?.options[0].operations ?? [],
    operationCount: input.operationCount,
    proposal: status === 'awaiting_review' ? input.proposal : null,
    createdAt: input.createdAt,
    updatedAt: Date.now(),
    appliedOperationCount: input.appliedOperationCount,
  };
}

export function finishExternalEditSession(
  session: ExternalEditSession,
  status: ExternalEditSessionTerminalStatus,
  appliedOperationCount?: number,
): ExternalEditSession {
  return {
    ...session,
    status,
    draft: null,
    proposal: null,
    updatedAt: Date.now(),
    appliedOperationCount,
  };
}
