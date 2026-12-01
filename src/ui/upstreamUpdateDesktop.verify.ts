import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import type { DesktopUpdateState } from '../../shared/desktop-update';

let onState: ((state: DesktopUpdateState) => void) | null = null;
const failedCheck: DesktopUpdateState = {
  phase: 'error',
  source: 'auto',
  currentVersion: '0.1.8',
  failedOperation: 'check',
};
const unsupportedCheck: DesktopUpdateState = {
  phase: 'unsupported',
  source: 'auto',
  currentVersion: '0.1.9',
};
const checkState = unsupportedCheck;
let desktopCheckCalls = 0;
let fetchCalls = 0;
const updates = {
  getState: async () => {
    await delay(0);
    return { phase: 'idle', source: 'auto', currentVersion: '0.1.8' } as const;
  },
  check: async () => {
    desktopCheckCalls += 1;
    onState?.(checkState);
    return checkState;
  },
  download: async () => failedCheck,
  install: async () => failedCheck,
  subscribe: (listener: (state: DesktopUpdateState) => void) => {
    onState = listener;
    return () => { onState = null; };
  },
};

Object.defineProperties(globalThis, {
  fetch: {
    configurable: true,
    value: async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ tag_name: 'v0.2.0' }), { status: 200 });
    },
  },
  window: {
    configurable: true,
    value: { openChatCutDesktop: { updates } },
  },
});

// Runtime import is intentional: the desktop bridge must exist before this stateful module is evaluated.
const moduleUrl = new URL('./upstreamUpdate.ts', import.meta.url);
const updateModule = await import(moduleUrl.href);

assert.equal(updateModule.AUTOMATIC_UPDATE_CHECK_ENABLED, true, 'startup automatic update check must be enabled');

updateModule.startAutomaticUpstreamUpdateCheck();
await delay(10);

assert.equal(desktopCheckCalls, 1, 'startup auto check must query the desktop bridge once');
assert.equal(fetchCalls, 1, 'unsupported desktop builds must fall back to project release check on startup');
assert.deepEqual(updateModule.getUpstreamUpdateState(), {
  phase: 'available',
  source: 'auto',
  visible: true,
  currentVersion: '0.0.0',
  latestVersion: 'v0.2.0',
});
assert.equal(updateModule.hasDesktopUpdateSupport(), false);

// Calling startup auto-check a second time must be a no-op.
updateModule.startAutomaticUpstreamUpdateCheck();
await delay(5);
assert.equal(desktopCheckCalls, 1);
assert.equal(fetchCalls, 1);

// Dismissing the corner reminder hides it while keeping the discovered version state.
updateModule.dismissUpstreamUpdate();
assert.deepEqual(updateModule.getUpstreamUpdateState(), {
  phase: 'available',
  source: 'auto',
  visible: false,
  currentVersion: '0.0.0',
  latestVersion: 'v0.2.0',
});

// Manual check continues to work when desktop updates are unsupported.
await updateModule.requestUpstreamUpdateCheck('manual');
assert.equal(fetchCalls, 2);
assert.equal(updateModule.getUpstreamUpdateState().phase, 'available');
assert.equal(updateModule.getUpstreamUpdateState().visible, true);
assert.equal(updateModule.hasDesktopUpdateSupport(), false);

console.log('upstreamUpdateDesktop.verify: startup auto-check fallback, dedupe, dismiss, and manual check OK');
