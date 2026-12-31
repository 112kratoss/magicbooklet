import type { ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';

import {
  CLAUDE_CODE_CALLBACK_PORT,
  CODEX_CALLBACK_PORT,
  MCP_CODEX_PLUGIN_INSTALL_COMMAND,
  MCP_CODEX_PLUGIN_MARKETPLACE_ADD_COMMAND,
  MCP_CURSOR_SKILLS_ADD_COMMAND,
  MCP_PLUGIN_INSTALL_COMMAND,
  MCP_PLUGIN_MARKETPLACE_ADD_COMMAND,
  MCP_PLUGIN_SERVER_LABEL,
  MCP_SERVER_KEY,
  MCP_SERVER_URL,
  claudeCodeAddCommand,
  codexAddCommand,
  codexConfigToml,
  codexLoginCommand,
  cursorMcpJson,
  type McpClientSurface,
} from '@/lib/mcp-client-directory';

import { Code, type SetupStep } from './setup-parts';

/** The plugin's skills (`plugins/magicbooklet/skills/`), in the order a person meets them. */
export const PLUGIN_SKILLS = [
  { name: 'post', does: 'Posts what you just made, with Magic Booklet or any other tool.' },
  { name: 'create-ugc-ad', does: 'Takes a UGC ad from a short brief to the finished video or image.' },
  { name: 'stage-a-shot', does: 'Stages a shot in 3D, so you can see it move before you film it.' },
  { name: 'publish-creation', does: 'Publishes something from your library.' },
  { name: 'post-outside-media', does: 'Posts pictures and clips made elsewhere.' },
  { name: 'share-a-skill', does: 'Shares a skill, a prompt or a guide as a text post.' },
] as const;

export type SetupMore = { title: string; text?: ReactNode; steps?: SetupStep[] };

export type ClientSetup = {
  steps: SetupStep[];
  /** What is folded under the steps: another way in, or what came with this one. */
  more: SetupMore[];
  note?: string;
};

/**
 * Claude's own window for adding a connector, with the name and the URL filled in
 * (https://claude.com/docs/connectors/building/directory-vs-custom). The link has no field for a
 * client ID, so that is the one thing left to paste.
 */
export const CLAUDE_ADD_CONNECTOR_URL =
  `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=${encodeURIComponent('Magic Booklet')}&connectorUrl=${encodeURIComponent(MCP_SERVER_URL)}`;

export const CHATGPT_PLUGINS_URL = 'https://chatgpt.com/plugins';

function OpenApp({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="ui-button ui-button-primary ui-focus-ring" href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="sr-only">{' (opens a new tab)'}</span>
      <ArrowUpRight className="h-4 w-4" aria-hidden />
    </a>
  );
}

function skillList(): SetupMore {
  return {
    title: 'What the six skills do',
    text: (
      <span className="block space-y-2">
        {PLUGIN_SKILLS.map((skill) => (
          <span key={skill.name} className="block"><Code>{skill.name}</Code>: {skill.does}</span>
        ))}
      </span>
    ),
  };
}

/** How one app is connected. Each copy button names its app, so a screen reader's list of them tells them apart. */
export function clientSetup(surface: McpClientSurface, clientId: string): ClientSetup {
  switch (surface) {
    case 'claude':
      return {
        steps: [
          { text: 'Copy this client ID.', code: { value: clientId, label: 'the Claude client ID' } },
          {
            text: 'Open Claude’s connector window. The name and the address are already filled in.',
            action: <OpenApp href={CLAUDE_ADD_CONNECTOR_URL}>Add to Claude</OpenApp>,
          },
          {
            text: (
              <>
                Open <strong>Advanced settings</strong> (or, if Claude asks how it identifies itself, choose{' '}
                <strong>Use your own OAuth client</strong>), paste the client ID and leave the secret blank. Choose{' '}
                <strong>Add</strong>, then <strong>Connect</strong>, and allow Claude on Magic Booklet.
              </>
            ),
          },
        ],
        more: [
          {
            title: 'Add it by hand',
            text: (
              <>
                In Claude, open <strong>Customize → Connectors</strong> and choose <strong>Add custom connector</strong>.
                Name it Magic Booklet, enter this address, then paste the client ID as in step 3.
              </>
            ),
            steps: [{ text: 'The server’s address:', code: { value: MCP_SERVER_URL, label: 'the Claude server URL' } }],
          },
        ],
        note: 'A connector added on claude.ai also works in Claude Desktop and the Claude mobile apps.',
      };

    case 'chatgpt':
      return {
        steps: [
          {
            text: (
              <>
                In ChatGPT’s <strong>Plugins</strong>, press <strong>Add</strong> and choose{' '}
                <strong>Add custom MCP server</strong>. Name it Magic Booklet and, under <strong>Connection</strong>,
                enter this address.
              </>
            ),
            action: <OpenApp href={CHATGPT_PLUGINS_URL}>Open ChatGPT Plugins</OpenApp>,
            code: { value: MCP_SERVER_URL, label: 'the ChatGPT server URL' },
          },
          {
            text: (
              <>
                For authentication choose <strong>OAuth</strong>, open <strong>Advanced OAuth settings</strong> and enter
                this client ID. Leave the client secret empty and the token endpoint auth method on <strong>none</strong>.
              </>
            ),
            code: { value: clientId, label: 'the ChatGPT client ID' },
          },
          {
            text: <>Confirm the warning, choose <strong>Create as a plugin</strong>, then sign in to Magic Booklet and allow ChatGPT.</>,
          },
        ],
        more: [],
        note: 'In a workspace, its settings decide whether custom servers are allowed.',
      };

    case 'claudeCode':
      return {
        // The plugin leads: it is the one install that brings the skills with the server.
        steps: [
          {
            text: 'Add the Magic Booklet marketplace from any terminal.',
            code: { value: MCP_PLUGIN_MARKETPLACE_ADD_COMMAND, label: 'the marketplace command' },
          },
          {
            text: 'Install the plugin. It brings the server and six ready-made skills.',
            code: { value: MCP_PLUGIN_INSTALL_COMMAND, label: 'the plugin install command' },
          },
          {
            text: (
              <>
                Open a new session, run <Code>/mcp</Code>, pick <Code>{MCP_PLUGIN_SERVER_LABEL}</Code> and choose{' '}
                <strong>Authenticate</strong>. Allow Claude Code on Magic Booklet and it is connected.
              </>
            ),
          },
        ],
        more: [
          skillList(),
          {
            title: 'Add the server alone',
            // With both, Claude Code 2.1.302 lists the one server, the command's: the plugin's copy of the same URL is dropped.
            text: (
              <>
                One command adds the server without the skills, for every project you open. Sign in with{' '}
                <Code>/mcp</Code> the same way; there it is listed as <Code>{MCP_SERVER_KEY}</Code>, beside the plugin
                too. Skip this if you have the plugin, which already carries the server.
              </>
            ),
            steps: [
              { text: 'From any terminal:', code: { value: claudeCodeAddCommand(clientId), label: 'the Claude Code command' } },
            ],
          },
        ],
        note: `Signing in listens on port ${CLAUDE_CODE_CALLBACK_PORT}, so keep that port free while you sign in.`,
      };

    case 'codex':
      return {
        steps: [
          {
            text: 'Add the Magic Booklet marketplace from any terminal.',
            code: { value: MCP_CODEX_PLUGIN_MARKETPLACE_ADD_COMMAND, label: 'the Codex marketplace command' },
          },
          {
            text: 'Install the plugin. It brings the server and six ready-made skills.',
            code: { value: MCP_CODEX_PLUGIN_INSTALL_COMMAND, label: 'the Codex plugin install command' },
          },
          {
            text: 'Sign in, and allow Codex on Magic Booklet.',
            code: { value: codexLoginCommand(), label: 'the Codex sign-in command' },
          },
        ],
        more: [
          skillList(),
          {
            title: 'Add the server without the plugin',
            text: 'Use this or the plugin, not both: each would add its own magicbooklet server and ask you to sign in again.',
            steps: [
              { text: 'Add the server with its client ID.', code: { value: codexAddCommand(clientId), label: 'the Codex command' } },
              {
                text: (
                  <>
                    Codex signs in on a random port unless told otherwise, so pin it: in <Code>~/.codex/config.toml</Code>{' '}
                    the server’s entry should read as below, <Code>callback_port</Code> included. Then sign in as in step 3.
                  </>
                ),
                code: { value: codexConfigToml(clientId), label: 'the Codex configuration' },
              },
            ],
          },
        ],
        note: `Signing in listens on port ${CODEX_CALLBACK_PORT}, so keep that port free while you sign in.`,
      };

    case 'cursor':
      return {
        steps: [
          {
            text: (
              <>
                Add the server to <Code>~/.cursor/mcp.json</Code> for every project, or to <Code>.cursor/mcp.json</Code>{' '}
                in one project.
              </>
            ),
            code: { value: cursorMcpJson(clientId), label: 'the Cursor configuration' },
          },
          {
            text: <>Cursor lists <Code>{MCP_SERVER_KEY}</Code> in its MCP settings. Sign in there when it asks, and allow Cursor on Magic Booklet.</>,
          },
          {
            // Cursor has no plugin of ours, so the skills come by themselves and use the server above.
            text: (
              <>
                Add the six ready-made skills: run this in a project, or add <Code>-g</Code> to it to have them in every
                project.
              </>
            ),
            code: { value: MCP_CURSOR_SKILLS_ADD_COMMAND, label: 'the Cursor skills command' },
          },
        ],
        more: [skillList()],
      };
  }
}
