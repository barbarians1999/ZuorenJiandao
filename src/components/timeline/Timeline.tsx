import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { theme, themeAlpha } from '../../theme';
import {
  TRANSITION_LABELS, captionsOnTrack, defaultImportTrackId, isEffectTrack, isEligibleDefaultImportTrack, isTextTrack, selectedIdsOf, trackKind, type TrackFlags, type TrackId, type TrackKind,
} from '../../editor/types';
import { ClipContextMenu } from './ClipContextMenu';
import { Icon } from '../icons';
import { CaptionStyleMenu } from '../../captions/CaptionStyleMenu';
import { CaptionTrackLane } from '../../captions/CaptionTrackLane';
import { captionSelectionsInFrameRange, selectableCaptionSelectionsOnTrackSide } from '../../captions/captionSelection';
import { removeManualCue } from '../../captions/manualCaptions';
import { TrackHead } from './TrackHead';
import { TrackLane } from './TrackLane';
import { TimelineToolbar } from './TimelineToolbar';
import { TimelineRuler } from './TimelineRuler';
import { MarkerEditor } from './MarkerEditor';
import { trackDeletePlan } from './trackDelete';
import { TrackContextMenu } from './TrackContextMenu';
import { TransitionContextMenu } from './TransitionContextMenu';
import { closeCaptionTrackGaps, trackClearPlan } from './trackContextOperations';
import { HEADER_W, RULER_H } from './timelineUtil';
import {
  CAPTION_SELECTION_OWNER_SELECTOR,
  CAPTION_SELECTION_TIMELINE_CLIP_SELECTOR,
  CAPTION_SELECTION_TIMELINE_HEAD_SELECTOR,
  CAPTION_SELECTION_TIMELINE_REGION_SELECTOR,
  shouldClearCaptionSelectionFromPointer,
} from '../../captions/captionSelectionInteraction';
import type { TimelineProps } from './timelineTypes';
import { useTimelineController } from './useTimelineController';
import { SceneDetectionDialog } from '../../scene-detection/SceneDetectionDialog';
import { mainTrackId } from '../../editor/magneticTimeline';
import { canItemMoveToTrack, selectableItemIdsOnTrackSide } from '../../editor/multiSelect';
import { planTrackStepReorder, resolveTrackHeaderDrop, trackDisplayLabel, type TrackDropSide } from './trackHeaderReorder';
import { showAppToast } from '../../ui/appToast';

const EMPTY_TRACK_SELECTION_IDS: ReadonlySet<string> = new Set();
const EMPTY_TRACK_FLAGS: TrackFlags = {};
const EMPTY_SELECTED_ITEM_IDS: readonly string[] = [];

export function Timeline(props: TimelineProps) {
  const {
    state, commands, playerRef, onRecordVoiceover, onReviewItem, onDropExternalFiles,
    selectedCaptions, onSelectCaption, onMarqueeCaptionSelect,
    t, total, empty, trackIds, indexes, attachmentFeedback, innerRef, scrollRef,
    relinkInputRef, trackInsertInputRef,
    hoverGuideRef, captionSelectionMovePreview, setCaptionSelectionMovePreview,
    commitTimelineSelectionMove, zoom, zoomMin, zoomMax, setZoom, px, metaOf,
    playheadRef, playheadLineRef, toolbarTimecodeRef, rulerTimecodeRef,
    playing, editMode, placeMode, setPlaceMode, snapping, hoverPreviewEnabled, setHoverPreviewEnabled,
    captionsVisible, captionMenu, setCaptionMenu, trackMenu, setTrackMenu, transitionMenu, setTransitionMenu,
    duckMenu, setDuckMenu, captionError, setCaptionError,
    moveCaptionCue, openCaptionTrackMenu, openDuckTrackMenu,
    closeTrackDrillMenu, backFromTrackDrillMenu, recorder, toggleCaptions,
    pickMode, ctxMenu, setCtxMenu, fxClip, setFxClip, clipJob, setClipJob,
    beginRelink, relinkFile, beginTrackInsert, insertTrackFiles, exportMg, convertToVideo,
    innerW, visibleWindow, rowHeightOf, trackTopOffsets, tracksHeight, trackHeights, setTrackHeight,
    majorFrames, minorFrames, minorTicksPerMajor, rulerFrameMode, rulerSpanFrames,
    frameFromClientX, trackFromClientY, copyCaptionSelections, pasteCaptionClipboard,
    pointer, drag, marqueeBoxRef, pickDrag, startPick, onPointerMove, onPointerUp, onPointerCancel, cancelSeekGesture,
    activeSelectionMovePreview, libDropTarget, setLibDropTarget,
    applyLibraryToClip, applyLibraryToTrack, seekTo, scrubTo, seekFrame,
    clearHoverPreview, updateHoverPreview, startSeekGesture, updateSeekGesture, finishSeekGesture,
    markers, zoneIn, zoneOut, editing, editMarker, setEditMarker, pinnedItemIds, selectedIds,
    selectedTrackId, setSelectedTrackId,
  } = useTimelineController(props);
  const setDefaultImportTrack = useCallback((trackId: TrackId, kind: TrackKind) => {
    const main = mainTrackId(state);
    commands.applyState({
      ...state,
      interaction: {
        ...state.interaction,
        ...(main ? { mainTrackId: main } : {}),
        defaultImportTracks: {
          ...state.interaction?.defaultImportTracks,
          [kind]: trackId,
        },
      },
    });
    showAppToast(t('已将「{name}」设为默认导入轨道', { name: trackDisplayLabel(state, trackId, t) }));
  }, [commands, state, t]);
  const lastPlayheadGripX = useRef<number | null>(null);
  const clearSelectedTrack = useCallback(() => setSelectedTrackId(null), [setSelectedTrackId]);
  const dragSelectionIdSet = useMemo<ReadonlySet<string>>(
    () => (drag?.mode === 'move' && pointer.dragSelection.itemIds.length > 0
      ? new Set(pointer.dragSelection.itemIds)
      : EMPTY_TRACK_SELECTION_IDS),
    [drag?.mode, pointer.dragSelection.itemIds],
  );
  const penDragTrackId = useMemo(
    () => (pointer.penDrag ? indexes.itemById.get(pointer.penDrag.itemId)?.track ?? null : null),
    [indexes.itemById, pointer.penDrag],
  );
  const activeDragTrackIdsRef = useRef<ReadonlySet<TrackId> | null>(null);
  const activeDragTrackIds = useMemo<ReadonlySet<TrackId> | null>(() => {
    if (!drag) {
      activeDragTrackIdsRef.current = null;
      return null;
    }
    const touched = new Set<TrackId>([drag.baseTrack]);
    if (drag.targetTrack) touched.add(drag.targetTrack);
    for (const id of dragSelectionIdSet) {
      const item = indexes.itemById.get(id);
      if (item) touched.add(item.track);
    }
    if (drag.plannedState) {
      for (let i = 0; i < drag.plannedState.items.length; i += 1) {
        const nextItem = drag.plannedState.items[i]!;
        const prevItem = indexes.itemById.get(nextItem.id);
        if (!prevItem || prevItem.startFrame !== nextItem.startFrame || prevItem.durationInFrames !== nextItem.durationInFrames
          || prevItem.track !== nextItem.track || prevItem.srcInFrame !== nextItem.srcInFrame) {
          touched.add(nextItem.track);
          if (prevItem) touched.add(prevItem.track);
        }
      }
    }
    const prev = activeDragTrackIdsRef.current;
    if (prev && prev.size === touched.size) {
      let same = true;
      for (const id of touched) {
        if (!prev.has(id)) { same = false; break; }
      }
      if (same) return prev;
    }
    activeDragTrackIdsRef.current = touched;
    return touched;
  }, [drag, dragSelectionIdSet, indexes.itemById]);
  const sectionRef = useRef<HTMLElement>(null);
  const [trackReorderDrag, setTrackReorderDrag] = useState<{ sourceId: TrackId; targetId: TrackId | null; side: TrackDropSide | null; order: number | null } | null>(null);
  const trackReorderCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => { trackReorderCleanupRef.current?.(); }, []);
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) {
      sectionRef.current?.focus({ preventScroll: true });
    }
  }, []);
  const startTrackHeaderReorder = (event: ReactPointerEvent<HTMLDivElement>, sourceId: TrackId) => {
    event.preventDefault();
    event.stopPropagation();
    trackReorderCleanupRef.current?.();
    const pointerId = event.pointerId;
    const captureEl = event.currentTarget;
    try {
      captureEl.setPointerCapture(pointerId);
    } catch {
      // Ignore environments without pointer capture support.
    }
    const startY = event.clientY;
    const sourceKind = trackKind(state, sourceId);
    let active = false;
    let lastClientY = startY;
    let scrollRaf = 0;
    let current: { sourceId: TrackId; targetId: TrackId | null; side: TrackDropSide | null; order: number | null } = {
      sourceId,
      targetId: null,
      side: null,
      order: null,
    };
    const resolveTarget = (clientY: number) => {
      const rows = [...(innerRef.current?.querySelectorAll<HTMLElement>('[data-timeline-track-row]') ?? [])]
        .flatMap((row) => {
          const id = row.dataset.timelineTrackRow;
          if (!id || trackKind(state, id) !== sourceKind) return [];
          const rect = row.getBoundingClientRect();
          return [{ id, top: rect.top, bottom: rect.bottom }];
        });
      const resolved = resolveTrackHeaderDrop(state, sourceId, rows, clientY);
      return resolved
        ? { sourceId, targetId: resolved.targetId, side: resolved.side, order: resolved.order }
        : { sourceId, targetId: null, side: null, order: null };
    };
    const stopAutoScroll = () => {
      if (scrollRaf) {
        cancelAnimationFrame(scrollRaf);
        scrollRaf = 0;
      }
    };
    const tickAutoScroll = () => {
      scrollRaf = 0;
      const scroller = scrollRef.current;
      if (!active || !scroller) return;
      const rect = scroller.getBoundingClientRect();
      const edge = 36;
      const step = lastClientY < rect.top + edge ? -8 : lastClientY > rect.bottom - edge ? 8 : 0;
      if (!step) return;
      const prevTop = scroller.scrollTop;
      scroller.scrollTop += step;
      if (scroller.scrollTop !== prevTop) {
        current = resolveTarget(lastClientY);
        setTrackReorderDrag(current);
      }
      scrollRaf = requestAnimationFrame(tickAutoScroll);
    };
    const ensureAutoScroll = () => {
      if (!scrollRaf && active) {
        scrollRaf = requestAnimationFrame(tickAutoScroll);
      }
    };
    const cleanup = () => {
      stopAutoScroll();
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      window.removeEventListener('blur', onCancel);
      window.removeEventListener('keydown', onKey, true);
      try {
        if (captureEl.hasPointerCapture(pointerId)) captureEl.releasePointerCapture(pointerId);
      } catch {
        // Ignore if capture was already released.
      }
      trackReorderCleanupRef.current = null;
      setTrackReorderDrag(null);
    };
    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      lastClientY = moveEvent.clientY;
      if (!active && Math.abs(moveEvent.clientY - startY) < 4) return;
      active = true;
      moveEvent.preventDefault();
      current = resolveTarget(moveEvent.clientY);
      setTrackReorderDrag(current);
      ensureAutoScroll();
    };
    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      const shouldCommit = active;
      const committed = current;
      cleanup();
      if (!shouldCommit || committed.order === null) return;
      commands.updateTrack(committed.sourceId, { order: committed.order });
    };
    const onCancel = () => cleanup();
    const onPointerCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId === pointerId) cleanup();
    };
    const onKey = (keyEvent: KeyboardEvent) => { if (keyEvent.key === 'Escape') { keyEvent.preventDefault(); cleanup(); } };
    trackReorderCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    window.addEventListener('blur', onCancel);
    window.addEventListener('keydown', onKey, true);
  };
  const lastVideoTrackId = [...trackIds].reverse().find((id) => trackKind(state, id) === 'video') ?? null;
  const trackMetaPlans = useMemo(() => {
    const plans = new Map<TrackId, { deletePlan: ReturnType<typeof trackDeletePlan>; reorderPlan: ReturnType<typeof planTrackStepReorder> }>();
    for (const trackId of trackIds) {
      plans.set(trackId, {
        deletePlan: trackDeletePlan(state, trackId),
        reorderPlan: planTrackStepReorder(state, trackId),
      });
    }
    return plans;
  }, [state.captions, state.interaction?.mainTrackId, state.items, state.trackOrder, state.tracks, state.transitions, trackIds]);
  const [sceneDetectionItemId, setSceneDetectionItemId] = useState<string | null>(null);
  const sceneDetectionItem = sceneDetectionItemId
    ? state.items.find((item) => item.id === sceneDetectionItemId) ?? null
    : null;
  const draggedItem = drag ? indexes.itemById.get(drag.id) : undefined;
  const dragTargetLocked = !!drag && !drag.newTrackDrop && state.tracks?.[drag.targetTrack]?.locked;
  const dragTargetWrongKind = !!drag && !drag.newTrackDrop && drag.mode === 'move'
    && (draggedItem
      ? !canItemMoveToTrack(state, draggedItem, drag.targetTrack)
      : trackKind(state, drag.targetTrack) !== trackKind(state, drag.baseTrack));
  const dragWarning = !drag?.activated ? '' : drag.planError ? t(drag.planError)
    : drag.limitMessage ? t(drag.limitMessage)
      : dragTargetLocked ? t('目标轨道已锁定，片段不会移入；请拖到其他轨道。')
        : dragTargetWrongKind ? t('这条轨道不接受此类型，请拖到同类型轨道或新增区域。')
          : '';

  const openClipContextMenu = useCallback((menu: { id: string; x: number; y: number }) => {
    setTrackMenu(null);
    setTransitionMenu(null);
    setCtxMenu(menu);
  }, [setCtxMenu, setTrackMenu, setTransitionMenu]);
  const openTransitionContextMenu = useCallback((menu: { id: string; x: number; y: number }) => {
    setCtxMenu(null);
    setCaptionMenu(null);
    setDuckMenu(null);
    setTrackMenu(null);
    setTransitionMenu(menu);
  }, [setCaptionMenu, setCtxMenu, setDuckMenu, setTrackMenu, setTransitionMenu]);
  const openTrackContextMenu = useCallback((menu: { trackId: TrackId; x: number; y: number; frame: number }) => {
    setCtxMenu(null);
    setCaptionMenu(null);
    setDuckMenu(null);
    setTransitionMenu(null);
    setSelectedTrackId(menu.trackId);
    setTrackMenu(menu);
  }, [setCaptionMenu, setCtxMenu, setDuckMenu, setSelectedTrackId, setTrackMenu, setTransitionMenu]);

  const copyCaptionSelectionsRef = useRef(copyCaptionSelections);
  copyCaptionSelectionsRef.current = copyCaptionSelections;
  const moveCaptionCueRef = useRef(moveCaptionCue);
  moveCaptionCueRef.current = moveCaptionCue;
  const toggleCaptionsRef = useRef(toggleCaptions);
  toggleCaptionsRef.current = toggleCaptions;
  const startTrackHeaderReorderRef = useRef(startTrackHeaderReorder);
  startTrackHeaderReorderRef.current = startTrackHeaderReorder;
  const openCaptionTrackMenuRef = useRef(openCaptionTrackMenu);
  openCaptionTrackMenuRef.current = openCaptionTrackMenu;
  const openDuckTrackMenuRef = useRef(openDuckTrackMenu);
  openDuckTrackMenuRef.current = openDuckTrackMenu;
  const closeTrackDrillMenuRef = useRef(closeTrackDrillMenu);
  closeTrackDrillMenuRef.current = closeTrackDrillMenu;
  const backFromTrackDrillMenuRef = useRef(backFromTrackDrillMenu);
  backFromTrackDrillMenuRef.current = backFromTrackDrillMenu;
  const setDefaultImportTrackRef = useRef(setDefaultImportTrack);
  setDefaultImportTrackRef.current = setDefaultImportTrack;
  const setTrackHeightRef = useRef(setTrackHeight);
  setTrackHeightRef.current = setTrackHeight;
  const openTrackContextMenuRef = useRef(openTrackContextMenu);
  openTrackContextMenuRef.current = openTrackContextMenu;
  const captionMenuRef = useRef(captionMenu);
  captionMenuRef.current = captionMenu;
  const duckMenuRef = useRef(duckMenu);
  duckMenuRef.current = duckMenu;
  const trackMetaPlansRef = useRef(trackMetaPlans);
  trackMetaPlansRef.current = trackMetaPlans;
  const stateRef = useRef(state);
  stateRef.current = state;
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const getSelectedItemIds = useCallback(() => selectedIdsRef.current, []);
  const captionLaneState = useMemo(() => state, [
    state.captions,
    state.fps,
    state.interaction?.mainTrackId,
    state.items,
    state.trackOrder,
    state.tracks,
  ]);
  const onLiveCaptionPreviewRef = useRef(props.onLiveCaptionPreview);
  onLiveCaptionPreviewRef.current = props.onLiveCaptionPreview;
  const hasLiveCaptionPreview = Boolean(props.onLiveCaptionPreview);

  const trackCallbacksById = useMemo(() => {
    const map = new Map<TrackId, {
      onSelect: () => void;
      onStartReorder: (event: ReactPointerEvent<HTMLDivElement>) => void;
      onMoveUp: () => void;
      onMoveDown: () => void;
      onOpenContextMenu: (x: number, y: number) => void;
      onDelete: () => void;
      onToggleCaptions: () => void;
      onToggleCaptionMenu: (rect: DOMRect) => void;
      onToggleDuckMenu: (rect: DOMRect) => void;
      onResizeHeight: (height: number) => void;
      onResetHeight: () => void;
      onSetDefaultImport: () => void;
      onCaptionLivePreview: (patch: Parameters<NonNullable<React.ComponentProps<typeof CaptionTrackLane>['onLiveCaptionsPreview']>>[0]) => void;
      onCaptionLiveSelectionMovePreview: (preview: Parameters<NonNullable<React.ComponentProps<typeof CaptionTrackLane>['onLiveSelectionMovePreview']>>[0]) => void;
      onCaptionUpdate: React.ComponentProps<typeof CaptionTrackLane>['onUpdate'];
      onCaptionMove: React.ComponentProps<typeof CaptionTrackLane>['onMove'];
      onCaptionTrackContextMenu: NonNullable<React.ComponentProps<typeof CaptionTrackLane>['onTrackContextMenu']>;
      onCaptionCopyCue: () => void;
      onCaptionDelete: React.ComponentProps<typeof CaptionTrackLane>['onDelete'];
    }>();
    for (const trackId of trackIds) {
      map.set(trackId, {
        onSelect: () => setSelectedTrackId(trackId),
        onStartReorder: (event) => startTrackHeaderReorderRef.current(event, trackId),
        onMoveUp: () => {
          const order = trackMetaPlansRef.current.get(trackId)?.reorderPlan.moveUpOrder;
          if (order !== undefined && order !== null) commands.updateTrack(trackId, { order });
        },
        onMoveDown: () => {
          const order = trackMetaPlansRef.current.get(trackId)?.reorderPlan.moveDownOrder;
          if (order !== undefined && order !== null) commands.updateTrack(trackId, { order });
        },
        onOpenContextMenu: (x, y) => openTrackContextMenuRef.current({ trackId, x, y, frame: playheadRef.current }),
        onDelete: () => {
          const plan = trackMetaPlansRef.current.get(trackId)?.deletePlan ?? trackDeletePlan(stateRef.current, trackId);
          if (plan.requiresConfirmation
            && !window.confirm(t('删除轨道会同时删除其中的片段、字幕和转场，确认继续吗？'))) return;
          if (plan.actions.length) commands.batch(plan.actions, t('删除轨道'));
        },
        onToggleCaptions: () => toggleCaptionsRef.current(trackId),
        onToggleCaptionMenu: (rect) => {
          if (captionMenuRef.current?.id === trackId) closeTrackDrillMenuRef.current();
          else openCaptionTrackMenuRef.current(trackId, rect);
        },
        onToggleDuckMenu: (rect) => {
          if (duckMenuRef.current?.id === trackId) closeTrackDrillMenuRef.current();
          else openDuckTrackMenuRef.current(trackId, rect);
        },
        onResizeHeight: (height) => setTrackHeightRef.current(trackId, height),
        onResetHeight: () => setTrackHeightRef.current(trackId, null),
        onSetDefaultImport: () => setDefaultImportTrackRef.current(trackId, trackKind(stateRef.current, trackId)),
        onCaptionLivePreview: (patch) => onLiveCaptionPreviewRef.current?.(patch ? { kind: 'patch', source: 'timeline', trackId, patch } : null),
        onCaptionLiveSelectionMovePreview: (preview) => onLiveCaptionPreviewRef.current?.(preview ? { kind: 'selectionMove', source: 'timeline', preview } : null),
        onCaptionUpdate: (patch) => commands.updateCaptions(patch, trackId),
        onCaptionMove: (move) => moveCaptionCueRef.current(trackId, move),
        onCaptionTrackContextMenu: (menu) => {
          setCtxMenu(null);
          setCaptionMenu(null);
          setDuckMenu(null);
          setTrackMenu(menu);
        },
        onCaptionCopyCue: () => { copyCaptionSelectionsRef.current(); },
        onCaptionDelete: (laneId, index) => {
          const caps = captionsOnTrack(stateRef.current, trackId);
          if (caps) commands.updateCaptions(removeManualCue(caps, laneId, index), trackId);
        },
      });
    }
    return map;
  }, [commands, playheadRef, setCaptionMenu, setCtxMenu, setDuckMenu, setSelectedTrackId, setTrackMenu, t, trackIds]);

  const stableCloseTrackDrillMenu = useCallback(() => closeTrackDrillMenuRef.current(), []);
  const stableBackFromTrackDrillMenu = useCallback(() => backFromTrackDrillMenuRef.current(), []);

  return (
    <section
      ref={sectionRef}
      className="cc-timeline"
      data-cc-shortcut-surface="timeline"
      tabIndex={-1}
      onPointerDownCapture={(event) => {
        const target = event.target as HTMLElement;
        const active = document.activeElement;
        if (active instanceof HTMLElement && !event.currentTarget.contains(active)
          && !target.closest('input, select, textarea, [contenteditable="true"]')) {
          active.blur();
        }
        if (!target.closest('button:not([data-roll-handle]):not([data-caption-roll-handle]):not(.cc-playhead-grip), input, select, textarea, [contenteditable="true"]')) {
          event.currentTarget.focus({ preventScroll: true });
        }
        if (!target.closest(CAPTION_SELECTION_OWNER_SELECTOR)
          && shouldClearCaptionSelectionFromPointer({
            insideTimelineClip: !!target.closest(CAPTION_SELECTION_TIMELINE_CLIP_SELECTOR),
            insideTimelineBlank: !!target.closest(CAPTION_SELECTION_TIMELINE_REGION_SELECTOR),
            insideTimelineHead: !!target.closest(CAPTION_SELECTION_TIMELINE_HEAD_SELECTOR),
            additive: event.metaKey || event.ctrlKey,
          })) {
          onSelectCaption(null);
        }
      }}
      style={{ flex: 1, borderLeft: `0.5px solid ${theme.border}`, background: theme.bg, display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden', position: 'relative' }}
    >
      {/* marker note editor (click a pin → note popup) */}
      {editing && <MarkerEditor editing={editing} fps={state.fps} commands={commands} onClose={() => setEditMarker(null)} />}
      <TimelineToolbar
        headerLeading={props.headerLeading}
        state={state} commands={commands}
        editMode={editMode}
        placeMode={placeMode} setPlaceMode={setPlaceMode}
        snapping={snapping}
        hoverPreviewEnabled={hoverPreviewEnabled} setHoverPreviewEnabled={setHoverPreviewEnabled}
        recorder={recorder} canRecord={!!onRecordVoiceover}
        playing={playing}
        timecodeRef={toolbarTimecodeRef} playheadRef={playheadRef} playheadFrame={playheadRef.current} playerRef={playerRef} total={total}
        captionsVisible={captionsVisible}
        zoom={zoom} zoomMin={zoomMin} zoomMax={zoomMax} setZoom={setZoom}
        onPreviewCut={(frame) => { clearHoverPreview(); playerRef.current?.pause(); seekFrame(frame); }}
      />

      {/* selection-mode hint strip (subtle banner while picking refs) */}
      {pickMode && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '3px 12px', fontSize: 11, color: theme.accent, borderBottom: `0.5px solid ${theme.border}`, background: theme.panelAlt, flexShrink: 0 }}>
          <Icon name="cursor" size={12} />
          {t('选择模式：点片段引用 · 拖过标尺/空白选时间段 · 单击标尺打时间点 — 引用会加进聊天输入框')}
        </div>
      )}

      {/* scrollable ruler + tracks (playhead spans both). Ctrl/⌘+wheel = time
          zoom at playhead, Alt+wheel = horizontal scroll; Alt+Shift+wheel = track height. */}
      <div ref={scrollRef} style={{ overflow: 'auto', flex: 1, minHeight: 0 }}
        onPointerDownCapture={startSeekGesture}
        onPointerMoveCapture={(event) => { updateSeekGesture(event); updateHoverPreview(event); }}
        onPointerUpCapture={finishSeekGesture}
        onPointerCancelCapture={(event) => {
          cancelSeekGesture(event);
          clearHoverPreview();
        }}
        onLostPointerCapture={(event) => { cancelSeekGesture(event); onPointerCancel(); }}
        onPointerLeave={clearHoverPreview}
        onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}
        title={t('Ctrl/⌘+滚轮 以轴线为中心缩放时间轴 · Alt+滚轮 横向滚动 · Alt+Shift+滚轮 调整轨道高度')}>
        <div ref={innerRef} style={{ position: 'relative', width: innerW }}>
          {/* ruler (click to seek, hold to scrub; selection mode: click = timepoint, drag = timerange).
The playhead line/triangle is pointerEvents:none, click it to click the ruler - scrub the same path to take effect.*/}
          <TimelineRuler
            state={state} empty={empty} px={px}
            majorFrames={majorFrames} minorFrames={minorFrames} minorTicksPerMajor={minorTicksPerMajor}
            frameMode={rulerFrameMode}
            rulerEndFrame={rulerSpanFrames} visibleWindow={visibleWindow}
            pickMode={pickMode} startPick={startPick} seekTo={seekTo} scrubTo={scrubTo}
            rulerTimecodeRef={rulerTimecodeRef} playheadFrame={playheadRef.current}
            zoneIn={zoneIn} zoneOut={zoneOut} markers={markers} onEditMarker={setEditMarker}
            pinnedMarkerId={editMarker}
          />

          {/* tracks */}
          {trackIds.map((trackId) => {
            const meta = metaOf(trackId);
            const config = state.tracks?.[trackId] ?? EMPTY_TRACK_FLAGS;
            const trackCaptions = meta.kind === 'caption' ? captionsOnTrack(state, trackId) : null;
            const isDropTarget = drag?.mode === 'move' && !drag.newTrackDrop && drag.targetTrack === trackId
              && (draggedItem ? canItemMoveToTrack(state, draggedItem, trackId) : meta.kind === 'video' && !state.tracks?.[trackId]?.locked);
            const hidden = meta.kind === 'caption' ? !trackCaptions?.enabled : config.hidden ?? false;
            const headConfig = meta.kind === 'caption' && Boolean(config.hidden) !== hidden ? { ...config, hidden } : config;
            const locked = config.locked ?? false;
            const isText = isTextTrack(state, trackId, mainTrackId(state));
            const isEffect = isEffectTrack(state, trackId, mainTrackId(state));
            const titleName = trackDisplayLabel(state, trackId, t);
            // Stable title (类型+序号) plus optional custom name as a second row,
            // so track naming never drifts when AI creates tracks with its own labels.

            const customName = config.name && !(isEffect && (config.name === '马赛克' || config.name === '图形'))
              ? config.name
              : undefined;
            const metaPlans = trackMetaPlans.get(trackId);
            const deletePlan = metaPlans?.deletePlan ?? trackDeletePlan(state, trackId);
            const reorderPlan = metaPlans?.reorderPlan ?? planTrackStepReorder(state, trackId);
            const reorderTargetSide = trackReorderDrag?.targetId === trackId ? trackReorderDrag.side : null;
            const isVideoBottomNewTrackTarget = !!drag && drag.mode === 'move' && drag.newTrackDrop && drag.newTrackPlacement === 'bottom' && trackId === lastVideoTrackId && draggedItem?.kind !== 'audio';
            const canSetDefaultImport = isEligibleDefaultImportTrack(state, trackId, meta.kind);
            const isDefaultImport = canSetDefaultImport && defaultImportTrackId(state, meta.kind) === trackId;
            const currentRowHeight = rowHeightOf(trackId);
            const cbs = trackCallbacksById.get(trackId)!;
            return (
              <div key={trackId} data-timeline-track-row={trackId} className={`cc-track-row${reorderTargetSide ? ` is-reorder-${reorderTargetSide}` : ''}${isVideoBottomNewTrackTarget ? ' is-new-track-after' : ''}${selectedTrackId === trackId ? ' is-track-selected' : ''}`} style={{ height: currentRowHeight, background: isDropTarget ? `color-mix(in srgb, ${theme.success} 15%, ${theme.bg})` : undefined }}>
                <TrackHead
                  trackId={trackId} kind={meta.kind} isText={isText} isEffect={isEffect} trackName={titleName} customName={customName} config={headConfig}
                  selected={selectedTrackId === trackId}
                  onSelect={cbs.onSelect}
                  onStartReorder={cbs.onStartReorder}
                  isReorderSource={trackReorderDrag?.sourceId === trackId}
                  canMoveUp={reorderPlan.canMoveUp}
                  canMoveDown={reorderPlan.canMoveDown}
                  onMoveUp={cbs.onMoveUp}
                  onMoveDown={cbs.onMoveDown}
                  onOpenContextMenu={cbs.onOpenContextMenu}



                  deleteBlockedReason={deletePlan.blockedReason}
                  onDelete={cbs.onDelete}
  
                  menuElevated={captionMenu?.id === trackId || duckMenu?.id === trackId}
                  width={HEADER_W} commands={commands}
                  onToggleCaptions={cbs.onToggleCaptions}
                  // Both menus are attached with trigger buttons, top clamping margin = maximum menu height + margin (captions 420, dodge ≈ 300);
                  // When the caption menu is clipped to the left, space should be reserved for the translation submenu that pops to the right (212+4+128)
                  onToggleCaptionMenu={cbs.onToggleCaptionMenu}
  
                  onToggleDuckMenu={cbs.onToggleDuckMenu}
  
                  duckMenuPos={duckMenu?.id === trackId ? duckMenu : null}
                  onCloseDuckMenu={stableCloseTrackDrillMenu}
                  onBackDuckMenu={stableBackFromTrackDrillMenu}
                  rowHeight={currentRowHeight}
                  onResizeHeight={cbs.onResizeHeight}
                  onResetHeight={cbs.onResetHeight}
                  canSetDefaultImport={canSetDefaultImport}
                  isDefaultImport={isDefaultImport}
                  onSetDefaultImport={cbs.onSetDefaultImport}
                >
                  {captionMenu?.id === trackId && (
                    <CaptionStyleMenu
                      state={state} commands={commands} trackId={trackId} pos={captionMenu}
                      error={captionError} onError={setCaptionError} onClose={stableCloseTrackDrillMenu}
                      onBack={stableBackFromTrackDrillMenu}
                    />
                  )}
                </TrackHead>
                {meta.kind === 'caption' ? <CaptionTrackLane state={captionLaneState} captions={trackCaptions} trackId={trackId}
                  playheadFrame={playheadRef.current} px={px} rowHeight={rowHeightOf(trackId)} locked={locked} hidden={hidden} snapping={snapping} visibleWindow={visibleWindow}
                  editMode={editMode} pickMode={pickMode} onStartMarquee={pointer.actions.startMarquee}
                  trackFromClientY={trackFromClientY}
                  selectedCaptions={selectedCaptions}
                  selectedItemIds={selectedCaptions.length > 0 ? selectedIds : EMPTY_SELECTED_ITEM_IDS}
                  getSelectedItemIds={getSelectedItemIds}
                  selectionMovePreview={activeSelectionMovePreview}
                  onSelectCaption={onSelectCaption}
                  onActivateCaptionWorkspace={props.onActivateCaptionWorkspace}
                  onSelectionMovePreview={setCaptionSelectionMovePreview}
                  onLiveCaptionsPreview={hasLiveCaptionPreview ? cbs.onCaptionLivePreview : undefined}
                  onLiveSelectionMovePreview={hasLiveCaptionPreview ? cbs.onCaptionLiveSelectionMovePreview : undefined}
                  onMoveTimelineSelection={commitTimelineSelectionMove}
                  onUpdate={cbs.onCaptionUpdate}
                  onMove={cbs.onCaptionMove}
                  onDropExternalFiles={onDropExternalFiles}
                  frameFromClientX={frameFromClientX}
                  onTrackContextMenu={cbs.onCaptionTrackContextMenu}
                  onCopyCue={cbs.onCaptionCopyCue}
                  onPasteCue={pasteCaptionClipboard}
                  onDelete={cbs.onCaptionDelete} /> : <TrackLane
                  trackId={trackId} indexes={indexes} attachmentFeedback={attachmentFeedback} state={state} commands={commands}
                  drag={activeDragTrackIds?.has(trackId) ? drag : null}
                  dragSelectionItemIds={activeDragTrackIds?.has(trackId) ? dragSelectionIdSet : EMPTY_TRACK_SELECTION_IDS}
                  penDrag={penDragTrackId === trackId ? pointer.penDrag : null}
                  pointerActions={pointer.actions}
                  editMode={editMode} pickMode={pickMode} locked={locked} hidden={hidden} muted={config.muted ?? false}
                  px={px} rowHeight={currentRowHeight} trackTopOffsets={trackTopOffsets} visibleWindow={visibleWindow}
                  pinnedItemIds={pinnedItemIds}
                  selectionMovePreview={captionSelectionMovePreview}
                  libDropTarget={libDropTarget} setLibDropTarget={setLibDropTarget}
                  applyLibraryToClip={applyLibraryToClip} applyLibraryToTrack={applyLibraryToTrack}
                  rippleOnDrop={placeMode === 'insert'}
                  overwriteOnDrop={placeMode === 'overwrite'}
                  onDropExternalFiles={onDropExternalFiles}
                  frameFromClientX={frameFromClientX} onContextMenu={openClipContextMenu}
                  onTransitionContextMenu={openTransitionContextMenu}
                  onTrackContextMenu={openTrackContextMenu}
                  onSelectTrack={setSelectedTrackId}
                  onClearTrackSelection={clearSelectedTrack}
                  scrollRef={scrollRef}
                />}
              </div>
            );
          })}

          {/* snap guide — appears while a drag edge is locked onto a target */}
          {drag && drag.snapAt !== null && (
            <div className="cc-snap-guide" style={{ position: 'absolute', top: 0, left: HEADER_W + drag.snapAt * px, height: RULER_H + tracksHeight }} />
          )}

          <div
            ref={hoverGuideRef}
            aria-hidden
            className="cc-timeline-hover-guide"
            style={{ display: 'none', left: 0, height: RULER_H + tracksHeight, willChange: 'transform' }}
          />

          {/* selection-mode timerange marquee (time-marked drag) */}
          {pickDrag && Math.abs(pickDrag.endFrame - pickDrag.startFrame) > 0 && (
            <div style={{
              position: 'absolute', top: 0,
              left: HEADER_W + Math.min(pickDrag.startFrame, pickDrag.endFrame) * px,
              width: Math.abs(pickDrag.endFrame - pickDrag.startFrame) * px,
              height: RULER_H + tracksHeight,
              background: 'rgba(88,166,255,0.14)', borderLeft: '0.5px solid #58a6ff', borderRight: '0.5px solid #58a6ff',
              pointerEvents: 'none', zIndex: 5,
            }} />
          )}

          {/* playhead — GPU layer + rAF-coalesced updates for smoother scrub/play */}
          <div
            ref={playheadLineRef}
            className="cc-playhead"
            style={{
              position: 'absolute', top: 0, left: 0,
              transform: `translate3d(${HEADER_W + playheadRef.current * px}px,0,0)`,
              height: RULER_H + tracksHeight,
              pointerEvents: 'none',
              willChange: 'transform',
              zIndex: 15,
            }}
          >
            <div className="cc-playhead-handle" style={{ transform: 'translateX(-6px)', width: 13, height: 11, clipPath: 'polygon(0 0, 100% 0, 50% 100%)' }} />
            <button type="button" className="cc-playhead-grip" aria-label={t('拖动播放头')} title={t('拖动播放头')}
              style={{ position: 'sticky', top: RULER_H - 14, marginTop: Math.max(0, RULER_H - 25), transform: 'translateX(-50%)' }}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                if (pickMode) { startPick(event, 'ruler'); return; }
                event.preventDefault();
                event.stopPropagation();
                event.currentTarget.setPointerCapture(event.pointerId);
                lastPlayheadGripX.current = event.clientX;
                seekTo(event.clientX);
              }}
              onPointerMove={(event) => {
                if (pickMode || !event.currentTarget.hasPointerCapture(event.pointerId) || lastPlayheadGripX.current === event.clientX) return;
                lastPlayheadGripX.current = event.clientX;
                scrubTo(event.clientX);
              }}
              onPointerUp={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  lastPlayheadGripX.current = null;
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
              }}
              onPointerCancel={(event) => { lastPlayheadGripX.current = null; cancelSeekGesture(event); }}
              onLostPointerCapture={(event) => { lastPlayheadGripX.current = null; cancelSeekGesture(event); }}
              onKeyDown={(event) => {
                if (pickMode || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
                event.preventDefault();
                event.stopPropagation();
                seekFrame(playheadRef.current + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 10 : 1));
              }}
            />
            <div
              className="cc-playhead-line-grip"
              data-playhead-line-grip
              aria-hidden="true"
              title={t('拖动播放头')}
              style={{
                top: RULER_H,
                pointerEvents: editMode === 'blade' ? 'none' : 'auto',
              }}
              onPointerDown={(event) => {
                if (event.button !== 0 || editMode === 'blade') return;
                if (pickMode) { startPick(event, 'ruler'); return; }
                event.preventDefault();
                event.stopPropagation();
                event.currentTarget.setPointerCapture(event.pointerId);
                lastPlayheadGripX.current = event.clientX;
              }}
              onPointerMove={(event) => {
                if (pickMode || !event.currentTarget.hasPointerCapture(event.pointerId) || lastPlayheadGripX.current === event.clientX) return;
                lastPlayheadGripX.current = event.clientX;
                scrubTo(event.clientX);
              }}
              onPointerUp={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  lastPlayheadGripX.current = null;
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
              }}
              onPointerCancel={(event) => {
                lastPlayheadGripX.current = null;
                cancelSeekGesture(event);
              }}
              onLostPointerCapture={(event) => {
                lastPlayheadGripX.current = null;
                cancelSeekGesture(event);
              }}
            />
          </div>
        </div>
      </div>

      {/* rubber-band selection rect (client/fixed so it tracks the pointer while scrolling) */}
      <div
        ref={marqueeBoxRef}
        aria-hidden
        style={{
          display: 'none',
          position: 'fixed',
          border: '1px solid rgba(120, 170, 255, 0.95)',
          background: 'rgba(80, 140, 255, 0.16)',
          borderRadius: 2,
          pointerEvents: 'none',
          zIndex: 80,
          boxSizing: 'border-box',
        }}
      />

      <input
        ref={relinkInputRef}
        type="file"
        accept="video/*,audio/*,image/*,.gif,.svg"
        hidden
        onChange={(event) => { void relinkFile(event.currentTarget.files); }}
      />
      <input
        ref={trackInsertInputRef}
        type="file"
        multiple
        hidden
        onChange={(event) => insertTrackFiles(event.currentTarget.files)}
      />

      {/* transition badge right-click menu: remove and retime from where it is drawn */}
      {transitionMenu && (() => {
        const transition = (state.transitions ?? []).find((item) => item.id === transitionMenu.id);
        if (!transition) return null;
        const locked = !!state.tracks?.[transition.trackId]?.locked;
        return (
          <TransitionContextMenu
            label={t(TRANSITION_LABELS[transition.type] ?? transition.type)}
            durationInFrames={transition.durationInFrames}
            fps={state.fps}
            locked={locked}
            x={transitionMenu.x}
            y={transitionMenu.y}
            onSetDuration={(frames) => commands.setTransition(transition.id, { durationInFrames: frames })}
            onRemove={() => commands.removeTransition(transition.id)}
            onClose={() => setTransitionMenu(null)}
          />
        );
      })()}

      {/* blank-track right-click menu */}
      {trackMenu && (() => {
        const trackId = trackMenu.trackId;
        if (!trackIds.includes(trackId)) return null;
        const kind = trackKind(state, trackId);
        const config = state.tracks?.[trackId] ?? {};
        const captions = kind === 'caption' ? captionsOnTrack(state, trackId) : null;
        const items = state.items.filter((item) => item.track === trackId);
        const captionSelections = captions
          ? captionSelectionsInFrameRange(trackId, captions, state.items, state.fps, 0, Number.MAX_SAFE_INTEGER)
          : [];
        const leftCaptionSelections = kind === 'caption'
          ? selectableCaptionSelectionsOnTrackSide(state, trackId, trackMenu.frame, 'left')
          : [];
        const rightCaptionSelections = kind === 'caption'
          ? selectableCaptionSelectionsOnTrackSide(state, trackId, trackMenu.frame, 'right')
          : [];
        const leftItemIds = kind === 'caption'
          ? []
          : selectableItemIdsOnTrackSide(state, trackId, trackMenu.frame, 'left');
        const rightItemIds = kind === 'caption'
          ? []
          : selectableItemIdsOnTrackSide(state, trackId, trackMenu.frame, 'right');
        const sortedItems = [...items].sort((a, b) => a.startFrame - b.startFrame);
        const captionTighten = captions ? closeCaptionTrackGaps(captions) : null;
        const canTighten = kind === 'caption'
          ? !!captionTighten?.changed
          : sortedItems.some((item, index) => index > 0
            && item.startFrame > sortedItems[index - 1]!.startFrame + sortedItems[index - 1]!.durationInFrames);
        const clearPlan = trackClearPlan(state, trackId);
        const deletePlan = trackDeletePlan(state, trackId);
        const reorderPlan = planTrackStepReorder(state, trackId);
        const hidden = kind === 'caption' ? !captions?.enabled : !!config.hidden;
        return (
          <TrackContextMenu
            kind={kind}
            x={trackMenu.x}
            y={trackMenu.y}
            hidden={hidden}
            muted={!!config.muted}
            soloed={!!config.soloed}
            locked={!!config.locked}
            canTighten={canTighten}
            hasContents={clearPlan.hasContents}
            hasSelectable={kind === 'caption' ? captionSelections.length > 0 : items.length > 0}
            hasSelectableLeft={kind === 'caption' ? leftCaptionSelections.length > 0 : leftItemIds.length > 0}
            hasSelectableRight={kind === 'caption' ? rightCaptionSelections.length > 0 : rightItemIds.length > 0}
            deleteBlockedReason={deletePlan.blockedReason}
            canMoveUp={reorderPlan.canMoveUp}
            canMoveDown={reorderPlan.canMoveDown}
            canSetDefaultImport={isEligibleDefaultImportTrack(state, trackId, kind)}
            isDefaultImport={isEligibleDefaultImportTrack(state, trackId, kind) && defaultImportTrackId(state, kind) === trackId}
            onSetDefaultImport={() => setDefaultImportTrack(trackId, kind)}
            rowHeight={rowHeightOf(trackId)}
            hasCustomHeight={Object.hasOwn(trackHeights, trackId)}
            onSetHeight={(height) => setTrackHeight(trackId, height)}
            onMoveUp={() => {
              if (reorderPlan.moveUpOrder !== null) commands.updateTrack(trackId, { order: reorderPlan.moveUpOrder });
            }}
            onMoveDown={() => {
              if (reorderPlan.moveDownOrder !== null) commands.updateTrack(trackId, { order: reorderPlan.moveDownOrder });
            }}
            onMoveTop={reorderPlan.sameKindCount > 2 ? () => {
              if (reorderPlan.moveTopOrder !== null) commands.updateTrack(trackId, { order: reorderPlan.moveTopOrder });
            } : undefined}
            onMoveBottom={reorderPlan.sameKindCount > 2 ? () => {
              if (reorderPlan.moveBottomOrder !== null) commands.updateTrack(trackId, { order: reorderPlan.moveBottomOrder });
            } : undefined}
            onInsert={() => beginTrackInsert(trackId, trackMenu.frame)}
            onTighten={() => {
              if (kind === 'caption' && captionTighten?.changed) commands.setCaptions(captionTighten.captions, trackId);
              else if (kind !== 'caption') commands.tightenTrack(trackId);
            }}
            onCompactTracks={() => {
              const res = commands.compactTracks();
              showAppToast(res.movedItemCount > 0 || res.removedTrackIds.length > 0
                ? t('已整理轨道：合并 {moved} 个片段，清理 {removed} 条空轨道', { moved: res.movedItemCount, removed: res.removedTrackIds.length })
                : t('轨道已紧凑，无需整理'));
            }}
            onSelectAll={() => {
              if (kind === 'caption') {
                commands.selectItems([]);
                onMarqueeCaptionSelect(captionSelections, { additive: false, preserveWithItems: false });
              } else {
                onMarqueeCaptionSelect([], { additive: false, preserveWithItems: false });
                commands.selectItems(items.map((item) => item.id));
              }
            }}
            onSelectLeft={() => {
              if (kind === 'caption') {
                commands.selectItems([]);
                onMarqueeCaptionSelect(leftCaptionSelections, { additive: false, preserveWithItems: false });
              } else {
                onMarqueeCaptionSelect([], { additive: false, preserveWithItems: false });
                commands.selectItems(leftItemIds);
              }
            }}
            onSelectRight={() => {
              if (kind === 'caption') {
                commands.selectItems([]);
                onMarqueeCaptionSelect(rightCaptionSelections, { additive: false, preserveWithItems: false });
              } else {
                onMarqueeCaptionSelect([], { additive: false, preserveWithItems: false });
                commands.selectItems(rightItemIds);
              }
            }}
            onClear={() => {
              if (clearPlan.blockedReason || !clearPlan.hasContents) return;
              if (!window.confirm(t('清空轨道会删除其中的片段、字幕和转场，确认继续吗？'))) return;
              commands.batch(clearPlan.actions, t('清空轨道'));
              onMarqueeCaptionSelect([], { additive: false, preserveWithItems: false });
            }}
            onToggleHidden={() => {
              if (kind === 'caption') toggleCaptions(trackId);
              else commands.toggleTrackFlag(trackId, 'hidden');
            }}
            onToggleMuted={() => commands.toggleTrackFlag(trackId, 'muted')}
            onToggleSolo={() => commands.toggleTrackFlag(trackId, 'soloed')}
            onToggleLocked={() => commands.toggleTrackFlag(trackId, 'locked')}
            onRename={() => {
              const current = state.tracks?.[trackId]?.name ?? '';
              const next = window.prompt(t('轨道名称（留空恢复默认）'), current) ?? null;
              if (next === null) return;
              commands.updateTrack(trackId, { name: next.trim() ? next.trim() : undefined });
            }}
            onOpenDuck={(rect) => openDuckTrackMenu(trackId, rect, trackMenu, true)}
            onOpenCaptionStyle={(rect) => openCaptionTrackMenu(trackId, rect, false, trackMenu, true)}
            onDelete={() => {
              if (deletePlan.blockedReason) return;
              if (deletePlan.requiresConfirmation
                && !window.confirm(t('删除轨道会同时删除其中的片段、字幕和转场，确认继续吗？'))) return;
              commands.batch(deletePlan.actions, t('删除轨道'));
              onMarqueeCaptionSelect([], { additive: false, preserveWithItems: false });
            }}
            onClose={() => setTrackMenu(null)}
          />
        );
      })()}

      {/* clip right-click menu */}
      {ctxMenu && (() => {
        const item = state.items.find((it) => it.id === ctxMenu.id);
        if (!item) return null;
        return (
          <ClipContextMenu onCopy={() => props.shortcutApiRef?.current?.copySelected()} onPaste={() => props.shortcutApiRef?.current?.pasteClipboard()} item={item} x={ctxMenu.x} y={ctxMenu.y} playhead={playheadRef.current} commands={commands}
            projectDoc={props.projectDoc}
            timeline={state}
            selectedIds={selectedIdsOf(state)}
            transitions={(state.transitions ?? []).filter((t) => t.incomingItemId === item.id || t.outgoingItemId === item.id)}
            fxClip={fxClip} onCopyFx={setFxClip} onClose={() => setCtxMenu(null)}
            onExportMg={exportMg} onConvertToVideo={convertToVideo}
            onAddComment={(target, frame, clientX, clientY) => {
              playerRef.current?.seekTo(frame);
              onReviewItem?.({ itemId: target.id, frame, clientX, clientY });
            }}
            onRelinkFile={beginRelink}
            onDetectScenes={(target) => { setSceneDetectionItemId(target.id); setCtxMenu(null); }} />
        );
      })()}

      {sceneDetectionItem && (
        <SceneDetectionDialog
          key={`${props.projectId ?? ''}:${(state as { id?: string }).id ?? ''}:${sceneDetectionItem.id}`}
          state={state}
          commands={commands}
          item={sceneDetectionItem}
          onPreviewCut={(frame) => { clearHoverPreview(); playerRef.current?.pause(); seekFrame(frame); }}
          onClose={() => setSceneDetectionItemId(null)}
        />
      )}

      {/* single-clip render status (export MG / convert to video take a few seconds)*/}
      {clipJob && (
        <div style={{ position: 'fixed', left: '50%', bottom: 24, transform: 'translateX(-50%)', zIndex: 200,
          background: clipJob.error ? theme.accent : theme.panelAlt, color: clipJob.error ? theme.onAccent : theme.text,
          border: `0.5px solid ${theme.borderLight}`, borderRadius: 4, padding: '9px 16px', fontSize: 12.5,
          boxShadow: `0 8px 28px ${themeAlpha.shadow(0.5)}`, display: 'flex', alignItems: 'center', gap: 10 }}>
          <span>{clipJob.msg}</span>
          {clipJob.error && <button onClick={() => setClipJob(null)} style={{ background: 'none', border: 'none', color: theme.onAccent, cursor: 'pointer', padding: 0, lineHeight: 0, display: 'grid', placeItems: 'center' }}><Icon name="x" size={14} /></button>}
        </div>
      )}
      {dragWarning && (
        <div className="cc-timeline-drag-warning" role="status" aria-live="polite">
          {dragWarning}
        </div>
      )}
    </section>
  );
}
