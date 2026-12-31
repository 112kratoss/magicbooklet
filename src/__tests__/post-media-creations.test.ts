import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PostMediaSummary } from '@/lib/post-media';
import { attachPostMediaCreations } from '@/lib/post-media-creations';

const logBackendErrorMock = vi.hoisted(() => vi.fn());

vi.mock('server-only', () => ({}));
vi.mock('@/lib/backend-logger', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/backend-logger')>(),
  logBackendError: logBackendErrorMock,
}));
// The settings line is `buildPublicGenerationSetup`'s own to test: no catalog here, so no line.
vi.mock('@/lib/public-generation-setup', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/public-generation-setup')>(),
  loadPublicGenerationSetupCatalog: vi.fn(async () => null),
}));

type Row = Record<string, unknown>;
type Answer = { data: Row[] | null; error: { code?: string; message?: string } | null };

/** A client that answers each table once per read, and records which tables and columns were read. */
function createClient(answers: { post_media?: Answer; generations?: Answer }) {
  const reads: string[] = [];
  const selects: Record<'post_media' | 'generations', string[]> = { post_media: [], generations: [] };
  const from = (table: 'post_media' | 'generations') => {
    reads.push(table);
    const answer = answers[table] ?? { data: [], error: null };
    const builder = {
      select: (columns?: string) => {
        selects[table].push(columns ?? '');
        return builder;
      },
      in: () => builder,
      not: () => builder,
      then: (resolve: (value: Answer) => unknown, reject?: (reason: unknown) => unknown) => (
        Promise.resolve(answer).then(resolve, reject)
      ),
    };
    return builder;
  };
  return { client: { from } as unknown as SupabaseClient, reads, selects };
}

function media(id: string, sortOrder: number): PostMediaSummary {
  return { id, sortOrder, mediaKind: 'image' } as unknown as PostMediaSummary;
}

function creation(id: string, overrides: Row = {}): Row {
  return {
    id,
    model: 'nano-banana-2',
    cost: 12,
    archived_at: null,
    moderation_removed_at: null,
    template_run_id: null,
    template_run_step_id: null,
    preset_version_id: null,
    ...overrides,
  };
}

const POST = 'post-1';

function groupPost() {
  return new Map([[POST, [media('m1', 0), media('m2', 1)]]]);
}

const LINKS: Answer = {
  data: [{ id: 'm1', generation_id: 'gen-1' }, { id: 'm2', generation_id: 'gen-2' }],
  error: null,
};

beforeEach(() => {
  logBackendErrorMock.mockClear();
});

describe('attachPostMediaCreations', () => {
  it('names each item’s creation: its id, its model by id and by name, and what it cost', async () => {
    const map = groupPost();
    const { client } = createClient({
      post_media: LINKS,
      generations: { data: [creation('gen-1'), creation('gen-2', { model: 'kling-3.0', cost: 143 })], error: null },
    });
    await attachPostMediaCreations(client, map);
    const [first, second] = map.get(POST)!;
    expect(first.creation).toMatchObject({ generationId: 'gen-1', model: 'nano-banana-2', costCredits: 12 });
    expect(second.creation).toMatchObject({ generationId: 'gen-2', model: 'kling-3.0', costCredits: 143 });
    // A name a person reads, never the slug, where the model is known.
    expect(first.creation?.modelLabel).not.toBe('nano-banana-2');
    expect(first.creation?.modelLabel.length).toBeGreaterThan(0);
  });

  it('says a motion creation is one, so the app opens its Remix in the motion creator', async () => {
    const map = groupPost();
    const { client, selects } = createClient({
      post_media: LINKS,
      generations: { data: [creation('gen-1'), creation('gen-2', { model: 'kling-3.0', creation_mode: 'motion' })], error: null },
    });
    await attachPostMediaCreations(client, map);
    const [first, second] = map.get(POST)!;
    expect(second.creation).toMatchObject({ generationId: 'gen-2', creationMode: 'motion' });
    expect(first.creation).not.toHaveProperty('creationMode');
    expect(selects.generations.join(' ')).toContain('creation_mode');
  });

  it('asks nothing of a page of single posts', async () => {
    const map = new Map([['post-a', [media('a', 0)]], ['post-b', []]]);
    const { client, reads } = createClient({ post_media: LINKS });
    await attachPostMediaCreations(client, map);
    expect(reads).toEqual([]);
  });

  it('reads no creation where no row names one: an uploaded gallery', async () => {
    const map = groupPost();
    const { client, reads } = createClient({ post_media: { data: [], error: null } });
    await attachPostMediaCreations(client, map);
    expect(reads).toEqual(['post_media']);
    expect(map.get(POST)!.every((item) => item.creation === undefined)).toBe(true);
  });

  it('leaves out a creation archived, removed by an operator, made by a template, or cut in Edit', async () => {
    for (const overrides of [
      { archived_at: '2026-12-22T00:00:00Z' },
      { moderation_removed_at: '2026-12-22T00:00:00Z' },
      { template_run_id: 'run-1', template_run_step_id: 'step-1' },
      { preset_version_id: 'preset-1' },
      { model: 'magicbooklet-edit' },
    ]) {
      const map = groupPost();
      const { client } = createClient({
        post_media: LINKS,
        generations: { data: [creation('gen-1'), creation('gen-2', overrides)], error: null },
      });
      await attachPostMediaCreations(client, map);
      const [first, second] = map.get(POST)!;
      expect(first.creation?.generationId).toBe('gen-1');
      expect(second.creation).toBeUndefined();
    }
  });

  // Max review of PR 1165, finding 33: the page took "not named" for deleted, and said so of every
  // shot whose creation had only been archived.
  it('says of a project’s shot that its creation was deleted, and of no other', async () => {
    const project = () => new Map([[POST, [
      { ...media('cut', 0), projectRole: 'final_cut' as const },
      ...['shown', 'archived', 'deleted'].map((id, index) => ({ ...media(id, index + 1), projectRole: 'shot' as const })),
    ]]]);
    const links: Answer = { data: [{ id: 'shown', generation_id: 'gen-1' }, { id: 'archived', generation_id: 'gen-2' }], error: null };
    const deletedIn = (map: Map<string, PostMediaSummary[]>) => map.get(POST)!.filter((item) => item.creationDeleted).map((item) => item.id);
    const read = async (answers: Parameters<typeof createClient>[0], map: Map<string, PostMediaSummary[]> = project()) => {
      await attachPostMediaCreations(createClient(answers).client, map, { wholeProjects: true });
      return map;
    };
    const archived = { data: [creation('gen-1'), creation('gen-2', { archived_at: '2026-12-22T00:00:00Z' })], error: null };
    const drawn = await read({ post_media: links, generations: archived });
    expect(drawn.get(POST)!.map((item) => item.creation?.generationId)).toEqual([undefined, 'gen-1', undefined, undefined]);
    expect(deletedIn(drawn)).toEqual(['deleted']);
    // Every one of them deleted, and none that could be asked about.
    expect(deletedIn(await read({ post_media: { data: [], error: null } }))).toEqual(['shown', 'archived', 'deleted']);
    expect(deletedIn(await read({ post_media: { data: null, error: { code: '57014', message: 'timeout' } } }))).toEqual([]);
    // A post of several says nothing of one that is gone, as before.
    expect(deletedIn(await read({ post_media: { data: [], error: null } }, groupPost()))).toEqual([]);
  });

  it('reads a database from before the column as one with no such post, without a word', async () => {
    const map = groupPost();
    const { client, reads } = createClient({
      post_media: { data: null, error: { code: '42703', message: 'column post_media.generation_id does not exist' } },
    });
    await attachPostMediaCreations(client, map);
    expect(reads).toEqual(['post_media']);
    expect(map.get(POST)!.every((item) => item.creation === undefined)).toBe(true);
    expect(logBackendErrorMock).not.toHaveBeenCalled();
  });

  it('never fails the read: a creation that cannot be read is an item without a label', async () => {
    const map = groupPost();
    const { client } = createClient({
      post_media: LINKS,
      generations: { data: null, error: { code: '57014', message: 'timeout' } },
    });
    await expect(attachPostMediaCreations(client, map)).resolves.toBeUndefined();
    expect(map.get(POST)!.every((item) => item.creation === undefined)).toBe(true);
    expect(logBackendErrorMock).toHaveBeenCalledWith('failed_to_read_post_media_creations', expect.anything());
  });
});
