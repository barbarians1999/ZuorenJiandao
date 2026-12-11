import { effectivePreset } from '../captions/renderStyles';
import type { CaptionsData } from '../captions/types';
import { captionTrackEntries, type TimelineItem, type TimelineState } from '../editor/types';
import { ensureFont, loadProjectFonts } from './googleFonts';
import { resolveCanonicalFamily } from './googleFontCatalog';
import { collectCodePoints } from './googleFontShards';
import { ensureReferencedAssetFont } from './assetFonts';
import { findLocalFont } from './localFonts';

const FONT_PROP_KEYS = new Set([
  'fontFamily', 'fontfamily', 'font_family', 'font', 'headingFont', 'bodyFont', 'titleFont',
]);

function pushFamily(into: Set<string>, raw: unknown): void {
  if (typeof raw !== 'string') return;
  for (const part of raw.split(',')) {
    const face = part.trim().replace(/^["']|["']$/g, '');
    if (face) into.add(resolveCanonicalFamily(face) ?? face);
  }
}

function scanObjectForFonts(obj: unknown, into: Set<string>, depth = 0): void {
  if (!obj || depth > 6 || typeof obj === 'string') return;
  if (Array.isArray(obj)) {
    for (const value of obj) scanObjectForFonts(value, into, depth + 1);
    return;
  }
  if (typeof obj !== 'object') return;
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    if (key === 'fontFamily' && typeof (obj as Record<string, unknown>).fontAssetId === 'string') continue;
    if (FONT_PROP_KEYS.has(key) || /fontfamily/i.test(key)) pushFamily(into, value);
    else if (value && typeof value === 'object') scanObjectForFonts(value, into, depth + 1);
  }
}

function scanCodeForFonts(code: string | undefined, into: Set<string>): void {
  if (!code) return;
  const re = /font(?:Family|-family)\s*[:=]\s*['"]([^'"]+)['"]/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(code)) !== null) pushFamily(into, match[1]);
}

function fontsFromItem(item: TimelineItem, into: Set<string>): void {
  if (item.kind !== 'motion-graphic' && item.kind !== 'text') return;
  scanObjectForFonts(item.props, into);
  scanCodeForFonts(item.code, into);
}

function fontsFromCaptions(captions: CaptionsData | null | undefined, into: Set<string>): void {
  if (!captions?.enabled) return;
  const style = effectivePreset(captions);
  if (!style.fontAssetId) pushFamily(into, style.fontFamily);
  for (const entry of captions.sourceEntries ?? []) {
    if (entry.style?.fontFamily && !entry.style.fontAssetId) pushFamily(into, entry.style.fontFamily);
  }
  for (const font of Object.values(captions.cueFonts ?? {})) if (!font.fontAssetId) pushFamily(into, font.fontFamily);
}

export function collectReferencedFonts(
  state: TimelineState,
  opts?: { captions?: CaptionsData | null },
): string[] {
  const families = new Set<string>();
  for (const item of state.items) fontsFromItem(item, families);
  if (opts && 'captions' in opts) fontsFromCaptions(opts.captions, families);
  else {
    const tracks = captionTrackEntries(state);
    if (tracks.length) tracks.forEach((entry) => fontsFromCaptions(entry.captions, families));
    else fontsFromCaptions(state.captions, families);
  }
  return [...families].sort((a, b) => a.localeCompare(b));
}

export interface ProjectFontFace {
  family: string;
  weight?: number;
}

function pushWeight(weights: Map<string, Set<number>>, rawFamily: string | undefined, rawWeight: unknown): void {
  if (typeof rawFamily !== 'string' || !rawFamily.trim()) return;
  const first = rawFamily.split(',')[0]?.trim().replace(/^["']|["']$/g, '') ?? '';
  if (!first) return;
  const canonical = resolveCanonicalFamily(first) ?? first;
  const numeric = typeof rawWeight === 'number' ? rawWeight : Number(rawWeight);
  const weight = Number.isFinite(numeric) && numeric > 0 ? numeric : 400;
  const set = weights.get(canonical) ?? new Set<number>();
  set.add(weight);
  weights.set(canonical, set);
}

export function collectReferencedFontFaces(state: TimelineState): ProjectFontFace[] {
  const weights = new Map<string, Set<number>>();
  for (const item of state.items) {
    if (item.kind !== 'text' && item.kind !== 'motion-graphic') continue;
    const props = item.props as Record<string, unknown> | undefined;
    if (props && typeof props.fontFamily === 'string' && !props.fontAssetId) {
      pushWeight(weights, props.fontFamily, props.fontWeight);
    }
  }
  const configs = captionTrackEntries(state).map((entry) => entry.captions).filter(Boolean) as CaptionsData[];
  if (!configs.length && state.captions) configs.push(state.captions);
  for (const captions of configs) {
    if (!captions.enabled) continue;
    const base = effectivePreset(captions);
    if (!base.fontAssetId) pushWeight(weights, base.fontFamily, base.fontWeight);
    for (const entry of captions.sourceEntries ?? []) {
      const f = entry.style?.fontFamily ?? base.fontFamily;
      const assetId = entry.style?.fontAssetId ?? base.fontAssetId;
      if (!assetId) pushWeight(weights, f, entry.style?.fontWeight ?? base.fontWeight);
    }
    for (const font of Object.values(captions.cueFonts ?? {})) {
      if (!font.fontAssetId) pushWeight(weights, font.fontFamily, base.fontWeight);
    }
  }

  return collectReferencedFonts(state).flatMap((family) => {
    const fontWeights = weights.get(family);
    return fontWeights?.size
      ? [...fontWeights].map((weight) => ({ family, weight }))
      : [{ family }];
  });
}

function addNonAsciiCodePoints(text: string | undefined, into: Set<number>): void {
  if (!text) return;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined && cp > 0x7f) into.add(cp);
  }
}

function collectStringsInProps(value: unknown, into: Set<number>, depth = 0): void {
  if (value == null || depth > 6) return;
  if (typeof value === 'string') {
    collectCodePoints(value, into);
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectStringsInProps(entry, into, depth + 1);
    return;
  }
  if (typeof value === 'object') {
    for (const child of Object.values(value)) collectStringsInProps(child, into, depth + 1);
  }
}

/** Collect referenced characters per canonical font family so CJK web fonts only pull used unicode shards. */
export function collectReferencedFontChars(state: TimelineState): Map<string, Set<number>> {
  const map = new Map<string, Set<number>>();
  const ensureSet = (rawFamily: string): Set<number> | null => {
    const first = rawFamily.split(',')[0]?.trim().replace(/^["']|["']$/g, '') ?? '';
    if (!first) return null;
    const canonical = resolveCanonicalFamily(first) ?? first;
    let set = map.get(canonical);
    if (!set) {
      set = new Set<number>();
      map.set(canonical, set);
    }
    return set;
  };

  for (const item of state.items) {
    if (item.kind !== 'text' && item.kind !== 'motion-graphic') continue;
    const props = item.props as Record<string, unknown> | undefined;
    if (props && typeof props.fontFamily === 'string' && !props.fontAssetId) {
      const target = ensureSet(props.fontFamily);
      if (target) {
        if (item.kind === 'text') collectCodePoints(typeof props.text === 'string' ? props.text : '', target);
        else {
          collectStringsInProps(props, target);
          addNonAsciiCodePoints(item.code, target);
        }
      }
    }
    if (item.kind === 'motion-graphic' && item.code) {
      const re = /font(?:Family|-family)\s*[:=]\s*['"]([^'"]+)['"]/gi;
      let match: RegExpExecArray | null;
      while ((match = re.exec(item.code)) !== null) {
        const target = ensureSet(match[1]);
        if (target) {
          collectStringsInProps(props, target);
          addNonAsciiCodePoints(item.code, target);
        }
      }
    }
  }

  const captionConfigs = captionTrackEntries(state).map((entry) => entry.captions).filter(Boolean) as CaptionsData[];
  if (!captionConfigs.length && state.captions) captionConfigs.push(state.captions);
  for (const captions of captionConfigs) {
    if (!captions.enabled) continue;
    const base = effectivePreset(captions);
    const cueFonts = captions.cueFonts ?? {};
    const hasCueOverrides = Object.keys(cueFonts).length > 0;
    const addToTarget = (family: string | undefined, assetId: string | null | undefined, text: string) => {
      if (!family || assetId) return;
      const set = ensureSet(family);
      if (set) collectCodePoints(text, set);
    };
    for (const entry of captions.sourceEntries ?? []) {
      const laneFamily = entry.style?.fontFamily ?? base.fontFamily;
      const laneAssetId = entry.style?.fontAssetId ?? base.fontAssetId;
      for (const word of entry.words ?? []) {
        addToTarget(laneFamily, laneAssetId, word.text ?? '');
      }
      for (const edit of entry.displayCueEdits ?? []) {
        for (const part of edit.parts ?? []) {
          addToTarget(laneFamily, laneAssetId, part.text ?? '');
        }
      }
      if (hasCueOverrides) {
        const laneAllText = [
          ...(entry.words ?? []).map((w) => w.text ?? ''),
          ...(entry.displayCueEdits ?? []).flatMap((e) => (e.parts ?? []).map((p) => p.text ?? '')),
        ].join('');
        for (const cueFont of Object.values(cueFonts)) {
          addToTarget(cueFont.fontFamily, cueFont.fontAssetId, laneAllText);
        }
      }
    }
  }

  return map;
}

/** Export preloads every referenced face. Preview uses CSS demand loading for sharded local fonts. */
export function loadTimelineFonts(
  state: TimelineState,
  opts?: { tolerateErrors?: boolean },
): Promise<void> {
  if (opts?.tolerateErrors) loadProjectFonts();
  const faces = collectReferencedFontFaces(state);
  const charsByFamily = collectReferencedFontChars(state);
  const weightsByFamily = new Map<string, Set<number>>();
  for (const { family, weight } of faces) {
    const set = weightsByFamily.get(family) ?? new Set<number>();
    if (weight !== undefined) set.add(weight);
    weightsByFamily.set(family, set);
  }

  const loads = [
    ...[...weightsByFamily.entries()]
      .filter(([family]) => !opts?.tolerateErrors || !findLocalFont(family)?.stylesheet)
      .map(([family, weightSet]) => {
        const weights = [...weightSet];
        const usedChars = charsByFamily.get(family);
        return ensureFont(family, weights[0] ?? 400, {
          ...(weights.length ? { weights } : {}),
          ...(usedChars && usedChars.size > 0 ? { usedChars } : {}),
          ...(opts?.tolerateErrors ? { timeoutMs: 4_000, maxAttempts: 1 } : {}),
        });
      }),
    ...collectReferencedFontAssetIds(state).map((id) => ensureReferencedAssetFont(id, state.assets ?? [])),
  ];
  if (!opts?.tolerateErrors) return Promise.all(loads).then(() => undefined);
  return Promise.allSettled(loads).then((results) => {
    for (const result of results) {
      if (result.status === 'rejected') {
        // Interactive preview renders with fallback faces rather than blanking the player canvas.
        console.warn('[TimelineReadinessGate] font preload degraded in preview:', result.reason);
      }
    }
  });
}

export function collectReferencedFontAssetIds(state: TimelineState): string[] {
  const ids = new Set<string>();
  const scan = (value: unknown, depth = 0): void => {
    if (!value || typeof value !== 'object' || depth > 10) return;
    if (Array.isArray(value)) { value.forEach((entry) => scan(entry, depth + 1)); return; }
    for (const [key, child] of Object.entries(value)) {
      if (key === 'fontAssetId' && typeof child === 'string' && child) ids.add(child);
      else if (child && typeof child === 'object') scan(child, depth + 1);
    }
  };
  for (const item of state.items) if (item.kind === 'text' || item.kind === 'motion-graphic') scan(item.props);
  const captions = captionTrackEntries(state).map((entry) => entry.captions);
  if (!captions.length && state.captions) captions.push(state.captions);
  for (const config of captions) if (config?.enabled) scan(config);
  return [...ids];
}
