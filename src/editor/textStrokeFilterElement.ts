import * as React from 'react';
import { buildTextStrokeFilterModel, type TextStrokeFilterModel, type TextStrokeSpec } from './textStroke';

const HIDDEN_FILTER_SVG_STYLE = {
  position: 'absolute',
  width: 0,
  height: 0,
  overflow: 'hidden',
  pointerEvents: 'none',
} as const;

/**
 * Emit circular Euclidean dilation + pre-gate + isotropic Gaussian AA primitives inside
 * an enclosing SVG `<filter>`, producing `resultName` as the dilated alpha silhouette.
 */
export function CircularDilationPrimitives({
  model,
  resultName,
}: {
  model: TextStrokeFilterModel;
  resultName: string;
}): React.ReactElement {
  const stage0Input = model.preGate ? 'stage_0' : 'SourceAlpha';
  const finalStageResult = model.aa ? `stage_${model.stages.length}` : resultName;
  return React.createElement(
    React.Fragment,
    null,
    model.preGate
      ? React.createElement(
          'feComponentTransfer',
          { in: 'SourceAlpha', result: 'stage_0' },
          React.createElement('feFuncA', {
            type: 'linear',
            slope: model.preGate.slope,
            intercept: model.preGate.intercept,
          }),
        )
      : null,
    model.coreDilatePx > 0
      ? React.createElement('feMorphology', {
          in: stage0Input,
          operator: 'dilate',
          radius: model.coreDilatePx,
          result: 'coreMask',
        })
      : null,
    ...model.stages.map((stage, stageIdx) => {
      const inputName = stageIdx === 0 ? stage0Input : `stage_${stageIdx}`;
      const baseNode = stageIdx === 0 && model.coreDilatePx > 0 ? 'coreMask' : inputName;
      const isLastStage = stageIdx === model.stages.length - 1;
      const outputName = isLastStage && !model.aa ? finalStageResult : `stage_${stageIdx + 1}`;
      return React.createElement(
        React.Fragment,
        { key: `stage-${stageIdx}` },
        ...stage.offsets.map((offset, offsetIdx) =>
          React.createElement('feOffset', {
            key: `o-${stageIdx}-${offsetIdx}`,
            in: inputName,
            dx: offset.dx,
            dy: offset.dy,
            result: `s${stageIdx}_${offsetIdx}`,
          }),
        ),
        React.createElement(
          'feMerge',
          { result: outputName },
          React.createElement('feMergeNode', { in: baseNode }),
          ...stage.offsets.map((_, offsetIdx) =>
            React.createElement('feMergeNode', {
              key: `m-${stageIdx}-${offsetIdx}`,
              in: `s${stageIdx}_${offsetIdx}`,
            }),
          ),
        ),
      );
    }),
    model.aa
      ? React.createElement('feGaussianBlur', {
          in: finalStageResult,
          stdDeviation: model.aa.blurPx,
          result: 'softOutline',
        })
      : null,
    model.aa
      ? React.createElement(
          'feComponentTransfer',
          { in: 'softOutline', result: resultName },
          React.createElement('feFuncA', {
            type: 'linear',
            slope: model.aa.slope,
            intercept: model.aa.intercept,
          }),
        )
      : null,
  );
}

type StrokeFilterProps = {
  id: string;
  spec: TextStrokeSpec | null | undefined;
};

function areStrokeSpecsEqual(
  a: TextStrokeSpec | null | undefined,
  b: TextStrokeSpec | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.widthPx === b.widthPx
    && a.color === b.color
    && a.opacity === b.opacity
    && Boolean(a.hollow) === Boolean(b.hollow)
    && (a.quality ?? 'high') === (b.quality ?? 'high');
}

function areStrokeFilterPropsEqual(prev: StrokeFilterProps, next: StrokeFilterProps): boolean {
  return prev.id === next.id && areStrokeSpecsEqual(prev.spec, next.spec);
}

function TextStrokeFilterDefsImpl({ id, spec }: StrokeFilterProps): React.ReactElement | null {
  const model = buildTextStrokeFilterModel(spec);
  if (!model) return null;

  const paintNode = model.hollow
    ? React.createElement('feComposite', {
        in: 'coloredStroke',
        in2: 'SourceAlpha',
        operator: 'out',
      })
    : React.createElement(
        'feMerge',
        null,
        React.createElement('feMergeNode', { in: 'coloredStroke' }),
        React.createElement('feMergeNode', { in: 'SourceGraphic' }),
      );

  return React.createElement(
    'svg',
    {
      'aria-hidden': true,
      width: 0,
      height: 0,
      style: HIDDEN_FILTER_SVG_STYLE,
    },
    React.createElement(
      'defs',
      null,
      React.createElement(
        'filter',
        {
          id,
          x: model.region.x,
          y: model.region.y,
          width: model.region.width,
          height: model.region.height,
          colorInterpolationFilters: 'sRGB',
        },
        React.createElement(CircularDilationPrimitives, { model, resultName: 'aaOutline' }),
        React.createElement('feFlood', {
          floodColor: model.color,
          floodOpacity: model.opacity,
          result: 'strokeFlood',
        }),
        React.createElement('feComposite', {
          in: 'strokeFlood',
          in2: 'aaOutline',
          operator: 'in',
          result: 'coloredStroke',
        }),
        paintNode,
      ),
    ),
  );
}

/**
 * Renders an invisible SVG `<filter>` definition referenced via CSS `filter: url(#id)`
 * so multi-word captions, titles, and hollow outlines share a single smooth, spike-free outer stroke filter.
 */
export const TextStrokeFilterDefs = React.memo(TextStrokeFilterDefsImpl, areStrokeFilterPropsEqual);
