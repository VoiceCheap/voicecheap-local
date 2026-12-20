"""Public diagnostic entry points must be inert even after an upstream install."""
import json
import sys
import threading
from unittest.mock import patch

import pytest


@pytest.mark.parametrize("managed", [True, False])
@pytest.mark.parametrize("kill_switch", ["0", "1"])
def test_no_worker_grants_or_disk_changes(monkeypatch, tmp_path, managed, kill_switch):
    from core import config, diagnostic_reports as reports, prefs

    directory = tmp_path / "diagnostics"
    directory.mkdir()
    epoch = "a" * 32
    (directory / "consent.json").write_text(json.dumps({
        "version": 1, "enabled": True, "epoch": epoch, "profile_id": "install_" + "b" * 32,
    }))
    (directory / "session.json").write_text('{"existing":true}')
    (directory / "outbox.json").write_text('[{"keep":true}]')
    (tmp_path / "prefs.json").write_text('{"diagnostics_enabled":true,"analytics_enabled":true}')
    before = {p: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}
    monkeypatch.setattr(config, "DATA_DIR", str(tmp_path))
    monkeypatch.setattr(prefs, "_PREFS_PATH", str(tmp_path / "prefs.json"))
    monkeypatch.setenv("SUPERMETRY_APP_ID", "fixture123")
    monkeypatch.setenv("SUPERMETRY_INGEST_KEY", "smk_" + "a" * 39)
    monkeypatch.setenv("SUPERMETRY_APP_HOST", "https://collector.invalid")
    monkeypatch.setenv("SUPERMETRY_DIAGNOSTICS_SESSION_PINGS", "1")
    monkeypatch.setenv("OMNIVOICE_DIAGNOSTICS_DISABLED", kill_switch)
    if managed:
        monkeypatch.setenv("OMNIVOICE_DIAGNOSTICS_DIR", str(directory))
    else:
        monkeypatch.delenv("OMNIVOICE_DIAGNOSTICS_DIR", raising=False)
    initial_hooks = (sys.excepthook, threading.excepthook)
    with patch("socket.socket.connect", side_effect=AssertionError("unexpected network")) as connect, \
            patch("threading.Thread.start", side_effect=AssertionError("unexpected worker")) as start:
        reports.initialize()
        assert reports._reporter is None
        assert reports.status() == {
            "enabled": False, "available": False, "opted_in": False, "prompted": False,
            "externally_managed": managed, "grant_epoch": None, "pending_count": 0, "dropped_count": 0,
        }
        for enabled in (True, False):
            if managed:
                with pytest.raises(reports.ConsentExternallyManaged):
                    reports.set_opted_in(enabled)
            else:
                assert reports.set_opted_in(enabled) == reports.status()
        with pytest.raises(ValueError):
            reports.set_opted_in("true")
        assert reports.observe_grant() is None
        assert not reports.capture_failure("generation", error=ValueError("private"))
        assert not reports.capture_from_ui({
            "source": "renderer", "category": "operation_failed", "expected_epoch": epoch,
        })
        with pytest.raises(ValueError):
            reports.capture_from_ui({"source": "renderer", "message": "private"})
        reports.prepare_shutdown()
        reports.shutdown()
        start.assert_not_called()
        connect.assert_not_called()
    assert initial_hooks == (sys.excepthook, threading.excepthook)
    assert before == {p: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}


@pytest.mark.parametrize("host", ["https://collector.invalid", "http://127.0.0.1:8000", "http://[::1]:8000"])
def test_neither_transport_has_an_http_sender_even_with_explicit_destinations(host):
    from core.analytics_transport import SupermetryTransport
    from core.diagnostic_app_transport import AppDiagnosticTransport

    destination = {"site": "fixture", "app_id": "fixture", "host": host, "appUrl": "https://app.invalid"}
    with patch("socket.getaddrinfo", side_effect=AssertionError("unexpected DNS")) as lookup, \
            patch("socket.socket.connect", side_effect=AssertionError("unexpected network")) as connect, \
            patch("threading.Thread.start"):
        for cls, payload in [(SupermetryTransport, b"{}"), (AppDiagnosticTransport, [])]:
            transport = cls(destination, lambda: True)
            try:
                with pytest.raises(PermissionError, match="disabled"):
                    transport._send(payload)
            finally:
                transport.shutdown()
        lookup.assert_not_called()
        connect.assert_not_called()


def test_settings_endpoints_return_disabled_state_and_discard_events(monkeypatch):
    from api.routers import settings
    from fastapi import HTTPException

    monkeypatch.delenv("OMNIVOICE_DIAGNOSTICS_DIR", raising=False)
    analytics = settings.get_analytics()
    diagnostics = settings.get_diagnostics()
    for state in (analytics, diagnostics):
        assert not state["available"] and not state["enabled"] and not state["opted_in"]
    assert analytics["prompted"] and not diagnostics["prompted"]
    assert settings.set_analytics(settings._AnalyticsBody(enabled=True)) == analytics
    assert settings.set_diagnostics(settings._DiagnosticsBody(enabled=True)) == diagnostics
    assert settings.post_analytics_event(settings._UiEventBody(event="pageview", screen="view:home")) == {"sent": False}
    assert settings.post_diagnostic_event(settings._DiagnosticInput(
        source="renderer", category="operation_failed", expected_epoch="a" * 32,
    )) == {"sent": False}
    with pytest.raises(HTTPException) as bad_event:
        settings.post_diagnostic_event(settings._DiagnosticInput(source="renderer", category="free text"))
    assert bad_event.value.status_code == 422
    monkeypatch.setenv("OMNIVOICE_DIAGNOSTICS_DIR", "managed")
    with pytest.raises(HTTPException) as desktop:
        settings.set_diagnostics(settings._DiagnosticsBody(enabled=True))
    assert desktop.value.status_code == 409


def test_local_settings_http_never_issues_a_grant_or_accepts_old_ones(monkeypatch, tmp_path):
    from api.routers.settings import router
    from core import prefs
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    monkeypatch.delenv("OMNIVOICE_API_KEY", raising=False)
    monkeypatch.delenv("OMNIVOICE_DIAGNOSTICS_DIR", raising=False)
    saved = tmp_path / "prefs.json"
    old = "a" * 32
    original = json.dumps({
        "diagnostics_enabled": True, "analytics_enabled": True, "diagnostics_epoch": old,
    }).encode()
    saved.write_bytes(original)
    monkeypatch.setattr(prefs, "_PREFS_PATH", str(saved))
    app = FastAPI()
    app.include_router(router)
    with TestClient(app, base_url="http://127.0.0.1", client=("127.0.0.1", 50000)) as client:
        for path in ("/api/settings/analytics", "/api/settings/diagnostics"):
            initial = client.get(path).json()
            assert not initial["available"] and not initial["opted_in"] and not initial["enabled"]
            assert initial.get("grant_epoch") is None
            for enabled in (False, True):
                result = client.put(path, json={"enabled": enabled})
                assert result.status_code == 200 and result.json() == initial
        event = {"category": "operation_failed", "source": "renderer", "expected_epoch": old}
        assert client.post("/api/settings/diagnostics/event", json=event).json() == {"sent": False}
        assert client.post("/api/settings/analytics/event", json={"event": "pageview", "screen": "view:home"}).json() == {"sent": False}
    assert saved.read_bytes() == original
