// @vitest-environment node
import {
  existsSync,
  linkSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import {
  addTerminalCommandToPath,
  linkTerminalCommand,
  terminalCommandStatus,
} from './terminal-command';
import { removeTempDir } from './test-support/remove-temp-dir';

const inodes = vi.hoisted(() => new Map<string, bigint>());
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return {
    ...fs,
    statSync: (...args: Parameters<typeof fs.statSync>) => {
      const info = fs.statSync(...args);
      const inode = inodes.get(String(args[0]));
      if (info && inode !== undefined) {
        Object.assign(info, { ino: typeof info.ino === 'bigint' ? inode : Number(inode) });
      }
      return info;
    },
  };
});

const roots: string[] = [];
afterEach(() => {
  inodes.clear();
  for (const root of roots.splice(0)) removeTempDir(root);
});
function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'vs-path-'));
  roots.push(home);
  const resources = join(home, 'VoiceCheap Local.app/Contents/Resources');
  mkdirSync(join(resources, 'cli'), { recursive: true });
  writeFileSync(join(resources, 'cli/voicecheap'), 'fixture');
  return { home, resources, path: '/usr/bin', platform: 'darwin' as const };
}

// The terminal command is a macOS/Linux feature (Windows installers own PATH,
// and `terminalCommandStatus` reports Windows unsupported). These cases check
// POSIX symlink text and `:`-separated PATH on the real filesystem, so they
// run on POSIX hosts only.
const posixTest = test.skipIf(process.platform === 'win32');

test('startup links the bundled CLI without touching shell profiles', () => {
  const f = fixture();
  writeFileSync(join(f.home, '.zshrc'), '# existing preferences\n');
  expect(linkTerminalCommand(f)).toBe('linked');
  expect(readlinkSync(join(f.home, '.local/bin/voicecheap'))).toBe(
    join(f.resources, 'cli/voicecheap'),
  );
  expect(readFileSync(join(f.home, '.zshrc'), 'utf8')).toBe('# existing preferences\n');
  expect(existsSync(join(f.home, '.profile'))).toBe(false);
  expect(terminalCommandStatus(f)).toMatchObject({ supported: true, linked: true, onPath: false });
});

test('adding to PATH is explicit, idempotent and keeps profile content', () => {
  const f = fixture();
  writeFileSync(join(f.home, '.zshrc'), '# existing preferences\n');
  expect(addTerminalCommandToPath(f)).toMatchObject({ linked: true, onPath: true });
  addTerminalCommandToPath(f);
  const zsh = readFileSync(join(f.home, '.zshrc'), 'utf8');
  expect(zsh).toContain('# existing preferences\n');
  expect(zsh.match(/# VoiceCheap Local terminal command/g)).toHaveLength(1);
  expect(readFileSync(join(f.home, '.profile'), 'utf8')).toContain('.local/bin');
  // Shells the user does not have get no new configuration files.
  expect(existsSync(join(f.home, '.bashrc'))).toBe(false);
  expect(existsSync(join(f.home, '.config/fish'))).toBe(false);
});

test('macOS gets a zsh profile even when the user has none', () => {
  const f = fixture();
  addTerminalCommandToPath(f);
  expect(readFileSync(join(f.home, '.zshrc'), 'utf8')).toContain('.local/bin');
  const linux = fixture();
  const appImage = join(linux.home, 'VoiceCheap Local.AppImage');
  writeFileSync(appImage, 'fixture');
  mkdirSync(join(linux.home, '.config/fish'), { recursive: true });
  addTerminalCommandToPath({ ...linux, platform: 'linux', appImage });
  expect(existsSync(join(linux.home, '.zshrc'))).toBe(false);
  expect(readFileSync(join(linux.home, '.config/fish/conf.d/voicecheap.fish'), 'utf8')).toContain(
    'fish_add_path',
  );
});

posixTest('preserves custom wrappers and commands belonging to uv or another installation', () => {
  const f = fixture();
  mkdirSync(join(f.home, '.local/bin'), { recursive: true });
  const command = join(f.home, '.local/bin/voicecheap');
  writeFileSync(command, 'existing wrapper');
  expect(linkTerminalCommand(f)).toBe('existing');
  expect(addTerminalCommandToPath(f).linked).toBe(false);
  expect(readFileSync(command, 'utf8')).toBe('existing wrapper');
  expect(existsSync(join(f.home, '.profile'))).toBe(false);
  rmSync(command);
  symlinkSync('/missing/other-installation', command);
  expect(linkTerminalCommand(f)).toBe('existing');
  expect(readlinkSync(command)).toBe('/missing/other-installation');
});

test('repairs its own link after the AppImage moved, never a live one', () => {
  const f = fixture();
  const appImage = join(f.home, 'Apps/VoiceCheap-Local-0.5.9-linux-x64.AppImage');
  mkdirSync(join(f.home, 'Apps'));
  writeFileSync(appImage, 'fixture');
  mkdirSync(join(f.home, '.local/bin'), { recursive: true });
  const command = join(f.home, '.local/bin/voicecheap');
  symlinkSync(join(f.home, 'Downloads/VoiceCheap-Local-0.5.8-linux-x64.AppImage'), command);
  expect(linkTerminalCommand({ ...f, platform: 'linux', appImage })).toBe('linked');
  expect(readlinkSync(command)).toBe(appImage);
  const other = join(f.home, 'Other/VoiceCheap Local.AppImage');
  mkdirSync(join(f.home, 'Other'));
  writeFileSync(other, 'fixture');
  expect(linkTerminalCommand({ ...f, platform: 'linux', appImage: other })).toBe('existing');
  expect(readlinkSync(command)).toBe(appImage);
});

test('AppImage links the persistent image, rather than its temporary mount', () => {
  const f = fixture();
  const appImage = join(f.home, 'VoiceCheap Local.AppImage');
  writeFileSync(appImage, 'fixture');
  expect(linkTerminalCommand({ ...f, platform: 'linux', appImage })).toBe('linked');
  expect(readlinkSync(join(f.home, '.local/bin/voicecheap'))).toBe(appImage);
  expect(linkTerminalCommand({ ...f, platform: 'linux', snap: '/snap/voicecheap/current' })).toBe(
    'unavailable',
  );
  expect(linkTerminalCommand({ ...f, platform: 'win32' })).toBe('unavailable');
  expect(linkTerminalCommand({ ...f, platform: 'linux' })).toBe('unavailable');
  expect(terminalCommandStatus({ ...f, platform: 'win32' }).supported).toBe(false);
});

test('the Mac App Store sandbox neither links nor edits profiles', () => {
  // Users run the bundled command by path (store/mac-app-store.md).
  const f = fixture();
  const options = { ...f, sandboxed: true };
  expect(linkTerminalCommand(options)).toBe('unavailable');
  expect(terminalCommandStatus(options).supported).toBe(false);
  expect(existsSync(join(f.home, '.local/bin/voicecheap'))).toBe(false);
});

posixTest('a live relative link is kept, whatever the working directory', () => {
  const f = fixture();
  const appImage = join(f.home, 'Apps/VoiceCheap Local-new.AppImage');
  mkdirSync(join(f.home, 'Apps'));
  writeFileSync(appImage, 'fixture');
  writeFileSync(join(f.home, 'Apps/VoiceCheap Local-mine.AppImage'), 'user-managed');
  mkdirSync(join(f.home, '.local/bin'), { recursive: true });
  const command = join(f.home, '.local/bin/voicecheap');
  symlinkSync('../../Apps/VoiceCheap Local-mine.AppImage', command);
  expect(linkTerminalCommand({ ...f, platform: 'linux', appImage })).toBe('existing');
  expect(readlinkSync(command)).toBe('../../Apps/VoiceCheap Local-mine.AppImage');
});

test('a .bash_login that Bash reads gets the PATH entry; absent login files stay absent', () => {
  const f = fixture();
  const appImage = join(f.home, 'VoiceCheap Local.AppImage');
  writeFileSync(appImage, 'fixture');
  writeFileSync(join(f.home, '.bash_login'), '# login settings\n');
  addTerminalCommandToPath({ ...f, platform: 'linux', appImage });
  expect(readFileSync(join(f.home, '.bash_login'), 'utf8')).toContain('.local/bin');
  expect(existsSync(join(f.home, '.bash_profile'))).toBe(false);
});

test('bash login shells that read .bash_profile get the PATH entry there', () => {
  const f = fixture();
  const appImage = join(f.home, 'VoiceCheap Local.AppImage');
  writeFileSync(appImage, 'fixture');
  writeFileSync(join(f.home, '.bash_profile'), '# login settings\n');
  addTerminalCommandToPath({ ...f, platform: 'linux', appImage });
  const profile = readFileSync(join(f.home, '.bash_profile'), 'utf8');
  expect(profile).toContain('# login settings\n');
  expect(profile).toContain('.local/bin');
});

posixTest('launch links only voicecheap without touching upstream commands or profiles', () => {
  const f = fixture();
  const upstream = join(f.home, '.local/bin/voicestudio');
  mkdirSync(join(f.home, '.local/bin'), { recursive: true });
  writeFileSync(upstream, 'user launcher');
  for (let launch = 0; launch < 2; launch++) {
    expect(linkTerminalCommand(f)).toBe('linked');
    expect(terminalCommandStatus(f)).toMatchObject({ linked: true, onPath: false });
    expect(readFileSync(upstream, 'utf8')).toBe('user launcher');
    for (const file of ['.zshrc', '.profile', '.bashrc', '.config/fish'])
      expect(existsSync(join(f.home, file))).toBe(false);
  }
});

posixTest('a dangling upstream AppImage shortcut is never taken over', () => {
  const f = fixture();
  const command = join(f.home, '.local/bin/voicecheap');
  mkdirSync(dirname(command), { recursive: true });
  symlinkSync('/missing/VoiceStudio.AppImage', command);
  expect(linkTerminalCommand(f)).toBe('existing');
  expect(readlinkSync(command)).toBe('/missing/VoiceStudio.AppImage');
});

posixTest('first launch leaves profiles alone when new shells already find the command', () => {
  const f = { ...fixture(), path: '' };
  f.path = `/usr/bin:${join(f.home, '.local/bin')}`;
  linkTerminalCommand(f);
  expect(terminalCommandStatus(f)).toMatchObject({ linked: true, onPath: true });
  expect(existsSync(join(f.home, '.zshrc'))).toBe(false);
  expect(existsSync(join(f.home, '.profile'))).toBe(false);
});

test('launch never adds back lines the user removed', () => {
  const f = fixture();
  addTerminalCommandToPath(f);
  writeFileSync(join(f.home, '.zshrc'), '# my own setup\n');
  rmSync(join(f.home, '.profile'));
  linkTerminalCommand(f);
  expect(terminalCommandStatus(f).onPath).toBe(false);
  expect(readFileSync(join(f.home, '.zshrc'), 'utf8')).toBe('# my own setup\n');
  expect(existsSync(join(f.home, '.profile'))).toBe(false);
});

test('setup never edits profiles for a command owned by another installation', () => {
  const f = fixture();
  mkdirSync(join(f.home, '.local/bin'), { recursive: true });
  writeFileSync(join(f.home, '.local/bin/voicecheap'), 'uv tool');
  linkTerminalCommand(f);
  expect(terminalCommandStatus(f)).toMatchObject({ linked: false });
  expect(existsSync(join(f.home, '.zshrc'))).toBe(false);
});

test.each([
  [2n ** 53n, 2n ** 53n + 1n],
  [0n, 0n],
])(
  'unrelated commands with rounded or unavailable file IDs remain untouched (%s, %s)',
  (own, other) => {
    const f = fixture();
    const command = join(f.home, '.local/bin/voicecheap');
    mkdirSync(join(f.home, '.local/bin'), { recursive: true });
    writeFileSync(command, 'other installation');
    inodes.set(command, other);
    inodes.set(join(f.resources, 'cli/voicecheap'), own);

    expect(linkTerminalCommand(f)).toBe('existing');
    expect(terminalCommandStatus(f).linked).toBe(false);
    expect(readFileSync(command, 'utf8')).toBe('other installation');
  },
);

test('a partial PATH change is only repaired on explicit request', () => {
  const f = fixture();
  // The explicit PATH action wrote .profile, then failed before .zshrc.
  addTerminalCommandToPath(f);
  rmSync(join(f.home, '.zshrc'));
  expect(terminalCommandStatus(f).onPath).toBe(false); // Settings offers the repair
  linkTerminalCommand(f);
  expect(terminalCommandStatus(f).onPath).toBe(false);
  expect(addTerminalCommandToPath(f)).toMatchObject({ onPath: true });
  expect(readFileSync(join(f.home, '.zshrc'), 'utf8')).toContain('.local/bin');
  expect(readFileSync(join(f.home, '.profile'), 'utf8').match(/# VoiceCheap Local/g)).toHaveLength(
    1,
  );
});

test('a marker without its PATH lines, or an empty fish file, is repaired, not trusted', () => {
  const f = { ...fixture(), platform: 'linux' as const };
  const appImage = join(f.home, 'VoiceCheap Local.AppImage');
  writeFileSync(appImage, 'fixture');
  const linux = { ...f, appImage };
  // An interrupted write left only the marker; fish's conf.d file is empty.
  writeFileSync(join(f.home, '.profile'), '# mine\n# VoiceCheap Local terminal command\n');
  mkdirSync(join(f.home, '.config/fish/conf.d'), { recursive: true });
  writeFileSync(join(f.home, '.config/fish/conf.d/voicecheap.fish'), '');
  linkTerminalCommand(linux);
  expect(terminalCommandStatus(linux).onPath).toBe(false);
  expect(addTerminalCommandToPath(linux).onPath).toBe(true);
  expect(readFileSync(join(f.home, '.profile'), 'utf8')).toContain(
    'export PATH="$HOME/.local/bin:$PATH"',
  );
  expect(readFileSync(join(f.home, '.profile'), 'utf8')).toContain('# mine\n');
  expect(readFileSync(join(f.home, '.config/fish/conf.d/voicecheap.fish'), 'utf8')).toContain(
    'fish_add_path',
  );
});

test('a Linux zsh user without .zshrc gets one; other Linux shells do not', () => {
  const f = fixture();
  const appImage = join(f.home, 'VoiceCheap Local.AppImage');
  writeFileSync(appImage, 'fixture');
  addTerminalCommandToPath({ ...f, platform: 'linux', appImage, shell: '/bin/bash' });
  expect(existsSync(join(f.home, '.zshrc'))).toBe(false);
  addTerminalCommandToPath({ ...f, platform: 'linux', appImage, shell: '/usr/bin/zsh' });
  expect(readFileSync(join(f.home, '.zshrc'), 'utf8')).toContain('.local/bin');
});

test('an AppImage that already is the command (case-insensitive disk) counts as linked', () => {
  const f = fixture();
  // The shell installer's ~/.local/bin/VoiceCheap Local; a hard link stands in for
  // the case-insensitive name match so the test runs on every filesystem.
  const appImage = join(f.home, 'VoiceCheap Local-app.AppImage');
  writeFileSync(appImage, 'fixture AppImage');
  mkdirSync(join(f.home, '.local/bin'), { recursive: true });
  linkSync(appImage, join(f.home, '.local/bin/voicecheap'));
  const linux = { ...f, platform: 'linux' as const, appImage };
  expect(linkTerminalCommand(linux)).toBe('linked');
  expect(readFileSync(join(f.home, '.local/bin/voicecheap'), 'utf8')).toBe('fixture AppImage');
  expect(addTerminalCommandToPath(linux)).toMatchObject({ linked: true, onPath: true });
});
