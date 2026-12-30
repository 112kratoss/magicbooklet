import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const auth = vi.hoisted(() => ({ getVerifiedAuthUserResult: vi.fn() }));
vi.mock('@/lib/server-auth-user', () => auth);
const runs = vi.hoisted(() => ({ quoteAnimeStudioRun: vi.fn(), createAnimeStudioRun: vi.fn() }));
vi.mock('@/lib/anime-studio-run-service', async (original) => ({
  ...await original<typeof import('@/lib/anime-studio-run-service')>(), ...runs,
}));
vi.mock('@/lib/studio-recipes', async (original) => {
  const { STUDIO_RECIPES } = await original<typeof import('@/lib/studio-recipes')>();
  const other = { ...STUDIO_RECIPES[0], id: 'test-template', name: 'Test Template', takes: { idea: 'optional', frames: false, pictures: { min: 0, max: 2 } } };
  const list = [...STUDIO_RECIPES, other];
  return { STUDIO_RECIPES: list, findStudioRecipe: (id: string) => list.find((recipe) => recipe.id === id) ?? null, studioTemplateIds: () => list.map(({ id }) => id) };
});

import {
  createAnimeStudioRunForRoute,
  getAnimeStudioRunForRoute,
  listAnimeStudioRunsForRoute,
  quoteAnimeStudioForRoute,
  resumeAnimeStudioRunForRoute,
} from '@/lib/anime-studio-route-service';
import { fakeStudioDatabase } from './studio-run-test-support';

const USER = '00000000-0000-4000-8000-0000000000aa';
const RUN = '44444444-4444-4444-8444-444444444444';

function asked(template: string | null, body: unknown = {}, client = fakeStudioDatabase().client) {
  return {
    request: new Request(`https://magicbooklet.com/api/anime-studio/runs${template ? `?template=${template}` : ''}`),
    createUserSupabase: () => ({}),
    createAdminSupabase: () => client,
    readRequestBody: async () => body,
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.getVerifiedAuthUserResult.mockResolvedValue({ data: { user: { id: USER } }, error: null });
  runs.quoteAnimeStudioRun.mockResolvedValue({ total: 100 });
});
afterEach(() => vi.unstubAllEnvs());

describe('the studio\'s routes, asked for a template', () => {
  it('say its name while paused and to somebody signed out, and Anime Studio\'s when none is named', async () => {
    const routes = [
      (input: never) => quoteAnimeStudioForRoute(input),
      (input: never) => createAnimeStudioRunForRoute(input),
      (input: never) => resumeAnimeStudioRunForRoute(input, RUN),
      (input: never) => listAnimeStudioRunsForRoute(input),
      (input: never) => getAnimeStudioRunForRoute(input, RUN),
    ];
    auth.getVerifiedAuthUserResult.mockResolvedValue({ data: { user: null }, error: null });
    for (const route of routes) {
      expect(await route(asked('test-template'))).toMatchObject({ status: 401, body: { error: 'Sign in to use Test Template.' } });
      expect(await route(asked(null))).toMatchObject({ status: 401, body: { error: 'Sign in to use Anime Studio.' } });
    }
    // One switch pauses new work in all of them.
    vi.stubEnv('ANIME_STUDIO_DISABLED', '1');
    for (const route of routes.slice(0, 3)) {
      expect(await route(asked('test-template'))).toMatchObject({ status: 503, body: { code: 'ANIME_STUDIO_DISABLED', error: 'Test Template is paused for now.' } });
    }
  });

  it('price it with its own recipe and no more pictures than it takes', async () => {
    const counted = async (template: string | null, pictureCount: unknown) => {
      await quoteAnimeStudioForRoute(asked(template, { settings: { durationSeconds: 5, quality: '1080p' }, pictureCount }));
      const [input] = runs.quoteAnimeStudioRun.mock.calls.at(-1)!;
      return [input.recipe.id, input.pictureCount];
    };
    expect(await counted('test-template', 1)).toEqual(['test-template', 1]);
    expect(await counted('test-template', 9)).toEqual(['test-template', 2]);
    for (const nonsense of [-1, 1.5, '2', undefined]) expect(await counted('test-template', nonsense)).toEqual(['test-template', 0]);
    expect(await counted(null, 3)).toEqual(['anime-studio', 0]);

    // A start frame takes the drawn frame off the price only where the template takes one.
    const given = async (template: string | null) => {
      await quoteAnimeStudioForRoute(asked(template, { hasStartFrame: true }));
      return runs.quoteAnimeStudioRun.mock.calls.at(-1)![0].hasGivenFrame;
    };
    expect(await given(null)).toBe(true);
    expect(await given('test-template')).toBe(false);
  });

  it('start a run of it, leaving a template nobody makes to the service that looks at the key first', async () => {
    runs.createAnimeStudioRun.mockRejectedValue(new Error('stop here'));
    for (const [template, passed] of [['test-template', 'test-template'], ['nobody-makes-this', 'nobody-makes-this'], [null, 'anime-studio']] as const) {
      expect(await createAnimeStudioRunForRoute(asked(template))).toMatchObject({ status: 500 });
      expect(runs.createAnimeStudioRun).toHaveBeenLastCalledWith(expect.objectContaining({ template: passed, userId: USER }));
    }
  });

  it('list only its runs, and only Anime Studio\'s to an app that names none', async () => {
    const db = fakeStudioDatabase();
    for (const [index, template] of ['anime-studio', 'test-template', 'made-by-a-later-build'].entries()) {
      db.client.from('anime_studio_runs').insert({ user_id: USER, idempotency_key: String(index), template, idea: template, status: 'writing', given_pictures: null, quoted_credits: 1 }).single();
    }
    const listed = async (template: string | null) => {
      const answer = await listAnimeStudioRunsForRoute(asked(template, {}, db.client));
      return (answer.body.runs as Array<{ idea: string }>).map(({ idea }) => idea);
    };
    expect(await listed(null)).toEqual(['anime-studio']);
    expect(await listed('test-template')).toEqual(['test-template']);
  });

  it('read and resume a run only as its own template\'s', async () => {
    const db = fakeStudioDatabase();
    const { data } = await db.client.from('anime_studio_runs').insert({
      user_id: USER, idempotency_key: 'k', template: 'test-template', idea: 'x', given_pictures: null, quoted_credits: 1,
      status: 'needs_credits', resume_status: 'filming',
    }).single();
    const { id } = data as unknown as { id: string };
    for (const other of [null, 'nobody-makes-this']) {
      for (const answer of [await getAnimeStudioRunForRoute(asked(other, {}, db.client), id), await resumeAnimeStudioRunForRoute(asked(other, {}, db.client), id)]) {
        expect(answer).toMatchObject({ ok: false, status: 404, body: { code: 'RUN_NOT_FOUND' } });
      }
    }
    expect(db.tables.anime_studio_runs[0].status).toBe('needs_credits');
    expect(await getAnimeStudioRunForRoute(asked('test-template', {}, db.client), id)).toMatchObject({ ok: true, body: { run: { status: 'needs_credits' } } });
    expect(await resumeAnimeStudioRunForRoute(asked('test-template', {}, db.client), id)).toMatchObject({ ok: true, body: { run: { status: 'filming' } } });
  });

  // Owner, 2026-12-31. The pause's code, which every installed app reads: one that still draws the card says why.
  it('start and price nothing new of a template an operator switched off, and only of that one', async () => {
    const db = fakeStudioDatabase();
    db.tables.studio_template_switches.push({ template: 'test-template', is_on: false }, { template: 'in-the-hood', is_on: true });
    runs.createAnimeStudioRun.mockRejectedValue(new Error('stop here'));
    for (const route of [quoteAnimeStudioForRoute, createAnimeStudioRunForRoute]) {
      expect(await route(asked('test-template', {}, db.client)))
        .toMatchObject({ ok: false, status: 503, body: { code: 'ANIME_STUDIO_DISABLED', error: 'Test Template is not available right now.' } });
    }
    expect(runs.quoteAnimeStudioRun).not.toHaveBeenCalled();
    expect(runs.createAnimeStudioRun).not.toHaveBeenCalled();

    // Switched back on, and never touched.
    for (const template of ['in-the-hood', null]) {
      expect(await quoteAnimeStudioForRoute(asked(template, {}, db.client))).toMatchObject({ ok: true });
      await createAnimeStudioRunForRoute(asked(template, {}, db.client));
    }
    expect(runs.createAnimeStudioRun).toHaveBeenCalledTimes(2);
  });

  it('still list, read and go on with a run of a template switched off after it started', async () => {
    const db = fakeStudioDatabase();
    const { data } = await db.client.from('anime_studio_runs').insert({
      user_id: USER, idempotency_key: 'k', template: 'test-template', idea: 'x', given_pictures: null, quoted_credits: 1,
      status: 'needs_credits', resume_status: 'filming',
    }).single();
    const { id } = data as unknown as { id: string };
    db.tables.studio_template_switches.push({ template: 'test-template', is_on: false });
    expect((await listAnimeStudioRunsForRoute(asked('test-template', {}, db.client))).body.runs).toHaveLength(1);
    expect(await getAnimeStudioRunForRoute(asked('test-template', {}, db.client), id)).toMatchObject({ ok: true });
    expect(await resumeAnimeStudioRunForRoute(asked('test-template', {}, db.client), id)).toMatchObject({ ok: true, body: { run: { status: 'filming' } } });
  });

  it('refuse to price or list a template nobody makes', async () => {
    for (const answer of [await quoteAnimeStudioForRoute(asked('nobody-makes-this')), await listAnimeStudioRunsForRoute(asked('nobody-makes-this'))]) {
      expect(answer).toMatchObject({ ok: false, status: 400, body: { code: 'UNKNOWN_TEMPLATE' } });
    }
  });
});
