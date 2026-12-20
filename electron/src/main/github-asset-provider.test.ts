import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('does not ship a fallback release feed or load an asset provider', () => {
  const updater = readFileSync(join(__dirname, 'updater.ts'), 'utf8');
  expect(updater).not.toMatch(/github-asset-provider|github\.com|setFeedURL|electron-updater/);
});
