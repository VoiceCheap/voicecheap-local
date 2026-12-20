import { afterEach, expect, it, vi } from 'vitest';
import { startAccount } from './index';

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  assertTrusted: vi.fn(),
  getPath: vi.fn(),
  keyring: vi.fn(),
  open: vi.fn(),
  startBridge: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { getPath: h.getPath },
  safeStorage: { isEncryptionAvailable: h.keyring },
  shell: { openExternal: h.open },
  ipcMain: {
    handle: (name: string, handler: (...args: unknown[]) => unknown) =>
      h.handlers.set(name, handler),
    removeHandler: (name: string) => h.handlers.delete(name),
  },
}));
vi.mock('../trusted-ipc', () => ({ assertTrustedMainFrame: h.assertTrusted }));
vi.mock('./account-token-bridge', () => ({ startAccountTokenBridge: h.startBridge }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  h.handlers.clear();
});

it('never loads, changes or revokes an account, even with a legacy developer override', async () => {
  vi.stubEnv('VOICESTUDIO_CLOUD_ENV', 'dev');
  vi.stubEnv('VOICESTUDIO_CLOUD_CLIENT_ID', '123456');
  vi.stubGlobal('fetch', vi.fn());
  const notifyBackend = vi.fn(async () => {});
  const close = await startAccount({
    getMainWindow: () => null,
    isRemoteBackend: () => false,
    notifyBackend,
  });
  const invoke = (name: string, data?: unknown) => h.handlers.get('account:' + name)!({}, data);
  const local = {
    available: false,
    signedIn: false,
    signingIn: false,
    accountId: null,
    profile: null,
    accountEnabled: false,
    syncEnabled: false,
    remembered: false,
    prompted: true,
    plan: null,
    links: null,
    notice: null,
    profileError: null,
  };
  expect(await invoke('get')).toEqual(local);
  expect(await invoke('set-switches', { accountEnabled: true, syncEnabled: true })).toEqual(local);
  await invoke('sign-in', { intent: 'signup' });
  await invoke('cancel-sign-in');
  await invoke('sign-in');
  await invoke('sign-out');
  expect(await invoke('update-profile', { display_name: 'fixture' })).toEqual(local);
  expect(await invoke('refresh')).toEqual(local);
  close();
  expect(h.handlers.size).toBe(0);
  expect(h.assertTrusted).toHaveBeenCalledTimes(8);
  for (const effect of [h.getPath, h.keyring, h.startBridge, h.open, fetch, notifyBackend])
    expect(effect).not.toHaveBeenCalled();
});
