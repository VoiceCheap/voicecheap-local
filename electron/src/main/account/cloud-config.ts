export type CloudEnvName = 'prod' | 'dev' | 'local';

export interface CloudEnvironment {
  name: CloudEnvName;
  issuer: string;
  accountApi: string;
  syncApi: string;
  /** The web dashboard: the browser lands here after sign-in, and the account screen links to it. */
  dashboard: string;
  signedInPage: string;
  clientId: string;
}

// Compatibility for callers that inspect capabilities before rendering account UI.
// No packaged, development or environment-selected account service in Local.
export function resolveCloudEnvironment(_opts: {
  packaged: boolean;
  requested?: string;
  clientId?: string;
}): CloudEnvironment {
  return {
    name: 'local',
    issuer: '',
    accountApi: '',
    syncApi: '',
    dashboard: '',
    signedInPage: '',
    clientId: '',
  };
}

export function cloudOrigins(_env: CloudEnvironment): Set<string> {
  return new Set();
}

export function dashboardLinks(_env: CloudEnvironment): null {
  return null;
}

export function cloudAccountsAvailable(_env: CloudEnvironment): boolean {
  return false;
}
