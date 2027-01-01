import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { setBackendLogSink } from '@/lib/backend-logger';
import {
  buildGenerationThumbs,
  buildPostThumbs,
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
  on_show: false,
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
  is_nsfw: false,
  on_show: false,
  generation_id: null,
  output_url: null,
  title: 'Kung fu cats',
  description: 'Two cats',
  body: null,
  source_tool: 'Nano Banana',
  created_at: '2026-12-20T10:00:00.000Z',
};

const PRIVATE_ITEM: Row = {
  media_kind: 'image',
  external_url: null,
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
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(answer()).then(resolve),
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

describe('the pictures of a list', () => {
  it('gives a private creation its blur and signs nothing for it', async () => {
    const { supabase, log } = client({});
    const thumb = (await buildGenerationThumbs(supabase, [GENERATION])).get(ID);

    expect(thumb).toEqual({ state: 'covered', kind: 'image', url: null, blur: expect.stringMatching(/^data:image\/png;base64,/) });
    expect(log).toEqual([]);
  });

  // Which ones those are is the database's answer (`admin_on_show`), held by its pgTAP file.
  it('draws what the database says is on show, and covers a row it gave no answer for', async () => {
    const { supabase, log } = client({});
    const thumbs = await buildGenerationThumbs(supabase, [
      // What the creation says of itself is not enough: its post may be held for review.
      { ...GENERATION, id: 'a', is_public: true, on_show: undefined },
      { ...GENERATION, id: 'b', is_public: true, on_show: null },
    ]);

    expect([...thumbs.values()].map((thumb) => [thumb.state, thumb.url])).toEqual([['covered', null], ['covered', null]]);
    expect(log).toEqual([]);
  });

  it('signs a public creation’s preview, and a picture’s own file when it has no preview', async () => {
    const { supabase } = client({});
    const thumbs = await buildGenerationThumbs(supabase, [
      { ...GENERATION, on_show: true },
      { ...GENERATION, id: 'b', on_show: true, preview_url: null },
      // A clip without a poster has no picture to draw; its file is no picture.
      { ...GENERATION, id: 'c', on_show: true, preview_url: null, category: 'video', output_url: `generated_videos/${OWNER}/clip.mp4` },
    ]);

    expect(thumbs.get(ID)?.url).toBe(`https://signed.example/${OWNER}/preview.webp`);
    expect(thumbs.get('b')?.url).toBe(`https://signed.example/${OWNER}/full.png`);
    expect(thumbs.get('c')).toMatchObject({ state: 'shown', kind: 'video', url: null });
  });

  it('never signs a file outside its maker’s own folder', async () => {
    const { supabase } = client({});
    const other = '90000000-0000-4000-8000-000000000009';
    const thumbs = await buildGenerationThumbs(supabase, [
      { ...GENERATION, on_show: true, preview_url: `generated_images/${other}/preview.webp` },
    ]);

    expect(thumbs.get(ID)?.url).toBeNull();
  });

  it('draws the blur when a file could not be signed, rather than fail the list', async () => {
    const creation = client({}, { signError: 'storage is down' });
    expect((await buildGenerationThumbs(creation.supabase, [{ ...GENERATION, on_show: true }])).get(ID))
      .toMatchObject({ state: 'shown', url: null, blur: expect.stringMatching(/^data:/) });

    const post = client({ posts: [POST], post_media: [PRIVATE_ITEM] }, { signError: 'storage is down' });
    expect((await buildPostThumbs(post.supabase, [{ ...POST, on_show: true }])).get(ID))
      .toMatchObject({ state: 'shown', url: null, blur: expect.stringMatching(/^data:/) });
  });

  // The signer is handed a page's owners together: the owner of one row answered for the address in another.
  it('never draws a row of a list from the folder of another row’s account', async () => {
    const other = '40000000-0000-4000-8000-000000000004';
    const file = `generated_images/${other}/theirs.png`;
    const { supabase } = client({ posts: [], post_media: [] });
    const row = (id: string, userId: string) => ({ ...POST, id, user_id: userId, output_url: file, on_show: true });

    const thumbs = await buildPostThumbs(supabase, [row(ID, OWNER), row(other, other)]);
    expect(thumbs.get(ID)?.url).toBeNull();
    expect(thumbs.get(other)?.url).toBe(`https://signed.example/${other}/theirs.png`);
  });

  // Made before its creator signed up, a creation's file sits in the guest's folder for good.
  it('finds the file of a deleted creation its creator made as a guest, and no other account’s', async () => {
    const guest = '40000000-0000-4000-8000-000000000004';
    const post = { ...POST, output_url: `generated_images/${guest}/kept.png` };
    const file = `https://signed.example/${guest}/kept.png`;

    const linked = client({ posts: [post], post_media: [], profiles: [{ id: guest }] });
    expect((await buildPostThumbs(linked.supabase, [{ ...post, on_show: true }])).get(ID)?.url).toBe(file);
    expect((await openAdminMedia(linked.supabase, { subject: 'post', id: ID, reviewerId: REVIEWER }))?.media)
      .toEqual([{ kind: 'image', url: file, poster: null }]);

    const stranger = client({ posts: [post], post_media: [], profiles: [] });
    expect((await openAdminMedia(stranger.supabase, { subject: 'post', id: ID, reviewerId: REVIEWER }))?.media).toEqual([]);
  });

  it('covers a private post, and says a post of text has no file', async () => {
    const covered = client({ posts: [POST], post_media: [PRIVATE_ITEM] });
    expect((await buildPostThumbs(covered.supabase, [POST])).get(ID))
      .toMatchObject({ state: 'covered', kind: 'image', url: null, blur: expect.stringMatching(/^data:/) });
    expect(covered.log).toEqual(['read posts']);

    const words = client({});
    expect((await buildPostThumbs(words.supabase, [{ ...POST, post_format: 'text', on_show: true }])).get(ID))
      .toEqual({ state: 'shown', kind: 'text', url: null, blur: null });
    expect(words.log).toEqual([]);
  });

  // A creation posted as Private stores no item of its own: every one of them drew an empty square.
  it('draws a post that stores no item from its creation, covered by its own state and not the creation’s', async () => {
    const post = { ...POST, generation_id: 'g1' };
    const tables = { posts: [post], post_media: [], generations: [{ ...GENERATION, id: 'g1', on_show: true }] };

    const covered = client(tables);
    expect((await buildPostThumbs(covered.supabase, [post])).get(ID))
      .toEqual({ state: 'covered', kind: 'image', url: null, blur: expect.stringMatching(/^data:/) });
    expect(covered.log).toEqual(['read posts', 'read generations']);

    const shown = client(tables);
    expect((await buildPostThumbs(shown.supabase, [{ ...post, on_show: true }])).get(ID))
      .toMatchObject({ state: 'shown', kind: 'image', url: `https://signed.example/${OWNER}/preview.webp` });
  });

  it('draws one whose creation is gone from the file it names, and one that names none as missing', async () => {
    const gone = { ...POST, on_show: true, generation_id: 'g1' };
    const { supabase } = client({ posts: [gone], post_media: [], generations: [] });
    const thumbs = await buildPostThumbs(supabase, [
      { ...gone, output_url: `generated_images/${OWNER}/kept.png` },
      { ...gone, id: 'b' },
    ]);

    expect(thumbs.get(ID)).toMatchObject({ kind: 'image', url: `https://signed.example/${OWNER}/kept.png` });
    expect(thumbs.get('b')).toEqual({ state: 'shown', kind: null, url: null, blur: null });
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
    const { supabase, log } = client({ generations: [{ ...GENERATION, on_show: true }] });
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

  it('opens a post that stores no item on its creation’s file, once the look is recorded', async () => {
    const { supabase, log } = client({
      posts: [{ ...POST, generation_id: 'g1' }],
      post_media: [],
      generations: [{ ...GENERATION, id: 'g1' }],
    });
    const opened = await openAdminMedia(supabase, { subject: 'post', id: ID, reviewerId: REVIEWER });

    expect(opened).toMatchObject({
      recorded: true, hasFile: true, media: [{ kind: 'image', url: `https://signed.example/${OWNER}/full.png` }],
    });
    expect(log.map((entry) => entry.split(' ').slice(0, 2).join(' ')).slice(0, 4))
      .toEqual(['read posts', expect.stringMatching(/^record /), 'read post_media', 'read generations']);
  });

  it('opens an item kept as an address, only from its creator’s own folder', async () => {
    const item = { ...PRIVATE_ITEM, storage_path: null, preview_storage_path: null };
    const { supabase } = client({
      posts: [{ ...POST, on_show: true }],
      post_media: [
        { ...item, external_url: `generated_images/${OWNER}/older.png` },
        { ...item, external_url: 'generated_images/90000000-0000-4000-8000-000000000009/other.png' },
      ],
    });
    const opened = await openAdminMedia(supabase, { subject: 'post', id: ID, reviewerId: REVIEWER });

    expect(opened?.media).toEqual([{ kind: 'image', url: `https://signed.example/${OWNER}/older.png`, poster: null }]);
  });

  it('opens a post of text on its words, and looks for no file', async () => {
    const { supabase, log } = client({ posts: [{ ...POST, post_format: 'text', on_show: true, body: 'Step one' }] });
    const opened = await openAdminMedia(supabase, { subject: 'post', id: ID, reviewerId: REVIEWER });

    expect(opened).toMatchObject({ hasFile: false, text: 'Step one', media: [], recorded: false });
    expect(log).toEqual(['read posts']);
  });

  it('answers null for one that no longer exists, and records nothing', async () => {
    const { supabase, log } = client({ generations: [], posts: [] });

    expect(await openAdminMedia(supabase, { subject: 'generation', id: ID, reviewerId: REVIEWER })).toBeNull();
    expect(await openAdminMedia(supabase, { subject: 'post', id: ID, reviewerId: REVIEWER })).toBeNull();
    expect(log).toEqual(['read generations', 'read posts']);
  });
});
