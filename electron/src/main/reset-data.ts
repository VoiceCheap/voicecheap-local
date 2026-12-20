import { protectedStorage } from './local-storage';
import { lstat, readdir, realpath, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';

export const FRONTEND_RESET_SCOPES = ['ui_prefs', 'history'] as const;
export const DISK_RESET_SCOPES = [
  'settings',
  'content',
  'engines',
  'tools',
  'models',
  'caches',
  'logs',
] as const;
export type DiskResetScope = (typeof DISK_RESET_SCOPES)[number];

export interface ResetRoots {
  data: string;
  models: string;
  logs: string | null;
  temp: string;
}

export interface ResetScope {
  key: string;
  paths: string[];
  size_bytes: number;
  exists: boolean;
  shared: boolean;
  needs_restart: boolean;
}

export interface ResetReport {
  removed: string[];
  failed: string[];
  refused: string[];
  freed_bytes: number;
  restarted: boolean;
}

async function stat(path: string) {
  try {
    return await lstat(path);
  } catch {
    return null;
  }
}

export async function directorySize(path: string, exclude: string | null = null): Promise<number> {
  let physical: string;
  try {
    physical = await realpath(path);
  } catch {
    return 0;
  }
  return directorySizePhysical(physical, exclude);
}

async function directorySizePhysical(path: string, exclude: string | null): Promise<number> {
  if (exclude && within(path, exclude)) return 0;
  const info = await stat(path);
  if (!info || info.isSymbolicLink()) return 0;
  if (info.isFile()) return info.size;
  if (!info.isDirectory()) return 0;
  let children;
  try {
    children = await readdir(path, { withFileTypes: true });
  } catch {
    return 0;
  }
  const sizes = await Promise.all(
    children.map((entry) =>
      entry.isSymbolicLink() ? 0 : directorySizePhysical(join(path, entry.name), exclude),
    ),
  );
  return sizes.reduce((sum, size) => sum + size, 0);
}

async function prefixedChildren(path: string, prefix: string): Promise<string[]> {
  try {
    return (await readdir(path, { withFileTypes: true }))
      .filter((entry) => entry.name.startsWith(prefix))
      .map((entry) => join(path, entry.name))
      .sort();
  } catch {
    return [];
  }
}

function components(path: string): string[] {
  const root = parse(path).root;
  return path
    .slice(root.length)
    .split(/[\\/]+/)
    .filter(Boolean);
}

export function normalized(path: string): string {
  const value = resolve(path);
  return process.platform === 'win32' ? value.toLocaleLowerCase('en-US') : value;
}

export function within(path: string, root: string): boolean {
  const rel = relative(normalized(root), normalized(path));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

async function canonical(path: string): Promise<string | null> {
  try {
    return await realpath(path);
  } catch {
    return null;
  }
}

const APP_NAMES = new Set([
  'voicecheap local',
  'voicecheap local dev',
  '.voicecheap-local',
  'voicecheap-local',
]);
const MANAGED_CHILDREN = new Set([
  'data',
  'models',
  'hf_cache',
  'logs',
  'runtime',
  'shell',
  'project',
  '.uv-cache',
  '.python',
  '.tmp',
  'tmp',
]);

// Folders the OS (or the installer) keeps per-app directories in. A bare app-named
// directory anywhere else, such as ~/Documents/VoiceCheap Local, is the user's own unless it
// carries the app's signature.
const APP_PARENTS = new Set([
  'application support',
  'caches',
  'logs',
  'roaming',
  'local',
  'programs',
  '.config',
  '.cache',
  'share',
  'state',
]);

function appParent(appDir: string, home: string | null): boolean {
  const parent = dirname(appDir);
  if (home && normalized(parent) === normalized(home)) return true;
  const parts = components(parent).map((part) => part.toLocaleLowerCase('en-US'));
  const name = parts.at(-1);
  if (!name || !APP_PARENTS.has(name)) return false;
  // `share` and `state` only count as ~/.local/share and ~/.local/state.
  return (name !== 'share' && name !== 'state') || parts.at(-2) === '.local';
}

function exactManagedLayout(path: string, home: string | null): boolean {
  const parts = components(path).map((part) => part.toLocaleLowerCase('en-US'));
  const leaf = parts.at(-1);
  const parent = parts.at(-2);
  if (!leaf) return false;
  if (APP_NAMES.has(leaf)) return appParent(path, home);
  // A known runtime child is specific enough on its own: setup can place the whole
  // app folder on any drive (#2971).
  if (parent && APP_NAMES.has(parent) && MANAGED_CHILDREN.has(leaf)) return true;
  return (
    parts.length >= 3 &&
    parts.at(-3) !== undefined &&
    APP_NAMES.has(parts.at(-3)!) &&
    parts.at(-2) === 'runtime' &&
    MANAGED_CHILDREN.has(leaf)
  );
}

export async function isValidLocalRoot(
  path: string,
  home: string | null = homedir(),
  allowModelCache = false,
): Promise<boolean> {
  if (!isAbsolute(path) || protectedStorage(path)) return false;
  const physical = await canonical(path);
  if (!physical || dirname(physical) === physical || components(physical).length < 2) return false;
  if (protectedStorage(physical)) return false;
  const physicalHome = await canonical(home ?? homedir());
  if (physicalHome && normalized(physical) === normalized(physicalHome)) return false;
  if (await stat(join(physical, '.voicestudio-data-identity.json'))) return false;
  if (exactManagedLayout(physical, physicalHome)) return true;
  if ((await stat(join(physical, '.voicecheap-local-data-identity.json')))?.isFile()) return true;
  // A hub directory or models--* entries are shared formats, not ownership.
  // A nested model cache is eligible only inside our own data tree.
  if (!allowModelCache) return false;
  for (let dir = dirname(physical); dir !== dirname(dir); dir = dirname(dir)) {
    if (basename(dir) === 'data' && exactManagedLayout(dir, physicalHome)) return true;
    if ((await stat(join(dir, '.voicecheap-local-data-identity.json')))?.isFile()) return true;
  }
  return false;
}

/** Strictly inside, never the same folder: a folder that IS both roles is not owned by either. */
export function strictlyWithin(path: string, root: string): boolean {
  return within(path, root) && normalized(path) !== normalized(root);
}

/**
 * The model cache is VoiceCheap Local's own only when it is a dedicated folder strictly inside
 * a valid app data root. The same folder reached under two roles (data and models pointed
 * at one cache, through a symlink, junction, case or trailing-slash alias) or a cache that
 * contains the data folder stays shared, so deleting it is always an explicit opt-in (#3512).
 */
export async function modelsAreShared(models: string, data: string): Promise<boolean> {
  const [physicalModels, physicalData] = await Promise.all([canonical(models), canonical(data)]);
  if (!physicalModels || !physicalData) return true;
  if (!(await isValidLocalRoot(physicalData))) return true;
  return !strictlyWithin(physicalModels, physicalData);
}

async function scopeTargets(key: DiskResetScope, roots: ResetRoots): Promise<string[]> {
  switch (key) {
    case 'settings':
      return [join(roots.data, 'prefs.json')];
    case 'content':
      return [
        join(roots.data, 'voices'),
        join(roots.data, 'outputs'),
        join(roots.data, 'dub_jobs'),
        join(roots.data, 'batch'),
        join(roots.data, 'preview'),
        ...(await prefixedChildren(roots.data, 'omnivoice.db')),
      ];
    case 'engines':
      return [join(roots.data, 'engines')];
    case 'tools':
      return [join(roots.data, 'media_tools')];
    case 'models':
      return [roots.models];
    case 'caches':
      return [
        join(roots.data, 'gallery_cache'),
        join(roots.data, 'gallery_sources.json'),
        ...(await prefixedChildren(roots.temp, 'voicecheap-local-')),
      ];
    case 'logs':
      return [
        join(roots.data, 'crash_log.txt'),
        join(roots.data, 'error_journal.jsonl'),
        ...(await prefixedChildren(roots.data, 'omnivoice.log')),
        ...(roots.logs ? [roots.logs] : []),
      ];
  }
}

async function authorizedTarget(
  key: DiskResetScope,
  path: string,
  roots: ResetRoots,
  home: string | null,
): Promise<string | null> {
  const physicalTarget = await canonical(path);
  if (!physicalTarget || protectedStorage(physicalTarget)) return null;
  if (
    key === 'caches' &&
    normalized(dirname(physicalTarget)) === normalized((await canonical(roots.temp)) ?? '') &&
    basename(physicalTarget).toLocaleLowerCase('en-US').startsWith('voicecheap-local-')
  ) {
    return physicalTarget;
  }
  const root =
    key === 'models'
      ? roots.models
      : key === 'logs' && roots.logs && within(physicalTarget, (await canonical(roots.logs)) ?? '')
        ? roots.logs
        : roots.data;
  const physicalRoot = await canonical(root);
  const allowed = Boolean(
    physicalRoot &&
    within(physicalTarget, physicalRoot) &&
    (await isValidLocalRoot(physicalRoot, home, key === 'models')),
  );
  return allowed ? physicalTarget : null;
}

/**
 * One physical folder can fill two roles. Removing it for one scope must never take the
 * other with it: the Models scope cannot remove a folder that is, or holds, the app data or
 * logs, and no other scope can remove a folder that is, or holds, the model cache unless
 * Models was selected too (#3512).
 */
function keepsOtherRoles(
  key: DiskResetScope,
  physicalTarget: string,
  wanted: DiskResetScope[],
  physicalModels: string | null,
  physicalAppRoots: Array<string | null>,
): boolean {
  // The backend writes crash_log.txt in DATA_DIR. Resetting logs must never
  // remove DATA_DIR itself, even via an alias reported as the logs folder.
  if (key === 'logs' && physicalAppRoots[0] && within(physicalAppRoots[0], physicalTarget))
    return false;
  if (key === 'models') {
    return physicalAppRoots.every((root) => !root || !within(root, physicalTarget));
  }
  return wanted.includes('models') || !physicalModels || !within(physicalModels, physicalTarget);
}

export async function scanResetScopes(roots: ResetRoots): Promise<ResetScope[]> {
  const scopes: ResetScope[] = FRONTEND_RESET_SCOPES.map((key) => ({
    key,
    paths: [],
    size_bytes: 0,
    exists: true,
    shared: false,
    needs_restart: false,
  }));
  // A model cache nested inside another scope's folder is counted once, under Models.
  const physicalModels = await canonical(roots.models);
  for (const key of DISK_RESET_SCOPES) {
    const targets = await scopeTargets(key, roots);
    const present: string[] = [];
    for (const target of targets) if (await stat(target)) present.push(target);
    const sizes = await Promise.all(
      present.map((target) => directorySize(target, key === 'models' ? null : physicalModels)),
    );
    scopes.push({
      key,
      paths: present,
      size_bytes: sizes.reduce((sum, size) => sum + size, 0),
      exists: present.length > 0,
      shared: key === 'models' && (await modelsAreShared(roots.models, roots.data)),
      needs_restart: true,
    });
  }
  return scopes;
}

export async function purgeResetScopes(
  roots: ResetRoots,
  requested: string[],
  home: string | null,
): Promise<ResetReport> {
  const report: ResetReport = {
    removed: [],
    failed: [],
    refused: [],
    freed_bytes: 0,
    restarted: false,
  };
  const wanted = DISK_RESET_SCOPES.filter((key) => requested.includes(key));
  const [physicalModels, physicalData, physicalLogs] = await Promise.all([
    canonical(roots.models),
    canonical(roots.data),
    roots.logs ? canonical(roots.logs) : Promise.resolve(null),
  ]);
  for (const key of wanted) {
    for (const target of await scopeTargets(key, roots)) {
      if (!(await stat(target))) continue;
      const physicalTarget = await authorizedTarget(key, target, roots, home);
      if (
        !physicalTarget ||
        !keepsOtherRoles(key, physicalTarget, wanted, physicalModels, [physicalData, physicalLogs])
      ) {
        report.refused.push(target);
        continue;
      }
      const size = await directorySize(target);
      try {
        await rm(physicalTarget, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
        report.removed.push(physicalTarget);
        report.freed_bytes += size;
      } catch {
        report.failed.push(target);
      }
    }
  }
  return report;
}
