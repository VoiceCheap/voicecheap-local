"""Lifecycle hooks must not create IDs, update preferences or stage uninstall pings."""
from unittest.mock import patch

import pytest

from core import analytics


@pytest.mark.parametrize("existing", [False, True])
def test_local_startup_error_and_shutdown_never_touch_analytics_files(monkeypatch, tmp_path, existing):
    from core import config, prefs

    monkeypatch.setattr(config, "DATA_DIR", str(tmp_path))
    monkeypatch.setattr(prefs, "_PREFS_PATH", str(tmp_path / "prefs.json"))
    if existing:
        (tmp_path / "prefs.json").write_text('{"analytics_enabled":true,"installation_id":"old"}')
        (tmp_path / "analytics_info.json").write_text('{"fixture":"old"}')
    before = {p.name: p.read_bytes() for p in tmp_path.iterdir()}
    with patch("socket.socket.connect", side_effect=AssertionError("unexpected network")) as connect, \
            patch("threading.Thread.start", side_effect=AssertionError("unexpected worker")) as start:
        for enabled in (True, False):
            analytics.set_opted_in(enabled)
            analytics.record_startup_lifecycle(
                {"uptime_hint_s": 30}, consent_revision=analytics.startup_consent_revision(),
            )
            analytics.record_error_event("GPU_OOM", "fixture", "generate")
            analytics.sync_uninstall_ping_info()
            analytics.shutdown()
        connect.assert_not_called()
        start.assert_not_called()
    assert before == {p.name: p.read_bytes() for p in tmp_path.iterdir()}


def test_coarse_stage_strips_params_and_ids():
    from core.error_journal import _coarse_stage

    assert _coarse_stage("/api/generate/stream") == "generate"
    assert _coarse_stage("/api/projects/My%20Secret%20Client/rename") == "projects"
    assert _coarse_stage("/health?probe=1") == "health"
    assert _coarse_stage("") == ""
    assert _coarse_stage(None) == ""
