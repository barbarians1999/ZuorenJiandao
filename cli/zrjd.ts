import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  formatBatchRunResult,
  loadBatchPlan,
  runBatchPlan,
} from './batch-runner.ts';
import {
  formatImportBatchResult,
  runImportBatch,
} from './import-batch.ts';
import {
  buildProjectInspectSummary,
  formatInspectSummary,
} from './inspect-summary.ts';
import {
  readCliPackageVersion,
  withMcpSession,
  ZrjdError,
  type ConnectionOptions,
  type ZrjdMcpClient,
} from './mcp-client.ts';

interface ParsedArgs {
  readonly command: string | null;
  readonly subcommand: string | null;
  readonly positionals: readonly string[];
  readonly flags: ReadonlyMap<string, string | boolean>;
}

const VALUE_FLAGS = new Set([
  'project', 'p',
  'url',
  'token',
  'profile',
  'timeline',
  'from',
  'to',
  'caption-track',
  'max-width',
  'seconds',
  'frames',
  'count',
  'format',
  'out',
  'project-file',
  'manifest',
  'ext',
  'snapshot',
  'args-file',
  'edit-session',
  'session',
  'action',
  'summary',
  'schema',
  'name',
  'description',
  'confirm-name',
  'width',
  'height',
  'fps',
  'id',
  'query',
]);

function parseArgv(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx > 2) {
        const key = arg.slice(2, eqIdx);
        const val = arg.slice(eqIdx + 1);
        flags.set(key, val);
        continue;
      }
      const key = arg.slice(2);
      if (VALUE_FLAGS.has(key) && i + 1 < argv.length && !argv[i + 1]!.startsWith('--')) {
        flags.set(key, argv[i + 1]!);
        i += 1;
      } else {
        flags.set(key, true);
      }
      continue;
    }
    if (arg.startsWith('-') && arg.length === 2 && arg !== '-') {
      const short = arg.slice(1);
      const map: Record<string, string> = {
        p: 'project',
        h: 'help',
        v: 'version',
        q: 'quiet',
      };
      const key = map[short] ?? short;
      if (VALUE_FLAGS.has(key) && i + 1 < argv.length) {
        flags.set(key, argv[i + 1]!);
        i += 1;
      } else {
        flags.set(key, true);
      }
      continue;
    }
    positionals.push(arg);
  }

  const command = positionals[0] ?? null;
  const subcommand = positionals[1] ?? null;
  return { command, subcommand, positionals, flags };
}

function flagString(flags: ReadonlyMap<string, string | boolean>, ...names: string[]): string | undefined {
  for (const name of names) {
    const val = flags.get(name);
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return undefined;
}

function flagBool(flags: ReadonlyMap<string, string | boolean>, ...names: string[]): boolean {
  for (const name of names) {
    const val = flags.get(name);
    if (val === true) return true;
    if (typeof val === 'string' && (val === 'true' || val === '1')) return true;
  }
  return false;
}

function flagNumber(flags: ReadonlyMap<string, string | boolean>, ...names: string[]): number | undefined {
  const raw = flagString(flags, ...names);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function parseNumberList(raw: string | undefined): number[] | undefined {
  if (!raw) return undefined;
  const list = raw
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isFinite(n));
  return list.length ? list : undefined;
}

function connectionOptionsFromFlags(flags: ReadonlyMap<string, string | boolean>): ConnectionOptions {
  return {
    url: flagString(flags, 'url'),
    token: flagString(flags, 'token'),
    profileId: flagString(flags, 'profile'),
  };
}

function printOutput(data: unknown, humanText: string | null, asJson: boolean): void {
  if (asJson || humanText === null) {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  } else {
    process.stdout.write(`${humanText}\n`);
  }
}

async function resolveTargetProjectId(
  client: ZrjdMcpClient,
  explicit: string | undefined,
  useLatest = false,
): Promise<string> {
  if (explicit?.trim()) return explicit.trim();
  const status = await client.callTool<Record<string, unknown>>('openchatcut_status', {});
  const connected = Array.isArray(status.connectedProjectIds)
    ? status.connectedProjectIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : [];
  if (connected.length === 1 && !useLatest) {
    return connected[0]!;
  }
  if (useLatest || connected.length === 0) {
    const projects = await client.callTool<Array<{ id?: string }>>('list_projects', {});
    if (Array.isArray(projects) && projects.length > 0 && typeof projects[0]?.id === 'string') {
      return projects[0].id;
    }
  }
  if (connected.length > 1) {
    throw new ZrjdError(
      'ambiguous-project',
      `当前同时打开了多个工程 (${connected.join(', ')})，请通过 --project <id> 指定目标工程。`,
    );
  }
  throw new ZrjdError('missing-project', '未找到可用工程，请先用 zrjd projects list 查看并通过 --project <id> 指定。');
}

function helpText(): string {
  const version = readCliPackageVersion();
  return [
    `左人剪刀命令行工具 zrjd v${version}`,
    '',
    '用法：zrjd <命令> [参数] [选项]',
    '',
    '常用命令：',
    '  status                         查看左人剪刀连接状态、端口与打开的工程',
    '  projects [list|create|rename|duplicate|delete|restore]',
    '                                 管理工程列表（新建、改名、复制、删除、恢复）',
    '  inspect [projectId] [--full]   只读免锁工程体检（默认详查主轴+子轴摘要；--full 展开子轴明细）',
    '  frames [projectId]             无窗口静默抽帧 / 九宫格拼图（绝不触发正式导出）',
    '  import <文件或目录...>         批量导入本地素材，输出 path -> assetId 对照表',
    '  batch <plan.json | ->          一键按计划执行多步排轨与字幕（失败自动回滚保护）',
    '  session [list|recover|review|discard]',
    '                                 查看、恢复、提交或撤销编辑会话',
    '  versions [list|save|restore|delete]',
    '                                 查看、创建或回滚工程版本快照',
    '  tools [关键词]                 查询可用工具或查看单个工具的参数说明',
    '  call <工具名> [JSON参数]       万能直通口：调用任意左人剪刀工具',
    '',
    '全局选项：',
    '  -p, --project <id>             指定目标工程 ID（支持前缀）',
    '      --offline                  优先走后台离线模式（不强制弹窗）',
    '      --json                     输出结构化 JSON（便于脚本/AI 读取）',
    '      --profile <id>             连接隔离开发档位（dev-profiles/<id>）',
    '      --url <endpoint>           手动指定 MCP 地址',
    '      --token <token>            手动指定访问令牌',
    '  -q, --quiet                    静默进度日志',
    '  -v, --version                  显示版本号',
    '  -h, --help                     显示本帮助',
  ].join('\n');
}

async function handleStatus(flags: ReadonlyMap<string, string | boolean>, asJson: boolean): Promise<void> {
  await withMcpSession(connectionOptionsFromFlags(flags), async (client, conn) => {
    const status = await client.callTool<Record<string, unknown>>('openchatcut_status', {});
    const payload = {
      ok: true,
      connection: {
        endpoint: conn.endpoint,
        origin: conn.origin,
        discoveryPath: conn.discoveryPath,
        appVersion: conn.appVersion,
        source: conn.source,
      },
      status,
    };
    const connected = Array.isArray(status.connectedProjectIds) ? status.connectedProjectIds : [];
    const human = [
      `左人剪刀状态：已连接 (${conn.endpoint})`,
      `软件版本：${conn.appVersion ?? '未知'} | 发现文件：${conn.discoveryPath}`,
      `已打开工程：${connected.length ? connected.join(', ') : '（无打开窗口，支持后台离线读写）'}`,
      `可用工具数：${String(status.toolCount ?? '-')}`,
    ].join('\n');
    printOutput(payload, human, asJson);
  });
}

async function handleProjects(parsed: ParsedArgs, asJson: boolean): Promise<void> {
  const { flags, positionals } = parsed;
  const sub = (positionals[1] && !positionals[1].startsWith('-')) ? positionals[1] : 'list';

  await withMcpSession(connectionOptionsFromFlags(flags), async (client) => {
    if (sub === 'list') {
      const includeDeleted = flagBool(flags, 'deleted', 'include-deleted');
      const list = await client.callTool<Array<Record<string, unknown>>>('list_projects', {
        ...(includeDeleted ? { includeDeleted: true } : {}),
      });
      const lines = list.length
        ? list.map((p) => `- ${String(p.id)} | ${String(p.name ?? '未命名')} (${String(p.updatedAt ?? '')})`)
        : ['（暂无工程）'];
      printOutput({ ok: true, count: list.length, projects: list }, lines.join('\n'), asJson);
      return;
    }

    if (sub === 'create') {
      const name = flagString(flags, 'name') ?? positionals[2];
      const args: Record<string, unknown> = {
        ...(name ? { name } : {}),
        ...(flagString(flags, 'description') ? { description: flagString(flags, 'description') } : {}),
        ...(flagNumber(flags, 'width') ? { compositionWidth: flagNumber(flags, 'width') } : {}),
        ...(flagNumber(flags, 'height') ? { compositionHeight: flagNumber(flags, 'height') } : {}),
        ...(flagNumber(flags, 'fps') ? { fps: flagNumber(flags, 'fps') } : {}),
      };
      const created = await client.callTool<Record<string, unknown>>('create_project', args);
      printOutput(
        created,
        `已创建工程：${String(created.name ?? name ?? '-')} (id=${String(created.id ?? '-')})`,
        asJson,
      );
      return;
    }

    if (sub === 'rename') {
      const projectId = flagString(flags, 'project', 'p') ?? positionals[2];
      const name = flagString(flags, 'name') ?? positionals[3];
      const description = flagString(flags, 'description');
      const res = await client.callTool<Record<string, unknown>>('rename_project', {
        ...(projectId ? { projectId } : {}),
        ...(name ? { name } : {}),
        ...(description !== undefined ? { description } : {}),
      });
      printOutput(res, `已更新工程名称：${String(res.name ?? name ?? '-')} (id=${String(res.id ?? projectId ?? '-')})`, asJson);
      return;
    }

    if (sub === 'duplicate') {
      const projectId = flagString(flags, 'project', 'p') ?? positionals[2];
      const name = flagString(flags, 'name') ?? positionals[3];
      const res = await client.callTool<Record<string, unknown>>('duplicate_project', {
        ...(projectId ? { projectId } : {}),
        ...(name ? { name } : {}),
      });
      printOutput(res, `已复制工程：${String(res.name ?? '-')} (newProjectId=${String(res.newProjectId ?? '-')})`, asJson);
      return;
    }

    if (sub === 'delete') {
      const projectId = flagString(flags, 'project', 'p') ?? positionals[2];
      if (!projectId) throw new ZrjdError('missing-project', '请指定要删除的工程 ID。');
      const permanent = flagBool(flags, 'permanent');
      const expectedName = flagString(flags, 'confirm-name');
      if (permanent && !expectedName && !flagBool(flags, 'yes', 'force')) {
        throw new ZrjdError('confirm-required', '永久删除工程请附加 --confirm-name <工程名> 或 --yes。');
      }
      const res = await client.callTool<Record<string, unknown>>('delete_project', {
        projectId,
        ...(permanent ? { permanent: true } : {}),
        ...(expectedName ? { expectedName } : {}),
        ...(flagBool(flags, 'force') ? { force: true } : {}),
      });
      printOutput(res, `已${permanent ? '永久' : '移入回收站'}删除工程：${projectId}`, asJson);
      return;
    }

    if (sub === 'restore') {
      const projectId = flagString(flags, 'project', 'p') ?? positionals[2];
      if (!projectId) throw new ZrjdError('missing-project', '请指定要恢复的工程 ID。');
      const res = await client.callTool<Record<string, unknown>>('restore_project', { projectId });
      printOutput(res, `已恢复工程：${String(res.name ?? projectId)}`, asJson);
      return;
    }

    throw new ZrjdError('unknown-subcommand', `未知的 projects 子命令：${sub}`);
  });
}

async function handleInspect(parsed: ParsedArgs, asJson: boolean): Promise<void> {
  const { flags, positionals } = parsed;
  const maxWidth = flagNumber(flags, 'max-width') ?? 22;
  const timelineId = flagString(flags, 'timeline');
  const fromSeconds = flagNumber(flags, 'from');
  const toSeconds = flagNumber(flags, 'to');
  const captionTrackId = flagString(flags, 'caption-track');
  const full = flagBool(flags, 'full');

  await withMcpSession(connectionOptionsFromFlags(flags), async (client) => {
    const projectId = await resolveTargetProjectId(
      client,
      flagString(flags, 'project', 'p') ?? positionals[1],
      flagBool(flags, 'latest'),
    );
    await client.callTool('target_project', {
      projectId,
      readOnly: true,
      openInEditor: false,
    });

    const projectList = await client.callTool<Array<{ id?: string; name?: string }>>('list_projects', {}).catch(() => []);
    const projectMeta = Array.isArray(projectList) ? projectList.find((p) => p.id === projectId) : undefined;

    const projectResult = await client.callTool<Record<string, unknown>>('read_project', {
      view: 'inspect',
      maxCaptionWidth: maxWidth,
      ...(timelineId ? { timelineId } : {}),
      ...(fromSeconds !== undefined ? { fromSeconds } : {}),
      ...(toSeconds !== undefined ? { toSeconds } : {}),
      ...(captionTrackId ? { captionTrackId } : {}),
    });

    let subTimelinesDetail: Array<Record<string, unknown>> | undefined;
    if (full && Array.isArray(projectResult.timelines)) {
      const activeId = typeof projectResult.activeTimelineId === 'string'
        ? projectResult.activeTimelineId
        : (projectResult.timeline as Record<string, unknown> | undefined)?.id;
      const targets = (projectResult.timelines as Array<Record<string, unknown>>)
        .map((t) => (typeof t.id === 'string' ? t.id : ''))
        .filter((id) => Boolean(id) && id !== activeId);
      subTimelinesDetail = [];
      for (let i = 0; i < targets.length; i += 4) {
        const batch = targets.slice(i, i + 4);
        const batchRes = await Promise.all(
          batch.map((id) =>
            client.callTool<Record<string, unknown>>('read_project', {
              view: 'inspect',
              timelineId: id,
              includeTimelineList: false,
              maxCaptionWidth: maxWidth,
            }),
          ),
        );
        subTimelinesDetail.push(...batchRes);
      }
    }

    const summary = buildProjectInspectSummary({
      projectId,
      projectName: projectMeta?.name ?? null,
      projectResult,
      ...(subTimelinesDetail ? { subTimelinesDetail } : {}),
      maxCaptionWidth: maxWidth,
    });
    printOutput(summary, formatInspectSummary(summary), asJson);
  });
}

async function handleFrames(parsed: ParsedArgs, asJson: boolean): Promise<void> {
  const { flags, positionals } = parsed;
  await withMcpSession(connectionOptionsFromFlags(flags), async (client) => {
    const projectFile = flagString(flags, 'project-file');
    const latest = flagBool(flags, 'latest');
    const explicitProject = flagString(flags, 'project', 'p') ?? positionals[1];
    const projectId = projectFile || latest
      ? explicitProject
      : await resolveTargetProjectId(client, explicitProject, false);

    const seconds = parseNumberList(flagString(flags, 'seconds'));
    const frames = parseNumberList(flagString(flags, 'frames'));
    const fromSeconds = flagNumber(flags, 'from');
    const toSeconds = flagNumber(flags, 'to');
    const count = flagNumber(flags, 'count');
    const format = flagString(flags, 'format');
    const outputDir = flagString(flags, 'out');
    const timelineId = flagString(flags, 'timeline');
    const grid = flagBool(flags, 'grid');
    const fullResolution = !flagBool(flags, 'preview-res');

    const args: Record<string, unknown> = {
      ...(projectId ? { projectId } : {}),
      ...(projectFile ? { projectFile: resolve(projectFile) } : {}),
      ...(latest ? { latest: true } : {}),
      ...(timelineId ? { timelineId } : {}),
      ...(seconds ? { seconds } : {}),
      ...(frames ? { frames } : {}),
      ...(fromSeconds !== undefined ? { fromSeconds } : {}),
      ...(toSeconds !== undefined ? { toSeconds } : {}),
      ...(count !== undefined ? { count } : {}),
      ...(format ? { format } : {}),
      ...(outputDir ? { outputDir: resolve(outputDir) } : {}),
      ...(grid ? { grid: true } : {}),
      fullResolution,
    };

    const res = await client.callTool<Record<string, unknown>>('export_preview_frames', args);
    const saved = Array.isArray(res.files)
      ? res.files
      : Array.isArray(res.frames)
        ? res.frames
        : [];
    const lines = [
      `静默抽帧完成（未弹窗、未触发正式视频导出）：共 ${saved.length || String(res.count ?? '-')} 帧`,
      ...(typeof res.outputDir === 'string' ? [`输出目录：${res.outputDir}`] : []),
      ...(typeof res.contactSheetPath === 'string' ? [`拼图文件：${res.contactSheetPath}`] : []),
      ...(typeof res.gridPath === 'string' ? [`拼图文件：${res.gridPath}`] : []),
    ];
    printOutput(res, lines.join('\n'), asJson);
  });
}

async function handleImport(parsed: ParsedArgs, asJson: boolean): Promise<void> {
  const { flags, positionals } = parsed;
  const inputPaths = positionals.slice(1);
  const manifestPath = flagString(flags, 'manifest');
  const recursive = flagBool(flags, 'recursive');
  const extRaw = flagString(flags, 'ext');
  const extensions = extRaw ? extRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
  const dryRun = flagBool(flags, 'dry-run');
  const commit = !flagBool(flags, 'no-commit');
  const outPath = flagString(flags, 'out');
  const snapshot = flagString(flags, 'snapshot');
  const quiet = flagBool(flags, 'quiet', 'q');
  const offline = flagBool(flags, 'offline');

  await withMcpSession(connectionOptionsFromFlags(flags), async (client) => {
    const projectId = await resolveTargetProjectId(client, flagString(flags, 'project', 'p'), false);
    const result = await runImportBatch(client, {
      projectId,
      paths: inputPaths,
      manifestPath,
      recursive,
      extensions,
      offline,
      dryRun,
      commit,
      outPath,
      snapshot,
      quiet: quiet || asJson,
    });
    printOutput(result, formatImportBatchResult(result), asJson);
  });
}

async function handleBatch(parsed: ParsedArgs, asJson: boolean): Promise<void> {
  const { flags, positionals } = parsed;
  const planPath = positionals[1] ?? (flagBool(flags, 'stdin') ? '-' : undefined);
  if (!planPath) {
    throw new ZrjdError('missing-plan', '请指定批处理计划文件，例如：zrjd batch plan.json（或 - 从标准输入读取）。');
  }

  const plan = await loadBatchPlan(planPath);
  const dryRun = flagBool(flags, 'dry-run');
  const noCommit = flagBool(flags, 'no-commit') || flagBool(flags, 'review');
  const manual = flagBool(flags, 'manual');
  const snapshotOverride = flagString(flags, 'snapshot');
  const allowExport = flagBool(flags, 'allow-export');
  const quiet = flagBool(flags, 'quiet', 'q');
  const offline = flagBool(flags, 'offline');

  await withMcpSession(connectionOptionsFromFlags(flags), async (client) => {
    const explicitProj = flagString(flags, 'project', 'p') ?? plan.projectId;
    const projectId = explicitProj?.trim()
      ? explicitProj.trim()
      : await resolveTargetProjectId(client, undefined, false);

    const result = await runBatchPlan(client, plan, {
      projectId,
      offline,
      dryRun,
      commitOverride: noCommit ? false : undefined,
      snapshotOverride,
      approvalModeOverride: manual ? 'manual' : undefined,
      allowExport,
      quiet: quiet || asJson,
    });
    printOutput(result, formatBatchRunResult(result), asJson);
  });
}

async function handleSession(parsed: ParsedArgs, asJson: boolean): Promise<void> {
  const { flags, positionals } = parsed;
  const sub = (positionals[1] && !positionals[1].startsWith('-')) ? positionals[1] : 'list';
  const offline = flagBool(flags, 'offline');

  await withMcpSession(connectionOptionsFromFlags(flags), async (client) => {
    const projectId = await resolveTargetProjectId(client, flagString(flags, 'project', 'p'), false);
    await client.callTool('target_project', {
      projectId,
      openInEditor: !offline,
      readOnly: sub === 'list' && offline,
    });

    if (sub === 'list') {
      const res = await client.callTool<Record<string, unknown>>('list_edit_sessions', {});
      printOutput(res, `工程 ${projectId} 会话列表：\n${JSON.stringify(res, null, 2)}`, asJson);
      return;
    }

    const editSessionId = flagString(flags, 'session', 'edit-session') ?? positionals[2];
    if (!editSessionId) throw new ZrjdError('missing-session', '请通过 --session <editSessionId> 指定会话 ID。');

    if (sub === 'recover') {
      const action = flagString(flags, 'action') ?? 'resume';
      const res = await client.callTool<Record<string, unknown>>('recover_edit_session', {
        editSessionId,
        action,
      });
      printOutput(res, `会话 ${editSessionId} 恢复操作 (${action}) 完成。`, asJson);
      return;
    }

    if (sub === 'review') {
      const summary = flagString(flags, 'summary') ?? 'Committed via zrjd session review';
      const res = await client.callTool<Record<string, unknown>>('review_edit_session', {
        editSessionId,
        summary,
      });
      printOutput(res, `已提交会话 ${editSessionId}。`, asJson);
      return;
    }

    if (sub === 'discard') {
      const res = await client.callTool<Record<string, unknown>>('discard_edit_session', {
        editSessionId,
      });
      printOutput(res, `已撤销会话 ${editSessionId}。`, asJson);
      return;
    }

    throw new ZrjdError('unknown-subcommand', `未知的 session 子命令：${sub}`);
  });
}

async function handleVersions(parsed: ParsedArgs, asJson: boolean): Promise<void> {
  const { flags, positionals } = parsed;
  const sub = (positionals[1] && !positionals[1].startsWith('-')) ? positionals[1] : 'list';
  const offline = flagBool(flags, 'offline');

  await withMcpSession(connectionOptionsFromFlags(flags), async (client) => {
    const projectId = await resolveTargetProjectId(client, flagString(flags, 'project', 'p'), false);
    await client.callTool('target_project', {
      projectId,
      openInEditor: !offline,
    });

    const begun = await client.callTool<{ editSessionId?: string }>('begin_edit_session', {
      clientName: 'zrjd-cli',
      approvalMode: 'auto',
    });
    const editSessionId = typeof begun?.editSessionId === 'string' ? begun.editSessionId : '';
    if (!editSessionId) {
      throw new ZrjdError('session-error', '未能开启编辑会话（未返回 editSessionId）。');
    }

    if (sub === 'list') {
      const res = await client.callTool<Record<string, unknown>>('manage_versions', {
        action: 'list',
        editSessionId,
      });
      await client.callTool('discard_edit_session', { editSessionId });
      const versions = Array.isArray(res.versions) ? (res.versions as Array<Record<string, unknown>>) : [];
      const lines = versions.length
        ? versions.map((v) => `- ${String(v.id)} | ${String(v.name)} (${new Date(Number(v.createdAt ?? 0)).toLocaleString()})`)
        : ['（暂无版本快照）'];
      printOutput(res, lines.join('\n'), asJson);
      return;
    }

    if (sub === 'save') {
      const name = flagString(flags, 'name') ?? positionals[2] ?? `zrjd-${new Date().toISOString().slice(0, 19)}`;
      const res = await client.callTool<Record<string, unknown>>('manage_versions', {
        action: 'save',
        name,
        editSessionId,
      });
      await client.callTool('discard_edit_session', { editSessionId });
      printOutput(res, `已保存版本快照：${name}`, asJson);
      return;
    }

    if (sub === 'restore' || sub === 'delete') {
      const versionId = flagString(flags, 'id') ?? positionals[2];
      if (!versionId) throw new ZrjdError('missing-version', '请指定版本快照 ID。');
      const confirmedRestore = sub === 'restore' && flagBool(flags, 'yes', 'confirm');
      const res = await client.callTool<Record<string, unknown>>('manage_versions', {
        action: sub,
        versionId,
        ...(confirmedRestore ? { confirm: true } : {}),
        editSessionId,
      });
      if (confirmedRestore && res.ok === true) {
        await client.callTool('review_edit_session', {
          editSessionId,
          summary: `zrjd versions restore ${versionId}`,
        });
      } else {
        await client.callTool('discard_edit_session', { editSessionId });
      }
      printOutput(res, `版本快照操作 (${sub}) 完成：${versionId}`, asJson);
      return;
    }

    await client.callTool('discard_edit_session', { editSessionId });
    throw new ZrjdError('unknown-subcommand', `未知的 versions 子命令：${sub}`);
  });
}

async function handleTools(parsed: ParsedArgs, asJson: boolean): Promise<void> {
  const { flags, positionals } = parsed;
  const schemaTarget = flagString(flags, 'schema');
  const query = (flagString(flags, 'query') ?? positionals[1] ?? '').toLowerCase();

  await withMcpSession(connectionOptionsFromFlags(flags), async (client) => {
    const tools = await client.listTools();
    if (schemaTarget) {
      const found = tools.find((t) => t.name === schemaTarget);
      if (!found) throw new ZrjdError('tool-not-found', `未找到工具：${schemaTarget}`);
      printOutput(found, JSON.stringify(found, null, 2), asJson);
      return;
    }

    const filtered = query
      ? tools.filter((t) => t.name.toLowerCase().includes(query) || (t.description ?? '').toLowerCase().includes(query))
      : tools;
    const compact = filtered.map((t) => ({
      name: t.name,
      description: (t.description ?? '').slice(0, 120),
    }));
    const lines = compact.map((t) => `- ${t.name}: ${t.description}`);
    printOutput(
      { ok: true, count: compact.length, tools: compact },
      `共 ${compact.length} 个工具：\n${lines.join('\n')}`,
      asJson,
    );
  });
}

async function handleCall(parsed: ParsedArgs, asJson: boolean): Promise<void> {
  const { flags, positionals } = parsed;
  const toolName = positionals[1];
  if (!toolName) {
    throw new ZrjdError('missing-tool', '请指定要调用的工具名称，例如：zrjd call read_timeline "{}"');
  }
  if ((toolName === 'submit_export' || toolName === 'submit_render_job') && !flagBool(flags, 'allow-export')) {
    throw new ZrjdError('export-blocked', `默认禁止调用导出工具 "${toolName}"；如确需导出，请显式附加 --allow-export。`);
  }

  let args: Record<string, unknown> = {};
  const argsFile = flagString(flags, 'args-file');
  const inlineJson = positionals[2];
  if (argsFile) {
    const raw = await readFile(resolve(argsFile), 'utf8');
    const parsedJson = JSON.parse(raw) as unknown;
    if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
      throw new ZrjdError('invalid-args', '--args-file 内容必须是 JSON 对象。');
    }
    args = parsedJson as Record<string, unknown>;
  } else if (inlineJson) {
    const parsedJson = JSON.parse(inlineJson) as unknown;
    if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
      throw new ZrjdError('invalid-args', '命令行参数必须是 JSON 对象。');
    }
    args = parsedJson as Record<string, unknown>;
  }

  const projectId = flagString(flags, 'project', 'p');
  const readOnly = flagBool(flags, 'read-only');
  const offline = flagBool(flags, 'offline');
  const autoCommit = flagBool(flags, 'auto-commit');
  const editSession = flagString(flags, 'edit-session');

  await withMcpSession(connectionOptionsFromFlags(flags), async (client) => {
    if (projectId) {
      await client.callTool('target_project', {
        projectId,
        openInEditor: offline ? false : undefined,
        ...(readOnly ? { readOnly: true, openInEditor: false } : {}),
      });
    }
    const finalArgs: Record<string, unknown> = {
      ...args,
      ...(autoCommit ? { autoCommit: true } : {}),
      ...(editSession ? { editSessionId: editSession } : {}),
    };
    const res = await client.callTool(toolName, finalArgs);
    printOutput(res, null, asJson);
  });
}

async function main(): Promise<void> {
  const parsed = parseArgv(process.argv.slice(2));
  const asJson = flagBool(parsed.flags, 'json');

  if (flagBool(parsed.flags, 'version', 'v') && (!parsed.command || parsed.command === 'version')) {
    process.stdout.write(`zrjd v${readCliPackageVersion()}\n`);
    return;
  }
  if (parsed.command === 'version') {
    process.stdout.write(`zrjd v${readCliPackageVersion()}\n`);
    return;
  }
  if (!parsed.command || parsed.command === 'help' || flagBool(parsed.flags, 'help', 'h')) {
    process.stdout.write(`${helpText()}\n`);
    return;
  }

  switch (parsed.command) {
    case 'status':
      await handleStatus(parsed.flags, asJson);
      return;
    case 'projects':
      await handleProjects(parsed, asJson);
      return;
    case 'inspect':
      await handleInspect(parsed, asJson);
      return;
    case 'frames':
      await handleFrames(parsed, asJson);
      return;
    case 'import':
      await handleImport(parsed, asJson);
      return;
    case 'batch':
      await handleBatch(parsed, asJson);
      return;
    case 'session':
      await handleSession(parsed, asJson);
      return;
    case 'versions':
      await handleVersions(parsed, asJson);
      return;
    case 'tools':
      await handleTools(parsed, asJson);
      return;
    case 'call':
      await handleCall(parsed, asJson);
      return;
    default:
      throw new ZrjdError('unknown-command', `未知命令 "${parsed.command}"，运行 zrjd --help 查看可用命令。`);
  }
}

main().catch((error) => {
  const asJson = process.argv.includes('--json');
  const code = error instanceof ZrjdError ? error.code : 'unexpected-error';
  const message = error instanceof Error ? error.message : String(error);
  const detail = error instanceof ZrjdError ? error.detail : undefined;
  if (asJson) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: { code, message, ...(detail !== undefined ? { detail } : {}) } }, null, 2)}\n`);
  } else {
    process.stderr.write(`错误 [${code}]：${message}\n`);
  }
  process.exit(1);
});
