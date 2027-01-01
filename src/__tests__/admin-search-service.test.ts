import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  searchAdminUsers: vi.fn(),
  listAdminPosts: vi.fn(),
  listAdminGenerations: vi.fn(),
}));
vi.mock('@/lib/admin-users-service', () => ({ searchAdminUsers: mocks.searchAdminUsers }));
vi.mock('@/lib/admin-posts-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin-posts-service')>()),
  listAdminPosts: mocks.listAdminPosts,
}));
vi.mock('@/lib/admin-generations-service', () => ({ listAdminGenerations: mocks.listAdminGenerations }));
vi.mock('@/lib/admin-people', () => ({
  loadAdminPeople: async () => new Map([['u1', { id: 'u1', displayName: null, username: 'mira' }]]),
}));

import { searchAdminConsole } from '@/lib/admin-search-service';

const client = {} as SupabaseClient;
const ID = '30000000-0000-4000-8000-000000000003';

beforeEach(() => {
  mocks.searchAdminUsers.mockReset().mockResolvedValue({ users: [] });
  mocks.listAdminPosts.mockReset().mockResolvedValue({ posts: [] });
  mocks.listAdminGenerations.mockReset().mockResolvedValue({ generations: [] });
});

describe('the console’s search', () => {
  it('reads nothing for less than two letters', async () => {
    expect(await searchAdminConsole(client, ' a ')).toEqual({ people: [], posts: [], generations: [] });
    expect(mocks.searchAdminUsers).not.toHaveBeenCalled();
    expect(mocks.listAdminPosts).not.toHaveBeenCalled();
  });

  it('answers people and posts for a word, each with where it opens', async () => {
    mocks.searchAdminUsers.mockResolvedValue({ users: [
      { id: 'u1', displayName: 'Mira', username: 'mira', isGuest: false, email: 'mira@example.com' },
      { id: 'u2', displayName: null, username: 'creator-2', isGuest: true, email: null },
    ] });
    mocks.listAdminPosts.mockResolvedValue({ posts: [
      { id: 'p1', title: null, titleCovered: false, userId: 'u1' },
      { id: 'p2', title: null, titleCovered: true, visibility: 'private', archivedAt: null, userId: 'u1' },
    ] });

    expect(await searchAdminConsole(client, ' mir ')).toEqual({
      people: [
        { id: 'u1', title: 'Mira', detail: '@mira', href: '/admin/users/u1' },
        { id: 'u2', title: 'Guest', detail: '@creator-2 · Guest', href: '/admin/users/u2' },
      ],
      posts: [
        { id: 'p1', title: 'Untitled post', detail: 'By @mira', href: '/admin/posts?q=p1' },
        { id: 'p2', title: 'Private post', detail: 'By @mira', href: '/admin/posts?q=p2' },
      ],
      generations: [],
    });
    expect(mocks.searchAdminUsers).toHaveBeenCalledWith(client, { term: 'mir', limit: 5 });
    expect(mocks.listAdminGenerations).not.toHaveBeenCalled();
  });

  it('shows the address that was searched for, and only then', async () => {
    mocks.searchAdminUsers.mockResolvedValue({ users: [{ id: 'u1', displayName: 'Mira', username: 'mira', isGuest: false, email: 'mira@example.com' }] });

    expect((await searchAdminConsole(client, 'mira@ex')).people[0].detail).toBe('@mira · mira@example.com');
    expect((await searchAdminConsole(client, 'mira')).people[0].detail).toBe('@mira');
    // A handle, typed the way it is read.
    expect((await searchAdminConsole(client, '@mira')).people[0].detail).toBe('@mira');
  });

  it('finds a generation by its id', async () => {
    mocks.listAdminGenerations.mockResolvedValue({ generations: [{ id: ID, model: 'Nano Banana', userId: 'u1' }] });

    expect((await searchAdminConsole(client, ID)).generations)
      .toEqual([{ id: ID, title: 'Nano Banana', detail: 'By @mira', href: `/admin/generations?q=${ID}` }]);
  });
});
