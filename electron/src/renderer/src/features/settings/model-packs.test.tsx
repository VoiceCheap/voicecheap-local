import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import type { PerformanceChoice } from '@/hooks/use-performance-profile';
import type { CatalogueModel } from './model-catalogue-query';

const mock = vi.hoisted(() => ({
  api: vi.fn(),
  save: vi.fn(),
  install: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/api/client', () => ({ apiJson: mock.api, describeError: String }));
vi.mock('sonner', () => ({ toast: mock.toast }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: { size?: string }) =>
      key === 'models.pack_download' ? key + ' ' + values?.size : key,
  }),
}));
vi.mock('@/hooks/use-backend-status', () => ({ useBackendStatus: () => ({ stage: 'ready' }) }));
import { PerformanceModelPacks } from './model-library';

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const catalogue = (installed: boolean): CatalogueModel[] =>
  [
    ['k2-fsa/OmniVoice', 'OmniVoice'],
    ['Systran/faster-whisper-base', 'Whisper base'],
    ['deepdml/faster-whisper-large-v3-turbo-ct2', 'Whisper Turbo'],
    ['Systran/faster-whisper-large-v3', 'Whisper large'],
    ['facebook/nllb-200-distilled-600M', 'NLLB'],
  ].map(([repo_id, label]) => ({
    repo_id,
    label,
    role: 'ASR',
    size_gb: 1,
    supported: true,
    installed,
  }));

const profilePath = '/api/settings/performance-profile';
const action = (name: string) => screen.getByRole('button', { name: 'models.pack_' + name });
const select = (tier: string) => fireEvent.click(screen.getByText('performanceProfile.' + tier));

function renderPacks({
  models = catalogue(false),
  freeGb = 100,
  global = 'balanced',
  configured = false,
  overrides = {},
  plan,
}: {
  models?: CatalogueModel[];
  freeGb?: number;
  global?: PerformanceChoice;
  configured?: boolean;
  overrides?: Record<string, string>;
  plan?: object;
} = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let profile = {
    global_configured: configured,
    global,
    overrides,
    plan,
    applicable_families: [],
    implemented_families: [],
    targets: { tts: {} },
    selections: { tts: { engine: 'fixture' } },
  };
  mock.api.mockImplementation(async (path: string, init?: { method: string; body: string }) => {
    if (path === profilePath) {
      if (init?.method === 'PUT') {
        const { tier } = JSON.parse(init.body);
        await mock.save(tier);
        profile = { ...profile, global: tier, overrides: {} };
      }
      return profile;
    }
    if (path === '/models') return { disk_free_gb: freeGb, models: structuredClone(models) };
    if (path === '/models/install') return mock.install(JSON.parse(init!.body).repo_id);
    if (path === '/setup/recommendations') return { device: { label: 'CPU' } };
    if (path === '/models/install/status') return { jobs: [] };
    return {};
  });
  render(
    <QueryClientProvider client={client}>
      <PerformanceModelPacks />
    </QueryClientProvider>,
  );
  return client;
}

it('previews every pack without active engines and installs only the chosen tier on confirmation', async () => {
  renderPacks();
  await screen.findByText('Whisper Turbo');
  for (const tier of ['fast', 'quality', 'max', 'balanced', 'fast']) {
    const button = screen.getByText('performanceProfile.' + tier).closest('button')!;
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(
      screen.getByText(
        tier === 'fast' ? 'Whisper base' : tier === 'balanced' ? 'Whisper Turbo' : 'Whisper large',
      ),
    ).toBeVisible();
  }
  expect(screen.queryByText('Whisper Turbo')).not.toBeInTheDocument();
  expect(mock.save).not.toHaveBeenCalled();
  expect(mock.install).not.toHaveBeenCalled();
  fireEvent.click(action('install'));
  await waitFor(() => expect(mock.install).toHaveBeenCalledTimes(2));
  expect(mock.api).toHaveBeenCalledWith(profilePath, {
    method: 'PUT',
    body: JSON.stringify({ tier: 'fast', family: null }),
  });
  expect(mock.install).toHaveBeenCalledWith('Systran/faster-whisper-base');
});

it('applies Quality once, including two clicks before React commits, and distinguishes Max', async () => {
  let finish!: () => void;
  mock.save.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  const client = renderPacks({ models: catalogue(true) });
  await screen.findByText('Whisper Turbo');
  // A slow GET that began before the PUT must not restore the old tier.
  const stale = client.getQueryData(['performance-profile']);
  let releasePoll!: () => void;
  mock.api.mockReturnValueOnce(
    new Promise((resolve) => {
      releasePoll = () => resolve(stale);
    }),
  );
  const poll = client.refetchQueries({ queryKey: ['performance-profile'] });
  select('quality');
  const use = action('use');
  act(() => {
    use.click();
    use.click();
  });
  await waitFor(() => expect(mock.save).toHaveBeenCalledWith('quality'));
  expect(use).toBeDisabled();
  finish();
  expect(await screen.findByRole('button', { name: 'models.pack_ready' })).toBeDisabled();
  releasePoll();
  await poll;
  expect(client.getQueryData(['performance-profile'])).toMatchObject({ global: 'quality' });
  fireEvent.click(action('ready'));
  select('max');
  expect(action('use')).toBeEnabled();
  select('quality');
  expect(action('ready')).toBeDisabled();
  expect(mock.save).toHaveBeenCalledTimes(1);
  expect(mock.install).not.toHaveBeenCalled();
  expect(mock.toast.success).toHaveBeenCalledTimes(1);
});

it.each([
  [15, 'quality', '3.0'],
  [12, 'balanced', '2.0'],
] as const)(
  'uses hardware and the disk reserve for a new Balanced profile (%i GB free)',
  async (freeGb, tier, size) => {
    renderPacks({
      freeGb,
      plan: {
        resolved: 'balanced',
        hardware: { device: 'mps', ram_gb: 48, vram_gb: null, cpu_threads: 16 },
      },
    });
    const recommended = (await screen.findByText('firstrun.chip_recommended')).closest('button')!;
    expect(recommended).toHaveTextContent('performanceProfile.' + tier);
    expect(recommended).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('models.pack_download ' + size)).toBeVisible();
    expect(mock.save).not.toHaveBeenCalled();
    expect(mock.install).not.toHaveBeenCalled();
    fireEvent.click(action('install'));
    await waitFor(() => expect(mock.save).toHaveBeenCalledWith(tier));
  },
);

it('does not recommend an impossible download or silently lower an explicit profile', async () => {
  const client = renderPacks({ freeGb: 1, global: 'auto', plan: { resolved: 'quality' } });
  expect(await screen.findByText('Whisper base')).toBeVisible();
  expect(screen.queryByText('firstrun.chip_recommended')).not.toBeInTheDocument();
  expect(action('install')).toBeDisabled();
  client.setQueryData(['performance-profile'], { global: 'max', overrides: {} });
  expect(await screen.findByText('Whisper large')).toBeVisible();
  expect(screen.getByText('performanceProfile.max').closest('button')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(action('install')).toBeDisabled();
});

it('keeps an existing Auto pack active without silently converting it to a fixed tier', async () => {
  renderPacks({ models: catalogue(true), global: 'auto', plan: { resolved: 'max' } });
  expect(await screen.findByRole('button', { name: 'models.pack_ready' })).toBeDisabled();
  expect(screen.getByText('performanceProfile.max').closest('button')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(mock.save).not.toHaveBeenCalled();
});

it.each([true, false])('allows retry after a rejected save (installed: %s)', async (installed) => {
  mock.save.mockRejectedValueOnce(new Error('busy'));
  renderPacks({ models: catalogue(installed) });
  await screen.findByText('Whisper Turbo');
  select('quality');
  const button = action(installed ? 'use' : 'install');
  fireEvent.click(button);
  await waitFor(() => expect(mock.toast.error).toHaveBeenCalledTimes(1));
  expect(mock.toast.success).not.toHaveBeenCalled();
  expect(mock.install).not.toHaveBeenCalled();
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  if (installed) {
    expect(await screen.findByRole('button', { name: 'models.pack_ready' })).toBeDisabled();
    expect(mock.install).not.toHaveBeenCalled();
  } else {
    await waitFor(() => expect(mock.install).toHaveBeenCalledTimes(3));
  }
  expect(mock.save).toHaveBeenCalledTimes(2);
});

it('repairs just a missing model without erasing overrides, retrying only after another click', async () => {
  const models = catalogue(true);
  const client = renderPacks({ global: 'quality', models, overrides: { tts: 'fast' } });
  expect(await screen.findByRole('button', { name: 'models.pack_ready' })).toBeDisabled();
  const missing = models.find((m) => m.label === 'NLLB')!;
  missing.installed = false;
  await client.invalidateQueries({ queryKey: ['model-catalogue'] });
  mock.install.mockRejectedValueOnce(new Error('offline'));
  const install = await screen.findByRole('button', { name: 'models.pack_install' });
  fireEvent.click(install);
  await waitFor(() => expect(mock.toast.error).toHaveBeenCalledWith('Error: offline'));
  expect(mock.install).toHaveBeenCalledTimes(1);
  expect(mock.install).toHaveBeenCalledWith(missing.repo_id);
  await waitFor(() => expect(action('install')).toBeEnabled());
  mock.install.mockImplementationOnce(() => {
    missing.installed = true;
  });
  fireEvent.click(action('install'));
  expect(await screen.findByRole('button', { name: 'models.pack_ready' })).toBeDisabled();
  expect(mock.install).toHaveBeenCalledTimes(2);
  expect(mock.save).not.toHaveBeenCalled();
});

it('uses Auto when provided and keeps the daily recommendation separate from a manual choice', async () => {
  const client = renderPacks({ global: 'auto', plan: { resolved: 'max' } });
  expect(await screen.findByText('Whisper large')).toBeVisible();
  const recommended = screen.getByText('firstrun.chip_recommended').closest('button')!;
  expect(recommended).toHaveTextContent('performanceProfile.quality');
  expect(recommended).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('models.pack_download 3.0')).toBeVisible();
  select('max');
  client.setQueryData(['model-catalogue'], { models: catalogue(false), disk_free_gb: 12 });
  expect(await screen.findByRole('alert')).toHaveTextContent('models.pack_low_disk');
  expect(screen.getByText('performanceProfile.max').closest('button')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(action('install')).toBeDisabled();
  expect(mock.save).not.toHaveBeenCalled();
  expect(mock.install).not.toHaveBeenCalled();
});

it('offers explicit licence review instead of claiming an unusable pack is ready', async () => {
  const models = catalogue(true);
  models[0].license_dependencies = [
    {
      repo_id: 'dependency',
      category: 'unknown',
      required: true,
      accepted: false,
      fingerprint: 'v1',
    },
  ];
  const client = renderPacks({ models });
  expect(await screen.findByRole('button', { name: 'modelLicense.acceptNeeded' })).toBeEnabled();
  expect(action('use')).toBeDisabled();
  expect(screen.queryByText('models.pack_ready')).not.toBeInTheDocument();
  expect(mock.api.mock.calls.every(([, init]) => !init?.method)).toBe(true);
  models[0].license_dependencies[0].accepted = true;
  await client.invalidateQueries({ queryKey: ['model-catalogue'] });
  expect(await screen.findByRole('button', { name: 'models.pack_ready' })).toBeDisabled();
  expect(mock.save).not.toHaveBeenCalled();
});

it('keeps downloads separate from licence acceptance and preserves a matching Auto plan', async () => {
  const models = catalogue(false);
  models[0].license_acceptance = {
    repo_id: models[0].repo_id,
    category: 'conditional',
    required: true,
    accepted: false,
    fingerprint: 'v1',
  };
  const client = renderPacks({ models, global: 'auto', plan: { resolved: 'quality' } });
  expect(await screen.findByRole('button', { name: 'modelLicense.terms' })).toBeEnabled();
  fireEvent.click(action('install'));
  await waitFor(() => expect(mock.install).toHaveBeenCalledTimes(3));
  expect(mock.save).toHaveBeenCalledWith('auto');
  expect(mock.api.mock.calls.some(([path]) => path.includes('/licenses/accept'))).toBe(false);
  expect(screen.queryByText('models.pack_ready')).not.toBeInTheDocument();
  await waitFor(() => expect(action('install')).toBeEnabled());
  client.setQueryData(['model-catalogue'], { models, disk_free_gb: 12 });
  expect(await screen.findByRole('alert')).toHaveTextContent('models.pack_low_disk');
  expect(screen.getByText('Whisper large')).toBeVisible();
});

it('keeps an explicit Balanced choice on an empty high-memory Mac', async () => {
  renderPacks({
    configured: true,
    plan: { hardware: { device: 'mps', ram_gb: 48, cpu_threads: 18 } },
  });
  expect(await screen.findByText('performanceProfile.balanced')).toBeVisible();
  expect(screen.queryByText('firstrun.chip_recommended')).toBeNull();
  expect(mock.save).not.toHaveBeenCalled();
});

it('retains a saved Auto choice when inspecting another pack and coming back', async () => {
  renderPacks({ configured: true, global: 'auto', plan: { resolved: 'max' } });
  expect((await screen.findByText('performanceProfile.max')).closest('button')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  select('fast');
  select('max');
  fireEvent.click(action('install'));
  await waitFor(() => expect(mock.save).toHaveBeenCalledWith('auto'));
});

it('shows available disk space instead of claiming a missing pack is installed', async () => {
  renderPacks({ models: catalogue(false), freeGb: 100 });
  expect(await screen.findByText('models.reco_disk_free')).toBeVisible();
  expect(screen.queryByText('models.pack_total')).not.toBeInTheDocument();
});
