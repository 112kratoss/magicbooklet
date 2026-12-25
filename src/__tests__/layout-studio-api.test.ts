// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { createLayoutStudioApi, type LayoutExportReport } from '@/lib/layout-studio-api';

const doc = { id: 'd' } as unknown as LayoutDoc;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe("the layout studio's calls to the layout routes", () => {
  it('creates with a POST and saves with a PATCH that names the version', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(201, { layout: { id: 'layout-1', docVersion: 1 } }))
      .mockResolvedValueOnce(json(200, { layout: { id: 'layout-1', docVersion: 2 } }));
    const api = createLayoutStudioApi(fetchImpl);

    expect(await api.create({ title: 'T', doc })).toEqual({ ok: true, id: 'layout-1', docVersion: 1, replayed: false });
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/layouts');
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ method: 'POST', keepalive: true });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ title: 'T', doc });

    expect(await api.save('layout-1', { docVersion: 1, doc })).toEqual({ ok: true, id: 'layout-1', docVersion: 2, replayed: false });
    expect(fetchImpl.mock.calls[1][0]).toBe('/api/layouts/layout-1');
    expect(fetchImpl.mock.calls[1][1].method).toBe('PATCH');
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({ docVersion: 1, doc });
  });

  it('asks where a layout is and who took it there, and whether an agent still can only when told to', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(200, { layout: { id: 'layout-1', docVersion: 5, changedBy: 'agent', changedAt: 'x' } }))
      .mockResolvedValueOnce(json(200, { layout: { id: 'layout-1', docVersion: 5, changedBy: 'user' }, agentConnected: false }))
      .mockResolvedValueOnce(json(404, { error: 'Layout not found.' }))
      .mockResolvedValueOnce(json(200, { layout: { docVersion: 5, changedBy: 'nobody' } }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(json(401, { error: 'Unauthorized' }));
    const api = createLayoutStudioApi(fetchImpl);
    expect(await api.version('layout-1')).toEqual({ ok: true, docVersion: 5, changedBy: 'agent' });
    expect(await api.version('layout-1', { agent: true })).toEqual({ ok: true, docVersion: 5, changedBy: 'user', agentConnected: false });
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual(['/api/layouts/layout-1?view=version', '/api/layouts/layout-1?view=version&agent=1']);
    expect(await api.version('gone')).toEqual({ ok: false, reason: 'missing' });
    expect(await api.version('layout-1')).toEqual({ ok: false, reason: 'failed' });
    expect(await api.version('layout-1')).toEqual({ ok: false, reason: 'failed' });
    expect(await api.version('layout-1')).toEqual({ ok: false, reason: 'signedOut' });
  });

  it('gives a save, a create and a read a deadline too: one that never settled held every later save behind it', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new DOMException('The operation timed out.', 'TimeoutError'));
    const api = createLayoutStudioApi(fetchImpl);
    expect(await api.save('layout-1', { docVersion: 1, doc: { name: 'x' } as never })).toMatchObject({ ok: false, reason: 'failed' });
    expect(await api.create({ title: 'x', doc: { name: 'x' } as never })).toMatchObject({ ok: false, reason: 'failed' });
    expect(await api.load('layout-1')).toEqual({ ok: false, reason: 'failed' });
    for (const call of fetchImpl.mock.calls) expect(call[1].signal).toBeInstanceOf(AbortSignal);
  });

  it('gives the question a deadline, so one that never settles does not end the following', async () => {
    const fetchImpl = vi.fn().mockRejectedValueOnce(new DOMException('The operation timed out.', 'TimeoutError'));
    const api = createLayoutStudioApi(fetchImpl);
    expect(await api.version('layout-1')).toEqual({ ok: false, reason: 'failed' });
    expect(fetchImpl.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it('reads when it changed and which clip an agent waits for, and nothing of a request it cannot use', async () => {
    const exportRequest = { id: 'request-1', docVersion: 5, sceneId: 'scene-1', shotId: 'shot-1' };
    const layout = { docVersion: 5, changedBy: 'agent', changedAt: '2026-12-22T10:00:00+00:00' };
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(200, { layout, exportRequest: { ...exportRequest, extra: 1 } }))
      .mockResolvedValueOnce(json(200, { layout, exportRequest: { id: 'request-1' } }));
    const api = createLayoutStudioApi(fetchImpl);
    const read = { ok: true, docVersion: 5, changedBy: 'agent', changedAt: Date.UTC(2026, 11, 22, 10) };
    expect(await api.version('layout-1')).toEqual({ ...read, exportRequest });
    expect(await api.version('layout-1')).toEqual(read);
  });

  it('takes an agent’s request and says how it ended', async () => {
    const answers: Array<Response | Error> = [
      json(200, { request: {}, askedBy: 'Claude' }), json(200, { request: {}, askedBy: null }), json(409, { code: 'LAYOUT_EXPORT_REQUEST_TAKEN' }),
      json(409, { code: 'LAYOUT_EXPORT_REQUEST_SETTLED' }), json(404, {}), json(429, {}), json(500, {}), new TypeError('Failed to fetch'),
    ];
    const fetchImpl = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => {
      const answer = answers.shift()!;
      if (answer instanceof Error) throw answer;
      return answer;
    });
    const api = createLayoutStudioApi(fetchImpl);
    const claims = [];
    while (answers.length) claims.push(await api.claimExportRequest('layout-1', 'request-1', 'token-1'));
    expect(claims).toEqual([
      { ok: true, askedBy: 'Claude' }, { ok: true, askedBy: null }, { ok: false, reason: 'taken' }, { ok: false, reason: 'over' }, { ok: false, reason: 'over' },
      { ok: false, reason: 'failed' }, { ok: false, reason: 'failed' }, { ok: false, reason: 'failed' },
    ]);
    expect(fetchImpl.mock.calls[0]![0]).toBe('/api/layouts/layout-1/export-requests/request-1');
    expect(JSON.parse(String(fetchImpl.mock.calls[0]![1]!.body))).toEqual({ action: 'claim', claimToken: 'token-1' });
    // The layout is held still while it is asked, so the question does not wait for ever.
    expect(fetchImpl.mock.calls[0]![1]!.signal).toBeInstanceOf(AbortSignal);

    fetchImpl.mockClear();
    answers.push(json(200, { finished: true }), json(409, {}), json(503, {}), new TypeError('Failed to fetch'));
    const ends = [
      await api.finishExportRequest('layout-1', 'request-1', 'token-1', { exportId: 'export-1' }),
      await api.finishExportRequest('layout-1', 'request-1', 'token-1', { failure: 'stopped' }),
      await api.finishExportRequest('layout-1', 'request-1', 'token-1', { failure: 'stopped' }),
      await api.finishExportRequest('layout-1', 'request-1', 'token-1', { failure: 'stopped' }),
    ];
    expect(ends).toEqual(['finished', 'over', 'failed', 'failed']);
    expect(fetchImpl.mock.calls.slice(0, 2).map(([, init]) => JSON.parse(String(init!.body)))).toEqual([
      { action: 'finish', claimToken: 'token-1', exportId: 'export-1' },
      { action: 'finish', claimToken: 'token-1', failure: 'stopped' },
    ]);
    expect(fetchImpl.mock.calls[0]![1]!.keepalive).toBe(true);
  });

  it('reads a stale save as a conflict with the server version, and tells the other refusals apart', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(409, { error: 'newer', code: 'LAYOUT_VERSION_CONFLICT', docVersion: 9 }))
      .mockResolvedValueOnce(json(404, { error: 'Not found.', code: 'LAYOUT_NOT_FOUND' }))
      .mockResolvedValueOnce(json(422, { error: 'The layout is not valid.', code: 'LAYOUT_INVALID' }))
      // The platform's own page for a function that timed out.
      .mockResolvedValueOnce(new Response('<html>504</html>', { status: 504 }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      // A success whose body cannot be read is not a save.
      .mockResolvedValueOnce(new Response('', { status: 200 }));
    const api = createLayoutStudioApi(fetchImpl);
    const save = () => api.save('layout-1', { docVersion: 1, doc });

    expect(await save()).toEqual({ ok: false, reason: 'conflict', docVersion: 9 });
    expect(await save()).toEqual({ ok: false, reason: 'missing', code: 'LAYOUT_NOT_FOUND', message: 'Not found.' });
    expect(await save()).toEqual({ ok: false, reason: 'refused', code: 'LAYOUT_INVALID', message: 'The layout is not valid.' });
    expect(await save()).toEqual({ ok: false, reason: 'failed', code: null, message: '' });
    expect(await save()).toEqual({ ok: false, reason: 'failed', code: null, message: '' });
    expect(await save()).toEqual({ ok: false, reason: 'failed', code: null, message: '' });
  });

  it('asks the browser to finish a save after the page, leaving or not, when it is small enough to be', async () => {
    const fetchImpl = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => json(200, { layout: { id: 'layout-1', docVersion: 2 } }));
    const api = createLayoutStudioApi(fetchImpl);
    await api.save('layout-1', { docVersion: 1, doc }, { leaving: true });
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ keepalive: true });

    const big = { id: 'd', notes: 'x'.repeat(70_000) } as unknown as LayoutDoc;
    await api.save('layout-1', { docVersion: 1, doc: big }, { leaving: true });
    expect(fetchImpl.mock.calls[1][1]).toMatchObject({ keepalive: false });
    // A save made while the page is open is finished after it too: the tab may close as it flies.
    await api.save('layout-1', { docVersion: 1, doc });
    expect(fetchImpl.mock.calls[2][1]).toMatchObject({ keepalive: true });
  });

  it('loads a layout, and says missing or failed', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(200, { layout: { id: 'layout-1', title: 'Stored', docVersion: 3, doc } }))
      .mockResolvedValueOnce(json(404, { error: 'Not found.' }))
      .mockResolvedValueOnce(json(500, { error: 'Something went wrong. Try again.' }))
      .mockResolvedValueOnce(json(200, { layout: { id: 'layout-1', docVersion: 3 } }));
    const api = createLayoutStudioApi(fetchImpl);

    expect(await api.load('layout 1')).toEqual({ ok: true, id: 'layout-1', title: 'Stored', docVersion: 3, doc });
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/layouts/layout%201');
    expect(await api.load('gone')).toEqual({ ok: false, reason: 'missing' });
    expect(await api.load('layout-1')).toEqual({ ok: false, reason: 'failed' });
    // An answer with no document in it is not a layout to open.
    expect(await api.load('layout-1')).toEqual({ ok: false, reason: 'failed' });
  });

  it('reads the features a layout uses beside it, and nothing where the server named none', async () => {
    const doc = { version: 1 };
    const layout = { id: 'layout-1', title: 'T', docVersion: 3, doc };
    const fetched = vi.fn().mockResolvedValueOnce(json(200, { layout: { ...layout, features: ['fight', 7, 'from-tomorrow'] } })).mockResolvedValueOnce(json(200, { layout }));
    const api = createLayoutStudioApi(fetched);
    expect(await api.load('layout-1')).toEqual({ ok: true, ...layout, features: ['fight', 'from-tomorrow'] });
    expect(await api.load('layout-1')).toEqual({ ok: true, ...layout });
  });

  it('records an export, and tells an unsaved version from the other refusals', async () => {
    const report = {
      docVersion: 4,
      sceneId: 'scene-1',
      shotId: 'shot-1',
      durationS: 7,
      fps: 24,
      aspect: '16:9',
      width: 1280,
      height: 720,
      frameCount: 168,
      clipPath: 'uploads/user-1/clip.mp4',
      clipContentType: 'video/mp4' as const,
      clipBytes: 10,
      firstFramePath: null,
      lastFramePath: null,
    };
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(201, { export: { id: 'export-1' } }))
      .mockResolvedValueOnce(json(409, { error: 'Save the layout, then export.', code: 'LAYOUT_EXPORT_VERSION_UNKNOWN', docVersion: 3 }))
      .mockResolvedValueOnce(json(400, { error: "The export's clipPath is missing or not allowed.", code: 'LAYOUT_EXPORT_INVALID' }))
      .mockResolvedValueOnce(new Response('<html>502</html>', { status: 502 }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const api = createLayoutStudioApi(fetchImpl);

    expect(await api.recordExport('layout 1', report)).toEqual({ ok: true, exportId: 'export-1' });
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/layouts/layout%201/exports');
    expect(fetchImpl.mock.calls[0][1].method).toBe('POST');
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual(report);
    expect(await api.recordExport('layout-1', report)).toEqual({ ok: false, reason: 'unsaved', message: 'Save the layout, then export.' });
    expect(await api.recordExport('layout-1', report)).toMatchObject({ ok: false, reason: 'refused' });
    expect(await api.recordExport('layout-1', report)).toEqual({ ok: false, reason: 'failed', message: '' });
    expect(await api.recordExport('layout-1', report)).toEqual({ ok: false, reason: 'failed', message: '' });
  });

  it('takes a repeat of a record as the record, and a clip that is another layout’s as its own answer', async () => {
    const fetchImpl = vi
      .fn()
      // The same clip recorded again for the same layout: the record it already has.
      .mockResolvedValueOnce(json(200, { export: { id: 'export-1' }, replayed: true }))
      .mockResolvedValueOnce(
        json(409, { error: 'This clip is already recorded as an export of another layout. Export the shot again.', code: 'LAYOUT_EXPORT_CLIP_IN_USE' }),
      );
    const api = createLayoutStudioApi(fetchImpl);
    const report = { clipPath: 'uploads/user-1/street-crossing-layout.mp4' } as LayoutExportReport;
    expect(await api.recordExport('layout-1', report)).toEqual({ ok: true, exportId: 'export-1' });
    expect(await api.recordExport('layout-2', report)).toEqual({
      ok: false,
      reason: 'clipInUse',
      message: 'This clip is already recorded as an export of another layout. Export the shot again.',
    });
  });

  it("finds a clip's record among the layout's exports, and says when it cannot look", async () => {
    const exports = [
      { id: 'export-2', clipPath: 'uploads/user-1/later.mp4' },
      { id: 'export-1', clipPath: 'uploads/user-1/street-crossing-layout.mp4' },
    ];
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(200, { exports }))
      .mockResolvedValueOnce(json(200, { exports }))
      .mockResolvedValueOnce(json(200, { exports: [] }))
      .mockResolvedValueOnce(json(404, { error: 'Layout not found.', code: 'LAYOUT_NOT_FOUND' }))
      .mockResolvedValueOnce(new Response('<html>502</html>', { status: 502 }))
      .mockResolvedValueOnce(json(200, { somethingElse: true }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const api = createLayoutStudioApi(fetchImpl);

    expect(await api.findExport('layout 1', 'uploads/user-1/street-crossing-layout.mp4')).toEqual({ ok: true, exportId: 'export-1' });
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/layouts/layout%201/exports');
    expect(fetchImpl.mock.calls[0][1].method).toBe('GET');
    // Not on record: the caller may record it.
    expect(await api.findExport('layout-1', 'uploads/user-1/never-recorded.mp4')).toEqual({ ok: true, exportId: null });
    expect(await api.findExport('layout-1', 'uploads/user-1/street-crossing-layout.mp4')).toEqual({ ok: true, exportId: null });
    // Could not look: never read as "not on record".
    expect(await api.findExport('layout-1', 'x')).toEqual({ ok: false });
    expect(await api.findExport('layout-1', 'x')).toEqual({ ok: false });
    expect(await api.findExport('layout-1', 'x')).toEqual({ ok: false });
    expect(await api.findExport('layout-1', 'x')).toEqual({ ok: false });
  });

  it('sends a message to the assistant by the same way of asking as every other request', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(
      json(200, { outcome: 'answered', reply: 'Hi.', applied: [], docVersion: 4, layout: null, problems: [], charge: { credits: 1, remainingCredits: 9 } }),
    );
    const api = createLayoutStudioApi(fetchImpl);
    const key = '5e500000-0000-4000-8000-000000000005';
    const answer = await api.assistant('layout-1', { message: 'Move June.', docVersion: 4, history: [] }, key);
    expect(answer).toMatchObject({ ok: true, answer: { outcome: 'answered', reply: 'Hi.', charge: { credits: 1, remainingCredits: 9 } } });
    // One request, made by the function this object was given: what that function adds to a
    // request (the sign-in) it adds to this one.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/layouts/layout-1/assistant');
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ method: 'POST', headers: { 'Idempotency-Key': key } });
  });
});
