import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';

import { adminPostName, listAdminPosts, loadAdminPostTitles } from '@/lib/admin-posts-service';

const OWNER = '20000000-0000-4000-8000-000000000002';
const POST = '10000000-0000-4000-8000-000000000001';

/** Answers `rows` to the list and `media` to the read of first items; writes the list's filters down. */
function client(rows: Array<Record<string, unknown>>, asked: string[] = [], media: Record<string, unknown> = {}) {
  return {
    from: () => {
      let firstItems = false;
      const builder: Record<string, unknown> = {};
      for (const method of ['in', 'eq', 'neq', 'gt', 'is', 'not', 'or', 'gte', 'order']) {
        builder[method] = (...args: unknown[]) => {
          if (!firstItems) asked.push(`${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`);
          return builder;
        };
      }
      builder.select = (columns: string) => {
        firstItems = columns.includes('post_media(');
        return builder;
      };
      builder.range = () => Promise.resolve({ data: rows, error: null, count: rows.length, status: 200 });
      builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve);
      builder.limit = () => Promise.resolve({
        data: rows.map((row) => ({ id: row.id, post_media: media[String(row.id)] ? [media[String(row.id)]] : [] })), error: null,
      });
      return builder;
    },
    storage: { from: () => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: `https://public.example/${path}` } }) }) },
  } as unknown as SupabaseClient;
}

const filtersOf = (asked: string[]) => asked.filter((call) => !call.startsWith('order('));

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: POST, user_id: OWNER, title: 'Kung fu cats', category: 'image', post_format: 'media', visibility: 'public',
    review_status: 'visible', archived_at: null, is_nsfw: false, on_show: true, generation_id: null, output_url: null,
    report_count: 2, save_count: 3, view_count: 40, comment_count: 1, created_at: '2026-12-20T10:00:00.000Z',
    ...overrides,
  };
}

describe('the console’s list of posts', () => {
  it('reads a post with its first item’s picture', async () => {
    const { posts } = await listAdminPosts(client(
      [row()],
      [],
      { [POST]: { media_kind: 'image', storage_path: 'full.png', preview_storage_path: 'preview.webp', thumb_storage_path: 'thumb.webp' } },
    ));

    expect(posts).toEqual([expect.objectContaining({
      id: POST, userId: OWNER, title: 'Kung fu cats', titleCovered: false, reportCount: 2, saveCount: 3, viewCount: 40, commentCount: 1,
      thumb: { state: 'shown', kind: 'image', url: 'https://public.example/thumb.webp', blur: null },
    })]);
  });

  // A private creation's post is titled with the opening words of its prompt, so the list that covered
  // the picture printed what it was of.
  it('keeps back the title of a post its creator does not have public, and says so', async () => {
    const titles = async (...rows: Array<Record<string, unknown>>) => (await listAdminPosts(client(rows))).posts;
    const covered = await titles(
      row({ visibility: 'private', on_show: false }),
      row({ visibility: 'unlisted', on_show: false }),
      row({ archived_at: '2026-12-21T00:00:00.000Z', on_show: false }),
    );

    for (const post of covered) {
      expect(post).toMatchObject({ title: null, titleCovered: true });
      expect(JSON.stringify(post)).not.toContain('Kung fu');
    }
    expect(covered.map(adminPostName)).toEqual(['Private post', 'Link-only post', 'Archived post']);

    // One moderation holds keeps its title: it is how the operator tells it from the rest.
    const [hidden, untitled] = await titles(
      row({ review_status: 'hidden', on_show: false }), row({ id: 'b', title: '' }),
    );
    expect(hidden).toMatchObject({ title: 'Kung fu cats', titleCovered: false, thumb: { state: 'covered', url: null } });
    expect(adminPostName(hidden)).toBe('Kung fu cats');
    expect(adminPostName(untitled)).toBe('Untitled post');
  });

  it('covers the same titles where only titles are read', async () => {
    const titles = await loadAdminPostTitles(client([row(), row({ id: 'b', visibility: 'private' })]), [POST, 'b']);

    expect([...titles]).toEqual([
      [POST, { title: 'Kung fu cats', titleCovered: false, visibility: 'public', archivedAt: null }],
      ['b', { title: null, titleCovered: true, visibility: 'private', archivedAt: null }],
    ]);
  });

  it('turns each filter into the columns it means', async () => {
    const filters = async (options: Parameters<typeof listAdminPosts>[1]) => {
      const asked: string[] = [];
      await listAdminPosts(client([], asked), options);
      return filtersOf(asked);
    };

    expect(await filters({ state: 'private' })).toEqual(['eq("visibility","private")', 'is("archived_at",null)']);
    // Public and link only are the ones people can reach.
    expect(await filters({ state: 'public' }))
      .toEqual(['eq("visibility","public")', 'is("archived_at",null)', 'eq("review_status","visible")']);
    expect(await filters({ state: 'unlisted' }))
      .toEqual(['eq("visibility","unlisted")', 'is("archived_at",null)', 'eq("review_status","visible")']);
    // What moderation holds, hidden or awaiting review, whatever its creator chose: once one filter called
    // Hidden listed the private ones.
    expect(await filters({ state: 'hidden' })).toEqual(['neq("review_status","visible")']);
    expect(await filters({ state: 'reported' })).toEqual(['gt("report_count",0)']);
    expect(await filters({ state: 'archived' })).toEqual(['not("archived_at","is",null)']);
    expect(await filters({ origin: 'here' })).toEqual(['in("source_kind",["magicbooklet","emptybooklet","ugc_copy"])']);
    expect(await filters({ origin: 'elsewhere' })).toEqual(['eq("source_kind","external")']);
    expect(await filters({ userIds: [OWNER], kind: 'text', since: '2026-12-01T00:00:00.000Z' }))
      .toEqual([`in("user_id",["${OWNER}"])`, 'eq("category","text")', 'gte("created_at","2026-12-01T00:00:00.000Z")']);
  });

  it('leaves out what our own accounts posted only when asked, and after every cheaper filter', async () => {
    const asked: string[] = [];
    await listAdminPosts(client([], asked), { withoutOwn: true, state: 'reported', kind: 'image', term: 'cat', sort: 'views' });
    expect(filtersOf(asked).at(-1)).toBe('not("admin_is_own","is",true)');
    expect(filtersOf(asked)).toHaveLength(4);

    asked.length = 0;
    await listAdminPosts(client([], asked), { withoutOwn: false });
    expect(filtersOf(asked)).toEqual([]);
  });

  it('sorts by what was asked, newest first among equals', async () => {
    const orders = async (sort?: 'newest' | 'views' | 'reports') => {
      const asked: string[] = [];
      await listAdminPosts(client([], asked), { sort });
      return asked.filter((call) => call.startsWith('order(')).map((call) => call.split('"')[1]);
    };

    expect(await orders()).toEqual(['created_at', 'id']);
    expect(await orders('newest')).toEqual(['created_at', 'id']);
    expect(await orders('views')).toEqual(['view_count', 'created_at', 'id']);
    expect(await orders('reports')).toEqual(['report_count', 'created_at', 'id']);
  });

  it('finds one by the title its row prints, never by words it keeps back', async () => {
    const asked: string[] = [];
    await listAdminPosts(client([], asked), { term: 'cat' });

    expect(JSON.parse(filtersOf(asked)[0].slice(3, -1))).toBe([
      'and(title.ilike."*cat*",visibility.eq.public,archived_at.is.null)',
      'and(description.ilike."*cat*",admin_on_show.is.true)',
      'and(body.ilike."*cat*",admin_on_show.is.true)',
    ].join(','));
  });

  it('reads an id as an id: of a post, its creator or its creation', async () => {
    const asked: string[] = [];
    await listAdminPosts(client([], asked), { term: OWNER });

    expect(filtersOf(asked)).toEqual([`or("id.eq.${OWNER},user_id.eq.${OWNER},generation_id.eq.${OWNER}")`]);
  });
});
