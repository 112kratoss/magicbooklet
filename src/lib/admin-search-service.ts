import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { UUID_PATTERN } from '@/lib/admin-filter-params';
import { listAdminGenerations } from '@/lib/admin-generations-service';
import { loadAdminPeople, type AdminPerson } from '@/lib/admin-people';
import { adminPostName, listAdminPosts } from '@/lib/admin-posts-service';
import { searchAdminUsers } from '@/lib/admin-users-service';

/**
 * The console's search from any page: the first few people, posts and
 * generations a word, an email address or an id finds, each with where it opens.
 */

const PER_GROUP = 5;

export type AdminSearchHit = { id: string; title: string; detail: string; href: string };
export type AdminSearchAnswer = {
  people: AdminSearchHit[];
  posts: AdminSearchHit[];
  generations: AdminSearchHit[];
};

function personName(person: AdminPerson | undefined): string {
  return person?.displayName || (person?.username ? `@${person.username}` : 'No name set');
}

export async function searchAdminConsole(client: SupabaseClient, rawTerm: string): Promise<AdminSearchAnswer> {
  const term = rawTerm.trim().slice(0, 128);
  if (term.length < 2) return { people: [], posts: [], generations: [] };

  const [users, posts, generations] = await Promise.all([
    searchAdminUsers(client, { term, limit: PER_GROUP }),
    listAdminPosts(client, { term, limit: PER_GROUP, sort: 'newest' }),
    // A word finds a creation only by model or error, which is what the
    // Generations page is for; here it is an id copied from somewhere.
    UUID_PATTERN.test(term) ? listAdminGenerations(client, { term, limit: PER_GROUP }) : { generations: [] },
  ]);
  const people = await loadAdminPeople(client, [
    ...posts.posts.map((post) => post.userId),
    ...generations.generations.map((generation) => generation.userId),
  ]);

  return {
    people: users.users.map((user) => ({
      id: user.id,
      title: user.displayName || (user.isGuest ? 'Guest' : 'No name set'),
      detail: [user.username ? `@${user.username}` : null, user.isGuest ? 'Guest' : null, term.indexOf('@') > 0 ? user.email : null]
        .filter(Boolean).join(' · '),
      href: `/admin/users/${user.id}`,
    })),
    posts: posts.posts.map((post) => ({
      id: post.id,
      title: adminPostName(post),
      detail: `By ${personName(people.get(post.userId))}`,
      href: `/admin/posts?q=${post.id}`,
    })),
    generations: generations.generations.map((generation) => ({
      id: generation.id,
      title: generation.model ?? 'Unknown model',
      detail: `By ${personName(generation.userId ? people.get(generation.userId) : undefined)}`,
      href: `/admin/generations?q=${generation.id}`,
    })),
  };
}
