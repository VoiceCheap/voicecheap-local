// Verify the exact frozen binary inside the package, without starting inference.
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const release = resolve(root, 'electron/release');
const version = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version;
const candidates = {
  darwin: /^mac(?:-arm64|-x64)?$/,
  win32: /^win(?:-arm64|-x64)?-unpacked$/,
  linux: /^linux(?:-arm64|-x64)?-unpacked$/,
};
const bundles = readdirSync(release).filter((entry) => candidates[process.platform].test(entry));
assert.equal(bundles.length, 1, 'Expected one native desktop output');
const resources = process.platform === 'darwin' ? 'VoiceCheap Local.app/Contents/Resources' : 'resources';
const binary = resolve(release, bundles[0], resources, 'cli', process.platform === 'win32' ? 'voicecheap.exe' : 'voicecheap');
const call = (...args) => execFileSync(binary, args, { timeout: 30000, encoding: 'utf8' }).trim();
assert.equal(call('--version'), 'VoiceCheap Local ' + version);
assert.match(call('voiceover', '--help'), /--preset/);
assert.match(call('dub', 'run', '--help'), /ollama-local/);
assert.match(call('dub', 'run', '--help'), /--include-upgrade/);
console.log('Packaged voice, video and optional web offer commands verified.');
