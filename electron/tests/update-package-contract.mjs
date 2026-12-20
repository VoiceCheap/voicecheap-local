// Direct builds have no updater manifest. Check the actual release files
// without executing them, and reject any leftover or embedded feed.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import config from '../electron-builder.config.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(readFileSync(join(root, '../package.json'), 'utf8')).version;
const formats = {
  win32: { os: 'win', files: ['exe'] },
  darwin: { os: 'mac', files: ['dmg', 'zip'] },
  linux: { os: 'linux', files: ['AppImage', 'deb'] },
};

async function checkFormat(path, extension, size) {
  const magic = {
    exe: 'MZ',
    zip: 'PK\u0003\u0004',
    dmg: 'koly',
    deb: '!<arch>\n',
    AppImage: '\x7fELF',
  }[extension];
  const file = await open(path, 'r');
  try {
    const start = extension === 'dmg' ? size - 512 : 0;
    assert.ok(start >= 0, 'Truncated disk image');
    const buffer = Buffer.alloc(magic.length);
    await file.read(buffer, 0, buffer.length, start);
    assert.equal(buffer.toString('latin1'), magic, 'Unexpected file format: ' + extension);
    if (extension === 'AppImage') {
      // The update record is in the ELF runtime, ahead of the SquashFS payload.
      const prefix = Buffer.alloc(Math.min(size, 1024 * 1024));
      await file.read(prefix, 0, prefix.length, 0);
      assert.equal(prefix.toString('latin1', 8, 11), 'AI\x02', 'Expected a type-2 AppImage');
      assert.doesNotMatch(prefix.toString('latin1'), /gh-releases-zsync\||zsync\|https?:/i);
    }
  } finally {
    await file.close();
  }
}

export async function verifyDirectPackage(releaseDir, platform, arch) {
  assert.ok(Object.hasOwn(formats, platform), 'Unsupported platform');
  assert.ok(['x64', 'arm64'].includes(arch), 'Unsupported architecture');
  assert.equal(config.publish, null);
  assert.equal(config.extraMetadata.voicestudioDistribution, 'direct');
  assert.equal(config.extraMetadata.version, version);
  const { os, files } = formats[platform];
  const entries = readdirSync(releaseDir);
  for (const name of entries) {
    assert.doesNotMatch(
      name,
      /^(?:app-update|latest|beta|electron-(?:stable|beta))(?:-.*)?\.ya?ml$|\.zsync$/i,
      'Direct builds must not ship an update feed',
    );
    if (/^(?:mac(?:-arm64|-x64)?|(?:linux|win)(?:-arm64|-x64)?-unpacked)$/.test(name)) {
      const resources = name.startsWith('mac')
        ? 'VoiceCheap Local.app/Contents/Resources'
        : 'resources';
      assert.ok(
        !existsSync(join(releaseDir, name, resources, 'app-update.yml')),
        'Embedded update feed',
      );
    }
  }
  const results = [];
  for (const ext of files) {
    const name = ['VoiceCheap-Local', version, os, arch].join('-') + '.' + ext;
    const path = resolve(releaseDir, name);
    assert.equal(dirname(path), resolve(releaseDir));
    const file = lstatSync(path);
    assert.ok(file.isFile() && file.size > 0, 'Expected a non-empty artifact: ' + name);
    await checkFormat(path, ext, file.size);
    const hash = createHash('sha512');
    let bytes = 0;
    for await (const chunk of createReadStream(path)) {
      hash.update(chunk);
      bytes += chunk.length;
    }
    assert.equal(bytes, file.size, 'Size changed while reading ' + name);
    const sha512 = hash.digest('hex');
    if (existsSync(path + '.sha512')) {
      const declared = readFileSync(path + '.sha512', 'utf8')
        .trim()
        .split(/\s+/)[0];
      assert.equal(declared.toLowerCase(), sha512, 'SHA-512 mismatch for ' + name);
    }
    results.push({ name, bytes, sha512 });
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const option = (name, fallback) => {
    const index = process.argv.indexOf('--' + name);
    return index < 0 ? fallback : process.argv[index + 1];
  };
  const arch = process.env.VOICESTUDIO_RUST_TARGET?.startsWith('aarch64')
    ? 'arm64'
    : process.env.VOICESTUDIO_RUST_TARGET?.startsWith('x86_64')
      ? 'x64'
      : process.arch;
  const files = await verifyDirectPackage(
    resolve(root, option('release', 'release')),
    option('platform', process.platform),
    option('arch', arch),
  );
  for (const file of files)
    console.log('PASS:', file.name, file.bytes, 'bytes, SHA-512', file.sha512);
}
