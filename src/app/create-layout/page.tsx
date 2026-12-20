import { redirect } from 'next/navigation';

import { RequireAuth } from '@/components/RouteAuthBoundary';
import { getServerAuthState } from '@/lib/supabase-server';

import LayoutStudioEntry from './LayoutStudioEntry';

const RETURN_TO = '/create-layout';

// Layout Studio is for registered accounts. A visitor signs in first and comes back; so does a
// guest session, which the studio's routes refuse. The page reads nothing else on the server: the
// studio itself is client-only, loaded by LayoutStudioEntry.
export default async function CreateLayoutPage() {
  const auth = await getServerAuthState();
  if (auth.session?.user?.is_anonymous) {
    redirect(`/login?returnUrl=${encodeURIComponent(RETURN_TO)}`);
  }
  return (
    <RequireAuth returnTo={RETURN_TO}>
      <LayoutStudioEntry />
    </RequireAuth>
  );
}
