"""Compatibility with the backend startup and shutdown scheduler."""
import asyncio
import threading
from types import SimpleNamespace
from unittest.mock import patch


def test_no_analytics_config_read_at_startup():
    from core import analytics

    with patch("pathlib.Path.read_text", side_effect=AssertionError("analytics read a file")) as read:
        analytics.record_startup_lifecycle(None, consent_revision=analytics.startup_consent_revision())
        read.assert_not_called()


def test_shutdown_tracks_each_running_analytics_worker(monkeypatch):
    import main
    from core import analytics

    entered, release = threading.Event(), threading.Event()
    crashes = []

    def blocked(crash_record, **kwargs):
        crashes.append(crash_record)
        entered.set()
        assert release.wait(5)

    monkeypatch.setattr(analytics, "record_startup_lifecycle", blocked)

    async def scenario():
        app = SimpleNamespace(state=SimpleNamespace())
        for crash in (None, {"uptime_hint_s": 30}):
            entered.clear()
            release.clear()
            main._start_analytics_lifecycle(app, crash)
            try:
                assert await asyncio.to_thread(entered.wait, 2)
                worker = app.state.analytics_worker
                waiter = asyncio.create_task(main._wait_for_analytics_thread(app))
                await asyncio.sleep(0.02)
                assert not waiter.done()
                assert not worker.done()
                release.set()
                await asyncio.wait_for(waiter, 2)
                assert worker.done() and not worker.cancelled()
            finally:
                release.set()
        assert crashes == [None, {"uptime_hint_s": 30}]

    asyncio.run(scenario())


def test_shutdown_cancels_unsubmitted_analytics(monkeypatch):
    import main
    from core import analytics

    calls = []
    monkeypatch.setattr(analytics, "record_startup_lifecycle", lambda *a, **kw: calls.append(a))

    async def scenario():
        app = SimpleNamespace(state=SimpleNamespace())
        main._start_analytics_lifecycle(app, None)
        await main._wait_for_analytics_thread(app)
        assert app.state.analytics_worker is None
        assert app.state.analytics_task.cancelled()
        assert calls == []

    asyncio.run(scenario())


def test_analytics_failure_is_non_fatal(monkeypatch):
    import main
    from core import analytics

    def broken(*a, **kw):
        raise OSError("disk unavailable")

    monkeypatch.setattr(analytics, "record_startup_lifecycle", broken)

    async def scenario():
        app = SimpleNamespace(state=SimpleNamespace())
        main._start_analytics_lifecycle(app, None)
        await app.state.analytics_task
        assert app.state.analytics_task.exception() is None

    asyncio.run(scenario())
