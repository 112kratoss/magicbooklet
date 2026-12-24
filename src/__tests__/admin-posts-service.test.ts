import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';

import { listAdminPosts } from '@/lib/admin-posts-service';

const OWNER = '20000000-0000-4000-8000-000000000002';
const POST = '10000000-0000-4000-8000-000000000001';

/** Answers `rows` to the list and `media` to the read of first items; writes the list's filters down. */
function client(rows: Array<Record<string, unknown>>, asked: string[] = [], media: Record<string, unknown> = {}) {
  return {
    from: () => {
      let firstItems = false;
      const builder: Record<string, unknown> = {};
      for (const method of ['in', 'eq', 'gt', 'is', 'not', 'or', 'gte', 'order']) {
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
      builder.limit = () => Promise.resolve({
        data: rows.map((row) => ({ id: row.id, post_media: media[String(row.id)] ? [media[String(row.id)]] : [] })), error: null,
      });
      return builder;
    },
    storage: { from: () => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: `https://public.example/${path}` } }) }) },
  } as unknown as SupabaseClient;
}

const filtersOf = (asked: string[]) => asked.filter((call) => !call.startsWith('order('));

describe('the console’s list of posts', () => {
  it('reads a post with its first item’s picture', async () => {
    const { posts } = await listAdminPosts(client(
      [{
        id: POST, user_id: OWNER, title: 'Kung fu cats', category: 'image', post_format: 'media', visibility: 'public',
        review_status: 'visible', archived_at: null, tombstoned_at: null, is_nsfw: false, report_count: 2, save_count: 3,
        view_count: 40, comment_count: 1, created_at: '2026-12-20T10:00:00.000Z',
      }],
      [],
      { [POST]: { media_kind: 'image', storage_path: 'full.png', preview_storage_path: 'preview.webp', thumb_storage_path: 'thumb.webp' } },
    ));

    expect(posts).toEqual([expect.objectContaining({
      id: POST, userId: OWNER, title: 'Kung fu cats', reportCount: 2, saveCount: 3, viewCount: 40, commentCount: 1,
      thumb: { state: 'shown', kind: 'image', url: 'https://public.example/thumb.webp', blur: null },
    })]);
  });

  it('turns each filter into the columns it means', async () => {
    const filters = async (options: Parameters<typeof listAdminPosts>[1]) => {
      const asked: string[] = [];
      await listAdminPosts(client([], asked), options);
      return filtersOf(asked);
    };

    expect(await filters({ state: 'private' })).toEqual(['eq("visibility","private")', 'is("archived_at",null)']);
    // What moderation hid, whatever its creator chose: once one filter called Hidden listed the private ones.
    expect(await filters({ state: 'hidden' })).toEqual(['eq("review_status","hidden")']);
    expect(await filters({ state: 'reported' })).toEqual(['gt("report_count",0)']);
    expect(await filters({ state: 'archived' })).toEqual(['not("archived_at","is",null)']);
    expect(await filters({ origin: 'here' })).toEqual(['in("source_kind",["magicbooklet","emptybooklet","ugc_copy"])']);
    expect(await filters({ origin: 'elsewhere' })).toEqual(['eq("source_kind","external")']);
    expect(await filters({ userIds: [OWNER], kind: 'text', since: '2026-12-01T00:00:00.000Z' }))
      .toEqual([`in("user_id",["${OWNER}"])`, 'eq("category","text")', 'gte("created_at","2026-12-01T00:00:00.000Z")']);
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

  it('finds one not on show by the title its row prints, never by the words it keeps back', async () => {
    const asked: string[] = [];
    await listAdminPosts(client([], asked), { term: 'cat' });

    const words = JSON.parse(filtersOf(asked)[0].slice(3, -1)) as string;
    const onShow = 'visibility.in.(public,unlisted),review_status.eq.visible,archived_at.is.null,tombstoned_at.is.null,is_nsfw.not.is.true';
    expect(words).toBe(`title.ilike."*cat*",and(${onShow},description.ilike."*cat*"),and(${onShow},body.ilike."*cat*")`);
  });

  it('reads an id as an id: of a post, its creator or its creation', async () => {
    const asked: string[] = [];
    await listAdminPosts(client([], asked), { term: OWNER });

    expect(filtersOf(asked)).toEqual([`or("id.eq.${OWNER},user_id.eq.${OWNER},generation_id.eq.${OWNER}")`]);
  });
});
