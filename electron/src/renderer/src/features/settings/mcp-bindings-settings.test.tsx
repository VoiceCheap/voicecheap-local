import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import '@/i18n';
import { McpBindingsSettings } from './mcp-bindings-settings';

vi.mock('@/hooks/use-profiles', () => ({ useProfiles: () => ({ data: [] }) }));
vi.mock('@/lib/api/client', () => ({
  apiJson: vi.fn().mockResolvedValue([]),
  apiFetch: vi.fn(),
  describeError: String,
}));

afterEach(cleanup);

it('suggests the CLI voice binding IDs while allowing a custom client', () => {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <McpBindingsSettings />
    </QueryClientProvider>,
  );
  const field = screen.getByLabelText('Client ID') as HTMLInputElement;
  const list = document.getElementById(field.getAttribute('list')!)!;
  expect(Array.from(list.querySelectorAll('option'), (option) => option.value)).toEqual([
    'claude-code',
    'cursor',
    'codex',
    'generic',
  ]);
  fireEvent.change(field, { target: { value: 'editing-workstation' } });
  expect(field).toHaveValue('editing-workstation');
  expect(screen.getByRole('link')).toHaveAttribute(
    'href',
    'https://github.com/VoiceCheap/voicecheap-local/blob/main/docs/agents-local.md#mcp',
  );
});
