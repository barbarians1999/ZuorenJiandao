import assert from 'node:assert/strict';
import {
  buildTextStrokeFilterModel,
  composeTextFilterCss,
  cssTextShadowToDropShadows,
  sanitizeSvgId,
  splitCssShadowLayers,
} from './textStroke';

assert.equal(buildTextStrokeFilterModel(null), null);
assert.equal(buildTextStrokeFilterModel(undefined), null);
assert.equal(buildTextStrokeFilterModel({ widthPx: 0, color: '#000' }), null);
assert.equal(buildTextStrokeFilterModel({ widthPx: -3, color: '#000' }), null);
assert.equal(buildTextStrokeFilterModel({ widthPx: Number.NaN, color: '#000' }), null);
assert.equal(buildTextStrokeFilterModel({ widthPx: 4, color: '#000', opacity: 0 }), null);
assert.equal(buildTextStrokeFilterModel({ widthPx: 4, color: '#000', opacity: -0.2 }), null);

const thin = buildTextStrokeFilterModel({ widthPx: 1.5, color: '#112233', opacity: 0.5 });
assert.ok(thin);
assert.equal(thin.outerWidthPx, 1.5);
assert.equal(thin.color, '#112233');
assert.equal(thin.opacity, 0.5);
assert.equal(thin.coreDilatePx, 0);
assert.equal(thin.stage1Offsets.length, 8);
assert.equal(thin.stage2Offsets.length, 16);

const thick = buildTextStrokeFilterModel({ widthPx: 5.25, color: 'rgba(0,0,0,0.9)', opacity: 1.5 });
assert.ok(thick);
assert.equal(thick.outerWidthPx, 5.25);
assert.equal(thick.opacity, 1);
assert.ok(thick.coreDilatePx > 0);
assert.equal(thick.stage1Offsets.length, 8);
assert.equal(thick.stage2Offsets.length, 16);
// Cardinal axis offsets should sum to outerWidthPx within rounding tolerance
const maxDx = Math.max(...thick.stage1Offsets.map((o) => o.dx)) + Math.max(...thick.stage2Offsets.map((o) => o.dx));
assert.ok(Math.abs(maxDx - 5.25) < 0.01, `expected cardinal sum ~5.25, got ${maxDx}`);

assert.equal(sanitizeSvgId('cc:r1/2'), 'cc_r1_2');
assert.deepEqual(splitCssShadowLayers('none'), []);
assert.deepEqual(
  splitCssShadowLayers('1px 2px 3px rgba(0, 0, 0, 0.5), 0 0 12px #000a'),
  ['1px 2px 3px rgba(0, 0, 0, 0.5)', '0 0 12px #000a'],
);
assert.deepEqual(
  cssTextShadowToDropShadows('inset 0 2px 4px rgba(0,0,0,0.4), 0 4px 10px #000'),
  ['drop-shadow(0 2px 4px rgba(0,0,0,0.4))', 'drop-shadow(0 4px 10px #000)'],
);
assert.equal(composeTextFilterCss(null, '0 2px 4px #000'), undefined);
assert.equal(composeTextFilterCss('stroke-1', 'none'), 'url(#stroke-1)');
assert.equal(
  composeTextFilterCss('stroke-1', '0 3px 8px rgba(0,0,0,0.6), 0 0 4px #000'),
  'url(#stroke-1) drop-shadow(0 3px 8px rgba(0,0,0,0.6)) drop-shadow(0 0 4px #000)',
);

console.log('textStroke.verify: filter model, shadow conversion, and clamping checks passed');
