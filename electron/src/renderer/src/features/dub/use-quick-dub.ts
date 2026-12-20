import { useStore } from '@tanstack/react-store';
import { useEffect, useRef, useState } from 'react';
import { useStickyOpen } from '@/hooks/use-sticky-open';
import { toast } from 'sonner';
import { describeError } from '@/lib/api/client';
import { dubInputSelection, submitDubInput, useDubProjectOpening } from './dub-input-selection';
import { dubProjectKey, dubSession, translateDub } from './dub-session';
import type { DubPageModel } from './use-dub-page-model';

type Intent = { project: string; language: string; engine?: string };

// Only a new file submitted here may continue into translation. Opening a
// saved project, importing captions, or changing the target never starts work.
export function isQuickLocal(model: DubPageModel) {
  const { session, provider } = model;
  return Boolean(
    provider?.category === 'offline' &&
    (provider.id === 'argos' || provider.id === 'nllb') &&
    session.quality === 'fast' &&
    !session.condenseSuggest &&
    !session.agentCli,
  );
}

export function useQuickDub(model: DubPageModel) {
  const [advanced, toggleAdvanced] = useStickyOpen('voicecheap.dub.advanced');
  const input = useStore(dubInputSelection, (state) => state);
  const opening = useDubProjectOpening();
  const { session, longform, code, guide, provider, batchTargets, busy, cancelling } = model;
  const [intent, setIntent] = useState<Intent | null>(null);
  const handoff = useRef<Intent | null>(null);
  const available = !(
    session.recovery ||
    session.error ||
    session.failure ||
    session.asrModelMissing ||
    session.inputIssue ||
    session.subtitleOnly ||
    session.skipTranscription ||
    session.narrationWanted ||
    session.narration?.enabled ||
    longform.active ||
    batchTargets.length > 1 ||
    input.captions ||
    input.translatedCaptions ||
    input.srtChoice ||
    input.narrationWanted ||
    (session.jobId && input.media && !input.submitting) ||
    (!busy && session.jobId && !session.segments.length) ||
    model.generationReview ||
    model.pasteTranslationOpen
  );
  const simple = available && !advanced;
  const project = dubProjectKey(session);

  function switchMode(nextAdvanced: boolean) {
    handoff.current = null;
    setIntent(null);
    if (advanced !== nextAdvanced) toggleAdvanced();
  }

  async function start() {
    if (
      !simple ||
      busy ||
      opening ||
      cancelling ||
      handoff.current ||
      !code ||
      !input.media ||
      input.submitting ||
      session.jobId ||
      dubSession.state !== session
    )
      return;
    const pending: Intent = { project: '', language: code, engine: provider?.id };
    handoff.current = pending;
    try {
      const completed = await submitDubInput(
        (file, captions, profile, options) => {
          if (captions || file !== input.media || dubSession.state.jobId) return false;
          const task = model.startUpload(file, undefined, profile, options);
          // File-only upload allocates the job synchronously before its first await.
          if (dubSession.state.jobId) pending.project = dubProjectKey(dubSession.state);
          return task;
        },
        () => false,
      );
      if (
        completed &&
        handoff.current === pending &&
        pending.project &&
        dubProjectKey(dubSession.state) === pending.project &&
        isQuickLocal(model)
      ) {
        setIntent(pending);
      }
    } catch (error) {
      toast.error(describeError(error));
    } finally {
      if (handoff.current === pending) handoff.current = null;
    }
  }

  function translate() {
    if (
      !simple ||
      busy ||
      opening ||
      cancelling ||
      guide.textReady ||
      !code ||
      !provider ||
      !model.translationReady ||
      !isQuickLocal(model) ||
      dubSession.state !== session
    )
      return;
    void translateDub(code, provider.id, { forGeneration: true, inlineProgress: true }).catch(
      (error) => toast.error(describeError(error)),
    );
  }

  const used = useRef<Intent | null>(null);
  useEffect(() => {
    if (!intent || used.current === intent) return;
    const valid =
      simple &&
      !busy &&
      !opening &&
      !cancelling &&
      session.phase === 'editing' &&
      session.segments.length > 0 &&
      project === intent.project &&
      code === intent.language &&
      provider?.id === intent.engine &&
      isQuickLocal(model) &&
      !guide.textReady;
    // Wait only for this job's language-pack check. Missing models, errors and
    // consent prompts always need an explicit action. Never retry by effect.
    if (valid && provider?.id === 'argos' && model.argosPacks.isLoading) return;
    used.current = intent;
    setIntent(null);
    if (valid) translate();
  }, [
    intent,
    simple,
    busy,
    opening,
    cancelling,
    session,
    project,
    code,
    provider,
    model,
    guide.textReady,
  ]);

  return { simple, available, start, translate, switchMode, pending: Boolean(intent), opening };
}
