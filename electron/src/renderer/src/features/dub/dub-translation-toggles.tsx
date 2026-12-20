import type { TranslationEngine } from '@/features/settings/translation-settings';
import { LOCAL_OLLAMA_TRANSLATOR } from '@shared/utils/translatorPrivacy';

type ToggleKey = 'autoGlossary' | 'reflectPass' | 'condenseSuggest';
export interface ToggleRow {
  key: ToggleKey;
  label: string;
  help: string;
  fallback: boolean;
}

const LLM_ROWS: ToggleRow[] = [
  {
    key: 'autoGlossary',
    label: 'dub.auto_glossary_label',
    help: 'dub.auto_glossary_title',
    fallback: true,
  },
  { key: 'reflectPass', label: 'dub.reflect_label', help: 'dub.reflect_title', fallback: true },
];
const CONDENSE: ToggleRow = {
  key: 'condenseSuggest',
  label: 'dub.condense_label',
  help: 'dub.condense_title',
  fallback: false,
};

/** The refinements an engine offers: the LLM provider adds a glossary and a reflect pass. */
export function translationToggleRows(provider?: TranslationEngine): ToggleRow[] {
  if (provider?.id === LOCAL_OLLAMA_TRANSLATOR) return [];
  return provider?.id === 'openai' ? [...LLM_ROWS, CONDENSE] : [CONDENSE];
}
