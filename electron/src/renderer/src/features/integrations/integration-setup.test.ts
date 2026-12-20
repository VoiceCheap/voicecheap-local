import { afterEach, expect, it, vi } from 'vitest';
import {
  INTEGRATION_CATALOG,
  integrationSlug,
  getIntegrationBySlug,
} from '@shared/config/integration-catalog';
import {
  INTEGRATION_CATEGORIES,
  integrationCategoryKey,
  isIntegrationCategory,
} from './integration-categories';
import genericLogo from '@shared/assets/integrations/integration-generic.svg';
import { installRandomUUID } from '../../lib/random-uuid';

afterEach(() => vi.unstubAllGlobals());

it('gives every catalog category its own label key, never one borrowed from another feature', () => {
  const labels = en.integrationCatalog.category as Record<string, string>;
  const used = new Set(INTEGRATION_CATALOG.map((entry) => entry.category));
  for (const category of used) {
    expect(isIntegrationCategory(category), category).toBe(true);
    expect(integrationCategoryKey(category)).toBe(`integrationCatalog.category.${category}`);
  }
  for (const category of INTEGRATION_CATEGORIES) expect(labels[category], category).toBeTruthy();
  const shown = INTEGRATION_CATEGORIES.map((category) => labels[category]);
  expect(new Set(shown).size).toBe(shown.length);
  expect(labels.comms).toBe('Calling & voice agents');
  expect(integrationCategoryKey('unknown')).toBe('integrationCatalog.category.other');
});

it('gives every directory entry one stable route and its actual category', () => {
  const slugs = INTEGRATION_CATALOG.map((entry) => integrationSlug(entry.name));
  expect(new Set(slugs).size).toBe(slugs.length);
  expect(getIntegrationBySlug('n8n')?.category).toBe('automation');
  expect(getIntegrationBySlug('claude-code')?.category).toBe('agents');
});

import { mcpSetup, remoteAuth } from './mcp-setup';
it('exports client-specific HTTP configuration for the actual backend and port', () => {
  const claude = mcpSetup('claude-code', 'http://127.0.0.1:49382');
  const cursor = mcpSetup('cursor', 'https://voice.example/backend/');
  expect(claude?.file).toBe('.mcp.json');
  expect(JSON.parse(claude!.text).mcpServers.voicecheap).toEqual({
    type: 'http',
    url: 'http://127.0.0.1:49382/mcp/',
    headers: { 'X-OmniVoice-Client-Id': 'claude-code' },
  });
  expect(cursor?.file).toBe('.cursor/mcp.json');
  expect(JSON.parse(cursor!.text).mcpServers.voicecheap).toEqual({
    url: 'https://voice.example/backend/mcp/',
    headers: {
      'X-OmniVoice-Client-Id': 'cursor',
      Authorization: 'Bearer ${env:VOICECHEAP_LOCAL_API_KEY}',
    },
  });
});
it('never exports credentials, unsafe URLs, or unsupported client configurations', () => {
  for (const url of [
    '',
    'file:///tmp/backend',
    'http://secret:password@localhost:49370',
    'https://host/?key=secret',
    'https://host/#secret',
  ]) {
    expect(mcpSetup('claude-code', url)).toBeNull();
  }
  expect(mcpSetup('constructor', 'http://localhost:49370')).toBeNull();
  expect(mcpSetup('twilio', 'http://localhost:49370')).toBeNull();
});

import { n8nSetup } from './n8n-setup';
it('exports an n8n workflow when randomUUID is unavailable on a LAN origin', () => {
  vi.stubGlobal('crypto', {
    getRandomValues: (bytes: Uint8Array) => {
      bytes.fill(7);
      return bytes;
    },
  });
  installRandomUUID();

  const setup = n8nSetup('n8n', 'http://192.168.0.110:49370');
  expect(JSON.parse(setup!.text).id).toMatch(/^[a-f0-9]{20}$/);
});
it('exports a manual n8n workflow to the current backend without credentials', () => {
  const setup = n8nSetup('n8n', 'https://voice.example/backend/');
  const workflow = JSON.parse(setup!.text);
  expect(workflow.active).toBe(false);
  expect(workflow.id).toMatch(/^[a-f0-9]{20}$/);
  expect(JSON.parse(n8nSetup('n8n', 'https://voice.example/backend/')!.text).id).not.toBe(
    workflow.id,
  );
  expect(workflow.nodes[0].type).toBe('n8n-nodes-base.manualTrigger');
  const request = workflow.nodes[1];
  expect(request.parameters.url).toBe('https://voice.example/backend/v1/audio/speech');
  expect(request.parameters.method).toBe('POST');
  expect(JSON.parse(request.parameters.jsonBody)).toEqual({
    model: 'tts-1',
    input: 'VoiceCheap Local',
    voice: 'default',
    response_format: 'wav',
  });
  expect(request.parameters.options.response.response).toEqual({
    responseFormat: 'file',
    outputPropertyName: 'audio',
  });
  expect(request.parameters.options.redirect.redirect.followRedirects).toBe(false);
  expect(request.credentials).toBeUndefined();
  expect(workflow.connections.Start.main[0][0].node).toBe(request.name);
  expect(JSON.parse(n8nSetup('n8n', 'http://127.0.0.1:49382')!.text).nodes[1].parameters.url).toBe(
    'http://127.0.0.1:49382/v1/audio/speech',
  );
});
it('does not leak credentials or turn unrelated directory cards into connectors', () => {
  for (const url of [
    '',
    'file:///tmp/backend',
    'https://secret:password@host',
    'https://host?token=secret',
    'https://host/#secret',
  ]) {
    expect(n8nSetup('n8n', url)).toBeNull();
  }
  expect(n8nSetup('twilio', 'http://localhost:49370')).toBeNull();
});

import en from '../../i18n/locales/en.json';
import { INTEGRATION_SETUPS, integrationSetup } from './setup-registry';
import { directoryEntry } from './directory';
it('exports Codex CLI as a config.toml Streamable HTTP server table', () => {
  const codex = mcpSetup('codex-cli', 'http://127.0.0.1:49382');
  expect(codex?.file).toBe('~/.codex/config.toml');
  expect(codex?.format).toBe('toml');
  expect(codex?.text).toBe(
    [
      '[mcp_servers.voicecheap]',
      'url = "http://127.0.0.1:49382/mcp/"',
      'http_headers = { "X-OmniVoice-Client-Id" = "codex" }',
      '',
    ].join('\n'),
  );
  expect(mcpSetup('codex-cli', 'https://secret:pw@host')).toBeNull();
});

function lookup(key: string) {
  return key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], en);
}
it('backs every "Works with VoiceCheap Local" entry with a real catalog route, blocks and strings', () => {
  const base = 'http://127.0.0.1:49382';
  for (const [slug, setup] of Object.entries(INTEGRATION_SETUPS)) {
    expect(directoryEntry(slug), slug).toBeDefined();
    const blocks = setup.blocks(base);
    // A connector offers copyable blocks, an interactive panel, or both.
    expect((blocks?.length ?? 0) > 0 || Boolean(setup.panel), slug).toBe(true);
    for (const capability of setup.capabilities)
      expect(typeof lookup(`integrationCatalog.capability.${capability}`)).toBe('string');
    for (const block of blocks!) {
      expect(typeof lookup(block.titleKey), block.titleKey).toBe('string');
      if (block.hintKey) expect(typeof lookup(block.hintKey), block.hintKey).toBe('string');
    }
    expect(setup.docs).toMatch(/^https:\/\//);
  }
  // Prose belongs in translated hints: config and API snippets carry no
  // natural-language comments. The OpenAI Agents entry is a runnable script
  // whose inline comments document its code, so it is exempt.
  for (const url of [base, 'https://gpu.example/vs', 'http://192.168.1.5:49370'])
    for (const [slug, setup] of Object.entries(INTEGRATION_SETUPS))
      if (slug !== 'openai-agents')
        for (const block of setup.blocks(url) ?? [])
          expect(block.text, block.id).not.toMatch(/^\s*(#|\/\/)/m);
  expect(integrationSetup('ifttt')).toBeUndefined();
  expect(integrationSetup('constructor')).toBeUndefined();
});
it('gives the API and container cards runnable snippets for the right endpoints and images', () => {
  const api = INTEGRATION_SETUPS['voicestudio-api'].blocks('http://127.0.0.1:49382/')!;
  const text = api.map((block) => block.text).join('\n');
  expect(text).toContain('curl http://127.0.0.1:49382/v1/audio/speech');
  expect(text).toContain('curl http://127.0.0.1:49382/v1/audio/transcriptions');
  expect(text).toContain('base_url="http://127.0.0.1:49382/v1"');
  expect(text).toContain('base_url="http://127.0.0.1:49382/elevenlabs"');
  // Never a placeholder key, which a non-loopback peer would be refused for.
  expect(text).not.toContain('xi-api-key');
  expect(api.find((block) => block.id === 'elevenlabs')!.text).toContain(
    'api_key=os.environ.get("OMNIVOICE_API_KEY"),',
  );
  // A local Docker backend needs the key too; the OpenAI SDK requires one.
  expect(text).toContain('api_key=os.environ.get("OMNIVOICE_API_KEY", "not-needed")');
  expect(text).not.toContain('api_key="voicecheap"');
  expect(INTEGRATION_SETUPS['voicestudio-api'].blocks('https://u:p@host')).toBeNull();
  const docker = INTEGRATION_SETUPS.docker
    .blocks('')!
    .map((block) => block.text)
    .join('\n');
  expect(docker).toContain('docker build --platform linux/amd64 -f deploy/Dockerfile -t voicecheap-local:stable .');
  expect(docker).toContain('127.0.0.1:49370:49370');
  const ghcr = INTEGRATION_SETUPS['github-container-registry'].blocks('')!;
  expect(ghcr.map((block) => block.text).join('\n')).toContain(
    'docker build --platform linux/amd64 -f deploy/Dockerfile -t voicecheap-local:stable .',
  );
  const mcp = INTEGRATION_SETUPS['model-context-protocol'].blocks('http://127.0.0.1:49382')!;
  expect(mcp[0].text).toContain('URL: http://127.0.0.1:49382/mcp/\n');
  const local = JSON.parse(mcp[1].text).mcpServers.voicecheap;
  expect(local.args).toEqual(['-m', 'backend.mcp_shim']);
  expect(local.cwd).toMatch(/\/voicecheap-local$/);
  expect(local.command).toMatch(/\/voicecheap-local\/\.venv\/(bin\/python|Scripts\/python.exe)$/);
  expect(local.env).toEqual({
    VOICECHEAP_LOCAL_URL: 'http://127.0.0.1:49382',
    VOICECHEAP_LOCAL_CLIENT_ID: 'generic',
  });
  expect(text).not.toContain('Authorization');
});
it.each([
  ['Win32', 'C:/path/to/voicecheap-local', 'Scripts/python.exe'],
  ['MacIntel', '/path/to/voicecheap-local', 'bin/python'],
  ['Linux', '/path/to/voicecheap-local', 'bin/python'],
])(
  'points the %s shim at the prepared checkout and the selected local backend',
  (platform, cwd, python) => {
    vi.stubGlobal('navigator', { platform });
    const base = 'http://[::1]:49370/prefix';
    const [http, stdio] = INTEGRATION_SETUPS['model-context-protocol'].blocks(base + '/')!;
    expect(http.text).toContain(`URL: ${base}/mcp/`);
    expect(http.text).toContain('X-OmniVoice-Client-Id: generic');
    expect(JSON.parse(stdio.text)).toEqual({
      mcpServers: {
        voicecheap: {
          command: `${cwd}/.venv/${python}`,
          args: ['-m', 'backend.mcp_shim'],
          cwd,
          env: { VOICECHEAP_LOCAL_URL: base, VOICECHEAP_LOCAL_CLIENT_ID: 'generic' },
        },
      },
    });
  },
);

it('does not treat a remote host starting with 127 as a loopback shim', () => {
  const blocks = INTEGRATION_SETUPS['model-context-protocol'].blocks('https://127.example.org')!;
  expect(blocks.map((block) => block.id)).toEqual(['http']);
  expect(blocks[0].text).toContain('Bearer $VOICECHEAP_LOCAL_API_KEY');
});

it('keeps remote scheme, path prefix and credential placeholders without exporting secrets', () => {
  const remote = 'https://gpu.example/prefix/';
  const [http, stdio] = INTEGRATION_SETUPS['model-context-protocol'].blocks(remote)!;
  expect(http.text).toContain('Header: Authorization: Bearer $VOICECHEAP_LOCAL_API_KEY');
  expect(http.text).toContain('URL: https://gpu.example/prefix/mcp/');
  expect(stdio).toBeUndefined();
  expect(INTEGRATION_SETUPS['voicestudio-api'].blocks(remote)![0].hintKey).toBe(
    'integrationCatalog.apiBearerHint',
  );
  const api = INTEGRATION_SETUPS['voicestudio-api'].blocks(remote)!;
  for (const id of ['speech', 'transcription'])
    expect(api.find((block) => block.id === id)!.text).toContain(
      '-H "Authorization: Bearer $OMNIVOICE_API_KEY"',
    );
  expect(api.find((block) => block.id === 'python')!.text).toContain(
    'api_key=os.environ.get("OMNIVOICE_API_KEY", "not-needed")',
  );
  expect(api.find((block) => block.id === 'elevenlabs')!.text).toContain(
    'api_key=os.environ.get("OMNIVOICE_API_KEY"),',
  );
  expect(api.find((block) => block.id === 'elevenlabs')!.text).toContain(
    'base_url="https://gpu.example/prefix/elevenlabs"',
  );
  // Each MCP client references the key through its own env interpolation.
  const header = (slug: string) =>
    JSON.parse(mcpSetup(slug, remote)!.text).mcpServers.voicecheap.headers;
  expect(header('claude-code')).toEqual({
    'X-OmniVoice-Client-Id': 'claude-code',
    Authorization: 'Bearer ${VOICECHEAP_LOCAL_API_KEY}',
  });
  expect(header('cursor').Authorization).toBe('Bearer ${env:VOICECHEAP_LOCAL_API_KEY}');
  expect(mcpSetup('codex-cli', remote)!.text).toContain(
    'bearer_token_env_var = "VOICECHEAP_LOCAL_API_KEY"',
  );
});
it('never sends an API key to a remote plain-http backend', () => {
  const insecure = 'http://192.168.1.5:49370';
  for (const slug of ['claude-code', 'cursor', 'codex-cli'])
    expect(mcpSetup(slug, insecure)!.text).not.toMatch(/Authorization|bearer_token/);
  expect(
    INTEGRATION_SETUPS['model-context-protocol'].blocks(insecure)!.map((block) => block.id),
  ).toEqual(['http']);
  const api = INTEGRATION_SETUPS['voicestudio-api']
    .blocks(insecure)!
    .map((block) => block.text)
    .join('\n');
  expect(api).not.toContain('Authorization');
  expect(api).not.toContain('os.environ');
  expect(api).toContain('api_key=None,');
  expect(INTEGRATION_SETUPS['voicestudio-api'].blocks(insecure)![0].hintKey).toBe(
    'integrationCatalog.apiInsecureHint',
  );
  expect(INTEGRATION_SETUPS['model-context-protocol'].blocks(insecure)![0].text).not.toContain(
    'Authorization',
  );
  expect(remoteAuth('http://localhost:49370')).toBe('none');
  expect(remoteAuth('http://[::1]:49370')).toBe('none');
});

import { openaiAgentsSetup } from './openai-agents-setup';
it('points the OpenAI Agents voice pipeline at the current backend without a stored key', () => {
  const setup = openaiAgentsSetup('openai-agents', 'https://voice.example/backend/');
  expect(setup?.file).toBe('voicecheap_agents.py');
  expect(setup!.text).toContain('base_url="https://voice.example/backend/v1"');
  expect(setup!.text).toContain(
    'api_key=os.environ.get("OMNIVOICE_API_KEY", "not-needed-locally")',
  );
  expect(setup!.text).toContain('tts_model="gpt-4o-mini-tts"');
  expect(setup!.text).toContain('stt_model="gpt-4o-transcribe"');
  expect(setup!.text).toContain('set_tracing_disabled(True)');
  // The agent's LLM is explicit and user-chosen: no silent hosted default.
  expect(setup!.text).toContain(
    'model=OpenAIChatCompletionsModel(model=os.environ["AGENT_LLM_MODEL"]',
  );
  expect(setup!.text).toContain('base_url=os.environ["AGENT_LLM_BASE_URL"]');
  for (const url of [
    '',
    'file:///tmp/backend',
    'https://secret:password@host',
    'https://host?k=1',
  ]) {
    expect(openaiAgentsSetup('openai-agents', url)).toBeNull();
  }
  expect(openaiAgentsSetup('n8n', 'http://localhost:49370')).toBeNull();
  // Registered like every other connector: badge, real capabilities, one block.
  const entry = integrationSetup('openai-agents')!;
  expect(entry.capabilities).toEqual(['speechApi', 'transcriptionApi', 'localLlm']);
  expect(entry.blocks('http://127.0.0.1:49382')![0].text).toContain(
    'base_url="http://127.0.0.1:49382/v1"',
  );
});

it('gives Windows a PowerShell docker run with a CSPRNG key and backtick continuations', () => {
  for (const slug of ['docker', 'github-container-registry']) {
    const blocks = INTEGRATION_SETUPS[slug].blocks('')!;
    const ps = blocks.find((block) => block.id === 'run-powershell')!;
    expect(ps.language).toBe('powershell');
    expect(ps.text).not.toMatch(/^export |\\$/m);
    expect(ps.text).toContain('RandomNumberGenerator');
    expect(ps.text).toContain('docker run --pull=never');
    expect(ps.text).toContain('-e OMNIVOICE_API_KEY="$env:OMNIVOICE_API_KEY" `');
    expect(ps.text.trimEnd()).toMatch(/voicecheap-local:stable$/);
  }
});
it('builds every Docker example locally with isolated storage and loopback publishing', () => {
  for (const slug of ['docker', 'github-container-registry']) {
    const blocks = INTEGRATION_SETUPS[slug].blocks('')!;
    expect(blocks).toHaveLength(3);
    for (const { text } of blocks) {
      expect(text).toContain('VOICECHEAP_LOCAL_DATA_DIR=/app/voicecheap-local/data');
      expect(text).toContain('VOICECHEAP_LOCAL_CACHE_DIR=/app/voicecheap-local/models');
      expect(text).toContain('VOICECHEAP_LOCAL_ENV_FILE=/app/voicecheap-local/config/env');
      expect(text).toContain('voicecheap-local-data:/app/voicecheap-local');
      expect(text).toContain('127.0.0.1:49370:49370');
      expect(text).toContain('OMNIVOICE_API_KEY');
      expect(text).toContain('linux/amd64');
      expect(text).not.toMatch(/OMNIVOICE_(DATA_DIR|CACHE_DIR|BIND_HOST)|omnivoice_data|ghcr\.io|\.cache\/huggingface|docker pull/);
      if (text.startsWith('services:')) {
        expect(text).toContain('pull_policy: build');
        expect(text).toContain('dockerfile: deploy/Dockerfile');
      } else {
        expect(text.indexOf('docker build ')).toBeGreaterThanOrEqual(0);
        expect(text.indexOf('docker run --pull=never')).toBeGreaterThan(text.indexOf('docker build '));
      }
    }
  }
});
it('reads the Agents SDK key only for a remote https backend', () => {
  for (const url of ['http://192.168.1.5:49370', 'http://127.0.0.1:49370']) {
    const text = openaiAgentsSetup('openai-agents', url)!.text;
    expect(text).toContain('api_key="not-needed-locally"');
    expect(text).not.toContain('OMNIVOICE_API_KEY');
  }
  expect(integrationSetup('openai-agents')!.blocks('http://192.168.1.5:49370')![0].hintKey).toBe(
    'integrationCatalog.apiInsecureHint',
  );
});

it('shows an official bundled logo, never the generic placeholder, on every visible integration', () => {
  for (const slug of Object.keys(INTEGRATION_SETUPS)) {
    const entry = directoryEntry(slug);
    expect(entry, slug).toBeTruthy();
    expect(entry!.logoUrl, slug).not.toBe(genericLogo);
  }
});
