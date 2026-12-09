import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { useT } from '../../i18n/locale';
import { resetClientPreviewProxyCache } from '../../media/previewMedia';
import { theme } from '../../theme';

interface PreviewCacheStatsResponse {
  proxy: { count: number; bytes: number; maxBytes: number; ttlDays: number; resolution: '720p' | '540p' };
  timeline: { count: number; bytes: number; maxBytes: number };
  orphanTmp: { count: number; bytes: number };
  activeProtectedBytes: number;
  totalBytes: number;
  cacheDir: string;
}

interface PreviewCacheSettingsCardProps {
  resolution: string;
  maxGb: string;
  ttlDays: string;
  onChange: (key: string, value: string) => void;
  refreshToken?: number;
  inputStyle: CSSProperties;
  buttonStyle: CSSProperties;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const gib = 1024 * 1024 * 1024;
  const mib = 1024 * 1024;
  if (bytes >= gib) return `${(bytes / gib).toFixed(2)} GB`;
  if (bytes >= mib) return `${(bytes / mib).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function PreviewCacheSettingsCard({
  resolution,
  maxGb,
  ttlDays,
  onChange,
  refreshToken = 0,
  inputStyle,
  buttonStyle,
}: PreviewCacheSettingsCardProps) {
  const t = useT();
  const [stats, setStats] = useState<PreviewCacheStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [cleaning, setCleaning] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadStats = useCallback(async () => {
    setError('');
    try {
      const response = await fetch('/api/preview-cache/stats', { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const next = await response.json() as PreviewCacheStatsResponse;
      setStats(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void fetch('/api/preview-cache/stats', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json() as PreviewCacheStatsResponse;
      })
      .then((next) => {
        if (active) { setStats(next); setError(''); }
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [refreshToken]);

  const runCleanup = async (scope: 'inactive' | 'all') => {
    if (cleaning) return;
    if (scope === 'all' && !window.confirm(t('清空全部预览缓存会删掉所有已生成的流畅代理和时间轴缩略图，下次打开工程需重新生成。确定清空？'))) {
      return;
    }
    setCleaning(true);
    setNotice('');
    setError('');
    try {
      const response = await fetch('/api/preview-cache/cleanup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope, includeTimelineAssets: scope === 'all' }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json() as { removed: number; freedBytes: number; stats?: PreviewCacheStatsResponse };
      if (payload.stats) setStats(payload.stats);
      else await loadStats();
      if (scope === 'all') {
        resetClientPreviewProxyCache();
      }
      setNotice(
        payload.removed > 0
          ? t('已清理 {count} 个缓存文件，释放 {size}', { count: payload.removed, size: formatBytes(payload.freedBytes) })
          : t('没有可清理的缓存文件'),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setCleaning(false);
    }
  };

  const proxyRatio = stats && stats.proxy.maxBytes > 0
    ? Math.min(100, Math.round((stats.proxy.bytes / stats.proxy.maxBytes) * 100))
    : 0;

  return (
    <section
      aria-label={t('预览代理与缓存')}
      style={{
        display: 'grid',
        gap: 12,
        padding: 14,
        borderRadius: 12,
        background: theme.panelAlt,
        border: `1px solid ${theme.border}`,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <strong style={{ fontSize: 14 }}>{t('预览代理与缓存')}</strong>
        <small style={{ color: theme.textDim, fontSize: 12 }}>{t('仅影响编辑预览，导出永远使用原片')}</small>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
        <label style={{ display: 'grid', gap: 5 }}>
          <span style={{ fontSize: 13 }}>{t('流畅代理清晰度')}</span>
          <select
            className="cc-settings-input"
            value={resolution || '720p'}
            onChange={(event) => onChange('PREVIEW_PROXY_RESOLUTION', event.target.value)}
            style={inputStyle}
          >
            <option value="720p">{t('720p（推荐，画面清晰）')}</option>
            <option value="540p">{t('540p（更省空间）')}</option>
          </select>
        </label>

        <label style={{ display: 'grid', gap: 5 }}>
          <span style={{ fontSize: 13 }}>{t('代理缓存上限')}</span>
          <select
            className="cc-settings-input"
            value={maxGb || '10'}
            onChange={(event) => onChange('PREVIEW_PROXY_MAX_GB', event.target.value)}
            style={inputStyle}
          >
            <option value="5">5 GB</option>
            <option value="10">{t('10 GB（推荐）')}</option>
            <option value="20">20 GB</option>
            <option value="50">50 GB</option>
          </select>
        </label>

        <label style={{ display: 'grid', gap: 5 }}>
          <span style={{ fontSize: 13 }}>{t('自动清理过期代理')}</span>
          <select
            className="cc-settings-input"
            value={ttlDays === '0' || ttlDays === '7' || ttlDays === '14' || ttlDays === '30' ? ttlDays : '30'}
            onChange={(event) => onChange('PREVIEW_PROXY_TTL_DAYS', event.target.value)}
            style={inputStyle}
          >
            <option value="7">{t('7 天未用自动清理')}</option>
            <option value="14">{t('14 天未用自动清理')}</option>
            <option value="30">{t('30 天未用自动清理（推荐）')}</option>
            <option value="0">{t('关闭按天自动清理')}</option>
          </select>
        </label>
      </div>

      <div style={{ display: 'grid', gap: 8, padding: '10px 12px', borderRadius: 10, background: theme.panel, border: `1px solid ${theme.border}` }}>
        {loading && !stats ? (
          <span style={{ fontSize: 12.5, color: theme.textDim }}>{t('正在统计缓存空间…')}</span>
        ) : stats ? (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5, gap: 8 }}>
              <span>{t('流畅代理占用（{count} 个）', { count: stats.proxy.count })}</span>
              <span style={{ fontVariantNumeric: 'tabular-nums', color: theme.text }}>
                {formatBytes(stats.proxy.bytes)} / {formatBytes(stats.proxy.maxBytes)}
              </span>
            </div>
            <div style={{ height: 6, borderRadius: 99, background: theme.border, overflow: 'hidden' }}>
              <div style={{ width: `${proxyRatio}%`, height: '100%', background: theme.accent }} />
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 12, color: theme.textDim }}>
              <span>{t('缩略图与波形：{size}（独立 1 GB 额度）', { size: formatBytes(stats.timeline.bytes) })}</span>
              {stats.orphanTmp.count > 0 && (
                <span>{t('待清理残骸：{size}', { size: formatBytes(stats.orphanTmp.bytes) })}</span>
              )}
            </div>
            <small style={{ fontSize: 11.5, color: theme.textDim }}>
              {t('当前正在编辑工程的代理会自动保护，不会被自动清理误删。')}
            </small>
          </>
        ) : null}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 2 }}>
          <button
            type="button"
            className="cc-settings-btn"
            disabled={cleaning}
            onClick={() => void runCleanup('inactive')}
            style={{ ...buttonStyle, fontSize: 12.5, padding: '6px 13px', opacity: cleaning ? 0.6 : 1 }}
          >
            {cleaning ? t('清理中…') : t('清理非当前工程缓存')}
          </button>
          <button
            type="button"
            className="cc-settings-btn"
            disabled={cleaning}
            onClick={() => void runCleanup('all')}
            style={{ ...buttonStyle, fontSize: 12.5, padding: '6px 13px', color: theme.danger, opacity: cleaning ? 0.6 : 1 }}
          >
            {t('清空全部预览缓存')}
          </button>
          {(notice || error) && (
            <span role={error ? 'alert' : 'status'} style={{ fontSize: 12, color: error ? theme.danger : theme.textDim }}>
              {error || notice}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
