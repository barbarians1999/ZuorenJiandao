import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { TrackDeletePlan } from './trackDelete';
import type { TrackKind } from '../../editor/types';
import { Icon, type IconName } from '../icons';
import { useT } from '../../i18n/locale';

interface TrackContextMenuProps {
  kind: TrackKind;
  x: number;
  y: number;
  hidden: boolean;
  muted: boolean;
  soloed: boolean;
  locked: boolean;
  canTighten: boolean;
  hasContents: boolean;
  hasSelectable: boolean;
  hasSelectableLeft: boolean;
  hasSelectableRight: boolean;
  deleteBlockedReason: TrackDeletePlan['blockedReason'];
  onInsert: () => void;
  onTighten: () => void;
  onCompactTracks?: () => void;
  onSelectAll: () => void;
  onSelectLeft: () => void;
  onSelectRight: () => void;
  onClear: () => void;
  onToggleHidden: () => void;
  onToggleMuted: () => void;
  onToggleSolo: () => void;
  onToggleLocked: () => void;
  onRename: () => void;
  onOpenDuck: (rect: DOMRect) => void;
  onOpenCaptionStyle: (rect: DOMRect) => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onMoveTop?: () => void;
  onMoveBottom?: () => void;
  canSetDefaultImport?: boolean;
  isDefaultImport?: boolean;
  onSetDefaultImport?: () => void;
  rowHeight?: number;
  hasCustomHeight?: boolean;
  onSetHeight?: (height: number | null) => void;
  onDelete: () => void;
  onClose: () => void;
}

function MenuItem({ label, icon, checked, disabled, danger, chevron, onClick }: {
  label: string;
  icon: IconName;
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
  chevron?: boolean;
  onClick: (rect: DOMRect) => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      aria-haspopup={chevron ? 'menu' : undefined}
      className={`cc-caption-cue-menu-item${danger ? ' danger' : ''}`}
      disabled={disabled}
      onClick={(event) => onClick(event.currentTarget.getBoundingClientRect())}
    >
      <span className="cc-caption-cue-menu-icon" aria-hidden><Icon name={icon} size={15} /></span>
      <span className="cc-caption-cue-menu-label">{label}</span>
      {checked && <span className="cc-track-context-menu-check" aria-hidden><Icon name="check" size={13} /></span>}
      {chevron && <span className="cc-caption-cue-menu-chevron" aria-hidden>›</span>}
    </button>
  );
}

const Separator = () => <div className="cc-caption-cue-menu-separator" role="separator" />;

function insertMenuItem(kind: TrackKind, t: (text: string) => string): { label: string; icon: IconName } {
  if (kind === 'audio') return { label: t('插入音频'), icon: 'music' };
  if (kind === 'caption') return { label: t('插入字幕'), icon: 'captions' };
  return { label: t('插入素材'), icon: 'insert' };
}

export function TrackContextMenu({
  kind, x, y, hidden, muted, soloed, locked, canTighten, hasContents, hasSelectable, hasSelectableLeft, hasSelectableRight, deleteBlockedReason,
  onInsert, onTighten, onCompactTracks, onSelectAll, onSelectLeft, onSelectRight, onClear, onToggleHidden, onToggleMuted, onToggleSolo, onToggleLocked,
  onRename, onOpenDuck, onOpenCaptionStyle, canMoveUp = false, canMoveDown = false, onMoveUp, onMoveDown, onMoveTop, onMoveBottom,
  canSetDefaultImport = false, isDefaultImport = false, onSetDefaultImport, rowHeight, hasCustomHeight = false, onSetHeight, onDelete, onClose,
}: TrackContextMenuProps) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const run = (action: () => void) => () => { action(); onClose(); };
  const open = (action: (rect: DOMRect) => void) => (fallbackRect: DOMRect) => {
    const anchorRect = ref.current?.getBoundingClientRect() ?? fallbackRect;
    onClose();
    action(anchorRect);
  };
  const insert = insertMenuItem(kind, t);

  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const rect = menu.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - rect.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - rect.height - 8)),
    });
  }, [x, y, hidden, muted, soloed, locked, kind]);
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="cc-caption-cue-menu cc-track-context-menu"
      role="menu"
      aria-label={t('轨道菜单')}
      style={{ left: pos.left, top: pos.top }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <MenuItem label={insert.label} icon={insert.icon} disabled={locked} onClick={run(onInsert)} />
      <MenuItem label={t('闭合缝隙')} icon="magnet" disabled={locked || !canTighten} onClick={run(onTighten)} />
      {onCompactTracks && <MenuItem label={t('整理轨道')} icon="sort" onClick={run(onCompactTracks)} />}
      <Separator />
      <MenuItem label={t('全选')} icon="check" disabled={!hasSelectable} onClick={run(onSelectAll)} />
      <MenuItem label={t('向左全选')} icon="prev" disabled={locked || !hasSelectableLeft} onClick={run(onSelectLeft)} />
      <MenuItem label={t('向右全选')} icon="next" disabled={locked || !hasSelectableRight} onClick={run(onSelectRight)} />
      <MenuItem label={t('清空')} icon="x" disabled={locked || !hasContents} onClick={run(onClear)} danger />
      <Separator />
      <MenuItem label={t(hidden ? '显示轨道' : '隐藏轨道')} icon={hidden ? 'eyeOff' : 'eye'} checked={hidden} onClick={run(onToggleHidden)} />
      {kind !== 'caption' && <MenuItem label={t(muted ? '取消静音' : '静音轨道')} icon={muted ? 'volumeOff' : 'volume'} checked={muted} onClick={run(onToggleMuted)} />}
      {kind !== 'caption' && <MenuItem label={t(soloed ? '取消独奏' : '独奏轨道')} icon="music" checked={soloed} onClick={run(onToggleSolo)} />}
      <MenuItem label={t(locked ? '解锁轨道' : '锁定轨道')} icon={locked ? 'lock' : 'unlock'} checked={locked} onClick={run(onToggleLocked)} />
      <MenuItem label={t('重命名轨道')} icon="pencil" onClick={run(onRename)} />
      {canSetDefaultImport && onSetDefaultImport && (
        <MenuItem label={t('设为默认导入轨道')} icon="insert" checked={isDefaultImport} onClick={run(onSetDefaultImport)} />
      )}
      {onSetHeight && (
        <div className="cc-track-height-row" role="group" aria-label={t('轨道高度')}>
          <span className="cc-track-height-label">{t('高度')}</span>
          <button
            type="button"
            aria-pressed={hasCustomHeight && rowHeight !== undefined && rowHeight <= 42}
            onClick={run(() => onSetHeight(38))}
          >{t('紧凑')}</button>
          <button
            type="button"
            aria-pressed={!hasCustomHeight}
            onClick={run(() => onSetHeight(null))}
          >{t('默认')}</button>
          <button
            type="button"
            aria-pressed={hasCustomHeight && rowHeight !== undefined && rowHeight >= 96}
            onClick={run(() => onSetHeight(104))}
          >{t('加高')}</button>
        </div>
      )}
      {(onMoveUp || onMoveDown) && (
        <>
          <Separator />
          {onMoveUp && <MenuItem label={t('上移轨道')} icon="chevronUp" disabled={!canMoveUp} onClick={run(onMoveUp)} />}
          {onMoveDown && <MenuItem label={t('下移轨道')} icon="chevronDown" disabled={!canMoveDown} onClick={run(onMoveDown)} />}
          {onMoveTop && <MenuItem label={t('移至最上层')} icon="arrowUp" disabled={!canMoveUp} onClick={run(onMoveTop)} />}
          {onMoveBottom && <MenuItem label={t('移至最下层')} icon="download" disabled={!canMoveDown} onClick={run(onMoveBottom)} />}
        </>
      )}
      <Separator />
      {kind === 'caption' ? (
        <>
          <MenuItem label={t('字幕样式')} icon="palette" chevron onClick={open(onOpenCaptionStyle)} />
        </>
      ) : (
        <MenuItem label={t('人声与配乐')} icon="sliders" chevron onClick={open(onOpenDuck)} />
      )}
      <Separator />
      <MenuItem label={t('删除轨道')} icon="trash" disabled={deleteBlockedReason !== null} danger onClick={run(onDelete)} />
    </div>
  );
}
