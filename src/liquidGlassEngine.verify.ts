// Checks optical math and selector safety for src/liquidGlassEngine.ts.
// `npx.cmd tsx src/liquidGlassEngine.verify.ts`
import assert from 'node:assert/strict';
import {
  ALONG_RIM_PILL_SELECTOR,
  bezelStrength,
  buildAlongRimData,
  buildBezelDisplacementData,
  buildDiagonalRimData,
  INTERACTIVE_PILL_SELECTOR,
  REFRACTIVE_CLEAR_SELECTOR,
  REFRACTIVE_REGULAR_SELECTOR,
  REFRACTIVE_SURFACE_SELECTOR,
  roundedRectSdf,
} from './liquidGlassEngine';

// ── 1. Rounded rectangle SDF invariants ──
assert.ok(roundedRectSdf(0, 0, 60, 30, 14) < 0, 'center of rounded rect is negative');
assert.equal(roundedRectSdf(60, 0, 60, 30, 14), 0, 'right edge midpoint is 0');
assert.equal(roundedRectSdf(0, -30, 60, 30, 14), 0, 'top edge midpoint is 0');
assert.ok(roundedRectSdf(60, 30, 60, 30, 14) > 0, 'outside rounded corner is positive');

// ── 2. Snell bezel strength curve ──
assert.ok(bezelStrength(0) > 0.95 && bezelStrength(0) <= 1, 'outer bezel edge starts near peak refraction');
assert.equal(bezelStrength(1), 0, 'inner bezel boundary settles cleanly to 0');
let prev = bezelStrength(0.05);
for (let i = 1; i <= 10; i++) {
  const cur = bezelStrength(i / 10);
  assert.ok(cur <= prev + 1e-6, `bezelStrength(${i / 10}) should not increase`);
  prev = cur;
}

// ── 3. Bezel displacement map: neutral center + inward edge pull ──
const disp = buildBezelDisplacementData(120, 60, 16);
assert.equal(disp.columns, 120);
assert.equal(disp.rows, 60);
assert.ok(disp.maxDisplacementPx > 0 && disp.maxDisplacementPx <= 14, 'reasonable displacement scale');

const pixelAt = (
  map: { columns: number; rows: number; data: Uint8ClampedArray },
  col: number,
  row: number,
): [number, number, number, number] => {
  const idx = (row * map.columns + col) * 4;
  return [map.data[idx]!, map.data[idx + 1]!, map.data[idx + 2]!, map.data[idx + 3]!];
};

assert.deepEqual(pixelAt(disp, 60, 30), [128, 128, 128, 255], 'flat interior is strictly neutral grey');
const [leftR, leftG] = pixelAt(disp, 2, 30);
const [rightR, rightG] = pixelAt(disp, 117, 30);
const [topR, topG] = pixelAt(disp, 60, 2);
const [botR, botG] = pixelAt(disp, 60, 57);
assert.ok(leftR > 128 && Math.abs(leftG - 128) <= 2, `left bezel pulls right/inward (R=${leftR}, G=${leftG})`);
assert.ok(rightR < 128 && Math.abs(rightG - 128) <= 2, `right bezel pulls left/inward (R=${rightR}, G=${rightG})`);
assert.ok(topG > 128 && Math.abs(topR - 128) <= 2, `top bezel pulls down/inward (R=${topR}, G=${topG})`);
assert.ok(botG < 128 && Math.abs(botR - 128) <= 2, `bottom bezel pulls up/inward (R=${botR}, G=${botG})`);

// Large modal surfaces downsample automatically to stay fast
const largeDisp = buildBezelDisplacementData(800, 600, 18);
assert.equal(largeDisp.columns, 400);
assert.equal(largeDisp.rows, 300);

// ── 4. Diagonal specular rim map ──
const diag = buildDiagonalRimData(120, 60, 16, 0.34, [0, 0, 0, 0.09], 1);
assert.equal(pixelAt(diag, 60, 30)[3], 0, 'interior pixel outside rim band is transparent');
const topLeftCornerAlpha = pixelAt(diag, 5, 5)[3];
const bottomRightCornerAlpha = pixelAt(diag, 114, 54)[3];
const topRightCornerAlpha = pixelAt(diag, 114, 5)[3];
assert.ok(
  topLeftCornerAlpha > topRightCornerAlpha && bottomRightCornerAlpha > topRightCornerAlpha,
  `diagonal corners brighter than cross corner (TL=${topLeftCornerAlpha}, BR=${bottomRightCornerAlpha}, TR=${topRightCornerAlpha})`,
);

// ── 5. Along-edge pill rim map ──
const along = buildAlongRimData(120, 36, 18, 0.42, 1);
assert.ok(pixelAt(along, 60, 0)[3] > 0, 'top edge of pill is lit');
assert.ok(pixelAt(along, 60, 35)[3] > 0, 'bottom edge of pill is lit');
assert.equal(pixelAt(along, 0, 18)[3], 0, 'vertical side midpoint of pill is unlit');

// ── 6. Stacking-context & forbidden-selector invariants ──
for (const forbidden of [
  '.cc-timeline-tool-group',
  '.cc-right-panel-shell',
  '.cc-topbar',
  '.cc-dashboard-titlebar',
  '.cc-timeline-clip',
  '.cc-storage-migration-banner',
]) {
  assert.ok(
    !REFRACTIVE_SURFACE_SELECTOR.includes(forbidden),
    `REFRACTIVE_SURFACE_SELECTOR must not include ${forbidden}`,
  );
  assert.ok(
    !REFRACTIVE_REGULAR_SELECTOR.includes(forbidden) && !REFRACTIVE_CLEAR_SELECTOR.includes(forbidden),
    `refractive selectors must not include ${forbidden}`,
  );
}
assert.ok(INTERACTIVE_PILL_SELECTOR.includes('.cc-skin-picker-trigger'));
assert.ok(ALONG_RIM_PILL_SELECTOR.includes('.cc-topbar-export'));

process.stdout.write('liquidGlassEngine.verify: ok\n');
