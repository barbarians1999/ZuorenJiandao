import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ZrjdError, type ZrjdMcpClient } from './mcp-client.ts';

export interface BatchPlanStep {
  readonly id?: string;
  readonly tool: string;
  readonly args?: Record<string, unknown>;
  readonly continueOnError?: boolean;
}

export interface BatchPlan {
  readonly projectId?: string;
  readonly saveVersionBefore?: string;
  readonly commit?: boolean;
  readonly approvalMode?: 'auto' | 'manual';
  readonly summary?: string;
  readonly vars?: Record<string, unknown>;
  readonly steps: readonly BatchPlanStep[];
}

export interface BatchStepResult {
  readonly index: number;
  readonly id: string | null;
  readonly tool: string;
  readonly ok: boolean;
  readonly durationMs: number;
  readonly result?: unknown;
  readonly error?: string;
}

export interface BatchRunResult {
  readonly ok: boolean;
  readonly projectId: string;
  readonly committed: boolean;
  readonly dryRun: boolean;
  readonly snapshotSaved: boolean;
  readonly editSessionId?: string;
  readonly completedSteps: number;
  readonly totalSteps: number;
  readonly steps: readonly BatchStepResult[];
  readonly reviewResult?: unknown;
}

const CONTROL_TOOLS_NO_SESSION = new Set([
  'openchatcut_status',
  'list_projects',
  'create_project',
  'delete_project',
  'restore_project',
  'duplicate_project',
  'rename_project',
  'target_project',
  'get_editor_url',
  'export_preview_frames',
  'list_edit_sessions',
  'recover_edit_session',
  'begin_edit_session',
  'get_edit_session',
  'review_edit_session',
  'discard_edit_session',
  'ToolSearch',
  'load_skill',
]);

const EXPORT_TOOLS = new Set([
  'submit_export',
  'submit_render_job',
]);

function readDotPath(root: unknown, dotPath: string): unknown {
  const parts = dotPath.split('.').filter(Boolean);
  let cur: unknown = root;
  for (const part of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      const idx = Number(part);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return undefined;
      cur = cur[idx];
      continue;
    }
    if (typeof cur === 'object') {
      cur = (cur as Record<string, unknown>)[part];
      continue;
    }
    return undefined;
  }
  return cur;
}

function resolveTemplateExpr(
  expr: string,
  vars: Record<string, unknown>,
  stepOutputs: Record<string, unknown>,
): unknown {
  const trimmed = expr.trim();
  if (trimmed.startsWith('vars.')) {
    const val = readDotPath(vars, trimmed.slice(5));
    if (val === undefined) {
      throw new ZrjdError('unresolved-template', `模板变量未定义：\${${trimmed}}`);
    }
    return val;
  }
  if (trimmed.startsWith('steps.')) {
    const val = readDotPath(stepOutputs, trimmed.slice(6));
    if (val === undefined) {
      throw new ZrjdError('unresolved-template', `步骤引用结果不存在：\${${trimmed}}`);
    }
    return val;
  }
  throw new ZrjdError('invalid-template', `不支持的模板表达式：\${${trimmed}}（仅支持 vars.* 或 steps.*）`);
}

export function substitutePlanTemplates(
  value: unknown,
  vars: Record<string, unknown>,
  stepOutputs: Record<string, unknown>,
): unknown {
  if (typeof value === 'string') {
    const wholeMatch = /^\$\{([^}]+)\}$/.exec(value);
    if (wholeMatch) {
      return resolveTemplateExpr(wholeMatch[1]!, vars, stepOutputs);
    }
    return value.replace(/\$\{([^}]+)\}/g, (_match, expr: string) => {
      const resolved = resolveTemplateExpr(expr, vars, stepOutputs);
      return typeof resolved === 'string' || typeof resolved === 'number' || typeof resolved === 'boolean'
        ? String(resolved)
        : JSON.stringify(resolved);
    });
  }
  if (Array.isArray(value)) {
    return value.map((item) => substitutePlanTemplates(item, vars, stepOutputs));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = substitutePlanTemplates(v, vars, stepOutputs);
    }
    return out;
  }
  return value;
}

export async function loadBatchPlan(source: string): Promise<BatchPlan> {
  let rawText: string;
  if (source === '-') {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    }
    rawText = Buffer.concat(chunks).toString('utf8');
  } else {
    const abs = resolve(source);
    try {
      rawText = await readFile(abs, 'utf8');
    } catch (error) {
      throw new ZrjdError(
        'plan-read-failed',
        `无法读取批处理计划文件 ${abs}：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    throw new ZrjdError(
      'invalid-plan-json',
      `批处理计划不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ZrjdError('invalid-plan', '批处理计划必须是一个 JSON 对象。');
  }
  const plan = parsed as Partial<BatchPlan>;
  if (!Array.isArray(plan.steps) || !plan.steps.length) {
    throw new ZrjdError('invalid-plan', '批处理计划的 "steps" 必须是非空数组。');
  }
  for (let i = 0; i < plan.steps.length; i += 1) {
    const step = plan.steps[i];
    if (!step || typeof step !== 'object' || typeof step.tool !== 'string' || !step.tool.trim()) {
      throw new ZrjdError('invalid-plan', `第 ${i + 1} 步缺少有效的 "tool" 名称。`);
    }
  }
  return plan as BatchPlan;
}

export async function runBatchPlan(
  client: ZrjdMcpClient,
  plan: BatchPlan,
  options: {
    readonly projectId?: string;
    readonly offline?: boolean;
    readonly dryRun?: boolean;
    readonly commitOverride?: boolean;
    readonly snapshotOverride?: string;
    readonly approvalModeOverride?: 'auto' | 'manual';
    readonly allowExport?: boolean;
    readonly quiet?: boolean;
  } = {},
): Promise<BatchRunResult> {
  const projectId = options.projectId?.trim() || plan.projectId?.trim() || '';
  if (!projectId) {
    throw new ZrjdError('missing-project', '请在计划 JSON 中填写 "projectId" 或通过 --project <id> 指定目标工程。');
  }

  if (!options.allowExport) {
    const blockedIdx = plan.steps.findIndex((s) => EXPORT_TOOLS.has(s.tool));
    if (blockedIdx >= 0) {
      throw new ZrjdError(
        'export-blocked',
        `第 ${blockedIdx + 1} 步试图调用导出接口 "${plan.steps[blockedIdx]!.tool}"。默认禁止自动导出成片；如确需导出，请显式附加 --allow-export。`,
      );
    }
  }

  const approvalMode = options.approvalModeOverride ?? plan.approvalMode ?? 'auto';
  const dryRun = Boolean(options.dryRun);
  const shouldCommit = !dryRun && (options.commitOverride !== undefined ? options.commitOverride : plan.commit !== false);
  const snapshotName = options.snapshotOverride?.trim() || plan.saveVersionBefore?.trim() || '';

  await client.callTool('target_project', {
    projectId,
    openInEditor: options.offline ? false : true,
  });

  const begun = await client.callTool<{ editSessionId?: string }>('begin_edit_session', {
    clientName: 'zrjd-cli',
    approvalMode,
  });
  const editSessionId = typeof begun?.editSessionId === 'string' ? begun.editSessionId : '';
  if (!editSessionId) {
    throw new ZrjdError('session-error', '未能开启编辑会话（未返回 editSessionId）。');
  }

  let snapshotSaved = false;
  if (snapshotName && !dryRun) {
    await client.callTool('manage_versions', {
      action: 'save',
      name: snapshotName,
      editSessionId,
    });
    snapshotSaved = true;
  }

  const vars = plan.vars && typeof plan.vars === 'object' ? plan.vars : {};
  const stepOutputs: Record<string, unknown> = {};
  const stepResults: BatchStepResult[] = [];
  const total = plan.steps.length;

  for (let i = 0; i < total; i += 1) {
    const step = plan.steps[i]!;
    const stepLabel = step.id ? `${step.id} (${step.tool})` : step.tool;
    const t0 = Date.now();
    try {
      const substituted = step.args
        ? substitutePlanTemplates(step.args, vars, stepOutputs) as Record<string, unknown>
        : {};
      const callArgs: Record<string, unknown> = { ...substituted };
      if (!CONTROL_TOOLS_NO_SESSION.has(step.tool) && callArgs.editSessionId === undefined) {
        callArgs.editSessionId = editSessionId;
      }

      const output = await client.callTool(step.tool, callArgs);
      const durationMs = Date.now() - t0;
      if (step.id) {
        stepOutputs[step.id] = output;
      }
      stepResults.push({
        index: i + 1,
        id: step.id ?? null,
        tool: step.tool,
        ok: true,
        durationMs,
        result: output,
      });
      if (!options.quiet) {
        process.stderr.write(`[${i + 1}/${total}] ${stepLabel} ok (${durationMs}ms)\n`);
      }
    } catch (error) {
      const durationMs = Date.now() - t0;
      const message = error instanceof Error ? error.message : String(error);
      stepResults.push({
        index: i + 1,
        id: step.id ?? null,
        tool: step.tool,
        ok: false,
        durationMs,
        error: message,
      });
      if (!options.quiet) {
        process.stderr.write(`[${i + 1}/${total}] ${stepLabel} FAILED (${durationMs}ms): ${message}\n`);
      }
      if (!step.continueOnError) {
        await client.discardTrackedSessionBestEffort();
        throw new ZrjdError(
          'batch-step-failed',
          `批处理在第 ${i + 1}/${total} 步 [${stepLabel}] 失败，已自动撤销本次草稿并释放编辑锁：${message}`,
          { failedStep: i + 1, stepId: step.id ?? null, tool: step.tool, steps: stepResults },
        );
      }
    }
  }

  let reviewResult: unknown;
  if (dryRun) {
    await client.callTool('discard_edit_session', { editSessionId });
  } else if (shouldCommit) {
    reviewResult = await client.callTool('review_edit_session', {
      editSessionId,
      summary: plan.summary?.trim() || `zrjd batch (${total} steps)`,
    });
  } else {
    client.trackEditSession(null);
  }

  return {
    ok: true,
    projectId,
    committed: shouldCommit,
    dryRun,
    snapshotSaved,
    ...(!shouldCommit && !dryRun ? { editSessionId } : {}),
    completedSteps: stepResults.filter((s) => s.ok).length,
    totalSteps: total,
    steps: stepResults,
    ...(reviewResult !== undefined ? { reviewResult } : {}),
  };
}

export function formatBatchRunResult(res: BatchRunResult): string {
  const status = res.dryRun
    ? '预演通过（已撤销草稿，未改动正式工程）'
    : res.committed
      ? '全部执行并已提交生效'
      : `全部执行完成（保留草稿会话：${res.editSessionId ?? '-'}）`;
  const lines = [
    `批处理完成：${res.completedSteps}/${res.totalSteps} 步 | ${status}`,
    `目标工程：${res.projectId}${res.snapshotSaved ? ' | 已预先保存版本快照' : ''}`,
  ];
  return lines.join('\n');
}
