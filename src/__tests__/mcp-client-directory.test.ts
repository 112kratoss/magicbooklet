import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  CHATGPT_CALLBACK_ID,
  CLAUDE_CODE_CALLBACK_PORT,
  CODEX_CALLBACK_ID,
  CODEX_CALLBACK_PORT,
  MCP_CLIENT_IDS,
  MCP_CLIENT_REDIRECT_URIS,
  MCP_CODEX_PLUGIN_INSTALL_COMMAND,
  MCP_CODEX_PLUGIN_MARKETPLACE_ADD_COMMAND,
  MCP_PAGE_URL,
  MCP_POSTING_ONLY_CLIENT_IDS,
  MCP_POSTS_PAGE_PATH,
  MCP_POSTS_PROTECTED_RESOURCE_METADATA_URL,
  MCP_POSTS_SERVER_URL,
  MCP_PROTECTED_RESOURCE_METADATA_URL,
  MCP_SERVER_ORIGIN,
  MCP_SERVER_URL,
  PENDING_CLIENT_ID_PREFIX,
  claudeCodeAddCommand,
  claudeCodeServerEntry,
  codexAddCommand,
  codexConfigToml,
  codexPluginServerEntry,
  cursorMcpJson,
  isPendingClientId,
  isPostingOnlyClientId,
} from '@/lib/mcp-client-directory';
import { mcpResourceUrl, protectedResourceMetadataUrl } from '@/lib/oauth-protected-resource-metadata';

/**
 * Codex's callback ID for an MCP server URL, as openai/codex computes it
 * (`callback_id_from_server_url`, `codex-rs/rmcp-client/src/oauth_callback.rs`): the SHA-256 of the
 * URL without its fragment, its first 9 bytes, base64url with no padding.
 */
function codexCallbackId(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.hash = '';
  return createHash('sha256').update(url.href).digest().subarray(0, 9).toString('base64url');
}

/**
 * ChatGPT's callback ID for an MCP server: SHAKE-256 of the server's origin (no trailing slash),
 * its first 9 bytes, base64url with no padding. OpenAI's pages do not give the rule. The comment on
 * `callback_id_from_server_url` in openai/codex says "Python connector callback IDs use SHAKE-256
 * over the origin", and this is the reading of it that reproduces the id ChatGPT's form shows.
 */
function chatgptCallbackId(serverUrl: string): string {
  return createHash('shake256', { outputLength: 9 }).update(new URL(serverUrl).origin).digest('base64url');
}

describe('the MCP client directory', () => {
  it('names production’s server, its metadata and the setup page', () => {
    expect(MCP_SERVER_URL).toBe('https://magicbooklet.com/api/mcp');
    expect(MCP_SERVER_URL).toBe(mcpResourceUrl(MCP_SERVER_ORIGIN));
    expect(MCP_PROTECTED_RESOURCE_METADATA_URL).toBe(protectedResourceMetadataUrl(MCP_SERVER_ORIGIN));
    expect(MCP_PAGE_URL).toBe('https://magicbooklet.com/mcp');
  });

  it('names the posting-only server, its metadata and its page, and the client registered for its listing', () => {
    expect(MCP_POSTS_SERVER_URL).toBe('https://magicbooklet.com/api/mcp/posts');
    expect(MCP_POSTS_SERVER_URL).toBe(mcpResourceUrl(MCP_SERVER_ORIGIN, 'posts'));
    expect(MCP_POSTS_PROTECTED_RESOURCE_METADATA_URL).toBe(protectedResourceMetadataUrl(MCP_SERVER_ORIGIN, 'posts'));
    expect(MCP_POSTS_PAGE_PATH).toBe('/developers/mcp/posting');

    // The posting-only clients are their own rows: none is a client a creator is given for the full server.
    const postingOnly = Object.values(MCP_POSTING_ONLY_CLIENT_IDS);
    // The directory listing's confidential client, and the public one for a connector added by URL.
    expect(MCP_POSTING_ONLY_CLIENT_IDS).toEqual({
      claudeDirectory: '1b4db392-2141-413b-be41-f833dfdcab42',
      claudeByUrl: '1e2e3615-17a1-448f-9d4c-5cbcd2a572a7',
    });
    expect(new Set(postingOnly).size).toBe(postingOnly.length);
    for (const id of postingOnly) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
      expect(Object.values(MCP_CLIENT_IDS)).not.toContain(id);
      expect(isPostingOnlyClientId(id)).toBe(true);
      expect(isPostingOnlyClientId(` ${id.toUpperCase()} `)).toBe(true);
    }
    for (const id of [...Object.values(MCP_CLIENT_IDS), '', '  ', 'client-claude', null, undefined]) {
      expect(isPostingOnlyClientId(id), String(id)).toBe(false);
    }
  });

  it('tells a placeholder from a registered client id', () => {
    expect(isPendingClientId(`${PENDING_CLIENT_ID_PREFIX}CODEX`)).toBe(true);
    expect(isPendingClientId('  ')).toBe(true);
    expect(isPendingClientId('9b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e')).toBe(false);
    // Every surface has an entry, whichever state it is in.
    expect(Object.keys(MCP_CLIENT_IDS).sort()).toEqual(['chatgpt', 'claude', 'claudeCode', 'codex', 'cursor']);
    for (const id of Object.values(MCP_CLIENT_IDS)) expect(id.trim()).not.toBe('');
  });

  it('lists ChatGPT’s registered client, and gives every listed surface a client id and a redirect', () => {
    // ChatGPT's own line. The runbook's way back ("Registered clients": the placeholder returns if a
    // ChatGPT form ever shows another callback id) changes this line and nothing else below.
    expect(MCP_CLIENT_IDS.chatgpt).toBe('9ac8b21e-ac4c-4670-9227-1c0b84b2413c');
    const listed = Object.entries(MCP_CLIENT_IDS).filter(([, id]) => !isPendingClientId(id));
    for (const [surface, id] of listed) {
      expect(id, surface).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
      // A surface the page offers has the redirect its client is registered with.
      expect(MCP_CLIENT_REDIRECT_URIS[surface as keyof typeof MCP_CLIENT_REDIRECT_URIS].length, surface).toBeGreaterThan(0);
    }
    expect(new Set(listed.map(([, id]) => id)).size).toBe(listed.length);
  });

  it('derives the Codex callback ID the way Codex does, from the server URL alone', () => {
    // Codex's own test vector first, so the derivation is Codex's and not a guess.
    expect(codexCallbackId('https://mcp.example.com/mcp?tenant=one')).toBe('XuuuHAzzHOni');
    expect(codexCallbackId('https://mcp.example.com/mcp?tenant=one#unused')).toBe('XuuuHAzzHOni');
    expect(CODEX_CALLBACK_ID).toBe(codexCallbackId(MCP_SERVER_URL));
  });

  it('derives the ChatGPT callback ID from the origin alone, with no account in it', () => {
    // What the Add custom MCP server form showed on 2026-11-26 and 2026-11-27, for both servers.
    expect(chatgptCallbackId('https://magicbooklet.com/api/mcp')).toBe('R0qoU77QhExz');
    expect(CHATGPT_CALLBACK_ID).toBe(chatgptCallbackId(MCP_SERVER_URL));
    // The path plays no part: the posting server's form showed the same id.
    expect(chatgptCallbackId(MCP_POSTS_SERVER_URL)).toBe(CHATGPT_CALLBACK_ID);
    // The origin does, so a preview or local host would not be this client's redirect.
    expect(chatgptCallbackId('https://www.magicbooklet.com/api/mcp')).not.toBe(CHATGPT_CALLBACK_ID);
    expect(chatgptCallbackId('http://localhost:3000/api/mcp')).not.toBe(CHATGPT_CALLBACK_ID);
  });

  it('registers the redirect URIs each client sends, ports and paths exact', () => {
    expect(MCP_CLIENT_REDIRECT_URIS.claude).toEqual(['https://claude.ai/api/mcp/auth_callback']);
    expect(MCP_CLIENT_REDIRECT_URIS.claudeCode).toEqual([`http://localhost:${CLAUDE_CODE_CALLBACK_PORT}/callback`]);
    // GoTrue sends no `iss`, so Codex appends the callback ID, and the pinned port is inserted; the
    // `localhost` form is production's spare.
    expect(MCP_CLIENT_REDIRECT_URIS.codex).toEqual([
      `http://127.0.0.1:${CODEX_CALLBACK_PORT}/callback/${codexCallbackId(MCP_SERVER_URL)}`,
      `http://localhost:${CODEX_CALLBACK_PORT}/callback/${codexCallbackId(MCP_SERVER_URL)}`,
    ]);
    expect(MCP_CLIENT_REDIRECT_URIS.cursor).toEqual([
      'http://localhost:8787/callback',
      'https://www.cursor.com/agents/mcp/oauth/callback',
    ]);
    // No `iss` from the server, so ChatGPT sends its callback-ID redirect, made from the origin alone.
    expect(MCP_CLIENT_REDIRECT_URIS.chatgpt).toEqual([
      `https://chatgpt.com/connector/oauth/${chatgptCallbackId(MCP_SERVER_URL)}`,
    ]);
  });

  it('builds each client’s setup from the same URL, name and ports', () => {
    expect(claudeCodeAddCommand('cc-id')).toBe(
      'claude mcp add --transport http --scope user --client-id cc-id --callback-port 8976 magicbooklet https://magicbooklet.com/api/mcp',
    );
    expect(claudeCodeServerEntry('cc-id')).toEqual({
      type: 'http',
      url: 'https://magicbooklet.com/api/mcp',
      oauth: { clientId: 'cc-id', callbackPort: 8976 },
    });
    // The Codex plugin's entry is Claude Code's shape with Codex's own port, the one its redirect is registered on.
    expect(codexPluginServerEntry('cx-id')).toEqual({
      type: 'http',
      url: 'https://magicbooklet.com/api/mcp',
      oauth: { clientId: 'cx-id', callbackPort: 8977 },
    });
    expect(MCP_CLIENT_REDIRECT_URIS.codex[0]).toContain(`:${codexPluginServerEntry('cx-id').oauth.callbackPort}/`);
    expect(MCP_CODEX_PLUGIN_MARKETPLACE_ADD_COMMAND).toBe('codex plugin marketplace add 112kratoss/magicbooklet-claude-plugin');
    expect(MCP_CODEX_PLUGIN_INSTALL_COMMAND).toBe('codex plugin add magicbooklet@magicbooklet');
    expect(codexAddCommand('cx-id')).toBe('codex mcp add magicbooklet --url https://magicbooklet.com/api/mcp --oauth-client-id cx-id');
    expect(codexConfigToml('cx-id')).toBe([
      '[mcp_servers.magicbooklet]',
      'url = "https://magicbooklet.com/api/mcp"',
      '',
      '[mcp_servers.magicbooklet.oauth]',
      'client_id = "cx-id"',
      'callback_port = 8977',
    ].join('\n'));
    expect(JSON.parse(cursorMcpJson('cu-id'))).toEqual({
      mcpServers: { magicbooklet: { url: 'https://magicbooklet.com/api/mcp', auth: { CLIENT_ID: 'cu-id' } } },
    });
  });
});
