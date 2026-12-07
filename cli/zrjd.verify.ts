import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { CURRENT_PROJECT_VERSION } from '../shared/project-version.ts';
import type { ProjectDoc } from '../src/editor/types.ts';
import { buildProjectInspectSummary, findCaptionTextIssues, fullWidthEquivalentLength } from './inspect-summary.ts';
import { substitutePlanTemplates } from './batch-runner.ts';

const execFileAsync = promisify(execFile);

function makeSampleDoc(): ProjectDoc {
  return {
    version: CURRENT_PROJECT_VERSION,
    activeTimelineId: 'tl-main',
    assets: [
      {
        id: 'asset-v1',
        name: 'shot1.mp4',
        kind: 'video',
        src: '/media/uploads/shot1.mp4',
        durationInFrames: 90,
        width: 1920,
        height: 1080,
      },
      {
        id: 'asset-v2',
        name: 'shot2.mp4',
        kind: 'video',
        src: '/media/uploads/shot2.mp4',
        durationInFrames: 90,
        width: 1920,
        height: 1080,
      },
    ],
    mediaFolders: [],
    timelines: [
      {
        id: 'tl-main',
        name: 'Main Sequence',
        order: 0,
        fps: 30,
        width: 1920,
        height: 1080,
        selectedId: null,
        selectedIds: [],
        trackOrder: ['track_c1', 'track_v2', 'track_v1', 'track_a1'],
        tracks: {
          track_c1: {
            kind: 'caption',
            captions: {
              enabled: true,
              template: 'plain',
              pacing: 'phrase',
              sourceEntries: [
                {
                  id: 'manual-1',
                  itemId: 'manual:manual-1',
                  label: '手动字幕 1',
                  words: [
                    { id: 'w1', text: '这是一条合规的短字幕', start: 0, end: 1000 },
                    { id: 'w2', text: '这是一条故意超过二十二个全角汉字等效宽度的超长测试字幕用于触发体检提醒', start: 1000, end: 2500 },
                    { id: 'w3', text: '末尾带多余逗号，', start: 2500, end: 3500 },
                  ],
                },
              ],
            },
          },
          track_v2: { kind: 'video', name: 'V2' },
          track_v1: { kind: 'video', name: 'V1' },
          track_a1: { kind: 'audio', name: 'A1' },
        },
        items: [
          {
            id: 'clip-1',
            track: 'track_v1',
            kind: 'video',
            sourceAssetId: 'asset-v1',
            src: '/media/uploads/shot1.mp4',
            name: 'Shot 1',
            startFrame: 0,
            durationInFrames: 60,
            srcInFrame: 0,
            playbackRate: 1,
            volume: 1,
          },
          {
            id: 'clip-2',
            track: 'track_v1',
            kind: 'video',
            sourceAssetId: 'asset-v2',
            src: '/media/uploads/shot2.mp4',
            name: 'Shot 2',
            startFrame: 75, // intentional 15-frame gap (0.5s) on V1
            durationInFrames: 60,
            srcInFrame: 0,
            playbackRate: 1,
            volume: 1,
          },
        ],
      },
    ],
  };
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolvePromise);
  });
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  return addr.port;
}

async function runCli(
  cliBundle: string,
  args: string[],
  env: NodeJS.ProcessEnv,
): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    const res = await execFileAsync(process.execPath, [cliBundle, ...args], {
      env: { ...process.env, ...env },
      encoding: 'utf8',
    });
    return { stdout: res.stdout, stderr: res.stderr, code: 0 };
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; code?: number };
    return {
      stdout: err.stdout ?? '',
      stderr: err.stderr ?? '',
      code: typeof err.code === 'number' ? err.code : 1,
    };
  }
}

async function main(): Promise<void> {
  // 1. Unit checks for caption width/punctuation audit & template substitution
  assert.equal(fullWidthEquivalentLength('全角汉字'), 4);
  assert.equal(fullWidthEquivalentLength('ABC123'), 3.3);
  assert.deepEqual(findCaptionTextIssues('这是一句合格的字幕？', 22).reasons, []);
  assert.ok(findCaptionTextIssues('末尾不能留逗号，', 22).reasons.includes('edge-punctuation'));
  assert.ok(findCaptionTextIssues('一二三四五六七八九十十一十二十三十四十五十六十七十八十九二十', 22).reasons.some((r) => r.startsWith('over-width')));

  const sub = substitutePlanTemplates(
    { text: 'hello ${vars.name}', assetId: '${steps.step1.id}', count: '${vars.n}' },
    { name: 'world', n: 42 },
    { step1: { id: 'asset_99' } },
  ) as Record<string, unknown>;
  assert.equal(sub.text, 'hello world');
  assert.equal(sub.assetId, 'asset_99');
  assert.equal(sub.count, 42);

  const syntheticSummary = buildProjectInspectSummary({
    projectId: 'p1',
    projectName: 'Demo',
    timelineResult: {
      timelineId: 'tl1',
      fps: 30,
      width: 1920,
      height: 1080,
      tracks: [{ id: 'track_v1', alias: 'V1', trackType: 'video', clipCount: 1 }],
      items: [{ id: 'i1', track: 'V1', trackId: 'track_v1', startFrame: 0, durationInFrames: 30 }],
    },
    captionsResult: { enabled: false },
  });
  assert.equal(syntheticSummary.durationSeconds, 1);

  // 2. End-to-end bundled zrjd CLI against an ephemeral MCP server + discovery.json
  const root = await mkdtemp(join(tmpdir(), 'occ-zrjd-cli-'));
  const dataDir = join(root, 'data');
  const homeDir = join(root, 'home');
  const cliBundle = join(root, 'zrjd-cli.mjs');
  const prevDataDir = process.env.OPENCHATCUT_DATA_DIR;
  process.env.OPENCHATCUT_DATA_DIR = dataDir;

  await build({
    entryPoints: ['cli/zrjd.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: cliBundle,
  });

  const { setStoredEntry } = await import('../server/plugins/project-store.ts');
  const { handleMcpRequest, resetMcpSessionsForTest } = await import('../server/external-agent/mcp.ts');
  const { resetExternalAgentBrokerForTest } = await import('../server/external-agent/broker.ts');
  const { activeExternalProjectOwner } = await import('../server/external-agent/project-edit-ownership.ts');
  const { loadOfflineStoredProject } = await import('../server/external-agent/offline-project-store.ts');

  const projId = 'zrjd-proj-1';
  await setStoredEntry(`project:${projId}`, makeSampleDoc());
  await setStoredEntry('projects', [{ id: projId, name: 'Test Video', updatedAt: Date.now() }]);
  await resetMcpSessionsForTest();
  resetExternalAgentBrokerForTest();

  const token = 'tok_zrjd_verify_123';
  const server = createServer((req, res) => {
    if (req.url?.startsWith('/api/external-mcp/mcp')) {
      if (req.headers.authorization !== `Bearer ${token}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      void handleMcpRequest(req, res, `http://127.0.0.1:${port}`).catch((error) => {
        if (!res.headersSent) res.writeHead(500);
        res.end(error instanceof Error ? error.message : String(error));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  const port = await listen(server);
  const origin = `http://127.0.0.1:${port}`;

  try {
    await mkdir(join(homeDir, '.openchatcut'), { recursive: true });
    const tokenPath = join(homeDir, '.openchatcut', 'mcp-token');
    await writeFile(tokenPath, token, 'utf8');
    await writeFile(
      join(homeDir, '.openchatcut', 'discovery.json'),
      JSON.stringify({
        app: 'ZuorenJiandao',
        version: '0.6.10',
        pid: process.pid,
        origin,
        mcpEndpoint: `${origin}/api/external-mcp/mcp`,
        transport: 'streamable-http',
        authScheme: 'bearer',
        tokenPath,
        tokenEnvVar: 'OPENCHATCUT_MCP_TOKEN',
      }, null, 2),
      'utf8',
    );

    const cliEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ZRJD_HOME: homeDir,
      OPENCHATCUT_MCP_TOKEN: '',
      ZRJD_URL: '',
    };

    // 2a. Help & version
    const verRes = await runCli(cliBundle, ['--version'], cliEnv);
    assert.equal(verRes.code, 0);
    assert.match(verRes.stdout, /^zrjd v\d+\.\d+\.\d+/);

    // 2b. Status via discovery.json
    const statusRes = await runCli(cliBundle, ['status', '--json'], cliEnv);
    assert.equal(statusRes.code, 0, statusRes.stderr || statusRes.stdout);
    const statusJson = JSON.parse(statusRes.stdout) as { ok: boolean; connection: { source: string } };
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.connection.source, 'discovery');

    // 2c. Read-only lockless inspect catches V1 gap + over-width caption + edge punctuation
    const inspectRes = await runCli(cliBundle, ['inspect', projId, '--json'], cliEnv);
    assert.equal(inspectRes.code, 0, inspectRes.stderr || inspectRes.stdout);
    const inspectJson = JSON.parse(inspectRes.stdout) as {
      ok: boolean;
      v1Health: { gaps: unknown[]; overlaps: unknown[] };
      captions: { overWidthCount: number; punctuationIssueCount: number; cueCount: number };
    };
    assert.equal(inspectJson.ok, true);
    assert.equal(inspectJson.v1Health.gaps.length, 1, 'detects 15f V1 black-frame gap');
    assert.equal(inspectJson.captions.cueCount, 3);
    assert.equal(inspectJson.captions.overWidthCount, 1);
    assert.equal(inspectJson.captions.punctuationIssueCount, 1);
    assert.equal(await activeExternalProjectOwner(projId), null, 'inspect must leave zero write locks');

    // 2c-2. Large 45-sub-timeline project inspect stays well under MCP 16KB threshold (no "The external result was too large")
    const largeProjId = 'zrjd-proj-large-45';
    const largeDoc = makeSampleDoc();
    largeDoc.timelines[0]!.tracks!.track_c1!.captions!.sourceEntries![0]!.words = Array.from({ length: 240 }, (_, i) => ({
      id: `lw-${i}`,
      text: i === 5 ? '这是一条故意超过二十二个全角汉字等效宽度的超长测试字幕用于触发体检提醒' : `第${i + 1}条测试字幕内容`,
      start: i * 500,
      end: i * 500 + 450,
    }));
    for (let a = 0; a < 120; a += 1) {
      largeDoc.assets.push({
        id: `heavy-asset-${a}`,
        name: `archive-clip-${a}-${'x'.repeat(40)}.mp4`,
        kind: 'video',
        src: `/media/uploads/heavy-${a}.mp4`,
        durationInFrames: 180,
        width: 1920,
        height: 1080,
      });
    }
    for (let s = 1; s <= 44; s += 1) {
      const subItems = Array.from({ length: 10 }, (_, j) => ({
        id: `sub-${s}-item-${j}`,
        track: j % 2 === 0 ? 'track_v1' : 'track_v2',
        kind: 'text' as const,
        name: `幕${s}元素${j}`,
        startFrame: j * 30,
        durationInFrames: 30,
        props: { text: `第${s}幕第${j}个图层内容-${'说明文字'.repeat(20)}`, fontSize: 64, color: '#ffffff' },
      }));
      largeDoc.timelines.push({
        id: `tl-sub-${s}`,
        name: `第 ${s} 幕`,
        order: s,
        fps: 30,
        width: 1920,
        height: 1080,
        selectedId: null,
        selectedIds: [],
        trackOrder: ['track_v2', 'track_v1', 'track_a1'],
        tracks: {
          track_v2: { kind: 'video', name: 'V2' },
          track_v1: { kind: 'video', name: 'V1' },
          track_a1: { kind: 'audio', name: 'A1' },
        },
        items: subItems,
      });
    }
    await setStoredEntry(`project:${largeProjId}`, largeDoc);
    await setStoredEntry('projects', [
      { id: projId, name: 'Test Video', updatedAt: Date.now() },
      { id: largeProjId, name: 'Large 45-Scene Video', updatedAt: Date.now() },
    ]);

    const largeInspectRes = await runCli(cliBundle, ['inspect', largeProjId, '--json'], cliEnv);
    assert.equal(largeInspectRes.code, 0, largeInspectRes.stderr || largeInspectRes.stdout);
    const largeInspectJson = JSON.parse(largeInspectRes.stdout) as {
      ok: boolean;
      totalTimelineCount: number;
      timelines: Array<{ id: string; name: string; durationSeconds: number; itemCount: number }>;
      captions: { cueCount: number; overWidthCount: number };
      subTimelinesDetail?: unknown[];
    };
    assert.equal(largeInspectJson.ok, true);
    assert.equal(largeInspectJson.totalTimelineCount, 45);
    assert.equal(largeInspectJson.timelines.length, 45);
    assert.equal(largeInspectJson.captions.cueCount, 240);
    assert.equal(largeInspectJson.captions.overWidthCount, 1);
    assert.equal(largeInspectJson.subTimelinesDetail, undefined);

    const largeFullRes = await runCli(cliBundle, ['inspect', largeProjId, '--full', '--json'], cliEnv);
    assert.equal(largeFullRes.code, 0, largeFullRes.stderr || largeFullRes.stdout);
    const largeFullJson = JSON.parse(largeFullRes.stdout) as {
      ok: boolean;
      subTimelinesDetail: Array<{ id: string; itemCount: number }>;
    };
    assert.equal(largeFullJson.ok, true);
    assert.equal(largeFullJson.subTimelinesDetail.length, 44);
    assert.equal(largeFullJson.subTimelinesDetail[0]?.itemCount, 10);

    // 2d. Batch execution with template interpolation + snapshot + commit
    const planPath = join(root, 'plan-ok.json');
    await writeFile(planPath, JSON.stringify({
      projectId: projId,
      saveVersionBefore: 'before-cli-batch',
      summary: 'CLI batch test',
      vars: { titleText: 'CLI 标题卡' },
      steps: [
        {
          id: 'add_card',
          tool: 'edit_item',
          args: {
            adds: [
              {
                type: 'text',
                track: 'V2',
                text: '${vars.titleText}',
                fromFrame: 0,
                durationInFrames: 45,
              },
            ],
          },
        },
        {
          id: 'read_back',
          tool: 'read_timeline',
          args: { track: 'V2' },
        },
      ],
    }), 'utf8');
    const batchOk = await runCli(cliBundle, ['batch', planPath, '--json'], cliEnv);
    assert.equal(batchOk.code, 0, batchOk.stderr || batchOk.stdout);
    const batchOkJson = JSON.parse(batchOk.stdout) as { ok: boolean; committed: boolean; snapshotSaved: boolean; completedSteps: number };
    assert.equal(batchOkJson.ok, true);
    assert.equal(batchOkJson.committed, true);
    assert.equal(batchOkJson.snapshotSaved, true);
    assert.equal(batchOkJson.completedSteps, 2);
    assert.equal(await activeExternalProjectOwner(projId), null, 'committed batch leaves zero write locks');

    const loadedAfterOk = await loadOfflineStoredProject(projId);
    assert.ok(loadedAfterOk?.doc.timelines[0]?.items.some((it) => it.kind === 'text' && it.props?.text === 'CLI 标题卡'));

    // 2e. Batch dry-run leaves zero mutations
    const dryPlanPath = join(root, 'plan-dry.json');
    await writeFile(dryPlanPath, JSON.stringify({
      projectId: projId,
      steps: [
        {
          tool: 'edit_item',
          args: {
            adds: [{ type: 'text', track: 'V2', text: 'DRY RUN ONLY', fromFrame: 45, durationInFrames: 30 }],
          },
        },
      ],
    }), 'utf8');
    const batchDry = await runCli(cliBundle, ['batch', dryPlanPath, '--dry-run', '--json'], cliEnv);
    assert.equal(batchDry.code, 0, batchDry.stderr || batchDry.stdout);
    const batchDryJson = JSON.parse(batchDry.stdout) as { ok: boolean; dryRun: boolean; committed: boolean };
    assert.equal(batchDryJson.dryRun, true);
    assert.equal(batchDryJson.committed, false);
    const loadedAfterDry = await loadOfflineStoredProject(projId);
    assert.equal(loadedAfterDry?.doc.timelines[0]?.items.some((it) => it.props?.text === 'DRY RUN ONLY'), false);

    // 2f. Failing batch step automatically discards draft and releases lock, leaving project clean
    const failPlanPath = join(root, 'plan-fail.json');
    await writeFile(failPlanPath, JSON.stringify({
      projectId: projId,
      steps: [
        {
          tool: 'edit_item',
          args: {
            adds: [{ type: 'text', track: 'V2', text: 'SHOULD ROLLBACK', fromFrame: 60, durationInFrames: 30 }],
          },
        },
        {
          tool: 'remove_item',
          args: { itemId: 'nonexistent-item-id' },
        },
      ],
    }), 'utf8');
    const batchFail = await runCli(cliBundle, ['batch', failPlanPath, '--json'], cliEnv);
    assert.notEqual(batchFail.code, 0, 'failed batch must exit non-zero');
    const batchFailJson = JSON.parse(batchFail.stdout) as { ok: boolean; error: { code: string } };
    assert.equal(batchFailJson.ok, false);
    assert.equal(batchFailJson.error.code, 'batch-step-failed');
    assert.equal(await activeExternalProjectOwner(projId), null, 'failed batch must release edit lock');
    const loadedAfterFail = await loadOfflineStoredProject(projId);
    assert.equal(loadedAfterFail?.doc.timelines[0]?.items.some((it) => it.props?.text === 'SHOULD ROLLBACK'), false);

    // 2g. Batch refuses export tools unless --allow-export is explicitly passed
    const exportPlanPath = join(root, 'plan-export.json');
    await writeFile(exportPlanPath, JSON.stringify({
      projectId: projId,
      steps: [{ tool: 'submit_export', args: {} }],
    }), 'utf8');
    const exportBlocked = await runCli(cliBundle, ['batch', exportPlanPath, '--json'], cliEnv);
    assert.notEqual(exportBlocked.code, 0);
    assert.equal(JSON.parse(exportBlocked.stdout).error.code, 'export-blocked');

    // 2h. Versions list & Projects lifecycle (create / rename / delete) & Tools lookup
    const versionsRes = await runCli(cliBundle, ['versions', 'list', '-p', projId, '--json'], cliEnv);
    assert.equal(versionsRes.code, 0, versionsRes.stderr || versionsRes.stdout);
    const versionsJson = JSON.parse(versionsRes.stdout) as { versions: Array<{ name: string }> };
    assert.ok(versionsJson.versions.some((v) => v.name === 'before-cli-batch'));

    const createdProj = await runCli(cliBundle, ['projects', 'create', '--name', 'CLI Created', '--json'], cliEnv);
    assert.equal(createdProj.code, 0, createdProj.stderr || createdProj.stdout);
    const newId = (JSON.parse(createdProj.stdout) as { id: string }).id;
    assert.ok(newId);

    const renamed = await runCli(cliBundle, ['projects', 'rename', newId, '--name', 'CLI Renamed', '--json'], cliEnv);
    assert.equal(renamed.code, 0, renamed.stderr || renamed.stdout);
    assert.equal((JSON.parse(renamed.stdout) as { name: string }).name, 'CLI Renamed');

    const deleted = await runCli(cliBundle, ['projects', 'delete', newId, '--permanent', '--confirm-name', 'CLI Renamed', '--json'], cliEnv);
    assert.equal(deleted.code, 0, deleted.stderr || deleted.stdout);

    const toolsRes = await runCli(cliBundle, ['tools', 'caption', '--json'], cliEnv);
    assert.equal(toolsRes.code, 0, toolsRes.stderr || toolsRes.stdout);
    const toolsJson = JSON.parse(toolsRes.stdout) as { tools: Array<{ name: string }> };
    assert.ok(toolsJson.tools.some((t) => t.name === 'read_captions'));

    // Ensure raw token is never written back into discovery file
    const discRaw = await readFile(join(homeDir, '.openchatcut', 'discovery.json'), 'utf8');
    assert.ok(!discRaw.includes('Bearer '));
  } finally {
    await resetMcpSessionsForTest();
    resetExternalAgentBrokerForTest();
    server.close();
    if (prevDataDir === undefined) delete process.env.OPENCHATCUT_DATA_DIR;
    else process.env.OPENCHATCUT_DATA_DIR = prevDataDir;
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }

  console.log('✓ zrjd-cli: bundled CLI discovery, lockless inspect, atomic batch + rollback, dry-run, export guard, and lifecycle verified');
}

void main();
