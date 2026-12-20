import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertSupportedNode } from './node-version.mjs';
import { activeMacDevBundles, holdMacDevBundle, withMacDevCacheLock } from './mac-dev-cache.mjs';

// Check before importing configuration with syntax that older Node cannot parse.
const isEntryPoint =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isEntryPoint) {
  try {
    assertSupportedNode();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
const {
  APP_ID,
  PRODUCT_NAME,
  DEFAULT_WEB_PORT,
  DEFAULT_ELECTRON_DEV_PORT,
  DEFAULT_ELECTRON_PROXY_PORT,
} = await import('../../config/app-config.mjs');
const { clearDevPorts } = await import('../../scripts/clear-dev-ports.mjs');

const { devEnvironment } = await import('../../config/dev-environment.mjs');
const APP_NAME = PRODUCT_NAME + ' Dev';
const here = dirname(fileURLToPath(import.meta.url));
const electronRoot = resolve(here, '..');
const repoRoot = resolve(electronRoot, '..');
const require = createRequire(import.meta.url);
const defaultCacheRoot = join(
  electronRoot,
  'node_modules',
  '.cache',
  'voicecheap-local-electron-dev',
);

export function createMacDevBundlePlan({
  electronExecutable,
  electronVersion,
  appVersion,
  architecture = process.arch,
  cacheFingerprint = '',
  cacheRoot = defaultCacheRoot,
}) {
  const sourceBundle = resolve(dirname(electronExecutable), '../..');
  const cacheKey = [electronVersion, appVersion, architecture, cacheFingerprint]
    .filter(Boolean)
    .join('-');
  const destinationRoot = join(resolve(cacheRoot), cacheKey);
  const destinationBundle = join(destinationRoot, `${APP_NAME}.app`);

  return {
    sourceBundle,
    destinationRoot,
    destinationBundle,
    // Keep Electron's executable name so electron-vite continues to detect a
    // development launch. macOS takes the visible name from the app bundle.
    destinationExecutable: join(
      destinationBundle,
      'Contents',
      'MacOS',
      basename(electronExecutable),
    ),
    infoPlist: join(destinationBundle, 'Contents', 'Info.plist'),
    resourcesDirectory: join(destinationBundle, 'Contents', 'Resources'),
    manifest: join(destinationRoot, 'brand-manifest.json'),
  };
}

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.status !== 0) {
    const detail = result.stderr?.trim() || result.stdout?.trim() || `exit ${result.status}`;
    throw new Error(`${command} failed: ${detail}`);
  }
}

// macOS system tools by absolute path: with Homebrew coreutils ahead of /bin on
// PATH, GNU `cp` rejects the APFS clone flag `-c` and the launcher exits (#3813).
export const MAC_TOOLS = Object.freeze({
  cp: '/bin/cp',
  plutil: '/usr/bin/plutil',
  codesign: '/usr/bin/codesign',
});

function replacePlistValue(infoPlist, key, value, runCommand = run) {
  runCommand(MAC_TOOLS.plutil, ['-replace', key, '-string', value, infoPlist]);
}

export function prepareMacDevElectron({
  electronExecutable,
  electronVersion,
  appVersion,
  iconPath,
  cacheRoot = defaultCacheRoot,
  runCommand = run,
}) {
  const icon = statSync(iconPath);
  const cacheFingerprint = `${icon.size}-${String(icon.mtimeMs).replace('.', '_')}`;
  const plan = createMacDevBundlePlan({
    electronExecutable,
    electronVersion,
    appVersion,
    cacheFingerprint,
    cacheRoot,
  });
  const expectedManifest = JSON.stringify({
    productName: APP_NAME,
    appId: APP_ID + '.dev',
    electronVersion,
    appVersion,
    architecture: process.arch,
    iconSize: icon.size,
    iconModified: icon.mtimeMs,
  });

  const cacheIsValid = () =>
    existsSync(plan.destinationExecutable) &&
    existsSync(plan.manifest) &&
    readFileSync(plan.manifest, 'utf8') === expectedManifest;

  if (cacheIsValid()) {
    return plan.destinationExecutable;
  }

  mkdirSync(cacheRoot, { recursive: true });
  const stagingRoot = mkdtempSync(join(cacheRoot, '.staging-'));
  const stagingBundle = join(stagingRoot, `${APP_NAME}.app`);
  rmSync(stagingRoot, { recursive: true, force: true });
  mkdirSync(stagingRoot);

  try {
    // APFS clone-copy keeps this fast and avoids duplicating Electron's full
    // framework bundle. The copied bundle is then re-signed after branding.
    runCommand(MAC_TOOLS.cp, ['-cR', plan.sourceBundle, stagingBundle]);
    const infoPlist = join(stagingBundle, 'Contents', 'Info.plist');
    replacePlistValue(infoPlist, 'CFBundleDisplayName', APP_NAME, runCommand);
    replacePlistValue(infoPlist, 'CFBundleName', APP_NAME, runCommand);
    replacePlistValue(infoPlist, 'CFBundleIdentifier', APP_ID + '.dev', runCommand);
    replacePlistValue(infoPlist, 'CFBundleIconFile', `${APP_NAME}.icns`, runCommand);
    const bundleVersion = appVersion.split('-')[0];
    replacePlistValue(infoPlist, 'CFBundleShortVersionString', bundleVersion, runCommand);
    replacePlistValue(infoPlist, 'CFBundleVersion', bundleVersion, runCommand);
    copyFileSync(iconPath, join(stagingBundle, 'Contents', 'Resources', `${APP_NAME}.icns`));
    runCommand(MAC_TOOLS.codesign, ['--force', '--deep', '--sign', '-', stagingBundle]);
    writeFileSync(join(stagingRoot, 'brand-manifest.json'), expectedManifest);

    // Reaching here means the cache failed validation (e.g. its executable was
    // lost). The invalid remnant still occupies the target, so the rename below
    // would fail with ENOTEMPTY on every run; clear it first. A concurrent
    // launcher may have just published a valid bundle, which we keep instead.
    if (cacheIsValid()) return plan.destinationExecutable;
    rmSync(plan.destinationRoot, { recursive: true, force: true });

    try {
      renameSync(stagingRoot, plan.destinationRoot);
    } catch (error) {
      if (
        !(
          error instanceof Error &&
          'code' in error &&
          (error.code === 'EEXIST' || error.code === 'ENOTEMPTY')
        )
      ) {
        throw error;
      }
      if (!cacheIsValid()) {
        throw new Error('Concurrent macOS development bundle creation produced an invalid cache');
      }
    }
  } finally {
    rmSync(stagingRoot, { recursive: true, force: true });
  }

  return plan.destinationExecutable;
}

/** Reserve a bundle before returning it, including the gap before Vite spawns. */
export function prepareMacDevSession(options) {
  const cacheRoot = options.cacheRoot ?? defaultCacheRoot;
  return withMacDevCacheLock(
    cacheRoot,
    (directory) => {
      const executable = prepareMacDevElectron(options);
      const bundleRoot = resolve(dirname(executable), '../../..');
      const lease = holdMacDevBundle(directory, bundleRoot);
      try {
        pruneOldBundles(cacheRoot, bundleRoot, { leaseDirectory: directory });
        return { executable, ...lease };
      } catch (error) {
        lease.release();
        throw error;
      }
    },
    options.leaseDirectory ?? resolve(cacheRoot, '..', '.voicecheap-local-dev-locks'),
  );
}

/**
 * Production callers hold the coordination lock throughout preparation,
 * reservation and pruning. Active leases protect both running and not-yet-
 * spawned dev servers; old launchers/orphan Electron apps are checked too.
 */
export function pruneOldBundles(cacheRoot, keep, { leaseDirectory } = {}) {
  let entries, root, selected, protectedRoots;
  try {
    root = realpathSync(cacheRoot);
    selected = realpathSync(keep);
    protectedRoots = activeMacDevBundles(
      leaseDirectory ?? resolve(root, '..', '.voicecheap-local-dev-locks'),
    );
    if (!protectedRoots) return;
    if (process.platform === 'darwin') {
      const result = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' });
      if (result.status !== 0) return; // Unknown usage is not safe to delete.
      for (const line of result.stdout.split(/\r?\n/)) {
        const command = /^\s*\d+\s+(.*)$/.exec(line)?.[1];
        const marker = '/' + APP_NAME + '.app/Contents/MacOS/';
        if (!command?.includes(marker)) continue;
        const end = command.indexOf(' ', command.indexOf(marker) + marker.length);
        const executable = end < 0 ? command : command.slice(0, end);
        // Resolve symlinked node_modules paths used by another worktree.
        try {
          if (realpathSync(executable).startsWith(root + '/')) return;
        } catch {
          /* It may be a different checkout or an already-exited app. */
        }
      }
    }
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const path = join(root, entry.name);
    if (path === selected || protectedRoots.has(path)) continue;
    try {
      rmSync(path, { recursive: true, force: true });
    } catch {
      /* A stale cache is optional cleanup, never a launch prerequisite. */
    }
  }
}

// The backend may be owned by the installed app. Check only the ports this
// dev process needs. The renderer also uses Vite's strictPort for bind races.
export function devInstancePorts(env = process.env) {
  const proxy = env.VOICECHEAP_LOCAL_ELECTRON_PROXY_PORT?.trim();
  const renderer = Number(env.VOICECHEAP_LOCAL_UI_PORT?.trim() || DEFAULT_ELECTRON_DEV_PORT);
  if (proxy === '0') return [renderer];
  return [Number(proxy || DEFAULT_ELECTRON_PROXY_PORT), renderer];
}

export async function checkDevPorts(args, env = process.env, check = clearDevPorts) {
  if (args[0] === 'web') {
    await check([Number(env.VOICECHEAP_LOCAL_UI_PORT?.trim() || DEFAULT_WEB_PORT)]);
    return;
  }
  const ports = devInstancePorts(env);
  // A built preview has no Vite renderer, only the private Electron proxy.
  if (args[0] === 'preview') ports.pop();
  if (ports.length) await check(ports);
}

export function electronViteArgs(args) {
  if (args[0] === 'preview') return ['preview', ...args.slice(1)];
  return ['dev', '--watch', ...args];
}

export function launchElectronVite(
  args = process.argv.slice(2),
  spawnProcess = spawn,
  resolveElectronExecutable = () => require('electron'),
) {
  const env = devEnvironment(process.env);
  if (args[0] === 'web') {
    // The web server must see the same sanitized port selection as dev:api.
    const vitePackage = require.resolve('vite/package.json');
    const { bin } = JSON.parse(readFileSync(vitePackage, 'utf8'));
    const vite = resolve(dirname(vitePackage), bin.vite);
    return launchServer(
      spawnProcess,
      [vite, '--config', 'vite.web.config.ts', ...args.slice(1)],
      env,
    );
  }
  const electronVitePackage = require.resolve('electron-vite/package.json');
  const { bin } = JSON.parse(readFileSync(electronVitePackage, 'utf8'));
  const electronViteBin = resolve(dirname(electronVitePackage), bin['electron-vite']);
  // Electron 42+ downloads lazily through its public entry point. electron-vite
  // reads path.txt directly, so resolve the binary before it starts on every OS.
  if (
    /(?:voicestudio(?:-electron-dev|\.app|\.exe)?|omnivoice)[\\/]|voicestudio\.exe$/i.test(
      env.ELECTRON_EXEC_PATH ?? '',
    )
  )
    delete env.ELECTRON_EXEC_PATH;
  env.ELECTRON_EXEC_PATH ||= resolveElectronExecutable();

  let bundleSession;
  if (process.platform === 'darwin') {
    const electronPackage = require.resolve('electron/package.json');
    const { version: electronVersion } = JSON.parse(readFileSync(electronPackage, 'utf8'));
    const { version: appVersion } = JSON.parse(
      readFileSync(join(repoRoot, 'package.json'), 'utf8'),
    );
    bundleSession = prepareMacDevSession({
      electronExecutable: env.ELECTRON_EXEC_PATH,
      electronVersion,
      appVersion,
      iconPath: join(electronRoot, 'build', 'icons', 'icon.icns'),
    });
    env.ELECTRON_EXEC_PATH = bundleSession.executable;
  }

  return launchServer(
    spawnProcess,
    [electronViteBin, ...electronViteArgs(args)],
    env,
    bundleSession,
  );
}

function launchServer(spawnProcess, args, env, bundleSession) {
  let child;
  try {
    child = spawnProcess(process.execPath, args, {
      cwd: electronRoot,
      env,
      // Vite holds this kernel lease across Electron main-process restarts,
      // even if this wrapper is killed before its normal shutdown handler.
      stdio: bundleSession ? ['inherit', 'inherit', 'inherit', bundleSession.fd] : 'inherit',
    });
  } catch (error) {
    bundleSession?.release();
    throw error;
  }
  // Stopping this launcher must stop its dev server too; otherwise the server
  // outlives it and keeps the port.
  const forwarded = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  const forward = (signal) => child.kill(signal);
  for (const signal of forwarded) process.on(signal, forward);
  const release = () => {
    bundleSession?.release();
    for (const name of forwarded) process.off(name, forward);
  };
  child.on('error', (error) => {
    release();
    console.error(`Could not start the development server: ${error.message}`);
    process.exitCode = 1;
  });
  child.on('exit', (code, signal) => {
    release();
    if (signal) process.kill(process.pid, signal);
    else process.exitCode = code ?? 1;
  });
}

if (isEntryPoint) {
  try {
    await checkDevPorts(process.argv.slice(2));
  } catch (error) {
    console.error(`Cannot start VoiceCheap Local: ${error.message}`);
    process.exit(1);
  }
  launchElectronVite();
}
