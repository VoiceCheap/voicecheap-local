import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import config from '../electron-builder.config.mjs';

// Read the templates selected by the installed builder. Never execute maintainer
// scripts: they change system links, AppArmor and file permissions.
const require = createRequire(import.meta.url);
const builder = createRequire(require.resolve('electron-builder/package.json'));
const templates = join(dirname(builder.resolve('app-builder-lib/package.json')), 'templates/linux');
const values = {
  executable: config.linux.executableName,
  sanitizedProductName: config.productName,
  productFilename: config.productName,
};
function render(source) {
  return source.replace(/\$\{([a-zA-Z]+)}/g, (_, key) => {
    assert.ok(Object.hasOwn(values, key), 'unexpected template macro ' + key);
    return values[key];
  });
}
const install = render(readFileSync(join(templates, 'after-install.tpl'), 'utf8'));
const remove = render(readFileSync(join(templates, 'after-remove.tpl'), 'utf8'));
const target = '/opt/VoiceCheap Local/voicecheap';

test('Debian uses the stock maintainer scripts and a project maintainer', () => {
  assert.equal(config.deb.afterInstall, undefined);
  assert.equal(config.deb.afterRemove, undefined);
  assert.equal(config.deb.maintainer, 'VoiceCheap Local contributors');
  assert.ok(config.linux.target.includes('deb'));
  assert.equal(config.linux.executableName, 'voicecheap');
});

test('Debian installs and removes only its own command alternative, including the fallback', () => {
  assert.ok(
    install.includes(
      "update-alternatives --install '/usr/bin/voicecheap' 'voicecheap' '" + target + "' 100",
    ),
  );
  assert.ok(install.includes("ln -sf '" + target + "' '/usr/bin/voicecheap'"));
  assert.ok(remove.includes("update-alternatives --remove 'voicecheap' '" + target + "'"));
  assert.ok(remove.includes("rm -f '/usr/bin/voicecheap'"));
  for (const script of [install, remove]) {
    const mutations = script
      .split('\n')
      .filter((line) => /\b(update-alternatives|ln|rm)\b/.test(line))
      .join('\n');
    const commands = [...mutations.matchAll(/'\/usr\/bin\/([^']+)'/g)].map((match) => match[1]);
    assert.deepEqual([...new Set(commands)], ['voicecheap']);
    assert.doesNotMatch(script, /voicestudio|omnivoice|yupcha/i);
  }
});

test('the private desktop is the only AppArmor executable and keeps the packaged path quoted', () => {
  const profile = render(
    readFileSync(new URL('../' + config.deb.appArmorProfile, import.meta.url), 'utf8'),
  );
  assert.ok(profile.includes('profile "voicecheap" "' + target + '-desktop"'));
  assert.match(profile, /userns,/);
  assert.doesNotMatch(profile, /voicestudio/i);
  assert.match(install, /APPARMOR_PROFILE_TARGET='\/etc\/apparmor\.d\/voicecheap'/);
  assert.match(remove, /APPARMOR_PROFILE_DEST='\/etc\/apparmor\.d\/voicecheap'/);
});

test('reinstalls and removals never name legacy commands or their dangling alternatives', () => {
  for (const path of [
    '/usr/bin/voicestudio',
    '/usr/bin/voicestudio-electron',
    '/etc/alternatives/voicestudio',
  ]) {
    assert.ok(!install.includes(path));
    assert.ok(!remove.includes(path));
  }
  assert.ok(install.includes("readlink '/usr/bin/voicecheap'"));
  assert.ok(install.includes("'/etc/alternatives/voicecheap'"));
});
