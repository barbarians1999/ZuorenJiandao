import { memo, useId, useMemo } from 'react';
import { AbsoluteFill, getRemotionEnvironment, useCurrentFrame, useVideoConfig } from 'remotion';
import type { CaptionLayout, CaptionMotionPreset, CaptionPage, CaptionsData, CaptionTemplate } from './types';
import type { CaptionStyle } from './styles';
import { currentWordIndex, activeTranslation, joinCaptionWords } from './types';
import type { TimelineItem } from '../editor/types';
import { laneGroupsFromPages, type LanePage } from './lanes';
import { activeCaptionPages, buildCaptionPages } from './captionPages';
import {
  canHoistCaptionStrokeFilter,
  captionBoxStyle,
  captionFlowStyle,
  captionGlyphStyle,
  captionNeedsWordActiveState,
  captionResolvedTextShadow,
  captionStrokeSpec,
  captionTypographyStyle,
  containerStyle,
  effectivePreset,
} from './renderStyles';
import { buildCaptionWordRuns } from './captionWordRuns';
import { captionPageMotionStyle, captionWordMotionStyle } from './captionMotion';
import { isManualCaptionEntry } from './manualCaptions';
import { TextStrokeFilterDefs } from '../editor/TextStrokeFilterDefs';
import { composeTextFilterCss, sanitizeSvgId } from '../editor/textStroke';

const CAPTION_OVERLAY_STYLE = { pointerEvents: 'none', zIndex: 1 } as const;
const CAPTION_WORD_RUN_STYLE = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  maxWidth: '100%',
} as const;

// Renders the active caption page for the current frame. Lives inside the
// Remotion composition, so it shows in the Player preview AND burns into export.
export const CaptionsLayer = memo(function CaptionsLayer({ captions, items, hiddenKey }: { captions: CaptionsData; items: TimelineItem[]; hiddenKey?: string | null }) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const ms = (frame / fps) * 1000; // absolute timeline ms (words already re-timed)
  // Multi-lane scope(sourceEntries)→ lane engine; otherwise single-stream old path (bytes unchanged)
  if (captions.sourceEntries?.length) return <MultiLaneCaptions captions={captions} items={items} ms={ms} width={width} height={height} hiddenKey={hiddenKey} />;
  return <SingleStreamCaptions captions={captions} items={items} ms={ms} width={width} height={height} fps={fps} hiddenKey={hiddenKey} />;
});

function SingleStreamCaptions({ captions, items, ms, width, height, fps, hiddenKey }: { captions: CaptionsData; items: TimelineItem[]; ms: number; width: number; height: number; fps: number; hiddenKey?: string | null }) {
  const basePreset = useMemo(() => effectivePreset(captions), [captions]);

  const pages = useMemo(() => buildCaptionPages(captions, items, fps), [captions, items, fps]);
  const identity = activeCaptionPages(pages, ms, fps)[0];
  const preset = useMemo(
    () => (identity?.fontOverride ? { ...basePreset, ...identity.fontOverride } : basePreset),
    [basePreset, identity?.fontOverride],
  );
  const page = identity?.page;
  if (!page || !identity || (hiddenKey && hiddenKey === `single:${identity.id}`)) return null;
  const curIdx = currentWordIndex(page, ms);
  const hasWordMotion = Boolean(captions.motionPreset && captions.motionPreset !== 'none');
  const effectiveCurrentIndex = captionNeedsWordActiveState(preset) ? curIdx : -1;
  const effectiveWordMs = hasWordMotion ? ms : 0;
  const translated = captions.bilingual && captions.translation ? activeTranslation(captions.translation, ms) : null;

  return (
    <AbsoluteFill style={CAPTION_OVERLAY_STYLE}>
      <div style={containerStyle(preset, captions.template, width, height, captions.layout)}>
        <div style={captionPageMotionStyle(captions.motionPreset, page, ms)}>
          {preset.wholeLine ? (
            <WholeLineCaption
              page={page}
              preset={preset}
              height={height}
              motionPreset={captions.motionPreset}
              ms={effectiveWordMs}
            />
          ) : (
            <CaptionWordFlow
              page={page}
              preset={preset}
              height={height}
              currentIndex={effectiveCurrentIndex}
              motionPreset={captions.motionPreset}
              ms={effectiveWordMs}
            />
          )}
          {translated?.text && <div style={translationStyle(captions.template)}>{translated.text}</div>}
        </div>
      </div>
    </AbsoluteFill>
  );
}

const WholeLineCaption = memo(function WholeLineCaption({
  page,
  preset,
  height,
  motionPreset,
  ms,
}: {
  page: CaptionPage;
  preset: CaptionStyle;
  height: number;
  motionPreset: CaptionMotionPreset | undefined;
  ms: number;
}) {
  const strokeFilterId = `cc-cap-stroke-${sanitizeSvgId(useId())}`;
  const strokeQuality = getRemotionEnvironment().isRendering ? 'high' : 'preview';
  const strokeSpec = captionStrokeSpec(preset, 1, strokeQuality);
  const typography = captionTypographyStyle(preset, height);
  return (
    <div style={{ ...typography, ...captionBoxStyle(preset, false, true), whiteSpace: 'pre-wrap' }}>
      <TextStrokeFilterDefs id={strokeFilterId} spec={strokeSpec} />
      <div style={captionGlyphStyle(preset, false, strokeSpec ? strokeFilterId : null)}>
        {page.words.map((word, index) => {
          const previous = page.words[index - 1];
          const text = previous ? joinCaptionWords([previous, word]).slice(previous.text.length) : word.text;
          return (
            <span key={word.id ?? index} style={captionWordMotionStyle(motionPreset, word, ms)}>
              {text}
            </span>
          );
        })}
      </div>
    </div>
  );
});

const CaptionWordFlow = memo(function CaptionWordFlow({
  page,
  preset,
  height,
  currentIndex,
  motionPreset,
  ms,
}: {
  page: CaptionPage;
  preset: CaptionStyle;
  height: number;
  currentIndex: number;
  motionPreset: CaptionMotionPreset | undefined;
  ms: number;
}) {
  const strokeFilterId = `cc-cap-stroke-${sanitizeSvgId(useId())}`;
  const strokeQuality = getRemotionEnvironment().isRendering ? 'high' : 'preview';
  const strokeSpec = captionStrokeSpec(preset, 1, strokeQuality);
  const hoistStroke = Boolean(strokeSpec) && canHoistCaptionStrokeFilter(preset, motionPreset);
  const containerFilter = hoistStroke
    ? composeTextFilterCss(strokeFilterId, captionResolvedTextShadow(preset))
    : undefined;
  const typography = captionTypographyStyle(preset, height);
  const runs = buildCaptionWordRuns(page.words, preset.displayMode === 'stacked');
  return (
    <>
      <TextStrokeFilterDefs id={strokeFilterId} spec={strokeSpec} />
      <div style={{ ...captionFlowStyle(preset), ...(containerFilter ? { filter: containerFilter } : {}) }}>
        {runs.map((run) => (
          <span key={run.words[0]?.id ?? run.startIndex} style={CAPTION_WORD_RUN_STYLE}>
            {run.words.map((word, runIndex) => {
              const index = run.startIndex + runIndex;
              const isActive = index === currentIndex;
              const glyphStyle = hoistStroke
                ? { color: isActive ? preset.highlightColor : preset.color, textShadow: 'none' }
                : captionGlyphStyle(preset, isActive, strokeSpec ? strokeFilterId : null);
              return (
                <span
                  key={word.id ?? index}
                  style={{
                    position: 'relative',
                    ...typography,
                    ...captionBoxStyle(preset, isActive),
                    ...captionWordMotionStyle(motionPreset, word, ms),
                  }}
                >
                  <span
                    style={{
                      display: 'inline-block',
                      textDecorationLine: typography.textDecorationLine,
                      ...glyphStyle,
                    }}
                  >
                    {word.text}
                  </span>
                </span>
              );
            })}
          </span>
        ))}
      </div>
    </>
  );
});

// The translated second line: smaller, non-uppercase, sits under the original.
function translationStyle(template: CaptionTemplate): React.CSSProperties {
  const base: React.CSSProperties = { marginTop: '0.35em', textTransform: 'none', fontWeight: 600, textAlign: 'center' };
  if (template === 'tiktok') return { ...base, fontSize: 54, color: '#ffe14d', textShadow: '0 3px 12px rgba(0,0,0,0.7)' };
  if (template === 'netflix') return { ...base, fontSize: 42, color: '#e8e8e8', textShadow: '0 2px 6px rgba(0,0,0,0.9)' };
  return { ...base, fontSize: 40, color: '#ffe14d' };
}

// ──Multi-lane rendering (source three brothers positions/layout_policy/source_update)────────────────
// lanes.ts produces "anchor group → lane page"; here it is placed group by group and rendered lane by lane (each lane has its own
// per-source style override + karaoke highlighting). Shared block groups (anchor is not set) use captions.layout.
function MultiLaneCaptions({ captions, items, ms, width, height, hiddenKey }: { captions: CaptionsData; items: TimelineItem[]; ms: number; width: number; height: number; hiddenKey?: string | null }) {
  const { fps } = useVideoConfig();
  const basePreset = useMemo(() => effectivePreset(captions), [captions]);
  // Pages depend only on captions/items/fps: computed once per change, NOT per
  // animation frame. ms changes every tick and must not invalidate the whole
  // merge + pagination pipeline (the freeze for large merged source sets).
  const lanePages = useMemo(() => buildCaptionPages(captions, items, fps), [captions, items, fps]);
  const groups = useMemo(() => laneGroupsFromPages(lanePages, captions, ms, fps), [lanePages, captions, ms, fps]);
  if (!groups?.length) return null;
  return (
    <AbsoluteFill style={CAPTION_OVERLAY_STYLE}>
      {groups.map((g, gi) => {
        const visibleLanes = hiddenKey
          ? g.lanes.filter((lane) => {
              const cueId = lane.page.words[0]?.id;
              if (isManualCaptionEntry(lane.entry) && cueId && hiddenKey === `manual:${lane.entry.id}:${cueId}`) {
                return false;
              }
              return hiddenKey !== `single:${lane.pageId}`;
            })
          : g.lanes;
        if (!visibleLanes.length) return null;
        const layout: CaptionLayout | undefined = g.anchor
          ? {
              anchor: g.anchor,
              offsetXRatio: g.offsetXRatio,
              offsetYRatio: g.offsetYRatio,
              widthRatio: g.widthRatio,
              scale: g.scale,
              rotation: g.rotation,
              opacity: g.opacity,
            }
          : captions.layout;
        return (
          <div key={gi} style={containerStyle(basePreset, captions.template, width, height, layout)}>
            {visibleLanes.map((lane, li) => (
              <LaneCaption
                key={lane.entry.id || li}
                lane={lane}
                basePreset={basePreset}
                height={height}
                motionPreset={captions.motionPreset}
                ms={ms}
              />
            ))}
          </div>
        );
      })}
    </AbsoluteFill>
  );
}

function LaneCaption({
  lane,
  basePreset,
  height,
  motionPreset,
  ms,
}: {
  lane: LanePage;
  basePreset: CaptionStyle;
  height: number;
  motionPreset: CaptionsData['motionPreset'];
  ms: number;
}) {
  const preset = useMemo<CaptionStyle>(
    () => ({ ...basePreset, ...lane.entry.style, ...lane.fontOverride }),
    [basePreset, lane.entry.style, lane.fontOverride],
  );
  const hasWordMotion = Boolean(motionPreset && motionPreset !== 'none');
  const effectiveCurrentIndex = captionNeedsWordActiveState(preset) ? lane.curIdx : -1;
  const effectiveWordMs = hasWordMotion ? ms : 0;
  const content = preset.wholeLine ? (
    <WholeLineCaption
      page={lane.page}
      preset={preset}
      height={height}
      motionPreset={motionPreset}
      ms={effectiveWordMs}
    />
  ) : (
    <CaptionWordFlow
      page={lane.page}
      preset={preset}
      height={height}
      currentIndex={effectiveCurrentIndex}
      motionPreset={motionPreset}
      ms={effectiveWordMs}
    />
  );
  return <div style={captionPageMotionStyle(motionPreset, lane.page, ms)}>{content}</div>;
}
