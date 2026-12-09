import { useT } from '../i18n/locale';
import { useEffect, useState } from 'react';

const WIN32_CAPTION_CLUSTER_BASE_PX = 160;
const WIN32_CAPTION_MIN_SAFE_RIGHT_PX = 168;

/** Convert physical Windows caption-cluster width into CSS pixels at any shrink/user zoom. */
export function resolveWindowsTitlebarSafeRightPx({
  outerWidth,
  innerWidth,
  overlayRightInsetCss = 0,
}: {
  outerWidth: number;
  innerWidth: number;
  overlayRightInsetCss?: number;
}): number {
  const ratio = outerWidth > 0 && innerWidth > 0 ? Math.min(1, outerWidth / innerWidth) : 1;
  const effectiveZoom = Math.max(0.5, ratio);
  const zoomFloor = Math.ceil(WIN32_CAPTION_CLUSTER_BASE_PX / effectiveZoom);
  const wcoFloor = overlayRightInsetCss > 0 && Number.isFinite(overlayRightInsetCss)
    ? Math.ceil(overlayRightInsetCss) + 18
    : 0;
  return Math.max(WIN32_CAPTION_MIN_SAFE_RIGHT_PX, zoomFloor, wcoFloor);
}

type DesktopWindowAction = 'close' | 'minimize' | 'toggle-maximize';

interface DesktopWindowControlButtonsProps {
  translate: (text: string) => string;
  onAction: (action: DesktopWindowAction) => void;
}

export function DesktopWindowControlButtons({
  translate,
  onAction,
}: DesktopWindowControlButtonsProps) {
  return (
    <div className="cc-window-controls" aria-label={translate('窗口控制')}>
      <button
        type="button"
        className="cc-window-control cc-window-control--close cc-tip"
        aria-label={translate('关闭窗口')}
        data-tip={translate('关闭窗口')}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onAction('close')}
      >
        <span className="cc-window-control-glyph" aria-hidden="true">×</span>
      </button>
      <button
        type="button"
        className="cc-window-control cc-window-control--minimize cc-tip"
        aria-label={translate('最小化窗口')}
        data-tip={translate('最小化窗口')}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onAction('minimize')}
      >
        <span className="cc-window-control-glyph" aria-hidden="true">−</span>
      </button>
      <button
        type="button"
        className="cc-window-control cc-window-control--maximize cc-tip"
        aria-label={translate('缩放窗口')}
        data-tip={translate('缩放窗口')}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onAction('toggle-maximize')}
      >
        <span className="cc-window-control-glyph" aria-hidden="true">+</span>
      </button>
    </div>
  );
}

interface WindowsWindowControlButtonsProps {
  translate: (text: string) => string;
  maximized: boolean;
  onAction: (action: DesktopWindowAction) => void;
}

export function WindowsWindowControlButtons({
  translate,
  maximized,
  onAction,
}: WindowsWindowControlButtonsProps) {
  const maximizeLabel = maximized ? translate('向下还原') : translate('最大化窗口');
  return (
    <div className="cc-window-controls cc-window-controls--windows" aria-label={translate('窗口控制')}>
      <button
        type="button"
        className="cc-window-control-win cc-window-control-win--minimize cc-tip cc-tip-r"
        aria-label={translate('最小化窗口')}
        data-tip={translate('最小化窗口')}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onAction('minimize')}
      >
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M2.5 6H9.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>
      <button
        type="button"
        className="cc-window-control-win cc-window-control-win--maximize cc-tip cc-tip-r"
        aria-label={maximizeLabel}
        data-tip={maximizeLabel}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onAction('toggle-maximize')}
      >
        {maximized ? (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <rect x="2.2" y="3.8" width="6" height="6" rx="1.2" stroke="currentColor" strokeWidth="1.35" />
            <path d="M4.2 3.8V3.2C4.2 2.54 4.74 2 5.4 2H8.8C9.46 2 10 2.54 10 3.2V6.6C10 7.26 9.46 7.8 8.8 7.8H8.2" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
          </svg>
        ) : (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <rect x="2.5" y="2.5" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.35" />
          </svg>
        )}
      </button>
      <button
        type="button"
        className="cc-window-control-win cc-window-control-win--close cc-tip cc-tip-r"
        aria-label={translate('关闭窗口')}
        data-tip={translate('关闭窗口')}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onAction('close')}
      >
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M2.75 2.75L9.25 9.25M9.25 2.75L2.75 9.25" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}

export function DesktopWindowControls() {
  const t = useT();
  const desktop = window.openChatCutDesktop;
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (desktop?.platform !== 'win32') return;
    let alive = true;
    void desktop.getWindowMaximized?.().then((value) => {
      if (alive) setMaximized(Boolean(value));
    }).catch(() => undefined);
    const unsubscribe = desktop.subscribeWindowMaximized?.(setMaximized);
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [desktop]);

  useEffect(() => {
    if (desktop?.platform !== 'darwin' && desktop?.platform !== 'win32') return;
    const syncFocus = () => {
      document.documentElement.classList.toggle('cc-window-inactive', !document.hasFocus());
    };
    window.addEventListener('focus', syncFocus);
    window.addEventListener('blur', syncFocus);
    syncFocus();
    return () => {
      window.removeEventListener('focus', syncFocus);
      window.removeEventListener('blur', syncFocus);
      document.documentElement.classList.remove('cc-window-inactive');
    };
  }, [desktop]);

  if (desktop?.platform === 'darwin') {
    return (
      <DesktopWindowControlButtons
        translate={t}
        onAction={(action) => { void desktop.windowAction(action); }}
      />
    );
  }
  if (desktop?.platform === 'win32') {
    return (
      <WindowsWindowControlButtons
        translate={t}
        maximized={maximized}
        onAction={(action) => { void desktop.windowAction(action); }}
      />
    );
  }
  return null;
}
