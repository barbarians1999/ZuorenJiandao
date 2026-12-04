import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from 'react';
import { applyLiveTransformToItem, type LiveItemTransformPreview } from '../components/preview/liveTransformPreview';
import type { TimelineItem } from './types';

export interface LiveItemTransformStore {
  getSnapshot: () => LiveItemTransformPreview | null;
  setPreview: (preview: LiveItemTransformPreview | null) => void;
  subscribe: (listener: () => void) => () => void;
}

const NOOP_SUBSCRIBE = () => () => {};

export function createLiveItemTransformStore(): LiveItemTransformStore {
  let current: LiveItemTransformPreview | null = null;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => current,
    setPreview: (preview) => {
      if (current === preview) return;
      current = preview;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export const LiveItemTransformContext = createContext<LiveItemTransformStore | null>(null);

export function useLiveItemTransformForId(itemId: string): LiveItemTransformPreview | null {
  const store = useContext(LiveItemTransformContext);
  const subscribe = useMemo(
    () => (store ? store.subscribe : NOOP_SUBSCRIBE),
    [store],
  );
  const getSnapshot = useCallback((): LiveItemTransformPreview | null => {
    const current = store?.getSnapshot() ?? null;
    return current && current.itemId === itemId ? current : null;
  }, [store, itemId]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useLiveTransformedItem(item: TimelineItem): TimelineItem {
  const live = useLiveItemTransformForId(item.id);
  return useMemo(
    () => (live ? applyLiveTransformToItem(item, live) : item),
    [item, live],
  );
}
