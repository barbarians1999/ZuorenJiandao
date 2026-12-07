// Runtime optical engine for the "液态玻璃" (Liquid Glass) skin family.
// Adapts MIT-licensed optical math from 0kzh/glisse (Snell's-law squircle bezel refraction,
// RGB chromatic dispersion, diagonal/along specular rim maps, and pointer-tracked elastic press)
// scoped strictly to floating/clear surfaces and interactive pills when liquid-glass is active.

export const REFRACTIVE_REGULAR_SELECTOR = [
  '.cc-skin-picker-popover',
  '.cc-utilities-popover',
  '.cc-track-create-menu',
  '.cc-media-popover',
  '.cc-clip-context-menu',
  '.cc-caption-cue-menu',
  '.cc-caption-style-menu',
  '[popover].cc-popover-menu',
  '.cc-music-analysis-popover',
  '.cc-semantic-panel',
  '.cc-tooltip-layer',
  '.cc-app-toast',
  '.cc-modal',
  '.cc-settings-readable',
  '.cc-export-panel',
  '.cc-shortcuts-dialog > div',
  '.cc-window-close-dialog',
  '.cc-scene-dialog',
  '.cc-tracking-dialog',
  '.cc-font-dialog',
].join(', ');

export const REFRACTIVE_CLEAR_SELECTOR = [
  '.cc-preview-canvas-status',
  '.cc-preview-shuttle-badge',
  '.cc-preview-transform-hud',
  '.cc-preview-source-pill',
].join(', ');

export const REFRACTIVE_SURFACE_SELECTOR = `${REFRACTIVE_REGULAR_SELECTOR}, ${REFRACTIVE_CLEAR_SELECTOR}`;

export const INTERACTIVE_PILL_SELECTOR = [
  '.cc-skin-picker-trigger',
  '.cc-topbar-export',
  '.cc-timeline-play-button',
  '.cc-preview-play-button',
  '.cc-dashboard-primary-actions button',
  '.cc-storage-migration-primary',
].join(', ');

export const ALONG_RIM_PILL_SELECTOR = [
  '.cc-topbar-home',
  '.cc-utilities-trigger:not(.cc-topbar-group *)',
  '.cc-skin-picker-trigger:not(.cc-topbar-group *)',
  '.cc-topbar-export',
  '.cc-editor-settings-entry .cc-topbar-icon-button:not(.cc-topbar-group *)',
  '.cc-topbar-group',
  '.cc-timeline-play-button',
  '.cc-preview-play-button',
].join(', ');

// Everything the engine may decorate, used to cheaply filter DOM mutations.
const WATCH_SELECTOR = `${REFRACTIVE_SURFACE_SELECTOR}, ${ALONG_RIM_PILL_SELECTOR}`;

export type RgbaColour = readonly [number, number, number, number];

export interface BezelDisplacementOptions {
  depthRatio?: number;
  maxDepth?: number;
  strength?: number;
  maxScale?: number;
  downsampleThresholdArea?: number;
}

export interface BezelDisplacementMap {
  columns: number;
  rows: number;
  data: Uint8ClampedArray;
  maxDisplacementPx: number;
}

export interface RimPixelMap {
  columns: number;
  rows: number;
  data: Uint8ClampedArray;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const SVG_CONTAINER_ID = 'cc-liquid-glass-svg';
const MAX_FILTER_CACHE = 48;
const MAX_RIM_CACHE = 96;
const MIN_REFRACTION_DIM = 18;
const MAX_REFRACTION_WIDTH = 1100;
const MAX_REFRACTION_HEIGHT = 860;
const RIM_WIDTH = 1.25;
const EDGE_WIDTH = 0.5;
const ALONG_GLOW = 0.28;
const ALONG_GLOW_FALL = 2.1;
const ALONG_GLOW_REACH = 6.5;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** Signed distance to a centered rounded rectangle; negative inside, 0 on edge. */
export function roundedRectSdf(
  x: number,
  y: number,
  halfWidth: number,
  halfHeight: number,
  radius: number,
): number {
  const qx = Math.abs(x) - halfWidth + radius;
  const qy = Math.abs(y) - halfHeight + radius;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

// Precomputed 256-sample Snell's-law refraction curve across a squircle bezel (IOR 1.5).
const BEZEL_LUT: Float32Array = (() => {
  const samples = new Float32Array(256);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = Math.max(0.004, i / (samples.length - 1));
    const surface = (1 - (1 - t) ** 4) ** 0.25;
    const incident = Math.atan(((1 - t) ** 3) / (surface ** 3));
    const refracted = Math.asin(Math.sin(incident) / 1.5);
    const val = Math.tan(incident - refracted) * (0.6 + surface);
    samples[i] = val;
    if (val > peak) peak = val;
  }
  if (peak > 0) {
    for (let i = 0; i < samples.length; i++) {
      samples[i] = samples[i]! / peak;
    }
  }
  samples[samples.length - 1] = 0;
  return samples;
})();

/** Normalized bezel refraction magnitude from 1 at the outer edge (t=0) to 0 at flat interior (t=1). */
export function bezelStrength(t: number): number {
  const clamped = clamp(t, 0, 1);
  if (clamped >= 1) return 0;
  const at = clamped * (BEZEL_LUT.length - 1);
  const lower = Math.floor(at);
  const a = BEZEL_LUT[lower]!;
  const b = BEZEL_LUT[Math.min(lower + 1, BEZEL_LUT.length - 1)]!;
  return a + (b - a) * (at - lower);
}

/** Builds an sRGB displacement map (R=X pull, G=Y pull, 128=neutral) for a rounded bezel. */
export function buildBezelDisplacementData(
  width: number,
  height: number,
  radius: number,
  opts: BezelDisplacementOptions = {},
): BezelDisplacementMap {
  const area = width * height;
  const threshold = opts.downsampleThresholdArea ?? 260_000;
  const density = area > threshold ? 0.5 : 1;
  const columns = Math.max(2, Math.round(width * density));
  const rows = Math.max(2, Math.round(height * density));
  const data = new Uint8ClampedArray(columns * rows * 4);

  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const corner = clamp(radius, 0, Math.min(halfWidth, halfHeight));
  const bezelDepth = Math.max(
    4,
    Math.min(opts.maxDepth ?? 22, Math.min(width, height) * (opts.depthRatio ?? 0.24)),
  );
  const maxDisplacementPx = Math.min(
    opts.maxScale ?? 14,
    bezelDepth * (opts.strength ?? 0.45),
  );

  for (let row = 0; row < rows; row++) {
    const y = ((row + 0.5) / rows) * height - halfHeight;
    for (let col = 0; col < columns; col++) {
      const x = ((col + 0.5) / columns) * width - halfWidth;
      const depth = -roundedRectSdf(x, y, halfWidth, halfHeight, corner);
      const idx = (row * columns + col) * 4;
      if (depth <= 0 || depth >= bezelDepth) {
        data[idx] = 128;
        data[idx + 1] = 128;
        data[idx + 2] = 128;
        data[idx + 3] = 255;
        continue;
      }

      const qx = Math.abs(x) - halfWidth + corner;
      const qy = Math.abs(y) - halfHeight + corner;
      let nx = 0;
      let ny = 0;
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy);
        if (len > 0) {
          nx = (Math.sign(x) * qx) / len;
          ny = (Math.sign(y) * qy) / len;
        }
      } else if (qx > qy) {
        nx = Math.sign(x);
      } else {
        ny = Math.sign(y);
      }

      const edgeCover = clamp(depth, 0, 1);
      const pull = bezelStrength(depth / bezelDepth) * edgeCover;
      data[idx] = Math.round(128 - 127 * nx * pull);
      data[idx + 1] = Math.round(128 - 127 * ny * pull);
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  return { columns, rows, data, maxDisplacementPx };
}

/** Builds a diagonal specular rim + hairline map (top-left primary + bottom-right reflection). */
export function buildDiagonalRimData(
  width: number,
  height: number,
  radius: number,
  shine: number,
  edge: RgbaColour,
  density = 1,
): RimPixelMap {
  const columns = Math.max(1, Math.round(width * density));
  const rows = Math.max(1, Math.round(height * density));
  const data = new Uint8ClampedArray(columns * rows * 4);
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const corner = clamp(radius, 0, Math.min(halfWidth, halfHeight));
  const halfPx = 0.5 / density;
  const band = 2 * RIM_WIDTH + 2 / density;

  for (let row = 0; row < rows; row++) {
    const y = ((row + 0.5) / rows) * height - halfHeight;
    const down = halfHeight - Math.abs(y);
    const inner = down > band ? halfWidth - Math.max(band, down < corner ? corner : 0) : 0;
    const from = inner > 0 ? Math.ceil(((halfWidth - inner) / width) * columns) : columns;
    const to = columns - from;
    for (let col = 0; col < columns; col++) {
      if (col === from && to > from) col = to;
      const x = ((col + 0.5) / columns) * width - halfWidth;
      const depth = -roundedRectSdf(x, y, halfWidth, halfHeight, corner);
      if (depth < -halfPx || depth > 2 * RIM_WIDTH) continue;

      const qx = Math.abs(x) - halfWidth + corner;
      const qy = Math.abs(y) - halfHeight + corner;
      let nx = 0;
      let ny = 0;
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy);
        if (len > 0) {
          nx = (Math.sign(x) * qx) / len;
          ny = (Math.sign(y) * qy) / len;
        }
      } else if (qx > qy) {
        nx = Math.sign(x);
      } else {
        ny = Math.sign(y);
      }

      // Top-left (-1, -1) and bottom-right (+1, +1) normals yield |nx + ny| = sqrt(2);
      // opposite corners (+1, -1) and (-1, +1) yield 0.
      const facing = Math.abs(nx + ny);
      const along = Math.max(0, depth) / (RIM_WIDTH * Math.sqrt(Math.max(1, facing)));
      const cover = clamp((depth + halfPx) * density, 0, 1);
      const lined = clamp(
        (Math.min(EDGE_WIDTH, depth + halfPx) - Math.max(0, depth - halfPx)) * density,
        0,
        1,
      );
      const light = along < 1 ? shine * Math.min(1, facing) ** 1.5 * (1 - along ** 1.5) * cover : 0;
      const line = edge[3] * lined * (1 - light);
      const alpha = light + line;
      if (alpha <= 0) continue;

      const idx = (row * columns + col) * 4;
      data[idx] = Math.round((255 * light + edge[0] * line) / alpha);
      data[idx + 1] = Math.round((255 * light + edge[1] * line) / alpha);
      data[idx + 2] = Math.round((255 * light + edge[2] * line) / alpha);
      data[idx + 3] = Math.round(clamp(alpha, 0, 1) * 255);
    }
  }

  return { columns, rows, data };
}

/** Builds a field-glass rim lit along its top & bottom edges and fading round corners. */
export function buildAlongRimData(
  width: number,
  height: number,
  radius: number,
  shine: number,
  density = 1,
): RimPixelMap {
  const columns = Math.max(1, Math.round(width * density));
  const rows = Math.max(1, Math.round(height * density));
  const data = new Uint8ClampedArray(columns * rows * 4);
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const corner = clamp(radius, 0, Math.min(halfWidth, halfHeight));
  const halfPx = 0.5 / density;
  const band = ALONG_GLOW_REACH + 2 / density;

  for (let row = 0; row < rows; row++) {
    const y = ((row + 0.5) / rows) * height - halfHeight;
    if (halfHeight - Math.abs(y) > band) continue;
    for (let col = 0; col < columns; col++) {
      const x = ((col + 0.5) / columns) * width - halfWidth;
      const depth = -roundedRectSdf(x, y, halfWidth, halfHeight, corner);
      if (depth < -halfPx || depth > ALONG_GLOW_REACH) continue;

      const qx = Math.abs(x) - halfWidth + corner;
      const qy = Math.abs(y) - halfHeight + corner;
      const facing = qx > 0 && qy > 0 ? qy / Math.hypot(qx, qy) : qx > qy ? 0 : 1;
      if (facing <= 0) continue;

      const inside = Math.max(0, depth);
      const along = inside / RIM_WIDTH;
      const line = along < 1 ? 1 - along ** 1.5 : 0;
      const glow = ALONG_GLOW * Math.exp(-inside / ALONG_GLOW_FALL) * (1 - inside / ALONG_GLOW_REACH);
      const cover = clamp((depth + halfPx) * density, 0, 1);
      const alpha = shine * facing ** 3 * Math.max(line, glow) * cover;
      if (alpha <= 0) continue;

      const idx = (row * columns + col) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(clamp(alpha, 0, 1) * 255);
    }
  }

  return { columns, rows, data };
}

function isChromiumRenderer(): boolean {
  return typeof navigator !== 'undefined' && /Chrom(?:e|ium)\//.test(navigator.userAgent);
}

function readBorderRadiusPx(element: HTMLElement, width: number, height: number): number {
  const style = getComputedStyle(element);
  const raw = style.borderTopLeftRadius || '0px';
  const parsed = raw.endsWith('%')
    ? (Math.min(width, height) * parseFloat(raw)) / 100
    : parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.min(width / 2, height / 2, parsed);
}

function dataToPngUrl(columns: number, rows: number, data: Uint8ClampedArray): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = columns;
  canvas.height = rows;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const image = ctx.createImageData(columns, rows);
  image.data.set(data);
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

function setLru<K, V>(map: Map<K, V>, key: K, value: V, max: number, onEvict?: (evicted: V) => void): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= max) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      const evicted = map.get(oldestKey);
      map.delete(oldestKey);
      if (evicted !== undefined) onEvict?.(evicted);
    }
  }
  map.set(key, value);
}

function createSvgNode<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, String(value));
  }
  return el;
}

interface FilterEntry {
  id: string;
  node: SVGFilterElement;
}

interface PressState {
  id: number;
  el: HTMLElement;
  box: DOMRect;
  startX: number;
  startY: number;
}

export function initLiquidGlassEngine(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  let active = false;
  let rafFitId = 0;
  let bodyObserver: MutationObserver | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let svgDefs: SVGDefsElement | null = null;
  let filterSeq = 0;
  let activePress: PressState | null = null;

  const trackedElements = new Set<HTMLElement>();
  const lastShapeKey = new WeakMap<HTMLElement, string>();
  const filterCache = new Map<string, FilterEntry>();
  const rimCache = new Map<string, string>();

  const mqlReducedTransparency = window.matchMedia('(prefers-reduced-transparency: reduce)');
  const mqlMoreContrast = window.matchMedia('(prefers-contrast: more)');
  const mqlReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const isLiquidGlassEnabled = (): boolean => {
    const { ccSkinFamily } = document.documentElement.dataset;
    return (
      ccSkinFamily === 'liquid-glass' &&
      !mqlReducedTransparency.matches &&
      !mqlMoreContrast.matches
    );
  };

  const ensureSvgDefs = (): SVGDefsElement | null => {
    if (svgDefs && svgDefs.isConnected) return svgDefs;
    const existing = document.getElementById(SVG_CONTAINER_ID);
    existing?.remove();
    const svg = createSvgNode('svg', {
      id: SVG_CONTAINER_ID,
      'aria-hidden': 'true',
      focusable: 'false',
    });
    svg.style.cssText =
      'position:fixed;width:0;height:0;overflow:hidden;pointer-events:none;opacity:0;';
    const defs = createSvgNode('defs', {});
    svg.appendChild(defs);
    (document.body ?? document.documentElement).appendChild(svg);
    svgDefs = defs;
    return defs;
  };

  const getOrCreateFilterId = (
    width: number,
    height: number,
    radius: number,
    variant: 'regular' | 'clear',
  ): string | null => {
    if (!isChromiumRenderer()) return null;
    if (
      width < MIN_REFRACTION_DIM ||
      height < MIN_REFRACTION_DIM ||
      width > MAX_REFRACTION_WIDTH ||
      height > MAX_REFRACTION_HEIGHT
    ) {
      return null;
    }

    const qW = Math.max(MIN_REFRACTION_DIM, Math.round(width / 2) * 2);
    const qH = Math.max(MIN_REFRACTION_DIM, Math.round(height / 2) * 2);
    const qR = Math.round(radius);
    const key = `${variant}|${qW}x${qH}|r${qR}`;

    const cached = filterCache.get(key);
    if (cached && cached.node.isConnected) {
      filterCache.delete(key);
      filterCache.set(key, cached);
      return cached.id;
    }

    const defs = ensureSvgDefs();
    if (!defs) return null;

    const displacement = buildBezelDisplacementData(
      qW,
      qH,
      qR,
      variant === 'clear'
        ? { depthRatio: 0.34, maxDepth: 18, strength: 0.62, maxScale: 12 }
        : { depthRatio: 0.22, maxDepth: 22, strength: 0.44, maxScale: 13 },
    );
    const displacementUrl = dataToPngUrl(
      displacement.columns,
      displacement.rows,
      displacement.data,
    );
    if (!displacementUrl) return null;

    const id = `cc-lg-f-${++filterSeq}`;
    const box = { x: 0, y: 0, width: qW, height: qH };
    const filter = createSvgNode('filter', {
      id,
      ...box,
      filterUnits: 'userSpaceOnUse',
      primitiveUnits: 'userSpaceOnUse',
      'color-interpolation-filters': 'sRGB',
    });

    filter.appendChild(
      createSvgNode('feImage', {
        href: displacementUrl,
        ...box,
        preserveAspectRatio: 'none',
        result: 'field',
      }),
    );

    const channels = [
      ['r', 1.035, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0'],
      ['g', 1, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0'],
      ['b', 0.965, '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0'],
    ] as const;

    for (const [name, factor, matrix] of channels) {
      filter.appendChild(
        createSvgNode('feDisplacementMap', {
          in: 'SourceGraphic',
          in2: 'field',
          scale: (displacement.maxDisplacementPx * factor).toFixed(2),
          xChannelSelector: 'R',
          yChannelSelector: 'G',
          result: `${name}-ray`,
        }),
      );
      filter.appendChild(
        createSvgNode('feColorMatrix', {
          in: `${name}-ray`,
          type: 'matrix',
          values: matrix,
          result: name,
        }),
      );
    }

    filter.appendChild(
      createSvgNode('feComposite', {
        in: 'r',
        in2: 'g',
        operator: 'arithmetic',
        k2: 1,
        k3: 1,
        result: 'rg',
      }),
    );
    filter.appendChild(
      createSvgNode('feComposite', {
        in: 'rg',
        in2: 'b',
        operator: 'arithmetic',
        k2: 1,
        k3: 1,
      }),
    );

    defs.appendChild(filter);
    setLru(filterCache, key, { id, node: filter }, MAX_FILTER_CACHE, (evicted) => {
      evicted.node.remove();
    });
    return id;
  };

  const getOrCreateRimUrl = (
    kind: 'diagonal' | 'along',
    width: number,
    height: number,
    radius: number,
    mode: 'dark' | 'light',
    variant: 'regular' | 'clear',
  ): string | null => {
    const qW = Math.max(8, Math.round(width / 2) * 2);
    const qH = Math.max(8, Math.round(height / 2) * 2);
    const qR = Math.round(radius);
    const key = `${kind}|${mode}|${variant}|${qW}x${qH}|r${qR}`;

    const cached = rimCache.get(key);
    if (cached) {
      rimCache.delete(key);
      rimCache.set(key, cached);
      return cached;
    }

    let url: string | null = null;
    if (kind === 'diagonal') {
      const shine =
        variant === 'clear'
          ? mode === 'light'
            ? 0.44
            : 0.30
          : mode === 'light'
            ? 0.34
            : 0.20;
      const edge: RgbaColour =
        mode === 'light' ? [0, 0, 0, 0.09] : [255, 255, 255, 0.08];
      const map = buildDiagonalRimData(qW, qH, qR, shine, edge, 1);
      url = dataToPngUrl(map.columns, map.rows, map.data);
    } else {
      const shine = mode === 'light' ? 0.46 : 0.24;
      const map = buildAlongRimData(qW, qH, qR, shine, 1);
      url = dataToPngUrl(map.columns, map.rows, map.data);
    }

    if (!url) return null;
    setLru(rimCache, key, url, MAX_RIM_CACHE);
    return url;
  };

  const clearElementArtifacts = (el: HTMLElement): void => {
    el.style.removeProperty('--cc-lg-filter');
    el.style.removeProperty('--cc-lg-rim');
    el.style.removeProperty('--cc-lg-x');
    el.style.removeProperty('--cc-lg-y');
    el.style.removeProperty('--cc-lg-sx');
    el.style.removeProperty('--cc-lg-sy');
    el.style.removeProperty('--cc-lg-tx');
    el.style.removeProperty('--cc-lg-ty');
    delete el.dataset.ccLgRim;
    delete el.dataset.ccLgVariant;
    delete el.dataset.ccLgPressed;
    lastShapeKey.delete(el);
  };

  const fitElement = (el: HTMLElement): void => {
    if (!active || !el.isConnected) return;
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    if (width < 8 || height < 8) return;

    const mode: 'dark' | 'light' =
      document.documentElement.dataset.ccSkinMode === 'light' ? 'light' : 'dark';
    const isRefractive = el.matches(REFRACTIVE_SURFACE_SELECTOR);
    const isClear = isRefractive && el.matches(REFRACTIVE_CLEAR_SELECTOR);
    const isAlongPill = !isRefractive && el.matches(ALONG_RIM_PILL_SELECTOR);
    if (!isRefractive && !isAlongPill) return;

    const radius = readBorderRadiusPx(el, width, height);
    const shapeKey = `${mode}|${isRefractive ? (isClear ? 'clear' : 'regular') : 'along'}|${Math.round(width / 2) * 2}x${Math.round(height / 2) * 2}|r${Math.round(radius)}`;
    if (lastShapeKey.get(el) === shapeKey) return;
    lastShapeKey.set(el, shapeKey);

    if (isRefractive) {
      const variant = isClear ? 'clear' : 'regular';
      if (isClear) el.dataset.ccLgVariant = 'clear';
      else delete el.dataset.ccLgVariant;

      const filterId = getOrCreateFilterId(width, height, radius, variant);
      if (filterId) el.style.setProperty('--cc-lg-filter', `url("#${filterId}")`);
      else el.style.removeProperty('--cc-lg-filter');

      const rimUrl = getOrCreateRimUrl('diagonal', width, height, radius, mode, variant);
      if (rimUrl) {
        el.style.setProperty('--cc-lg-rim', `url("${rimUrl}")`);
        el.dataset.ccLgRim = '1';
      } else {
        el.style.removeProperty('--cc-lg-rim');
        delete el.dataset.ccLgRim;
      }
      return;
    }

    if (isAlongPill) {
      const rimUrl = getOrCreateRimUrl('along', width, height, radius, mode, 'regular');
      if (rimUrl) {
        el.style.setProperty('--cc-lg-rim', `url("${rimUrl}")`);
        el.dataset.ccLgRim = '1';
      } else {
        el.style.removeProperty('--cc-lg-rim');
        delete el.dataset.ccLgRim;
      }
    }
  };

  const scanAndFitAll = (): void => {
    if (!active) return;
    for (const el of [...trackedElements]) {
      if (!el.isConnected) {
        resizeObserver?.unobserve(el);
        trackedElements.delete(el);
      }
    }
    const candidates = document.querySelectorAll<HTMLElement>(
      `${REFRACTIVE_SURFACE_SELECTOR}, ${ALONG_RIM_PILL_SELECTOR}`,
    );
    for (const el of candidates) {
      // Closed <details>/hidden menus still report a layout box in some cases; never
      // build filters or rim textures for surfaces the user cannot see.
      if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) continue;
      if (!trackedElements.has(el)) {
        trackedElements.add(el);
        resizeObserver?.observe(el);
      }
      fitElement(el);
    }
  };

  const scheduleScan = (): void => {
    if (!active || rafFitId) return;
    rafFitId = window.requestAnimationFrame(() => {
      rafFitId = 0;
      scanAndFitAll();
    });
  };

  const resetPressTransforms = (el: HTMLElement): void => {
    delete el.dataset.ccLgPressed;
    el.style.removeProperty('--cc-lg-sx');
    el.style.removeProperty('--cc-lg-sy');
    el.style.removeProperty('--cc-lg-tx');
    el.style.removeProperty('--cc-lg-ty');
  };

  const updatePressSpotlight = (el: HTMLElement, box: DOMRect, clientX: number, clientY: number): void => {
    const xPct = box.width > 0 ? clamp(((clientX - box.left) / box.width) * 100, 0, 100) : 50;
    const yPct = box.height > 0 ? clamp(((clientY - box.top) / box.height) * 100, 0, 100) : 50;
    el.style.setProperty('--cc-lg-x', `${xPct.toFixed(1)}%`);
    el.style.setProperty('--cc-lg-y', `${yPct.toFixed(1)}%`);
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (!active || event.button > 0) return;
    const target = event.target instanceof Element ? event.target : null;
    const pill = target?.closest<HTMLElement>(INTERACTIVE_PILL_SELECTOR);
    if (!pill || pill.matches(':disabled, [aria-disabled="true"]')) return;

    if (activePress && activePress.el !== pill) {
      resetPressTransforms(activePress.el);
    }

    const box = pill.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return;

    activePress = {
      id: event.pointerId,
      el: pill,
      box,
      startX: event.clientX,
      startY: event.clientY,
    };

    trackedElements.add(pill);
    pill.dataset.ccLgPressed = '1';
    updatePressSpotlight(pill, box, event.clientX, event.clientY);

    if (!mqlReducedMotion.matches) {
      const grow = Math.min(1.045, 1 + 2.5 / Math.max(box.width, box.height));
      pill.style.setProperty('--cc-lg-sx', grow.toFixed(4));
      pill.style.setProperty('--cc-lg-sy', grow.toFixed(4));
      pill.style.setProperty('--cc-lg-tx', '0px');
      pill.style.setProperty('--cc-lg-ty', '0px');
    }
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (!active || !activePress || event.pointerId !== activePress.id) return;
    const { el, box, startX, startY } = activePress;
    if (!el.isConnected) {
      activePress = null;
      return;
    }
    updatePressSpotlight(el, box, event.clientX, event.clientY);

    if (mqlReducedMotion.matches) return;
    const aspect = Math.max(0.5, box.width / Math.max(1, box.height));
    const dx = (event.clientX - startX) / aspect;
    const dy = event.clientY - startY;
    const len = Math.hypot(dx, dy);
    const base = Math.min(1.045, 1 + 2.5 / Math.max(box.width, box.height));
    if (len < 0.5) {
      el.style.setProperty('--cc-lg-sx', base.toFixed(4));
      el.style.setProperty('--cc-lg-sy', base.toFixed(4));
      el.style.setProperty('--cc-lg-tx', '0px');
      el.style.setProperty('--cc-lg-ty', '0px');
      return;
    }
    const nx = dx / len;
    const ny = dy / len;
    const rubber = 1 - 1 / (1 + len / Math.max(16, box.height) / (4.5 * aspect));
    const stretch = 1 + (3.5 / Math.max(24, box.height)) * rubber * Math.abs(Math.abs(nx) - Math.abs(ny));
    const horizontal = Math.abs(nx) > Math.abs(ny);
    const sx = base * (horizontal ? stretch : 1 / stretch);
    const sy = base * (horizontal ? 1 / stretch : stretch);
    el.style.setProperty('--cc-lg-sx', sx.toFixed(4));
    el.style.setProperty('--cc-lg-sy', sy.toFixed(4));
    el.style.setProperty('--cc-lg-tx', `${(nx * 3 * rubber).toFixed(2)}px`);
    el.style.setProperty('--cc-lg-ty', `${(ny * 3 * rubber).toFixed(2)}px`);
  };

  const endPress = (event?: PointerEvent): void => {
    if (!activePress) return;
    if (event && event.pointerId !== activePress.id) return;
    const { el } = activePress;
    activePress = null;
    resetPressTransforms(el);
  };

  const onWindowBlur = (): void => {
    endPress();
  };

  const startEngine = (): void => {
    if (active) return;
    active = true;

    resizeObserver = new ResizeObserver((entries) => {
      if (!active) return;
      for (const entry of entries) {
        if (entry.target instanceof HTMLElement) fitElement(entry.target);
      }
    });

    // Playback ticks mutate text nodes and timeline children constantly. Only rescan when a
    // glass surface/pill could actually have appeared, or a popover/dialog toggled.
    const relevantNode = (node: Node): boolean =>
      node instanceof Element &&
      (node.matches(WATCH_SELECTOR) || node.querySelector(WATCH_SELECTOR) !== null);
    bodyObserver = new MutationObserver((records) => {
      if (!active) return;
      for (const record of records) {
        if (record.type === 'childList') {
          for (const node of record.addedNodes) {
            if (relevantNode(node)) {
              scheduleScan();
              return;
            }
          }
          continue;
        }
        if (record.type === 'attributes' && record.target instanceof Element) {
          const target = record.target;
          if (
            record.attributeName === 'class'
              ? target.matches(WATCH_SELECTOR)
              : true
          ) {
            scheduleScan();
            return;
          }
        }
      }
    });

    const observeTarget = document.body ?? document.documentElement;
    bodyObserver.observe(observeTarget, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['popover', 'open', 'class'],
    });

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointermove', onPointerMove, true);
    document.addEventListener('pointerup', endPress, true);
    document.addEventListener('pointercancel', endPress, true);
    window.addEventListener('blur', onWindowBlur);

    scanAndFitAll();
  };

  const stopEngine = (): void => {
    if (!active) return;
    active = false;
    endPress();
    if (rafFitId) {
      window.cancelAnimationFrame(rafFitId);
      rafFitId = 0;
    }
    bodyObserver?.disconnect();
    bodyObserver = null;
    resizeObserver?.disconnect();
    resizeObserver = null;

    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('pointermove', onPointerMove, true);
    document.removeEventListener('pointerup', endPress, true);
    document.removeEventListener('pointercancel', endPress, true);
    window.removeEventListener('blur', onWindowBlur);

    for (const el of trackedElements) {
      clearElementArtifacts(el);
    }
    trackedElements.clear();
    filterCache.clear();
    rimCache.clear();
    svgDefs = null;
    document.getElementById(SVG_CONTAINER_ID)?.remove();
  };

  const syncEngineState = (): void => {
    if (isLiquidGlassEnabled()) {
      if (!active) {
        startEngine();
      } else {
        scheduleScan();
      }
    } else {
      stopEngine();
    }
  };

  const themeObserver = new MutationObserver(syncEngineState);
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-cc-skin-family', 'data-cc-skin-mode'],
  });

  mqlReducedTransparency.addEventListener('change', syncEngineState);
  mqlMoreContrast.addEventListener('change', syncEngineState);
  mqlReducedMotion.addEventListener('change', syncEngineState);

  if (document.body) {
    syncEngineState();
  } else {
    window.addEventListener('DOMContentLoaded', syncEngineState, { once: true });
  }

  return () => {
    themeObserver.disconnect();
    mqlReducedTransparency.removeEventListener('change', syncEngineState);
    mqlMoreContrast.removeEventListener('change', syncEngineState);
    mqlReducedMotion.removeEventListener('change', syncEngineState);
    window.removeEventListener('DOMContentLoaded', syncEngineState);
    stopEngine();
  };
}
