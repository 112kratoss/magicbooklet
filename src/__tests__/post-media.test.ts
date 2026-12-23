import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { loadPostMediaItemsMap, splitProjectMedia } from '@/lib/post-media';
import { resolvePostMediaUrl } from '@/lib/posts-server';

describe('post media summaries', () => {
  it('signs only storage owned by the persisted post owner', async () => {
    const createSignedUrl = vi.fn(async (filePath: string) => ({
      data: { signedUrl: `https://signed.example.test/${filePath}` },
      error: null,
    }));
    const supabase = {
      storage: {
        from: vi.fn(() => ({ createSignedUrl })),
      },
    };

    await expect(resolvePostMediaUrl(supabase as never, {
      showcase_asset_path: null,
      output_url: 'generated_images/owner-1/canonical.png',
      user_id: 'owner-1',
    })).resolves.toBe('https://signed.example.test/owner-1/canonical.png');

    for (const outputUrl of [
      'generated_images/foreign-owner/private.png',
      'generated_images/owner-1%252fforeign-owner/private.png',
    ]) {
      createSignedUrl.mockClear();
      await expect(resolvePostMediaUrl(supabase as never, {
        showcase_asset_path: null,
        output_url: outputUrl,
        user_id: 'owner-1',
      })).resolves.toBeNull();
      expect(createSignedUrl).not.toHaveBeenCalled();
    }
  });

  // 02-4: a creation made as a guest before registering is published as the
  // account, but a private post of it keeps the generation's file, which stays
  // in the guest's folder.
  it('signs a file kept in the folder of a guest linked to the post owner, and no one else’s', async () => {
    const createSignedUrl = vi.fn(async (filePath: string) => ({
      data: { signedUrl: `https://signed.example.test/${filePath}` },
      error: null,
    }));
    // Asked for the guests merged into the post owner: guest-1 is one.
    const linkedLookup = vi.fn<(column: string, ownerId: string) => Promise<{ data: Array<{ id: string }>; error: null }>>(
      async () => ({ data: [{ id: 'guest-1' }], error: null }),
    );
    const supabase = {
      from: vi.fn(() => ({ select: () => ({ eq: linkedLookup }) })),
      storage: { from: vi.fn(() => ({ createSignedUrl })) },
    };
    const privatePost = (outputUrl: string) => resolvePostMediaUrl(supabase as never, {
      showcase_asset_path: null,
      output_url: outputUrl,
      user_id: 'owner-1',
    });

    await expect(privatePost('generated_images/guest-1/made-as-guest.png'))
      .resolves.toBe('https://signed.example.test/guest-1/made-as-guest.png');
    expect(supabase.from).toHaveBeenCalledWith('profiles');
    expect(linkedLookup).toHaveBeenCalledWith('merged_into_user_id', 'owner-1');

    for (const outputUrl of [
      'generated_images/stranger-1/private.png',
      'generated_images/guest-1%252fstranger-1/private.png',
    ]) {
      createSignedUrl.mockClear();
      await expect(privatePost(outputUrl)).resolves.toBeNull();
      expect(createSignedUrl).not.toHaveBeenCalled();
    }

    // The owner's own file needs no lookup.
    supabase.from.mockClear();
    await expect(privatePost('generated_images/owner-1/own.png'))
      .resolves.toBe('https://signed.example.test/owner-1/own.png');
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('keeps HTTPS provider media but rejects ownerless storage references', async () => {
    const supabase = { storage: { from: vi.fn() } };

    await expect(resolvePostMediaUrl(supabase as never, {
      showcase_asset_path: null,
      output_url: 'https://provider.example.test/output.png',
      user_id: null,
    })).resolves.toBe('https://provider.example.test/output.png');
    await expect(resolvePostMediaUrl(supabase as never, {
      showcase_asset_path: null,
      output_url: 'generated_images/owner-1/output.png',
      user_id: null,
    })).resolves.toBeNull();
    expect(supabase.storage.from).not.toHaveBeenCalled();
  });

  it('uses the related persisted post owner for gallery external storage', async () => {
    let selectedColumns = '';
    const rows = [{
      id: 'media-foreign',
      post_id: 'post-1',
      storage_path: null,
      external_url: 'generated_images/foreign-owner/private.png',
      media_kind: 'image',
      content_type: 'image/png',
      original_name: 'private.png',
      width: null,
      height: null,
      duration_seconds: null,
      sort_order: 0,
      posts: { user_id: 'owner-1' },
    }];
    const query = {
      select(columns: string) { selectedColumns = columns; return query; },
      in() { return query; },
      lt() { return query; },
      order() { return Promise.resolve({ data: rows, error: null }); },
    };
    const createSignedUrl = vi.fn();
    const supabase = {
      // Asked whether the foreign folder belongs to a guest linked to the post owner: it does not.
      from: (table: string) => (table === 'profiles'
        ? { select: () => ({ eq: async () => ({ data: [], error: null }) }) }
        : query),
      storage: { from: vi.fn(() => ({ createSignedUrl })) },
    };

    const result = await loadPostMediaItemsMap(supabase as never, ['post-1']);

    expect(result.get('post-1')).toEqual([]);
    expect(selectedColumns).toContain('posts!inner(user_id)');
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it('exposes optional preview URLs alongside original media', async () => {
    const rows = [{
      id: 'media-1',
      post_id: 'post-1',
      media_key: 'proof-cover',
      storage_path: 'posts/post-1/original.jpg',
      preview_storage_path: 'posts/post-1/original.preview.webp',
      external_url: null,
      media_kind: 'image',
      content_type: 'image/jpeg',
      original_name: 'original.jpg',
      width: 1200,
      height: 800,
      duration_seconds: null,
      sort_order: 0,
    }];
    const query = {
      select() {
        return query;
      },
      in() {
        return query;
      },
      lt() {
        return query;
      },
      order() {
        return Promise.resolve({ data: rows, error: null });
      },
    };
    const supabase = {
      from: () => query,
      storage: {
        from: () => ({
          getPublicUrl: (path: string) => ({
            data: { publicUrl: `https://cdn.example.com/${path}` },
          }),
        }),
      },
    };

    const result = await loadPostMediaItemsMap(supabase as never, ['post-1']);

    expect(result.get('post-1')?.[0]).toMatchObject({
      mediaKey: 'proof-cover',
      url: 'https://cdn.example.com/posts/post-1/original.jpg',
      previewUrl: 'https://cdn.example.com/posts/post-1/original.preview.webp',
      width: 1200,
      height: 800,
    });
  });

  it('serves the display rendition an image row records', async () => {
    let selectedColumns = '';
    const rows = [{
      id: 'media-1',
      post_id: 'post-1',
      storage_path: 'posts/post-1/original.jpg',
      preview_storage_path: 'posts/post-1/original.preview.webp',
      display_storage_path: 'posts/post-1/original.display.webp',
      external_url: null,
      media_kind: 'image',
      content_type: 'image/jpeg',
      original_name: 'original.jpg',
      width: 1536,
      height: 2752,
      duration_seconds: null,
      sort_order: 0,
    }];
    const query = {
      select(columns: string) { selectedColumns = columns; return query; },
      in() { return query; },
      lt() { return query; },
      order() { return Promise.resolve({ data: rows, error: null }); },
    };
    const supabase = {
      from: () => query,
      storage: {
        from: () => ({
          getPublicUrl: (storagePath: string) => ({ data: { publicUrl: `https://cdn.example.com/${storagePath}` } }),
        }),
      },
    };

    const result = await loadPostMediaItemsMap(supabase as never, ['post-1']);

    // Without the column in the select, every image opened in the viewer
    // downloaded its original (up to 2.8 MB) instead of the 1440px WebP.
    expect(selectedColumns).toContain('display_storage_path');
    expect(result.get('post-1')?.[0]).toMatchObject({
      url: 'https://cdn.example.com/posts/post-1/original.jpg',
      displayUrl: 'https://cdn.example.com/posts/post-1/original.display.webp',
    });
  });

  describe('public copies of uploaded media', () => {
    const POST = 'b9700000-0000-4000-8000-000000000001';
    const uploadedRow = (publicCopyPaths?: string[]) => ({
      id: 'media-1',
      post_id: POST,
      storage_path: `private-posts/${POST}/0/photo.jpg`,
      preview_storage_path: `private-posts/${POST}/0/photo.preview.0123456789abcdef.webp`,
      display_storage_path: `private-posts/${POST}/0/photo.display.0123456789abcdef.webp`,
      external_url: null,
      media_kind: 'image',
      content_type: 'image/jpeg',
      original_name: 'photo.jpg',
      width: 1200,
      height: 1600,
      duration_seconds: null,
      sort_order: 0,
      ...(publicCopyPaths ? { public_copy_paths: publicCopyPaths } : {}),
    });
    const clientFor = (rows: unknown[], selections: string[] = [], failFirst = false) => {
      const query = {
        select(columns: string) { selections.push(columns); return query; },
        in() { return query; },
      lt() { return query; },
        order() {
          return Promise.resolve(failFirst && selections.length === 1
            ? { data: null, error: { code: '42703', message: 'column post_media.public_copy_paths does not exist' } }
            : { data: rows, error: null });
        },
      };
      return {
        from: () => query,
        storage: {
          from: (bucket: string) => ({
            getPublicUrl: (storagePath: string) => ({ data: { publicUrl: `https://cdn.example.com/${bucket}/${storagePath}` } }),
          }),
        },
      };
    };
    const routed = (path: string) => `/api/media?${new URLSearchParams({ bucket: 'post_media', path })}`;

    it('serves each recorded copy from the CDN and every other private path through /api/media', async () => {
      const selections: string[] = [];
      const supabase = clientFor([uploadedRow([
        `public-posts/${POST}/0/photo.jpg`,
        `public-posts/${POST}/0/photo.preview.0123456789abcdef.webp`,
      ])], selections);

      const item = (await loadPostMediaItemsMap(supabase as never, [POST])).get(POST)?.[0];

      expect(selections[0]).toContain('public_copy_paths');
      expect(item).toMatchObject({
        url: `https://cdn.example.com/showcase_media/public-posts/${POST}/0/photo.jpg`,
        previewUrl: `https://cdn.example.com/showcase_media/public-posts/${POST}/0/photo.preview.0123456789abcdef.webp`,
        // Not copied yet: the authorized route, as before.
        displayUrl: routed(`private-posts/${POST}/0/photo.display.0123456789abcdef.webp`),
      });
      // Keys stay the stored paths, so a client's cache keeps what it holds.
      expect(item?.previewCacheKey).toBe(`private-posts/${POST}/0/photo.preview.0123456789abcdef.webp`);
    });

    it('keeps a post with no recorded copy on /api/media', async () => {
      const item = (await loadPostMediaItemsMap(clientFor([uploadedRow([])]) as never, [POST])).get(POST)?.[0];
      expect(item).toMatchObject({
        url: routed(`private-posts/${POST}/0/photo.jpg`),
        previewUrl: routed(`private-posts/${POST}/0/photo.preview.0123456789abcdef.webp`),
      });
    });

    it('never serves a recorded path that is not the twin of the row\'s own private path', async () => {
      const item = (await loadPostMediaItemsMap(clientFor([uploadedRow([
        'public-posts/b9700000-0000-4000-8000-000000000002/0/photo.jpg',
      ])]) as never, [POST])).get(POST)?.[0];
      expect(item?.url).toBe(routed(`private-posts/${POST}/0/photo.jpg`));
    });

    it('keeps serving media from a database that predates public copies', async () => {
      const selections: string[] = [];
      const item = (await loadPostMediaItemsMap(clientFor([uploadedRow()], selections, true) as never, [POST])).get(POST)?.[0];
      expect(selections).toHaveLength(2);
      expect(selections[1]).not.toContain('public_copy_paths');
      expect(selections[1]).toContain('display_storage_path');
      expect(item?.url).toBe(routed(`private-posts/${POST}/0/photo.jpg`));
    });
  });

  it('keeps serving media from a database that predates display renditions', async () => {
    const selections: string[] = [];
    const rows = [{
      id: 'media-1',
      post_id: 'post-1',
      storage_path: 'posts/post-1/original.jpg',
      external_url: null,
      media_kind: 'image',
      content_type: 'image/jpeg',
      original_name: 'original.jpg',
      width: null,
      height: null,
      duration_seconds: null,
      sort_order: 0,
    }];
    const query = {
      select(columns: string) { selections.push(columns); return query; },
      in() { return query; },
      lt() { return query; },
      order() {
        return Promise.resolve(selections.length === 1
          ? { data: null, error: { code: '42703', message: 'column post_media.display_storage_path does not exist' } }
          : { data: rows, error: null });
      },
    };
    const supabase = {
      from: () => query,
      storage: {
        from: () => ({
          getPublicUrl: (storagePath: string) => ({ data: { publicUrl: `https://cdn.example.com/${storagePath}` } }),
        }),
      },
    };

    const result = await loadPostMediaItemsMap(supabase as never, ['post-1']);

    expect(selections).toHaveLength(2);
    expect(selections[1]).not.toContain('display_storage_path');
    expect(selections[1]).toContain('source_unavailable_at');
    expect(result.get('post-1')?.[0]).toMatchObject({
      url: 'https://cdn.example.com/posts/post-1/original.jpg',
      displayUrl: null,
    });
  });

  // The web reads an item's own renditionUrl, teaserUrl and durationSeconds:
  // the descriptor (`preview`) travels for the app and is not on the web's
  // ShowcaseMediaItem, and Explore's first page leaves it out.
  it('gives a video row the same rendition, teaser and duration as its descriptor', async () => {
    const rows = [{
      id: 'media-video',
      post_id: 'post-1',
      storage_path: 'posts/post-1/clip.mp4',
      preview_storage_path: 'posts/post-1/clip.preview.webp',
      rendition_storage_path: 'posts/post-1/clip.feed.mp4',
      rendition_status: 'ready',
      teaser_storage_path: 'posts/post-1/clip.teaser.mp4',
      external_url: null,
      media_kind: 'video',
      content_type: 'video/mp4',
      original_name: 'clip.mp4',
      width: 720,
      height: 1280,
      duration_seconds: 24,
      sort_order: 0,
    }];
    const query = {
      select() { return query; },
      in() { return query; },
      lt() { return query; },
      order() { return Promise.resolve({ data: rows, error: null }); },
    };
    const supabase = {
      from: () => query,
      storage: {
        from: () => ({
          getPublicUrl: (storagePath: string) => ({ data: { publicUrl: `https://cdn.example.com/${storagePath}` } }),
        }),
      },
    };

    const item = (await loadPostMediaItemsMap(supabase as never, ['post-1'])).get('post-1')?.[0];

    expect(item).toMatchObject({
      renditionUrl: 'https://cdn.example.com/posts/post-1/clip.feed.mp4',
      teaserUrl: 'https://cdn.example.com/posts/post-1/clip.teaser.mp4',
      durationSeconds: 24,
    });
    expect(item?.preview).toMatchObject({
      renditionUrl: item?.renditionUrl,
      teaserUrl: item?.teaserUrl,
      feedStreamUrl: item?.feedStreamUrl,
      durationSeconds: item?.durationSeconds,
    });
  });

  it('supplies a deterministic key for legacy rows', async () => {
    const rows = [{
      id: 'legacy-media',
      post_id: 'post-1',
      storage_path: 'posts/post-1/second.jpg',
      external_url: null,
      media_kind: 'image',
      content_type: 'image/jpeg',
      original_name: 'second.jpg',
      width: null,
      height: null,
      duration_seconds: null,
      sort_order: 1,
    }];
    const query = {
      select() { return query; },
      in() { return query; },
      lt() { return query; },
      order() { return Promise.resolve({ data: rows, error: null }); },
    };
    const supabase = {
      from: () => query,
      storage: {
        from: () => ({
          getPublicUrl: (storagePath: string) => ({ data: { publicUrl: `https://cdn.example.com/${storagePath}` } }),
        }),
      },
    };

    const result = await loadPostMediaItemsMap(supabase as never, ['post-1']);
    expect(result.get('post-1')?.[0]?.mediaKey).toBe('media-2');
  });

  describe('a project', () => {
    const POST_ID = '99999999-9999-4999-8999-999999999999';
    const row = (sortOrder: number, role: 'final_cut' | 'shot' | null, overrides: Record<string, unknown> = {}) => ({
      id: `row-${sortOrder}`, post_id: POST_ID, media_key: `media-${sortOrder}`, storage_path: `private-posts/${POST_ID}/${sortOrder}/a.png`,
      media_kind: 'image', content_type: 'image/png', original_name: 'a.png', width: 10, height: 10, duration_seconds: null,
      sort_order: sortOrder, project_role: role, shot_title: null, posts: { user_id: 'owner-1' }, ...overrides,
    });
    /** Rows as Postgres would answer them: every filter the read asks for is applied. */
    function clientOf(rows: Array<Record<string, unknown>>) {
      const reads: string[] = [];
      const answered: number[] = [];
      const from = () => {
        let matched = rows;
        const query = {
          select(columns: string) { reads.push(columns); return query; },
          in(column: string, values: unknown[]) { matched = matched.filter((entry) => values.includes(entry[column])); return query; },
          eq(column: string, value: unknown) { matched = matched.filter((entry) => entry[column] === value); return query; },
          lt(column: string, value: number) { matched = matched.filter((entry) => Number(entry[column]) < value); return query; },
          not() { matched = []; return query; },
          order() { answered.push(matched.length); return Promise.resolve({ data: matched, error: null }); },
          then<T>(resolve: (answer: { data: unknown[]; error: null }) => T) { return Promise.resolve({ data: matched, error: null }).then(resolve); },
        };
        return query;
      };
      return { client: { from, storage: { from: () => ({}) } } as never, reads, answered };
    }
    const whole = [row(0, 'final_cut'), ...Array.from({ length: 12 }, (_, index) => row(index + 1, 'shot', index === 2 ? { shot_title: 'The arrival' } : {}))];

    it('is its cover alone in a list, which says how many shots stand behind it', async () => {
      const { client, answered } = clientOf(whole);
      const items = (await loadPostMediaItemsMap(client, [POST_ID])).get(POST_ID)!;
      expect(items).toHaveLength(1);
      // A page of large projects would pass the 1,000 rows one read answers.
      expect(answered).toEqual([5]);
      expect(items[0]).toMatchObject({ id: 'row-0', project: { shotCount: 12, hasFinalCut: true }, projectRole: 'final_cut' });
    });

    it('is every shot, titled, for its page and its editor, with the cover apart', async () => {
      const { client } = clientOf(whole);
      const items = (await loadPostMediaItemsMap(client, [POST_ID], { wholeProjects: true })).get(POST_ID)!;
      const { mediaItems, projectShots } = splitProjectMedia(items);
      expect(mediaItems.map((item) => item.id)).toEqual(['row-0']);
      expect(projectShots!.map((item) => item.id)).toEqual(whole.slice(1).map((entry) => entry.id));
      expect(projectShots![2]).toMatchObject({ shotTitle: 'The arrival', sortOrder: 3 });
      expect(mediaItems[0]!.project).toEqual({ shotCount: 12, hasFinalCut: true });
    });

    it('without a final cut opens on its first shot, which is a shot still', async () => {
      const { client } = clientOf([row(0, 'shot'), row(1, 'shot')]);
      const items = (await loadPostMediaItemsMap(client, [POST_ID], { wholeProjects: true })).get(POST_ID)!;
      const { mediaItems, projectShots } = splitProjectMedia(items);
      expect(mediaItems.map((item) => item.id)).toEqual(['row-0']);
      expect(projectShots!.map((item) => item.id)).toEqual(['row-0', 'row-1']);
    });

    it('is asked nothing more for a page that shows none', async () => {
      const { client, reads } = clientOf([row(0, null), row(1, null)]);
      const items = (await loadPostMediaItemsMap(client, [POST_ID])).get(POST_ID)!;
      expect(items).toHaveLength(2);
      expect(items[0]).not.toHaveProperty('project');
      expect(splitProjectMedia(items)).toEqual({ mediaItems: items });
      expect(reads.filter((columns) => columns === 'post_id')).toEqual([]);
    });
  });
});
