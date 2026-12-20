"""Filesystem boundary between VoiceCheap Local and upstream installations."""
import os
from pathlib import Path

_UPSTREAM = frozenset({
    "voicestudio", ".voicestudio", "voicestudio dev", "voicestudio-electron",
    "sh.voicestudio.mac", "com.voicestudio.desktop.dev", "omnivoice", ".omnivoice",
    "com.debpalash.omnivoice-studio", "com.voicestudio.desktop",
})
_STORAGE_KEYS = ("DATA_DIR", "ENV_FILE", "CACHE_DIR", "ENGINES_DIR")


def local_path(value: str) -> str:
    """Check both spellings before creating folders or probing writability."""
    path = Path(value).expanduser()
    for candidate in (path, path.resolve()):
        if _UPSTREAM.intersection(part.casefold() for part in candidate.parts):
            raise ValueError("Refusing to use upstream application storage")
    if any((p / ".voicestudio-data-identity.json").exists() for p in (path, path.parent)):
        raise ValueError("Refusing to use an upstream data directory")
    return value


def select_launch_storage() -> None:
    """Never import an upstream shell's data, cache or saved settings.

    The desktop passes its scoped selections through the fork's namespace.
    Only after this boundary may Local's own saved settings use internal keys.
    """
    for suffix in _STORAGE_KEYS:
        key = "OMNIVOICE_" + suffix
        selected = os.environ.get("VOICECHEAP_LOCAL_" + suffix, "").strip()
        os.environ.pop(key, None)
        if selected:
            os.environ[key] = local_path(selected)
    for key in ("HF_HOME", "HF_HUB_CACHE", "HUGGINGFACE_HUB_CACHE", "TORCH_HOME"):
        os.environ.pop(key, None)
