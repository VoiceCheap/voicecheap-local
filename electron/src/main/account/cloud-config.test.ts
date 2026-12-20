import { expect, it } from 'vitest';
import { ACCOUNT_CONFIG, parseAccountConfig } from '../../../../config/account-config.mjs';
import {
  cloudAccountsAvailable,
  cloudOrigins,
  dashboardLinks,
  resolveCloudEnvironment,
} from './cloud-config';

it('has no account origin, dashboard, or client in any build', () => {
  for (const packaged of [true, false]) {
    for (const requested of ['prod', 'dev', 'local', 'other']) {
      const env = resolveCloudEnvironment({ packaged, requested, clientId: '123456' });
      expect(cloudAccountsAvailable(env)).toBe(false);
      expect(cloudOrigins(env).size).toBe(0);
      expect(dashboardLinks(env)).toBeNull();
      expect([
        env.issuer,
        env.accountApi,
        env.syncApi,
        env.dashboard,
        env.signedInPage,
        env.clientId,
      ]).toEqual(['', '', '', '', '', '']);
    }
  }
});

it('rejects a restored provider block or an unexpected credential field', () => {
  expect(ACCOUNT_CONFIG.environments).toEqual({});
  expect(() => parseAccountConfig({ ...ACCOUNT_CONFIG, environments: { prod: {} } })).toThrow();
  expect(() => parseAccountConfig({ ...ACCOUNT_CONFIG, secret: 'sample' })).toThrow();
  expect(() => parseAccountConfig({ ...ACCOUNT_CONFIG, browserSessionMaxAgeSeconds: 0 })).toThrow();
});
