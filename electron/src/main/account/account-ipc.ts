import { ipcMain, type BrowserWindow } from 'electron';
import type { AccountPublicState } from '../../preload/index.d';
import { assertTrustedMainFrame } from '../trusted-ipc';
import { parseSignInOptions } from './sign-in-options';

export const ACCOUNT_CHANNELS = {
  get: 'account:get',
  refresh: 'account:refresh',
  signIn: 'account:sign-in',
  cancelSignIn: 'account:cancel-sign-in',
  signOut: 'account:sign-out',
  setSwitches: 'account:set-switches',
  updateProfile: 'account:update-profile',
  state: 'account:state',
} as const;

export type { AccountPublicState };

const unavailable: Readonly<AccountPublicState> = Object.freeze({
  available: false,
  accountEnabled: false,
  syncEnabled: false,
  prompted: true,
  remembered: false,
  signedIn: false,
  signingIn: false,
  accountId: null,
  notice: null,
  profile: null,
  profileError: null,
  plan: null,
  links: null,
});

// Older renderers can still query or invoke every channel. No channel starts
// authentication, touches an existing account, changes a setting or opens a URL.
export function registerAccountIpc(getMainWindow: () => BrowserWindow | null): () => void {
  function trusted(event: Electron.IpcMainInvokeEvent): void {
    assertTrustedMainFrame(event, getMainWindow());
  }
  ipcMain.handle(ACCOUNT_CHANNELS.get, (e) => (trusted(e), unavailable));
  ipcMain.handle(ACCOUNT_CHANNELS.refresh, (e) => (trusted(e), unavailable));
  ipcMain.handle(ACCOUNT_CHANNELS.signIn, (e, raw: unknown) => {
    trusted(e);
    parseSignInOptions(raw);
  });
  ipcMain.handle(ACCOUNT_CHANNELS.cancelSignIn, (e) => trusted(e));
  ipcMain.handle(ACCOUNT_CHANNELS.signOut, (e) => trusted(e));
  ipcMain.handle(ACCOUNT_CHANNELS.setSwitches, (e, raw) => {
    trusted(e);
    for (const key of ['accountEnabled', 'syncEnabled']) {
      if (raw?.[key] !== undefined && typeof raw[key] !== 'boolean')
        throw new Error('Invalid switches');
    }
    return unavailable;
  });
  ipcMain.handle(ACCOUNT_CHANNELS.updateProfile, (e, raw) => {
    trusted(e);
    if (typeof raw?.display_name !== 'string' || raw.display_name.length > 200)
      throw new Error('Invalid display name');
    return unavailable;
  });
  return () => {
    for (const channel of Object.values(ACCOUNT_CHANNELS)) {
      if (channel !== ACCOUNT_CHANNELS.state) ipcMain.removeHandler(channel);
    }
  };
}
