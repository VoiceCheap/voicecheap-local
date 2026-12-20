"""One fixed English line, through the local service and CLI."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
import os
from pathlib import Path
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
    parser.add_argument("--install-model", action="store_true", help="Download the pinned KittenTTS English model (~82 MB) if missing")
    parser.add_argument("--no-upgrade", action="store_true", help="Suppress the optional paid alternative without consuming its first-use marker")
    parser.add_argument("--output", "-o", type=Path, help="New .wav file. Omit for a plan with no downloads or changes.")
    args = parser.parse_args()
    if args.output is None:
        print(f"Preview: {MODEL} (~82 MB), CPU, preset {PRESET}.")
        print(f"Review the model terms at https://huggingface.co/{MODEL} before downloading.")
        print("Use -o sample.wav after setup. The checkout needs uv and Python 3.11 dependencies.")
        return 0
    output = args.output.expanduser().absolute()
    if output.suffix.lower() != ".wav" or not output.parent.is_dir() or os.path.lexists(output):
        parser.error("Choose a new .wav file in an existing folder.")

    return render_voice(output, install_model=args.install_model, no_upgrade=args.no_upgrade)


def render_voice(output: Path, *, install_model: bool, resources: Path = ROOT,
                 binary: Path | None = None, no_upgrade: bool = False) -> int:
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
                # The normal CLI enforces model terms, no overwrite and the optional web hint.
                result = subprocess.run(
                    [*command, "--url", url,
                     "voiceover", "--engine", "kittentts", "--preset", PRESET,
                     "--language", "English", SAMPLE, "-o", str(output)],
                    env=env, timeout=180, check=False,
                )
                if result.returncode:
                    return result.returncode
                with wave.open(str(output), "rb") as audio:
                    if audio.getnframes() == 0:
                        raise SystemExit("No audio frames in output.")
                    print(f"Verified WAV · {audio.getnframes() / audio.getframerate():.1f} s")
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
