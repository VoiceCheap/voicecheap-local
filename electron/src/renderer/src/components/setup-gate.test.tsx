import { useEffect } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({
  ready: true,
  preflight: { ok: false },
  accountRequired: false,
  catalogue: { total_installed_bytes: 0, models: [{ installed: false, incomplete: false }] },
  jobs: [] as { state: string }[],
}));
vi.mock('@/lib/api/client', () => ({
  apiJson: async (path: string) => {
    if (path === '/models') return mock.catalogue;
    if (path === '/models/install/status') return { jobs: mock.jobs };
    if (path.endsWith('/setup/preflight')) return mock.preflight;
    return {
      models_ready: mock.ready,
      missing: mock.ready ? [] : [{ label: 'Required voice model' }],
    };
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
vi.mock('@/features/settings/system-preflight', () => ({
  SystemPreflight: () => <div>Preflight</div>,
}));
vi.mock('@/features/settings/model-library', () => ({
  ModelLibrary: () => <div>Models</div>,
  PerformanceModelPacks: () => <div>Model packs</div>,
}));
vi.mock('@/features/settings/model-settings', () => ({
  ModelSettings: () => <div>Engine settings</div>,
  modelFamilies: ['tts'],
}));
vi.mock('@/features/settings/mirror-settings', () => ({ MirrorSettings: () => null }));
vi.mock('@/features/settings/media-tools', () => ({
  SetupMediaEngine: () => null,
  MediaTools: () => null,
}));
vi.mock('@/features/settings/privacy-settings', () => ({
  PrivacySettings: () => <div>Privacy</div>,
}));
vi.mock('./analytics-consent', () => ({
  AnalyticsConsent: ({ onRequirementChange }: { onRequirementChange(value: boolean): void }) => {
    useEffect(() => onRequirementChange(true), [onRequirementChange]);
    return <button onClick={() => onRequirementChange(false)}>Choose privacy</button>;
  },
}));
vi.mock('./account-consent', async () => {
  const { useEffect } = await import('react');
  return {
    AccountConsent: ({ onRequirementChange }: { onRequirementChange(value: boolean): void }) => {
      useEffect(() => onRequirementChange(mock.accountRequired), [onRequirementChange]);
      return mock.accountRequired ? (
        <button onClick={() => onRequirementChange(false)}>Choose account</button>
      ) : null;
    },
  };
});
vi.mock('@/features/settings/shortcut-settings', () => ({
  ShortcutSettings: () => <div>Shortcuts</div>,
}));
import { SetupGate } from './setup-gate';
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  mock.ready = true;
  mock.preflight = { ok: false };
  mock.accountRequired = false;
  mock.catalogue = { total_installed_bytes: 0, models: [{ installed: false, incomplete: false }] };
  mock.jobs = [];
});
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SetupGate>
        <div>Studio</div>
      </SetupGate>
    </QueryClientProvider>,
  );
  return client;
}
it('keeps long step labels inside the sidebar with the full label as a tooltip', async () => {
  // #2940: a long single-word label overflowed the sidebar instead of wrapping.
  mock.ready = false;
  mount();
  await screen.findByText('Preflight');
  expect(screen.getByRole('heading', { name: 'DubPop by VoiceCheap', level: 1 })).toBeVisible();
  const step = screen.getByRole('button', { name: '2.models.pack_title' });
  expect(step).toHaveAttribute('title', 'models.pack_title');
  const label = step.querySelector('[data-setup-step-label]');
  expect(label).toHaveClass('min-w-0', 'line-clamp-2', '[overflow-wrap:anywhere]');
});
it('bypasses onboarding for a backend with required models present', async () => {
  localStorage.setItem('voicestudio.setup.complete.v1', '1');
  mount();
  await screen.findByText('Studio');
  expect(screen.queryByText('Preflight')).not.toBeInTheDocument();
});
it('can open an empty studio on a low-memory computer without entering the model installer', async () => {
  mock.ready = false;
  const client = mount();
  await screen.findByText('Preflight');
  client.setQueryData(['setup-preflight'], { ok: false, checks: [{ id: 'ram', status: 'fail' }] });
  const open = await screen.findByRole('button', { name: 'setup.open_without_models' });
  expect(screen.getByRole('button', { name: '2.models.pack_title' })).toBeDisabled();
  expect(screen.queryByText('Model packs')).not.toBeInTheDocument();
  fireEvent.click(open);
  await screen.findByText('Studio');
});

it('keeps low-memory setup blocked when only a non-required ASR model is cached', async () => {
  mock.ready = false;
  mock.catalogue.models.push({ installed: true, incomplete: false });
  const client = mount();
  await screen.findByText('Preflight');
  client.setQueryData(['setup-preflight'], { ok: false, checks: [{ id: 'ram', status: 'fail' }] });
  await waitFor(() => expect(client.getQueryData(['setup-empty-model-store'])).toBe(false));
  expect(screen.getByRole('button', { name: 'setup.continue_ok' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'setup.open_without_models' })).toBeNull();
});

it('rechecks for a new download before entering an empty studio', async () => {
  mock.ready = false;
  const client = mount();
  await screen.findByText('Preflight');
  client.setQueryData(['setup-preflight'], { ok: false, checks: [{ id: 'ram', status: 'fail' }] });
  const open = await screen.findByRole('button', { name: 'setup.open_without_models' });
  mock.jobs.push({ state: 'downloading' });
  fireEvent.click(open);
  await waitFor(() => expect(client.getQueryData(['setup-empty-model-store'])).toBe(false));
  expect(screen.queryByText('Studio')).toBeNull();
  expect(screen.queryByRole('button', { name: 'setup.open_without_models' })).toBeNull();
});

it.each([
  ['disk'],
  ['ram', 'hf_cache_writable'],
  ['ram', 'gpu_routing'],
  ['ram', 'platform'],
])('keeps blocking the studio on failed checks including %s', async (...ids) => {
  mock.ready = false;
  const client = mount();
  await screen.findByText('Preflight');
  const checks = ids.map((id) => ({ id, status: 'fail' }));
  client.setQueryData(['setup-preflight'], { ok: false, checks });
  await waitFor(() => expect(client.getQueryData(['setup-preflight'])).toEqual({ ok: false, checks }));
  expect(screen.getByRole('button', { name: 'setup.continue_ok' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'setup.open_without_models' })).toBeNull();
});

it('requires passing preflight and refreshes the downloaded pack before entering', async () => {
  mock.ready = false;
  const client = mount();
  await screen.findByText('Preflight');
  // A partial response from an older or interrupted backend must fail closed
  // without blanking the entire first-run experience.
  await waitFor(() => expect(client.getQueryData(['setup-preflight'])).toEqual({ ok: false }));
  expect(screen.getByRole('button', { name: 'setup.continue_ok' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '2.models.pack_title' })).toBeDisabled();
  client.setQueryData(['setup-preflight'], { ok: true, checks: [] });
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'setup.continue_ok' })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole('button', { name: 'setup.continue_ok' }));
  await screen.findByText('Model packs');
  expect(screen.queryByText('Models')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'dub.advanced' }));
  expect(screen.getByText('Models')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'dub.advanced' }));
  expect(screen.getByRole('button', { name: 'Choose later' })).toBeEnabled();
  mock.ready = true;
  await client.invalidateQueries({ queryKey: ['setup-status'] });
  await screen.findByRole('button', { name: 'setup.enter_studio' });
  let finishCatalogue!: () => void;
  const catalogueReady = new Promise<void>((resolve) => {
    finishCatalogue = resolve;
  });
  const invalidate = vi
    .spyOn(client, 'invalidateQueries')
    .mockImplementation((filters) =>
      (filters?.queryKey as string[] | undefined)?.[0] === 'model-catalogue'
        ? catalogueReady
        : Promise.resolve(),
    );
  const handoff = vi.fn();
  window.addEventListener('voicestudio:first-sound', handoff);
  fireEvent.click(screen.getByRole('button', { name: 'setup.enter_studio' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'setup.enter_studio' })).toBeDisabled(),
  );
  expect(screen.queryByText('Studio')).not.toBeInTheDocument();
  expect(handoff).not.toHaveBeenCalled();
  finishCatalogue();
  await screen.findByText('Studio');
  expect(handoff).not.toHaveBeenCalled();
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['model-catalogue'] });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['engines'] });
  window.removeEventListener('voicestudio:first-sound', handoff);
});

it('opens an empty workspace without a model, account, data sharing, or automatic generation', async () => {
  mock.ready = false;
  mock.accountRequired = true;
  mock.preflight = { ok: true };
  const handoff = vi.fn();
  window.addEventListener('voicestudio:first-sound', handoff);
  try {
    mount();
    const next = await screen.findByRole('button', { name: 'setup.continue_ok' });
    await waitFor(() => expect(next).toBeEnabled());
    fireEvent.click(next);
    fireEvent.click(await screen.findByRole('button', { name: 'Choose later' }));
    await screen.findByText('Studio');
    expect(screen.queryByText('Choose account')).toBeNull();
    expect(screen.queryByText('Choose privacy')).toBeNull();
    expect(handoff).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('voicestudio:first-sound', handoff);
  }
});

it('lets a long footer label wrap instead of clipping the Next button', async () => {
  mock.ready = false;
  mount();
  await screen.findByText('Preflight');
  for (const name of ['setup.back', 'setup.continue_ok']) {
    const button = screen.getByRole('button', { name });
    expect(button).toHaveClass('whitespace-normal', 'h-auto');
  }
});
