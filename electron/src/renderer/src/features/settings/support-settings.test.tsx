import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SupportSettings } from './support-settings';

vi.mock('react-i18next', () => ({useTranslation: () => ({t: (key:string)=>key,i18n:{language:'fr'}})}));
afterEach(cleanup);
it('directs feedback, source and license to VoiceCheap without donation checkout',()=>{
  render(<SupportSettings />);
  const repo = 'https://github.com/VoiceCheap/voicecheap-local';
  expect(screen.getAllByRole('link').map(a=>a.getAttribute('href'))).toEqual([
    repo+'/issues', repo, repo+'/blob/main/LICENSE',
  ]);
  expect(screen.getByText('Signaler un problème')).toBeVisible();
  expect(document.querySelector('form')).toBeNull();
});
