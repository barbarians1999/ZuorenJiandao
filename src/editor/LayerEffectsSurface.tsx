import { memo, useId, type CSSProperties, type ReactNode } from 'react';
import { AbsoluteFill, getRemotionEnvironment, useCurrentFrame } from 'remotion';
import type { TimelineItem } from './types';
import { layerColorWithOpacity, resolveLayerStyling } from './layerStyling';
import { buildTextStrokeFilterModel } from './textStroke';
import { CircularDilationPrimitives } from './TextStrokeFilterDefs';
import { extractUniversalTextureEffects, type UniversalTextureEffectEntry } from './universalTextureFx';

function deterministicNoise(index: number, seed: number): number {
  const x = Math.sin(index * 127.1 + seed * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Generate a closed SVG path with hand-torn paper deckle edges around a rectangle.
 * Pure geometry — zero SVG `<filter>` dependency, 100% immune to Chromium/Skia nested transform culling.
 */
export function buildTornPaperRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  outlineWidth: number,
  highQuality: boolean,
  seed = 7,
): string {
  const pad = Math.max(2, outlineWidth);
  const left = x - pad;
  const top = y - pad;
  const right = x + w + pad;
  const bottom = y + h + pad;
  const step = highQuality ? 10 : 20;
  const amp = Math.max(2.5, Math.min(pad * 0.65, 14));
  const pts: Array<[number, number]> = [];
  let idx = 1;

  const pushSegment = (x0: number, y0: number, x1: number, y1: number, nx: number, ny: number) => {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const count = Math.max(2, Math.round(len / step));
    for (let i = 0; i < count; i += 1) {
      const t = i / count;
      const jitter = (deterministicNoise(idx++, seed) - 0.5) * 2 * amp;
      pts.push([
        x0 + (x1 - x0) * t + nx * jitter,
        y0 + (y1 - y0) * t + ny * jitter,
      ]);
    }
  };

  pushSegment(left, top, right, top, 0, -1);
  pushSegment(right, top, right, bottom, 1, 0);
  pushSegment(right, bottom, left, bottom, 0, 1);
  pushSegment(left, bottom, left, top, -1, 0);

  if (pts.length < 3) return '';
  return `M ${pts.map(([px, py]) => `${px.toFixed(1)} ${py.toFixed(1)}`).join(' L ')} Z`;
}

function buildTornPaperGeometricShapePath(
  mask: TimelineItem['mask'],
  width: number,
  height: number,
  outlineWidth: number,
  highQuality: boolean,
): string | null {
  if (!mask) {
    return buildTornPaperRectPath(0, 0, width, height, outlineWidth, highQuality);
  }
  if (mask.type === 'image') return null;
  if (mask.type === 'rectangle') {
    return buildTornPaperRectPath(
      mask.x * width,
      mask.y * height,
      mask.width * width,
      mask.height * height,
      outlineWidth,
      highQuality,
    );
  }
  if (mask.type === 'polygon' && mask.points && mask.points.length >= 3) {
    const step = highQuality ? 10 : 20;
    const amp = Math.max(2.5, Math.min(outlineWidth * 0.65, 14));
    const expanded = mask.points.map(([px, py]) => {
      const cx = (mask.x + mask.width / 2) * width;
      const cy = (mask.y + mask.height / 2) * height;
      const vx = px * width - cx;
      const vy = py * height - cy;
      const len = Math.max(1, Math.hypot(vx, vy));
      return [cx + vx + (vx / len) * outlineWidth, cy + vy + (vy / len) * outlineWidth] as const;
    });
    const pts: Array<[number, number]> = [];
    let idx = 101;
    for (let i = 0; i < expanded.length; i += 1) {
      const [x0, y0] = expanded[i]!;
      const [x1, y1] = expanded[(i + 1) % expanded.length]!;
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len = Math.max(1, Math.hypot(dx, dy));
      const nx = dy / len;
      const ny = -dx / len;
      const count = Math.max(2, Math.round(len / step));
      for (let j = 0; j < count; j += 1) {
        const t = j / count;
        const jitter = (deterministicNoise(idx++, 13) - 0.5) * 2 * amp;
        pts.push([x0 + dx * t + nx * jitter, y0 + dy * t + ny * jitter]);
      }
    }
    return pts.length >= 3
      ? `M ${pts.map(([px, py]) => `${px.toFixed(1)} ${py.toFixed(1)}`).join(' L ')} Z`
      : null;
  }
  // ellipse / circle
  const cx = (mask.x + mask.width / 2) * width;
  const cy = (mask.y + mask.height / 2) * height;
  const rx = (mask.width * width) / 2 + outlineWidth;
  const ry = (mask.height * height) / 2 + outlineWidth;
  const count = highQuality ? 96 : 48;
  const amp = Math.max(2, Math.min(outlineWidth * 0.55, 12));
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < count; i += 1) {
    const theta = (i / count) * Math.PI * 2;
    const jitter = (deterministicNoise(i + 1, 19) - 0.5) * 2 * amp;
    pts.push([cx + Math.cos(theta) * (rx + jitter), cy + Math.sin(theta) * (ry + jitter)]);
  }
  return `M ${pts.map(([px, py]) => `${px.toFixed(1)} ${py.toFixed(1)}`).join(' L ')} Z`;
}

const LayerOutlineFilterDefs = memo(function LayerOutlineFilterDefs({
  filterId,
  outlineWidth,
  outlineColor,
  outlineAlpha,
  tornEdge,
  outlineOnly,
  highQuality,
}: {
  filterId: string;
  outlineWidth: number;
  outlineColor: string;
  outlineAlpha: number;
  tornEdge: boolean;
  outlineOnly: boolean;
  highQuality: boolean;
}) {
  // Never chain heavy CircularDilationPrimitives into feTurbulence+feDisplacementMap:
  // Skia drops large userSpaceOnUse multi-stage displacement graphs inside nested sequences.
  const useCircularDilation = highQuality && !tornEdge;
  const outlineModel = useCircularDilation
    ? buildTextStrokeFilterModel({
        widthPx: outlineWidth,
        color: outlineColor,
        opacity: outlineAlpha,
      })
    : null;
  if (useCircularDilation && !outlineModel) return null;

  return (
    <svg aria-hidden width={0} height={0} style={{ position: 'absolute', pointerEvents: 'none' }}>
      <defs>
        <filter
          id={filterId}
          filterUnits="objectBoundingBox"
          x="-20%"
          y="-20%"
          width="140%"
          height="140%"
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
                baseFrequency={highQuality ? '0.045' : '0.035'}
                numOctaves={highQuality ? 3 : 2}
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
          {outlineOnly ? (
            <feMerge>
              <feMergeNode in="outlineLayer" />
            </feMerge>
          ) : (
            <feMerge>
              <feMergeNode in="outlineLayer" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          )}
        </filter>
      </defs>
    </svg>
  );
});

function numOv(fx: UniversalTextureEffectEntry, key: string, fallback: number, min: number, max: number): number {
  const v = fx.overrides[key];
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function rgbCss(fx: UniversalTextureEffectEntry, key: string, fallback: [number, number, number]): string {
  const v = fx.overrides[key];
  const arr = Array.isArray(v) && v.length >= 3 ? v : fallback;
  const c = (i: number) => Math.round(Math.max(0, Math.min(1, Number(arr[i] ?? fallback[i]))) * 255);
  return `rgb(${c(0)}, ${c(1)}, ${c(2)})`;
}

function FilmGrainLayerOverlay({ fx }: { fx: UniversalTextureEffectEntry }) {
  const frame = useCurrentFrame();
  const amount = numOv(fx, 'amount', 0.16, 0, 0.6);
  const size = numOv(fx, 'size', 1.2, 0.5, 4);
  const flicker = numOv(fx, 'flicker', 0.06, 0, 0.3);
  const warmth = numOv(fx, 'warmth', 0.08, 0, 0.5);
  if (amount <= 0.001 && flicker <= 0.001) return null;
  const seed = (frame % 24) + 1;
  const freq = (0.75 / Math.max(0.5, size)).toFixed(3);
  const grainSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180"><filter id="g"><feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="2" seed="${seed}" stitchTiles="stitch"/></filter><rect width="100%" height="100%" filter="url(#g)"/></svg>`;
  const flickerPulse = (deterministicNoise(frame + 3, 29) - 0.5) * 2 * flicker;
  return (
    <>
      <AbsoluteFill
        aria-hidden
        style={{
          pointerEvents: 'none',
          backgroundImage: `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(grainSvg)}")`,
          backgroundRepeat: 'repeat',
          opacity: Math.min(0.65, amount * 1.15),
          mixBlendMode: 'overlay',
          filter: warmth > 0.01 ? `sepia(${Math.min(1, warmth * 1.5)})` : undefined,
        }}
      />
      {Math.abs(flickerPulse) > 0.003 && (
        <AbsoluteFill
          aria-hidden
          style={{
            pointerEvents: 'none',
            backgroundColor: flickerPulse > 0 ? '#fff6e8' : '#120d0a',
            opacity: Math.min(0.18, Math.abs(flickerPulse) * 0.45),
            mixBlendMode: flickerPulse > 0 ? 'screen' : 'multiply',
          }}
        />
      )}
    </>
  );
}

function UniversalTextureOverlays({
  effects,
  width,
  height,
}: {
  effects: readonly UniversalTextureEffectEntry[];
  width: number;
  height: number;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!effects.length) return null;
  return (
    <>
      {effects.map((fx, idx) => {
        if (fx.assetId === 'builtin:fx-film-grain') {
          return <FilmGrainLayerOverlay key={fx.id} fx={fx} />;
        }
        if (fx.assetId === 'builtin:fx-halftone-print') {
          const dotSize = numOv(fx, 'dotSize', 6, 2, 24);
          const angle = numOv(fx, 'angle', 45, 0, 90);
          const intensity = numOv(fx, 'intensity', 0.45, 0, 1);
          const contrast = numOv(fx, 'contrast', 1.2, 0.5, 2.5);
          const ink = rgbCss(fx, 'inkColor', [0.1, 0.08, 0.07]);
          const patId = `cc-ht-${uid}-${idx}`;
          const radius = Math.max(0.8, dotSize * 0.24 * Math.min(1.4, contrast * 0.85));
          return (
            <AbsoluteFill
              key={fx.id}
              aria-hidden
              style={{ pointerEvents: 'none', opacity: intensity, mixBlendMode: 'multiply' }}
            >
              <svg width="100%" height="100%" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
                <defs>
                  <pattern
                    id={patId}
                    width={dotSize}
                    height={dotSize}
                    patternUnits="userSpaceOnUse"
                    patternTransform={`rotate(${angle})`}
                  >
                    <circle cx={dotSize / 2} cy={dotSize / 2} r={radius} fill={ink} />
                  </pattern>
                </defs>
                <rect width={width} height={height} fill={`url(#${patId})`} />
              </svg>
            </AbsoluteFill>
          );
        }
        if (fx.assetId === 'builtin:fx-archival-vignette') {
          const amount = numOv(fx, 'amount', 0.52, 0, 1);
          const softness = numOv(fx, 'softness', 0.55, 0.1, 1);
          const roundness = numOv(fx, 'roundness', 1.15, 0.5, 2);
          const tint = rgbCss(fx, 'tintColor', [0.18, 0.1, 0.05]);
          const innerStop = Math.max(20, Math.round((1 - amount * 0.65 - softness * 0.15) * 78));
          const rx = roundness >= 1 ? 75 : Math.round(75 * roundness);
          const ry = roundness <= 1 ? 75 : Math.round(75 / roundness);
          return (
            <AbsoluteFill
              key={fx.id}
              aria-hidden
              style={{
                pointerEvents: 'none',
                opacity: Math.min(0.95, amount * 1.1),
                background: `radial-gradient(${rx}% ${ry}% at 50% 50%, rgba(0,0,0,0) ${innerStop}%, ${tint} 100%)`,
                mixBlendMode: 'multiply',
              }}
            />
          );
        }
        // builtin:fx-ink-roughen subtle paper dry-ink edge speckle
        const dryInk = numOv(fx, 'dryInk', 0.18, 0, 0.8);
        const seed = Math.round(numOv(fx, 'seed', 7, 1, 99));
        if (dryInk <= 0.01) return null;
        const speckleSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><filter id="s"><feTurbulence type="fractalNoise" baseFrequency="0.28" numOctaves="2" seed="${seed}"/></filter><rect width="100%" height="100%" filter="url(#s)"/></svg>`;
        return (
          <AbsoluteFill
            key={fx.id}
            aria-hidden
            style={{
              pointerEvents: 'none',
              backgroundImage: `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(speckleSvg)}")`,
              opacity: Math.min(0.35, dryInk * 0.45),
              mixBlendMode: 'soft-light',
            }}
          />
        );
      })}
    </>
  );
}

/**
 * Outer compositing surface applied AFTER clipping masks so that soft 3D drop
 * shadows, outer strokes (photo paper border / torn paper edge), and universal
 * print/film overlays follow the silhouette without clipping.
 */
export function LayerEffectsSurface({ item, width, height, children }: {
  item: Pick<TimelineItem, 'props' | 'mask'> & Partial<Pick<TimelineItem, 'kind' | 'effects'>>;
  width: number;
  height: number;
  children: ReactNode;
}) {
  const rawId = useId();
  const styling = resolveLayerStyling(item);
  const universalFx = item.kind
    ? extractUniversalTextureEffects({ kind: item.kind, effects: item.effects })
    : [];
  const roughenFx = universalFx.find((fx) => fx.assetId === 'builtin:fx-ink-roughen');

  if (!styling.shadow.enabled && !styling.outline.enabled && universalFx.length === 0) {
    return <>{children}</>;
  }

  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filterId = `cc-layer-fx-${safeId}`;
  const roughenFilterId = `cc-ink-rough-${safeId}`;
  const canvasWidth = Math.max(1, width);
  const canvasHeight = Math.max(1, height);

  const shadowCss = styling.shadow.enabled
    ? `drop-shadow(${styling.shadow.offsetX}px ${styling.shadow.offsetY}px ${styling.shadow.blur}px ${layerColorWithOpacity(styling.shadow.color, styling.shadow.opacity)})`
    : undefined;

  const tornEdge = styling.outline.style === 'torn-paper';
  const outlineAlpha = Number((styling.outline.opacity / 100).toFixed(3));
  const outlineActive = styling.outline.enabled && styling.outline.width > 0 && outlineAlpha > 0;
  const highQuality = getRemotionEnvironment().isRendering;

  const isVideoItem = item.kind === 'video';
  const hasGeometricMask = Boolean(item.mask && item.mask.type !== 'image');
  const useGeometricTornPath = outlineActive
    && tornEdge
    && (item.kind === 'solid' || item.kind === 'sequence' || hasGeometricMask);
  const geometricTornPath = useGeometricTornPath
    ? buildTornPaperGeometricShapePath(item.mask, canvasWidth, canvasHeight, styling.outline.width, highQuality)
    : null;

  // For torn-paper on non-video clips without a geometric mask (e.g. cutout image/svg/text),
  // keep {children} unfiltered in front and draw only the outline in a dedicated behind layer
  // so headless Chromium/Skia can NEVER make the primary picture vanish.
  const canSplitOutlineBehind = outlineActive
    && tornEdge
    && !geometricTornPath
    && !isVideoItem
    && (item.kind === 'image' || item.kind === 'svg' || item.kind === 'text');

  const foregroundFilters: string[] = [];
  if (outlineActive && !geometricTornPath && !canSplitOutlineBehind) {
    foregroundFilters.push(`url(#${filterId})`);
  }
  if (roughenFx && !isVideoItem) {
    foregroundFilters.push(`url(#${roughenFilterId})`);
  }
  if (shadowCss) {
    foregroundFilters.push(shadowCss);
  }

  const fgStyle: CSSProperties | undefined = foregroundFilters.length
    ? { filter: foregroundFilters.join(' ') }
    : undefined;

  const roughenAmount = roughenFx ? numOv(roughenFx, 'amount', 0.35, 0, 1) : 0;
  const roughenScale = roughenFx ? numOv(roughenFx, 'scale', 18, 4, 60) : 18;
  const roughenSeed = roughenFx ? Math.round(numOv(roughenFx, 'seed', 7, 1, 99)) : 7;

  return (
    <>
      {outlineActive && !geometricTornPath && (
        <LayerOutlineFilterDefs
          filterId={filterId}
          outlineWidth={styling.outline.width}
          outlineColor={styling.outline.color}
          outlineAlpha={outlineAlpha}
          tornEdge={tornEdge}
          outlineOnly={canSplitOutlineBehind}
          highQuality={highQuality}
        />
      )}
      {roughenFx && !isVideoItem && (
        <svg aria-hidden width={0} height={0} style={{ position: 'absolute', pointerEvents: 'none' }}>
          <defs>
            <filter
              id={roughenFilterId}
              filterUnits="objectBoundingBox"
              x="-5%"
              y="-5%"
              width="110%"
              height="110%"
              colorInterpolationFilters="sRGB"
            >
              <feTurbulence
                type="fractalNoise"
                baseFrequency={(roughenScale * 0.004).toFixed(4)}
                numOctaves="2"
                seed={roughenSeed}
                result="inkNoise"
              />
              <feDisplacementMap
                in="SourceGraphic"
                in2="inkNoise"
                scale={Math.max(1, roughenAmount * 6)}
                xChannelSelector="R"
                yChannelSelector="G"
              />
            </filter>
          </defs>
        </svg>
      )}
      {geometricTornPath && (
        <AbsoluteFill aria-hidden style={{ pointerEvents: 'none', filter: shadowCss }}>
          <svg width="100%" height="100%" viewBox={`0 0 ${canvasWidth} ${canvasHeight}`} style={{ overflow: 'visible' }}>
            <path d={geometricTornPath} fill={styling.outline.color} fillOpacity={outlineAlpha} />
          </svg>
        </AbsoluteFill>
      )}
      {canSplitOutlineBehind && (
        <AbsoluteFill
          aria-hidden
          style={{
            pointerEvents: 'none',
            filter: [`url(#${filterId})`, shadowCss].filter(Boolean).join(' ') || undefined,
          }}
        >
          {children}
        </AbsoluteFill>
      )}
      <AbsoluteFill style={geometricTornPath || canSplitOutlineBehind ? ([roughenFx && !isVideoItem ? `url(#${roughenFilterId})` : '', shadowCss].filter(Boolean).join(' ') ? { filter: [roughenFx && !isVideoItem ? `url(#${roughenFilterId})` : '', shadowCss].filter(Boolean).join(' ') } : undefined) : fgStyle}>
        {children}
        {universalFx.length > 0 && (
          <UniversalTextureOverlays effects={universalFx} width={canvasWidth} height={canvasHeight} />
        )}
      </AbsoluteFill>
    </>
  );
}
