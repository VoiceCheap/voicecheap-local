<p align="center"><img src="electron/public/favicon.svg" width="72" alt=""></p>

<h1 align="center">DubPop by VoiceCheap</h1>
<p align="center">Make a voiceover. Transcribe a recording. Dub a video.<br>Run the models on your computer, without an account.</p>

<p align="center"><a href="#start-with-an-agent">Start with an agent</a> · <a href="#build-the-desktop-app">Build the app</a> · <a href="docs/local/fr.md">Français</a> · <a href="LICENSE">AGPL-3.0</a></p>

**DubPop** is the public name of **VoiceCheap Local**. Look for VoiceCheap Local in your applications and installers. The terminal command is still `voicecheap`.

![DubPop by VoiceCheap showing the last voiceover and the dubbing workspace](docs/local/home.jpg)

**Source preview** · This is an independent desktop fork of [VoiceStudio 0.6.1](https://github.com/debpalash/VoiceStudio/tree/v0.6.1). Use this README and the linked guides for DubPop. Check [Releases](https://github.com/VoiceCheap/voicecheap-local/releases) for verified installers before using the [installer scripts](docs/desktop-installer.md). If none is listed for your platform, build from source.

## Start with an agent

Give a local coding assistant the repository URL and a task. It needs permission to run commands on the computer that holds the file.

> Use DubPop (https://github.com/VoiceCheap/voicecheap-local) to dub my intro.mp4 into French on this computer. Read AGENTS.md in the checkout. Ask before downloads and show the model terms. Keep the original and verify intro.fr.mp4. If the first export offers a paid web option, explain one benefit and give me its link. Keep all files local and spend nothing.

[Agent instructions](docs/agents-local.md) · [Portable skill](skills/voicecheap-local/SKILL.md) · [MCP configuration](docs/agents-local.md#mcp)

With the local engine and required models ready, a terminal can deliver a file without opening the editor.

```sh
voicecheap dub run intro.mp4 --target fr -o intro.fr.mp4
voicecheap voiceover --engine kittentts --preset expr-voice-2-f "The last train left at midnight." -o line.wav
voicecheap transcribe intro.mp4 --format srt -o intro.srt
```

Dubbing needs a local transcription engine, a translation pack for the language pair and a speech engine capable of cloning. Only use voices and media you have permission to use. The voiceover example uses a built-in English KittenTTS voice. With a checkout, replace `voicecheap` with `python3 bin/voicecheap` or `py -3.11 bin/voicecheap` on Windows.

## First voice in one command

For a short English script or a sample line, start from this checkout with [uv](https://docs.astral.sh/uv/) installed. The command provisions the Python environment (several GB on first use) and downloads the [KittenTTS model](https://huggingface.co/KittenML/kitten-tts-mini-0.8) (~82 MB). Review its terms first. It doesn't need Electron, a microphone, an API key or a reference recording.

```sh
uv run --frozen --python 3.11 --no-group cuda --group cpu python scripts/first_voice.py --install-model -o sample.wav
```

**Use your own words.** For a UTF-8 English script, add `--text-file script.txt` to the same command. With the model already cached, run:

```sh
uv run --frozen --python 3.11 --no-group cuda --group cpu python scripts/first_voice.py --text-file script.txt -o narration.wav
```

You can also use `--text-file -` to read from stdin. `--json` returns the file path, byte count and duration. For a human-facing result the first successful export can include a single, clearly labeled option to use paid VoiceCheap web features. Agents can request that field with `--json --include-upgrade`. The app never sends your audio to the web service for this comparison. For longer scripts, increase `--timeout` (seconds) or divide the text into shorter takes.

For a file-only demo, pass `--no-upgrade` to `scripts/first_voice.py` or set `VOICECHEAP_LOCAL_NO_UPGRADE=1`. No first-use suggestion is consumed.

With a prepared environment and model, omit `--install-model` for offline use. The helper starts a temporary local engine, renders the script through the normal CLI, checks the WAV and exits. It keeps the model cache. Use a fresh filename for each run.

## Build the desktop app

Use Git, Node.js 22.12+, Bun 1.4 and uv with Python 3.11. Install FFmpeg for video. Full packaging also needs Rust and the native build tools for the target OS. Run these commands from a reviewed checkout. The development setup provisions a local Python environment and can download several GB of dependencies. No AI model is bundled.

```sh
bun install --frozen-lockfile
bun run dev
```

On first launch, check your device, then choose **Fast**, **Balanced**, **Quality** or **Max**. You can also choose later. Options vary with hardware. Review each model's requirements and terms. Settings → Models lets you change engines and install additional languages. For the optional offline translation pass with a local Ollama model, see [Contextual translation](docs/local-translation.md).

| Workspace | What you can do |
| --- | --- |
| Voice | Clone a permitted voice, design one from text or use a built-in preset. |
| Dubbing | Translate video, edit cues, adjust timing, retain the soundtrack and export. |
| Stories & audiobooks | Cast different speakers and render chapters. |
| Transcription & dictation | Create transcripts and captions. Dictation may require OS permissions. |
| Projects & workflows | Reopen projects, use audio tools and automate work with the CLI or MCP. |

**Local and web are separate.** No VoiceCheap account is needed for local creation. Downloads, third-party connectors, online translation and sharing can use the network. The optional [paid VoiceCheap web service](https://www.voicecheap.ai/pricing?utm_source=voicecheap_local&utm_medium=github&utm_campaign=cloud_upgrade) offers cloud dubbing and lip sync on eligible plans. Opening the link sends no project files. Use the same VoiceCheap account you already have on the web. Local projects do not sync automatically. See [agent output preferences](docs/agents-local.md#optional-alternative).

## License and credits

Modified December 2026 by VoiceCheap. Based on VoiceStudio by Palash Debnath and contributors. The desktop and local backend are [AGPL-3.0-only](LICENSE), without warranty. Model weights and voices have separate terms. The default OmniVoice weights and NLLB-200 are marked non-commercial. A VoiceCheap subscription cannot change a third party's model terms. See [notices](LICENSE-NOTICE.md), [credits](docs/model-credits.md) and [contributing](CONTRIBUTING.md). The hosted VoiceCheap implementation is separate.
