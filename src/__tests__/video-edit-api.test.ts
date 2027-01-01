import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LayoutFetch } from '@/lib/layout-session-fetch';
import { createEditApi, inTime } from '@/lib/video-edit-api';
import { addText } from '@/lib/video-edit-ops';

import { editOf, made } from './video-edit-test-support';

const answering = (answer: () => Promise<Response> | Response) => {
  const send = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(async () => answer());
  return { api: createEditApi(send as unknown as LayoutFetch), send };
};

describe('an answer to the editor', () => {
  afterEach(() => void vi.useRealTimers());

  it('that is cut off is none, though it began with a yes: nobody can say what it held', async () => {
    const { api } = answering(() => new Response('{"edit": {"docVer', { status: 200, headers: { 'content-type': 'application/json' } }));
    await expect(api.save('e1', 3, editOf(5))).resolves.toEqual({ ok: false, status: 0, code: null, body: {} });
  });

  it('is waited for no longer than a minute, and then called off', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | null | undefined;
    const { api } = answering(() => new Promise<Response>(() => {}));
    const slow = createEditApi(((_path: string, init?: RequestInit) => {
      signal = init?.signal;
      return new Promise<Response>(() => {});
    }) as unknown as LayoutFetch);
    const ended = vi.fn();
    void slow.save('e1', 3, editOf(5)).then(ended);
    void api.list().then(ended);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(ended).toHaveBeenCalledTimes(2);
    expect(ended).toHaveBeenCalledWith({ ok: false, status: 0, code: null, body: {} });
    expect(signal?.aborted).toBe(true);
  });

  it('is what the work came to, where it came in time', async () => {
    await expect(inTime(1_000, async () => 'done')).resolves.toBe('done');
    await expect(inTime(1_000, async () => { throw new Error('refused'); })).rejects.toThrow('refused');
  });
});

describe('a save', () => {
  it('is marked to outlive its page only where the browser would send it: counted in bytes, not in letters', async () => {
    const { api, send } = answering(() => Response.json({ edit: { docVersion: 4 } }));
    let small = editOf(5);
    let large = editOf(5);
    for (let n = 0; n < 70; n++) {
      small = made(addText(small, 1, 'a'.repeat(280)));
      large = made(addText(large, 1, 'ക'.repeat(280)));
    }
    await api.save('e1', 3, small);
    await api.save('e1', 3, large);
    const sent = send.mock.calls.map(([, init]) => ({ letters: String(init?.body).length, keepalive: init?.keepalive ?? false }));
    expect(sent.every(({ letters }) => letters < 60_000)).toBe(true);
    expect(sent.map(({ keepalive }) => keepalive)).toEqual([true, false]);
  });
});
