import { describe, expect, it } from 'vitest';

import { VIDEO_EDIT_ASPECTS, VIDEO_EDIT_JOINS, VIDEO_EDIT_LIMITS, createVideoEditDoc, sourceKey, validateVideoEditDoc, videoEditSeconds, type VideoEditDoc } from '@/lib/video-edit-doc';
import {
  addFilmedShot, addLayer, addShots, addSound, addTake, addText, chooseTake, detachSound, drawnForAll, dropTake, duplicateItem, duplicateShot, fitForAll, holdAt, joinForAll, lookForAll, moveHung, moveShot,
  reachSound, refilmShot, removeItems, removeShots, renameEdit, replaceShot, runSoundUnder, setAspect, setFinish, setJoin, setLayer, setRate, setShot, setSound, setText, settleSource, splitShotAt, splitSoundAt, stopsUnder, textStyleForAll,
  trimItem, trimLayer, trimShot, turnShot, turnSound,
  type VideoEditChange,
} from '@/lib/video-edit-ops';
import { addCaptions, cutOnBeats, dropLevel, dropPlace, levelPart, moveLevel, placeAt, putLevel, putPlace, raiseLines, setBeats, splitAtMoments, tapBeat } from '@/lib/video-edit-moments';
import { fillFrame, lookAt, placeLayer, placeSeen } from '@/lib/video-edit-frame';
import { framePlaceAt, layerPlaceAt, planVideoEdit, shotAt, shotVolumeAt, soundTime, sourceTime } from '@/lib/video-edit-time';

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
    expect(addShots(editOf(VIDEO_EDIT_LIMITS.lengthS - 80), [clip(5, 100)])).toEqual({ ok: false, why: 'too_long' });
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
    expect(lengths(made(trimShot(doc, doc.shots[1].id, { in: 99 })))).toEqual([5, 0.03]);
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
    expect(wild).toMatchObject({ speed: 4, volume: 4, fadeIn: 0, frame: { zoom: 4, x: 1, y: 0 }, look: { light: 100, warmth: 0 } });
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

describe('holding a picture', () => {
  const holding = () => {
    let doc = editOf(5, 6);
    doc = made(addText(doc, 1, 'before'));
    doc = made(addText(doc, 3.5, 'after'));
    doc = made(addSound(doc, 6, { ...music, role: 'voice', seconds: 1 }));
    return { doc, still: made(holdAt(doc, 2.5, 1.5)) };
  };

  it('stops the film on the picture that is there, and moves along all that comes after', () => {
    const { doc, still } = holding();
    expect(still.shots.map(({ media, in: from, out, of }) => [media, from, out, of])).toEqual([['clip', 0, 2.5, undefined], ['picture', 0, 1.5, 2.5], ['clip', 2.5, 5, undefined], ['clip', 0, 6, undefined]]);
    expect(videoEditSeconds(still)).toBe(videoEditSeconds(doc) + 1.5);
    expect(planVideoEdit(still).texts.map(({ start }) => start)).toEqual([1, 5]);
    expect(planVideoEdit(still).sounds[0].start).toBe(7.5);
    const [, held] = planVideoEdit(still).shots;
    for (const time of [2.5, 3, 3.9]) expect(sourceTime(held, time)).toBe(2.5);
    expect(validateVideoEditDoc(still)).toEqual([]);
  });

  it('keeps the colour and the place in the shape, and stands before or after a shot it cannot cut', () => {
    let doc = editOf(5, 6);
    doc = made(setShot(doc, doc.shots[0].id, { look: { warmth: 40 }, frame: { zoom: 2, x: 0.5, move: 'in' } }));
    const still = made(holdAt(doc, 2.5)).shots;
    expect(still[1]).toMatchObject({ look: { warmth: 40 }, frame: { zoom: 2, x: 0.5, move: 'in', moveFrom: 0.5, moveTo: 0.5 } });
    // The slow move goes on after it from where it stopped.
    expect([still[0].frame, still[2].frame]).toMatchObject([{ moveFrom: 0, moveTo: 0.5 }, { moveFrom: 0.5, moveTo: 1 }]);
    expect(made(holdAt(doc, 0)).shots.map(({ media }) => media)).toEqual(['picture', 'clip', 'clip']);
    expect(made(holdAt(doc, 4.99)).shots.map(({ media, of }) => [media, of])).toEqual([['clip', undefined], ['picture', 4.99], ['clip', undefined]]);
    const picture1 = made(addShots(createVideoEditDoc(), [picture(1)]));
    expect(lengths(made(holdAt(picture1, 1, 2)))).toEqual([6]);
    expect(holdAt(createVideoEditDoc(), 0)).toEqual({ ok: false, why: 'no_shots' });
  });
});

describe('a shot whose speed changes on the way', () => {
  it('is as long as it was, and slow where it says it is', () => {
    let doc = editOf(8);
    doc = made(setShot(doc, doc.shots[0].id, { ramp: 'dip' }));
    const [placed] = planVideoEdit(doc).shots;
    expect([placed.start, placed.end]).toEqual([0, 8]);
    // At its end it shows the last picture that is used, not the first that was cut away.
    expect([0, 4, 8].map((time) => sourceTime(placed, time))).toEqual([0, 4, 7.996]);
    expect(sourceTime(placed, 4.5) - sourceTime(placed, 3.5)).toBeLessThan(0.3);
    expect(sourceTime(placed, 1) - sourceTime(placed, 0)).toBeGreaterThan(1.5);
  });

  it('plays on as it did when it is cut in two, or held in the middle', () => {
    for (const ramp of ['launch', 'land', 'dip', 'rush'] as const) {
      let doc = editOf(8);
      doc = made(setShot(doc, doc.shots[0].id, { ramp }));
      doc = made(addText(doc, 5, 'Here'));
      const [whole] = planVideoEdit(doc).shots;
      const cut = planVideoEdit(made(splitShotAt(doc, 3)));
      expect(cut.length, ramp).toBeCloseTo(8, 2);
      for (const time of [0.5, 1.7, 2.9]) expect(soundTime(cut.shots[0], time), ramp).toBeCloseTo(soundTime(whole, time), 1);
      for (const time of [3.2, 5, 7.5]) expect(soundTime(cut.shots[1], time), ramp).toBeCloseTo(soundTime(whole, time), 1);
      expect(cut.texts[0].start, ramp).toBeCloseTo(5, 2);
      const held = planVideoEdit(made(holdAt(doc, 3, 1)));
      expect(soundTime(held.shots[2], 6), ramp).toBeCloseTo(soundTime(whole, 5), 1);
    }
  });

  it('keeps what lies on it on the same picture', () => {
    let doc = made(addText(editOf(8), 2, 'Here'));
    const seen = (now: VideoEditDoc) => soundTime(planVideoEdit(now).shots[0], planVideoEdit(now).texts[0].start);
    expect(seen(doc)).toBe(2);
    for (const patch of [{ ramp: 'dip' }, { speed: 0.5 }, { ramp: 'rush' }, { ramp: null }] as const) {
      doc = made(setShot(doc, doc.shots[0].id, patch));
      expect(seen(doc)).toBeCloseTo(2, 1);
    }
    expect(doc.shots[0]).not.toHaveProperty('ramp');
  });
});

describe('a clip turned round', () => {
  it('shows the same part from its other end, and turns back into what it was', () => {
    let doc = editOf(8);
    const { id } = doc.shots[0];
    doc = made(trimShot(doc, id, { in: 1, out: 4 }));
    doc = made(putLevel(doc, id, 1, 0.5));
    const round = made(turnShot(doc, id));
    expect(round.shots[0]).toMatchObject({ source: { back: true, id: creationId(1) }, in: 4, out: 7, levels: [{ at: 6, volume: 0.5 }] });
    expect(made(turnShot(round, id))).toEqual(doc);
    expect(validateVideoEditDoc(round)).toEqual([]);
    // A new take is turned round too.
    const taken = made(chooseTake(made(addTake(round, id, creationId(40))), id, creationId(40), 8));
    expect(taken.shots[0].source).toEqual({ kind: 'creation', id: creationId(40), back: true });
    const sound = made(addSound(doc, 0, { ...music, seconds: 6 }));
    const back = made(turnSound(made(trimItem(sound, sound.sounds[0].id, { end: 2 })), sound.sounds[0].id));
    expect(back.sounds[0]).toMatchObject({ source: { back: true }, in: 4, out: 6 });
  });

  it('keeps the same pictures of a clip that was turned round before its real length was known', () => {
    let doc = editOf(5);
    const { id } = doc.shots[0];
    doc = made(putLevel(made(trimShot(doc, id, { in: 1, out: 4 })), id, 1, 0.5));
    // Asked for at five seconds, it came back at eight: seconds 1 to 4 of it are 4 to 7 once it is turned round.
    const round = made(turnShot(doc, id));
    const key = sourceKey(round.shots[0].source);
    const settled = settleSource(round, key, 8);
    expect(settled.shots[0]).toMatchObject({ long: 8, in: 4, out: 7, levels: [{ at: 6, volume: 0.5 }] });
    expect(made(turnShot(settled, id)).shots[0]).toMatchObject({ long: 8, in: 1, out: 4, levels: [{ at: 2, volume: 0.5 }] });
    // What was used whole is used whole still.
    const whole = editOf(5);
    expect(settleSource(made(turnShot(whole, whole.shots[0].id)), key, 8).shots[0]).toMatchObject({ long: 8, in: 0, out: 8 });
  });
});

describe('a picture held in a clip', () => {
  /** A clip of eight seconds, held at its third for a second. */
  const heldAt = (seconds = 1) => {
    const doc = made(holdAt(editOf(8, 4), 3, seconds));
    return { doc, still: doc.shots[1].id };
  };

  it('lies over what comes next when the sound runs on under it, and the film is as long as it was', () => {
    const { doc, still } = heldAt();
    expect(lengths(doc)).toEqual([3, 1, 5, 4]);
    expect(stopsUnder(doc, still)).toBe(true);
    const on = made(runSoundUnder(doc, still));
    expect(lengths(on)).toEqual([3, 1, 4, 4]);
    expect(on.shots[2]).toMatchObject({ in: 4, out: 8 });
    // The clip is heard from its start to its end without a gap.
    const { shots } = planVideoEdit(on);
    expect([shots[0].to, shots[2].from]).toEqual([4, 4]);
    expect([soundTime(shots[0], shots[0].to), soundTime(shots[2], shots[2].from)]).toEqual([4, 4]);
    expect(stopsUnder(on, still)).toBe(false);
    expect(made(runSoundUnder(on, still))).toEqual(on);
    expect(validateVideoEditDoc(on)).toEqual([]);
  });

  it('is offered again when it is made longer or shorter, and what is left of the clip follows it', () => {
    const { doc, still } = heldAt();
    let on = made(runSoundUnder(doc, still));
    for (const [seconds, from] of [[2, 5], [0.5, 3.5], [4.5, 7.5]]) {
      on = made(trimShot(on, still, { out: seconds }));
      expect(stopsUnder(on, still)).toBe(true);
      on = made(runSoundUnder(on, still));
      expect(on.shots[0].tail).toBe(seconds);
      expect(on.shots[2].in).toBe(from);
    }
  });

  it('puts every caption, sound and thing on top back where it was before the picture was held', () => {
    // Words at 2, at 3.5 and at 6, a noise at 3.4 and a picture on top at 5: the film is held at 3.
    let doc = editOf(8, 4);
    for (const time of [2, 3.5, 6]) doc = made(addText(doc, time, `at ${time}`));
    doc = made(addSound(doc, 3.4, { ...music, role: 'effect', seconds: 1 }));
    doc = made(addLayer(doc, 5, picture(9)));
    const starts = (now: VideoEditDoc) => {
      const plan = planVideoEdit(now);
      return [...plan.texts, ...plan.sounds, ...plan.layers].map(({ start }) => start);
    };
    const was = starts(doc);
    const hold = made(holdAt(doc, 3));
    expect(starts(hold)).toEqual([2, 4.5, 7, 4.4, 6]);
    let on = made(runSoundUnder(hold, hold.shots[1].id));
    expect(starts(on)).toEqual(was);
    // The picture made longer covers more of them, and none of them moves for it.
    on = made(runSoundUnder(made(trimShot(on, on.shots[1].id, { out: 3.5 })), on.shots[1].id));
    expect(starts(on)).toEqual(was);
    expect(on.texts.map(({ shotId }) => on.shots.findIndex(({ id }) => id === shotId))).toEqual([0, 1, 1]);
    on = made(runSoundUnder(made(trimShot(on, on.shots[1].id, { out: 60 })), on.shots[1].id));
    expect(starts(on)).toEqual(was);
    expect(validateVideoEditDoc(on)).toEqual([]);
  });

  it('counts a join at either end of the picture, which lies over it', () => {
    let { doc } = heldAt(2);
    const [, still, after] = doc.shots;
    doc = made(setJoin(doc, still.id, { kind: 'fade', seconds: 0.5 }));
    doc = made(setJoin(doc, after.id, { kind: 'fade', seconds: 0.5 }));
    const on = made(runSoundUnder(doc, still.id));
    const { shots } = planVideoEdit(on);
    expect(on.shots[0].tail).toBe(1);
    expect(shots[0].to).toBeCloseTo(shots[2].from, 6);
    expect(soundTime(shots[2], shots[2].from)).toBeCloseTo(soundTime(shots[0], shots[0].to), 6);
    expect(stopsUnder(on, still.id)).toBe(false);
  });

  it('may cover all that is left of the clip, and leaves alone a part that was cut elsewhere', () => {
    const { doc, still } = heldAt(9);
    const all = made(runSoundUnder(doc, still));
    expect(names(all)).toEqual([1, 1, 2]);
    expect(all.shots[0].tail).toBe(5);
    // The next part was trimmed to begin later: where it begins is somebody's own choice.
    const later = heldAt();
    const cut = made(trimShot(later.doc, later.doc.shots[2].id, { in: 6 }));
    expect(made(runSoundUnder(cut, later.still)).shots[2].in).toBe(6);
    expect(runSoundUnder(doc, doc.shots[0].id)).toEqual({ ok: false, why: 'gone' });
    expect(stopsUnder(made(setShot(doc, doc.shots[0].id, { muted: true })), still)).toBe(false);
  });
});

describe('an area the colour of a shot is left off', () => {
  it('is set, kept within the picture, and taken off, whatever else is done to the colour', () => {
    let doc = editOf(5, 5);
    const { id } = doc.shots[0];
    doc = made(setShot(doc, id, { look: { warmth: 40, area: { x: 1.4, y: -1, width: 9, height: 0.001 } } }));
    expect(doc.shots[0].look.area).toEqual({ x: 1, y: 0, width: 2, height: 0.05 });
    doc = made(setShot(doc, id, { look: { light: 10 } }));
    doc = made(setShot(doc, id, { look: { area: { x: 0.4, y: 0.6, width: 0.3, height: 0.5, only: true } } }));
    expect(doc.shots[0].look).toMatchObject({ light: 10, warmth: 40, area: { x: 0.4, y: 0.6, width: 0.3, height: 0.5, only: true } });
    expect(validateVideoEditDoc(doc)).toEqual([]);
    expect(made(setShot(doc, id, { look: { area: null } })).shots[0].look).not.toHaveProperty('area');
  });

  it('is each shot’s own: a colour given to every shot leaves it where it was drawn', () => {
    const doc = editOf(5, 5, 5);
    const area = { x: 0.2, y: 0.3, width: 0.4, height: 0.5 };
    const drawn = made(setShot(made(setShot(doc, doc.shots[0].id, { look: { colour: -100, area } })), doc.shots[1].id, { look: { area: { ...area, x: 0.8 } } }));
    expect(made(lookForAll(drawn, drawn.shots[0].look)).shots.map(({ look }) => [look.colour, look.area?.x ?? null])).toEqual([[-100, 0.2], [-100, 0.8], [-100, null]]);
  });
});

describe('a colour that comes in as the shot goes', () => {
  const grey = { light: 0, contrast: 0, colour: -100, warmth: 0 };
  /** How much of the colour is there at each of these moments of the film. */
  const seen = (doc: VideoEditDoc, times: readonly number[]) => times.map((time) => {
    const placed = shotAt(planVideoEdit(doc), time)!;
    return Math.round(lookAt(placed.shot.look, time - placed.start, placed.end - time) * 100) / 100;
  });

  it('is there from the start until it is told otherwise, and again when it is taken off', () => {
    const doc = editOf(5);
    const { id } = doc.shots[0];
    const slow = made(setShot(doc, id, { look: { ...grey, comes: { over: 2 } } }));
    expect(seen(slow, [0, 0.5, 1, 2, 4])).toEqual([0, 0.25, 0.5, 1, 1]);
    expect(made(setShot(slow, id, { look: { comes: { over: 40 } } })).shots[0].look.comes).toEqual({ over: 10 });
    const off = made(setShot(slow, id, { look: { comes: null } }));
    expect(off.shots[0].look).toEqual(grey);
    expect(seen(off, [0])).toEqual([1]);
  });

  it('comes on as it did where the shot is cut in two, or a picture is held in it', () => {
    const doc = editOf(5);
    const slow = made(setShot(doc, doc.shots[0].id, { look: { ...grey, comes: { over: 2 } } }));
    const cut = made(splitShotAt(slow, 0.8));
    expect(cut.shots).toHaveLength(2);
    expect(seen(cut, [0, 0.4, 0.8, 1.2, 2, 3])).toEqual(seen(slow, [0, 0.4, 0.8, 1.2, 2, 3]));
    expect(made(splitShotAt(slow, 3)).shots[1].look).not.toHaveProperty('comes');
    const held = made(holdAt(slow, 0.8, 0.6));
    expect(held.shots).toHaveLength(3);
    // The film is longer by the picture that is held, and the colour takes no notice.
    expect(seen(held, [0.4, 0.8, 1.2, 1.4, 1.8, 2])).toEqual([0.2, 0.4, 0.6, 0.7, 0.9, 1]);
    for (const each of [cut, held]) expect(validateVideoEditDoc(each)).toEqual([]);
  });

  it('goes again before the end, however the shot is cut', () => {
    const doc = editOf(5);
    const away = made(setShot(doc, doc.shots[0].id, { look: { ...grey, comes: { over: 1 }, goes: { over: 2 } } }));
    const times = [0, 0.5, 1, 3, 3.5, 4, 4.5];
    expect(seen(away, times)).toEqual([0, 0.5, 1, 1, 0.75, 0.5, 0.25]);
    // Before it begins to go, while it goes, and while it is still coming.
    for (const at of [2, 4, 0.4]) {
      const cut = made(splitShotAt(away, at));
      expect(seen(cut, times)).toEqual(seen(away, times));
      expect(validateVideoEditDoc(cut)).toEqual([]);
    }
    expect(made(splitShotAt(away, 2)).shots.map(({ look }) => [look.comes?.over ?? 0, look.goes?.over ?? 0])).toEqual([[1, 0], [0, 2]]);
    // A picture held while it goes keeps the colour it has there, and what is left goes on from it.
    const held = made(holdAt(away, 4, 1));
    expect(held.shots[1].look).toEqual({ ...grey, colour: -50 });
    expect(seen(held, [3.5, 5, 5.5])).toEqual([0.75, 0.5, 0.25]);
    expect(validateVideoEditDoc(held)).toEqual([]);
  });

  it('is each shot’s own where a colour is given to all of them', () => {
    const doc = editOf(5, 5);
    const slow = made(setShot(doc, doc.shots[0].id, { look: { ...grey, comes: { over: 2 }, goes: { over: 1 } } }));
    expect(made(lookForAll(slow, slow.shots[0].look)).shots.map(({ look }) => [look.colour, look.comes?.over ?? 0, look.goes?.over ?? 0])).toEqual([[-100, 2, 1], [-100, 0, 0]]);
  });
});

describe('a shot that shakes', () => {
  it('is struck once, whatever is cut or held in it afterwards, and one that shakes on shakes on', () => {
    const doc = editOf(6);
    const { id } = doc.shots[0];
    const shakes = (now: VideoEditDoc) => now.shots.map(({ frame }) => frame.shake ?? null);
    const once = made(setShot(doc, id, { frame: { shake: 'once', move: 'in' } }));
    expect(shakes(made(splitShotAt(once, 3)))).toEqual(['once', null]);
    expect(shakes(made(holdAt(once, 3)))).toEqual(['once', null, null]);
    const through = made(setShot(doc, id, { frame: { shake: 'through' } }));
    expect(shakes(made(holdAt(through, 3)))).toEqual(['through', 'through', 'through']);
    expect(validateVideoEditDoc(made(holdAt(once, 3)))).toEqual([]);
    expect(made(setShot(once, id, { frame: { shake: null } })).shots[0].frame).not.toHaveProperty('shake');
  });
});

describe('what is drawn over a shot', () => {
  it('is chosen, changed and taken off, and goes with the shot when it is cut or copied', () => {
    let doc = editOf(5, 4);
    const { id } = doc.shots[0];
    doc = made(setShot(doc, id, { air: { kind: 'rush', much: 140, ink: '#000000' } }));
    expect(doc.shots[0].air).toEqual({ kind: 'rush', much: 100, ink: '#000000' });
    doc = made(setShot(doc, id, { air: { kind: 'dust', much: 30 }, frame: { pace: 'land' } }));
    expect(doc.shots[0]).toMatchObject({ air: { kind: 'dust', much: 30 }, frame: { pace: 'land' } });
    expect(validateVideoEditDoc(doc)).toEqual([]);
    doc = made(splitShotAt(doc, 2));
    expect(doc.shots.slice(0, 2).map(({ air, frame }) => [air?.kind, frame.pace])).toEqual([['dust', 'land'], ['dust', 'land']]);
    expect('air' in made(setShot(doc, id, { air: null })).shots[0]).toBe(false);
  });
});

describe('what a sound belongs to', () => {
  const voice = { ...music, role: 'voice' as const, name: 'Line', seconds: 2 };
  const hit = { ...music, role: 'effect' as const, name: 'Hit', seconds: 1 };

  it('is the shot it begins in, and it moves with it; music goes by the film', () => {
    let doc = editOf(5, 6, 4);
    doc = made(addSound(doc, 6, voice));
    doc = made(addSound(doc, 6, music));
    expect(doc.sounds.map(({ shotId, at }) => [shotId, at])).toEqual([[doc.shots[1].id, 1], [undefined, 6]]);
    const starts = (now: VideoEditDoc) => planVideoEdit(now).sounds.map(({ start }) => start);
    expect(starts(made(moveShot(doc, doc.shots[1].id, 0)))).toEqual([1, 6]);
    expect(starts(made(trimShot(doc, doc.shots[0].id, { out: 3 })))).toEqual([4, 6]);
    expect(starts(made(addShots(doc, [clip(9, 2)], 0)))).toEqual([8, 6]);
  });

  it('is the shot after the cut for a sound that leads into it', () => {
    let doc = made(addSound(editOf(5, 6), 4.8, hit));
    expect(doc.sounds[0]).toMatchObject({ shotId: doc.shots[1].id, at: -0.2 });
    doc = made(trimShot(doc, doc.shots[0].id, { out: 3 }));
    expect(planVideoEdit(doc).sounds[0].start).toBe(2.8);
    // It is the cut's: another part of the shot after it, or another pace, leaves it there.
    doc = made(setShot(made(trimShot(doc, doc.shots[1].id, { in: 2 })), doc.shots[1].id, { speed: 2 }));
    expect(planVideoEdit(doc).sounds[0].start).toBe(2.8);
    expect(validateVideoEditDoc(made(trimShot(doc, doc.shots[0].id, { out: 0.1 })))).toEqual([]);
    expect(planVideoEdit(made(trimShot(doc, doc.shots[0].id, { out: 0.1 }))).sounds[0].start).toBe(0);
  });

  it('can be let go, and taken up again where it stands', () => {
    let doc = made(addSound(editOf(5, 6), 6, voice));
    const { id } = doc.sounds[0];
    doc = made(setSound(doc, id, { follows: false }));
    expect(doc.sounds[0]).toMatchObject({ at: 6 });
    expect(doc.sounds[0]).not.toHaveProperty('shotId');
    doc = made(setSound(doc, id, { at: 2 }));
    expect(planVideoEdit(doc).sounds[0].start).toBe(2);
    doc = made(setSound(doc, id, { follows: true }));
    expect(doc.sounds[0]).toMatchObject({ shotId: doc.shots[0].id, at: 2 });
    doc = made(setSound(doc, id, { at: 7.5, volume: 0.5 }));
    expect(doc.sounds[0]).toMatchObject({ shotId: doc.shots[1].id, at: 2.5, volume: 0.5 });
  });

  it('takes it away with its shot, but whole where it goes on past it', () => {
    let doc = made(addSound(editOf(5, 6), 1, voice));
    doc = made(addSound(doc, 4, voice));
    const next = made(removeShots(doc, [doc.shots[0].id]));
    expect(next.sounds.map(({ shotId, at, in: from, out }) => [shotId, at, from, out])).toEqual([[doc.shots[1].id, 0, 0, 2]]);
  });

  it('trims, splits and copies one that belongs to a shot, at its own pace', () => {
    let doc = made(addSound(editOf(5, 6), 6, { ...voice, seconds: 4 }));
    const { id } = doc.sounds[0];
    doc = made(setSound(doc, id, { speed: 2, pitch: 3 }));
    expect(planVideoEdit(doc).sounds[0]).toMatchObject({ start: 6, end: 8 });
    const cut = made(splitSoundAt(doc, id, 7));
    expect(cut.sounds.map(({ at, in: from, out }) => [at, from, out])).toEqual([[1, 0, 2], [2, 2, 4]]);
    const trimmed = made(trimItem(doc, id, { start: 6.5 }));
    expect(trimmed.sounds[0]).toMatchObject({ at: 1.5, in: 1, out: 4 });
    expect(planVideoEdit(made(trimItem(trimmed, id, { end: 7 }))).sounds[0]).toMatchObject({ start: 6.5, end: 7 });
    expect(planVideoEdit(made(duplicateItem(doc, id))).sounds[1]).toMatchObject({ start: 8, end: 10 });
  });
});

describe('a clip’s sound before its picture, or after it', () => {
  it('reaches as far as the clip does, and is heard there', () => {
    let doc = editOf(5, 6);
    const { id } = doc.shots[1];
    doc = made(trimShot(doc, id, { in: 2, out: 5 }));
    doc = made(reachSound(doc, id, { from: 4 }));
    expect(doc.shots[1].lead).toBe(1);
    let plan = planVideoEdit(doc);
    expect([plan.shots[1].from, plan.shots[1].start]).toEqual([4, 5]);
    expect(soundTime(plan.shots[1], 4)).toBe(1);
    expect(shotVolumeAt(plan, plan.shots[1], 4.5)).toBe(1);
    expect(made(reachSound(doc, id, { from: -9 })).shots[1].lead).toBe(2);
    plan = planVideoEdit(made(reachSound(doc, id, { to: 7 })));
    expect([plan.shots[1].to, shotVolumeAt(plan, plan.shots[1], 7.5)]).toEqual([7, 0]);
    expect(made(reachSound(doc, id, { from: 5 })).shots[1]).not.toHaveProperty('lead');
    expect(reachSound(made(addShots(doc, [picture(3)])), 'snone', {})).toEqual({ ok: false, why: 'gone' });
  });

  it('stays with the end of the shot it belongs to when the shot is cut', () => {
    let doc = editOf(5, 6);
    const { id } = doc.shots[1];
    doc = made(trimShot(doc, id, { in: 2, out: 5 }));
    doc = made(reachSound(doc, id, { from: 4.5 }));
    const cut = made(splitShotAt(doc, 6.5)).shots;
    expect([cut[1].lead, cut[2].lead]).toEqual([0.5, undefined]);
  });
});

describe('volumes along a sound', () => {
  it('are points it goes between evenly, kept on the same sound whatever is cut', () => {
    let doc = editOf(5, 10);
    const { id } = doc.shots[1];
    doc = made(putLevel(doc, id, 7));
    doc = made(putLevel(doc, id, 9, 0));
    let plan = planVideoEdit(doc);
    expect([6, 7, 8, 9, 12].map((time) => shotVolumeAt(plan, plan.shots[1], time))).toEqual([1, 1, 0.5, 0, 0]);
    doc = made(trimShot(doc, id, { in: 1 }));
    plan = planVideoEdit(doc);
    expect([6, 7, 8].map((time) => shotVolumeAt(plan, plan.shots[1], time))).toEqual([1, 0.5, 0]);
    const halves = planVideoEdit(made(splitShotAt(doc, 7)));
    expect([6.5, 7.5].map((time, index) => shotVolumeAt(halves, halves.shots[index + 1], time))).toEqual([0.75, 0.25]);
    expect(made(moveLevel(doc, id, 0, { time: 99, volume: 9 })).shots[1].levels).toEqual([{ at: 3.98, volume: 4 }, { at: 4, volume: 0 }]);
    expect(made(dropLevel(made(dropLevel(doc, id, 0)), id, 0)).shots[1]).not.toHaveProperty('levels');
    expect(putLevel(made(addShots(doc, [picture(3)])), 'snone', 1)).toEqual({ ok: false, why: 'gone' });
  });

  it('turn one part down and leave the rest alone', () => {
    let doc = made(addSound(editOf(20), 0, music));
    const { id } = doc.sounds[0];
    doc = made(levelPart(doc, id, 5, 8, 0.2));
    expect(doc.sounds[0].levels).toEqual([{ at: 4.88, volume: 1 }, { at: 5, volume: 0.2 }, { at: 8, volume: 0.2 }, { at: 8.12, volume: 1 }]);
    doc = made(levelPart(doc, id, 6, 10, 0.5));
    expect(doc.sounds[0].levels).toEqual([{ at: 4.88, volume: 1 }, { at: 5, volume: 0.2 }, { at: 5.88, volume: 0.2 }, { at: 6, volume: 0.5 }, { at: 10, volume: 0.5 }, { at: 10.12, volume: 1 }]);
  });
});

describe('lines that are hard to hear', () => {
  it('are made louder by what each is short of: a voice whole, and what is said in a clip only while it is said', () => {
    let doc = editOf(5, 5);
    doc = made(addSound(doc, 6, { ...music, seconds: 2 }));
    const voice = doc.sounds[0].id;
    doc = made(setSound(doc, voice, { role: 'voice' }));
    const before = doc.sounds[0].volume;
    const raised = raiseLines(doc, [{ id: voice, start: 6, end: 8, short: 6 }, { id: 'a-caption', start: 4, end: 6.5, short: 20 * Math.log10(2) }]);
    expect(raised.left).toBe(0);
    doc = made(raised.change);
    expect(doc.sounds[0].volume / before).toBeCloseTo(1.995, 2);
    const plan = planVideoEdit(doc);
    expect([1, 3.5, 4.5, 4.99].map((time) => shotVolumeAt(plan, plan.shots[0], time))).toEqual([1, 1, 2, 2]);
    expect([5.5, 6.4, 7.5].map((time) => shotVolumeAt(plan, plan.shots[1], time))).toEqual([2, 2, 1]);
    expect(validateVideoEditDoc(doc)).toEqual([]);
  });

  it('are never louder than a sound may be, and a film without them stays as it is', () => {
    const doc = editOf(5);
    expect(made(raiseLines(doc, [{ id: 'a-caption', start: 1, end: 3, short: 40 }]).change).shots[0].levels?.map(({ volume }) => volume)).toEqual([1, 4, 4, 1]);
    expect(raiseLines(doc, [])).toEqual({ change: { ok: false, why: 'gone' }, left: 0 });
  });

  it('are all made louder in a clip of forty lines, and those a clip has no room for are counted', () => {
    const lines = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `caption-${index}`, start: index * 2 + 0.5, end: index * 2 + 1.5, short: 6 }));
    const long = editOf(400);
    const some = raiseLines(long, lines(40));
    expect(some.left).toBe(0);
    const plan = planVideoEdit(made(some.change));
    for (let index = 0; index < 40; index++) expect(shotVolumeAt(plan, plan.shots[0], index * 2 + 1), `line ${index}`).toBeCloseTo(1.995, 2);
    const many = raiseLines(long, lines(150));
    expect(many.left).toBe(150 - VIDEO_EDIT_LIMITS.levels / 4);
    expect(validateVideoEditDoc(made(many.change))).toEqual([]);
    // Nothing more fits: said so, and not that something is gone.
    expect(raiseLines(made(many.change), lines(150).slice(-3)).change).toEqual({ ok: false, why: 'too_many' });
  });
});

describe('moving along the film', () => {
  it('takes a thing on top from place to place, and trims with it', () => {
    let doc = made(addLayer(editOf(10), 2, picture(9)));
    const { id } = doc.layers[0];
    doc = made(putPlace(doc, id, 2, { x: 0.2 }));
    doc = made(putPlace(doc, id, 4, { x: 0.8, opacity: 0 }));
    const at = (now: VideoEditDoc, time: number) => layerPlaceAt(planVideoEdit(now).layers[0], time);
    expect([at(doc, 2).x, at(doc, 3).x, at(doc, 5).x]).toEqual([0.2, 0.5, 0.8]);
    expect(at(doc, 3).opacity).toBeCloseTo(0.5);
    const later = made(trimItem(doc, id, { start: 3 }));
    expect(at(later, 3).x).toBeCloseTo(0.5);
    expect(later.layers[0].places).toHaveLength(2);
    expect(at(made(trimItem(doc, id, { start: 1 })), 4).x).toBeCloseTo(0.8);
    // Changed where it moves, it is changed at that moment alone; let stand still, it stands as it is there.
    expect(made(placeAt(doc, id, 6, { layer: { x: 0.1 } })).layers[0].places).toHaveLength(3);
    expect(made(dropPlace(doc, id, 3)).layers[0]).toMatchObject({ x: 0.5 });
    expect(made(dropPlace(doc, id, 3)).layers[0]).not.toHaveProperty('places');
  });

  it('takes a shot’s own place in the shape along with its clip', () => {
    let doc = editOf(10);
    const { id } = doc.shots[0];
    doc = made(putPlace(doc, id, 2));
    doc = made(putPlace(doc, id, 6, { zoom: 3 }));
    const zoom = (now: VideoEditDoc, index: number, time: number) => framePlaceAt(planVideoEdit(now).shots[index], time).zoom;
    expect([zoom(doc, 0, 1), zoom(doc, 0, 4), zoom(doc, 0, 8)]).toEqual([1, 2, 3]);
    const cut = made(splitShotAt(doc, 4));
    expect(zoom(cut, 1, 4)).toBeCloseTo(2);
    expect(made(holdAt(doc, 4)).shots[1].frame.zoom).toBeCloseTo(2);
    const text = made(addText(doc, 1, 'Hi'));
    const moved = made(putPlace(made(putPlace(text, text.texts[0].id, 1)), text.texts[0].id, 3, { size: 0.3 }));
    expect(moved.texts[0].places).toHaveLength(2);
    expect(validateVideoEditDoc(moved)).toEqual([]);
  });
});

describe('beats, and cuts at many moments at once', () => {
  it('puts every cut on the beat nearest to it that its clip can reach', () => {
    let doc = made(addSound(editOf(3.1, 2.8, 5), 0, { ...music, seconds: 60 }));
    const { id } = doc.sounds[0];
    expect(cutOnBeats(doc, id)).toEqual({ ok: false, why: 'no_beats' });
    doc = made(trimShot(doc, doc.shots[0].id, { out: 2.6 }));
    doc = made(setBeats(doc, id, Array.from({ length: 40 }, (_, index) => index * 0.5)));
    const cuts = planVideoEdit(made(cutOnBeats(doc, id))).shots.map(({ start }) => start);
    expect(cuts).toEqual([0, 2.5, 5]);
    const tapped = made(tapBeat(doc, id, 1.23));
    expect(tapped.sounds[0].beats).toHaveLength(41);
    expect(made(tapBeat(tapped, id, 1.24)).sounds[0].beats).toHaveLength(40);
  });

  it('cuts a clip where it was cut already', () => {
    const doc = editOf(5, 10);
    const cut = made(splitAtMoments(doc, doc.shots[1].id, [2, 4.5, 9.99, 0]));
    expect(cut.shots.map(({ in: from, out }) => [from, out])).toEqual([[0, 5], [0, 2], [2, 4.5], [4.5, 10]]);
    expect(splitAtMoments(doc, doc.shots[0].id, [])).toEqual({ ok: false, why: 'too_short' });
  });

  it('puts captions on the shots they are said in, in the style of those that are there', () => {
    let doc = made(addCaptions(editOf(5, 6), [{ start: 1, end: 2, words: 'One' }, { start: 6, end: 8, words: 'Two' }, { start: 30, end: 31, words: 'Late' }]));
    expect(planVideoEdit(doc).texts.map(({ item, start, end }) => [item.words, item.caption, start, end])).toEqual([['One', true, 1, 2], ['Two', true, 6, 8]]);
    doc = made(setText(doc, doc.texts[0].id, { ink: '#ff0000' }));
    expect(made(addCaptions(doc, [{ start: 3, end: 4, words: 'Three' }])).texts[2].ink).toBe('#ff0000');
    expect(addCaptions(doc, [])).toEqual({ ok: false, why: 'not_words' });
    expect(made(setText(doc, doc.texts[0].id, { caption: false })).texts[0]).not.toHaveProperty('caption');
  });
});

describe('the whole film', () => {
  it('holds a look only while there is one, and a rate', () => {
    let doc = made(setFinish(editOf(5), { grain: 30, bars: true }));
    expect(doc.finish).toEqual({ grain: 30, edges: 0, faded: 0, bars: true });
    doc = made(setFinish(doc, { grain: 0, bars: false }));
    expect(doc).not.toHaveProperty('finish');
    expect(made(setRate(doc, 24)).rate).toBe(24);
    expect(made(fitForAll(editOf(5, 6), 'blur')).shots.map(({ frame }) => frame.fit)).toEqual(['blur', 'blur']);
    expect(made(drawnForAll(made(addShots(doc, [picture(2)])), 12)).shots.map(({ drawn }) => drawn)).toEqual([12, undefined]);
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

  it('shows a part from the middle of a clip on top, from the moment it came', () => {
    let doc = made(addLayer(editOf(10), 2, clip(9, 6)));
    const { id } = doc.layers[0];
    doc = made(trimLayer(doc, id, { in: 3 }));
    doc = made(trimLayer(doc, id, { out: 5 }));
    expect(doc.layers[0]).toMatchObject({ at: 2, in: 3, out: 5 });
    expect(planVideoEdit(doc).layers[0]).toMatchObject({ start: 2, end: 4 });
    // Inside its own length, and never less than a picture of it.
    expect(made(trimLayer(doc, id, { out: 90 })).layers[0].out).toBe(6);
    expect(made(trimLayer(doc, id, { in: -4 })).layers[0].in).toBe(0);
    expect(made(trimLayer(doc, id, { in: 90 })).layers[0]).toMatchObject({ in: expect.closeTo(4.97), out: 5 });
    expect(trimLayer(doc, 'gone', { in: 1 })).toEqual({ ok: false, why: 'gone' });
    // What changes nothing is no step to take back.
    const whole = made(trimLayer(doc, id, { in: 0, out: 6 }));
    expect(made(trimLayer(whole, id, { out: 90 }))).toBe(whole);
  });

  it('begins at the moment it was told, also just before a cut', () => {
    // Typed from pictures, where the cut is a hair later than they say: it began a picture early.
    const doc = made(addLayer(made(addText(editOf(5.59, 6), 1, 'A date')), 1, picture(9)));
    for (const [id, startOf] of [
      [doc.texts[0].id, (now: VideoEditDoc) => planVideoEdit(now).texts[0].start],
      [doc.layers[0].id, (now: VideoEditDoc) => planVideoEdit(now).layers[0].start],
    ] as const) {
      for (const time of [0, 4.2, 5.55, 5.562, 5.583, 5.589, 5.59, 5.6, 11.4]) expect(startOf(made(moveHung(doc, id, time))), `${id} at ${time}`).toBe(time);
      // It is never put where nothing of it would be seen.
      expect(startOf(made(moveHung(doc, id, 90)))).toBeCloseTo(11.59 - VIDEO_EDIT_LIMITS.shortestS);
      expect(startOf(made(moveHung(doc, id, -4)))).toBe(0);
    }
  });

  it('covers a film of any shape with what is left of a clip of any shape, and is stored so', () => {
    const sizes = [[1920, 1080], [1080, 1920], [1080, 1080], [2560, 1080], [854, 480]];
    const crops = [
      undefined, { left: 0, top: 0.125, right: 0, bottom: 0.125 }, { left: 0.4, top: 0, right: 0, bottom: 0.2 },
      // The right-hand slice of a wide clip, a letterbox, and as much cut as may be.
      { left: 0.68, top: 0, right: 0, bottom: 0 }, { left: 0, top: 0.25, right: 0, bottom: 0.25 }, { left: 0, top: 0, right: 0.95, bottom: 0 }, { left: 0.95, top: 0, right: 0, bottom: 0.95 },
    ];
    for (const [name, shape] of Object.entries(VIDEO_EDIT_ASPECTS)) for (const [width, height] of sizes) for (const crop of crops) {
      let doc = made(addLayer(editOf(10), 2, clip(9, 6)));
      const { id } = doc.layers[0];
      if (crop) doc = made(setLayer(doc, id, { crop }));
      const fill = { ...fillFrame({ width, height }, crop, shape), round: 0 };
      const stage = { width: shape * 720, height: 720 };
      // Both as one that stands still and as one that goes along places.
      for (const filled of [made(placeAt(doc, id, 3, { layer: fill })), made(putPlace(made(putPlace(doc, id, 2, { x: 0.2 })), id, 3, fill))]) {
        const layer = { ...filled.layers[0], ...layerPlaceAt(planVideoEdit(filled).layers[0], 3) };
        const seen = placeSeen(placeLayer(layer, { width, height }, stage), { width, height }, layer.crop);
        const said = `${width}x${height} on ${name}, cut ${JSON.stringify(crop)}`;
        expect(seen.x - seen.width / 2, said).toBeLessThan(0.01);
        expect(seen.x + seen.width / 2, said).toBeGreaterThan(stage.width - 0.01);
        expect(seen.y - seen.height / 2, said).toBeLessThan(0.01);
        expect(seen.y + seen.height / 2, said).toBeGreaterThan(stage.height - 0.01);
        // No larger than it must be: it ends at the film's edge one way.
        expect(Math.min(seen.width / stage.width, seen.height / stage.height), said).toBeLessThan(1.004);
        expect(validateVideoEditDoc(filled), said).toEqual([]);
      }
    }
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
    expect(lifted.sounds[0]).toMatchObject({ shotId: doc.shots[1].id, at: 0, in: 1, out: 6, name: 'Shot 2' });
    expect(planVideoEdit(lifted).sounds[0]).toMatchObject({ start: 5, end: 10 });
    // One that was sped up goes on at that pace; one that changes its pace on the way cannot.
    const fast = made(setShot(doc, doc.shots[0].id, { speed: 2, pitch: -4, effect: 'hall' }));
    const lift = made(detachSound(fast, fast.shots[0].id, 'x'));
    expect(lift.sounds[0]).toMatchObject({ speed: 2, pitch: -4, effect: 'hall', in: 0, out: 5 });
    expect(planVideoEdit(lift).sounds[0]).toMatchObject({ start: 0, end: 2.5 });
    expect(lift.shots[0].pitch).toBeUndefined();
    const ramped = made(setShot(doc, doc.shots[0].id, { ramp: 'dip' }));
    expect(detachSound(ramped, ramped.shots[0].id, 'x')).toEqual({ ok: false, why: 'sped' });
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
    for (let seed = 1; seed <= 120; seed++) {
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
          ['hold', () => holdAt(doc, time, roll() * 2)],
          ['runOn', () => runSoundUnder(doc, shot)],
          ['area', () => setShot(doc, shot, { look: { area: pick([{ x: roll() * 3 - 1, y: roll(), width: roll() * 4, height: roll() }, { x: 0.5, y: 0.5, width: 0.4, height: 0.4, only: true as const }, null])! } })],
          ['comes', () => setShot(doc, shot, { look: { colour: roll() * 200 - 100, comes: pick([{ over: roll() * 14 - 2 }, null])!, goes: pick([{ over: roll() * 3 }, null])! } })],
          ['air', () => setShot(doc, shot, { air: pick([{ kind: 'rush', much: roll() * 200 - 50 }, { kind: 'rain', much: 40 }, null] as const)!, frame: { pace: pick(['soft', 'even', 'launch', 'land'] as const)!, shake: pick(['once', 'through', null] as const)! } })],
          ['ramp', () => setShot(doc, shot, { ramp: pick(['launch', 'land', 'dip', 'rush', null] as const)!, drawn: pick([12, 8, null] as const)!, pitch: Math.floor(roll() * 9 - 4), look: { shadows: roll() * 300 - 150 } })],
          ['round', () => turnShot(doc, shot)],
          ['reach', () => reachSound(doc, shot, roll() < 0.5 ? { from: time } : { to: time })],
          ['soundRound', () => turnSound(doc, item)],
          ['sounds', () => setSound(doc, item, { follows: roll() < 0.5, at: roll() < 0.5 ? time : undefined, speed: roll() * 5, pitch: roll() * 30 - 15 })],
          ['volume', () => putLevel(doc, roll() < 0.5 ? shot : item, time, roll() * 5)],
          ['volumePart', () => levelPart(doc, roll() < 0.5 ? shot : item, time, time + roll() * 3, roll())],
          ['volumeMove', () => moveLevel(doc, roll() < 0.5 ? shot : item, Math.floor(roll() * 3), { time, volume: roll() * 5 })],
          ['place', () => putPlace(doc, roll() < 0.5 ? shot : item, time, { x: roll() * 4 - 2, zoom: roll() * 6, size: roll(), width: roll() * 3 })],
          ['placeAway', () => dropPlace(doc, roll() < 0.5 ? shot : item, time, roll() < 0.5 ? 0 : undefined)],
          ['beats', () => setBeats(doc, item, Array.from({ length: 30 }, () => roll() * 20))],
          ['onBeats', () => cutOnBeats(doc, item)],
          ['cuts', () => splitAtMoments(doc, shot, [roll() * 12, roll() * 12])],
          ['captions', () => addCaptions(doc, [{ start: time, end: time + roll() * 3, words: 'Said' }])],
          ['crop', () => setLayer(doc, item, { crop: { left: roll() * 1.4, right: roll() * 1.4 }, blend: pick(['screen', null] as const)!, fadeOut: roll() < 0.5 ? null : roll() * 3 })],
          ['finish', () => setFinish(doc, { grain: roll() < 0.5 ? 0 : roll() * 200, bars: roll() < 0.5 })],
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
    expect([...tried.keys()].sort()).toHaveLength(43);
  });
});
