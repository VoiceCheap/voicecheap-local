import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ api: vi.fn() }));

vi.mock('@/lib/api/client', async (load) => {
  const actual = await load<typeof import('@/lib/api/client')>();
  return { ...actual, apiJson: mock.api };
});
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a className={className}>{children}</a>
  ),
}));

import { NetworkSettings } from './network-settings';
import { PrivacySettings } from './privacy-settings';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderWith(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

it('labels the translator status and its link plainly', async () => {
  mock.api.mockImplementation((path: string) =>
    Promise.resolve(
      path === '/system/info'
        ? { translate_provider: 'argos' }
        : path === '/api/settings/history-retention'
          ? { cap: 50, default: 50 }
          : {},
    ),
  );
  renderWith(<PrivacySettings />);
  expect(await screen.findByText('privacy.translator_offline')).toBeInTheDocument();
  expect(screen.getByText('privacy.change_translator')).toBeInTheDocument();
});

it('enables Save for takes-to-keep only after the value changes', async () => {
  mock.api.mockImplementation((path: string) =>
    Promise.resolve(path === '/api/settings/history-retention' ? { cap: 50, default: 50 } : {}),
  );
  renderWith(<PrivacySettings />);
  const input = await screen.findByRole('spinbutton', { name: 'settings.history_retention_cap' });
  await waitFor(() => expect(input).toHaveValue(50));
  const save = screen.getByRole('button', { name: 'common.save' });
  expect(save).toBeDisabled();
  fireEvent.change(input, { target: { value: '80' } });
  expect(save).toBeEnabled();
  fireEvent.change(input, { target: { value: '50' } });
  expect(save).toBeDisabled();
});

it('explains retention once: the hint in the row, the full text only when lowering the cap', async () => {
  mock.api.mockImplementation((path: string) =>
    Promise.resolve(path === '/api/settings/history-retention' ? { cap: 50, default: 50 } : {}),
  );
  renderWith(<PrivacySettings />);
  const input = await screen.findByRole('spinbutton', { name: 'settings.history_retention_cap' });
  await waitFor(() => expect(input).toHaveValue(50));
  expect(screen.getByText('settings.history_retention_cap_hint')).toBeVisible();
  expect(screen.queryByText('settings.history_retention_help')).not.toBeInTheDocument();
  fireEvent.change(input, { target: { value: '10' } });
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
  expect(await screen.findByText('settings.history_retention_help')).toBeInTheDocument();
});

it('enables the proxy Save only after the proxy changes', async () => {
  mock.api.mockImplementation((path: string) =>
    Promise.resolve(path === '/system/info' ? { proxy_url: 'http://proxy:8080' } : {}),
  );
  renderWith(<NetworkSettings />);
  const input = await screen.findByRole('textbox', { name: 'settings.proxy' });
  await waitFor(() => expect(input).toHaveValue('http://proxy:8080'));
  const save = screen.getByRole('button', { name: 'common.save' });
  expect(save).toBeDisabled();
  fireEvent.change(input, { target: { value: 'http://other:8080' } });
  expect(save).toBeEnabled();
});

it('keeps watermark controls and never reads or offers upstream reporting settings', async () => {
  const { default: en } = await import('@/i18n/locales/en.json');
  mock.api.mockImplementation(async (path: string) => {
    if (path === '/watermark/status') return { audioseal_available: true, invisible_enabled: true };
    if (path === '/watermark/settings?invisible=false') return { invisible_enabled: false };
    if (path === '/api/settings/history-retention') return { cap: 50, default: 50 };
    if (path === '/system/info') return { translate_provider: 'argos' };
    // A legacy backend advertising telemetry must not bring back these controls.
    return { available: true, opted_in: true };
  });
  renderWith(<PrivacySettings />);
  const toggle = await screen.findByRole('switch', { name: 'privacy.watermark_title' });
  await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));
  expect(screen.getByText('privacy.watermark_subtitle')).toBeInTheDocument();
  expect(screen.getAllByRole('switch')).toHaveLength(1);
  expect(screen.queryByText('privacy.analytics_title')).not.toBeInTheDocument();
  expect(screen.queryByText('privacy.analytics_subtitle')).not.toBeInTheDocument();
  expect(screen.queryByText('diagnostics.title')).not.toBeInTheDocument();
  expect(screen.queryByText('diagnostics.body')).not.toBeInTheDocument();
  const privacy = (en as { privacy: Record<string, string> }).privacy;
  for (const key of ['watermark_title', 'watermark_subtitle']) expect(privacy[key], key).toBeTruthy();

  expect(mock.api.mock.calls.map(([path]) => path).sort()).toEqual([
    '/api/settings/history-retention',
    '/system/info',
    '/watermark/status',
  ]);
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
  expect(mock.api).toHaveBeenLastCalledWith('/watermark/settings?invisible=false', { method: 'POST' });
  expect(mock.api).toHaveBeenCalledTimes(4);
});

it('hides watermark settings when unavailable without falling back to reporting controls', async () => {
  mock.api.mockImplementation(async (path: string) => {
    if (path === '/watermark/status') return { audioseal_available: false };
    if (path === '/api/settings/history-retention') return { cap: 50, default: 50 };
    return { available: true, opted_in: true };
  });
  renderWith(<PrivacySettings />);
  await waitFor(() => expect(screen.queryByRole('switch')).not.toBeInTheDocument());
  expect(mock.api).toHaveBeenCalledWith('/watermark/status', expect.anything());
  expect(mock.api.mock.calls.map(([path]) => path).join(' ')).not.toMatch(/analytics|diagnostics/);
});
