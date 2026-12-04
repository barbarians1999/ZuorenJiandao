import type { CaptionsData, CaptionSourceEntry } from '../captions/types.js';
import { resolveTimelineRenderPlan, sequenceGraphError } from './sequenceGraph.js';
import {
  activeTimeline,
  defaultTrackId,
  resolveTrackId,
  timelineTrackIds,
  trackEnd,
  type MediaAsset,
  type ProjectDoc,
  type Timeline,
  type TimelineItem,
  type TrackFlags,
  type TrackId,
} from './types.js';

export interface ImportSequenceFromProjectInput {
  targetDoc: ProjectDoc;
  sourceDoc: ProjectDoc;
  sourceTimelineId?: string;
  name?: string;
  insertIntoActive?: boolean;
  track?: string;
  startFrame?: number;
  uid: (prefix: string) => string;
}

export type ImportSequenceFromProjectResult =
  | {
      ok: true;
      doc: ProjectDoc;
      importedTimelineId: string;
      importedTimelineIds: string[];
      insertedItemId: string | null;
      addedAssets: number;
      reusedAssets: number;
    }
  | { ok: false; error: string };

function findSourceTimeline(sourceDoc: ProjectDoc, ref?: string): Timeline | null {
  const q = String(ref ?? '').trim();
  if (!q) return activeTimeline(sourceDoc) ?? null;
  return (
    sourceDoc.timelines.find((t) => t.id === q)
    ?? sourceDoc.timelines.find((t) => t.id.startsWith(q) || t.name === q)
    ?? null
  );
}

function collectReachableTimelines(sourceDoc: ProjectDoc, root: Timeline): Timeline[] {
  const byId = new Map(sourceDoc.timelines.map((t) => [t.id, t]));
  const reachable = new Map<string, Timeline>();
  const visit = (timeline: Timeline) => {
    if (reachable.has(timeline.id)) return;
    reachable.set(timeline.id, timeline);
    for (const item of timeline.items) {
      if (item.kind === 'sequence' && item.timelineId) {
        const child = byId.get(item.timelineId);
        if (child) visit(child);
      }
    }
  };
  visit(root);
  return [...reachable.values()];
}

function assetMatches(existing: MediaAsset, candidate: MediaAsset): boolean {
  if (existing.sourceContentHash && candidate.sourceContentHash) {
    return existing.sourceContentHash === candidate.sourceContentHash && existing.kind === candidate.kind;
  }
  return existing.kind === candidate.kind && existing.src === candidate.src;
}

function collectReferencedAssets(
  timelines: readonly Timeline[],
  sourceAssets: readonly MediaAsset[],
): MediaAsset[] {
  const byId = new Map(sourceAssets.map((a) => [a.id, a]));
  const bySrc = new Map<string, MediaAsset>();
  for (const a of sourceAssets) {
    if (a.src && !bySrc.has(a.src)) bySrc.set(a.src, a);
  }
  const picked = new Map<string, MediaAsset>();
  const pickId = (id: unknown) => {
    if (typeof id !== 'string' || !id) return;
    const asset = byId.get(id);
    if (asset) picked.set(asset.id, asset);
  };
  const pickCaptions = (captions: CaptionsData | null | undefined) => {
    if (!captions) return;
    pickId(captions.styleOverride?.fontAssetId);
    for (const entry of captions.sourceEntries ?? []) {
      pickId(entry.style?.fontAssetId);
    }
    for (const cueFont of Object.values(captions.cueFonts ?? {})) {
      pickId(cueFont?.fontAssetId);
    }
  };

  for (const tl of timelines) {
    pickCaptions(tl.captions);
    for (const flags of Object.values(tl.tracks ?? {})) {
      pickCaptions(flags?.captions);
    }
    for (const item of tl.items) {
      pickId(item.sourceAssetId);
      pickId(item.templateId);
      pickId(item.mask?.maskAssetId);
      pickId(item.props?.fontAssetId);
      if (!item.sourceAssetId && item.src) {
        const bySource = bySrc.get(item.src);
        if (bySource) picked.set(bySource.id, bySource);
      }
    }
  }
  return [...picked.values()];
}

function remapCaptionsData(
  captions: CaptionsData | null | undefined,
  itemIds: ReadonlyMap<string, string>,
  assetIds: ReadonlyMap<string, string>,
): CaptionsData | null | undefined {
  if (!captions) return captions;
  const copy = structuredClone(captions);
  if (copy.sourceItemId && itemIds.has(copy.sourceItemId)) {
    copy.sourceItemId = itemIds.get(copy.sourceItemId)!;
  }
  if (Array.isArray(copy.sources)) {
    copy.sources = copy.sources.map((id) => itemIds.get(id) ?? id);
  }
  if (copy.styleOverride?.fontAssetId && assetIds.has(copy.styleOverride.fontAssetId)) {
    copy.styleOverride = {
      ...copy.styleOverride,
      fontAssetId: assetIds.get(copy.styleOverride.fontAssetId)!,
    };
  }
  if (copy.cueFonts) {
    const nextCueFonts: NonNullable<CaptionsData['cueFonts']> = {};
    for (const [k, v] of Object.entries(copy.cueFonts)) {
      if (!v) continue;
      nextCueFonts[k] = v.fontAssetId && assetIds.has(v.fontAssetId)
        ? { ...v, fontAssetId: assetIds.get(v.fontAssetId)! }
        : v;
    }
    copy.cueFonts = nextCueFonts;
  }
  if (Array.isArray(copy.sourceEntries)) {
    copy.sourceEntries = copy.sourceEntries.map((entry): CaptionSourceEntry => {
      const nextItemId = itemIds.get(entry.itemId) ?? entry.itemId;
      const nextStyle = entry.style?.fontAssetId && assetIds.has(entry.style.fontAssetId)
        ? { ...entry.style, fontAssetId: assetIds.get(entry.style.fontAssetId)! }
        : entry.style;
      return {
        ...entry,
        itemId: nextItemId,
        ...(nextStyle ? { style: nextStyle } : {}),
      };
    });
  }
  return copy;
}

function remapItem(
  item: TimelineItem,
  trackIds: ReadonlyMap<TrackId, TrackId>,
  itemIds: ReadonlyMap<string, string>,
  timelineIds: ReadonlyMap<string, string>,
  assetIds: ReadonlyMap<string, string>,
): TimelineItem {
  const next = structuredClone(item);
  next.id = itemIds.get(item.id)!;
  next.track = trackIds.get(item.track) ?? item.track;
  if (next.mainClipId && itemIds.has(next.mainClipId)) {
    next.mainClipId = itemIds.get(next.mainClipId)!;
  }
  if (next.sourceAssetId && assetIds.has(next.sourceAssetId)) {
    next.sourceAssetId = assetIds.get(next.sourceAssetId)!;
  }
  if (next.templateId && assetIds.has(next.templateId)) {
    next.templateId = assetIds.get(next.templateId)!;
  }
  if (next.transform?.parentId && itemIds.has(next.transform.parentId)) {
    next.transform = { ...next.transform, parentId: itemIds.get(next.transform.parentId)! };
  }
  if (next.mask?.maskAssetId && assetIds.has(next.mask.maskAssetId)) {
    next.mask = { ...next.mask, maskAssetId: assetIds.get(next.mask.maskAssetId)! };
  }
  if (next.props && typeof next.props.fontAssetId === 'string' && assetIds.has(next.props.fontAssetId)) {
    next.props = { ...next.props, fontAssetId: assetIds.get(next.props.fontAssetId)! };
  }
  if (next.kind === 'sequence' && next.timelineId && timelineIds.has(next.timelineId)) {
    next.timelineId = timelineIds.get(next.timelineId)!;
  }
  return next;
}

/**
 * Pure-data importer that copies a sequence DAG (and its referenced media assets,
 * deduplicated against the target pool) from another ProjectDoc into the target
 * project, remapping all timeline, track, item, transition, linkGroup, and caption
 * IDs cleanly and optionally inserting the root sequence as a compound clip onto
 * the target project's active timeline.
 */
export function planImportSequenceFromProject(
  input: ImportSequenceFromProjectInput,
): ImportSequenceFromProjectResult {
  const { targetDoc, sourceDoc, uid } = input;
  const sourceGraphErr = sequenceGraphError(sourceDoc);
  if (sourceGraphErr) return { ok: false, error: `Source project sequence error: ${sourceGraphErr.message}` };
  const targetGraphErr = sequenceGraphError(targetDoc);
  if (targetGraphErr) return { ok: false, error: `Target project sequence error: ${targetGraphErr.message}` };

  const rootSource = findSourceTimeline(sourceDoc, input.sourceTimelineId);
  if (!rootSource) {
    return {
      ok: false,
      error: input.sourceTimelineId
        ? `Source timeline "${input.sourceTimelineId}" not found in source project`
        : 'Source project has no timelines',
    };
  }

  const reachable = collectReachableTimelines(sourceDoc, rootSource);
  const existingTimelineIds = new Set(targetDoc.timelines.map((t) => t.id));
  const timelineIds = new Map<string, string>();
  for (const tl of reachable) {
    let nextId = uid('tl');
    while (existingTimelineIds.has(nextId) || [...timelineIds.values()].includes(nextId)) {
      nextId = uid('tl');
    }
    timelineIds.set(tl.id, nextId);
  }

  // Merge referenced assets into targetDoc.assets with deduplication
  const referencedAssets = collectReferencedAssets(reachable, sourceDoc.assets ?? []);
  const nextAssets: MediaAsset[] = [...(targetDoc.assets ?? [])];
  const existingAssetIds = new Set(nextAssets.map((a) => a.id));
  const assetIds = new Map<string, string>();
  let addedAssets = 0;
  let reusedAssets = 0;
  for (const srcAsset of referencedAssets) {
    const match = nextAssets.find((existing) => assetMatches(existing, srcAsset));
    if (match) {
      assetIds.set(srcAsset.id, match.id);
      reusedAssets += 1;
      continue;
    }
    let nextAssetId = srcAsset.id;
    if (existingAssetIds.has(nextAssetId)) {
      nextAssetId = uid('asset');
      while (existingAssetIds.has(nextAssetId)) nextAssetId = uid('asset');
    }
    existingAssetIds.add(nextAssetId);
    assetIds.set(srcAsset.id, nextAssetId);
    const cloned = structuredClone(srcAsset);
    delete cloned.folderId;
    nextAssets.push({ ...cloned, id: nextAssetId });
    addedAssets += 1;
  }

  let nextOrder = targetDoc.timelines.reduce((max, t) => Math.max(max, t.order), -1);
  const importedTimelines: Timeline[] = reachable.map((source) => {
    const newTimelineId = timelineIds.get(source.id)!;
    const rawTracks = timelineTrackIds(source);
    const trackIds = new Map<TrackId, TrackId>();
    for (const trackId of rawTracks) {
      trackIds.set(trackId, uid('track'));
    }
    const itemIds = new Map<string, string>();
    for (const item of source.items) {
      itemIds.set(item.id, uid('item'));
    }

    const nextTracks: Partial<Record<TrackId, TrackFlags>> = {};
    for (const oldTrackId of rawTracks) {
      const newTrackId = trackIds.get(oldTrackId)!;
      const flags = source.tracks?.[oldTrackId];
      if (!flags) continue;
      const clonedFlags = structuredClone(flags);
      if (clonedFlags.captions !== undefined) {
        clonedFlags.captions = remapCaptionsData(clonedFlags.captions, itemIds, assetIds);
      }
      nextTracks[newTrackId] = clonedFlags;
    }

    const nextInteraction = source.interaction
      ? {
          ...structuredClone(source.interaction),
          ...(source.interaction.mainTrackId
            ? { mainTrackId: trackIds.get(source.interaction.mainTrackId) ?? source.interaction.mainTrackId }
            : {}),
          ...(source.interaction.defaultImportTracks
            ? {
                defaultImportTracks: Object.fromEntries(
                  Object.entries(source.interaction.defaultImportTracks).map(([k, v]) => [
                    k,
                    v ? trackIds.get(v) ?? v : v,
                  ]),
                ),
              }
            : {}),
        }
      : undefined;

    const nextTransitions = source.transitions?.map((tr) => ({
      ...structuredClone(tr),
      id: uid('tr'),
      trackId: trackIds.get(tr.trackId) ?? tr.trackId,
      incomingItemId: itemIds.get(tr.incomingItemId) ?? tr.incomingItemId,
      outgoingItemId: itemIds.get(tr.outgoingItemId) ?? tr.outgoingItemId,
    }));

    const nextMarkers = source.markers?.map((m) => ({
      ...structuredClone(m),
      id: uid('marker'),
      ...(m.itemId ? { itemId: itemIds.get(m.itemId) ?? m.itemId } : {}),
    }));

    const nextLinkGroups = source.linkGroups?.map((g) => ({
      ...structuredClone(g),
      id: uid('group'),
      itemIds: g.itemIds.map((id) => itemIds.get(id) ?? id),
      anchorItemId: itemIds.get(g.anchorItemId) ?? g.anchorItemId,
    }));

    const nextFoldGroups = source.foldGroups?.map((fg) => ({
      ...structuredClone(fg),
      id: uid('fold'),
      track: trackIds.get(fg.track) ?? fg.track,
      itemIds: fg.itemIds.map((id) => itemIds.get(id) ?? id),
    }));

    const nextMulticamGroups = source.multicamGroups?.map((mg) => ({
      ...structuredClone(mg),
      id: uid('mc'),
      angles: mg.angles.map((angle) => ({
        ...angle,
        itemId: itemIds.get(angle.itemId) ?? angle.itemId,
        source: remapItem(angle.source, trackIds, itemIds, timelineIds, assetIds),
      })),
    }));

    const rootName = source.id === rootSource.id && input.name?.trim()
      ? input.name.trim()
      : source.name;

    return {
      ...structuredClone(source),
      id: newTimelineId,
      name: rootName,
      order: ++nextOrder,
      selectedId: null,
      selectedIds: [],
      trackOrder: rawTracks.map((id) => trackIds.get(id)!),
      tracks: nextTracks,
      ...(nextInteraction ? { interaction: nextInteraction } : {}),
      items: source.items.map((item) => remapItem(item, trackIds, itemIds, timelineIds, assetIds)),
      ...(source.captions !== undefined ? { captions: remapCaptionsData(source.captions, itemIds, assetIds) } : {}),
      ...(nextTransitions ? { transitions: nextTransitions } : {}),
      ...(nextMarkers ? { markers: nextMarkers } : {}),
      ...(nextLinkGroups ? { linkGroups: nextLinkGroups } : {}),
      ...(nextFoldGroups ? { foldGroups: nextFoldGroups } : {}),
      ...(nextMulticamGroups ? { multicamGroups: nextMulticamGroups } : {}),
    };
  });

  const importedRootId = timelineIds.get(rootSource.id)!;
  const importedRoot = importedTimelines.find((t) => t.id === importedRootId)!;
  let finalTimelines = [...targetDoc.timelines, ...importedTimelines];
  let insertedItemId: string | null = null;

  if (input.insertIntoActive !== false) {
    const active = activeTimeline({ ...targetDoc, timelines: finalTimelines });
    const destTrack = input.track
      ? resolveTrackId(active, input.track, 'video')
      : defaultTrackId(active, 'video');
    if (!destTrack) {
      return {
        ok: false,
        error: input.track
          ? `Unknown or incompatible video track "${input.track}" in target timeline`
          : 'Target active timeline has no video track for inserting imported sequence',
      };
    }
    if (active.tracks?.[destTrack]?.locked) {
      return { ok: false, error: `Target track "${destTrack}" is locked` };
    }
    const planDuration = resolveTimelineRenderPlan(
      { ...targetDoc, assets: nextAssets, timelines: finalTimelines },
      importedRootId,
    ).durationInFrames;
    if (planDuration <= 0) {
      return { ok: false, error: `Source timeline "${rootSource.name}" is empty (0 frames) and cannot be inserted` };
    }
    const startFrame = typeof input.startFrame === 'number' && Number.isFinite(input.startFrame)
      ? Math.max(0, Math.round(input.startFrame))
      : trackEnd(active, destTrack);
    const nextSeqItemId = uid('item');
    insertedItemId = nextSeqItemId;
    const sequenceItem: TimelineItem = {
      id: nextSeqItemId,
      track: destTrack,
      startFrame,
      durationInFrames: planDuration,
      kind: 'sequence',
      timelineId: importedRootId,
      name: importedRoot.name,
      width: importedRoot.width,
      height: importedRoot.height,
      srcInFrame: 0,
      volume: 1,
    };
    finalTimelines = finalTimelines.map((t) => (
      t.id === active.id
        ? { ...t, items: [...t.items, sequenceItem], selectedId: nextSeqItemId, selectedIds: [nextSeqItemId] }
        : t
    ));
  }

  const finalDoc: ProjectDoc = {
    ...targetDoc,
    assets: nextAssets,
    timelines: finalTimelines,
  };
  const finalErr = sequenceGraphError(finalDoc);
  if (finalErr) return { ok: false, error: finalErr.message };

  return {
    ok: true,
    doc: finalDoc,
    importedTimelineId: importedRootId,
    importedTimelineIds: importedTimelines.map((t) => t.id),
    insertedItemId,
    addedAssets,
    reusedAssets,
  };
}
