import { app, ipcMain, type BrowserWindow } from 'electron';
import type { UpdateReleaseInfo, UpdateState } from '../preload/index.d';
import { assertTrustedMainFrame } from './trusted-ipc';
import { isLiveWindow } from './window-safety';

// Pure comparison shared with the cache helper. Local never opens the cache.
const RELEASE_TAG = /^v(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/;

function releaseRank(tag: string): number[] | null {
  const match = RELEASE_TAG.exec(tag);
  if (!match) return null;
  return [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    match[4] === undefined ? Number.MAX_SAFE_INTEGER : Number(match[4]),
  ];
}

export function compareAppVersions(left: string, right: string): number {
  const a = releaseRank(`v${left.replace(/^v/, '')}`);
  const b = releaseRank(`v${right.replace(/^v/, '')}`);
  if (!a || !b) return left === right ? 0 : -1;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  }
  return 0;
}

export const UPDATE_CHANNELS = {
  getState: 'updates:getState',
  check: 'updates:check',
  download: 'updates:download',
  dismiss: 'updates:dismiss',
  later: 'updates:later',
  setAutoDownload: 'updates:setAutoDownload',
  install: 'updates:install',
  listReleases: 'updates:listReleases',
  setChannel: 'updates:setChannel',
  state: 'updates:state',
} as const;

// Keep existing preload and terminal calls usable. Never initialize an installer:
// even constructing one can register a quit hook for an old downloaded release.
export class DesktopUpdater {
  readonly installingUpdate = false;

  snapshot(): UpdateState {
    return {
      status: 'unsupported',
      unsupportedReason: 'no-update-config',
      currentVersion: __APP_VERSION__,
      progress: 0,
      autoDownload: false,
      installOnQuit: false,
    };
  }

  async check(_quiet = false): Promise<UpdateState> {
    return this.snapshot();
  }

  async checkInBackground(): Promise<boolean> {
    // The scheduler retries failures. There is no work to retry here.
    return true;
  }

  prepareForQuit(_install = true): void {}
}

export async function listDesktopReleases(): Promise<UpdateReleaseInfo[]> {
  return [];
}

export function registerUpdateIpc(
  updater: DesktopUpdater,
  getMainWindow: () => BrowserWindow | null,
  _beforeInstall: () => Promise<void>,
): () => void {
  const trusted = (event: Electron.IpcMainInvokeEvent) =>
    assertTrustedMainFrame(event, getMainWindow(), 'Untrusted update request');
  ipcMain.handle(UPDATE_CHANNELS.getState, (event) => (trusted(event), updater.snapshot()));
  ipcMain.handle(UPDATE_CHANNELS.check, (event) => (trusted(event), updater.check()));
  ipcMain.handle(UPDATE_CHANNELS.download, (event) => (trusted(event), updater.snapshot()));
  ipcMain.handle(UPDATE_CHANNELS.dismiss, (event) => (trusted(event), updater.snapshot()));
  ipcMain.handle(UPDATE_CHANNELS.later, (event) => (trusted(event), updater.snapshot()));
  ipcMain.handle(UPDATE_CHANNELS.setAutoDownload, (event, enabled: unknown) => {
    trusted(event);
    if (typeof enabled !== 'boolean') throw new Error('Invalid automatic download setting');
    return updater.snapshot();
  });
  ipcMain.handle(UPDATE_CHANNELS.install, (event) => trusted(event));
  ipcMain.handle(UPDATE_CHANNELS.setChannel, (event, channel: unknown) => {
    trusted(event);
    if (channel !== 'stable' && channel !== 'beta') throw new Error('Unknown update channel');
    return updater.snapshot();
  });
  ipcMain.handle(UPDATE_CHANNELS.listReleases, (event) => (trusted(event), listDesktopReleases()));
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    const removeHandlers = () => {
      Object.values(UPDATE_CHANNELS)
        .filter((channel) => channel !== UPDATE_CHANNELS.state)
        .forEach((channel) => ipcMain.removeHandler(channel));
    };
    // Teardown awaits the backend while the renderer is still mounted. Keep
    // its update requests valid until Electron has closed every window.
    if (isLiveWindow(getMainWindow())) app.once('will-quit', removeHandlers);
    else removeHandlers();
  };
}
