"""Standard-library tests. Only a scripted loopback HTTP server receives data."""
import asyncio
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import tomllib
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'cli'))
sys.path.insert(0, str(ROOT))

from backend import mcp_server
from voicestudio_cli import config, desktop, runtime
from voicestudio_cli.__main__ import build_parser

VIDEO = b'\x00\x00\x00\x18ftypisom\x00fake-video'
WAV = b'RIFF\x00\x00\x00\x00WAVEfake-audio\xff'
LINK = 'https://www.voicecheap.ai/pricing?utm_source=voicecheap_local&utm_medium={}&utm_campaign=cloud_upgrade'


def events(*entries):
    return b': keepalive\n\n' + b''.join(b'data: ' + json.dumps(row).encode() + b'\n\n' for row in entries)


def job(target='fr'):
    responses = {
        '/health': {'status': 'ok', 'version': '0.6.1'},
        '/engines': {'asr': {'active': 'faster-whisper'}, 'tts': {'active': 'omnivoice'}},
        '/engines/translation': {'engines': [{'id': 'argos', 'ready': True}, {'id': 'nllb', 'ready': True}]},
        '/profiles': [{'id': 'p1', 'name': 'Narrator'}],
        '/generate': WAV,
        '/dub/upload': {'task_id': 'prepare', 'job_id': 'test-1'},
        '/tasks/stream/prepare': events({'type': 'extract_start'}, {'type': 'ready', 'job_id': 'test-1'}),
        '/dub/transcribe/test-1': {'source_lang': 'en', 'segments': [
            {'id': 0, 'start': 0, 'end': 1.5, 'text': 'one'},
            {'id': 's2', 'start': 2, 'end': 4, 'text_original': 'two', 'text': 'draft'},
        ]},
        '/dub/translate': {'target_lang': target, 'translated': [
            {'id': 's2', 'text': 'deux'}, {'id': '0', 'text': 'un'},
        ]},
        '/dub/generate/test-1': {'task_id': 'render'},
        '/tasks/stream/render': events({'type': 'progress'}, {'type': 'done', 'segments_processed': 2,
                                                           'tracks': [target], 'language_code': target}),
        '/dub/download/test-1': VIDEO,
    }
    source = responses['/dub/transcribe/test-1']
    source['segments'][0]['profile_id'] = 'auto:Speaker_1'
    source['segments'][1]['profile_id'] = 'unexpected-saved-voice'
    responses['/dub/transcribe-stream/test-1'] = (
        b'event: final\ndata: ' + json.dumps(source).encode() + b'\n\nevent: done\ndata: {}\n\n'
    )
    return responses


@contextmanager
def backend(responses):
    calls = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            path = urlsplit(self.path)
            body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
            if self.headers.get_content_type() == 'application/json':
                body = json.loads(body)
            calls.append((self.command, path.path, parse_qs(path.query), body))
            entry = responses.get(path.path, (404, {'error': 'Unexpected route'}))
            status, data = entry if isinstance(entry, tuple) else (200, entry)
            if isinstance(data, bytes):
                mime = ('text/event-stream' if path.path.startswith(('/tasks/', '/dub/transcribe-stream/')) else
                        'audio/wav' if path.path == '/generate' else 'video/mp4')
            else:
                mime, data = 'application/json', json.dumps(data).encode()
            self.send_response(status)
            self.send_header('X-OmniVoice-Backend', '0.6.1')
            self.send_header('Content-Type', mime)
            self.send_header('Content-Length', str(len(data) + int(responses.get('truncated') == path.path)))
            self.end_headers()
            self.wfile.write(data)

        do_POST = do_GET

    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        thread = threading.Thread(target=server.serve_forever, args=(.02,), daemon=True)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}', calls
        finally:
            server.shutdown()
            thread.join()


class LocalTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir=ROOT / 'cli')
        self.addCleanup(tmp.cleanup)
        self.work = Path(tmp.name)
        self.marker = self.work / 'upgrade-shown'
        self.env = {key: value for key, value in os.environ.items()
                    if key in {'PATH', 'SystemRoot', 'SYSTEMROOT', 'LANG'}}
        self.env.update(HOME=str(self.work), USERPROFILE=str(self.work), LOCALAPPDATA=str(self.work),
                        VOICECHEAP_LOCAL_CONFIG=str(self.work / 'config.json'),
                        VOICECHEAP_LOCAL_USER_DATA=str(self.work), TMPDIR=str(self.work),
                        TEMP=str(self.work), TMP=str(self.work), PYTHONDONTWRITEBYTECODE='1')
        (self.work / 'input.mp4').write_bytes(VIDEO)
        self.dub = ['dub', 'run', 'input.mp4', '-o', 'out.mp4']
        self.voice = ['voiceover', '--voice', 'Narrator', 'read this']

    def test_one_shot_voice_refuses_an_unrelated_healthy_listener_before_sending_text(self):
        destination = self.work / 'private.wav'
        with backend(job()) as (url, calls):
            result = self.cli('voiceover', '--voice', 'Narrator', 'Private first line',
                              '-o', str(destination), '--json', '--include-upgrade', url=url,
                              VOICECHEAP_LOCAL_FIRST_VOICE_SECRET='a' * 64)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b'wrong_service', result.stderr)
        self.assertTrue(calls)
        self.assertTrue(all(method == 'GET' and path == '/health' and not body
                            for method, path, _, body in calls))
        self.assertFalse(destination.exists())
        self.assertFalse(self.marker.exists())

    def cli(self, *argv, url=None, **options):
        env = self.env | options
        if url:
            env['VOICECHEAP_LOCAL_URL'] = url
        return subprocess.run([sys.executable, str(ROOT / 'bin/voicecheap'), *argv], cwd=self.work,
                              capture_output=True, timeout=15, env=env)

    def test_builtin_presets_do_not_send_any_saved_profile(self):
        data = job()
        data['/engines']['tts']['backends'] = [{'id':'kittentts','preset_voices':['expr-voice-2-f']}]
        with backend(data) as (url, calls):
            args = ['voiceover','This is a test','--engine','kittentts','--preset']
            invalid = self.cli(*args, 'unknown', '-o', 'nothing.wav', url=url)
            self.assertNotEqual(invalid.returncode,0)
            self.assertFalse(any(c[0]=='POST' for c in calls))
            result = self.cli(*args, 'expr-voice-2-f', '-o', 'read.wav', url=url)
            self.assertEqual(result.returncode,0,result.stderr)
        self.assertIn(b'name="preset_voice"',calls[-1][3])
        self.assertNotIn(b'profile_id',calls[-1][3])
        self.assertEqual((self.work/'read.wav').read_bytes(),WAV)

    def test_linux_discovery_matches_the_installer(self):
        with patch.object(sys, 'platform', 'linux'), patch.object(Path, 'home', return_value=self.work):
            self.assertEqual(desktop.desktop_candidates()[0], self.work / 'Applications/VoiceCheap Local.AppImage')

    def test_remote_audio_uses_a_relative_path_instead_of_localhost(self):
        with patch.dict(os.environ, {'VOICECHEAP_LOCAL_MCP_OUTPUT_MODE': 'files'}, clear=True):
            result = asyncio.run(mcp_server._speech_result('abc123', 1, 1, WAV, ''))
        self.assertEqual(result['audio_url'], '/audio/abc123.wav')
        self.assertNotIn('output_path', result)
        self.assertNotIn('wav_base64', result)

    def test_docker_playback_and_confined_output(self):
        env = {'VOICECHEAP_LOCAL_MCP_OUTPUT_MODE': 'files',
               'VOICECHEAP_LOCAL_MCP_BASE_PATH': str(self.work),
               'VOICECHEAP_LOCAL_MCP_AUDIO_ORIGIN': 'http://127.0.0.1:49370'}
        with patch.dict(os.environ, env, clear=True):
            result = asyncio.run(mcp_server._speech_result('abc123', 1, 1, WAV, ''))
            self.assertEqual(result['audio_url'], 'http://127.0.0.1:49370/audio/abc123.wav')
            self.assertEqual(result['output_path'], 'abc123.wav')
            self.assertEqual((self.work / 'abc123.wav').read_bytes(), WAV)
            for bad in ['https://user:pw@example.org', 'http://example.org', 'https://example.org/?foo']:
                os.environ['VOICECHEAP_LOCAL_MCP_AUDIO_ORIGIN'] = bad
                self.assertEqual(mcp_server._shared_audio_origin(), '')

    def test_from_checkout_and_isolation(self):
        version = self.cli('--version')
        self.assertEqual(version.returncode, 0, version.stderr)
        self.assertIn(b'VoiceCheap Local', version.stdout)
        legacy = dict(OMNIVOICE_PORT='3900', VOICESTUDIO_URL='http://127.0.0.1:3900',
                      VOICESTUDIO_CONFIG='old.json', OMNIVOICE_API_KEY='fake')
        result = self.cli('connection', 'show', '--json', **legacy)
        self.assertEqual(json.loads(result.stdout), {'url': 'http://127.0.0.1:49370',
                                                      'authenticated': False, 'source': 'default'})
        self.assertIn(b'voicecheap __complete', self.cli('completion', 'bash').stdout)
        self.assertNotIn(b'voicestudio', self.cli('completion', 'bash').stdout)
        self.assertFalse(json.loads(self.cli('update', '--json').stdout)['automatic'])
        self.assertNotEqual(self.cli('--voicestudio-check-updates').returncode, 0)
        self.assertFalse(self.marker.exists())

    def test_app_paths_and_backend_launch_contract(self):
        with patch.dict(os.environ, {'VOICESTUDIO_USER_DATA': 'old', 'OMNIVOICE_API_URL': 'https://invalid',
                                     'HOME':str(self.work), 'USERPROFILE':str(self.work)},
                        clear=True), patch.object(sys, 'platform', 'darwin'):
            self.assertEqual(config.config_path().parent.name, 'voicecheap-local-cli')
            self.assertEqual(runtime.user_data().name, 'VoiceCheap Local')
            self.assertIn(Path('/Applications/VoiceCheap Local.app'), desktop.desktop_candidates())
            self.assertNotIn('OMNIVOICE_API_URL', desktop.desktop_environment())
        with (patch.dict(os.environ, self.env, clear=True), patch.object(Path, 'is_file', return_value=True),
              patch.object(subprocess, 'run') as launch):
            launch.return_value.returncode = 0
            runtime.serve_checkout()
            command = launch.call_args.args[0]
            self.assertEqual(command[1:], ['-m', 'uvicorn', 'main:app', '--app-dir', 'backend',
                                           '--host', '127.0.0.1', '--port', '49370'])
            self.assertEqual(launch.call_args.kwargs['cwd'], ROOT)
            self.assertEqual(launch.call_args.kwargs['env']['HF_HUB_OFFLINE'], '1')

    def test_dub_delivers_french_in_timeline_order(self):
        with backend(job()) as (url, calls):
            result = self.cli(*self.dub, '--json', '--include-upgrade', '--voice', 'Narrator', url=url)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, b'')
        saved = json.loads(result.stdout)
        self.assertEqual(saved['optional_upgrade']['url'], LINK.format('cli'))
        self.assertEqual(saved['target_lang'], 'fr')
        self.assertEqual((self.work / 'out.mp4').read_bytes(), VIDEO)
        self.assertEqual([call[1] for call in calls], [path for path in job() if path not in ('/generate', '/dub/transcribe-stream/test-1')])
        self.assertIn(b'name="video"; filename="input.mp4"', calls[4][3])
        self.assertIn(b'false', calls[4][3])
        translation = calls[7][3]
        self.assertEqual((translation['provider'], translation['quality']), ('argos', 'fast'))
        self.assertEqual(translation['segments'][1]['text'], 'two')
        render = calls[8][3]
        self.assertEqual(render['segment_ids'], ['0', 's2'])
        self.assertEqual([(s['text'], s['profile_id'], s['start']) for s in render['segments']],
                         [('un', 'p1', 0), ('deux', 'p1', 2)])
        self.assertEqual(calls[-1][2], {'default_track': ['fr'], 'include_tracks': ['fr']})

    def test_other_language_and_raw_output(self):
        with backend(job('de')) as (url, calls):
            result = self.cli('dub', 'run', 'input.mp4', '--source', 'en', '--to', 'de',
                              '--provider', 'nllb', '-o', '-', '--json', '--include-upgrade', url=url)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, VIDEO)
        self.assertEqual(result.stderr, b'')
        self.assertEqual(calls[-1][2]['include_tracks'], ['de'])
        self.assertEqual(calls[-4][3]['provider'], 'nllb')
        self.assertEqual(calls[-5][:3], ('GET', '/dub/transcribe-stream/test-1', {'per_segment_refs': ['true']}))
        self.assertEqual([s['profile_id'] for s in calls[-3][3]['segments']], ['auto:Speaker_1', ''])
        self.assertFalse(self.marker.exists())

    def test_no_upload_without_local_backend_or_ready_engines(self):
        result = self.cli(*self.dub, '--json', url='https://invalid.example')
        self.assertEqual(json.loads(result.stderr)['error']['code'], 'local_required')
        with backend(job()) as (url, calls):
            (self.work / 'backend.json').write_text(json.dumps({'schema': 1, 'url': url, 'remote': True}))
            self.assertNotEqual(self.cli(*self.dub).returncode, 0)
            self.assertEqual(calls, [])
        for change in ({'/engines': {'asr': {'active': 'openai-compat-asr'}}},
                       {'/engines/translation': {'engines': []}}):
            with backend(job() | change) as (url, calls):
                result = self.cli(*self.dub, url=url)
            self.assertNotEqual(result.returncode, 0)
            self.assertTrue(all(call[0] == 'GET' for call in calls))
        self.assertFalse(self.marker.exists())

    def test_failures_never_advance_or_overwrite(self):
        output = self.work / 'out.mp4'
        output.write_bytes(b'old')
        cases = [
            ('/tasks/stream/prepare', events({'type': 'cancelled'})),
            ('/dub/transcribe-stream/test-1', b'event: done\ndata: {}\n\n'),
            ('/dub/transcribe-stream/test-1', b'event: aborted\ndata: {}\n\n'),
            ('/dub/transcribe-stream/test-1', b'event: final\ndata: {"segments":[]}\n\n'),
            ('/dub/translate', (403, {'detail': {'message': 'Review the model license'}})),
            ('/dub/translate', {'translated': [{'id': '0', 'text': 'un'}]}),
            ('/dub/translate', {'translated': [{'id': '0', 'text': 'one', 'error': 'failure'}]}),
            ('/tasks/stream/render', events({'type': 'progress'})),
            ('/tasks/stream/render', events({'type': 'error', 'error': 'failed'})),
            ('/tasks/stream/render', events({'type': 'done', 'language_code': 'es'})),
            ('/dub/download/test-1', {'error': 'no video'}),
            ('/dub/download/test-1', b''),
        ]
        for path, response in cases:
            with self.subTest(path=path, response=response), backend(job() | {path: response}) as (url, calls):
                result = self.cli(*self.dub, '--json', '--include-upgrade', '--overwrite', url=url)
                self.assertNotEqual(result.returncode, 0)
                self.assertNotEqual(json.loads(result.stderr)['error']['code'], 'internal_error')
                self.assertEqual(calls[-1][1], path)
                self.assertFalse(any('accept' in call[1] or 'install' in call[1] for call in calls))
                self.assertEqual(output.read_bytes(), b'old')
                self.assertFalse(self.marker.exists())
                self.assertEqual(result.stdout, b'')

    def test_voiceover_uses_speak_and_shows_human_option_once(self):
        with backend(job()) as (url, calls):
            first = self.cli(*self.voice, '-o', 'first.wav', url=url)
            second = self.cli('speak', *self.voice[1:], '-o', 'second.wav', url=url)
            raw = self.cli(*self.voice, '-o', '-', url=url)
        self.assertEqual(first.returncode, 0, first.stderr)
        self.assertEqual((self.work / 'first.wav').read_bytes(), WAV)
        self.assertIn(b'Optional paid alternative', first.stderr)
        self.assertIn(LINK.format('cli').encode(), first.stderr)
        self.assertNotIn(b'utm_', first.stdout + second.stdout + second.stderr + raw.stderr)
        self.assertEqual(raw.stdout, WAV)
        self.assertEqual([path for _, path, _, _ in calls].count('/generate'), 3)
        self.assertIn(b'name="profile_id"\r\n\r\np1', calls[-1][3])

    def test_opt_out_and_json_do_not_spend_hint(self):
        with backend(job()) as (url, _):
            for i, (flags, env) in enumerate([(['--no-upgrade'], {}), (['--json'], {}),
                                              (['--json', '--include-upgrade'], {'VOICECHEAP_LOCAL_NO_UPGRADE': '1'})]):
                result = self.cli(*self.voice, '-o', f'{i}.wav', *flags, url=url, **env)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertNotIn(b'utm_', result.stdout + result.stderr)
                self.assertFalse(self.marker.exists())

    def test_truncated_media_never_delivered(self):
        with backend(job() | {'truncated': '/generate'}) as (url, _):
            result = self.cli(*self.voice, '-o', 'test.wav', url=url)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.work / 'test.wav').exists())
        self.assertFalse(list(self.work.glob('*.part')))
        self.assertFalse(self.marker.exists())

    def test_mcp_config_and_shared_marker(self):
        record = {'schema': 1, 'url': 'http://127.0.0.1:49200'}
        (self.work / 'backend.json').write_text(json.dumps(record))
        settings = self.cli('integrations', 'mcp', 'config', '--json')
        self.assertEqual(json.loads(settings.stdout)['mcpServers']['voicecheap']['url'], record['url'] + '/mcp/')
        with patch.dict(os.environ, self.env, clear=True):
            def deliver(name, opt=True):
                return asyncio.run(mcp_server._speech_result(name, .1, 1, WAV, record['url'], include_upgrade=opt))

            self.assertNotIn('optional_upgrade', deliver('urlonly'))
            os.environ['VOICECHEAP_LOCAL_MCP_BASE_PATH'] = str(self.work)
            self.assertNotIn('optional_upgrade', deliver('default', False))
            os.environ['VOICECHEAP_LOCAL_NO_UPGRADE'] = '1'
            self.assertNotIn('optional_upgrade', deliver('silent'))
            del os.environ['VOICECHEAP_LOCAL_NO_UPGRADE']
            with self.assertRaises(FileExistsError):
                deliver('default')
            self.assertFalse(self.marker.exists())
            delivered = deliver('recording')
            self.assertEqual(delivered['optional_upgrade']['url'], LINK.format('mcp'))
            self.assertEqual(Path(delivered['output_path']).read_bytes(), WAV)
            self.assertNotIn('wav_base64', delivered)
            self.assertNotIn('optional_upgrade', deliver('second'))
        with backend(job()) as (url, _):
            result = self.cli(*self.voice, '-o', 'cli.wav', url=url)
        self.assertEqual(result.returncode, 0)
        self.assertNotIn(b'utm_', result.stderr)

    def test_no_license_acceptance_or_install_from_yes(self):
        repo = 'local/model'
        data = job() | {
            '/models': {'models': [{'repo_id': repo, 'installed': False}]},
            '/models/licenses/acceptance/local%2Fmodel': {'required': True, 'accepted': False},
            '/models/licenses/details/local%2Fmodel': {'info': {'license': 'example'}},
        }
        with backend(data) as (url, calls):
            result = self.cli('models', 'install', repo, '--yes', '--json', url=url)
        self.assertEqual(json.loads(result.stderr)['error']['code'], 'license_required')
        self.assertTrue(all(call[0] == 'GET' for call in calls))
        self.assertFalse(self.marker.exists())

    def test_source_and_existing_destinations_are_protected(self):
        with backend(job()) as (url, calls):
            for flags in ([], ['--overwrite']):
                result = self.cli('dub', 'run', 'input.mp4', '-o', 'input.mp4', *flags, url=url)
                self.assertNotEqual(result.returncode, 0)
            (self.work / 'script.txt').write_text('Keep me')
            result = self.cli('voiceover', '--text-file', 'script.txt', '--voice', 'p1',
                              '-o', 'script.txt', '--overwrite', url=url)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual((self.work / 'script.txt').read_text(), 'Keep me')
            self.assertFalse(calls)
        self.assertEqual((self.work / 'input.mp4').read_bytes(), VIDEO)

    def test_missing_language_pack_is_actionable_without_automatic_install(self):
        missing = {'error': 'Install the Argos language pack for en to fr before translating.'}
        with backend(job() | {'/dub/translate': (409, missing)}) as (url, calls):
            result = self.cli(*self.dub, '--json', url=url)
        error = json.loads(result.stderr)['error']
        self.assertIn('Dub translate (job test-1)', error['message'])
        self.assertIn('Argos language pack', error['message'])
        self.assertEqual(calls[-1][1], '/dub/translate')
        self.assertFalse((self.work / 'out.mp4').exists())
        self.assertFalse(self.marker.exists())

    def test_stdio_shim_is_local_and_stdout_is_only_json_rpc(self):
        # The URL and framing checks need no HTTP package or active server.
        from io import StringIO
        with patch.dict(sys.modules, {'httpx': object()}):
            from backend.mcp_shim import __main__ as shim
        with patch.dict(os.environ, {'OMNIVOICE_URL': 'https://old.invalid'}, clear=True):
            self.assertEqual(shim._base_url()[0], 'http://127.0.0.1:49370/mcp/')
            os.environ['VOICECHEAP_LOCAL_URL'] = 'http://localhost:50010/test'
            self.assertEqual(shim._base_url()[1], 'http://localhost:50010/test/health')
            for invalid in ['https://remote.invalid', 'http://127.0.0.1:0', 'http://localhost?key=invalid']:
                os.environ['VOICECHEAP_LOCAL_URL'] = invalid
                with self.assertRaises(ValueError):
                    shim._base_url()
        with patch.object(sys, 'stdout', StringIO()) as buffer:
            payload = {'jsonrpc': '2.0', 'id': 1, 'result': {}}
            shim._write_stdout(payload)
            self.assertEqual(json.loads(buffer.getvalue()), payload)
            self.assertEqual(buffer.getvalue().count('\n'), 1)

    def test_bundled_command_resolves_its_own_app_and_launch_flags(self):
        executable = self.work / 'voicecheap'
        target = self.work / 'voicecheap-desktop'
        target.touch(mode=0o755)
        (self.work / 'desktop.json').write_text(json.dumps({'executable': target.name}))
        with (patch.dict(os.environ, self.env, clear=True), patch.object(sys, 'frozen', True, create=True),
              patch.object(sys, 'executable', str(executable)), patch.object(subprocess, 'Popen') as launch):
            self.assertEqual(desktop.resolve_desktop(), [str(target.resolve())])
            with patch.object(desktop, 'desktop_environment', return_value={}):
                desktop.desktop_process([desktop.BACKGROUND_FLAG])
            self.assertEqual(launch.call_args.args[0], [str(target.resolve()), '--voicestudio-background',
                                                        '--user-data-dir=' + str(self.work)])
        package = tomllib.loads((ROOT / 'cli/pyproject.toml').read_text())
        self.assertEqual(package['project']['scripts'], {'voicecheap': 'voicestudio_cli.__main__:main'})
        self.assertEqual(package['project']['license'], 'AGPL-3.0-only')

    def test_new_commands_are_discoverable(self):
        root, nodes = build_parser()
        self.assertEqual(root.prog, 'voicecheap')
        self.assertIn(('dub', 'run'), nodes)
        self.assertIn(('voiceover',), nodes)
        self.assertIn(('backend',), nodes)


if __name__ == '__main__':
    unittest.main()
