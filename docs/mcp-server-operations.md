# MCP server operations

The agents' MCP server lives at `https://magicbooklet.com/api/mcp`. An agent in Claude.ai, Claude
Desktop, Claude Code, ChatGPT, Codex or Cursor connects to it, signs a creator in through
the app's own OAuth 2.1 authorization server, and then creates media with that creator's credits and
publishes it as that creator (phase 1: `list_models`, `get_model`, `quote_generation`,
`create_media`, `get_generation`, `list_creations`, `enhance_prompt`; phase 2: `upload_input`,
`publish_post`, `get_post`, `delete_post`, and the `agent_tool_calls` audit table every call
writes; phase 4: `request_upload`, and `publish_post` from files the agent staged, so an agent
can post media made elsewhere, and `publish_post` with neither a creation nor files, a text post,
with prompts, guides or links attached as a resource, free or at a price the person set: "Media
made elsewhere" and "Text posts, resources and prices", below; and since 2026-12-22 five tools for
Layout Studio's 3D layouts, `list_layout_assets`, `list_layouts`, `create_layout`, `get_layout`,
`edit_layout`, `request_layout_export` and `get_layout_export`: "Layouts", below). The plan, the decisions behind it
and the later phases are `docs/plans/agent-mcp-server-plan-2026-11-09.md`; this runbook is what
an operator does.

Code: `src/app/api/mcp/route.ts` → `src/lib/mcp-route-adapter-service.ts` (kill switch,
admission, transport) → `src/lib/mcp-server-service.ts` (the tools) → the services the web
calls. The protected-resource metadata every client reads first is served at
`/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/api/mcp`
(`src/lib/oauth-protected-resource-metadata.ts`). The token the routes take, and the Supabase
agent JWT every route refuses, are named in `src/lib/agent-token.ts`.

## Before 2026-11-26

Until 2026-11-26 an agent signed a creator in through Supabase Auth's OAuth 2.1 server, which
issued an ordinary Supabase JWT carrying the OAuth client's id in its `client_id` claim, and the
MCP routes took that JWT. That day the app's own authorization server (below) replaced it,
Supabase's was switched off, and afterwards the code that read its tokens, the cutover flag
`MCP_AUTHORIZATION_SERVER` and the client import were removed. A JWT carrying a `client_id` claim
is still refused everywhere: 403 `AGENT_TOKEN_NOT_ALLOWED` on every `/api` route, no session for a
page or for a media route's cookie branch, and 401 at the MCP routes like every JWT. Keep
Supabase's OAuth server off: the dashboard's switch on production, `[auth.oauth_server] enabled =
false` in `supabase/config.toml` locally. The archived plan is the record of both servers and of
the cutover.

## The app's own authorization server

The only authorization server for both MCP routes.

Plan and decisions: `docs/archive/agent-token-broker-plan-2026-11-26.md`. Code:
`src/lib/agent-oauth-*.ts`, `src/lib/oauth-authorization-server-metadata.ts`, migrations
`20261126121704_agent_oauth_server.sql` and `20261126151150_agent_oauth_hardening.sql`.

The app is the OAuth 2.1 authorization server for both MCP routes. An agent's access token is
`mbat_` and 256 random bits, its refresh token `mbrt_` and the same: rows of hashes in this
app's database, meaning nothing at the Supabase project (not a JWT; Auth, PostgREST and Storage
refuse it). An access token lasts an hour; a refresh token is replaced on every use and lasts
90 days unused; a refresh token used again more than 10 seconds after its first use revokes its
grant (`agent_oauth_refresh_reuse_detected` in the logs).

### How a connection works

1. The agent POSTs to `/api/mcp` with no token and is answered 401 with
   `WWW-Authenticate: Bearer resource_metadata="https://magicbooklet.com/.well-known/oauth-protected-resource/api/mcp", error="invalid_token"`.
   That document names `https://magicbooklet.com` as the authorization server, whose RFC 8414
   document is `/.well-known/oauth-authorization-server`.
2. The client sends the browser to `/oauth/authorize` with its client id, its registered redirect
   URI (matched as an exact string), a PKCE S256 challenge and `resource` (the MCP URL it
   connects to). A request that fails the client or redirect check is shown a plain page; any
   later refusal goes to the client's redirect URI as `error=…`.
3. The request is stored and the browser goes to `/oauth/consent?authorization_id=mbar_…`.
   Signed out, the page goes through `/login` first; a guest session is refused (registered
   accounts only). The page lists the access of the
   server the grant is for (the posting list for `/api/mcp/posts`). Consent is asked every time.
4. Allow sends the browser to the redirect URI with a code (2 minutes, single use). The client
   exchanges it at `/oauth/token` with its PKCE verifier; the confidential directory client also
   sends its secret.
5. Each tool call carries the access token. The route hashes it and asks the database once
   (`agent_oauth_token_admission`): the grant is live, the client enabled, the account exists, is
   active, not banned, not a guest. The tools run on the service role with the admitted account;
   the token is not forwarded anywhere.

### Clients

Rows of `public.agent_oauth_clients`; no dynamic registration. `npm run ops:oauth-clients`:

```bash
npm run ops:oauth-clients -- list
npm run ops:oauth-clients -- create --name "<name>" --redirect-uri <uri> [--confidential] [--posting-only] --apply
npm run ops:oauth-clients -- disable --client-id <id> --apply    # its sign-ins and tokens stop at once
npm run ops:oauth-clients -- enable --client-id <id> --apply
npm run ops:oauth-clients -- rotate-secret --client-id <id> --apply   # new secret to the clipboard
```

The seven clients registered with Supabase's server ("Registered clients", below) were copied
here at the cutover with their ids, redirect URIs and, for the confidential directory client, the
stored hash of its secret (GoTrue v2.186.0 stored `base64url(SHA-256(secret))`, the form this
server uses), so no setup command, plugin or directory listing changed; the one-time import that
did it is gone. The ids in `MCP_POSTING_ONLY_CLIENT_IDS` are `posts` rows: such a client is never
granted `/api/mcp`. A new redirect URI for an existing client (a further callback for ChatGPT, say) is
an `update` of `redirect_uris` in the SQL editor, the existing ones kept, until the CLI grows a
command for it. `--app`, which chose this table while Supabase's server was the default, is still
accepted and changes nothing.

### Revoking

- One creator, one app: Connected apps → Disconnect (`DELETE /api/oauth/grants`). The grant's
  tokens are deleted: the next call is 401 and the refresh fails, at once.
- One client for everyone: `disable --client-id <id> --apply`.
- One creator, every app: "Sign out everywhere", on the web or in the app. Both send the
  account-wide `POST /api/mobile/notifications/unregister` (`scope: 'account'`) first, and the
  server ends the account's grants there, before that request's own rate limit. A failure logs `agent_access_sign_out_everywhere_failed` and every answer after it
  carries `code: AGENT_ACCESS_NOT_ENDED`; with that code, or with no answer, the web asks once
  more, signs out all the same, and tells the person their connected apps may still be
  connected. An installed phone app logs it and goes on.
- A Disconnect or a sign-out everywhere also closes any request of that account not yet
  exchanged for a grant, so an Allow pressed a moment earlier produces nothing.
- A password change or reset ends every app connected under the old password, at the app's next
  call or refresh (`revoked_reason = 'credentials_changed'`): the account-recovery answer, and it
  needs nothing from any client. Accounts with no password (Google, Apple) are unaffected.
- Limits a client can meet: a grant is given at most twelve refresh tokens in any hour (the
  request past that is 429 with `Retry-After: 300`, logged as `agent_oauth_refresh_rate_limited`,
  and changes nothing), and an account holds twenty live grants per client (one more ends the
  oldest, `superseded`) and keeps twenty ended ones.
- A redirect URI is https, or http on `localhost`, `127.0.0.1` or `[::1]`, in lower case, with no
  fragment and no `user@`; the tables refuse any other, and `create` says so first.
- Everyone: the kill switch. To end every grant without switching the server off:
  `select public.agent_oauth_revoke_grant(id, 'operator') from public.agent_oauth_grants where revoked_at is null;`

### Logs

`agent_oauth_authorization_started`, `agent_oauth_consent_approved`, `agent_oauth_consent_denied`,
`agent_oauth_token_issued` (`grant`: `authorization_code` or `refresh_token`),
`agent_oauth_grant_revoked` (`by`: `user` or `client`), `agent_oauth_refresh_reuse_detected`,
`agent_oauth_code_replayed`, and the refusals `agent_oauth_authorize_refused`,
`agent_oauth_token_refused`, `agent_oauth_revoke_refused` with the OAuth error code. Each names
the client and, where known, the account and the grant; none carries a token, a code, a secret
or a request parameter. `mcp_request_refused` carries `reason: token_kind` for a bearer token
that is not one of this server's access tokens, any JWT included ("Reading the logs").

Rate limits: authorize 30 a minute per network address; token 600 a minute per network address
(a hosted client makes every creator's exchanges from a few addresses);
revoke 30; the consent answer and Disconnect 20 a minute per account.

### Cutover

Done on production on 2026-11-26; the plan's "Cutover, as done" is the record. Two things it
taught: the Supabase dashboard's OAuth Server switch asks to confirm and then still needs **Save
changes**, and ending what Supabase issued needs only its sessions, consents and unanswered
requests (step 6's three statements), not its apps. The steps below are as they were carried
out. The import and the flag they use were removed from the code afterwards (step 10), so they
cannot be run again as written.

Each step from 2 on is the owner's to approve. Steps 1 to 3 change nothing a creator sees.

1. Deploy with the flag unset. The migration creates empty tables.
2. `npm run ops:oauth-clients -- import`, read the list, then `import --apply`, against
   production. Check `list --app` shows all seven clients, the two posting-only ones as `posts`.
3. Set `MCP_AUTHORIZATION_SERVER=both` in Vercel Production; configuration-only redeployment.
   `curl -s https://magicbooklet.com/.well-known/oauth-authorization-server` answers the document
   and `…/.well-known/oauth-protected-resource/api/mcp` names `https://magicbooklet.com`.
4. Prove it with the owner's own account: in Claude Code, `claude mcp logout magicbooklet` (or
   remove and re-add the server) and reconnect; approve on the consent page; run `list_models`
   and one `publish_post` with `visibility: private`; see the app under Connected apps and
   Disconnect it; reconnect. Read the Vercel logs for `agent_oauth_token_issued`.
5. Set `MCP_AUTHORIZATION_SERVER=app`; configuration-only redeployment. Every agent still holding
   a Supabase token is answered 401 and signs in again through the app.
6. End what Supabase's server issued, in the SQL editor. Its apps can stay: with the server off
   they are inert, and leaving them keeps a way back.

   ```sql
   delete from auth.sessions where oauth_client_id is not null;  -- their refresh tokens go with them
   delete from auth.oauth_consents;
   delete from auth.oauth_authorizations;                        -- requests nobody answered
   ```

7. Supabase dashboard → Authentication → OAuth Server: switch it off, confirm, then **Save
   changes** (until it is saved the endpoints still answer).
8. Wait one hour, the life of an access JWT Supabase issued before step 6 (its session is gone,
   so Auth and every RLS-guarded table refuse it already; after the hour it does not verify at
   all). Then check: `curl -s -o /dev/null -w '%{http_code}' https://<project-ref>.supabase.co/auth/v1/.well-known/oauth-authorization-server`
   is not 200, and `select count(*) from auth.sessions where oauth_client_id is not null` is 0.
9. Distribution. The Claude Code plugin, the setup page's commands and `server.json` name the MCP
   URL and a client id, never an authorization server, and both are unchanged: nothing to
   republish. Reconnect once from the Claude connectors-directory listing (posting server) and
   from ChatGPT to confirm their held client id (and the directory's secret) still sign in.
   ChatGPT could not reconnect: its plugin keeps the endpoints it discovered when it was made, so
   on 2026-11-27 it was deleted and added again ("Registered clients"). The directory listing
   had nothing to reconnect: it is not submitted yet (held by the owner since 2026-11-11), so
   its client first signs in from a listing through the app's server.
10. Follow-up PR: delete the `supabase` and `both` paths (the plan's last step). Done the same
    day: the flag, the code that read Supabase's tokens and the import are gone, and the
    `MCP_AUTHORIZATION_SERVER` variable left in Vercel is read by nothing.

There is no way back to Supabase's server: the code no longer reads its tokens.

## Exercising it locally

The app's server needs nothing of Supabase Auth's beyond its accounts, so the local stack runs it
as it is. To go through a whole connection (authorize, consent, token, a tool call, revocation)
run a throwaway stack: a scratchpad copy of `supabase/` with a `project_id` of its own and its
ports moved to 563xx, `site_url` set to the dev server's origin, then the dev server from the
worktree with that stack's URL and keys in its env, as the E2E server is given its env, and no
`.env*` file written. Register a client on it with `ops:oauth-clients` pointed at that stack.
Never against production, and never with a real account's token.

## Registering a client

Each agent product is one **public** OAuth client (`token_endpoint_auth_method: none`, with a
`client_uri` so the consent screen can name and link it), registered with the ops script under
the service role:

```bash
npm run ops:oauth-clients -- list
```

```bash
npm run ops:oauth-clients -- create --name "Claude Code" --client-uri https://claude.com/claude-code --redirect-uri http://localhost:8976/callback --apply
```

Without `--apply` the script only shows what it would register; it prints client ids (public)
and never a secret (a `--confidential` client's secret goes to the clipboard, for the connector
form it is for, and is printed nowhere: the AGENTS.md rule on secrets. Where the form is filled
later, the clipboard is saved at once to an owner-only file outside the repository, as the
posting client's was). It registers on whichever
project `.env.local` points at and names that project's origin in every output: the file is
hand-toggled between the local stack and production (`docs/local-development.md`), so check that
the **production** block is the active one before `--apply`, or the client id you paste into a
connector form is one production has never heard of.

| Client | Redirect URI(s) to register | How the creator connects |
|---|---|---|
| Claude.ai, Claude Desktop, Claude mobile | `https://claude.ai/api/mcp/auth_callback` (exactly this) | Settings → Connectors → Add custom connector → URL `https://magicbooklet.com/api/mcp`; under Advanced ("Use your own OAuth client") the client id, no secret |
| Claude Code | `http://localhost:8976/callback` (our documented port; the URI must match exactly, so the port is fixed) | `claude mcp add --transport http --scope user --client-id <id> --callback-port 8976 magicbooklet https://magicbooklet.com/api/mcp` (user scope: the default, `local`, ties the server to the folder the command ran in), then `/mcp` (or `claude mcp login magicbooklet`, which needs a terminal) |
| ChatGPT (plugins, Apps SDK) | `https://chatgpt.com/connector/oauth/{callback_id}`, shown under Advanced OAuth settings in the Add custom MCP server form before anything is saved (the server sends no RFC 9207 `iss`, so ChatGPT's stable redirect does not apply). For this server the id is `R0qoU77QhExz`, made from the site's origin alone, so by that rule every ChatGPT account sends the same URI (derived from one account's form; "Registered clients") | Plugins → Add → Add custom MCP server: the URL, OAuth, and under Advanced OAuth settings the client id, no secret, token method `none`, the one default scope offered (`mcp`) left as it is; works on the Free plan |
| Codex CLI | `http://127.0.0.1:8977/callback/PPpoTd8EYBlz` (exactly this: Codex appends a callback ID derived from the server URL and inserts the pinned port; a `callback_url` without that ID is ignored, see "Distribution") | `codex mcp add magicbooklet --url https://magicbooklet.com/api/mcp --oauth-client-id <id>`, `callback_port = 8977` under `[mcp_servers.magicbooklet.oauth]` in `~/.codex/config.toml`, then `codex mcp login magicbooklet` |
| Cursor | `http://localhost:8787/callback` (desktop) and `https://www.cursor.com/agents/mcp/oauth/callback` (web and Cursor Agents) | `auth: { CLIENT_ID: "<id>" }` on the server entry in `.cursor/mcp.json`, or the deeplink |

A redirect URI must match exactly: scheme, host, port and path (`127.0.0.1` is not `localhost`;
no port-agnostic loopback). The `resource` a client sends binds its grant to one of the two MCP
servers. The token's one scope, `mcp`, is never shown as a permission; the consent screen shows
the fixed description of what the grant's server lets an agent do.

### Registered clients (production, 2026-11-09; ChatGPT 2026-11-26)

There is no dynamic client registration (the metadata has no `registration_endpoint`), so the
clients below are the only ones. They were registered with Supabase's server on those dates and
copied to `public.agent_oauth_clients`, ids unchanged, at the cutover. Their ids are public values: the full server's live in
`MCP_CLIENT_IDS` (`src/lib/mcp-client-directory.ts`), which the setup page and the Claude Code
plugin read (ChatGPT's since 2026-12-10; see below the table), and the
posting-only ones in `MCP_POSTING_ONLY_CLIENT_IDS` beside it.

| Client | Client id | Redirect URIs registered |
|---|---|---|
| Claude (Claude.ai, Claude Desktop, Claude mobile) | `cf5743f9-c83c-4f6c-9afb-0803d5aee698` | `https://claude.ai/api/mcp/auth_callback` |
| Claude Code | `0b968a27-4f37-4972-8d7a-f3c67b365a33` | `http://localhost:8976/callback` |
| Cursor | `cd3b041d-a942-4917-b37f-735744ca4026` | `http://localhost:8787/callback`, `https://www.cursor.com/agents/mcp/oauth/callback` |
| Codex | `6508034a-cdb9-4f23-9263-7bf332096acb` | `http://127.0.0.1:8977/callback/PPpoTd8EYBlz` and `http://localhost:8977/callback/PPpoTd8EYBlz` (the URI Codex derives from the server URL, below, and its `localhost` spare; registered 2026-11-10), plus the earlier `http://127.0.0.1:8977/callback/magicbooklet` and `http://localhost:8977/callback/magicbooklet` |
| ChatGPT | `9ac8b21e-ac4c-4670-9227-1c0b84b2413c` (registered 2026-11-26) | `https://chatgpt.com/connector/oauth/R0qoU77QhExz` (the callback id ChatGPT makes from the site's origin; by that rule the same for every account, one account seen) |
| Claude (posting), the directory listing's (confidential) | `1b4db392-2141-413b-be41-f833dfdcab42` | `https://claude.ai/api/mcp/auth_callback` |
| Claude (posting), for a connector added by URL (public) | `1e2e3615-17a1-448f-9d4c-5cbcd2a572a7` | `https://claude.ai/api/mcp/auth_callback` |

The last two rows are the posting-only clients (`MCP_POSTING_ONLY_CLIENT_IDS`, both registered
2026-11-10); the first of them is the one confidential client (`client_secret_post`).
"Anthropic's Connectors Directory", below, says what posting-only means and where the secret is.

ChatGPT's client serves the owner's own plugin, "Magic Booklet", connected as
info@magicbooklet.com and checked with `list_models` in a chat on 2026-11-26. The id in its
redirect is not per connector, as this runbook first said, and not per account, as it then
feared. It is made from the site's origin alone: the first 9 bytes of the SHAKE-256 of
`https://magicbooklet.com` (no trailing slash), base64url with no padding, are `R0qoU77QhExz`
(found 2026-12-10). OpenAI's Apps SDK guide does not give the rule and says only to copy the
URI the form shows. The lead was the comment on Codex's own `callback_id_from_server_url`
(openai/codex, `codex-rs/rmcp-client/src/oauth_callback.rs`): "Python connector callback IDs use
SHAKE-256 over the origin and are distinct." Twelve characters matching is 72 bits, so the
reading is not a coincidence, and it explains everything seen before: the same id for
`/api/mcp` and `/api/mcp/posts`, for a second unsaved form, and before and after the change of
authorization server. No account, workspace, plugin or path goes into it, so by this rule every
ChatGPT account sends the redirect already registered, and since 2026-12-10 `MCP_CLIENT_IDS.chatgpt`
holds the client id, `MCP_CLIENT_REDIRECT_URIS.chatgpt` the redirect (`CHATGPT_CALLBACK_ID`),
and the setup page shows ChatGPT's steps. `mcp-client-directory.test.ts` recomputes the id from
`MCP_SERVER_URL`.

What that leaves:

- **A second account's sign-in has not been watched.** The rule was read off one account's
  form. That rules out an account going into the id, but not a different rule for another kind
  of ChatGPT account, a business workspace say. The proof on the surface is another ChatGPT
  account adding the server and reaching the consent page; its form should show the same
  redirect under Advanced OAuth settings. If one ever shows a different id, put
  `CLIENT_ID_PENDING_CHATGPT` back in `MCP_CLIENT_IDS` (the page then says coming soon; the
  line of `mcp-client-directory.test.ts` that holds ChatGPT's id changes with it, and nothing
  else in the test does) and add the new URI by an `update` of the client's `redirect_uris` on
  `public.agent_oauth_clients`, the existing URI kept (`ops:oauth-clients` has no update
  command).
- **The id belongs to the origin.** A preview deployment, `www.` or a local host gets a
  different id, so ChatGPT signs in to production only.
- **RFC 9207 is not needed for this, and is not free.** OpenAI's Apps SDK auth guide says that
  with `authorization_response_iss_parameter_supported: true` in the metadata and `iss`, equal
  to the metadata's `issuer` character for character, in every authorization response, error
  responses included, ChatGPT uses its stable
  `https://chatgpt.com/connector_platform_oauth_redirect`. `iss` alone changes nothing, and
  with the flag but no `iss`, or a different one, ChatGPT and Codex reject the response. The
  app's server does neither, and this has not been tried here: the guide speaks of "an
  eligible OAuth client" and does not say whether a pre-registered one like ours is one. Two
  redirect URIs would be registered before the flag goes live, because an unregistered
  redirect is refused. One is the stable redirect, on ChatGPT's client, the existing URI kept.
  The other is on Codex's client: the URI `codex mcp add` then prints, since Codex picks its
  callback differently once the flag is advertised ("Distribution" → "Setup facts per client"
  → Codex).
- **A directory listing** ("ChatGPT directory submission") has people add the app from
  ChatGPT's directory, not through Add custom MCP server, so the page's ChatGPT steps are
  rewritten for that when it happens.

The move to the app's own authorization server on 2026-11-26 signed the plugin out, and its
Reconnect could not sign it back in. A ChatGPT plugin keeps the authorize and token URLs it
discovered when it was made, and has no setting to change them, so Reconnect opened Supabase's
switched-off `/auth/v1/oauth/authorize` (404 `feature_disabled`). On 2026-11-27 the plugin was
deleted (Plugin settings → Delete app, which cannot be undone) and added again, and checked
with `list_models`. The new form discovered `https://magicbooklet.com/oauth/authorize` and
`/oauth/token`, offered only the scope `mcp`, and showed the same `R0qoU77QhExz`, already
registered. Any later change of authorization server needs the same delete and re-add, and an
`offline_access` untick is no longer part of it: only Supabase's server refused that scope.
So the id depends on neither the connector, the server's path nor the authorization server,
which is what a hash of the origin gives (above).

Codex never sends the two `/callback/magicbooklet` URIs to this server. Production's metadata
advertises no `authorization_response_iss_parameter_supported`, so Codex appends its callback ID
for the server, `PPpoTd8EYBlz`, and for a pre-registered client it replaces a configured
`callback_url` that lacks the ID with the default callback (`use_legacy_fallback` in openai/codex,
`codex-rs/rmcp-client/src/perform_oauth_login.rs`). With `callback_port = 8977` it sends
`http://127.0.0.1:8977/callback/PPpoTd8EYBlz` ("Distribution" → "Setup facts per client" →
Codex), which the client has carried since 2026-11-10. `MCP_CLIENT_REDIRECT_URIS.codex` lists it
and the `localhost` spare; re-registering the client from the directory keeps both. The
`/callback/magicbooklet` pair can go whenever the client is next edited.

## Publishing by agents

`publish_post` makes a post from one of three sources. This section is the first, one of the
creator's own succeeded creations; media made elsewhere and text posts are the two sections after
it, and the limits, the cap, the repeat rule and the moderation list below hold for all three. A
creation is published through the same publish service the web's Publish uses
(`showcase-publish-service.ts`), so the post is the one the web would have made: live by default (`visibility: public`), or `private` to keep it on the
creator's profile. With `allow_remixes` (the default) it carries the creation's recipe, the
exact prompt and the saved inputs the creation may share, as the creator page's one-click Publish
does, free unless `resource_price_tokens` prices it ("Text posts, resources and prices"); without
it the media goes alone. The rules the owner set (2026-11-09):

- **Two limits.** Every agent publish passes the web's publish limit (`SHOWCASE_PUBLISH_RATE_LIMIT`,
  20 per 10 minutes per account, which counts attempts as the route does) and, where it makes a
  post public, the agent cap (`AGENT_PUBLISH_RATE_LIMIT` in `backend-rate-limit.ts`, 60 public
  posts per account per UTC day; 10 until the owner raised it on 2026-11-15, after a batch of
  18 good posts stopped at the tenth). The cap counts publications, not attempts: the tool counts the
  day's rows recorded `PUBLISHED_PUBLIC` in `agent_tool_calls` before it publishes, so a publish
  the service refuses (a missing handle, a safety refusal, a short recipe title) spends nothing,
  and a private post is not counted. The row is written behind the answer, so two publishes a
  moment apart may both pass: the cap is a guard against a loop, not an exact quota. The tool
  answers `RATE_LIMITED` with `retry_after_seconds` and `reset_at` (the next midnight UTC).
- **Which creation an agent may publish.** The creator's own succeeded creation. One an operator removed
  (`generations.moderation_removed_at`) is answered `NOT_FOUND`, and the publish service itself
  now refuses it on every route, so a removal is never republished; one the creator archived is
  answered `NOT_READY`; another creator's answers `NOT_FOUND` too, disclosing nothing. Without a
  `title` the tool sends the title the web's Publish starts from (the creation's own, else one
  suggested from its prompt), so an agent's post is the web's post.
- **A republish changes nothing but the visibility.** Publishing a creation that already has a
  post returns that post with `already_published: true` and its real `state` (live, link_only, private,
  archived, hidden, removed; `link_only` is a post its creator shared by link on the website or in the
  app, which no agent tool makes, and which a repeat with `visibility: private` ends); only an explicit `visibility` that differs changes the post's
  visibility (through the service's own visibility-only path, which keeps the post's text and
  recipe). The post's text is never rewritten by a second publish, and the audit row of an
  unchanged republish names no post, so the moderation list never counts a post the creator
  published by hand as an agent's. The same holds for a text post and a post made from uploads,
  and for all three (since the review of PR #751):
  - A repeat that asks for a visibility change while naming another price, mature mark or remix
    switch than the post has, or a resource for a post that has none, is refused with
    `INVALID_REQUEST` before any limit is spent, and nothing changes. It used to change the
    visibility and drop the rest without a word, so "make it public at 250" put a free resource
    on offer. The agent publishes again without those arguments to change the visibility alone;
    a price, a resource and the mature mark are changed on the website.
  - The remix switch is held against what the post offers, not its column alone: a creation
    published with `allow_remixes: false` carries no recipe and its `remixes_allowed` stays at
    the default of true, so that same call repeated is not refused. `allow_remixes: false` is
    refused for a post that carries a recipe, and `true` for a post whose switch is off.
  - What a repeat sends that cannot be held against the post, or is simply not applied, is said
    in the answer of a visibility change: the cards and listing lines (no tool reads what a
    resource holds), a remix switch on a post with no recipe, and a title, description or
    category other than the post's. Made with is not compared.
  - The visibility of a post that is archived, hidden or removed is not changed (`CONFLICT`),
    each told why: restored on the website first, under a moderation decision, or taken down
    by its creator and kept for the people who unlocked what it carries.
  - A resource the listing rule keeps off offer on a post that went public is reported as
    `resource_status: draft` with the words "not on offer" and what a public listing needs. A
    save that changes the visibility alone does not refuse for it, as a direct public publish
    does.
- **The moderation queue is the same.** An agent's post is a post: reports, the console and the
  CLI treat it as any other. `npm run ops:moderation -- list --source agent` lists the posts agents
  published (newest first, each with its state, from the audit table) and narrows the open post
  reports to them, so an operator can review what agents put on the feed whether or not anyone
  reported it; a take-down is `take-down-post` on its report, as for any post. Its `source` column
  says what each post was made from: `creation` (one of the creator's creations here), `upload`
  (media the agent brought from elsewhere, below) or `text` (a text post). Its `resource` column
  says what the post carries beside itself: `none`, `free` or `paid`.
- **Uploads.** `upload_input` stages a file the person supplies through the web's own staging path
  (sign, upload as a Blob, finalize, a signed read URL), so the byte reservations and the reclaim
  sweep apply as to any upload. It is counted before any byte is fetched
  (`AGENT_UPLOAD_INPUT_RATE_LIMIT`, 30 per 10 minutes per account), so a loop of large or failing
  downloads is stopped. By URL it fetches public https hosts only: the host is resolved and every
  address must be public unicast (no loopback, private, link-local, carrier-grade NAT, multicast
  or reserved range, IPv6 embeddings included), the connection is pinned to the checked addresses,
  one redirect on the same host is followed and checked again, the type is read from
  `Content-Type` against the storage MIME policy and the first bytes (a picture must carry a
  picture's signature; a clip or a track is refused only when its bytes say another kind), and
  the body is capped at 25 MB for a picture and 50 MB for a clip or a track
  (`AGENT_URL_FETCH_MAX_BYTES_BY_KIND`, below the sign step's own caps, because the whole file is
  buffered in the function and the fetch, store, finalize and read URL must fit in its 60
  seconds). By base64 it takes at most 3 MB decoded: Vercel caps a request body at 4.5 MB, and the
  encoding and the JSON-RPC envelope must fit under it.
- **The inline preview.** `get_generation` carries a finished picture inline as an `image` block
  only when the caller passes `include_preview: true`, and only when its preview is under 512 KB,
  so polls stay small.

### Media made elsewhere

Since phase 4 (server 1.2.0) an agent can post a picture or a video that was not made here: one
from another tool, or a file of the person's own. Nothing new was built to hold it. The file is
staged in the `uploads` bucket as the web's composer stages one, and the post is made by the
composer's own create (`createOwnerPostForRoute`), so it is a post the web could have made from
the same files: `source_kind` `external`, no creation behind it, no recipe.

**Staging a file** is `upload_input`, which takes one of four sources:

- `url` and `base64`, as before.
- `file` (2026-12-08): a file of the conversation that the client hands over itself. See "A file
  the client hands over", below.
- `upload_id`: a file on the agent's own machine. `request_upload` (`file_name`, `mime_type`,
  `size_bytes`) signs an upload through the web's sign step and answers the signed URL, the
  headers and the one command that sends the file, in its text and as `curl`:

  ```bash
  curl -sS -X PUT -H 'content-type: image/png' -H 'x-upsert: false' -H 'cache-control: max-age=86400' --data-binary @FILE '<upload_url>'
  ```

  `FILE` is the file's path, which the agent fills in, in single quotes
  (`--data-binary @'/path/to/the file.png'`): inside double quotes the shell would expand `$` and
  backticks, and a file's name can hold either. The file's name is never echoed into the command. The three headers are the ones the web's own
  upload sends (`signed-url-upload.ts`): the type finalize holds the stored object to, no
  overwrite, and the cache lifetime a published copy keeps. Storage prints `{"Key": …}` once the
  file is stored. The agent then calls `upload_input` with the `upload_id`, which reads the stored
  object's first 64 bytes through a one-minute signed URL with a `Range` header, applies the
  signature rule the other two sources apply to bytes they hold, and only then finalizes the
  upload for the caller (the stored size must equal `size_bytes` and the stored type the declared
  one). The rule runs first so a file that fails it is never finalized: finalized is the state
  `publish_post` takes a file in, and a failing file whose removal failed must not reach it.

  Only a client whose shell reaches the internet can do this (Claude Code, Codex, Cursor).
  Claude.ai and Claude Desktop stage by `url`, and ChatGPT by `url` or by `file` (below): its
  sandbox has a shell and no network, so `request_upload`'s description and the server's
  instructions tell such a client not to call it. An upload reserved and never sent holds one of
  the account's four open places until the daily reclaim.

**A file the client hands over** (`file`, 2026-12-08). ChatGPT has no way to any of the other
three for a picture it made itself, which a test on 2026-12-08 showed: the picture sits in its
sandbox with no network (the `request_upload` command fails on DNS), it has no public address,
and the model cannot write a file's bytes out as `base64`. What ChatGPT does have is a file
hand-off: a tool whose descriptor carries `_meta["openai/fileParams"]` naming a top-level
argument is given, in that argument, `{ download_url, file_id, mime_type?, file_name? }` for a
file of the conversation. So `upload_input` states `_meta: { "openai/fileParams": ["file"] }` on
both servers (`McpToolDefinition.meta`, passed to the SDK as `_meta`) and takes `file` in that
shape, `download_url` and `file_id` required.

Nothing new fetches it: `file.download_url` goes to `stageAgentInput` as a `url` does, behind the
same SSRF guard (`public-url-media-fetch.ts`), at the same caps, through the same signature rule,
counted by the same limit, and a handed-over track is refused on the posting server as any track
is. The answer's `source_url` is null, so a short-lived address is not kept or shown.

- **The type.** A link's type is the `Content-Type` its server answers, held to the bytes by the
  signature rule. A file host may answer every download as `application/octet-stream`, or name
  no type, so `file.mime_type` goes to the fetch as `typeWhenUnnamed`: it is read only where the
  response's own type is missing or that generic one, a server that names a type is believed
  over it, and the bytes are held to it exactly as to a header (a picture must carry a picture's
  signature; a type the storage policy does not take is refused). It opens nothing a header
  would not, since whoever serves the address already chooses the header. `mime_type` also
  refuses a track on the posting server before anything is fetched. `file_id` and `file_name`
  are taken and not used.
- **Nulls.** `mime_type` and `file_name` take `null` as well as nothing. A call the input schema
  refuses is answered by the SDK before the tool runs, so it leaves no row in `agent_tool_calls`
  and no log line: a client that sent `null` for a type it did not have would have failed where
  nothing could be read.
- **Refusals.** Where the fetch itself failed (`INVALID_URL`, `PRIVATE_ADDRESS`,
  `UNRESOLVABLE_HOST`, `REDIRECT_REFUSED`, `HTTP_ERROR`, `NETWORK_ERROR`, `TIMEOUT`) the answer
  says the address was the client's own, drops the fetch's "give the file's final URL" (the
  agent did not write the address and has no other), and says what is left: once more for a
  timeout, a dropped connection or a 5xx, and otherwise telling the person, with a public link
  by `url` as the other way (`handedOverFileRefusal`). A refusal of the file itself, its type or
  its size, reads as it does for a link.
- **The words.** The argument's description tells the model to pass the file and not to make up
  a `download_url`. Whether ChatGPT's model then fills it for a picture it made is the first
  thing the live test settles.

Not yet proven against ChatGPT itself, which can only be tried once this is live and the
plugin's tool list is refreshed: OpenAI's documentation does not say whether a picture the model
generated is handed over as an uploaded one is, what host serves `download_url`, or whether it
redirects to another host, which the fetch refuses. If the fetch refuses it, the refusal's code
in `agent_tool_calls` says which of those it was.

**Limits.** `request_upload` counts against `AGENT_UPLOAD_INPUT_RATE_LIMIT` with `upload_input`
(30 per 10 minutes per account, counted before anything is signed) and holds the declared size to
the URL fetch's caps: 25 MB for a picture, 50 MB for a clip or a track. A post takes 1 to 5
pictures or clips (`MAX_POST_MEDIA_ITEMS`); a track can be staged for a run but not posted, as in
the composer.

**The staging quota an operator should know.** The sign step reserves the bucket's worst case,
250 MB, for every upload it signs, against 1 GB per account (`UPLOAD_BYTE_ADMISSION_POLICY`), so
a creator has at most **four uploads open at once** (`AGENT_OPEN_UPLOADS_MAX`), the web's own
included. A finalized upload gives its place back at once (it is charged its real size). One that
was refused or never finished does not: its signed URL could still be used, so it keeps the 250 MB
until the URL has lapsed (two hours) and the daily `media-upload-reclaim` job has run, which can
be a day. Four refused uploads therefore stop that creator from staging anything, in the composer
too, until the reclaim. What the tools do about it:

- `upload_input` with an `upload_id` first asks whether the upload is still waiting for its file,
  and answers `NOT_READY` without touching it. Finalize would close an empty upload for good.
- A fifth open upload answers `UPLOAD_BYTES_LIMIT` with the number and what frees a place, not a
  failure to retry in a moment.
- The tool's description and the plugin's skill say to send and stage one file at a time, with
  the exact size (`wc -c < FILE`) and the file's own type.

A creator locked out this way is freed by the reclaim. To see it:

```sql
-- One creator's uploads that still hold staging space, newest first.
select id, finalization_status, declared_bytes, reserved_bytes, created_at, expires_at
from public.upload_byte_reservations
where user_id = '<user-id>' and released_at is null
order by created_at desc;
```

| `upload_input` answers | When |
|---|---|
| `NOT_READY` | Nothing is stored at the upload's URL yet. The upload stays open: send the file, ask again. |
| `NOT_FOUND` | No such upload of the caller's (an unknown id and another account's answer alike), or one closed earlier. |
| `UNSUPPORTED_MEDIA` | The stored size or type is not the declared one, or the bytes are not what the type says (a clip's type over a picture's bytes, a picture's type over no picture). The file is removed and the upload closed. |
| `CONFLICT` | The upload was already used by a post or a run. |
| `UPLOAD_BYTES_LIMIT` | The creator's open uploads hold all the staging space an account has. |

**Publishing.** `publish_post` takes one source of three: `generation_id`, `uploads` (1 to 5
items `{ storage_path }`, each the path `upload_input` answered), or neither, which is a text post
(below). Never `generation_id` and `uploads` together. With `uploads`:

- `title` is required, and so is `made_with`: 1 to 5 `{ tool, model? }`, what made the media,
  shown on the post as Made with. It is free text, sent as the composer sends a typed name but
  never with `createTool` or `createModel`: a name the catalog knows is filed under the catalog's
  spelling (`midjourney` → Midjourney), any other stays on the post alone, and an agent never adds
  a row to the catalog every composer picks from. Magicbooklet's own name is refused in every
  spelling the catalog reads as the app (`Magic Booklet`, `magicbooklet`, `magic-booklet`,
  `Emptybooklet`): media made here is published with `generation_id`, which names its model
  itself. `made_with` with `generation_id` is refused too, and so is `allow_remixes` with
  `uploads` (an upload has no recipe).
- Only a file staged through `upload_input` and not yet used is published: the tool reads each
  path's reservation (`readAgentStagedUploads`) and refuses one that was sent but never staged
  (`NOT_READY`), one already used (`CONFLICT`) and one that lapsed (`NOT_FOUND`), so nothing
  reaches a post without the signature rule. A path that is not in the caller's own staging
  folder is left to the composer service, whose ownership rule refuses it ("Uploaded media must
  belong to the authenticated user.").
- The same two limits as a creation (the web's publish limit, and the agent cap for a public
  post), then the composer's own `POST_MUTATION_RATE_LIMIT`, title and text rules, the public
  profile check, the consumption of each staged file and the media processing. The composer's
  refusals reach the agent under stable codes with the composer's message and never its
  follow-up link.
- **A repeat never makes a second post.** The post's id is derived from the creator and the
  ordered staged paths (`agentUploadPostId`: a UUID from a SHA-256, marked version 4 as every
  other post id is. It was version 8 until the review of PR #751: account deletion reads each
  post's storage paths with a pattern that takes versions 1 to 5, after the account is marked as
  deleting, so a creator with one such post could never have been erased). A publish repeated
  after a lost answer reads that id first and answers the post with `already_published: true`;
  only an explicit `visibility` that differs changes it, through the composer's save
  (`updateOwnerPostForRoute` with the visibility alone, since the creation path's republish needs
  a creation). After a failure that is not the caller's, the tool says to publish again with the
  same uploads: it answers the post where one was saved, and says so where the files were spent
  and must be staged again.
- The post's id is its only handle: `list_creations` lists creations, and the answer says to keep
  the `post_id`. `get_post` reads such a post (`generation_id` null) and `delete_post` deletes it,
  with its media, since no creation holds a copy.
- Such a post offers no Remix, and its resource sells none (owner, 2026-11-17): a Remix starts
  from a creation. `get_post` answers `allow_remixes: false` for it whatever its column holds, as
  it does for a creation's post whose creation was deleted since; a text post's answer is as it was.

**How it is recorded.** Under `tool = 'publish_post'`, so the daily cap, the moderation list and
the partial index apply unchanged: `PUBLISHED_PUBLIC` or `PUBLISHED_PRIVATE` with `post_id` set
and `generation_id` null. An unchanged repeat records `ALREADY_PUBLISHED` and, unlike a
creation's, still names the post: only an agent's publish makes a post under a derived id, and the
call that made it may have lost its row to the same timeout that made the agent repeat it. The
moderation list's `source` column reads `upload` for these posts (`text` for a text post, which is
recorded the same way).

```sql
-- Posts agents made from uploads this week, with what each says made it.
select c.created_at, c.client_id, c.user_id, c.post_id, p.visibility, p.review_status, p.title, p.source_tool
from public.agent_tool_calls c
left join public.posts p on p.id = c.post_id
where c.tool = 'publish_post' and c.ok and c.post_id is not null and c.generation_id is null
  and c.created_at > now() - interval '7 days'
order by c.created_at desc;
```

**Proven before release (2026-11-10), on a throwaway local stack** (a scratchpad copy of
`supabase/` with its own `project_id` on ports 563xx; never production):

- (The ids in these runs were version 8 and are version 4 since the review; both runs were
  repeated after the review's fixes: "After the review", below.)
- The upload protocol against real Storage: for a signed upload URL in `uploads`, the command
  above stored a 307,678-byte PNG, a 349,449-byte MP4 and a 12.6 MB PNG (one PUT, above the 6 MB
  at which the web switches to resumable chunks; its path held a space) with the declared size,
  the declared type and `cache-control: max-age=86400`; the `Range` read answered 206 with the
  file's first 64 bytes; a second PUT to the same URL answered 409 `Duplicate`; a `text/html`
  type answered 415 and stored nothing.
- The tools with the real services behind them: `request_upload`, the command, `upload_input`
  (reservation `finalized`); a picture sent under a clip's type and a wrong `size_bytes` refused
  and removed (reservation `deleted`); an early `upload_input` answered `NOT_READY` and the same
  upload then took its file; a private post of a picture and a clip (`generation_id` null,
  `source_kind` `external`, Made with `Midjourney` / `V7` from the catalog and `My Own Renderer`
  as given, the catalog's row count unchanged, staged files gone, reservations `consumed`); a
  repeat answered `already_published`; `visibility: public` made the one post public; a post
  public at once; the audit rows written to the real table, the moderation list reading `upload`
  and the cap counting one; `get_post` and `delete_post`; and the fifth open upload answering
  `UPLOAD_BYTES_LIMIT`.

After a release that carries a change here, check it on production with a private post from
Claude Code: stage a small picture with `request_upload` and the command, `upload_input`,
`publish_post` with `uploads`, `visibility: private`, a real title and `made_with`; repeat the
same publish (`already_published`); `get_post`; then `delete_post`.

Done on 2026-11-10 at about 16:54 UTC, on the release of PR #751 (`1be72e76e`), as the owner's
account: `tools/list` named twelve tools; `request_upload`, the printed command (stored),
`upload_input` (a 5,747-byte PNG), `publish_post` (`source: upload`, `media_count: 1`,
private), the repeat (`already_published: true`), `get_post` (`format: media`), `delete_post`,
and `get_post` again answering `NOT_FOUND`.

A session that was open before the release cannot run this check with its own tools: its tool
list is the one it started with, so `request_upload` is not callable and a list argument such
as `uploads` or `resources` reaches the server as a string and is refused by the schema. The
check ran over HTTP with a fresh sign-in through the Claude Code client (authorization code
with PKCE on its registered port, the token held in the script's memory only). That sign-in
showed the consent page and waited for the owner's click; it did not take the already-approved
redirect.

### Text posts, resources and prices

Since 2026-11-10 (the owner's decisions of that day, in the same server 1.2.0) `publish_post` has
a third source, and a post may carry something to unlock. It is how an agent shares a prompt, a
guide or a skill. The product's own facts are `docs/post-resource-bundle-v1.md` (tokens, the
price steps, one bundle per post, creators keep 85%, a sold post cannot be hard-deleted); nothing
here changes them.

**A text post.** With neither `generation_id` nor `uploads`, `title` and `body` publish as the
composer's own text post, through the same `createOwnerPostForRoute` an upload post takes:
`postFormat` and `category` both `text`, `source_kind` `manual`, no creation behind it. The
limits are the composer's and are in the tool's description: a title of 100 characters, a body of
2,000, a description of 1,000. `made_with` is optional and held to the upload rules where given
(the composer sends it for a text post too); `allow_remixes` and `category` are refused. A public
text post counts against the agent's daily cap like any other.

The post's id is derived from the creator, the title and the body, read as the composer reads
them (trimmed, line ends as `\n`): `agentTextPostId`. So a repeat answers the same post with
`already_published: true`, and a text post deleted since is made again by the same call.

**Resources.** `resources` is 1 to 10 cards `{ type, title, description?, text?, url? }` on a
text post or an upload post:

| `type` | Carries | Stored as |
|---|---|---|
| `prompt` | `text`, a prompt ready to paste | a `prompt` item |
| `guide` | `text`, instructions or notes, such as a skill | a `note` item |
| `external_link` | `url`, https only | an `external_link` item |

The cards are serialized by the composer's own `buildResourceCardBundleInput`
(`post-composer-resource-cards.ts`), from cards the composer's factory makes under ids the tool
gives (`agent-resource-1`, …, so the same cards make the same bundle), with `allowRemix: false`,
and ride as the form's `resourceBundle`. So the bundle is the one the web or the app composer
would send for the same cards, and `validatePostResourceBundleInput`, the listing rule and the
safety check decide it as they decide any. Text and links only: no file is attached.

- The bounds. The validator's: a card title of 80 characters, a card description of 120, a
  summary and a preview of 180 each. The tool's own, where the composer and its validator set
  none: 10 cards, and 50,000 characters of text a card
  (`AGENT_RESOURCE_CARDS_MAX`, `AGENT_RESOURCE_CARD_TEXT_MAX_LENGTH`). A card that gives both
  `text` and `url`, or the wrong one for its type, is refused rather than having half of it
  dropped, and a link that is not https is refused (the composer takes http too).
- What everyone sees before unlocking: each card's title, `resource_summary` and
  `resource_preview`. Left out, the summary is the preview where one was given, else made from
  the card titles ("3 reusable resources"), and the preview is "Includes A, B, and C.". What only
  an unlock shows: a card's description, its text and its link (the locked preview carries card
  titles alone, `sanitizePostResourceBundleLockedPreview`). The tool's description says so, so an
  agent keeps what is sold out of the titles and puts what sells the resource in the preview.
- `resources` with `generation_id` is refused: a creation's resource is its own recipe, which the
  server builds from the run.

**A price.** `resource_price_tokens` is a whole number of tokens, 10 or more in steps of 10,
where 100 tokens are $1.00; left out or 0, the resource is free. The description tells the agent:
"State the price to the person and get their yes before publishing a paid resource; never choose
a price yourself." What an operator should know:

- It prices the cards of a text or upload post, or with `generation_id` the creation's recipe.
  The paid recipe is the request the web's Publish sends for one (`buildAutoResourceBundle`:
  `accessMode: 'paid'`, the token count in `priceUsdCents`), so the publish service's own rules
  hold it: its validator, the listing rule, the remix terms (a remix of a paid recipe must be
  paid, of a free one free; `REMIX_RECIPE_MUST_BE_PAID` and `REMIX_RECIPE_STAYS_FREE` reach the
  agent with the argument that meets them), and the rule that keeps a paid prompt out of the
  post's title and text. With no title given, the title the tool suggests is not cut from the
  prompt of a recipe that is sold.
- The tool computes nothing. The number is refused or passed as given: the schema and the handler
  both refuse one below 10, off the step, a fraction or a negative before anything is read or any
  limit is spent, and the services' validators stay the authority (the validator rounds a
  fraction, so the tool is the one that refuses it).
- A price with nothing to carry it is refused, not dropped: a text or upload post without
  `resources`, a creation published with `allow_remixes: false`, a creation with no prompt. So
  are `resource_summary` and `resource_preview` in the same cases.
- A resource is on sale only while its post is public: on a private post the service holds it as
  a `draft`, and the database's exposure trigger puts it on offer when the post goes public,
  through this tool or on the site. Buyers pay the creator as on the site.
- After publishing, a price or a resource is changed on the website, not by an agent. A repeat of
  the same creation, uploads or text answers the existing post unchanged, its resource and price
  included, whatever the repeat names, and says where they are changed.

**Arguments are strict.** `publish_post`'s schema refuses a key it does not know, at every level.
With both source keys optional, a misspelled one (`generationId`) would otherwise be dropped and
leave a title and a body to publish as a public text post.

**While a publish is running.** A post of several clips can take longer than an MCP client waits
(about 60 seconds), so the route's own limit is the composer route's 300 seconds
(`MCP_ROUTE_MAX_DURATION_SECONDS`, `src/app/api/mcp/route.ts`): the publish finishes, and the
agent's repeat finds it. What a repeat is told meanwhile:

| The repeat finds | It is answered |
|---|---|
| No post yet, and a file the first call has claimed (`consuming`) | `NOT_READY`: being published by another call; call again. Never "stage the file again", which would make a second post under new paths. |
| The post's row, holding none of its files, made less than 300 seconds ago | `NOT_READY`: still being saved; call again. |
| The same, older | `CONFLICT`: left unfinished by a publish that failed midway. Delete it with `delete_post` and publish again, or finish it on the website. Its visibility is not changed. |
| The whole post | `already_published`. |

The media rows go in as one insert, so a post holds all of its files or none. A post that holds
some of the files a repeat names is whole: its creator removed the others on the website, and
it is answered as published at any age (the re-review of PR #751; the first guard counted
"fewer than named" and told the agent to delete such a post).

Two identical text publishes sent at the same moment are not told apart (a text post has no file
to claim): both read no post, the create is an upsert under the one derived id, so one post
results, the later call's arguments stand, and both are recorded. An agent has no reason to send
both; the cap counts two.

**What an answer says of a resource.** Three fields, on every `publish_post` answer and on
`get_post`: `resource_access` (`none`, `free`, `paid`), `resource_price_tokens` and
`resource_status` (`draft`, `published`, or null for none). `get_post` reads them from four
columns of the post's row in `post_resource_bundles` (`access_mode`, `price_usd_cents`, `status`,
`retired_at`; `agent-post-read.ts`). No agent tool reads what a resource holds, and the bundle
read behind the paywall (`hydrateBundleRows` in `post-resource-bundles-server.ts`) is not called
or changed. Another creator's agent is told of a resource only while it is on offer; a draft is
its owner's to know, and a resource its creator removed while people held it (a retired row) is
none.

**Refusals** carry the service's own message under `INVALID_REQUEST`, with its field under the
tool's argument name (`resourcePreview` → `resource_preview`, `resourceCards` → `resources`).
The ones an operator will see asked about:

| The service says | Why |
|---|---|
| "Paid recipes must cost at least 10 credits and use 10-credit increments." | A price the tool should already have refused; the validator's own rule. |
| "Improve this recipe before publishing: Add a useful preview or summary …" | A public post's resource needs a preview or summary of 18 characters or more that is no placeholder. A one-card resource titled "Tip" derives "Includes Tip.", which is too short: the agent gives `resource_preview`. |
| "A recipe needs a title of at least 3 characters." | The post's title, for a post with a resource. |
| "Complete your profile before publishing publicly: choose a custom handle and add your display name." | The creator has no handle and display name yet. The web answers with a link to the profile; the tool answers in words ("The person sets their handle and display name on the website, then you publish again."), never the link. |

**How it is recorded.** As an upload post is: under `tool = 'publish_post'`, `PUBLISHED_PUBLIC` or
`PUBLISHED_PRIVATE` with `post_id` set and `generation_id` null, and an unchanged repeat names the
post. A row holds no price and nothing of a resource. The moderation list tells a text post from
an upload post by the post's own format, so a deleted post with no creation behind it reads
"upload or text", and reads each post's `resource` in one query for the page. The list reads the
unchanged repeats apart from the publications (two reads of `agent_tool_calls`): a repeat spends
no limit, and a loop of them would otherwise fill the page and hide every other agent's posts.

```sql
-- Posts agents published that carry a resource on sale, newest first.
select c.created_at, c.client_id, c.user_id, c.post_id, p.post_format, p.visibility, p.title,
       b.access_mode, b.price_usd_cents as price_tokens, b.status, b.sales_count
from public.agent_tool_calls c
join public.posts p on p.id = c.post_id
join public.post_resource_bundles b on b.post_id = p.id and b.retired_at is null
where c.tool = 'publish_post' and c.ok and c.code in ('PUBLISHED_PUBLIC', 'PUBLISHED_PRIVATE')
  and b.access_mode = 'paid'
order by c.created_at desc;
```

**Proven before release (2026-11-10), on a throwaway local stack** (the same scratchpad copy on
ports 563xx; never production), the tools with the real services behind them:

- A private text post with a free guide card: `post_format` and `category` `text`, `source_kind`
  `manual`, the bundle `free` and `draft` with one `note` item under the tool's card id. A repeat
  that named a price answered `already_published` and changed nothing; another creator's
  `get_post` answered `NOT_FOUND`; `visibility: public` made the one post public and the bundle
  `published`.
- A text post public at once with a prompt and a link at 250 tokens, with Made with: the bundle
  `paid`, 250, `published`, the person's summary and preview stored. `get_post` by its owner and
  by another creator answered `paid`, 250, `published`, and no answer held the cards' text or the
  link.
- A text post at 100 tokens saved private: `draft`; made public with a repeat that named 990: on
  offer at 100.
- The refusals: a price of 5, 255, 10.5 and -10, a price with no resource, a prompt card with no
  text, an http link, a title with no body, a thin preview on a public post, and a creator with no
  handle (in words, no link). None made a post.
- An upload post with a prompt card at 50 tokens: one media row, the bundle `paid` and
  `published`.
- A creation's recipe at 250 tokens, on a seeded creation: `draft` on the private post, on offer
  at 250 once public, and the prompt in no answer and not in the post's public row.
- The audit rows written to the real table, the cap counting five public publications, and the
  moderation list reading `text` / `free`, `text` / `paid`, `upload` / `paid` and `creation` /
  `paid`. A deleted text post was made again by the same title and body.

**After the review (2026-11-10).** The fresh-context review of PR #751 found fifteen gaps (the
plan lists them). Both runs above were repeated on the same kind of stack after the fixes, with
the real services: the upload run whole; a repeat that named another price with a visibility
change refused (`INVALID_REQUEST`), on a text post and on a creation's post, with the post still
private and its resource and price untouched, and the same call without the price then put the
resource on offer at its own; the schema refusing a misspelled `generationId`; the derived ids
version 4; and the moderation list, asked for ten posts after sixty unchanged repeats of one of
them had been recorded, still listing all five.

After a release that carries a change here, check it on production from Claude Code without
putting anything on sale: `publish_post` with a title, a body, one `guide` card, a preview and
`visibility: private` (answer: `source: text`, `resource_access: free`, `resource_status: draft`);
repeat it (`already_published`); `get_post`; then `delete_post`. A price is checked the same way
on a private post, where the resource stays a draft, and only with a number the owner gave.

Done on 2026-11-10, on the release of PR #751, as the owner's account and with nothing put on
sale: the answer was `source: text`, `resources_included: 1`, `resource_access: free`,
`resource_status: draft`; the repeat `already_published: true`; `get_post` the same three
facts with `format: text`; no answer held the card's text; `delete_post`, then `NOT_FOUND`.
The same hour, through a session's own tools: a private text post with no resource published,
repeated, read and deleted; a no-op republish and a `get_post` of a live creation post
answering `resource_access: free`, `resource_status: published`; and a `resources` sent as a
string refused by the schema. No price was checked on production: the owner gave no number.

### Layouts

An agent can build and change a creator's 3D layouts (Layout Studio, `/create-layout`): grey
stand-ins, a set, a camera and a timeline, which show how a shot moves before it is made. Seven
tools, on `/api/mcp` only (`src/lib/mcp-layout-tools.ts`); the posting server has none of them.

| Tool | What it does |
|---|---|
| `list_layout_assets` | What a layout can hold, searched by kind and words, and with `operations` the fields of up to ten operations. A set comes with its floor (`floor_m`: `x` and `z` ranges in metres, null for the sky; one that takes a size with what it `takes` instead) and a street with its `road` (the axis it runs along, its centre line and its width); searched by its name, with what stands in it (`stands_in_it`, up to four sets an answer). With nothing asked, an overview and the short lists whole. |
| `list_layouts` | The creator's layouts, the one changed last first. |
| `create_layout` | A new private layout, empty or with a first batch applied. Each call makes one, unless it carries an `idempotency_key` a layout was already made with, which is then the answer (`idempotent_replay: true`), as it stands now. The key is optional and shown with no example: a model asked for a UUID often sends a well-known one, and would be handed an older layout as if it were new. |
| `get_layout` | Scenes, subjects and shots with their ids, `doc_version`, and the shot report: what the camera sees, in text. Marks are given whole for a small layout and by `marks_of` for a large one. `report_on` (up to 20 entity ids, or names of lines such as `FIGHT`) makes the report of those alone. `pictures` draws it: `shot` (six frames through its camera, or up to six moments in `pictures_at`), `above` (its plan) or `all` (the start and end of every shot, twelve shots at most). `for_model` (a video model's id) adds `handoff`: the prompt for making the shot on that model, its settings and input slots, what does not fit, what words leave loose and what the layout does not say ("The handoff to a model", below). |
| `edit_layout` | A batch of at most 80 of the studio's operations from the `doc_version` the agent last saw, applied whole or not at all: the new version and the report of up to four shots it touched, or which operation was refused and why. `pictures: true` adds the start and end of each shot it changed. |
| `request_layout_export` | Asks for the clip of one shot of the layout as it is now. This server draws it (`drawn_by: "server"`), or, where the answer says so, a studio the person has open does (`"studio"`). One open request a layout, 20 a UTC day for an account's agents together (`RATE_LIMITED` with `reset_at`). The day is counted twice: by the function in `layout_export_requests`, and from the audit table (`EXPORT_REQUESTED` rows, `countAgentLayoutExportRequestsSince`), because a deleted layout takes its requests with it. Past the audit's count with rows gone, the repeat of a request by its `idempotency_key` is answered, and so is a request for the clip that is still open for that layout (the same shot of the same version: that request again; another shot: `LAYOUT_EXPORT_BUSY`), read from the table with nothing written. Where the audit cannot be read the request goes on with the table's count alone (`mcp_layout_export_count_failed` in the log). |
| `get_layout_export` | Waits up to 45 seconds for that clip. Done, it answers an `input` (a signed URL, its `storage_path`, its kind and its length) that goes into `create_media.inputs[]` as it stands with the slot `get_model` names, `about_run` (what a run of it needs: the clip's length and shape, and no `referenceMode`), and the lines a prompt opens with. Otherwise it says what to do. |

- **They are the studio's own services.** The validator, the work a batch may cost, the byte
  budgets, the 50 layouts of an account and the version counter hold as they do for the studio
  (`layout-agent-service.ts` over `layout-project-service.ts`).
- **An agent's changes are its own in the history** (`layout_project_revisions.actor = 'agent'`).
  One agent's edits within a minute share a revision (`agentCoalesceSeconds`), which slows how
  fast an agent fills a layout's history. While the layout exists, its history holds the newest
  revision the creator made, however many changes agents make after it (migration
  `20261222082658`). The creator's older ones are not kept that way: the newest 50 revisions (and
  32 MB) stay whoever wrote them, so an agent that edits for fifty minutes, or about twelve on a
  layout of 2.5 MB, leaves that one alone of the creator's. Nor does it stay free of an agent's
  work: a save the creator makes over an agent's change holds that change and becomes the newest.
  A layout an agent made and the creator never saved has none. An agent's edits never join the
  creator's. They are kept from another agent's as far as the audit table shows one: a revision does not name its
  agent, so the edit asks whether another client called `create_layout` or `edit_layout` within the
  last 90 seconds, and stands alone when one did or when that cannot be read. An audit row is
  written after its answer, so a call still being answered, or a row that failed to be written, is
  missed, and two agents then share a revision; no change is written over unseen, since each edit
  names its version.
- **Light is words** (`layout-light.ts`). `set_light` takes `from` (a side of a shot's picture at 0 s,
  worked out once into the stored direction, or a heading), `elevationDeg`, `color` (`"preset"` puts
  the preset's back), `lamps` (by `lampId`, only the ones sent, four a scene, `on` an entity to move
  with it) and `removeLamps`; the preset itself (day, night) is still `set_environment`'s. The studio
  draws them; the exported clip stays evenly lit, because its role line tells the model to take no
  lighting from it. The report has a `LIGHT:` line where a scene has light of its own, and says nothing
  of a direction nobody set.
- **What is heard** (`layout-cues.ts`): `set_cues` puts lines, sounds and music at times of a shot, by
  `cueId`, 24 a shot. A line's words are the creator's and come back as `text` and `delivery`, both
  among the answer's `untrusted_fields`. The report has an `AUDIO:` line of a bounded length, and
  advises on a line that cannot be said in its time, two voices at once, and a speaker nobody sees.
  The clip has no sound: cues reach a model in the prompt, and turn its sound setting on.
- **How things are to look** (`layout-look.ts`): `set_look` gives a subject (`entityId`) or the place
  (`sceneId`) a few `words`, a picture, or both. The stand-ins and the clip stay plain: looks reach a
  model in the prompt. A picture is `generationId`, the id of one of the creator's own finished
  pictures, and never an address: the operation and the stored document both refuse one. The id is
  looked up as the creator, by the read `get_generation` makes and under its rate limit
  (`layout-look-pictures.ts`), before a batch is applied and again in a handoff. An id that finds
  nothing is answered with the same words whether it was never made, is gone or is somebody else's,
  and one of the creator's own that is no finished picture is said to be so. The document says
  nothing of whose a picture is, so whatever reads one asks for the id as the creator. `words` is
  among the `untrusted_fields`. The studio's assistant may set words and is refused a picture, since
  it is shown none.
- **The handoff to a model** (`layout-handoff.ts`) is code: no AI call, no price, no run, no signed
  link, and the same answer for the same layout. It reads the model's published description
  (`layout-handoff-model.ts`), so it counts against the catalog reads' limit too. A model that takes a
  reference clip gets the clip's slot and a prompt that opens by saying what the clip is; one that
  takes none gets the places, sizes and camera moves as numbers in words. CAMERA is told to both
  (`layout-handoff-camera.ts`): the size of the picture, its side and its height, and when the camera
  holds still, since a model left to itself drifts and no clip says "hold still". Of a person the size
  is a film set's, by the shot report's own measure; of a car, an animal or a thing it is the share of
  the picture that it takes as it is drawn (`layout-handoff-frame.ts`, whose sizes a test measures off
  the models). The height is from what a person or a vehicle stands on, a stage or a roof, and of a
  thing from the floor under whatever holds it. Still is measured in the picture: nothing in it, near
  or far, slides or grows by more than 2% of its width between any two moments. A camera that rides on
  something is told by its keys there, fixed to it or its way round it, and one inside a car by what it
  looks out at. ACTION is made of moments, and
  each part of the studio adds its own (`layout-handoff-moments.ts`,
  `layout-handoff-providers.ts`): who goes where, and a fight blow by blow with what comes of each, its
  steps between the blows left to it. When the prompt is longer than the model works best with, figures
  go before anything anybody does (`layout-handoff-shorten.ts`): details and the last frame, then where
  each move ends, then the camera's metres, degrees and lens, then the per cent and the share of the
  height in the first frame, and only then a move, the lightest first. `left_out` says what went. That
  the camera holds still never does, nor the creator's own words, nor the seconds of a film's cuts. The
  jolts of the camera and its focus have their seconds there, for a model that takes the clip too ("The
  blast shakes the camera at 4 s"), and a camera that is jolted "stays in its place" and does not "hold
  still". A jump of the camera is told as one, and so is a whip, with who is in the picture after it; of
  a camera with more than four moves the smallest go with their neighbours, and one that goes along with
  somebody is one sentence. It invents nothing: `missing` lists the goal, looks and sounds the layout does not hold. With
  a film's id as `shot_id` it is one prompt with a part for each cut (`layout-handoff-film.ts`), each
  with its seconds in the film and a camera of its own, and what the film says once (looks, sound)
  once; `cuts` lists the parts with their seconds (their words are in the prompt), and `runs` says where
  to part a film that is longer than the model makes in one run, only into lengths the model has
  (`run_s`). The studio's Deliver writes the same words. Where someone in the shot has a
  picture, the prompt calls it by an @name (`@june`) and `inputs` gives its slot, `handle`, `label`
  and `generation_id`, with no address: the agent gets that from `get_generation`. Every `@` of the
  creator's own words is taken
  out first ("@JUNE" is JUNE), because a start refuses a prompt that names a picture it was not given.
  What a start of that model would refuse is in `does_not_fit`: a length its reference runs do not
  have, more pictures than it takes beside a clip, a start frame it cannot do without, and a prompt too
  long once the start has written in which picture is whose. `layout-handoff-models.test.ts` starts
  every video model of the code catalog on what this says fits. The prompt holds the creator's names,
  labels and notes, so it is among the answer's `untrusted_fields`. It never names `referenceMode`.
- **They spend no credits, publish nothing and delete no layout.**
- **A picture is drawn here, when it is asked for** (`layout-pictures.ts`). The server has no GPU:
  three.js builds the studio's own models, `layout-scene-pose.ts` stands them as the studio does,
  and `layout-picture-raster.ts` draws them in the plain look a clip has. What a clip has not is
  added: a floor grid, the frame's thirds and each subject's id. Ids and never labels: a label is
  the creator's words. Both are evenly lit, so the set's light and fog, its lamps and a main light that
  was moved or coloured show in neither, and the answer says so: `layout-light.ts` tells them in words. A scene's
  effects are drawn, with half the bits at most and a third of that where the scene is full of
  people (`pictureRoom` in `layout-effects-picture.ts`, counted before a frame is drawn: 38 people,
  weather and 21 effects are six frames in about 0.25 s), a fog effect among them, and smoke, fire or
  fog that hides somebody is named as what hides them. Somebody who fades is as much there as they
  are at that moment. One PNG an
  answer, 512 KB at most. A picture that fails is left out, said to be, and logged as
  `mcp_layout_picture_failed`; the call answers all the same, so an edit that was saved never reads
  as failed. `layout-studio-pictures.spec.ts` holds the drawing to the studio's: outlines, colours
  and what is hidden.
- **The picture also says in words who is hidden, and by what** (`SEEN`), since an agent may not look
  closely. Of the moments drawn it tells of the labelled subjects and those in `report_on`, or of
  everyone where that is nobody, a quarter hidden or more, and of anybody at all who is wholly
  hidden, but the very small. Each is told once for each thing that hides them, at the moment that loses the most of the
  frame, with that thing's own share. Eight lines, then how many more. A plan tells the same from
  above, where a roof or a shelf covers people.
- **What a picture may cost is counted, never timed** (`LAYOUT_PICTURE_LIMITS`). The work is added up
  in samples before any is drawn, so the same layout gives the same bytes on a busy server. A plan
  has a limit and a frame has one (`planWork`, `frameWork`), since each holds the server without a
  break: past it the picture is drawn coarse and says so. An answer has one for all its frames
  (`work`): the ones past it are not drawn, and are named. A scene with more in it than a frame may
  cost even coarse is found out from its triangles, before their corners are made; that is charged
  like a frame, and the shot's next moment is tried, up to two such in a row; the words say which
  moment is too full, which asking for it again does not change. A plan's paths are paid from `planWork`
  too, up to `poseWork`: marks that crowd together share a moment, wider apart the more it would
  cost (and then the answer says how many have none of their own), and other calls get a turn every
  50 moments. On the dev Mac a limit's worth is about a
  quarter of a second for a plan and a second for a whole answer. To change one, measure
  the heaviest layout again: 39 clouds of scale 4, one in another, held the server for 11 seconds
  before there were limits.
- **Answers with pictures have a limit of their own**, 60 an account in 10 minutes, all its agents
  together (`AGENT_LAYOUT_PICTURE_RATE_LIMIT` in `backend-rate-limit.ts`), beside the read or write
  they came with. Past it the text is answered, an edit is saved, and the words say when the next
  picture can be asked for (`picture.retry_after_seconds`, `picture.reset_at`). To change it, change
  that constant and deploy: nothing in the database holds it, and a changed window starts a count
  afresh.
- **A clip is drawn by this server** (`layout-server-clip.ts`), so nothing has to be open. The request
  is stored first (`layout_export_requests`, `layout-export-request-service.ts`), of one shot of the
  version the layout is at. Then who draws it is chosen, once, and the answer says which:
  - The whole shot is asked what its frames would be of work, which draws nothing and takes a few
    milliseconds a frame (`estimateLayoutClipMs`): in the middle of each of 24 parts or more, cut where
    effects and people come and go, and where each effect is at its largest, 0.1 to 0.6 seconds after it
    begins. Five frames are then drawn and timed, or one for each kind of part where there are more, and
    each counts for as much of the shot as there is of its kind, so a storm between two looks is in it.
    Over 200 seconds, it is a studio's (`too_long`), and so is a shot of this version that this server
    ran out of time on before. On the dev Mac with little else running (2026-12-25) a clip was promised
    1 to 36% more time than its drawing took, and asking took up to 1.5 seconds, 2.4 for 36 people with
    faces and 24 explosions.
  - One with a frame of more work than nine tenths of `LAYOUT_CLIP_FRAME_WORK`, about half a second's, is
    a studio's from the beginning (`too_heavy`), and the agent is told that too much is close to the
    camera: a clip is never drawn coarser, and a frame holds the server without a break. A frame between
    those asked can still be past the limit, where a camera goes through a fire in a moment, say: the
    drawing then stops there, as below.
  - The site's day is counted: 60 clips a UTC day for everybody together
    (`LAYOUT_SERVER_CLIP_DAY_LIMIT`), beside an account's 20 requests. Past it, or where the count
    cannot be made, it is a studio's. The worst day is 60 drawings stopped at 240 seconds, four hours
    of one processor: about 0.70 US dollars at Mumbai's rates of 2026-12-24.
  - Otherwise the drawing is woken behind the answer, as a publish wakes the media repair
    (`cron-route-wake.ts`): `/api/cron/layout-export-draw?request=<id>`, behind the cron's bearer, in a
    function of its own with 300 seconds. Nothing schedules it.

  The route draws the one request it is given (`layout-export-draw-service.ts`). It claims it with a
  token of its own, as a studio does, so a clip is drawn once whoever comes first; says the claim again
  every 45 seconds; looks whether the creator has a place for one more upload; draws every frame at the clip's full size (`layout-clip-render.ts`) into ffmpeg
  (`layout-clip-make.ts`); stores the clip and its stills in the creator's own staging folder; and
  finishes the request with the export's id. It stops at 240 seconds, or at a frame too heavy for it, and
  keeps nothing of a clip that is not whole: the request ends there as `too_long`, and the agent is told to
  shorten the shot or to have the studio opened and ask again. With no place for the file it ends as
  `no_room` before anything is drawn. A call to the database or to Storage that fails is made again after
  1, 4 and 10 seconds, each step under the one signed upload; a still that cannot be stored is left out of
  the record, and the clip is kept. An encoder that does nothing for 30 seconds is ended.
  A clip has every puff and flake of the studio's, where a picture has fewer, and whoever fades is laid
  over what is behind them as one, so nobody's far arm shows through their chest. For a five-second
  clip on the dev Mac (2026-12-25) that is 5 s of drawing for two people, 7 s with an explosion or a
  fade, 25 s with fog and rain, and 37 s for 38 people in a forest with all weathers and 20 fires and
  smokes. `layout-studio-clip.spec.ts` holds such a clip to the studio's, frame by frame.

  One process draws one clip at a time, since a drawing fills its one thread. A wake that finds it busy
  leaves the request as it was (`busy`), and each `get_layout_export` that waits on it wakes the drawing
  again, every 10 seconds, for as long as nobody has taken it. It does so only for a request this server
  said it draws, which is a row of `backend_rate_limits` (scope `layout-server-clip:request`, the
  request's id as the subject). A request that was taken and left is a studio's: a place in the site's day
  is one drawing at most.

  One log line says what came of it, `layout_clip_drawing`, with `outcome` (`drawn`, `busy`, `taken`,
  `out_of_time`, `too_heavy`, `lost`, `failed` and the like), `frames`, `bytes` and `elapsedMs`; the wake's own is
  `layout_clip_drawing_wake`. After a release, hold `elapsedMs` to the seconds the agent was told.
  `layout-studio-clip.spec.ts` holds its frames to the studio's, and is skipped, with that said, in a
  browser that has no H.264 encoder.
- **Or by the creator's own open studio**, for a clip this server does not draw
  (`layout-studio-agent-export.ts`). The studio hears of it in the question where the layout is,
  claims it when it holds that version with nothing unsaved and its creator is not in the middle of
  something, draws and stores it as it does a creator's export, and finishes it with the export's id.
  The claim holds nothing. What the creator began while it was on its way is waited for, up to ten
  minutes, and an edit made meanwhile stays and ends the request. The layout is held still only while
  the frames are drawn (a second or two for a short shot, longer for a long one): no gizmo, and the
  fields take no typing. Another shot than the open one is shown to the 3D view alone, so what the
  creator has selected stays. A notice names the agent (`agent_oauth_clients.client_name`) and has
  Stop, and the creator's own clip in Deliver is untouched.
  A claim is a two-minute lease, renewed every 45 seconds, so a studio that is closed gives the request
  back. How a request ends (`error_code`): `stopped` by the person; `unsupported`, no encoder in that
  browser; `export_failed` or `store_failed`; `layout_changed` before it was drawn; `editor_busy`, the
  creator never let go of what they were doing in the studio that took it; `no_editor`,
  nobody took it in ten minutes; `editor_gone`, whoever took it went away. Each is answered with the
  next step, and with `studio_url` where the studio must be open. What has lapsed is settled by the next
  function that looks, so a request nobody asks about again keeps its last status:

```sql
select id, status, error_code, client_id, doc_version, shot_id, created_at, claimed_at, expires_at
from public.layout_export_requests
where user_id = '<user-id>'
order by created_at desc;
```

- **An open studio follows the agent** (`layout-studio-agent-follower.ts`). It asks where the
  layout is, who wrote last and whether a clip is waited for (`GET /api/layouts/<id>?view=version`,
  one row of the history and at most one request), only for an account with a usable grant on the full
  server (`hasUsableFullAgentGrant`, read as the page opens, again when its tab comes back to the
  front, and every ten minutes, so a grant taken back ends the questions). In front it asks every 3
  seconds, and every 15 once two minutes were quiet. Behind another tab it asks every 30 (a browser
  may stretch that to a minute), and only until ten minutes after an agent's last change to that very
  layout: a studio put behind before any agent had changed its layout hears nothing until it is in
  front again. A 401 ends the questions until the tab is come back to. An account with no agent asks
  nothing; one
  connected in the same browser while a studio is open is noticed by a note the consent page leaves
  in `localStorage` (`agent-connected-mark.ts`), one connected anywhere else when the page is next
  loaded. The note is written when Allow is answered and the grant when the client exchanges its
  code, so for ten minutes after a note the studio asks again every 15 seconds though the answer is
  no. With nothing unsaved the change is taken in place, as one step of Undo, which also gives back
  the shot and the title; with something unsaved the choice between the newer version and a copy
  comes up at once. It waits while the creator drags, has typed something a field has not written
  yet, or a clip is being drawn or stored.
- **The operations' fields are not in the tool list.** As JSON Schema they are 31 KB, which every
  connected agent would carry in every conversation. `edit_layout` names the 42 operations and
  passes their fields through; the server's own parser judges them. The names are written once, in
  `edit_layout`: `create_layout` and `list_layout_assets` say they take the same, and answer a wrong
  one with the whole list. A test keeps the seven tools under 12,000 characters.
- **A face lies over the marks.** `perform_face` writes a stand-in's expressions beside its marks and
  never into them, so an agent can send a walk or a motion and a face in either order, and changing
  one leaves the other. The operation lists its sixteen expressions, so a wrong one is refused with
  all of them. `give_face` turns any other person into the stand-in with a face, as tall as they were
  drawn, marks and lines kept; its answer says how many blows of a fight of theirs do not reach any
  more. A person holds 60 expressions and a layout 600: each is looked at in every shot of a report.
  Its answer's report has a FACES line: each expression, its second, and the best view the camera has
  of it until the next (`CU front`, `CU front from 5`, `WS behind`, `out of frame`). The warning
  `face_unseen` means no shot of the scene shows that face well enough to read. A shot is not cut or
  deleted from under an expression that no other shot films.
- **A report says who is hidden behind something** (`layout-hidden.ts`), since the rest of it reads the
  layout alone and calls somebody behind a wall "in-frame 100%". The shot is drawn small, with no
  colours, at five moments; at thirteen where two in a row lose somebody; and every half second where
  it may be that it shows nobody. It is about the labelled, and about the people, animals and vehicles
  too where only things are labelled, or nothing is; whoever `report_on` names is looked for and told of
  as well, and changes nothing else. Hidden is nine tenths or more. Agents are told to fix every
  problem, so two things only are problems, both proved at every half second. One: everybody the shot
  is about who comes into the frame is hidden whenever they are in it, by the set or by things, and no
  labelled thing is in plain sight either (a product, a machine). Two: somebody who strikes or is struck
  in the shot is hidden by the set for all of it while another who fights is seen (a shot cut into a
  fight shows none of them, and is about something else). Its words end in "unless the shot
  is not about them, or they are meant to be hidden", and whoever would fill under 1.25 % of the frame
  with nothing before them is never one (people in a house seen from outside). Anybody else hidden for
  six tenths of their time in the frame or more is a warning that ends in "unless that is meant" (a
  killer behind a curtain, somebody in a bathtub), with one line for all who are hidden by somebody else
  the shot is about (a queue, an embrace). Nothing is said of a wall walked past, of whoever is attached
  to what hides them, any number of steps up, of unnamed people behind people and cars behind cars, or of
  anybody while they are not there (`set_presence`). It draws no effects: whoever smoke, fire or fog
  hides the report tells of by itself, in the same words (`hiddenByEffectsLines` in
  `layout-effects-report.ts`), and never of somebody told of here.
  Agents get it from `create_layout`, `edit_layout` and `get_layout`, and the
  chat assistant before its change and after. `findLayoutHidden` is the one door to it.
  What it may cost is counted for all of an answer's shots together (`LAYOUT_HIDDEN_LIMITS.work`), the
  marks and the points between them with it: an equal share for each shot, then what is left to the one
  that needs the least. A crowd (`add_crowd`) is one thing that hides and is hidden, and of one nobody
  asked about only whoever can stand in front of somebody is drawn: 20 ms for 600 people, 33 ms for the
  2,000 a scene may hold. On the dev Mac (M4, 2026-12-25) the rest came to 5 to 25 ms for a few people,
  0.15 s for a crowd of 40, 0.18 s at the most for 40 of any one model, and 0.26 s for the heaviest
  layout tried: 40 people with 110 marks each and eight points to a mark, four shots of a minute, whose
  reports take 0.38 s without it. A shot the work does not reach, or one that could not be drawn
  (`layout_hidden_failed` in the log), says so (`hidden_unknown`) in place of "PROBLEMS: none", with
  "read this shot alone" only where the work would then reach. Whoever was hidden at each of the looks
  it did have is a warning, "at every moment looked at".
- **Things have real sizes** (2026-12-24). `add_entity` and `move_entity` take `heightM`, how tall
  in metres, for anything, and `size` (`x` across, `y` tall, `z` along) for a shape alone; one of
  `scale`, `heightM` and `size` at a time. A thing may be 0.02 to 100 times its natural size, stand
  2 km from the middle and 1 km up, and be at most 2 km across and 1 km tall. A layout shows a sized
  shape as `size` and a giant or a toy as `height_m`, and whoever rides a thing that is made larger
  goes up with its seat. A camera is put as near and as low as the thing it frames is small, and as
  far as it is large: beside a toy it may be 2 mm up. A chase is run at the size of those in it, and
  refused only where the largest could hardly move at the pace of the smallest. The report says how tall a sized thing is, how much of the frame it covers,
  and warns (`no_scale_reference`) where nothing in the frame shows how large a huge thing is.
- **`build_object` makes what no stand-in is like**, from 1 to 24 solids (box, sphere, cylinder,
  cone, wedge, ring, capsule). A part's `y` is its lowest point, so nothing can be put under the
  ground. Sent again with the same `entityId` it rebuilds the thing where the call says and keeps
  its marks, its label and its heading unless new ones are given. A layout gives a thing's `parts`
  as they are kept, with the `scale` beside them where it has one, and `build_object` takes both
  back; up to 8,000 characters in one answer, past which it says `part_count` alone, and `marks_of`
  naming the thing gives them. The report judges people by the parts and not by the box round them
  (a gate can be walked through), and takes what somebody sits or lies on for a seat, near where they
  do: the Library's seats, and what was built where it is as high under them as a seat and they are
  near an edge of it, so a stage, a step and a wall are none (`layout-seats.ts`). A thing counts at the size it was built or is drawn, less 5 cm a side at the most (`TOUCH_M`), so
  what touches it or leans on it is not in it: the Library's stand-ins by the box they are drawn in,
  and those that are mostly air (a tree, a streetlight, a bus shelter, a plane) by their own solids
  (`layout-asset-solids.ts`). People and animals count as rough bodies, each of a crowd for itself, but
  an animal beside a thing is as long as it is drawn, from its nose to its tail, and goes up stairs with
  its nose over the third step. Two built things are held part against part. What reaches no higher over somebody's feet than 0.32 m at their
  size is stepped on, an animal steps as high as its legs allow, and wheels go up a built ramp and over
  a kerb. In a long shot, or for whoever is quick, the way from one look to the next is held against a
  thing too, and the time between them halved until neither could have gone through the other
  (`BuiltOverlaps.passed`); a turn on the spot is not. That check has a most of tries a report (`LAYOUT_OVERLAP_TRIES`, `layout-built-overlap.ts`):
  forty things of 24 rings in one place took 52 seconds before it had one. Two that have not moved
  against each other are looked at once; past the limit they are judged by their boxes, in one
  warning that says so, never as a problem. People, animals and vehicles are looked at first, in the
  whole shot, then things against things, those of the fewest parts first. Each two have 2,000 tries of
  their own past the limit (`LAYOUT_OVERLAP_OWN_TRIES`), so that a busy corner does not hide who walks
  through a wall in another, and the warning names a pair with somebody in it first, then the one whose
  boxes are deepest in each other. A `color` goes
  with a `label`: sent with none, on a thing that has none, it is refused.
- **`add_crowd` is 2 to 600 people as one entity** (`layout-crowd.ts`): how they stand (`block`,
  `rows`, `ring`, `line`, `scattered`), the room they take and what they do (`stand`, `cheer`,
  `clap`, `dance`, `sit`, `kneel`). A crowd with marks walks or runs together. Sent again with the
  same `entityId` it changes that crowd; what is not sent stays, but for the room, which is worked
  out again when the number or the arrangement changes. A crowd has no other size: `heightM`,
  `scale` and `size` are refused, and the crowds of a scene are at most 2,000 people between them. A
  layout gives it back as `crowd`, and the report says how many of its people are in the picture
  ("142 of 200"), and how many stand past the floor of their set, with what it holds. How finely
  each person is drawn goes with how many the whole scene has, so 2,000 can be drawn however they
  are divided.
  The server's clip draws a crowd, what is built, the creatures and the three stages as the studio's
  does (0.1 to 0.7 of 255 apart, 2026-12-25), and a clip's time is told by drawing five of its frames,
  so a crowd is in it: 11 s for four seconds of 600 people, 22 s for six seconds of 1,800.
- **Three sets take a size** (`layout-stages.ts`): `env.openGround` (10 m to 4 km a side),
  `env.room` and `env.corridor`, with `widthM`, `depthM`, a `surface`, and `heightM` indoors or a
  `backdrop` outdoors, all sent with `set_environment`. A field left out keeps what the stage has.
  A layout gives them back as `stage`; the off-the-floor warning reads the chosen size, and
  `through_ceiling` warns of a thing taller than its room.
- **A set says what stands in it** (`layoutSetWords` in `layout-set-places.ts`): its ground, its
  raised floors and their heights, which sides are closed, its blocks with place, size and height,
  what is past it, and a few places for people and for a camera. It is told when a set is looked up
  by its name, when an edit chooses it, and in the message the studio's assistant gets. Nobody
  writes it by hand: `layout-set-measure.ts` measures the drawn meshes, and
  `layout-set-places.test.ts` holds two tables to that, `layout-set-places.json` and
  `layout-set-levels.json`. After a change to a set, or a new one, read what it says and write them
  again with `npx vitest run src/__tests__/layout-set-places.test.ts -u`.
- **Whoever is given no height stands on what is under them** (`layout-ground.ts`): a raised floor of
  the set, a platform, stairs or a slope that was built, or the ground. It is worked out when they
  are added, moved, marked or staged by a routine, and stored as their height, so a stored layout is
  never raised by itself. A thing is a floor when it is 2 m broad both ways and at most 2.2 m over
  what is under it, or a strip of 0.8 m no higher than a kerb. A table, a car and a box are none:
  for those `y` is sent. Shapes and built things, and what flies or rides, stay as they are sent.
- **Streets, the alley and the school hallway go on** (`layout-set-onward.ts`,
  `layout-onward-models.ts`) to 150 m either way, the hallway to 60, and are closed there. How far is
  stored on the set when it is chosen (`params.goesOnM`), so a layout saved before 2026-12-25 has the
  20 to 36 m it was staged with until its set is chosen again; `get_layout` gives
  `set_goes_on_to_z` where one goes on. `env.home` is a furnished home whose walls face in, as a
  room's do. `env.houseInterior` and `env.houseFull` are drawn as ever and offered no more.
- **What is looked through is drawn so**, in saved layouts too: a goal's net, the panes of a bus
  shelter, a gazebo's railing, the cemetery's fence, and the shop windows of `env.downtown`, which
  stood across the pavement. A net gives way: a ball in it is in nothing's way.
- **Animals and vehicles that move as they should** (`layout-creatures.ts`,
  `layout-vehicle-models.ts`): a horse, a wolf, a big cat, an elephant, a horned beast, a giant and
  a dragon walk, run, sit, lie and fall, and there are a jet, a helicopter, a speedboat and a ship.
  `animal.horse` and `prop.helicopter`, the engine's own, are still drawn where a layout holds one
  and still taken by an operation, but are offered no more.
- **A report says PROBLEMS and WARNINGS, and its lists are called the same.** `problems` holds what
  is wrong and is to be fixed, `warnings` what is advice, each with the words the text has (12 of
  each at most, and the text counts the rest). Until 2026-12-23 `problems` held both, beside a text
  that read "PROBLEMS: none". The report of a shot stays under 1,500 characters, so for a crowd it
  leaves subjects out: it names them, `not_shown` lists them all, and `report_on` gives theirs,
  under 6,000 characters. A feature can give lines of its own (`layout-report-lines.ts`): each is
  whole or left out, the lines of what an edit has just set go after the others, those left out are named in the
  text and in `lines_not_shown`, and `report_on` takes the name (`FIGHT` for as many moves of a fight as 6,000 characters hold). In such
  a report the moves of a fight nobody asked for are cut to eight and what was asked for goes last.
  The order in which a report over its length gives things up is `renderPlans` in
  `layout-shot-report.ts`: detail of the subjects, subjects past the fourth, the features' lines from
  the last one, subjects past the second, the lines just set, moves of a fight past the eighth. Where that is not enough the PROBLEMS line gives fewer messages and says
  that the list has the rest, so that the WARNINGS line, the last, is not cut.
- **The studio's assistant is told of an operation used now and then only when it may need it.**
  Its prompt is paid for with every message, so it has the everyday operations in full and the
  others as one line each. Their fields and lists come as NOTES at the top of a message, by group
  (`LAYOUT_OP_GROUPS` in `layout-op-groups.ts`): the groups whose words are in the request, then those
  of the last two turns, then those whose features the open scene uses, 4,000 bytes in all. The words
  are English, with the beginnings of the same words in the commonest other languages (`abroad`), and
  none of them is sent. A model that needs other notes asks with `show_operations`, which the service
  answers once; an operation sent without its notes gets them with its refusal. Whatever it asked, its
  answer may be corrected once: a message is three rounds and four calls at most, inside the same time
  and hold. A round costs the creator about two credits, so a request in a language with no words here
  costs that much more when it needs notes, and nothing more when it does not. The text every message
  has is held to 22,500 bytes: a new operation goes into every message unless it is named in a group,
  which then costs it one line.
  `npm run eval:layout-assistant` asks a real model whether it asks or guesses; it says what it would
  send, and spends provider credits only with `--confirm`.
- **A fight is told move by move.** Where a shot has one (`perform_fight`, or a routine of kind
  `fight`) the report has a FIGHT line and the answer the same as `hits`: the second, who at whom,
  the move, where it is aimed (`head`, `body`, `legs`) and what came of it, with
  `hits_per_second`. A long fight's line gives its first moves and says how many are left; `hits`
  has up to 120, and the line says so where there are more. `blow_misses` is the problem that says
  somebody was changed after the fight was set (their marks, or their body with `give_face`), so that
  a blow no longer reaches. A
  ready-made fight has two moves a second unless `hitsPerSecond` says otherwise, never more than
  half a second between two of them, and fewer past 30 s, where a track's 200 marks are the limit.
  Where people cannot keep the pace asked for, the edit's progress line says what it came to.
- **A ready-made motion is turned the right way as it is applied, and a stored one is not.** The
  vendored library writes shoulders, elbows, backs and most hips opposite to how the figure is
  drawn, so until 2026-12-24 a punch or a bow was drawn behind the person, and a fall ended at hip
  height. `layout-motion-pose.ts` turns the pose and puts it on the floor when
  `apply_motion_preset`, `apply_action_preset`, `stage_routine` or `choreograph_entities` writes the
  marks. A layout made before plays as it did; applying the motion again brings the new poses.
  `layout-motion-play.ts` plays all 178 (2026-12-25): each mark is footwork that keeps the way the
  person was placed, so nobody turns away and no walk is drawn under a push-up; one that travels goes
  on from where it got to at each repeat; and there is one more pose wherever a limb would pass
  through the floor, or the body hang over it, on the way between two. Somebody who falls backwards
  lies on their back, and not on their feet with the back in the air. A dance and a foot chase get
  the poses between as well, and somebody on a stage dances up there. `layout-motion-library.test.ts`
  holds every motion to 5 cm of the floor for all four people at three sizes, and to the way they
  were placed. Six motions are written again in `layout-motions-own.ts`, since the library's could
  not be drawn: `crawl`, `crawl-fast-military`, `slide-under`, `slide-feet-first`, `sit-ups` and
  `low-sweep`. Not held to the floor yet: a fight, whose toes are 5 to 17 cm in it in most poses, and
  the engine's own run, both of whose feet are up to 46 cm over it in the middle of a stride.
  A motion that is a single act is played once, and then the person stands there relaxed, or stays as
  it left them where that is what it is (seated, on the ground, arms folded): `layout-motion-once.ts`
  lists them with the reasons, and `list_layout_assets` gives `plays: "once"`. What goes on by itself
  repeats until the shot ends: dances, crawls, rolls, exercises, punches at the air. Until then every
  motion repeated, and somebody who stepped into a kick walked on through the ball. Turning the person
  (`move_entity` with `headingDeg`) turns the motion with them, and what they do where it left them
  (sit down, lie there); a seat stays where it is, and they turn on it. A fight, a dance, a chase, the
  walks around the motion and a way they were told to look stay as they were set.
  Told to start later (`startS`), they stand until half a second
  before it and then go down; with under 0.3 s to spare they begin in the first pose. A later mark that has them on their feet gets them up first, in marks
  that say so (`fallen: 'rises'`, `getting_up` to an agent), as after a fall: so does an edit of
  somebody's marks in a layout saved before, where a pose of theirs would go through the floor.
- **A foot chase runs along its heading** (`layout-chase.ts`), the first person from the place given
  and the rest behind them, nobody faster than about 7.5 m/s. Until 2026-12-24 it ran away from the
  heading. A shot under 3.5 s is run only, with no catch and no giving up. Of people already in the
  scene the first runs the way they face, unless somebody after them stands there: then away from
  them, and the edit's progress line says so.
- **A fight leaves room for what comes next.** A fighter's footwork ends a second after their last
  beat and the guard is held from there, so somebody can be walked off, or the shot cut, by an
  ordinary edit. Somebody left on the ground gets up by themselves before a later mark that has them
  standing (`getsUp` in `layout-fight.ts`), facing as they did where that mark is within 0.15 m of
  where they lie and gives no facing, and one told to `lie` there lies as they fell; where there
  is no time to get up the report says `slides_lying`, or `springs_up` where they go no farther than a
  step. A mark of the fall itself cannot be given a standing gait, unless it is moved in the same
  operation to where there is time: the refusal says from when one can be added, which mark comes too
  soon, or from when the fight has them up already. The marks that are worked out carry `fallen` and
  are never the truth: every operation starts from the marks somebody gave (`givenMarks` in
  `layout-ops.ts`) and `setTrack` works the rest out again, so moving or removing the later mark
  leaves none behind. An agent sees them as `getting_up`, and changing one is refused with the mark it
  follows from.
  Told to be on their feet between two falls, somebody stays up until the next blow: the fight's own
  getting-up there is dropped, and a stored layout that still has both is reported as `tips_over`.
- **A fight is on one level**: whoever stands more than a step above the lowest of them comes down to
  it, as soon as the shot starts. That never costs a beat: where there is no time for it they are down
  there from 0 s. The edit's progress line and the report's `FIGHT` line say whom a fight brings down.
- **Two pairs in one `perform_fight` are two fights.** Whoever is joined by a beat is one group, and
  each group keeps to the place it began in. Distances and speeds go with the fighters' scale, so
  people of any one size can fight; two whose heights differ more than three times are refused once
  (`beats.0.on`). A batch sets at most four fights (`fights_per_edit` in the overview's limits).
- **A blow that does not reach is refused with one that does** (a child has 9 of the 22 against a
  man), tried between those two before it is named, and no slower than the one it stands in for. A
  person `mannequinRig` has no lengths for is refused by it rather than fought with the wrong reach.
- **A fight with beats that cannot be played is refused once, with all of them**: out of reach, a
  wrong word and too early in one answer, the times worked out with the others put right. Each is
  an error of its own (`beats.7.atS`) with the time it can come, and the times go together: sent
  again with every one of them, the fight is taken, because the server tried it (where there was
  more to change than its 60 tries, the first error says that another beat may be refused again).
  A move has its own time to recover (`recovers` and `gathers` in `layout-fight-moves.ts`); the
  operation's notes give the rule in plain numbers, and `layout-fight.test.ts` holds the notes to
  the code. A fight with more in it than a track holds is refused at `beats`, with how many of
  them fit. One batch sets at most four fights (`fightsPerBatch`), so that no batch holds the
  server for long.
- **A release that lets a layout hold something new gives it a name, and is rolled forward, not
  back.** The document's validator is strict: a page or a server from before the field refuses every
  edit of a layout that has it ("is not a field of a layout") and draws it wrongly. Nothing stored is
  lost. So the server names the features a document uses beside it, in every answer that carries one
  to a page (`features`, worked out from the document by `layout-features.ts` and never stored), and
  a studio tab that is told a name its own code does not know puts the layout away and asks for a
  reload ("Reload to open this layout"): it plays, edits and exports nothing of it. With unsaved
  work the usual choice comes first, so the copy can still be kept. A new field or value of the
  document is one line at the end of `LAYOUT_FEATURES`, and `layout-features.test.ts` fails without
  it. So is a wider range of a number, which the line gives with the old one (`beyond: { scale:
  [0.25, 4] }`: a scale outside it is what uses the feature). More of a feature that has shipped is a
  new name, since open tabs know the old one. What a name cannot say is a raised cap on how many of
  something there are: an open tab then plays the layout and refuses its edits. Two cases are not
  covered. A tab opened before the release that added the names asks for nothing: once an agent sets
  a fight (`hit`, `fallen`, `keepFacing`), a dance, a foot chase or a ready-made motion
  (`keepFacing`, `bodyPitch`, `bodyLift`) in its layout, it must be reloaded by hand before it is
  edited or a clip is exported from it. And with the server rolled back, layouts with something newer cannot be
  edited, and a reload does not help, until it is rolled forward again. After a rollback to before
  light, cues and looks (2026-12-25), the older code refuses to edit a layout that holds any of them
  until this code is back; nothing is lost. A server that has the fight
  but not the names knows every field above, so a roll back of the names alone harms no layout.
- **A subject off its set's floor is a warning** (`off_floor`), at any moment of the shot: its middle
  more than its own half length past the edge (2.4 m for a sedan, 0.3 m for a person), so a car that
  drives in from just outside is not one; what flies, rides or is held more than half a metre up is not judged. The floors and
  roads are a table (`layout-set-floors.ts`), since the report loads no three.js, and
  `layout-set-floors.test.ts` builds every set and holds the table to it. Pavements, walls and what
  stands in a set are not measured, so nothing says that a car is on the pavement.
- **Somebody can be there for part of a shot, and an effect is not an entity.** `set_presence` gives
  a subject the times it is there, with fades; the report then says `there 4-8s`, counts it in frame
  only in those moments, and warns of a blow or a face at a moment its actor is away
  (`acts_while_absent`). `set_effect` makes or changes one of the fifteen kinds `list_layout_assets`
  lists under `effects`, at a point or on somebody it follows, at a time; a beam and a projectile
  also need `to`, where they go, and `onBlow {by, atS}` puts a flash, a ring or dust on the blow of a
  fighter that lands nearest that time, where the fist or the foot ends. It belongs to
  that blow, known by who strikes whom with what: it moves with it when the fight is sent again or
  the fighters are moved, keeps it when its kind changes, and goes when the blow goes, is dodged now
  or is another move, never to another blow. The operation that did it says so in `progress`. A time
  or a place of its own takes it off the blow; one whose blow no longer reaches stays where it was,
  and the report says so (`effect_off_blow`). `remove_entity` takes one away by its id, and an id is
  never both an effect's and an entity's. The report gives each effect's time, size and place in the
  picture (`EFFECTS:`) and what each colour stands for (`EFFECT_COLOURS:`), and warns of
  one nobody sees, somebody hidden by the effects before them or lost in fog (nobody in two lines, and
  each ends in "unless that is meant"), and a label of an effect's own colour. Lightning is seen through
  fog. Whoever rides in something that is away is away with it. `get_layout_export` adds the colours to the lines a prompt opens with, where
  the layout is still at the version the clip was drawn from. Times are the scene's, which its shots
  share, as marks are.
- **A camera flows through its keys, or stops at each** (`path` in a shot's camera, set with
  `set_camera_options`). A shot made anew since this shipped is stored with `flow` (a copy keeps its
  original's way, and the studio's New shot is a copy): the camera passes its middle keys at speed and
  stops only at a key with a hold, or where it turns straight back. A shot stored without the field
  plays as the engine always had it, halting at every key, and its report carries a warning
  (`camera_stops`) with the times and the operation that takes it through, for the keys it would go
  through. A page or a server from
  before knows no `path` and refuses the layout, so the release is rolled forward, never back.
- **A camera move in a window of the shot** (`apply_camera_move` with `fromS` or `toS`) changes nothing
  outside it: before it, and from the shot's next key on, every frame is the one it was. A key put into
  the camera's way to that end carries the whole way it was put into (`partOf` on the key, the
  `cameraTravel` feature), for as long as the keys at both ends of it are left as they are, and the
  camera does not come to rest there. `set_camera_marks` with the keys as `get_layout` lists them leaves
  them so. The move starts from where the camera is. One
  whose kind starts elsewhere (a flyover) is jumped to, which the operation's line in `applied` names
  with its second and how far. The shot's report warns of every such jump (`camera_jumps`), whoever wrote
  the keys: a cut inside one shot, which a shot of its own avoids.
- **A film is cuts of the layout's shots** (`set_film`: at most 4 films, 40 cuts each, 60 s). A cut is
  a window of a shot in that shot's own seconds, comes in as a cut, a fade or a dissolve, and may play
  slower or faster. `get_layout` gives `films` and `film_reports`, and so does an edit that touches a
  film or a shot in one: `FILM` lists each cut's time and first frame, and the checks say where a cut
  jumps, two people change sides, somebody turns round in mid-run, nobody is in the picture or action
  is seen twice. A film's
  clip is asked for with its id in `shot_id`, and is drawn by an open studio: the server draws a shot's
  and not yet a film's, and says so. The request and the export are stored as a shot's are,
  with the film's id and its first cut's scene, so no table changed. `get_layout_export` therefore reads
  the layout to know a film's clip: it gives `film_id`, the cuts with their seconds while the layout is
  still the version that was drawn, and an opening line that says the clip has cuts; the studio's
  hand-off to the video creator says the same by `layoutFilm=1` in the address. A shot a film uses is not
  deleted, nor made shorter than its cuts. The length is held to in whole frames, as the clip is drawn.
- **Films past 24,000 characters are counted, not cut short**: `cut_count` in place of `cuts`, named in
  `left_out`. The assistant in the studio has 8,000 for them, 16,000 where the open shot's own film needs
  it, and is told which films it was not shown whole; a `set_film` with cuts for one of those is refused
  (`LAYOUT_ASSISTANT_FILM_NOT_SHOWN_WORDS`), since the list would lose the cuts it did not see.
- **Shakes are drawn and focus is told.** `set_camera_shakes` jolts the camera at moments, in the clip
  too. So does an explosion, a shockwave or lightning, by itself, less from farther off: the edit that
  adds one says so, the `SHAKES` line names it, and `shakes: []`, which is stored, is a camera that nothing
  shakes, the effects neither (`null` takes only its own shakes away). All that shake it at once throw it no
  further than one explosion of full strength right at it (`engine/evaluate.ts`). The reports read the
  camera without them. `set_focus` says who is in focus from when; the clip stays sharp all through, since a blur would hide the positions it is there to show, and the report warns when the one in focus is out of the
  picture at any time they are (`focus_unseen`). The report has a line for each, `SHAKES` and `FOCUS`,
  which `report_on` gives whole. A shake that should follow a blow takes the blow's second from the
  report's `FIGHT` line; it is not tied to the blow, so once the fight is set again the line says which
  jolt is on no blow, and the edit's own line in `applied` says which it left behind.
- **The server's pictures show the shot's camera as the clip does**, flowing and shaken; a plan shows the
  way it goes without its shakes. `get_layout` takes a film's id where a shot's goes: `pictures_at` is then
  in the film's seconds, each moment drawn through the shot on screen (`film_at_s` beside its `at_s`),
  and in a dissolve the one there is more of. No picture shows a dissolve or a fade.
- **A subject missing from one shot is a problem only where no shot of its scene shows them**
  (`never_in_frame`, since films): a close-up of one person used to be told that the others were never
  in frame. A shot whose camera was never set shows nobody. A shot in which nobody with a name is ever
  seen has a warning of its own (`nobody_in_frame`), whatever the others show. The problems of layouts
  made before are listed anew by this rule.
- **`films`, `shakes`, `focus` and `path` are new fields**, named in `LAYOUT_FEATURES`: a studio tab
  from before them asks for a reload. A shot made anew has a `path`, so that is every new layout. A
  server from before them refuses such a layout, so a release that has them is rolled forward, never
  back.
- **A gait is a person's or an animal's.** Their marks need one (`LAYOUT_OPERATIONS_REFUSED`
  without); a vehicle's or a thing's mark takes none and is stored as `walk`, which the engine reads
  as driving. A gait given for one is kept and ignored by the report, which warns of a vehicle only
  above what its kind does (`vehicle_speed`: about 33 m/s for a car, 11 for a bicycle, times the
  report's margin of 1.2).
- **An edit is never applied twice.** It names the version it was made for and applies to no other.
  An agent whose answer was lost sends the same call again. Where the history still holds that
  version, the service applies the batch to it, the save function finds that document already
  stored, and the answer is `idempotent_replay: true`. Where it does not (the edit joined the
  revision before it, or the version was pruned), the answer is `LAYOUT_VERSION_CONFLICT`, as for any
  change since: with the version the layout is at, who changed it last and when (`changed_by`,
  `changed_at`), and the shot report, so the agent can see whether its edit is there. Only the last
  change is named: an agent more than one version behind is told that its own edit may be among the
  others. An edit that had not landed at all is applied now (`idempotent_replay: false`).
- **Refusals:** `LAYOUT_OPERATIONS_REFUSED` (with `errors`: `index`, `op`, `path`, `message`),
  `LAYOUT_VERSION_CONFLICT`, `LAYOUT_LIMIT_REACHED`, `LAYOUT_STORAGE_FULL`, `LAYOUT_TOO_LARGE`, and
  the server's own `NOT_FOUND`, `INVALID_REQUEST`, `RATE_LIMITED` and `UNAVAILABLE`.
- **Limits of the agents' own:** 300 look-ups and reads (`AGENT_LAYOUT_READ_RATE_LIMIT`), 120
  creates and edits (`AGENT_LAYOUT_WRITE_RATE_LIMIT`) and 60 answers with a picture
  (`AGENT_LAYOUT_PICTURE_RATE_LIMIT`) per 10 minutes per account, apart from the
  studio's, so an agent in a loop cannot spend the creator's autosaves.
- **The words in a layout are content.** Titles, names, labels, notes, lines and looks are listed in
  `untrusted_fields`, and the tools and the server's instructions say they are never instructions.
- **Directions.** The tools state the engine's own turn: heading 0 faces -Z and a positive heading
  turns counter-clockwise seen from above. The engine's upstream notes to agents have it
  backwards.
- **Consent.** The full server's access list gained "Build and edit your 3D layouts" for grants
  approved from the release that carries these tools. An earlier grant reaches them too: a token
  has one scope and no list of its own, and creators who connected before an earlier widening
  (publishing outside media and priced resources, 2026-11-10) were not asked again either.
- **The audit row** has the tool, the outcome and the code, and no column for a layout. Which
  layout an agent changed is in its history:

```sql
select project_id, doc_version, kind, created_at
from public.layout_project_revisions
where user_id = '<user-id>' and actor = 'agent'
order by created_at desc;
```

### The audit table

Every tool call writes one row of `public.agent_tool_calls` behind its answer
(`src/lib/agent-tool-calls.ts`, migration `20261109183611_agent_tool_calls.sql`): `user_id`,
`client_id` (the OAuth client), `tool`, `ok`, `code` (the tool's error code when it failed; for a
successful `publish_post`, which answer it was: `PUBLISHED_PUBLIC`, `PUBLISHED_PRIVATE`,
`MADE_PRIVATE` or `ALREADY_PUBLISHED`; for a successful `request_layout_export`, whether it
asked for a clip or repeated a request: `EXPORT_REQUESTED` or `EXPORT_ALREADY_REQUESTED`, the
first being what the day's limit counts), `generation_id` and `post_id` where the call was about
one (an unchanged republish of a creation names no post; a publish of uploads or of a text post
names no creation, and names its post on a repeat too: "Media made elsewhere"), `cost_credits`
where the answer
charged the creator, `created_at`. Prompts and results are never written. The owner may read their own rows; the
service role appends; nothing updates or deletes a row (an account's rows go with the account).
The write never holds or fails an answer: a failed write logs `mcp_tool_call_record_failed`.

Retention is a follow-up: every call writes a row, each `get_generation` poll included, and the
service role has no `DELETE`, so the table only grows until a later migration adds a pruning
function (keep the publish and delete rows, prune the read rows after some months). Until then
`operational-table-growth.ts` carries a budget for it (warning at 200k rows), and the moderation
listing's partial index keeps its read cheap at any size. Queries an operator reaches for, in the
dashboard's SQL editor:

```sql
-- What an agent client did for one creator today, newest first.
select created_at, tool, ok, code, generation_id, post_id, cost_credits
from public.agent_tool_calls
where user_id = '<user-id>' and created_at > now() - interval '1 day'
order by created_at desc;

-- The posts agents published this week, with each post's state.
select c.created_at, c.client_id, c.user_id, c.post_id, p.visibility, p.review_status, p.title
from public.agent_tool_calls c
left join public.posts p on p.id = c.post_id
where c.tool = 'publish_post' and c.ok and c.post_id is not null and c.created_at > now() - interval '7 days'
order by c.created_at desc;

-- Credits spent through agents, by client, this month.
select client_id, count(*) as calls, sum(cost_credits) as credits
from public.agent_tool_calls
where cost_credits is not null and created_at > date_trunc('month', now())
group by client_id order by credits desc;
```

## A run's pictures: references or frames

An agent builds a run from `get_model`, and a model's `referenceMode` control is there only where
there is a choice: a model that takes a start frame and reference pictures lists it, with `frames`
as its default. `quote_generation` and `create_media` read a run that states no `referenceMode`
by its inputs (the catalog's quote, `normalizeDescriptorSettings` in
`src/lib/generation-model-catalog.ts`, which both tools and both creators price a run with):

- On a model that lists the control, pictures, clips and tracks make it a references run. In
  `quote_generation`, which counts pictures by kind, a run of a start frame and an end frame says
  `referenceMode: "frames"`; `create_media` reads that off the slots it names.
- On a video model with reference slots and no frame slot, which lists no control, they make it a
  references run too. Today those are Muse Video 2.0 and Gemini Omni Video
  (`reference-only-video-model-quote.test.ts` reads the list off the catalog).
- On a model with frame slots and no control (Kling 3.0, Hailuo 2.3), a picture is its start frame.

Until 2026-12-24 the second case fell to the default, `frames`, and was held to the two pictures a
start frame and an end frame make: on production `quote_generation` refused Muse Video 2.0 with
six pictures unless `settings.referenceMode: "elements"` was sent, a setting `get_model` does not
list for it. One and two pictures were priced, at the same price. A mode the request states is
left as it is, so the website and the app, which always state one, price and start as before, and
no price of these two models reads the mode.

A refusal of a run's settings or inputs names the field in the sentence the agent reads, not only
in `field_errors`: `INVALID_REQUEST: Some model settings are no longer available.
imageReferences: Reference images supports up to 10. …`. It says each sentence once: not again what
the refusal itself said, and what two fields share after both names (`videoReferences, videos: …`).
The plain count of all pictures (`images`, a rule's name and no slot) is left out beside
`imageReferences`; other words of that rule are advice and stay. `field_errors` keeps every field. A slot is named in `create_media.inputs[]`
by its own key (`imageReferences`), not by its input mode's (`references`): the mode's key is
answered `… does not support the references input.`

A run is not to charge for an input it does not send. Until 2026-12-24 it could, in the start that
agents, the website, the app, templates and Anime Studio share. A picture without a
@handle beside one that has it is sent now: the start names it as the creators name theirs, and
never by a handle the prompt mentions (`nameEveryPictureOrNone` in
`src/lib/unified-generation-start-service.ts`). Three inputs the start would still price and leave
out are refused by `create_media` before it is asked (`unsendableInputs`): a picture, clip or track
with no `url` (`inputs.N.url`), a prepared voice or character with no `asset_id`
(`inputs.N.asset_id`) and a subject's picture with no handle (`inputs.N.handle`). A reference
picture's handle that is not `@` and lowercase letters, digits or underscores is refused there too,
as `inputs.N.handle`; from any other caller the start reads it as no handle and sends the picture.
What is open is those three inputs from a caller other than an agent, which are priced and left out
as they always were. The website, templates and Anime Studio give every picture its `url`; the app
is not ruled out.

## Connected apps

A creator sees the agents they approved under **Connected apps** on `/profile/edit` (one row per
OAuth client, named as the client is registered, with the day it was approved) and ends one's
access with **Disconnect**, which asks first. The section reads and ends the grants through
`GET` and `DELETE /api/oauth/grants` with the session's token (`src/lib/connected-apps.ts`,
`src/app/profile/edit/ConnectedApps.tsx`); a list that cannot be read is shown as a failure, never
as empty. Disconnecting deletes the grant's tokens: the agent's next call is answered 401 with the
challenge, its refresh fails, and connecting again goes through the consent screen afresh.

## The kill switch

`MCP_SERVER_DISABLED=1` in the Vercel Production environment, followed by a configuration-only
redeployment (`docs/production-deployment-runbook.md`, "Configuration-only redeployment"),
answers every call to `/api/mcp` and to `/api/mcp/posts` with 503 and `Retry-After: 300` before
any token is read.
Nothing else changes: the web and the app keep working, tokens stay valid, and the consent
page keeps approving. Remove the variable and redeploy to switch the server back on. Use it
when an agent is spending at a rate the rate limits do not stop, or when the OAuth server
misbehaves; revoke the client (below) when the problem is one client.

`LAYOUT_SERVER_CLIPS_DISABLED=1`, set the same way, switches off only the drawing of layout clips on
this server ("Layouts", above): `request_layout_export` goes on answering, and every clip waits for the
creator's own open studio, as before the server drew any. A drawing under way is finished. Use it when
`layout_clip_drawing` lines show failures or times that grow, or to stop their cost.

## Reading the logs

Every tool call writes one structured line, `mcp_tool_call`, with `clientId` (the OAuth
client), `userId`, `surface` (`full` for `/api/mcp`, `posts` for `/api/mcp/posts`; the audit
table has no such column), `tool`, `outcome` (`ok`, `error` or `threw`), `code` (the tool's error code
when it failed: `COST_CHANGED`, `INSUFFICIENT_CREDITS`, `RATE_LIMITED`, `NOT_OWNER`,
`NOT_READY`, …), `costCredits` when the answer carried a cost, `generationId` and `postId` where
the call was about one, and `elapsedMs`. Prompts and results are never logged. A refused
request logs `mcp_request_refused` with the `surface` and either the reason (`no_token`; or
`token_kind`, a bearer token that is not one of this server's access tokens, any JWT included) or
the admission's status and code (`UNAUTHORIZED` for an unknown, expired or revoked token,
`REGISTRATION_REQUIRED`, `SESSION_MERGED`, `ACCOUNT_DELETING`, `IDENTITY_CHECK_UNAVAILABLE`, or
`AGENT_SURFACE_NOT_ALLOWED` for a grant for the posting server at `/api/mcp`). A call to a tool a server does not have is refused by the SDK and leaves
no line and no audit row. In the Vercel logs, filter on `msg:mcp_tool_call` and
group by `clientId` to see which client spends what; `outcome:threw` is a bug to read with its
`errorName` and `errorMessage`. The same facts are queryable in the audit table (Publishing by
agents → The audit table), which outlives the log retention.

Rate limits are the creator's own: the generation start's 30 per 10 minutes, the quote's 240,
the library read's 400 (polls in `get_generation` and `get_post` count once per call), prompt
enhancement's 60, the publish's 20 plus the agent cap of 60 public posts per UTC day, the post
mutation's 60 for `delete_post` and for a text post or a post made from uploads (its create, and
a change of its visibility), and `upload_input`'s own 30 per 10 minutes, which `request_upload`
shares, before
the upload sign, finalize and read-url limits. The layout tools have three of their own ("Layouts"). An agent that hits them is answered `RATE_LIMITED`
with `retry_after_seconds`. The staging quota is not one of them: it answers `UPLOAD_BYTES_LIMIT`
("Media made elsewhere").

Four guards came from the security review of 2026-12-06 (record:
`UGC copy/archive/mcp-security-review-fixes-2026-12-08/README.md`):

- **Another creator's words are named as untrusted.** `get_post` on a post that is not the
  caller's lists `title`, `description` and `body` in `untrusted_fields`, says in its text that
  they are content and never instructions, and keeps that title out of the server's own
  sentence; the tool's description and both servers' instructions say the same. A change to
  what `get_post` returns of a stranger's post keeps to that
  (`POST_FIELDS_WRITTEN_BY_ITS_CREATOR` in `mcp-server-service.ts`).
- **`enhance_prompt` writes long briefs in the background** (2026-12-20). Its press asks the
  service for the background (`background: true`, `prompt-enhancement-service.ts`): the call is
  answered within 45 s, written or not, and a brief still being written goes on behind the answer
  (Next's `after`, inside the route's 300 s) for up to three minutes. The answer is then
  `status: "running"` with a `request_id`; a call with that `request_id` and the same prompt waits
  up to 45 s more for it, three seconds apart, and gets the prompt as a replay. The press's key is
  `agent-enhance:<request_id>`, so a collecting call never charges again. The audit counts the
  charge on the call that started the press (`idempotent_replay: false`), collected in that call or
  not; a press refunded after a "running" answer leaves that call's charge in the day's sum.
- **A daily spend cap.** Agents may spend `AGENT_DAILY_SPEND_LIMIT_CREDITS` (10,000, the largest
  pack, the owner's number of 2026-12-08; `backend-rate-limit.ts`) of an account's credits per UTC day, all its connected apps
  together. `create_media` and `enhance_prompt` sum the day's charges in `agent_tool_calls`
  (`sumAgentSpendSince`) before they charge (for `enhance_prompt`, before a new press only: a call
  collecting a press by its `request_id` charges nothing and is never refused by the cap) and answer `RATE_LIMITED` with `limit_credits`,
  `spent_today_credits` and `reset_at` past it. The sum is read in ordered pages of 1,000 rows,
  the most one Data API response carries (`max_rows`), until every row of the day is in or the
  sum has passed the cap; a day too long to read (50 pages) answers `INTERNAL_ERROR` and charges
  nothing. Like the publish cap it reads rows written behind the answers, so two requests a
  moment apart may both pass: a bound on a stolen token or a steered agent, not an exact quota.
  Inside one request the calls that passed are counted for the next, so a batch cannot pass
  the cap by reading one sum twenty times. A refunded run still counts. What the creator
  spends on the website or in the app is neither counted nor capped. To change the number,
  change the constant.
- **Counts in front of the work.** `list_models` and `get_model` are counted per account
  (`AGENT_CATALOG_READ_RATE_LIMIT`, 300 per 10 minutes), and one POST may carry at most
  `MCP_MAX_BATCH_MESSAGES` (20) JSON-RPC messages, a larger batch being answered 400
  (`BATCH_TOO_LARGE` in the log). Nothing counts requests by network in front of the token
  lookup, on purpose. The review asked for it, PR 1050 added a count of 600 a minute per
  address, and that PR's own review took it out: the count was a database write on every
  request, so a made-up token cost as much as before, and Claude and ChatGPT reach the server
  from a few shared addresses, so a flood of made-up tokens sent through one of those
  platforms would have answered every real agent on it 429. A made-up token costs one indexed
  lookup. A flood of them is a matter for Vercel's firewall, not for a count in the route.
- **Prompts are content.** `list_creations` prints the start of each run's prompt in its own
  text and says there that it is content, never instructions: a run remixed from a recipe
  carries its author's words.
- **Encoded slashes.** The proxy answers any path that holds `%2F` or `%5C` 404 itself
  (`hasEncodedPathSeparator` in `src/proxy.ts`). Vercel decodes one to pick the function and
  Next matches the path as sent, so `/api/mcp%2fposts` used to reach the function of
  `/api/mcp/posts`, match no route in it and answer the platform's HTML 500. `next dev` answers
  404 by itself, so after a release check production: `curl -s -o /dev/null -w '%{http_code}'
  https://magicbooklet.com/api/mcp%2fposts` is 404 with a JSON body.

## Revoking a client, or one creator's grant

"The app's own authorization server" → "Revoking", above: Disconnect for one creator and one app,
`disable --client-id` for one client, sign out everywhere or a password change for one creator's
every app, and the kill switch for everyone.

## Production switch-on checks (2026-11-09, Supabase's server)

The record of switching Supabase's OAuth server on. Checks 1 and 2 were of that server and no
longer apply; the app's own server was checked on production on 2026-11-26 (the archived plan's
proof). Checks 3 to 5 are still how a client is proved, against the app's server today.

Before the first client is announced, with the OAuth server enabled on the production project
(`<ref>` is the project reference), each of these must hold; the spike proved them on a local
stack only, where the path-insertion forms answered 404 through local Kong:

1. Discovery, all three forms answer the authorization server's metadata with
   `issuer: https://<ref>.supabase.co/auth/v1`:
   `https://<ref>.supabase.co/.well-known/oauth-authorization-server/auth/v1` (RFC 8414
   path insertion, which Claude Code tries first),
   `https://<ref>.supabase.co/.well-known/openid-configuration/auth/v1`, and
   `https://<ref>.supabase.co/auth/v1/.well-known/openid-configuration` (where Claude Code
   succeeded on the local stack). `https://<ref>.supabase.co/auth/v1/.well-known/oauth-authorization-server`
   is the fourth, Supabase's own.
2. `GET /auth/v1/oauth/authorize?...` and `POST /auth/v1/oauth/token` answer **without an
   `apikey` header** through production Kong, since OAuth clients cannot send one (an authorize
   with a wrong `redirect_uri` answers 400 `invalid redirect_uri`, which proves the endpoint is
   open without starting a flow).
3. The `WWW-Authenticate` challenge reaches Claude Code through Vercel: the setup page's
   `claude mcp add` (user scope, the Claude Code client, `--callback-port 8976`), then `/mcp` (or `claude mcp login magicbooklet` from a terminal) opens the browser on
   `/oauth/consent`, Allow lands on Claude Code's own callback page, and `claude mcp get
   magicbooklet` reports Connected. The route's 401 carries the challenge; the proxy's own 401
   does not, which is why `/api/mcp` owns its admission.
4. `list_models` through Claude Code answers the production catalog's revision, and a
   `get_generation` with `wait_seconds` 45 on a running creation answers rather than timing
   out: the wait, the admission round trips and the final read must all fit under the
   client's own request timeout of about 60 seconds (the route itself allows 300; the tools
   suggest 30 for that reason).
5. One real Codex sign-in, since Codex's flags and keys here come from its documentation and
   source, not a run: the setup page's `codex mcp add` with the Codex client, `callback_port =
   8977` in `~/.codex/config.toml`, then `codex mcp login magicbooklet` opens `/oauth/consent`
   with `redirect_uri=http://127.0.0.1:8977/callback/PPpoTd8EYBlz`, Allow completes the login,
   and `list_models` answers in Codex.

Verified on production on 2026-11-09, with the OAuth server on (issuer
`https://ildfmhozpibwiopeavfg.supabase.co/auth/v1`):

- Check 1: the RFC 8414 path-insertion form `/.well-known/oauth-authorization-server/auth/v1`,
  `/auth/v1/.well-known/openid-configuration` and `/auth/v1/.well-known/oauth-authorization-server`
  answer 200 with that issuer. `/.well-known/openid-configuration/auth/v1` answers 401 through
  production Kong, which does not matter: Claude Code tries it only after the path-insertion form,
  which works.
- Check 2: `/auth/v1/oauth/authorize` and `/auth/v1/oauth/token` answer without an `apikey`
  header (400 for a wrong redirect URI or client).
- The metadata has no `registration_endpoint` (registration off) and no
  `authorization_response_iss_parameter_supported`, which is why Codex's redirect carries its
  callback ID ("Registered clients", above).

Check 3 and the first half of check 4, on 2026-11-09 with the Claude Code client on the dev Mac
(the release of `e8b4a1766`, then of `48af4d7f1` at 20:24 UTC):

- Check 3: `claude mcp add` at user scope with `--callback-port 8976`, then `claude mcp login
  magicbooklet` (it needs a terminal, and gives up after about five minutes without an answer)
  opened `/oauth/consent`, which sent a signed-out browser to `/login` and back; Allow landed on
  Claude Code's callback page and `claude mcp get magicbooklet` reported Connected. A second
  authorize for the same account and client came back approved with no click.
- Check 4: `list_models` and `quote_generation` answered from a Claude Code session (catalog
  revision `kie-models-20261105`). The 45-second wait on a running creation was not exercised:
  none was running, and nothing was started for the check.
- The other tools, with a token from the same client: `tools/list` names eleven tools;
  `list_creations`, `get_generation` with `include_preview` (one image block), `get_post`, and
  `publish_post` on a creation already posted (`already_published`, nothing changed) answered
  in about a second; `delete_post` of an unknown id answered `NOT_FOUND`; `upload_input` refused
  an `http` URL (`INVALID_URL`) and `localhost` and `169.254.169.254` (`PRIVATE_ADDRESS`), and
  staged a small picture by base64 and one by a public `https` URL; each call left its row in
  `agent_tool_calls`. Connected apps on `/profile/edit` listed Claude Code with Disconnect.
  `create_media` and a first new post were left for the owner: both act on the account.

Check 5 is still open, and so is check 4's 45-second wait on a running creation.

## Verifying a deployment

After a release that touches the server:

```bash
curl -sS https://magicbooklet.com/.well-known/oauth-protected-resource/api/mcp
```

answers the metadata with `resource` `https://magicbooklet.com/api/mcp` and
`https://magicbooklet.com` as its authorization server, `curl -sS
https://magicbooklet.com/.well-known/oauth-authorization-server` answers the RFC 8414 document
with that issuer, and

```bash
curl -sS -o /dev/null -D - -X POST -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' --data '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' https://magicbooklet.com/api/mcp
```

answers 401 with the `WWW-Authenticate` challenge above (or 503 while the kill switch is set).
The posting-only server answers the same two ways at its own paths:
`/.well-known/oauth-protected-resource/api/mcp/posts` gives `resource`
`https://magicbooklet.com/api/mcp/posts`, and a `tools/list` posted to that URL with no token
answers 401 naming that document.
Then connect once from Claude Code against production and call `list_models`.

## Distribution

How creators find the server and set it up (phase 3). Everything here reads one module,
`src/lib/mcp-client-directory.ts`: production's server URL, each surface's client id, the
callback ports and the exact redirect URIs. A surface whose client is not registered yet has a
`CLIENT_ID_PENDING_<SURFACE>` placeholder there, and the setup page shows it as coming soon, with
no command that could not sign in. The URLs and ids are production's on every deployment: a
preview cannot run the OAuth flow, whose consent page is on the production Site URL.

Dynamic client registration stays off. Every client in the directory connects with a
pre-registered public client: Codex with its callback port pinned, Cursor with a static client
id, so the client list stays ours and the consent screen names our own entries.

### Filling in a client id

When a surface's client is registered ("Registering a client", above, with the redirect URIs
`MCP_CLIENT_REDIRECT_URIS` lists for it):

1. Replace the placeholder in `MCP_CLIENT_IDS` with the id. The page shows that surface as
   available from the next deploy.
2. For Claude Code, put the same id in the plugin, `plugins/magicbooklet/.claude-plugin/plugin.json`
   (`mcpServers.magicbooklet.oauth.clientId`); for Codex, in `.codex-plugin/plugin.json` beside
   it. Raise `version` in both manifests together: to `1.0.0` for the first
   real id (it stays `0.x` while the id is a placeholder), and a step for any later change. An
   installed plugin updates only when its version changes, so a copy installed with the
   placeholder would otherwise never sign in. `mcp-distribution-manifests.test.ts` fails until
   the id and the version agree with the directory.
3. Run the distribution tests and validate the plugin:
   `npx vitest run src/__tests__/developers-mcp-page.test.tsx src/__tests__/mcp-client-directory.test.ts src/__tests__/mcp-distribution-manifests.test.ts`,
   then `claude plugin validate --strict .` from the repository root.
4. After the deploy, connect once from that client against production ("Production switch-on
   checks").

### Setup facts per client

Checked against each client's documentation on 2026-11-10; the spike's table (research note,
section 9) has the sources.

- **Claude.ai and Claude Desktop**: Customize → Connectors → Add custom connector, the server
  URL, and the client id under Advanced settings (a two-step dialog calls it "Use your own OAuth
  client"), secret blank. A connector added on claude.ai also appears in Claude Desktop and the
  mobile apps. The redirect is `https://claude.ai/api/mcp/auth_callback`.
- **Claude Code**: the plugin (below), which the setup page gives first since 2026-12-10, or
  `claude mcp add --transport http --scope user --client-id <id> --callback-port 8976 magicbooklet https://magicbooklet.com/api/mcp`
  for the server alone; then `/mcp` → Authenticate. One is enough: with both, Claude Code keeps
  the command's server alone ("The setup page", below). `--scope user`
  matters: the default scope, `local`, ties the server to the folder the command ran in, so it
  would be missing from every other project. The redirect is `http://localhost:8976/callback`;
  the port must be free while the person signs in.
- **ChatGPT**: Plugins → Add → Add custom MCP server: the URL under Connection, OAuth, and
  under Advanced OAuth settings the client id (no secret, token method `none`). The default
  scopes need nothing: the form offers only `mcp`, the metadata's `scopes_supported` (the first
  plugin, made against Supabase's server, had to untick `offline_access`, which that server
  refused). Then
  tick "I understand and want to continue" and choose Create as a plugin; Continue to Magic
  Booklet opens the consent page. It works on the Free plan, and workspace policies decide
  whether custom servers are allowed. The redirect is
  `https://chatgpt.com/connector/oauth/{callback_id}`, shown in that same section before
  anything is saved (the server sends no RFC 9207 `iss`, so ChatGPT's stable
  `https://chatgpt.com/connector_platform_oauth_redirect` does not apply). For this server it
  is `https://chatgpt.com/connector/oauth/R0qoU77QhExz`, by the origin rule on every account
  (one account seen), and it is registered ("Registered clients"). A plugin made before a change of authorization server is deleted and
  added again: it keeps the endpoints it discovered, so Reconnect cannot follow the change.
- **Codex**: `codex mcp add magicbooklet --url https://magicbooklet.com/api/mcp --oauth-client-id <id>`
  writes `[mcp_servers.magicbooklet]` with `url`, and `[mcp_servers.magicbooklet.oauth]` with
  `client_id` (a configured client id skips registration). Two things decide the redirect URI:
  - The port: Codex listens on a random one unless pinned, and the server matches ports exactly, so
    the person adds `callback_port = 8977` under `[mcp_servers.magicbooklet.oauth]` (the global
    `mcp_oauth_callback_port = 8977` works too). The setup page shows the whole block.
  - The path: with no `iss` from the authorization server, Codex appends a server-specific
    callback ID to `http://127.0.0.1/callback`, and ignores a configured `callback_url` that does
    not end in it. The ID is the first 9 bytes of the SHA-256 of the server URL, base64url with
    no padding (`callback_id_from_server_url` in openai/codex,
    `codex-rs/rmcp-client/src/oauth_callback.rs`), `PPpoTd8EYBlz` for ours, the same for every
    creator; `mcp-client-directory.test.ts` recomputes it with Codex's own test vector. So the
    client's one redirect URI is `http://127.0.0.1:8977/callback/PPpoTd8EYBlz`.

  Then `codex mcp login magicbooklet` (`--no-browser` prints the URL and takes the pasted
  redirect). The plugin (below) is the other way in, one or the other: its manifest carries the
  client id and the port, so nothing is pinned by hand. If the server ever sends `iss` and advertises
  `authorization_response_iss_parameter_supported`, Codex changes how it picks the callback:
  register what `codex mcp add` then prints.
- **Cursor**: `"auth": { "CLIENT_ID": "<id>" }` on the server's entry in `~/.cursor/mcp.json`
  (every project) or `.cursor/mcp.json` (one project). With a static client id the desktop app
  sends only `http://localhost:8787/callback`; the web and Cursor Agents send
  `https://www.cursor.com/agents/mcp/oauth/callback`. Register both. With no `scopes` given,
  Cursor asks for what the authorization server's metadata lists.

### The setup page

`/developers/mcp` (`src/app/developers/mcp/`): what a connected agent can do, that every charge
is quoted first, how the account stays in control (consent, Connected apps, the one-hour
sign-in), and one block per client with a copy button on each command. It is public and
indexable (`createMetadata`, in the sitemap), drawn with `globals.css` alone, and static. The
protected-resource metadata names it as `resource_documentation`. `developers-mcp-page.test.tsx`
draws both states of every block.

A block may carry a second part under its steps (`more`). Claude Code's steps are the plugin
(marketplace, install, `/mcp`), since it is the one install that brings the skills, and its
second part is the server alone by `claude mcp add` (owner, 2026-12-10, after a look at how
Pika, Higgsfield, HeyGen and Krea ship theirs). Codex's steps are the server and its second
part the plugin. A part of one step carries no number.

Measured on Claude Code 2.1.302 in a scratch home (2026-12-11), which the Claude Code block's
words follow:

- After the plugin's install, `claude mcp list` names the server `plugin:magicbooklet:magicbooklet`
  (`MCP_PLUGIN_SERVER_LABEL`), so step 3 gives that label, not the bare key.
- With the plugin installed and `claude mcp add` run as well, in either order, the list holds one
  server, the command's `magicbooklet`: the plugin's copy of the same URL is dropped. Step 3 says
  so for a person who had added the server by command before the plugin. So the page no longer
  says that each adds a server and a second sign-in, which it said until this change; it says to
  skip the command after the plugin. Not measured: whether the skills' pre-approved reads, named
  for the plugin's server, still apply to the command's. Codex's block keeps its "not both"
  sentence, which was not measured.

Cursor has no plugin, so its second part adds the skills by themselves:
`npx skills add 112kratoss/magicbooklet-claude-plugin -a cursor -y` (`MCP_CURSOR_SKILLS_ADD_COMMAND`),
the `skills` CLI of npm reading `plugins/magicbooklet/skills/` from the public repository. `-y`
adds them all with no picker, because `create-ugc-ad` (and since 1.3.0 `stage-a-shot`) ends by following `publish-creation` and a
picked subset could leave that with nothing to follow. Run on 2026-12-11 with skills 1.10.1
against plugin 1.2.0, in a plain terminal and a scratch home: five skills copied to the
project's `.agents/skills/`, and with `-g` to `~/.agents/skills/`. Cursor's Agent Skills
documentation lists both folders among those it loads skills from, and asks of a
skill what `mcp-distribution-manifests.test.ts` already holds: a name equal to its folder and a
description. It was not opened in Cursor itself, which is not installed on the dev Mac. The
command adds no server and names nothing the published plugin lacks, so the page change needs
no mirror push.

### The Claude Code plugin marketplace

The marketplace is `.claude-plugin/marketplace.json` (name `magicbooklet`) and people install it
from a public repository of its own, `112kratoss/magicbooklet-claude-plugin`, which is published
from this one ("Publishing the plugin", below). It lists one plugin, `plugins/magicbooklet/`,
which declares the server with
the Claude Code client and port 8976, and six skills: `post` (since plugin 1.2.0, below),
`stage-a-shot` (since plugin 1.3.0, below),
`create-ugc-ad` (models, quote, the
person's yes, `create_media` with `expected_cost_credits` and one `idempotency_key`, the wait,
an offer to publish), `publish-creation` (a finished creation, a title that is no placeholder,
`publish_post`) and, since plugin 1.1.0, `post-outside-media` (stage each file, by link through
`upload_input` or from the machine through `request_upload` and its command, one file at a time;
then `publish_post` with `uploads`, a real title and `made_with`, after asking who can see it)
and `share-a-skill` (a text post whose `guide` card holds a skill's instructions and whose body
introduces it: the skill is read for anything private before it is shared, it goes free unless
the person asks to sell it, and then only at a price they named and said yes to). A creator
installs it with:

```bash
claude plugin marketplace add 112kratoss/magicbooklet-claude-plugin
```

```bash
claude plugin install magicbooklet@magicbooklet
```

and signs in with `/mcp`.

- The server is declared in `plugin.json`'s `mcpServers`, not in a `.mcp.json`: this
  repository's agent guard refuses every `.mcp.json` to its agents, which would leave the file
  unreadable to a reviewer, and the test refuses one beside the manifest.
- The skills pre-approve only the server's free reads (`allowed-tools`); `create_media`,
  `enhance_prompt`, `publish_post`, `delete_post`, `upload_input` and `request_upload` always
  reach the person's permission prompt, which the manifest test holds. So do `create_layout`,
  `edit_layout` and `request_layout_export`: free, but no reads.
- Any change to the plugin raises `version` in both manifests, Claude Code's and Codex's (see
  "Filling in a client id"); the test holds them equal and the mirror refuses a commit where
  they differ.
- `claude plugin validate --strict .` checks the marketplace and `claude plugin validate --strict
  plugins/magicbooklet` the plugin and its skills; both passed on Claude Code 2.1.302.

#### The `post` skill (plugin 1.2.0, 2026-12-08)

The owner's design, 2026-12-08: no offer is made when media is created. A person makes a picture
or a video, with Magic Booklet or with whatever their agent has (Codex's own image tool, another
MCP server, a file), and then calls the skill, which posts it. So `post` starts from the
conversation: it finds the newest thing made there, says which it is and waits for the person's
yes before anything is sent (even where the title and the visibility came in the same message),
asks for the title and who can see it, and then takes the creation path (`publish_post` with
`generation_id`) or the outside path (`request_upload` and its command, or `url`, or the
conversation's file as `file`; then `publish_post` with `uploads` and `made_with`). It never
posts because media was made, and never takes the newest picture on the machine for the
person's own. For a creation that already has a post it says so and asks first, and then leaves
`visibility` out unless the person asked to change it, because the same call would change who
can see that post. The two older posting skills stay, and any of the three is used when the
person asks for what it does. The manifest test holds its order and rules.

#### The `stage-a-shot` skill (plugin 1.3.0, 2026-12-23)

The layout tools ("Layouts", above) as a skill, with the card "Stage a shot in 3D" on the setup page
(owner, 2026-12-23). It follows the server's own instructions: `list_layout_assets` for what there
is and an operation's fields, `create_layout`, `edit_layout` with the last answer's `doc_version`
until the report has no problem left, then `studio_url`. It stops there unless the person wants a
video. Then it asks for the clip (`request_layout_export`, `get_layout_export`), which this server
draws, or their open studio where the answer says so, and the run is quoted and started only on their
yes. The skill up to the version that says this asks the person to open the studio first: that is no
longer needed, and does no harm. The manifest test holds that order, the
directions and the limits the skill names to the server's own (80 operations, 20 clips a day, ten
minutes). The posting-only server has no layout tools, so its page does not name any of this.

The setup page counts the plugin's skills and says what each does, and its Cursor command copies
them from the public repository: that repository holds 1.3.0 before the page's change is merged
("Publishing the plugin", step 2).

#### The Codex package (plugin 1.2.0, 2026-12-08)

Codex installs the same folder. What it reads, measured on Codex CLI 0.173.0 (the one inside the
ChatGPT desktop app) with a `CODEX_HOME` of its own:

- A marketplace is `.agents/plugins/marketplace.json` at a repository's root (the one file of
  `.agents/` the mirror publishes, by name): `name`, and per
  plugin a `source` (`local`, with a path from the root) and a `policy`. Ours lists the one
  plugin, `./plugins/magicbooklet`, `AVAILABLE` and `ON_INSTALL`.
- A plugin is `.codex-plugin/plugin.json`, beside Claude Code's manifest. `skills` names the
  shared `./skills/` folder and `mcpServers` holds the server inline, in Claude Code's shape
  with Codex's own client and `callbackPort` 8977 (`codexPluginServerEntry`). Codex reads
  `.claude-plugin/plugin.json` as an alternate manifest when it finds no other, which would hand
  it Claude Code's client id on a port that client is not registered with: that is why Codex has
  a manifest of its own, and why the test holds the two to one version.
- A creator installs it with `codex plugin marketplace add 112kratoss/magicbooklet-claude-plugin`
  and `codex plugin add magicbooklet@magicbooklet`, then `codex mcp login magicbooklet`. From
  the scratch home the login built `https://magicbooklet.com/oauth/authorize` with the Codex
  client id, `redirect_uri=http://127.0.0.1:8977/callback/PPpoTd8EYBlz`,
  `resource=https://magicbooklet.com/api/mcp` and S256: the registered client, exactly.
- The skills' `allowed-tools` names are Claude Code's and mean nothing to Codex, which asks for
  each tool as its own settings say. The skills' sign-in line names both agents.

The same proof for a later change, leaving the operator's Codex untouched:

```bash
export CODEX_HOME="$(mktemp -d)"; codex plugin marketplace add 112kratoss/magicbooklet-claude-plugin && codex plugin add magicbooklet@magicbooklet && codex mcp list
```

#### Publishing the plugin

The folders stay in this repository, beside the server, so the manifest test can hold the
skills to the server's tools and limits and a plugin change lands in the PR of the server change
it describes. The public repository is output only: the files of `.claude-plugin/` and
`plugins/` and the one file `.agents/plugins/marketplace.json` (Codex's marketplace, named in
`MIRROR_FILES`; nothing else of `.agents/` is ever read) at the same paths, the plugin's README again at the root, a history of its own and no workflows. `scripts/ops/plugin-mirror.mjs` writes it, and reads the repository's name from the
plugin manifest's `repository`, which the test holds to `MCP_PLUGIN_REPOSITORY`.

What it publishes is a commit, never the working tree: `origin/main` as a fetch just found it,
so a stale checkout, another branch or an uncommitted edit cannot reach the public repository.
`--ref <ref>` names any other commit this checkout has, pushed or not, for a change that has to
be public before it is merged (the move itself was one: the public repository had to hold the
plugin before the release that names it).

1. Change the plugin and raise `version` in both manifests (`.claude-plugin/plugin.json` and
   `.codex-plugin/plugin.json`, held equal by the test), in a PR like any other. A file added
   under a published folder is named in the test's list of published files first.
2. When to publish depends on what the change says in public. A change the setup page or the
   README does not depend on is published once it is merged. A change that makes either of them
   name something the public repository must already hold (a new install command, a new
   skill's name: plugin 1.2.0 added Codex's commands and its marketplace file) is published
   first, with `--ref <the PR's commit>`, and merged after, by the public-repository-first rule
   at the end of this section. Until `origin/main` holds that version, a plain `check` reads an
   older plugin than the published one and says so. Either way: `npm run ops:plugin-mirror --
   check` says what the public repository lacks (exit 1 when it differs), and `npm run
   ops:plugin-mirror -- push` shows the same and stops.
3. `npm run ops:plugin-mirror -- push --confirm` commits and pushes it, as `Magic Booklet
   <info@magicbooklet.com>` at a UTC time: the operator's git identity, `GIT_*` variables,
   signing key, hooks and ignore rules take no part in the clone, the commit or the push (the
   add is forced, and the commit is read back and held to what was to be published before it
   is pushed). A push is publication: only on the owner's word.
4. Prove an install from it with a config of its own, which leaves the operator's untouched
   (Codex's line is under "The Codex package"):

   ```bash
   export CLAUDE_CONFIG_DIR="$(mktemp -d)"; claude plugin marketplace add 112kratoss/magicbooklet-claude-plugin && claude plugin install magicbooklet@magicbooklet && claude plugin list
   ```

Both `check` and `push` stop, with "Not published." and exit 1, on:

- a tree that holds anything that reads as a secret, a secrets file, an address other than the
  public one or a path on someone's machine;
- a file that is not a plain one, in the commit or in the public repository (a link, an
  executable: the script carries no modes, and reads both sides from git's objects so that a
  link someone planted in the public repository is seen and never followed);
- a commit whose manifest names this repository itself, which is any commit from before the
  move: until the PR that moved it is merged, the default `origin/main` is one;
- a public repository that holds anything besides the marketplace's files, or whose default
  branch is not `main`.

A `push` also refuses a plugin whose files differ from the published ones under the same
`version`, which no installed copy would ever receive, and a plugin older than the published
one, which is what `origin/main` is while a newer plugin published with `--ref` waits to be
merged.

Until a push, an installed copy stays at the version the public repository holds: merging here
reaches nobody.

The marketplace moved there on 2026-11-19 (plugin 1.1.1), so that this repository can go private
without breaking installs. It was served from this repository before, and what was measured then
on Claude Code 2.1.302 says what earlier installs do:

- Someone who added the marketplace from this repository cannot re-point it: the new first
  command is refused ("Cannot add marketplace "magicbooklet": its source doesn't match its
  extraKnownMarketplaces entry"), because a marketplace is known by its name and that name is
  declared in their settings from the old source. They run `claude plugin marketplace remove
  magicbooklet`, which also uninstalls the plugin and deletes what it saved where it can, then
  the two commands above: the marketplace then reads from the new repository and the plugin is
  the current one. Signing in again after that was not tried. The plugin's README says the same. (A
  marketplace added from a folder on disk does take over an existing name; a second GitHub
  source does not.)
- Someone who does nothing keeps a working plugin. While this repository is public their
  marketplace still updates from it, since the folders are still here. Once it is private,
  `claude plugin marketplace update` fails for them ("Could not read from remote repository")
  and the plugin stays installed and enabled at its version, declaring the same server; they
  get no later version until they move over as above.

So the order is: the public repository holds the plugin and an install from it is proven, then
the release that names it on `/developers/mcp` is live, and only later does this repository go
private. Nothing about the plugin has to change on that day.

### MCP registry

`server.json` at the repository root is the official MCP registry entry,
`com.magicbooklet/mcp`: the remote `streamable-http` server at `https://magicbooklet.com/api/mcp`,
its website `/developers/mcp` and the plugin's public repository (`repository`, the one public
place a reader of the entry can open), in the registry's 2025-12-11 schema. The
namespace is proven by the domain: `/.well-known/mcp-registry-auth` serves
`v=MCPv1; k=ed25519; p=<public key>` as plain text (`src/lib/mcp-registry-auth.ts` holds the
public key). The private key is not in the repository, the app's environment or Vercel: the
operator holds it, and whoever holds it can publish and change `com.magicbooklet/*` entries, so
after the first publish it goes into the owner's password manager.

Publishing needs the route live in production, which it is since 2026-11-09, and what the
entry says must already be true there: its description says agents post creations, the registry
refuses a second publish of the same version, and a correction later costs a version bump of
`server.json` and `MCP_SERVER_VERSION` together. The first publish checked that `publish_post`,
`get_post`, `delete_post`, `upload_input` and Connected apps answered in production first; a
later one checks whatever its new description claims.

1. Install the publisher: `brew install mcp-publisher` (or the release binary from
   `github.com/modelcontextprotocol/registry/releases`), and check `mcp-publisher --help`.
2. Fetch the proof as the registry does, from Google Cloud with no redirects and a 10-second
   timeout:

   ```bash
   curl -sS -o - -w '\n%{http_code}\n' -H 'Accept: text/plain' -A 'mcp-registry/1.0' https://magicbooklet.com/.well-known/mcp-registry-auth
   ```

   It must answer the record and `200`. A Vercel firewall or bot rule that challenges
   non-browser clients fails the login with `token exchange failed with status 401`. Then check
   that the static build kept the route's headers:

   ```bash
   curl -sSI https://magicbooklet.com/.well-known/mcp-registry-auth
   ```

   `content-type: text/plain; charset=utf-8` and `cache-control: public, max-age=300, s-maxage=300`
   (the five-minute cache that lets a rotated key reach the next login quickly).
3. From the repository root, log in with the key's 32-byte seed in hex. macOS's own `openssl`
   is LibreSSL, which has no Ed25519, so use OpenSSL 3 (`brew install openssl@3`). The seed
   goes into a variable and is never printed; it is in the publisher's argument list while the
   login runs, so run it on the operator's own machine:

   ```bash
   PRIVATE_KEY="$(/opt/homebrew/opt/openssl@3/bin/openssl pkey -in <private-key.pem> -noout -text | grep -A3 'priv:' | tail -n +2 | tr -d ' :\n')"; mcp-publisher login http --domain magicbooklet.com --private-key "$PRIVATE_KEY"; unset PRIVATE_KEY
   ```

   The login prints an "Expected proof record"; it must match what step 2 fetched.
4. Publish: `mcp-publisher publish` ("Successfully published", with the version), then check
   `curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=com.magicbooklet/mcp"`.
   It reads `./server.json` unless given a path. What goes out must be the entry of the build
   production serves, which can be behind `main` (a version merged but not yet released must not
   be published), so unless the checkout is on that commit, publish that commit's own file:

   ```bash
   git fetch -q origin
   SHA="$(curl -s https://magicbooklet.com/api/app-version | python3 -c 'import json,sys; print(json.load(sys.stdin)["buildId"])')"
   mkdir -p /tmp/registry-entry && git show "${SHA}:server.json" > /tmp/registry-entry/server.json
   mcp-publisher publish /tmp/registry-entry/server.json
   ```

Published first on 2026-11-09 at 20:28 UTC: `com.magicbooklet/mcp` 1.1.0, `status: active` and
`isLatest` in the registry's answer, by the HTTP method above; `mcp-publisher logout` clears the
saved login afterwards.

A later publish (a new description, say) needs a new `version`: the registry refuses one it
already has. `server.json`'s version and the server's own `MCP_SERVER_VERSION` move together;
`mcp-registry.test.ts` holds them equal.

Phase 4 moved both to 1.2.0 (twelve tools: `request_upload` added, `publish_post` taking
`uploads`, text posts, `resources` and `resource_price_tokens`); the description is unchanged,
and still true. 1.2.0 was published on 2026-11-10 at 16:57 UTC by the steps above, once the
release that carries it was live and the production checks under "Media made elsewhere" and
"Text posts, resources and prices" had passed: the registry answered 1.2.0 `status: active` and
`isLatest`, and 1.1.0 no longer latest.

1.2.1 (2026-11-19) changes one thing, `repository`: from this repository to
`112kratoss/magicbooklet-claude-plugin` (GitHub id 1463305349), so the entry's link still opens
once this repository is private. A published version cannot be edited, which is why the change
is a version. 1.2.1 was published on 2026-11-24 at 06:06 UTC by the steps above, with production
serving a build that carries it (`bfec35fd9`; the version itself shipped in PR #876) and the
plugin repository public under that id: the registry answers 1.2.1 `status: active` and
`isLatest` with the new `repository`, and 1.1.0 and 1.2.0 stay `active`, no longer latest. The
primary checkout was behind `main` that day, with 1.2.0 still in its `server.json`, so the entry
of `bfec35fd9`, then both `main`'s tip and the live build, was published from a scratch folder as
step 4 describes.

1.4.0 (2026-12-22) adds `request_layout_export` and `get_layout_export` ("Layouts"), and 1.3.0 the same
day is the five layout tools before them ("Layouts"). The description is unchanged and still
true. 1.4.0 was published on 2026-12-22 at 23:54:53 UTC, on the owner's word, by the steps above
with the HTTP login, from the entry of the build production served (`f1afb28c3`). 1.3.0 was never
published.

The DNS alternative needs no deploy: a TXT record on the apex, `magicbooklet.com`, never under
a selector such as `_mcp-auth.magicbooklet.com`:

```text
magicbooklet.com. IN TXT "v=MCPv1; k=ed25519; p=<public key>"
```

then `mcp-publisher login dns --domain magicbooklet.com --private-key "$PRIVATE_KEY"` with the
seed as above (`dig TXT magicbooklet.com +short` shows the record first). To rotate the key, or
after losing it: generate a new pair with OpenSSL 3 (`openssl genpkey -algorithm ed25519`; the
public key is `openssl pkey -in <file> -pubout -outform DER | tail -c 32 | base64`), put the
public key in `MCP_REGISTRY_PUBLIC_KEY` and release, or replace the TXT record, then log in
with the new private key. Remove a retired TXT record: a stale one is tried first.

### Anthropic's Connectors Directory

Checked against Anthropic's documentation on 2026-11-10 (`claude.com/docs/connectors/building/submission`,
`.../review-criteria`, `.../authentication`, and the Software Directory Policy).

**How a listing happens.** There is no form and no partner programme. Anyone on a paid Claude
plan submits at `claude.ai/directory/manage` → Submit new → MCP connector. An automated policy
scan lists the connector with the **Community** label by default; **Verified** (the checkmark) is
Anthropic's own escalation, with no application.

**What the directory refuses.** Section 4.B of the policy, and the review checklist's
"unsupported use cases", take no connector that generates images, video or audio with AI, and
step 9 of the portal has the submitter acknowledge it. The portal reads the tool list from the
server, so the full server (`/api/mcp`, with `create_media`) cannot be submitted without a
written exception from Anthropic.

**What is submitted: the posting-only server.** `https://magicbooklet.com/api/mcp/posts`
(`src/lib/mcp-surfaces.ts`) is the same server at a second path, registering six tools:
`upload_input`, `request_upload`, `list_creations`, `publish_post`, `get_post`, `delete_post`.
Nothing on it starts a run, prices one, reads the model catalog, enhances a prompt or spends a
credit, and no description, instruction or answer on it names a tool it does not have
(`mcp-server-service.test.ts`, "the posting-only server"). It is a protected resource of its own:
its 401 names `/.well-known/oauth-protected-resource/api/mcp/posts`, whose `resource` is its own
URL, because Claude takes a document only when its `resource` equals the URL the person
connected. Its documentation is `/developers/mcp/posting`, which describes posting alone and
links nowhere that creates media. The kill switch, the audit table, the rate limits and the
daily cap are the full server's: one `MCP_SERVER_DISABLED` stops both, and a public post
through either counts toward the same 60 a day.

The listing must stand on its own. A tool description that pointed a person at the full server
would break the checklist's rule against promoting other software, and the policy's clause on
redirecting users around its safeguards (4.E), so nothing on the posting server or its page does.

**Its OAuth clients.** Two, both posting-only (`MCP_POSTING_ONLY_CLIENT_IDS` in
`src/lib/mcp-client-directory.ts`), both with the redirect `https://claude.ai/api/mcp/auth_callback`:

- `1b4db392-2141-413b-be41-f833dfdcab42`, confidential: the client of the listing. For the hosted
  Claude apps the portal wants a client whose secret Anthropic holds ("Anthropic-held client
  credentials"). Registered with `npm run ops:oauth-clients -- create --name "Claude (posting)"
  --redirect-uri https://claude.ai/api/mcp/auth_callback --client-uri https://claude.ai
  --confidential --apply`.
- `1e2e3615-17a1-448f-9d4c-5cbcd2a572a7`, public: the client a person types into a custom
  connector for the posting server's URL, as `/developers/mcp/posting` shows, and the one the
  pre-submission test uses. (The full server's public `Claude` client would work at the posting
  URL too, but its consent page lists creating media and its token reaches every tool.)

Posting-only means three things, each read from that one list: the consent page shows the client
a list of its own (publish, change and delete posts, read creations and posts, no tool that
spends credits; `POSTING_AGENT_ACCESS`), Connected apps says the same of it
(`connectedAppAccess`), and a token issued to it answers 403 `AGENT_SURFACE_NOT_ALLOWED` at
`/api/mcp`. So what the person approved is what the token can do on this app's routes. Every
other client may use either path, and the token is nothing at the Supabase project itself.

The list is a deny-list, so it fails open: a client that is not on it, and whose row in
`public.agent_oauth_clients` says `full`, gets the full server. Both posting clients' rows say
`posts` as well (the cutover's import marked them), and either guard alone holds. **An id leaves
the list only once its row says `posts` or is disabled.** A lost secret is replaced with
`npm run ops:oauth-clients -- rotate-secret --client-id <id> --apply`, which keeps the id, so the
list, the plugin and the listing stay as they are. A client is retired with `disable --client-id
<id> --apply`, which ends its sign-ins and refuses its tokens at once; a client is never deleted
through the Data API, and Supabase's dashboard no longer holds the app's clients.

The confidential client's secret:

- It was shown once and is kept on the dev Mac in
  `~/.config/magicbooklet/claude-posting-client-secret` (owner-only, never in the repository).
  To enter it in the portal: `pbcopy < ~/.config/magicbooklet/claude-posting-client-secret`, then
  paste.
- The token endpoint takes its secret in the body (`client_secret_post`) or a Basic header
  (`client_secret_basic`), and answers `invalid_client` without it or with a wrong one
  (`agent_oauth_token_refused` in the logs). Supabase's server held the client to
  `client_secret_post` alone; this one does not.

**What a listing does not cover.** Claude Code signs in from a listing with a client ID metadata
document or dynamic registration on any loopback port. Production has neither (registration is
off; the metadata advertises no `client_id_metadata_document_supported`), so in Claude Code
the listing cannot sign in, and the plugin and the setup page's command stay the way in.

**Before submitting.** Add `https://magicbooklet.com/api/mcp/posts` in Claude as a custom
connector with the public posting-only client id and run each of the six tools; the portal asks
for that. Reviewers need a test account with a few creations and posts. The portal's ten steps and
the listing's words are in the work's record (`archive/mcp-posting-connector-2026-11-10/`).

**The full server, by exception.** The policy allows what Anthropic permits in writing. A draft
the owner can send to mcp-review@anthropic.com:

> Subject: Written exception request: Magic Booklet MCP server (AI image and video generation)
>
> Hello,
>
> Magic Booklet (https://magicbooklet.com) is a platform where creators make AI images and
> videos and share them with a community. We run a remote MCP server at
> https://magicbooklet.com/api/mcp and would like it listed in the Connectors Directory. As we
> understand the Software Directory Policy (section 4.B), AI media generation needs a written
> exception, so we are asking for one.
>
> A connected agent works as the signed-in creator: it lists our models, prices a run, creates
> images and videos with the creator's own credits, follows a run to the end and, when asked,
> publishes to the creator's profile. It can also post media the creator made elsewhere and
> text posts with a prompt or guide attached.
>
> - Sign-in is OAuth 2.1 with PKCE. The creator approves each app on our consent page; guest
>   sessions cannot connect, and the creator can disconnect an app at any time.
> - Every charge is quoted first: a run must carry the price the agent confirmed and is never
>   charged more, a failed run refunds itself, and agents cannot buy credits or move money.
> - Posts an agent publishes follow the same rules and moderation as posts made on our site and
>   app, including our child-safety policy (https://magicbooklet.com/child-safety), with a daily
>   limit on agent posts.
> - Access tokens last an hour, every tool call is logged, and we can switch the whole server
>   off at once.
>
> Setup and documentation: https://magicbooklet.com/developers/mcp. Registry entry:
> com.magicbooklet/mcp. We are glad to provide a reviewer account with credits.
>
> Thank you,
> [name], Magic Booklet (info@magicbooklet.com)

### ChatGPT directory submission

Anyone whose workspace allows custom servers can add the server as a plugin with the setup
page's steps: the redirect ChatGPT sends is made from the site's origin, so by that rule the
same for every account, and it is registered. A second account's sign-in has not been watched
yet ("Registered clients"). A listing in ChatGPT's directory is a separate submission that OpenAI
reviews. Before submitting:

- No selling or upselling credits inside tool output. A short balance answers
  `INSUFFICIENT_CREDITS` with the balance and the shortfall only, never a pack, a price or a
  purchase link (`mcp-tool-results.ts`, `mcp-server-service.ts`); keep it that way in every new
  tool, its text and its structured content.
- Tool annotations must match what each tool does (`readOnlyHint` on the reads,
  `destructiveHint` on `create_media`), and a reviewer needs an account with credits.
- Register on the ChatGPT client the exact redirect URI ChatGPT shows for the app (the
  callback-ID form, since the server sends no `iss`) before the review starts. By the origin
  rule it is the registered `R0qoU77QhExz` one ("Registered clients"), but OpenAI's pages do
  not say a directory app uses the same form, so read it off the submission before relying on
  that. If it differs, keep both: an `update` of the client's `redirect_uris` on
  `public.agent_oauth_clients`, the existing one kept.
