import { createContext, useContext, type ReactNode } from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import type { TimelineItem, TimelineState } from './types';
import { hasPotentialCameraRig, resolveItemCameraRigAt } from './virtualCamera';
import { useLiveTransformedItem } from './LiveItemTransformContext';

export type CameraRigStateSnapshot = Pick<TimelineState, 'items' | 'tracks' | 'trackOrder'>;

export const CameraRigStateContext = createContext<CameraRigStateSnapshot | null>(null);
export const CameraRigBlendHandledContext = createContext<boolean>(false);

function ActiveCameraRiggedSurface({
  item,
  sequenceFrom,
  resolvedState,
  children,
}: {
  item: TimelineItem;
  sequenceFrom: number;
  resolvedState: CameraRigStateSnapshot;
  children: ReactNode;
}) {
  const sequenceFrame = useCurrentFrame();
  const globalFrame = sequenceFrom + sequenceFrame;
  const rig = resolveItemCameraRigAt(resolvedState, item, globalFrame);
  if (!rig.cssTransform) return <>{children}</>;

  const blendMode = item.transform?.blendMode && item.transform.blendMode !== 'normal'
    ? item.transform.blendMode
    : undefined;

  return (
    <CameraRigBlendHandledContext.Provider value={Boolean(blendMode)}>
      <AbsoluteFill
        style={{
          transform: rig.cssTransform,
          transformOrigin: '50% 50%',
          transformBox: 'border-box',
          ...(blendMode ? { mixBlendMode: blendMode } : {}),
          willChange: 'transform',
        }}
      >
        {children}
      </AbsoluteFill>
    </CameraRigBlendHandledContext.Provider>
  );
}

/**
 * Outer transform wrapper that applies parent-layer / virtual-camera rigging
 * with 2.5D parallax depth while preserving CSS mix-blend-mode compositing
 * against lower scene layers.
 */
export function CameraRiggedSurface({
  item: rawItem,
  sequenceFrom,
  state,
  children,
}: {
  item: TimelineItem;
  sequenceFrom: number;
  state?: CameraRigStateSnapshot | null;
  children: ReactNode;
}) {
  const item = useLiveTransformedItem(rawItem);
  const contextState = useContext(CameraRigStateContext);
  const resolvedState = state ?? contextState;
  if (!resolvedState || !hasPotentialCameraRig(resolvedState, item)) {
    return <>{children}</>;
  }
  return (
    <ActiveCameraRiggedSurface item={item} sequenceFrom={sequenceFrom} resolvedState={resolvedState}>
      {children}
    </ActiveCameraRiggedSurface>
  );
}
