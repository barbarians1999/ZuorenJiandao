import assert from 'node:assert/strict';
import type { DesktopFontFace } from '../../shared/desktop-fonts.ts';
import type { MediaAsset, ProjectDoc, TimelineState } from '../../src/editor/types.ts';
import { docFromTimeline } from '../../src/persist/projectStore.ts';
import { resolveExportLocalFonts } from './export-local-fonts.ts';

const serifFace: DesktopFontFace = {
  faceId: 'win-source-han-serif-bold',
  family: 'Source Han Serif SC',
  fullName: 'Source Han Serif SC Bold',
  postscriptName: 'SourceHanSerifSC-Bold',
  subfamily: 'Bold',
  weight: 700,
  style: 'normal',
  faceIndex: 0,
  source: 'system',
  filename: 'SourceHanSerifSC-Bold.otf',
  aliases: ['思源宋体', 'Noto Serif SC'],
};

const serifAsset: MediaAsset = {
  id: 'font_serif_local_bold',
  kind: 'file',
  name: 'Source Han Serif SC Bold',
  sourceFilename: 'SourceHanSerifSC-Bold.otf',
  src: '/media/uploads/font-serif-local-bold.otf',
  durationInFrames: 0,
  sourceContentHash: 'serif-local-bold',
  props: {
    resourceType: 'font',
    font: {
      family: 'Source Han Serif SC',
      fullName: 'Source Han Serif SC Bold',
      postscriptName: 'SourceHanSerifSC-Bold',
      subfamily: 'Bold',
      weight: 700,
      style: 'normal',
      faceIndex: 0,
      source: 'system',
      format: 'opentype',
      aliases: ['思源宋体', 'Noto Serif SC'],
    },
  },
};

function createFakeLibrary(faces: DesktopFontFace[], imported: MediaAsset[] = []) {
  let materializedCount = 0;
  return {
    getMaterializedCount: () => materializedCount,
    lib: {
      inspect: async () => [],
      listSystemFonts: async () => ({ faces, unreadableFiles: 0 }),
      listImportedFonts: async () => imported,
      previewFont: async () => { throw new Error('unused'); },
      materializeFont: async () => {
        materializedCount += 1;
        return serifAsset;
      },
      importFontFiles: async () => { throw new Error('unused'); },
    },
  };
}

const initialState: TimelineState = {
  fps: 30,
  width: 1920,
  height: 1080,
  selectedId: null,
  assets: [],
  items: [
    {
      id: 'chapter_title_1',
      kind: 'text',
      name: '章节标题_1',
      track: '文字1',
      startFrame: 0,
      durationInFrames: 30,
      props: {
        text: '第一章\n贫富分化的萌芽',
        fontFamily: 'Noto Serif SC',
        fontWeight: 700,
      },
    },
    {
      id: 'mg_1',
      kind: 'motion-graphic',
      name: '科普卡片',
      track: '特效1',
      startFrame: 0,
      durationInFrames: 30,
      props: {
        fontFamily: '思源宋体',
        fontWeight: 700,
      },
    },
    {
      id: 'bundled_sans',
      kind: 'text',
      name: '内置黑体',
      track: '文字1',
      startFrame: 30,
      durationInFrames: 30,
      props: {
        text: '本地黑体',
        fontFamily: 'Noto Sans SC',
        fontWeight: 400,
      },
    },
  ],
};

// 1. Upgrades Google-catalog fonts to locally installed system fonts without mutating input doc
{
  const doc: ProjectDoc = docFromTimeline(initialState);
  const fake = createFakeLibrary([serifFace]);
  const resolved = await resolveExportLocalFonts(doc, {
    fontLibrary: fake.lib,
    enableSystemFonts: true,
  });

  assert.notStrictEqual(resolved, doc);
  assert.strictEqual(doc.assets.length, 0, 'input doc must remain immutable');
  assert.strictEqual(doc.timelines[0]?.items[0]?.props?.fontAssetId, undefined);

  assert.strictEqual(resolved.timelines[0]?.items[0]?.props?.fontAssetId, serifAsset.id);
  assert.strictEqual(resolved.timelines[0]?.items[0]?.props?.fontFamily, 'Source Han Serif SC');
  assert.strictEqual(resolved.timelines[0]?.items[1]?.props?.fontAssetId, serifAsset.id);
  assert.strictEqual(resolved.timelines[0]?.items[2]?.props?.fontAssetId, undefined, 'bundled Noto Sans SC stays bundled');
  assert.strictEqual(resolved.assets.length, 1);
  assert.strictEqual(resolved.assets[0]?.id, serifAsset.id);
  assert.strictEqual(fake.getMaterializedCount(), 1, 'canonicalized alias shares one materialization call');
}

// 2. Leaves snapshot untouched when no local font matches
{
  const doc: ProjectDoc = docFromTimeline(initialState);
  const fake = createFakeLibrary([]);
  const resolved = await resolveExportLocalFonts(doc, {
    fontLibrary: fake.lib,
    enableSystemFonts: true,
  });
  assert.strictEqual(resolved, doc);
}

console.log('export-local-fonts.verify: ok');
