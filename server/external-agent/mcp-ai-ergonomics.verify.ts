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
import { validateGenericAdd } from '../../src/agent/tools/edit-item-generic.ts';
import { executeTool } from '../../src/agent/tools.ts';
import { planImportSequenceFromProject } from '../../src/editor/projectSequenceImport.ts';
import { sequenceGraphError } from '../../src/editor/sequenceGraph.ts';
import { makeDraft } from '../../src/editor/store.ts';
import type { ProjectDoc } from '../../src/editor/types.ts';
import { EXPLAINER_TEMPLATES } from '../../src/library/explainerTemplates.js';

function makeChapterDoc(options: {
  idPrefix: string;
  timelineId: string;
  timelineName: string;
  clipAssetId: string;
  clipSrc: string;
  clipHash: string;
  bgmAssetId: string;
  durationInFrames: number;
  withSubSequence?: boolean;
}): ProjectDoc {
  const timelines: ProjectDoc['timelines'] = [
    {
      id: options.timelineId,
      name: options.timelineName,
      order: 0,
      fps: 30,
      width: 1920,
      height: 1080,
      items: [
        {
          id: `${options.idPrefix}-vid`,
          track: 'track_v1',
          kind: 'video',
          sourceAssetId: options.clipAssetId,
          src: options.clipSrc,
          name: `${options.timelineName} Clip`,
          startFrame: 0,
          durationInFrames: options.durationInFrames,
          srcInFrame: 0,
          playbackRate: 1,
          volume: 1,
        },
        {
          id: `${options.idPrefix}-vid-2`,
          track: 'track_v1',
          kind: 'solid',
          color: '#224466',
          name: `${options.timelineName} Tail`,
          startFrame: options.durationInFrames,
          durationInFrames: 30,
        },
        {
          id: `${options.idPrefix}-txt`,
          track: 'track_v2',
          kind: 'text',
          name: `${options.timelineName} Title`,
          text: options.timelineName,
          startFrame: 0,
          durationInFrames: 45,
        },
        {
          id: `${options.idPrefix}-aud`,
          track: 'track_a1',
          kind: 'audio',
          sourceAssetId: options.bgmAssetId,
          src: '/media/uploads/shared-bgm.mp3',
          name: 'Shared BGM',
          startFrame: 0,
          durationInFrames: options.durationInFrames + 30,
          srcInFrame: 0,
          playbackRate: 1,
          volume: 0.5,
        },
        ...(options.withSubSequence
          ? [{
              id: `${options.idPrefix}-seq-ref`,
              track: 'track_v2',
              kind: 'sequence' as const,
              timelineId: `${options.idPrefix}-sub-tl`,
              name: 'Nested Sub',
              width: 1920,
              height: 1080,
              startFrame: 45,
              durationInFrames: 45,
              srcInFrame: 0,
              volume: 1,
            }]
          : []),
      ],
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
                id: `${options.idPrefix}-cap`,
                kind: 'manual',
                words: [{ id: `${options.idPrefix}-w1`, text: `${options.timelineName}字幕`, start: 0, end: 1500 }],
              },
            ],
          },
        },
        track_v2: { kind: 'video', name: 'V2' },
        track_v1: { kind: 'video', name: 'V1' },
        track_a1: { kind: 'audio', name: 'A1' },
      },
      transitions: [
        {
          id: `${options.idPrefix}-tr`,
          track: 'track_v1',
          leftItemId: `${options.idPrefix}-vid`,
          rightItemId: `${options.idPrefix}-vid-2`,
          type: 'fade',
          durationInFrames: 10,
        },
      ],
      markers: [
        {
          id: `${options.idPrefix}-mk`,
          frame: 15,
          label: `${options.timelineName}重点`,
          itemId: `${options.idPrefix}-vid`,
        },
      ],
    },
  ];

  if (options.withSubSequence) {
    timelines.push({
      id: `${options.idPrefix}-sub-tl`,
      name: 'Nested Sub',
      order: 1,
      fps: 30,
      width: 1920,
      height: 1080,
      items: [
        {
          id: `${options.idPrefix}-sub-solid`,
          track: 'track_v1',
          kind: 'solid',
          color: '#335577',
          name: 'Nested Card',
          startFrame: 0,
          durationInFrames: 45,
        },
      ],
      selectedId: null,
      selectedIds: [],
      trackOrder: ['track_v1'],
      tracks: { track_v1: { kind: 'video', name: 'V1' } },
    });
  }

  return {
    version: CURRENT_PROJECT_VERSION,
    assets: [
      {
        id: options.clipAssetId,
        name: `${options.idPrefix}.mp4`,
        kind: 'video',
        src: options.clipSrc,
        durationInFrames: options.durationInFrames,
        width: 1920,
        height: 1080,
        sourceContentHash: options.clipHash,
      },
      {
        id: options.bgmAssetId,
        name: 'shared-bgm.mp3',
        kind: 'audio',
        src: '/media/uploads/shared-bgm.mp3',
        durationInFrames: 300,
        sourceContentHash: 'b'.repeat(64),
      },
    ],
    mediaFolders: [],
    activeTimelineId: options.timelineId,
    timelines,
  };
}

function makeMasterDoc(): ProjectDoc {
  return {
    version: CURRENT_PROJECT_VERSION,
    assets: [
      {
        id: 'master-img-1',
        name: 'hero.png',
        kind: 'image',
        src: '/media/uploads/hero.png',
        durationInFrames: 120,
        width: 1280,
        height: 720,
        sourceContentHash: 'c'.repeat(64),
      },
    ],
    mediaFolders: [],
    activeTimelineId: 'tl-master',
    timelines: [
      {
        id: 'tl-master',
        name: 'Master Timeline',
        order: 0,
        fps: 30,
        width: 1920,
        height: 1080,
        items: [],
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
              styleOverride: { fontSize: 0.04, strokeWidth: 4 },
              sourceEntries: [
                {
                  id: 'master-lane',
                  kind: 'manual',
                  words: [{ id: 'mw-1', text: '主工程开场', start: 0, end: 1200 }],
                },
              ],
            },
          },
          track_v2: { kind: 'video', name: 'Overlay V2' },
          track_v1: { kind: 'video', name: 'Main V1' },
          track_a1: { kind: 'audio', name: 'Audio A1' },
        },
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

const root = await mkdtemp(join(tmpdir(), 'occ-ai-ergonomics-'));
const previousDataDir = process.env.OPENCHATCUT_DATA_DIR;
process.env.OPENCHATCUT_DATA_DIR = root;

const { setStoredEntry } = await import('../plugins/project-store.ts');
const { loadOfflineStoredProject } = await import('./offline-project-store.ts');
const { handleMcpRequest, resetMcpSessionsForTest } = await import('./mcp.ts');
const { resetExternalAgentBrokerForTest } = await import('./broker.ts');
const { execOfflineEditItemTool } = await import('./offline-edit-item.ts');

const ch1Id = 'ergo-ch1';
const ch2Id = 'ergo-ch2';
const masterId = 'ergo-master';
const sharedReadWriteId = 'ergo-shared-rw';

const ch1Doc = makeChapterDoc({
  idPrefix: 'ch1',
  timelineId: 'tl-ch1',
  timelineName: 'Chapter 1',
  clipAssetId: 'ch1-asset-vid',
  clipSrc: '/media/uploads/ch1.mp4',
  clipHash: 'a'.repeat(64),
  bgmAssetId: 'ch1-asset-bgm',
  durationInFrames: 60,
});
const ch2Doc = makeChapterDoc({
  idPrefix: 'ch2',
  timelineId: 'tl-ch2',
  timelineName: 'Chapter 2',
  clipAssetId: 'ch2-asset-vid',
  clipSrc: '/media/uploads/ch2.mp4',
  clipHash: 'd'.repeat(64),
  bgmAssetId: 'ch2-asset-bgm',
  durationInFrames: 90,
  withSubSequence: true,
});
const masterDoc = makeMasterDoc();
const sharedDoc = makeMasterDoc();

await setStoredEntry(`project:${ch1Id}`, ch1Doc);
await setStoredEntry(`project:${ch2Id}`, ch2Doc);
await setStoredEntry(`project:${masterId}`, masterDoc);
await setStoredEntry(`project:${sharedReadWriteId}`, sharedDoc);
await setStoredEntry('projects', [
  { id: ch1Id, name: 'Chapter One', updatedAt: Date.now() },
  { id: ch2Id, name: 'Chapter Two', updatedAt: Date.now() },
  { id: masterId, name: 'Master Edit', updatedAt: Date.now() },
  { id: sharedReadWriteId, name: 'Shared Inspect', updatedAt: Date.now() },
]);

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

try {
  // ── 1. Cross-project sequence assembly (manage_timelines: import_from_project) ────────
  const missingSourceCheck = planImportSequenceFromProject({
    targetDoc: masterDoc,
    sourceDoc: masterDoc,
    sourceTimelineId: 'missing-tl-id',
    uid: (prefix) => `${prefix}_test`,
  });
  assert.equal(missingSourceCheck.ok, false, 'Missing source timeline should be rejected cleanly');

  const masterClient = await connect('master-assembler');
  const masterTarget = await masterClient.callTool({
    name: 'target_project',
    arguments: { projectId: masterId },
  });
  assert.equal(masterTarget.isError, undefined);
  assert.equal(resultPayload(masterTarget).bindingMode, 'offline');

  const beginMaster = await masterClient.callTool({
    name: 'begin_edit_session',
    arguments: { clientName: 'Assembler' },
  });
  const masterSessionId = resultPayload(beginMaster).editSessionId as string;
  assert.ok(masterSessionId);

  const selfImportRes = await masterClient.callTool({
    name: 'manage_timelines',
    arguments: {
      editSessionId: masterSessionId,
      action: 'import_from_project',
      sourceProjectId: masterId,
    },
  });
  assert.equal(selfImportRes.isError, true, 'Self-project import should be rejected via MCP');

  const importCh1 = await masterClient.callTool({
    name: 'manage_timelines',
    arguments: {
      editSessionId: masterSessionId,
      action: 'import_from_project',
      sourceProjectId: ch1Id,
      name: '第一章导入',
      insertIntoActive: true,
      track: 'V1',
    },
  });
  assert.equal(importCh1.isError, undefined);
  assert.equal(resultPayload(importCh1).action, 'import_from_project');
  assert.equal(resultPayload(importCh1).addedAssets, 2);

  const importCh2 = await masterClient.callTool({
    name: 'manage_timelines',
    arguments: {
      editSessionId: masterSessionId,
      action: 'import_from_project',
      sourceProjectId: ch2Id,
      name: '第二章导入',
      insertIntoActive: true,
      track: 'V1',
    },
  });
  assert.equal(importCh2.isError, undefined);
  assert.equal(resultPayload(importCh2).reusedAssets, 1, 'Shared BGM asset should be deduplicated');
  assert.equal(
    (resultPayload(importCh2).importedTimelineIds as unknown[]).length,
    2,
    'Chapter 2 + its nested sub-sequence should both be imported',
  );

  // Add an aliased mask + hoisted visual props item on V2 inside the master project for read_timeline verification
  const masterEditRes = await masterClient.callTool({
    name: 'edit_item',
    arguments: {
      editSessionId: masterSessionId,
      adds: [
        {
          type: 'image',
          assetId: 'master-img-1',
          trackId: 'V2',
          fromFrame: 30,
          durationInFrames: 60,
          props: { borderRadius: 12, opacity: 0.85, dropShadow: true },
          mask: { shape: 'ellipse', centerX: 0.5, centerY: 0.5, width: 0.6, height: 0.4, feather: 10 },
        },
      ],
    },
  });
  assert.equal(masterEditRes.isError, undefined, 'Aliased mask + hoisted image props should succeed');

  const reviewMaster = await masterClient.callTool({
    name: 'review_edit_session',
    arguments: { editSessionId: masterSessionId, summary: 'Assemble Chapter 1 & Chapter 2' },
  });
  assert.equal(reviewMaster.isError, undefined);
  assert.equal(resultPayload(reviewMaster).status, 'applied');

  const savedMaster = (await loadOfflineStoredProject(masterId))?.doc;
  assert(savedMaster);
  assert.equal(sequenceGraphError(savedMaster), null, 'Imported sequence graph must be valid & acyclic');
  assert.equal(savedMaster.timelines.length, 4, 'Master + Ch1 + Ch2 + Ch2-Sub');
  assert.equal(
    savedMaster.assets.filter((a) => a.sourceContentHash === 'b'.repeat(64)).length,
    1,
    'Shared BGM asset should exist once in master media pool',
  );
  const masterActive = savedMaster.timelines.find((t) => t.id === 'tl-master')!;
  const seqClips = masterActive.items.filter((i) => i.kind === 'sequence').sort((a, b) => a.startFrame - b.startFrame);
  assert.equal(seqClips.length, 2);
  assert.equal(seqClips[0].startFrame, 0);
  assert.equal(seqClips[0].durationInFrames, 90);
  assert.equal(seqClips[1].startFrame, 90, 'Second chapter should append right after Chapter 1');
  assert.equal(seqClips[1].durationInFrames, 120);

  const v2Hero = masterActive.items.find((i) => i.track === 'track_v2' && i.kind === 'image');
  assert(v2Hero && v2Hero.kind === 'image');
  assert.equal(v2Hero.transform?.borderRadius, 12, 'borderRadius hoisted from props to transform');
  assert.equal(v2Hero.transform?.opacity, 0.85, 'opacity hoisted from props to transform');
  assert.equal(v2Hero.props?.dropShadow, true, 'dropShadow preserved in props');
  assert.equal(v2Hero.mask?.type, 'ellipse');
  assert(Math.abs((v2Hero.mask?.x ?? 0) - 0.2) < 1e-6, 'centerX=0.5 width=0.6 converts to x=0.2');
  assert(Math.abs((v2Hero.mask?.y ?? 0) - 0.3) < 1e-6, 'centerY=0.5 height=0.4 converts to y=0.3');

  // Verify unsupported image prop fails with helpful hint
  const badPropCheck = validateGenericAdd(
    makeDraft(makeMasterDoc()).getState(),
    makeMasterDoc().assets,
    {
      type: 'image',
      assetId: 'master-img-1',
      trackId: 'V2',
      fromFrame: 0,
      durationInFrames: 30,
      props: { unknownMagic: 123 },
    },
  );
  assert.equal('error' in badPropCheck, true);
  if ('error' in badPropCheck) {
    assert.match(badPropCheck.error, /opacity\/borderRadius\/scale/);
  }

  // Delete temporary chapter project cleanly
  const delCh1 = await masterClient.callTool({
    name: 'delete_project',
    arguments: { projectId: ch1Id, expectedName: 'Chapter One' },
  });
  assert.equal(delCh1.isError, undefined);
  assert.equal(resultPayload(delCh1).ok, true);
  assert.equal(resultPayload(delCh1).projectId, ch1Id);

  // ── 2. Enriched read_timeline summary & filters (lockless) ────────────────────────────
  const readSummary = await masterClient.callTool({
    name: 'read_timeline',
    arguments: { summaryOnly: true },
  });
  assert.equal(readSummary.isError, undefined);
  const summaryPayload = resultPayload(readSummary);
  assert.equal(summaryPayload.timelineId, 'tl-master');
  assert.equal(summaryPayload.width, 1920);
  assert.equal(summaryPayload.height, 1080);
  assert.equal(summaryPayload.totalFrames, 210);
  assert.equal(summaryPayload.durationSeconds, 7);
  assert.equal(summaryPayload.totalItemCount, 3);
  assert.equal(summaryPayload.summaryOnly, true);
  assert.equal(summaryPayload.returnedItemCount, 0);
  assert.deepEqual(summaryPayload.items, []);
  const tracks = summaryPayload.tracks as Array<Record<string, unknown>>;
  assert.equal(tracks.find((t) => t.id === 'track_v1')?.clipCount, 2);
  assert.equal(tracks.find((t) => t.id === 'track_v2')?.name, 'Overlay V2');

  const readV2 = await masterClient.callTool({
    name: 'read_timeline',
    arguments: { trackId: 'V2' },
  });
  const v2Payload = resultPayload(readV2);
  assert.equal(v2Payload.filtered, true);
  assert.equal(v2Payload.returnedItemCount, 1);
  const v2Items = v2Payload.items as Array<Record<string, unknown>>;
  assert.equal((v2Items[0].mask as Record<string, unknown>).type, 'ellipse');

  const readWindow = await masterClient.callTool({
    name: 'read_timeline',
    arguments: { fromSeconds: 3.5, toSeconds: 6.5 },
  });
  const winPayload = resultPayload(readWindow);
  assert.equal(winPayload.filtered, true);
  assert.equal(winPayload.returnedItemCount, 1);
  assert.equal((winPayload.items as Array<Record<string, unknown>>)[0].startFrame, 90);

  // ── 3. Forgiving aliases (edit_track) + autoCommit: true (offline & browser) ──────────
  const offlineAutoAdd = await masterClient.callTool({
    name: 'edit_track',
    arguments: {
      action: 'add',
      kind: 'video',
      name: 'V3 Alias Auto',
      autoCommit: true,
    },
  });
  assert.equal(offlineAutoAdd.isError, undefined, 'edit_track(action=add, autoCommit=true) should work in one step');
  const autoAddPayload = resultPayload(offlineAutoAdd);
  assert.equal(autoAddPayload.autoCommitted, true);
  assert.equal(autoAddPayload.status, 'applied');

  const offlineAutoRename = await masterClient.callTool({
    name: 'edit_track',
    arguments: {
      action: 'rename',
      trackId: 'V3',
      name: 'V3 Renamed',
      autoCommit: true,
    },
  });
  assert.equal(offlineAutoRename.isError, undefined);
  assert.equal(resultPayload(offlineAutoRename).status, 'applied');

  const masterSessionsAfterAuto = await masterClient.callTool({
    name: 'list_edit_sessions',
    arguments: {},
  });
  const masterSessionList = resultPayload(masterSessionsAfterAuto) as unknown as Array<Record<string, unknown>>;
  assert.ok(Array.isArray(masterSessionList));
  const activeMasterSessions = masterSessionList
    .filter((s) => s.status === 'drafting' || s.status === 'awaiting_review');
  assert.equal(activeMasterSessions.length, 0, 'autoCommit leaves 0 active sessions');

  const afterTrackDoc = (await loadOfflineStoredProject(masterId))?.doc;
  const masterTracks = Object.values(afterTrackDoc?.timelines.find((t) => t.id === 'tl-master')?.tracks ?? {});
  assert.ok(masterTracks.some((t) => t?.name === 'V3 Renamed'));

  // Also test mask & props forgiveness directly through execOfflineEditItemTool
  const aliasDraft = makeDraft(makeMasterDoc());
  const aliasItemRes = await execOfflineEditItemTool('edit_item', {
    adds: [
      {
        type: 'image',
        assetId: 'master-img-1',
        trackId: 'V2',
        fromFrame: 0,
        durationInFrames: 30,
        props: { opacity: 0.75, borderRadius: 8 },
        mask: { shape: 'rectangle', centerX: 0.5, centerY: 0.5, width: 0.5, height: 0.5 },
      },
    ],
  }, {
    commands: aliasDraft.commands,
    getState: aliasDraft.getState,
    getDoc: aliasDraft.getDoc,
    getCreativeMode: () => null,
    templates: EXPLAINER_TEMPLATES,
    audio: [],
  });
  assert.ok(!('error' in (aliasItemRes as Record<string, unknown>)));

  // Test ExternalBridgeRuntime autoCommit: true gate & success
  let autoApproveFlag = false;
  const bridgeDraft = makeDraft(makeMasterDoc());
  const bridgeCtx: AgentContext = {
    commands: bridgeDraft.commands,
    getState: bridgeDraft.getState,
    getDoc: bridgeDraft.getDoc,
    getCreativeMode: () => null,
    templates: EXPLAINER_TEMPLATES,
    audio: [],
    getProjectId: () => masterId,
    getApprovalMode: () => (autoApproveFlag ? 'auto' : 'confirm'),
  };
  const bridgeRuntime = new ExternalBridgeRuntime(
    masterId,
    'editor-inst-1',
    () => bridgeCtx,
    () => undefined,
    {
      saveProject: async () => ({ saved: true, indexUpdated: true }),
      saveAutomaticVersion: async () => undefined,
      saveExternalProposal: async () => undefined,
    },
    () => autoApproveFlag,
  );
  await assert.rejects(
    () => bridgeRuntime.execute('edit_track', { action: 'add', kind: 'video', name: 'Blocked', autoCommit: true }, bridgeRuntime.binding()),
    /auto-approve/,
  );
  autoApproveFlag = true;
  const bridgeAuto = await bridgeRuntime.execute(
    'edit_track',
    { action: 'add', kind: 'video', name: 'BrowserAutoTrack', autoCommit: true },
    bridgeRuntime.binding(),
  ) as Record<string, unknown>;
  assert.equal(bridgeAuto.autoCommitted, true);
  assert.equal(bridgeAuto.status, 'applied');
  const bridgeSessions = await bridgeRuntime.execute('list_edit_sessions', {}, bridgeRuntime.binding()) as Array<Record<string, unknown>>;
  assert.ok(Array.isArray(bridgeSessions));
  assert.equal(
    bridgeSessions.filter((s) => s.status === 'drafting' || s.status === 'awaiting_review').length,
    0,
  );
  const directCheck = await executeTool('read_timeline', { summaryOnly: true }, bridgeCtx) as Record<string, unknown>;
  assert.ok((directCheck.tracks as Array<Record<string, unknown>>).some((t) => t.name === 'BrowserAutoTrack'));
  await bridgeRuntime.disconnect();

  // ── 4. Offline parity (manage_versions + list_edit_sessions) & lockless readOnly: true ─
  const writerClient = await connect('offline-writer');
  const readerClient = await connect('offline-reader');

  const writerTarget = await writerClient.callTool({
    name: 'target_project',
    arguments: { projectId: sharedReadWriteId },
  });
  assert.equal(writerTarget.isError, undefined);

  const writerBegin = await writerClient.callTool({
    name: 'begin_edit_session',
    arguments: { clientName: 'Offline Writer' },
  });
  const writerSessionId = resultPayload(writerBegin).editSessionId as string;
  assert.ok(writerSessionId);

  // Reader attaches in lockless readOnly=true mode WHILE writer owns the write lock!
  const readerTarget = await readerClient.callTool({
    name: 'target_project',
    arguments: { projectId: sharedReadWriteId, readOnly: true },
  });
  assert.equal(readerTarget.isError, undefined, 'Reader readOnly=true must NOT fail with busy while writer holds lock');
  const readerTargetPayload = resultPayload(readerTarget);
  assert.equal((readerTargetPayload.binding as Record<string, unknown>).readOnly, true);

  const readerTimeline = await readerClient.callTool({
    name: 'read_timeline',
    arguments: { summaryOnly: true },
  });
  assert.equal(readerTimeline.isError, undefined);

  const readerCaptions = await readerClient.callTool({
    name: 'read_captions',
    arguments: {},
  });
  assert.equal(readerCaptions.isError, undefined);

  const readerSessions = await readerClient.callTool({
    name: 'list_edit_sessions',
    arguments: {},
  });
  assert.equal(readerSessions.isError, undefined);

  const readerWriteBlocked = await readerClient.callTool({
    name: 'begin_edit_session',
    arguments: { clientName: 'Blocked Reader' },
  });
  assert.equal(readerWriteBlocked.isError, true, 'readOnly mode must block begin_edit_session');

  const readerAutoBlocked = await readerClient.callTool({
    name: 'edit_track',
    arguments: { action: 'add', kind: 'video', autoCommit: true },
  });
  assert.equal(readerAutoBlocked.isError, true, 'readOnly mode must block mutating autoCommit');

  // Writer verifies offline list_edit_sessions & manage_versions save -> edit -> commit -> restore
  const writerSessions = await writerClient.callTool({
    name: 'list_edit_sessions',
    arguments: {},
  });
  const writerSessionList = resultPayload(writerSessions) as unknown as Array<Record<string, unknown>>;
  assert.equal(writerSessionList.length, 1);

  const addTrackV3 = await writerClient.callTool({
    name: 'edit_track',
    arguments: { editSessionId: writerSessionId, action: 'add', kind: 'video', name: 'BeforeVersionTrack' },
  });
  assert.equal(addTrackV3.isError, undefined);

  const saveVersion = await writerClient.callTool({
    name: 'manage_versions',
    arguments: { editSessionId: writerSessionId, action: 'save', name: 'v-offline-snap' },
  });
  assert.equal(saveVersion.isError, undefined, 'Offline manage_versions(save) should succeed');
  const savedVersionId = ((resultPayload(saveVersion).saved as Record<string, unknown>).id) as string;
  assert.ok(savedVersionId);

  // Subsequent edit in SAME session after manage_versions(save) must continue without revision conflict!
  const renameAfterSave = await writerClient.callTool({
    name: 'edit_track',
    arguments: { editSessionId: writerSessionId, action: 'rename', trackId: 'V3', name: 'AfterSaveTrack' },
  });
  assert.equal(renameAfterSave.isError, undefined, 'Edits after offline manage_versions(save) must rebase cleanly');

  const commitWriter = await writerClient.callTool({
    name: 'review_edit_session',
    arguments: { editSessionId: writerSessionId, summary: 'Before restore check' },
  });
  assert.equal(commitWriter.isError, undefined);

  // Restore saved snapshot in a new session
  const writerBegin2 = await writerClient.callTool({
    name: 'begin_edit_session',
    arguments: { clientName: 'Offline Writer 2' },
  });
  const writerSessionId2 = resultPayload(writerBegin2).editSessionId as string;

  const listVersions = await writerClient.callTool({
    name: 'manage_versions',
    arguments: { editSessionId: writerSessionId2, action: 'list' },
  });
  assert.equal(listVersions.isError, undefined);
  assert.ok((resultPayload(listVersions).versions as Array<Record<string, unknown>>).some((v) => v.id === savedVersionId));

  const restoreRes = await writerClient.callTool({
    name: 'manage_versions',
    arguments: { editSessionId: writerSessionId2, action: 'restore', versionId: savedVersionId, confirm: true },
  });
  assert.equal(restoreRes.isError, undefined, 'Offline manage_versions(restore) should succeed');

  const commitRestore = await writerClient.callTool({
    name: 'review_edit_session',
    arguments: { editSessionId: writerSessionId2, summary: 'Commit restored version' },
  });
  assert.equal(commitRestore.isError, undefined);

  const restoredDoc = (await loadOfflineStoredProject(sharedReadWriteId))?.doc;
  const restoredTracks = Object.values(restoredDoc?.timelines.find((t) => t.id === 'tl-master')?.tracks ?? {});
  assert.ok(
    restoredTracks.some((t) => t?.name === 'BeforeVersionTrack'),
    'Restored snapshot contains BeforeVersionTrack',
  );
  assert.equal(
    restoredTracks.some((t) => t?.name === 'AfterSaveTrack'),
    false,
    'Restored snapshot reverts AfterSaveTrack',
  );

  console.log('mcp-ai-ergonomics.verify: ok');
} finally {
  for (const client of clients) {
    await client.close().catch(() => undefined);
  }
  await resetMcpSessionsForTest();
  resetExternalAgentBrokerForTest();
  server.close();
  if (previousDataDir === undefined) delete process.env.OPENCHATCUT_DATA_DIR;
  else process.env.OPENCHATCUT_DATA_DIR = previousDataDir;
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 10 });
}
