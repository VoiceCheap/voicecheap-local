import { APP_ID } from "./app-config.mjs";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const metadata = JSON.parse(
  readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../store/metadata.json"), "utf8"),
);

/** Mac App Store identity, single-sourced from store/metadata.json. */
export const MAS_IDENTITY = Object.freeze({ ...metadata.identity.macAppStore });

/**
 * The team-prefixed application group the sandboxed app and its terminal
 * command share. Never point a fork at the original publisher's container.
 */
export const MAS_APP_GROUP = MAS_IDENTITY.applicationId === APP_ID
  ? `${MAS_IDENTITY.teamId}.${MAS_IDENTITY.applicationId}`
  : "";
