import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useStore } from '@tanstack/react-store';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dubInputSelection, setDubInputSelection } from './dub-input-selection';
import * as actions from './dub-session';
import { useQuickDub } from './use-quick-dub';
import type { DubPageModel } from './use-dub-page-model';

const initial = actions.dubSession.state;
const input = dubInputSelection.state;
const original = new File(['media'], 'clip.mp4', { type: 'video/mp4' });
const patch = (change: Partial<actions.DubSession>) =>
  actions.dubSession.setState((state) => ({ ...state, ...change }));

beforeEach(() => {
  patch({ jobId: null, phase: 'idle', target: 'French', quality: 'fast', segments: [] });
  setDubInputSelection({ media: original, step: 1, srtChoice: false });
  vi.spyOn(actions, 'translateDub').mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
  localStorage.removeItem('voicecheap.dub.advanced');
  vi.restoreAllMocks();
  actions.dubSession.setState(() => initial);
  dubInputSelection.setState(() => input);
});

function useModel({
  pending = false,
  ready = true,
  engine = 'argos',
  alreadyTranslated = false,
  accepted = true,
  nextJob = 'clip',
  phaseError = false,
} = {}) {
  const session = useStore(actions.dubSession);
  const model = {
    session,
    code: 'fr',
    busy: session.phase === 'preparing',
    cancelling: false,
    batchTargets: [],
    longform: { active: false },
    guide: { textReady: alreadyTranslated },
    translationReady: ready,
    argosPacks: { isLoading: pending, isPending: pending },
    provider: { id: engine, category: 'offline' },
    startUpload: async (file: File, captions?: File) => {
      expect(file).toBe(original);
      expect(captions).toBeUndefined();
      patch({ jobId: 'clip', phase: 'preparing' });
      await Promise.resolve();
      patch({
        jobId: nextJob,
        phase: 'editing',
        segments: [{ id: 'a', text: 'Hi', start: 0, end: 1 } as actions.DubSegment],
        error: phaseError ? 'failed' : null,
      });
      return accepted;
    },
  } as unknown as DubPageModel;
  return useQuickDub(model);
}

it('prepares the file once and continues with only the missing translations', async () => {
  const { result, rerender } = renderHook(() => useModel());
  await act(async () => {
    await Promise.all([result.current.start(), result.current.start()]);
  });
  await waitFor(() => expect(actions.translateDub).toHaveBeenCalledTimes(1));
  expect(actions.translateDub).toHaveBeenCalledWith('fr', 'argos', {
    forGeneration: true,
    inlineProgress: true,
  });
  expect(dubInputSelection.state.media).toBeUndefined();
  rerender();
  expect(actions.translateDub).toHaveBeenCalledTimes(1);
});

it.each([
  { engine: 'cloud' },
  { ready: false },
  { nextJob: 'another' },
  { accepted: false },
  { alreadyTranslated: true },
  { phaseError: true },
])('does not silently translate when the initial handoff is ineligible (%j)', async (options) => {
  const { result } = renderHook(() => useModel(options));
  await act(async () => {
    await result.current.start();
  });
  expect(actions.translateDub).not.toHaveBeenCalled();
});

it('waits for the local language pack check and consumes the request once', async () => {
  const { result, rerender } = renderHook(
    (pending: boolean) => useModel({ pending, ready: !pending }),
    { initialProps: true },
  );
  await act(async () => {
    await result.current.start();
  });
  expect(actions.translateDub).not.toHaveBeenCalled();
  rerender(false);
  await waitFor(() => expect(actions.translateDub).toHaveBeenCalledTimes(1));
  rerender(false);
  expect(actions.translateDub).toHaveBeenCalledTimes(1);
});

it('a project switch cancels an outstanding check, even when the new language is identical', async () => {
  const { result, rerender } = renderHook(
    (pending: boolean) => useModel({ pending, ready: !pending }),
    { initialProps: true },
  );
  await act(async () => {
    await result.current.start();
  });
  act(() => patch({ jobId: 'replacement' }));
  rerender(false);
  expect(actions.translateDub).not.toHaveBeenCalled();
});

it('never runs a paid/agent strategy or repeats the action on reopen', async () => {
  patch({ quality: 'agent' });
  const { result, unmount } = renderHook(() => useModel());
  await act(async () => {
    await result.current.start();
  });
  unmount();
  patch({ quality: 'fast' });
  renderHook(() => useModel());
  expect(actions.translateDub).not.toHaveBeenCalled();
});

it('keeps caption and recovery workflows in the advanced workspace', () => {
  setDubInputSelection({ captions: new File(['example'], 'clip.srt') });
  const { result } = renderHook(() => useModel());
  expect(result.current.available).toBe(false);
  act(() => {
    setDubInputSelection({ captions: undefined });
    patch({ recovery: 'transcribing' });
  });
  expect(result.current.simple).toBe(false);
});

it('remembers the advanced editor but allows a return to the simple view', () => {
  const page = renderHook(() => useModel());
  act(() => page.result.current.switchMode(true));
  page.unmount();
  const next = renderHook(() => useModel());
  expect(next.result.current.simple).toBe(false);
  act(() => next.result.current.switchMode(false));
  expect(next.result.current.simple).toBe(true);
});
