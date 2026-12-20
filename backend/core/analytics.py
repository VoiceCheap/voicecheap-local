"""Compatibility with the local settings API and existing event call sites.

VoiceCheap Local has no analytics destination or installation identity. Ignore
old opt-ins without reading, creating or rewriting preferences or uninstall data.
Local usage statistics and crash journals have their own storage.
"""
from __future__ import annotations

import math
import re
from typing import Any, Optional


def startup_consent_revision() -> int:
    return 0


def _destination() -> dict:
    return {}


def enabled() -> bool:
    return False


def token_configured() -> bool:
    return False


def user_opted_in() -> bool:
    return False


def user_prompted() -> bool:
    # Unavailable builds should never ask the user to enable this feature.
    return True


def set_opted_in(enabled: bool) -> None:
    return None


def capture(
    event: str, properties: Optional[dict] = None, path: str = "/backend", *,
    consent_revision: Optional[int] = None,
) -> bool:
    return False


def capture_from_ui(event: str, properties: Optional[dict] = None, screen: Optional[str] = None) -> bool:
    return False


def record_startup_lifecycle(
    crash_record: Optional[dict] = None, *, consent_revision: Optional[int] = None,
) -> None:
    return None


def record_error_event(error_class: str, fingerprint: str, stage: str = "") -> None:
    return None


def sync_uninstall_ping_info() -> None:
    return None


def shutdown() -> None:
    return None


# Keep the existing allowlist for callers that sanitize local metadata.
_ALLOWED_PROPS: frozenset[str] = frozenset({
    "feature",
    "action",
    "outcome",
    "engine_id",        # which TTS/ASR engine (our identifier, not the user's)
    "language",         # e.g. "en" / "auto"
    "mode",             # clone | design
    "kind",             # profile kind
    "source",           # upload | url
    "input_type",       # video | audio
    "effect_preset",
    "error_type",       # exception CLASS name only — never the message
    "duration_seconds",
    "gen_time_seconds",
    "text_length",      # the LENGTH of the text. never the text.
    "has_profile",
    "stream",
    "app_version",
    "platform",
    # Lifecycle events (owner-sanctioned 2026-07-16). All values are from
    # closed sets or version strings — never messages, paths, or filenames.
    "from_version",     # app_updated: semver we upgraded from
    "to_version",       # app_updated: semver we upgraded to
    "exit_kind",        # app_crashed: closed-set label (e.g. "unclean_exit")
    "uptime_bucket",    # app_crashed: BUCKETED prior-run uptime, never raw seconds
    "error_class",      # error_occurred/app_crashed: locked taxonomy key (GPU_OOM, …)
    "stage",            # error_occurred: coarse pipeline stage / route head only
    "install_channel",  # installer | docker | source — closed set, never a path
})

#: A string property longer than this is refused outright — a belt-and-braces
#: guard so a stray free-text value can't ride in on an allowlisted key.
_MAX_STR_LEN = 64

#: The shape of an engine key (``omnivoice``, ``cosyvoice-3``). Anything else is dropped.
_ENGINE_ID_RE = re.compile(r"[a-z0-9][a-z0-9_.\-]{0,39}")


def sanitize_properties(properties: Optional[dict]) -> dict:
    """Drop every key not on the allowlist, and refuse long strings.

    Pure + exported so the guarantee is directly testable: this is what stops a
    future caller from leaking a take's text, a file path, or a voice name."""
    out: dict[str, Any] = {}
    for k, v in (properties or {}).items():
        if k not in _ALLOWED_PROPS:
            continue
        if isinstance(v, str) and len(v) > _MAX_STR_LEN:
            continue
        if k == "engine_id" and not (isinstance(v, str) and _ENGINE_ID_RE.fullmatch(v)):
            continue  # our engine keys only: never a path, a file name or typed text
        if isinstance(v, float) and not math.isfinite(v):
            continue
        if isinstance(v, (str, int, float, bool)):
            out[k] = v
    return out
