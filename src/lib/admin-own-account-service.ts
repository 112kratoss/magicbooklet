import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * The accounts the team uses itself: the ones an operator marked on a person's
 * page, and the official account, which always is. Our own test runs were a
 * large part of every count, so Insights leaves them out and the lists can.
 * Who is ours is decided in the database (`admin_list_own_accounts`), where the
 * counting is done; this only asks, and keeps the marks.
 */

export type AdminOwnAccount = {
  userId: string;
  /** The official account: ours without a mark, and not to be unmarked. */
  isOfficial: boolean;
};

export async function listAdminOwnAccounts(client: SupabaseClient): Promise<AdminOwnAccount[]> {
  const { data, error } = await client.rpc('admin_list_own_accounts');
  if (error) throw error;
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    userId: String(row.user_id),
    isOfficial: row.is_official === true,
  }));
}

/** Every id our own work is under: the accounts, and the guests linked to them. */
export async function loadAdminOwnUserIds(client: SupabaseClient): Promise<Set<string>> {
  const accounts = (await listAdminOwnAccounts(client)).map((account) => account.userId);
  if (accounts.length === 0) return new Set();
  const guests = await client.from('profiles').select('id').in('merged_into_user_id', accounts);
  if (guests.error) throw guests.error;
  return new Set([...accounts, ...(guests.data ?? []).map((row) => String(row.id))]);
}

export type SetAdminOwnAccountResult = 'saved' | 'not_found' | 'linked_guest';

/** The mark says who made it and when; taking it off leaves nothing. It changes only what the console counts. */
export async function setAdminOwnAccount(
  client: SupabaseClient,
  { userId, reviewerId, own }: { userId: string; reviewerId: string; own: boolean },
): Promise<SetAdminOwnAccountResult> {
  const profile = await client.from('profiles').select('id, merged_into_user_id').eq('id', userId).maybeSingle();
  if (profile.error) throw profile.error;
  if (!profile.data) return 'not_found';
  // A linked guest is marked through its account: a mark here would make that whole account ours.
  if (own && profile.data.merged_into_user_id) return 'linked_guest';

  const { error } = own
    ? await client
      .from('admin_own_accounts')
      .upsert({ user_id: userId, marked_by: reviewerId }, { onConflict: 'user_id', ignoreDuplicates: true })
    : await client.from('admin_own_accounts').delete().in('user_id', [userId, ...await markedGuestsOf(client, userId)]);
  if (error) throw error;
  return 'saved';
}

/** A mark put on a guest makes the account it signed in to ours, so it comes off with the account's own. */
async function markedGuestsOf(client: SupabaseClient, userId: string): Promise<string[]> {
  const marks = await client.from('admin_own_accounts').select('user_id');
  if (marks.error) throw marks.error;
  const marked = (marks.data ?? []).map((row) => String(row.user_id));
  if (marked.length === 0) return [];
  const guests = await client.from('profiles').select('id').eq('merged_into_user_id', userId).in('id', marked);
  if (guests.error) throw guests.error;
  return (guests.data ?? []).map((row) => String(row.id));
}
