/** Public client IDs match `voicecheap integrations mcp config --client …`.
 * The catalog's Codex route and the on-wire voice binding have different names.
 */
export const MCP_CLIENT_IDS = {
  'claude-code': 'claude-code',
  cursor: 'cursor',
  'codex-cli': 'codex',
  generic: 'generic',
} as const;

export const MCP_CLIENT_ID_HEADER = 'X-OmniVoice-Client-Id';
export const MCP_DOCS_URL =
  'https://github.com/VoiceCheap/voicecheap-local/blob/main/docs/agents-local.md#mcp';

export interface McpBinding {
  client_id: string;
  label: string | null;
  profile_id: string | null;
  default_engine: string | null;
}
