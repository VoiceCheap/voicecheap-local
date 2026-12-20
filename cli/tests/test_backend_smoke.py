"""Opt-in smoke test for an already running local server. No launch, installs or media."""
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
BASE = 'http://127.0.0.1:49370'


@unittest.skipUnless(os.environ.get('VOICECHEAP_LOCAL_READ_ONLY_SMOKE') == '1', 'requires a running local backend')
class LocalBackendSmoke(unittest.TestCase):
    def run_cli(self, *args):
        # Explicit --url bypasses desktop auto-start, discovery and saved targets.
        env = {key: os.environ[key] for key in ('PATH', 'SystemRoot', 'LANG') if key in os.environ}
        env['VOICECHEAP_LOCAL_CONFIG'] = str(ROOT / 'cli/tests/.unused-smoke-config.json')
        result = subprocess.run(
            [sys.executable, '-B', str(ROOT / 'bin/voicecheap'), '--url', BASE, '--timeout', '8', '--json', *args],
            env=env, cwd=ROOT, timeout=12, capture_output=True,
        )
        # Never include profiles, credentials or other server data in test reports.
        self.assertEqual(result.returncode, 0, f'Failed read-only command: {" ".join(args)}')
        return json.loads(result.stdout)

    def test_connection(self):
        for command in [('status',), ('connection', 'test')]:
            data = self.run_cli(*command)
            self.assertTrue(data['running'])
            self.assertEqual(data['status'], 'ok')
            self.assertEqual(data['url'], BASE)

    def test_inventories(self):
        self.assertTrue(isinstance(self.run_cli('voices', 'list'), list))
        self.assertTrue(isinstance(self.run_cli('integrations', 'mcp', 'bindings', 'list'), list))
        self.assertTrue({'tts', 'asr'}.issubset(self.run_cli('engines', 'list')))

    def test_exported_client_ids(self):
        for client in ('claude-code', 'cursor', 'generic', 'codex'):
            data = self.run_cli('integrations', 'mcp', 'config', '--client', client)
            if client == 'codex':
                import tomllib
                server = tomllib.loads(data)['mcp_servers']['voicecheap']
                headers = server['http_headers']
            else:
                server = data['mcpServers']['voicecheap']
                headers = server['headers']
            self.assertEqual(server['url'], BASE + '/mcp/')
            self.assertEqual(headers, {'X-OmniVoice-Client-Id': client})


if __name__ == '__main__':
    unittest.main()
