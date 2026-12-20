// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { isolateDesktopEnvironment } from './local-storage';
import { purgeResetScopes } from './reset-data';
import { removeTempDir } from './test-support/remove-temp-dir';
const roots: string[] = [];
const root = () => {
  const path = mkdtempSync(join(tmpdir(), 'vs-legacy-storage-'));
  roots.push(path);
  return path;
};
afterEach(() => {
  for (const path of roots.splice(0)) removeTempDir(path);
  vi.unstubAllEnvs();
});
it.each([false, true])(
  'preserves upstream custom/portable storage on reset (%s)',
  async (portable) => {
    const base = root();
    const data = join(base, 'data');
    const models = join(data, 'models');
    mkdirSync(models, { recursive: true });
    const files = [
      'voices.json',
      'projects.json',
      'prefs.json',
      'omnivoice.db',
      'models/weights.bin',
    ];
    for (const file of files) writeFileSync(join(data, file), `existing ${file}`);
    const config = portable
      ? { install_mode: 'portable', portable_dir: base }
      : { data_dir: data, models_dir: models };
    writeFileSync(join(base, 'config.json'), JSON.stringify(config));
    const inherited = { OMNIVOICE_DATA_DIR: data, OMNIVOICE_CACHE_DIR: models };
    isolateDesktopEnvironment(inherited);
    expect(inherited).toEqual({});
    const report = await purgeResetScopes(
      { data, models, logs: null, temp: join(base, 'tmp') },
      ['content', 'settings', 'models'],
      null,
    );
    expect(report.removed).toEqual([]);
    expect(report.refused.length).toBeGreaterThan(0);
    for (const file of files)
      expect(readFileSync(join(data, file), 'utf8')).toBe(`existing ${file}`);
    expect(JSON.parse(readFileSync(join(base, 'config.json'), 'utf8'))).toEqual(config);
  },
);
it('never launches from a Tauri project or reads archived setup preferences', () => {
  const backend = readFileSync(join(import.meta.dirname, 'backend.ts'), 'utf8');
  expect(backend).not.toMatch(/legacyStorageEnv|legacyTauri|com\.debpalash\.omnivoice-studio/);
});

it('isolates inherited paths before the desktop loads preferences or takes its lock', () => {
  const entry = readFileSync(join(import.meta.dirname, 'index.ts'), 'utf8');
  const boundary = entry.indexOf('isolateDesktopEnvironment(process.env)');
  expect(boundary).toBeGreaterThan(0);
  for (const step of [
    'readCloseToTray(app.',
    'app.requestSingleInstanceLock()',
    'applySavedTorchVariant();',
  ])
    expect(entry.indexOf(step)).toBeGreaterThan(boundary);
});
