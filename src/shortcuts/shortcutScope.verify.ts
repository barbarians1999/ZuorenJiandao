import assert from 'node:assert/strict';
import { shortcutAllowedForSurface } from './shortcutScope';
import { isClosedShuttlePassthroughSelect, matchShortcut, normalizeKey } from './match';
import { SHORTCUT_CATALOG } from './catalog';
import { isShortcutBlockedByModalOrMenu } from './useShortcutDispatcher';
import { resolveMacNativeEditAction } from '../hooks/useMacNativeEditFallback';
import { resolveUiScaleShortcut } from '../hooks/useUiScaleShortcuts';

for (const surface of ['media-pool', 'agent-chat', 'agent-input'] as const) {
  for (const action of ['select-all', 'copy', 'cut', 'paste', 'delete', 'split', 'play-pause', 'zoom-fit', 'zoom-in', 'zoom-out', 'fullscreen']) {
    assert.equal(
      shortcutAllowedForSurface(action, surface),
      false,
      `${surface} must not dispatch timeline-only action ${action}`,
    );
  }
}
for (const surface of ['inspector', 'other'] as const) {
  for (const action of ['select-all', 'copy', 'cut', 'paste', 'delete']) {
    assert.equal(
      shortcutAllowedForSurface(action, surface),
      false,
      `${surface} must not dispatch timeline-only action ${action}`,
    );
  }
  assert.equal(shortcutAllowedForSurface('split', surface), true, `split must work from ${surface}`);
  assert.equal(shortcutAllowedForSurface('play-pause', surface), true, `play-pause must work from ${surface}`);
  assert.equal(shortcutAllowedForSurface('shuttle-back', surface), true, `shuttle-back must work from ${surface}`);
}
assert.equal(shortcutAllowedForSurface('zoom-fit', 'inspector'), false);
for (const action of ['zoom-fit', 'zoom-in', 'zoom-out', 'fullscreen']) {
  assert.equal(shortcutAllowedForSurface(action, 'other'), true, `${action} must work from top-level other surface`);
}

for (const action of ['undo', 'redo', 'save-version', 'keyboard-shortcuts', 'ask-ai', 'open-settings']) {
  assert.equal(shortcutAllowedForSurface(action, 'agent-chat'), true);
}

assert.equal(shortcutAllowedForSurface('split', 'timeline'), true);
assert.equal(shortcutAllowedForSurface('split', 'preview'), true);
assert.equal(shortcutAllowedForSurface('copy', 'timeline'), true);
for (const surface of ['timeline', 'preview', 'other'] as const) {
  assert.equal(shortcutAllowedForSurface('marker-add', surface), true);
}
for (const surface of ['media-pool', 'agent-chat', 'agent-input', 'inspector'] as const) {
  assert.equal(shortcutAllowedForSurface('marker-add', surface), false);
}
assert.equal(shortcutAllowedForSurface('select-before-playhead', 'other'), true);
assert.equal(shortcutAllowedForSurface('select-after-playhead', 'inspector'), true);
for (const action of ['play-pause', 'seek-back', 'seek-fwd', 'prev-edit', 'next-edit', 'fullscreen']) {
  assert.equal(shortcutAllowedForSurface(action, 'preview'), true, `${action} must work from preview`);
}
assert.equal(shortcutAllowedForSurface('delete', 'preview'), false, 'preview must not run timeline edits');
assert.equal(normalizeKey('【'), '[');
assert.equal(normalizeKey('】'), ']');
assert.equal(normalizeKey('，'), ',');
assert.equal(normalizeKey('·'), '`');

assert.equal(isShortcutBlockedByModalOrMenu(null, true), true);
assert.equal(isShortcutBlockedByModalOrMenu(null, false), false);
assert.equal(
  isShortcutBlockedByModalOrMenu({ closest: (sel: string) => (sel.includes('[role="dialog"]') ? {} : null) } as unknown as Element, false),
  false,
  'non-Element mock is ignored unless instanceof Element',
);

const makeMacEvent = (overrides: Partial<KeyboardEvent> = {}) => ({
  key: 'c',
  code: 'KeyC',
  metaKey: true,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  defaultPrevented: false,
  isComposing: false,
  ...overrides,
});
assert.equal(resolveMacNativeEditAction(makeMacEvent({ key: 'z', code: 'KeyZ' }), { isMacDesktop: true, isTypingTarget: true, hasTextSelection: false }), 'undo');
assert.equal(resolveMacNativeEditAction(makeMacEvent({ key: 'z', code: 'KeyZ', shiftKey: true }), { isMacDesktop: true, isTypingTarget: true, hasTextSelection: false }), 'redo');
assert.equal(resolveMacNativeEditAction(makeMacEvent({ key: 'x', code: 'KeyX' }), { isMacDesktop: true, isTypingTarget: true, hasTextSelection: false }), 'cut');
assert.equal(resolveMacNativeEditAction(makeMacEvent({ key: 'c', code: 'KeyC' }), { isMacDesktop: true, isTypingTarget: true, hasTextSelection: false }), 'copy');
assert.equal(resolveMacNativeEditAction(makeMacEvent({ key: 'v', code: 'KeyV' }), { isMacDesktop: true, isTypingTarget: true, hasTextSelection: false }), 'paste');
assert.equal(resolveMacNativeEditAction(makeMacEvent({ key: 'a', code: 'KeyA' }), { isMacDesktop: true, isTypingTarget: true, hasTextSelection: false }), 'selectAll');
assert.equal(resolveMacNativeEditAction(makeMacEvent({ key: 'c', code: 'KeyC' }), { isMacDesktop: true, isTypingTarget: false, hasTextSelection: true }), 'copy');
assert.equal(resolveMacNativeEditAction(makeMacEvent({ key: 'c', code: 'KeyC' }), { isMacDesktop: true, isTypingTarget: false, hasTextSelection: false }), null);
assert.equal(resolveMacNativeEditAction(makeMacEvent({ key: 'v', code: 'KeyV', defaultPrevented: true }), { isMacDesktop: true, isTypingTarget: true, hasTextSelection: false }), null);
assert.equal(resolveMacNativeEditAction(makeMacEvent({ key: 'c', code: 'KeyC' }), { isMacDesktop: false, isTypingTarget: true, hasTextSelection: false }), null);
assert.equal(resolveMacNativeEditAction(makeMacEvent({ key: 'Process', code: 'KeyC' }), { isMacDesktop: true, isTypingTarget: true, hasTextSelection: false }), 'copy');

assert.equal(resolveUiScaleShortcut({ key: '=', code: 'Equal', metaKey: true, ctrlKey: false, altKey: false, defaultPrevented: false }, { inEditor: true, isMac: true }), null);
assert.equal(resolveUiScaleShortcut({ key: '-', code: 'Minus', metaKey: true, ctrlKey: false, altKey: false, defaultPrevented: false }, { inEditor: true, isMac: true }), null);
assert.equal(resolveUiScaleShortcut({ key: '≠', code: 'Equal', metaKey: true, ctrlKey: false, altKey: true, defaultPrevented: false }, { inEditor: true, isMac: true }), 0.05);
assert.equal(resolveUiScaleShortcut({ key: '–', code: 'Minus', metaKey: true, ctrlKey: false, altKey: true, defaultPrevented: false }, { inEditor: true, isMac: true }), -0.05);
assert.equal(resolveUiScaleShortcut({ key: '0', code: 'Digit0', metaKey: true, ctrlKey: false, altKey: false, defaultPrevented: false }, { inEditor: true, isMac: true }), 'reset');
assert.equal(resolveUiScaleShortcut({ key: '=', code: 'Equal', metaKey: true, ctrlKey: false, altKey: false, defaultPrevented: false }, { inEditor: false, isMac: true }), 0.05);
assert.equal(resolveUiScaleShortcut({ key: '-', code: 'Minus', metaKey: false, ctrlKey: true, altKey: false, defaultPrevented: false }, { inEditor: false, isMac: false }), -0.05);

const makeSelectTarget = (opts: { passthrough?: boolean; open?: boolean } = {}) => ({
  tagName: 'SELECT',
  isContentEditable: false,
  getAttribute: (name: string) => (opts.passthrough && name === 'data-cc-shortcut-passthrough' ? 'shuttle' : null),
  matches: (selector: string) => selector === ':open' && Boolean(opts.open),
  closest: () => null,
}) as unknown as EventTarget;

const makeShortcutKey = (key: string, target: EventTarget) => ({
  key,
  code: key === ' ' ? 'Space' : key.startsWith('Arrow') ? key : `Key${key.toUpperCase()}`,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ctrlKey: false,
  repeat: false,
  target,
}) as unknown as KeyboardEvent;

const closedPassthroughSelect = makeSelectTarget({ passthrough: true, open: false });
const openPassthroughSelect = makeSelectTarget({ passthrough: true, open: true });
const plainSelect = makeSelectTarget({ passthrough: false, open: false });

assert.equal(isClosedShuttlePassthroughSelect(closedPassthroughSelect), true);
assert.equal(isClosedShuttlePassthroughSelect(openPassthroughSelect), false);
assert.equal(isClosedShuttlePassthroughSelect(plainSelect), false);

assert.equal(matchShortcut(makeShortcutKey('j', closedPassthroughSelect), SHORTCUT_CATALOG, { held: new Set(), isMac: false }), 'shuttle-back');
assert.equal(matchShortcut(makeShortcutKey('k', closedPassthroughSelect), SHORTCUT_CATALOG, { held: new Set(), isMac: false }), 'shuttle-pause');
assert.equal(matchShortcut(makeShortcutKey('l', closedPassthroughSelect), SHORTCUT_CATALOG, { held: new Set(), isMac: false }), 'shuttle-fwd');
assert.equal(matchShortcut(makeShortcutKey('j', closedPassthroughSelect), SHORTCUT_CATALOG, { held: new Set(['k']), isMac: false }), 'shuttle-jog-back');
assert.equal(matchShortcut(makeShortcutKey('l', closedPassthroughSelect), SHORTCUT_CATALOG, { held: new Set(['k']), isMac: false }), 'shuttle-jog-fwd');

assert.equal(matchShortcut(makeShortcutKey('j', openPassthroughSelect), SHORTCUT_CATALOG, { held: new Set(), isMac: false }), null);
assert.equal(matchShortcut(makeShortcutKey('k', openPassthroughSelect), SHORTCUT_CATALOG, { held: new Set(), isMac: false }), null);
assert.equal(matchShortcut(makeShortcutKey('l', openPassthroughSelect), SHORTCUT_CATALOG, { held: new Set(), isMac: false }), null);

assert.equal(matchShortcut(makeShortcutKey('j', plainSelect), SHORTCUT_CATALOG, { held: new Set(), isMac: false }), null);
assert.equal(matchShortcut(makeShortcutKey('k', plainSelect), SHORTCUT_CATALOG, { held: new Set(), isMac: false }), null);
assert.equal(matchShortcut(makeShortcutKey('l', plainSelect), SHORTCUT_CATALOG, { held: new Set(), isMac: false }), null);

for (const blockedKey of [' ', 'ArrowLeft', 'ArrowRight', 'Delete']) {
  assert.equal(
    matchShortcut(makeShortcutKey(blockedKey, closedPassthroughSelect), SHORTCUT_CATALOG, { held: new Set(), isMac: false }),
    null,
    `closed passthrough select must keep ${blockedKey} blocked`,
  );
}

console.log('shortcutScope.verify: surface routing OK');
