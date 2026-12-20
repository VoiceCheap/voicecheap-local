import { afterEach, expect, it, vi } from 'vitest';
import { DesktopUpdater, UPDATE_CHANNELS, registerUpdateIpc } from './updater';

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  live: false,
  once: vi.fn(),
  getPath: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { isPackaged: true, getPath: mocks.getPath, once: mocks.once },
  ipcMain: {
    handle: (name: string, handler: (...args: unknown[]) => unknown) =>
      mocks.handlers.set(name, handler),
    removeHandler: (name: string) => mocks.handlers.delete(name),
  },
}));
vi.mock('./trusted-ipc', () => ({
  assertTrustedMainFrame: (event: unknown) => {
    if (event !== 'trusted') throw new Error('Untrusted update request');
  },
}));
vi.mock('./window-safety', () => ({ isLiveWindow: () => mocks.live }));
vi.mock('electron-updater', () => {
  throw new Error('Installer must never load');
});

afterEach(() => {
  mocks.handlers.clear();
  mocks.live = false;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('answers scheduled, terminal, beta and manual requests without a feed or installer', async () => {
  vi.stubGlobal('fetch', vi.fn());
  const beforeInstall = vi.fn(async () => {});
  const updater = new DesktopUpdater();
  const close = registerUpdateIpc(updater, () => null, beforeInstall);
  const state = {
    status: 'unsupported',
    unsupportedReason: 'no-update-config',
    currentVersion: __APP_VERSION__,
    autoDownload: false,
    installOnQuit: false,
    progress: 0,
  };
  expect(await updater.checkInBackground()).toBe(true);
  expect(await updater.check(false)).toEqual(state);
  expect(mocks.handlers.size).toBe(9);
  for (const [channel, invoke] of mocks.handlers) {
    expect(() => invoke(null)).toThrow('Untrusted update request');
    const result = await invoke('trusted', channel === UPDATE_CHANNELS.setChannel ? 'beta' : true);
    if (channel === UPDATE_CHANNELS.listReleases) expect(result).toEqual([]);
    else if (channel === UPDATE_CHANNELS.install) expect(result).toBeUndefined();
    else expect(result).toEqual(state);
  }
  expect(() => mocks.handlers.get(UPDATE_CHANNELS.setChannel)!('trusted', 'other')).toThrow();
  expect(() => mocks.handlers.get(UPDATE_CHANNELS.setAutoDownload)!('trusted', 1)).toThrow();
  updater.prepareForQuit(true);
  expect(updater.installingUpdate).toBe(false);
  expect(beforeInstall).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(mocks.getPath).not.toHaveBeenCalled();
  close();
  expect(mocks.handlers.size).toBe(0);
});

it('keeps the handlers until the renderer closes and disposes them once', () => {
  mocks.live = true;
  const close = registerUpdateIpc(
    new DesktopUpdater(),
    () => null,
    async () => {},
  );
  close();
  close();
  expect(mocks.once).toHaveBeenCalledExactlyOnceWith('will-quit', expect.any(Function));
  expect(mocks.handlers.size).toBe(9);
  mocks.once.mock.calls[0][1]();
  expect(mocks.handlers.size).toBe(0);
});
