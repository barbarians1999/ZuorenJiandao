import type { AgentContext } from './context';
import type { ProjectDoc } from '../editor/types';
import {
  createExternalEditSession, ExternalEditSessionOutcomeError, finishExternalEditSession,
  rebaseExternalEditSession, revisionOf, reviewExternalEditSession, type ExternalEditSession,
  type ExternalEditSessionTerminalStatus,
} from './external-edit-session';
import { hydrateStoredExternalBridge } from './external-bridge-hydration';
import {
  EXTERNAL_ACTIVE_STATUSES, IDLE_EMPTY_DRAFT_TTL_MS, externalSessionId, externalSessionInfo,
  findActiveExternalSession, storedExternalSession, throwIfExternalCallCancelled,
  validateExternalBridgeBinding,
} from './external-bridge-session';
import { commitExternalProposal, type ExternalBridgePersistence } from './external-proposal-apply';
import { migrateProjectDoc } from '../persist/projectStore';
import { DEFAULT_EXTERNAL_BRIDGE_PERSISTENCE, EXTERNAL_PROJECT_INDEX_WARNING } from './external-bridge-persistence-defaults';
import { ExternalApprovalGate } from './external-approval-gate';
import { ExternalSessionRunLedger, invocationFromApproval } from './external-run-ledger';
import { finalizeExternalSessionRun } from './external-run-terminal';
import { validateExternalInvocation } from './external-tool-schemas';
import { executeTool } from './tools';
import { isExternalDraftTool, isExternalGlobalReadTool, isExternalReadTool, isExternalRealTool } from './external-tool-policy';
import { isProposalStale, type Proposal } from './proposal';
import type { StoredExternalProposal } from '../persist/externalProposalStore';
import { formatToolApprovalDetails, type ApprovalDetail } from './approval-details';
import { redactTextForAgentRuntime } from './runtime-artifact';
import { effectiveToolInvocationArgs } from './execution-policy';
import { executeExternalGlobalReadTool } from './external-global-read';
import { discardOrphanedExternalSessions, executeExternalSessionRecovery } from './external-session-recovery';
import { getExternalAutoApprove } from './external-auto-approve';
export interface ExternalProposalSnapshot { proposal: Proposal | null; stale: boolean }
/** Confirmation request for a real-project tool (generation/export/import/…)
 * issued from an external session; the user decides in the OpenChatCut UI. */
export interface ExternalGuardRequest { kind: 'real_tool_confirmation'; id: string; sessionId: string; tool: string; summary: string; details: readonly ApprovalDetail[]; argsDigest: string; operationId?: string }
export interface ExternalBridgeBinding { projectId: string; editorInstanceId: string; baseRevision: string }
export class ExternalBridgeRuntime {
  private sessions = new Map<string, ExternalEditSession>(); private terminalRevisions = new Map<string, string>();
  private sessionWarnings = new Map<string, string>(); private proposalSessionId: string | null = null;
  private readonly projectId: string; private readonly editorInstanceId: string;
  private readonly getContext: () => AgentContext;
  private readonly publish: (snapshot: ExternalProposalSnapshot) => void;
  private readonly persistence: ExternalBridgePersistence;
  private readonly isAutoApprove: () => boolean;
  private readonly runs = new Map<string, ExternalSessionRunLedger>();
  private readonly approvalGate = new ExternalApprovalGate();
  private readonly idleEmptyDraftTtlMs: number;
  onGuardRequest: ((request: ExternalGuardRequest) => void) | null = null;
  constructor(
    projectId: string, editorInstanceId: string, getContext: () => AgentContext,
    publish: (snapshot: ExternalProposalSnapshot) => void,
    persistence: ExternalBridgePersistence = DEFAULT_EXTERNAL_BRIDGE_PERSISTENCE,
    isAutoApprove: () => boolean = getExternalAutoApprove,
    options?: { idleEmptyDraftTtlMs?: number },
  ) {
    this.projectId = projectId; this.editorInstanceId = editorInstanceId;
    this.getContext = getContext; this.publish = publish; this.persistence = persistence;
    this.isAutoApprove = isAutoApprove;
    this.idleEmptyDraftTtlMs = options?.idleEmptyDraftTtlMs ?? IDLE_EMPTY_DRAFT_TTL_MS;
  }

  getEditorInstanceId(): string {
    return this.editorInstanceId;
  }

  binding(knownBaseRevision?: string): ExternalBridgeBinding {
    return {
      projectId: this.projectId, editorInstanceId: this.editorInstanceId,
      baseRevision: knownBaseRevision ?? revisionOf(this.getContext().getDoc()),
    };
  }
  async hydrate(pending: StoredExternalProposal | null): Promise<void> {
    this.reset();
    await hydrateStoredExternalBridge({
      pending,
      projectId: this.projectId,
      currentDoc: this.getContext().getDoc(),
      executeTool,
      save: this.persistence.saveExternalProposal,
      install: ({ session, run }) => {
        this.sessions.set(session.id, session);
        if (run) this.runs.set(session.id, run);
        if (session.status === 'awaiting_review') this.proposalSessionId = session.id;
      },
      publish: this.publish,
      applyAutomatic: async (count) => this.apply(
        new Set(Array.from({ length: count }, (_, index) => index)), false, false,
      ),
      autoApprove: this.isAutoApprove(),
    });
  }

  dispose(): void { void this.disconnect().catch(() => undefined); }

  async disconnect(): Promise<void> {
    const runs = [...this.runs.values()];
    this.runs.clear(); this.approvalGate.clear();
    await Promise.all(runs.map((run) => run.disconnect()));
  }

  private reset(): void {
    this.dispose(); this.sessions = new Map();
    this.terminalRevisions = new Map(); this.sessionWarnings = new Map();
    this.proposalSessionId = null;
  }

  async execute(
    name: string,
    rawArgs: Record<string, unknown>,
    binding: ExternalBridgeBinding,
    signal?: AbortSignal,
  ): Promise<unknown> {
    throwIfExternalCallCancelled(signal);
    const invocationArgs = effectiveToolInvocationArgs(
      name,
      validateExternalInvocation(name, rawArgs),
    );
    if (name === 'list_edit_sessions' || name === 'recover_edit_session') {
      return executeExternalSessionRecovery(name, rawArgs, invocationArgs, binding, {
        projectId: this.projectId,
        sessions: this.sessions,
        currentRevision: () => revisionOf(this.getContext().getDoc()),
        info: (session) => this.info(session),
        requireSession: (sessionId) => this.requireSession(sessionId),
        discard: (session) => this.discard(session),
        markStale: (session) => this.markTerminal(session, 'stale'),
      });
    }
    if (name === 'begin_edit_session') {
      await this.validateBinding(binding);
      throwIfExternalCallCancelled(signal);
      return this.begin(invocationArgs.clientName, invocationArgs.approvalMode);
    }
    if (isExternalGlobalReadTool(name)) {
      await this.validateBinding(binding);
      throwIfExternalCallCancelled(signal);
      return executeExternalGlobalReadTool(
        this.projectId, name, invocationArgs,
        this.getContext(),
        signal,
      );
    }
    const rawSessionId = typeof rawArgs.editSessionId === 'string' ? rawArgs.editSessionId.trim() : '';
    if (!rawSessionId && isExternalReadTool(name)) {
      await this.validateBinding(binding);
      throwIfExternalCallCancelled(signal);
      return executeTool(name, invocationArgs, this.getContext());
    }
    if (!rawSessionId && rawArgs.autoCommit === true && isExternalDraftTool(name) && !isExternalRealTool(name, invocationArgs)) {
      await this.validateBinding(binding);
      throwIfExternalCallCancelled(signal);
      if (!this.isAutoApprove()) {
        throw new ExternalEditSessionOutcomeError(
          'rejected',
          'autoCommit=true requires auto-approve mode in OpenChatCut, or use begin_edit_session + review_edit_session.',
        );
      }
      const begun = await this.begin('External Agent (autoCommit)', 'auto') as { editSessionId: string };
      const tempId = begun.editSessionId;
      try {
        const tempSession = this.requireSession(tempId);
        const toolResult = await this.runEditorTool(tempSession, name, invocationArgs, signal);
        const updatedSession = this.requireSession(tempId);
        if (updatedSession.operationCount > 0) {
          await this.review(updatedSession, `autoCommit: ${name}`, signal);
        } else {
          await this.discard(updatedSession);
        }
        const wrapped = toolResult && typeof toolResult === 'object' && !Array.isArray(toolResult)
          ? (toolResult as Record<string, unknown>)
          : { result: toolResult };
        return {
          ...wrapped,
          autoCommitted: true,
          editSessionId: tempId,
          status: updatedSession.operationCount > 0 ? 'applied' : 'no_changes',
        };
      } catch (error) {
        const leftover = this.sessions.get(tempId);
        if (leftover && EXTERNAL_ACTIVE_STATUSES.has(leftover.status)) {
          await this.discard(leftover).catch(() => undefined);
        }
        throw error;
      }
    }
    const sessionId = externalSessionId(rawArgs);
    const session = this.sessions.get(sessionId);
    if (name === 'discard_edit_session') {
      if (!session) {
        await this.validateBinding(binding);
        throw new ExternalEditSessionOutcomeError('rejected', `Unknown edit session ${sessionId}`);
      }
      throwIfExternalCallCancelled(signal);
      return this.discard(session);
    }
    if (name === 'get_edit_session') {
      if (!session) {
        await this.validateBinding(binding);
        throw new ExternalEditSessionOutcomeError('rejected', `Unknown edit session ${sessionId}`);
      }
      await this.validateTerminalReadBinding(binding, session);
      throwIfExternalCallCancelled(signal);
      return this.info(session);
    }
    await this.validateBinding(binding);
    throwIfExternalCallCancelled(signal);
    const requiredSession = session ?? this.requireSession(sessionId);
    if (name === 'review_edit_session') {
      return this.review(requiredSession, invocationArgs.summary, signal);
    }
    if (isExternalRealTool(name, invocationArgs)) {
      return this.runRealTool(requiredSession, name, invocationArgs, signal);
    }
    return this.runEditorTool(requiredSession, name, invocationArgs, signal);
  }

  private async runRealTool(
    session: ExternalEditSession,
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (session.status !== 'drafting') {
      throw new ExternalEditSessionOutcomeError(
        'rejected',
        `Edit session ${session.id} is ${session.status}; real-project tools require drafting status.`,
      );
    }
    const run = this.requireRun(session.id);
    const operationId = typeof args.operationId === 'string' ? args.operationId : undefined;
    const approved = await this.approvalGate.consume({
      sessionId: session.id, runId: run.runId, tool: name, args, operationId,
    });
    if (!approved) {
      // auto (YOLO) sessions or the user's master auto-approve toggle skip
      // the confirmation card entirely and execute real-project tools directly.
      if (session.approvalMode === 'auto' || this.isAutoApprove()) {
        const invocation = await run.requested(name, args);
        return this.executeAndSyncRealTool(session, run, invocation, args, signal);
      }
      return this.requestRealToolApproval(session, run, name, args);
    }
    return this.executeAndSyncRealTool(
      session,
      run,
      invocationFromApproval(approved),
      args,
      signal,
    );
  }

  private async waitForRealToolDocCommit(
    beforeRev: string,
    toolName: string,
    result: unknown,
  ): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (revisionOf(this.getContext().getDoc()) !== beforeRev) return;
    const record = result && typeof result === 'object' && !Array.isArray(result)
      ? (result as Record<string, unknown>)
      : null;
    if (!record || record.error) return;
    const expectsDocMutation = (
      ((toolName === 'import_assets' || toolName === 'import_asset' || toolName === 'import_folder')
        && Array.isArray(record.imported) && record.imported.length > 0)
      || (toolName === 'finalize_uploaded_asset' && record.ok === true)
      || (toolName === 'manage_versions' && record.restored !== undefined)
    );
    if (!expectsDocMutation) return;
    const deadline = Date.now() + 150;
    while (Date.now() < deadline && revisionOf(this.getContext().getDoc()) === beforeRev) {
      await new Promise<void>((resolve) => {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
        else setTimeout(resolve, 16);
      });
    }
  }

  private async executeAndSyncRealTool(
    session: ExternalEditSession,
    run: ExternalSessionRunLedger,
    invocation: ReturnType<typeof invocationFromApproval>,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const beforeRev = revisionOf(this.getContext().getDoc());
    const result = await run.executeApprovedTool(invocation, args, this.getContext(), signal);
    await this.waitForRealToolDocCommit(beforeRev, invocation.toolName, result);
    const rawDoc = this.getContext().getDoc();
    const currentSession = this.sessions.get(session.id) ?? session;
    if (beforeRev === currentSession.baseRevision && revisionOf(rawDoc) !== beforeRev) {
      const syncedDoc = migrateProjectDoc(rawDoc) ?? rawDoc;
      if (revisionOf(syncedDoc) !== revisionOf(rawDoc)) {
        this.getContext().commands.applyDoc(syncedDoc);
      }
      try {
        await this.persistence.saveProject(this.projectId, syncedDoc);
      } catch {
        // Best-effort persistence: in-memory unit harnesses may not back remote projectStore.
      }
      if (currentSession.status === 'drafting') {
        const rebased = rebaseExternalEditSession(currentSession, syncedDoc);
        await this.persistence.saveExternalProposal(
          this.projectId,
          storedExternalSession(rebased, 'drafting', undefined, run.runId),
        );
        this.sessions.set(session.id, rebased);
      }
    }
    return result;
  }

  private async requestRealToolApproval(
    session: ExternalEditSession,
    run: ExternalSessionRunLedger,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const invocation = await run.requested(tool, args);
    const presentation = formatToolApprovalDetails(tool, args);
    const guard = await this.approvalGate.request({
      sessionId: session.id,
      runId: run.runId,
      toolCallId: invocation.toolCallId,
      tool,
      argsDigest: invocation.argsDigest,
      operationId: invocation.operationId,
      summary: presentation.summary,
      details: presentation.details,
    }, (entry) => run.approvalRequested(entry));
    this.onGuardRequest?.({
      kind: 'real_tool_confirmation', id: guard.guardId, sessionId: session.id, tool,
      summary: guard.summary, details: guard.details,
      argsDigest: guard.argsDigest,
      operationId: guard.operationId ? redactTextForAgentRuntime(guard.operationId) : undefined,
    });
    return {
      needs_confirmation: true,
      confirmationId: guard.guardId,
      tool,
      status: 'pending',
      note: '这个操作会作用于真实工程。请在 OpenChatCut 中确认后重试同一次调用。',
    };
  }
  async confirmRealTool(guardId: string, allow: boolean): Promise<void> {
    await this.approvalGate.resolve(guardId, allow, async (binding, decision) => {
      const run = this.runs.get(binding.sessionId);
      if (!run || run.runId !== binding.runId) {
        throw new Error(`Agent run ${binding.runId} is not active.`);
      }
      await run.approvalDecision(binding, decision);
    });
  }
  async approveAllPending(): Promise<void> {
    while (true) {
      const guard = this.approvalGate.pending();
      if (!guard) break;
      await this.confirmRealTool(guard.guardId, true);
      if (this.approvalGate.pending()?.guardId === guard.guardId) break;
    }
    const session = this.currentProposalSession();
    const proposal = session?.proposal;
    if (session && proposal && !isProposalStale(proposal, this.getContext().getDoc())) {
      const count = proposal.options[0].operations.length;
      await this.apply(
        new Set(Array.from({ length: count }, (_, index) => index)),
        false,
        false,
      );
    }
  }
  pendingGuard(): ExternalGuardRequest | null {
    const pending = this.approvalGate.pending();
    return pending ? {
      kind: 'real_tool_confirmation', id: pending.guardId, sessionId: pending.sessionId, tool: pending.tool,
      summary: pending.summary, details: pending.details,
      argsDigest: pending.argsDigest,
      operationId: pending.operationId ? redactTextForAgentRuntime(pending.operationId) : undefined,
    } : null;
  }

  async apply(
    selected: Set<number>,
    force = false,
    exposeProposal = true,
    signal?: AbortSignal,
  ): Promise<void> {
    const session = this.currentProposalSession();
    const proposal = session?.proposal;
    if (!session || !proposal) return;
    const run = this.requireRun(session.id);
    await run.confirmOwnership();
    throwIfExternalCallCancelled(signal);
    const context = this.getContext();
    const committed = await commitExternalProposal({
      projectId: this.projectId,
      session,
      proposal,
      selected,
      force,
      exposeProposal,
      signal,
      context,
      persistence: this.persistence,
      publishStale: () => this.publish({ proposal, stale: true }),
      markTerminal: (status) => this.markTerminal(session, status),
    });
    if (committed.status === 'stale-exposed') return;
    await this.finishCommittedApply(
      session, committed.result, committed.appliedOperationCount, committed.indexUpdated,
    );
  }
  private async finishCommittedApply(
    session: ExternalEditSession, result: ProjectDoc, appliedOperationCount: number,
    indexUpdated: boolean,
  ): Promise<void> {
    let warning: string | undefined;
    this.finishInMemory(session, 'applied', appliedOperationCount, revisionOf(result));
    try {
      await this.recordRunTerminal(session, 'applied');
    } catch {
      warning = warning ? `${warning} The applied run ledger could not be finalized.`
        : 'The edit was applied, but the run ledger could not be finalized.';
    }
    if (!indexUpdated) warning = warning ? `${warning} ${EXTERNAL_PROJECT_INDEX_WARNING}` : EXTERNAL_PROJECT_INDEX_WARNING;
    if (warning) this.sessionWarnings.set(session.id, warning);
  }

  /** Discard the edit sessions orphaned by a disconnected MCP transport. */
  discardOwnerSessions(sessionIds: readonly string[]): Promise<void> {
    return discardOrphanedExternalSessions(
      sessionIds, this.sessions, (session) => this.discard(session),
    );
  }

  hasActiveSession(): boolean {
    return Boolean(findActiveExternalSession(this.sessions));
  }

  /** Force-discard every active session (used by the Settings UI recovery button). */
  async forceDiscardAllActiveSessions(): Promise<number> {
    let released = 0;
    for (const session of [...this.sessions.values()]) {
      if (!EXTERNAL_ACTIVE_STATUSES.has(session.status)) continue;
      await this.markTerminal(session, 'cancelled').catch(() => {
        this.finishInMemory(session, 'cancelled');
      });
      released += 1;
    }
    return released;
  }

  async reject(): Promise<void> {
    const session = this.currentProposalSession();
    if (!session) return;
    await this.requireRun(session.id).confirmOwnership();
    await this.complete(session, 'rejected');
  }

  private async begin(clientName: unknown, approvalMode: unknown): Promise<unknown> {
    const active = findActiveExternalSession(this.sessions);
    if (active) {
      const idleMs = Math.max(0, Date.now() - active.updatedAt);
      if (
        active.status === 'drafting'
        && active.operationCount === 0
        && idleMs >= this.idleEmptyDraftTtlMs
      ) {
        await this.discard(active);
      } else {
        throw new ExternalEditSessionOutcomeError(
          'rejected',
          `An edit session (${active.id}, status=${active.status}, operations=${active.operationCount}, idle=${Math.round(idleMs / 1000)}s) is already active. Call list_edit_sessions to inspect it before recovery or discard.`,
        );
      }
    }
    const session = createExternalEditSession(this.getContext().getDoc(), clientName, approvalMode);
    const run = await ExternalSessionRunLedger.start(this.projectId, session.clientName, session.id, 'external-connected', executeTool);
    this.runs.set(session.id, run);
    this.sessions.set(session.id, session);
    await this.persistence.saveExternalProposal(this.projectId,
      storedExternalSession(session, 'drafting', undefined, run.runId));
    return this.info(session);
  }

  private async review(
    session: ExternalEditSession,
    summary: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> {
    throwIfExternalCallCancelled(signal);
    const run = this.requireRun(session.id);
    const reviewResult = reviewExternalEditSession(session, summary);
    const reviewed = reviewResult.proposal
      ? {
        ...reviewResult,
        proposal: { ...reviewResult.proposal, agentRunId: run.runId },
      }
      : reviewResult;
    const proposalId = reviewed.proposal?.id;
    if (proposalId) await run.proposal(proposalId, 'created');
    await this.persistence.saveExternalProposal(this.projectId, storedExternalSession(reviewed));
    if (signal?.aborted) {
      await this.markTerminal(reviewed, 'cancelled');
      throwIfExternalCallCancelled(signal);
    }
    this.sessions.set(session.id, reviewed);
    this.proposalSessionId = reviewed.id;
    if (reviewed.approvalMode === 'auto' || this.isAutoApprove()) {
      const count = reviewed.proposal?.options[0].operations.length ?? 0;
      await this.apply(
        new Set(Array.from({ length: count }, (_, index) => index)),
        false,
        false,
        signal,
      );
      return this.info(this.requireSession(reviewed.id));
    }
    const stale = Boolean(reviewed.proposal && isProposalStale(reviewed.proposal, this.getContext().getDoc()));
    this.publish({ proposal: reviewed.proposal, stale });
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    return this.info(reviewed);
  }

  private async discard(session: ExternalEditSession): Promise<unknown> {
    if (!EXTERNAL_ACTIVE_STATUSES.has(session.status)) return this.info(session);
    await this.markTerminal(session, 'cancelled');
    return this.info(this.requireSession(session.id));
  }

  private async runEditorTool(
    session: ExternalEditSession,
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const run = this.requireRun(session.id);
    try {
      const executed = await run.executeDraftTool({
        session,
        name,
        args,
        context: this.getContext(),
        signal,
        markStale: () => this.markTerminal(session, 'stale'),
      });
      await this.persistence.saveExternalProposal(this.projectId,
        storedExternalSession(executed.session, 'drafting', undefined, run.runId));
      this.sessions.set(session.id, executed.session);
      return executed.result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/Agent run ownership lost/i.test(message)) {
        await this.markTerminal(session, 'failed').catch(() => undefined);
      }
      throw error;
    }
  }

  private async validateTerminalReadBinding(
    binding: ExternalBridgeBinding,
    session: ExternalEditSession,
  ): Promise<void> {
    if (
      binding.projectId !== this.projectId
      || binding.editorInstanceId !== this.editorInstanceId
    ) {
      await this.validateBinding(binding);
      return;
    }
    const currentRevision = revisionOf(this.getContext().getDoc());
    if (binding.baseRevision === currentRevision) return;
    if (
      (session.status === 'applied' || session.status === 'rejected')
      && this.terminalRevisions.get(session.id) === currentRevision
    ) return;
    await this.validateBinding(binding);
  }

  private validateBinding(binding: ExternalBridgeBinding): Promise<void> {
    return validateExternalBridgeBinding({
      binding,
      projectId: this.projectId,
      editorInstanceId: this.editorInstanceId,
      sessions: this.sessions,
      currentDoc: this.getContext().getDoc(),
      markStale: (session) => this.markTerminal(session, 'stale'),
    });
  }
  private requireSession(sessionId: string): ExternalEditSession {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new ExternalEditSessionOutcomeError('rejected', `Unknown edit session ${sessionId}`);
    }
    return session;
  }

  private requireRun(sessionId: string): ExternalSessionRunLedger {
    const run = this.runs.get(sessionId);
    if (!run) throw new Error(`Agent run for edit session ${sessionId} is unavailable.`);
    return run;
  }

  private currentProposalSession(): ExternalEditSession | undefined {
    return this.proposalSessionId ? this.sessions.get(this.proposalSessionId) : undefined;
  }

  private async markTerminal(
    session: ExternalEditSession,
    status: ExternalEditSessionTerminalStatus,
    appliedOperationCount?: number,
  ): Promise<void> {
    const stored = storedExternalSession(
      session, status, appliedOperationCount, this.runs.get(session.id)?.runId,
    );
    await this.persistence.saveExternalProposal(this.projectId, stored);
    try {
      await this.recordRunTerminal(session, status);
    } catch {
      // A lost or expired run lease must never block discarding or terminating a session.
    }
    this.finishInMemory(session, status, appliedOperationCount);
  }

  private async recordRunTerminal(
    session: ExternalEditSession,
    status: ExternalEditSessionTerminalStatus,
  ): Promise<void> {
    await finalizeExternalSessionRun(
      session,
      status,
      this.approvalGate,
      this.runs.get(session.id),
      (guardId) => this.confirmRealTool(guardId, false),
    );
  }
  private async complete(
    session: ExternalEditSession,
    status: Extract<ExternalEditSessionTerminalStatus, 'applied' | 'rejected'>,
    appliedOperationCount?: number,
  ): Promise<void> {
    await this.markTerminal(session, status, appliedOperationCount);
  }

  private finishInMemory(
    session: ExternalEditSession,
    status: ExternalEditSessionTerminalStatus,
    appliedOperationCount?: number,
    terminalRevision?: string,
  ): void {
    this.sessions.set(session.id, finishExternalEditSession(session, status, appliedOperationCount));
    this.sessionWarnings.delete(session.id);
    if (status === 'applied' || status === 'rejected') {
      this.terminalRevisions.set(session.id, terminalRevision ?? revisionOf(this.getContext().getDoc()));
    } else {
      this.terminalRevisions.delete(session.id);
    }
    if (this.proposalSessionId === session.id) this.proposalSessionId = null;
    this.pruneTerminalSessions(80);
    this.publish({ proposal: null, stale: status === 'stale' });
  }

  private pruneTerminalSessions(maxTerminal: number): void {
    const terminalIds: string[] = [];
    for (const [id, entry] of this.sessions) {
      if (!EXTERNAL_ACTIVE_STATUSES.has(entry.status)) terminalIds.push(id);
    }
    if (terminalIds.length <= maxTerminal) return;
    const toEvict = terminalIds.length - maxTerminal;
    for (let i = 0; i < toEvict; i += 1) {
      const id = terminalIds[i]!;
      this.sessions.delete(id);
      this.terminalRevisions.delete(id);
      this.sessionWarnings.delete(id);
      this.runs.delete(id);
    }
  }

  private info(session: ExternalEditSession): Record<string, unknown> {
    return externalSessionInfo({
      session,
      currentDoc: this.getContext().getDoc(),
      warning: this.sessionWarnings.get(session.id),
      runId: this.runs.get(session.id)?.runId,
      idleEmptyDraftTtlMs: this.idleEmptyDraftTtlMs,
    });
  }
}
