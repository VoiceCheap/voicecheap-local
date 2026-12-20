"""No inference, model installation or network requests in these tests."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import types
import wave
from unittest.mock import Mock

import pytest

ROOT = Path(__file__).resolve().parents[1]


def test_preview_is_stdlib_only_and_existing_files_are_never_replaced(tmp_path):
    command = [sys.executable, "-S", str(ROOT / "scripts" / "first_voice.py")]
    preview = subprocess.run(command, cwd=tmp_path, check=True, capture_output=True)
    assert b"KittenML/kitten-tts-mini-0.8" in preview.stdout
    assert not list(tmp_path.iterdir())
    output = tmp_path / "take.wav"
    output.write_bytes(b"keep")
    failed = subprocess.run([*command, "--install-model", "-o", str(output)], cwd=tmp_path, capture_output=True)
    assert failed.returncode == 2
    assert b"new .wav" in failed.stderr
    assert output.read_bytes() == b"keep"


def test_kitten_reads_pinned_files_without_a_mutable_main_branch(monkeypatch, tmp_path):
    import huggingface_hub
    from services.hf_revisions import revision_for
    from services.tts_backend import _kitten_local_model

    repo = "KittenML/kitten-tts-mini-0.8"
    fetched = []
    def fetch(model, *, filename, revision, local_files_only, cache_dir):
        assert model == repo and revision == revision_for(repo)
        assert local_files_only is True
        fetched.append(filename)
        return str(tmp_path / filename)
    (tmp_path / "config.json").write_text(json.dumps({"voice_aliases": {"A": "test"}}))
    class Model:
        def __init__(self, **options):
            self.options = options
        def generate(self):
            return "sound"
    monkeypatch.setattr(huggingface_hub, "hf_hub_download", fetch)
    monkeypatch.setitem(sys.modules, "kittentts.onnx_model", types.SimpleNamespace(KittenTTS_1_Onnx=Model))
    wrapper = _kitten_local_model(repo)
    assert wrapper.generate() == "sound"
    assert wrapper.model.options["voice_aliases"] == {"A": "test"}
    assert fetched == ["config.json", "kitten_tts_mini_v0_8.onnx", "voices.npz"]


@pytest.fixture
def first_voice():
    spec = importlib.util.spec_from_file_location('voicecheap_first_voice', ROOT / 'scripts' / 'first_voice.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_file_only_preview_preserves_the_explicit_opt_out(monkeypatch, tmp_path, first_voice):
    module = first_voice
    render = Mock(return_value=0)
    monkeypatch.setattr(module, 'render_voice', render)
    output = tmp_path / 'take.wav'
    monkeypatch.setattr(sys, 'argv', [str(module.__file__), '--no-upgrade', '-o', str(output)])
    assert module.main() == 0
    render.assert_called_once_with(output, install_model=False, no_upgrade=True, text=module.SAMPLE,
                                   json_output=False, include_upgrade=False, timeout=600)


def test_own_script_reaches_the_local_renderer(first_voice, monkeypatch, tmp_path):
    script = tmp_path / "voice over.txt"
    script.write_text("Let’s start here.", encoding="utf-8-sig")
    output = tmp_path / "audio.wav"
    render = Mock(return_value=0)
    monkeypatch.setattr(first_voice, "render_voice", render)
    monkeypatch.setattr(sys, "argv", ["first_voice.py", "--text-file", str(script), "--json",
                                       "--include-upgrade", "-o", str(output), "--timeout", "900"])
    assert first_voice.main() == 0
    render.assert_called_once_with(output, install_model=False, no_upgrade=False, text="Let’s start here.",
                                   json_output=True, include_upgrade=True, timeout=900)


def test_offer_follows_verification_and_survives_interrupted_output(first_voice, monkeypatch, tmp_path, capsys):
    monkeypatch.syspath_prepend(str(ROOT / "cli"))
    monkeypatch.setenv("VOICECHEAP_LOCAL_CONFIG", str(tmp_path / "config.json"))
    monkeypatch.delenv("VOICECHEAP_LOCAL_NO_UPGRADE", raising=False)
    marker = tmp_path / "upgrade-shown"
    audio = tmp_path / "sample.wav"
    flags = dict(json_output=True, include_upgrade=True, no_upgrade=False)
    with wave.open(str(audio), "wb") as stream:
        stream.setparams((1, 2, 24000, 0, "NONE", "NONE"))
        stream.writeframes(b"\x00\x40" * 24000)
    complete = audio.read_bytes()
    audio.write_bytes(complete[:-10])
    with pytest.raises(SystemExit, match="Incomplete"):
        first_voice._publish_voice(audio, **flags)
    assert not marker.exists()
    assert not capsys.readouterr().out
    audio.write_bytes(complete)
    with monkeypatch.context() as broken:
        broken.setattr(first_voice, "print", Mock(side_effect=BrokenPipeError), raising=False)
        with pytest.raises(BrokenPipeError):
            first_voice._publish_voice(audio, **flags)
    assert not marker.exists()
    first_voice._publish_voice(audio, **flags)
    receipt = json.loads(capsys.readouterr().out)
    assert receipt["optional_upgrade"]["paid"] and receipt["duration_seconds"] == 1
    first_voice._publish_voice(audio, **flags)
    assert "optional_upgrade" not in json.loads(capsys.readouterr().out)
    assert marker.exists()


@pytest.mark.parametrize("data", [b"", b"  \n", b"\xff", b"\x00content"])
def test_invalid_scripts_stop_before_model_install(first_voice, monkeypatch, tmp_path, data):
    script = tmp_path / "draft.txt"
    script.write_bytes(data)
    render = Mock()
    monkeypatch.setattr(first_voice, "render_voice", render)
    monkeypatch.setattr(sys, "argv", ["first_voice.py", "--text-file", str(script), "--install-model",
                                       "-o", str(tmp_path / "audio.wav")])
    with pytest.raises(SystemExit) as exc:
        first_voice.main()
    assert exc.value.code == 2
    render.assert_not_called()
    assert list(tmp_path.iterdir()) == [script]


def test_preview_never_needs_or_echoes_a_script(tmp_path):
    command = [sys.executable, "-S", str(ROOT / "scripts" / "first_voice.py")]
    preview = subprocess.run([*command, "--text-file", "never-open.txt", "--json"],
                             cwd=tmp_path, check=True, capture_output=True)
    plan = json.loads(preview.stdout)
    assert plan["input"] == "script"
    assert plan["model_download_mb"] == 82 and "several GB" in plan["runtime"]
    assert b"never-open" not in preview.stdout
    assert b"optional_upgrade" not in preview.stdout
    assert not list(tmp_path.iterdir())
    for flags in (["--include-upgrade"], ["--json", "--include-upgrade", "--no-upgrade"], ["--timeout", "0"]):
        error = subprocess.run([*command, *flags], cwd=tmp_path, capture_output=True)
        assert error.returncode == 2


@pytest.mark.parametrize("winerror, failures, attempts", [(32, 1, 2), (33, 8, 7), (5, 1, 1)])
def test_cleanup_retries_only_transient_windows_locks(
    monkeypatch, tmp_path, first_voice, winerror, failures, attempts
):
    locked = PermissionError("test lock")
    locked.winerror = winerror
    directory = str(tmp_path / "test-work")
    remove = Mock(side_effect=[locked] * failures + [None])
    monkeypatch.setattr(first_voice.tempfile, "mkdtemp", lambda **kwargs: directory)
    monkeypatch.setattr(first_voice.shutil, "rmtree", remove)
    monkeypatch.setattr(first_voice.time, "sleep", Mock())
    if attempts <= failures:
        with pytest.raises(PermissionError, match="test lock"):
            with first_voice._scratch_directory():
                pass
    else:
        with first_voice._scratch_directory() as work:
            assert work == directory
    assert remove.call_count == attempts
    assert all(call.args == (directory,) for call in remove.call_args_list)


@pytest.mark.parametrize("winerror, failures, attempts", [(5, 2, 3), (32, 12, 9), (87, 1, 1)])
def test_installed_profile_cleanup_waits_for_windows_dll_handles(
    monkeypatch, tmp_path, winerror, failures, attempts
):
    monkeypatch.syspath_prepend(str(ROOT / "scripts"))
    spec = importlib.util.spec_from_file_location("verify_installed", ROOT / "scripts/verify-installed.py")
    installer = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(installer)
    directory = Mock()
    directory.name = str(tmp_path / "vc-check-test")
    failure = PermissionError("locked library")
    failure.winerror = winerror
    directory.cleanup.side_effect = [failure] * failures + [None]
    monkeypatch.setattr(installer.tempfile, "TemporaryDirectory", Mock(return_value=directory))
    monkeypatch.setattr(installer.time, "sleep", Mock())
    if attempts <= failures:
        with pytest.raises(PermissionError, match="locked library"):
            with installer.disposable_profile():
                pass
    else:
        with installer.disposable_profile() as work:
            assert work == Path(directory.name)
    assert directory.cleanup.call_count == attempts
