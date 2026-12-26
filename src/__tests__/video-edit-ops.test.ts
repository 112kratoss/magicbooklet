import { describe, expect, it } from 'vitest';

import { VIDEO_EDIT_JOINS, VIDEO_EDIT_LIMITS, createVideoEditDoc, validateVideoEditDoc, videoEditSeconds, type VideoEditDoc } from '@/lib/video-edit-doc';
import {
  addFilmedShot, addLayer, addShots, addSound, addTake, addText, chooseTake, detachSound, dropTake, duplicateItem, duplicateShot, joinForAll, lookForAll, moveHung, moveShot,
  refilmShot, removeItems, removeShots, renameEdit, replaceShot, setAspect, setJoin, setLayer, setShot, setSound, setText, settleSource, splitShotAt, splitSoundAt, textStyleForAll, trimItem, trimShot,
  type VideoEditChange,
} from '@/lib/video-edit-ops';
import { planVideoEdit } from '@/lib/video-edit-time';

import { clip, creationId, editOf, made, picture } from './video-edit-test-support';

const lengths = (doc: VideoEditDoc) => planVideoEdit(doc).shots.map(({ start, end }) => Math.round((end - start) * 1000) / 1000);
const names = (doc: VideoEditDoc) => doc.shots.map((shot) => Number(shot.source.id.slice(-3)));
const music = { role: 'music' as const, source: { kind: 'creation' as const, id: creationId(30) }, name: 'Theme', seconds: 60 };

describe('the row of shots', () => {
  it('takes clips and pictures where it is told, and tells what it made', () => {
    const doc = editOf(5, 6);
    const change = addShots(doc, [picture(8), clip(9, 3)], 1);
    expect(change.ok && change.made).toHaveLength(2);
    expect(names(made(change))).toEqual([1, 8, 9, 2]);
    expect(lengths(made(change))).toEqual([5, 4, 3, 6]);
    expect(doc.shots).toHaveLength(2);
  });

  it('refuses a film over its length or its number of shots, and says which', () => {
    expect(addShots(editOf(100), [clip(5, 100)])).toEqual({ ok: false, why: 'too_long' });
    const many = editOf(...Array.from({ length: VIDEO_EDIT_LIMITS.shots }, () => 1));
    expect(addShots(many, [clip(99, 1)])).toEqual({ ok: false, why: 'too_many' });
    expect(duplicateShot(many, many.shots[0].id)).toEqual({ ok: false, why: 'too_many' });
  });

  it('moves a shot to a place counted without it', () => {
    const doc = editOf(5, 6, 4);
    expect(names(made(moveShot(doc, doc.shots[0].id, 2)))).toEqual([2, 3, 1]);
    expect(names(made(moveShot(doc, doc.shots[2].id, 0)))).toEqual([3, 1, 2]);
    expect(made(moveShot(doc, doc.shots[1].id, 1))).toBe(doc);
    expect(moveShot(doc, 'snowhere', 0)).toEqual({ ok: false, why: 'gone' });
  });

  it('gives the first shot nothing to come in from', () => {
    let doc = editOf(5, 6);
    doc = made(setJoin(doc, doc.shots[1].id, { kind: 'fade', seconds: 1 }));
    expect(made(moveShot(doc, doc.shots[1].id, 0)).shots[0].join.kind).toBe('cut');
    expect(made(removeShots(doc, [doc.shots[0].id])).shots[0].join.kind).toBe('cut');
    expect(made(setJoin(doc, doc.shots[0].id, { kind: 'fade', seconds: 1 }))).toBe(doc);
  });

  it('splits at a moment, and the halves play as the whole did', () => {
    let doc = editOf(5, 6);
    doc = made(setShot(doc, doc.shots[1].id, { speed: 2, fadeIn: 0.5, fadeOut: 0.5 }));
    doc = made(addText(doc, 5.2, 'before'));
    doc = made(addText(doc, 7, 'after'));
    const split = made(splitShotAt(doc, 6.5));
    expect(split.shots.map(({ in: from, out }) => [from, out])).toEqual([[0, 5], [0, 3], [3, 6]]);
    expect(videoEditSeconds(split)).toBe(videoEditSeconds(doc));
    expect(split.shots.slice(1).map(({ fadeIn, fadeOut }) => [fadeIn, fadeOut])).toEqual([[0.5, 0], [0, 0.5]]);
    expect(planVideoEdit(split).texts.map(({ start }) => start)).toEqual([5.2, 7]);
    expect(split.texts[1].shotId).toBe(split.shots[2].id);
    expect(splitShotAt(doc, 5.01)).toEqual({ ok: false, why: 'too_short' });
    expect(splitShotAt(createVideoEditDoc(), 0)).toEqual({ ok: false, why: 'no_shots' });
  });

  it('trims by either end inside the clip, and keeps what is on it on the same picture', () => {
    let doc = made(addText(editOf(5, 6), 7, 'Here'));
    doc = made(trimShot(doc, doc.shots[1].id, { in: 1 }));
    expect(planVideoEdit(doc).texts[0].start).toBe(6);
    expect(lengths(made(trimShot(doc, doc.shots[1].id, { out: 99 })))).toEqual([5, 5]);
    expect(lengths(made(trimShot(doc, doc.shots[1].id, { in: 99 })))).toEqual([5, 0.1]);
    expect(lengths(made(trimShot(doc, doc.shots[1].id, { in: -4 })))).toEqual([5, 6]);
    const still = made(addShots(createVideoEditDoc(), [picture(1)]));
    expect(lengths(made(trimShot(still, still.shots[0].id, { out: 12 })))).toEqual([12]);
  });

  it('takes a shot out with what is on it, but not what reaches past it', () => {
    let doc = editOf(5, 6, 4);
    doc = made(addText(doc, 1, 'goes'));
    doc = made(addText(doc, 4, 'stays'));
    doc = made(setText(doc, doc.texts[1].id, { seconds: 3 }));
    doc = made(addLayer(doc, 4, clip(9, 5)));
    const next = made(removeShots(doc, [doc.shots[0].id]));
    expect(next.texts.map((text) => [text.words, text.at, text.seconds])).toEqual([['stays', 0, 2]]);
    expect(next.layers.map(({ at, in: from, out }) => [at, from, out])).toEqual([[0, 1, 5]]);
    expect(validateVideoEditDoc(next)).toEqual([]);
    expect(made(removeShots(doc, doc.shots.map((shot) => shot.id)))).toMatchObject({ shots: [], texts: [], layers: [] });
  });

  it('keeps a shot’s settings inside what they may be', () => {
    const doc = editOf(5);
    const { id } = doc.shots[0];
    const wild = made(setShot(doc, id, { speed: 90, volume: 9, fadeIn: -1, frame: { zoom: 40, x: 3 }, look: { light: 900 } })).shots[0];
    expect(wild).toMatchObject({ speed: 4, volume: 2, fadeIn: 0, frame: { zoom: 4, x: 1, y: 0 }, look: { light: 100, warmth: 0 } });
    expect(made(setShot(doc, id, { speed: Number.NaN })).shots[0].speed).toBe(1);
    const slowed = made(setShot(made(addText(doc, 4, 'late')), id, { speed: 0.5 }));
    expect(planVideoEdit(slowed).texts[0].start).toBe(8);
  });

  it('gives every shot one colour, and every cut one join', () => {
    const doc = editOf(5, 6, 4);
    expect(made(lookForAll(doc, { light: 10, contrast: 0, colour: -40, warmth: 5 })).shots.every((shot) => shot.look.colour === -40)).toBe(true);
    expect(made(joinForAll(doc, { kind: 'fade', seconds: 0.5 })).shots.map((shot) => shot.join.kind)).toEqual(['cut', 'fade', 'fade']);
  });
});

describe('replacing a shot', () => {
  it('keeps its colour, its place in the frame and how it comes in, and starts the new clip whole', () => {
    let doc = editOf(5, 6);
    const { id } = doc.shots[1];
    doc = made(setShot(doc, id, { look: { warmth: 30 }, frame: { zoom: 2 }, speed: 2 }));
    doc = made(setJoin(doc, id, { kind: 'fade', seconds: 0.5 }));
    const other = made(replaceShot(doc, id, clip(9, 8)));
    expect(other.shots[1]).toMatchObject({ id, source: { id: creationId(9) }, in: 0, out: 8, long: 8, speed: 2, look: { warmth: 30 }, frame: { zoom: 2 }, join: { kind: 'fade' }, takes: [creationId(9)] });
    const still = made(replaceShot(doc, id, picture(8)));
    expect(still.shots[1]).toMatchObject({ media: 'picture', in: 0, out: 3, long: 0, speed: 1 });
    expect([...validateVideoEditDoc(other), ...validateVideoEditDoc(still)]).toEqual([]);
    expect(replaceShot(doc, 'snowhere', clip(9, 8))).toEqual({ ok: false, why: 'gone' });
  });
});

describe('takes', () => {
  it('puts a new take by without using it, then uses it whole', () => {
    let doc = editOf(5, 6);
    const { id } = doc.shots[0];
    doc = made(addTake(doc, id, creationId(40)));
    expect(doc.shots[0]).toMatchObject({ source: { id: creationId(1) }, takes: [creationId(1), creationId(40)], out: 5 });
    doc = made(chooseTake(doc, id, creationId(40), 7.04));
    expect(doc.shots[0]).toMatchObject({ source: { id: creationId(40) }, in: 0, out: 7.04, long: 7.04 });
    expect(chooseTake(doc, id, creationId(41), 5)).toEqual({ ok: false, why: 'gone' });
  });

  it('keeps a trimmed part where the new take has it', () => {
    let doc = editOf(8);
    const { id } = doc.shots[0];
    doc = made(addTake(made(trimShot(doc, id, { in: 2, out: 6 })), id, creationId(40)));
    expect(made(chooseTake(doc, id, creationId(40), 8)).shots[0]).toMatchObject({ in: 2, out: 6 });
    expect(made(chooseTake(doc, id, creationId(40), 5)).shots[0]).toMatchObject({ in: 2, out: 5 });
    expect(made(chooseTake(doc, id, creationId(40), 1.5)).shots[0]).toMatchObject({ in: 0, out: 1.5 });
  });

  it('never drops the take in use, and lets the oldest go past the limit', () => {
    let doc = editOf(5);
    const { id } = doc.shots[0];
    expect(made(dropTake(doc, id, creationId(1)))).toBe(doc);
    for (let n = 100; n < 100 + VIDEO_EDIT_LIMITS.takes + 4; n++) doc = made(addTake(doc, id, creationId(n)));
    expect(doc.shots[0].takes).toHaveLength(VIDEO_EDIT_LIMITS.takes);
    expect(doc.shots[0].takes).toContain(creationId(1));
    expect(doc.shots[0].takes).not.toContain(creationId(100));
  });

  it('puts a shot being filmed in its place, and settles its length when it lands', () => {
    let doc = editOf(5, 6);
    doc = made(addFilmedShot(doc, doc.shots[0].id, creationId(50), 6));
    expect(names(doc)).toEqual([1, 50, 2]);
    doc = settleSource(doc, creationId(50), 6.042);
    expect(doc.shots[1]).toMatchObject({ long: 6.042, out: 6.042 });
    expect(settleSource(doc, creationId(50), 6.04)).toBe(doc);
    const trimmed = made(trimShot(doc, doc.shots[1].id, { out: 5.5 }));
    expect(settleSource(trimmed, creationId(50), 4).shots[1]).toMatchObject({ long: 4, out: 4 });
    expect(addFilmedShot(doc, 'snowhere', creationId(51), 5)).toEqual({ ok: false, why: 'gone' });
  });
});

describe('words, things on top and sounds', () => {
  it('needs a shot to hang from, and says so', () => {
    expect(addText(createVideoEditDoc(), 0, 'Hi')).toEqual({ ok: false, why: 'no_shots' });
    expect(addText(editOf(5), 0, '   ')).toEqual({ ok: false, why: 'not_words' });
    expect(addLayer(createVideoEditDoc(), 0, picture(1))).toEqual({ ok: false, why: 'no_shots' });
  });

  it('moves words to the shot they are put on, and trims them by either end', () => {
    let doc = made(addText(editOf(5, 6), 1, 'Hi'));
    const { id } = doc.texts[0];
    doc = made(moveHung(doc, id, 7));
    expect(doc.texts[0]).toMatchObject({ shotId: doc.shots[1].id, at: 2 });
    doc = made(trimItem(doc, id, { start: 8 }));
    expect(planVideoEdit(doc).texts[0]).toMatchObject({ start: 8, end: 10 });
    doc = made(trimItem(doc, id, { end: 8.5 }));
    expect(planVideoEdit(doc).texts[0]).toMatchObject({ start: 8, end: 8.5 });
    expect(setText(doc, id, { words: '' })).toEqual({ ok: false, why: 'not_words' });
  });

  it('trims a clip on top inside its own length, and a picture as long as it is asked', () => {
    let doc = made(addLayer(editOf(10), 2, clip(9, 4)));
    const { id } = doc.layers[0];
    doc = made(trimItem(doc, id, { start: 3 }));
    expect(doc.layers[0]).toMatchObject({ at: 3, in: 1, out: 4 });
    doc = made(trimItem(doc, id, { start: 0 }));
    expect(doc.layers[0]).toMatchObject({ at: 2, in: 0, out: 4 });
    expect(made(trimItem(doc, id, { end: 30 })).layers[0].out).toBe(4);
    const still = made(addLayer(editOf(10), 2, picture(9)));
    expect(made(trimItem(still, still.layers[0].id, { end: 9 })).layers[0].out).toBe(7);
    expect(made(setLayer(doc, id, { opacity: 4, width: 0 })).layers[0]).toMatchObject({ opacity: 1, width: 0.02 });
  });

  it('stops music with the film, splits it, and trims it', () => {
    let doc = made(addSound(editOf(5, 6), 2, music));
    expect(doc.sounds[0]).toMatchObject({ at: 2, in: 0, out: 9, long: 60, duck: true });
    const { id } = doc.sounds[0];
    doc = made(splitSoundAt(doc, id, 5));
    expect(doc.sounds.map(({ at, in: from, out }) => [at, from, out])).toEqual([[2, 0, 3], [5, 3, 9]]);
    expect(splitSoundAt(doc, id, 2.01)).toEqual({ ok: false, why: 'too_short' });
    doc = made(trimItem(doc, id, { start: 0 }));
    expect(doc.sounds[0]).toMatchObject({ at: 2, in: 0 });
    doc = made(trimItem(doc, id, { start: 3 }));
    expect(doc.sounds[0]).toMatchObject({ at: 3, in: 1 });
    expect(made(setSound(doc, id, { at: -3 })).sounds[0].at).toBe(0);
  });

  it('lifts a clip’s own sound out from under it', () => {
    let doc = made(trimShot(editOf(5, 6), editOf(5).shots[0].id, {}).ok ? { ok: true as const, doc: editOf(5, 6), made: [] } : { ok: true as const, doc: editOf(5, 6), made: [] });
    doc = made(trimShot(doc, doc.shots[1].id, { in: 1 }));
    const lifted = made(detachSound(doc, doc.shots[1].id, 'Shot 2'));
    expect(lifted.shots[1].muted).toBe(true);
    expect(lifted.sounds[0]).toMatchObject({ at: 5, in: 1, out: 6, name: 'Shot 2' });
    const fast = made(setShot(doc, doc.shots[0].id, { speed: 2 }));
    expect(detachSound(fast, fast.shots[0].id, 'x')).toEqual({ ok: false, why: 'sped' });
  });

  it('copies and removes each kind', () => {
    let doc = made(addText(editOf(5), 1, 'Hi'));
    doc = made(addLayer(doc, 1, picture(9)));
    doc = made(addSound(doc, 0, { ...music, seconds: 2 }));
    for (const id of [doc.texts[0].id, doc.layers[0].id, doc.sounds[0].id]) doc = made(duplicateItem(doc, id));
    expect([doc.texts.length, doc.layers.length, doc.sounds.length]).toEqual([2, 2, 2]);
    doc = made(removeItems(doc, [doc.texts[0].id, doc.layers[0].id, doc.sounds[0].id]));
    expect([doc.texts.length, doc.layers.length, doc.sounds.length]).toEqual([1, 1, 1]);
    expect(removeItems(doc, ['tnowhere'])).toEqual({ ok: false, why: 'gone' });
  });

  it('names and shapes the film', () => {
    const doc = editOf(5);
    expect(made(renameEdit(doc, '  King \n of  Anime ')).name).toBe('King of Anime');
    expect(renameEdit(doc, '   ')).toEqual({ ok: false, why: 'not_words' });
    expect(made(setAspect(doc, '9:16')).aspect).toBe('9:16');
    expect(made(setAspect(doc, '16:9'))).toBe(doc);
  });
});

/** The same numbers every run, so a failure can be found again. */
function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

describe('one style for every text', () => {
  it('is the letters, colours and way in, and nobody’s words, place or size', () => {
    let doc = made(addText(editOf(5), 1, 'One'));
    doc = made(addText(doc, 2, 'Two'));
    const [one, two] = doc.texts;
    doc = made(setText(doc, one.id, { face: 'serif', ink: '#ff0000', arrive: 'type', x: 0.2, size: 0.2 }));
    const styled = made(textStyleForAll(doc, one.id));
    expect(styled.texts[1]).toEqual({ ...two, face: 'serif', ink: '#ff0000', arrive: 'type' });
  });
});

describe('any run of changes', () => {
  it('leaves a document the check accepts, whatever was done and in whatever order', () => {
    const tried = new Map<string, number>();
    for (let seed = 1; seed <= 60; seed++) {
      const roll = dice(seed * 7919);
      const pick = <Item>(items: readonly Item[]): Item | undefined => items[Math.floor(roll() * items.length)];
      let doc = editOf(5, 8, 3.2);
      let next = 100 + seed * 1000;
      for (let step = 0; step < 45; step++) {
        const shot = pick(doc.shots)?.id ?? 'snone';
        const item = pick([...doc.texts, ...doc.layers, ...doc.sounds])?.id ?? 'tnone';
        const time = roll() * (videoEditSeconds(doc) + 2) - 0.5;
        next += 1;
        const changes: Array<[string, () => VideoEditChange]> = [
          ['add', () => addShots(doc, [roll() < 0.7 ? clip(next, 0.3 + roll() * 12) : picture(next, roll() * 9)], Math.floor(roll() * 6))],
          ['move', () => moveShot(doc, shot, Math.floor(roll() * 6))],
          ['copy', () => duplicateShot(doc, shot)],
          ['split', () => splitShotAt(doc, time)],
          ['trim', () => trimShot(doc, shot, roll() < 0.5 ? { in: roll() * 14 - 2 } : { out: roll() * 14 - 2 })],
          ['speed', () => setShot(doc, shot, { speed: roll() * 5, frame: { zoom: roll() * 6 }, fadeIn: roll() * 3 })],
          ['join', () => setJoin(doc, shot, { kind: pick(VIDEO_EDIT_JOINS)!, seconds: roll() * 3 })],
          ['remove', () => removeShots(doc, [shot])],
          ['take', () => addTake(doc, shot, creationId(next))],
          ['choose', () => chooseTake(doc, shot, pick(doc.shots.find((candidate) => candidate.id === shot)?.takes ?? []) ?? creationId(1), 0.3 + roll() * 12)],
          ['filmed', () => addFilmedShot(doc, shot, creationId(next), 5)],
          ['filmed again', () => refilmShot(doc, shot, creationId(next), 5, { start: 0.042, end: 0.042 })],
          ['settle', () => ({ ok: true, doc: settleSource(doc, pick(doc.shots)?.source.id ?? 'x', 0.2 + roll() * 12), made: [] })],
          ['text', () => addText(doc, time, 'Words')],
          ['layer', () => addLayer(doc, time, roll() < 0.5 ? clip(next, 0.3 + roll() * 6) : picture(next))],
          ['sound', () => addSound(doc, time, { ...music, role: roll() < 0.5 ? 'music' : 'voice', seconds: 0.2 + roll() * 200 })],
          ['hang', () => moveHung(doc, item, time)],
          ['trimItem', () => trimItem(doc, item, roll() < 0.5 ? { start: time } : { end: time })],
          ['copyItem', () => duplicateItem(doc, item)],
          ['cutSound', () => splitSoundAt(doc, item, time)],
          ['lift', () => detachSound(doc, shot, 'Sound')],
          ['removeItem', () => removeItems(doc, [item])],
        ];
        const [name, change] = pick(changes)!;
        const before = JSON.stringify(doc);
        const answer = change();
        expect(JSON.stringify(doc)).toBe(before);
        if (!answer.ok) continue;
        tried.set(name, (tried.get(name) ?? 0) + 1);
        expect(validateVideoEditDoc(answer.doc), `seed ${seed}, step ${step}, ${name}`).toEqual([]);
        const plan = planVideoEdit(answer.doc);
        expect(plan.length).toBeCloseTo(videoEditSeconds(answer.doc), 1);
        doc = answer.doc;
      }
    }
    expect([...tried.keys()].sort()).toHaveLength(22);
  });
});
