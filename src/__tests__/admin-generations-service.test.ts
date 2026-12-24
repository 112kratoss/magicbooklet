import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';

import {
  failureReasonPattern,
  listAdminFailureGroups,
  listAdminGenerations,
  listAdminModelCounts,
  loadAdminGenerations,
} from '@/lib/admin-generations-service';

const OWNER = '20000000-0000-4000-8000-000000000002';
const GUEST = '30000000-0000-4000-8000-000000000003';

/**
 * A PostgREST builder that answers `rows` and writes down what it was asked, as
 * "method(arguments)". What PostgREST makes of the filters is checked against a
 * real one in admin-collectors-postgrest.test.ts.
 */
function client(rows: Array<Record<string, unknown>>, asked: string[] = [], rpcAnswer: unknown = []) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'in', 'eq', 'is', 'not', 'or', 'like', 'gte', 'order']) {
    builder[method] = (...args: unknown[]) => {
      asked.push(`${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`);
      return builder;
    };
  }
  const answer = { data: rows, error: null, count: rows.length, status: 200 };
  builder.range = (from: number, to: number) => {
    asked.push(`range(${from},${to})`);
    return Promise.resolve(answer);
  };
  builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(answer).then(resolve);
  return {
    from: () => builder,
    rpc: (fn: string, args: unknown) => {
      asked.push(`rpc(${fn},${JSON.stringify(args)})`);
      return Promise.resolve({ data: rpcAnswer, error: null });
    },
    storage: {
      from: () => ({
        createSignedUrls: (paths: string[]) => Promise.resolve({
          data: paths.map((path) => ({ path, signedUrl: `https://signed.example/${path}`, error: null })), error: null,
        }),
      }),
    },
  } as unknown as SupabaseClient;
}

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: '10000000-0000-4000-8000-000000000001',
    user_id: OWNER,
    status: 'succeeded',
    category: 'image',
    creation_mode: null,
    is_public: true,
    archived_at: null,
    moderation_removed_at: null,
    preview_url: `generated_images/${OWNER}/preview.webp`,
    preview_thumbhash: null,
    output_url: `generated_images/${OWNER}/full.png`,
    model: 'Nano Banana',
    cost: 8,
    refunded: false,
    title: 'Kung fu cats',
    prompt: 'A cat learning kung fu',
    error_message: null,
    created_at: '2026-12-20T10:00:00.000Z',
    ...overrides,
  };
}

const filtersOf = (asked: string[]) => asked.filter((call) => !/^(select|order|range)\(/.test(call));

describe('the console’s list of generations', () => {
  it('shows a public one whole, and keeps a private one’s words and address back', async () => {
    const { generations } = await listAdminGenerations(client([
      row(),
      row({ id: '10000000-0000-4000-8000-000000000002', is_public: false }),
      row({ id: '10000000-0000-4000-8000-000000000003', moderation_removed_at: '2026-12-21T00:00:00.000Z' }),
      row({ id: '10000000-0000-4000-8000-000000000004', archived_at: '2026-12-21T00:00:00.000Z' }),
    ]));

    expect(generations[0]).toMatchObject({
      onShow: true,
      title: 'Kung fu cats',
      prompt: 'A cat learning kung fu',
      thumb: { state: 'shown', kind: 'image', url: expect.stringContaining('/preview.webp') },
    });
    for (const generation of generations.slice(1)) {
      expect(generation).toMatchObject({
        onShow: false, title: null, prompt: null, thumb: { state: 'covered', kind: 'image', url: null },
      });
      expect(JSON.stringify(generation)).not.toMatch(/kung fu|preview\.webp|full\.png/i);
    }
  });

  it('tells a motion run from a video, and a run with no file from one with', async () => {
    const { generations } = await listAdminGenerations(client([
      row({ category: 'video', creation_mode: 'motion' }),
      row({ category: 'video', status: 'failed', output_url: null, preview_url: null, error_message: 'Refused', is_public: false }),
    ]));

    expect(generations[0].medium).toBe('motion');
    expect(generations[1]).toMatchObject({ medium: 'video', errorMessage: 'Refused', thumb: { state: 'covered', kind: null } });
  });

  it('asks for nothing but a page, newest first, when no filter is set', async () => {
    const asked: string[] = [];
    await listAdminGenerations(client([row()], asked), { limit: 40, offset: 80 });

    expect(filtersOf(asked)).toEqual([]);
    expect(asked.slice(1)).toEqual([
      'order("created_at",{"ascending":false})', 'order("id",{"ascending":false})', 'range(80,119)',
    ]);
  });

  it('turns each filter into the columns it means', async () => {
    const filters = async (options: Parameters<typeof listAdminGenerations>[1]) => {
      const asked: string[] = [];
      await listAdminGenerations(client([], asked), options);
      return filtersOf(asked);
    };

    expect(await filters({ userIds: [OWNER, GUEST] })).toEqual([`in("user_id",["${OWNER}","${GUEST}"])`]);
    expect(await filters({ status: 'succeeded' })).toEqual(['in("status",["succeeded","completed"])']);
    expect(await filters({ status: 'running' })).toEqual(['in("status",["pending","waiting","processing"])']);
    expect(await filters({ medium: 'motion' })).toEqual(['eq("creation_mode","motion")']);
    expect(await filters({ medium: 'video' })).toEqual(['eq("category","video")', 'is("creation_mode",null)']);
    expect(await filters({ reach: 'public' }))
      .toEqual(['is("moderation_removed_at",null)', 'is("archived_at",null)', 'eq("is_public",true)']);
    expect(await filters({ reach: 'private' }))
      .toEqual(['is("moderation_removed_at",null)', 'or("is_public.not.is.true,archived_at.not.is.null")']);
    expect(await filters({ reach: 'removed' })).toEqual(['not("moderation_removed_at","is",null)']);
    expect(await filters({ model: 'Kling 4.5', since: '2026-12-01T00:00:00.000Z' }))
      .toEqual(['eq("model","Kling 4.5")', 'gte("created_at","2026-12-01T00:00:00.000Z")']);
    expect(await filters({ reason: '' })).toEqual(['or("error_message.is.null,error_message.eq.\\"\\"")']);
    expect(await filters({ reason: undefined })).toEqual([]);
  });

  it('never finds a private one by its title or prompt', async () => {
    const asked: string[] = [];
    await listAdminGenerations(client([], asked), { term: 'cat' });

    const [search] = filtersOf(asked);
    // Every condition on the words sits behind the one that it is on show.
    const words = JSON.parse(search.slice(3, -1)) as string;
    expect(words).toBe([
      'model.ilike."*cat*"',
      'error_message.ilike."*cat*"',
      'and(is_public.is.true,archived_at.is.null,moderation_removed_at.is.null,title.ilike."*cat*")',
      'and(is_public.is.true,archived_at.is.null,moderation_removed_at.is.null,prompt.ilike."*cat*")',
    ].join(','));
  });

  it('keeps a search term letters, whatever is typed', async () => {
    const asked: string[] = [];
    await listAdminGenerations(client([], asked), { term: '50%_"a",or=(b)*\\' });

    expect(filtersOf(asked)[0]).toContain('model.ilike.\\"*50\\\\\\\\%\\\\\\\\_\\\\\\"a\\\\\\",or=(b) \\\\\\\\\\\\\\\\*\\"');
  });

  it('reads an id as an id, of a generation or a person', async () => {
    const asked: string[] = [];
    await listAdminGenerations(client([], asked), { term: ` ${OWNER} ` });

    expect(filtersOf(asked)).toEqual([`or("id.eq.${OWNER},user_id.eq.${OWNER}")`]);
  });

  it('reads named ones without asking when there are none to name', async () => {
    const asked: string[] = [];
    expect((await loadAdminGenerations(client([row()], asked), [])).size).toBe(0);
    expect(asked).toEqual([]);

    const loaded = await loadAdminGenerations(client([row()], asked), [row().id]);
    expect(loaded.get(row().id)?.model).toBe('Nano Banana');
  });
});

describe('a failure group’s reason, read back as a pattern', () => {
  it('lets the marks stand for anything, and nothing else', () => {
    expect(failureReasonPattern('Task [id] failed: code [n]')).toBe('Task % failed: code %');
    expect(failureReasonPattern('100% [sic] a_b')).toBe('100\\% [sic] a\\_b');
  });

  it('goes on past the length the reason was cut at, and never matches half a mark', () => {
    const cut = (text: string) => failureReasonPattern(text.padStart(200, 'x'));

    expect(cut('the rest')).toMatch(/xthe rest%$/);
    for (const half of ['[', '[n', '[i', '[id']) expect(cut(`code ${half}`), half).toMatch(/xcode %$/);
    // One that fits is matched whole.
    expect(failureReasonPattern('code [')).toBe('code [');
  });
});

describe('the counts the Generations page reads', () => {
  it('asks for one person’s models by every id of theirs', async () => {
    const asked: string[] = [];
    const counts = await listAdminModelCounts(
      client([], asked, [{ model: 'Kling 4.5', total: '40', failed: '26' }]), '2026-12-01T00:00:00.000Z', [OWNER, GUEST],
    );

    expect(counts).toEqual([{ model: 'Kling 4.5', total: 40, failed: 26 }]);
    expect(asked).toEqual([
      `rpc(admin_generation_model_counts,{"p_since":"2026-12-01T00:00:00.000Z","p_user_ids":["${OWNER}","${GUEST}"]})`,
    ]);
  });

  it('reads the failure groups with how many there are in all', async () => {
    const answer = [{ model: null, reason: '', failed: 3, people: 2, last_failed_at: '2026-12-20T00:00:00.000Z', total_groups: 11 }];

    expect(await listAdminFailureGroups(client([], [], answer))).toEqual({
      totalGroups: 11,
      groups: [{ model: null, reason: '', failed: 3, people: 2, lastFailedAt: '2026-12-20T00:00:00.000Z' }],
    });
    expect(await listAdminFailureGroups(client([]))).toEqual({ totalGroups: 0, groups: [] });
  });
});
