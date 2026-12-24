import { redirect } from 'next/navigation';

import { requireAdminIdentity } from '@/lib/admin-auth';

export const dynamic = 'force-dynamic';

/** Content was one page of posts and generations until 2026-12-25; an old bookmark opens the posts. */
export default async function AdminContentPage() {
  await requireAdminIdentity();
  redirect('/admin/posts');
}
