import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DubSession } from './dub-session';

const selection = vi.hoisted(() => ({ busy: false, failed: false, run: vi.fn() }));
const mock = vi.hoisted(() => ({ active: 'argos', api: vi.fn(), quality: vi.fn() }));
vi.mock('@/lib/api/client', async (load) => ({
  ...(await load<typeof import('@/lib/api/client')>()),
  apiJson: mock.api,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: { name?: string }) => values?.name ?? key,
  }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/features/settings/translation-settings', () => ({
  useTranslationEngines: () => ({
    data: {
      active: mock.active,
      engines: [
        { id: 'argos', display_name: 'Argos', category: 'offline', ready: true },
        {
          id: 'ollama-local',
          display_name: 'Ollama (Local, Contextual)',
          category: 'offline',
          ready: true,
        },
      ],
    },
  }),
}));
vi.mock('@/features/settings/model-list/use-engine-select', () => ({
  useSelection: () => selection,
}));
vi.mock('./dub-session', () => ({ setDubQuality: mock.quality }));

import { DubTranslateButton } from './dub-translate-button';

afterEach(() => {
  cleanup();
  selection.busy = false;
  mock.active = 'argos';
  vi.resetAllMocks();
});

const session = (quality: string) =>
  ({
    quality,
    recovery: null,
    segments: [{ id: '1', start: 0, end: 1, text: 'Hello' }],
  }) as unknown as DubSession;

function translate(props: Record<string, unknown> = {}) {
  render(
    <DubTranslateButton
      session={session('fast')}
      busy={false}
      code="es"
      translationReady
      selectedTranslationAgent={undefined}
      availableTranslationAgents={[]}
      translationAgent={'codex' as never}
      setTranslationAgent={vi.fn()}
      translationAgentsLoading={false}
      llmSkillsPending={false}
      llmAgentReady={false}
      translateTargets={vi.fn()}
      engineQuality="fast"
      {...props}
    />,
  );
  return screen.getByRole('button', { name: /^dub\.translate, / });
}

it('translates once the chosen engine is ready', () => {
  expect(translate()).toBeEnabled();
});

it('waits while a translator switch is still being applied', () => {
  selection.busy = true;
  expect(translate()).toBeDisabled();
});

it('selects Ollama by its API id, switches to Fast after selection and waits for Translate', async () => {
  const translateTargets = vi.fn();
  selection.run.mockImplementation((request) => request());
  let resolve!: (value: { active: string }) => void;
  mock.api.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  translate({ engineQuality: 'cinematic', session: session('cinematic'), translateTargets });
  fireEvent.click(screen.getByRole('button', { name: /^about\.translator/ }));
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Ollama, Local, Contextual' }));
  expect(mock.api).toHaveBeenCalledWith(
    '/engines/translation/select',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ engine_id: 'ollama-local' }),
    }),
  );
  expect(mock.quality).not.toHaveBeenCalled();
  resolve({ active: 'ollama-local' });
  await waitFor(() => expect(mock.quality).toHaveBeenCalledWith('fast'));
  expect(translateTargets).not.toHaveBeenCalled();
});

it('keeps the active local engine distinct from the LLM agent fallback', async () => {
  mock.active = 'ollama-local';
  expect(translate({ llmAgentReady: true })).toHaveAccessibleName('dub.translate, Ollama');
  fireEvent.click(screen.getByRole('button', { name: 'about.translator, Ollama' }));
  const fallback = await screen.findByRole('menuitemradio', { name: 'dub.translator_agent' });
  expect(fallback).toHaveAttribute('aria-disabled', 'true');
  cleanup();
  expect(translate({ session: session('agent'), llmAgentReady: true })).toBeDisabled();
});

it('keeps the LLM fallback disabled until its translation engine is ready', () => {
  // No local CLI agent: the configured LLM runs through the translation engine.
  expect(
    translate({ session: session('agent'), llmAgentReady: true, translationReady: false }),
  ).toBeDisabled();
  cleanup();
  expect(translate({ session: session('agent'), llmAgentReady: true })).toBeEnabled();
});
