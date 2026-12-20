import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { verifyDirectPackage } from './update-package-contract.mjs';

const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url))).version;
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'local-packages-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('direct package scripts never publish or patch upstream AppImage update information', () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
  for (const command of [scripts.dist, scripts['dist:dir']]) {
    assert.match(command, /electron-builder [^&]*--publish never/);
    assert.doesNotMatch(command, /embed-appimage-update/);
    assert.match(command, /node tests\/packaging-contract\.mjs/);
  }
  assert.match(scripts.dist, /node tests\/update-package-contract\.mjs/);
});

for (const [platform, os, arch, files] of [
  ['darwin', 'mac', 'arm64', { zip: 'PK\x03\x04', dmg: 'koly'.padEnd(512, '\0') }],
  ['win32', 'win', 'x64', { exe: 'MZ' }],
  ['linux', 'linux', 'x64', { AppImage: '\x7fELF....AI\x02', deb: '!<arch>\n' }],
]) {
  test(
    platform + ' checks versioned artifacts, sizes, digests and rejects release feeds',
    async (t) => {
      const root = fixture(t);
      const prefix = join(root, 'VoiceCheap-Local-' + version + '-' + os + '-' + arch + '.');
      const verify = () => verifyDirectPackage(root, platform, arch);
      await assert.rejects(verify, { code: 'ENOENT' });
      for (const [ext, content] of Object.entries(files)) writeFileSync(prefix + ext, content);
      const results = await verify();
      assert.equal(results.length, Object.keys(files).length);
      for (const { name, bytes, sha512 } of results) {
        const data = readFileSync(join(root, name));
        assert.equal(bytes, data.length);
        assert.equal(sha512, createHash('sha512').update(data).digest('hex'));
      }
      const file = join(root, results[0].name);
      writeFileSync(file + '.sha512', '0'.repeat(128));
      await assert.rejects(verify, /SHA-512 mismatch/);
      writeFileSync(file + '.sha512', results[0].sha512);
      await verify();
      writeFileSync(file, 'invalid');
      await assert.rejects(verify, /Unexpected file format|Truncated/);
      writeFileSync(join(root, 'electron-beta-' + platform + '.yml'), 'version: stale');
      await assert.rejects(verify, /must not ship an update feed/);
    },
  );
}

test('no baked-in provider, AppImage update URL or zsync sidecar', async (t) => {
  const root = fixture(t);
  const image = join(root, 'VoiceCheap-Local-' + version + '-linux-x64.AppImage');
  const verify = () => verifyDirectPackage(root, 'linux', 'x64');
  writeFileSync(image, '\x7fELF....AI\x02gh-releases-zsync|upstream|repo');
  await assert.rejects(verify, /gh-releases-zsync/);
  const resources = join(root, 'linux-unpacked/resources');
  mkdirSync(resources, { recursive: true });
  writeFileSync(join(resources, 'app-update.yml'), 'provider: generic');
  await assert.rejects(verify, /Embedded update feed/);
  // Isolate this assertion from directory iteration order on Windows.
  rmSync(join(resources, 'app-update.yml'));
  writeFileSync(image + '.zsync', 'stale');
  await assert.rejects(verify, /must not ship an update feed/);
});

test('the Windows command path is opt-in and respects the host execution policy', () => {
  const script = readFileSync(new URL('../packaging/cli-installer.nsh', import.meta.url), 'utf8');
  assert.match(script, /MB_YESNO.*MB_DEFBUTTON2.*PATH.*\/SD IDNO/);
  assert.doesNotMatch(script, /-ExecutionPolicy|Set-ExecutionPolicy/i);
  assert.equal(script.match(/-NonInteractive -File/g)?.length, 2);
  assert.match(script, /voicecheap\.exe directly/);
});
