import { app, BrowserWindow, ipcMain } from 'electron';
import {
  DESKTOP_UPDATE_CHANNELS,
  isDesktopUpdateCheckSource,
  type DesktopUpdateState,
} from '../shared/desktop-update.ts';
import { GitHubDirectUpdater } from './github-updater.ts';
import { assertTrustedDesktopSenderUrl } from './page-origin.ts';
import { DesktopUpdateService } from './update-service.ts';

interface DesktopUpdateIpcOptions {
  readonly enabled: boolean;
}

function publishUpdateState(state: DesktopUpdateState): void {
  BrowserWindow.getAllWindows().forEach((window) => {
    if (!window.isDestroyed()) window.webContents.send(DESKTOP_UPDATE_CHANNELS.state, state);
  });
}

export function installDesktopUpdateIpc(
  trustedOrigin: string,
  options: DesktopUpdateIpcOptions,
): DesktopUpdateService {
  const updater = new GitHubDirectUpdater({
    currentVersion: app.getVersion(),
    userDataPath: app.getPath('userData'),
    execPath: process.execPath,
    quitApp: () => app.quit(),
  });
  const service = new DesktopUpdateService(updater, {
    enabled: options.enabled,
    currentVersion: app.getVersion(),
  });
  service.subscribe(publishUpdateState);

  ipcMain.handle(DESKTOP_UPDATE_CHANNELS.getState, (event) => {
    assertTrustedDesktopSenderUrl(event.senderFrame?.url ?? '', trustedOrigin);
    return service.getState();
  });
  ipcMain.handle(DESKTOP_UPDATE_CHANNELS.check, async (event, source: unknown) => {
    assertTrustedDesktopSenderUrl(event.senderFrame?.url ?? '', trustedOrigin);
    if (!isDesktopUpdateCheckSource(source)) throw new Error('invalid update check source');
    return service.check(source);
  });
  ipcMain.handle(DESKTOP_UPDATE_CHANNELS.download, async (event) => {
    assertTrustedDesktopSenderUrl(event.senderFrame?.url ?? '', trustedOrigin);
    return service.download();
  });
  ipcMain.handle(DESKTOP_UPDATE_CHANNELS.install, (event) => {
    assertTrustedDesktopSenderUrl(event.senderFrame?.url ?? '', trustedOrigin);
    return service.install();
  });

  return service;
}
