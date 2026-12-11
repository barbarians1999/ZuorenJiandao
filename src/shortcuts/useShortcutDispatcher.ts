import { useEffect } from 'react';
import {
  isClosedShuttlePassthroughSelect,
  isMacPlatform,
  isShortcutImeComposing,
  matchShortcut,
  normalizeKey,
  shouldIgnoreShortcutRepeat,
  isTypingTarget,
} from './match';
import { effectiveMatchingCatalog } from './keymap';
import { invokeAction } from './actionRegistry';
import { shortcutAllowedForSurface, shortcutSurfaceFromTarget } from './shortcutScope';

export type ShortcutHandler = (ctx: { shift: boolean; alt: boolean; mod: boolean }) => void;

export function isShortcutBlockedByModalOrMenu(
  target: EventTarget | null,
  hasOpenModal: boolean,
): boolean {
  if (hasOpenModal) return true;
  if (typeof Element !== 'undefined' && target instanceof Element
    && target.closest('[role="dialog"], [role="menu"], [popover]:popover-open')) {
    return true;
  }
  return false;
}

/**
 * Global keydown dispatcher for the default preset.
 * Keyboard matching is only an input adapter. Every surface dispatches through
 * the same action registry, so toolbar/menu/shortcut behavior cannot drift.
 */
export function useShortcutDispatcher(
  opts?: { enabled?: boolean },
): void {
  const enabled = opts?.enabled !== false;

  useEffect(() => {
    if (!enabled) return;
    const held = new Set<string>();

    const onKeyDown = (e: KeyboardEvent) => {
      const typing = isTypingTarget(e.target);
      const isBracketKey = e.code === 'BracketLeft' || e.code === 'BracketRight'
        || e.key === '【' || e.key === '】' || e.key === '{' || e.key === '}';
      const hasModifier = e.ctrlKey || e.metaKey || e.altKey;
      if (isShortcutImeComposing(e) && (typing || (!isBracketKey && !hasModifier))) return;
      const nk = normalizeKey(e.key);
      if (!['shift', 'control', 'alt', 'meta'].includes(nk)) held.add(nk);
      if (e.defaultPrevented) return;
      if (isShortcutBlockedByModalOrMenu(e.target, Boolean(document.querySelector('[aria-modal="true"]')))) return;

      // Shift+Backspace is ripple-delete — special case: still match delete with shift
      const selection = window.getSelection();
      const hasTextSelection = selection?.isCollapsed === false;
      const id = matchShortcut(e, effectiveMatchingCatalog(), { held, hasTextSelection });
      if (!id) return;
      if (!shortcutAllowedForSurface(id, shortcutSurfaceFromTarget(e.target))) return;
      if (shouldIgnoreShortcutRepeat(id, e)) return;

      // Tab in non-typing: ask-ai; don't steal tab in inputs
      if (id === 'ask-ai' && isTypingTarget(e.target)) return;

      const isMac = isMacPlatform();
      const handled = invokeAction(id, {
        shift: e.shiftKey,
        alt: e.altKey,
        mod: isMac ? e.metaKey : e.ctrlKey,
      }, 'shortcut');
      if (handled) {
        e.preventDefault();
        if (isClosedShuttlePassthroughSelect(e.target) && e.target instanceof HTMLElement) {
          e.target.blur();
          e.target.closest<HTMLElement>('[data-cc-shortcut-surface="preview"]')?.focus({ preventScroll: true });
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      held.delete(normalizeKey(e.key));
    };
    const onBlur = () => held.clear();

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [enabled]);
}
