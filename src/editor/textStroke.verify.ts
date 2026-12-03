import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildTextStrokeFilterModel,
  composeTextFilterCss,
  cssTextShadowToDropShadows,
  sanitizeSvgId,
  splitCssShadowLayers,
} from './textStroke';
import { prepareTemplate, probeTemplateSignatureAtFrame } from '../template-host';

assert.equal(buildTextStrokeFilterModel(null), null);
assert.equal(buildTextStrokeFilterModel(undefined), null);
assert.equal(buildTextStrokeFilterModel({ widthPx: 0, color: '#000' }), null);
assert.equal(buildTextStrokeFilterModel({ widthPx: -3, color: '#000' }), null);
assert.equal(buildTextStrokeFilterModel({ widthPx: Number.NaN, color: '#000' }), null);
assert.equal(buildTextStrokeFilterModel({ widthPx: 4, color: '#000', opacity: 0 }), null);
assert.equal(buildTextStrokeFilterModel({ widthPx: 4, color: '#000', opacity: -0.2 }), null);

const widthsToCheck = [0.6, 1.5, 2.0, 5.25, 10, 20, 30];
for (const widthPx of widthsToCheck) {
  const model = buildTextStrokeFilterModel({ widthPx, color: '#112233', opacity: 0.75 });
  assert.ok(model, `expected model for widthPx=${widthPx}`);
  assert.equal(model.outerWidthPx, widthPx);
  assert.equal(model.color, '#112233');
  assert.equal(model.opacity, 0.75);
  assert.equal(model.hollow, false);
  assert.ok(model.stages.length >= 1);

  // preGate suppresses faint <= 0.08 subpixel fringe
  assert.ok(model.preGate, 'high quality stroke includes preGate');
  assert.ok(model.preGate.slope * 0.08 + model.preGate.intercept <= 0, 'preGate suppresses faint subpixel fringe');

  // AA transfer preserves exact 0.5 contour center
  assert.ok(model.aa, 'high quality stroke includes Gaussian AA');
  assert.ok(
    Math.abs(model.aa.slope * 0.5 + model.aa.intercept - 0.5) < 1e-6,
    'AA linear transfer preserves exact 0.5 contour center',
  );

  let radiusSum = 0;
  let prevAcc = 0;
  for (let i = 0; i < model.stages.length; i += 1) {
    const stage = model.stages[i]!;
    assert.ok(stage.radiusPx > 0);
    assert.ok(stage.offsets.length >= 8);
    if (i > 0) {
      // Strictly below 2x accumulated radius so shifted disks overlap with zero interior holes
      assert.ok(
        stage.radiusPx <= 1.6 * prevAcc + 0.01,
        `hole-free growth invariant failed at widthPx=${widthPx}, stage=${i}: ${stage.radiusPx} > 1.6 * ${prevAcc}`,
      );
    }
    for (const offset of stage.offsets) {
      const dist = Math.hypot(offset.dx, offset.dy);
      assert.ok(
        Math.abs(dist - stage.radiusPx) < 0.01,
        `expected pure L2 circular offset radius ${stage.radiusPx}, got ${dist}`,
      );
    }
    radiusSum += stage.radiusPx;
    prevAcc += stage.radiusPx;
  }
  assert.ok(
    Math.abs(radiusSum - widthPx) < 0.01,
    `expected sum of stage radii ~${widthPx}, got ${radiusSum}`,
  );
}

const thin = buildTextStrokeFilterModel({ widthPx: 2, color: '#112233', opacity: 0.5 });
const thick = buildTextStrokeFilterModel({ widthPx: 20, color: 'rgba(0,0,0,0.9)', opacity: 1.5 });
assert.ok(thin && thick);
assert.equal(thick.opacity, 1);
const parsePct = (s: string) => Number.parseFloat(s);
assert.ok(parsePct(thick.region.width) > parsePct(thin.region.width), 'thick stroke expands filter region');

const hollowModel = buildTextStrokeFilterModel({ widthPx: 4, color: '#ff0000', hollow: true });
assert.ok(hollowModel);
assert.equal(hollowModel.hollow, true);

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

async function verifyTemplatesMigrated() {
  const shortsRaw = readFileSync(resolve('assets/templates/social-shorts-templates.json'), 'utf8');
  const mainRaw = readFileSync(resolve('assets/templates/openchatcut-templates.json'), 'utf8');
  assert.ok(!/WebkitTextStroke|webkit-text-stroke/i.test(shortsRaw), 'social-shorts-templates.json has no legacy WebkitTextStroke');
  assert.ok(!/WebkitTextStroke|webkit-text-stroke/i.test(mainRaw), 'openchatcut-templates.json has no legacy WebkitTextStroke');

  const shorts = JSON.parse(shortsRaw) as Array<{ name: string; code: string; props: Record<string, unknown>; width: number; height: number }>;
  const main = JSON.parse(mainRaw) as Array<{ name: string; code: string; props: Record<string, unknown>; width: number; height: number }>;
  const targets = [
    shorts.find((t) => t.code.includes('ShortsKeywordPop')),
    main.find((t) => t.code.includes('VibeEffectsOpener')),
    main.find((t) => t.code.includes('FloatingQuestions')),
    main.find((t) => t.code.includes('RetroDecodeStyleCard')),
  ];
  for (const tpl of targets) {
    assert.ok(tpl, 'expected migrated template to exist');
    await prepareTemplate(tpl.code);
    const sig = probeTemplateSignatureAtFrame(
      tpl.code,
      { props: tpl.props ?? {}, width: tpl.width || 1920, height: tpl.height || 1080, durationInFrames: 90 },
      15,
      30,
    );
    assert.ok(typeof sig === 'string' && sig.length > 0, `template "${tpl.name}" compiled and probed cleanly`);
  }
}

for (const widthPx of widthsToCheck) {
  const highModel = buildTextStrokeFilterModel({ widthPx, color: '#112233', opacity: 0.75 });
  const previewModel = buildTextStrokeFilterModel({ widthPx, color: '#112233', opacity: 0.75, quality: 'preview' });
  assert.ok(highModel && previewModel, `expected preview model for widthPx=${widthPx}`);
  assert.equal(previewModel.quality, 'preview');
  assert.equal(previewModel.preGate, null, 'preview tier skips preGate transfer');
  assert.equal(previewModel.aa, null, 'preview tier skips Gaussian AA pass');

  const highOffsets = highModel.stages.reduce((sum, s) => sum + s.offsets.length, 0);
  const previewOffsets = previewModel.stages.reduce((sum, s) => sum + s.offsets.length, 0);
  assert.ok(previewOffsets <= highOffsets, `preview offset count (${previewOffsets}) <= high (${highOffsets})`);

  let previewRadiusSum = previewModel.stages.reduce((sum, s) => sum + s.radiusPx, 0);
  assert.ok(
    Math.abs(previewRadiusSum - widthPx) < 0.01,
    `expected preview stage radii sum ~${widthPx}, got ${previewRadiusSum}`,
  );
  if (previewModel.coreDilatePx > 0) {
    assert.ok(
      previewModel.coreDilatePx < previewModel.stages[0]!.radiusPx,
      'preview coreDilatePx stays strictly inscribed inside stage 0 radius',
    );
  }
}

await verifyTemplatesMigrated();

console.log('textStroke.verify: circular dilation, preview tier, hole-free invariants, hollow mode, and migrated templates passed');
