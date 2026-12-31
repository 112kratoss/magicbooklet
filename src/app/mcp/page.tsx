import type { Metadata } from 'next';

import { MCP_CLIENT_IDS } from '@/lib/mcp-client-directory';

import McpGuide from './McpGuide';
import { mcpPageMetadata } from './mcp-page-copy';

export const metadata: Metadata = mcpPageMetadata(MCP_CLIENT_IDS);

/**
 * `/mcp`: how to connect an agent to the MCP server. Public and static; the client ids are
 * `src/lib/mcp-client-directory.ts`'s, and a client whose id is still a placeholder shows as coming
 * soon, in its tab and the search snippet. `/developers/mcp`, its first address, redirects here.
 */
export default function McpPage() {
  return <McpGuide clientIds={MCP_CLIENT_IDS} />;
}
