export { TRACK_TOOL_SCHEMAS, TRACK_TOOL_NAMES } from './schemas/track-tools';
import type { AgentContext } from '../context';
import { captionsOnTrack, resolveTrackId, timelineTrackIds, trackAlias, trackKind, type TimelineState, type TrackFlags, type TrackId, type TrackKind, type TrackRole, type TrackUpdate } from '../../editor/types';

type Args = Record<string, unknown>;

function payload(value: unknown): Args | { error: string } {
  if (value === undefined || value === null || value === '') return {};
  if (typeof value === 'object' && !Array.isArray(value)) return value as Args;
  if (typeof value !== 'string') return { error: 'json must be a JSON object string' };
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Args : { error: 'json must decode to an object' };
  } catch (error) {
    return { error: `invalid json: ${error instanceof Error ? error.message : String(error)}` };
  }
}

function describe(state: TimelineState, id: TrackId) {
  const alias = trackAlias(state, id);
  const config = state.tracks?.[id] ?? {};
  const kind = trackKind(state, id);
  return {
    id,
    alias,
    trackType: kind,
    order: Math.max(0, Number(alias.slice(1)) - 1),
    name: config.name ?? null,
    hidden: kind === 'caption' ? !captionsOnTrack(state, id)?.enabled : config.hidden ?? false,
    muted: config.muted ?? false,
    soloed: config.soloed ?? false,
    locked: config.locked ?? false,
    role: config.role ?? null,
    audioRouting: config.audioRouting ?? null,
    clips: state.items.filter((item) => item.track === id).length,
  };
}

const list = (state: TimelineState) => timelineTrackIds(state).map((id) => describe(state, id));

async function waitForTracks(ctx: AgentContext, ids: TrackId[]): Promise<TimelineState> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const state = ctx.getState();
    const known = new Set(timelineTrackIds(state));
    if (ids.every((id) => known.has(id))) return state;
    await new Promise<void>((resolve) => {
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
      else setTimeout(resolve, 0);
    });
  }
  return ctx.getState();
}

function clampRoutingNum(raw: unknown, lo: number, hi: number): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.max(lo, Math.min(hi, raw)) : undefined;
}

function parseTrackAudioRouting(state: TimelineState, data: Args): { routing?: TrackUpdate['audioRouting']; error?: string } {
  const rawRouting = data.audioRouting && typeof data.audioRouting === 'object' && !Array.isArray(data.audioRouting)
    ? (data.audioRouting as Args)
    : undefined;
  const merged: Args = {
    ...(rawRouting ?? {}),
    ...(data.duckByTrack !== undefined ? { duckByTrack: data.duckByTrack } : {}),
    ...(data.duckDepthDb !== undefined ? { duckDepthDb: data.duckDepthDb } : {}),
    ...(data.duckDb !== undefined ? { duckDb: data.duckDb } : {}),
    ...(data.duckAttackMs !== undefined ? { duckAttackMs: data.duckAttackMs } : {}),
    ...(data.duckReleaseMs !== undefined ? { duckReleaseMs: data.duckReleaseMs } : {}),
    ...(data.gainDb !== undefined ? { gainDb: data.gainDb } : {}),
  };
  if (!Object.keys(merged).length) return {};
  const out: NonNullable<TrackUpdate['audioRouting']> = {};
  const depthRaw = merged.duckDepthDb !== undefined ? merged.duckDepthDb : merged.duckDb;
  if (depthRaw === null) out.duckDepthDb = null;
  else {
    const d = clampRoutingNum(depthRaw, -60, 0);
    if (d !== undefined) out.duckDepthDb = d;
  }
  if (merged.gainDb === null) out.gainDb = null;
  else {
    const g = clampRoutingNum(merged.gainDb, -60, 12);
    if (g !== undefined) out.gainDb = g;
  }
  if (merged.duckByTrack === null || merged.duckByTrack === '') {
    out.duckByTrack = null;
  } else if (typeof merged.duckByTrack === 'string') {
    const target = resolveTrackId(state, merged.duckByTrack);
    if (!target) return { error: `audioRouting.duckByTrack track not found: ${merged.duckByTrack}` };
    out.duckByTrack = target;
  } else if (merged.duckByTrack !== undefined) {
    return { error: 'audioRouting.duckByTrack must be a track id/alias (e.g. "A1") or null' };
  }
  if (merged.duckAttackMs === null) out.duckAttackMs = null;
  else {
    const a = clampRoutingNum(merged.duckAttackMs, 10, 2000);
    if (a !== undefined) out.duckAttackMs = Math.round(a);
  }
  if (merged.duckReleaseMs === null) out.duckReleaseMs = null;
  else {
    const r = clampRoutingNum(merged.duckReleaseMs, 20, 4000);
    if (r !== undefined) out.duckReleaseMs = Math.round(r);
  }
  return { routing: Object.keys(out).length ? out : undefined };
}

export async function execTrackTool(name: string, args: Args, ctx: AgentContext): Promise<unknown> {
  if (name !== 'edit_track') return { error: `unknown tool ${name}` };
  const state = ctx.getState();
  const rawAction = String(args.action ?? '').trim();
  const action = rawAction === 'add' ? 'create' : rawAction === 'rename' ? 'update' : rawAction;
  switch (action) {
    case 'list':
      return list(state);

    case 'create': {
      const parsed = payload(args.json);
      if ('error' in parsed) return parsed;
      const data: Args = {
        ...parsed,
        ...(parsed.trackType === undefined && (args.trackType ?? args.kind) !== undefined ? { trackType: args.trackType ?? args.kind } : {}),
        ...(parsed.name === undefined && args.name !== undefined ? { name: args.name } : {}),
        ...(parsed.count === undefined && args.count !== undefined ? { count: args.count } : {}),
        ...(parsed.order === undefined && args.order !== undefined ? { order: args.order } : {}),
        ...(parsed.role === undefined && args.role !== undefined ? { role: args.role } : {}),
        ...(parsed.audioRouting === undefined && args.audioRouting !== undefined ? { audioRouting: args.audioRouting } : {}),
      };
      const kind = data.trackType as TrackKind;
      if (kind !== 'video' && kind !== 'audio' && kind !== 'caption') return { error: 'create requires json.trackType = video, audio, or caption' };
      const count = Math.max(1, Math.min(32, Math.round(Number(data.count) || 1)));
      const role = data.role === 'anchor' || data.role === 'follower' ? data.role as TrackRole : undefined;
      const parsedRouting = parseTrackAudioRouting(state, data);
      if (parsedRouting.error) return { error: parsedRouting.error };
      const createRouting: TrackUpdate['audioRouting'] | undefined = parsedRouting.routing ? {
        ...(typeof parsedRouting.routing.duckDepthDb === 'number' ? { duckDepthDb: parsedRouting.routing.duckDepthDb } : {}),
        ...(typeof parsedRouting.routing.gainDb === 'number' ? { gainDb: parsedRouting.routing.gainDb } : {}),
        ...(typeof parsedRouting.routing.duckByTrack === 'string' ? { duckByTrack: parsedRouting.routing.duckByTrack } : {}),
        ...(typeof parsedRouting.routing.duckAttackMs === 'number' ? { duckAttackMs: parsedRouting.routing.duckAttackMs } : {}),
        ...(typeof parsedRouting.routing.duckReleaseMs === 'number' ? { duckReleaseMs: parsedRouting.routing.duckReleaseMs } : {}),
      } : undefined;
      const created: TrackId[] = [];
      for (let index = 0; index < count; index++) {
        created.push(ctx.commands.createTrack(kind, {
          name: typeof data.name === 'string' ? data.name : undefined,
          role,
          order: typeof data.order === 'number' ? Math.round(data.order) + index : undefined,
          audioRouting: createRouting && Object.keys(createRouting).length ? createRouting as TrackFlags['audioRouting'] : undefined,
        }));
      }
      const after = await waitForTracks(ctx, created);
      return { ok: true, created: created.map((id) => describe(after, id)), tracks: list(after) };
    }

    case 'update': {
      const id = resolveTrackId(state, args.trackId);
      if (!id) return { error: `no track ${args.trackId}`, tracks: list(state) };
      const parsed = payload(args.json);
      if ('error' in parsed) return parsed;
      const data: Args = {
        ...parsed,
        ...(parsed.order === undefined && args.order !== undefined ? { order: args.order } : {}),
        ...(parsed.hidden === undefined && args.hidden !== undefined ? { hidden: args.hidden } : {}),
        ...(parsed.muted === undefined && args.muted !== undefined ? { muted: args.muted } : {}),
        ...(parsed.soloed === undefined && args.soloed !== undefined ? { soloed: args.soloed } : {}),
        ...(parsed.locked === undefined && args.locked !== undefined ? { locked: args.locked } : {}),
        ...(parsed.name === undefined && args.name !== undefined ? { name: args.name } : {}),
        ...(parsed.role === undefined && args.role !== undefined ? { role: args.role } : {}),
        ...(parsed.audioRouting === undefined && args.audioRouting !== undefined ? { audioRouting: args.audioRouting } : {}),
      };
      const patch: TrackUpdate = {};
      if (typeof data.order === 'number') patch.order = Math.round(data.order);
      if (typeof data.hidden === 'boolean') patch.hidden = data.hidden;
      if (typeof data.muted === 'boolean') patch.muted = data.muted;
      if (typeof data.soloed === 'boolean') patch.soloed = data.soloed;
      if (typeof data.locked === 'boolean') patch.locked = data.locked;
      if (typeof data.name === 'string') patch.name = data.name.trim();
      if (data.role === null || data.role === 'anchor' || data.role === 'follower') patch.role = data.role as TrackRole | null;
      const parsedRouting = parseTrackAudioRouting(state, data);
      if (parsedRouting.error) return { error: parsedRouting.error };
      if (parsedRouting.routing) patch.audioRouting = parsedRouting.routing;
      if (!Object.keys(patch).length) return { error: 'update json must include order, hidden, muted, soloed, locked, name, role, or audioRouting' };
      ctx.commands.updateTrack(id, patch);
      const after = ctx.getState();
      return { ok: true, track: describe(after, id), tracks: list(after) };
    }

    case 'delete': {
      const refs = Array.isArray(args.trackIds) && args.trackIds.length ? args.trackIds : [args.trackId];
      const ids = refs.map((ref) => resolveTrackId(state, ref));
      if (ids.some((id) => !id)) return { error: 'one or more tracks do not exist', tracks: list(state) };
      const unique = [...new Set(ids as TrackId[])];
      const busy = unique.filter((id) => state.items.some((item) => item.track === id)
        || (state.transitions ?? []).some((transition) => transition.trackId === id)
        || !!captionsOnTrack(state, id));
      if (busy.length) return { error: 'track is not empty', tracks: busy.map((id) => describe(state, id)) };
      ctx.commands.deleteTracks(unique);
      return { ok: true, deleted: unique, tracks: list(ctx.getState()) };
    }

    case 'tighten': {
      const id = resolveTrackId(state, args.trackId);
      if (!id) return { error: `no track ${args.trackId}`, tracks: list(state) };
      if (trackKind(state, id) === 'caption') return { error: 'caption tracks do not contain media clips' };
      if (state.tracks?.[id]?.locked) return { error: 'track is locked' };
      ctx.commands.tightenTrack(id);
      return { ok: true, track: describe(ctx.getState(), id) };
    }

    case 'reorder_items': {
      const id = resolveTrackId(state, args.trackId);
      if (!id) return { error: `no track ${args.trackId}`, tracks: list(state) };
      if (trackKind(state, id) === 'caption') return { error: 'caption tracks do not contain media clips' };
      if (state.tracks?.[id]?.locked) return { error: 'track is locked' };
      const data = payload(args.json);
      if ('error' in data) return data;
      const raw = data.itemIds ?? data.orderedIds;
      const refs = Array.isArray(raw)
        ? raw.map((v) => String(v ?? '').trim()).filter(Boolean)
        : typeof raw === 'string'
          ? raw.split(',').map((v) => v.trim()).filter(Boolean)
          : [];
      if (refs.length < 2) return { error: 'reorder_items needs json.itemIds with at least 2 clip ids' };
      const onTrack = state.items.filter((item) => item.track === id);
      const orderedIds: string[] = [];
      for (const ref of refs) {
        const hits = onTrack.filter((item) => item.id === ref || item.id.startsWith(ref));
        if (hits.length !== 1) {
          return {
            error: hits.length === 0
              ? `item ${ref} not on track ${trackAlias(state, id)}`
              : `ambiguous item prefix ${ref}`,
          };
        }
        orderedIds.push(hits[0]!.id);
      }
      const unique = new Set(orderedIds);
      if (unique.size !== orderedIds.length) return { error: 'itemIds must be unique' };
      ctx.commands.reorderTrackItems(id, orderedIds);
      const after = ctx.getState().items
        .filter((item) => item.track === id)
        .sort((a, b) => a.startFrame - b.startFrame)
        .map((item) => ({ id: item.id, startFrame: item.startFrame, durationInFrames: item.durationInFrames, name: item.name }));
      return { ok: true, action: 'reorder_items', track: trackAlias(ctx.getState(), id), orderedIds, items: after };
    }

    default:
      return { error: `unknown action ${args.action}; use list/create/update/delete/tighten/reorder_items` };
  }
}
