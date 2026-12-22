import { describe, expect, it, vi } from 'vitest';

import { createSavedListWrites, namedSavedBesidePicks, savedBesidePicks } from '@/lib/creator-saved-references';
import { assignElementHandles } from '@/lib/image-elements';

describe('savedBesidePicks', () => {
  it.each<[string, string[], string[], number, string[]]>([
    ['puts the saved ones first, and what was picked meanwhile after them', ['s1', 's2'], ['p1'], 9, ['s1', 's2', 'p1']],
    ['fits both exactly', ['s1', 's2'], ['p1'], 3, ['s1', 's2', 'p1']],
    ['leaves the last saved ones past what the model takes', ['s1', 's2', 's3'], ['p1'], 3, ['s1', 's2', 'p1', 's3']],
    ['leaves every saved one past it once the picks fill it', ['s1', 's2'], ['p1', 'p2'], 2, ['p1', 'p2', 's1', 's2']],
    ['keeps more picks than the model takes in their order', ['s1'], ['p1', 'p2', 'p3'], 2, ['p1', 'p2', 'p3', 's1']],
    ['keeps the plain order on a model with no place for the kind', ['s1', 's2'], ['p1'], 0, ['s1', 's2', 'p1']],
    ['brings the saved ones back whole where nothing was picked, over the limit too', ['s1', 's2', 's3'], [], 2, ['s1', 's2', 's3']],
    ['leaves the picks as they are where nothing was saved', [], ['p1', 'p2'], 9, ['p1', 'p2']],
  ])('%s', (_, saved, picks, limit, together) => {
    expect(savedBesidePicks(saved, picks, limit)).toEqual(together);
  });
});

describe('namedSavedBesidePicks', () => {
  const named = (id: string, displayName: string, handle: string) => ({ id, displayName, handle });
  const saved = [named('s1', 'Element 1', '@element_1'), named('s2', 'Hero', '@hero')];
  const picks = [named('p1', 'Element 1', '@element_1')];
  const together = (options: { limit?: number; pageWordsStay: boolean }) => (
    namedSavedBesidePicks(saved, picks, { limit: 9, assign: assignElementHandles, ...options })
      .map(({ id, handle }) => [id, handle])
  );

  it('leaves a handle both hold to the saved one, which the saved words name', () => {
    expect(together({ pageWordsStay: false })).toEqual([['s1', '@element_1'], ['s2', '@hero'], ['p1', '@element_1_3']]);
  });

  it('leaves it to the pick where the words typed on the page stay', () => {
    expect(together({ pageWordsStay: true })).toEqual([['s1', '@element_1_2'], ['s2', '@hero'], ['p1', '@element_1']]);
  });

  it('reads whose handle it is off the words, not off the order, when the saved one stands past the limit', () => {
    expect(together({ limit: 1, pageWordsStay: false })).toEqual([['p1', '@element_1_3'], ['s1', '@element_1'], ['s2', '@hero']]);
  });

  it('changes nothing else of a reference', () => {
    const [first] = namedSavedBesidePicks([{ ...saved[0], file: 'kept' }], [], { limit: 9, pageWordsStay: false, assign: assignElementHandles });
    expect(first).toEqual({ ...saved[0], file: 'kept' });
  });
});

describe('createSavedListWrites', () => {
  function aRead() {
    let answer: (keeps: boolean) => void = () => undefined;
    let refuse: (error: Error) => void = () => undefined;
    const read = new Promise<boolean>((resolve, reject) => { answer = resolve; refuse = reject; });
    return { read, answer, refuse };
  }

  it('sends a write at once while nothing is being read back', () => {
    const send = vi.fn(async () => undefined);
    const sendStanding = vi.fn(async () => undefined);
    void createSavedListWrites().write('pictures', send, sendStanding);
    expect(send).toHaveBeenCalledTimes(1);
    expect(sendStanding).not.toHaveBeenCalled();
  });

  it('holds a write until the read is in, then sends the list as it stands: once, however many wait', async () => {
    const writes = createSavedListWrites();
    const { read, answer } = aRead();
    writes.holdFor(read);
    let page = ['p1'];
    const send = vi.fn(async (value: string[]) => void value);
    const first = writes.write('pictures', () => send(['p1']), () => send(page));
    page = ['p1', 'p2'];
    const second = writes.write('pictures', () => send(['p1', 'p2']), () => send(page));
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();

    page = ['s1', 'p1', 'p2'];
    answer(true);
    await Promise.all([first, second]);

    expect(send).toHaveBeenCalledExactlyOnceWith(['s1', 'p1', 'p2']);
  });

  it('holds each list for itself, and tells every write that waited when its list could not be written', async () => {
    const writes = createSavedListWrites();
    const { read, answer } = aRead();
    writes.holdFor(read);
    const refused = vi.fn(async () => { throw new Error('The quota has been exceeded.'); });
    const taken = vi.fn(async () => undefined);
    const pictures = [1, 2].map(() => writes.write('pictures', refused));
    const clips = writes.write('clips', taken);
    answer(true);

    for (const write of pictures) await expect(write).rejects.toThrow('The quota has been exceeded.');
    await expect(clips).resolves.toBeUndefined();
    expect(refused).toHaveBeenCalledTimes(1);
    expect(taken).toHaveBeenCalledTimes(1);
  });

  it('sends nothing for a read given up on', async () => {
    const writes = createSavedListWrites();
    const { read, answer } = aRead();
    writes.holdFor(read);
    const send = vi.fn(async () => undefined);
    const waiting = writes.write('pictures', send);
    answer(false);
    await waiting;
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['answers', 'fails'] as const)('goes back to writing at once when the read %s', async (outcome) => {
    const writes = createSavedListWrites();
    const { read, answer, refuse } = aRead();
    writes.holdFor(read);
    if (outcome === 'answers') answer(true);
    else refuse(new Error('no store'));
    await read.catch(() => undefined);
    const send = vi.fn(async () => undefined);
    void writes.write('pictures', send);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('waits for the newer of two reads, and leaves the older one’s writes to it', async () => {
    const writes = createSavedListWrites();
    const older = aRead();
    const newer = aRead();
    const send = vi.fn(async (value: string) => void value);
    writes.holdFor(older.read);
    const given = writes.write('pictures', () => send('older'));
    writes.holdFor(newer.read);
    older.answer(false);
    await given;
    const waiting = writes.write('pictures', () => send('newer'));
    expect(send).not.toHaveBeenCalled();
    newer.answer(true);
    await waiting;
    expect(send).toHaveBeenCalledExactlyOnceWith('newer');
  });
});
