"""No desktop account bridge in VoiceCheap Local.

Keep the sync service idle, even if an old launcher provides a live capability.
Consume inherited bridge variables so tools and engine subprocesses cannot use
them. No request is made, including to a loopback service.
"""
from __future__ import annotations

import os

os.environ.pop("VOICESTUDIO_ACCOUNT_BRIDGE_URL", None)
os.environ.pop("VOICESTUDIO_ACCOUNT_BRIDGE_TOKEN", None)


def access_token(fresh: bool = False) -> str | None:
    return None


def session() -> dict | None:
    return None
