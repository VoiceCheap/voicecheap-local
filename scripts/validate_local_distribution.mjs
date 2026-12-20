/** VoiceCheap Local ships direct builds. Keep the upstream store identity out of them. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { APP_ID, PRODUCT_NAME } from "../config/app-config.mjs";
import { MAS_APP_GROUP } from "../config/mac-app-store.mjs";
import { DISTRIBUTION_TARGET } from "../config/distributions.mjs";

const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const manifest = (file) => JSON.parse(read(file));
const desktop = manifest("electron/package.json");
const source = manifest("package.json");
assert.equal(DISTRIBUTION_TARGET, "direct", "Local is a direct desktop build");
assert.equal(APP_ID, "ai.voicecheap.local");
assert.equal(PRODUCT_NAME, "VoiceCheap Local");
assert.equal(MAS_APP_GROUP, "");
assert.notEqual(manifest("store/metadata.json").identity.applicationId, APP_ID);
assert.equal(desktop.name, "voicecheap-local-desktop");
assert.equal(desktop.homepage, "https://github.com/VoiceCheap/voicecheap-local");
assert.equal(source.license, "AGPL-3.0-only");
assert.equal(desktop.license, source.license);
assert.match(read("LICENSE-NOTICE.md"), /Palash Debnath/);
assert.match(read("LICENSE-NOTICE.md"), /VoiceCheap Local/);
assert.match(read("LICENSE"), /GNU AFFERO GENERAL PUBLIC LICENSE/);
assert.match(read("electron/public/favicon.svg"), /<title>VoiceCheapStudio<\/title>/);
assert.equal(manifest("config/analytics.json").host, "");
assert.deepEqual(manifest("config/account.json").environments, {});
for (const name of ["macos", "windows", "linux"]) {
  const script = read("scripts/install." + (name === "windows" ? "ps1" : "sh"));
  assert.match(script, /VoiceCheap\/voicecheap-local/i);
  assert.match(script, /sha256/i);
}
console.log("Direct desktop identity, license, privacy defaults and installers checked.");
