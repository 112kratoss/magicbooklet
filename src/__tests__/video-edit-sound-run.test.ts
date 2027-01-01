import { describe, expect, it, vi } from 'vitest';

import { VIDEO_EDIT_LIMITS, stockSource, validateVideoEditDoc, type VideoEditDoc, type VideoEditSound } from '@/lib/video-edit-doc';
import type { EditSoundAsk, EditSoundPrices } from '@/lib/video-edit-made-sounds';
import { addSound, removeItems, replaceSound, setSound, settleSource } from '@/lib/video-edit-ops';
import { createEditMaking, type MakingDeps } from '@/lib/video-edit-sound-run';
import type { StartAnswer } from '@/lib/video-edit-starts';
import { createEditStudio } from '@/lib/video-edit-studio';
import { planVideoEdit } from '@/lib/video-edit-time';

import { creationId, editOf, made } from './video-edit-test-support';

// A voice or a sound an edit has made: on the row at once, paid for once, and where it was asked for.

const LINE: EditSoundAsk = { kind: 'voice', words: ' [whispers] Somebody has to go first. ', voice: 'George' };
const DOOR: EditSoundAsk = { kind: 'effect', words: 'A heavy door slams' };
const PRICES: EditSoundPrices = { voice: [{ characters: 89, costCredits: 1 }], effect: 3 };
const yes = (n: number): StartAnswer => ({ ok: true, creationId: creationId(n) });

function room(doc: VideoEditDoc, answers: StartAnswer[], over: Partial<MakingDeps> = {}) {
  const studio = createEditStudio(doc);
  const send = vi.fn<MakingDeps['send']>(async () => answers.shift()!);
  const started = vi.fn();
  let keys = 0;
  const making = createEditMaking({ studio, prices: async () => PRICES, send, started, newKey: () => `key-${++keys}`, ...over });
  return { studio, making, send, started };
}
const startOf = (doc: VideoEditDoc, id: string) => planVideoEdit(doc).sounds.find(({ item }) => item.id === id)!.start;

describe('having a sound made', () => {
  it('puts a voice at the playhead on the shot there, chosen, about as long as it will speak', async () => {
    const doc = editOf(5, 6);
    const { studio, making, send, started } = room(doc, [yes(70)]);
    await expect(making.make({ time: 6 }, LINE, 1)).resolves.toBe(true);
    const { doc: now, selection } = studio.getState();
    expect(now.sounds).toEqual([expect.objectContaining({
      role: 'voice', source: { kind: 'creation', id: creationId(70) }, name: 'Somebody has to go first.', speaker: 'George', shotId: doc.shots[1].id, at: 1, in: 0, out: 1.7, long: 1.7, volume: 1,
    })]);
    expect(selection).toEqual({ kind: 'sound', id: now.sounds[0].id });
    expect(send).toHaveBeenCalledExactlyOnceWith(LINE, 1, 'key-1');
    expect(started).toHaveBeenCalledExactlyOnceWith('placed');
    expect(validateVideoEditDoc(now)).toEqual([]);
    // Here, it is as long as it really is.
    const heard = settleSource(now, creationId(70), 2.36);
    expect(heard.sounds[0]).toMatchObject({ long: 2.36, in: 0, out: 2.36 });
    // One step takes it back.
    studio.undo();
    expect(studio.getState().doc.sounds).toEqual([]);
  });

  it('puts an effect in as one, with nobody to speak it', async () => {
    const { studio, making } = room(editOf(9), [yes(71)]);
    await making.make({ time: 3 }, DOOR, 3);
    const { sounds } = studio.getState().doc;
    expect(sounds).toMatchObject([{ role: 'effect', name: 'A heavy door slams', at: 3, out: 4 }]);
    expect(sounds[0]).not.toHaveProperty('speaker');
    expect(validateVideoEditDoc(studio.getState().doc)).toEqual([]);
  });

  it('is heard wherever it was asked for: at the end of the film it ends with it, and without a film nothing is sent', async () => {
    const { studio, making } = room(editOf(5, 6), [yes(72)]);
    await expect(making.make({ time: 11 }, LINE, 1)).resolves.toBe(true);
    const [placed] = planVideoEdit(studio.getState().doc).sounds;
    expect([placed.start, placed.end]).toEqual([9.3, 11]);
    const empty = room(editOf(), []);
    await expect(empty.making.make({ time: 0 }, LINE, 1)).resolves.toBe(false);
    expect(empty.making.getState().trouble).toMatchObject({ why: 'room', refusal: 'no_shots' });
    expect(empty.send).not.toHaveBeenCalled();
  });

  it('knows what was written after the press from what was sent: that is for the next one', async () => {
    const { making } = room(editOf(9), [yes(74), yes(75)]);
    const place = { time: 1 };
    const write = (voice: string) => making.keepDraft(place, { voice, effect: null, speaker: null });
    write('First.');
    const sent = making.make(place, LINE, 1);
    write('First. Second.');
    await sent;
    expect(making.wroteOn(place)).toBe(true);
    await making.make(place, LINE, 1);
    expect(making.wroteOn(place)).toBe(false);
    // A page that was loaded again knows of nothing that was sent, and nothing was written in it.
    expect(room(editOf(9), []).making.wroteOn(place)).toBe(false);
  });

  it('leaves alone whoever went on meanwhile', async () => {
    const doc = editOf(5, 6);
    const { studio, making } = room(doc, [yes(79)]);
    const sent = making.make({ time: 1 }, LINE, 1);
    studio.select({ kind: 'shot', id: doc.shots[1].id });
    await sent;
    expect(studio.getState().doc.sounds).toHaveLength(1);
    expect(studio.getState().selection).toEqual({ kind: 'shot', id: doc.shots[1].id });
  });

  it('sends nothing the edit has no room for', async () => {
    let doc = editOf(5);
    const [first] = made(addSound(doc, 0, { role: 'effect', source: stockSource('pop'), name: 'Pop', seconds: 1 })).sounds;
    doc = { ...doc, sounds: Array.from({ length: VIDEO_EDIT_LIMITS.sounds }, (_, n): VideoEditSound => ({ ...first, id: `m${String(n).padStart(7, '0')}` })) };
    const { making, send } = room(doc, []);
    await expect(making.make({ time: 1 }, DOOR, 3)).resolves.toBe(false);
    expect(making.getState()).toMatchObject({ starting: null, trouble: { why: 'room', refusal: 'too_many', place: { time: 1 } } });
    expect(send).not.toHaveBeenCalled();
    // In the place of one that is there, there is room.
    const again = room(doc, [yes(73)]);
    await expect(again.making.make({ time: 1, insteadOf: doc.sounds[4].id }, DOOR, 3)).resolves.toBe(true);
    expect(again.studio.getState().doc.sounds).toHaveLength(VIDEO_EDIT_LIMITS.sounds);
  });

  it('is one at a time, and one with no answer goes again under its own key before anything else', async () => {
    const { studio, making, send } = room(editOf(5), [{ ok: false, why: 'unsure', message: '' }, yes(74), yes(75)]);
    const first = making.make({ time: 1 }, LINE, 1);
    expect(making.getState().starting).toEqual({ time: 1 });
    await expect(making.make({ time: 2 }, DOOR, 3)).resolves.toBe(false);
    await expect(first).resolves.toBe(false);
    making.forget();
    expect(making.getState().trouble).toMatchObject({ why: 'unsure' });
    await expect(making.make({ time: 2 }, DOOR, 3)).resolves.toBe(false);
    await expect(making.again()).resolves.toBe(true);
    expect(send.mock.calls.map(([, , key]) => key)).toEqual(['key-1', 'key-1']);
    expect(studio.getState().doc.sounds).toHaveLength(1);
    await expect(making.make({ time: 2 }, DOOR, 3)).resolves.toBe(true);
    expect(send.mock.calls.map(([, , key]) => key)).toEqual(['key-1', 'key-1', 'key-2']);
  });

  it('says why the site refused, until something is changed', async () => {
    const { making, studio } = room(editOf(5), [{ ok: false, why: 'credits', message: 'You need 3 credits.' }]);
    await making.make({ time: 0 }, DOOR, 3);
    expect(making.getState().trouble).toEqual({ why: 'credits', message: 'You need 3 credits.', place: { time: 0 } });
    expect(studio.getState().doc.sounds).toEqual([]);
    making.forget();
    expect(making.getState().trouble).toBeNull();
  });

  it('says so when what was paid for could not be put in', async () => {
    const { making, started, studio } = room(editOf(5), [{ ok: true, creationId: null }]);
    await expect(making.make({ time: 0 }, DOOR, 3)).resolves.toBe(false);
    expect(started).toHaveBeenCalledExactlyOnceWith('lost');
    expect(studio.getState().doc.sounds).toEqual([]);
  });

  it('reads the prices once, and anew when one moved or none came', async () => {
    const prices = vi.fn<() => Promise<EditSoundPrices | null>>(async () => PRICES);
    const { making } = room(editOf(5), [], { prices });
    making.readPrices();
    making.readPrices();
    await vi.waitFor(() => expect(making.getState().prices).toEqual(PRICES));
    making.readPrices();
    expect(prices).toHaveBeenCalledTimes(1);
    prices.mockResolvedValueOnce(null);
    making.readPrices(true);
    // The old price is not shown while the new one is read.
    expect(making.getState().prices).toBeNull();
    await vi.waitFor(() => expect(making.getState().prices).toBe('failed'));
    prices.mockRejectedValueOnce(new Error('offline'));
    making.readPrices();
    await vi.waitFor(() => expect(prices).toHaveBeenCalledTimes(3));
    await vi.waitFor(() => expect(making.getState().prices).toBe('failed'));
    making.readPrices();
    await vi.waitFor(() => expect(making.getState().prices).toEqual(PRICES));
  });

  it('keeps what was typed for each place', () => {
    const { making } = room(editOf(5), []);
    making.keepDraft({ time: 1 }, { voice: 'Go.', effect: null, speaker: 'Lily' });
    // The playhead moved on: the same words are waiting.
    expect(making.draftOf({ time: 4 })).toEqual({ voice: 'Go.', effect: null, speaker: 'Lily' });
    expect(making.draftOf({ time: 1, insteadOf: 'm1' })).toEqual({ voice: null, effect: null, speaker: null });
  });
});

describe('a sound in the place of another', () => {
  const mixed = () => {
    let doc = made(addSound(editOf(5, 6), 6, { role: 'voice', source: { kind: 'creation', id: creationId(70) }, name: 'Old words', speaker: 'George', seconds: 3 }));
    const { id } = doc.sounds[0];
    doc = made(setSound(doc, id, { volume: 1.4, fadeIn: 0.3, effect: 'hall', pitch: 2 }));
    doc = { ...doc, sounds: doc.sounds.map((sound) => ({ ...sound, levels: [{ at: 1, volume: 0.5 }] })) };
    return { doc, id };
  };

  it('stands where it did and is mixed as it was, and what was marked along the old one is gone', async () => {
    const { doc, id } = mixed();
    const { studio, making } = room(doc, [yes(76)]);
    await making.make({ time: 0, insteadOf: id }, { ...LINE, words: 'New words' } as EditSoundAsk, 1);
    const [now] = studio.getState().doc.sounds;
    expect(now).toMatchObject({ id, source: { id: creationId(76) }, name: 'New words', volume: 1.4, fadeIn: 0.3, effect: 'hall', pitch: 2, shotId: doc.shots[1].id, at: 1, in: 0, out: 1 });
    expect(now).not.toHaveProperty('levels');
    expect(startOf(studio.getState().doc, id)).toBe(6);
    expect(validateVideoEditDoc(studio.getState().doc)).toEqual([]);
    studio.undo();
    expect(studio.getState().doc.sounds[0]).toMatchObject({ name: 'Old words', levels: [{ at: 1, volume: 0.5 }] });
  });

  it('goes to its moment where the old one was taken out while it was on its way', async () => {
    const { doc, id } = mixed();
    let answer: (sent: StartAnswer) => void = () => {};
    const { studio, making } = room(doc, [], { send: () => new Promise((resolve) => (answer = resolve)) });
    const running = making.make({ time: 2, insteadOf: id }, LINE, 1);
    studio.change((now) => removeItems(now, [id]));
    await vi.waitFor(() => {
      answer(yes(77));
      expect(studio.getState().doc.sounds).toHaveLength(1);
    });
    await expect(running).resolves.toBe(true);
    expect(startOf(studio.getState().doc, studio.getState().doc.sounds[0].id)).toBe(2);
  });

  it('holds to the film however long it is, and however fast the old one was played', () => {
    const { doc, id } = mixed();
    const theme = made(replaceSound(doc, id, { role: 'music', source: { kind: 'creation', id: creationId(78) }, name: 'Theme', seconds: 90 }));
    // Music stops with the film, and goes quiet under speech; nobody speaks it.
    expect(theme.sounds[0]).toMatchObject({ role: 'music', duck: true, long: 90, out: 5 });
    expect(theme.sounds[0]).not.toHaveProperty('speaker');
    const fast = made(setSound(doc, id, { speed: VIDEO_EDIT_LIMITS.speedMax }));
    const blip = made(replaceSound(fast, id, { role: 'effect', source: stockSource('pop'), name: 'Pop', seconds: 0.2 }));
    expect(validateVideoEditDoc(blip)).toEqual([]);
    const [placed] = planVideoEdit(blip).sounds;
    expect(placed.end - placed.start).toBeGreaterThanOrEqual(VIDEO_EDIT_LIMITS.shortestS - 0.001);
    expect(replaceSound(doc, 'm-none', { role: 'effect', source: stockSource('pop'), name: 'Pop', seconds: 1 })).toEqual({ ok: false, why: 'gone' });
  });
});
