import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// Refuse aliases into upstream installs and the system-wide Hub cache even
// when their contents look like a model cache from this application.
const OTHER_PRODUCTS = new Set([
  'voicestudio',
  '.voicestudio',
  'voicestudio dev',
  'sh.voicestudio.mac',
  'com.voicestudio.desktop.dev',
  'voicestudio-electron',
  'omnivoice',
  '.omnivoice',
  'com.debpalash.omnivoice-studio',
  'com.voicestudio.desktop',
]);

export function protectedStorage(path: string): boolean {
  const parts = path.split(/[\\/]+/).map((part) => part.toLowerCase());
  return parts.some(
    (name, i) => OTHER_PRODUCTS.has(name) || (name === 'huggingface' && parts[i - 1] === '.cache'),
  );
}

// Resolve the nearest existing parent too. A symlinked profile can redirect
// a brand-new child path even before the child exists.
export function assertLocalStorage(path: string): void {
  let parent = resolve(path);
  const refuse = () => {
    throw new Error('Refusing to use another product’s storage');
  };
  if (protectedStorage(path)) refuse();
  while (!lstatSync(parent, { throwIfNoEntry: false })) {
    const next = dirname(parent);
    if (next === parent) refuse();
    parent = next;
  }
  const physical = realpathSync(parent);
  if (protectedStorage(physical)) refuse();
  for (const dir of [physical, dirname(physical)]) {
    if (existsSync(join(dir, '.voicestudio-data-identity.json'))) refuse();
  }
}

// Translate only fork-specific launch settings. Internal child-process
// contracts keep their historical names, never a parent shell's values.
export function isolateDesktopEnvironment(env: NodeJS.ProcessEnv): void {
  for (const suffix of [
    'DATA_DIR',
    'ENV_FILE',
    'CACHE_DIR',
    'ENGINES_DIR',
    'BACKEND_CMD',
    'PORT',
  ]) {
    const key = 'OMNIVOICE_' + suffix;
    const value = env['VOICECHEAP_LOCAL_' + suffix]?.trim();
    delete env[key];
    if (!value) continue;
    if (suffix.endsWith('_DIR') || suffix === 'ENV_FILE') assertLocalStorage(value);
    env[key] = value;
  }
  for (const key of [
    'HF_HOME',
    'HF_HUB_CACHE',
    'HUGGINGFACE_HUB_CACHE',
    'TORCH_HOME',
    'OMNIVOICE_FRONTEND_DIST',
    'OMNIVOICE_GGUF_BIN_DIR',
    'OMNIVOICE_DIAGNOSTICS_DIR',
  ])
    delete env[key];
}
