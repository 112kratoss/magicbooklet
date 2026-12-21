// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { createLayoutListApi } from '@/lib/layout-list-client';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const html = (status: number) => new Response('<html>Bad gateway</html>', { status, headers: { 'Content-Type': 'text/html' } });

type Call = [string, RequestInit | undefined];
function apiAnswering(...answers: Array<Response | Error>) {
  const fetchImpl = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => {
    const next = answers.shift();
    if (!next) throw new Error('No answer was prepared for this request.');
    if (next instanceof Error) throw next;
    return next;
  });
  return { api: createLayoutListApi(fetchImpl), calls: fetchImpl.mock.calls as Call[] };
}

const saved = (docVersion: number, title: string) =>
  json(200, { layout: { id: 'a', title, docVersion, summary: {}, createdAt: '', updatedAt: '2026-12-20T11:00:00.000Z' } });

describe('reading the list', () => {
  it('asks for the account’s layouts and reads them', async () => {
    const { api, calls } = apiAnswering(json(200, { layouts: [{ id: 'a', title: 'A', docVersion: 2, summary: { shots: 1 }, updatedAt: 'x' }], limit: 50 }));
    const answer = await api.list();
    expect(calls).toEqual([['/api/layouts', { method: 'GET' }]]);
    expect(answer).toEqual({ ok: true, page: { layouts: [{ id: 'a', title: 'A', docVersion: 2, scenes: 0, shots: 1, subjects: 0, updatedAt: 'x' }], limit: 50 } });
  });

  it('is not a list when the request fails, is refused, or answers something else', async () => {
    for (const answer of [new Error('offline'), json(401, { error: 'Sign in' }), html(502), json(200, { ok: true })]) {
      expect(await apiAnswering(answer).api.list()).toEqual({ ok: false });
    }
  });
});

describe('renaming a layout', () => {
  it('sends the name alone, at the version the list read', async () => {
    const { api, calls } = apiAnswering(saved(4, 'Finale'));
    const answer = await api.rename('a b', { docVersion: 3, title: 'Finale' });
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe('/api/layouts/a%20b');
    expect(calls[0][1]).toMatchObject({ method: 'PATCH', body: JSON.stringify({ docVersion: 3, title: 'Finale' }) });
    expect(answer).toEqual({ ok: true, title: 'Finale', docVersion: 4, updatedAt: '2026-12-20T11:00:00.000Z' });
  });

  it('sends it once more at the server’s version when the layout was saved elsewhere meanwhile', async () => {
    const conflict = () => json(409, { error: 'Changed elsewhere.', code: 'LAYOUT_VERSION_CONFLICT', docVersion: 7 });
    const { api, calls } = apiAnswering(conflict(), saved(8, 'Finale'));
    expect(await api.rename('a', { docVersion: 3, title: 'Finale' })).toMatchObject({ ok: true, docVersion: 8 });
    expect(calls.map(([, init]) => JSON.parse(String(init?.body)).docVersion)).toEqual([3, 7]);

    // And only once: a layout being saved as we speak is not chased.
    const again = apiAnswering(conflict(), conflict());
    expect(await again.api.rename('a', { docVersion: 3, title: 'Finale' })).toEqual({ ok: false, reason: 'failed', message: 'Changed elsewhere.' });
    expect(again.calls).toHaveLength(2);
  });

  it('says a layout is gone, hands on the server’s sentence for a name it refused, and fails on anything else', async () => {
    const rename = (answer: Response | Error) => apiAnswering(answer).api.rename('a', { docVersion: 3, title: 'Finale' });
    expect(await rename(json(404, { error: 'Layout not found.' }))).toEqual({ ok: false, reason: 'missing', message: 'Layout not found.' });
    expect(await rename(json(400, { error: 'title must be 1 to 60 characters of plain text.', code: 'LAYOUT_REQUEST_INVALID' }))).toEqual({
      ok: false,
      reason: 'refused',
      code: 'LAYOUT_REQUEST_INVALID',
      message: 'title must be 1 to 60 characters of plain text.',
    });
    expect(await rename(json(422, { error: 'The document is not a valid layout.', code: 'LAYOUT_INVALID' }))).toMatchObject({ reason: 'refused', code: 'LAYOUT_INVALID' });
    // A session that ended is no judgement of the name.
    expect(await rename(json(401, { error: 'Sign in.' }))).toMatchObject({ ok: false, reason: 'failed' });
    expect(await rename(json(403, { error: 'Not allowed.' }))).toMatchObject({ ok: false, reason: 'failed' });
    // Too many requests is no judgement of the name.
    expect(await rename(json(429, { error: 'Slow down.' }))).toMatchObject({ ok: false, reason: 'failed' });
    expect(await rename(html(504))).toEqual({ ok: false, reason: 'failed', message: '' });
    expect(await rename(new Error('offline'))).toEqual({ ok: false, reason: 'failed', message: '' });
    // A success that says nothing of the layout is not taken on trust.
    expect(await rename(json(200, {}))).toEqual({ ok: false, reason: 'failed', message: '' });
  });
});

describe('deleting a layout', () => {
  it('asks for it, and takes a layout already gone as deleted', async () => {
    const { api, calls } = apiAnswering(json(200, { deleted: true }));
    expect(await api.remove('a b')).toEqual({ ok: true });
    expect(calls).toEqual([['/api/layouts/a%20b', { method: 'DELETE' }]]);
    expect(await apiAnswering(json(404, { error: 'Layout not found.' })).api.remove('a')).toEqual({ ok: true });
  });

  it('fails when the server did not answer that it is gone', async () => {
    for (const answer of [html(502), json(429, {}), new Error('offline')]) {
      expect(await apiAnswering(answer).api.remove('a')).toEqual({ ok: false, reason: 'failed' });
    }
  });
});
