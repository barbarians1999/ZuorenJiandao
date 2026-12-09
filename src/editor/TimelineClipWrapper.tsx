import type { ReactNode } from 'react';
import { useContext } from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import type { TimelineItem } from './types';
import { zoomAt } from './zoom';
import { appearanceAt } from './clipFade';
import { ClipMaskSurface } from './ClipMaskSurface';
import { LayerEffectsSurface } from './LayerEffectsSurface';
import { hasActiveLayerEffects } from './layerStyling';
import { CameraRigBlendHandledContext } from './CameraRiggedSurface';
import { useLiveTransformedItem } from './LiveItemTransformContext';
import { quantizeLocalFrame } from './posterizeTime';

export function ClipWrapper({ item: rawItem, frameOffset = 0, hiddenByCaptions = false, children }: {
  item: TimelineItem;
  frameOffset?: number;
  hiddenByCaptions?: boolean;
  children: (borderRadius: number) => ReactNode;
}) {
  const item = useLiveTransformedItem(rawItem);
  const rawFrame = useCurrentFrame() + frameOffset;
  const { width, height, fps } = useVideoConfig();
  const frame = quantizeLocalFrame(rawFrame, fps, item.posterizeFps);
  const appearance = appearanceAt(item, frame, hiddenByCaptions, { width, height });
  let foreground = children(appearance.borderRadius);
  if (item.zoom) {
    const zoom = zoomAt(item.zoom, frame, item.durationInFrames);
    foreground = (
      <AbsoluteFill style={{ transform: `scale(${zoom.magnification})`, transformOrigin: `${zoom.focalX * 100}% ${zoom.focalY * 100}%` }}>
        {foreground}
      </AbsoluteFill>
    );
  }
  const { clipPath, ...rest } = appearance.foregroundStyle;
  const hasDynamicWrapper = Boolean(
    item.zoom
    || item.keyframes
    || Number(item.fadeInFrames ?? 0) > 0
    || Number(item.fadeOutFrames ?? 0) > 0
    || (item.props && (
      (item.props.entrance && item.props.entrance !== 'none')
      || (item.props.exit && item.props.exit !== 'none')
      || (item.props.visualEntrance && item.props.visualEntrance !== 'none')
      || (item.props.visualExit && item.props.visualExit !== 'none')
      || item.props.pictureAnimation
    )),
  );
  const clippedContent = appearance.maskClipPath
    ? <AbsoluteFill style={{ clipPath: appearance.maskClipPath }}>{foreground}</AbsoluteFill>
    : foreground;
  const maskedContent = <ClipMaskSurface mask={appearance.mask} width={width} height={height}>{clippedContent}</ClipMaskSurface>;
  const decoratedContent = hasActiveLayerEffects(item)
    ? <LayerEffectsSurface item={item} width={width} height={height}>{maskedContent}</LayerEffectsSurface>
    : maskedContent;
  const blendHandledByRig = useContext(CameraRigBlendHandledContext);
  const blendMode = !blendHandledByRig && item.transform?.blendMode && item.transform.blendMode !== 'normal'
    ? item.transform.blendMode
    : undefined;
  return (
    <AbsoluteFill
      style={{
        opacity: appearance.opacity,
        ...rest,
        clipPath,
        ...(blendMode ? { mixBlendMode: blendMode } : {}),
        ...(hasDynamicWrapper ? { willChange: 'transform, opacity' } : {}),
      }}
    >
      {decoratedContent}
    </AbsoluteFill>
  );
}
