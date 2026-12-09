import type { AgentToolSchema } from '../../tool-schema';

export const EFFECT_TOOL_SCHEMAS: AgentToolSchema[] = [
  {
    name: 'manage_effects',
    description:
      'Shorthand for per-clip effects. Prefer browse_library followed by edit_item adds:[{type:"effect",targetItemId,assetId}]. action=list returns catalog; add/update/remove mutate the clip effect stack. Most shader FX apply to video/image clips; universal print & film texture FX (builtin:fx-film-grain with flicker/warmth, builtin:fx-halftone-print, builtin:fx-archival-vignette, builtin:fx-ink-roughen) apply to ALL visual clips including text/solid/svg/motion-graphic/sequence. Also covers LUT assetIds. For zoom/transitions use edit_item.',
    input_schema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add', 'update', 'remove'], description: 'What to do.' },
        targetItemId: { type: 'string', description: 'Clip id to affect (prefix ok). Required for add/update/remove. Must be a video/image clip, or any visual clip (text/solid/svg/motion-graphic/sequence) for universal print & film texture FX.' },
        effectId: { type: 'string', description: 'update/remove: target effect instance id. Omit to target the first effect.' },
        assetId: { type: 'string', description: 'add: which effect, e.g. "builtin:fx-luma-key". Get ids from action="list" or browse_library.' },
        propertyOverrides: { type: 'object', description: 'add/update: sparse patch. Numeric properties use numbers; colors use RGB arrays in 0..1, e.g. {"color":[1,0,0]}. Omit for defaults.' },
      },
      required: ['action'],
    },
  },
];

export const EFFECT_TOOL_NAMES = new Set(EFFECT_TOOL_SCHEMAS.map((t) => t.name));
