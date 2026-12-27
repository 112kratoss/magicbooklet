import { describe, expect, it } from 'vitest';

import { VIDEO_EDIT_LIMITS, createVideoEditDoc, validateVideoEditDoc, videoEditSeconds, type VideoEditDoc } from '@/lib/video-edit-doc';
import { addCaptions, putPlace, splitAtMoments } from '@/lib/video-edit-moments';
import {
  addFilmedShot, addLayer, addShots, addSound, addTake, addText, chooseTake, detachSound, duplicateItem, holdAt, reachSound, removeShots, renameEdit, replaceShot, setJoin, setLayer, setShot, setSound, setText, settleSource, splitShotAt, splitSoundAt,
  trimItem, trimShot, turnShot, turnSound,
} from '@/lib/video-edit-ops';
import { layerPlaceAt, planVideoEdit, shotVolumeAt, soundSourceTime, soundVolumeAt } from '@/lib/video-edit-time';

import { clip, creationId, editOf, made, picture } from './video-edit-test-support';

// What a cut, a trim or a shot taken out must leave as it was: what is heard, what is seen, how long the
// film is, and an edit that can still be saved.

const sound = (over: Partial<Parameters<typeof addSound>[2]> = {}) => ({ role: 'voice' as const, source: { kind: 'creation' as const, id: creationId(30) }, name: 'Line', seconds: 2, ...over });
const soundsOf = (doc: VideoEditDoc) => planVideoEdit(doc).sounds;
/** All that is heard of the clips themselves at a moment. */
const ownSound = (doc: VideoEditDoc, time: number): number => {
  const plan = planVideoEdit(doc);
  return plan.shots.reduce((sum, placed) => sum + shotVolumeAt(plan, placed, time), 0);
};
const moments = (from: number, to: number, step = 0.21) => Array.from({ length: Math.floor((to - from) / step) }, (_, index) => from + index * step);

describe('a sound that is put in', () => {
  it('ends with the film where next to nothing of it would be heard: it is paid for', () => {
    const film = editOf(5, 6);
    expect(soundsOf(made(addSound(film, 11, sound())))[0]).toMatchObject({ start: 9, end: 11 });
    expect(soundsOf(made(addSound(film, 10.7, sound())))[0]).toMatchObject({ start: 9, end: 11 });
    expect(soundsOf(made(addSound(film, 10, sound())))[0]).toMatchObject({ start: 10, end: 11 });
    // One that is longer than the film, and one so short that it fits in what is left.
    expect(soundsOf(made(addSound(editOf(1), 1, sound())))[0]).toMatchObject({ start: 0, end: 1 });
    expect(soundsOf(made(addSound(film, 10.8, sound({ seconds: 0.2 }))))[0]).toMatchObject({ start: 10.8, end: 11 });
  });

  it('and ends with the film still ends with it once its true length is known, or its last words would not be heard', () => {
    const film = editOf(5, 6);
    // A line of so many letters was thought to take 1.7 seconds, and takes 4.2.
    const line = made(addSound(film, 11, sound({ seconds: 1.7 })));
    const settled = (doc: VideoEditDoc, seconds: number) => soundsOf(settleSource(doc, doc.sounds[0].source.id, seconds))[0];
    expect(soundsOf(line)[0]).toMatchObject({ start: 9.3, end: 11 });
    expect(settled(line, 4.2)).toMatchObject({ start: 6.8, end: 11 });
    expect(settled(line, 30)).toMatchObject({ start: 0, end: 11 });
    expect(settled(line, 1.2)).toMatchObject({ start: 9.3, end: 10.5 });
    // One that was put where it begins stays there, however long it is.
    const begun = made(addSound(film, 7, sound({ seconds: 1.7 })));
    expect(settled(begun, 2.5)).toMatchObject({ start: 7, end: 9.5 });
    expect(settled(begun, 6)).toMatchObject({ start: 7, end: 11 });
  });

  it('needs a film to be heard in, and says so', () => {
    expect(addSound(createVideoEditDoc(), 0, sound())).toEqual({ ok: false, why: 'no_shots' });
  });

  it('is there to be seen when it is a copy of one that runs to the end, or is moved there', () => {
    const film = made(addSound(editOf(5, 6), 0, sound({ role: 'music', seconds: 60 })));
    const [{ id }] = film.sounds;
    expect(soundsOf(made(duplicateItem(film, id)))).toHaveLength(2);
    const [moved] = soundsOf(made(setSound(film, id, { at: 99 })));
    expect(moved.end - moved.start).toBeCloseTo(0.5);
  });
});

describe('a sound that begins before its picture', () => {
  /** Shot 2 of three, of which the sound begins so many seconds before its picture, taken to its own strip. */
  const lifted = (ahead: number, before = 20) => {
    let doc = editOf(before, 40, 6);
    const [, { id }] = doc.shots;
    doc = made(trimShot(doc, id, { in: 20, out: 30 }));
    doc = made(reachSound(doc, id, { from: before - ahead }));
    return made(detachSound(doc, id, 'Shot 2'));
  };

  it('can be taken to its own strip however far ahead it is, and the edit still be saved', () => {
    const doc = lifted(12);
    expect(doc.sounds[0].at).toBe(-12);
    expect(validateVideoEditDoc(doc)).toEqual([]);
    expect(soundsOf(doc)[0]).toMatchObject({ start: 8, end: 30 });
  });

  it('stays with the lips when its shot comes first: what would lie before the film is not heard', () => {
    const doc = lifted(1.5);
    const first = made(removeShots(doc, [doc.shots[0].id]));
    const [heard] = soundsOf(first);
    expect(heard).toMatchObject({ start: 0, end: 10, unheard: 1.5 });
    // The picture shows 20 s of the clip, and so does the sound.
    expect(soundSourceTime(heard, 0)).toBe(20);
    const cut = made(splitSoundAt(first, first.sounds[0].id, 4));
    expect(soundsOf(cut).map((placed) => [placed.start, placed.end, soundSourceTime(placed, placed.start)])).toEqual([[0, 4, 20], [4, 10, 24]]);
  });

  it('is trimmed by as much as it moves, however far before its shot that is', () => {
    const doc = lifted(12);
    const pulled = made(trimItem(doc, doc.sounds[0].id, { start: 6 }));
    const [heard] = soundsOf(pulled);
    expect(heard.start).toBe(6);
    // What was heard at 15 s is still heard there.
    expect(soundSourceTime(heard, 15)).toBeCloseTo(soundSourceTime(soundsOf(doc)[0], 15));
    expect(validateVideoEditDoc(pulled)).toEqual([]);
  });
});

describe('a cut', () => {
  it('leaves what is heard of the clip as it was: what was trimmed off it stays off, and a fade goes on', () => {
    let doc = editOf(20);
    const [{ id }] = doc.shots;
    doc = made(setShot(doc, id, { fadeIn: 4, fadeOut: 5, volume: 0.8 }));
    for (const reach of [{ from: 2 }, { from: 2, to: 15 }]) {
      const film = made(reachSound(doc, id, reach));
      for (const at of [1, 3, 5, 9, 16, 18]) {
        const cut = made(splitShotAt(film, at));
        for (const time of moments(0, 20)) expect(ownSound(cut, time), `${JSON.stringify(reach)}, cut at ${at}, at ${time}`).toBeCloseTo(ownSound(film, time), 1);
        expect(validateVideoEditDoc(cut)).toEqual([]);
      }
    }
  });

  it('through the fade of a sound of its own leaves that as it was too', () => {
    const film = made(addSound(editOf(12), 1, sound({ seconds: 8 })));
    const [{ id }] = film.sounds;
    const faded = made(setSound(film, id, { fadeIn: 3, fadeOut: 3 }));
    const heard = (doc: VideoEditDoc, time: number) => {
      const plan = planVideoEdit(doc);
      return plan.sounds.reduce((sum, placed) => sum + soundVolumeAt(plan, placed, time), 0);
    };
    for (const at of [2, 5, 8]) {
      const cut = made(splitSoundAt(faded, id, at));
      for (const time of moments(1, 9)) expect(heard(cut, time), `cut at ${at}, at ${time}`).toBeCloseTo(heard(faded, time), 1);
    }
  });

  it('beside a transition that lies over it makes the film no longer, or is not made', () => {
    let doc = editOf(5, 6);
    doc = made(setJoin(doc, doc.shots[1].id, { kind: 'fade', seconds: 2 }));
    const before = videoEditSeconds(doc);
    for (const time of moments(0.1, before, 0.17)) {
      const change = splitShotAt(doc, time);
      if (change.ok) expect(videoEditSeconds(change.doc), `at ${time}`).toBeCloseTo(before, 2);
      else expect(['joined', 'too_short'], `at ${time}`).toContain(change.why);
    }
    expect(splitShotAt(doc, 2.5)).toEqual({ ok: false, why: 'joined' });
  });

  it.each([['black', 4.8], ['white', 4.8], ['flash', 5.2], ['impact', 5.2]] as const)('beside a %s, which takes nothing from the film, leaves that as long as it was, or is not made', (kind, inside) => {
    let doc = editOf(5, 6);
    doc = made(setJoin(doc, doc.shots[1].id, { kind, seconds: 1 }));
    const joined = (edit: VideoEditDoc) => planVideoEdit(edit).shots.reduce((sum, { join }) => sum + join, 0);
    for (const time of moments(0.1, 11, 0.17)) {
      const change = splitShotAt(doc, time);
      if (change.ok) expect(joined(change.doc), `at ${time}`).toBeCloseTo(joined(doc), 2);
      else expect(['joined', 'too_short'], `at ${time}`).toContain(change.why);
    }
    expect(splitShotAt(doc, inside)).toEqual({ ok: false, why: 'joined' });
  });

  it('at a clip’s own cuts is made in that clip, also where the next one lies over it', () => {
    let doc = editOf(5, 6);
    const [first, second] = doc.shots;
    doc = made(setJoin(doc, second.id, { kind: 'fade', seconds: 1 }));
    const cut = made(splitAtMoments(doc, first.id, [2, 3]));
    expect(cut.shots.map(({ in: from, out }) => [from, out])).toEqual([[0, 2], [2, 3], [3, 5], [0, 6]]);
    expect(cut.shots[3].id).toBe(second.id);
    expect(videoEditSeconds(cut)).toBeCloseTo(videoEditSeconds(doc), 2);
    // One so near the transition that it would be shorter is left out, and the film stays as long as it was.
    const near = made(splitAtMoments(doc, first.id, [2, 3.4]));
    expect(near.shots).toHaveLength(3);
    expect(videoEditSeconds(near)).toBeCloseTo(videoEditSeconds(doc), 2);
  });

  it('at a clip’s own cuts says why where none can be made, the transition before an end that is near', () => {
    const doc = editOf(5, 5);
    const [first, second] = doc.shots;
    const faded = made(setJoin(doc, second.id, { kind: 'fade', seconds: 1 }));
    expect(splitAtMoments(faded, first.id, [4.4])).toEqual({ ok: false, why: 'joined' });
    expect(splitAtMoments(faded, first.id, [0.01, 4.4, 4.99])).toEqual({ ok: false, why: 'joined' });
    expect(splitAtMoments(faded, first.id, [0.01])).toEqual({ ok: false, why: 'too_short' });
  });

  it('of a held picture leaves the clip’s sound where it was', () => {
    let doc = editOf(10);
    const [{ id }] = doc.shots;
    doc = made(reachSound(doc, id, { from: 3 }));
    const held = made(holdAt(doc, 2, 1));
    // Three seconds of quiet before, and still three of the clip's own.
    for (const time of [0.5, 1.5, 2.5, 3.5]) expect(ownSound(held, time), `at ${time}`).toBe(0);
    expect(ownSound(held, 4.5)).toBe(1);
  });
});

describe('a shot that is taken out', () => {
  it('leaves what reaches past it as long as it was seen, where a transition lay over the next', () => {
    let doc = editOf(5, 6);
    doc = made(setJoin(doc, doc.shots[1].id, { kind: 'fade', seconds: 1 }));
    doc = made(addText(doc, 3, 'Stays'));
    doc = made(setText(doc, doc.texts[0].id, { seconds: 3.5 }));
    // The next shot begins at 4 s, so 2.5 of its seconds have the words on them.
    const next = made(removeShots(doc, [doc.shots[0].id]));
    expect(next.texts[0]).toMatchObject({ shotId: doc.shots[1].id, at: 0, seconds: 2.5 });
  });

  it('leaves what lay on it going from where it was to where it was going', () => {
    let doc = made(addLayer(editOf(5, 6), 3, picture(9, 6)));
    const [{ id }] = doc.layers;
    doc = made(putPlace(doc, id, 3, { x: 0 }));
    doc = made(putPlace(doc, id, 9, { x: 1 }));
    const at = (now: VideoEditDoc, time: number) => layerPlaceAt(planVideoEdit(now).layers[0], time).x;
    const next = made(removeShots(doc, [doc.shots[0].id]));
    for (const time of [5, 8.99]) expect(at(next, time - 5), `at ${time}`).toBeCloseTo(at(doc, time), 2);
    expect(validateVideoEditDoc(next)).toEqual([]);
  });
});

describe('a copy', () => {
  it('of something that moves lies a little lower all the way, and not on what it is a copy of', () => {
    let doc = made(addLayer(editOf(8), 1, picture(9)));
    const [{ id }] = doc.layers;
    doc = made(putPlace(doc, id, 1, { y: 0.2 }));
    doc = made(putPlace(doc, id, 4, { y: 0.6 }));
    const { layers } = made(duplicateItem(doc, id));
    expect(layers[1].places?.map(({ y }) => y)).toEqual(layers[0].places?.map(({ y }) => expect.closeTo(y + 0.08)));
    expect(made(setLayer(doc, id, {})).layers[0].places).toEqual(layers[0].places);
  });
});

describe('words put into an edit', () => {
  /** So long that the character on the edge of any length would be cut in two. */
  const long = (most: number) => `${'a'.repeat(most - 1)}🎬 and more`;

  it('leave one that can be stored, wherever they come from', () => {
    const film = editOf(5);
    const [{ id }] = film.shots;
    const sound = { role: 'voice' as const, source: { kind: 'creation' as const, id: creationId(30) }, seconds: 2 };
    for (const change of [
      renameEdit(film, long(VIDEO_EDIT_LIMITS.nameLength)),
      addText(film, 1, long(VIDEO_EDIT_LIMITS.wordsLength)),
      addSound(film, 1, { ...sound, name: long(VIDEO_EDIT_LIMITS.fileNameLength) }),
      detachSound(film, id, long(VIDEO_EDIT_LIMITS.fileNameLength)),
      addCaptions(film, [{ start: 1, end: 2, words: long(VIDEO_EDIT_LIMITS.wordsLength) }]),
      addText(film, 1, 'Pasted\tfrom a\u000cPDF'),
      addSound(film, 1, { ...sound, name: 'Said\u0000 twice' }),
    ]) {
      const doc = made(change);
      expect(validateVideoEditDoc(doc)).toEqual([]);
      expect(JSON.stringify(doc)).not.toMatch(/\\u(d[89a-f]|0000)/iu);
    }
  });
});

describe('another take', () => {
  it('is used whole where the shot was, also one that was filmed on from another', () => {
    const film = editOf(5, 6);
    let doc = made(addFilmedShot(film, film.shots[0].id, creationId(50), 5, { start: 0.042 }));
    const { id } = doc.shots[1];
    doc = made(addTake(doc, id, creationId(51)));
    expect(made(chooseTake(doc, id, creationId(51), 10)).shots[1]).toMatchObject({ in: 0.042, out: 10, long: 10 });
    // One that was trimmed keeps its part.
    const trimmed = made(trimShot(doc, id, { out: 3 }));
    expect(made(chooseTake(trimmed, id, creationId(51), 10)).shots[1]).toMatchObject({ in: 0.042, out: 3, long: 10 });
  });
});

describe('a file longer than a film', () => {
  const room = VIDEO_EDIT_LIMITS.lengthS;

  it('comes in with as much of its beginning as fits, so a part of it can be used', () => {
    const doc = made(addShots(editOf(20), [clip(9, 3600)]));
    expect(doc.shots[1]).toMatchObject({ in: 0, out: room - 20, long: 3600 });
    expect(validateVideoEditDoc(doc)).toEqual([]);
    expect(made(trimShot(doc, doc.shots[1].id, { in: 100, out: 110 })).shots[1]).toMatchObject({ in: 100, out: 110 });
    const film = editOf(20, 5);
    expect(made(replaceShot(film, film.shots[0].id, clip(9, 3600))).shots[0]).toMatchObject({ out: room - 5, long: 3600 });
  });

  it('is not turned round, nor given another pitch where a copy of all of it would be held', () => {
    const doc = made(addSound(made(addShots(createVideoEditDoc(), [clip(9, 3600)])), 0, sound({ role: 'music', seconds: 3600 })));
    expect(turnShot(doc, doc.shots[0].id)).toEqual({ ok: false, why: 'long_file' });
    expect(turnSound(doc, doc.sounds[0].id)).toEqual({ ok: false, why: 'long_file' });
    // One that was turned round before turns back.
    const turned: VideoEditDoc = { ...doc, sounds: doc.sounds.map((item) => ({ ...item, source: { kind: 'creation', id: creationId(30), back: true } })) };
    expect(made(turnSound(turned, doc.sounds[0].id)).sounds[0].source).toEqual({ kind: 'creation', id: creationId(30) });
  });
});
