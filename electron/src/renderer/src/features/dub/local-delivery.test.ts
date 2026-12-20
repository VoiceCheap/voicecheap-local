import { afterEach, expect, it, vi } from 'vitest';
import { offerAfterExport } from './local-delivery';

const notify = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { success: notify } }));
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  notify.mockClear();
});

it('offers a paid alternative once, after delivery, without auto-navigation', () => {
  const compare = vi.fn();
  offerAfterExport('fr-FR', compare);
  offerAfterExport('en', compare);
  expect(compare).not.toHaveBeenCalled();
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify.mock.calls[0][1].description).toContain('abonnement');
  notify.mock.calls[0][1].action.onClick();
  expect(compare).toHaveBeenCalledTimes(1);
});

it('keeps the export successful without analytics or persistent storage', () => {
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(() => { throw new Error('unavailable'); });
  expect(() => offerAfterExport('en',vi.fn())).not.toThrow();
  expect(notify).not.toHaveBeenCalled();
});
