import rawConfig from "./account.json" with { type: "json" };

const fail = (field) => {
  throw new TypeError(`config/account.json: invalid ${field}`);
};

function exactKeys(value, names, path) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== names.length ||
    !names.every((name) => Object.hasOwn(value, name))
  )
    fail(path);
}

// Local builds must never acquire an identity provider from release configuration.
export function parseAccountConfig(input) {
  exactKeys(input, ["schemaVersion", "browserSessionMaxAgeSeconds", "environments"], "root fields");
  if (input.schemaVersion !== 1) fail("schemaVersion");
  const maxAge = input.browserSessionMaxAgeSeconds;
  if (!Number.isInteger(maxAge) || maxAge < 60 || maxAge > 30 * 86400)
    fail("browserSessionMaxAgeSeconds");
  exactKeys(input.environments, [], "environments");
  return Object.freeze({ schemaVersion: 1, browserSessionMaxAgeSeconds: maxAge, environments: Object.freeze({}) });
}

export const ACCOUNT_CONFIG = parseAccountConfig(rawConfig);
