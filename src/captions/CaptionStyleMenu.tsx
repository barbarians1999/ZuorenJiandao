// Track header "Caption Style and Translation" pop-up layer: built-in style list + user default (save/use/delete) + save name +
// Translation submenu. Caption domain component - Timeline only supports single-open mutual exclusion and positioning (captionMenu status/outside point closed),
// Actions and presets/names/busy states are all here. The name is input inline, without window.prompt (Electron does not support it).
// Exception for the error line: it is also written by the "Turn on captions" button outside the menu (there is no text script for this track), so it is passed in by Timeline.
import { useEffect, useId, useState } from 'react';
import { BASIC_CAPTION_STYLE, basicCaptionPatch } from './basicCaptionStyle';
import type { CaptionsData, CaptionTemplate } from './types';
import { deleteCaptionPreset, listCaptionPresets, saveCaptionPreset, type CaptionPreset } from './presetStore';
import { captionsOnTrack, type TimelineState, type TrackId } from '../editor/types';
import type { EditorCommands } from '../editor/store';
import { useT } from '../i18n/locale';
import { captionsForTrack } from './captionTrack';
import { newManualCaptions } from './manualCaptions';
import { captionTemplatePatch } from './captionTemplatePatch';
import { MenuDrillHeader } from '../components/timeline/MenuDrillHeader';
import { TextStrokeFilterDefs } from '../editor/TextStrokeFilterDefs';
import { sanitizeSvgId } from '../editor/textStroke';


interface CaptionStyleMenuProps {
  state: TimelineState;
  commands: EditorCommands;
  trackId: TrackId;
  pos: { left: number; top: number };
  error: string | null;
  onError: (msg: string | null) => void;
  onClose: () => void;
  onBack?: () => void;
}

export function CaptionStyleMenu({ state, commands, trackId, pos, error, onError, onClose, onBack }: CaptionStyleMenuProps) {
  const t = useT();
  const swatchFilterIdPrefix = `cc-capmenu-stroke-${sanitizeSvgId(useId())}`;
  const [presets, setPresets] = useState<CaptionPreset[]>([]);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const current = captionsOnTrack(state, trackId);
  useEffect(() => {
    void listCaptionPresets().then(setPresets).catch(() => {});
  }, []);

  const applyStyle = (template: CaptionTemplate) => {
    const captions = captionsForTrack(state, trackId) ?? newManualCaptions();
    const patch = { enabled: true, ...basicCaptionPatch(captions), template };
    if (current) commands.updateCaptions(patch, trackId);
    else commands.setCaptions({ ...captions, ...patch }, trackId);
    onError(null);
    onClose();
  };
  /** Save current captions look as a user preset (edit_captions preset_save). */
  const confirmSave = async (name: string) => {
    const captions = current;
    if (!captions) { onError(t('请先启用字幕并选择样式')); return; }
    if (!name.trim()) return;
    try {
      const preset: CaptionPreset = {
        id: `cap_preset_${crypto.randomUUID()}`,
        name: name.trim(),
        template: captions.template,
        styleOverride: captions.styleOverride,
        pacing: captions.pacing,
        createdAt: Date.now(),
      };
      await saveCaptionPreset(preset);
      setPresets(await listCaptionPresets());
      onError(null);
      setNameDraft(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : t('保存样式失败'));
    }
  };
  const removePreset = async (id: string) => {
    try {
      await deleteCaptionPreset(id);
      setPresets(await listCaptionPresets());
    } catch (e) {
      onError(e instanceof Error ? e.message : t('删除样式失败'));
    }
  };
  const applyPreset = (preset: CaptionPreset) => {
    const captions = captionsForTrack(state, trackId) ?? newManualCaptions();
    const patch: Partial<CaptionsData> = {
      enabled: true,
      ...captionTemplatePatch(captions, preset.template ?? captions.template, preset.styleOverride),
      ...(preset.pacing ? { pacing: preset.pacing } : {}),
    };
    if (current) commands.updateCaptions(patch, trackId);
    else commands.setCaptions({ ...captions, ...patch }, trackId);
    onError(null);
    onClose();
  };
  const backToParent = onBack ?? onClose;

  return (
    <div className="cc-caption-style-menu" style={{ position: 'fixed', left: pos.left, top: pos.top }} onPointerDown={(e) => e.stopPropagation()}>
      <MenuDrillHeader title={t('字幕样式')} onBack={backToParent} />
      <div className="cc-caption-style-list">
        {[BASIC_CAPTION_STYLE].map((style) => {
          const swatchStrokeSpec = style.strokeWidth
            ? { widthPx: Math.min(1, style.strokeWidth), color: style.strokeColor, opacity: 1, quality: 'preview' as const }
            : null;
          const swatchFilterId = `${swatchFilterIdPrefix}-${sanitizeSvgId(style.id)}`;
          return (
            <button type="button" key={style.id} className={current?.template === style.id ? 'active' : ''} onClick={() => applyStyle(style.id)}>
              <TextStrokeFilterDefs id={swatchFilterId} spec={swatchStrokeSpec} />
              <span className="cc-caption-style-swatch" style={{ background: style.highlightBackground ?? '#292929', color: style.highlightBackground ? style.highlightColor : style.color, fontFamily: style.fontFamily }}>
                <span style={swatchStrokeSpec ? { filter: `url(#${swatchFilterId})` } : undefined}>Aa</span>
              </span>
              <span>{t(style.labelZh)}</span>
            </button>
          );
        })}
        {presets.length > 0 && (
          <>
            <div className="cc-caption-style-title" style={{ marginTop: 4 }}>{t('我的样式')}</div>
            {presets.map((p) => (
              <button key={p.id} type="button" onClick={() => applyPreset(p)}>
                <span className="cc-caption-style-swatch" style={{ background: '#292929', color: '#fff' }}>★</span>
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                <span
                  className="cc-caption-preset-del"
                  role="button"
                  title={t('删除此预设')}
                  onClick={(e) => { e.stopPropagation(); void removePreset(p.id); }}
                >✕</span>
              </button>
            ))}
          </>
        )}
      </div>
      {nameDraft !== null ? (
        <div className="cc-caption-preset-name-row">
          <input
            autoFocus
            value={nameDraft}
            placeholder={t('预设名称')}
            onChange={(e) => setNameDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'Enter') { e.preventDefault(); void confirmSave(nameDraft); }
              else if (e.key === 'Escape') setNameDraft(null);
            }}
          />
          <button type="button" onClick={() => void confirmSave(nameDraft)}>{t('保存')}</button>
          <button type="button" title={t('取消')} onClick={() => setNameDraft(null)}>✕</button>
        </div>
      ) : (
        <button
          type="button"
          className="cc-caption-style-save"
          disabled={!current}
          title={current ? t('把当前模板/覆盖样式保存为用户预设') : t('请先启用字幕')}
          onClick={() => setNameDraft(`我的样式 ${new Date().toLocaleDateString()}`)}
        >
          {t('＋ 保存当前样式...')}
        </button>
      )}
      {error && <div className="cc-caption-style-error">{error}</div>}
    </div>
  );
}
