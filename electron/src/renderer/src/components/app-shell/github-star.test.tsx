import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GithubStar } from './github-star';

const open = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/components/bridge', () => ({ getBridge: () => ({ files: { openExternal: open } }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('links the fork without fetching or copying upstream star counts', () => {
  const request = vi.fn();
  vi.stubGlobal('fetch',request);
  render(<GithubStar />);
  const link = screen.getByRole('link', { name:'GitHub' });
  expect(link).toHaveAttribute('href','https://github.com/VoiceCheap/voicecheap-local');
  expect(link).toHaveAttribute('rel','noreferrer');
  expect(link).not.toHaveTextContent(/[0-9]/);
  expect(request).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(link);
  expect(open).toHaveBeenCalledWith('https://github.com/VoiceCheap/voicecheap-local');
});
