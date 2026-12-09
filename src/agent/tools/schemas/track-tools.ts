import type { AgentToolSchema } from '../../tool-schema';

export const TRACK_TOOL_SCHEMAS: AgentToolSchema[] = [{
  name: 'edit_track',
  description:
    'Manage tracks. Actions: list | create | update | delete | tighten | reorder_items. '
    + 'Tracks have stable ids plus C1/C2/V1/A1 aliases that may renumber after insertion. '
    + 'create accepts json with trackType video/audio/caption, optional count/order/name/role/audioRouting. '
    + 'Each caption track owns independent caption data. update changes order/hidden/muted/soloed/locked/name/role/audioRouting — locked freezes the lane. '
    + 'audioRouting supports {gainDb?:-60..12, duckDepthDb|duckDb?:-60..0, duckByTrack?:trackId|alias|null, duckAttackMs?:10..2000, duckReleaseMs?:20..4000} for smooth sidechain ducking triggered by another track\'s speech pauses. '
    + 'delete removes empty tracks only. tighten closes gaps between media clips. '
    + 'reorder_items packs clips on one track in the given item id order (json.itemIds or json.orderedIds array), starting at the earliest startFrame of that set.',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'create', 'update', 'delete', 'tighten', 'reorder_items', 'add', 'rename'], description: 'Action to perform (add aliases create; rename aliases update).' },
      json: {
        type: 'string',
        description:
          'JSON for create/update, or for reorder_items: {"itemIds":["id1","id2",…]} (aliases orderedIds). Top-level trackType/kind/name/count/hidden/muted/locked are also accepted for create/update.',
      },
      trackType: { type: 'string', enum: ['video', 'audio', 'caption'], description: 'create/add: track type shortcut when json is omitted.' },
      kind: { type: 'string', enum: ['video', 'audio', 'caption'], description: 'Alias for trackType.' },
      name: { type: 'string', description: 'create/update/rename: track display name shortcut.' },
      count: { type: 'number', description: 'create: number of tracks to create (default 1).' },
      hidden: { type: 'boolean', description: 'update: hide/show track.' },
      muted: { type: 'boolean', description: 'update: mute/unmute track.' },
      locked: { type: 'boolean', description: 'update: lock/unlock track.' },
      trackId: { type: 'string', description: 'Current Cn/Vn/An alias or stable track id (update/delete/tighten/reorder_items).' },
      trackIds: { type: 'array', items: { type: 'string' }, description: 'delete: remove several empty tracks atomically.' },
    },
    required: ['action'],
  },
}];

export const TRACK_TOOL_NAMES = new Set(TRACK_TOOL_SCHEMAS.map((tool) => tool.name));
