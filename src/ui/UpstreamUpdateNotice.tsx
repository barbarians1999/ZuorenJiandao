import { useEffect, useSyncExternalStore } from 'react';
import { useT } from '../i18n/locale';
import {
  AUTOMATIC_UPDATE_CHECK_ENABLED,
  dismissUpstreamUpdate,
  getUpstreamUpdateState,
  hasDesktopUpdateSupport,
  startAutomaticUpstreamUpdateCheck,
  subscribeUpstreamUpdate,
  type UpstreamUpdateState,
} from './upstreamUpdate';
import {
  resolveUpstreamUpdateAction,
  runUpstreamUpdateCommand,
  upstreamUpdateMessage,
} from './upstreamUpdateAction';
import { UpstreamUpdateNoticeView } from './UpstreamUpdateNoticeView';

function resolveNoticeTitle(phase: UpstreamUpdateState['phase'], t: ReturnType<typeof useT>): string {
  if (phase === 'available') return t('发现新版本');
  if (phase === 'downloading') return t('正在下载更新');
  if (phase === 'downloaded') return t('更新已就绪');
  if (phase === 'installing') return t('正在安装更新');
  return t('更新提示');
}

export function UpstreamUpdateNotice() {
  const t = useT();
  const update = useSyncExternalStore(
    subscribeUpstreamUpdate,
    getUpstreamUpdateState,
    getUpstreamUpdateState,
  );

  useEffect(() => { startAutomaticUpstreamUpdateCheck(); }, []);

  if (!AUTOMATIC_UPDATE_CHECK_ENABLED) return null;
  if (!update.visible) return null;
  if (update.phase === 'current') return null;
  if (update.phase === 'error' && update.failedOperation === 'check') return null;

  const desktopUpdate = hasDesktopUpdateSupport();
  const action = resolveUpstreamUpdateAction(update, desktopUpdate);

  return (
    <UpstreamUpdateNoticeView
      title={resolveNoticeTitle(update.phase, t)}
      message={upstreamUpdateMessage(update, desktopUpdate)}
      actionLabel={action.label}
      actionDisabled={action.disabled}
      closeLabel={t('关闭')}
      dismissLabel={t('稍后再说')}
      onAction={() => { runUpstreamUpdateCommand(action.command); }}
      onDismiss={dismissUpstreamUpdate}
    />
  );
}
