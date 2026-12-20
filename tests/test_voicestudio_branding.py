"""VoiceCheapStudio desktop branding, VoiceCheap Local distribution and upstream contracts."""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
import tomllib
import xml.etree.ElementTree as ET
from pathlib import Path

import pytest
from packaging.version import Version


ROOT = Path(__file__).resolve().parents[1]
PACKAGE = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
DESKTOP = json.loads((ROOT / "electron/package.json").read_text(encoding="utf-8"))
PROJECT = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]
REPO_URL = "https://github.com/VoiceCheap/voicecheap-local"
UPSTREAM_URL = "https://github.com/debpalash/VoiceStudio"
requires_mobile = pytest.mark.skipif(
    not (ROOT / "mobile").exists(),
    reason="Desktop-only fork excludes the optional upstream mobile tree and its build workflow",
)


def test_desktop_version_matches_python_metadata_and_backend() -> None:
    from core.version import APP_VERSION, _fallback_version, _source_version

    # Electron uses SemVer (0.1.0-beta.1), Python uses PEP 440 (0.1.0b1).
    desktop_version = Version(PACKAGE["version"])
    assert Version(PROJECT["version"]) == desktop_version
    lock = tomllib.loads((ROOT / "uv.lock").read_text(encoding="utf-8"))
    (local_package,) = [p for p in lock["package"] if p["source"].get("editable") == "."]
    assert local_package["name"] == PROJECT["name"]
    assert Version(local_package["version"]) == desktop_version

    # Electron ships the source backend with its manifest. Even without installed
    # metadata it must resolve that manifest, never the frozen upstream literal.
    builder = (ROOT / "electron/electron-builder.config.mjs").read_text(encoding="utf-8")
    for name in ("pyproject.toml", "uv.lock"):
        assert f"from: '../{name}', to: '{name}'" in builder
    assert _source_version() == PROJECT["version"]
    assert APP_VERSION == _fallback_version() == PROJECT["version"]


def test_voicecheapstudio_preserves_voicecheap_local_identity() -> None:
    visible_files = ("electron/build/Info.plist", "electron/src/renderer/index.html")
    product_name = json.loads((ROOT / "config/app.json").read_text(encoding="utf-8"))["productName"]
    assert product_name == "VoiceCheap Local"
    for path in visible_files:
        text = (ROOT / path).read_text(encoding="utf-8")
        assert "__APP_PRODUCT_NAME__" in text, path
        assert "OmniVoice needs" not in text, path
        assert "OmniVoice may" not in text, path
        assert "OmniVoice Gallery" not in text, path

    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    introductions = (
        "README.md", "docs/local/fr.md", "AGENTS.md",
        "docs/agents-local.md", "skills/voicecheap-local/SKILL.md",
    )
    for path in introductions:
        intro = (ROOT / path).read_text(encoding="utf-8").split("## ", 1)[0]
        title = '<h1 align="center">VoiceCheapStudio</h1>' if path == "README.md" else "# VoiceCheapStudio"
        if path == "docs/agents-local.md":
            title = "# Use VoiceCheapStudio with an agent"
        assert title in intro.splitlines() and product_name in intro, path
        assert "`voicecheap`" in intro, path
    assert "[copyright and original source](LICENSE-NOTICE.md)" in readme
    for page in (*introductions, "docs/desktop-installer.md"):
        text = (ROOT / page).read_text(encoding="utf-8")
        assert "VoiceStudio" not in text and "Yupcha" not in text, page
    assert "Based on VoiceStudio" not in readme
    assert "[AGPL-3.0-only](LICENSE)" in readme
    assert "**OmniVoice** (default)" not in readme


def test_source_and_upstream_credits_are_available_from_the_desktop() -> None:
    notice = (ROOT / "LICENSE-NOTICE.md").read_text(encoding="utf-8")
    assert f"({REPO_URL})" in notice
    assert f"[VoiceStudio 0.6.1]({UPSTREAM_URL}/tree/" in notice
    assert "Palash Debnath and VoiceStudio contributors" in notice
    links = (ROOT / "electron/src/shared/utils/contactLinks.js").read_text(encoding="utf-8")
    assert f"export const REPO_URL = '{REPO_URL}'" in links
    about = (ROOT / "electron/src/renderer/src/features/settings/about-settings.tsx").read_text(encoding="utf-8")
    assert "href={REPO_URL}" in about
    assert "LICENSE-NOTICE.md" in about
    assert f'href="{UPSTREAM_URL}"' in about
    assert "Palash Debnath and VoiceStudio contributors" in about


def test_brand_mark_fills_the_icon() -> None:
    logo = (ROOT / "docs/logo.svg").read_text(encoding="utf-8")
    favicon = (ROOT / "electron/public/favicon.svg").read_text(encoding="utf-8")

    signature = "M6 34c4 0 5-7 9-7"
    assert signature in logo
    assert 'fill="#09090b"' in favicon and 'fill="#f7f7f7"' in favicon
    assert favicon.count("<path ") == 2
    assert 'src="electron/public/favicon.svg"' in (ROOT / "README.md").read_text(encoding="utf-8")

    # The previous icon devoted most of its canvas to an empty ring. The new
    # mark uses the full tile and keeps only a narrow 2-unit outer margin.
    assert 'x="2" y="2" width="60" height="60"' in logo
    assert "<circle" not in logo


def test_tray_templates_use_the_desktop_emblem() -> None:
    def emblem_paths(path: Path) -> list[str]:
        return [p.attrib["d"] for p in ET.parse(path).iter("{http://www.w3.org/2000/svg}path")]

    brand = ROOT / "electron/public/brand"
    emblem = emblem_paths(brand / "emblem-light.svg")
    assert len(set(emblem)) == 2
    assert emblem == emblem_paths(brand / "emblem-black.svg")
    assert emblem == emblem_paths(ROOT / "electron/public/favicon.svg")
    for name in ("trayTemplate.svg", "trayRecordingTemplate.svg"):
        assert emblem_paths(ROOT / "electron/build/icons" / name) == emblem, name


def test_official_studio_vectors_are_unmodified() -> None:
    originals = {
        "emblem-black.svg": "2a0cfd8d08fc5f44342798c46f05f21ab6bd91b3666abb144fc94fd8aa0587cf",
        "emblem-light.svg": "ec52e314ff6b79ff2231ab63034ed574b64d385a1a523102fd658b337c55ef1a",
        "wordmark-black.svg": "24ba166fb999caad0636964346e209cc2850a120b584f3f76215ded80fad5e8f",
        "wordmark-light.svg": "9b1f606afa77e46be34b732cf2c8f0813c3493699254a99a0c04b8c08d9a5bbb",
    }
    for name, digest in originals.items():
        svg = (ROOT / "electron/public/brand" / name).read_text(encoding="utf-8")
        assert hashlib.sha256(svg.encode()).hexdigest() == digest, name


def test_waveform_stroke_is_never_filled() -> None:
    # An SVG path fills black unless told otherwise; without fill="none" the
    # waveform's closed curves painted a black band across every icon.
    signature = "M6 34c4 0 5-7 9-7"
    tracked = subprocess.run(
        ["git", "ls-files", "-z", "*.svg"], cwd=ROOT, capture_output=True, text=True, check=True
    ).stdout.rstrip("\0").split("\0")
    svgs = [ROOT / name for name in tracked if signature in (ROOT / name).read_text(encoding="utf-8")]
    assert {
        ROOT / "docs/logo.svg",
        ROOT / "docs/assets/voicestudio-cloud.svg",
        ROOT / "docs/assets/voicestudio-pro.svg",
        ROOT / "electron/src/shared/assets/integrations/voicestudio.svg",
    } <= set(svgs)
    for svg in svgs:
        stroke = re.search(rf'<path d="{re.escape(signature)}[^>]*>', svg.read_text(encoding="utf-8"))
        assert stroke and 'fill="none"' in stroke.group(0), svg


@pytest.mark.parametrize("name", (
    "docs/logo.png",
    "docs/logo-256.png",
    "electron/build/icons/icon.png",
    "electron/build/icons/32x32.png",
    "electron/build/icons/icon-macos.png",
    "electron/build/icons/icon.icns",
    "electron/build/icons/icon.ico",
    "electron/build/icons/tray-recording.png",
    "electron/build/icons/trayTemplate.png",
    "electron/build/icons/trayRecordingTemplate.png",
))
def test_raster_icons_have_no_black_band(name: str) -> None:
    from PIL import Image

    # The upstream artwork and the desktop emblem use separate source SVGs.
    with Image.open(ROOT / name) as image:
        icon = image.convert("RGBA")
    center = icon.getpixel((icon.width // 2, int(icon.height * 0.53)))
    assert center[3] > 0
    assert center[:3] != (0, 0, 0)


@pytest.mark.parametrize("size", (40, 18, 36))
def test_macos_tray_alpha_keeps_the_emblem_and_adds_a_separate_dot(size: int) -> None:
    from PIL import Image, ImageChops

    def alpha(name: str) -> Image.Image:
        with Image.open(ROOT / "electron/build/icons" / name) as image:
            return image.getchannel("A").resize((size, size), Image.Resampling.LANCZOS)

    idle = alpha("trayTemplate.png")
    live = alpha("trayRecordingTemplate.png")
    # Ignore faint antialiasing when comparing the 1x and 2x silhouettes.
    emblem = idle.point(lambda a: 255 if a >= 128 else 0)
    recording = live.point(lambda a: 255 if a >= 128 else 0)
    assert 0.15 < emblem.histogram()[255] / size**2 < 0.30  # No solid tile.
    assert ImageChops.subtract(emblem, recording).getbbox() is None

    dot = ImageChops.subtract(recording, emblem)
    assert 0.035 < dot.histogram()[255] / size**2 < 0.06
    left, top, _, _ = dot.getbbox()
    assert left >= size * 0.7
    bottom = emblem.getbbox()[3]
    assert top > bottom
    # At least one clear row, allowing only resize fringes at display sizes.
    row_peaks = [live.crop((0, y, size, y + 1)).getextrema()[1] for y in range(bottom, top)]
    assert min(row_peaks) <= (0 if size == 40 else 40)


def test_color_tray_recording_has_a_visible_red_badge() -> None:
    from PIL import Image

    for name in ("32x32.png", "tray-recording.png"):
        with Image.open(ROOT / "electron/build/icons" / name) as icon:
            assert icon.size == (32, 32)
            red = sum(
                1 for r, g, b, a in icon.crop((20, 20, 32, 32)).get_flattened_data()
                if r > 200 and g < 110 and b < 110 and a > 200
            )
            if name == "32x32.png":
                assert red == 0
            else:
                assert red >= 25


@requires_mobile
@pytest.mark.parametrize("name", ("vs_logo", "vs_launcher_foreground", "vs_launcher_monochrome"))
def test_android_vectors_keep_unpainted_waveform_transparent(tmp_path: Path, name: str) -> None:
    import runpy

    generator = runpy.run_path(str(ROOT / "mobile/android/scripts/generate_brand_resources.py"))
    generator["generate"](ROOT, tmp_path)
    android = "{http://schemas.android.com/apk/res/android}"
    vector = ET.parse(tmp_path / f"drawable/{name}.xml").getroot()
    waveform = next(p for p in vector.iter("path") if p.get(android + "pathData", "").startswith("M6 34c4 0 5-7 9-7"))
    # SVG's `none` is not an Android color; monochrome must preserve unpainted areas too.
    assert waveform.get(android + "fillColor") in (None, "#00000000", "@android:color/transparent")
    assert waveform.get(android + "strokeColor") or any(
        attr.get("name") == "android:strokeColor" for attr in waveform
    )


@requires_mobile
@pytest.mark.parametrize("event", ("push", "pull_request"))
def test_canonical_logo_changes_run_mobile_builds(event: str) -> None:
    from fnmatch import fnmatchcase

    import yaml

    workflow = yaml.load((ROOT / ".github/workflows/mobile.yml").read_text(encoding="utf-8"), Loader=yaml.BaseLoader)
    assert any(fnmatchcase("docs/logo.svg", pattern) for pattern in workflow["on"][event]["paths"])


def test_package_metadata_points_to_the_published_fork_and_upstream_model() -> None:
    urls = PROJECT["urls"]
    assert urls["Homepage"] == urls["Repository"] == DESKTOP["homepage"] == REPO_URL
    assert urls["Documentation"] == f"{REPO_URL}/tree/main/docs"
    assert urls["Bug Tracker"] == f"{REPO_URL}/issues"
    assert urls["Upstream TTS Model"] == "https://github.com/k2-fsa/OmniVoice"
    assert PROJECT["license"] == PACKAGE["license"] == DESKTOP["license"] == "AGPL-3.0-only"


def test_engine_help_names_the_app_not_the_upstream_model() -> None:
    paths = (
        "backend/engines/confucius4/__init__.py",
        "backend/engines/confucius4/bootstrap.py",
        "backend/engines/dots_tts/__init__.py",
        "backend/engines/dots_tts/bootstrap.py",
        "backend/engines/indextts/__init__.py",
        "backend/engines/ming_tts/__init__.py",
        "backend/engines/ming_tts/bootstrap.py",
        "backend/engines/indextts/bootstrap.py",
        "backend/engines/moss_tts_v15/__init__.py",
        "backend/engines/moss_tts_v15/bootstrap.py",
    )
    stale_help = re.compile(r"(?:restart|reinstall|re-launch|Run) OmniVoice")
    for path in paths:
        text = (ROOT / path).read_text(encoding="utf-8")
        assert not stale_help.search(text), path


def test_compatibility_identifiers_stay_stable() -> None:
    assert PACKAGE["name"] == "voicecheap-local"
    assert DESKTOP["name"] == "voicecheap-local-desktop"
    app_config = json.loads((ROOT / "config/app.json").read_text(encoding="utf-8"))
    assert app_config["appId"] == "ai.voicecheap.local"
    store = json.loads((ROOT / "store/metadata.json").read_text(encoding="utf-8"))
    assert store["identity"]["applicationId"] == "com.voicestudio.desktop"

    # The Python distribution and CLI module keep their upstream import names.
    assert PROJECT["name"] == "omnivoice"
    cli = tomllib.loads((ROOT / "cli/pyproject.toml").read_text(encoding="utf-8"))["project"]
    assert cli["name"] == "voicecheap-local-cli"
    assert cli["scripts"]["voicecheap"] == "voicestudio_cli.__main__:main"
    assert "from voicestudio_cli.__main__ import main" in (ROOT / "bin/voicecheap").read_text(encoding="utf-8")


def test_cli_keeps_desktop_launch_flags_and_backend_marker() -> None:
    launcher = (ROOT / "cli/voicestudio_cli/desktop.py").read_text(encoding="utf-8")
    electron = (ROOT / "electron/src/main/headless.ts").read_text(encoding="utf-8")
    for flag in ("--voicestudio-background", "--voicestudio-stop"):
        assert f"'{flag}'" in launcher and f"'{flag}'" in electron
    backend = (ROOT / "backend/main.py").read_text(encoding="utf-8")
    transport = (ROOT / "cli/voicestudio_cli/transport.py").read_text(encoding="utf-8")
    assert 'BACKEND_MARKER_HEADER = "x-omnivoice-backend"' in backend
    assert "response.headers.get('X-OmniVoice-Backend')" in transport


def test_active_source_launch_is_electron_and_web_ports_clean_quietly() -> None:
    scripts = PACKAGE["scripts"]
    assert scripts["dev"] == "bun run --cwd electron dev"
    assert not any("tauri" in name for name in scripts)
    command = scripts["predev:web"]
    assert command.endswith("bun scripts/clear-dev-ports.mjs")
    assert "|| true" not in command


def test_electron_launch_preserves_an_existing_backend():
    scripts = PACKAGE["scripts"]
    for name in ("predev", "predesktop"):
        assert "clear-dev-ports" not in scripts[name]
        assert "desktop-runtime-preflight" not in scripts[name]
    assert scripts["dev"] == "bun run --cwd electron dev"
    assert scripts["desktop-prod:run"] == "bun run start"
    assert scripts["start"] == "bun run --cwd electron start"


@requires_mobile
def test_android_launcher_uses_the_ios_tile_not_a_flat_canvas(tmp_path: Path) -> None:
    import runpy

    runpy.run_path(str(ROOT / "mobile/android/scripts/generate_brand_resources.py"))["generate"](ROOT, tmp_path)
    android = "{http://schemas.android.com/apk/res/android}"
    icon = ET.parse(tmp_path / "mipmap-anydpi/ic_launcher.xml").getroot()
    assert icon.find("background").get(android + "drawable") == "@drawable/vs_launcher_background"
    colors = lambda name: {  # noqa: E731
        item.get(android + "color") for item in ET.parse(tmp_path / f"drawable/{name}.xml").getroot().iter("item")
    }
    # The plum tile and its warm glow, as in mobile/ios/VoiceStudio/AppIcon.svg.
    assert {"#FF211B2B", "#FF120F18", "#706A2D4C"} <= colors("vs_launcher_background")
    # The standalone logo (pre-Android 12 splash) keeps its tile too.
    assert "#FF211B2B" in colors("vs_logo")
    splash = (ROOT / "mobile/android/app/src/main/res/values-v31/styles.xml").read_text(encoding="utf-8")
    assert ">@mipmap/ic_launcher<" in splash


@requires_mobile
def test_play_icon_is_the_full_bleed_ios_icon() -> None:
    from PIL import Image, ImageChops

    play = Image.open(ROOT / "store/google-play/icon-512.png").convert("RGB")
    ios = Image.open(ROOT / "mobile/ios/VoiceStudio/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon.png")
    expected = ios.convert("RGB").resize(play.size, Image.LANCZOS)
    # Both stores mask a full-bleed square; a framed tile would show as an icon inside an icon.
    assert max(channel for band in ImageChops.difference(play, expected).getextrema() for channel in band) <= 8


@requires_mobile
def test_android_radial_gradients_without_translate_and_scale(tmp_path: Path) -> None:
    import runpy
    import shutil

    import pytest as _pytest

    generator = runpy.run_path(str(ROOT / "mobile/android/scripts/generate_brand_resources.py"))
    for rel in ("docs/logo.svg", "mobile/contract/tokens.json", "scripts/prepare_mobile_contributors.py",
                "electron/src/renderer/src/components/brand-icons.tsx"):
        (tmp_path / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(ROOT / rel, tmp_path / rel)
    logo = tmp_path / "docs/logo.svg"
    source = logo.read_text(encoding="utf-8")
    # Plain cx/cy/r radial gradients (no gradientTransform) are valid SVG and must convert.
    logo.write_text(source.replace('cx="0" cy="0" r="1" gradientTransform="translate(49 13) rotate(132) scale(42)"',
                                   'cx="49" cy="13" r="42"'), encoding="utf-8")
    generator["generate"](tmp_path, tmp_path / "out")
    assert 'android:gradientRadius="42"' in (tmp_path / "out/drawable/vs_launcher_background.xml").read_text(encoding="utf-8")
    # A transform the converter cannot represent fails with a clear message, not a TypeError.
    logo.write_text(source.replace("scale(42)", "skewX(4)"), encoding="utf-8")
    with _pytest.raises(ValueError, match="warmth"):
        generator["generate"](tmp_path, tmp_path / "out2")
