import { useId, type CSSProperties, type ReactNode } from 'react';
import { buildPolygonSvgPath, type ResolvedClipMask } from './clipMask';

function renderMaskGeometry(mask: ResolvedClipMask, canvasWidth: number, canvasHeight: number, fill: string) {
  const x = mask.x * canvasWidth;
  const y = mask.y * canvasHeight;
  const w = mask.width * canvasWidth;
  const h = mask.height * canvasHeight;
  const r = Math.min(mask.cornerRadiusPx, w / 2, h / 2);
  if (mask.type === 'rectangle') {
    return (
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={r > 0.25 ? r : undefined}
        ry={r > 0.25 ? r : undefined}
        fill={fill}
      />
    );
  }
  if (mask.type === 'circle') {
    const radius = Math.max(0.5, Math.min(w, h) / 2);
    return <circle cx={x + w / 2} cy={y + h / 2} r={radius} fill={fill} />;
  }
  if (mask.type === 'polygon' && mask.points?.length) {
    const pts = mask.points.map(([px, py]) => [px * canvasWidth, py * canvasHeight] as const);
    return <path d={buildPolygonSvgPath(pts, mask.cornerRadiusPx)} fill={fill} />;
  }
  return <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} fill={fill} />;
}

/**
 * DOM alpha-mask surface for feathered, inverted, and image-based masks.
 * The SVG stays inline in the document so Remotion SSR/headless rendering
 * reliably composites every shape, invert, feather, and luminance/alpha image.
 * Unfeathered, non-inverted geometric masks stay on the caller's clip-path fast path.
 */
export function ClipMaskSurface({ mask, width, height, children }: {
  mask?: ResolvedClipMask;
  width: number;
  height: number;
  children: ReactNode;
}) {
  const rawId = useId();
  const needsSvgMask = Boolean(
    mask && (mask.featherPx > 0 || mask.invert === true || mask.type === 'image'),
  );
  if (!mask || !needsSvgMask) return <>{children}</>;

  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const maskId = `cc-clip-mask-${safeId}`;
  const filterId = `${maskId}-blur`;
  const imgFilterId = `${maskId}-img`;
  const canvasWidth = Math.max(1, width);
  const canvasHeight = Math.max(1, height);
  // This defs-only SVG has a zero-sized viewport. Percentage filter bounds
  // resolve against that viewport and can erase the complete masked picture.
  const filterPadding = Math.max(1, mask.featherPx * 4);
  const inverted = mask.invert === true;
  const surfaceStyle: CSSProperties = {
    position: 'absolute',
    inset: 0,
    maskImage: `url(#${maskId})`,
    WebkitMaskImage: `url(#${maskId})`,
    maskRepeat: 'no-repeat',
    WebkitMaskRepeat: 'no-repeat',
    maskSize: '100% 100%',
    WebkitMaskSize: '100% 100%',
  } as CSSProperties;

  const isImageMask = mask.type === 'image' && Boolean(mask.maskSrc);
  const alphaChannel = mask.maskChannel === 'alpha';

  return (
    <>
      <svg aria-hidden width={0} height={0} style={{ position: 'absolute', pointerEvents: 'none' }}>
        <defs>
          {mask.featherPx > 0 && (
            <filter
              id={filterId}
              x={-filterPadding}
              y={-filterPadding}
              width={canvasWidth + filterPadding * 2}
              height={canvasHeight + filterPadding * 2}
              filterUnits="userSpaceOnUse"
            >
              <feGaussianBlur stdDeviation={mask.featherPx} />
            </filter>
          )}
          {isImageMask && (alphaChannel || inverted) && (
            <filter
              id={imgFilterId}
              x={-filterPadding}
              y={-filterPadding}
              width={canvasWidth + filterPadding * 2}
              height={canvasHeight + filterPadding * 2}
              filterUnits="userSpaceOnUse"
              colorInterpolationFilters="sRGB"
            >
              {alphaChannel ? (
                // Map alpha channel directly into white/black luminance (and invert if requested).
                <feColorMatrix
                  type="matrix"
                  values={inverted
                    ? '0 0 0 -1 1  0 0 0 -1 1  0 0 0 -1 1  0 0 0 0 1'
                    : '0 0 0 1 0  0 0 0 1 0  0 0 0 1 0  0 0 0 0 1'}
                />
              ) : (
                // Luminance invert: rgb -> 1 - rgb, keep opaque alpha.
                <feColorMatrix
                  type="matrix"
                  values="-1 0 0 0 1  0 -1 0 0 1  0 0 -1 0 1  0 0 0 1 0"
                />
              )}
              {mask.featherPx > 0 && <feGaussianBlur stdDeviation={mask.featherPx} />}
            </filter>
          )}
          <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width={canvasWidth} height={canvasHeight}>
            {inverted && <rect x="0" y="0" width={canvasWidth} height={canvasHeight} fill="white" />}
            {isImageMask ? (
              <image
                href={mask.maskSrc}
                x={mask.x * canvasWidth}
                y={mask.y * canvasHeight}
                width={mask.width * canvasWidth}
                height={mask.height * canvasHeight}
                preserveAspectRatio="none"
                filter={(alphaChannel || inverted)
                  ? `url(#${imgFilterId})`
                  : (mask.featherPx > 0 ? `url(#${filterId})` : undefined)}
              />
            ) : (
              <g filter={mask.featherPx > 0 ? `url(#${filterId})` : undefined}>
                {renderMaskGeometry(mask, canvasWidth, canvasHeight, inverted ? 'black' : 'white')}
              </g>
            )}
          </mask>
        </defs>
      </svg>
      <div style={surfaceStyle}>{children}</div>
    </>
  );
}
