// Checks the pure parts of the liquid-glass motion layer (springs and selectors).
// `npx.cmd tsx src/glass/glass.verify.ts`
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GLASS_CONTROL_SELECTOR, GLASS_RANGE_SELECTOR, GLASS_SWITCH_SELECTOR, GLASS_TABS_SELECTOR, switchTrackColor } from './glassControls';
import { clamp, lerp, springEasing, stepSpring, type Spring } from './springs';

// A critically damped spring settles exactly on target and never overshoots.
{
  const s: Spring = { x: 0, v: 0 };
  let peak = 0;
  let steps = 0;
  while (stepSpring(s, 1, 30, 1, 1 / 60) && steps++ < 600) peak = Math.max(peak, s.x);
  assert.equal(s.x, 1);
  assert.ok(peak <= 1 + 1e-6, 'critically damped spring must not overshoot');
  assert.ok(steps < 120, 'glide spring settles within two seconds');
}

// An under-damped spring overshoots (the liquid bounce) and then settles.
{
  const s: Spring = { x: 0, v: 0 };
  let peak = 0;
  let steps = 0;
  while (stepSpring(s, 1, 16, 0.6, 1 / 60) && steps++ < 600) peak = Math.max(peak, s.x);
  assert.equal(s.x, 1);
  assert.ok(peak > 1.02 && peak < 1.4, `press spring overshoots a little, got ${peak}`);
}

// Spring easing for menus: starts at 0, ends at 1, overshoots in between.
{
  const { easing, duration } = springEasing(24, 0.58, 40, 0.5);
  assert.match(easing, /^linear\(0\.0000,/);
  assert.match(easing, /, 1\.0000\)$/);
  const values = easing.slice(7, -1).split(',').map(Number);
  assert.equal(values.length, 41);
  assert.ok(Math.max(...values) > 1, 'menu growth overshoots before settling');
  assert.equal(duration, 500);
}

assert.equal(clamp(5, 0, 1), 1);
assert.equal(lerp(2, 4, 0.5), 3);

// The glass engine only touches the three control families it owns.
for (const part of ['.cc-right-panel-tabs', '.cc-insp-segmented', '.cc-skin-picker-mode-group']) {
  assert.ok(GLASS_TABS_SELECTOR.includes(part), `tabs selector includes ${part}`);
}
assert.ok(GLASS_RANGE_SELECTOR.includes('.cc-timeline-zoom'));
assert.ok(GLASS_SWITCH_SELECTOR.includes('.cc-switch'));
assert.ok(GLASS_CONTROL_SELECTOR.includes(GLASS_SWITCH_SELECTOR));
for (const forbidden of ['.cc-timeline-clip', '.cc-timeline-tabs', '.cc-preview', 'video', 'canvas']) {
  assert.ok(!GLASS_CONTROL_SELECTOR.includes(forbidden), `glass controls must not target ${forbidden}`);
}

// Switch track colour: neutral gray when OFF (0), solid accent when ON (1).
assert.equal(switchTrackColor('242,242,247', [59, 158, 255, 1], 0), 'rgba(242, 242, 247, 0.24)');
assert.equal(switchTrackColor('242,242,247', [59, 158, 255, 1], 1), 'rgba(59, 158, 255, 1)');

// Regression guard: only GlassEngine.uploadBackdrop may clear backDirty after GPU upload.
const controlsSource = readFileSync(resolve(import.meta.dirname, 'glassControls.ts'), 'utf8');
assert.ok(!controlsSource.includes('backDirty = false'), 'glassControls.ts must never clear backDirty before GlassEngine uploads the texture');

process.stdout.write('glass.verify: ok\n');
