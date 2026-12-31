import { MCP_POSTS_ROUTE_PATH, MCP_ROUTE_PATH } from '@/lib/agent-token';

/**
 * The agents a creator can connect to the MCP server, and the OAuth client each one signs in
 * with (`docs/mcp-server-operations.md`, "Registering a client" and "Distribution").
 *
 * One constant per fact, read by everything that states it: the setup page (`/mcp`)
 * and the protected-resource metadata's documentation link import it, and since a JSON file
 * cannot import anything, tests hold the plugin (`plugins/magicbooklet/`, with a manifest for
 * Claude Code and one for Codex), its two marketplaces (`.claude-plugin/marketplace.json`,
 * `.agents/plugins/marketplace.json`) and the MCP registry entry (`server.json`) to these values.
 *
 * Production only. Each client id is a row in the production project's OAuth server and the
 * consent page lives on the production Site URL, so the URLs here are production's whatever
 * deployment renders the page: a preview cannot run the OAuth flow.
 *
 * A client id is public (every authorize URL carries it), so it lives in code. Until the operator
 * registers a surface's client (`npm run ops:oauth-clients -- create ... --apply`, with the
 * redirect URIs below), its id is a `CLIENT_ID_PENDING_<SURFACE>` placeholder and the page shows
 * that surface as coming soon rather than a command that cannot sign in. Every surface has its
 * client since 2026-12-10, when ChatGPT's, registered on 2026-11-26, was listed
 * (`MCP_CLIENT_IDS`).
 */

export const MCP_SERVER_ORIGIN = 'https://magicbooklet.com';

/** The server's URL, as every client is told to connect to it. */
export const MCP_SERVER_URL = `${MCP_SERVER_ORIGIN}${MCP_ROUTE_PATH}`;

/**
 * The posting-only server's URL (`mcp-surfaces.ts`): what Claude's connectors directory lists.
 * No setup command names it; a person connects it from the directory, or by URL.
 */
export const MCP_POSTS_SERVER_URL = `${MCP_SERVER_ORIGIN}${MCP_POSTS_ROUTE_PATH}`;

/** The name the setup commands and config files give the server. */
export const MCP_SERVER_KEY = 'magicbooklet';

/** The public setup page, which the protected-resource metadata names as its documentation. */
export const MCP_PAGE_PATH = '/mcp';
export const MCP_PAGE_URL = `${MCP_SERVER_ORIGIN}${MCP_PAGE_PATH}`;

/**
 * The setup page's address until 2026-12-31. `next.config.ts` redirects it to `MCP_PAGE_PATH`, and
 * has to go on doing so: the published plugin's files and the MCP registry entry (`server.json`)
 * print it until their next release, and an installed copy of the plugin keeps it after that.
 */
export const MCP_FORMER_PAGE_PATH = '/developers/mcp';
export const MCP_FORMER_PAGE_URL = `${MCP_SERVER_ORIGIN}${MCP_FORMER_PAGE_PATH}`;

/** The posting-only server's own page: the documentation its directory listing links to. */
export const MCP_POSTS_PAGE_PATH = '/developers/mcp/posting';

/**
 * Production's RFC 9728 document for the server, as `protectedResourceMetadataUrl` builds it for
 * any origin (`oauth-protected-resource-metadata.ts`, which imports this module, so the value is
 * spelled out here and the test holds the two together).
 */
export const MCP_PROTECTED_RESOURCE_METADATA_URL = `${MCP_SERVER_ORIGIN}/.well-known/oauth-protected-resource${MCP_ROUTE_PATH}`;
export const MCP_POSTS_PROTECTED_RESOURCE_METADATA_URL = `${MCP_SERVER_ORIGIN}/.well-known/oauth-protected-resource${MCP_POSTS_ROUTE_PATH}`;

/**
 * The Claude Code plugin marketplace (`.claude-plugin/marketplace.json`) and its one plugin
 * (`plugins/magicbooklet/`): the marketplace and the plugin share the name. Both are kept in this
 * repository and published to the public one named here by `npm run ops:plugin-mirror`
 * (`scripts/ops/plugin-mirror.mjs`), so an install does not depend on this repository being public.
 */
export const MCP_PLUGIN_REPOSITORY = '112kratoss/magicbooklet-claude-plugin';
export const MCP_PLUGIN_MARKETPLACE_NAME = 'magicbooklet';
export const MCP_PLUGIN_NAME = 'magicbooklet';
export const MCP_PLUGIN_MARKETPLACE_ADD_COMMAND = `claude plugin marketplace add ${MCP_PLUGIN_REPOSITORY}`;
export const MCP_PLUGIN_INSTALL_COMMAND = `claude plugin install ${MCP_PLUGIN_NAME}@${MCP_PLUGIN_MARKETPLACE_NAME}`;

/**
 * The same plugin folder, for Codex. Codex reads a marketplace from `.agents/plugins/marketplace.json`
 * and a plugin from `.codex-plugin/plugin.json`, which sits beside Claude Code's manifest in
 * `plugins/magicbooklet/` and shares its `skills/`. The manifest is Codex's own because the server
 * entry is: Codex signs in with its own client and port, and would otherwise read Claude Code's
 * manifest as an alternate one and send Claude Code's client id from a port that client is not
 * registered with. Both marketplaces are published to the one public repository.
 */
export const MCP_CODEX_PLUGIN_MARKETPLACE_ADD_COMMAND = `codex plugin marketplace add ${MCP_PLUGIN_REPOSITORY}`;
export const MCP_CODEX_PLUGIN_INSTALL_COMMAND = `codex plugin add ${MCP_PLUGIN_NAME}@${MCP_PLUGIN_MARKETPLACE_NAME}`;

/**
 * The plugin's skills on their own, for Cursor, which has no plugin of ours: the `skills` CLI
 * (npm `skills`, vercel-labs/skills) reads `plugins/magicbooklet/skills/` from the same public
 * repository and writes them where Cursor looks. It adds no server: Cursor's comes from its
 * `mcp.json`. `-y` adds them all with no picker, since one skill hands over to another
 * (`create-ugc-ad` to `publish-creation`) and a subset would leave that step with nothing to
 * follow. Run against plugin 1.2.0 on 2026-12-11 with skills 1.10.1, in a plain terminal: five
 * skills copied to the project's `.agents/skills/`, and with `-g` added to `~/.agents/skills/`,
 * both folders Cursor's documentation says it loads skills from.
 */
export const MCP_CURSOR_SKILLS_ADD_COMMAND = `npx skills add ${MCP_PLUGIN_REPOSITORY} -a cursor -y`;

/**
 * What `claude mcp list` calls the plugin's server (2.1.302), which the page gives as its name in
 * `/mcp` too: the plugin and the server key, behind `plugin:`. The server added by command is
 * plain `MCP_SERVER_KEY`, and it is the one listed when both are there, in either order.
 */
export const MCP_PLUGIN_SERVER_LABEL = `plugin:${MCP_PLUGIN_NAME}:${MCP_SERVER_KEY}`;

/**
 * Claude Code's OAuth callback listener. GoTrue matches a redirect URI exactly (no
 * port-agnostic loopback), so the port is fixed and the client's redirect URI is
 * `http://localhost:8976/callback`.
 */
export const CLAUDE_CODE_CALLBACK_PORT = 8976;

/** Codex's listener, pinned with `callback_port` for the same reason; Codex otherwise picks one. */
export const CODEX_CALLBACK_PORT = 8977;

/**
 * The callback ID Codex appends to its redirect path for this server, because GoTrue sends no
 * RFC 9207 `iss` and Codex then always adds one, ignoring a configured `callback_url` that lacks
 * it. Codex derives it from the server URL alone (the first 9 bytes of the SHA-256 of the URL
 * without its fragment, base64url with no padding: `callback_id_from_server_url` in openai/codex,
 * `codex-rs/rmcp-client/src/oauth_callback.rs`), so every creator's Codex sends the same redirect
 * URI. `mcp-client-directory.test.ts` recomputes it from `MCP_SERVER_URL`.
 */
export const CODEX_CALLBACK_ID = 'PPpoTd8EYBlz';

/**
 * The callback ID in ChatGPT's redirect URI for this server, which it sends because the
 * authorization server returns no RFC 9207 `iss`. It is made from the server's origin alone (the
 * first 9 bytes of the SHAKE-256 of `https://magicbooklet.com`, base64url with no padding), so by
 * that rule every ChatGPT account sends the same redirect URI, for the full server and the posting
 * one alike. OpenAI's pages do not give the rule: it is the reading of "Python connector callback
 * IDs use SHAKE-256 over the origin" (openai/codex, `codex-rs/rmcp-client/src/oauth_callback.rs`)
 * that reproduces the id the Add custom MCP server form shows. It is derived from one account's
 * form: a second account's sign-in has not been watched (runbook, "Registered clients").
 * `mcp-client-directory.test.ts` recomputes it from `MCP_SERVER_URL`.
 */
export const CHATGPT_CALLBACK_ID = 'R0qoU77QhExz';

export const PENDING_CLIENT_ID_PREFIX = 'CLIENT_ID_PENDING_';

export type McpClientSurface = 'claude' | 'claudeCode' | 'chatgpt' | 'codex' | 'cursor';

export type McpClientIds = Readonly<Record<McpClientSurface, string>>;

/**
 * Each surface's production OAuth client id: a placeholder until its client is registered.
 * Registered 2026-11-09 (runbook, "Registered clients"); ChatGPT's on 2026-11-26, and listed here
 * since 2026-12-10, once its redirect was found to be made from the site's origin alone, with no
 * account in it (`CHATGPT_CALLBACK_ID`; derived, one account seen).
 */
export const MCP_CLIENT_IDS: McpClientIds = {
  claude: 'cf5743f9-c83c-4f6c-9afb-0803d5aee698',
  claudeCode: '0b968a27-4f37-4972-8d7a-f3c67b365a33',
  chatgpt: '9ac8b21e-ac4c-4670-9227-1c0b84b2413c',
  codex: '6508034a-cdb9-4f23-9263-7bf332096acb',
  cursor: 'cd3b041d-a942-4917-b37f-735744ca4026',
};

/**
 * The production OAuth clients that are posting-only: a token issued to one drives
 * `/api/mcp/posts` and is refused at `/api/mcp`, and the consent page and Connected apps show it
 * the posting-only access (`mcp-surfaces.ts`). Both were registered 2026-11-10 with the hosted
 * Claude apps' redirect URI (`https://claude.ai/api/mcp/auth_callback`):
 *
 * - `claudeDirectory`: the confidential client of the listing in Claude's connectors directory,
 *   whose secret Anthropic holds.
 * - `claudeByUrl`: the public client a person types into a custom connector for the posting
 *   server's URL (`/developers/mcp/posting`). The `claude` client above is the full server's; a
 *   person who adds the posting server with it has approved the full list, and has it.
 *
 * The line is a deny-list, so it fails open: an id leaves this list only once its client's row
 * in `public.agent_oauth_clients` says `posts` or is disabled (`ops:oauth-clients -- disable`).
 * A lost secret is replaced with `rotate-secret`, which keeps the id (the runbook, "Its OAuth
 * clients").
 */
export const MCP_POSTING_ONLY_CLIENT_IDS: Readonly<Record<'claudeDirectory' | 'claudeByUrl', string>> = {
  claudeDirectory: '1b4db392-2141-413b-be41-f833dfdcab42',
  claudeByUrl: '1e2e3615-17a1-448f-9d4c-5cbcd2a572a7',
};

/** Whether an OAuth client is one of the posting-only ones. */
export function isPostingOnlyClientId(clientId: string | null | undefined): boolean {
  if (typeof clientId !== 'string') return false;
  const trimmed = clientId.trim().toLowerCase();
  return trimmed !== '' && Object.values(MCP_POSTING_ONLY_CLIENT_IDS).includes(trimmed);
}

/**
 * The exact redirect URIs each client sends, which its OAuth client must be registered with
 * (the authorization server matches them exactly). ChatGPT's is
 * `https://chatgpt.com/connector/oauth/{callback_id}`, which the Add custom MCP server form shows
 * before it is saved. If the authorization server ever returns `iss` and advertises it, ChatGPT
 * sends `https://chatgpt.com/connector_platform_oauth_redirect` in its place and Codex drops its
 * callback ID: register both before that goes live (runbook, "Registered clients").
 */
export const MCP_CLIENT_REDIRECT_URIS: Readonly<Record<McpClientSurface, readonly string[]>> = {
  claude: ['https://claude.ai/api/mcp/auth_callback'],
  claudeCode: [`http://localhost:${CLAUDE_CODE_CALLBACK_PORT}/callback`],
  chatgpt: [`https://chatgpt.com/connector/oauth/${CHATGPT_CALLBACK_ID}`],
  // The first is the one Codex sends; production also carries the `localhost` form as a spare.
  codex: [
    `http://127.0.0.1:${CODEX_CALLBACK_PORT}/callback/${CODEX_CALLBACK_ID}`,
    `http://localhost:${CODEX_CALLBACK_PORT}/callback/${CODEX_CALLBACK_ID}`,
  ],
  // Desktop, then the web and Cursor Agents; with a client id set, the desktop sends only its own.
  cursor: ['http://localhost:8787/callback', 'https://www.cursor.com/agents/mcp/oauth/callback'],
};

/** Whether a surface still waits for its client: its id is blank or the placeholder. */
export function isPendingClientId(clientId: string): boolean {
  const trimmed = clientId.trim();
  return trimmed === '' || trimmed.startsWith(PENDING_CLIENT_ID_PREFIX);
}

/**
 * Claude Code, in a terminal: adds the server under the fixed callback port, for the user. The
 * default scope is `local`, the project folder the command ran in, so a server added from the home
 * folder would be missing from every project the creator opens afterwards.
 */
export function claudeCodeAddCommand(clientId: string): string {
  return `claude mcp add --transport http --scope user --client-id ${clientId} --callback-port ${CLAUDE_CODE_CALLBACK_PORT} ${MCP_SERVER_KEY} ${MCP_SERVER_URL}`;
}

/**
 * The server entry the Claude Code plugin declares in `plugins/magicbooklet/.claude-plugin/plugin.json`
 * (`mcpServers`), the same shape as a project `.mcp.json` entry.
 */
export function claudeCodeServerEntry(clientId: string) {
  return {
    type: 'http',
    url: MCP_SERVER_URL,
    oauth: { clientId, callbackPort: CLAUDE_CODE_CALLBACK_PORT },
  } as const;
}

/**
 * The server entry the Codex plugin declares in `plugins/magicbooklet/.codex-plugin/plugin.json`
 * (`mcpServers`, inline). Codex reads the Claude Code shape, camelCase included, so the entry
 * differs from `claudeCodeServerEntry` in the client and the port alone; the pinned port is what
 * makes Codex's redirect the registered one (`MCP_CLIENT_REDIRECT_URIS.codex`).
 */
export function codexPluginServerEntry(clientId: string) {
  return {
    type: 'http',
    url: MCP_SERVER_URL,
    oauth: { clientId, callbackPort: CODEX_CALLBACK_PORT },
  } as const;
}

/** Codex, in a terminal: adds the server with the client id, which skips registration. */
export function codexAddCommand(clientId: string): string {
  return `codex mcp add ${MCP_SERVER_KEY} --url ${MCP_SERVER_URL} --oauth-client-id ${clientId}`;
}

/** Codex's sign-in, which opens the browser on the consent page. */
export function codexLoginCommand(): string {
  return `codex mcp login ${MCP_SERVER_KEY}`;
}

/** What `~/.codex/config.toml` holds for the server, the pinned callback port included. */
export function codexConfigToml(clientId: string): string {
  return [
    `[mcp_servers.${MCP_SERVER_KEY}]`,
    `url = "${MCP_SERVER_URL}"`,
    '',
    `[mcp_servers.${MCP_SERVER_KEY}.oauth]`,
    `client_id = "${clientId}"`,
    `callback_port = ${CODEX_CALLBACK_PORT}`,
  ].join('\n');
}

/** Cursor's `mcp.json` entry: a remote server with a static OAuth client. */
export function cursorMcpJson(clientId: string): string {
  return JSON.stringify(
    { mcpServers: { [MCP_SERVER_KEY]: { url: MCP_SERVER_URL, auth: { CLIENT_ID: clientId } } } },
    null,
    2,
  );
}
