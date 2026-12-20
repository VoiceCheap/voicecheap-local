import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { ProPage } from './pro-page';

const app = vi.hoisted(() => ({language: 'en',open: vi.fn(async () => {})}));
vi.mock('@/components/bridge', () => ({getBridge: () => ({files: {openExternal: app.open}})}));
vi.mock('react-i18next', () => ({useTranslation: () => ({t: () => 'Home', i18n: app})}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({to,children}:{to:string;children:ReactNode})=><a href={to}>{children}</a>,
}));
vi.mock('@/components/app-shell/workspace-header', () => ({
  WorkspaceHeader: ({children}:{children:ReactNode})=><header>{children}</header>,
}));
afterEach(()=> { cleanup(); app.open.mockClear(); });

it.each([['en', 'Explore paid plans'],['fr','Découvrir les offres']])('discloses a separate subscription in %s without sending project data', (language,label)=>{
  app.language=language;
  render(<ProPage />);
  expect(screen.getByText(/abonnement optionnel|optional subscription/i)).toBeVisible();
  expect(screen.getByText(/sends no files|sans envoyer/)).toBeVisible();
  expect(screen.getByRole('link',{name:'Home'})).toHaveAttribute('href','/');
  expect(screen.getByText('Lip Sync Pro')).toBeVisible();
  expect(app.open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('link',{name:label}));
  expect(app.open).toHaveBeenCalledExactlyOnceWith('https://www.voicecheap.ai/pricing?utm_source=voicecheap_local&utm_medium=desktop&utm_campaign=cloud_upgrade');
});
