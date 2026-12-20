# Local contextual dubbing

**Ollama (Local, Contextual)** translates dialogue on the computer running the
VoiceCheap Local backend. You need a trusted local Ollama server and an
already installed chat model that supports structured JSON output. Check that
the model's own terms permit your intended use, including commercial use.
No account, API key, model download or global provider activation is required.

## Desktop setup

1. Open **Settings → Models → LLM → LLM Providers**. Select **Ollama (local)**,
   keep the base URL `http://localhost:11434/v1`, enter the exact installed
   model name and click **Save**. Leave the API key blank. The global active
   provider can stay unchanged.
2. In **Dubbing**, open a transcript, select the target language and optionally
   add project glossary terms. Open the picker immediately left of **Translate**
   and choose **Offline → Ollama (Local, Contextual)**. Fast is the only mode
   for this engine. Accuracy depends on your model, so no percentage is shown.
3. Click **Translate** or **Retranslate all**. Review the timing badges and edit
   any tight lines before generating speech.

The same selection is available under **Settings → Models → Translation**.
The picker checks configuration only. Ollama and its model are checked on
translation. The Privacy screen identifies this engine as **Offline only**.
If the engine is unavailable, check the **Dub translation** skill, the saved
address and the model name. `OMNIVOICE_LLM_BACKEND=off` disables the engine.

## What goes to Ollama

The backend reads only the existing Ollama address and model settings
(`OLLAMA_BASE_URL` and `OLLAMA_MODEL` take precedence). It accepts HTTP on
`127.0.0.1`, `[::1]` or `localhost` with an explicit port and optional `/v1`.
It pins `localhost` to IPv4 loopback, ignores environment proxies and rejects
redirects. Use an actual local daemon you control. A local forwarding proxy
can misrepresent where inference runs.

Before sharing dialogue, the engine calls `/api/show` with the model name
alone. Cloud names, remote model metadata and unrecognized model files are
refused. The first instruction in the generated Modelfile must reference a
local Ollama model blob. Some runtimes with other formats will be rejected.

Each nonblank line gets one sequential `/api/chat` request with the current
text, up to 400 characters from each adjacent line in the request, up to
16 matching glossary entries, languages, style, delivery and timing hints.
Retries of a subset only have the neighbors in that subset. No media, file
paths, job IDs, credentials or analytics are sent by this engine.

## Timing and failures

- The character goal uses the target language's estimated reading speed and
  the supplied slot, falling back to valid start and end times. Without a usable
  slot, the engine omits the goal. The model can miss it. Long translations
  stay intact for review. Timeline plans require a single target language.
- This is a single Fast pass. Cinematic, Autofit, automatic glossary extraction,
  reflection and condensation can use independently configured providers and
  are skipped. Agent is a separate workflow. This choice applies to translation
  only and leaves other tools and speech generation settings unchanged.
- An invalid reply preserves the source with a row error. A timeout or HTTP
  failure stops further calls, keeps completed translations and marks unfinished
  lines for retry. There is no fallback to another provider.

## Existing API

Use `provider: "ollama-local"` on `POST /dub/translate` to select this path
explicitly. With no provider, an explicit `TRANSLATE_PROVIDER` setting takes
precedence over the saved offline engine. Without either, the default is
Argos. A saved online provider alone requires an explicit choice.

Argos and NLLB remain available independently. NLLB still requires the
existing model license acceptance. Selecting Ollama grants no additional
rights to any model or output.
