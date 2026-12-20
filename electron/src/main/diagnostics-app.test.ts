import { expect, it } from 'vitest';
import { generatedSupermetryConfig } from '../../../config/supermetry-app.mjs';
import { diagnosticAppDestination } from './diagnostics-app';
import { diagnosticDestination } from './diagnostics';

it('ignores runtime overrides, packaged keys and session pings for both diagnostic transports', () => {
  const env = {
    SUPERMETRY_SITE_ID: 'fixture12',
    SUPERMETRY_HOST: 'https://collector.invalid',
    SUPERMETRY_APP_URL: 'https://app.invalid',
    SUPERMETRY_APP_ID: 'fixture12',
    SUPERMETRY_INGEST_KEY: 'smk_' + 'a'.repeat(39),
    SUPERMETRY_APP_HOST: 'https://collector.invalid',
    SUPERMETRY_DIAGNOSTICS_SESSION_PINGS: '1',
  };
  const oldConfig = {
    app_id: env.SUPERMETRY_APP_ID,
    host: env.SUPERMETRY_APP_HOST,
    ingest_key: env.SUPERMETRY_INGEST_KEY,
    diagnostics: { sessionPings: true },
  };
  expect(generatedSupermetryConfig(env)).toEqual({ diagnostics: { sessionPings: false } });
  expect(diagnosticDestination(env)).toBeNull();
  expect(diagnosticAppDestination({}, oldConfig)).toBeNull();
  expect(diagnosticAppDestination(env)).toBeNull();
});
