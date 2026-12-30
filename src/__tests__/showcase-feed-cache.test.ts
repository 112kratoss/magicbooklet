import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const cacheMocks = vi.hoisted(() => ({
  revalidateTag: vi.fn(),
  logBackendError: vi.fn(),
}));

vi.mock('next/cache', () => ({
  revalidateTag: cacheMocks.revalidateTag,
  unstable_cache: (read: unknown) => read,
}));
vi.mock('@/lib/backend-logger', () => ({ logBackendError: cacheMocks.logBackendError }));

import { MARKETPLACE_RESOURCE_LIST_CACHE_TAG } from '@/lib/marketplace-resource-list-cache';
import {
  PUBLIC_PAGE_CACHE_TAG,
  PUBLIC_PAGE_REFRESH_TAG,
  publicCreatorHandleTag,
  publicCreatorPageTag,
  publicPostArrivalTag,
  publicPostPageTag,
  STUDIO_TEMPLATE_SWITCHES_CACHE_TAG,
} from '@/lib/public-page-cache';
import {
  invalidateShowcaseFeedAndRefreshEveryPage,
  invalidateShowcaseFeedAndRefreshPostPages,
  invalidateShowcaseFeedCache,
  invalidateShowcaseFeedCacheOnly,
  invalidateStudioTemplatePages,
  refreshShowcaseFeedsInBackground,
  REMIX_PAGE_REFRESH_LIMIT,
  SHOWCASE_FEED_CACHE_TAG,
  SHOWCASE_FEED_REFRESH_TAG,
} from '@/lib/showcase-feed-cache';

const AT_ONCE = { expire: 0 };
const IN_THE_BACKGROUND = 'max';

/** The remix lookup the post-pages refresh makes: the posts whose credit names the post. */
function remixesClient(answer: { data?: Array<{ id: string; user_id: string | null }> | null; error?: unknown; throws?: boolean }) {
  const calls: Array<{ table: string; columns: string; filter: [string, unknown]; limit: number; signal: boolean }> = [];
  const client = {
    from(table: string) {
      return {
        select(columns: string) {
          return {
            eq(column: string, value: unknown) {
              return {
                limit(limit: number) {
                  return {
                    abortSignal(signal: AbortSignal) {
                      calls.push({ table, columns, filter: [column, value], limit, signal: signal instanceof AbortSignal });
                      if (answer.throws) throw new Error('network down');
                      return Promise.resolve({ data: answer.data ?? null, error: answer.error ?? null });
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

const post = { postId: 'POST-1', generationId: 'gen-1', creatorId: 'creator-1' };

describe('showcase feed cache', () => {
  beforeEach(() => {
    cacheMocks.revalidateTag.mockClear();
    cacheMocks.logBackendError.mockClear();
  });

  it('expires the feed and every cached public page at once for a removal', () => {
    invalidateShowcaseFeedCache();

    expect(cacheMocks.revalidateTag.mock.calls).toEqual([
      [SHOWCASE_FEED_CACHE_TAG, AT_ONCE],
      [PUBLIC_PAGE_CACHE_TAG, AT_ONCE],
    ]);
  });

  // A block or a report: the pages draw none of it, so every cached page stays.
  // (The hourly maintenance refreshes in the background, below.)
  it('expires the feed tag alone for a change only the feeds show', () => {
    invalidateShowcaseFeedCacheOnly();

    expect(cacheMocks.revalidateTag.mock.calls).toEqual([
      [SHOWCASE_FEED_CACHE_TAG, AT_ONCE],
    ]);
  });

  it('refreshes the feeds in the background for their hourly maintenance, through a tag of its own', () => {
    refreshShowcaseFeedsInBackground();

    // Never the feed tag removals expire at once: one tag, one profile.
    expect(cacheMocks.revalidateTag.mock.calls).toEqual([
      [SHOWCASE_FEED_REFRESH_TAG, IN_THE_BACKGROUND],
    ]);
  });

  it("has the studio's template pages drawn again at once, and leaves the feeds and the other pages", () => {
    invalidateStudioTemplatePages();

    expect(cacheMocks.revalidateTag.mock.calls).toEqual([
      [STUDIO_TEMPLATE_SWITCHES_CACHE_TAG, AT_ONCE],
    ]);
  });

  describe('a change to one post', () => {
    // An addition or an edit takes nothing out of view: the next visitor of `/`
    // and Explore is answered from the cache while the feeds are drawn again
    // behind them (speed remeasure, 2026-11-24: a cold `/` after every publish).
    it("refreshes the feeds, the post's pages, its creator's and the storefront in the background", async () => {
      const { client, calls } = remixesClient({ data: [] });

      await invalidateShowcaseFeedAndRefreshPostPages(client, { ...post, arrived: false });

      expect(cacheMocks.revalidateTag.mock.calls).toEqual([
        [SHOWCASE_FEED_REFRESH_TAG, IN_THE_BACKGROUND],
        [publicPostPageTag('post-1'), IN_THE_BACKGROUND],
        // The creation's id is a legacy address of the same page.
        [publicPostPageTag('gen-1'), IN_THE_BACKGROUND],
        [publicCreatorPageTag('creator-1'), IN_THE_BACKGROUND],
        [MARKETPLACE_RESOURCE_LIST_CACHE_TAG, IN_THE_BACKGROUND],
      ]);
      // Never a removal tag, and never every page: the change names its pages.
      expect(cacheMocks.revalidateTag).not.toHaveBeenCalledWith(SHOWCASE_FEED_CACHE_TAG, expect.anything());
      expect(cacheMocks.revalidateTag).not.toHaveBeenCalledWith(PUBLIC_PAGE_CACHE_TAG, expect.anything());
      expect(cacheMocks.revalidateTag).not.toHaveBeenCalledWith(PUBLIC_PAGE_REFRESH_TAG, expect.anything());
      expect(calls).toEqual([{
        table: 'posts',
        columns: 'id, user_id',
        filter: ['remix_parent_post_id', 'POST-1'],
        limit: REMIX_PAGE_REFRESH_LIMIT + 1,
        signal: true,
      }]);
    });

    it('drops the not-found a post coming into view may have left on its page, at once', async () => {
      const { client } = remixesClient({ data: [] });

      await invalidateShowcaseFeedAndRefreshPostPages(client, { ...post, arrived: true });

      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(publicPostArrivalTag('post-1'), AT_ONCE);
      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(publicPostArrivalTag('gen-1'), AT_ONCE);
      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(publicPostPageTag('post-1'), IN_THE_BACKGROUND);
      // A new post on `/` may wait one visit: nothing is taken out of view.
      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(SHOWCASE_FEED_REFRESH_TAG, IN_THE_BACKGROUND);
      expect(cacheMocks.revalidateTag).not.toHaveBeenCalledWith(SHOWCASE_FEED_CACHE_TAG, expect.anything());
    });

    // The replaced files are deleted with the edit: one stale serve of the
    // post's own page would draw them broken. Its cards elsewhere still wait
    // for the background refresh.
    it('draws the post\'s own page and the feeds again at once when the change deleted media it drew', async () => {
      const { client } = remixesClient({ data: [] });

      await invalidateShowcaseFeedAndRefreshPostPages(client, { ...post, arrived: false, mediaRemoved: true });

      // The feeds' cards draw the same files: a stale serve of `/` would too.
      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(SHOWCASE_FEED_CACHE_TAG, AT_ONCE);
      expect(cacheMocks.revalidateTag).not.toHaveBeenCalledWith(SHOWCASE_FEED_REFRESH_TAG, expect.anything());

      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(publicPostArrivalTag('post-1'), AT_ONCE);
      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(publicPostArrivalTag('gen-1'), AT_ONCE);
      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(publicCreatorPageTag('creator-1'), IN_THE_BACKGROUND);
      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(MARKETPLACE_RESOURCE_LIST_CACHE_TAG, IN_THE_BACKGROUND);
      expect(cacheMocks.revalidateTag).not.toHaveBeenCalledWith(PUBLIC_PAGE_CACHE_TAG, expect.anything());
    });

    // A project's editor goes back to the project's page: served from the cache
    // once more, it showed the shots as they were before the save.
    it('draws the page its author returns to again at once, and nothing else because of it', async () => {
      const { client } = remixesClient({ data: [] });

      await invalidateShowcaseFeedAndRefreshPostPages(client, { ...post, arrived: false, authorReturnsToPage: true });

      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(publicPostArrivalTag('post-1'), AT_ONCE);
      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(publicCreatorPageTag('creator-1'), IN_THE_BACKGROUND);
      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(SHOWCASE_FEED_REFRESH_TAG, IN_THE_BACKGROUND);
      expect(cacheMocks.revalidateTag).not.toHaveBeenCalledWith(SHOWCASE_FEED_CACHE_TAG, expect.anything());
      expect(cacheMocks.revalidateTag).not.toHaveBeenCalledWith(PUBLIC_PAGE_CACHE_TAG, expect.anything());
    });

    // A listed post's words edited (a phone number out of a title): every cached
    // card draws them, so the feeds are drawn again at once (review of #918).
    // Its pages still refresh in the background, as before this change.
    it('expires the feeds at once when the change edited words a feed card draws', async () => {
      const { client } = remixesClient({ data: [] });

      await invalidateShowcaseFeedAndRefreshPostPages(client, { ...post, arrived: false, feedTextChanged: true });

      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(SHOWCASE_FEED_CACHE_TAG, AT_ONCE);
      expect(cacheMocks.revalidateTag).not.toHaveBeenCalledWith(SHOWCASE_FEED_REFRESH_TAG, expect.anything());
      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(publicPostPageTag('post-1'), IN_THE_BACKGROUND);
      expect(cacheMocks.revalidateTag).not.toHaveBeenCalledWith(publicPostArrivalTag('post-1'), expect.anything());
    });

    it('refreshes the pages of the remixes that credit the post, and their creators', async () => {
      const { client } = remixesClient({ data: [
        { id: 'remix-1', user_id: 'remixer-1' },
        { id: 'remix-2', user_id: null },
      ] });

      await invalidateShowcaseFeedAndRefreshPostPages(client, { ...post, arrived: false });

      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(publicPostPageTag('remix-1'), IN_THE_BACKGROUND);
      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(publicCreatorPageTag('remixer-1'), IN_THE_BACKGROUND);
      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(publicPostPageTag('remix-2'), IN_THE_BACKGROUND);
      expect(cacheMocks.revalidateTag).not.toHaveBeenCalledWith(PUBLIC_PAGE_REFRESH_TAG, expect.anything());
    });

    it.each([
      ['the lookup fails', { error: { message: 'boom' } }],
      ['the lookup throws', { throws: true }],
      ['the remixes are too many to name', {
        data: Array.from({ length: REMIX_PAGE_REFRESH_LIMIT + 1 }, (_, index) => ({ id: `remix-${index}`, user_id: null })),
      }],
    ])('refreshes every page in the background when %s', async (_name, answer) => {
      const { client } = remixesClient(answer);

      await expect(invalidateShowcaseFeedAndRefreshPostPages(client, { ...post, arrived: false })).resolves.toBeUndefined();

      expect(cacheMocks.revalidateTag).toHaveBeenCalledWith(PUBLIC_PAGE_REFRESH_TAG, IN_THE_BACKGROUND);
      expect(cacheMocks.revalidateTag).not.toHaveBeenCalledWith(PUBLIC_PAGE_CACHE_TAG, expect.anything());
      expect(cacheMocks.revalidateTag).not.toHaveBeenCalledWith(publicPostPageTag('remix-0'), expect.anything());
    });

    it('looks for no remix of a post this change made', async () => {
      const { client, calls } = remixesClient({ data: [] });

      await invalidateShowcaseFeedAndRefreshPostPages(client, {
        postId: 'post-new',
        creatorId: 'creator-1',
        arrived: true,
        isNew: true,
      });

      expect(calls).toEqual([]);
      expect(cacheMocks.revalidateTag.mock.calls).toEqual([
        [SHOWCASE_FEED_REFRESH_TAG, IN_THE_BACKGROUND],
        [publicPostPageTag('post-new'), IN_THE_BACKGROUND],
        [publicPostArrivalTag('post-new'), AT_ONCE],
        [publicCreatorPageTag('creator-1'), IN_THE_BACKGROUND],
        [MARKETPLACE_RESOURCE_LIST_CACHE_TAG, IN_THE_BACKGROUND],
      ]);
    });
  });

  describe('a change whose pages cannot be named', () => {
    it('refreshes the feeds, the storefront and every public page in the background', () => {
      invalidateShowcaseFeedAndRefreshEveryPage();

      expect(cacheMocks.revalidateTag.mock.calls).toEqual([
        [SHOWCASE_FEED_REFRESH_TAG, IN_THE_BACKGROUND],
        [PUBLIC_PAGE_REFRESH_TAG, IN_THE_BACKGROUND],
        // The storefront's first pages carry the feed tag, which this no longer expires.
        [MARKETPLACE_RESOURCE_LIST_CACHE_TAG, IN_THE_BACKGROUND],
      ]);
    });

    // A profile photo replaced (its old file is deleted) or taken off: the
    // feeds' cards draw it, so they are drawn again at once.
    it('expires the feeds at once when the change took media out', () => {
      invalidateShowcaseFeedAndRefreshEveryPage({ mediaRemoved: true });

      expect(cacheMocks.revalidateTag.mock.calls).toEqual([
        [SHOWCASE_FEED_CACHE_TAG, AT_ONCE],
        [PUBLIC_PAGE_REFRESH_TAG, IN_THE_BACKGROUND],
        [MARKETPLACE_RESOURCE_LIST_CACHE_TAG, IN_THE_BACKGROUND],
      ]);
    });

    // A display name or handle changed is drawn on every card of the creator's.
    it('expires the feeds at once when a profile change edited words a feed card draws', () => {
      invalidateShowcaseFeedAndRefreshEveryPage({ feedTextChanged: true });

      expect(cacheMocks.revalidateTag.mock.calls).toEqual([
        [SHOWCASE_FEED_CACHE_TAG, AT_ONCE],
        [PUBLIC_PAGE_REFRESH_TAG, IN_THE_BACKGROUND],
        [MARKETPLACE_RESOURCE_LIST_CACHE_TAG, IN_THE_BACKGROUND],
      ]);
    });

    it('drops at once the not-found of a post brought back and of a handle just taken', () => {
      invalidateShowcaseFeedAndRefreshEveryPage({ postIds: ['post-1'], handles: ['@New.Name', '   '] });

      expect(cacheMocks.revalidateTag.mock.calls).toEqual([
        [SHOWCASE_FEED_REFRESH_TAG, IN_THE_BACKGROUND],
        [PUBLIC_PAGE_REFRESH_TAG, IN_THE_BACKGROUND],
        [MARKETPLACE_RESOURCE_LIST_CACHE_TAG, IN_THE_BACKGROUND],
        [publicPostArrivalTag('post-1'), AT_ONCE],
        [publicCreatorHandleTag('new.name'), AT_ONCE],
      ]);
    });
  });

  // Next keeps one stale time and one expiry per tag: a later 'max' moves an
  // earlier { expire: 0 }'s expiry a year out, and a page drawn before a
  // removal and not visited since would then be served once more. So no tag
  // is ever expired both ways.
  it('expires each tag with one profile only, across every kind of change', async () => {
    const { client } = remixesClient({ data: [{ id: 'remix-1', user_id: 'remixer-1' }] });
    invalidateShowcaseFeedCache();
    invalidateShowcaseFeedCacheOnly();
    refreshShowcaseFeedsInBackground();
    await invalidateShowcaseFeedAndRefreshPostPages(client, { ...post, arrived: true });
    await invalidateShowcaseFeedAndRefreshPostPages(client, { ...post, arrived: false, mediaRemoved: true });
    await invalidateShowcaseFeedAndRefreshPostPages(remixesClient({ error: { message: 'boom' } }).client, { ...post, arrived: false });
    invalidateShowcaseFeedAndRefreshEveryPage({ postIds: ['post-1'], handles: ['someone'] });
    invalidateShowcaseFeedAndRefreshEveryPage({ mediaRemoved: true });
    invalidateShowcaseFeedAndRefreshEveryPage({ feedTextChanged: true });
    await invalidateShowcaseFeedAndRefreshPostPages(client, { ...post, arrived: false, feedTextChanged: true });

    const profilesByTag = new Map<string, Set<string>>();
    for (const [tag, profile] of cacheMocks.revalidateTag.mock.calls as Array<[string, unknown]>) {
      const kind = profile === IN_THE_BACKGROUND ? 'background' : JSON.stringify(profile) === JSON.stringify(AT_ONCE) ? 'at once' : `other ${JSON.stringify(profile)}`;
      profilesByTag.set(tag, new Set([...(profilesByTag.get(tag) ?? []), kind]));
    }
    for (const [tag, kinds] of profilesByTag) {
      expect([tag, [...kinds]]).toEqual([tag, [expect.stringMatching(/^(background|at once)$/)]]);
    }
    expect(profilesByTag.get(PUBLIC_PAGE_CACHE_TAG)).toEqual(new Set(['at once']));
    expect(profilesByTag.get(PUBLIC_PAGE_REFRESH_TAG)).toEqual(new Set(['background']));
    expect(profilesByTag.get(SHOWCASE_FEED_CACHE_TAG)).toEqual(new Set(['at once']));
    expect(profilesByTag.get(SHOWCASE_FEED_REFRESH_TAG)).toEqual(new Set(['background']));
    expect(profilesByTag.get(MARKETPLACE_RESOURCE_LIST_CACHE_TAG)).toEqual(new Set(['background']));
  });
});

describe('the cached feed reads', () => {
  it('each carry the background refresh tag beside the feed tag, so the hourly maintenance reaches them', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const reads: Array<[string, number]> = [
      ['src/lib/anonymous-home-data.ts', 2],
      ['src/lib/home-shelf-server.ts', 1],
      ['src/lib/showcase-feed.ts', 2],
    ];
    for (const [file, count] of reads) {
      const source = readFileSync(join(process.cwd(), file), 'utf8');
      expect(source.split('tags: [SHOWCASE_FEED_CACHE_TAG, SHOWCASE_FEED_REFRESH_TAG]').length - 1, file).toBe(count);
      expect(source, file).not.toContain('tags: [SHOWCASE_FEED_CACHE_TAG]');
    }
  });
});
