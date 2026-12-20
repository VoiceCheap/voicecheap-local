import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readlinkSync,
  existsSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { cliBuildArguments, wirePackagedCli } from '../cli-bundle.mjs';
import { bundleSymlinkProblems } from '../packaging/bundle-symlinks.mjs';
import { packagePlatform } from '../packaging/platform.mjs';
import { nativeTarget } from '../native-helper-build.mjs';
import { MAS_APP_GROUP } from '../../config/mac-app-store.mjs';

test('builds the CLI package with an embedded interpreter and package data', () => {
  const args = cliBuildArguments('/fixture');
  assert(args.includes('--onedir'));
  assert(args.includes('--console'));
  assert.equal(args[args.indexOf('--name') + 1], 'voicecheap');
  assert.equal(args[args.indexOf('--copy-metadata') + 1], 'voicecheap-local-cli');
  assert.equal(args[args.indexOf('--collect-data') + 1], 'voicestudio_cli');
  const project = readFileSync(new URL('../../cli/pyproject.toml', import.meta.url), 'utf8');
  assert.match(project, /^name = "voicecheap-local-cli"$/m);
  assert.match(project, /^voicecheap = "voicestudio_cli\.__main__:main"$/m);
  assert(cliBuildArguments('/fixture', 'win32').includes('cpython-3.11-windows-x86_64-none'));
});

// `mas` is electron-builder's name for the Mac App Store build of macOS.
for (const platform of ['linux', 'darwin', 'mas', 'win32']) {
  const macos = platform === 'darwin' || platform === 'mas';
  test(`packages a private desktop target and a public CLI (${platform})`, (t) => {
    const root = mkdtempSync(join(tmpdir(), 'vs-cli-layout-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const appOutDir = join(root, 'installed app');
    const resources = macos
      ? join(appOutDir, 'VoiceCheap Local.app/Contents/Resources')
      : join(appOutDir, 'resources');
    mkdirSync(resources, { recursive: true });
    const bundle = join(root, 'bundle');
    mkdirSync(join(bundle, '_internal'), { recursive: true });
    writeFileSync(join(bundle, '_internal/contracts.json'), '{}');
    // PyInstaller's macOS layout: _internal/Python -> Python.framework/Versions/3.11/Python.
    const framework = join(bundle, '_internal/Python.framework/Versions/3.11');
    mkdirSync(framework, { recursive: true });
    writeFileSync(join(framework, 'Python'), 'interpreter');
    const linked = process.platform !== 'win32';
    if (linked)
      symlinkSync('Python.framework/Versions/3.11/Python', join(bundle, '_internal/Python'));
    const cliName = platform === 'win32' ? 'voicecheap.exe' : 'voicecheap';
    writeFileSync(join(bundle, cliName), '#!/bin/sh\nprintf "CLI:%s\\n" "$*"\n', { mode: 0o755 });
    const desktop = macos
      ? join(appOutDir, 'VoiceCheap Local.app/Contents/MacOS/VoiceCheap Local')
      : join(appOutDir, platform === 'win32' ? 'VoiceCheap Local.exe' : 'voicecheap');
    mkdirSync(join(desktop, '..'), { recursive: true });
    writeFileSync(desktop, 'original desktop');
    const context = {
      appOutDir,
      electronPlatformName: platform,
      packager: {
        executableName: 'voicecheap',
        appInfo: { productFilename: 'VoiceCheap Local', version: '9.8.7' },
        getResourcesDir: () => resources,
      },
    };
    const cli = wirePackagedCli(context, bundle);
    // packageCli deletes the build folder; the shipped copy must not point into it.
    rmSync(bundle, { recursive: true, force: true });
    assert.equal(cli, join(resources, 'cli', cliName));
    assert(existsSync(cli));
    for (const name of ['voicestudio', 'voicestudio.exe', 'voicestudio-electron']) {
      assert(!existsSync(join(resources, 'cli', name)));
      assert(!existsSync(join(appOutDir, name)));
    }
    if (linked) {
      const link = join(resources, 'cli/_internal/Python');
      assert.equal(readlinkSync(link), 'Python.framework/Versions/3.11/Python');
      assert.equal(readFileSync(link, 'utf8'), 'interpreter');
      assert.deepEqual(bundleSymlinkProblems(appOutDir), []);
    }
    assert(existsSync(join(resources, 'cli/_internal/contracts.json')));
    const manifest = JSON.parse(readFileSync(join(resources, 'cli/desktop.json')));
    assert.equal(manifest.version, '9.8.7');
    assert.equal(manifest.distribution, 'direct');
    assert.equal(manifest.appGroup, undefined);
    if (platform === 'linux') {
      assert.match(readFileSync(desktop, 'utf8'), /resources\/cli\/voicecheap" "\$@"/);
      assert.equal(manifest.executable.replaceAll('\\', '/'), '../../voicecheap-desktop');
      assert.equal(readFileSync(join(appOutDir, 'voicecheap-desktop'), 'utf8'), 'original desktop');
      if (process.platform === 'linux') {
        const result = spawnSync(desktop, ['voices', '--help'], { encoding: 'utf8' });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stdout, 'CLI:voices --help\n');
      }
    } else {
      assert.equal(readFileSync(desktop, 'utf8'), 'original desktop');
      assert.equal(
        manifest.executable.replaceAll('\\', '/'),
        macos ? '../../MacOS/VoiceCheap Local' : '../../VoiceCheap Local.exe',
      );
    }
  });
}

test('reports broken, absolute and escaping symlinks in a bundle', (t) => {
  if (process.platform === 'win32') return t.skip('symlinks need privileges on Windows');
  const root = mkdtempSync(join(tmpdir(), 'vs-bundle-links-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bundle = join(root, 'bundle');
  mkdirSync(join(bundle, 'lib'), { recursive: true });
  writeFileSync(join(bundle, 'lib/real'), 'x');
  writeFileSync(join(root, 'outside'), 'x');
  symlinkSync('real', join(bundle, 'lib/good'));
  symlinkSync('lib', join(bundle, 'dir-link'));
  assert.deepEqual(bundleSymlinkProblems(bundle), []);
  symlinkSync('missing', join(bundle, 'lib/broken'));
  symlinkSync(join(bundle, 'lib/real'), join(bundle, 'lib/absolute'));
  symlinkSync('../../outside', join(bundle, 'lib/escape'));
  assert.deepEqual(bundleSymlinkProblems(bundle).sort(), [
    `${join('lib', 'absolute')} -> ${join(bundle, 'lib/real')} (absolute)`,
    `${join('lib', 'broken')} -> missing (broken)`,
    `${join('lib', 'escape')} -> ../../outside (outside the bundle)`,
  ]);
});

test('packaging hooks treat the Mac App Store platform as macOS', () => {
  assert.equal(packagePlatform({ electronPlatformName: 'mas' }), 'darwin');
  for (const platform of ['darwin', 'linux', 'win32']) {
    assert.equal(packagePlatform({ electronPlatformName: platform }), platform);
  }
  assert.equal(
    nativeTarget(packagePlatform({ electronPlatformName: 'mas' }), 'arm64'),
    'aarch64-apple-darwin',
  );
});

test('a Local command cannot inherit the upstream group container', (t) => {
  assert.equal(MAS_APP_GROUP, '');
  for (const [distribution, expected] of [
    ['mac-app-store', undefined],
    ['direct', undefined],
  ]) {
    const root = mkdtempSync(join(tmpdir(), 'vs-cli-group-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const appOutDir = join(root, 'out');
    const resources = join(appOutDir, 'VoiceCheap Local.app/Contents/Resources');
    const bundle = join(root, 'bundle');
    mkdirSync(resources, { recursive: true });
    mkdirSync(bundle, { recursive: true });
    writeFileSync(join(bundle, 'voicecheap'), '');
    const context = {
      appOutDir,
      electronPlatformName: 'mas',
      packager: {
        appInfo: { productFilename: 'VoiceCheap Local', version: '9.8.7' },
        config: { extraMetadata: { voicestudioDistribution: distribution } },
        getResourcesDir: () => resources,
      },
    };
    wirePackagedCli(context, bundle);
    const manifest = JSON.parse(readFileSync(join(resources, 'cli/desktop.json'), 'utf8'));
    assert.equal(manifest.appGroup, expected, distribution);
  }
});
