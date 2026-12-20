import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bunCommand, explainBunError } from "../electron/scripts/bun-command.mjs";
import { assertSupportedNode } from "../electron/scripts/node-version.mjs";

import { devEnvironment } from "../config/dev-environment.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function needsLocalBackendSetup({
  env = process.env,
  platform = process.platform,
  arch = process.arch,
} = {}) {
  if (String(env.VOICECHEAP_LOCAL_BACKEND_CMD ?? "").trim()) return false;
  if (env.VOICECHEAP_LOCAL_SKIP_BACKEND === "1") return false;
  return platform !== "darwin" || arch !== "x64";
}

/** JS dependencies are managed by the checkout owner. Prepare only the local API. */
export function prepareDev({
  nodeVersion = process.versions.node,
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  run = spawnSync,
  log = console.log,
  bun = bunCommand({ env, platform }),
} = {}) {
  assertSupportedNode(nodeVersion);
  if (!needsLocalBackendSetup({ env, platform, arch })) {
    log("[dev] Skipping local API setup. Electron will use the configured external backend.");
    return 0;
  }
  const result = run(bun, ["run", "setup:api"], {
    cwd: root,
    env: devEnvironment(env),
    stdio: "inherit",
  });
  if (result.error) throw explainBunError(result.error);
  return result.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.exitCode = prepareDev();
  } catch (error) {
    console.error(`[dev] ${error.message}`);
    process.exitCode = 1;
  }
}
