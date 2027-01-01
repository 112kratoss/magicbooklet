import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { listAdminOwnAccounts, loadAdminOwnUserIds, setAdminOwnAccount } from '@/lib/admin-own-account-service';

const ACCOUNT = '20000000-0000-4000-8000-000000000001';
const LINKED_GUEST = '20000000-0000-4000-8000-000000000002';
const NOBODY = '20000000-0000-4000-8000-000000000003';
const OTHERS_GUEST = '20000000-0000-4000-8000-000000000004';
const FIRST_OPERATOR = '10000000-0000-4000-8000-000000000001';
const SECOND_OPERATOR = '10000000-0000-4000-8000-000000000002';

const PROFILES: Record<string, { id: string; merged_into_user_id: string | null }> = {
  [ACCOUNT]: { id: ACCOUNT, merged_into_user_id: null },
  [LINKED_GUEST]: { id: LINKED_GUEST, merged_into_user_id: ACCOUNT },
  [OTHERS_GUEST]: { id: OTHERS_GUEST, merged_into_user_id: NOBODY },
};

/**
 * The two tables as the service role has them: `admin_own_accounts` may be
 * inserted into and deleted from, never updated. `marks` is who marked whom.
 */
function database(marks: Map<string, string>, failing?: 'profiles' | 'admin_own_accounts' | 'marks' | 'guests') {
  const outage = { data: null, error: { message: 'Isolated outage' } };
  const profiles = {
    eq: (column: 'id' | 'merged_into_user_id', id: string) => ({
      maybeSingle: async () => (failing === 'profiles' ? outage : { data: PROFILES[id] ?? null, error: null }),
      in: async (_column: string, ids: string[]) => (failing === 'guests' ? outage : {
        data: Object.values(PROFILES).filter((profile) => profile[column] === id && ids.includes(profile.id)),
        error: null,
      }),
    }),
  };
  return {
    from: (table: 'profiles' | 'admin_own_accounts') => ({
      select: () => (table === 'profiles' ? profiles : Promise.resolve(failing === 'marks' ? outage : {
        data: [...marks.keys()].map((user_id) => ({ user_id })), error: null,
      })),
      upsert: async (
        row: { user_id: string; marked_by: string },
        options: { onConflict?: string; ignoreDuplicates?: boolean } = {},
      ) => {
        if (failing === table) return outage;
        if (options.onConflict !== 'user_id' || !options.ignoreDuplicates) {
          return { data: null, error: { code: '42501', message: 'permission denied for table admin_own_accounts' } };
        }
        if (!marks.has(row.user_id)) marks.set(row.user_id, row.marked_by);
        return { data: null, error: null };
      },
      delete: () => ({
        in: async (_column: string, ids: string[]) => {
          if (failing === table) return outage;
          for (const id of ids) marks.delete(id);
          return { data: null, error: null };
        },
      }),
    }),
  } as unknown as SupabaseClient;
}

const rpcClient = (answer: { data: unknown; error: unknown }) => ({ rpc: async () => answer }) as unknown as SupabaseClient;

describe('the accounts that are ours', () => {
  it('tells the official account, which has no mark to take off, from a marked one', async () => {
    expect(await listAdminOwnAccounts(rpcClient({
      data: [{ user_id: ACCOUNT, is_official: true }, { user_id: NOBODY, is_official: false }],
      error: null,
    }))).toEqual([{ userId: ACCOUNT, isOfficial: true }, { userId: NOBODY, isOfficial: false }]);
  });

  it('fails when they cannot be read, rather than answering that none are', async () => {
    await expect(listAdminOwnAccounts(rpcClient({ data: null, error: { message: 'Isolated outage' } })))
      .rejects.toMatchObject({ message: 'Isolated outage' });
  });
});

describe('every id our work is under', () => {
  const client = (accounts: string[], guests: { data: unknown; error: unknown }) => {
    const linkedTo = vi.fn<(column: string, ids: string[]) => Promise<typeof guests>>(async () => guests);
    return {
      linkedTo,
      supabase: {
        rpc: async () => ({ data: accounts.map((user_id) => ({ user_id, is_official: false })), error: null }),
        from: () => ({ select: () => ({ in: linkedTo }) }),
      } as unknown as SupabaseClient,
    };
  };

  it('is our accounts and the guests linked to them', async () => {
    const { supabase, linkedTo } = client([ACCOUNT, NOBODY], { data: [{ id: LINKED_GUEST }], error: null });
    expect([...await loadAdminOwnUserIds(supabase)]).toEqual([ACCOUNT, NOBODY, LINKED_GUEST]);
    expect(linkedTo).toHaveBeenCalledWith('merged_into_user_id', [ACCOUNT, NOBODY]);
  });

  it('is nobody’s while no account is ours, and asks for no guests of theirs', async () => {
    const { supabase, linkedTo } = client([], { data: [], error: null });
    expect((await loadAdminOwnUserIds(supabase)).size).toBe(0);
    expect(linkedTo).not.toHaveBeenCalled();
  });

  it('fails when the guests cannot be read, rather than counting their work as other people’s', async () => {
    const { supabase } = client([ACCOUNT], { data: null, error: { message: 'Isolated outage' } });
    await expect(loadAdminOwnUserIds(supabase)).rejects.toMatchObject({ message: 'Isolated outage' });
  });
});

describe('marking one, and taking the mark off', () => {
  it('records who marked it, and keeps the first mark when it is marked again', async () => {
    const marks = new Map<string, string>();

    expect(await setAdminOwnAccount(database(marks), { userId: ACCOUNT, reviewerId: FIRST_OPERATOR, own: true })).toBe('saved');
    expect(await setAdminOwnAccount(database(marks), { userId: ACCOUNT, reviewerId: SECOND_OPERATOR, own: true })).toBe('saved');

    expect([...marks]).toEqual([[ACCOUNT, FIRST_OPERATOR]]);
  });

  it('takes off that account’s mark alone, and does not mind one that is not there', async () => {
    const marks = new Map([[ACCOUNT, FIRST_OPERATOR], [NOBODY, FIRST_OPERATOR]]);

    for (let time = 0; time < 2; time += 1) {
      expect(await setAdminOwnAccount(database(marks), { userId: ACCOUNT, reviewerId: FIRST_OPERATOR, own: false })).toBe('saved');
    }

    expect([...marks.keys()]).toEqual([NOBODY]);
  });

  it('marks nobody who does not exist', async () => {
    const marks = new Map<string, string>();

    expect(await setAdminOwnAccount(database(marks), { userId: NOBODY, reviewerId: FIRST_OPERATOR, own: true })).toBe('not_found');
    expect(marks.size).toBe(0);
  });

  // A guest marked as ours makes the account it signs in to ours. That page is the only one left
  // that offers to take the mark off, so it has to take off the one that holds.
  it('takes off the marks of the guests an account came from, and nobody else’s guest’s', async () => {
    const marks = new Map([[LINKED_GUEST, FIRST_OPERATOR], [OTHERS_GUEST, FIRST_OPERATOR]]);

    expect(await setAdminOwnAccount(database(marks), { userId: ACCOUNT, reviewerId: FIRST_OPERATOR, own: false })).toBe('saved');

    expect([...marks.keys()]).toEqual([OTHERS_GUEST]);
  });

  // A linked guest is marked through its account: none is made for it alone, and an old one can go.
  it('refuses to mark a linked guest, and still takes off a mark from before it was linked', async () => {
    const marks = new Map<string, string>();
    expect(await setAdminOwnAccount(database(marks), { userId: LINKED_GUEST, reviewerId: FIRST_OPERATOR, own: true })).toBe('linked_guest');
    expect(marks.size).toBe(0);

    marks.set(LINKED_GUEST, FIRST_OPERATOR);
    expect(await setAdminOwnAccount(database(marks), { userId: LINKED_GUEST, reviewerId: FIRST_OPERATOR, own: false })).toBe('saved');
    expect(marks.size).toBe(0);
  });

  it.each([
    ['the person cannot be read', 'profiles', true],
    ['the mark cannot be written', 'admin_own_accounts', true],
    ['the mark cannot be taken off', 'admin_own_accounts', false],
    ['the marks cannot be read', 'marks', false],
    ['the guests with a mark cannot be read', 'guests', false],
  ] as const)('does not say it was saved when %s', async (_name, failing, own) => {
    const marks = new Map([[LINKED_GUEST, FIRST_OPERATOR]]);
    await expect(setAdminOwnAccount(database(marks, failing), { userId: ACCOUNT, reviewerId: FIRST_OPERATOR, own }))
      .rejects.toMatchObject({ message: 'Isolated outage' });
  });
});
