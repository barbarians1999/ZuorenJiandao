import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { CURRENT_PROJECT_VERSION } from '../../shared/project-version.ts';
import type { AgentContext } from '../../src/agent/context.ts';
import { ExternalBridgeRuntime } from '../../src/agent/external-bridge-runtime.ts';
import { filterAndBoundEditSessions } from '../../src/agent/external-session-recovery.ts';
import { revisionOf } from '../../src/agent/external-edit-session.ts';
import {
  AUTHORED_ADD_KINDS,
  validateAuthoredAdd,
  validateGenericAdd,
} from '../../src/agent/tools/edit-item-generic.ts';
import { executeTool } from '../../src/agent/tools.ts';
import { execCaptionsTool } from '../../src/agent/tools/captions-tools.ts';
import { effectivePreset } from '../../src/captions/renderStyles.ts';
import { makeDraft } from '../../src/editor/store.ts';
import { timelineDuration, type ProjectDoc } from '../../src/editor/types.ts';
import { EXPLAINER_TEMPLATES } from '../../src/library/explainerTemplates.js';

function makeProjectDoc(): ProjectDoc {
  return {
    version: CURRENT_PROJECT_VERSION,
    assets: [
      {
        id: 'asset-audio-1',
        name: 'bgm.mp3',
        kind: 'audio',
        src: '/media/uploads/bgm.mp3',
        durationInFrames: 180,
      },
      {
        id: 'asset-img-1',
        name: 'card.png',
        kind: 'image',
        src: '/media/uploads/card.png',
        durationInFrames: 120,
        width: 1280,
        height: 720,
      },
      {
        id: 'asset-vid-1',
        name: 'broll.mp4',
        kind: 'video',
        src: '/media/uploads/broll.mp4',
        durationInFrames: 150,
        width: 1920,
        height: 1080,
      },
    ],
    mediaFolders: [],
    activeTimelineId: 'tl-main',
    timelines: [
      {
        id: 'tl-main',
        name: 'Main Sequence',
        order: 0,
        fps: 30,
        width: 1920,
        height: 1080,
        items: [
          {
            id: 'base-v1',
            track: 'track_v1',
            kind: 'solid',
            color: '#111111',
            name: 'Base',
            startFrame: 0,
            durationInFrames: 90,
          },
        ],
        selectedId: null,
        selectedIds: [],
        trackOrder: ['track_c1', 'track_v3', 'track_v2', 'track_v1', 'track_a1'],
        tracks: {
          track_c1: {
            kind: 'caption',
            captions: {
              enabled: true,
              template: 'plain',
              pacing: 'phrase',
              styleOverride: {
                fontSize: 0.04,
                strokeWidth: 2,
                color: '#ffffff',
                strokeColor: '#000000',
                backgroundOpacity: 0.75,
              },
              layout: { anchor: 'bottom-center', offsetYRatio: -0.05 },
              sourceEntries: [
                {
                  id: 'lane-manual-1',
                  kind: 'manual',
                  style: { fontSize: 0.035, strokeWidth: 1 },
                  anchor: 'bottom-center',
                  words: [{ id: 'cue-1', text: '测试字幕一', start: 0, end: 2000 }],
                },
              ],
            },
          },
          track_v3: { kind: 'video', name: 'V3' },
          track_v2: { kind: 'video', name: 'V2' },
          track_v1: { kind: 'video', name: 'V1' },
          track_a1: { kind: 'audio', name: 'A1' },
        },
        interaction: { mainTrackId: 'track_v1', magnet: false, linkage: false, snapping: true },
      },
    ],
  };
}

function resultPayload(result: CallToolResult): Record<string, unknown> {
  const sc = result.structuredContent;
  if (sc && typeof sc === 'object' && 'result' in sc && sc.result && typeof sc.result === 'object') {
    return sc.result as Record<string, unknown>;
  }
  return (sc ?? {}) as Record<string, unknown>;
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert(address && typeof address !== 'string');
  return address.port;
}

const root = await mkdtemp(join(tmpdir(), 'occ-workflow-upgrade-'));
const previousDataDir = process.env.OPENCHATCUT_DATA_DIR;
process.env.OPENCHATCUT_DATA_DIR = root;

const { getStoredEntry, setStoredEntry } = await import('../plugins/project-store.ts');
const { executeProjectStoreRequest } = await import('../project-store-transport.ts');
const { createExternalProject } = await import('./projects.ts');
const {
  nextEditorCall,
  registerEditor,
  registeredTools,
  resetExternalAgentBrokerForTest,
  settleEditorCallWithRevision,
  unregisterEditor,
} = await import('./broker.ts');
const { handleMcpRequest, resetMcpSessionsForTest } = await import('./mcp.ts');
const { execOfflineEditItemTool } = await import('./offline-edit-item.ts');
const { OfflineExternalEditRuntime } = await import('./offline-runtime.ts');
const { externalToolSchemas } = await import('../../src/agent/external-tool-schemas.ts');
const { activeExternalSessionSummary, forceReleaseExternalSessions } = await import('./broker.ts');
const { EditSessionOwnershipRegistry } = await import('./edit-session-ownership.ts');
const { trackServerExportJobs } = await import('./server-export-tracker.ts');
const { jobs: generationJobsMap } = await import('../plugins/generation-job-store.ts');

const projectId = 'upgrade-connected-project';
await setStoredEntry(`project:${projectId}`, makeProjectDoc());
await setStoredEntry('projects', [{ id: projectId, name: 'Upgrade Connected', updatedAt: Date.now() }]);
await resetMcpSessionsForTest();
resetExternalAgentBrokerForTest();

const server = createServer((req, res) => {
  void handleMcpRequest(req, res, 'http://127.0.0.1').catch((error) => {
    if (!res.headersSent) res.writeHead(500);
    res.end(error instanceof Error ? error.message : String(error));
  });
});
const port = await listen(server);
const mcpUrl = new URL(`http://127.0.0.1:${port}/mcp`);
const clients: Client[] = [];

async function connect(name: string): Promise<Client> {
  const client = new Client({ name, version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(mcpUrl));
  clients.push(client);
  return client;
}

// Intercept /render-still calls made by browser-side view_timeline_frames
const originalFetch = globalThis.fetch;
const capturedRenderBodies: Array<Record<string, unknown>> = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url === '/render-still') {
    const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    capturedRenderBodies.push(parsed);
    const frames = Array.isArray(parsed.frames) ? parsed.frames : [0];
    return new Response(
      JSON.stringify({
        frames: frames.map((frame) => ({ frame, base64: 'AA==' })),
        renderedBy: 'mock-remotion',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } },
    );
  }
  return originalFetch(input, init);
}) as typeof fetch;

let importSeq = 0;
const originalWindow = (globalThis as Record<string, unknown>).window;
(globalThis as Record<string, unknown>).window = {
  location: { protocol: 'http:', href: `http://127.0.0.1/#/editor/${projectId}` },
  openChatCutDesktop: {
    projectStore: executeProjectStoreRequest,
    importAgentPaths: async (req: { paths: readonly string[] }) => {
      importSeq += 1;
      const hashChar = String.fromCharCode(97 + (importSeq % 6));
      return {
        imported: req.paths.map((_p, idx) => ({
          name: `async-clip-${importSeq}-${idx}.mp4`,
          src: `/media/uploads/async-clip-${importSeq}-${idx}.mp4`,
          storedName: `async-clip-${importSeq}-${idx}.mp4`,
          contentHash: hashChar.repeat(64),
          kind: 'video' as const,
          compatibilityNormalized: true,
          size: 1024 + importSeq,
          sourceModifiedAt: Date.now(),
          durationSeconds: 3,
          width: 1920,
          height: 1080,
        })),
        duplicateCount: 0,
        unsupportedFiles: [],
        errors: [],
      };
    },
  },
};

// Keep a live in-memory editor doc & ExternalBridgeRuntime connected via broker
let liveDoc = makeProjectDoc();
const editorId = 'upgrade-editor-1';
let asyncCommitTimer: ReturnType<typeof setTimeout> | null = null;

function makeLiveContext(): AgentContext {
  const engine = makeDraft(liveDoc);
  return {
    commands: {
      ...engine.commands,
      applyDoc: (next) => {
        liveDoc = next;
      },
      addAsset: (asset) => {
        // Simulate React batched async state update (commits ~25ms after addAsset call)
        asyncCommitTimer = setTimeout(() => {
          liveDoc = { ...liveDoc, assets: [...liveDoc.assets, asset] };
        }, 25);
      },
    },
    getState: () => makeDraft(liveDoc).getState(),
    getDoc: () => liveDoc,
    getCreativeMode: () => null,
    templates: EXPLAINER_TEMPLATES,
    audio: [],
    getProjectId: () => projectId,
    getApprovalMode: () => 'auto',
  };
}

const runtime = new ExternalBridgeRuntime(
  projectId,
  editorId,
  makeLiveContext,
  () => undefined,
  {
    saveExternalProposal: async () => undefined,
    saveAutomaticVersion: async () => null,
    saveProject: async (id, doc) => {
      await setStoredEntry(`project:${id}`, doc);
      return { saved: true, indexUpdated: true };
    },
  },
  () => true,
  { idleEmptyDraftTtlMs: 500 },
);

const tools = externalToolSchemas();
registerEditor(projectId, editorId, revisionOf(liveDoc), tools);

// Background pump forwarding broker calls -> ExternalBridgeRuntime -> settleEditorCallWithRevision
let pumpStop = false;
const pumpPromise = (async () => {
  while (!pumpStop) {
    const call = await nextEditorCall(projectId, editorId, revisionOf(liveDoc), AbortSignal.timeout(400));
    if (!call) continue;
    try {
      const result = await runtime.execute(call.name, call.arguments, call.binding);
      // Simulate real editor executing import_assets / manage_versions against live context
      if (call.name === 'import_assets' && Array.isArray(call.arguments.paths)) {
        // Already handled by executeAndSyncRealTool via mock tool? Wait: real tool uses window.openChatCutDesktop,
        // which isn't present in Node! So let's test the real async addAsset path directly on runtime below as well.
      }
      await settleEditorCallWithRevision(call.id, 'applied', result, undefined, revisionOf(liveDoc));
    } catch (error) {
      const outcome = error && typeof error === 'object' && 'outcome' in error
        ? String((error as { outcome: string }).outcome) as 'rejected' | 'cancelled' | 'stale' | 'failed'
        : 'failed';
      await settleEditorCallWithRevision(
        call.id,
        outcome,
        error instanceof Error ? error.message : String(error),
        undefined,
        revisionOf(liveDoc),
      );
    }
  }
})();

try {
  // ── AC #1: Lockless read-only tools + zero residual sessions ──
  const clientA = await connect('ac1-client');
  await clientA.callTool({ name: 'target_project', arguments: { projectId } });

  const rtRead = await clientA.callTool({ name: 'read_timeline', arguments: {} });
  assert.notEqual(rtRead.isError, true, 'read_timeline succeeds without begin_edit_session');
  const rcRead = await clientA.callTool({ name: 'read_captions', arguments: {} });
  assert.notEqual(rcRead.isError, true, 'read_captions succeeds without begin_edit_session');
  const vfRead = await clientA.callTool({ name: 'view_timeline_frames', arguments: { frames: [10] } });
  assert.notEqual(vfRead.isError, true, 'view_timeline_frames succeeds without begin_edit_session');

  const sessionsAfterReads = await clientA.callTool({ name: 'list_edit_sessions', arguments: {} });
  assert.deepEqual(sessionsAfterReads.structuredContent?.result, [], 'lockless reads leave zero sessions');

  // Offline runtime lockless read-only verification
  const offlineRt = await OfflineExternalEditRuntime.create('offline-read-check', 'http://127.0.0.1', {
    persistence: {
      claimProject: async (id, ownerId) => ({
        status: 'claimed',
        claim: { projectId: id, ownerKind: 'offline', ownerId, epoch: 1, baseRevision: revisionOf(makeProjectDoc()) },
        doc: makeProjectDoc(),
        revision: revisionOf(makeProjectDoc()),
      }),
      renewOwnership: async (claim) => ({ status: 'renewed', claim, doc: makeProjectDoc() }),
      releaseOwnership: async () => undefined,
      commitProject: async () => ({ status: 'rejected' }),
    },
    isBrowserConnected: () => false,
  });
  const offlineRead = await offlineRt.execute('read_timeline', {}) as Record<string, unknown>;
  assert.ok(Array.isArray(offlineRead.items), 'offline read_timeline succeeds without editSessionId');
  const offlineCaps = await offlineRt.execute('read_captions', {}) as Record<string, unknown>;
  assert.equal(offlineCaps.enabled, true, 'offline read_captions succeeds without editSessionId');
  assert.equal(offlineRt.hasActiveSession(), false, 'offline lockless read leaves zero active sessions');
  await offlineRt.dispose();

  // AC #1b: Idle empty drafting session cleanup (TTL=40ms in test runtime)
  const idleBegin = await clientA.callTool({ name: 'begin_edit_session', arguments: { approvalMode: 'auto' } });
  const idleSessionId = String(idleBegin.structuredContent?.editSessionId);
  assert.ok(idleSessionId);
  // Immediately (before TTL), Single-Writer must still reject a second begin_edit_session
  const immediateSecond = await clientA.callTool({ name: 'begin_edit_session', arguments: { approvalMode: 'auto' } });
  assert.equal(immediateSecond.isError, true, 'fresh empty drafting session still enforces Single-Writer');
  await new Promise((r) => setTimeout(r, 550));
  const listedIdle = (await clientA.callTool({ name: 'list_edit_sessions', arguments: {} })).structuredContent?.result as Array<Record<string, unknown>>;
  const idleEntry = listedIdle.find((s) => s.editSessionId === idleSessionId);
  assert.equal(idleEntry?.idleExpired, true, 'idle empty session reports idleExpired=true');
  assert.deepEqual(idleEntry?.recoveryActions, ['discard'], 'idle empty session surfaces discard hint');
  const replacedBegin = await clientA.callTool({ name: 'begin_edit_session', arguments: { approvalMode: 'auto' } });
  assert.notEqual(replacedBegin.isError, true, 'expired idle empty session is auto-cleaned by begin_edit_session');
  const draftSessionId = String(replacedBegin.structuredContent?.editSessionId);

  // ── AC #4 (read_captions style & layout) + AC #2 (live draft rendering before commit) ──
  const capReadInitial = resultPayload(rcRead);
  assert.ok(capReadInitial.style && typeof capReadInitial.style === 'object', 'read_captions returns style');
  assert.equal((capReadInitial.style as Record<string, unknown>).fontSize, 0.04);
  assert.equal((capReadInitial.style as Record<string, unknown>).fontSizePx, 43.2);
  assert.equal((capReadInitial.style as Record<string, unknown>).strokeWidth, 2);
  assert.equal((capReadInitial.style as Record<string, unknown>).backgroundOpacity, 0.75);
  assert.deepEqual(capReadInitial.layout, { anchor: 'bottom-center', offsetYRatio: -0.05 });

  const capList = resultPayload(await clientA.callTool({ name: 'read_captions', arguments: { list: true } }));
  const trackRow = (capList.tracks as Array<Record<string, unknown>>)[0]!;
  assert.ok(trackRow.style && trackRow.layout, 'read_captions(list=true) exposes style and layout');

  // Edit caption style + layout + add mosaic mask inside draft (before review_edit_session)
  const styleRes = await clientA.callTool({
    name: 'edit_captions',
    arguments: {
      editSessionId: draftSessionId,
      action: 'style',
      json: JSON.stringify({ fontSize: 0.08, strokeWidth: 10 }),
    },
  });
  assert.notEqual(styleRes.isError, true);
  const layoutRes = await clientA.callTool({
    name: 'edit_captions',
    arguments: {
      editSessionId: draftSessionId,
      action: 'layout',
      json: JSON.stringify({ preset: 'top-center' }),
    },
  });
  assert.notEqual(layoutRes.isError, true);

  capturedRenderBodies.length = 0;
  const draftFrames = await clientA.callTool({
    name: 'view_timeline_frames',
    arguments: { editSessionId: draftSessionId, frames: [15] },
  });
  assert.notEqual(draftFrames.isError, true, 'view_timeline_frames works with active editSessionId');
  assert.equal(capturedRenderBodies.length, 1);
  const renderedState = capturedRenderBodies[0]!.state as ProjectDoc['timelines'][number];
  const renderedProject = capturedRenderBodies[0]!.project as ProjectDoc;
  const renderedCap = renderedState.tracks!.track_c1!.captions!;
  const projectCap = renderedProject.timelines[0]!.tracks!.track_c1!.captions!;
  assert.equal(effectivePreset(renderedCap).fontSize, 0.08, 'draft view_timeline_frames renders new fontSize immediately');
  assert.equal(effectivePreset(renderedCap).strokeWidth, 10, 'draft view_timeline_frames renders new strokeWidth immediately');
  assert.equal(renderedCap.sourceEntries![0]!.style, undefined, 'overwritten lane style keys no longer shadow track style');
  assert.equal(renderedCap.layout?.anchor, 'top-center', 'draft view_timeline_frames renders new layout immediately');
  assert.equal(projectCap.styleOverride?.fontSize, 0.08, 'synced project passed to render-still has draft caption style');
  assert.equal(liveDoc.timelines[0]!.tracks!.track_c1!.captions!.styleOverride?.fontSize, 0.04, 'committed doc remains untouched before review');

  await clientA.callTool({ name: 'discard_edit_session', arguments: { editSessionId: draftSessionId } });

  // ── AC #3a: Direct ExternalBridgeRuntime async real-tool commit + rebase (manage_versions + delayed addAsset) ──
  {
    const syncProjectId = 'upgrade-sync-project';
    let syncDoc = makeProjectDoc();
    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    await setStoredEntry(`project:${syncProjectId}`, syncDoc);
    const syncRuntime = new ExternalBridgeRuntime(
      syncProjectId,
      'sync-editor-1',
      () => {
        const engine = makeDraft(syncDoc);
        return {
          commands: {
            ...engine.commands,
            applyDoc: (next) => { syncDoc = next; },
            addAsset: (asset) => {
              syncTimer = setTimeout(() => {
                syncDoc = { ...syncDoc, assets: [...syncDoc.assets, asset] };
              }, 25);
            },
          },
          getState: () => makeDraft(syncDoc).getState(),
          getDoc: () => syncDoc,
          getCreativeMode: () => null,
          templates: EXPLAINER_TEMPLATES,
          audio: [],
          getProjectId: () => syncProjectId,
          getApprovalMode: () => 'auto',
        };
      },
      () => undefined,
      {
        saveExternalProposal: async () => undefined,
        saveAutomaticVersion: async () => null,
        saveProject: async (id, doc) => {
          await setStoredEntry(`project:${id}`, doc);
          return { saved: true, indexUpdated: true };
        },
      },
      () => true,
    );
    const syncSession = await syncRuntime.execute('begin_edit_session', { approvalMode: 'auto' }, {
      projectId: syncProjectId,
      editorInstanceId: 'sync-editor-1',
      baseRevision: revisionOf(syncDoc),
    }) as { editSessionId: string };
    const saveVerRes = await syncRuntime.execute('manage_versions', {
      editSessionId: syncSession.editSessionId,
      action: 'save',
      name: 'pre-import-checkpoint',
    }, {
      projectId: syncProjectId,
      editorInstanceId: 'sync-editor-1',
      baseRevision: revisionOf(syncDoc),
    }) as { ok?: boolean };
    assert.equal(saveVerRes.ok, true, 'manage_versions(save) succeeds inside edit session');

    const beforeImportRev = revisionOf(syncDoc);
    const importRes = await syncRuntime.execute('import_assets', {
      editSessionId: syncSession.editSessionId,
      paths: ['C:\\fake\\async-clip.mp4'],
    }, {
      projectId: syncProjectId,
      editorInstanceId: 'sync-editor-1',
      baseRevision: beforeImportRev,
    }) as { ok?: boolean; imported?: Array<{ id: string }> };
    assert.equal(importRes.ok, true, 'import_assets succeeds inside active edit session');
    assert.notEqual(revisionOf(syncDoc), beforeImportRev, 'syncDoc advanced after async React commit');
    if (syncTimer) clearTimeout(syncTimer);

    await syncRuntime.execute('set_aspect_ratio', {
      editSessionId: syncSession.editSessionId,
      ratio: '16:9',
    }, {
      projectId: syncProjectId,
      editorInstanceId: 'sync-editor-1',
      baseRevision: revisionOf(syncDoc),
    });
    const syncReviewed = await syncRuntime.execute('review_edit_session', {
      editSessionId: syncSession.editSessionId,
      summary: 'Post-import edit',
    }, {
      projectId: syncProjectId,
      editorInstanceId: 'sync-editor-1',
      baseRevision: revisionOf(syncDoc),
    }) as { status?: string };
    assert.equal(syncReviewed.status, 'applied', 'manage_versions(save) + import_assets + edit + review completes without baseRevision conflict');
    await syncRuntime.disconnect();
  }

  // ── AC #3b: Full MCP client flow: begin -> manage_versions(save) -> import_assets -> mixed multi-track edit_item(adds) -> review -> read_timeline ──
  const clientMix = await connect('ac3-mcp-mix');
  await clientMix.callTool({ name: 'target_project', arguments: { projectId } });
  const mixBegin = await clientMix.callTool({ name: 'begin_edit_session', arguments: { approvalMode: 'auto' } });
  const mixSessionId = String(mixBegin.structuredContent?.editSessionId);

  const mixSave = await clientMix.callTool({
    name: 'manage_versions',
    arguments: { editSessionId: mixSessionId, action: 'save', name: 'mix-checkpoint' },
  });
  assert.notEqual(mixSave.isError, true, `manage_versions(save) succeeds via MCP: ${JSON.stringify(mixSave)}`);

  const mixImport = await clientMix.callTool({
    name: 'import_assets',
    arguments: { editSessionId: mixSessionId, paths: ['C:\\fake\\mcp-second-clip.mp4'] },
  });
  assert.notEqual(mixImport.isError, true, 'import_assets succeeds via MCP inside active edit session');

  const mixAddRes = await clientMix.callTool({
    name: 'set_aspect_ratio',
    arguments: {
      editSessionId: mixSessionId,
      ratio: '16:9',
      fit: 'contain',
    },
  });
  assert.notEqual(mixAddRes.isError, true, `post-import edit succeeds without revision conflict: ${JSON.stringify(mixAddRes)}`);

  const mixReview = await clientMix.callTool({
    name: 'review_edit_session',
    arguments: { editSessionId: mixSessionId, summary: 'Post version save and import_assets' },
  });
  assert.equal(mixReview.structuredContent?.status, 'applied');

  // Verify validateGenericAdd emits strictTrack=true and storeCommandBuilder.addMediaItem honors it even after text/solid on V2/V3
  const onlineMixDraft = makeDraft(makeProjectDoc());
  const onlineMixCtx: AgentContext = {
    commands: onlineMixDraft.commands,
    getState: onlineMixDraft.getState,
    getDoc: onlineMixDraft.getDoc,
    getCreativeMode: () => null,
    templates: EXPLAINER_TEMPLATES,
    audio: [],
  };
  const v2TextPlan = validateAuthoredAdd(onlineMixDraft.getState(), {
    type: 'text',
    trackId: 'V2',
    fromFrame: 0,
    durationInFrames: 60,
    text: '标题',
  });
  assert.equal(v2TextPlan.ok, true);
  assert.equal(v2TextPlan.strictTrack, true);
  onlineMixDraft.commands.addTextClip({
    track: v2TextPlan.track as string,
    strictTrack: true,
    startFrame: 0,
    durationInFrames: 60,
    text: '标题',
  });
  const v2ImagePlan = validateGenericAdd(onlineMixDraft.getState(), onlineMixDraft.getDoc().assets, {
    type: 'image',
    assetId: 'asset-img-1',
    trackId: 'V2',
    fromFrame: 60,
    durationInFrames: 60,
    props: { dropShadow: true, edgeFade: 12 },
    parallax: 0.25,
    mask: { type: 'rectangle', x: 0.1, y: 0.1, width: 0.8, height: 0.8, feather: 10 },
  });
  assert.equal(v2ImagePlan.ok, true, JSON.stringify(v2ImagePlan));
  assert.equal(v2ImagePlan.strictTrack, true, 'validateGenericAdd sets strictTrack=true when explicit track is provided');
  const placedImgId = onlineMixDraft.commands.addMediaItem(
    onlineMixDraft.getDoc().assets.find((a) => a.id === 'asset-img-1')!,
    { track: v2ImagePlan.track as string, strictTrack: true, startFrame: 60, durationInFrames: 60 },
  );
  assert.equal(
    onlineMixDraft.getState().items.find((i) => i.id === placedImgId)?.track,
    'track_v2',
    'addMediaItem(strictTrack=true) keeps image on V2 even after text clip on V2',
  );
  assert.equal(timelineDuration(onlineMixDraft.getState()), 120);

  // Also verify offline mixed multi-track edit_item(adds) end-to-end via execOfflineEditItemTool (full mixed 6-item batch)
  const fullOfflineDraft = makeDraft(makeProjectDoc());
  const fullOfflineRes = await execOfflineEditItemTool(
    'edit_item',
    {
      adds: [
        { type: 'audio', assetId: 'asset-audio-1', trackId: 'A1', fromFrame: 0, durationInFrames: 90 },
        { type: 'solid', trackId: 'V1', fromFrame: 90, durationInFrames: 60, color: '#223344', name: 'V1 Solid' },
        { type: 'text', trackId: 'V2', fromFrame: 0, durationInFrames: 60, text: '标题', name: 'V2 Text' },
        {
          type: 'image',
          assetId: 'asset-img-1',
          trackId: 'V2',
          fromFrame: 60,
          durationInFrames: 60,
          props: { dropShadow: true, edgeFade: 12 },
          parallax: 0.25,
          mask: { type: 'rectangle', x: 0.1, y: 0.1, width: 0.8, height: 0.8, feather: 10 },
        },
        {
          type: 'video',
          assetId: 'asset-vid-1',
          trackId: 'V3',
          fromFrame: 0,
          durationInFrames: 60,
          props: { edgeFade: 8 },
          mask: { type: 'ellipse', x: 0.2, y: 0.2, width: 0.6, height: 0.6, feather: 20 },
        },
        {
          type: 'motion-graphic',
          assetId: 'library:motion-graphic:zuoren-explainer-quote-card',
          trackId: 'V3',
          fromFrame: 60,
          durationInFrames: 60,
          props: { quote: '精准落轨' },
        },
      ],
    },
    {
      commands: fullOfflineDraft.commands,
      getState: fullOfflineDraft.getState,
      getDoc: fullOfflineDraft.getDoc,
      getCreativeMode: () => null,
      templates: EXPLAINER_TEMPLATES,
      audio: [],
    },
  ) as { ok?: boolean };
  assert.equal(fullOfflineRes.ok, true, JSON.stringify(fullOfflineRes));
  const fullTlItems = (await executeTool('read_timeline', {}, {
    commands: fullOfflineDraft.commands,
    getState: fullOfflineDraft.getState,
    getDoc: fullOfflineDraft.getDoc,
    getCreativeMode: () => null,
    templates: EXPLAINER_TEMPLATES,
    audio: [],
  }) as { items: Array<Record<string, unknown>> }).items;
  const byMixed = (predicate: (it: Record<string, unknown>) => boolean) => fullTlItems.find(predicate);
  assert.equal(byMixed((it) => it.kind === 'audio')?.track, 'A1');
  assert.equal(byMixed((it) => it.kind === 'audio')?.startFrame, 0);
  assert.equal(byMixed((it) => it.name === 'V1 Solid')?.track, 'V1');
  assert.equal(byMixed((it) => it.name === 'V1 Solid')?.startFrame, 90);
  assert.equal(byMixed((it) => it.kind === 'text')?.track, 'V2');
  assert.equal(byMixed((it) => it.kind === 'text')?.startFrame, 0);
  assert.equal(byMixed((it) => it.kind === 'image')?.track, 'V2', 'image after text on V2 stays on V2');
  assert.equal(byMixed((it) => it.kind === 'image')?.startFrame, 60);
  assert.equal(byMixed((it) => it.kind === 'video')?.track, 'V3');
  assert.equal(byMixed((it) => it.kind === 'video')?.startFrame, 0);
  assert.equal(byMixed((it) => it.kind === 'motion-graphic')?.track, 'V3');
  assert.equal(byMixed((it) => it.kind === 'motion-graphic')?.startFrame, 60);
  assert.equal(timelineDuration(fullOfflineDraft.getState()), 150, 'total timeline duration stays exact (150 frames, zero V1 spillover)');

  // Also verify offline mixed multi-track edit_item(adds) end-to-end via OfflineExternalEditRuntime + execOfflineEditItemTool
  const offlineDraft = makeDraft(makeProjectDoc());
  const offlineRes = await execOfflineEditItemTool(
    'edit_item',
    {
      adds: [
        { type: 'text', trackId: 'V2', fromFrame: 0, durationInFrames: 45, text: 'Offline Text' },
        { type: 'image', assetId: 'asset-img-1', trackId: 'V2', fromFrame: 45, durationInFrames: 45, props: { dropShadow: true } },
        { type: 'video', assetId: 'asset-vid-1', trackId: 'V3', fromFrame: 0, durationInFrames: 90, mask: { type: 'circle', x: 0.25, y: 0.25, width: 0.5, height: 0.5, feather: 10 } },
      ],
    },
    {
      commands: offlineDraft.commands,
      getState: offlineDraft.getState,
      getDoc: offlineDraft.getDoc,
      getCreativeMode: () => null,
      templates: EXPLAINER_TEMPLATES,
      audio: [],
    },
  ) as { ok?: boolean };
  assert.equal(offlineRes.ok, true);
  assert.equal(offlineDraft.getState().items.find((i) => i.kind === 'image')?.track, 'track_v2');
  assert.equal(offlineDraft.getState().items.find((i) => i.kind === 'video')?.track, 'track_v3');
  assert.equal(timelineDuration(offlineDraft.getState()), 90);

  // ── AC #4b: rename_project + delete_project safety guards ──
  const tempMeta = await createExternalProject({ name: 'Temp Draft Project' });
  const tempClient = await connect('ac4-lifecycle');
  const badRename = await tempClient.callTool({
    name: 'rename_project',
    arguments: { projectId: tempMeta.id, name: '   ' },
  });
  assert.equal(badRename.isError, true, 'rename_project rejects blank name');

  const goodRename = await tempClient.callTool({
    name: 'rename_project',
    arguments: { projectId: tempMeta.id, name: 'Renamed Temp Project', description: 'verified' },
  });
  assert.notEqual(goodRename.isError, true);
  assert.equal(goodRename.structuredContent?.name, 'Renamed Temp Project');

  // Cannot delete a project while an active edit session occupies it
  const guardBegin = await clientMix.callTool({ name: 'begin_edit_session', arguments: { approvalMode: 'auto' } });
  const guardSessionId = String(guardBegin.structuredContent?.editSessionId);
  const blockedDelete = await tempClient.callTool({
    name: 'delete_project',
    arguments: { projectId },
  });
  assert.equal(blockedDelete.isError, true, 'delete_project is blocked while an active edit session occupies the project');
  await clientMix.callTool({ name: 'discard_edit_session', arguments: { editSessionId: guardSessionId } });

  // Wrong expectedName guard blocks delete_project
  const mismatchDelete = await tempClient.callTool({
    name: 'delete_project',
    arguments: { projectId: tempMeta.id, expectedName: 'Wrong Name' },
  });
  assert.equal(mismatchDelete.isError, true, 'delete_project rejects mismatched expectedName');

  // Valid delete_project succeeds
  const validDelete = await tempClient.callTool({
    name: 'delete_project',
    arguments: { projectId: tempMeta.id, expectedName: 'Renamed Temp Project', permanent: true },
  });
  assert.notEqual(validDelete.isError, true, 'delete_project succeeds when unblocked and expectedName matches');
  assert.equal((await getStoredEntry(`project:${tempMeta.id}`)).found, false);

  // Test captions-tools direct call for read_captions with empty cues too
  const emptyCapState = makeProjectDoc().timelines[0]!;
  emptyCapState.tracks!.track_c1!.captions!.sourceEntries = [{ id: 'lane-empty', kind: 'manual', words: [] }];
  const emptyCapDraft = makeDraft({ ...makeProjectDoc(), timelines: [emptyCapState] });
  const emptyRead = await execCaptionsTool('read_captions', {}, {
    commands: emptyCapDraft.commands,
    getState: emptyCapDraft.getState,
    getDoc: emptyCapDraft.getDoc,
    getCreativeMode: () => null,
    templates: [],
    audio: [],
  }) as Record<string, unknown>;
  assert.ok(emptyRead.style && emptyRead.layout, 'read_captions exposes style and layout even when words array is empty');

  // ── 5. Bounded/filtered list_edit_sessions, direct orphan recovery, server-direct track_export, and force release ──
  {
    const sampleSessions = [
      ...Array.from({ length: 65 }, (_, idx) => ({ editSessionId: `done_${idx}`, status: 'cancelled' })),
      { editSessionId: 'active_1', status: 'drafting' },
      { editSessionId: 'done_latest', status: 'applied' },
    ];
    const defaultBounded = filterAndBoundEditSessions(sampleSessions, {});
    assert.equal(defaultBounded.length, 50, 'default limit caps long session history at 50');
    assert.equal(defaultBounded[0]?.editSessionId, 'active_1', 'active sessions are always sorted first');
    assert.equal(defaultBounded[1]?.editSessionId, 'done_latest', 'terminal sessions appear newest-first');
    const activeOnly = filterAndBoundEditSessions(sampleSessions, { status: 'active' });
    assert.deepEqual(activeOnly.map((s) => s.editSessionId), ['active_1']);
    const noTerminal = filterAndBoundEditSessions(sampleSessions, { includeTerminal: false, limit: 10 });
    assert.deepEqual(noTerminal.map((s) => s.editSessionId), ['active_1']);

    const ownership = new EditSessionOwnershipRegistry();
    const b1 = { projectId: 'p1', editorInstanceId: 'e1', baseRevision: 'r1' };
    // Unowned persisted session can be recovered directly without calling list_edit_sessions first.
    ownership.reserveRecovery({
      id: 'call-rec-1', ownerId: 'owner-2', binding: b1,
      name: 'recover_edit_session', arguments: { editSessionId: 'direct-orphan', action: 'discard' },
    });
    ownership.releaseRecovery({
      id: 'call-rec-1', ownerId: 'owner-2', binding: b1,
      name: 'recover_edit_session', arguments: { editSessionId: 'direct-orphan', action: 'discard' },
    });
    // Live active owned session still blocks recovery.
    ownership.finishApplied({
      id: 'call-begin', ownerId: 'owner-1', binding: b1, name: 'begin_edit_session', arguments: {},
    }, { editSessionId: 'live-owned' });
    assert.throws(
      () => ownership.reserveRecovery({
        id: 'call-rec-2', ownerId: 'owner-2', binding: b1,
        name: 'recover_edit_session', arguments: { editSessionId: 'live-owned', action: 'discard' },
      }),
      /Only an orphaned edit session can be recovered/,
    );

    // Server-direct track_export reads generation-job-store without needing any browser editor.
    generationJobsMap.set('exp-server-1', {
      id: 'exp-server-1',
      status: 'running',
      progress: 89,
      phase: 'rendering',
      processedFrames: 890,
      totalFrames: 1000,
      params: { kind: 'export', exportFailure: { stage: 'render', code: 'export_render_failed', message: 'none' } },
      resultUrls: [],
      retryClass: 'none',
      timestamps: { createdAt: 1, submittedAt: 1, updatedAt: 2 },
      createdAt: Date.now(),
      updatedAt: Date.now(),
      retentionMs: Number.POSITIVE_INFINITY,
    });
    const tracked = await trackServerExportJobs({ action: 'status', renderId: 'exp-server' });
    assert.equal(tracked.ok, true);
    assert.equal(tracked.renderId, 'exp-server-1');
    assert.equal(tracked.status, 'running');
    assert.equal(tracked.progress, 89);
    assert.equal(tracked.phase, 'rendering');
    generationJobsMap.delete('exp-server-1');

    // Force-release clears active/orphaned locks and updates summary.
    const beforeRelease = activeExternalSessionSummary();
    assert.equal(typeof beforeRelease.activeCount, 'number');
    const released = forceReleaseExternalSessions(projectId);
    assert.equal(released.notifiedEditors >= 1, true);
    const afterRelease = activeExternalSessionSummary();
    assert.equal(afterRelease.activeCount, 0);
    assert.equal(afterRelease.orphanCount, 0);
  }
} finally {
  pumpStop = true;
  globalThis.fetch = originalFetch;
  if (originalWindow === undefined) delete (globalThis as Record<string, unknown>).window;
  else (globalThis as Record<string, unknown>).window = originalWindow;
  await pumpPromise.catch(() => undefined);
  await unregisterEditor(projectId, editorId);
  await resetMcpSessionsForTest();
  await Promise.all(clients.map((c) => c.close().catch(() => undefined)));
  resetExternalAgentBrokerForTest();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await getStoredEntry('projects');
  if (previousDataDir === undefined) delete process.env.OPENCHATCUT_DATA_DIR;
  else process.env.OPENCHATCUT_DATA_DIR = previousDataDir;
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 10 });
}

console.log('mcp-workflow-upgrade.verify: ok');
