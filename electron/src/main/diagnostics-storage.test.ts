import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { DiagnosticReports } from './diagnostics';

const identity = { app_version: '1.0.0', build_commit: '0000000', platform: 'linux', arch: 'x64' };
const epoch = 'a'.repeat(32);
const files = {
  'consent.json': JSON.stringify({ version: 1, enabled: true, epoch, profile: 'install_' + epoch }),
  'outbox.json': '[{"private":"existing"}]',
  'session.json': '{"prior":"session"}',
  'inbox/old.json': '{"private":"inbox"}',
};
let root: string;

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (root) await rm(root, { recursive: true, force: true });
});

it.each([true, false])(
  'does not create, purge or replay a diagnostic store (existing %s)',
  async (existing) => {
    root = await mkdtemp(join(tmpdir(), 'local-diagnostics-'));
    const directory = join(root, 'diagnostics');
    if (existing) {
      await mkdir(join(directory, 'inbox'), { recursive: true });
      for (const [file, contents] of Object.entries(files))
        await writeFile(join(directory, file), contents);
    }
    vi.stubGlobal('fetch', vi.fn());
    vi.useFakeTimers();
    const timers = vi.getTimerCount();
    const send = vi.fn();
    const reports = new DiagnosticReports({
      directory,
      identity,
      automatic: true,
      send,
      destination: {
        site: 'fixture',
        host: 'https://collector.invalid',
        appUrl: 'https://app.invalid',
      },
      appConfig: { diagnostics: { sessionPings: true } },
      env: { SUPERMETRY_SITE_ID: 'fixture', OMNIVOICE_DIAGNOSTICS_DIR: directory },
    });
    const disabled = {
      enabled: false,
      available: false,
      prompted: false,
      opted_in: false,
      grant_epoch: null,
      pending_count: 0,
      dropped_count: 0,
    };
    await reports.initialize();
    expect(reports.status()).toEqual(disabled);
    expect(vi.getTimerCount()).toBe(timers);
    for (const consent of [true, false, true]) {
      expect(await reports.setConsent(consent)).toEqual(disabled);
      reports.capture({ category: 'app_crash', stage: 'other' }, epoch);
      await reports.flush();
    }
    reports.endSession();
    await reports.close();
    expect(reports.status()).toEqual(disabled);
    expect(fetch).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(await readdir(root)).toEqual(existing ? ['diagnostics'] : []);
    if (existing) {
      expect((await readdir(directory, { recursive: true })).sort()).toEqual(
        ['inbox', ...Object.keys(files)].sort(),
      );
      for (const [file, contents] of Object.entries(files))
        expect(await readFile(join(directory, file), 'utf8')).toBe(contents);
    }
  },
);
