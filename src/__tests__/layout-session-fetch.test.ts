// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { createLayoutListApi, type LayoutListApi } from '@/lib/layout-list-client';
import { createLayoutSessionFetch, type LayoutFetch } from '@/lib/layout-session-fetch';
import { createLayoutStudioApi, type LayoutExportReport, type LayoutStudioApi } from '@/lib/layout-studio-api';

// The layout routes know the account by the Authorization header alone. The studio went live
// sending none, and every test had a server that did not ask: these ask.

const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const doc = { id: 'd', name: 'T' } as unknown as LayoutDoc;

const sessionOf = (token: string | null, user = 'user-1') => (token ? { access_token: token, user: { id: user } } : null);

function session(token: string | null, { fresh = null as string | null, freshUser = 'user-1' } = {}) {
  const send = vi.fn<LayoutFetch>(async (_url, init) => (new Headers(init?.headers).has('Authorization') ? json(200) : json(401)));
  const readSession = vi.fn(async () => sessionOf(fresh, freshUser));
  const made = createLayoutSessionFetch(sessionOf(token), { send, readSession });
  const bearers = () => send.mock.calls.map(([, init]) => new Headers(init?.headers).get('Authorization'));
  return { ...made, send, readSession, bearers };
}

// One entry for each request a client makes. A method added to a client is missing here until it
// is written down, which the compiler says.
const STUDIO: { [Name in keyof LayoutStudioApi]: (api: LayoutStudioApi) => Promise<unknown> } = {
  create: (api) => api.create({ title: 'T', doc }, { idempotencyKey: 'key' }),
  save: (api) => api.save('layout-1', { docVersion: 1, doc }, { leaving: true }),
  load: (api) => api.load('layout-1'),
  version: (api) => api.version('layout-1', { agent: true }),
  claimExportRequest: (api) => api.claimExportRequest('layout-1', 'request-1', 'claim'),
  finishExportRequest: (api) => api.finishExportRequest('layout-1', 'request-1', 'claim', { exportId: 'export-1' }),
  recordExport: (api) => api.recordExport('layout-1', {} as LayoutExportReport),
  findExport: (api) => api.findExport('layout-1', 'uploads/user-1/clip.mp4'),
  // A message to the assistant spends the creator's credits: it is theirs by the same session.
  assistant: (api) => api.assistant('layout-1', { message: 'Move June.', docVersion: 1, history: [] }, '5e500000-0000-4000-8000-000000000005'),
};
const LIST: { [Name in keyof LayoutListApi]: (api: LayoutListApi) => Promise<unknown> } = {
  list: (api) => api.list(),
  rename: (api) => api.rename('layout-1', { docVersion: 1, title: 'T' }),
  remove: (api) => api.remove('layout-1'),
};

describe('every request to the layout routes', () => {
  it.each(Object.entries(STUDIO))('carries the session from the studio: %s', async (_name, call) => {
    const { fetch, send, bearers, readSession } = session('token-1');
    await call(createLayoutStudioApi(fetch));
    expect(send).toHaveBeenCalledTimes(1);
    expect(bearers()).toEqual(['Bearer token-1']);
    expect(readSession).not.toHaveBeenCalled();
  });

  it.each(Object.entries(LIST))('carries the session from the list: %s', async (_name, call) => {
    const { fetch, bearers } = session('token-1');
    await call(createLayoutListApi(fetch));
    expect(bearers()).toEqual(['Bearer token-1']);
  });

  it('keeps what the request already said: its method, body, headers and keepalive', async () => {
    const { fetch, send } = session('token-1');
    await STUDIO.create(createLayoutStudioApi(fetch));
    const init = send.mock.calls[0]![1]!;
    expect(init).toMatchObject({ method: 'POST', keepalive: true, body: JSON.stringify({ title: 'T', doc }) });
    expect(Object.fromEntries(new Headers(init.headers))).toEqual({ authorization: 'Bearer token-1', 'content-type': 'application/json', 'idempotency-key': 'key' });
  });
});

describe('the token', () => {
  it('is used at once: a save sent as the page is left is on its way before the call returns', () => {
    const { fetch, send } = session('token-1');
    void createLayoutStudioApi(fetch).save('layout-1', { docVersion: 1, doc }, { leaving: true });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('is the page’s newest', async () => {
    const { fetch, hold, bearers } = session('token-1');
    hold(sessionOf('token-2'));
    await fetch('/api/layouts');
    expect(bearers()).toEqual(['Bearer token-2']);
  });

  it('is read where the page holds none yet, and held from then on', async () => {
    const { fetch, bearers, readSession } = session(null, { fresh: 'token-1' });
    await fetch('/api/layouts');
    await fetch('/api/layouts');
    expect(bearers()).toEqual(['Bearer token-1', 'Bearer token-1']);
    expect(readSession).toHaveBeenCalledTimes(1);
  });

  it('is read again after a 401, and the same request is sent once more: a tab that slept past its hour', async () => {
    const { fetch, send, bearers } = session('expired', { fresh: 'token-2' });
    send.mockResolvedValueOnce(json(401));
    const response = await fetch('/api/layouts', { method: 'POST', body: 'x', headers: { 'Idempotency-Key': 'key' } });
    expect(response.status).toBe(200);
    expect(bearers()).toEqual(['Bearer expired', 'Bearer token-2']);
    expect(send.mock.calls[1]![1]).toMatchObject({ method: 'POST', body: 'x', headers: { 'Idempotency-Key': 'key' } });
    await fetch('/api/layouts');
    expect(bearers()[2]).toBe('Bearer token-2');
  });

  it.each([
    ['the session has ended', null],
    ['the session still has that very token', 'token-1'],
  ])('is not tried again when %s: the 401 is the answer', async (_what, fresh) => {
    const { fetch, send } = session('token-1', { fresh });
    send.mockResolvedValue(json(401));
    expect((await fetch('/api/layouts')).status).toBe(401);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('is tried once more and no further', async () => {
    const { fetch, send } = session('token-1', { fresh: 'token-2' });
    send.mockResolvedValue(json(401));
    expect((await fetch('/api/layouts')).status).toBe(401);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('is sent nowhere when there is none: the request goes without, and is refused', async () => {
    const { fetch, bearers } = session(null);
    expect((await fetch('/api/layouts')).status).toBe(401);
    expect(bearers()).toEqual([null]);
  });
});

describe('the account', () => {
  const created = (api: LayoutStudioApi) => api.create({ title: 'T', doc }, { idempotencyKey: 'key' });

  it('stays the one the page was opened by: another account’s session, once the page hears of it, sends nothing as theirs', async () => {
    const { fetch, hold, bearers } = session('a-1', { fresh: 'b-1', freshUser: 'user-2' });
    hold(sessionOf('b-1', 'user-2'));
    expect(await created(createLayoutStudioApi(fetch))).toMatchObject({ ok: false });
    expect(bearers()).toEqual([null]);
  });

  it('stays so when the page has not heard: a 401 is not answered with another account’s session', async () => {
    const { fetch, send, bearers } = session('a-1', { fresh: 'b-1', freshUser: 'user-2' });
    send.mockResolvedValue(json(401));
    expect(await created(createLayoutStudioApi(fetch))).toMatchObject({ ok: false });
    expect(bearers()).toEqual(['Bearer a-1']);
  });

  it('is taken up again when it signs back in', async () => {
    const { fetch, hold, bearers } = session('a-1');
    hold(sessionOf('b-1', 'user-2'));
    hold(sessionOf('a-2'));
    await fetch('/api/layouts');
    expect(bearers()).toEqual(['Bearer a-2']);
  });

  it('is the first one seen where the page had no session yet', async () => {
    const { fetch, hold, bearers } = session(null, { fresh: 'a-1' });
    await fetch('/api/layouts');
    hold(sessionOf('b-1', 'user-2'));
    await fetch('/api/layouts');
    expect(bearers()).toEqual(['Bearer a-1', 'Bearer a-1']);
  });
});
