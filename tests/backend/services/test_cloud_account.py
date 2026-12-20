"""Old launchers must not be able to activate a sync session."""
import importlib
import os
from unittest.mock import patch


def test_no_session_or_token_even_with_inherited_bridge():
    with patch.dict(os.environ, {
        "VOICESTUDIO_ACCOUNT_BRIDGE_URL": "http://127.0.0.1:8090",
        "VOICESTUDIO_ACCOUNT_BRIDGE_TOKEN": "fixture",
    }), patch("socket.socket.connect", side_effect=AssertionError("unexpected bridge request")) as connect:
        from services import cloud_account

        importlib.reload(cloud_account)
        assert cloud_account.session() is None
        assert cloud_account.access_token() is None
        assert cloud_account.access_token(fresh=True) is None
        assert "VOICESTUDIO_ACCOUNT_BRIDGE_URL" not in os.environ
        assert "VOICESTUDIO_ACCOUNT_BRIDGE_TOKEN" not in os.environ
        connect.assert_not_called()


def test_real_sync_service_stays_idle_on_start_focus_and_enable():
    import asyncio
    from unittest.mock import Mock

    import pytest
    from services.cloud_sync.client import CloudOff
    from services.cloud_sync.service import CloudSyncService

    store = Mock()
    factory = Mock(side_effect=AssertionError("unexpected client"))

    async def exercise():
        service = CloudSyncService(store=store, client_factory=factory)
        assert not await service.start()
        await service.nudge()
        with pytest.raises(CloudOff):
            await service.turn_on({"settings": True}, new_device=True)
        assert not service.view()["running"]
        assert not service.view()["enabled"]
        await service.stop()

    asyncio.run(exercise())
    factory.assert_not_called()
    assert not store.method_calls
