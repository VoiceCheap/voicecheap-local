"""No legacy preferences, environment settings or UI calls can enable analytics."""
import os
from unittest.mock import patch

from core import analytics


def test_unavailable_even_with_consent_and_runtime_overrides(monkeypatch, tmp_path):
    from core import prefs

    saved = tmp_path / "prefs.json"
    original = b'{"analytics_enabled":true,"analytics_prompted":false,"other":"keep"}'
    saved.write_bytes(original)
    monkeypatch.setattr(prefs, "_PREFS_PATH", str(saved))
    monkeypatch.setenv("SUPERMETRY_SITE_ID", "legacy123")
    monkeypatch.setenv("SUPERMETRY_HOST", "https://collector.invalid")
    monkeypatch.setenv("SUPERMETRY_APP_URL", "https://app.invalid")
    monkeypatch.setenv("OMNIVOICE_ANALYTICS_DISABLED", "0")
    with patch("socket.socket.connect", side_effect=AssertionError("unexpected network")) as connect, \
            patch("threading.Thread.start", side_effect=AssertionError("unexpected worker")) as start:
        for enabled in (True, False, True):
            analytics.set_opted_in(enabled)
            assert not analytics.enabled()
            assert not analytics.user_opted_in()
            assert not analytics.token_configured()
            assert analytics.user_prompted()
            assert analytics._destination() == {}
            assert not analytics.capture("app_installed")
            assert not analytics.capture_from_ui("pageview", {"text": "private"}, "view:home")
            assert not analytics.capture_from_ui("generated", {"engine_id": "omnivoice"})
        analytics.shutdown()
        connect.assert_not_called()
        start.assert_not_called()
    assert saved.read_bytes() == original


def test_allowlist_drops_anything_that_could_carry_user_content():
    dirty = {
        # The things that must NEVER leave:
        "text": "my private script about a confidential merger",
        "audio_path": "/Users/someone/voice.wav",
        "voice_name": "Grandma's voice",
        "profile_name": "Client - Acme Corp",
        "email": "a@b.com",
        "prompt": "secret",
        # The things that may:
        "engine_id": "omnivoice",
        "language": "en",
        "text_length": 120,
        "has_profile": True,
        "duration_seconds": 3.4,
        "error_type": "RuntimeError",
    }
    clean = analytics.sanitize_properties(dirty)

    assert clean == {
        "engine_id": "omnivoice",
        "language": "en",
        "text_length": 120,
        "has_profile": True,
        "duration_seconds": 3.4,
        "error_type": "RuntimeError",
    }
    blob = repr(clean)
    assert "confidential merger" not in blob
    assert "/Users/" not in blob
    assert "Grandma" not in blob


def test_a_long_string_is_refused_even_on_an_allowlisted_key():
    """Belt and braces: free text must not ride in on a legitimate key."""
    clean = analytics.sanitize_properties({"language": "x" * 500, "engine_id": "omnivoice"})
    assert "language" not in clean
    assert clean == {"engine_id": "omnivoice"}


def test_sanitize_handles_none_and_empty():
    assert analytics.sanitize_properties(None) == {}
    assert analytics.sanitize_properties({}) == {}


def test_frontend_allowlist_mirrors_backend():
    """LOCKED: the frontend ALLOWED_PROPS (utils/analytics.ts) and the backend
    _ALLOWED_PROPS must be the SAME set — otherwise one side can send what the
    other promised to drop. Extending either list means extending both, and
    re-answering "could this ever hold something the user typed, recorded, or
    named?" for the new key."""
    import re

    ts_path = os.path.join(
        os.path.dirname(__file__), "..", "electron", "src", "shared", "utils", "analytics.ts"
    )
    with open(ts_path, encoding="utf-8") as f:
        src = f.read()
    m = re.search(r"ALLOWED_PROPS\s*=\s*new Set\(\[(.*?)\]\)", src, re.S)
    assert m, "ALLOWED_PROPS Set not found in electron/src/shared/utils/analytics.ts"
    frontend = set(re.findall(r"'([a-z_]+)'", m.group(1)))
    assert frontend == set(analytics._ALLOWED_PROPS)


def test_engine_id_must_look_like_an_engine_identifier():
    """engine_id is for our engine keys only; a path or a typed name is dropped."""
    for bad in ("My Cool Voice", "/home/me/model.bin", "C:\\Users\\me", "a b", "", "x" * 41):
        assert "engine_id" not in analytics.sanitize_properties({"engine_id": bad})
    for good in ("omnivoice", "indextts2", "cosyvoice-3", "faster_whisper", "qwen3.tts"):
        assert analytics.sanitize_properties({"engine_id": good}) == {"engine_id": good}
