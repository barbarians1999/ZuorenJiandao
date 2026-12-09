import { useId, useLayoutEffect, useRef, useState } from 'react';
import { AbsoluteFill, continueRender, delayRender, getRemotionEnvironment, useCurrentFrame, useVideoConfig } from 'remotion';
import { getCompiledTemplate } from '../template-host';
import type { AspectFit, TimelineItem, Watermark } from './types';
import { VisualClipSurface } from './TimelineMediaLayer';
import { resolveTextStyle, TEXT_ANCHOR_MARGIN_X, TEXT_ANCHOR_MARGIN_Y, textBackgroundColor, textColorWithOpacity, textShadowValue, titleAnimationStyle, titleGraphemes, titleWords } from './textStyles';
import { animationProgress } from './clipAnimation';
import { getPaperGrainDataUrl, resolvePaperBackground } from './paperBackgrounds';
import {
  buildCustomPathGeometry,
  buildTopologyGeometry,
  isTopologyVectorShape,
  resolveVectorShape,
  type ResolvedVectorShape,
} from './vectorShapes';
import { isVirtualCameraItem } from './virtualCamera';
import { TextStrokeFilterDefs } from './TextStrokeFilterDefs';
import { composeTextFilterCss, sanitizeSvgId, type TextStrokeSpec } from './textStroke';
import { quantizeLocalFrame } from './posterizeTime';

function vectorDashArray(shape: ResolvedVectorShape): string | undefined {
  if (shape.dashPattern === 'dashed') return `${shape.strokeWidth * 3.5} ${shape.strokeWidth * 2}`;
  if (shape.dashPattern === 'dotted') return `${shape.strokeWidth} ${shape.strokeWidth * 1.8}`;
  return undefined;
}

function renderVectorShapeContent({
  shape,
  canvasW,
  canvasH,
  markerId,
  clipId,
  drawP,
}: {
  shape: ResolvedVectorShape;
  canvasW: number;
  canvasH: number;
  markerId: string;
  clipId: string;
  drawP: number;
}) {
  const dash = vectorDashArray(shape);
  const opacity = shape.opacity / 100;
  const px1 = shape.x1 * canvasW;
  const py1 = shape.y1 * canvasH;
  const px2 = shape.x2 * canvasW;
  const py2 = shape.y2 * canvasH;
  const animated = shape.drawDurationSec > 0 && drawP < 0.9999;

  if (shape.kind === 'path') {
    const geom = buildCustomPathGeometry(shape.pathPoints, canvasW, canvasH, shape.pathSmooth);
    const head = geom.sampleAt(drawP);
    const maskId = `${clipId}-path-mask`;
    const arrowSize = shape.arrowHeadSize;
    return (
      <svg
        viewBox={`0 0 ${canvasW} ${canvasH}`}
        width="100%"
        height="100%"
        style={{ display: 'block', overflow: 'visible', opacity, pointerEvents: 'none' }}
      >
        {animated && dash !== undefined && (
          <defs>
            <mask id={maskId}>
              <path
                d={geom.d}
                fill="none"
                stroke="#ffffff"
                strokeWidth={shape.strokeWidth + 8}
                strokeLinecap="round"
                pathLength={1000}
                strokeDasharray="1000 1000"
                strokeDashoffset={1000 * (1 - drawP)}
              />
            </mask>
          </defs>
        )}
        <path
          d={geom.d}
          fill="none"
          stroke={shape.color}
          strokeWidth={shape.strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          pathLength={animated && dash === undefined ? 1000 : undefined}
          strokeDasharray={animated && dash === undefined ? '1000 1000' : dash}
          strokeDashoffset={animated && dash === undefined ? 1000 * (1 - drawP) : undefined}
          mask={animated && dash !== undefined ? `url(#${maskId})` : undefined}
        />
        {drawP > 0.02 && (shape.showHeadDot || shape.showEndArrow) && (
          <g transform={`translate(${head.x.toFixed(1)}, ${head.y.toFixed(1)}) rotate(${head.angleDeg.toFixed(1)})`}>
            {shape.showHeadDot && animated && (
              <>
                <circle cx={0} cy={0} r={shape.strokeWidth * 2.4} fill={shape.color} fillOpacity={0.26} />
                <circle cx={0} cy={0} r={shape.strokeWidth * 1.15} fill="#ffffff" stroke={shape.color} strokeWidth={2} />
              </>
            )}
            {shape.showEndArrow && (
              <polygon
                points={`${(arrowSize * 0.65).toFixed(1)},0 ${(-arrowSize * 0.52).toFixed(1)},${(-arrowSize * 0.46).toFixed(1)} ${(-arrowSize * 0.25).toFixed(1)},0 ${(-arrowSize * 0.52).toFixed(1)},${(arrowSize * 0.46).toFixed(1)}`}
                fill={shape.color}
              />
            )}
          </g>
        )}
      </svg>
    );
  }

  if (isTopologyVectorShape(shape.kind)) {
    const geom = buildTopologyGeometry(shape, canvasW, canvasH);
    const primaryP = !animated ? 1 : Math.max(0, Math.min(1, drawP / 0.52));
    const secondaryP = !animated ? 1 : Math.max(0, Math.min(1, (drawP - 0.38) / 0.52));
    const headOpacity = !animated ? 1 : Math.max(0, Math.min(1, (drawP - 0.88) / 0.12));
    const useDashClip = animated && dash !== undefined;
    const pad = shape.arrowHeadSize + shape.strokeWidth + 8;
    const clipX = geom.box.x - pad;
    const clipY = geom.box.y - pad;
    const clipW = geom.box.width + pad * 2;
    const clipH = geom.box.height + pad * 2;
    const clipRect = shape.direction === 'left'
      ? { x: clipX + clipW * (1 - drawP), y: clipY, width: clipW * drawP, height: clipH }
      : shape.direction === 'down'
        ? { x: clipX, y: clipY, width: clipW, height: clipH * drawP }
        : shape.direction === 'up'
          ? { x: clipX, y: clipY + clipH * (1 - drawP), width: clipW, height: clipH * drawP }
          : { x: clipX, y: clipY, width: clipW * drawP, height: clipH };

    return (
      <svg
        viewBox={`0 0 ${canvasW} ${canvasH}`}
        width="100%"
        height="100%"
        style={{ display: 'block', overflow: 'visible', opacity, pointerEvents: 'none' }}
      >
        {useDashClip && (
          <defs>
            <clipPath id={clipId}>
              <rect x={clipRect.x} y={clipRect.y} width={Math.max(0, clipRect.width)} height={Math.max(0, clipRect.height)} />
            </clipPath>
          </defs>
        )}
        <g clipPath={useDashClip ? `url(#${clipId})` : undefined}>
          {geom.paths.map((seg, i) => {
            const stageP = seg.stage === 'primary' ? primaryP : secondaryP;
            if (animated && !useDashClip && stageP <= 0.002) return null;
            return (
              <path
                key={i}
                d={seg.d}
                fill="none"
                stroke={shape.color}
                strokeWidth={shape.strokeWidth}
                strokeLinecap="round"
                strokeLinejoin="round"
                pathLength={!useDashClip && animated ? 100 : undefined}
                strokeDasharray={!useDashClip && animated ? '100 100' : dash}
                strokeDashoffset={!useDashClip && animated ? 100 * (1 - stageP) : undefined}
              />
            );
          })}
        </g>
        {headOpacity > 0.01 && geom.arrowheads.map((ah, i) => (
          <polygon
            key={`ah-${i}`}
            points={ah.points}
            fill={shape.color}
            opacity={headOpacity}
          />
        ))}
      </svg>
    );
  }

  const headReveal = !animated ? 1 : Math.max(0, Math.min(1, (drawP - 0.88) / 0.12));
  const strokeProps = animated && dash === undefined
    ? {
        pathLength: 100,
        strokeDasharray: '100 100',
        strokeDashoffset: 100 * (1 - drawP),
      }
    : {
        strokeDasharray: dash,
      };
  const clipRectProps = animated && dash !== undefined
    ? { x: 0, y: 0, width: canvasW * drawP, height: canvasH }
    : null;

  return (
    <svg
      viewBox={`0 0 ${canvasW} ${canvasH}`}
      width="100%"
      height="100%"
      style={{ display: 'block', overflow: 'visible', opacity, pointerEvents: 'none' }}
    >
      {(shape.kind === 'arrow' || clipRectProps) && (
        <defs>
          {shape.kind === 'arrow' && (
            <marker
              id={markerId}
              markerWidth={shape.arrowHeadSize}
              markerHeight={shape.arrowHeadSize}
              refX={shape.arrowHeadSize * 0.72}
              refY={shape.arrowHeadSize / 2}
              orient="auto-start-reverse"
              markerUnits="userSpaceOnUse"
            >
              <path
                d={`M 0 0 L ${shape.arrowHeadSize} ${shape.arrowHeadSize / 2} L 0 ${shape.arrowHeadSize} Z`}
                fill={shape.color}
                opacity={headReveal}
              />
            </marker>
          )}
          {clipRectProps && (
            <clipPath id={clipId}>
              <rect {...clipRectProps} />
            </clipPath>
          )}
        </defs>
      )}
      <g clipPath={clipRectProps ? `url(#${clipId})` : undefined}>
        {shape.kind === 'rect' ? (
          <rect
            x={shape.x * canvasW}
            y={shape.y * canvasH}
            width={Math.max(1, shape.width * canvasW)}
            height={Math.max(1, shape.height * canvasH)}
            rx={shape.cornerRadius}
            ry={shape.cornerRadius}
            fill={shape.fillOpacity > 0 ? shape.fillColor : 'none'}
            fillOpacity={shape.fillOpacity > 0 ? shape.fillOpacity / 100 : 0}
            stroke={shape.color}
            strokeWidth={shape.strokeWidth}
            {...strokeProps}
          />
        ) : (
          <path
            d={`M ${px1} ${py1} L ${px2} ${py2}`}
            fill="none"
            stroke={shape.color}
            strokeWidth={shape.strokeWidth}
            strokeLinecap="round"
            {...strokeProps}
            markerEnd={shape.kind === 'arrow' && (!animated || headReveal > 0.02) ? `url(#${markerId})` : undefined}
            markerStart={shape.kind === 'arrow' && shape.bidirectional && (!animated || drawP > 0.05) ? `url(#${markerId})` : undefined}
          />
        )}
      </g>
    </svg>
  );
}

function AnimatedVectorShapeSvg({
  shape,
  item,
  frameOffset,
  canvasW,
  canvasH,
}: {
  shape: ResolvedVectorShape;
  item: TimelineItem;
  frameOffset: number;
  canvasW: number;
  canvasH: number;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '_');
  const rawLocalFrame = useCurrentFrame() + (item.frameOffset ?? 0) + frameOffset;
  const { fps } = useVideoConfig();
  const localFrame = quantizeLocalFrame(rawLocalFrame, fps, item.posterizeFps);
  const curSec = fps > 0 ? localFrame / fps : 0;
  const rawP = Math.max(0, Math.min(1, (curSec - shape.drawStartSec) / Math.max(0.05, shape.drawDurationSec)));
  const drawP = 1 - Math.pow(1 - rawP, 3);
  return renderVectorShapeContent({
    shape,
    canvasW,
    canvasH,
    markerId: `cc-arrow-${uid}`,
    clipId: `cc-shape-clip-${uid}`,
    drawP,
  });
}

function VectorShapeSvg({
  shape,
  item,
  frameOffset,
  canvasW,
  canvasH,
}: {
  shape: ResolvedVectorShape;
  item: TimelineItem;
  frameOffset: number;
  canvasW: number;
  canvasH: number;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '_');
  if (shape.drawDurationSec > 0) {
    return (
      <AnimatedVectorShapeSvg
        shape={shape}
        item={item}
        frameOffset={frameOffset}
        canvasW={canvasW}
        canvasH={canvasH}
      />
    );
  }
  return renderVectorShapeContent({
    shape,
    canvasW,
    canvasH,
    markerId: `cc-arrow-${uid}`,
    clipId: `cc-shape-clip-${uid}`,
    drawP: 1,
  });
}

export function SolidLayer({ item, canvasW, canvasH, borderRadius, frameOffset = 0 }: {
  item: TimelineItem;
  canvasW: number;
  canvasH: number;
  borderRadius: number;
  frameOffset?: number;
}) {
  if (isVirtualCameraItem(item)) return null;
  const shape = resolveVectorShape(item.props);
  if (shape) {
    return (
      <VisualClipSurface item={item} fit="cover" canvasW={canvasW} canvasH={canvasH} borderRadius={borderRadius}>
        <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'visible' }}>
          <VectorShapeSvg shape={shape} item={item} frameOffset={frameOffset} canvasW={canvasW} canvasH={canvasH} />
        </AbsoluteFill>
      </VisualClipSurface>
    );
  }
  const paper = resolvePaperBackground(item.props);
  const bg = paper.isTextured
    ? `radial-gradient(ellipse 78% 74% at 50% 46%, ${paper.colors[0]} 0%, ${paper.colors[1]} 58%, ${paper.colors[2]} 100%)`
    : paper.color;
  const grainOpacity = paper.isTextured && paper.paperGrain > 0 ? Math.min(0.42, (paper.paperGrain / 100) * 0.38) : 0;
  const vignetteAlpha = paper.isTextured && paper.paperVignette > 0 ? Math.min(0.75, (paper.paperVignette / 100) * 0.55) : 0;
  return (
    <VisualClipSurface item={item} fit="cover" canvasW={canvasW} canvasH={canvasH} borderRadius={borderRadius}>
      <AbsoluteFill style={{ background: bg, overflow: 'hidden' }}>
        {grainOpacity > 0 && (
          <div
            aria-hidden
            style={{
              position: 'absolute',
              inset: 0,
              backgroundImage: `url(${getPaperGrainDataUrl()})`,
              backgroundRepeat: 'repeat',
              backgroundSize: '180px 180px',
              opacity: grainOpacity,
              mixBlendMode: 'overlay',
              pointerEvents: 'none',
            }}
          />
        )}
        {vignetteAlpha > 0 && (
          <div
            aria-hidden
            style={{
              position: 'absolute',
              inset: 0,
              background: `radial-gradient(ellipse 76% 72% at 50% 48%, rgba(0,0,0,0) 46%, rgba(0,0,0,${vignetteAlpha.toFixed(2)}) 100%)`,
              pointerEvents: 'none',
            }}
          />
        )}
        {paper.isTextured && paper.paperAccentLine && (
          <div
            aria-hidden
            style={{
              position: 'absolute',
              left: '4.5%',
              right: '4.5%',
              top: '5.5%',
              height: 1.5,
              background: paper.lineColor,
              opacity: 0.52,
              pointerEvents: 'none',
            }}
          />
        )}
      </AbsoluteFill>
    </VisualClipSurface>
  );
}

export function WatermarkLayer({ watermark, canvasH }: { watermark: Watermark; canvasH: number }) {
  const style: React.CSSProperties = {
    position: 'absolute',
    color: '#ffffff',
    opacity: Math.max(0, Math.min(1, watermark.opacity)),
    fontSize: Math.round(canvasH * 0.035),
    fontWeight: 700,
    fontFamily: 'Geist, system-ui, -apple-system, sans-serif',
    textShadow: '0 2px 8px rgba(0,0,0,0.6)',
    whiteSpace: 'nowrap',
  };
  const pad = Math.round(canvasH * 0.04);
  if (watermark.position[0] === 't') style.top = pad;
  else style.bottom = pad;
  if (watermark.position[1] === 'l') style.left = pad;
  else style.right = pad;
  return <AbsoluteFill style={{ pointerEvents: 'none' }}><div style={style}>{watermark.text}</div></AbsoluteFill>;
}

interface MeasuredTextLine {
  left: number;
  right: number;
  bottom: number;
}

function measureDomTextLines(container: HTMLElement, fontSize: number): MeasuredTextLine[] {
  if (typeof document === 'undefined') return [];
  const box = container.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return [];
  const sx = container.offsetWidth > 0 ? box.width / container.offsetWidth : 1;
  const sy = container.offsetHeight > 0 ? box.height / container.offsetHeight : 1;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const rawRects: Array<{ left: number; right: number; bottom: number; cy: number }> = [];
  let node = walker.nextNode();
  while (node) {
    if (node.textContent && node.textContent.replace(/[\r\n\s]/g, '').length > 0) {
      const range = document.createRange();
      range.selectNodeContents(node);
      const clientRects = range.getClientRects();
      for (let i = 0; i < clientRects.length; i += 1) {
        const r = clientRects[i]!;
        if (r.width < 1 || r.height < 1) continue;
        const left = (r.left - box.left) / sx;
        const right = (r.right - box.left) / sx;
        const top = (r.top - box.top) / sy;
        const bottom = (r.bottom - box.top) / sy;
        rawRects.push({ left, right, bottom, cy: (top + bottom) / 2 });
      }
    }
    node = walker.nextNode();
  }
  rawRects.sort((a, b) => a.cy - b.cy || a.left - b.left);
  const lineMergeTol = Math.max(8, fontSize * 0.48);
  const merged: Array<{ left: number; right: number; bottom: number; cy: number }> = [];
  for (const r of rawRects) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(r.cy - prev.cy) <= lineMergeTol) {
      prev.left = Math.min(prev.left, r.left);
      prev.right = Math.max(prev.right, r.right);
      prev.bottom = Math.max(prev.bottom, r.bottom);
    } else {
      merged.push({ ...r });
    }
  }
  return merged.map(({ left, right, bottom }) => ({ left, right, bottom }));
}

function underlineLineProgress(
  lineIndex: number,
  localFrame: number,
  fps: number,
  times: readonly number[],
  durationSec: number,
): number {
  if (!times.length) return 1;
  const startSec = lineIndex < times.length
    ? times[lineIndex]!
    : times[times.length - 1]! + 0.45 * (lineIndex - times.length + 1);
  const curSec = fps > 0 ? localFrame / fps : 0;
  const raw = Math.max(0, Math.min(1, (curSec - startSec) / Math.max(0.05, durationSec)));
  return 1 - Math.pow(1 - raw, 3);
}

function PerLineBaselineText({
  text,
  fontSize,
  fontFamily,
  fontWeight,
  fontStyle,
  letterSpacing,
  lineHeight,
  align,
  dw,
  dh,
  color,
  thickness,
  offsetPx,
  lineTimesSec,
  durationSec,
  localFrame,
  fps,
  children,
}: {
  text: string;
  fontSize: number;
  fontFamily: string;
  fontWeight: number;
  fontStyle: string;
  letterSpacing: number;
  lineHeight: number;
  align: string;
  dw: number;
  dh: number;
  color: string;
  thickness: number;
  offsetPx: number;
  lineTimesSec: readonly number[];
  durationSec: number;
  localFrame: number;
  fps: number;
  children: React.ReactNode;
}) {
  const innerRef = useRef<HTMLSpanElement | null>(null);
  const [lines, setLines] = useState<MeasuredTextLine[]>([]);
  const [renderHandle] = useState<number | null>(() => (
    typeof document !== 'undefined' && getRemotionEnvironment().isRendering
      ? delayRender('Measuring per-line text baseline')
      : null
  ));
  const releasedRef = useRef(false);

  useLayoutEffect(() => {
    const el = innerRef.current;
    let cancelled = false;
    const finish = () => {
      if (renderHandle === null || releasedRef.current) return;
      const release = () => {
        if (cancelled || releasedRef.current) return;
        releasedRef.current = true;
        continueRender(renderHandle);
      };
      // In headless export, fonts are already waited on before release and layout
      // is already measured synchronously in useLayoutEffect; skipping double rAF avoids
      // extra compositor ticks per rendered frame.
      if (typeof requestAnimationFrame === 'function' && !getRemotionEnvironment().isRendering) {
        requestAnimationFrame(() => requestAnimationFrame(release));
      } else {
        release();
      }
    };
    if (!el) {
      finish();
      return () => { cancelled = true; };
    }
    const measure = () => setLines(measureDomTextLines(el, fontSize));
    if (typeof document !== 'undefined' && document.fonts && document.fonts.status !== 'loaded') {
      measure();
      void document.fonts.ready.then(() => {
        if (!cancelled && innerRef.current) measure();
        finish();
      });
    } else {
      measure();
      finish();
    }
    return () => {
      cancelled = true;
      if (renderHandle !== null && !releasedRef.current) {
        releasedRef.current = true;
        continueRender(renderHandle);
      }
    };
  }, [renderHandle, text, fontSize, fontFamily, fontWeight, fontStyle, letterSpacing, lineHeight, align, dw, dh]);

  const ssrFallback = typeof document === 'undefined';
  return (
    <span style={{ position: 'relative', display: 'inline-block', maxWidth: '100%' }}>
      {lines.map((line, idx) => {
        const p = underlineLineProgress(idx, localFrame, fps, lineTimesSec, durationSec);
        if (p <= 0.002) return null;
        return (
          <span
            key={idx}
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: line.left,
              top: line.bottom + offsetPx,
              width: Math.max(2, line.right - line.left),
              height: thickness,
              background: color,
              borderRadius: thickness / 2,
              transform: `scaleX(${p.toFixed(4)})`,
              transformOrigin: 'left center',
              zIndex: 0,
              pointerEvents: 'none',
            }}
          />
        );
      })}
      {ssrFallback && text.split('\n').map((lineText, lineIdx) => {
        if (!lineText.trim()) return null;
        const p = underlineLineProgress(lineIdx, localFrame, fps, lineTimesSec, durationSec);
        return (
          <span
            key={`ssr-ul-${lineIdx}`}
            aria-hidden="true"
            data-per-line-underline={lineIdx}
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: (lineIdx + 1) * fontSize * lineHeight - (fontSize * (lineHeight - 1)) / 2 + offsetPx,
              height: thickness,
              background: color,
              borderRadius: thickness / 2,
              transform: `scaleX(${p.toFixed(4)})`,
              transformOrigin: 'left center',
              zIndex: 0,
              pointerEvents: 'none',
            }}
          />
        );
      })}
      <span ref={innerRef} style={{ position: 'relative', zIndex: 1, display: 'inline-block', maxWidth: '100%' }}>
        {children}
      </span>
    </span>
  );
}

export function TextLayer({ item, canvasW, canvasH, fit, frameOffset = 0 }: {
  item: TimelineItem;
  canvasW: number;
  canvasH: number;
  fit: AspectFit;
  frameOffset?: number;
}) {
  const dw = item.width ?? 1920;
  const dh = item.height ?? 1080;
  const scale = fit === 'cover' ? Math.max(canvasW / dw, canvasH / dh) : Math.min(canvasW / dw, canvasH / dh);
  const style = resolveTextStyle(item.props ?? {});
  const rawLocalFrame = useCurrentFrame() + (item.frameOffset ?? 0) + frameOffset;
  const { fps } = useVideoConfig();
  const localFrame = quantizeLocalFrame(rawLocalFrame, fps, item.posterizeFps);
  const effectiveDuration = item.sourceDurationInFrames ?? item.durationInFrames;
  const progress = animationProgress(localFrame, effectiveDuration,
    style.entrance === 'none' ? 0 : style.entranceFrames, style.exit === 'none' ? 0 : style.exitFrames);
  const strikeStartFrame = Math.max(0, style.strikeStartSec * fps);
  const strikeSpanFrames = Math.max(1, style.strikeDurationSec * fps);
  const rawStrikeP = style.strikeAnimated
    ? Math.max(0, Math.min(1, (localFrame - strikeStartFrame) / strikeSpanFrames))
    : 0;
  const strikeP = 1 - Math.pow(1 - rawStrikeP, 3);
  const hlStartFrame = Math.max(0, style.highlightStartSec * fps);
  const hlSpanFrames = Math.max(1, style.highlightDurationSec * fps);
  const rawHlP = style.highlightAnimated
    ? Math.max(0, Math.min(1, (localFrame - hlStartFrame) / hlSpanFrames))
    : 1;
  const hlTimedP = style.highlightAnimated ? 1 - Math.pow(1 - rawHlP, 4) : 1;
  const hlEntranceP = style.entrance === 'highlighter' ? 1 - Math.pow(1 - progress.entrance, 4) : 1;
  const showHighlight = style.highlightAnimated || style.entrance === 'highlighter';
  const hlScaleX = showHighlight ? hlEntranceP * hlTimedP : 0;
  const entranceStyle = titleAnimationStyle(style.entrance, progress.entrance, style.letterSpacing);
  const exitStyle = titleAnimationStyle(style.exit, progress.exit, style.letterSpacing);
  const typingProgress = Math.min(style.entrance === 'typewriter' ? progress.entrance : 1, style.exit === 'typewriter' ? progress.exit : 1);
  const baselineProgress = Math.min(style.entrance === 'baseline-up' ? progress.entrance : 1, style.exit === 'baseline-up' ? progress.exit : 1);
  const staggerMode = (style.entrance === 'word-stagger' || style.exit === 'word-stagger')
    ? 'word'
    : (style.entrance === 'stagger-up' || style.exit === 'stagger-up')
      ? 'char'
      : null;
  const staggerProgress = Math.min(
    (style.entrance === 'stagger-up' || style.entrance === 'word-stagger') ? progress.entrance : 1,
    (style.exit === 'stagger-up' || style.exit === 'word-stagger') ? progress.exit : 1,
  );
  const graphemes = typingProgress < 1 ? titleGraphemes(style.text) : [];
  const renderTextBody = () => {
    if (typingProgress < 1) {
      return graphemes.map((glyph, index) => (
        <span key={index} style={{ visibility: index < Math.floor(graphemes.length * typingProgress) ? 'visible' : 'hidden' }}>
          {glyph}
        </span>
      ));
    }
    if (baselineProgress < 1) {
      const lines = style.text.split('\n');
      const totalStagger = Math.min(0.45, Math.max(0, lines.length - 1) * 0.14);
      const step = lines.length > 1 ? totalStagger / (lines.length - 1) : 0;
      const win = Math.max(0.25, 1 - totalStagger);
      return lines.map((line, lineIdx) => {
        const lp = Math.max(0, Math.min(1, (baselineProgress - lineIdx * step) / win));
        const eased = 1 - Math.pow(1 - lp, 4);
        return (
          <span
            key={lineIdx}
            aria-hidden="true"
            style={{
              display: 'block',
              overflow: 'hidden',
              clipPath: 'inset(-16% -8% 0% -8%)',
              paddingTop: '0.08em',
              marginTop: '-0.08em',
            }}
          >
            <span style={{ display: 'inline-block', transform: `translateY(${((1 - eased) * 116).toFixed(3)}%)` }}>
              {line || '\u00A0'}
            </span>
          </span>
        );
      });
    }
    if (staggerMode && staggerProgress < 1) {
      const units = staggerMode === 'word' ? titleWords(style.text) : titleGraphemes(style.text);
      const visibleCount = units.filter((u) => !/^\s+$/.test(u)).length;
      let seen = 0;
      const win = 0.45;
      return units.map((unit, idx) => {
        if (unit === '\n') return <br key={idx} />;
        if (/^\s+$/.test(unit)) return <span key={idx} aria-hidden="true">{unit}</span>;
        const start = visibleCount > 1 ? (seen / (visibleCount - 1)) * (1 - win) : 0;
        seen += 1;
        const lp = Math.max(0, Math.min(1, (staggerProgress - start) / win));
        const eased = 1 - Math.pow(1 - lp, 4);
        return (
          <span
            key={idx}
            aria-hidden="true"
            style={{
              display: 'inline-block',
              whiteSpace: 'pre',
              opacity: eased,
              transform: `translateY(${((1 - eased) * 42).toFixed(2)}%)`,
            }}
          >
            {unit}
          </span>
        );
      });
    }
    return style.text;
  };
  const align = style.align;
  const isLeftAnchored = style.anchor === 'top-left' || style.anchor === 'middle-left';
  const justify = isLeftAnchored ? 'flex-start' : (align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center');
  const alignItems = style.anchor === 'top-left' ? 'flex-start' : 'center';
  const containerPadding = style.anchor === 'top-left'
    ? `${TEXT_ANCHOR_MARGIN_Y}px ${TEXT_ANCHOR_MARGIN_X}px`
    : `0 ${TEXT_ANCHOR_MARGIN_X}px`;
  const cardBg = textBackgroundColor(style);
  const shadowCss = textShadowValue(style);
  const strokeFilterId = `cc-text-stroke-${sanitizeSvgId(useId())}`;
  const strokeQuality = getRemotionEnvironment().isRendering ? 'high' : 'preview';
  const strokeSpec: TextStrokeSpec | null = style.strokeWidth > 0
    ? { widthPx: style.strokeWidth, color: style.strokeColor, opacity: 1, quality: strokeQuality }
    : null;
  const accentLeft = style.accentBarPosition === 'left' ? style.accentBarWidth : 0;
  const accentTop = style.accentBarPosition === 'top' ? style.accentBarWidth : 0;
  const perLineActive = style.underlineMode === 'per-line-baseline';
  const extraUnderlineBottom = perLineActive ? (style.underlineOffsetPx + style.underlineThickness + 2) : 0;
  return (
    <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', overflow: 'hidden' }}>
      <TextStrokeFilterDefs id={strokeFilterId} spec={strokeSpec} />
      <div style={{ width: dw, height: dh, flexShrink: 0, transform: `scale(${scale})`, display: 'flex', alignItems, justifyContent: justify, padding: containerPadding, boxSizing: 'border-box' }}>
        <div style={{ maxWidth: '100%', ...entranceStyle }}><div style={{ maxWidth: '100%', ...exitStyle }}><div style={{
          position: 'relative',
          color: style.color,
          fontSize: style.fontSize,
          fontWeight: style.fontWeight,
          textAlign: align,
          maxWidth: '100%',
          fontFamily: style.fontFamily,
          fontStyle: style.fontStyle,
          textDecoration: style.textDecoration,
          letterSpacing: style.letterSpacing + (style.entrance === 'tracking' ? (1 - progress.entrance) * 24 : 0) + (style.exit === 'tracking' ? (1 - progress.exit) * 24 : 0),
          lineHeight: style.lineHeight,
          whiteSpace: 'pre-wrap',
          display: 'inline-block',
          paddingTop: style.backgroundPaddingY + accentTop,
          paddingBottom: style.backgroundPaddingY + extraUnderlineBottom,
          paddingLeft: style.backgroundPaddingX + accentLeft,
          paddingRight: style.backgroundPaddingX,
          borderRadius: style.backgroundRadius,
          backgroundColor: cardBg,
          boxShadow: cardBg ? shadowCss : undefined,
          overflow: cardBg && style.accentBarPosition !== 'none' ? 'hidden' : undefined,
        }}>
          {style.accentBarPosition !== 'none' && (
            <span
              aria-hidden
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                ...(style.accentBarPosition === 'left'
                  ? { bottom: 0, width: style.accentBarWidth }
                  : { right: 0, height: style.accentBarWidth }),
                background: style.accentBarColor,
                pointerEvents: 'none',
              }}
            />
          )}
          {showHighlight && hlScaleX > 0 && (
            <span
              aria-hidden
              style={{
                position: 'absolute',
                left: '-0.12em',
                right: '-0.12em',
                bottom: '0.06em',
                height: `${style.highlightHeightPct}%`,
                background: textColorWithOpacity(style.highlightColor, style.highlightOpacity),
                borderRadius: 4,
                transform: `scaleX(${hlScaleX})`,
                transformOrigin: 'left center',
                zIndex: 0,
                pointerEvents: 'none',
              }}
            />
          )}
          <span
            aria-label={style.text}
            style={{
              position: 'relative',
              zIndex: 1,
              display: 'inline-block',
              maxWidth: '100%',
              textDecoration: style.textDecoration,
              filter: strokeSpec ? composeTextFilterCss(strokeFilterId, cardBg ? undefined : shadowCss) : undefined,
              textShadow: !strokeSpec && !cardBg ? shadowCss : undefined,
            }}
          >
            {perLineActive ? (
              <PerLineBaselineText
                text={style.text}
                fontSize={style.fontSize}
                fontFamily={style.fontFamily}
                fontWeight={style.fontWeight}
                fontStyle={style.fontStyle}
                letterSpacing={style.letterSpacing}
                lineHeight={style.lineHeight}
                align={align}
                dw={dw}
                dh={dh}
                color={style.underlineColor}
                thickness={style.underlineThickness}
                offsetPx={style.underlineOffsetPx}
                lineTimesSec={style.underlineLineTimesSec}
                durationSec={style.underlineDurationSec}
                localFrame={localFrame}
                fps={fps}
              >
                {renderTextBody()}
              </PerLineBaselineText>
            ) : renderTextBody()}
          </span>
          {style.strikeAnimated && strikeP > 0 && (
            <span
              aria-hidden
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: '52%',
                height: style.strikeThickness,
                background: style.strikeColor,
                borderRadius: style.strikeThickness / 2,
                transform: `translateY(-50%) scaleX(${strikeP})`,
                transformOrigin: 'left center',
                pointerEvents: 'none',
              }}
            />
          )}
        </div></div></div>
      </div>
    </AbsoluteFill>
  );
}

function PosterizedItemTemplate({
  Template,
  item,
  dw,
  dh,
  frameOffset,
}: {
  Template: ReturnType<typeof getCompiledTemplate>;
  item: TimelineItem;
  dw: number;
  dh: number;
  frameOffset: number;
}) {
  const curFrame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const baseOffset = (item.frameOffset ?? 0) + frameOffset;
  const stepped = quantizeLocalFrame(curFrame + baseOffset, fps, item.posterizeFps);
  return (
    <Template
      item={{
        props: item.props ?? {},
        width: dw,
        height: dh,
        durationInFrames: item.sourceDurationInFrames ?? item.durationInFrames,
        frameOffset: stepped - curFrame,
      }}
    />
  );
}

export function ItemLayer({ item, canvasW, canvasH, fit, borderRadius, frameOffset = 0 }: {
  item: TimelineItem;
  canvasW: number;
  canvasH: number;
  fit: AspectFit;
  borderRadius: number;
  frameOffset?: number;
}) {
  const dw = item.width ?? 1920;
  const dh = item.height ?? 1080;
  const scale = fit === 'cover' ? Math.max(canvasW / dw, canvasH / dh) : Math.min(canvasW / dw, canvasH / dh);
  try {
    const Template = getCompiledTemplate(item.code ?? '');
    const posterized = Boolean(item.posterizeFps && item.posterizeFps > 0);
    return (
      <VisualClipSurface item={item} fit={fit} canvasW={canvasW} canvasH={canvasH} borderRadius={borderRadius}>
        <div style={{ position: 'absolute', inset: 0, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
          <div style={{ width: dw, height: dh, position: 'relative', flexShrink: 0, transform: `scale(${scale})` }}>
            {posterized ? (
              <PosterizedItemTemplate Template={Template} item={item} dw={dw} dh={dh} frameOffset={frameOffset} />
            ) : (
              <Template item={{ props: item.props ?? {}, width: dw, height: dh, durationInFrames: item.sourceDurationInFrames ?? item.durationInFrames, frameOffset: (item.frameOffset ?? 0) + frameOffset }} />
            )}
          </div>
        </div>
      </VisualClipSurface>
    );
  } catch (error) {
    return (
      <AbsoluteFill style={{ color: '#f88', fontFamily: 'monospace', fontSize: 20, padding: 40, whiteSpace: 'pre-wrap' }}>
        {(item.name + ' — compile error:\n') + (error instanceof Error ? error.message : String(error))}
      </AbsoluteFill>
    );
  }
}
