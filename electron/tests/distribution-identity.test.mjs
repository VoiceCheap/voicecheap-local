import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { MAS_APP_GROUP } from '../../config/mac-app-store.mjs';
import config, { macAppStoreShortVersion } from '../electron-builder.config.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

test('direct packages use the Local desktop identity and the root version', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)));
  assert.equal(pkg.name, 'voicecheap-local');
  assert.equal(config.appId, 'ai.voicecheap.local');
  assert.equal(config.productName, 'VoiceCheap Local');
  assert.equal(config.extraMetadata.version, pkg.version);
  assert.equal(config.extraMetadata.desktopName, 'ai.voicecheap.local.desktop');
  assert.equal(config.extraMetadata.voicestudioDistribution, 'direct');
  assert.equal(config.publish, null);
  assert.equal(config.protocols, undefined);
  assert.equal(config.snapcraft, undefined);
  assert.deepEqual(config.mac.target, ['dmg', 'zip']);
  assert.deepEqual(config.win.target, ['nsis']);
});

for (const [distribution, target] of [
  ['microsoft-store', 'x86_64-pc-windows-msvc'],
  ['snap-store', 'x86_64-unknown-linux-gnu'],
  ['mac-app-store', 'aarch64-apple-darwin'],
  ['mac-app-store', 'x86_64-apple-darwin'],
]) {
  test('refuses upstream store metadata for ' + distribution + ' on ' + target, () => {
    const child = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', "import './electron/electron-builder.config.mjs'"],
      {
        cwd: root,
        env: {
          ...process.env,
          VOICESTUDIO_DISTRIBUTION: distribution,
          VOICESTUDIO_RUST_TARGET: target,
        },
        encoding: 'utf8',
      },
    );
    assert.equal(child.status, 1);
    assert.match(child.stderr, /Configure VoiceCheap Local store identities/);
  });
}

test('direct builds cannot claim upstream entitlements, app groups or Apple team IDs', () => {
  assert.equal(MAS_APP_GROUP, '');
  assert.equal(config.mac.extendInfo.ElectronTeamID, undefined);
  for (const file of [config.mac.entitlements, config.mac.entitlementsInherit]) {
    const plist = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.doesNotMatch(plist, /voicestudio|com\.apple\.security\.application-groups/i);
  }
  assert.equal(config.extraMetadata.author, undefined);
});

test('marketing version parsing handles the Local beta and refuses unsupported suffixes', () => {
  assert.equal(macAppStoreShortVersion('0.1.0'), '0.1.0');
  assert.equal(macAppStoreShortVersion('0.1.0-beta.1'), '0.1.0');
  assert.equal(macAppStoreShortVersion('0.1.0-beta.12'), '0.1.0');
  assert.throws(() => macAppStoreShortVersion('0.1.0-rc.1'));
});

for (const target of ['aarch64-apple-darwin', 'x86_64-apple-darwin']) {
  test('direct macOS resources exclude store-only runtime trees on ' + target, () => {
    const child = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import config from './electron/electron-builder.config.mjs'; console.log(JSON.stringify(config.extraResources.map(item => item.to)))",
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          VOICESTUDIO_DISTRIBUTION: 'direct',
          VOICESTUDIO_RUST_TARGET: target,
        },
        encoding: 'utf8',
      },
    );
    assert.equal(child.status, 0, child.stderr);
    const resources = JSON.parse(child.stdout);
    assert.ok(resources.includes('backend') && resources.includes('config/app.json'));
    assert.ok(!resources.includes('python-runtime') && !resources.includes('media-tools'));
  });
}
