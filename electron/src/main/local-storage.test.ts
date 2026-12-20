import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { assertLocalStorage, isolateDesktopEnvironment, protectedStorage } from './local-storage';
import { removeTempDir } from './test-support/remove-temp-dir';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) removeTempDir(root);
});

it('ignores the original shell storage, command and port before opening preferences', () => {
  const keys = [
    'OMNIVOICE_DATA_DIR',
    'OMNIVOICE_ENV_FILE',
    'OMNIVOICE_CACHE_DIR',
    'OMNIVOICE_ENGINES_DIR',
    'OMNIVOICE_BACKEND_CMD',
    'OMNIVOICE_PORT',
    'HF_HOME',
    'HF_HUB_CACHE',
    'TORCH_HOME',
  ];
  const env = Object.fromEntries(keys.map((key) => [key, '/custom/upstream']));
  isolateDesktopEnvironment(env);
  expect(env).toEqual({});
});

it('maps only explicit Local overrides to the internal launch keys', () => {
  const path = join(tmpdir(), 'Local');
  const env: NodeJS.ProcessEnv = {
    VOICECHEAP_LOCAL_DATA_DIR: path,
    VOICECHEAP_LOCAL_PORT: '49444',
    OMNIVOICE_DATA_DIR: '/old',
    OMNIVOICE_PORT: '3900',
  };
  isolateDesktopEnvironment(env);
  expect(env.OMNIVOICE_DATA_DIR).toBe(path);
  expect(env.OMNIVOICE_PORT).toBe('49444');
});

it('rejects direct, redirected and custom upstream data directories before a write', () => {
  const root = mkdtempSync(join(tmpdir(), 'storage-check-'));
  roots.push(root);
  const old = join(root, 'VoiceStudio');
  mkdirSync(old);
  const link = join(root, 'VoiceCheap Local');
  symlinkSync(old, link, process.platform === 'win32' ? 'junction' : 'dir');
  expect(() => assertLocalStorage(join(link, 'data'))).toThrow();
  expect(() => assertLocalStorage(join(root, '.config', 'omnivoice', 'env'))).toThrow();
  expect(protectedStorage('C:\\Users\\a\\AppData\\Roaming\\OMNIVOICE\\voices')).toBe(true);
  writeFileSync(join(root, '.voicestudio-data-identity.json'), '{}');
  expect(() => assertLocalStorage(root)).toThrow();
});
