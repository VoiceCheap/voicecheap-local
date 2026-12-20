import { openSettingsSection } from './settings-disclosures.mjs';
import { _electron as electron } from 'playwright';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createConnection, createServer } from 'node:net';
import { scrubText } from '../src/shared/utils/scrub.js';
import { ROUTES } from './fixtures/routes.mjs';
let lastBackendObservation = { stage: 'unknown', at: null };
function observeBackendStatus(status) {
  lastBackendObservation = { stage: status.stage, at: new Date().toISOString() };
  return status;
}
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const targetArch = process.env.VOICESTUDIO_RUST_TARGET?.startsWith('aarch64')
  ? 'arm64'
  : process.env.VOICESTUDIO_RUST_TARGET?.startsWith('x86_64')
    ? 'x64'
    : process.arch;
const defaultExecutableCandidates =
  process.platform === 'win32'
    ? targetArch === 'arm64'
      ? [
          'electron/release/win-arm64-unpacked/VoiceCheap Local.exe',
          'electron/release/win-unpacked/VoiceCheap Local.exe',
        ]
      : ['electron/release/win-unpacked/VoiceCheap Local.exe']
    : process.platform === 'darwin'
      ? targetArch === 'arm64'
        ? [
            'electron/release/mac-arm64/VoiceCheap Local.app/Contents/MacOS/VoiceCheap Local',
            'electron/release/mac/VoiceCheap Local.app/Contents/MacOS/VoiceCheap Local',
          ]
        : [
            'electron/release/mac/VoiceCheap Local.app/Contents/MacOS/VoiceCheap Local',
            'electron/release/mac-x64/VoiceCheap Local.app/Contents/MacOS/VoiceCheap Local',
          ]
      : targetArch === 'arm64'
        ? [
            'electron/release/linux-arm64-unpacked/voicecheap-desktop',
            'electron/release/linux-unpacked/voicecheap-desktop',
          ]
        : ['electron/release/linux-unpacked/voicecheap-desktop'];
const defaultExecutable =
  defaultExecutableCandidates.find((candidate) => existsSync(resolve(repoRoot, candidate))) ??
  defaultExecutableCandidates[0];
const executablePath = resolve(repoRoot, process.env.VOICESTUDIO_PACKAGED_EXE || defaultExecutable);
const existing = process.env.VOICESTUDIO_TEST_PROFILE;
const profile = existing || mkdtempSync(join(tmpdir(), 'voicecheap-packaged-check-'));
const keepProfile = process.env.VOICESTUDIO_KEEP_TEST_PROFILE === '1';
const setup = process.argv.includes('--setup');
const firstSound = process.argv.includes('--first-sound');
const quitDuringStartup = process.argv.includes('--quit-during-startup');
const workspace = process.argv.includes('--workspace');
const install = process.argv.includes('--install') || firstSound || workspace;
const wayland = process.platform === 'linux' && process.env.VOICESTUDIO_TEST_WAYLAND === '1';
const scaleFactor = Number(process.env.VOICESTUDIO_TEST_SCALE_FACTOR);
const extractAndRun = process.env.APPIMAGE_EXTRACT_AND_RUN === '1';
if (quitDuringStartup && !existing)
  throw new Error('--quit-during-startup requires VOICESTUDIO_TEST_PROFILE with a managed runtime');
const activate = (locator) =>
  extractAndRun || wayland ? locator.dispatchEvent('click') : locator.click();
let env = { ...process.env, VOICECHEAP_LOCAL_ENV_FILE: resolve(profile, 'user-env') };
let verifyManagedShutdown = false;
let workspaceBackend;
if (setup || install || existing) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  env = {
    ...env,
    VOICECHEAP_LOCAL_PORT: String(port),
    VOICECHEAP_LOCAL_BACKEND_CMD: '',
    VOICESTUDIO_SKIP_BACKEND: '',
    HF_HOME: join(profile, 'hf-home'),
    HF_HUB_CACHE: join(profile, 'hf-home', 'hub'),
    HF_HUB_OFFLINE: firstSound ? '0' : '1',
    TRANSFORMERS_OFFLINE: firstSound ? '0' : '1',
    UV_CACHE_DIR: join(profile, 'uv-cache'),
    VOICECHEAP_LOCAL_DATA_DIR: join(profile, 'data'),
    VOICECHEAP_LOCAL_CACHE_DIR: join(profile, 'hf-home', 'hub'),
    VOICECHEAP_LOCAL_ENGINES_DIR: join(profile, 'engines'),
    VOICESTUDIO_DISABLE_UPDATER: '1',
    VOICESTUDIO_ELECTRON_PROXY_PORT: '0',
    VOICESTUDIO_ALLOW_MULTIPLE_INSTANCES: '1',
    OMNIVOICE_PRELOAD_TTS_ASR: '0',
    OMNIVOICE_PRELOAD_CAPTURE_ASR: '0',
    OMNIVOICE_PRELOAD_WATERMARK: '0',
  };
}
// If the process exits early, Playwright rejects its other launch waits too. Unhandled,
// they end this script before electron.launch's own error, whose call log carries the
// process's stderr and exit code (v0.5.8-beta.4 printed only 'Process failed to launch!').
const strayLaunchWait = (reason) => {
  if (reason?.message !== 'Process failed to launch!') throw reason;
};
process.on('unhandledRejection', strayLaunchWait);
const app = await electron.launch({
  executablePath,
  args: [
    '--user-data-dir=' + profile,
    ...(setup || workspace ? ['--lang=en-US'] : []),
    ...(wayland ? ['--ozone-platform=wayland'] : []),
    ...(Number.isFinite(scaleFactor) && scaleFactor > 0
      ? [`--force-device-scale-factor=${scaleFactor}`]
      : []),
  ],
  env,
  timeout: 60000,
});
process.off('unhandledRejection', strayLaunchWait);
try {
  const native = await app.evaluate(async () => {
    const { spawn } = process.getBuiltinModule('child_process');
    const { join } = process.getBuiltinModule('path');
    return new Promise((resolve, reject) => {
      const executable = join(
        process.resourcesPath,
        'native',
        'voicecheap-desktop-bridge' + (process.platform === 'win32' ? '.exe' : ''),
      );
      const child = spawn(executable, [String(process.pid)], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let output = '';
      let errors = '';
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('Packaged helper timeout: ' + errors));
      }, 5000);
      child.stdout.on('data', (chunk) => {
        output += chunk.toString();
      });
      child.stderr.on('data', (chunk) => {
        errors = (errors + chunk.toString()).slice(-8192);
      });
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        try {
          if (code !== 0) throw new Error('Packaged helper failed: ' + code + ': ' + errors);
          resolve(JSON.parse(output));
        } catch (error) {
          reject(error);
        }
      });
      child.stdin.end(JSON.stringify({ id: 1, method: 'ping' }) + '\n');
    });
  });
  assert.deepEqual(native, { id: 1, result: { protocol: 1 } });
  const window = await app.firstWindow();
  const errors = [];
  let loggedErrors = 0;
  window.on('pageerror', (error) => {
    errors.push(error.message);
    if (loggedErrors++ >= 10) return;
    const path = new URL(window.url()).hash.replace(/^#/, '').split(/[?#]/, 1)[0] || '/';
    // Project synchronously: no retained Error or delayed route/permission read.
    // The sample time distinguishes the last observed backend state from the
    // error occurrence, without adding IPC/network work to a failing renderer.
    console.error('[packaged renderer pageerror]', JSON.stringify({
      at: new Date().toISOString(),
      hash: ROUTES.includes(path) ? '#' + path : '#/<other>',
      backendStage: lastBackendObservation.stage,
      backendObservedAt: lastBackendObservation.at,
      stack: scrubText(String(error.stack ?? '').slice(0, 16384))
        .replace(/smk_[a-z2-7]{39}/g, '<REDACTED>')
        .replace(/((?:https?|app|file):\/\/[^\s?#)]*)[?#][^\s)]*/g, '$1')
        .slice(0, 8192),
    }));
  });
  await window.waitForURL('app://voicestudio/**');
  if (firstSound) {
    const resumed = await window.evaluate(() => {
      const complete = localStorage.getItem('voicestudio.setup.complete.v1') === '1';
      localStorage.removeItem('voicestudio.setup.complete.v1');
      localStorage.removeItem('voicestudio.setup.in-progress.v1');
      return complete;
    });
    if (resumed) await window.reload();
  }

  if (quitDuringStartup) {
    const sentinel = join(profile, 'data', 'run_sentinel.json');
    await assertEventually(
      () => existsSync(sentinel),
      10_000,
      'Backend did not create its run sentinel during startup',
    );
    const progress = await fetch(
      `http://127.0.0.1:${env.VOICECHEAP_LOCAL_PORT}/startup/progress?ts=${Date.now()}`,
      { cache: 'no-store' },
    ).then((response) => response.json());
    assert.equal(
      progress.status,
      'starting',
      'Acceptance must quit before deferred startup is ready',
    );
    verifyManagedShutdown = true;
    console.log('PASS: packaged backend reached deferred startup before deliberate quit');
  } else if (setup) {
    const wordmark = window.locator('header.setup-window-header').getByText('VoiceCheapStudio', { exact: true });
    await wordmark.waitFor();
    // On Windows the native frame can include invisible resize borders.
    // Size and measure the actual renderer, not the OS frame around it.
    const nativeWindow = await app.browserWindow(window);
    await nativeWindow.evaluate((win) => {
      if (win.isMaximized()) win.unmaximize();
      win.webContents.setZoomFactor(1);
      win.setContentSize(960, 640);
    });
    await window.waitForFunction(
      () => innerWidth === 960 && innerHeight === 640,
      undefined,
      { timeout: 10_000 },
    ).catch(async (error) => {
      console.error('Unexpected renderer size', await window.evaluate(() => [innerWidth, innerHeight]));
      throw error;
    });
    if (process.env.VOICESTUDIO_SCREENSHOT) {
      await window.screenshot({ path: process.env.VOICESTUDIO_SCREENSHOT });
    }
    const setupLayout = await wordmark.evaluate((brand) => {
      const header = brand.closest('header');
      const rect = brand.getBoundingClientRect();
      const scroller = document.querySelector('[data-testid="backend-gate-scroll"]');
      const headerRect = header?.getBoundingClientRect();
      const scrollRect = scroller?.getBoundingClientRect();
      return {
        brandVisible: rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.right <= innerWidth &&
          rect.top >= headerRect.top && rect.bottom <= headerRect.bottom,
        headerTop: headerRect?.top,
        headerBottom: headerRect?.bottom,
        scrollTop: scrollRect?.top,
        viewportHeight: document.documentElement.clientHeight,
        width: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      };
    });
    assert.equal(setupLayout.brandVisible, true, 'Setup branding must remain visible');
    assert.equal(setupLayout.headerTop, 0, 'Setup header must stay pinned to the window top');
    assert.equal(
      setupLayout.scrollTop,
      setupLayout.headerBottom,
      'Setup content must scroll below the fixed branding',
    );
    assert(
      setupLayout.headerBottom <= setupLayout.viewportHeight,
      'Setup branding must remain inside the short-window viewport',
    );
    assert(
      setupLayout.scrollWidth <= setupLayout.width + 1,
      'Setup gate must not overflow horizontally',
    );
    const setupStatus = await waitForRuntimeGate(window, 30_000);
    const installButton = window.getByRole('button', { name: 'Install local engine', exact: true });
    if (process.platform === 'darwin' && targetArch === 'x64') {
      assert.equal(setupStatus.setupIssue, 'unsupported_platform');
      await window.getByRole('textbox', { name: 'Backend URL', exact: true }).waitFor();
      await window.getByRole('button', { name: 'Test connection', exact: true }).waitFor();
      assert.equal(await installButton.count(), 0, 'Intel Macs must offer remote setup');
    } else {
      await assertInstallVisible(installButton);
      await window.getByRole('button', { name: 'Connect to a server', exact: true }).waitFor();
    }
    assert.equal(
      await window.evaluate(() => typeof window.voicestudio.backend.cleanSetupRuntime),
      'function',
    );
    const stage = await window.evaluate(
      async () => (await window.voicestudio.backend.getStatus()).stage,
    );
    assert.equal(stage, 'setup_required');
    assert.equal(
      existsSync(join(profile, 'runtime')),
      false,
      'Startup must not install before the explicit action',
    );
    const customParent = join(profile, 'custom-runtime-parent');
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [path],
      });
    }, customParent);
    const selected = await window.evaluate(() =>
      window.voicestudio.backend.chooseRuntimeLocation('Choose runtime location'),
    );
    assert.deepEqual(selected, {
      path: join(customParent, 'VoiceCheap Local'),
      custom: true,
    });
    assert.equal(
      (await window.evaluate(() => window.voicestudio.backend.getStatus())).runtimeCustom,
      true,
    );
    const restored = await window.evaluate(() =>
      window.voicestudio.backend.useDefaultRuntimeLocation(),
    );
    assert.equal(restored.custom, false);
    assert.equal(
      (await window.evaluate(() => window.voicestudio.backend.getStatus())).runtimeCustom,
      false,
    );
    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
    });
    assert.equal(
      await window.evaluate(() =>
        window.voicestudio.backend.chooseRuntimeLocation('Choose runtime location'),
      ),
      null,
    );
    assert.equal(
      existsSync(join(customParent, 'VoiceCheap Local')),
      false,
      'Choosing a runtime location must not install before consent',
    );
    if (!setupStatus.setupIssue) {
      await window.getByRole('button', { name: 'Language', exact: true }).click();
      await window.getByRole('option', { name: /Français/i }).click();
      await assertInstallVisible(window.getByRole('button', { name: 'Installer le moteur local', exact: true }));
      if (process.env.VOICECHEAP_LOCAL_FR_SCREENSHOT) {
        await window.screenshot({ path: process.env.VOICECHEAP_LOCAL_FR_SCREENSHOT });
      }
      console.log('PASS: primary install button visible at 960 x 640 in English and French');
    }
    assert.deepEqual(errors, []);
    console.log(
      'PASS: packaged first-run setup awaits explicit action and its native location picker changes/restores the destination without installing',
    );
  } else {
    if (install) {
      console.log('Testing explicit installation in', profile);
      let state = await waitForRuntimeGate(window, firstSound ? 120_000 : 30_000);
      if (state.stage !== 'ready') {
        const installButton = window.getByRole('button', { name: 'Install local engine', exact: true });
        await activate(installButton);
        await window.waitForFunction(
          async () => (await window.voicestudio.backend.getStatus()).stage !== 'setup_required',
          undefined, { timeout: 15_000 },
        );
      }
      const deadline =
        Date.now() +
        (Number(process.env.VOICESTUDIO_RUNTIME_TIMEOUT_MS) || (firstSound ? 1_800_000 : 600_000));
      let lastStage = '';
      for (;;) {
        state = observeBackendStatus(await window.evaluate(async () => window.voicestudio.backend.getStatus()));
        if (state.stage !== lastStage) {
          console.log('Runtime:', state.stage);
          lastStage = state.stage;
        }
        if (state.stage === 'ready') break;
        if (['setup_required', 'failed', 'crashed', 'port_in_use'].includes(state.stage))
          throw new Error(JSON.stringify(state));
        assert(Date.now() < deadline, 'Runtime startup timed out');
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      assert.equal(
        await window.evaluate(async () => (await window.voicestudio.backend.getStatus()).managed),
        true,
      );
    }
    // A loading splash or a workspace with the same wordmark is not onboarding.
    const returning = existing && !workspace && !firstSound && await window.evaluate(
      () => localStorage.getItem('voicestudio.setup.complete.v1') === '1',
    );
    if (returning) {
      await window.locator('.brand-sidebar').waitFor({ timeout: 120_000 });
    } else {
      await window.getByRole('heading', { name: 'VoiceCheapStudio', level: 1, exact: true })
        .waitFor({ timeout: 120_000 });
      await window.locator('nav [aria-current="step"] [data-setup-step-label]').waitFor();
    }
    if (firstSound) {
      const continueButton = window.getByRole('button', {
        name: 'Continue',
        exact: true,
      });
      const systemCheck = window.getByRole('button', {
        name: /^(System check|Re-check)$/,
      });
      await systemCheck.waitFor({ timeout: 120_000 });
      await activate(systemCheck);
      await continueButton.waitFor({ state: 'visible' });
      await assertEventually(
        async () => continueButton.isEnabled(),
        120_000,
        'System preflight did not enable onboarding',
      );
      await activate(continueButton);

      const requiredModel = window
        .locator('#model-k2-fsa-OmniVoice')
        .locator('xpath=ancestor::*[@data-slot="settings-row"][1]');
      await requiredModel.waitFor({ timeout: 120_000 });
      const modelsReady = await window.evaluate(async () => {
        const response = await fetch('/api/setup/status');
        return response.ok && (await response.json()).models_ready === true;
      });
      if (!modelsReady) {
        const download = requiredModel.getByRole('button', {
          name: 'Download',
          exact: true,
        });
        await activate(download);
        await waitForSetupModels(
          window,
          Number(process.env.VOICESTUDIO_MODEL_TIMEOUT_MS) || 3_600_000,
        );
      }
      await assertEventually(
        async () => continueButton.isEnabled(),
        30_000,
        'Required model completed but onboarding remained blocked',
      );
      await activate(continueButton);

      const decline = window.getByRole('button', {
        name: 'No thanks',
        exact: true,
      });
      if (await decline.isVisible().catch(() => false)) await activate(decline);
      await assertEventually(
        async () => continueButton.isEnabled(),
        30_000,
        'Privacy choice did not enable onboarding',
      );
      await activate(continueButton);
      const enter = window.getByRole('button', {
        name: 'Enter studio',
        exact: true,
      });
      await enter.waitFor();
      await activate(enter);

      await window.getByRole('region', { name: 'Latest take', exact: true }).waitFor({
        timeout: Number(process.env.VOICESTUDIO_FIRST_SOUND_TIMEOUT_MS) || 1_800_000,
      });
      const proof = await window.evaluate(async () => {
        const historyResponse = await fetch('/api/history');
        if (!historyResponse.ok) throw new Error(`History returned ${historyResponse.status}`);
        const history = await historyResponse.json();
        const take = Array.isArray(history) ? history[0] : null;
        if (!take?.audio_path) throw new Error('First sound did not create a history artifact');
        const audioResponse = await fetch('/api/audio/' + encodeURIComponent(take.audio_path));
        if (!audioResponse.ok) throw new Error(`Audio returned ${audioResponse.status}`);
        const bytes = new Uint8Array(await audioResponse.arrayBuffer());
        return {
          id: take.id,
          size: bytes.byteLength,
          riff: new TextDecoder('ascii').decode(bytes.slice(0, 4)),
          wave: new TextDecoder('ascii').decode(bytes.slice(8, 12)),
          paused: Array.from(document.querySelectorAll('audio, video')).every(
            (media) => media.paused,
          ),
        };
      });
      assert(proof.id);
      assert(proof.size > 44, 'First sound WAV is empty');
      assert.equal(proof.riff, 'RIFF');
      assert.equal(proof.wave, 'WAVE');
      assert.equal(proof.paused, true, 'Completed first sound must await manual playback');
      console.log(
        `PASS: ${existing ? 'resumed' : 'uncached'} packaged onboarding produced a paused ${proof.size}-byte first-sound WAV`,
      );
    }
    if (workspace) {
      // This mode is for the installer's fresh profile. Never let a skipped
      // setup wizard (or a profile left over from another run) count as a pass.
      const { pid } = JSON.parse(readFileSync(join(profile, 'data', 'run_sentinel.json'), 'utf8'));
      const port = Number(env.VOICECHEAP_LOCAL_PORT);
      assert(Number.isSafeInteger(pid) && pid > 0 && processAlive(pid));
      assert(await backendListening(port), 'Expected the isolated local engine to be listening');
      workspaceBackend = { pid, port };
      const next = window.getByRole('button', { name: 'Continue', exact: true });
      const later = window.getByRole('button', { name: 'Choose later', exact: true });
      const emptyStudio = window.getByRole('button', { name: 'Open without models', exact: true });
      const home = window.locator('.vc-local-banner');
      await next.or(emptyStudio).waitFor({ timeout: 120_000 });
      const checks = await window.evaluate(async () => {
        const response = await fetch('/api/setup/preflight');
        if (!response.ok) throw new Error('Desktop preflight failed: ' + response.status);
        const report = await response.json();
        return {
          ok: report.ok,
          ramGB: report.device.ram_gb,
          blockers: report.checks.filter((item) => item.status === 'fail').map((item) => item.id),
        };
      });
      console.log('System check:', JSON.stringify(checks));
      await assertEmptyModelStore(window);
      if (checks.ok) {
        assert.deepEqual(checks.blockers, []);
        await next.click({ timeout: 120_000 });
        await later.click();
        console.log('PASS: system check, model choice and explicit deferral');
      } else {
        // A low-memory machine must never see a model pack as the default action.
        assert.deepEqual(checks.blockers, ['ram']);
        assert(checks.ramGB > 0 && checks.ramGB < 8);
        await emptyStudio.click();
        assert.equal(await later.count(), 0);
        console.log('PASS: low memory, explicit entry into an empty studio without installing models');
      }
      await home.getByRole('heading', { name: 'VoiceCheapStudio', exact: true }).waitFor();
      for (const route of ['/dub', '/clone', '/design', '/transcriptions', '/tools', '/audiobook', '/gallery', '/workflows', '/stories']) {
        await window.locator('[data-destination="' + route + '"]').waitFor();
      }
      await window.locator('[data-destination="/dub"]').click();
      await window.getByRole('heading', { name: 'Dubbing', exact: true }).waitFor();
      await window.getByRole('link', { name: 'VoiceCheap Cloud', exact: true }).first().click();
      await window.getByRole('heading', { name: 'Dub in your browser' }).waitFor();
      const plans = window.locator('.vc-cloud a.vc-web-link');
      await plans.waitFor();
      assert.equal(
        await plans.getAttribute('href'),
        'https://www.voicecheap.ai/pricing?utm_source=voicecheap_local&utm_medium=desktop&utm_campaign=cloud_upgrade',
      );
      await window.getByRole('link', { name: 'Home', exact: true }).last().click();
      await home.waitFor();
      await assertEmptyModelStore(window);
      console.log('PASS: no login or model required to open Home, Dubbing and the optional web plans, then return');
    }
    if (existing) {
      const deadline = Date.now() + 120_000;
      for (;;) {
        const current = observeBackendStatus(await window.evaluate(async () => window.voicestudio.backend.getStatus()));
        if (current.stage === 'ready') break;
        if (['setup_required', 'failed', 'crashed', 'port_in_use'].includes(current.stage))
          throw new Error(JSON.stringify(current));
        assert(Date.now() < deadline, 'Existing packaged runtime startup timed out');
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      assert.equal(
        await window.evaluate(async () => (await window.voicestudio.backend.getStatus()).managed),
        true,
      );
    }
    const state = await window.evaluate(async () => {
      const response = await fetch('/api/system/info');
      return {
        status: response.status,
        version: (await response.json()).app_version,
        bridge: typeof window.voicestudio,
      };
    });
    assert.equal(state.status, 200);
    assert.equal(state.bridge, 'object');
    assert(state.version);
    await window.goto('app://voicestudio/#/settings/models');
    await openSettingsSection(window, /^Hugging Face mirror$/);
    await window.getByRole('textbox', { name: 'Custom mirror URL', exact: true }).waitFor();
    assert.deepEqual(errors, []);
    const layout = await window.evaluate(() => ({
      devicePixelRatio,
      width: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    assert(
      layout.scrollWidth <= layout.width + 1,
      'Packaged renderer must not overflow horizontally',
    );
    if (Number.isFinite(scaleFactor) && scaleFactor > 0)
      assert(
        Math.abs(layout.devicePixelRatio - scaleFactor) < 0.05,
        `Expected device scale ${scaleFactor}, received ${layout.devicePixelRatio}`,
      );
    if (process.env.VOICESTUDIO_SCREENSHOT && !extractAndRun) {
      await window.screenshot({ path: process.env.VOICESTUDIO_SCREENSHOT });
    }
    console.log(
      `PASS: packaged ${process.platform}${wayland ? ' Wayland' : ''} renderer, preload bridge and same-origin live backend connection`,
      state.version,
    );
    verifyManagedShutdown = install || Boolean(existing);
  }
} catch (error) {
  const windows = app.windows();
  if (windows[0] && process.env.VOICESTUDIO_SCREENSHOT) {
    await windows[0].screenshot({ path: process.env.VOICESTUDIO_SCREENSHOT }).catch(() => undefined);
  }
  if (windows[0])
    console.error(
      await windows[0]
        .evaluate(async () => window.voicestudio.backend.getStatus())
        .catch(() => 'No bridge'),
    );
  throw error;
} finally {
  try {
    await app.close();
    if (verifyManagedShutdown) {
      const sentinel = join(profile, 'data', 'run_sentinel.json');
      const deadline = Date.now() + 5_000;
      while (existsSync(sentinel) && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(
        existsSync(sentinel),
        false,
        'A deliberate desktop shutdown must retire the backend run sentinel',
      );
      if (workspaceBackend) {
        const { pid, port } = workspaceBackend;
        await assertEventually(
          async () => !processAlive(pid) && !(await backendListening(port)),
          20_000,
          'Desktop closed without releasing its backend process and port',
        );
      }
      console.log('PASS: packaged managed backend shut down cleanly');
    }
  } finally {
    if (!existing && !keepProfile)
      rmSync(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 });
  }
}

async function assertEmptyModelStore(window) {
  const state = await window.evaluate(async () => {
    const [catalogue, installs] = await Promise.all([
      fetch('/api/models'),
      fetch('/api/models/install/status'),
    ]);
    if (!catalogue.ok || !installs.ok) throw new Error('Cannot verify installed models');
    const snapshot = await catalogue.json();
    return {
      known: snapshot.models.length,
      cached: snapshot.models.filter((model) => model.installed !== false || model.incomplete).length,
      bytes: snapshot.total_installed_bytes,
      jobs: (await installs.json()).jobs.length,
    };
  });
  assert(state.known > 0);
  assert.equal(state.cached, 0);
  assert.equal(state.bytes, 0);
  assert.equal(state.jobs, 0);
  console.log('Model store:', JSON.stringify(state));
}

async function assertInstallVisible(button) {
  await button.waitFor();
  const unobscured = await button.evaluate((element) => {
    const { top, bottom, left, right, width, height } = element.getBoundingClientRect();
    return (
      element.closest('footer') !== null &&
      top >= 0 && bottom <= innerHeight && left >= 0 && right <= innerWidth &&
      height >= 40 && width >= 100 &&
      element.contains(document.elementFromPoint(left + width / 2, top + height / 2))
    );
  });
  assert(unobscured, 'Install must be fully visible and clickable before any scrolling');
}

function processAlive(pid) {
  try {
    process.kill(pid, 0); // Existence check only, no signal is sent.
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

function backendListening(port) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ port, host: '127.0.0.1' });
    socket.setTimeout(3000, () => socket.destroy(new Error('Engine probe timed out')));
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', (error) => {
      if (error.code === 'ECONNREFUSED') resolve(false);
      else reject(error);
    });
  });
}

async function assertEventually(check, timeout, message) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(message);
}

async function waitForRuntimeGate(window, timeout) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const state = observeBackendStatus(await window.evaluate(async () => window.voicestudio.backend.getStatus()));
    if (state.stage === 'ready' || state.stage === 'setup_required') return state;
    if (['failed', 'crashed', 'port_in_use'].includes(state.stage)) {
      throw new Error(JSON.stringify(state));
    }
    if (Date.now() >= deadline) throw new Error('Runtime setup gate timed out');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function waitForSetupModels(window, timeout) {
  const deadline = Date.now() + timeout;
  let last = '';
  while (Date.now() < deadline) {
    const state = await window.evaluate(async () => {
      const [setupResponse, jobsResponse] = await Promise.all([
        fetch('/api/setup/status'),
        fetch('/api/models/install/status'),
      ]);
      return {
        setup: setupResponse.ok ? await setupResponse.json() : null,
        jobs: jobsResponse.ok ? await jobsResponse.json() : null,
      };
    });
    if (state.setup?.models_ready) return;
    const job = state.jobs?.jobs?.find((item) => item.repo_id === 'k2-fsa/OmniVoice');
    const summary = [job?.state, job?.phase, job?.bytes_done, job?.total_bytes]
      .filter((value) => value !== undefined && value !== null)
      .join(' ');
    if (summary && summary !== last) {
      console.log('Model:', summary);
      last = summary;
    }
    if (job?.state === 'failed' || job?.state === 'cancelled') {
      throw new Error(`Required model installation ${job.state}: ${job.error || 'unknown error'}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error('Required model installation timed out');
}
