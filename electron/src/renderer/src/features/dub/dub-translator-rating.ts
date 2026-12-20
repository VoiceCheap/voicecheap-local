import { LOCAL_OLLAMA_TRANSLATOR } from '@shared/utils/translatorPrivacy';

/**
 * Typical accuracy of each translator, a rough guide for choosing one: how
 * often its lines need no fixing in a dub, from community comparisons. Real
 * results vary by language pair, so the menu shows a tier first and the
 * number second, and calls it typical.
 */
const ENGINE_ACCURACY: Record<string, number | null> = {
  argos: 65,
  mymemory: 70,
  nllb: 80,
  google: 85,
  amazon: 86,
  microsoft: 87,
  'google-cloud': 88,
  deepl: 92,
  openai: 90,
  // The user supplies the model. There is no single accuracy figure for it.
  [LOCAL_OLLAMA_TRANSLATOR]: null,
};

/** A coding agent translates with the whole script and its glossary in view. */
export const AGENT_ACCURACY = 95;

export type AccuracyTier = 'best' | 'great' | 'good' | 'basic';

/** null means deliberately unrated, undefined means missing engine metadata. */
export function engineAccuracy(id: string): number | null | undefined {
  return ENGINE_ACCURACY[id];
}

export function accuracyTier(value: number): AccuracyTier {
  if (value >= 90) return 'best';
  if (value >= 80) return 'great';
  if (value >= 70) return 'good';
  return 'basic';
}

/** Tier colours, quiet enough for a menu: the bar fills, the word stays muted. */
export const TIER_BAR: Record<AccuracyTier, string> = {
  best: 'bg-success',
  great: 'bg-primary',
  good: 'bg-warning',
  basic: 'bg-muted-foreground/60',
};
