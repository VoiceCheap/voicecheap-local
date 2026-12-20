import { expect, it, vi } from 'vitest';
import { registerAccountIpc } from './account-ipc';

const handlers = new Map<string, (...args: unknown[]) => unknown>();
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, handler: (...args: unknown[]) => unknown) => handlers.set(name, handler),
    removeHandler: (name: string) => handlers.delete(name),
  },
}));
vi.mock('../trusted-ipc', () => ({
  assertTrustedMainFrame: (event: unknown) => {
    if (event !== 'trusted') throw new Error('Untrusted frame');
  },
}));

it('rejects untrusted frames on every account channel and preserves input validation', () => {
  const close = registerAccountIpc(() => null);
  expect(handlers.size).toBe(7);
  for (const invoke of handlers.values()) expect(() => invoke(null)).toThrow('Untrusted frame');
  expect(() => handlers.get('account:sign-in')!('trusted', { url: 'bad' })).toThrow(
    /Invalid sign-in/,
  );
  expect(() => handlers.get('account:set-switches')!('trusted', { syncEnabled: 1 })).toThrow(
    /Invalid switches/,
  );
  expect(() => handlers.get('account:update-profile')!('trusted', {})).toThrow(
    /Invalid display name/,
  );
  close();
});
