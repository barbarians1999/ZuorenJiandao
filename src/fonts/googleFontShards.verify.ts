import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { expandCatalogFontQueries } from './googleFontCatalog';
import {
  collectCodePoints,
  parseUnicodeRange,
  pickClosestWeights,
  selectGoogleFontShards,
  unicodeRangeMatchesChars,
  type GoogleFontInfo,
} from './googleFontShards';

// 1. parseUnicodeRange & unicodeRangeMatchesChars
assert.deepEqual(parseUnicodeRange('U+0020-00FF, U+4E??, U+3002'), [
  [0x0020, 0x00ff],
  [0x4e00, 0x4eff],
  [0x3002, 0x3002],
]);

const testChars = new Set<number>();
collectCodePoints('第一章 贫富分化的萌芽', testChars);
assert.ok(unicodeRangeMatchesChars('U+7B2C', testChars)); // 第
assert.ok(!unicodeRangeMatchesChars('U+9FA0-9FFF', testChars));

// 2. pickClosestWeights snaps onto available weights without duplicating
assert.deepEqual(pickClosestWeights(['400', '700', '900'], [700]), ['700']);
assert.deepEqual(pickClosestWeights(['400', '700', '900'], [600]), ['700']);
assert.deepEqual(pickClosestWeights(['400', '700', '900'], []), ['400']);

// 3. CJK shard subsetting shrinks Noto Serif SC dramatically for chapter titles
const allInfo = JSON.parse(
  readFileSync(new URL('../../assets/fonts/google-font-info.json', import.meta.url), 'utf8'),
) as Record<string, GoogleFontInfo>;
const serifInfo = allInfo['Noto Serif SC'];
assert.ok(serifInfo, 'Noto Serif SC metadata present');

const titleChars = new Set<number>();
collectCodePoints('第一章\n贫富分化的萌芽第二章\n路线斗争与集体化的全线推进第三章\n集体农庄怎样改变了农民和国家结语', titleChars);

const filteredShards = selectGoogleFontShards(serifInfo, {
  weights: [700],
  usedChars: titleChars,
});
assert.ok(filteredShards.length >= 2 && filteredShards.length <= 40,
  `expected focused shard selection, got ${filteredShards.length}`);
assert.ok(filteredShards.every((s) => s.weight === '700'), 'only requested weight 700 selected');
assert.ok(filteredShards.some((s) => s.subset === 'latin'), 'latin shard always kept');

const expectedFullSingleWeight = Object.keys(serifInfo.fonts.normal?.['700'] ?? {}).filter(
  (k) => k === 'latin' || /^\[\d+\]$/.test(k),
).length;
const fullSingleWeight = selectGoogleFontShards(serifInfo, { weights: [700] });
assert.equal(fullSingleWeight.length, expectedFullSingleWeight, 'fallback without usedChars keeps latin + all CJK chunks for weight 700');

// 4. expandCatalogFontQueries connects Noto Serif SC with Windows Source Han Serif SC aliases
const serifQueries = expandCatalogFontQueries('Noto Serif SC');
assert.ok(serifQueries.includes('Source Han Serif SC'));
assert.ok(serifQueries.includes('思源宋体'));

console.log('googleFontShards.verify: ok');
