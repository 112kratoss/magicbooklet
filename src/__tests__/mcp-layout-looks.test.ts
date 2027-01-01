// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { BackendRateLimitError, OWNER_GENERATIONS_READ_RATE_LIMIT } from '@/lib/backend-rate-limit';
import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import { MCP_TOOLS, defaultMcpToolServices, runMcpTool, type McpToolContext } from '@/lib/mcp-server-service';
import { listOwnerGenerationsForRoute } from '@/lib/owner-generations-route-service';

import { LAYOUT_TEST_PROJECT as LAYOUT, LAYOUT_TEST_REVISION as REVISION, LAYOUT_TEST_USER as USER, fakeLayoutSupabase } from './fixtures/layout-fake-supabase';
import { createStoredRows } from './fixtures/stored-rows';

vi.mock('@/lib/backend-logger', async (original) => ({ ...(await original<object>()), logBackendError: vi.fn() }));

// A layout names a creation by its id, and the server finds out whose it is by one way alone: the
// creator's own library read, over rows here that apply its filters as Postgres does. Someone else's
// picture must be answered as one that was never made: in a refusal, in a handoff, and by what is
// never done with it.

const STRANGER = '9f900000-0000-4000-8000-000000000009';
const GUEST = '9f900000-0000-4000-8000-000000000008';
const id = (last: number) => `aaaaaaaa-0000-4000-8000-0000000000${String(last).padStart(2, '0')}`;
const [MINE, ARCHIVED, AS_GUEST, CLIP, FAILED, GONE_FILE, REMOVED, THEIRS] = [1, 2, 3, 4, 5, 6, 7, 8].map(id) as [string, string, string, string, string, string, string, string];
const NEVER_MADE = id(99);

const row = (generationId: string, overrides: Record<string, unknown> = {}) => ({
  id: generationId, user_id: USER, output_url: `https://cdn.example.test/${generationId}.png`, showcase_asset_path: null, status: 'succeeded',
  created_at: '2026-12-20T08:00:00.000Z', completed_at: '2026-12-20T08:01:00.000Z', duration: null, cost: 8, model: 'nano-banana-2', category: 'image',
  is_public: false, title: null, description: null, prompt: 'a private prompt', workflow_settings: {}, archived_at: null, refunded: false, error_message: null,
  moderation_removed_at: null, template_run_id: null, template_run_step_id: null, studio_visible: true, preview_url: null, display_url: null, preview_thumbhash: null,
  preview_status: 'pending', preview_width: null, preview_height: null, creation_mode: null, playback_rendition_path: null, playback_rendition_source: null,
  playback_rendition_status: 'pending', source_unavailable_at: null, remix_recipe_bundle_id: null, remix_recipe_mode: null, source_generation_id: null,
  ...overrides,
});
const LIBRARY = [
  row(MINE),
  row(ARCHIVED, { archived_at: '2026-12-21T08:00:00.000Z' }),
  row(AS_GUEST, { user_id: GUEST }),
  row(CLIP, { category: 'video', model: 'happywan', output_url: 'https://cdn.example.test/clip.mp4' }),
  row(FAILED, { status: 'failed', output_url: null }),
  row(GONE_FILE, { source_unavailable_at: '2026-12-21T08:00:00.000Z' }),
  row(REMOVED, { moderation_removed_at: '2026-12-21T08:00:00.000Z', archived_at: '2026-12-21T08:00:00.000Z' }),
  // Public, so that nothing but whose it is can be what keeps it out.
  row(THEIRS, { user_id: STRANGER, is_public: true }),
];

const STAGE = [
  { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 0, z: 0, label: 'JUNE' },
  { op: 'frame_subject', shotId: 'sh1', subjectIds: ['june'], size: 'FS' },
];
const look = (generationId: unknown, more: Record<string, unknown> = {}) => ({ op: 'set_look', entityId: 'june', generationId, ...more });
const staged = (...ops: unknown[]): LayoutDoc => {
  const result = applyLayoutOps(createLayoutDoc({ name: 'Jetty' }), [...STAGE, ...ops]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return JSON.parse(JSON.stringify(result.doc)) as LayoutDoc;
};
const MODELS = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models;

function harness({ doc = staged(), limit = null, library = 'answers' }: { doc?: LayoutDoc; limit?: string | null; library?: 'answers' | 'fails' } = {}) {
  const saved = vi.fn(() => ({ data: { status: 'saved', doc_version: 5, updated_at: 'c', revision_id: REVISION, coalesced: false } }));
  const created = vi.fn(() => ({ data: { status: 'created', id: LAYOUT, doc_version: 1, created_at: 'a', updated_at: 'a' } }));
  const user = fakeLayoutSupabase({
    tables: { layout_projects: () => ({ data: [{ id: LAYOUT, title: 'Jetty', doc_version: 4, summary: { scenes: 1, shots: 1, subjects: 1 }, created_at: 'a', updated_at: 'b', doc }] }) },
  });
  const service = fakeLayoutSupabase({ rpc: { save_layout_project: saved, create_layout_project: created } });
  const stored = createStoredRows({
    profiles: [{ id: USER, merged_into_user_id: null }, { id: GUEST, merged_into_user_id: USER }, { id: STRANGER, merged_into_user_id: null }],
    generations: LIBRARY,
    posts: [],
  });
  const read = vi.fn<typeof listOwnerGenerationsForRoute>(async (input) => {
    if (library === 'fails') throw new Error('the library is down');
    return listOwnerGenerationsForRoute({ ...input, getAdminSupabase: () => stored.client });
  });
  const start = vi.fn();
  const enforce = vi.fn(async (_client: unknown, asked: { scope: string; key: string }) => {
    if (asked.scope === limit) throw new BackendRateLimitError({ allowed: false, limit: 1, remaining: 0, retryAfterSeconds: 42, resetAt: '2026-12-24T00:00:00Z' });
  });
  const context: McpToolContext = {
    request: new Request('https://magicbooklet.test/api/mcp', { method: 'POST' }),
    userId: USER,
    clientId: 'client-claude',
    siteOrigin: 'https://magicbooklet.test',
    kieApiKey: undefined,
    createUserSupabase: () => user.client,
    createAdminSupabase: () => service.client,
    services: {
      ...defaultMcpToolServices(),
      enforceBackendRateLimit: enforce as never,
      listOwnerGenerationsForRoute: read,
      postUnifiedGenerationForRoute: start,
      readModelCatalogCurrent: (async () => ({ revision: 'rev-1' })) as never,
      readModelCatalogDetails: (async (_revision: string, ids: string[]) => MODELS.filter((model) => ids.includes(model.id))) as never,
      now: () => Date.UTC(2026, 11, 24, 10, 0, 0),
    },
    onToolCall: () => {},
  };
  const call = async (name: string, args: Record<string, unknown>) => {
    const tool = MCP_TOOLS.find((candidate) => candidate.name === name)!;
    const result = await runMcpTool(tool, tool.inputSchema.parse(args), context);
    return {
      failed: result.isError === true,
      text: result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n'),
      data: result.structuredContent as Record<string, any>, // eslint-disable-line @typescript-eslint/no-explicit-any
    };
  };
  const edit = (...ops: unknown[]) => call('edit_layout', { layout_id: LAYOUT, doc_version: 4, ops });
  const handOff = () => call('get_layout', { layout_id: LAYOUT, for_model: 'muse-video-2.0' });
  return { call, edit, handOff, saved, created, read, enforce, start };
}

/** An answer with the one id it is about taken out: two answers are the same if what is left is. */
const withoutId = (answer: { text: string; data: unknown }, generationId: string) => JSON.stringify([answer.text, answer.data]).replaceAll(generationId, '<id>');

describe('giving a look a picture', () => {
  it('takes the id of one of the creator\'s own, asked for as the creator, and stores no address', async () => {
    const h = harness();
    const got = await h.edit(look(MINE, { words: 'red raincoat' }));
    expect(got.failed).toBe(false);
    const [asked] = h.read.mock.calls[0]!;
    expect(asked.userId).toBe(USER);
    expect(asked.searchParams.get('ids')).toBe(MINE);
    const stored = JSON.stringify((h.saved.mock.calls[0] as unknown as [{ p_doc: unknown }])[0]);
    expect(stored).toContain(`"generationId":"${MINE}"`);
    expect(stored + got.text + JSON.stringify(got.data)).not.toMatch(/cdn\.example\.test|a private prompt/u);
  });

  it('takes an archived one, and one made before they signed up', async () => {
    for (const mine of [ARCHIVED, AS_GUEST]) expect((await harness().edit(look(mine))).failed, mine).toBe(false);
  });

  it('answers someone else\'s picture as one that was never made, word for word, and writes nothing', async () => {
    const answers = await Promise.all([THEIRS, NEVER_MADE].map(async (generationId) => {
      const h = harness();
      const edited = await h.edit(look(generationId));
      expect(edited.failed).toBe(true);
      expect(edited.data.error.code).toBe('LAYOUT_OPERATIONS_REFUSED');
      expect(edited.text).toContain(`ops[0] set_look (generationId): no picture ${generationId} belongs to this creator: list_creations lists theirs`);
      const made = await h.call('create_layout', { ops: [...STAGE, look(generationId)] });
      expect(made.failed).toBe(true);
      expect(h.saved).not.toHaveBeenCalled();
      expect(h.created).not.toHaveBeenCalled();
      return withoutId(edited, generationId) + withoutId(made, generationId);
    }));
    expect(answers[0]).toBe(answers[1]);
  });

  it('refuses an address by the field\'s name, before anything is looked up', async () => {
    for (const address of ['https://cdn.example.test/june.png', `generated_images/${USER}/june.png`, `https://magicbooklet.test/creations?generation=${MINE}`]) {
      const h = harness();
      const got = await h.edit(look(address));
      expect(got.failed, address).toBe(true);
      expect(got.text).toMatch(/set_look \(generationId\): .*never an address/u);
      expect(h.read).not.toHaveBeenCalled();
      expect(h.saved).not.toHaveBeenCalled();
    }
  });

  it('says so when the creator\'s own creation is no picture to send', async () => {
    for (const own of [CLIP, FAILED, GONE_FILE, REMOVED]) {
      const h = harness();
      const got = await h.edit(look(own));
      expect(got.text, own).toContain(`creation ${own} is not a finished picture`);
      expect(h.saved).not.toHaveBeenCalled();
    }
  });

  it('refuses the whole batch for one of them, and names each', async () => {
    const h = harness();
    const got = await h.edit(look(MINE), { op: 'set_look', sceneId: 'sc1', generationId: THEIRS }, look(CLIP));
    expect(got.data.error.errors.map(({ index }: { index: number }) => index)).toEqual([1, 2]);
    expect(h.saved).not.toHaveBeenCalled();
  });

  it('is counted as get_generation is, and changes nothing where the pictures cannot be read', async () => {
    const limited = harness({ limit: OWNER_GENERATIONS_READ_RATE_LIMIT.scope });
    expect((await limited.edit(look(MINE))).data.error).toMatchObject({ code: 'RATE_LIMITED', retry_after_seconds: 42 });
    expect(limited.read).not.toHaveBeenCalled();
    expect(limited.enforce.mock.calls.at(-1)![1]).toEqual({ ...OWNER_GENERATIONS_READ_RATE_LIMIT, key: USER });
    const down = harness({ library: 'fails' });
    expect((await down.edit(look(MINE))).data.error.code).toBe('UNAVAILABLE');
    for (const { saved } of [limited, down]) expect(saved).not.toHaveBeenCalled();
  });

  it('reads no library for words, for a picture taken out, or for any other change', async () => {
    const h = harness({ doc: staged(look(MINE, { words: 'red raincoat' })) });
    expect((await h.edit({ op: 'set_look', entityId: 'june', words: 'a yellow raincoat' })).failed).toBe(false);
    expect((await h.edit(look(null))).failed).toBe(false);
    expect((await h.call('get_layout', { layout_id: LAYOUT })).failed).toBe(false);
    expect(h.read).not.toHaveBeenCalled();
  });
});

describe('the pictures of a handoff', () => {
  it('are given by id, with the @name of the prompt and how to get each, and no run is started', async () => {
    const h = harness({ doc: staged(look(MINE, { words: 'red raincoat' })) });
    const got = await h.handOff();
    expect(got.data.handoff.inputs).toEqual([{ slot: 'imageReferences', kind: 'image', from: 'get_generation', generation_id: MINE, handle: '@june', label: 'JUNE' }]);
    expect(got.data.handoff.prompt).toContain('REFERENCES: @june is JUNE: red raincoat.');
    expect(got.data.handoff.next).toMatch(/get_generation gives its url .* source_generation_id/u);
    expect(got.data.untrusted_fields).toEqual(expect.arrayContaining(['words', 'label', 'prompt']));
    expect(JSON.stringify(got.data) + got.text).not.toMatch(/cdn\.example\.test|a private prompt/u);
    expect(h.read.mock.calls[0]![0].userId).toBe(USER);
    expect(h.start).not.toHaveBeenCalled();
  });

  it('never offer someone else\'s, which a stored layout can name, and say of it what is said of one never made', async () => {
    const answers = await Promise.all([THEIRS, NEVER_MADE].map(async (generationId) => {
      const got = await harness({ doc: staged(look(generationId, { words: 'red raincoat' })) }).handOff();
      expect(got.failed).toBe(false);
      expect(got.data.handoff.inputs).toEqual([]);
      expect(JSON.stringify(got.data.handoff)).not.toContain(generationId);
      expect(got.data.handoff.does_not_fit.join(' ')).toMatch(/There is no picture to send for JUNE/u);
      expect(got.data.untrusted_fields).toContain('does_not_fit');
      expect(got.data.handoff.prompt).toContain('LOOKS: JUNE: red raincoat.');
      return withoutId(got, generationId);
    }));
    expect(answers[0]).toBe(answers[1]);
  });

  it('are not answered by half where they cannot be read', async () => {
    const got = await harness({ doc: staged(look(MINE)), library: 'fails' }).handOff();
    expect(got.failed).toBe(true);
    expect(got.data.error.code).toBe('UNAVAILABLE');
    expect(got.data).not.toHaveProperty('handoff');
  });
});
