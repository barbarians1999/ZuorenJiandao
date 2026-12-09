import type { TimelineItem } from './types';

export const UNIVERSAL_TEXTURE_FX_IDS = new Set<string>([
  'builtin:fx-film-grain',
  'builtin:fx-halftone-print',
  'builtin:fx-archival-vignette',
  'builtin:fx-ink-roughen',
]);

export function isUniversalTextureFxId(assetId: string): boolean {
  return UNIVERSAL_TEXTURE_FX_IDS.has(assetId);
}

export function isUniversalTextureFxEligibleItem(item: Pick<TimelineItem, 'kind'>): boolean {
  return item.kind !== 'audio' && item.kind !== 'mosaic';
}

export function isNonRasterUniversalTextureFxItem(item: Pick<TimelineItem, 'kind'>): boolean {
  return item.kind !== 'video' && item.kind !== 'image' && item.kind !== 'audio' && item.kind !== 'mosaic';
}

export interface UniversalTextureEffectEntry {
  id: string;
  assetId:
    | 'builtin:fx-film-grain'
    | 'builtin:fx-halftone-print'
    | 'builtin:fx-archival-vignette'
    | 'builtin:fx-ink-roughen';
  overrides: Record<string, number | number[]>;
}

/** Extract built-in print/film texture effects that need CSS/SVG layer rendering on non-raster items. */
export function extractUniversalTextureEffects(
  item: Pick<TimelineItem, 'kind' | 'effects'>,
): UniversalTextureEffectEntry[] {
  if (!isNonRasterUniversalTextureFxItem(item) || !item.effects?.length) return [];
  const out: UniversalTextureEffectEntry[] = [];
  for (const fx of item.effects) {
    if (!UNIVERSAL_TEXTURE_FX_IDS.has(fx.assetId)) continue;
    out.push({
      id: fx.id,
      assetId: fx.assetId as UniversalTextureEffectEntry['assetId'],
      overrides: fx.overrides ?? {},
    });
  }
  return out;
}

export function hasActiveUniversalTextureFx(
  item: Partial<Pick<TimelineItem, 'kind' | 'effects'>>,
): boolean {
  if (!item.kind || !item.effects?.length || !isNonRasterUniversalTextureFxItem({ kind: item.kind })) {
    return false;
  }
  return item.effects.some((fx) => UNIVERSAL_TEXTURE_FX_IDS.has(fx.assetId));
}
