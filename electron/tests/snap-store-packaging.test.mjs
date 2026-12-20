import assert from 'node:assert/strict';
import test from 'node:test';

import config, { distributionPackaging } from '../electron-builder.config.mjs';
import metadata from '../../store/metadata.json' with { type: 'json' };

test('names direct downloads VoiceCheap-Local-<version>-<os>-<arch> without an Electron label', () => {
  assert.equal(config.artifactName, 'VoiceCheap-Local-${version}-${os}-${arch}.${ext}');
  assert.equal(config.linux.artifactName, 'VoiceCheap-Local-${version}-linux-x64.${ext}');
});

test('ships the direct Linux command without an updater', () => {
  const packaging = distributionPackaging('direct');
  assert.deepEqual(packaging.linuxTargets, ['AppImage', 'deb']);
  assert.equal(packaging.linuxExecutableName, 'voicecheap');
  assert.equal(packaging.snapcraft, undefined);
  assert.equal(packaging.publish, null);
  assert.equal(config.publish, null);
});

test('keeps the dormant Snap template confined with publishing disabled', () => {
  const packaging = distributionPackaging('snap-store');
  assert.deepEqual(packaging.linuxTargets, ['snap']);
  assert.equal(packaging.linuxExecutableName, 'voicecheap');
  assert.equal(packaging.snapcraft.base, 'core22');
  assert.equal(packaging.snapcraft.core22.confinement, 'strict');
  assert.equal(packaging.snapcraft.core22.grade, 'stable');
  assert.equal(packaging.snapcraft.core22.allowNativeWayland, true);
  assert.equal(packaging.snapcraft.core22.summary, metadata.listing.shortDescription);
  assert.equal(packaging.snapcraft.core22.description, metadata.listing.description);
  assert.equal(packaging.publish, null);

  const plugs = packaging.snapcraft.core22.plugs;
  assert(
    plugs.some(
      (plug) =>
        plug['browser-support']?.interface === 'browser-support' &&
        plug['browser-support']['allow-sandbox'] === false,
    ),
    'Strict Snap confinement replaces the privileged Chromium sandbox',
  );
  for (const plug of [
    'home',
    'network',
    'network-bind',
    'audio-playback',
    'audio-record',
    'opengl',
  ]) {
    assert(plugs.includes(plug), `Snap declares required ${plug} interface`);
  }
  assert(!plugs.includes('removable-media'), 'User-selected removable files use the portal');
});
