// @vitest-environment node
import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { POST as startSound } from '@/app/api/edits/sounds/route';
import { requireRegisteredUser } from '@/lib/account-identity';
import { BackendRateLimitError, VIDEO_EDIT_FILM_RATE_LIMIT, VIDEO_EDIT_MUTATION_RATE_LIMIT, VIDEO_EDIT_SAVE_RATE_LIMIT } from '@/lib/backend-rate-limit';
import { routeIdentityPolicy } from '@/lib/route-identity-policy';
import { VIDEO_EDIT_LIMITS } from '@/lib/video-edit-doc';
import { createVideoEditCollectionRouteHandlers, createVideoEditFilmRouteHandlers, createVideoEditRouteHandlers, createVideoEditSoundRouteHandlers, createVideoEditVersionCollectionRouteHandlers, createVideoEditVersionRouteHandlers } from '@/lib/video-edit-route-adapter-service';
import { editSoundPrices, postEditSoundForRoute } from '@/lib/video-edit-sound-start-service';

vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn() }));
// A sound is started as the creators' runs are; that has tests of its own (generation-route-adapter-service.test.ts).
const paid = vi.hoisted(() => ({ post: vi.fn<(given: unknown) => Promise<Response>>(async () => new Response('started')) }));
vi.mock('@/lib/generation-route-adapter-service', () => ({ postGenerationRouteResponse: paid.post }));

// HTTP for /api/edits: who is asking and how often, what the body is, and every answer private.

const USER = '00000000-0000-4000-9000-000000000001';
const EDIT = '00000000-0000-4000-9000-0000000000e1';
const VERSION = '00000000-0000-4000-9000-0000000000f1';
const userClient = { name: 'the caller’s client' };
const serviceClient = { name: 'the service role’s client' };

function setup(overrides: Record<string, unknown> = {}) {
  const answer = (body: Record<string, unknown>, status = 200) => vi.fn(async () => ({ ok: true, status, body }));
  const dependencies = {
    authenticateRequest: vi.fn(async () => ({ userId: USER, supabase: userClient })),
    createServiceClient: vi.fn(() => serviceClient),
    enforceBackendRateLimit: vi.fn(async () => ({ allowed: true })),
    createVideoEdit: answer({ edit: { id: EDIT } }, 201),
    deleteVideoEdit: answer({ deleted: true }),
    listVideoEdits: answer({ edits: [] }),
    readVideoEdit: answer({ edit: { id: EDIT } }),
    saveVideoEdit: answer({ edit: { id: EDIT } }),
    listVideoEditVersions: answer({ versions: [] }),
    keepVideoEditVersion: answer({ version: { id: VERSION } }, 201),
    readVideoEditVersion: answer({ version: { id: VERSION } }),
    deleteVideoEditVersion: answer({ deleted: true }),
    saveVideoEditFilm: answer({ film: { id: VERSION, title: null } }, 201),
    wakeMediaPreviewRepair: vi.fn(async () => 'answered'),
    runAfterResponse: vi.fn((task: () => Promise<void>) => void task()),
    ...overrides,
  };
  const given = { dependencies: dependencies as never };
  return {
    dependencies, all: createVideoEditCollectionRouteHandlers(given), one: createVideoEditRouteHandlers(given),
    versions: createVideoEditVersionCollectionRouteHandlers(given), version: createVideoEditVersionRouteHandlers(given),
    sounds: createVideoEditSoundRouteHandlers(given), films: createVideoEditFilmRouteHandlers(given),
  };
}
const request = (method: string, body?: unknown, headers: Record<string, string> = {}) => new Request('https://magicbooklet.test/api/edits', {
  method, headers, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
});
const context = { params: Promise.resolve({ id: EDIT }) };

describe('/api/edits', () => {
  it('is for registered accounts, at the proxy and again at the route', async () => {
    for (const route of ['/api/edits', '/api/edits/sounds', '/api/edits/[id]', '/api/edits/[id]/films', '/api/edits/[id]/versions', '/api/edits/[id]/versions/[versionId]']) expect(routeIdentityPolicy(route), route).toBe('registered');
    const { dependencies, all } = setup();
    const response = await all.GET(request('GET'));
    expect(dependencies.authenticateRequest).toHaveBeenCalledWith(expect.any(Request), { requireIdentity: requireRegisteredUser });
    expect(response.headers.get('cache-control')).toMatch(/private, no-store/u);
    const refused = setup({ authenticateRequest: vi.fn(async () => new Response('no', { status: 401 })) });
    const answer = await refused.all.POST(request('POST', {}));
    expect(answer.status).toBe(401);
    expect(answer.headers.get('cache-control')).toMatch(/private, no-store/u);
    expect(refused.dependencies.createVideoEdit).not.toHaveBeenCalled();
  });

  it('reads as the caller and writes as the service role, counting only what changes something', async () => {
    const { dependencies, all, one } = setup();
    await all.GET(request('GET'));
    await one.GET(request('GET'), context);
    expect(dependencies.listVideoEdits).toHaveBeenCalledWith({ supabase: userClient, userId: USER });
    expect(dependencies.readVideoEdit).toHaveBeenCalledWith({ supabase: userClient, userId: USER, editId: EDIT });
    expect(dependencies.enforceBackendRateLimit).not.toHaveBeenCalled();

    expect((await all.POST(request('POST', { doc: { a: 1 }, title: 'T', owner: 'x' }, { 'Idempotency-Key': EDIT }))).status).toBe(201);
    expect(dependencies.createVideoEdit).toHaveBeenCalledWith({ serviceClient, userId: USER, input: { doc: { a: 1 }, title: 'T', createKey: EDIT } });
    await one.PATCH(request('PATCH', { doc: { a: 1 }, docVersion: 3 }), context);
    expect(dependencies.saveVideoEdit).toHaveBeenCalledWith({ supabase: userClient, serviceClient, userId: USER, editId: EDIT, input: { doc: { a: 1 }, docVersion: 3, title: undefined } });
    await one.DELETE(request('DELETE'), context);
    expect(dependencies.deleteVideoEdit).toHaveBeenCalledWith({ serviceClient, userId: USER, editId: EDIT });
    expect(dependencies.enforceBackendRateLimit.mock.calls.map((call) => (call as unknown[])[1])).toEqual([
      { ...VIDEO_EDIT_MUTATION_RATE_LIMIT, key: USER },
      { ...VIDEO_EDIT_SAVE_RATE_LIMIT, key: USER },
      { ...VIDEO_EDIT_MUTATION_RATE_LIMIT, key: USER },
    ]);
  });

  it('reads versions as the caller, and keeps and deletes them as the service role', async () => {
    const { dependencies, versions, version } = setup();
    const one = { params: Promise.resolve({ id: EDIT, versionId: VERSION }) };
    expect((await versions.GET(request('GET'), context)).headers.get('cache-control')).toMatch(/private, no-store/u);
    await version.GET(request('GET'), one);
    expect(dependencies.listVideoEditVersions).toHaveBeenCalledWith({ supabase: userClient, userId: USER, editId: EDIT });
    expect(dependencies.readVideoEditVersion).toHaveBeenCalledWith({ supabase: userClient, userId: USER, editId: EDIT, versionId: VERSION });
    expect(dependencies.enforceBackendRateLimit).not.toHaveBeenCalled();
    expect((await versions.POST(request('POST', { title: 'First cut', user_id: 'x' }), context)).status).toBe(201);
    expect(dependencies.keepVideoEditVersion).toHaveBeenCalledWith({ serviceClient, userId: USER, editId: EDIT, input: { title: 'First cut' } });
    await version.DELETE(request('DELETE'), one);
    expect(dependencies.deleteVideoEditVersion).toHaveBeenCalledWith({ serviceClient, userId: USER, editId: EDIT, versionId: VERSION });
    expect(dependencies.enforceBackendRateLimit).toHaveBeenCalledTimes(2);
  });

  it('refuses a body that is no object, or larger than an edit, before anything is written', async () => {
    const { dependencies, one } = setup();
    for (const body of ['[1]', '"a"', '{', 'null']) expect((await one.PATCH(request('PATCH', body), context)).status).toBe(400);
    const large = await one.PATCH(request('PATCH', { doc: 'x'.repeat(VIDEO_EDIT_LIMITS.requestBytes) }), context);
    expect([large.status, (await large.json()).code]).toEqual([413, 'EDIT_TOO_LARGE']);
    const wide = await one.PATCH(request('PATCH', { doc: '漢'.repeat(VIDEO_EDIT_LIMITS.requestBytes / 3) }), context);
    expect(wide.status).toBe(413);
    expect(dependencies.saveVideoEdit).not.toHaveBeenCalled();
  });

  it('stops a caller who is over the limit, and fails closed when the count cannot be read', async () => {
    const over = setup({ enforceBackendRateLimit: vi.fn(async () => { throw new BackendRateLimitError({ scope: 'video-edit:save', limit: 600, retryAfterSeconds: 9 } as never); }) });
    expect((await over.one.PATCH(request('PATCH', {}), context)).status).toBe(429);
    const broken = setup({ enforceBackendRateLimit: vi.fn(async () => { throw new Error('down'); }) });
    expect((await broken.one.PATCH(request('PATCH', {}), context)).status).toBe(500);
    expect(broken.dependencies.saveVideoEdit).not.toHaveBeenCalled();
  });

  it('saves a film as the caller, counted by the day, and has its poster made once it is new', async () => {
    const { dependencies, films } = setup();
    const saved = await films.POST(request('POST', { storagePath: 'uploads/a/film.mp4', seconds: 12, title: 'x' }, { 'Idempotency-Key': VERSION }), context);
    expect([saved.status, await saved.json()]).toEqual([201, { film: { id: VERSION, title: null } }]);
    expect(dependencies.saveVideoEditFilm).toHaveBeenCalledWith({ supabase: userClient, serviceClient, userId: USER, editId: EDIT, input: { storagePath: 'uploads/a/film.mp4', seconds: 12, saveKey: VERSION }, admit: expect.any(Function) });
    // The service counts it, once it knows there is a film to save. Past the day's most, that answer is the route's.
    expect(dependencies.enforceBackendRateLimit).not.toHaveBeenCalled();
    const saves = vi.fn(async ({ admit }: { admit: () => Promise<void> }) => (await admit(), { ok: true, status: 201, body: {} }));
    const counted = setup({ saveVideoEditFilm: saves });
    expect((await counted.films.POST(request('POST', {}), context)).status).toBe(201);
    expect(counted.dependencies.enforceBackendRateLimit).toHaveBeenCalledExactlyOnceWith(serviceClient, { ...VIDEO_EDIT_FILM_RATE_LIMIT, key: USER });
    const full = setup({ saveVideoEditFilm: saves, enforceBackendRateLimit: vi.fn(async () => { throw new BackendRateLimitError({ retryAfterSeconds: 60 } as never); }) });
    const over = await full.films.POST(request('POST', {}), context);
    expect([over.status, over.headers.get('retry-after')]).toEqual([429, '60']);
    expect(full.dependencies.wakeMediaPreviewRepair).not.toHaveBeenCalled();
    expect(dependencies.wakeMediaPreviewRepair).toHaveBeenCalledOnce();

    // One it had already, and one that was not saved, need none. One that cannot be sent is the next pass's to make.
    for (const answered of [{ ok: true, status: 200, body: {} }, { ok: false, status: 400, body: {} }]) {
      const other = setup({ saveVideoEditFilm: vi.fn(async () => answered) });
      expect((await other.films.POST(request('POST', {}), context)).status).toBe(answered.status);
      expect(other.dependencies.wakeMediaPreviewRepair).not.toHaveBeenCalled();
    }
    const asleep = setup({ wakeMediaPreviewRepair: vi.fn(async () => { throw new Error('refused'); }) });
    expect((await asleep.films.POST(request('POST', {}), context)).status).toBe(201);
  });

  it('says what sounds cost to a registered account, counting nothing, and starts one as a creator’s run', async () => {
    const { dependencies, sounds } = setup();
    const priced = await sounds.GET(request('GET'));
    expect([priced.status, await priced.json()]).toEqual([200, { prices: editSoundPrices() }]);
    expect(priced.headers.get('cache-control')).toMatch(/private, no-store/u);
    expect(dependencies.authenticateRequest).toHaveBeenCalledWith(expect.any(Request), { requireIdentity: requireRegisteredUser });
    expect(dependencies.enforceBackendRateLimit).not.toHaveBeenCalled();
    const visitor = setup({ authenticateRequest: vi.fn(async () => new Response('no', { status: 401 })) });
    expect((await visitor.sounds.GET(request('GET'))).status).toBe(401);

    vi.stubEnv('KIE_AI_API_KEY', 'kie');
    const press = request('POST', { kind: 'effect' });
    await startSound(press);
    vi.unstubAllEnvs();
    expect(paid.post).toHaveBeenCalledExactlyOnceWith({ kieApiKey: 'kie', postGenerationForRoute: postEditSoundForRoute, request: press });
  });

  it('is shells over the adapter', () => {
    expect(readFileSync('src/app/api/edits/sounds/route.ts', 'utf8')).toContain('export const { GET } = createVideoEditSoundRouteHandlers();');
    expect(readFileSync('src/app/api/edits/route.ts', 'utf8')).toContain('export const { GET, POST } = createVideoEditCollectionRouteHandlers();');
    expect(readFileSync('src/app/api/edits/[id]/route.ts', 'utf8')).toContain('export const { DELETE, GET, PATCH } = createVideoEditRouteHandlers();');
    expect(readFileSync('src/app/api/edits/[id]/versions/route.ts', 'utf8')).toContain('export const { GET, POST } = createVideoEditVersionCollectionRouteHandlers();');
    expect(readFileSync('src/app/api/edits/[id]/versions/[versionId]/route.ts', 'utf8')).toContain('export const { DELETE, GET } = createVideoEditVersionRouteHandlers();');
  });
});
