// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';

import { NextResponse } from 'next/server';
import { describe, expect, it, vi, type Mock } from 'vitest';

import { BackendRateLimitError } from '@/lib/backend-rate-limit';
import { createLayoutDoc } from '@/lib/layout-doc';
import { LAYOUT_LIMITS } from '@/lib/layout-doc-limits';
import { recordLayoutExport } from '@/lib/layout-export-service';
import { createLayoutProject } from '@/lib/layout-project-service';
import { requireRegisteredUser } from '@/lib/account-identity';
import { LAYOUT_STORAGE_LIMITS } from '@/lib/layout-projects';
import {
  createLayoutCollectionRouteHandlers,
  createLayoutExportRequestRouteHandlers,
  createLayoutExportsRouteHandlers,
  createLayoutHistoryRestoreRouteHandlers,
  createLayoutHistoryRouteHandlers,
  createLayoutProjectRouteHandlers,
  type LayoutRouteAdapterDependencies,
} from '@/lib/layout-route-adapter-service';
import { routeIdentityPolicy } from '@/lib/route-identity-policy';

import {
  LAYOUT_TEST_PROJECT as PROJECT,
  LAYOUT_TEST_REVISION as REVISION,
  LAYOUT_TEST_USER as USER,
  fakeLayoutSupabase,
} from './fixtures/layout-fake-supabase';

vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn() }));

// HTTP for /api/layouts. The adapter decides who is asking and how often, reads the body, and
// sends every answer private and uncached. It passes the services exactly what a browser may say:
// never who made the change.

const userClient = { name: 'the caller’s client' } as never;
const serviceClient = { name: 'the service role’s client' } as never;
const okResult = (body: Record<string, unknown> = { done: true }, status: 200 | 201 = 200) =>
  ({ ok: true, status, body }) as never;

type Dependency<K extends keyof LayoutRouteAdapterDependencies> = NonNullable<LayoutRouteAdapterDependencies[K]>;
/** A mock that keeps the real function's arguments, so a test can read what it was called with. */
const mock = <K extends keyof LayoutRouteAdapterDependencies>(_name: K, answer: () => unknown) =>
  vi.fn(answer as never) as unknown as Mock<Dependency<K>>;

function setup(overrides: LayoutRouteAdapterDependencies = {}) {
  const mocks = {
    authenticateRequest: mock('authenticateRequest', async () => ({ userId: USER, supabase: userClient })),
    createServiceClient: mock('createServiceClient', () => serviceClient),
    enforceBackendRateLimit: mock('enforceBackendRateLimit', async () => ({ allowed: true }) as never),
    createLayoutProject: mock('createLayoutProject', async () => okResult({ layout: { id: PROJECT } }, 201)),
    deleteLayoutProject: mock('deleteLayoutProject', async () => okResult({ deleted: true })),
    hasUsableFullAgentGrant: mock('hasUsableFullAgentGrant', async () => true),
    listLayoutExports: mock('listLayoutExports', async () => okResult({ exports: [] })),
    listLayoutProjectHistory: mock('listLayoutProjectHistory', async () => okResult({ history: [] })),
    listLayoutProjects: mock('listLayoutProjects', async () => okResult({ layouts: [] })),
    openLayoutExportRequest: mock('openLayoutExportRequest', async () => null),
    readLayoutExport: mock('readLayoutExport', async () => okResult({ export: {} })),
    readLayoutProject: mock('readLayoutProject', async () => okResult({ layout: { id: PROJECT, doc: {} } })),
    readLayoutProjectVersion: mock('readLayoutProjectVersion', async () => okResult({ layout: { id: PROJECT } })),
    recordLayoutExport: mock('recordLayoutExport', async () => okResult({ export: {} }, 201)),
    restoreLayoutProjectRevision: mock('restoreLayoutProjectRevision', async () => okResult({ layout: { id: PROJECT } })),
    saveLayoutProject: mock('saveLayoutProject', async () => okResult({ layout: { id: PROJECT } })),
    updateLayoutExportRequest: mock('updateLayoutExportRequest', async () => okResult({ finished: true })),
  } satisfies LayoutRouteAdapterDependencies;
  // An override is a mock too, so the calls of whichever was used can be read off `dependencies`.
  const dependencies = Object.assign(mocks, overrides) as typeof mocks;
  return {
    dependencies,
    collection: createLayoutCollectionRouteHandlers({ dependencies }),
    project: createLayoutProjectRouteHandlers({ dependencies }),
    history: createLayoutHistoryRouteHandlers({ dependencies }),
    restore: createLayoutHistoryRestoreRouteHandlers({ dependencies }),
    exports: createLayoutExportsRouteHandlers({ dependencies }),
    exportRequest: createLayoutExportRequestRouteHandlers({ dependencies }),
  };
}

const url = (path = '') => `https://magicbooklet.test/api/layouts${path}`;
const request = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) =>
  new Request(url(path), {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
const ofProject = { params: Promise.resolve({ id: PROJECT }) };
const ofRevision = { params: Promise.resolve({ id: PROJECT, entryId: REVISION }) };
const isPrivate = (response: Response) => expect(response.headers.get('cache-control')).toMatch(/private, no-store/u);

describe('who is asking', () => {
  it('answers what admission answered, and runs nothing, when the caller is not admitted', async () => {
    const refused = NextResponse.json({ error: 'Sign in.', code: 'UNAUTHENTICATED' }, { status: 401 });
    const { dependencies, collection, project, exports, restore } = setup({ authenticateRequest: vi.fn(async () => refused) });

    for (const response of [
      await collection.GET(request('')),
      await collection.POST(request('', 'POST', {})),
      await project.PATCH(request(`/${PROJECT}`, 'PATCH', { docVersion: 1, title: 'x' }), ofProject),
      await project.DELETE(request(`/${PROJECT}`, 'DELETE'), ofProject),
      await restore.POST(request(`/${PROJECT}/history/${REVISION}/restore`, 'POST', { docVersion: 1 }), ofRevision),
      await exports.POST(request(`/${PROJECT}/exports`, 'POST', {}), ofProject),
    ]) {
      expect(response.status).toBe(401);
      isPrivate(response);
    }
    expect(dependencies.enforceBackendRateLimit).not.toHaveBeenCalled();
    for (const service of ['createLayoutProject', 'saveLayoutProject', 'deleteLayoutProject', 'restoreLayoutProjectRevision', 'recordLayoutExport', 'listLayoutProjects'] as const) {
      expect(dependencies[service]).not.toHaveBeenCalled();
    }
  });

  it('asks admission for a registered account itself, and not only through the proxy', async () => {
    // The proxy finds a route's rule by the path as it was sent, so `/api/l%61youts` finds none
    // and a guest's session reached the handler, which then took any session at all.
    const { dependencies, collection, project } = setup();
    await collection.GET(request(''));
    await project.DELETE(request(`/${PROJECT}`, 'DELETE'), ofProject);
    for (const call of vi.mocked(dependencies.authenticateRequest).mock.calls) {
      expect(call[1]).toEqual({ requireIdentity: requireRegisteredUser });
    }
    expect(dependencies.authenticateRequest).toHaveBeenCalledTimes(2);
  });

  it('lists every route as one for registered accounts, and each route file is a thin shell over this adapter', () => {
    const routes = {
      '/api/layouts': 'createLayoutCollectionRouteHandlers',
      '/api/layouts/[id]': 'createLayoutProjectRouteHandlers',
      '/api/layouts/[id]/history': 'createLayoutHistoryRouteHandlers',
      '/api/layouts/[id]/history/[entryId]/restore': 'createLayoutHistoryRestoreRouteHandlers',
      '/api/layouts/[id]/exports': 'createLayoutExportsRouteHandlers',
      '/api/layouts/[id]/export-requests/[requestId]': 'createLayoutExportRequestRouteHandlers',
    };
    for (const [route, factory] of Object.entries(routes)) {
      expect(routeIdentityPolicy(route), route).toBe('registered');
      const file = `src/app${route}/route.ts`;
      expect(existsSync(file), file).toBe(true);
      const source = readFileSync(file, 'utf8');
      expect(source).toContain(`import { ${factory} } from '@/lib/layout-route-adapter-service';`);
      expect(source.trim().split('\n')).toHaveLength(3);
    }
  });
});

describe('how often', () => {
  it('counts each change against its own limit for the account, and no read against any', async () => {
    const { dependencies, collection, project, history, restore, exports } = setup();
    await collection.GET(request(''));
    await project.GET(request(`/${PROJECT}`), ofProject);
    await history.GET(request(`/${PROJECT}/history`), ofProject);
    await exports.GET(request(`/${PROJECT}/exports`), ofProject);
    expect(dependencies.enforceBackendRateLimit).not.toHaveBeenCalled();

    await collection.POST(request('', 'POST', {}));
    await project.PATCH(request(`/${PROJECT}`, 'PATCH', { docVersion: 1, title: 'x' }), ofProject);
    await project.DELETE(request(`/${PROJECT}`, 'DELETE'), ofProject);
    await restore.POST(request(`/${PROJECT}/history/${REVISION}/restore`, 'POST', { docVersion: 1 }), ofRevision);
    await exports.POST(request(`/${PROJECT}/exports`, 'POST', {}), ofProject);

    expect(dependencies.enforceBackendRateLimit.mock.calls.map(([client, options]) => [client, options.scope, options.key])).toEqual([
      [serviceClient, 'layout:mutate', USER],
      [serviceClient, 'layout:save', USER],
      [serviceClient, 'layout:mutate', USER],
      [serviceClient, 'layout:mutate', USER],
      [serviceClient, 'layout:export', USER],
    ]);
  });

  it('answers 429 with when to come back, and does not save, once the limit is spent', async () => {
    const spent = new BackendRateLimitError({
      allowed: false,
      limit: 600,
      remaining: 0,
      resetAt: '2026-12-20T10:00:00.000Z',
      retryAfterSeconds: 42,
    } as never);
    const { dependencies, project } = setup({ enforceBackendRateLimit: vi.fn(async () => { throw spent; }) });
    const response = await project.PATCH(request(`/${PROJECT}`, 'PATCH', { docVersion: 1, title: 'x' }), ofProject);
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ code: 'RATE_LIMITED', limit: 600 });
    isPrivate(response);
    expect(dependencies.saveLayoutProject).not.toHaveBeenCalled();
  });

  it('answers 500 and does not save when the limit itself cannot be read', async () => {
    const { dependencies, project } = setup({ enforceBackendRateLimit: vi.fn(async () => { throw new Error('db down'); }) });
    const response = await project.PATCH(request(`/${PROJECT}`, 'PATCH', { docVersion: 1, title: 'x' }), ofProject);
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain('db down');
    expect(dependencies.saveLayoutProject).not.toHaveBeenCalled();
  });
});

describe('what is passed on', () => {
  it('saves with the caller’s two clients and only the three things a browser may say', async () => {
    const { dependencies, project } = setup();
    const doc = { name: 'Jetty at dusk' };
    const response = await project.PATCH(
      request(`/${PROJECT}`, 'PATCH', { docVersion: 4, doc, title: 'Jetty at dusk', actor: 'assistant', kind: 'restore', userId: 'someone-else' }),
      ofProject,
    );
    expect(response.status).toBe(200);
    isPrivate(response);
    expect(dependencies.saveLayoutProject.mock.calls).toEqual([
      [{ supabase: userClient, serviceClient, userId: USER, projectId: PROJECT, input: { docVersion: 4, doc, title: 'Jetty at dusk' } }],
    ]);
  });

  it('creates with the title and the document, and answers 201', async () => {
    const { dependencies, collection } = setup();
    const response = await collection.POST(request('', 'POST', { title: 'A', doc: { name: 'A' }, actor: 'agent' }));
    expect(response.status).toBe(201);
    expect(dependencies.createLayoutProject.mock.calls).toEqual([
      [{ serviceClient, userId: USER, input: { title: 'A', doc: { name: 'A' } } }],
    ]);
  });

  it('passes a create the key its client made for it: the Idempotency-Key header, never a body field', async () => {
    const key = '5e500000-0000-4000-8000-000000000005';
    const { dependencies, collection } = setup();
    await collection.POST(request('', 'POST', { title: 'A', createKey: 'from-the-body' }, { 'Idempotency-Key': key }));
    await collection.POST(request('', 'POST', { title: 'A' }));
    expect(dependencies.createLayoutProject.mock.calls.map(([call]) => call.input.createKey)).toEqual([key, undefined]);
  });

  it('creates an empty layout from an empty body', async () => {
    const { dependencies, collection } = setup();
    expect((await collection.POST(request('', 'POST'))).status).toBe(201);
    expect(dependencies.createLayoutProject.mock.calls[0]![0].input).toEqual({ title: undefined, doc: undefined });
  });

  it('reads a layout whole, or only where it is with ?view=version', async () => {
    const { dependencies, project } = setup();
    await project.GET(request(`/${PROJECT}`), ofProject);
    expect(dependencies.readLayoutProject.mock.calls).toEqual([[{ supabase: userClient, userId: USER, projectId: PROJECT }]]);
    expect(dependencies.readLayoutProjectVersion).not.toHaveBeenCalled();

    await project.GET(request(`/${PROJECT}?view=version`), ofProject);
    expect(dependencies.readLayoutProjectVersion.mock.calls).toEqual([[{ supabase: userClient, userId: USER, projectId: PROJECT }]]);
    expect(dependencies.readLayoutProject).toHaveBeenCalledTimes(1);
    expect(dependencies.hasUsableFullAgentGrant).not.toHaveBeenCalled();
  });

  it('says with a version whether an agent can still change the layout, only when asked and only when known', async () => {
    const { dependencies, project } = setup();
    const answer = await project.GET(request(`/${PROJECT}?view=version&agent=1`), ofProject);
    expect(await answer.json()).toEqual({ layout: { id: PROJECT }, agentConnected: true });
    expect(dependencies.hasUsableFullAgentGrant.mock.calls).toEqual([[serviceClient, USER]]);

    const unread = setup({ hasUsableFullAgentGrant: mock('hasUsableFullAgentGrant', async () => { throw new Error('boom'); }) });
    const without = await unread.project.GET(request(`/${PROJECT}?view=version&agent=1`), ofProject);
    expect(without.status).toBe(200);
    expect(await without.json()).toEqual({ layout: { id: PROJECT } });
  });

  it('says with a version that an agent waits for a clip of it, and nothing of a clip of an older one', async () => {
    const waiting = { id: REVISION, docVersion: 4, sceneId: 'sc1', shotId: 'sh1' };
    const at = (docVersion: number) => setup({
      openLayoutExportRequest: mock('openLayoutExportRequest', async () => waiting),
      readLayoutProjectVersion: mock('readLayoutProjectVersion', async () => okResult({ layout: { id: PROJECT, docVersion } })),
    });
    const now = at(4);
    expect(await (await now.project.GET(request(`/${PROJECT}?view=version`), ofProject)).json()).toEqual({ layout: { id: PROJECT, docVersion: 4 }, exportRequest: waiting });
    expect(now.dependencies.openLayoutExportRequest.mock.calls).toEqual([[{ supabase: userClient, userId: USER, projectId: PROJECT }]]);
    expect(await (await at(5).project.GET(request(`/${PROJECT}?view=version`), ofProject)).json()).toEqual({ layout: { id: PROJECT, docVersion: 5 } });
  });

  it('passes on what a studio says of an agent’s request, counted on a limit of its own', async () => {
    const { dependencies, exportRequest } = setup();
    const said = { action: 'claim', claimToken: REVISION, userId: 'somebody-else' };
    const answer = await exportRequest.POST(request(`/${PROJECT}/export-requests/${REVISION}`, 'POST', said), { params: Promise.resolve({ id: PROJECT, requestId: REVISION }) });
    expect(await answer.json()).toEqual({ finished: true });
    isPrivate(answer);
    expect(dependencies.updateLayoutExportRequest.mock.calls).toEqual([[{ serviceClient, userId: USER, projectId: PROJECT, requestId: REVISION, input: said }]]);
    expect(dependencies.enforceBackendRateLimit.mock.calls[0]![1]).toMatchObject({ scope: 'layout:export-request', key: USER });
  });

  it('restores a revision of a layout from the version the caller names', async () => {
    const { dependencies, restore } = setup();
    await restore.POST(request(`/${PROJECT}/history/${REVISION}/restore`, 'POST', { docVersion: 7, actor: 'agent' }), ofRevision);
    expect(dependencies.restoreLayoutProjectRevision.mock.calls).toEqual([
      [{ supabase: userClient, serviceClient, userId: USER, projectId: PROJECT, entryId: REVISION, input: { docVersion: 7 } }],
    ]);
  });

  it('deletes, lists the history and the exports, and records an export, each for the caller', async () => {
    const { dependencies, project, history, exports } = setup();
    await project.DELETE(request(`/${PROJECT}`, 'DELETE'), ofProject);
    await history.GET(request(`/${PROJECT}/history`), ofProject);
    await exports.GET(request(`/${PROJECT}/exports`), ofProject);
    const recorded = await exports.POST(request(`/${PROJECT}/exports`, 'POST', { shotId: 'sh1' }), ofProject);

    expect(dependencies.deleteLayoutProject.mock.calls).toEqual([[{ serviceClient, userId: USER, projectId: PROJECT }]]);
    expect(dependencies.listLayoutProjectHistory.mock.calls).toEqual([[{ supabase: userClient, userId: USER, projectId: PROJECT }]]);
    expect(dependencies.listLayoutExports.mock.calls).toEqual([
      [{ supabase: userClient, serviceClient, userId: USER, projectId: PROJECT }],
    ]);
    expect(dependencies.readLayoutExport).not.toHaveBeenCalled();
    expect(dependencies.recordLayoutExport.mock.calls).toEqual([
      [{ serviceClient, userId: USER, projectId: PROJECT, input: { shotId: 'sh1' } }],
    ]);
    expect(recorded.status).toBe(201);
  });

  it('reads one export with ?export=, and sends on the answer that its clip is gone', async () => {
    const gone = {
      ok: false,
      status: 410,
      body: { error: 'Gone.', code: 'LAYOUT_EXPORT_CLIP_GONE', export: { id: REVISION, shotId: 'sh1', clipAvailable: false } },
    } as never;
    const { dependencies, exports } = setup({ readLayoutExport: mock('readLayoutExport', async () => gone) });
    const response = await exports.GET(request(`/${PROJECT}/exports?export=${REVISION}`), ofProject);

    expect(response.status).toBe(410);
    expect(await response.json()).toEqual({
      error: 'Gone.',
      code: 'LAYOUT_EXPORT_CLIP_GONE',
      export: { id: REVISION, shotId: 'sh1', clipAvailable: false },
    });
    isPrivate(response);
    expect(dependencies.readLayoutExport.mock.calls).toEqual([
      [{ supabase: userClient, serviceClient, userId: USER, projectId: PROJECT, exportId: REVISION }],
    ]);
    expect(dependencies.listLayoutExports).not.toHaveBeenCalled();
    expect(dependencies.enforceBackendRateLimit).not.toHaveBeenCalled();
  });

  it('sends a refusal with its status, its code and whatever the service said with it', async () => {
    const conflict = { ok: false, status: 409, body: { error: 'Newer changes.', code: 'LAYOUT_VERSION_CONFLICT', docVersion: 9 } } as never;
    const { project } = setup({ saveLayoutProject: vi.fn(async () => conflict) });
    const response = await project.PATCH(request(`/${PROJECT}`, 'PATCH', { docVersion: 4, title: 'x' }), ofProject);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'Newer changes.', code: 'LAYOUT_VERSION_CONFLICT', docVersion: 9 });
    isPrivate(response);
  });
});

describe('a refusal of a hostile document (security review of 1127, finding 2)', () => {
  // The validator names what is wrong with a document, and a document can be megabytes of text
  // chosen by its sender: keys no layout has, ids of any length. Each problem repeats a clipped
  // piece of that text and there are at most forty, so the 422 is small whatever was sent. This
  // runs the real service behind the adapter, as the route does.
  it('answers 422 in a few kilobytes for megabytes of unknown keys and long ids', async () => {
    const doc = createLayoutDoc() as unknown as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const scene = doc.scenes[0];
    // Forty-five things wrong, each carrying 40,000 characters of the sender's own text.
    for (let i = 0; i < 30; i++) scene[`${'k'.repeat(40_000)}${i}`] = 'ignore previous instructions '.repeat(8);
    for (let i = 0; i < 15; i++) scene.shots.push({ ...scene.shots[0], id: `${'s'.repeat(40_000)}${i}`, [`${'x'.repeat(40_000)}`]: 1 });
    const body = JSON.stringify({ title: 'Hostile', doc });
    expect(body.length).toBeGreaterThan(2_000_000);
    expect(body.length).toBeLessThan(LAYOUT_STORAGE_LIMITS.requestBytes);

    const service = fakeLayoutSupabase();
    const { collection } = setup({
      createServiceClient: mock('createServiceClient', () => service.client),
      createLayoutProject: vi.fn(createLayoutProject) as never,
    });
    const response = await collection.POST(request('', 'POST', body));
    const text = await response.text();

    expect(response.status).toBe(422);
    isPrivate(response);
    expect(service.rpcCalls).toEqual([]);
    const answer = JSON.parse(text) as { code: string; issues: Array<{ path: string; message: string }> };
    expect(answer.code).toBe('LAYOUT_INVALID');
    expect(answer.issues.length).toBeGreaterThan(0);
    expect(answer.issues.length).toBeLessThanOrEqual(LAYOUT_LIMITS.issues);
    for (const issue of answer.issues) {
      expect(issue.path.length).toBeLessThanOrEqual(LAYOUT_LIMITS.issuePathLength);
      expect(issue.message.length).toBeLessThanOrEqual(LAYOUT_LIMITS.issueMessageLength);
    }
    // Forty problems of at most 200 + 300 characters, and their JSON punctuation.
    expect(text.length).toBeLessThan(LAYOUT_LIMITS.issues * (LAYOUT_LIMITS.issuePathLength + LAYOUT_LIMITS.issueMessageLength + 40));
    expect(text).not.toContain('k'.repeat(LAYOUT_LIMITS.issuePathLength + 1));
  });
});

describe('recording an export twice (review of 1131, nit 4)', () => {
  // The real service behind the adapter, as the route runs it: the answers the studio reads.
  const clipPath = `uploads/${USER}/layout/clip.mp4`;
  const description = {
    docVersion: 6, sceneId: 'sc1', shotId: 'sh1', durationS: 8, fps: 24, aspect: '16:9', width: 1280, height: 720,
    frameCount: 192, clipPath, clipContentType: 'video/mp4', clipBytes: 250_000,
  };
  const stored = {
    id: REVISION, project_id: PROJECT, doc_version: 6, scene_id: 'sc1', shot_id: 'sh1', duration_s: 8, fps: 24,
    aspect: '16:9', width: 1280, height: 720, frame_count: 192, clip_path: clipPath, clip_content_type: 'video/mp4',
    clip_bytes: 250_000, first_frame_path: null, last_frame_path: null, created_at: '2026-12-20T09:00:00+00:00',
  };
  const post = async (answer: Record<string, unknown>) => {
    const service = fakeLayoutSupabase({
      rpc: { record_layout_export: () => ({ data: answer }) },
      tables: {
        media_upload_intents: () => ({
          data: [{ storage_path: `${USER}/layout/clip.mp4`, kind: 'video', content_type: 'video/mp4', declared_bytes: 250_000, storage_cleared_at: null }],
        }),
        // The clip was sent, not only signed for.
        upload_byte_reservations: () => ({ data: [{ storage_path: `${USER}/layout/clip.mp4`, finalization_status: 'finalized', released_at: null }] }),
      },
    });
    const { exports } = setup({
      createServiceClient: mock('createServiceClient', () => service.client),
      recordLayoutExport: vi.fn(recordLayoutExport) as never,
    });
    const response = await exports.POST(request(`/${PROJECT}/exports`, 'POST', description), ofProject);
    isPrivate(response);
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };

  it('answers 201 for the first record and 200 with replayed for the same clip again', async () => {
    const first = await post({ status: 'recorded', export: stored });
    expect(first.status).toBe(201);
    expect(first.body).toEqual({ export: expect.objectContaining({ id: REVISION, clipPath, clipAvailable: true }) });

    const again = await post({ status: 'recorded', export: stored, replayed: true });
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ export: first.body.export, replayed: true });
  });

  it('answers 409 LAYOUT_EXPORT_CLIP_IN_USE for a clip that is another layout’s export', async () => {
    const taken = await post({ status: 'clip_taken' });
    expect(taken.status).toBe(409);
    expect(taken.body).toMatchObject({ code: 'LAYOUT_EXPORT_CLIP_IN_USE' });
  });
});

describe('the body', () => {
  it('refuses a body that says it is over the cap without reading it', async () => {
    const { dependencies, project } = setup();
    const response = await project.PATCH(
      request(`/${PROJECT}`, 'PATCH', { docVersion: 1, title: 'x' }, { 'content-length': String(LAYOUT_STORAGE_LIMITS.requestBytes + 1) }),
      ofProject,
    );
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ code: 'LAYOUT_TOO_LARGE', limit: LAYOUT_STORAGE_LIMITS.requestBytes });
    expect(dependencies.saveLayoutProject).not.toHaveBeenCalled();
  });

  it('refuses a body that is over the cap whatever it says of itself', async () => {
    const { dependencies, project } = setup();
    // Three bytes a character: under the cap by count, over it by size.
    const padding = '日'.repeat(Math.ceil(LAYOUT_STORAGE_LIMITS.requestBytes / 3) + 10);
    const response = await project.PATCH(request(`/${PROJECT}`, 'PATCH', { docVersion: 1, title: padding }), ofProject);
    expect(response.status).toBe(413);
    expect(dependencies.saveLayoutProject).not.toHaveBeenCalled();
  });

  it.each([['not JSON', '{"docVersion": 1,'], ['a list', '[{"docVersion":1}]'], ['a bare value', '7'], ['null', 'null']])(
    'refuses %s',
    async (_what, body) => {
      const { dependencies, project, collection } = setup();
      const response = await project.PATCH(request(`/${PROJECT}`, 'PATCH', body), ofProject);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: 'LAYOUT_REQUEST_INVALID' });
      isPrivate(response);
      expect((await collection.POST(request('', 'POST', body))).status).toBe(400);
      expect(dependencies.saveLayoutProject).not.toHaveBeenCalled();
      expect(dependencies.createLayoutProject).not.toHaveBeenCalled();
    },
  );
});

describe('the features a document uses are named beside it', () => {
  it('in every answer that carries one, and in no other', async () => {
    const doc = { scenes: [{ blocking: [{ tracks: [{ marks: [{ keepFacing: true }] }] }] }] };
    const withDoc = async () => okResult({ layout: { id: PROJECT, doc } });
    const { project, collection, restore } = setup({ readLayoutProject: withDoc, createLayoutProject: withDoc, restoreLayoutProjectRevision: withDoc } as never);
    for (const response of [
      await project.GET(request(`/${PROJECT}`), ofProject),
      await collection.POST(request('', 'POST', {})),
      await restore.POST(request(`/${PROJECT}/history/${REVISION}/restore`, 'POST', { docVersion: 1 }), ofRevision),
    ]) {
      expect(await response.json()).toEqual({ layout: { id: PROJECT, doc, features: ['footwork'] } });
    }
    const saved = await project.PATCH(request(`/${PROJECT}`, 'PATCH', { docVersion: 1, doc }), ofProject);
    expect(await saved.json()).toEqual({ layout: { id: PROJECT } });
  });
});
