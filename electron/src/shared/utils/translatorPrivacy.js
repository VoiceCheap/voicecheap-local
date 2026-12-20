export const LOCAL_OLLAMA_TRANSLATOR = 'ollama-local';
const ONLINE_PROVIDERS = ['google', 'deepl', 'mymemory', 'microsoft', 'openai'];
const OFFLINE_PROVIDERS = ['nllb', 'argos', 'libretranslate', LOCAL_OLLAMA_TRANSLATOR];
export function translatorPrivacy(provider) {
  return ONLINE_PROVIDERS.includes(provider)
    ? 'online'
    : OFFLINE_PROVIDERS.includes(provider)
      ? 'offline'
      : 'unknown';
}
