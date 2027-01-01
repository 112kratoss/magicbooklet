import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Names for the user ids a console page draws. Every table names people by id,
 * and an id says nothing on screen, so a page resolves the ones it shows in one
 * read. Someone with no profile row stays an id rather than dropping out.
 */

export type AdminPerson = {
  id: string;
  displayName: string | null;
  username: string | null;
};

/** PostgREST puts the ids in the address, which has a length limit. */
const IDS_PER_READ = 150;

export async function loadAdminPeople(
  client: SupabaseClient,
  ids: Iterable<string | null | undefined>,
): Promise<Map<string, AdminPerson>> {
  const wanted = [...new Set([...ids].filter((id): id is string => Boolean(id)))];
  const people = new Map<string, AdminPerson>();

  for (let start = 0; start < wanted.length; start += IDS_PER_READ) {
    const { data, error } = await client
      .from('profiles')
      .select('id, username, display_name')
      .in('id', wanted.slice(start, start + IDS_PER_READ));
    if (error) throw error;
    for (const row of (data ?? []) as Array<Record<string, unknown>>) {
      const id = String(row.id);
      people.set(id, {
        id,
        displayName: (row.display_name as string | null) || null,
        username: (row.username as string | null) || null,
      });
    }
  }

  return people;
}
