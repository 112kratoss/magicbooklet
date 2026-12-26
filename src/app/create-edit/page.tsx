import { redirect } from 'next/navigation';

import { RequireAuth } from '@/components/RouteAuthBoundary';
import { getServerAuthState } from '@/lib/supabase-server';
import { readVideoEditAddress, videoEditAddress } from '@/lib/video-edit-address';

import EditEntry from './EditEntry';

type CreateEditPageProps = { searchParams?: Promise<Record<string, string | string[] | undefined>> };

// The video editor is for registered accounts. A visitor signs in first and comes back to what the
// address asked for, the list or an edit; so does a guest session, which its routes refuse. The
// editor itself is client-only, loaded by EditEntry.
export default async function CreateEditPage({ searchParams }: CreateEditPageProps) {
  const asked = searchParams ? await searchParams : {};
  const returnTo = videoEditAddress(readVideoEditAddress({
    get: (name) => {
      const value = asked[name];
      return (Array.isArray(value) ? value[0] : value) ?? null;
    },
  }));
  const auth = await getServerAuthState();
  if (auth.session?.user?.is_anonymous) redirect(`/login?returnUrl=${encodeURIComponent(returnTo)}`);
  return (
    <RequireAuth returnTo={returnTo}>
      <EditEntry />
    </RequireAuth>
  );
}
