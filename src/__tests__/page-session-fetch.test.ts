// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { createPageSessionFetch, type PageFetch } from '@/lib/page-session-fetch';
import { createEditApi, type EditApi } from '@/lib/video-edit-api';
import { createEditLibrary, type EditLibrary } from '@/lib/video-edit-library';

import { editOf } from './video-edit-test-support';

// The editor's routes know the account by the Authorization header alone. A page that went live
// sending none passed every test, since each had a server that did not ask: these ask.

const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const doc = editOf(5);

const sessionOf = (token: string | null, user = 'user-1') => (token ? { access_token: token, user: { id: user } } : null);

function session(token: string | null, { fresh = null as string | null, freshUser = 'user-1' } = {}) {
  const send = vi.fn<PageFetch>(async (_url, init) => (new Headers(init?.headers).has('Authorization') ? json(200) : json(401)));
  const readSession = vi.fn(async () => sessionOf(fresh, freshUser));
  const made = createPageSessionFetch(sessionOf(token), { send, readSession });
  const bearers = () => send.mock.calls.map(([, init]) => new Headers(init?.headers).get('Authorization'));
  return { ...made, send, readSession, bearers };
}

// One entry for each request a client makes. A method added to a client is missing here until it
// is written down, which the compiler says.
const EDITS: { [Name in keyof EditApi]: (api: EditApi) => Promise<unknown> } = {
  list: (api) => api.list(),
  read: (api) => api.read('edit-1'),
  create: (api) => api.create('key', doc),
  save: (api) => api.save('edit-1', 1, doc),
  rename: (api) => api.rename('edit-1', 1, 'T'),
  remove: (api) => api.remove('edit-1'),
  versions: (api) => api.versions('edit-1'),
  keepVersion: (api) => api.keepVersion('edit-1', null),
  readVersion: (api) => api.readVersion('edit-1', 'version-1'),
  removeVersion: (api) => api.removeVersion('edit-1', 'version-1'),
  saveFilm: (api) => api.saveFilm('edit-1', { storagePath: 'uploads/user-1/film.mp4', seconds: 5 }, 'key'),
  soundPrices: (api) => api.soundPrices(),
  // A voice or a sound spends the creator's credits: it is theirs by the same session.
  startSound: (api) => api.startSound({} as Parameters<EditApi['startSound']>[0], 4, 'key'),
};
const LIBRARY: { [Name in keyof EditLibrary]: (library: EditLibrary) => Promise<unknown> } = {
  page: (library) => library.page('clip', null),
  find: (library) => library.find(['creation-1']),
  chase: (library) => library.chase('creation-1'),
};

describe('every request of the editor', () => {
  it.each(Object.entries(EDITS))('carries the session to its routes: %s', async (_name, call) => {
    const { fetch, send, bearers, readSession } = session('token-1');
    await call(createEditApi(fetch));
    expect(send).toHaveBeenCalledTimes(1);
    expect(bearers()).toEqual(['Bearer token-1']);
    expect(readSession).not.toHaveBeenCalled();
  });

  it.each(Object.entries(LIBRARY))('carries the session to the library: %s', async (_name, call) => {
    const { fetch, bearers } = session('token-1');
    await call(createEditLibrary(fetch)).catch(() => undefined);
    expect(bearers()).toEqual(['Bearer token-1']);
  });

  it('keeps what the request already said: its method, body, headers and keepalive', async () => {
    const { fetch, send } = session('token-1');
    await fetch('/api/edits', { method: 'POST', body: 'x', keepalive: true, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'key' } });
    const init = send.mock.calls[0]![1]!;
    expect(init).toMatchObject({ method: 'POST', keepalive: true, body: 'x' });
    expect(Object.fromEntries(new Headers(init.headers))).toEqual({ authorization: 'Bearer token-1', 'content-type': 'application/json', 'idempotency-key': 'key' });
  });
});

describe('the token', () => {
  it('is used at once: a save sent as the page is left is on its way before the call returns', () => {
    const { fetch, send } = session('token-1');
    void createEditApi(fetch).save('edit-1', 1, doc);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('is the page’s newest', async () => {
    const { fetch, hold, bearers } = session('token-1');
    hold(sessionOf('token-2'));
    await fetch('/api/edits');
    expect(bearers()).toEqual(['Bearer token-2']);
  });

  it('is read where the page holds none yet, and held from then on', async () => {
    const { fetch, bearers, readSession } = session(null, { fresh: 'token-1' });
    await fetch('/api/edits');
    await fetch('/api/edits');
    expect(bearers()).toEqual(['Bearer token-1', 'Bearer token-1']);
    expect(readSession).toHaveBeenCalledTimes(1);
  });

  it('is read again after a 401, and the same request is sent once more: a tab that slept past its hour', async () => {
    const { fetch, send, bearers } = session('expired', { fresh: 'token-2' });
    send.mockResolvedValueOnce(json(401));
    const response = await fetch('/api/edits', { method: 'POST', body: 'x', headers: { 'Idempotency-Key': 'key' } });
    expect(response.status).toBe(200);
    expect(bearers()).toEqual(['Bearer expired', 'Bearer token-2']);
    expect(send.mock.calls[1]![1]).toMatchObject({ method: 'POST', body: 'x', headers: { 'Idempotency-Key': 'key' } });
    await fetch('/api/edits');
    expect(bearers()[2]).toBe('Bearer token-2');
  });

  it.each([
    ['the session has ended', null],
    ['the session still has that very token', 'token-1'],
  ])('is not tried again when %s: the 401 is the answer', async (_what, fresh) => {
    const { fetch, send } = session('token-1', { fresh });
    send.mockResolvedValue(json(401));
    expect((await fetch('/api/edits')).status).toBe(401);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('is tried once more and no further', async () => {
    const { fetch, send } = session('token-1', { fresh: 'token-2' });
    send.mockResolvedValue(json(401));
    expect((await fetch('/api/edits')).status).toBe(401);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('is sent nowhere when there is none: the request goes without, and is refused', async () => {
    const { fetch, bearers } = session(null);
    expect((await fetch('/api/edits')).status).toBe(401);
    expect(bearers()).toEqual([null]);
  });
});

describe('the account', () => {
  const created = (api: EditApi) => api.create('key', doc);

  it('stays the one the page was opened by: another account’s session, once the page hears of it, sends nothing as theirs', async () => {
    const { fetch, hold, bearers } = session('a-1', { fresh: 'b-1', freshUser: 'user-2' });
    hold(sessionOf('b-1', 'user-2'));
    expect(await created(createEditApi(fetch))).toMatchObject({ ok: false });
    expect(bearers()).toEqual([null]);
  });

  it('stays so when the page has not heard: a 401 is not answered with another account’s session', async () => {
    const { fetch, send, bearers } = session('a-1', { fresh: 'b-1', freshUser: 'user-2' });
    send.mockResolvedValue(json(401));
    expect(await created(createEditApi(fetch))).toMatchObject({ ok: false });
    expect(bearers()).toEqual(['Bearer a-1']);
  });

  it('is taken up again when it signs back in', async () => {
    const { fetch, hold, bearers } = session('a-1');
    hold(sessionOf('b-1', 'user-2'));
    hold(sessionOf('a-2'));
    await fetch('/api/edits');
    expect(bearers()).toEqual(['Bearer a-2']);
  });

  it('is the first one seen where the page had no session yet', async () => {
    const { fetch, hold, bearers } = session(null, { fresh: 'a-1' });
    await fetch('/api/edits');
    hold(sessionOf('b-1', 'user-2'));
    await fetch('/api/edits');
    expect(bearers()).toEqual(['Bearer a-1', 'Bearer a-1']);
  });
});
