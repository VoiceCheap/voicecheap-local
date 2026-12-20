# VoiceCheapStudio

VoiceCheapStudio is the public name of VoiceCheap Local. Keep the installer, package identity,
CLI and repository names stable. The app icon, Windows and Linux tray, and README use the light Studio
emblem (`#f7f7f7`) on a dark tile (`#09090b`). Keep at least a quarter of the
logo height clear around the artwork.

## Assets

| Surface | Source |
|---|---|
| Upstream VoiceStudio artwork | `docs/logo.svg`, `docs/logo.png` and `docs/logo-256.png` |
| Home wordmark | `electron/public/brand/wordmark-black.svg` on light themes and `wordmark-light.svg` on dark themes |
| Original Studio emblem | `electron/public/brand/emblem-light.svg` and `emblem-black.svg` |
| Desktop and README emblem | `electron/public/favicon.svg` |
| Desktop/platform icons | `electron/build/icons/` |
| Windows and Linux tray | `electron/build/icons/32x32.png` and `tray-recording.png` |
| macOS menu-bar icons | `electron/build/icons/trayTemplate.svg` and `trayRecordingTemplate.svg` |
| Electron sidebar and browser icon | `electron/public/favicon.svg` via `electron/src/renderer/src/lib/brand.ts` |
| Sidebar/launchpad artwork | `electron/public/signal-field.webp` |
| macOS DMG window background | `electron/build/dmg/background.svg` |

Keep the four supplied Studio SVGs unchanged. To regenerate the favicon, tray
artwork and platform icons from the two paths in `emblem-light.svg`, run the
renderer from the repository root. With a cold uv cache, the first run needs
network access to fetch the script dependencies.

```sh
uv run scripts/render_brand_icons.py
```

With those dependencies cached, regenerate offline.

```sh
uv run --offline scripts/render_brand_icons.py
```

ICNS generation requires macOS and `iconutil`. Then run the Electron packaging contract.

The DMG install window uses the brand palette on the dark plum tile, with one
headline and one footer line. After editing its SVG, re-render the 1x and 2x
PNGs on macOS (needs `rsvg-convert`) with `bun run --cwd electron
dmg:background`. Keep its icon slots in step with the `dmg` block in
`electron/electron-builder.config.mjs`; `electron/tests/dmg-window.test.mjs`
checks the sizes, slots and title.

App icons can look grey on macOS 26 and later when **System Settings →
Appearance → Icon & widget style** is Clear or Tinted. macOS applies that style
to every app, Safari included; with the default style the ICNS shows in colour.

Upstream Android generates its vectors from `docs/logo.svg` with
`mobile/android/scripts/generate_brand_resources.py`. SVG paint `none` becomes
transparent Android color before applying the monochrome treatment, so the
waveform stays unfilled in both standard and themed icons. The launcher's
background layer is the plum tile and warm glow from the same SVG, full bleed,
so Android shows the iOS icon under its own mask. The Google Play icon
(`store/google-play/icon-512.png`) is that iOS icon scaled to 512 px by
`scripts/create_google_play_assets.py`.

macOS artwork (`icon.icns` and `icon-macos.png`) keeps Apple's icon grid: the tile
spans the centred 824 px of a 1024 px canvas, so it matches other apps in the Dock,
Launchpad and Finder. `tests/test_macos_icon_grid.py` checks it.

Use `electron/src/renderer/src/lib/brand.ts` in React to share the desktop emblem across screens.

Electron uses the multi-resolution ICO for Windows window and taskbar icons,
the shared PNG for Linux runtime icons, `icon-macos.png` for the macOS Dock,
and the ICNS for the macOS bundle. Installed executable icons are applied when
building the installer.

Windows and Linux use full-color 32 px tray PNGs. Recording adds an 8 px red
badge with a light outline. The macOS menu bar uses 40 px monochrome templates
resized to 18 pt (18 and 36 px). macOS tints the alpha mask, so both templates
keep the same two emblem paths on transparency. Recording adds a separate dot
with a transparent gap. A solid tile would hide both the emblem and the state
change under tinting. The tray icon restores the window, and closing the app
retains its existing quit behavior.

## VoiceStudio brand

The following palette, copy and compatibility notes describe the upstream VoiceStudio project.

### Palette

| Role | Color |
|---|---|
| Voice rose | `#F47FA3` |
| Soft highlight | `#FFD0DB` |
| Creative amber | `#F7AE73` |
| Spark | `#FFE5B5` |
| Plum tile | `#211B2B` → `#120F18` |

The mark may render in one color inside app chrome. Keep the waveform and spark
together; do not put text inside the icon or add another enclosing ring.

### Name and copy

- Product name: **VoiceStudio**—one word, capital V and S.
- Voice: concise, professional, warm, and direct.
- Promise: local-first creation without a subscription or usage meter.
- Avoid absolute privacy claims: network-backed engines, downloads, analytics,
  and cloud integrations are explicit opt-ins, not nonexistent.
- Attribute the bundled default model as **k2-fsa/OmniVoice** where model lineage
  matters. OmniVoice is an upstream model/runtime name, not the product name.

### Compatibility names

The rebrand must not break existing installations. Keep these identifiers until
a separately tested migration exists:

- `omnivoice` Python imports and package name
- `omnivoice-studio` binary/package, Docker Hub path, and legacy GHCR alias
- `OMNIVOICE_*` environment variables and `X-OmniVoice-*` API headers
- existing OmniVoice data/cache directories and uninstall aliases
- upstream repositories, model IDs, classes, and engine IDs

Visible copy can explain those compatibility names, but must not silently rename
them on disk or over the wire.
