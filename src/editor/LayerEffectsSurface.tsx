import { useId, type ReactNode } from 'react';
import { AbsoluteFill } from 'remotion';
import type { TimelineItem } from './types';
import { layerColorWithOpacity, resolveLayerStyling } from './layerStyling';
import { buildTextStrokeFilterModel } from './textStroke';
import { CircularDilationPrimitives } from './TextStrokeFilterDefs';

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
  const outlineModel = styling.outline.enabled
    ? buildTextStrokeFilterModel({
        widthPx: styling.outline.width,
        color: styling.outline.color,
        opacity: outlineAlpha,
      })
    : null;

  return (
    <>
      {outlineModel && (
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
              <CircularDilationPrimitives model={outlineModel} resultName="dilated" />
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
                    scale={Math.max(4, styling.outline.width * 0.85)}
                    xChannelSelector="R"
                    yChannelSelector="G"
                    result="shapedOutline"
                  />
                </>
              )}
              <feFlood
                floodColor={styling.outline.color}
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
      )}
      <AbsoluteFill style={{ filter: filterParts.join(' ') || undefined }}>
        {children}
      </AbsoluteFill>
    </>
  );
}
