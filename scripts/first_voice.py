"""Narrate an English script or a sample line with a local synthetic voice."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import wave

ROOT = Path(__file__).resolve().parents[1]
MODEL = "KittenML/kitten-tts-mini-0.8"
SAMPLE = "The last train left at midnight. I arrived at twelve oh one."
PRESET = "expr-voice-2-f"


@contextmanager
def _scratch_directory():
    work = tempfile.mkdtemp(prefix="voicecheap-first-")
    try:
        yield work
    finally:
        # Windows can finish closing a descendant's handles after the Job
        # leader exits. Never ignore a persistent lock or an unrelated error.
        for attempt in range(7):
            try:
                shutil.rmtree(work)
                break
            except PermissionError as exc:
                if getattr(exc, "winerror", None) not in (32, 33) or attempt == 6:
                    raise
                time.sleep(0.05 * 2**attempt)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--text-file", help="UTF-8 English script, or - for stdin. Omit for the demo sentence.")
    parser.add_argument("--json", action="store_true", help="Emit only machine-readable output on stdout.")
    parser.add_argument("--timeout", type=int, default=600, help="Local synthesis timeout in seconds (default: 600).")
    parser.add_argument("--install-model", action="store_true", help="Download the pinned KittenTTS English model (~82 MB) if missing")
    options = parser.add_mutually_exclusive_group()
    options.add_argument("--no-upgrade", action="store_true", help="Suppress the optional paid alternative without consuming its first-use marker")
    options.add_argument("--include-upgrade", action="store_true", help="Include the first successful delivery's optional_upgrade field with --json")
    parser.add_argument("--output", "-o", type=Path, help="New .wav file. Omit for a plan with no downloads or changes.")
    args = parser.parse_args()
    if args.timeout <= 0:
        parser.error("--timeout must be positive.")
    if args.include_upgrade and not args.json:
        parser.error("--include-upgrade requires --json.")
    if args.output is None:
        if args.json:
            print(json.dumps({"preview": True, "model": MODEL, "model_download_mb": 82,
                              "runtime": "uv and Python 3.11 dependencies (several GB on first setup)",
                              "terms": f"https://huggingface.co/{MODEL}", "preset": PRESET,
                              "input": "sample" if args.text_file is None else "script"}))
            return 0
        print(f"Preview: {MODEL} (~82 MB), CPU, preset {PRESET}.")
        print(f"Review the model terms at https://huggingface.co/{MODEL} before downloading.")
        print("Use -o sample.wav after setup. The checkout needs uv and Python 3.11 dependencies (several GB).")
        return 0
    output = args.output.expanduser().absolute()
    if output.suffix.lower() != ".wav" or not output.parent.is_dir() or os.path.lexists(output):
        parser.error("Choose a new .wav file in an existing folder.")

    text = SAMPLE
    if args.text_file is not None:
        try:
            if args.text_file == "-":
                text = sys.stdin.buffer.read().decode("utf-8-sig")
            else:
                script = Path(args.text_file).expanduser()
                if not script.is_file():
                    parser.error("Choose a readable UTF-8 text file.")
                text = script.read_text(encoding="utf-8-sig")
        except (OSError, UnicodeError):
            parser.error("Could not read the script as UTF-8.")
        if not text.strip() or "\x00" in text:
            parser.error("Provide a non-empty English text script.")

    return render_voice(output, install_model=args.install_model, no_upgrade=args.no_upgrade,
                        text=text, json_output=args.json, include_upgrade=args.include_upgrade, timeout=args.timeout)


def _publish_voice(output: Path, *, json_output: bool, include_upgrade: bool, no_upgrade: bool) -> None:
    """Keep the one-time message in the process verifying and delivering the WAV."""
    from voicestudio_cli.config import config_path
    from voicestudio_cli.upgrade import delivery_option

    with wave.open(str(output), "rb") as audio:
        frames = audio.getnframes()
        if not frames or audio.getframerate() <= 0:
            raise SystemExit("No audio frames in output.")
        audio.setpos(frames - 1)
        if len(audio.readframes(1)) != audio.getnchannels() * audio.getsampwidth():
            raise SystemExit("Incomplete audio file.")
        duration = frames / audio.getframerate()
    result = {"output": str(output), "bytes": output.stat().st_size, "duration_seconds": round(duration, 3)}
    args = argparse.Namespace(handler="voiceover", output_written=True, no_upgrade=no_upgrade,
                              json=json_output, include_upgrade=include_upgrade)
    if not json_output:
        print(f"Output: {output}\nVerified WAV · {duration:.1f} s", flush=True)
    option = delivery_option(result, args)
    try:
        if json_output:
            if option:
                result["optional_upgrade"] = option
            print(json.dumps(result), flush=True)
        elif option:
            print(f"Optional paid alternative · VoiceCheap web — {option['benefits']}. {option['url']}",
                  file=sys.stderr, flush=True)
    except BaseException:
        if option:  # This call exclusively created the marker. A broken pipe is not a delivery.
            try:
                config_path().with_name("upgrade-shown").unlink(missing_ok=True)
            except OSError:
                pass
        raise


def render_voice(output: Path, *, install_model: bool, resources: Path = ROOT,
                 binary: Path | None = None, no_upgrade: bool = False, text: str = SAMPLE,
                 json_output: bool = False, include_upgrade: bool = False, timeout: int = 600) -> int:
    """Share the actual first-run path with packaged installer verification."""
    command = [str(binary)] if binary else [sys.executable, str(ROOT / "bin/voicecheap")]
    sys.path[:0] = [str(resources / "backend"), str(ROOT / "cli")]
    from core.contained_subprocess import spawn_owned
    from core.local_storage import local_path, select_launch_storage
    from services.hf_revisions import revision_for, remember_revision
    from voicestudio_cli.transport import Client
    from voicestudio_cli.errors import CLIError

    # Constrain the preview to a public, fixed checkpoint and a synthetic voice.
    select_launch_storage()
    from core import config  # noqa: F401 - set Local cache defaults before importing the Hub
    from services.hf_cache_repair import hf_cache_home

    cache = Path(local_path(os.environ.get("OMNIVOICE_CACHE_DIR") or hf_cache_home()))
    if install_model:
        from huggingface_hub import snapshot_download
        revision = revision_for(MODEL)
        snapshot_download(MODEL, revision=revision, cache_dir=cache, token=False,
                          endpoint="https://huggingface.co", allow_patterns=["kitten_tts_mini_v0_8.onnx", "voices.npz", "config.json", "README.md"])
        remember_revision(MODEL, revision, str(cache))
    else:
        print("Using installed models only.", file=sys.stderr)

    with _scratch_directory() as work:
        env = os.environ.copy()
        env.update(VOICECHEAP_LOCAL_DATA_DIR=work, VOICECHEAP_LOCAL_CACHE_DIR=str(cache),
                   VOICECHEAP_LOCAL_FIRST_VOICE_SECRET=secrets.token_hex(32),
                   PYTHONIOENCODING="utf-8",
                   VOICECHEAP_LOCAL_ENV_FILE=str(Path(work) / "settings.env"),
                   HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                   OMNIVOICE_MCP_DISABLE="1", OMNIVOICE_PRELOAD_WATERMARK="0",
                   OMNIVOICE_BIND_HOST="127.0.0.1", PYTHONDONTWRITEBYTECODE="1")
        if no_upgrade:
            env["VOICECHEAP_LOCAL_NO_UPGRADE"] = "1"
        # No model or media selection is inherited from the working project.
        for key in ("OMNIVOICE_ENV_FILE", "OMNIVOICE_TTS_BACKEND",
                    "OMNIVOICE_KITTENTTS_MODEL", "OMNIVOICE_BACKEND_CMD", "OMNIVOICE_API_KEY",
                    "VOICECHEAP_LOCAL_API_KEY", "VOICECHEAP_LOCAL_URL"):
            env.pop(key, None)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        url = f"http://127.0.0.1:{port}"
        env["OMNIVOICE_PORT"] = env["VOICECHEAP_LOCAL_PORT"] = str(port)
        client = Client(url, timeout=1)
        with tempfile.TemporaryFile() as logs:
            # A venv's python.exe can be a launcher. Own the actual server
            # and its workers, so none can retain the temporary data lease.
            server = spawn_owned([sys.executable, "backend/main.py"], cwd=resources, env=env,
                                 stdin=subprocess.DEVNULL, stdout=logs, stderr=subprocess.STDOUT)
            try:
                deadline = time.monotonic() + 150
                while True:
                    if server.poll() is not None or time.monotonic() >= deadline:
                        raise SystemExit("Local startup failed. Check dependencies and run the desktop system check.")
                    try:
                        client.health()
                        break
                    except (CLIError, OSError):
                        time.sleep(.25)
                # Stream the snapshot over stdin. Never put the user's words in
                # a process listing or reopen a file after a long model download.
                # Only this parent can verify the file and publish the optional receipt.
                flags = ["--no-upgrade", "--json"]
                try:
                    result = subprocess.run(
                        [*command, "--url", url, "--timeout", str(timeout),
                         "voiceover", "--engine", "kittentts", "--preset", PRESET,
                         "--language", "English", "--text-file", "-", "-o", str(output), *flags],
                        input=text.encode("utf-8"), stdout=subprocess.PIPE,
                        env=env, timeout=timeout + 15, check=False,
                    )
                except subprocess.TimeoutExpired:
                    message = "Synthesis timed out. Check the output file, then shorten the script or increase --timeout."
                    print(json.dumps({"error": message}) if json_output else message, file=sys.stderr)
                    return 1
                if result.returncode:
                    return result.returncode
                _publish_voice(output, json_output=json_output, include_upgrade=include_upgrade,
                               no_upgrade=no_upgrade)
            finally:
                if server.poll() is None:
                    server.terminate()
                    try:
                        server.wait(12)
                    except subprocess.TimeoutExpired:
                        server.kill()
                        server.wait()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
