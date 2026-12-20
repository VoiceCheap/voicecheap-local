import type { CatalogueModel, ModelCatalogueResponse } from './model-catalogue-query';
import {
  performanceTiers,
  type PerformanceProfileState,
  type PerformanceTier,
} from '@/hooks/use-performance-profile';
import { modelDiskShortfall } from './model-disk-space';

const OMNIVOICE = 'k2-fsa/OmniVoice';
const WHISPER_BASE = 'Systran/faster-whisper-base';
const WHISPER_TURBO = 'deepdml/faster-whisper-large-v3-turbo-ct2';
const WHISPER_LARGE = 'Systran/faster-whisper-large-v3';
const MLX_WHISPER_LARGE = 'mlx-community/whisper-large-v3-mlx';
const SHERPA_TINY = 'csukuangfj/sherpa-onnx-whisper-tiny';
const SHERPA_PARAKEET = 'csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8';
const NLLB = 'facebook/nllb-200-distilled-600M';

export const performancePackRepos: Record<PerformanceTier, readonly string[]> = {
  fast: [OMNIVOICE, WHISPER_BASE, SHERPA_TINY],
  balanced: [OMNIVOICE, WHISPER_TURBO, SHERPA_TINY, SHERPA_PARAKEET],
  quality: [OMNIVOICE, WHISPER_LARGE, SHERPA_TINY, SHERPA_PARAKEET, NLLB],
  max: [OMNIVOICE, WHISPER_LARGE, SHERPA_TINY, SHERPA_PARAKEET, NLLB],
};

const acceleratedVariants: Readonly<Record<string, string>> = {
  [WHISPER_LARGE]: MLX_WHISPER_LARGE,
};

export interface PerformanceModelPack {
  tier: PerformanceTier;
  models: CatalogueModel[];
  missing: CatalogueModel[];
  totalGb: number;
  downloadGb: number;
}

/** Resolve a pack against the target catalogue so unsupported host models never download. */
export function resolvePerformanceModelPack(
  models: CatalogueModel[],
  tier: PerformanceTier,
): PerformanceModelPack {
  const byRepo = new Map(models.map((model) => [model.repo_id, model]));
  const selected = performancePackRepos[tier]
    .map((repoId) => {
      const accelerated = byRepo.get(acceleratedVariants[repoId] ?? '');
      return accelerated?.supported ? accelerated : byRepo.get(repoId);
    })
    .filter((model): model is CatalogueModel => Boolean(model?.supported));
  const missing = selected.filter((model) => !model.installed);
  return {
    tier,
    models: selected,
    missing,
    totalGb: selected.reduce((total, model) => total + model.size_gb, 0),
    downloadGb: missing.reduce((total, model) => total + model.size_gb, 0),
  };
}

/**
 * The pack to preselect: the preferred tier when its download fits the model
 * disk, else the largest smaller tier that fits, else the smallest tier.
 * Unknown free space keeps the preferred tier.
 */
export function largestFittingTier(
  models: CatalogueModel[],
  preferred: PerformanceTier,
  freeGb: number | null | undefined,
  headroomGb: number | null | undefined,
): PerformanceTier {
  const candidates = performanceTiers.slice(0, performanceTiers.indexOf(preferred) + 1).reverse();
  return (
    candidates.find((tier) => {
      const pack = resolvePerformanceModelPack(models, tier);
      return pack.models.length > 0 && !modelDiskShortfall(pack.downloadGb, freeGb, headroomGb);
    }) ?? performanceTiers[0]
  );
}

type Hardware = NonNullable<PerformanceProfileState['plan']>['hardware'] & { probe_ok?: boolean };

/** Match services/performance_budget.py:recommended_tier for a non-Auto profile. */
export function hardwareTier(hardware: Hardware): PerformanceTier {
  const ram = Math.round(hardware.ram_gb ?? 0);
  const vram = Math.round(hardware.vram_gb ?? 0);
  const threads = hardware.cpu_threads;
  if (hardware.probe_ok === false || !ram) return 'fast';
  if (hardware.device === 'mps') {
    if (ram >= 32) return 'max';
    if (ram >= 16) return 'quality';
    return ram >= 8 ? 'balanced' : 'fast';
  }
  if (vram >= 12 && ram >= 24) return 'max';
  if (vram >= 8 && ram >= 16) return 'quality';
  if (vram >= 4 && ram >= 12) return 'balanced';
  if (ram >= 32 && threads >= 16) return 'quality';
  return ram >= 16 && threads >= 8 ? 'balanced' : 'fast';
}

/** The backend reports Balanced even before the first choice. Only suggest a
 * different default on an empty machine, never over a custom profile. */
export function packSelection(
  { models, disk_free_gb, disk_headroom_gb }: ModelCatalogueResponse,
  profile: Pick<
    PerformanceProfileState,
    'global' | 'global_configured' | 'hardware_tier' | 'overrides' | 'plan'
  >,
) {
  const { global, plan } = profile;
  const activeTier = global === 'auto' ? plan?.resolved : global;
  const firstInstall =
    !models.some((model) => model.installed) && Object.keys(profile.overrides ?? {}).length === 0;
  if (
    !firstInstall ||
    (profile.global_configured && global !== 'auto') ||
    (global !== 'balanced' && global !== 'auto')
  ) {
    return { activeTier, tier: activeTier ?? 'balanced', recommended: null, firstInstall };
  }

  // Older backends only expose a hardware recommendation in Auto. Quality uses the
  // same weights as Max with less decoding work for everyday use.
  const automatic =
    global === 'auto' && plan?.resolved
      ? plan.resolved
      : (profile.hardware_tier ?? (plan?.hardware && hardwareTier(plan.hardware)));
  const daily = automatic === 'max' ? 'quality' : (automatic ?? 'balanced');
  const tier = largestFittingTier(models, daily, disk_free_gb, disk_headroom_gb);
  const pack = resolvePerformanceModelPack(models, tier);
  const fits = !modelDiskShortfall(pack.downloadGb, disk_free_gb, disk_headroom_gb);
  return { activeTier, tier, recommended: automatic && fits ? tier : null, firstInstall };
}
