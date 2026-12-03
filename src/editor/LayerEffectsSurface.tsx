import { memo, useId, type ReactNode } from 'react';
import { AbsoluteFill, getRemotionEnvironment } from 'remotion';
import type { TimelineItem } from './types';
import { layerColorWithOpacity, resolveLayerStyling } from './layerStyling';
import { buildTextStrokeFilterModel } from './textStroke';
import { CircularDilationPrimitives } from './TextStrokeFilterDefs';

const LayerOutlineFilterDefs = memo(function LayerOutlineFilterDefs({
  filterId,
  pad,
  canvasWidth,
  canvasHeight,
  outlineWidth,
  outlineColor,
  outlineAlpha,
  tornEdge,
  highQuality,
}: {
  filterId: string;
  pad: number;
  canvasWidth: number;
  canvasHeight: number;
  outlineWidth: number;
  outlineColor: string;
  outlineAlpha: number;
  tornEdge: boolean;
  highQuality: boolean;
}) {
  const outlineModel = highQuality
    ? buildTextStrokeFilterModel({
        widthPx: outlineWidth,
        color: outlineColor,
        opacity: outlineAlpha,
      })
    : null;
  if (highQuality && !outlineModel) return null;

  return (
    <svg aria-hidden width={0} height={0} style={{ position: 'absolute', pointerEvents: 'none' }}>
      <defs>
        <filter
          id={filterId}
          filterUnits="userSpaceOnUse"
          x={-pad}
          y={-pad}
          width={canvasWidth + pad * 2}
          height={canvasHeight + pad * 2}
          colorInterpolationFilters="sRGB"
        >
          {outlineModel ? (
            <CircularDilationPrimitives model={outlineModel} resultName="dilated" />
          ) : (
            <feMorphology
              in="SourceAlpha"
              operator="dilate"
              radius={outlineWidth}
              result="dilated"
            />
          )}
          {tornEdge && (
            <>
              <feTurbulence
                type="fractalNoise"
                baseFrequency="0.045"
                numOctaves="3"
                seed="7"
                result="tornNoise"
              />
              <feDisplacementMap
                in="dilated"
                in2="tornNoise"
                scale={Math.max(4, outlineWidth * 0.85)}
                xChannelSelector="R"
                yChannelSelector="G"
                result="shapedOutline"
              />
            </>
          )}
          <feFlood
            floodColor={outlineColor}
            floodOpacity={outlineAlpha}
            result="outlineColor"
          />
          <feComposite
            in="outlineColor"
            in2={tornEdge ? 'shapedOutline' : 'dilated'}
            operator="in"
            result="outlineLayer"
          />
          <feMerge>
            <feMergeNode in="outlineLayer" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
    </svg>
  );
});

/**
 * Outer compositing surface applied AFTER clipping masks so that soft 3D drop
 * shadows and outer strokes (photo paper border / torn paper edge) follow the
 * silhouette of any cutout, shape, text block, or arbitrary mask without clipping.
 */
export function LayerEffectsSurface({ item, width, height, children }: {
  item: Pick<TimelineItem, 'props' | 'mask'>;
  width: number;
  height: number;
  children: ReactNode;
}) {
  const rawId = useId();
  const styling = resolveLayerStyling(item);
  if (!styling.shadow.enabled && !styling.outline.enabled) {
    return <>{children}</>;
  }

  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filterId = `cc-layer-fx-${safeId}`;
  const canvasWidth = Math.max(1, width);
  const canvasHeight = Math.max(1, height);
  const outlinePad = styling.outline.enabled ? styling.outline.width * 2 + 12 : 0;
  const shadowPad = styling.shadow.enabled
    ? styling.shadow.blur * 2 + Math.max(Math.abs(styling.shadow.offsetX), Math.abs(styling.shadow.offsetY)) + 16
    : 0;
  const pad = Math.max(16, Math.ceil(outlinePad + shadowPad));

  const filterParts: string[] = [];
  if (styling.outline.enabled) filterParts.push(`url(#${filterId})`);
  if (styling.shadow.enabled) {
    const rgba = layerColorWithOpacity(styling.shadow.color, styling.shadow.opacity);
    filterParts.push(
      `drop-shadow(${styling.shadow.offsetX}px ${styling.shadow.offsetY}px ${styling.shadow.blur}px ${rgba})`,
    );
  }

  const tornEdge = styling.outline.style === 'torn-paper';
  const outlineAlpha = Number((styling.outline.opacity / 100).toFixed(3));
  const highQuality = getRemotionEnvironment().isRendering;

  return (
    <>
      {styling.outline.enabled && styling.outline.width > 0 && outlineAlpha > 0 && (
        <LayerOutlineFilterDefs
          filterId={filterId}
          pad={pad}
          canvasWidth={canvasWidth}
          canvasHeight={canvasHeight}
          outlineWidth={styling.outline.width}
          outlineColor={styling.outline.color}
          outlineAlpha={outlineAlpha}
          tornEdge={tornEdge}
          highQuality={highQuality}
        />
      )}
      <AbsoluteFill style={{ filter: filterParts.join(' ') || undefined }}>
        {children}
      </AbsoluteFill>
    </>
  );
}
