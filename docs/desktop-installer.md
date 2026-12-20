# VoiceCheapStudio desktop installer

Choose the [latest published Apple silicon DMG or Linux x64 package](https://github.com/VoiceCheap/voicecheap-local/releases/latest). The default branch may be ahead of the published version. On Mac, open the signed and notarized DMG and drag **VoiceCheap Local** to Applications. On Windows x64, [run from source](#source-build) since the current build has no trusted Authenticode signature. The table below describes the installer scripts and the platforms they can target when a matching package exists.

Use a reviewed checkout of [VoiceCheap/voicecheap-local](https://github.com/VoiceCheap/voicecheap-local) from a regular user session. Quit the app first. Run the scripts from the repository root. No account, token or elevated privileges are needed.

**Preview → check the package and size → repeat with explicit approval.** Preview requests public GitHub release metadata and the checksum list. It does not download the application. Setup, model downloads and model terms are separate decisions.

| System | Requirement | Desktop package | Destination |
|---|---|---|---|
| macOS | Python 3.9+, Apple silicon or Intel | Native DMG | `~/Applications/VoiceCheap Local.app` |
| Linux | Python 3.9+, x86-64 | AppImage | `~/Applications/VoiceCheap Local.AppImage` |
| Windows | PowerShell 5.1+, x64 or ARM64 | Native NSIS wizard | `%LOCALAPPDATA%\Programs\VoiceCheap Local` |

## Install

| System | Preview | Install after review |
|---|---|---|
| macOS / Linux | `sh scripts/install.sh` | `sh scripts/install.sh --yes` |
| Windows | `.\scripts\install.ps1` | `.\scripts\install.ps1 -Yes` |

The default is the latest stable release. To pin the inspected version, append `--version X.Y.Z` or `-Version X.Y.Z` to **both** commands, omitting the tag’s leading `v`. A beta requires an explicit `X.Y.Z-beta.N`. Check [Releases](https://github.com/VoiceCheap/voicecheap-local/releases) for actual versions. Version strings here are examples only.

On Windows keep the current-user destination. Cancel if prompted to elevate, replace an existing installation or disable a protection. Windows setup is interactive. On Mac and Linux open the installed app yourself.

If no suitable release exists, GitHub is unreachable or verification fails, the script stops. It never switches to another project, a different CPU, a source build or an unsigned workaround. See [Source build](#source-build) below. For an update, preview and pin the desired release before removing the prior app. There is no in-place replacement.

**Windows command line.** The installer offers to put the command on PATH. The optional helper respects the PowerShell policy on this computer. If your policy blocks it, use `%LOCALAPPDATA%\Programs\VoiceCheap Local\resources\cli\voicecheap.exe` directly for a default per-user installation. No policy change is required. After removal, check PATH if the helper reported a problem.

## What gets verified

- Only direct desktop assets for the requested version and native architecture qualify. The current [Electron configuration](../electron/electron-builder.config.mjs) produces `VoiceCheap-Local-VERSION-mac-ARCH.dmg`, `VoiceCheap-Local-VERSION-linux-x64.AppImage` and `VoiceCheap-Local-VERSION-win-ARCH.exe`. Missing or ambiguous matches stop setup.
- A release must include one `SHA256SUMS.txt` with exactly one matching line containing 64 hexadecimal digits, two spaces and the exact filename. The byte size and SHA-256 must match before mounting, executing or installing. Published GitHub SHA-256 digests are also checked when present. A checksum on the same release cannot independently authenticate the publisher.
- macOS preserves Internet quarantine and requires the expected bundle ID, version, valid code signature and Gatekeeper assessment. Windows marks the download as Internet content and requires a valid Authenticode signature. Do not disable OS checks if a script or app is blocked.

## Remove

| System | Preview | Remove after review |
|---|---|---|
| macOS / Linux | `sh scripts/uninstall.sh` | `sh scripts/uninstall.sh --yes` |
| Windows | `.\scripts\uninstall.ps1` | `.\scripts\uninstall.ps1 -Yes` |

The Unix scripts use `~/Applications/.voicecheap-local-install.json` to recognize the installed item. macOS moves the verified bundle to the user’s Trash. Linux removes only the recorded AppImage if its hash still matches. If a receipt is missing, a path is linked, or identity checks fail, inspect the files manually. Never repurpose the receipt to target another file.

Windows first checks the registered installation path and requires the app and uninstaller in the default folder to share a trusted signing certificate. **Choose No** if it offers to delete downloaded models or the runtime. Use **Settings → Apps → Installed apps** for custom locations. The scripts do not purge projects, voices, settings, runtimes, shared caches or installations of other applications. They send no uninstall analytics.

## Source build

Use Git, Node.js 22.12 or later, Bun 1.4 and uv with Python 3.11. Install FFmpeg for video. Open a terminal at the root of a reviewed [VoiceCheapStudio checkout](https://github.com/VoiceCheap/voicecheap-local). Allow several GB for dependencies. After reviewing the downloads, run:

```sh
bun install --frozen-lockfile
bun run dev
```

The second command prepares the local Python backend and starts Electron. Keep the terminal open while you work. Choose a compatible model and review its terms before downloading. See [local setup](agents-local.md) for the first export. To compile without opening the app, use `bun run build` instead. A source build does not produce a signed installer.

VoiceCheapStudio is distributed under [AGPL-3.0-only](../LICENSE). Keep the [original notices](../LICENSE-NOTICE.md), corresponding source and separate third-party terms.

## What the public runner checks

The direct distribution job builds a new package. It mounts and copies the Mac DMG, installs the Windows EXE under the temporary user directory on a disposable GitHub runner, or extracts the Linux AppImage and Debian package without root. It checks the CLI binary, the desktop executable, the source notices and the installed runtime lockfile. It starts the packaged Python backend with an isolated environment, renders a synthetic English line through the packaged CLI and repeats without another model download. Both WAVs must contain non-silent PCM. Only the first delivery may mention the optional paid service.

These checks do not cover the interactive OS trust prompts, GPU-specific drivers, notarization or the full graphical setup.
