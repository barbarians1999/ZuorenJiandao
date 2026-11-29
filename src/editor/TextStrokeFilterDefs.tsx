import { buildTextStrokeFilterModel, type TextStrokeSpec } from './textStroke';

const HIDDEN_FILTER_SVG_STYLE = {
  position: 'absolute',
  width: 0,
  height: 0,
  overflow: 'hidden',
  pointerEvents: 'none',
} as const;

/**
 * Renders an invisible SVG `<filter>` definition referenced via CSS `filter: url(#id)`
 * so multi-word captions and titles share a single crisp, spike-free outer stroke filter.
 */
export function TextStrokeFilterDefs({ id, spec }: {
  id: string;
  spec: TextStrokeSpec | null | undefined;
}) {
  const model = buildTextStrokeFilterModel(spec);
  if (!model) return null;

  return (
    <svg
      aria-hidden="true"
      width={0}
      height={0}
      style={HIDDEN_FILTER_SVG_STYLE}
    >
      <defs>
        <filter
          id={id}
          x={model.region.x}
          y={model.region.y}
          width={model.region.width}
          height={model.region.height}
          colorInterpolationFilters="sRGB"
        >
          {model.coreDilatePx > 0 && (
            <feMorphology
              in="SourceAlpha"
              operator="dilate"
              radius={model.coreDilatePx}
              result="coreMask"
            />
          )}
          {model.stage1Offsets.map((offset, index) => (
            <feOffset
              key={`s1-${index}`}
              in="SourceAlpha"
              dx={offset.dx}
              dy={offset.dy}
              result={`s1_${index}`}
            />
          ))}
          <feMerge result="stage1Mask">
            <feMergeNode in={model.coreDilatePx > 0 ? 'coreMask' : 'SourceAlpha'} />
            {model.stage1Offsets.map((_, index) => (
              <feMergeNode key={`m1-${index}`} in={`s1_${index}`} />
            ))}
          </feMerge>

          {model.stage2Offsets.map((offset, index) => (
            <feOffset
              key={`s2-${index}`}
              in="stage1Mask"
              dx={offset.dx}
              dy={offset.dy}
              result={`s2_${index}`}
            />
          ))}
          <feMerge result="outlineMask">
            <feMergeNode in="stage1Mask" />
            {model.stage2Offsets.map((_, index) => (
              <feMergeNode key={`m2-${index}`} in={`s2_${index}`} />
            ))}
          </feMerge>

          <feFlood
            floodColor={model.color}
            floodOpacity={model.opacity}
            result="strokeFlood"
          />
          <feComposite
            in="strokeFlood"
            in2="outlineMask"
            operator="in"
            result="coloredStroke"
          />
          <feMerge>
            <feMergeNode in="coloredStroke" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
    </svg>
  );
}
