# VoiceCheap Local · troubleshooting

Run `python3 bin/voicecheap status --json` from your checkout. An exit code of 3 means the engine is stopped. Start the desktop app and check Settings → Models. Leave other installations and their services alone.

[Desktop installers and removal](../desktop-installer.md) · [Build from source](../../README.md#build-the-desktop-app) · [Agent guide](../agents-local.md)

If there is no matching [release](https://github.com/VoiceCheap/voicecheap-local/releases), use the source preview. VoiceStudio is a separate application. Do not install its packages or use its updater for this fork.

[Report a problem](https://github.com/VoiceCheap/voicecheap-local/issues) with your OS, the version and steps to reproduce it. Keep files, tokens and unredacted logs private.

## Install failure codes

### `WINDOWS_APP_CONTROL_BLOCKED`

Windows policy blocked the runtime. Check the publisher and the installer version with the administrator. Keep the system protections enabled.

### `ANTIVIRUS_BLOCKED`

Check the protection history and package checksum. Pause installation until you can verify the exact file and publisher.

### `EXEC_REFUSED`

Confirm the runtime lives in a writable local folder that allows applications. Check your organization's software policy.

### `GATEKEEPER_QUARANTINE`

Keep Gatekeeper enabled. Check for a Developer ID signed and notarized release. A local development build may have only an ad hoc signature.

### `EXEC_NOEXEC_MOUNT`

Move the runtime to a user-owned volume that permits execution, then rerun the system check.

### `RUNTIME_DOWNLOAD_STALLED`

Check available disk space, the selected download source, and connectivity. Save the setup log locally. Retry from the installer when the connection is stable.

### `RUNTIME_DOWNLOAD_INTERRUPTED`

Open setup again and resume. Preserve the existing runtime and any downloaded models.

### `DISK_FULL`

Choose a runtime location with space for installation, unpacking and the selected models. Review the space estimate before resuming.

### `RUNTIME_FOLDER_DENIED`

Choose a local directory that your normal account owns. Avoid shared or read-only directories.

### `RUNTIME_FILES_LOCKED`

Quit your other VoiceCheap Local windows and wait for any active render to finish. Retry once file handles have closed.

### `RUNTIME_IN_SYNCED_FOLDER`

Use an ordinary local folder outside cloud sync. Files marked online-only can disappear during startup.

### `SYSTEM_LIBRARY_PROBLEM`

Check your OS architecture and system prerequisites. Windows builds require the matching Microsoft Visual C++ runtime.

### `UNSUPPORTED_PLATFORM`

Check the available OS and CPU combinations. On an Apple silicon Mac, choose the arm64 package. Intel Macs need a separate engine host.

### `SOURCE_ENV_INCOMPLETE`

From the reviewed checkout, install the locked dependencies and run `bun run setup:api`. Allow time and space for the Python dependencies.

### `BROKEN_VENV`

Check that the configured interpreter is still installed. Use setup to prepare a fresh runtime in a different folder, preserving your projects.

### `NATIVE_ACCESS_VIOLATION`

Note the selected engine and GPU. Try a supported CPU configuration before retrying acceleration. Record the failing module name for support.

### `NATIVE_ILLEGAL_INSTRUCTION`

Verify that the runtime and inference library support your processor. Switch to a compatible build for its architecture.

### `NATIVE_IN_PAGE_ERROR`

Check drive health and free space. Make a separate backup before moving a runtime off an unreliable volume.

### `NATIVE_CRASH`

Inspect the last local startup error and note the active engine. Test with a smaller model or CPU mode if available.

### `STARTUP_TIMEOUT_SILENT`

Run the system check. Verify the interpreter and permissions and look for a pending OS prompt.

### `STARTUP_TIMEOUT_OUTPUT`

Check whether progress is still advancing. Allow an active installation to finish before retrying.

### `BACKEND_STARTUP_FAILED`

Inspect the last error in the local setup log. Verify the configured runtime path, available storage and platform.

### `PORT_IN_USE`

Check whether VoiceCheap Local already has a running backend. Use the actual address shown by the app. The default local port is 49370. Leave unrelated services alone.

### `ROCM_NOT_CONFIGURED`

Use a supported CPU engine or check that your AMD device and drivers are compatible before opting into ROCm.
