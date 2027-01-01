import type { McpClientSurface } from '@/lib/mcp-client-directory';

/** An app the setup page has a tab for. */
export type McpClientTab = {
  surface: McpClientSurface;
  /** The tab's hash on the page (`/mcp#codex`): what a link to one app's setup ends in. */
  anchor: string;
  name: string;
  /**
   * A new chat there with the prompt typed in. Whether it is also sent at once is the app's own
   * choice, so no prompt spends or posts without asking first. Only the two apps that open in a
   * browser have one; the others run on the person's computer, where the prompt is pasted.
   */
  promptUrl?: (prompt: string) => string;
};

/** The tabs in their order, the first being the one the page opens on. */
export const MCP_CLIENT_TABS: readonly McpClientTab[] = [
  {
    surface: 'claude',
    anchor: 'claude',
    name: 'Claude',
    promptUrl: (prompt) => `https://claude.ai/new?q=${encodeURIComponent(prompt)}`,
  },
  {
    surface: 'chatgpt',
    anchor: 'chatgpt',
    name: 'ChatGPT',
    promptUrl: (prompt) => `https://chatgpt.com/?q=${encodeURIComponent(prompt)}`,
  },
  { surface: 'claudeCode', anchor: 'claude-code', name: 'Claude Code' },
  { surface: 'codex', anchor: 'codex', name: 'Codex' },
  { surface: 'cursor', anchor: 'cursor', name: 'Cursor' },
];
