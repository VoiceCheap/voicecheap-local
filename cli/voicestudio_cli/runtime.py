"""Reach the desktop app's local backend, starting the app in the background.

Only the explicit backend command starts a source server. When no backend answers, it
starts the installed desktop app without a window; the app's own supervisor
starts the backend with the same environment and port selection as the GUI,
publishes the address in ``backend.json``, and stops after an idle period.
Opening the app later shows a window in that same process.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import time

from .config import backend_port, loopback, normalize_credential, normalize_url, sandbox_group_dir
from .desktop import BACKGROUND_FLAG, STOP_FLAG, desktop_environment, desktop_process
from .errors import CLIError
from .transport import Client

# Questions about live state must not create a backend just to answer "nothing".
OBSERVE = frozenset('''batch cancel|batch delete|batch download|batch list|batch show|batch retry|
calls delete|calls events|calls hangup|calls list|calls say|calls show|calls takeover|
diagnostics flush-memory|diagnostics notifications|diagnostics system|dub cancel|
engines install-status|jobs cancel|models install-cancel|models install-status|
models loaded|models unload|sharing disable|sharing status|sharing tailscale disable|
sharing tailscale status|status|connection test'''.replace('\n', '').split('|'))

DISCOVERY_FILE = 'backend.json'


def serve_checkout():
    """Explicit foreground launch only. No package manager, auto-sync or install."""
    root = Path(__file__).resolve().parents[2]
    python = root / '.venv' / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    if not (root / 'backend/main.py').is_file() or not python.is_file() or getattr(sys, 'frozen', False):
        raise CLIError('setup_required', 'Use bin/voicecheap backend in a prepared checkout. See docs/agents-local.md.')
    port = str(backend_port())
    env = desktop_environment()
    env.update(OMNIVOICE_BIND_HOST='127.0.0.1', OMNIVOICE_PORT=port, HF_HUB_OFFLINE='1',
               TRANSFORMERS_OFFLINE='1', TRANSLATE_PROVIDER='argos')
    result = subprocess.run([str(python), '-m', 'uvicorn', 'main:app', '--app-dir', 'backend',
                             '--host', '127.0.0.1', '--port', port], cwd=root, env=env, stdout=sys.stderr)
    if result.returncode:
        raise CLIError('backend_failed', f'Local server exited with status {result.returncode}.')
    return {'stopped': True}


def user_data():
    if override := os.environ.get('VOICECHEAP_LOCAL_USER_DATA'):
        return Path(override).expanduser()
    # The Mac App Store app publishes its record where its sandboxed command can read it.
    if group := sandbox_group_dir():
        return group
    if sys.platform == 'darwin':
        return Path.home() / 'Library/Application Support/VoiceCheap Local'
    if sys.platform == 'win32':
        return Path(os.environ.get('APPDATA', Path.home() / 'AppData/Roaming')) / 'VoiceCheap Local'
    return Path(os.environ.get('XDG_CONFIG_HOME', Path.home() / '.config')) / 'VoiceCheap Local'


def discovery():
    """The running app's published backend record, or None."""
    try:
        record = json.loads((user_data() / DISCOVERY_FILE).read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None
    if not isinstance(record, dict) or record.get('schema') != 1 or not isinstance(record.get('url'), str):
        return None
    from urllib.parse import urlsplit
    try:
        record['url'] = normalize_url(record['url'])
        parsed = urlsplit(record['url'])
    except (CLIError, ValueError):
        return None
    if not record.get('remote') and (parsed.scheme != 'http' or not loopback(parsed.hostname)):
        return None  # A local record must never redirect requests off this machine.
    return record


def healthy(url):
    try:
        Client(url, '', 1).health()
        return True
    except CLIError:
        return False


def running_backend(default_url):
    """The URL of a live local backend: the app's published one, else the default."""
    record = discovery()
    if record and record.get('remote'):
        raise CLIError('remote_backend',
                       'VoiceCheap Local is using a remote backend. Switch to a local backend in the app.')
    # The default port may belong to another profile; a chosen profile is only
    # reached through its own published record.
    fallback = [] if os.environ.get('VOICECHEAP_LOCAL_USER_DATA') else [default_url]
    for url in ([record['url']] if record else []) + fallback:
        if healthy(url):
            return url, record if record and record['url'] == url else None
    return None, record


def _check_stage(record):
    stage = record.get('stage') if record else None
    if stage == 'setup_required':
        raise CLIError('runtime_not_ready', 'VoiceCheap Local has not finished setup. Open VoiceCheap Local, complete '
                       'setup, then run this command again.')
    if stage in {'failed', 'crashed', 'port_in_use'}:  # the app does not restart these on its own
        raise CLIError('backend_failed', 'VoiceCheap Local could not start its backend. Open VoiceCheap Local to see '
                       'why and repair it, then run this command again.')


def startup_budget():
    try:
        value = float(os.environ.get('VOICECHEAP_LOCAL_STARTUP_BUDGET_S', ''))
    except ValueError:
        value = 0
    # Electron's low-spec budget doubles its default; never give up before it.
    return value if value > 0 else 600


def start_backend(default_url, *, quiet=False):
    """Start the desktop app in the background and wait for its backend."""
    before = discovery()
    started = time.monotonic()
    try:
        child = desktop_process([BACKGROUND_FLAG], detached=True)
    except CLIError as exc:
        if exc.code != 'desktop_not_found':
            raise
        raise CLIError('backend_stopped', 'VoiceCheap Local is not running and the desktop app was not found. '
                       'Start a prepared checkout with "voicecheap backend", or set VOICECHEAP_LOCAL_DESKTOP_APP.') from None
    if not quiet:
        print('Starting VoiceCheap Local in the background…', file=sys.stderr, flush=True)
    deadline = started + startup_budget()
    while time.monotonic() < deadline:
        url, record = running_backend(default_url)
        if url:
            return url
        code = child.poll()
        # A record left from before this launch may describe a process that is
        # gone; trust it once it changed, or once an existing instance took over.
        if record and (record != before or code == 0):
            _check_stage(record)
        if code not in (None, 0):
            raise CLIError('backend_failed', f'VoiceCheap Local exited during startup (status {code}). Open '
                           'VoiceCheap Local to see why.')
        time.sleep(.5)
    raise CLIError('runtime_timeout', 'VoiceCheap Local did not finish starting its backend in time. Open '
                   'VoiceCheap Local to see its progress, or run "voicecheap status".')


def stop_backend(default_url):
    record = discovery()
    url = record['url'] if record and not record.get('remote') else None
    if not url or not healthy(url):
        if not os.environ.get('VOICECHEAP_LOCAL_USER_DATA') and healthy(default_url):
            raise CLIError('not_app_owned', f'VoiceCheap Local at {default_url} cannot be stopped from the terminal: it '
                           'was started by an older VoiceCheap Local app, a source checkout or Docker. Quit it where it '
                           'was started (update VoiceCheap Local to stop it from the terminal next time).')
        return {'stopped': False, 'message': 'VoiceCheap Local is not running.'}
    if record.get('window'):
        raise CLIError('app_open', 'VoiceCheap Local is open in a window. Quit it from the app to stop it.')
    try:
        desktop_process([STOP_FLAG]).wait(timeout=30)
    except subprocess.TimeoutExpired:
        pass  # still running; the health poll below reports the timeout
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if not healthy(url):
            return {'stopped': True, 'message': 'VoiceCheap Local stopped.'}
        time.sleep(.5)
    raise CLIError('stop_timeout', 'VoiceCheap Local did not stop within 30 seconds; quit it from the app.')


class LocalClient(Client):
    """The default target: this machine's desktop app, started when needed."""

    def __init__(self, url, key, timeout, command, *, quiet=False):
        super().__init__(url, key, timeout)
        self.command = command
        self.quiet = quiet
        self.remote = None

    def _resolve(self):
        url, _record = running_backend(self.url)
        if not url:
            if self.command in OBSERVE:
                raise CLIError('backend_stopped', 'VoiceCheap Local is not running, so nothing is active. Open '
                               'VoiceCheap Local, or run any other command to start it in the background.')
            url = start_backend(self.url, quiet=self.quiet)
        if url != self.url:
            # A saved credential is bound to its origin; only the environment key may follow.
            self.key = normalize_credential(os.environ.get('VOICECHEAP_LOCAL_API_KEY', ''))
        self.url = url
        self.remote = Client(url, self.key, self.timeout)

    def open(self, method, path, **kwargs):
        if self.remote is None:
            self._resolve()
        return self.remote.open(method, path, **kwargs)

    def health(self):
        if self.remote is None:
            self._resolve()
        return self.remote.health()
