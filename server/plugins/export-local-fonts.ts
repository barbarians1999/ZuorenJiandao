import { resolve } from 'node:path';
import { createDesktopFontLibrary } from '../../desktop/font-library.ts';
import { fontAssetMetadata, type DesktopFontFace } from '../../shared/desktop-fonts.ts';
import type { CaptionsData } from '../../src/captions/types.ts';
import type { MediaAsset } from '../../src/editor/mediaTypes.ts';
import type { ProjectDoc, TimelineItem, TimelineState } from '../../src/editor/types.ts';
import { matchDesktopFontFace, matchFontAsset } from '../../src/fonts/fontLookup.ts';
import {
  expandCatalogFontQueries,
  getGoogleFontCatalogEntry,
  isGenericFontFamily,
  resolveCanonicalFamily,
} from '../../src/fonts/googleFontCatalog.ts';
import { findLocalFont } from '../../src/fonts/localFonts.ts';
import { uploadDir } from '../media-dir.ts';

type FontLibrary = ReturnType<typeof createDesktopFontLibrary>;

export interface ResolveExportLocalFontsOptions {
  uploadDirectory?: string;
  fontLibrary?: FontLibrary;
  enableSystemFonts?: boolean;
  signal?: AbortSignal;
}

const cachedLibraries = new Map<string, FontLibrary>();

function getFontLibrary(directory: string): FontLibrary {
  const key = resolve(directory);
  let lib = cachedLibraries.get(key);
  if (!lib) {
    lib = createDesktopFontLibrary({ directory: () => key });
    cachedLibraries.set(key, lib);
  }
  return lib;
}

function isTimelineLike(value: unknown): value is TimelineState {
  return Boolean(value && typeof value === 'object' && Array.isArray((value as TimelineState).items));
}

function isProjectDocLike(value: unknown): value is ProjectDoc {
  return Boolean(value && typeof value === 'object' && Array.isArray((value as ProjectDoc).timelines));
}

function numericWeight(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 400;
}

function shouldResolveLocalFont(fontFamily: unknown, fontAssetId: unknown): fontFamily is string {
  if (typeof fontFamily !== 'string' || !fontFamily.trim()) return false;
  if (typeof fontAssetId === 'string' && fontAssetId.trim()) return false;
  const primary = fontFamily.split(',')[0]?.trim().replace(/^["']|["']$/g, '') ?? '';
  if (!primary || isGenericFontFamily(primary) || findLocalFont(primary)) return false;
  return getGoogleFontCatalogEntry(primary) !== undefined;
}

interface ResolvedFontBind {
  fontFamily: string;
  fontAssetId: string;
  asset: MediaAsset;
}

async function resolveFontBinding(
  rawFamily: string,
  preferredWeight: number,
  projectAssets: readonly MediaAsset[],
  importedAssets: readonly MediaAsset[] | null,
  getSystemFaces: () => Promise<readonly DesktopFontFace[]>,
  fontLibrary: FontLibrary,
  addedAssets: Map<string, MediaAsset>,
): Promise<ResolvedFontBind | null> {
  const queries = expandCatalogFontQueries(rawFamily);
  const currentAssets = addedAssets.size
    ? [...projectAssets, ...addedAssets.values()]
    : projectAssets;

  for (const query of queries) {
    const hit = matchFontAsset(currentAssets, query, preferredWeight);
    const meta = hit ? fontAssetMetadata(hit) : null;
    if (hit && meta) {
      return { fontFamily: meta.family, fontAssetId: hit.id, asset: hit };
    }
  }

  if (importedAssets?.length) {
    for (const query of queries) {
      const hit = matchFontAsset(importedAssets, query, preferredWeight);
      const meta = hit ? fontAssetMetadata(hit) : null;
      if (hit && meta) {
        addedAssets.set(hit.id, hit);
        return { fontFamily: meta.family, fontAssetId: hit.id, asset: hit };
      }
    }
  }

  const systemFaces = await getSystemFaces();
  if (systemFaces.length) {
    for (const query of queries) {
      const face = matchDesktopFontFace(systemFaces, query, preferredWeight);
      if (face) {
        const asset = await fontLibrary.materializeFont(face.faceId);
        const meta = fontAssetMetadata(asset);
        if (meta) {
          addedAssets.set(asset.id, asset);
          return { fontFamily: meta.family, fontAssetId: asset.id, asset };
        }
      }
    }
  }

  return null;
}

function timelineHasCandidateGoogleFont(state: TimelineState): boolean {
  for (const item of state.items) {
    if (item.kind !== 'text' && item.kind !== 'motion-graphic') continue;
    const props = item.props as Record<string, unknown> | undefined;
    if (props && shouldResolveLocalFont(props.fontFamily, props.fontAssetId)) return true;
  }
  const captionsList: Array<CaptionsData | undefined> = [];
  if (state.captions?.enabled) captionsList.push(state.captions);
  for (const track of Object.values(state.tracks ?? {})) {
    if (track?.captions?.enabled) captionsList.push(track.captions);
  }
  for (const captions of captionsList) {
    if (!captions) continue;
    if (shouldResolveLocalFont(captions.styleOverride?.fontFamily, captions.styleOverride?.fontAssetId)) return true;
    for (const entry of captions.sourceEntries ?? []) {
      if (shouldResolveLocalFont(entry.style?.fontFamily, entry.style?.fontAssetId)) return true;
    }
    for (const font of Object.values(captions.cueFonts ?? {})) {
      if (shouldResolveLocalFont(font?.fontFamily, font?.fontAssetId)) return true;
    }
  }
  return false;
}

/**
 * Upgrade unbound Google-catalog font names on an export snapshot to matching locally imported
 * or system-installed font assets so exports never hit the network when the font already exists locally.
 * Never mutates the input snapshot.
 */
export async function resolveExportLocalFonts<Value>(
  snapshot: Value,
  options: ResolveExportLocalFontsOptions = {},
): Promise<Value> {
  options.signal?.throwIfAborted();
  const timelines: TimelineState[] = isProjectDocLike(snapshot)
    ? snapshot.timelines
    : isTimelineLike(snapshot)
      ? [snapshot]
      : [];
  if (!timelines.length || !timelines.some(timelineHasCandidateGoogleFont)) {
    return snapshot;
  }

  const activeUploadDir = options.uploadDirectory ?? uploadDir();
  const fontLibrary = options.fontLibrary ?? getFontLibrary(activeUploadDir);
  const enableSystemFonts = options.enableSystemFonts ?? (
    options.fontLibrary
      ? true
      : options.uploadDirectory === undefined ||
        resolve(options.uploadDirectory) === resolve(uploadDir()) ||
        process.env.CC_ENABLE_EXPORT_SYSTEM_FONTS === '1'
  );

  const projectAssets: readonly MediaAsset[] = isProjectDocLike(snapshot)
    ? snapshot.assets ?? []
    : isTimelineLike(snapshot)
      ? snapshot.assets ?? []
      : [];

  let importedAssets: readonly MediaAsset[] | null = null;
  try {
    importedAssets = await fontLibrary.listImportedFonts();
  } catch {
    importedAssets = [];
  }
  options.signal?.throwIfAborted();

  let systemFacesCache: readonly DesktopFontFace[] | null = null;
  const getSystemFaces = async (): Promise<readonly DesktopFontFace[]> => {
    if (!enableSystemFonts) return [];
    if (systemFacesCache) return systemFacesCache;
    try {
      const res = await fontLibrary.listSystemFonts(false);
      systemFacesCache = res.faces;
    } catch {
      systemFacesCache = [];
    }
    return systemFacesCache;
  };

  const addedAssets = new Map<string, MediaAsset>();
  const resolutionCache = new Map<string, Promise<ResolvedFontBind | null>>();

  const resolveOnce = (fontFamily: string, weight: number): Promise<ResolvedFontBind | null> => {
    const canonical = resolveCanonicalFamily(fontFamily) ?? fontFamily.trim().toLowerCase();
    const key = `${canonical.toLowerCase()}\0${weight}`;
    let pending = resolutionCache.get(key);
    if (!pending) {
      pending = resolveFontBinding(
        fontFamily,
        weight,
        projectAssets,
        importedAssets,
        getSystemFaces,
        fontLibrary,
        addedAssets,
      );
      resolutionCache.set(key, pending);
    }
    return pending;
  };

  const rewriteCaptions = async (captions: CaptionsData | undefined): Promise<CaptionsData | undefined> => {
    if (!captions?.enabled) return captions;
    let changed = false;
    let nextStyleOverride = captions.styleOverride;
    if (nextStyleOverride && shouldResolveLocalFont(nextStyleOverride.fontFamily, nextStyleOverride.fontAssetId)) {
      const bound = await resolveOnce(nextStyleOverride.fontFamily, numericWeight(nextStyleOverride.fontWeight));
      if (bound) {
        nextStyleOverride = { ...nextStyleOverride, fontFamily: bound.fontFamily, fontAssetId: bound.fontAssetId };
        changed = true;
      }
    }

    let nextSourceEntries = captions.sourceEntries;
    if (nextSourceEntries?.length) {
      const rewrittenEntries = await Promise.all(nextSourceEntries.map(async (entry) => {
        if (!entry.style || !shouldResolveLocalFont(entry.style.fontFamily, entry.style.fontAssetId)) return entry;
        const bound = await resolveOnce(entry.style.fontFamily, numericWeight(entry.style.fontWeight));
        if (!bound) return entry;
        changed = true;
        return { ...entry, style: { ...entry.style, fontFamily: bound.fontFamily, fontAssetId: bound.fontAssetId } };
      }));
      if (changed) nextSourceEntries = rewrittenEntries;
    }

    let nextCueFonts = captions.cueFonts;
    if (nextCueFonts && Object.keys(nextCueFonts).length) {
      const outCueFonts: Record<string, typeof nextCueFonts[string]> = {};
      let cueChanged = false;
      for (const [cueKey, font] of Object.entries(nextCueFonts)) {
        if (font && shouldResolveLocalFont(font.fontFamily, font.fontAssetId)) {
          const bound = await resolveOnce(font.fontFamily, 400);
          if (bound) {
            outCueFonts[cueKey] = { ...font, fontFamily: bound.fontFamily, fontAssetId: bound.fontAssetId };
            cueChanged = true;
            continue;
          }
        }
        outCueFonts[cueKey] = font;
      }
      if (cueChanged) {
        nextCueFonts = outCueFonts;
        changed = true;
      }
    }

    if (!changed) return captions;
    return {
      ...captions,
      ...(nextStyleOverride ? { styleOverride: nextStyleOverride } : {}),
      ...(nextSourceEntries ? { sourceEntries: nextSourceEntries } : {}),
      ...(nextCueFonts ? { cueFonts: nextCueFonts } : {}),
    };
  };

  const rewriteTimeline = async (tl: TimelineState): Promise<TimelineState> => {
    let tlChanged = false;
    const nextItems = await Promise.all(tl.items.map(async (item): Promise<TimelineItem> => {
      if (item.kind !== 'text' && item.kind !== 'motion-graphic') return item;
      const props = item.props as Record<string, unknown> | undefined;
      if (!props || !shouldResolveLocalFont(props.fontFamily, props.fontAssetId)) return item;
      const bound = await resolveOnce(props.fontFamily, numericWeight(props.fontWeight));
      if (!bound) return item;
      tlChanged = true;
      return {
        ...item,
        props: {
          ...props,
          fontFamily: bound.fontFamily,
          fontAssetId: bound.fontAssetId,
        },
      } as TimelineItem;
    }));

    const nextCaptions = await rewriteCaptions(tl.captions ?? undefined);
    if (nextCaptions !== (tl.captions ?? undefined)) tlChanged = true;

    let nextTracks = tl.tracks;
    if (nextTracks) {
      const rewrittenTracks: Record<string, NonNullable<typeof nextTracks>[string]> = {};
      let tracksChanged = false;
      for (const [trackId, trackMeta] of Object.entries(nextTracks)) {
        if (!trackMeta?.captions) {
          rewrittenTracks[trackId] = trackMeta;
          continue;
        }
        const updatedCaptions = await rewriteCaptions(trackMeta.captions);
        if (updatedCaptions !== trackMeta.captions) {
          tracksChanged = true;
          rewrittenTracks[trackId] = { ...trackMeta, captions: updatedCaptions ?? null };
        } else {
          rewrittenTracks[trackId] = trackMeta;
        }
      }
      if (tracksChanged) {
        nextTracks = rewrittenTracks;
        tlChanged = true;
      }
    }

    if (!tlChanged) return tl;
    return {
      ...tl,
      items: nextItems,
      ...(nextCaptions !== undefined ? { captions: nextCaptions } : {}),
      ...(nextTracks !== tl.tracks ? { tracks: nextTracks } : {}),
    };
  };

  if (isProjectDocLike(snapshot)) {
    const nextTimelines = await Promise.all(snapshot.timelines.map(async (tl) => {
      const updated = await rewriteTimeline(tl);
      return updated as typeof tl;
    }));
    const anyChanged = nextTimelines.some((tl, idx) => tl !== snapshot.timelines[idx]) || addedAssets.size > 0;
    if (!anyChanged) return snapshot;
    const mergedAssets = addedAssets.size
      ? [...(snapshot.assets ?? []), ...[...addedAssets.values()].filter((a) => !(snapshot.assets ?? []).some((e) => e.id === a.id))]
      : snapshot.assets;
    return {
      ...snapshot,
      assets: mergedAssets,
      timelines: nextTimelines,
    };
  }

  if (isTimelineLike(snapshot)) {
    const updated = await rewriteTimeline(snapshot);
    if (updated === snapshot && addedAssets.size === 0) return snapshot;
    const mergedAssets = addedAssets.size
      ? [...(snapshot.assets ?? []), ...[...addedAssets.values()].filter((a) => !(snapshot.assets ?? []).some((e) => e.id === a.id))]
      : snapshot.assets;
    return {
      ...updated,
      ...(mergedAssets ? { assets: mergedAssets } : {}),
    } as Value;
  }

  return snapshot;
}
