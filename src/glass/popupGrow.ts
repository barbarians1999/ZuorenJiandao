// Menus and popovers grow out of the button that opened them (spring overshoot), instead of
// fading in at a fixed corner. Only active in the liquid-glass skin; honours reduced motion.

import { clamp, springEasing } from './springs';

const MOUNTED_MENU_SELECTOR = '.cc-utilities-popover, .cc-skin-picker-popover';

export function initPopupGrow(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const spring = springEasing(24, 0.58, 40, 0.5);

  const grow = (menu: HTMLElement, trigger: Element | null): void => {
    if (document.documentElement.dataset.ccSkinFamily !== 'liquid-glass' || reduced.matches) return;
    if (typeof menu.animate !== 'function') return;
    const rect = menu.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) return;
    const t = trigger?.getBoundingClientRect();
    const ox = t ? clamp(t.left + t.width / 2 - rect.left, 0, rect.width) : rect.width / 2;
    const oy = t ? clamp(t.top + t.height / 2 - rect.top, 0, rect.height) : 0;
    const origin = `${ox.toFixed(1)}px ${oy.toFixed(1)}px`;
    menu.animate(
      [
        { transformOrigin: origin, transform: 'scale(0.42, 0.28)' },
        { transformOrigin: origin, transform: 'scale(1, 1)' },
      ],
      { duration: spring.duration, easing: spring.easing, fill: 'none' },
    );
    menu.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: 'ease-out', fill: 'none' });
  };

  const onToggle = (event: Event): void => {
    const el = event.target;
    if (!(el instanceof HTMLElement) || !el.matches('[popover]')) return;
    if ((event as Event & { newState?: string }).newState !== 'open') return;
    const trigger = el.id ? document.querySelector(`[popovertarget="${CSS.escape(el.id)}"]`) : null;
    grow(el, trigger);
  };
  document.addEventListener('toggle', onToggle, true);

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof HTMLElement)) continue;
        const menu = node.matches(MOUNTED_MENU_SELECTOR) ? node : node.querySelector<HTMLElement>(MOUNTED_MENU_SELECTOR);
        if (!menu) continue;
        const trigger = menu.matches('.cc-skin-picker-popover')
          ? document.querySelector('.cc-skin-picker-trigger')
          : menu.parentElement?.querySelector('.cc-utilities-trigger') ?? null;
        grow(menu, trigger);
      }
    }
  });
  observer.observe(document.body ?? document.documentElement, { childList: true, subtree: true });

  return () => {
    document.removeEventListener('toggle', onToggle, true);
    observer.disconnect();
  };
}
