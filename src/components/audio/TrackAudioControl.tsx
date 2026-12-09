import { DEFAULT_DUCK_ATTACK_MS, DEFAULT_DUCK_DB, DEFAULT_DUCK_RELEASE_MS } from '../../editor/audioDucking';
import type { TrackFlags, TrackRole, TrackUpdate } from '../../editor/types';
import { useT } from '../../i18n/locale';
import { theme } from '../../theme';
import { SliderRow } from '../inspector/InspectorKeyframeControls';

const ROLE_OPTIONS: ReadonlyArray<{ role: TrackRole | null; label: string; hint: string }> = [
  { role: null, label: '普通音频', hint: '不自动压低其他轨道，也不跟随人声变化' },
  { role: 'anchor', label: '人声', hint: '播放人声时自动压低配乐轨道' },
  { role: 'follower', label: '配乐压低', hint: '检测到人声轨道说话时自动降低音量' },
];

const DEPTH_OPTIONS = [
  { db: -6, label: '轻一点' },
  { db: -12, label: '常用' },
  { db: -18, label: '明显' },
  { db: -24, label: '很低' },
] as const;

interface TrackAudioControlProps {
  config: TrackFlags;
  onChange: (patch: TrackUpdate) => void;
  onRoleChosen?: (role: TrackRole | null) => void;
  trackId?: string;
  triggerTracks?: readonly { id: string; label: string }[];
}

/** The inspector and track menu expose the same existing track-mix settings. */
export function TrackAudioControl(props: TrackAudioControlProps) {
  const t = useT();
  return <TrackAudioControlView {...props} translate={t} />;
}

export function TrackAudioControlView({ config, onChange, onRoleChosen, trackId, triggerTracks, translate: t }: TrackAudioControlProps & {
  translate: (text: string) => string;
}) {
  const currentRole = config.role ?? null;
  const duckByTrack = config.audioRouting?.duckByTrack ?? '';
  const hasDucking = currentRole === 'follower' || Boolean(duckByTrack);
  const defaultDuckDb = duckByTrack ? DEFAULT_DUCK_DB : -12;
  const depth = config.audioRouting?.duckDepthDb ?? defaultDuckDb;
  const attackMs = config.audioRouting?.duckAttackMs ?? DEFAULT_DUCK_ATTACK_MS;
  const releaseMs = config.audioRouting?.duckReleaseMs ?? DEFAULT_DUCK_RELEASE_MS;
  const gainDb = config.audioRouting?.gainDb ?? 0;
  const selectableTriggers = (triggerTracks ?? []).filter((entry) => entry.id !== trackId);
  return (
    <div className="cc-track-audio-control" style={{ display: 'grid', gap: 10, fontSize: 14, lineHeight: 1.5 }}>
      <div role="group" aria-label={t('轨道用途')} style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
        {ROLE_OPTIONS.map((option) => <button
          key={option.label}
          type="button"
          className="cc-insp-btn"
          aria-pressed={currentRole === option.role}
          title={t(option.hint)}
          style={{ textAlign: 'center', padding: '6px', fontSize: 14, whiteSpace: 'nowrap',
            borderColor: currentRole === option.role ? theme.accent : undefined }}
          onClick={() => {
            onChange({ role: option.role });
            onRoleChosen?.(option.role);
          }}
        >
          {t(option.label)}
        </button>)}
      </div>
      {selectableTriggers.length > 0 && <div style={{ display: 'grid', gap: 4 }}>
        <label style={{ fontSize: 13, color: theme.textMuted }}>
          {t('指定触发闪避的轨道')}
          <select
            className="cc-insp-input"
            style={{ width: '100%', marginTop: 4 }}
            value={duckByTrack}
            onChange={(e) => onChange({ audioRouting: { duckByTrack: e.target.value || null } })}
          >
            <option value="">{t(currentRole === 'follower' ? '自动跟随全部人声轨' : '不指定')}</option>
            {selectableTriggers.map((entry) => (
              <option key={entry.id} value={entry.id}>{entry.label}</option>
            ))}
          </select>
        </label>
      </div>}
      {hasDucking && <div style={{ display: 'grid', gap: 8 }}>
        <div>
          <div style={{ marginBottom: 6 }}>{t('配乐压低多少')}</div>
          <div role="group" aria-label={t('配乐压低多少')} style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6 }}>
            {DEPTH_OPTIONS.map((option) => <button
              key={option.db}
              type="button"
              className="cc-insp-btn"
              aria-pressed={depth === option.db}
              title={`${option.db} dB`}
              style={{ fontSize: 14, padding: '6px 8px' }}
              onClick={() => onChange({ audioRouting: { duckDepthDb: option.db } })}
            >{t(option.label)} · {option.db} dB</button>)}
          </div>
        </div>
        <SliderRow
          label={t('下潜衰减 (dB)')}
          val={depth}
          min={-30}
          max={0}
          step={1}
          fmt={`${Math.round(depth)} dB`}
          onChange={(value) => onChange({ audioRouting: { duckDepthDb: value } })}
          onReset={() => onChange({ audioRouting: { duckDepthDb: null } })}
          resetDisabled={config.audioRouting?.duckDepthDb === undefined}
        />
        <SliderRow
          label={t('进入渐变 (Attack)')}
          val={attackMs}
          min={20}
          max={800}
          step={10}
          fmt={`${Math.round(attackMs)} ms`}
          onChange={(value) => onChange({ audioRouting: { duckAttackMs: value } })}
          onReset={() => onChange({ audioRouting: { duckAttackMs: null } })}
          resetDisabled={config.audioRouting?.duckAttackMs === undefined}
        />
        <SliderRow
          label={t('回升渐变 (Release)')}
          val={releaseMs}
          min={50}
          max={1500}
          step={10}
          fmt={`${Math.round(releaseMs)} ms`}
          onChange={(value) => onChange({ audioRouting: { duckReleaseMs: value } })}
          onReset={() => onChange({ audioRouting: { duckReleaseMs: null } })}
          resetDisabled={config.audioRouting?.duckReleaseMs === undefined}
        />
      </div>}
      <div style={{ borderTop: `1px solid ${theme.border}`, paddingTop: 10 }}>
        <SliderRow
          label={t('整轨音量')}
          val={gainDb}
          min={-60}
          max={12}
          step={1}
          fmt={`${Math.round(gainDb)} dB`}
          onChange={(value) => onChange({ audioRouting: { gainDb: value } })}
          onReset={() => onChange({ audioRouting: { gainDb: null } })}
          resetDisabled={gainDb === 0}
        />
      </div>
    </div>
  );
}
