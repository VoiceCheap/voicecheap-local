"""No inference, model installation or network requests in these tests."""
import json
from pathlib import Path
import subprocess
import sys
import types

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


def test_file_only_preview_preserves_the_explicit_opt_out(monkeypatch, tmp_path):
    import importlib.util
    from unittest.mock import Mock

    spec = importlib.util.spec_from_file_location('voicecheap_first_voice', ROOT / 'scripts' / 'first_voice.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    render = Mock(return_value=0)
    monkeypatch.setattr(module, 'render_voice', render)
    output = tmp_path / 'take.wav'
    monkeypatch.setattr(sys, 'argv', [str(module.__file__), '--no-upgrade', '-o', str(output)])
    assert module.main() == 0
    render.assert_called_once_with(output, install_model=False, no_upgrade=True)
