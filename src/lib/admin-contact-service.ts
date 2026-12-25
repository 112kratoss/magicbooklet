import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { runPagedQuery } from '@/lib/admin-paged-query';

/** What people write on the public contact page. It is answered by email, and marked handled from the Support page. */

export const CONTACT_PAGE_SIZE = 25;

/** The queue defaults to open work; handled messages stay reachable as a record. */
export const ADMIN_CONTACT_FILTERS = ['open', 'handled', 'all'] as const;
export type AdminContactFilter = (typeof ADMIN_CONTACT_FILTERS)[number];

export type AdminContactMessage = {
  id: string;
  name: string;
  email: string;
  subject: string;
  /** The actual enquiry. Without it the queue is a list of senders, not a queue. */
  message: string;
  createdAt: string;
  handledAt: string | null;
  handledBy: string | null;
  handledNote: string | null;
};

export type AdminContactPage = {
  messages: AdminContactMessage[];
  total: number;
  /** Where the list actually landed; see `runPagedQuery`. */
  offset: number;
};

export async function listAdminContactMessages(
  client: SupabaseClient,
  { offset, filter }: { offset: number; filter: AdminContactFilter },
): Promise<AdminContactPage> {
  const page = await runPagedQuery<Record<string, unknown>>(
    (from, to) => {
      const query = client
        .from('contact_messages')
        .select(
          'id, name, email, subject, message, created_at, handled_at, handled_by, handled_note',
          { count: 'exact' },
        )
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to);

      if (filter === 'open') return query.is('handled_at', null);
      if (filter === 'handled') return query.not('handled_at', 'is', null);
      return query;
    },
    { offset, pageSize: CONTACT_PAGE_SIZE },
  );

  return {
    messages: page.rows.map((row) => ({
      id: String(row.id),
      name: String(row.name ?? ''),
      email: String(row.email ?? ''),
      subject: String(row.subject ?? ''),
      message: String(row.message ?? ''),
      createdAt: String(row.created_at ?? ''),
      handledAt: (row.handled_at as string | null) ?? null,
      handledBy: (row.handled_by as string | null) ?? null,
      handledNote: (row.handled_note as string | null) ?? null,
    })),
    total: page.total,
    offset: page.offset,
  };
}

export async function countOpenContactMessages(client: SupabaseClient): Promise<number> {
  const { count, error } = await client
    .from('contact_messages')
    .select('id', { count: 'exact', head: true })
    .is('handled_at', null);
  if (error) throw error;
  // A head read answered 404 carries no error, only no count.
  if (count === null) throw new Error('The open contact messages could not be counted.');
  return count;
}
