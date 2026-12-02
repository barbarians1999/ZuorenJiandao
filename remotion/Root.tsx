import { Composition } from 'remotion';
import { TimelineComposition } from '../src/editor/TimelineComposition';
import { collectOverlayCaptionTiming } from '../src/captions/overlaySpans';
import { collectOverlayMotionGraphicTiming } from '../src/editor/overlayMotionProbe';
import { timelineDuration, type TimelineState } from '../src/editor/types';
import { resolveTimelineRenderPlan } from '../src/editor/sequenceGraph';
import { loadProjectFonts, setGoogleFontCacheMap } from '../src/fonts/googleFonts';

// Register local faces; TimelineComposition registers used Google faces before render.
loadProjectFonts();

// A single composition that renders the entire editor timeline. Its dimensions
// and length are derived per-render from the `state` input prop, so the headless
// render matches whatever the Player shows in the browser.
const EMPTY_STATE: TimelineState = {
  fps: 30,
  width: 1920,
  height: 1080,
  items: [],
  selectedId: null,
};

function CompositionWithFontCache(props: React.ComponentProps<typeof TimelineComposition>) {
  const cacheMap = (props as { __googleFontCacheMap?: Record<string, string> }).__googleFontCacheMap;
  if (cacheMap) setGoogleFontCacheMap(cacheMap);
  return <TimelineComposition {...props} />;
}

export function Root() {
  return (
    <Composition
      id="timeline"
      component={CompositionWithFontCache}
      defaultProps={{ state: EMPTY_STATE, transparent: false }}
      // Metadata comes from the timeline itself — same source of truth as the
      // Player (see timelineDuration in src/editor/types.ts). Min 1 frame.
      calculateMetadata={async ({ props }) => {
        const { state, project, timelineId, __collectOverlaySpans, __googleFontCacheMap, ...rest } = props as typeof props & {
          __collectOverlaySpans?: unknown;
          __googleFontCacheMap?: Record<string, string>;
        };
        if (__googleFontCacheMap) setGoogleFontCacheMap(__googleFontCacheMap);
        const durationInFrames = project && timelineId
          ? resolveTimelineRenderPlan(project, timelineId).durationInFrames
          : timelineDuration(state);
        const clampedDuration = Math.max(1, durationInFrames);
        const spanRange = __collectOverlaySpans as { rangeStart?: number; rangeEnd?: number } | undefined;
        const spanStart = spanRange ? Math.max(0, Math.floor(spanRange.rangeStart ?? 0)) : 0;
        const spanEnd = spanRange ? Math.min(clampedDuration, Math.ceil(spanRange.rangeEnd ?? clampedDuration)) : 0;
        const overlayCaptionInfo = spanRange
          ? collectOverlayCaptionTiming(state, spanStart, spanEnd)
          : undefined;
        const overlayMgInfo = spanRange
          ? await collectOverlayMotionGraphicTiming(state, spanStart, spanEnd)
          : undefined;
        return {
          durationInFrames: clampedDuration,
          fps: state.fps,
          width: state.width,
          height: state.height,
          ...(overlayCaptionInfo || overlayMgInfo
            ? {
              props: {
                state,
                project,
                timelineId,
                ...rest,
                ...(overlayCaptionInfo ? { __overlayCaptionInfo: overlayCaptionInfo } : {}),
                ...(overlayMgInfo ? { __overlayMgInfo: overlayMgInfo } : {}),
              },
            }
            : {}),
        };
      }}
      // Fallbacks only; calculateMetadata overrides these before every render.
      durationInFrames={Math.max(1, timelineDuration(EMPTY_STATE))}
      fps={EMPTY_STATE.fps}
      width={EMPTY_STATE.width}
      height={EMPTY_STATE.height}
    />
  );
}
