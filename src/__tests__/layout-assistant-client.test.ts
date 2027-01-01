// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { createLayoutAssistantClient } from '@/lib/layout-assistant-client';
import { buildSampleLayout } from '@/lib/layout-studio-sample-scene';

const KEY = '5e500000-0000-4000-8000-000000000005';
const REQUEST = { message: 'Move June.', docVersion: 4, shotId: 'shot-1', history: [{ role: 'user' as const, text: 'Place June.' }] };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function client(response: Response | Error) {
  const fetchImpl = vi.fn(async (...request: [string, RequestInit?]) => {
    void request;
    if (response instanceof Error) throw response;
    return response;
  });
  return { fetchImpl, send: createLayoutAssistantClient(fetchImpl) };
}

describe('the studio\'s call to the layout assistant', () => {
  it('posts the message to the layout\'s own route, under the key it was given', async () => {
    const { fetchImpl, send } = client(json({ outcome: 'answered', reply: 'Hi.', applied: [], docVersion: 4, layout: null, problems: [], charge: { credits: 1, remainingCredits: 499 } }));
    await send('layout/1', REQUEST, KEY);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('/api/layouts/layout%2F1/assistant');
    expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': KEY } });
    expect(JSON.parse(init!.body as string)).toEqual(REQUEST);
  });

  it('gives up on an answer that never comes, as unreachable, which keeps the key for the retry', async () => {
    const { fetchImpl, send } = client(new DOMException('The operation timed out.', 'TimeoutError'));
    expect(await send('layout-1', REQUEST, KEY)).toEqual({ ok: false, reason: 'unreachable' });
    // The deadline is the request's own: without one a dead connection holds the studio's edits.
    expect(fetchImpl.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('asks nothing under a key that is not one', async () => {
    const { fetchImpl, send } = client(json({}));
    expect(await send('layout-1', REQUEST, 'not-a-key')).toEqual({ ok: false, reason: 'refused' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reads an answer as what an answer holds, as text', async () => {
    const doc = buildSampleLayout();
    const { send } = client(
      json({
        outcome: 'applied',
        reply: '<b>Moved</b> June.',
        applied: ['Moved June', 7, 'x'.repeat(400)],
        docVersion: 5,
        layout: { id: 'layout-1', title: 'Jetty', docVersion: 5, doc },
        problems: [{ shotId: 'shot-1', severity: 'warning', message: 'JUNE is out of frame <i>now</i>' }, { message: 9 }],
        charge: { credits: 2, remainingCredits: 498 },
        somethingElse: 'ignored',
      }),
    );
    const result = await send('layout-1', REQUEST, KEY);
    if (!result.ok) throw new Error('refused');
    expect(result.answer).toMatchObject({
      outcome: 'applied',
      reply: 'bMoved/b June.',
      docVersion: 5,
      layout: { title: 'Jetty', doc },
      problems: [{ shotId: 'shot-1', severity: 'warning', message: 'JUNE is out of frame inow/i' }],
      charge: { credits: 2, remainingCredits: 498 },
    });
    expect(result.answer.applied).toHaveLength(2);
    expect([...result.answer.applied[1]]).toHaveLength(200);
    expect(result.answer).not.toHaveProperty('somethingElse');
    expect(result.answer.replayed).toBeUndefined();
  });

  it('reads a repeated answer, which carries no document and may carry no price', async () => {
    const { send } = client(json({ outcome: 'applied', reply: 'Done.', applied: [], docVersion: 5, layout: null, problems: [], charge: null, replayed: true }));
    expect(await send('layout-1', REQUEST, KEY)).toEqual({
      ok: true,
      answer: { outcome: 'applied', reply: 'Done.', applied: [], docVersion: 5, layout: null, problems: [], charge: null, replayed: true },
    });
  });

  it('takes a 200 that is not an answer as a failure', async () => {
    for (const body of [{}, { outcome: 'applied' }, { outcome: 'done', docVersion: 5 }]) {
      // A 200 that cannot be read is an answer that was given: the outcome is not known, and nothing is claimed.
      expect(await client(json(body)).send('layout-1', REQUEST, KEY)).toEqual({ ok: false, reason: 'unknown' });
    }
  });

  it('says why a message was not answered', async () => {
    const cases: Array<[Response | Error, unknown]> = [
      [json({ code: 'INSUFFICIENT_CREDITS', requiredCredits: 1, remainingCredits: 0 }, 402), { ok: false, reason: 'credits', requiredCredits: 1, remainingCredits: 0 }],
      [json({ code: 'INSUFFICIENT_CREDITS' }, 402), { ok: false, reason: 'credits', requiredCredits: 1, remainingCredits: null }],
      [json({ code: 'LAYOUT_VERSION_CONFLICT', docVersion: 9 }, 409), { ok: false, reason: 'moved', docVersion: 9 }],
      [json({ code: 'RATE_LIMITED', retryAfterSeconds: 240 }, 429), { ok: false, reason: 'limited', retryAfterSeconds: 240 }],
      [json({ code: 'LAYOUT_ASSISTANT_COOLING_DOWN', because: 'unanswered', retryAfterSeconds: 420 }, 429), { ok: false, reason: 'coolingDown', retryAfterSeconds: 420, slow: false }],
      [json({ code: 'LAYOUT_ASSISTANT_COOLING_DOWN', because: 'slow', retryAfterSeconds: 7_200 }, 429), { ok: false, reason: 'coolingDown', retryAfterSeconds: 7_200, slow: true }],
      [json({ code: 'LAYOUT_ASSISTANT_IN_PROGRESS' }, 409), { ok: false, reason: 'busy' }],
      [json({ code: 'LAYOUT_ASSISTANT_ACCOUNT_BUSY', remainingCredits: 12, creditShortfall: 99 }, 409), { ok: false, reason: 'accountBusy', creditShortfall: 99 }],
      [json({ code: 'LAYOUT_ASSISTANT_ACCOUNT_BUSY', creditShortfall: 0 }, 409), { ok: false, reason: 'accountBusy', creditShortfall: null }],
      [json({ code: 'LAYOUT_ASSISTANT_ACCOUNT_BUSY' }, 409), { ok: false, reason: 'accountBusy', creditShortfall: null }],
      [json({ code: 'LAYOUT_ASSISTANT_KEY_USED' }, 409), { ok: false, reason: 'keyUsed' }],
      [json({ code: 'LAYOUT_ASSISTANT_NOT_READY' }, 503), { ok: false, reason: 'notReady' }],
      [json({ code: 'LAYOUT_ASSISTANT_LAYOUT_TOO_LARGE' }, 422), { ok: false, reason: 'tooLarge' }],
      [json({ code: 'UNAUTHENTICATED' }, 401), { ok: false, reason: 'signedOut' }],
      [json({ code: 'LAYOUT_ASSISTANT_REQUEST_INVALID' }, 400), { ok: false, reason: 'refused' }],
      [json({ code: 'LAYOUT_NOT_FOUND' }, 404), { ok: false, reason: 'refused' }],
      // Only the failure the server names as nothing done is told as that.
      [json({ code: 'LAYOUT_ASSISTANT_FAILED' }, 502), { ok: false, reason: 'failed' }],
      // The server could not tell what became of the message, and says so.
      [json({ code: 'LAYOUT_ASSISTANT_OUTCOME_UNKNOWN' }, 500), { ok: false, reason: 'unknown' }],
      [json({ code: 'SOMETHING_ELSE' }, 500), { ok: false, reason: 'unknown' }],
      // The platform's own page for a function that ran out of time: the message may have been answered.
      [new Response('<html>504</html>', { status: 504 }), { ok: false, reason: 'unknown' }],
      [new TypeError('Failed to fetch'), { ok: false, reason: 'unreachable' }],
    ];
    for (const [response, expected] of cases) expect(await client(response).send('layout-1', REQUEST, KEY)).toEqual(expected);
  });
});
