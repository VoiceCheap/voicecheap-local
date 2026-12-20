import { ModelLibrary, PerformanceModelPacks } from '@/features/settings/model-library';
import { ModelStoreShownContext } from '@/features/settings/model-list/model-store-context';
import { SetupRecovery } from './setup-recovery';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { DubPopWordmark } from '@/components/dubpop-wordmark';
import { Button } from '@/components/ui/button';
import { apiJson } from '@/lib/api/client';
import type { PreflightReport } from '@shared/api/setup-types';
import { SystemPreflight } from '@/features/settings/system-preflight';
import { SetupMediaEngine } from '@/features/settings/media-tools';
import { ModelSettings } from '@/features/settings/model-settings';
import { modelFamilies, type ModelFamily } from '@/features/settings/model-family';
import { MirrorSettings } from '@/features/settings/mirror-settings';
import { brandIcon } from '@/lib/brand';
import { cn } from '@/lib/utils';
import { appearanceScales, useAppearance } from '@/hooks/use-appearance';
import { isMac } from './bridge';
import { rememberSetupCompleted } from '@/lib/setup-progress';
import { CheckIcon } from 'lucide-react';
import { SettingsStepTitleContext } from '@/features/settings/settings-layout';
import type { ModelCatalogueResponse } from '@/features/settings/model-catalogue-query';

async function hasEmptyModelStore(signal: AbortSignal) {
  const [catalogue, installs] = await Promise.all([
    apiJson<ModelCatalogueResponse>('/models', { signal }),
    apiJson<{ jobs: unknown[] }>('/models/install/status', { signal }),
  ]);
  return (
    catalogue.total_installed_bytes === 0 &&
    Array.isArray(catalogue.models) &&
    catalogue.models.length > 0 &&
    catalogue.models.every((model) => model.installed === false && !model.incomplete) &&
    Array.isArray(installs.jobs) &&
    installs.jobs.length === 0
  );
}

export interface SetupStatus {
  models_ready: boolean;
  missing: { repo_id: string; label: string }[];
}
const steps = [
  'setup.system_check',
  'models.pack_title',
] as const;

/**
 * The first-run setup steps. Split from SetupGate and loaded on demand: a
 * returning user never sees them, so their settings panels stay out of the
 * startup bundle.
 */
export function SetupWizard({ onComplete }: { onComplete: () => void }) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const appearance = useAppearance();
  const [step, setStep] = useState(0);
  const [advanced, setAdvanced] = useState(false);
  const [family, setFamily] = useState<ModelFamily>('tts');
  const [enteringStudio, setEnteringStudio] = useState(false);
  const status = useQuery({
    queryKey: ['setup-status'],
    queryFn: ({ signal }) => apiJson<SetupStatus>('/setup/status', { signal }),
    refetchInterval: step === 1 ? 4000 : false,
    retry: 2,
  });
  const preflight = useQuery({
    queryKey: ['setup-preflight'],
    queryFn: ({ signal }) => apiJson<PreflightReport>('/setup/preflight', { signal }),
    enabled: step === 0,
    retry: false,
  });
  // The memory check describes full dubbing. A new user can still inspect the
  // editor without loading models. Never open the model packs on a failed check.
  const failures = preflight.data?.checks?.filter((check) => check.status === 'fail');
  const memoryOnly =
    step === 0 &&
    preflight.isSuccess &&
    !preflight.isFetching &&
    preflight.data.ok === false &&
    status.isSuccess &&
    status.data.models_ready === false &&
    failures?.length === 1 &&
    failures[0]?.id === 'ram';
  // models_ready describes only the required voice. A transcription model
  // can already be installed even when that flag is false.
  const store = useQuery({
    queryKey: ['setup-empty-model-store'],
    queryFn: ({ signal }) => hasEmptyModelStore(signal),
    enabled: memoryOnly,
    retry: false,
  });
  const withoutModels = memoryOnly && store.isSuccess && store.data && !store.isFetching;
  const canContinue = !enteringStudio && (step !== 0 || preflight.data?.ok || withoutModels);
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <header
        className={cn(
          'workspace-titlebar flex shrink-0 items-center gap-2 px-5',
          isMac() ? 'account-corner-safe pl-24' : 'native-controls-right',
        )}
      >
        <img src={brandIcon} alt="" className="size-6" />
        <h1 className="min-w-0 truncate text-sm font-medium">
          <DubPopWordmark />
        </h1>
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav className="grid shrink-0 grid-cols-2 gap-1 border-b border-border/50 bg-sidebar p-3 md:flex md:w-48 md:flex-col md:border-r md:border-b-0">
          {steps.map((label, index) => (
            <Button
              key={label}
              // #2940: a long single-word label (ru "Конфиденциальность") cannot wrap at a
              // space, so it hyphenates or breaks inside the sidebar and clamps to two lines;
              // the tooltip keeps the full label readable.
              title={t(label)}
              className="h-auto min-h-11 w-full min-w-0 justify-start whitespace-normal text-left"
              aria-current={index === step ? 'step' : undefined}
              variant={index === step ? 'secondary' : 'ghost'}
              disabled={index > step}
              onClick={() => setStep(index)}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'grid size-6 shrink-0 place-items-center rounded-full border border-border text-xs tabular-nums text-muted-foreground',
                  index === step && 'border-primary bg-primary text-primary-foreground',
                  index < step && 'border-transparent bg-muted text-foreground',
                )}
              >
                {index < step ? <CheckIcon className="size-3.5" /> : index + 1}
              </span>
              <span className="sr-only">{index + 1}.</span>
              <span
                data-setup-step-label
                className="line-clamp-2 min-w-0 flex-1 hyphens-auto [overflow-wrap:anywhere]"
              >
                {t(label)}
              </span>
            </Button>
          ))}
        </nav>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <main key={step} className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
            {/* Sections titled like the step (Privacy, the model packs) don't repeat it. */}
            <SettingsStepTitleContext.Provider value={t(steps[step])}>
              <div className="mx-auto max-w-3xl space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="min-w-0 flex-1 hyphens-auto text-lg font-semibold [overflow-wrap:anywhere]">
                    {t(steps[step])}
                  </h2>
                  <Button
                    className="h-auto min-h-8 max-w-full whitespace-normal py-1.5"
                    variant={advanced ? 'secondary' : 'outline'}
                    aria-pressed={advanced}
                    onClick={() => setAdvanced((value) => !value)}
                  >
                    {t('dub.advanced')}
                  </Button>
                </div>
                {advanced && (
                  <div
                    role="group"
                    aria-label={t('preferences.ui_scale')}
                    className="flex flex-wrap items-center gap-1"
                  >
                    <span className="mr-1 text-xs text-muted-foreground">
                      {t('preferences.ui_scale')}
                    </span>
                    {appearanceScales.map((scale) => (
                      <Button
                        key={scale}
                        size="sm"
                        variant={appearance.scale === scale ? 'secondary' : 'ghost'}
                        className="h-7 px-2 text-xs tabular-nums"
                        aria-pressed={appearance.scale === scale}
                        onClick={() => appearance.update({ scale })}
                      >
                        {scale}%
                      </Button>
                    ))}
                  </div>
                )}
                {step === 0 && (
                  <>
                    <SystemPreflight />
                    <SetupMediaEngine />
                    {preflight.data?.checks?.some(
                      (check) => check.id === 'network' && check.status !== 'pass',
                    ) && <MirrorSettings />}
                  </>
                )}
                {step === 1 && (
                  <>
                    <PerformanceModelPacks compact={!advanced} />
                    {advanced && (
                      <div className="space-y-4">
                        <ModelLibrary />
                        <div className="flex flex-wrap gap-1">
                          {modelFamilies.map((value) => (
                            <Button
                              key={value}
                              variant={family === value ? 'secondary' : 'ghost'}
                              size="sm"
                              onClick={() => setFamily(value)}
                            >
                              {t('engineSidebar.' + value)}
                            </Button>
                          ))}
                        </div>
                        {/* The store above lists every model; the family list
                          adds engines and choices without repeating rows. */}
                        <ModelStoreShownContext.Provider value>
                          <ModelSettings family={family} />
                        </ModelStoreShownContext.Provider>
                      </div>
                    )}
                    {Boolean(status.data?.missing?.length) && (
                      <p role="status" className="text-sm text-muted-foreground">
                        {t('setup.still_needed')}{' '}
                        {status.data?.missing?.map((model) => model.label).join(', ')}
                      </p>
                    )}
                  </>
                )}
                {step < 2 &&
                  (advanced ||
                    preflight.isError ||
                    preflight.data?.ok === false ||
                    status.isError) && <SetupRecovery />}
              </div>
            </SettingsStepTitleContext.Provider>
          </main>
          <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-border/50 p-4">
            <Button
              className="h-auto min-h-8 min-w-0 max-w-[45%] whitespace-normal py-1.5 text-center"
              variant="ghost"
              disabled={step === 0}
              onClick={() => setStep((value) => value - 1)}
            >
              {t('setup.back')}
            </Button>
            <Button
              className="h-auto min-h-8 min-w-0 max-w-[55%] whitespace-normal py-1.5 text-center"
              disabled={!canContinue}
              onClick={async () => {
                if (!withoutModels && step !== steps.length - 1) {
                  setStep((value) => value + 1);
                  return;
                }
                setEnteringStudio(true);
                try {
                  if (withoutModels) {
                    const latest = await store.refetch();
                    if (!latest.isSuccess || !latest.data) return;
                  }
                  // The model job can mark setup ready just before its library
                  // invalidations settle. Refresh both gates before handing off
                  // so the workspaces see the newly installed models.
                  await Promise.all([
                    queryClient.invalidateQueries({ queryKey: ['model-catalogue'] }),
                    queryClient.invalidateQueries({ queryKey: ['engines'] }),
                  ]);
                  rememberSetupCompleted();
                  onComplete();
                } finally {
                  setEnteringStudio(false);
                }
              }}
            >
              {withoutModels
                ? t('setup.open_without_models')
                : step === 0
                  ? t('setup.continue_ok')
                  : status.data?.models_ready
                    ? t('setup.enter_studio')
                    : i18n.language.startsWith('fr') ? 'Choisir plus tard' : 'Choose later'}
            </Button>
          </footer>
        </div>
      </div>
    </div>
  );
}
