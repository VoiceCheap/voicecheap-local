export interface AccountConfig {
  readonly schemaVersion: 1;
  readonly browserSessionMaxAgeSeconds: number;
  readonly environments: Readonly<Record<string, never>>;
}

export function parseAccountConfig(input: unknown): AccountConfig;
export const ACCOUNT_CONFIG: AccountConfig;
