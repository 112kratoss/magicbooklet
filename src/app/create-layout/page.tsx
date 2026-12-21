import { redirect } from 'next/navigation';

import { RequireAuth } from '@/components/RouteAuthBoundary';
import { getServerAuthState } from '@/lib/supabase-server';

import { layoutStudioAddress, readLayoutStudioOpen } from '@/lib/layout-list';

import LayoutStudioEntry from './LayoutStudioEntry';

type CreateLayoutPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

// Layout Studio is for registered accounts. A visitor signs in first and comes back; so does a
// guest session, which the studio's routes refuse. They come back to what the address asked for,
// a layout or a new one, not to the list: a session that ended on a layout returns to it. The page
// reads nothing else on the server: the studio itself is client-only, loaded by LayoutStudioEntry.
export default async function CreateLayoutPage({ searchParams }: CreateLayoutPageProps) {
  const asked = searchParams ? await searchParams : {};
  const first = (name: string): string | null => {
    const value = asked[name];
    return (Array.isArray(value) ? value[0] : value) ?? null;
  };
  const returnTo = layoutStudioAddress(readLayoutStudioOpen({ get: first }));
  const auth = await getServerAuthState();
  if (auth.session?.user?.is_anonymous) {
    redirect(`/login?returnUrl=${encodeURIComponent(returnTo)}`);
  }
  return (
    <RequireAuth returnTo={returnTo}>
      <LayoutStudioEntry />
    </RequireAuth>
  );
}
