import { beforeEach, describe, expect, it, vi } from 'vitest';

import { WebCatalogRequestError } from '@/lib/generation-model-client';
import { createStartKeeper, START_KEPT_MS } from '@/lib/video-edit-start-keeper';
import { createEditStarts, type StartAnswer } from '@/lib/video-edit-starts';
import { sendSound, startAnswerOf } from '@/lib/video-edit-send';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';

// What an edit pays for is paid for once: also where its answer was lost and the page was loaded again,
// left and opened again, or asked about it at a bad moment.

type Place = { time: number };
type Run = { words: string };
const yes = (creationId: string | null = 'made'): StartAnswer => ({ ok: true, creationId });
const unsure: StartAnswer = { ok: false, why: 'unsure', message: '' };
const run = async () => ({ run: { words: 'A door slams' } });

let keys = 0;
/** The edit open in a page of this tab: each has a memory of its own and one storage between them. */
function page(answers: Array<StartAnswer | Promise<StartAnswer>>, userId = 'me') {
  const send = vi.fn<(sent: Run, key: string) => Promise<StartAnswer>>(async () => answers.shift() ?? unsure);
  const put = vi.fn(() => true);
  const started = vi.fn();
  const starts = createEditStarts<Place, Run>({ send, put, started, newKey: () => `key-${++keys}`, keeper: createStartKeeper('sound', 'edit-1', userId) });
  return { starts, send, put, started, sentKeys: () => send.mock.calls.map(([, key]) => key) };
}
const kept = () => createStartKeeper<Place, Run>('sound', 'edit-1', 'me').read();

beforeEach(() => {
  keys = 0;
  window.sessionStorage.clear();
});

describe('a start whose answer was lost', () => {
  it('is asked about under its own key by the page that is loaded next, which sends nothing new until it knows', async () => {
    const before = page([unsure]);
    await expect(before.starts.start({ time: 2 }, run)).resolves.toBe(false);

    const after = page([yes('sound-9'), yes('sound-10')]);
    expect(after.starts.getState()).toEqual({ starting: null, trouble: { why: 'unsure', place: { time: 2 } } });
    await expect(after.starts.start({ time: 5 }, run)).resolves.toBe(false);
    expect(after.send).not.toHaveBeenCalled();
    await expect(after.starts.again()).resolves.toBe(true);
    expect(after.send).toHaveBeenCalledExactlyOnceWith({ words: 'A door slams' }, 'key-1');
    expect(after.put).toHaveBeenCalledExactlyOnceWith({ time: 2 }, { words: 'A door slams' }, 'sound-9');
    // Over: the next one is a start of its own, here and in a page that is loaded again.
    expect(kept()).toBeNull();
    await expect(after.starts.start({ time: 5 }, run)).resolves.toBe(true);
    expect(after.sentKeys()).toEqual(['key-1', 'key-2']);
  });

  it('is kept from before it is sent: the page may go while it is on its way', async () => {
    let land: (answer: StartAnswer) => void = () => {};
    const { starts } = page([new Promise((resolve) => (land = resolve))]);
    const sent = starts.start({ time: 1 }, run);
    await vi.waitFor(() => expect(kept()).toMatchObject({ key: 'key-1', place: { time: 1 } }));
    land(yes());
    await sent;
    expect(kept()).toBeNull();
  });

  it('is not forgotten because the site would not look: too many requests, a sign-in that ended, a site that is down', async () => {
    const turnedAway: StartAnswer = { ok: false, why: 'refused', message: 'Too many requests.', unread: true };
    const { starts, sentKeys, put } = page([unsure, turnedAway, turnedAway, yes('late')]);
    await starts.start({ time: 0 }, run);
    for (let turn = 0; turn < 2; turn++) {
      await expect(starts.again()).resolves.toBe(false);
      expect(starts.getState().trouble).toEqual({ why: 'unsure', asked: true, place: { time: 0 } });
      expect(kept()).not.toBeNull();
    }
    await expect(starts.again()).resolves.toBe(true);
    expect(sentKeys()).toEqual(['key-1', 'key-1', 'key-1', 'key-1']);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('is over once the site says that it did not start, and when the person says so', async () => {
    const refused: StartAnswer = { ok: false, why: 'refused', message: 'The run failed, and was paid back.' };
    const said = page([unsure, refused]);
    await said.starts.start({ time: 0 }, run);
    await said.starts.again();
    expect(said.starts.getState().trouble).toEqual({ why: 'refused', message: 'The run failed, and was paid back.', place: { time: 0 } });
    expect(kept()).toBeNull();

    const left = page([unsure]);
    await left.starts.start({ time: 0 }, run);
    // Another choice in the form does not end it.
    left.starts.forget();
    expect(left.starts.getState().trouble).toMatchObject({ why: 'unsure' });
    left.starts.leave();
    expect(left.starts.getState()).toEqual({ starting: null, trouble: null });
    expect(kept()).toBeNull();
  });
});

describe('a first press', () => {
  it('is told why it was refused, whatever was not looked for: nothing was ever sent under its key', async () => {
    const { starts } = page([{ ok: false, why: 'refused', message: 'Sign in again.', unread: true }]);
    await starts.start({ time: 0 }, run);
    expect(starts.getState().trouble).toEqual({ why: 'refused', message: 'Sign in again.', place: { time: 0 } });
    expect(kept()).toBeNull();
  });

  it('that could not even be made ready does not stay on its way for ever', async () => {
    const { starts, send } = page([yes()]);
    await expect(starts.start({ time: 0 }, async () => { throw new Error('no picture'); })).rejects.toThrow('no picture');
    expect(starts.getState()).toEqual({ starting: null, trouble: null });
    await expect(starts.settled()).resolves.toBeUndefined();
    await expect(starts.start({ time: 0 }, run)).resolves.toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('an edit that is opened anew while a start of its old page is still on its way', () => {
  it('has the start to itself: the old page puts nothing in it any more, and the new one asks', async () => {
    let land: (answer: StartAnswer) => void = () => {};
    const old = page([new Promise((resolve) => (land = resolve))]);
    const sent = old.starts.start({ time: 3 }, run);
    await vi.waitFor(() => expect(kept()).not.toBeNull());
    old.starts.letGo();
    const fresh = page([yes('sound-4')]);
    land(yes('sound-4'));
    await expect(sent).resolves.toBe(false);
    expect(old.put).not.toHaveBeenCalled();
    expect(old.started).not.toHaveBeenCalled();
    await expect(fresh.starts.again()).resolves.toBe(true);
    expect(fresh.sentKeys()).toEqual(['key-1']);
  });

  it('is sent nothing by the old page where it was still being made ready', async () => {
    let ready: () => void = () => {};
    const old = page([yes()]);
    const sent = old.starts.start({ time: 3 }, async () => {
      await new Promise<void>((resolve) => (ready = resolve));
      return { run: { words: 'Late' } };
    });
    old.starts.letGo();
    ready();
    await expect(sent).resolves.toBe(false);
    expect(old.send).not.toHaveBeenCalled();
    // Whoever pressed is told: nothing was started, and nothing charged.
    expect(old.started).toHaveBeenCalledExactlyOnceWith('unsent');
  });
});

describe('where a start is kept', () => {
  it('is that account’s and that edit’s alone, for a day', () => {
    const start = { place: { time: 1 }, run: { words: 'x' }, key: 'k' };
    const mine = createStartKeeper<Place, Run>('sound', 'edit-1', 'me');
    mine.write(start);
    expect(mine.read()).toEqual(start);
    expect(createStartKeeper('shot', 'edit-1', 'me').read()).toBeNull();
    expect(createStartKeeper('sound', 'edit-2', 'me').read()).toBeNull();
    // Somebody else at the same computer neither sees it nor leaves it lying there.
    expect(createStartKeeper('sound', 'edit-1', 'them').read()).toBeNull();
    expect(mine.read()).toBeNull();
    mine.write(start);
    vi.useFakeTimers({ now: Date.now() + START_KEPT_MS });
    expect(mine.read()).toBeNull();
    vi.useRealTimers();
  });

  it('is nowhere in a browser that keeps nothing, and what cannot be read is none', () => {
    const closed = { getItem: () => { throw new Error('closed'); }, setItem: () => { throw new Error('full'); }, removeItem: () => { throw new Error('closed'); } } as unknown as Storage;
    for (const storage of [closed, null]) {
      const keeper = createStartKeeper<Place, Run>('sound', 'edit-1', 'me', storage);
      expect(() => keeper.write({ place: { time: 1 }, run: { words: 'x' }, key: 'k' })).not.toThrow();
      expect(keeper.read()).toBeNull();
      expect(() => keeper.write(null)).not.toThrow();
    }
    window.sessionStorage.setItem('magicbooklet:edit-start:v1:sound:edit-1', '{"key":');
    expect(kept()).toBeNull();
  });
});

describe('what an answer means', () => {
  const said = (status: number, code?: string) => startAnswerOf(new WebCatalogRequestError('Said.', status, code));

  it('is that it may have started, wherever the site did not say', () => {
    for (const error of [new TypeError('Failed to fetch'), new WebCatalogRequestError('', 502), new WebCatalogRequestError('', 409, 'GENERATION_START_IN_PROGRESS')]) expect(startAnswerOf(error).why).toBe('unsure');
  });

  it('is no answer to a key where the site had not looked for it yet', () => {
    expect([said(401, 'UNAUTHORIZED'), said(429, 'RATE_LIMITED'), said(403)].map(({ unread }) => unread)).toEqual([true, true, true]);
    // The provider’s own limit is met after the key was looked for, and after what it held was given back.
    expect([said(429, 'provider_busy'), said(402, 'insufficient_credits'), said(400, 'INVALID_GENERATION')].map(({ unread }) => unread)).toEqual([undefined, undefined, undefined]);
  });

  it('is told apart by what the editor does next', () => {
    expect([said(402, 'insufficient_credits'), said(409, 'cost_changed'), said(409, 'CATALOG_CHANGED'), said(422, 'PROMPT_REFUSED')].map(({ why }) => why)).toEqual(['credits', 'price', 'models', 'refused']);
    // A key whose run failed is told in words, not in the server’s.
    expect(startAnswerOf(new WebCatalogRequestError('This idempotency key was already used by a failed generation start.', 409, 'IDEMPOTENCY_KEY_REUSED'))).toEqual({ ok: false, why: 'refused', message: VIDEO_EDIT_WORDS.starts.ended });
  });

  it('is unsure for a sound whose yes was cut off', async () => {
    const ask = { kind: 'effect' as const, words: 'A door' };
    await expect(sendSound({ startSound: async () => ({ ok: true, body: {} as never }) }, ask, 3, 'k')).resolves.toMatchObject({ ok: false, why: 'unsure' });
    await expect(sendSound({ startSound: async () => ({ ok: false, status: 0, code: null, body: {} }) }, ask, 3, 'k')).resolves.toMatchObject({ ok: false, why: 'unsure' });
    await expect(sendSound({ startSound: async () => ({ ok: false, status: 400, code: 'INVALID', body: { error: 'No.', fieldErrors: { text: 'Write a sound.' } } }) }, ask, 3, 'k')).resolves.toMatchObject({ why: 'refused', message: 'Write a sound.' });
    const heard = vi.fn();
    window.addEventListener('credits_updated', heard);
    await expect(sendSound({ startSound: async () => ({ ok: true, body: { generationId: 'g', remainingCredits: 7 } }) }, ask, 3, 'k')).resolves.toEqual({ ok: true, creationId: 'g' });
    expect((heard.mock.calls[0][0] as CustomEvent).detail).toEqual({ credits: 7 });
    window.removeEventListener('credits_updated', heard);
  });
});
