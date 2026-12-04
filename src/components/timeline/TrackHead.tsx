// Track header unit: highlighted track label + show/mute/lock/caption menu/dodge/delete actions,
// plus the "Auto-dodge · mix role" popover. Cross-track menu exclusivity stays in Timeline;
// this component only renders and forwards commands.
import { memo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { theme } from '../../theme';
import { Icon } from '../icons';
import type { EditorCommands } from '../../editor/store';
import type { TrackFlags, TrackId, TrackKind } from '../../editor/types';
import { useT } from '../../i18n/locale';
import type { TrackDeletePlan } from './trackDelete';
import { MenuDrillHeader } from './MenuDrillHeader';
import { TrackAudioControl } from '../audio/TrackAudioControl';


const flagBtn = (active: boolean): React.CSSProperties => ({
  width: 17, height: 17, display: 'grid', placeItems: 'center',
  background: active ? theme.panelAlt : 'none', border: 'none', borderRadius: 4, cursor: 'pointer', padding: 0,
  color: active ? theme.accent : theme.textMuted, opacity: 1, flexShrink: 0,
});

interface TrackHeadProps {
  trackId: TrackId;
  kind: TrackKind;
  isText?: boolean;
  isEffect?: boolean;
  /** Stable title, e.g. 视频1 / V1 — never the custom name. */
  trackName: string;
  /** Optional custom name rendered as a second row under the title. */
  customName?: string;
  config: TrackFlags;
  deleteBlockedReason: TrackDeletePlan['blockedReason'];
  onDelete: () => void;
  onStartReorder?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  isReorderSource?: boolean;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onOpenContextMenu?: (x: number, y: number) => void;
  selected?: boolean;
  onSelect?: () => void;
  /** caption menu open on this track → raise head above neighbors */
  menuElevated: boolean;
  width: number;
  commands: EditorCommands;
  onToggleCaptions: () => void;
  onToggleCaptionMenu: (rect: DOMRect) => void;
  onToggleDuckMenu: (rect: DOMRect) => void;
  duckMenuPos: { left: number; top: number } | null;
  onCloseDuckMenu: () => void;
  onBackDuckMenu?: () => void;
  /** the open CaptionStyleMenu (fixed-positioned), when this track owns it */
  children?: ReactNode;
  rowHeight?: number;
  onResizeHeight?: (height: number) => void;
  onResetHeight?: () => void;
  canSetDefaultImport?: boolean;
  isDefaultImport?: boolean;
  onSetDefaultImport?: () => void;
}

function trackDeleteTitle(
  blockedReason: TrackDeletePlan['blockedReason'],
  t: ReturnType<typeof useT>,
): string {
  if (blockedReason === 'last-video') return t('至少保留一条视频轨道');
  if (blockedReason === 'locked') return t('请先解锁轨道');
  return t('删除轨道');
}

export const TrackHead = memo(function TrackHead({
  trackId, kind, isText = false, isEffect = false, trackName, customName, config, deleteBlockedReason, onDelete, onStartReorder, isReorderSource = false,
  canMoveUp = false, canMoveDown = false, onMoveUp, onMoveDown, onOpenContextMenu, selected = false, onSelect, menuElevated, width,
  commands, onToggleCaptions, onToggleCaptionMenu, onToggleDuckMenu, duckMenuPos, onCloseDuckMenu, onBackDuckMenu, children,
  rowHeight, onResizeHeight, onResetHeight, canSetDefaultImport = false, isDefaultImport = false, onSetDefaultImport,
}: TrackHeadProps) {
  const t = useT();
  const [resizingHeight, setResizingHeight] = useState(false);
  const resizeOriginRef = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(null);
  const hidden = config.hidden ?? false;
  const muted = config.muted ?? false;
  const soloed = config.soloed ?? false;
  const locked = config.locked ?? false;
  const isCaption = kind === 'caption';
  const deleteTitle = trackDeleteTitle(deleteBlockedReason, t);
  const tagColor = isText ? theme.clipText : isEffect ? theme.clipMg : kind === 'video' ? theme.trackVideo : kind === 'audio' ? theme.trackAudioA1 : theme.trackCaption;
  const baseTitle = customName && customName !== trackName ? `${trackName} · ${customName}` : trackName;
  const nameTitle = config.role === 'anchor' ? `${baseTitle} · ${t('人声')}`
    : config.role === 'follower' ? `${baseTitle} · ${t('配乐（说话时压低）')}`
      : baseTitle;
  return (
    <div
      className={`cc-track-head${isReorderSource ? ' is-reorder-source' : ''}${selected ? ' is-selected' : ''}`}
      data-track-selected={selected ? 'true' : undefined}
      aria-selected={selected || undefined}
      style={{ width, cursor: onStartReorder ? 'grab' : undefined, ...(menuElevated ? { zIndex: 40 } : {}) }}
      title={t('点击选中目标轨道（用于粘贴）；点上下箭头或按住上下拖动调整轨道顺序')}
      onLostPointerCapture={(event) => event.stopPropagation()}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest('button, input, select, textarea, [role="menu"], .cc-caption-style-menu, .cc-duck-menu, .cc-track-resize-handle')) return;
        onSelect?.();
        if (!onStartReorder) return;
        onStartReorder(event);
      }}
      onContextMenu={(event) => {
        if (!onOpenContextMenu) return;
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest('[role="menu"], .cc-caption-style-menu, .cc-duck-menu')) return;
        event.preventDefault();
        event.stopPropagation();
        onOpenContextMenu(event.clientX, event.clientY);
      }}
    >
      <div className="cc-track-head-controls">
        {(onMoveUp || onMoveDown) && (
          <div className="cc-track-order-stepper" role="group" aria-label={t('调整轨道顺序')}>
            <button
              type="button"
              className="cc-track-step-btn"
              disabled={!canMoveUp}
              title={canMoveUp ? t('上移轨道层级') : t('已在同类轨道最上层')}
              aria-label={t('上移轨道层级')}
              onClick={onMoveUp}
            >
              <Icon name="chevronUp" size={10} strokeWidth={2.2} />
            </button>
            <button
              type="button"
              className="cc-track-step-btn"
              disabled={!canMoveDown}
              title={canMoveDown ? t('下移轨道层级') : t('已在同类轨道最下层')}
              aria-label={t('下移轨道层级')}
              onClick={onMoveDown}
            >
              <Icon name="chevronDown" size={10} strokeWidth={2.2} />
            </button>
          </div>
        )}
        <span className={`cc-track-name is-${kind}${isText ? ' is-text' : ''}${isEffect ? ' is-effect' : ''}`} title={t('{name}（{id}）', { name: nameTitle, id: trackId })} style={{ background: tagColor }}>
          <span className="cc-track-name-title">{trackName}</span>
        </span>
        <button style={flagBtn(hidden)} title={hidden ? t('显示轨道') : t('隐藏轨道')} aria-label={hidden ? t('显示轨道') : t('隐藏轨道')} aria-pressed={hidden} onClick={isCaption ? onToggleCaptions : () => commands.toggleTrackFlag(trackId, 'hidden')}><Icon name={hidden ? 'eyeOff' : 'eye'} size={14} /></button>
        {!isCaption && <button style={flagBtn(muted)} title={muted ? t('取消静音') : t('静音轨道')} aria-label={muted ? t('取消静音') : t('静音轨道')} aria-pressed={muted} onClick={() => commands.toggleTrackFlag(trackId, 'muted')}><Icon name={muted ? 'volumeOff' : 'volume'} size={14} /></button>}
        {!isCaption && <button style={{ ...flagBtn(soloed), color: soloed ? theme.accent : theme.textMuted, fontSize: 10, fontWeight: 700 }} title={soloed ? t('取消独奏') : t('独奏轨道')} aria-label={soloed ? t('取消独奏') : t('独奏轨道')} aria-pressed={soloed} onClick={() => commands.toggleTrackFlag(trackId, 'soloed')}>S</button>}
        <button style={{ ...flagBtn(false), color: locked ? theme.textStrong : theme.textMuted }} title={locked ? t('解锁轨道') : t('锁定轨道（禁止移动 / 裁剪 / 删除 / 落轨）')} aria-label={locked ? t('解锁轨道') : t('锁定轨道（禁止移动 / 裁剪 / 删除 / 落轨）')} aria-pressed={locked} onClick={() => commands.toggleTrackFlag(trackId, 'locked')}><Icon name={locked ? 'lock' : 'unlock'} size={14} /></button>
        {canSetDefaultImport && onSetDefaultImport && (
          <button
            type="button"
            style={flagBtn(isDefaultImport)}
            title={isDefaultImport ? t('当前默认导入轨道（导入/添加素材默认落到此轨）') : t('设为默认导入轨道')}
            aria-label={isDefaultImport ? t('当前默认导入轨道') : t('设为默认导入轨道')}
            aria-pressed={isDefaultImport}
            onClick={onSetDefaultImport}
          >
            <Icon name="insert" size={13} />
          </button>
        )}
        {isCaption && <button data-caption-menu-trigger style={flagBtn(false)} title={t('字幕样式与翻译')} aria-label={t('字幕样式与翻译')} aria-haspopup="menu" onClick={(e) => onToggleCaptionMenu(e.currentTarget.getBoundingClientRect())}><Icon name="chevronDown" size={12} /></button>}
        {!isCaption && <button data-duck-menu-trigger style={{ ...flagBtn(false), color: config.role === 'anchor' || config.role === 'follower' ? theme.gold : theme.textMuted }} title={t('人声与配乐')} aria-label={t('人声与配乐')} aria-haspopup="menu" onClick={(e) => onToggleDuckMenu(e.currentTarget.getBoundingClientRect())}><Icon name="sliders" size={13} /></button>}
        <button
          type="button"
          className="cc-track-fixed-action"
          disabled={deleteBlockedReason !== null}
          title={deleteTitle}
          aria-label={deleteTitle}
          onClick={onDelete}
        >
          <Icon name="trash" size={13} />
        </button>
      </div>
      {onResizeHeight && (
        <div
          className={`cc-track-resize-handle${resizingHeight ? ' is-resizing' : ''}`}
          role="separator"
          aria-orientation="horizontal"
          aria-label={t('调整轨道高度')}
          title={t('上下拖动调整轨道高度（双击恢复默认）')}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            const el = event.currentTarget;
            try { el.setPointerCapture(event.pointerId); } catch { /* ignore */ }
            resizeOriginRef.current = { pointerId: event.pointerId, startY: event.clientY, startHeight: rowHeight ?? 56 };
            setResizingHeight(true);
          }}
          onPointerMove={(event) => {
            const origin = resizeOriginRef.current;
            if (!origin || origin.pointerId !== event.pointerId) return;
            event.stopPropagation();
            onResizeHeight(origin.startHeight + (event.clientY - origin.startY));
          }}
          onPointerUp={(event) => {
            const origin = resizeOriginRef.current;
            if (!origin || origin.pointerId !== event.pointerId) return;
            event.stopPropagation();
            resizeOriginRef.current = null;
            setResizingHeight(false);
            try { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
          }}
          onPointerCancel={(event) => {
            const origin = resizeOriginRef.current;
            if (!origin || origin.pointerId !== event.pointerId) return;
            resizeOriginRef.current = null;
            setResizingHeight(false);
          }}
          onLostPointerCapture={() => {
            resizeOriginRef.current = null;
            setResizingHeight(false);
          }}
          onDoubleClick={(event) => {
            event.stopPropagation();
            onResetHeight?.();
          }}
        />
      )}
      {children}
      {duckMenuPos && (
        <DuckMenu trackId={trackId} config={config} pos={duckMenuPos} commands={commands} onClose={onCloseDuckMenu} onBack={onBackDuckMenu ?? onCloseDuckMenu} />
      )}
    </div>
  );
});

// Duck (auto-dodge) role menu is a track-head menu item, not a
// permanent widget. Sets the per-track role (anchor speech / follower music) + duck depth;
// the engine (TimelineComposition duckGain) already reacts to it.
function DuckMenu({ trackId, config, pos, commands, onClose, onBack }: {
  trackId: TrackId;
  config: TrackFlags;
  pos: { left: number; top: number };
  commands: EditorCommands;
  onClose: () => void;
  onBack: () => void;
}) {
  const t = useT();
  return (
    <div className="cc-caption-style-menu cc-duck-menu" style={{ position: 'fixed', left: pos.left, top: pos.top }} onPointerDown={(e) => e.stopPropagation()}>
      <MenuDrillHeader title={t('人声与配乐')} onBack={onBack} />
      <div style={{ padding: '8px 10px' }}>
        <TrackAudioControl config={config} onChange={(patch) => commands.updateTrack(trackId, patch)}
          onRoleChosen={(role) => { if (role !== 'follower') onClose(); }} />
      </div>
    </div>
  );
}
