import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { SupportShortcut } from './support-shortcut';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: () => 'VoiceCheap Cloud' }) }));
vi.mock('@tanstack/react-router', () => ({
  Link: ({to, children, ...rest}: {to: string; children:ReactNode}) => <a href={to} {...rest}>{children}</a>,
}));
vi.mock('./github-star', () => ({GithubStar: () => <div>GitHub</div>}));
afterEach(cleanup);

it('opens a local comparison before any network visit, including in compact headers', () => {
  render(<SupportShortcut labelClassName="hidden" />);
  expect(screen.getByRole('link', {name:'VoiceCheap Cloud'})).toHaveAttribute('href','/pro');
  expect(screen.getByText('GitHub')).toBeInTheDocument();
});
