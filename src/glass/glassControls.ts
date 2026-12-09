// Liquid-glass controls: a travelling glass lens under segmented tabs, and slider / switch
// thumbs that swell into refractive glass while held. Drawn by the shared WebGL2 engine
// (glassRenderer.ts). The native elements stay in the DOM and keep all behaviour
// (keyboard, form state, accessibility); only their look is replaced while the
// liquid-glass skin is active. Everything is removed again when another skin is chosen.

import { getGlassEngine, type GlassEngine, type GlassView, type LensFrame } from './glassRenderer';
import { GLIDE, PRESS, TRAVEL, clamp, lerp, stepSpring, type Spring } from './springs';

export const GLASS_TABS_SELECTOR = [
  '.cc-right-panel-tabs',
  '.cc-insp-segmented',
  '.cc-caption-workspace-tabs',
  '.cc-skin-picker-mode-group',
].join(', ');
export const GLASS_RANGE_SELECTOR = 'input[type="range"].cc-insp-range, input[type="range"].cc-timeline-zoom';
export const GLASS_SWITCH_SELECTOR = 'input.cc-switch[type="checkbox"]';
export const GLASS_CONTROL_SELECTOR = `${GLASS_TABS_SELECTOR}, ${GLASS_RANGE_SELECTOR}, ${GLASS_SWITCH_SELECTOR}`;
const SELECTED_SELECTOR = '[aria-selected="true"], [aria-pressed="true"], .active, .is-active';

type Rgba = readonly [number, number, number, number];

const scratch = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');

/** Parse any CSS colour the browser understands into 0-255 rgb + 0-1 alpha. */
export function parseCssColor(value: string): Rgba {
  if (!scratch || !value) return [0, 0, 0, 0];
  scratch.fillStyle = '#000000';
  scratch.fillStyle = value;
  const out = scratch.fillStyle as string;
  if (out.startsWith('#')) {
    const hex = out.length === 4 ? out.replace(/./g, (c, i) => (i ? c + c : c)) : out;
    const n = parseInt(hex.slice(1, 7), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const nums = out.match(/-?\d*\.?\d+/g)?.map(Number) ?? [];
  if (out.startsWith('color(')) {
    return [Math.round((nums[0] ?? 0) * 255), Math.round((nums[1] ?? 0) * 255), Math.round((nums[2] ?? 0) * 255), nums[3] ?? 1];
  }
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0, nums[3] ?? 1];
}

/** Compute the switch track rgba() color from `--cc-ink-rgb`, accent colour, and spring position `pos` (0 = off, 1 = on). */
export function switchTrackColor(inkRgb: string, accent: Rgba, pos: number): string {
  const inkNums = inkRgb.split(',').map((n) => Number(n.trim()));
  const t = clamp(pos, 0, 1);
  const mix = (i: 0 | 1 | 2): number => Math.round(lerp(inkNums[i] ?? 128, accent[i], t));
  const alpha = lerp(0.24, 1, t);
  return `rgba(${mix(0)}, ${mix(1)}, ${mix(2)}, ${alpha})`;
}

const css = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const isLightMode = (): boolean => document.documentElement.dataset.ccSkinMode === 'light';
const dprNow = (): number => Math.min(2, Math.max(1, window.devicePixelRatio || 1));
const rgbString = (c: Rgba, alpha = c[3]): string => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${alpha})`;

abstract class ViewBase implements GlassView {
  readonly canvas = document.createElement('canvas');
  readonly ctx: CanvasRenderingContext2D;
  readonly back = document.createElement('canvas');
  readonly backCtx: CanvasRenderingContext2D;
  backDirty = true;
  dirty = true;
  protected paintDirty = true;
  texture: WebGLTexture | null = null;
  cssW = 0;
  cssH = 0;
  dpr = 1;
  protected disabled = false;

  constructor(overlay: 'under' | 'over') {
    this.canvas.className = `cc-gl-canvas cc-gl-canvas--${overlay}`;
    this.canvas.setAttribute('aria-hidden', 'true');
    this.ctx = this.canvas.getContext('2d')!;
    this.backCtx = this.back.getContext('2d')!;
  }

  setSize(width: number, height: number): boolean {
    const w = Math.max(0, Math.ceil(width));
    const h = Math.max(0, Math.ceil(height));
    const dpr = dprNow();
    if (w === this.cssW && h === this.cssH && dpr === this.dpr) return false;
    this.cssW = w;
    this.cssH = h;
    this.dpr = dpr;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.back.width = this.canvas.width;
    this.back.height = this.canvas.height;
    this.paintDirty = true;
    this.backDirty = true;
    this.dirty = true;
    return true;
  }

  protected beginBack(): CanvasRenderingContext2D {
    const ctx = this.backCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.back.width, this.back.height);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.paintDirty = false;
    this.backDirty = true;
    return ctx;
  }

  /** Called by the manager when sizes, colours or state may have changed. */
  invalidate(): void {
    this.paintDirty = true;
    this.backDirty = true;
    this.dirty = true;
  }

  abstract step(dt: number, reducedMotion: boolean): boolean;
  abstract frame(): LensFrame | null;
}

// ── Segmented tabs: the selection is a glass lens that travels and swells ─────────────

const TABS_PAD = 10;

class TabsView extends ViewBase {
  private readonly cx: Spring = { x: 0, v: 0 };
  private readonly width: Spring = { x: 0, v: 0 };
  private readonly press: Spring = { x: 0, v: 0 };
  private target: { cx: number; cy: number; w: number; h: number; radius: number } | null = null;
  private placed = false;
  held = false;
  private readonly host: HTMLElement;

  constructor(host: HTMLElement) {
    super('under');
    this.host = host;
  }

  measure(): void {
    const host = this.host;
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (w < 4 || h < 4) {
      this.target = null;
      return;
    }
    this.setSize(w + TABS_PAD * 2, h + TABS_PAD * 2);
    this.canvas.style.left = `${-TABS_PAD}px`;
    this.canvas.style.top = `${-TABS_PAD}px`;
    const selected = [...host.children].find((el): el is HTMLElement => el instanceof HTMLElement && el !== this.canvas && el.matches(SELECTED_SELECTOR));
    if (!selected || selected.offsetWidth < 4) {
      this.target = null;
      this.dirty = true;
      return;
    }
    const radiusRaw = parseFloat(getComputedStyle(selected).borderTopLeftRadius) || 0;
    const next = {
      cx: selected.offsetLeft + selected.offsetWidth / 2 + TABS_PAD,
      cy: selected.offsetTop + selected.offsetHeight / 2 + TABS_PAD,
      w: selected.offsetWidth,
      h: selected.offsetHeight,
      radius: Math.min(radiusRaw, selected.offsetHeight / 2) || selected.offsetHeight / 2,
    };
    const changed = !this.target || Math.abs(next.cx - this.target.cx) > 0.5 || Math.abs(next.w - this.target.w) > 0.5;
    this.target = next;
    if (!this.placed) {
      this.cx.x = next.cx;
      this.width.x = next.w;
      this.placed = true;
    }
    if (changed) this.paintDirty = true;
    this.dirty = true;
  }

  private paintBackdrop(): void {
    const ctx = this.beginBack();
    const host = this.host;
    const style = getComputedStyle(host);
    const track = parseCssColor(style.backgroundColor);
    const radius = Math.min(parseFloat(style.borderTopLeftRadius) || host.clientHeight / 2, host.clientHeight / 2);
    if (track[3] > 0) {
      ctx.fillStyle = rgbString(track);
      ctx.beginPath();
      ctx.roundRect(TABS_PAD, TABS_PAD, host.clientWidth, host.clientHeight, radius);
      ctx.fill();
    }
    ctx.textBaseline = 'alphabetic';
    for (const child of host.children) {
      if (!(child instanceof HTMLElement) || child === this.canvas) continue;
      const cs = getComputedStyle(child);
      const color = parseCssColor(cs.color);
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      ctx.fillStyle = rgbString(color, color[3] * 0.7);
      const text = child.textContent?.trim();
      if (!text) continue;
      const m = ctx.measureText(text);
      const x = child.offsetLeft + (child.offsetWidth - m.width) / 2 + TABS_PAD;
      const y = child.offsetTop + child.offsetHeight / 2 + TABS_PAD + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
      ctx.fillText(text, x, y);
    }
  }

  step(dt: number, reduced: boolean): boolean {
    const t = this.target;
    if (!t) return false;
    if (this.paintDirty) this.paintBackdrop();
    const prevCx = this.cx.x;
    const prevWidth = this.width.x;
    const prevPress = this.press.x;
    const travelling = Math.abs(this.cx.x - t.cx) > 1 || Math.abs(this.width.x - t.w) > 1;
    const pressTarget = this.held || travelling ? 1 : 0;
    if (reduced) {
      this.cx.x = t.cx;
      this.width.x = t.w;
      this.press.x = this.held ? 1 : 0;
      if (this.cx.x !== prevCx || this.width.x !== prevWidth || this.press.x !== prevPress) {
        this.dirty = true;
      }
      return false;
    }
    const a = stepSpring(this.cx, t.cx, TRAVEL.omega, TRAVEL.zeta, dt);
    const b = stepSpring(this.width, t.w, TRAVEL.omega, TRAVEL.zeta, dt);
    const c = stepSpring(this.press, pressTarget, PRESS.omega, PRESS.zeta, dt);
    if (this.cx.x !== prevCx || this.width.x !== prevWidth || this.press.x !== prevPress) {
      this.dirty = true;
    }
    return a || b || c;
  }

  frame(): LensFrame | null {
    const t = this.target;
    if (!t) return null;
    if (this.paintDirty) this.paintBackdrop();
    const p = clamp(this.press.x, -0.1, 1.1);
    const pc = clamp(p, 0, 1);
    const light = isLightMode();
    const hx = (this.width.x / 2) * (1 + 0.1 * p);
    const hy = Math.min((t.h / 2) * (1 + 0.3 * p), this.cssH / 2 - 1);
    return {
      cx: this.cx.x,
      cy: t.cy,
      hx: Math.min(hx, this.cssW / 2 - 1),
      hy,
      radius: Math.min(t.radius * (1 + 0.4 * pc), hy),
      bevel: lerp(Math.min(hy * 0.8, 9), Math.min(hy, 14), pc),
      refract: lerp(2.5, 11, pc),
      dispersion: lerp(0.05, 0.12, pc),
      frost: lerp(light ? 0.55 : 0.8, 0.2, pc),
      tintAlpha: lerp(light ? 0.96 : 0.2, light ? 0.3 : 0.06, pc),
      tint: light ? [1, 1, 1] : [0.86, 0.9, 1],
      rim: light ? 0.55 : 0.5,
      shadow: lerp(light ? 0.12 : 0.28, 0.32, pc),
      shadowSoft: lerp(3, 8, pc),
      shadowOffset: lerp(1, 4, pc),
      full: false,
    };
  }
}

// ── Range slider: flat white pill at rest, clear swelling lens while held ─────────────

const RANGE_PAD_X = 18;
const RANGE_PAD_Y = 16;
const REST_THUMB = { hx: 11, hy: 6.5 };
const HELD_THUMB = { hx: 21, hy: 14 };

class RangeView extends ViewBase {
  private readonly pos: Spring = { x: 0, v: 0 };
  private readonly press: Spring = { x: 0, v: 0 };
  private fraction = 0;
  private placed = false;
  held = false;
  private readonly input: HTMLInputElement;

  constructor(input: HTMLInputElement) {
    super('over');
    this.input = input;
  }

  measure(): void {
    const input = this.input;
    const w = input.offsetWidth;
    const h = input.offsetHeight;
    this.disabled = input.disabled;
    this.canvas.style.opacity = this.disabled ? '0.45' : '1';
    if (w < 8) return;
    const sized = this.setSize(w + RANGE_PAD_X * 2, h + RANGE_PAD_Y * 2);
    this.canvas.style.left = `${input.offsetLeft - RANGE_PAD_X}px`;
    this.canvas.style.top = `${input.offsetTop - RANGE_PAD_Y}px`;
    const min = Number(input.min || 0);
    const max = Number(input.max || 100);
    const next = max > min ? clamp((Number(input.value) - min) / (max - min), 0, 1) : 0;
    let stateChanged = false;
    if (next !== this.fraction || !this.placed) {
      this.fraction = next;
      stateChanged = true;
      if (!this.placed) {
        this.pos.x = next;
        this.placed = true;
      }
    }
    if (sized || stateChanged) {
      this.paintDirty = true;
      this.dirty = true;
    }
  }

  private thumbCenter(frac: number): number {
    const travel = this.cssW - RANGE_PAD_X * 2 - REST_THUMB.hx * 2;
    return RANGE_PAD_X + REST_THUMB.hx + clamp(frac, 0, 1) * travel;
  }

  private paintBackdrop(): void {
    const ctx = this.beginBack();
    const ink = css('--cc-ink-rgb') || '128,128,128';
    const accent = parseCssColor(css('--cc-accent') || '#3b9eff');
    const trackH = 4;
    const y = this.cssH / 2 - trackH / 2;
    const x0 = RANGE_PAD_X;
    const len = this.cssW - RANGE_PAD_X * 2;
    ctx.fillStyle = `rgba(${ink}, ${isLightMode() ? 0.2 : 0.2})`;
    ctx.beginPath();
    ctx.roundRect(x0, y, len, trackH, trackH / 2);
    ctx.fill();
    ctx.fillStyle = rgbString(accent);
    ctx.beginPath();
    ctx.roundRect(x0, y, Math.max(trackH, this.thumbCenter(this.pos.x) - x0), trackH, trackH / 2);
    ctx.fill();
  }

  step(dt: number, reduced: boolean): boolean {
    const prevPos = this.pos.x;
    const prevPress = this.press.x;
    if (reduced) {
      this.pos.x = this.fraction;
      this.press.x = this.held ? 1 : 0;
      if (this.pos.x !== prevPos) this.paintDirty = true;
      if (this.pos.x !== prevPos || this.press.x !== prevPress) this.dirty = true;
      return false;
    }
    const a = stepSpring(this.pos, this.fraction, GLIDE.omega, GLIDE.zeta, dt);
    const b = stepSpring(this.press, this.held ? 1 : 0, PRESS.omega, PRESS.zeta, dt);
    if (a || this.pos.x !== prevPos) this.paintDirty = true;
    if (this.pos.x !== prevPos || this.press.x !== prevPress) this.dirty = true;
    return a || b;
  }

  frame(): LensFrame | null {
    if (this.cssW < 8) return null;
    if (this.paintDirty) this.paintBackdrop();
    const p = clamp(this.press.x, -0.12, 1.15);
    const pc = clamp(p, 0, 1);
    const light = isLightMode();
    const hx = lerp(REST_THUMB.hx, HELD_THUMB.hx, p);
    const hy = Math.min(lerp(REST_THUMB.hy, HELD_THUMB.hy, p), this.cssH / 2 - 1);
    const center = clamp(this.thumbCenter(this.pos.x) - 5 * pc, hx + 1, this.cssW - hx - 1);
    return {
      cx: center,
      cy: this.cssH / 2,
      hx,
      hy,
      radius: hy,
      bevel: lerp(5, 11, pc),
      refract: lerp(3, 13, pc),
      dispersion: lerp(0.04, 0.12, pc),
      frost: lerp(1, 0, pc),
      tintAlpha: lerp(0.97, light ? 0.1 : 0.08, pc),
      tint: [1, 1, 1],
      rim: lerp(0.35, 0.65, pc),
      shadow: lerp(0.28, 0.36, pc),
      shadowSoft: lerp(3, 7, pc),
      shadowOffset: lerp(1.5, 4, pc),
      full: true,
    };
  }
}

// ── Switch: the knob is a white pill that swells into glass while it crosses ──────────

const SWITCH_PAD = 14;

class SwitchView extends ViewBase {
  private readonly pos: Spring = { x: 0, v: 0 };
  private readonly press: Spring = { x: 0, v: 0 };
  private on = false;
  private placed = false;
  held = false;
  private readonly input: HTMLInputElement;

  constructor(input: HTMLInputElement) {
    super('over');
    this.input = input;
  }

  measure(): void {
    const input = this.input;
    const w = input.offsetWidth;
    const h = input.offsetHeight;
    this.disabled = input.disabled;
    this.canvas.style.opacity = this.disabled ? '0.45' : '1';
    if (w < 8 || h < 8) return;
    const sized = this.setSize(w + SWITCH_PAD * 2, h + SWITCH_PAD * 2);
    this.canvas.style.left = `${input.offsetLeft - SWITCH_PAD}px`;
    this.canvas.style.top = `${input.offsetTop - SWITCH_PAD}px`;
    const checked = input.checked;
    let stateChanged = false;
    if (checked !== this.on || !this.placed) {
      this.on = checked;
      stateChanged = true;
      if (!this.placed) {
        this.pos.x = checked ? 1 : 0;
        this.placed = true;
      }
    }
    if (sized || stateChanged) {
      this.paintDirty = true;
      this.dirty = true;
    }
  }

  private geometry() {
    const w = this.cssW - SWITCH_PAD * 2;
    const h = this.cssH - SWITCH_PAD * 2;
    const knobH = h - 4;
    const knobW = Math.min(knobH * 1.45, w - 4);
    return { w, h, knobH, knobW, travel: w - knobW - 4 };
  }

  private paintBackdrop(): void {
    const ctx = this.beginBack();
    const g = this.geometry();
    const ink = css('--cc-ink-rgb') || '128,128,128';
    const accent = parseCssColor(css('--cc-accent') || '#3b9eff');
    ctx.fillStyle = switchTrackColor(ink, accent, this.pos.x);
    ctx.beginPath();
    ctx.roundRect(SWITCH_PAD, SWITCH_PAD, g.w, g.h, g.h / 2);
    ctx.fill();
  }

  step(dt: number, reduced: boolean): boolean {
    const target = this.on ? 1 : 0;
    const prevPos = this.pos.x;
    const prevPress = this.press.x;
    const travelling = Math.abs(this.pos.x - target) > 0.08;
    if (reduced) {
      this.pos.x = target;
      this.press.x = this.held ? 1 : 0;
      if (this.pos.x !== prevPos) this.paintDirty = true;
      if (this.pos.x !== prevPos || this.press.x !== prevPress) this.dirty = true;
      return false;
    }
    const a = stepSpring(this.pos, target, 15, 0.7, dt);
    const b = stepSpring(this.press, this.held || travelling ? 1 : 0, PRESS.omega, PRESS.zeta, dt);
    if (a || this.pos.x !== prevPos) this.paintDirty = true;
    if (this.pos.x !== prevPos || this.press.x !== prevPress) this.dirty = true;
    return a || b;
  }

  frame(): LensFrame | null {
    if (this.cssW < 8) return null;
    if (this.paintDirty) this.paintBackdrop();
    const g = this.geometry();
    const p = clamp(this.press.x, -0.12, 1.15);
    const pc = clamp(p, 0, 1);
    const light = isLightMode();
    const hx = (g.knobW / 2) * lerp(1, 1.5, p);
    const hy = Math.min((g.knobH / 2) * lerp(1, 1.5, p), this.cssH / 2 - 1);
    const center = SWITCH_PAD + 2 + g.knobW / 2 + clamp(this.pos.x, -0.05, 1.05) * g.travel;
    return {
      cx: clamp(center, hx + 1, this.cssW - hx - 1),
      cy: this.cssH / 2,
      hx,
      hy,
      radius: hy,
      bevel: lerp(4, 9, pc),
      refract: lerp(2, 11, pc),
      dispersion: lerp(0.04, 0.11, pc),
      frost: lerp(1, 0, pc),
      tintAlpha: lerp(0.98, light ? 0.1 : 0.08, pc),
      tint: [1, 1, 1],
      rim: lerp(0.3, 0.6, pc),
      shadow: lerp(0.3, 0.38, pc),
      shadowSoft: lerp(2.5, 6, pc),
      shadowOffset: lerp(1.2, 3, pc),
      full: true,
    };
  }
}

// ── Manager ───────────────────────────────────────────────────────────────────────────

interface Entry {
  host: HTMLElement;
  view: ViewBase & { held: boolean; measure(): void };
  restoreParent?: () => void;
  teardown: () => void;
}

export function initGlassControls(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};

  const entries = new Map<Element, Entry>();
  let engine: GlassEngine | null = null;
  let active = false;
  let bodyObserver: MutationObserver | null = null;
  let timer = 0;
  let scanRaf = 0;
  const mqlTransparency = window.matchMedia('(prefers-reduced-transparency: reduce)');
  const mqlContrast = window.matchMedia('(prefers-contrast: more)');

  const wanted = (): boolean =>
    document.documentElement.dataset.ccSkinFamily === 'liquid-glass' && !mqlTransparency.matches && !mqlContrast.matches;

  const enhance = (host: HTMLElement, kind: 'tabs' | 'range' | 'switch'): void => {
    if (!engine || entries.has(host)) return;
    const parent = kind === 'tabs' ? host : host.parentElement;
    if (!parent) return;
    let restoreParent: (() => void) | undefined;
    if (kind !== 'tabs' && getComputedStyle(parent).position === 'static') {
      parent.style.position = 'relative';
      restoreParent = () => { parent.style.position = ''; };
    } else if (kind === 'tabs' && getComputedStyle(host).position === 'static') {
      host.style.position = 'relative';
      restoreParent = () => { host.style.position = ''; };
    }
    const view =
      kind === 'tabs' ? new TabsView(host)
        : kind === 'range' ? new RangeView(host as HTMLInputElement)
          : new SwitchView(host as HTMLInputElement);
    if (kind === 'tabs') host.prepend(view.canvas);
    else host.insertAdjacentElement('afterend', view.canvas);
    view.canvas.dataset.glFor = kind;
    view.measure();
    engine.add(view);
    engine.render(view);
    host.dataset.ccGl = kind;

    const press = (value: boolean) => () => {
      if (view.held === value) return;
      view.held = value;
      view.dirty = true;
      engine?.wake();
    };
    const down = press(true);
    const up = press(false);
    const pointerDown = (event: Event) => { if (!(host as HTMLInputElement).disabled) down(); void event; };
    host.addEventListener('pointerdown', pointerDown, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('blur', up);
    const onState = () => { view.measure(); engine?.wake(); };
    host.addEventListener('input', onState);
    host.addEventListener('change', onState);
    const resize = new ResizeObserver(onState);
    resize.observe(host);
    const attrs = new MutationObserver(onState);
    attrs.observe(host, kind === 'tabs'
      ? { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-selected', 'aria-pressed', 'class', 'disabled'] }
      : { attributes: true, attributeFilter: ['disabled', 'min', 'max', 'value', 'checked'] });

    entries.set(host, {
      host,
      view: view as Entry['view'],
      restoreParent,
      teardown: () => {
        host.removeEventListener('pointerdown', pointerDown, true);
        window.removeEventListener('pointerup', up, true);
        window.removeEventListener('pointercancel', up, true);
        window.removeEventListener('blur', up);
        host.removeEventListener('input', onState);
        host.removeEventListener('change', onState);
        resize.disconnect();
        attrs.disconnect();
        engine?.remove(view);
        view.canvas.remove();
        delete host.dataset.ccGl;
        restoreParent?.();
      },
    });
  };

  const prune = (): void => {
    for (const [host, entry] of entries) {
      if (!host.isConnected) {
        entry.teardown();
        entries.delete(host);
      }
    }
  };

  const scan = (): void => {
    scanRaf = 0;
    if (!active) return;
    prune();
    for (const el of document.querySelectorAll<HTMLElement>(GLASS_TABS_SELECTOR)) enhance(el, 'tabs');
    for (const el of document.querySelectorAll<HTMLElement>(GLASS_RANGE_SELECTOR)) enhance(el, 'range');
    for (const el of document.querySelectorAll<HTMLElement>(GLASS_SWITCH_SELECTOR)) enhance(el, 'switch');
  };
  const scheduleScan = (): void => {
    if (!active || scanRaf) return;
    scanRaf = window.requestAnimationFrame(scan);
  };

  const relevant = (node: Node): boolean =>
    node instanceof Element && (node.matches(GLASS_CONTROL_SELECTOR) || node.querySelector(GLASS_CONTROL_SELECTOR) !== null);

  const start = (): void => {
    if (active) return;
    engine = getGlassEngine();
    if (!engine) return;
    active = true;
    bodyObserver = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (relevant(node)) { scheduleScan(); return; }
        }
      }
    });
    bodyObserver.observe(document.body ?? document.documentElement, { childList: true, subtree: true });
    // Programmatic value / checked changes (undo, zoom buttons) raise no events, so a slow
    // heartbeat re-reads the few tracked controls. It does no work while none are tracked.
    timer = window.setInterval(() => {
      if (document.hidden) return;
      prune();
      let anyDirty = false;
      for (const entry of entries.values()) {
        entry.view.measure();
        if (entry.view.dirty) anyDirty = true;
      }
      if (anyDirty) engine?.wake();
    }, 500);
    scan();
  };

  const stop = (): void => {
    if (!active) return;
    active = false;
    bodyObserver?.disconnect();
    bodyObserver = null;
    window.clearInterval(timer);
    if (scanRaf) window.cancelAnimationFrame(scanRaf);
    scanRaf = 0;
    for (const entry of entries.values()) entry.teardown();
    entries.clear();
  };

  const sync = (): void => {
    if (wanted()) {
      if (!active) start();
      else {
        for (const entry of entries.values()) entry.view.invalidate();
        engine?.wake();
        scheduleScan();
      }
    } else {
      stop();
    }
  };

  const themeObserver = new MutationObserver(sync);
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-cc-skin', 'data-cc-skin-family', 'data-cc-skin-mode'],
  });
  mqlTransparency.addEventListener('change', sync);
  mqlContrast.addEventListener('change', sync);
  const onLost = (): void => stop();
  window.addEventListener('cc-glass-context-lost', onLost);

  if (document.body) sync();
  else window.addEventListener('DOMContentLoaded', sync, { once: true });

  return () => {
    themeObserver.disconnect();
    mqlTransparency.removeEventListener('change', sync);
    mqlContrast.removeEventListener('change', sync);
    window.removeEventListener('cc-glass-context-lost', onLost);
    window.removeEventListener('DOMContentLoaded', sync);
    stop();
  };
}
