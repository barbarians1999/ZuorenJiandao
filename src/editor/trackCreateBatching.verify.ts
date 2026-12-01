// A command that has to CREATE a track must commit the track and the clip in
// one step. They used to be two dispatches, so the first undo removed the clip
// and left an empty track behind — the user had to press undo twice.
// npx tsx src/editor/trackCreateBatching.verify.ts
import assert from 'node:assert/strict';
import { buildCommands } from './storeCommandBuilder';
import { projectReduce } from './reduce';
import type { AnyAction, ProjectDispatch } from './reduce';
import { isHistoryControlAction } from './reduce';
import type { MediaAsset, ProjectDoc } from './types';
import {
  canTrackAcceptItemKind,
  defaultImportTrackId,
  defaultTrackId,
  isDedicatedEffectItemKind,
  isEligibleDefaultImportTrack,
} from './types';
import { planClipPasteResult } from './clipPaste';
import { moveSelectionToNewTrack } from '../components/timeline/newTrackMove';
import { readFileSync } from 'node:fs';
import { BACKGROUND_MUSIC_INITIAL_VOLUME } from '../media/placementPurpose';
import { cancelTranscription } from '../transcript/transcribe-jobs';

const isProjectAction = (action: Parameters<ProjectDispatch>[0]): action is AnyAction => (
  !isHistoryControlAction(action)
);

function harness(doc: ProjectDoc) {
  const dispatched: AnyAction[] = [];
  let current = doc;
  const dispatch: ProjectDispatch = (action) => {
    // These commands never emit history-control actions; record project ones.
    if (!isProjectAction(action)) return;
    dispatched.push(action);
    current = projectReduce(current, action);
  };
  const commands = buildCommands(dispatch, () => current);
  return { commands, dispatched, doc: () => current };
}

const videoOnlyDoc = (): ProjectDoc => ({
  version: 3,
  assets: [],
  mediaFolders: [],
  timelines: [{
    id: 'tl1', name: '序列 1', fps: 30, width: 1920, height: 1080,
    selectedId: null, items: [],
    trackOrder: ['track_v1'],
    tracks: { track_v1: { kind: 'video' } },
  }],
  activeTimelineId: 'tl1',
} as unknown as ProjectDoc);

const audioAsset: MediaAsset = {
  id: 'asset-audio', name: 'bgm', kind: 'audio', src: '/media/uploads/bgm.mp3',
  durationInFrames: 300,
} as MediaAsset;

// ── 需要新建音轨:一次 dispatch(batch),撤销一次即干净 ──────────────────────
{
  const { commands, dispatched, doc } = harness(videoOnlyDoc());
  commands.addMediaItem(audioAsset, {});
  assert.equal(dispatched.length, 1,
    'creating a track and adding the clip must be ONE dispatch, not two');
  assert.equal(dispatched[0]!.type, 'batch', 'they are committed as a batch');
  const actions = (dispatched[0] as Extract<AnyAction, { type: 'batch' }>).actions;
  assert.ok(actions.some((a) => a.type === 'track.create'), 'the batch creates the track');
  assert.ok(actions.some((a) => a.type === 'add'), 'the batch adds the clip');
  const timeline = doc().timelines[0]!;
  assert.equal(timeline.items.length, 1, 'the clip landed');
  assert.equal(timeline.items[0]?.volume, 1, 'generic audio keeps the existing full-volume default');
  assert.equal(Object.values(timeline.tracks ?? {}).some((t) => t?.kind === 'audio'), true,
    'the audio track was created');
}

// ── 背景音乐意图:只覆盖该次放置的初始音量 ────────────────────────────────
{
  const { commands, doc } = harness(videoOnlyDoc());
  commands.addMediaItem(audioAsset, { volume: BACKGROUND_MUSIC_INITIAL_VOLUME });
  assert.equal(doc().timelines[0]!.items[0]?.volume, BACKGROUND_MUSIC_INITIAL_VOLUME);
}

// ── 目标轨已存在:仍是单条 add,不产生多余 batch ─────────────────────────────
{
  const withAudio = videoOnlyDoc();
  const timeline = withAudio.timelines[0]! as unknown as {
    trackOrder: string[]; tracks: Record<string, { kind: string }>;
  };
  timeline.trackOrder = ['track_v1', 'track_a1'];
  timeline.tracks = { track_v1: { kind: 'video' }, track_a1: { kind: 'audio' } };

  const { commands, dispatched } = harness(withAudio);
  commands.addMediaItem(audioAsset, {});
  assert.equal(dispatched.length, 1, 'still one dispatch');
  assert.equal(dispatched[0]!.type, 'add',
    'no track needed → a plain add, unchanged from before');
}

// ── 纯色片段:无特效轨时自动创建特效轨，已有特效轨时复用 ────────────────────
{
  const { commands, dispatched, doc } = harness(videoOnlyDoc());
  commands.addSolidItem({ startFrame: 0, durationInFrames: 30 });
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0]!.type, 'batch', 'missing effect track creates track and adds solid in one batch');
  const actions = (dispatched[0] as Extract<AnyAction, { type: 'batch' }>).actions;
  assert.ok(actions.some((a) => a.type === 'track.create' && a.track.visualRole === 'effect'));
  const timeline = doc().timelines[0]!;
  assert.equal(timeline.tracks?.[timeline.items[0]!.track]?.visualRole, 'effect');

  commands.addSolidItem({ startFrame: 60, durationInFrames: 30 });
  assert.equal(dispatched.length, 2);
  assert.equal(dispatched[1]!.type, 'add', 'existing non-overlapping effect track → plain add');

  // Dedicated effect items cannot land on plain video tracks even if explicitly passed.
  assert.equal(canTrackAcceptItemKind(timeline, 'solid', 'track_v1'), false);
  assert.equal(canTrackAcceptItemKind(timeline, 'mosaic', 'track_v1'), false);
  assert.equal(canTrackAcceptItemKind(timeline, 'motion-graphic', 'track_v1'), false);
  assert.equal(isDedicatedEffectItemKind('gif'), false);
  commands.addMotionGraphic({
    id: 'mg-1', name: 'mg-1', category: 'test', code: 'return null;', props: {}, fps: 30, propSchema: [], thumb: null,
    width: 1920, height: 1080, durationInFrames: 30,
  }, { startFrame: 120, track: 'track_v1' });
  const afterMg = doc().timelines[0]!;
  const mgItem = afterMg.items.find((item) => item.kind === 'motion-graphic')!;
  assert.notEqual(mgItem.track, 'track_v1', 'motion-graphic never lands on plain video track');
  assert.equal(afterMg.tracks?.[mgItem.track]?.visualRole, 'effect');

  // Dragging/pasting effect items preserves visualRole='effect'.
  const movedToNew = moveSelectionToNewTrack(afterMg, [mgItem.id], 0, 'new_effect_track', 'top');
  assert.equal(movedToNew.tracks?.new_effect_track?.visualRole, 'effect');
  const pasted = planClipPasteResult(videoOnlyDoc().timelines[0]!, [mgItem], undefined, 0, (p) => `${p}_p`);
  const pastedMg = pasted.state.items.find((item) => item.kind === 'motion-graphic')!;
  assert.equal(pasted.state.tracks?.[pastedMg.track]?.visualRole, 'effect');

  const dropSource = readFileSync(new URL('../components/timeline/libraryDropActions.ts', import.meta.url), 'utf8');
  assert.match(dropSource, /isEffectTrack\(state, trackId\) && !state\.tracks\?\.\[trackId\]\?\.locked \? trackId : undefined/);
}

// ── 默认导入轨道选择、锁定回退、删除清理与取消转写 ─────────────────────────
{
  const customDoc = {
    version: 3,
    assets: [],
    mediaFolders: [],
    activeTimelineId: 'tl1',
    timelines: [{
      id: 'tl1',
      name: '主时间线',
      order: 0,
      fps: 30,
      width: 1920,
      height: 1080,
      selectedId: null,
      items: [],
      trackOrder: ['T1', 'E1', 'V2', 'V1', 'A1', 'A2', 'C1'],
      tracks: {
        T1: { kind: 'video', visualRole: 'text' },
        E1: { kind: 'video', visualRole: 'effect' },
        V2: { kind: 'video' },
        V1: { kind: 'video' },
        A1: { kind: 'audio' },
        A2: { kind: 'audio' },
        C1: { kind: 'caption', captions: null },
      },
      interaction: {
        mainTrackId: 'V1',
        defaultImportTracks: { video: 'V2', audio: 'A2' },
      },
    }],
  } as unknown as ProjectDoc;

  const { commands, doc } = harness(customDoc);
  const state = doc().timelines[0]!;
  assert.equal(isEligibleDefaultImportTrack(state, 'V2', 'video'), true);
  assert.equal(isEligibleDefaultImportTrack(state, 'T1', 'video'), false);
  assert.equal(isEligibleDefaultImportTrack(state, 'E1', 'video'), false);
  assert.equal(defaultTrackId(state, 'video'), 'V1');
  assert.equal(defaultImportTrackId(state, 'video'), 'V2');
  assert.equal(defaultImportTrackId(state, 'audio'), 'A2');

  const videoAsset: MediaAsset = {
    id: 'asset-v', name: 'clip.mp4', kind: 'video', src: '/media/uploads/clip.mp4', durationInFrames: 90,
  } as MediaAsset;
  const vId = commands.addMediaItem(videoAsset, {});
  const aId = commands.addMediaItem(audioAsset, {});
  const afterAdd = doc().timelines[0]!;
  assert.equal(afterAdd.items.find((item) => item.id === vId)?.track, 'V2');
  assert.equal(afterAdd.items.find((item) => item.id === aId)?.track, 'A2');

  commands.toggleTrackFlag('V2', 'locked');
  assert.equal(defaultImportTrackId(doc().timelines[0]!, 'video'), 'V1');
  commands.toggleTrackFlag('V2', 'locked');

  commands.removeItem(aId);
  commands.deleteTracks(['A2']);
  assert.equal(doc().timelines[0]!.interaction?.defaultImportTracks?.audio, undefined);
  assert.equal(defaultImportTrackId(doc().timelines[0]!, 'audio'), 'A1');
  assert.equal(cancelTranscription('missing-project', 'missing-asset'), false);
}

console.log('trackCreateBatching.verify: ok');
