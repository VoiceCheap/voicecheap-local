import type { BrowserWindow } from 'electron';
import { registerAccountIpc } from './account-ipc';

interface StartOptions {
  getMainWindow: () => BrowserWindow | null;
  isRemoteBackend: () => boolean;
  /** POST to the local backend (never a remote one); errors are the caller's to swallow. */
  notifyBackend?: (path: '/api/cloud-sync/start' | '/api/cloud-sync/stop') => Promise<void>;
}

// Do not instantiate the old session, even in a signed-out state. Its constructor
// can read the keyring or clear stored credentials and cached profile pictures.
export async function startAccount({ getMainWindow }: StartOptions): Promise<() => void> {
  return registerAccountIpc(getMainWindow);
}
