import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { setBackendLogSink } from '@/lib/backend-logger';
import {
  buildGenerationThumbs,
  buildPostThumbs,
  isGenerationOnShow,
  isPostOnShow,
  openAdminMedia,
} from '@/lib/admin-media-service';

const OWNER = '20000000-0000-4000-8000-000000000002';
const REVIEWER = '10000000-0000-4000-8000-000000000001';
const ID = '30000000-0000-4000-8000-000000000003';
/** The three-by-three thumbhash of a red square, as the preview job stores one. */
const HASH = 'GQcCDQAHiHeIeIeId3iIeIeIiHiId4eI';

type Row = Record<string, unknown>;

const GENERATION: Row = {
  id: ID,
  user_id: OWNER,
  status: 'succeeded',
  category: 'image',
  is_public: false,
  archived_at: null,
  moderation_removed_at: null,
  preview_url: `generated_images/${OWNER}/preview.webp`,
  preview_thumbhash: HASH,
  output_url: `generated_images/${OWNER}/full.png`,
  display_url: null,
  title: null,
  prompt: 'A cat learning kung fu',
  model: 'Nano Banana',
  error_message: null,
  created_at: '2026-12-20T10:00:00.000Z',
};

const POST: Row = {
  id: ID,
  user_id: OWNER,
  category: 'image',
  post_format: 'media',
  visibility: 'private',
  review_status: 'visible',
  archived_at: null,
  tombstoned_at: null,
  is_nsfw: false,
  title: 'Kung fu cats',
  description: 'Two cats',
  body: null,
  source_tool: 'Nano Banana',
  created_at: '2026-12-20T10:00:00.000Z',
};

const PRIVATE_ITEM: Row = {
  media_kind: 'image',
  storage_path: `private-posts/${OWNER}/full.png`,
  preview_storage_path: `private-posts/${OWNER}/preview.webp`,
  thumb_storage_path: `private-posts/${OWNER}/thumb.webp`,
  display_storage_path: null,
  rendition_storage_path: null,
  preview_thumbhash: HASH,
  sort_order: 0,
};

/** Writes down, in order, every row it hands over, record it takes and file it signs. */
function client(tables: Record<string, Row[]>, options: { insertError?: string; signError?: string } = {}) {
  const log: string[] = [];
  const supabase = {
    from(table: string) {
      const rows = tables[table] ?? [];
      const builder: Record<string, unknown> = {};
      let columns = '';
      const answer = () => {
        log.push(`read ${table}`);
        const embedded = columns.includes('post_media(');
        return { data: embedded ? rows.map((row) => ({ id: row.id, post_media: tables.post_media ?? [] })) : rows, error: null };
      };
      Object.assign(builder, {
        select: (value: string) => { columns = value; return builder; },
        eq: () => builder,
        in: () => builder,
        order: () => builder,
        limit: () => Promise.resolve(answer()),
        maybeSingle: () => {
          log.push(`read ${table}`);
          return Promise.resolve({ data: rows[0] ?? null, error: null });
        },
        insert: (row: Row) => {
          log.push(`record ${JSON.stringify(row)}`);
          return Promise.resolve({ error: options.insertError ? new Error(options.insertError) : null });
        },
      });
      return builder;
    },
    storage: {
      from: (bucket: string) => ({
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://public.example/${bucket}/${path}` } }),
        createSignedUrls: (paths: string[], seconds: number) => {
          log.push(`sign ${bucket} for ${seconds}s`);
          return Promise.resolve(options.signError
            ? { data: null, error: new Error(options.signError) }
            : { data: paths.map((path) => ({ path, signedUrl: `https://signed.example/${path}`, error: null })), error: null });
        },
      }),
    },
  } as unknown as SupabaseClient;
  return { supabase, log };
}

let restoreLog: () => void;
beforeEach(() => { restoreLog = setBackendLogSink(() => undefined); });
afterEach(() => restoreLog());

describe('what is on show to everyone', () => {
  it('a creation is while a public post holds it, and it was neither put away nor removed', () => {
    expect(isGenerationOnShow({ ...GENERATION, is_public: true })).toBe(true);
    expect(isGenerationOnShow({ ...GENERATION, is_public: null })).toBe(false);
    expect(isGenerationOnShow({ ...GENERATION, is_public: true, archived_at: '2026-12-21T00:00:00.000Z' })).toBe(false);
    expect(isGenerationOnShow({ ...GENERATION, is_public: true, moderation_removed_at: '2026-12-21T00:00:00.000Z' })).toBe(false);
  });

  it('a post is while its page answers and draws it uncovered', () => {
    const shown = { ...POST, visibility: 'public' };
    expect(isPostOnShow(shown)).toBe(true);
    expect(isPostOnShow({ ...shown, visibility: 'unlisted' })).toBe(true);
    for (const change of [
      { visibility: 'private' }, { review_status: 'hidden' }, { review_status: 'flagged' },
      { archived_at: '2026-12-21T00:00:00.000Z' }, { tombstoned_at: '2026-12-21T00:00:00.000Z' }, { is_nsfw: true },
    ]) expect(isPostOnShow({ ...shown, ...change }), JSON.stringify(change)).toBe(false);
  });
});

describe('the pictures of a list', () => {
  it('gives a private creation its blur and signs nothing for it', async () => {
    const { supabase, log } = client({});
    const thumb = (await buildGenerationThumbs(supabase, [GENERATION])).get(ID);

    expect(thumb).toEqual({ state: 'covered', kind: 'image', url: null, blur: expect.stringMatching(/^data:image\/png;base64,/) });
    expect(log).toEqual([]);
  });

  it('signs a public creation’s preview, and a picture’s own file when it has no preview', async () => {
    const { supabase } = client({});
    const thumbs = await buildGenerationThumbs(supabase, [
      { ...GENERATION, is_public: true },
      { ...GENERATION, id: 'b', is_public: true, preview_url: null },
      // A clip without a poster has no picture to draw; its file is no picture.
      { ...GENERATION, id: 'c', is_public: true, preview_url: null, category: 'video', output_url: `generated_videos/${OWNER}/clip.mp4` },
    ]);

    expect(thumbs.get(ID)?.url).toBe(`https://signed.example/${OWNER}/preview.webp`);
    expect(thumbs.get('b')?.url).toBe(`https://signed.example/${OWNER}/full.png`);
    expect(thumbs.get('c')).toMatchObject({ state: 'shown', kind: 'video', url: null });
  });

  it('never signs a file outside its maker’s own folder', async () => {
    const { supabase } = client({});
    const other = '90000000-0000-4000-8000-000000000009';
    const thumbs = await buildGenerationThumbs(supabase, [
      { ...GENERATION, is_public: true, preview_url: `generated_images/${other}/preview.webp` },
    ]);

    expect(thumbs.get(ID)?.url).toBeNull();
  });

  it('draws the blur when a file could not be signed, rather than fail the list', async () => {
    const creation = client({}, { signError: 'storage is down' });
    expect((await buildGenerationThumbs(creation.supabase, [{ ...GENERATION, is_public: true }])).get(ID))
      .toMatchObject({ state: 'shown', url: null, blur: expect.stringMatching(/^data:/) });

    const post = client({ posts: [POST], post_media: [PRIVATE_ITEM] }, { signError: 'storage is down' });
    expect((await buildPostThumbs(post.supabase, [{ ...POST, visibility: 'public' }])).get(ID))
      .toMatchObject({ state: 'shown', url: null, blur: expect.stringMatching(/^data:/) });
  });

  it('covers a private post, and says a post of text has no file', async () => {
    const covered = client({ posts: [POST], post_media: [PRIVATE_ITEM] });
    expect((await buildPostThumbs(covered.supabase, [POST])).get(ID))
      .toMatchObject({ state: 'covered', kind: 'image', url: null, blur: expect.stringMatching(/^data:/) });
    expect(covered.log).toEqual(['read posts']);

    const words = client({});
    expect((await buildPostThumbs(words.supabase, [{ ...POST, post_format: 'text', visibility: 'public' }])).get(ID))
      .toEqual({ state: 'shown', kind: null, url: null, blur: null });
    expect(words.log).toEqual([]);
  });
});

describe('opening one', () => {
  it('records who opened a private creation before any address is made', async () => {
    const { supabase, log } = client({ generations: [GENERATION] });
    const opened = await openAdminMedia(supabase, { subject: 'generation', id: ID, reviewerId: REVIEWER });

    expect(opened).toMatchObject({
      recorded: true,
      ownerUserId: OWNER,
      text: 'A cat learning kung fu',
      media: [{ kind: 'image', url: `https://signed.example/${OWNER}/full.png`, poster: `https://signed.example/${OWNER}/preview.webp` }],
    });
    expect(log).toEqual([
      'read generations',
      `record ${JSON.stringify({ reviewer_id: REVIEWER, subject_type: 'generation', subject_id: ID, owner_user_id: OWNER })}`,
      'sign generated_images for 900s',
    ]);
  });

  it('hands nothing over when the record could not be written', async () => {
    const creation = client({ generations: [GENERATION] }, { insertError: 'permission denied' });
    await expect(openAdminMedia(creation.supabase, { subject: 'generation', id: ID, reviewerId: REVIEWER }))
      .rejects.toThrow('permission denied');
    expect(creation.log.some((entry) => entry.startsWith('sign'))).toBe(false);

    const post = client({ posts: [POST], post_media: [PRIVATE_ITEM] }, { insertError: 'permission denied' });
    await expect(openAdminMedia(post.supabase, { subject: 'post', id: ID, reviewerId: REVIEWER }))
      .rejects.toThrow('permission denied');
    expect(post.log.some((entry) => entry.startsWith('sign') || entry === 'read post_media')).toBe(false);
  });

  it('records nothing for what everyone can see', async () => {
    const { supabase, log } = client({ generations: [{ ...GENERATION, is_public: true }] });
    const opened = await openAdminMedia(supabase, { subject: 'generation', id: ID, reviewerId: REVIEWER });

    expect(opened?.recorded).toBe(false);
    expect(log.some((entry) => entry.startsWith('record'))).toBe(false);
  });

  it('opens a failed run on its prompt and why it failed', async () => {
    const { supabase } = client({
      generations: [{ ...GENERATION, status: 'failed', output_url: null, preview_url: null, error_message: 'Refused by the provider' }],
    });
    const opened = await openAdminMedia(supabase, { subject: 'generation', id: ID, reviewerId: REVIEWER });

    expect(opened).toMatchObject({ status: 'failed', errorMessage: 'Refused by the provider', text: 'A cat learning kung fu', media: [] });
  });

  it('opens a private post’s items in order, from its private folder', async () => {
    const { supabase, log } = client({
      posts: [POST],
      post_media: [PRIVATE_ITEM, {
        ...PRIVATE_ITEM, media_kind: 'video', storage_path: `private-posts/${OWNER}/clip.mp4`, rendition_storage_path: `private-posts/${OWNER}/small.mp4`,
      }],
    });
    const opened = await openAdminMedia(supabase, { subject: 'post', id: ID, reviewerId: REVIEWER });

    expect(opened).toMatchObject({ recorded: true, title: 'Kung fu cats', text: 'Two cats' });
    expect(opened?.media.map((item) => [item.kind, item.url])).toEqual([
      ['image', `https://signed.example/private-posts/${OWNER}/full.png`],
      ['video', `https://signed.example/private-posts/${OWNER}/small.mp4`],
    ]);
    expect(log[1]).toBe(`record ${JSON.stringify({ reviewer_id: REVIEWER, subject_type: 'post', subject_id: ID, owner_user_id: OWNER })}`);
  });

  it('answers null for one that no longer exists, and records nothing', async () => {
    const { supabase, log } = client({ generations: [], posts: [] });

    expect(await openAdminMedia(supabase, { subject: 'generation', id: ID, reviewerId: REVIEWER })).toBeNull();
    expect(await openAdminMedia(supabase, { subject: 'post', id: ID, reviewerId: REVIEWER })).toBeNull();
    expect(log).toEqual(['read generations', 'read posts']);
  });
});
