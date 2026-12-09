import type { Action } from './reduce';
import { getKeyframePropertyDefinition, isFilterKeyframeProp } from './keyframeRegistry';
import type { ClipFilters, ClipTransform, KeyframeProp } from './types';

export interface KeyframeResetBatch {
  actions: Action[];
  label: string;
}

export function keyframeResetBatch(
  id: string,
  requestedProps: readonly KeyframeProp[],
): KeyframeResetBatch {
  const props = [...new Set(requestedProps)];
  const actions: Action[] = props.map((prop) => ({ type: 'clearKeyframes', id, prop }));
  const transform: ClipTransform = {};
  const filters: ClipFilters = {};
  let resetVolume = false;

  for (const prop of props) {
    const definition = getKeyframePropertyDefinition(prop);
    if (definition.toTransformPatch) {
      Object.assign(transform, definition.toTransformPatch(definition.defaultValue));
    } else if (definition.toFiltersPatch) {
      Object.assign(filters, definition.toFiltersPatch(definition.defaultValue));
    } else if (prop === 'volume') {
      resetVolume = true;
    }
  }

  const transformProps = props.filter((prop) => prop !== 'volume' && !prop.startsWith('mask') && !isFilterKeyframeProp(prop));
  if (transformProps.length > 1) transform.crop = undefined;

  if (Object.keys(transform).length) actions.push({ type: 'setTransform', id, patch: transform });
  if (Object.keys(filters).length) actions.push({ type: 'setFilters', id, patch: filters });
  if (resetVolume) actions.push({ type: 'setVolume', id, volume: 1 });
  return {
    actions,
    label: props.length === 1 ? `Reset ${props[0]}` : 'Reset transform',
  };
}
