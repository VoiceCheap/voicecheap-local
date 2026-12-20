import { createRef } from 'react';
import { useStore } from '@tanstack/react-store';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import en from '@/i18n/locales/en.json';
import fr from '@/i18n/locales/fr.json';
import { dubInputSelection, dubProjectOpening, setDubInputSelection } from './dub-input-selection';
import { DubQuickSource } from './dub-quick-source';
import * as sessionActions from './dub-session';
import type { DubPageModel } from './use-dub-page-model';

const { dubSession } = sessionActions;
const initialSession = dubSession.state;
const initialSelection = dubInputSelection.state;
const i18n = createInstance();
const advanced = `${en.dub.advanced} · SRT · ${en.dub.use_link}`;

beforeAll(async () => {
  await i18n.init({
    lng: 'en',
    resources: {
      en: {
        translation: {
          ...en,
          dub: { ...en.dub, quick_translate_to: 'Translate to {{language}}' },
        },
      },
      fr: {
        translation: {
          ...fr,
          dub: { ...fr.dub, quick_translate_to: 'Traduire en {{language}}' },
        },
      },
    },
  });
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  dubInputSelection.setState(() => initialSelection);
  dubProjectOpening.setState(() => false);
  dubSession.setState(() => initialSession);
  await i18n.changeLanguage('en');
});

function setup(lock?: string) {
  const input = createRef<HTMLInputElement>();
  const onStart = vi.fn();
  const onAdvanced = vi.fn();
  dubSession.setState((current) => ({
    ...current,
    jobId: null,
    target: 'Spanish',
    recovery: lock === 'recovery' ? 'transcribing' : null,
  }));
  function Page() {
    const session = useStore(dubSession, (state) => state);
    const model = {
      session,
      input,
      busy: lock === 'busy',
      cancelling: lock === 'cancelling',
    } as DubPageModel;
    return <DubQuickSource model={model} onStart={onStart} onAdvanced={onAdvanced} />;
  }
  render(
    <I18nextProvider i18n={i18n}>
      <Page />
    </I18nextProvider>,
  );
  return { input: input.current!, onStart, onAdvanced };
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const video = new File([new Uint8Array(2_500_000)], 'interview.MKV');
const audio = new File(['audio'], 'voice.wav', { type: 'audio/wav' });
function drop(target: HTMLElement, file: File) {
  fireEvent.dragOver(target);
  fireEvent.drop(target, { dataTransfer: { files: [file] } });
}

it('stages dropped media for transcription and starts only on an explicit click', () => {
  const { onStart, onAdvanced } = setup();
  expect(button('Translate to Spanish')).toBeDisabled();
  drop(button(/Choose file/), video);
  expect(screen.getByText(video.name)).toBeInTheDocument();
  expect(screen.getByText('2.5 MB')).toBeInTheDocument();
  expect(dubInputSelection.state).toMatchObject({
    media: video,
    step: 1,
    srtChoice: false,
    separateBackground: true,
  });
  expect(onStart).not.toHaveBeenCalled();
  fireEvent.click(button('Translate to Spanish'));
  expect(onStart).toHaveBeenCalledTimes(1);
  expect(onAdvanced).not.toHaveBeenCalled();
  expect(dubInputSelection.state.media).toBe(video);
});

it('replaces a file, clears stale captions and cancels without losing the voice-only preference', () => {
  dubInputSelection.setState((state) => ({
    ...state,
    media: video,
    captions: new File(['srt'], 'old.srt'),
    translatedCaptions: new File(['srt'], 'old.es.srt'),
    srtChoice: true,
    separateBackground: false,
  }));
  const { input, onStart } = setup();
  const open = vi.spyOn(input, 'click');
  fireEvent.click(button(en.dub.change_file));
  expect(open).toHaveBeenCalledOnce();
  fireEvent.change(input, { target: { files: [audio] } });
  expect(screen.getByText(audio.name)).toBeInTheDocument();
  expect(dubInputSelection.state).toMatchObject({
    media: audio,
    captions: undefined,
    translatedCaptions: undefined,
    srtChoice: false,
    step: 1,
    separateBackground: false,
  });
  fireEvent.click(button(en.common.cancel));
  expect(dubInputSelection.state).toMatchObject({
    media: undefined,
    step: 0,
    separateBackground: false,
  });
  expect(button('Translate to Spanish')).toBeDisabled();
  fireEvent.click(button(/Choose file/));
  expect(open).toHaveBeenCalledTimes(2);
  expect(onStart).not.toHaveBeenCalled();
});

it('uses the native picker and localizes the target in the CTA without starting', async () => {
  await i18n.changeLanguage('fr');
  const setTarget = vi.spyOn(sessionActions, 'setDubTarget');
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(320);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(340);
  const { onStart } = setup();
  drop(button(/Choisir un fichier/), video);
  expect(button('Traduire en espagnol')).toBeEnabled();
  fireEvent.click(button(/Doubler en/));
  fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'anglais' } });
  fireEvent.click(await screen.findByRole('option', { name: 'anglais' }));
  expect(setTarget).toHaveBeenCalledExactlyOnceWith('English');
  expect(dubSession.state.target).toBe('English');
  expect(button('Traduire en anglais')).toBeEnabled();
  expect(onStart).not.toHaveBeenCalled();
});

it('leaves subtitle and link import to the advanced panel and preserves a valid selection', () => {
  const { input, onStart, onAdvanced } = setup();
  drop(button(/Choose file/), new File(['caption'], 'subtitles.srt'));
  expect(screen.getByRole('alert')).toHaveTextContent(en.dub.input_issue_unsupported);
  expect(dubInputSelection.state.media).toBeUndefined();
  fireEvent.change(input, { target: { files: [video] } });
  expect(screen.queryByRole('alert')).toBeNull();
  drop(screen.getByText(video.name), new File([], 'empty.mp4'));
  expect(screen.getByRole('alert')).toHaveTextContent(en.dub.input_issue_empty);
  expect(onAdvanced).not.toHaveBeenCalled();
  fireEvent.click(button(advanced));
  expect(onAdvanced).toHaveBeenCalledOnce();
  expect(dubInputSelection.state.media).toBe(video);
  expect(onStart).not.toHaveBeenCalled();
});

it.each(['busy', 'cancelling', 'recovery', 'projectOpening', 'submitting'])(
  'locks the whole quick source while %s',
  (lock) => {
    setDubInputSelection({ media: video, submitting: lock === 'submitting' });
    dubProjectOpening.setState(() => lock === 'projectOpening');
    const { input, onStart, onAdvanced } = setup(lock);
    expect(input).toBeDisabled();
    expect(button(/Dub into/)).toBeDisabled();
    expect(button(en.dub.change_file)).toBeDisabled();
    expect(button(en.common.cancel)).toBeDisabled();
    expect(button(advanced)).toBeDisabled();
    expect(button('Translate to Spanish')).toBeDisabled();
    drop(screen.getByText(video.name), audio);
    fireEvent.change(input, { target: { files: [audio] } });
    expect(dubInputSelection.state.media).toBe(video);
    expect(onStart).not.toHaveBeenCalled();
    expect(onAdvanced).not.toHaveBeenCalled();
  },
);
