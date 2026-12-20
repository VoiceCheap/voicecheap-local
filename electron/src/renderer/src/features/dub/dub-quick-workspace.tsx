import { useState } from 'react';
import {
  CheckCircle2Icon,
  LanguagesIcon,
  LoaderCircleIcon,
  SlidersHorizontalIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LanguagePicker } from '@/features/clone/language-picker';
import { languageOptions } from '@/lib/language-options';
import { TRANSLATION_TARGET_LABELS, translationTargetCode } from '@/lib/translation-targets';
import { DubActionsSlot } from './dub-actions-slot';
import { DubExportPanel } from './dub-export-panel';
import { DubGenerationReview } from './dub-generation-review';
import { dubTextForLanguage } from './dub-generation-request';
import { DubMonitor } from './dub-monitor';
import { DubQuickSource } from './dub-quick-source';
import { setDubTarget } from './dub-session';
import type { DubPageModel } from './use-dub-page-model';
import { isQuickLocal, type useQuickDub } from './use-quick-dub';

type QuickProps = {
  model: DubPageModel;
  flow: ReturnType<typeof useQuickDub>;
};

export function DubQuickWorkspace({ model, flow }: QuickProps) {
  const { t, session, landing, hasMonitor, busy, cancelling, code, target, guide, provider } =
    model;
  const [installing, setInstalling] = useState(false);
  const advanced = () => flow.switchMode(true);
  const language = languageOptions([target], model.i18n.language, t('languagePicker.auto'))[0]
    .label;
  const locked =
    busy || cancelling || flow.pending || flow.opening || model.installingArgosPacks || installing;
  const translate = t('dub.quick_translate_to', { language });
  const missing = provider?.id === 'argos' && model.missingArgosPacks.length > 0;
  const local = isQuickLocal(model);
  const openEditor = (
    <Button variant="outline" className="w-full" disabled={locked} onClick={advanced}>
      <SlidersHorizontalIcon />
      {t('dub.quick_advanced')}
    </Button>
  );

  if (landing)
    return (
      <section className="studio-scrollbar flex min-h-0 flex-1 flex-col items-center overflow-y-auto p-5">
        <div className="my-auto w-full max-w-lg space-y-4 py-4">
          <h2 className="text-center text-xl font-semibold tracking-tight">
            {t('dub.generate_dub')}
          </h2>
          <DubQuickSource
            local={local}
            model={model}
            onStart={() => void flow.start()}
            onAdvanced={advanced}
          />
        </div>
      </section>
    );

  const showProgress = busy || cancelling || flow.pending || flow.opening;
  return (
    <div className="@container/quick studio-scrollbar min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex min-h-full w-full max-w-5xl flex-col justify-center gap-6 p-5 @3xl/quick:flex-row @3xl/quick:items-center @3xl/quick:p-8">
        {hasMonitor && (
          <div className="w-full min-w-0 overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm @3xl/quick:flex-1 [&_[data-slot=dub-monitor-picture]_video]:max-h-[55vh]">
            <DubMonitor model={model} simple />
          </div>
        )}
        <section className="mx-auto w-full max-w-lg min-w-0 space-y-4 @3xl/quick:max-w-sm @3xl/quick:flex-1">
          <div className="space-y-1">
            <p className="truncate text-xs text-muted-foreground">{model.projectName}</p>
            <h2 className="text-xl font-semibold tracking-tight">
              {guide.audioReady ? t('dub.guide_export') : t('dubWorkspace.title')}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm font-medium">{t('dub.target_language')}</span>
            <LanguagePicker
              value={target}
              ariaLabel={t('dub.target_language')}
              options={TRANSLATION_TARGET_LABELS}
              disabled={locked}
              onValueChange={(value) => setDubTarget(value, translationTargetCode(value))}
              className="flex-1 justify-between border border-border bg-background"
            />
          </div>
          {showProgress && local && session.phase === 'transcribing' && (
            <p className="text-xs text-muted-foreground">{t('dub.quick_auto')}</p>
          )}
          {showProgress ? (
            <div className="overflow-hidden rounded-xl border bg-card">
              {busy ? (
                <DubActionsSlot model={model} />
              ) : (
                <div role="status" className="flex items-center gap-2 p-4 text-sm">
                  <LoaderCircleIcon className="size-4 animate-spin" />
                  {t('common.loading')}
                </div>
              )}
            </div>
          ) : !guide.textReady ? (
            !local || !code ? (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">{t('dub.guide_text_hint')}</p>
                {openEditor}
              </div>
            ) : missing ? (
              <Button
                className="w-full"
                disabled={locked}
                onClick={async () => {
                  setInstalling(true);
                  try {
                    await model.installArgosLanguagePacks();
                  } finally {
                    setInstalling(false);
                  }
                }}
              >
                {locked && <LoaderCircleIcon className="animate-spin" />}
                {t('modelMaintenance.install')} ·{' '}
                {model.missingArgosPacks
                  .map((p) => p.source_lang + ' → ' + p.target_lang)
                  .join(', ')}
              </Button>
            ) : model.translationReady ? (
              <Button size="lg" className="w-full" onClick={flow.translate} disabled={locked}>
                <LanguagesIcon />
                {translate}
              </Button>
            ) : (
              <div className="space-y-2">
                <p role="status" className="text-sm text-muted-foreground">
                  {model.argosPacks.isFetching ? t('common.loading') : model.translationBlock}
                </p>
                {openEditor}
              </div>
            )
          ) : guide.audioReady && code ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 rounded-xl border border-primary/20 bg-primary/5 p-4 text-sm font-medium">
                <CheckCircle2Icon className="size-4 text-primary" /> {t('dub.speech_ready')}
              </div>
              <DubExportPanel session={session} disabled={locked} quickTrack={code} />
            </div>
          ) : guide.nextStep === 'audio' && code ? (
            <div className="overflow-hidden rounded-xl border">
              <DubGenerationReview
                inline
                compact
                open
                session={session}
                targets={[{ lang: target, code }]}
                options={{}}
                readinessMessage={model.readinessMessage}
                onClose={() => {}}
                onFix={(id) => {
                  advanced();
                  model.openCueOptions(id);
                }}
                onConfirm={() => void model.executeGeneration()}
              />
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">
                {t('dub.guide_' + guide.nextStep + '_hint')}
              </p>
              {openEditor}
            </div>
          )}
          {!showProgress && code && guide.textReady && (
            <details className="rounded-xl border bg-card text-sm">
              <summary className="cursor-pointer p-3 font-medium">
                {t('dub.guide_text')} · {session.segments.length}
              </summary>
              <div className="studio-scrollbar max-h-52 space-y-2 overflow-auto px-3 pb-3 text-muted-foreground">
                {session.segments.map((line) => (
                  <p key={line.id}>{dubTextForLanguage(line, code)}</p>
                ))}
              </div>
            </details>
          )}
        </section>
      </div>
    </div>
  );
}
