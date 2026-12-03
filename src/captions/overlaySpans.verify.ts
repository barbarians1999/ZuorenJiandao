import assert from 'node:assert/strict';
import type { TimelineState } from '../editor/types.js';
import { newTranscriptGeneration } from '../transcript/identity.js';
import { collectOverlayCaptionTiming } from './overlaySpans.js';
import type { CaptionsData } from './types.js';

function makeWords(phraseIndex: number, startMs: number) {
  return [0, 1, 2, 3, 4].map((offset) => ({
    id: `w_${phraseIndex}_${offset}`,
    text: `词${phraseIndex}_${offset}`,
    start: startMs + offset * 200,
    end: startMs + offset * 200 + 180,
  }));
}

function makeState(captions: CaptionsData, includeAudio = !captions.sourceEntries): TimelineState {
  const words = includeAudio
    ? [...makeWords(0, 0), ...makeWords(1, 2000)]
    : [];
  return {
    fps: 30,
    width: 1920,
    height: 1080,
    selectedId: null,
    trackOrder: ['C1', 'A1'],
    tracks: {
      C1: { kind: 'caption', captions },
      A1: { kind: 'audio' },
    },
    items: words.length > 0
      ? [{
          id: 'audio_1',
          kind: 'audio',
          track: 'A1',
          name: 'Audio',
          startFrame: 0,
          durationInFrames: 120,
          src: '/media/uploads/a.wav',
          ...newTranscriptGeneration(words),
        } satisfies TimelineState['items'][number]]
      : [],
  } as unknown as TimelineState;
}

// 1. Static `plain` single-stream captions with `#ffffff` override must NOT cut per word.
{
  const state = makeState({
    enabled: true,
    template: 'plain',
    pacing: 'phrase',
    sourceItemId: 'audio_1',
    motionPreset: 'none',
    styleOverride: { color: '#ffffff', strokeColor: '#000000', strokeWidth: 10, wordsPerPage: 5 },
    wordOverrides: { 5: { forceBreak: true } },
  });
  const summary = collectOverlayCaptionTiming(state, 0, 120);
  assert.equal(summary.animatedRanges.length, 0, 'static plain captions emit no animated ranges');
  assert.ok(
    summary.cutFrames.length <= 5,
    `static plain captions should only cut on page boundaries, got ${summary.cutFrames.length}: ${JSON.stringify(summary.cutFrames)}`,
  );
  assert.ok(summary.activeRanges.length >= 1);
}

// 2. Multi-lane (`sourceEntries`) `plain` captions with `#ffffff` override (Hengshui 3 shape) must NOT cut per word.
{
  const state = makeState({
    enabled: true,
    template: 'plain',
    pacing: 'phrase',
    sourceMode: 'item',
    motionPreset: 'none',
    sourceEntries: [{ id: 'asr-lane', itemId: 'audio_1' }],
    styleOverride: { color: '#ffffff', strokeColor: '#000000', strokeWidth: 10, wordsPerPage: 5 },
    wordOverrides: { 5: { forceBreak: true } },
  }, true);
  const summary = collectOverlayCaptionTiming(state, 0, 120);
  assert.equal(summary.animatedRanges.length, 0);
  assert.ok(
    summary.cutFrames.length <= 5,
    `multi-lane static plain captions should only cut on page boundaries, got ${summary.cutFrames.length}: ${JSON.stringify(summary.cutFrames)}`,
  );
}

// 3. Karaoke (`story` and `bili`) captions MUST still emit per-word cuts.
for (const template of ['story', 'bili'] as const) {
  const state = makeState({
    enabled: true,
    template,
    pacing: 'phrase',
    sourceItemId: 'audio_1',
    motionPreset: 'none',
    styleOverride: { wordsPerPage: 5 },
    wordOverrides: { 5: { forceBreak: true } },
  });
  const summary = collectOverlayCaptionTiming(state, 0, 120);
  assert.ok(
    summary.cutFrames.length >= 10,
    `${template} karaoke captions must keep per-word cuts, got ${summary.cutFrames.length}`,
  );
}

// 4. Static `plain` with `word-pop` motion still emits `animatedRanges` per word.
{
  const state = makeState({
    enabled: true,
    template: 'plain',
    pacing: 'phrase',
    sourceItemId: 'audio_1',
    motionPreset: 'word-pop',
    styleOverride: { color: '#ffffff', wordsPerPage: 5 },
    wordOverrides: { 5: { forceBreak: true } },
  });
  const summary = collectOverlayCaptionTiming(state, 0, 120);
  assert.ok(summary.animatedRanges.length >= 2, 'word-pop keeps per-word enter animation windows');
}

console.log('overlaySpans.verify: static caption plate deduplication & karaoke cuts verified');
