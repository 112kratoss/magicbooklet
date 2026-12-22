import { redirect } from 'next/navigation';

import { RequireAuth } from '@/components/RouteAuthBoundary';
import { hasUsableFullAgentGrant } from '@/lib/agent-oauth-store';
import { logBackendError } from '@/lib/backend-logger';
import { createServiceClient } from '@/lib/server-helpers';
import { getServerAuthState } from '@/lib/supabase-server';

import { layoutStudioAddress, readLayoutStudioOpen } from '@/lib/layout-list';

import LayoutStudioEntry from './LayoutStudioEntry';

type CreateLayoutPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * Whether an agent can act for the account, so the studio knows from the start whether an agent's
 * changes are worth watching for. One that cannot be read is none: the studio then asks nothing.
 */
async function agentCanChangeLayouts(userId: string): Promise<boolean> {
  try {
    return await hasUsableFullAgentGrant(createServiceClient(), userId);
  } catch (error) {
    logBackendError('failed_to_read_agent_grant_for_layout_studio', { error });
    return false;
  }
}

// Layout Studio is for registered accounts. A visitor signs in first and comes back; so does a
// guest session, which the studio's routes refuse. They come back to what the address asked for,
// a layout or a new one, not to the list: a session that ended on a layout returns to it. For the
// studio (not the list) the page also reads whether an agent is connected; the studio itself is
// client-only, loaded by LayoutStudioEntry.
export default async function CreateLayoutPage({ searchParams }: CreateLayoutPageProps) {
  const asked = searchParams ? await searchParams : {};
  const first = (name: string): string | null => {
    const value = asked[name];
    return (Array.isArray(value) ? value[0] : value) ?? null;
  };
  const open = readLayoutStudioOpen({ get: first });
  const returnTo = layoutStudioAddress(open);
  const auth = await getServerAuthState();
  if (auth.session?.user?.is_anonymous) {
    redirect(`/login?returnUrl=${encodeURIComponent(returnTo)}`);
  }
  const userId = auth.session?.user?.id;
  const agentConnected = open !== null && userId ? await agentCanChangeLayouts(userId) : false;
  return (
    <RequireAuth returnTo={returnTo}>
      <LayoutStudioEntry agentConnected={agentConnected} />
    </RequireAuth>
  );
}
