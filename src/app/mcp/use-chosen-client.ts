'use client';

import { useSyncExternalStore } from 'react';

import { MCP_CLIENT_TABS, type McpClientTab } from './mcp-clients';

const listeners = new Set<() => void>();

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  window.addEventListener('hashchange', onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('hashchange', onChange);
  };
}

/**
 * The app the page shows the setup of. It is kept in the address alone (`/mcp#codex`), so a link
 * can open one, a reload keeps it, and the tabs and the prompt cards under them always agree. The
 * server never sees a hash: its HTML is the first tab's, as is an unknown hash's page.
 */
export function useChosenClient(): McpClientTab {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash, () => '');
  return MCP_CLIENT_TABS.find((client) => `#${client.anchor}` === hash) ?? MCP_CLIENT_TABS[0];
}

/** Shows an app's setup. It replaces the address, so Back leaves the page rather than walk back through the tabs. */
export function chooseClient(client: McpClientTab) {
  window.history.replaceState(null, '', `#${client.anchor}`);
  for (const listener of listeners) listener();
}
