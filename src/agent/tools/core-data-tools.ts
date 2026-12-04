import type { AgentContext } from '../context';
import { prepareTextPropPatch, validateTextClipProps } from '../../editor/textStyles';
import {
  ASPECT_PRESETS,
  captionsOnTrack,
  resolveTrackId,
  timelineDuration,
  timelineTrackIds,
  trackAlias,
  trackKind,
  type AspectFit,
} from '../../editor/types';
import { projectTimelineItem } from './timeline-item-projection';

type Args = Record<string, unknown>;

export const CORE_DATA_TOOL_NAMES = new Set([
  'read_timeline',
  'update_item_props',
  'move_item',
  'set_item_timing',
  'duplicate_item',
  'remove_item',
  'split_item',
  'clear_timeline',
  'set_aspect_ratio',
]);

function findItem(ctx: AgentContext, itemId: unknown) {
  const id = String(itemId ?? '');
  if (!id) return null;
  return ctx.getState().items.find((item) => item.id === id || item.id.startsWith(id)) ?? null;
}

function readTimeline(args: Args, ctx: AgentContext): unknown {
  const state = ctx.getState();
  const doc = ctx.getDoc();
  const fps = state.fps || 30;
  const totalFrames = timelineDuration(state);
  const durationSeconds = Math.round((totalFrames / fps) * 1000) / 1000;

  const rawTrack = args.trackId ?? args.track;
  let filterTrackId: string | null = null;
  if (rawTrack !== undefined && rawTrack !== null && String(rawTrack).trim() !== '') {
    filterTrackId = resolveTrackId(state, rawTrack);
    if (!filterTrackId) return { error: `no track ${String(rawTrack)}` };
  }

  const fromFrameArg = typeof args.fromFrame === 'number' && Number.isFinite(args.fromFrame)
    ? Math.max(0, Math.round(args.fromFrame))
    : typeof args.fromSeconds === 'number' && Number.isFinite(args.fromSeconds)
      ? Math.max(0, Math.round(args.fromSeconds * fps))
      : null;
  const toFrameArg = typeof args.toFrame === 'number' && Number.isFinite(args.toFrame)
    ? Math.max(0, Math.round(args.toFrame))
    : typeof args.toSeconds === 'number' && Number.isFinite(args.toSeconds)
      ? Math.max(0, Math.round(args.toSeconds * fps))
      : null;
  const summaryOnly = args.summaryOnly === true;
  const hasFilter = summaryOnly || filterTrackId !== null || fromFrameArg !== null || toFrameArg !== null;

  const filteredItems = summaryOnly
    ? []
    : state.items.filter((item) => {
        if (filterTrackId && item.track !== filterTrackId) return false;
        const itemEnd = item.startFrame + item.durationInFrames;
        if (fromFrameArg !== null && itemEnd <= fromFrameArg) return false;
        if (toFrameArg !== null && item.startFrame >= toFrameArg) return false;
        return true;
      });
  const keptItemIds = new Set(filteredItems.map((item) => item.id));
  const filteredTransitions = summaryOnly
    ? []
    : (state.transitions ?? []).filter((transition) => {
        if (filterTrackId && transition.trackId !== filterTrackId) return false;
        if (hasFilter && !keptItemIds.has(transition.incomingItemId) && !keptItemIds.has(transition.outgoingItemId)) {
          return false;
        }
        return true;
      });

  return {
    timelineId: doc.activeTimelineId,
    fps: state.fps,
    width: state.width,
    height: state.height,
    totalFrames,
    durationSeconds,
    totalItemCount: state.items.length,
    captionsHidden: state.captionsHidden === true,
    ...(hasFilter ? { filtered: true, returnedItemCount: filteredItems.length } : {}),
    ...(summaryOnly ? { summaryOnly: true } : {}),
    tracks: timelineTrackIds(state).map((id) => {
      const config = state.tracks?.[id] ?? {};
      const kind = trackKind(state, id);
      return {
        id,
        alias: trackAlias(state, id),
        trackType: kind,
        name: config.name ?? null,
        locked: config.locked ?? false,
        hidden: kind === 'caption' ? !captionsOnTrack(state, id)?.enabled : (config.hidden ?? false),
        muted: config.muted ?? false,
        clipCount: state.items.filter((item) => item.track === id).length,
      };
    }),
    items: filteredItems.map((item) => ({
      ...projectTimelineItem(item, state, doc.assets),
      props: item.props,
      zoom: item.zoom ?? null,
      effects: (item.effects ?? []).map((effect) => ({
        effectId: effect.id,
        assetId: effect.assetId,
        overrides: effect.overrides ?? {},
      })),
    })),
    transitions: filteredTransitions.map((transition) => ({
      id: transition.id,
      type: transition.type,
      assetId: `builtin:tr-${transition.type}`,
      durationInFrames: transition.durationInFrames,
      outgoingItemId: transition.outgoingItemId,
      incomingItemId: transition.incomingItemId,
      trackId: transition.trackId,
      ...(transition.direction ? { direction: transition.direction } : {}),
      ...(transition.originX !== undefined ? { originX: transition.originX } : {}),
      ...(transition.originY !== undefined ? { originY: transition.originY } : {}),
      ...(transition.lineColor ? { lineColor: transition.lineColor } : {}),
      ...(transition.lineWidthPx !== undefined ? { lineWidthPx: transition.lineWidthPx } : {}),
    })),
  };
}

function setItemTiming(args: Args, ctx: AgentContext): unknown {
  const item = findItem(ctx, args.itemId);
  if (!item) return { error: `no item ${args.itemId}` };
  if (args.startFrame !== undefined || args.durationInFrames !== undefined) {
    ctx.commands.setItemTiming(item.id, {
      startFrame: args.startFrame as number,
      durationInFrames: args.durationInFrames as number,
      ripple: args.ripple === true,
    });
  }
  const fps = ctx.getState().fps;
  const toFrames = (value: unknown) => typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.round(value * fps))
    : undefined;
  const fadeInFrames = toFrames(args.fadeInSeconds);
  const fadeOutFrames = toFrames(args.fadeOutSeconds);
  if (fadeInFrames !== undefined || fadeOutFrames !== undefined) {
    ctx.commands.setItemFade(item.id, { fadeInFrames, fadeOutFrames });
  }
  return {
    ok: true,
    itemId: item.id,
    ripple: args.ripple === true,
    ...(fadeInFrames !== undefined ? { fadeInFrames } : {}),
    ...(fadeOutFrames !== undefined ? { fadeOutFrames } : {}),
  };
}

function mutateItem(name: string, args: Args, ctx: AgentContext): unknown {
  if (name === 'set_item_timing') return setItemTiming(args, ctx);
  const item = findItem(ctx, args.itemId);
  if (!item) return { error: `no item ${args.itemId}` };
  if (name === 'update_item_props') {
    const rawProps = (args.props ?? {}) as Args;
    let nextProps = rawProps;
    if (item.kind === 'text') {
      const err = validateTextClipProps(rawProps);
      if (err) return { error: err };
      nextProps = prepareTextPropPatch(item.props, rawProps);
    }
    ctx.commands.updateItemProps(item.id, nextProps);
    return { ok: true, itemId: item.id, updated: Object.keys(nextProps) };
  }
  if (name === 'move_item') {
    const kind = item.kind === 'audio' ? 'audio' : 'video';
    const track = args.track === undefined ? undefined : resolveTrackId(ctx.getState(), args.track, kind);
    if (args.track !== undefined && !track) return { error: `no compatible track ${args.track}` };
    ctx.commands.moveItem(item.id, { track: track ?? undefined, startFrame: args.startFrame as number });
    return { ok: true, itemId: item.id };
  }
  if (name === 'duplicate_item') ctx.commands.duplicateItem(item.id);
  else if (name === 'remove_item' && args.ripple === true) ctx.commands.rippleDeleteItem(item.id);
  else if (name === 'remove_item') ctx.commands.removeItem(item.id);
  else if (name === 'split_item') ctx.commands.splitItem(item.id, Number(args.atFrame));
  if (name === 'duplicate_item') return { ok: true, duplicated: item.name };
  if (name === 'remove_item') return { ok: true, removed: item.name, ripple: args.ripple === true };
  return { ok: true, itemId: item.id };
}

function mutateProject(name: string, args: Args, ctx: AgentContext): unknown {
  if (name === 'clear_timeline') {
    ctx.commands.clearTimeline();
    return { ok: true };
  }
  const preset = ASPECT_PRESETS.find((candidate) => candidate.label === String(args.ratio));
  if (!preset) return { error: `unknown ratio ${args.ratio}` };
  const fit = (args.fit as AspectFit) ?? ctx.getState().fit ?? 'contain';
  ctx.commands.setAspect(preset.width, preset.height, fit);
  return { ok: true, ratio: preset.label, width: preset.width, height: preset.height, fit };
}

export function execCoreDataTool(name: string, args: Args, ctx: AgentContext): unknown | undefined {
  if (name === 'read_timeline') return readTimeline(args, ctx);
  if (name === 'clear_timeline' || name === 'set_aspect_ratio') return mutateProject(name, args, ctx);
  if ([
    'update_item_props',
    'move_item',
    'set_item_timing',
    'duplicate_item',
    'remove_item',
    'split_item',
  ].includes(name)) return mutateItem(name, args, ctx);
  return undefined;
}
