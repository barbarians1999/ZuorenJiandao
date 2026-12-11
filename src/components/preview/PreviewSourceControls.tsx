import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useT } from '../../i18n/locale';
import { getPreviewSourceMode, setPreviewSourceMode, subscribeQualityMode, type PreviewSourceMode } from '../../media/qualityPolicy';
import {
  retryPreviewProxies,
  retryPreviewProxy,
  setBackgroundProxyPaused,
  usePreviewProxySummary,
  type PreviewProxyState,
} from '../../media/previewMedia';
import { invokeAction } from '../../shortcuts/actionRegistry';
import { theme, themeAlpha } from '../../theme';

function displayClipName(src: string, sourceNames?: ReadonlyMap<string, string>): string {
  const mapped = sourceNames?.get(src);
  if (mapped) return mapped;
  const clean = (src.split('?')[0] ?? src).split('/').pop() ?? src;
  try {
    return decodeURIComponent(clean);
  } catch {
    return clean;
  }
}

function releasePreviewSelectFocus(select: HTMLSelectElement): void {
  select.blur();
  select.closest<HTMLElement>('[data-cc-shortcut-surface="preview"]')?.focus({ preventScroll: true });
}

export function PreviewSourceToggle() {
  const t = useT();
  const mode = useSyncExternalStore(subscribeQualityMode, getPreviewSourceMode, getPreviewSourceMode);
  return (
    <select
      className="cc-branded-select cc-preview-quality-select"
      data-cc-shortcut-passthrough="shuttle"
      aria-label={t('预览画质')}
      title={t('预览画质（仅影响编辑播放，不影响导出）')}
      value={mode}
      onChange={(event) => {
        setPreviewSourceMode(event.target.value as PreviewSourceMode);
        releasePreviewSelectFocus(event.currentTarget);
      }}
      onClick={(event) => {
        const select = event.currentTarget;
        requestAnimationFrame(() => {
          if (document.activeElement !== select) return;
          let isOpen = true;
          try {
            isOpen = select.matches(':open');
          } catch {
            isOpen = true;
          }
          if (!isOpen) releasePreviewSelectFocus(select);
        });
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          releasePreviewSelectFocus(event.currentTarget);
        }
      }}
    >
      <option value="proxy">{t('画质：流畅（智能）')}</option>
      <option value="original">{t('画质：原片')}</option>
    </select>
  );
}

export function PreviewProxyStatus({
  proxies,
  sourceNames,
}: {
  proxies: Array<{ src: string; proxy: PreviewProxyState }>;
  sourceNames?: ReadonlyMap<string, string>;
}) {
  const t = useT();
  const mode = useSyncExternalStore(subscribeQualityMode, getPreviewSourceMode, getPreviewSourceMode);
  const summary = usePreviewProxySummary();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const failed = proxies.filter((item): item is { src: string; proxy: Extract<PreviewProxyState, { status: 'failed' }> } => (
    item.proxy.status === 'failed'
  ));
  const loading = proxies.filter((item): item is { src: string; proxy: Extract<PreviewProxyState, { status: 'loading' }> } => (
    item.proxy.status === 'loading'
  ));
  const readyCount = summary.total > 0
    ? summary.ready
    : proxies.filter(({ proxy }) => proxy.status === 'ready').length;
  const pendingCount = summary.total > 0
    ? summary.queued + summary.probing + summary.running
    : loading.length;
  const failedCount = summary.total > 0 ? summary.failed : failed.length;
  const activeTotal = pendingCount + readyCount + failedCount;
  const runningItem = loading.find(({ proxy }) => proxy.phase === 'running' && typeof proxy.progress === 'number');
  const activeProgress = summary.activeProgress ?? runningItem?.proxy.progress ?? null;
  const userPaused = summary.userPaused;
  const playbackPaused = summary.playbackPaused;

  if (!proxies.length) return null;
  if (mode === 'original' && failedCount === 0 && pendingCount === 0) return null;
  if (pendingCount === 0 && failedCount === 0 && !userPaused) return null;

  let pillText = '';
  if (failedCount > 0 && pendingCount > 0) {
    pillText = t('流畅代理 {ready}/{total} · 失败 {failed}', { ready: readyCount, total: activeTotal, failed: failedCount });
  } else if (failedCount > 0) {
    pillText = t('代理失败 {failed} · 就绪 {ready}', { failed: failedCount, ready: readyCount });
  } else if (userPaused) {
    pillText = t('代理已暂停 {ready}/{total}', { ready: readyCount, total: activeTotal });
  } else if (playbackPaused) {
    pillText = t('播放中已暂停代理（{ready}/{total}）', { ready: readyCount, total: activeTotal });
  } else if (activeProgress !== null) {
    pillText = t('流畅代理 {ready}/{total} · {progress}%', { ready: readyCount, total: activeTotal, progress: activeProgress });
  } else {
    pillText = t('流畅代理 准备中 {pending} · 就绪 {ready}', { pending: pendingCount, ready: readyCount });
  }

  const actionableItems = [
    ...failed,
    ...loading.slice(0, 20),
  ];

  const smallBtnStyle: React.CSSProperties = {
    fontSize: 11,
    padding: '3px 9px',
    borderRadius: 6,
    border: `1px solid ${theme.border}`,
    background: theme.panelAlt,
    color: theme.text,
    cursor: 'pointer',
  };

  return (
    <div
      ref={containerRef}
      role="status"
      aria-live="polite"
      className="cc-preview-proxy-status"
      style={{
        position: 'relative',
        fontSize: 11,
        display: 'flex',
        gap: 8,
        alignItems: 'center',
        flexWrap: 'wrap',
        padding: '4px 10px',
        color: theme.textMuted,
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 11,
          padding: '3px 10px',
          borderRadius: 999,
          border: `1px solid ${failedCount > 0 ? theme.danger : theme.border}`,
          background: theme.panelAlt,
          color: failedCount > 0 ? theme.danger : theme.text,
          cursor: 'pointer',
        }}
      >
        <span>{pillText}</span>
        <span style={{ color: theme.textDim }}>{open ? '▴' : '▾'}</span>
      </button>

      {failedCount > 0 && !open && (
        <>
          <button type="button" style={smallBtnStyle} onClick={() => void retryPreviewProxies(failed.map((f) => f.src))}>
            {t('全部重试')}
          </button>
          <button type="button" style={smallBtnStyle} onClick={() => setPreviewSourceMode('original')}>
            {t('切回原片')}
          </button>
        </>
      )}

      {open && (
        <div
          role="dialog"
          aria-label={t('后台流畅代理进度')}
          style={{
            position: 'absolute',
            top: '100%',
            left: 10,
            zIndex: 60,
            marginTop: 4,
            width: 'min(380px, 88vw)',
            background: theme.panel,
            border: `1px solid ${theme.borderLight}`,
            borderRadius: 12,
            boxShadow: `0 14px 36px ${themeAlpha.shadow(0.45)}`,
            padding: 12,
            display: 'grid',
            gap: 10,
            color: theme.text,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 12, flex: 1 }}>
              {t('后台流畅代理（{res}）', { res: summary.resolution })}
            </strong>
            <button
              type="button"
              style={smallBtnStyle}
              onClick={() => void setBackgroundProxyPaused(!userPaused)}
            >
              {userPaused ? t('继续生成') : t('暂停')}
            </button>
            {failedCount > 0 && (
              <button
                type="button"
                style={smallBtnStyle}
                onClick={() => void retryPreviewProxies(failed.map((f) => f.src))}
              >
                {t('全部重试')}
              </button>
            )}
            <button
              type="button"
              style={smallBtnStyle}
              onClick={() => {
                setOpen(false);
                invokeAction('open-settings', undefined, 'toolbar');
              }}
            >
              {t('缓存设置')}
            </button>
          </div>

          <div style={{ fontSize: 11, color: theme.textDim }}>
            {t('正在按播放头就近排队；播放视频时会自动暂停让路，保证画面不卡顿。')}
          </div>

          {actionableItems.length > 0 && (
            <div style={{ display: 'grid', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
              {actionableItems.map(({ src, proxy }) => (
                <div
                  key={src}
                  style={{
                    display: 'grid',
                    gap: 4,
                    padding: '6px 8px',
                    borderRadius: 8,
                    background: theme.panelAlt,
                    border: `1px solid ${theme.border}`,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 11.5 }}>
                      {displayClipName(src, sourceNames)}
                    </span>
                    {proxy.status === 'loading' ? (
                      <span style={{ fontSize: 11, color: theme.accent, flexShrink: 0 }}>
                        {proxy.phase === 'running' && typeof proxy.progress === 'number'
                          ? `${proxy.progress}%`
                          : proxy.phase === 'probing'
                            ? t('分析中')
                            : t('排队中')}
                      </span>
                    ) : (
                      <button
                        type="button"
                        style={smallBtnStyle}
                        onClick={() => {
                          if (summary.total > 0) void retryPreviewProxies([src]);
                          else void retryPreviewProxy(src);
                        }}
                      >
                        {t('重试')}
                      </button>
                    )}
                  </div>
                  {proxy.status === 'loading' && proxy.phase === 'running' && typeof proxy.progress === 'number' && (
                    <div style={{ height: 3, borderRadius: 99, background: theme.border, overflow: 'hidden' }}>
                      <div style={{ width: `${proxy.progress}%`, height: '100%', background: theme.accent }} />
                    </div>
                  )}
                  {proxy.status === 'failed' && (
                    <div style={{ fontSize: 11, color: theme.danger }}>
                      {proxy.friendlyError || proxy.error}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
