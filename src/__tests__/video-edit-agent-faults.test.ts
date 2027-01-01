import { describe, expect, it } from 'vitest';

import { applyEditAgentOps, readEditAgentOps, type EditAgentMedia } from '@/lib/video-edit-agent-ops';
import { EDIT_VIEW_CHARACTERS, fittingEditView, outlineVideoEdit, viewVideoEdit } from '@/lib/video-edit-agent-view';
import { createVideoEditDoc, validateVideoEditDoc, videoEditSeconds, type VideoEditDoc } from '@/lib/video-edit-doc';
import { addCaptions, putPlace, setBeats } from '@/lib/video-edit-moments';
import { addLayer, addShots, addSound, addText, setFinish, setJoin, setShot, setSound, setText, trimShot, turnShot } from '@/lib/video-edit-ops';
import { planVideoEdit } from '@/lib/video-edit-time';

import { clip, creationId, editOf, made, picture } from './video-edit-test-support';

// What a review found an agent's operations to do that it had not asked for, or to refuse with a reason
// that was not so. Each of these was once wrong.

const clipOf = (seconds: number, shape: Partial<EditAgentMedia> = {}): EditAgentMedia => ({ kind: 'clip', name: 'A clip', seconds, ...shape });
const library = new Map<string, EditAgentMedia>([
  [creationId(1), clipOf(5)], [creationId(11), clipOf(8, { width: 720, height: 1280 })], [creationId(12), clipOf(15.1)], [creationId(13), clipOf(700)],
  [creationId(21), { kind: 'picture', name: 'A picture', seconds: 0 }], [creationId(31), { kind: 'sound', name: 'A song', seconds: 120 }],
]);
const apply = (doc: VideoEditDoc, ...given: unknown[]) => {
  const read = readEditAgentOps(given);
  if (!read.ok) throw new Error(JSON.stringify(read.errors));
  return applyEditAgentOps(doc, read.ops, library);
};
const done = (doc: VideoEditDoc, ...given: unknown[]) => {
  const result = apply(doc, ...given);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  expect(validateVideoEditDoc(result.doc)).toEqual([]);
  return result;
};
const refused = (doc: VideoEditDoc, ...given: unknown[]): string => {
  const result = apply(doc, ...given);
  return result.ok ? `not refused: ${result.applied.join(' ')}` : result.errors[0].message;
};
const plan = (doc: VideoEditDoc) => planVideoEdit(doc);
/** One clip of ten seconds, of which what is given is used. */
const ten = (from = 0, out = 10) => {
  const doc = editOf(10);
  return made(trimShot(doc, doc.shots[0].id, { in: from, out }));
};

describe('what an agent gives', () => {
  it('may write a colour in capitals', () => {
    const { doc } = done(editOf(5), { op: 'add_words', words: 'GO', at: 1, ink: '#FFD700', back_ink: '#AA0000' });
    expect(doc.texts[0]).toMatchObject({ ink: '#ffd700', backInk: '#aa0000' });
  });

  it('is told of a clip that is longer than the film has room for, and by how much', () => {
    const message = refused(createVideoEditDoc(), { op: 'add_clips', clips: [{ generation_id: creationId(13), out: 650 }] });
    expect(message).toMatch(/650 s.*599 s/u);
    const long = made(addShots(createVideoEditDoc(), [clip(1, 300), clip(2, 290)]));
    expect(refused(long, { op: 'add_clips', clips: [{ generation_id: creationId(12) }] })).toMatch(/15\.1 s.*9 s/u);
    expect(done(long, { op: 'add_clips', clips: [{ generation_id: creationId(12), out: 8.5 }] }).doc.shots).toHaveLength(3);
  });

  it('may ask for the shortest part there is, wherever it begins', () => {
    for (const from of [0, 0.07, 1.1, 2.3, 4.57]) {
      const out = Math.round((from + 0.03) * 1000) / 1000;
      expect(done(createVideoEditDoc(), { op: 'add_clips', clips: [{ generation_id: creationId(1), in: from, out }] }).doc.shots, String(from)).toMatchObject([{ in: from, out }]);
    }
  });
});

describe('what would fall past the film’s end', () => {
  it('is refused for words, as it is for sounds and captions', () => {
    const doc = editOf(5);
    expect(refused(doc, { op: 'add_words', words: 'GO', at: 50 })).toMatch(/past the film's end, 5 s/u);
    const worded = made(addText(doc, 1, 'GO'));
    expect(refused(worded, { op: 'set_words', text_id: worded.texts[0].id, at: 5 })).toMatch(/past the film's end/u);
    for (const op of ['add_words', 'add_sound']) expect(refused(doc, { op, at: 4.99, ...(op === 'add_words' ? { words: 'GO' } : { generation_id: creationId(31), in: 3 }) }), op).toMatch(/past the film's end/u);
  });

  it('stays named where it is there already, so that it can be taken out', () => {
    let doc = editOf(5, 6);
    doc = made(addText(doc, 10, 'LATE'));
    doc = made(addLayer(doc, 10, picture(4)));
    doc = made(trimShot(doc, doc.shots[1].id, { out: 2 }));
    const view = viewVideoEdit(doc);
    expect(view.words).toMatchObject([{ text_id: doc.texts[0].id, starts_at: null, ends_at: null }]);
    expect(view.over_the_film).toMatchObject([{ item_id: doc.layers[0].id, starts_at: null }]);
    expect(outlineVideoEdit(view)).toMatch(/words t\w+, past the film's end, so not in it/u);
    expect(done(doc, { op: 'remove_items', item_ids: [doc.texts[0].id, doc.layers[0].id, doc.texts[0].id] })).toMatchObject({ applied: ['took out 2 items'], doc: { texts: [], layers: [] } });
  });
});

describe('another creation in a shot’s place', () => {
  it('leaves what hangs from the shot at its moments, whichever part of the clip is taken', () => {
    let doc = editOf(10);
    doc = made(addCaptions(doc, [{ start: 2, end: 3, words: 'One' }, { start: 4, end: 5, words: 'Two' }]));
    const { doc: next, applied } = done(doc, { op: 'replace_shot', shot_id: doc.shots[0].id, generation_id: creationId(12), in: 5, out: 15 });
    expect(next.shots[0]).toMatchObject({ in: 5, out: 15, long: 15.1 });
    expect(plan(next).texts.map(({ start }) => start)).toEqual([2, 4]);
    expect(applied[0]).toMatch(/shot 1.*5 s to 15 s/u);
  });

  it('takes a part that fits in a film near its limit, and says what a picture does', () => {
    const long = made(addShots(createVideoEditDoc(), [clip(1, 300), clip(2, 295)]));
    expect(done(long, { op: 'replace_shot', shot_id: long.shots[1].id, generation_id: creationId(13), in: 400, out: 690 }).doc.shots[1]).toMatchObject({ in: 400, out: 690, long: 700 });
    expect(refused(long, { op: 'replace_shot', shot_id: long.shots[1].id, generation_id: creationId(21), in: 1 })).toMatch(/is a picture.*trim_shot/u);
  });
});

describe('a picture held with the sound going on', () => {
  it('leaves the film as long as it was, or is refused with what is possible', () => {
    const doc = ten();
    const hold = (given: Record<string, unknown>, of: VideoEditDoc = doc) => ({ op: 'hold_shot', shot_id: of.shots[0].id, sound_goes_on: true, seconds: 1, ...given });
    expect(videoEditSeconds(done(doc, hold({ at: 4 })).doc)).toBeCloseTo(10, 3);
    expect(videoEditSeconds(done(doc, hold({ at: 8, seconds: 2 })).doc)).toBeCloseTo(10, 3);
    expect(refused(doc, hold({ at: 8, seconds: 4 }))).toMatch(/2 s of the shot/u);
    expect(refused(doc, hold({ at: 0 }))).toMatch(/after the shot begins/u);
    const ramped = made(setShot(doc, doc.shots[0].id, { ramp: 'dip' }));
    expect(refused(ramped, hold({ at: 4 }, ramped))).toMatch(/speed changes on the way/u);
  });

  it('is not refused for a length the film would never have', () => {
    const long = made(addShots(createVideoEditDoc(), [clip(1, 300), clip(2, 298.5)]));
    expect(videoEditSeconds(done(long, { op: 'hold_shot', shot_id: long.shots[0].id, at: 100, seconds: 2, sound_goes_on: true }).doc)).toBeCloseTo(598.5, 2);
    expect(refused(long, { op: 'hold_shot', shot_id: long.shots[0].id, at: 100, seconds: 2 })).toMatch(/longer than 599/u);
  });
});

describe('a picture held beside a transition, with the sound going on', () => {
  const faded = () => {
    let doc = made(addShots(createVideoEditDoc(), [clip(1, 5), clip(2, 10), clip(3, 7)]));
    for (const shot of doc.shots.slice(1)) doc = made(setJoin(doc, shot.id, { kind: 'fade', seconds: 1 }));
    return doc;
  };
  const hold = (doc: VideoEditDoc, at: number, seconds: number, shot = 1) => ({ op: 'hold_shot', shot_id: doc.shots[shot].id, at, seconds, sound_goes_on: true });

  it('never makes the film longer: it says how long it may be held instead', () => {
    const doc = faded();
    expect(videoEditSeconds(doc)).toBeCloseTo(20, 3);
    for (const [at, seconds] of [[6.5, 2], [5, 4]]) {
      const message = refused(doc, hold(doc, at, seconds));
      const most = Number(/Hold it ([\d.]+) s at most/u.exec(message)?.[1]);
      expect(most, message).toBeLessThan(seconds);
      expect(videoEditSeconds(done(doc, hold(doc, at, most)).doc)).toBeCloseTo(20, 2);
      expect(refused(doc, hold(doc, at, Math.round((most + 0.03) * 100) / 100))).toMatch(/at most/u);
    }
    // Cut short by where it is held, and not by how long.
    for (const at of [1.2, 8]) expect(refused(doc, hold(doc, at, 0.5)), String(at)).toMatch(/Hold it at another moment/u);
    // Without the sound going on the film is meant to get longer.
    expect(done(doc, { ...hold(doc, 6.5, 2), sound_goes_on: false }).doc.shots).toHaveLength(5);
  });

  it('is not refused in a slow shot for what rounding adds, where no transition is', () => {
    let doc = editOf(5);
    doc = made(setShot(doc, doc.shots[0].id, { speed: 0.2 }));
    for (const seconds of [1, 1.002, 1.337]) expect(videoEditSeconds(done(doc, hold(doc, 2, seconds, 0)).doc), String(seconds)).toBeCloseTo(25, 1);
  });

  it('is accepted only where the film stays as long, and refused for what is so, at any moment and speed', () => {
    let seed = 7;
    const chance = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
    let accepted = 0;
    for (let turn = 0; turn < 400; turn += 1) {
      let doc = faded();
      const shot = Math.floor(chance() * 3);
      const long = [5, 10, 7][shot];
      if (chance() < 0.5) doc = made(setShot(doc, doc.shots[shot].id, { speed: [0.5, 1.5, 2][Math.floor(chance() * 3)] }));
      const op = hold(doc, Math.round((turn % 4 === 0 ? chance() * 0.1 : chance() * long) * 1000) / 1000, Math.round((0.03 + chance() * 3) * 100) / 100, shot);
      const result = apply(doc, op);
      if (!result.ok) {
        expect(result.errors[0].message, JSON.stringify(op)).not.toMatch(/It is not there/u);
        continue;
      }
      accepted += 1;
      const longer = videoEditSeconds(result.doc) - videoEditSeconds(doc);
      expect(longer, JSON.stringify(op)).toBeLessThan(0.005);
      // What is left of the clip may be less than a shot can be, and goes.
      expect(longer, JSON.stringify(op)).toBeGreaterThan(-0.035);
    }
    expect(accepted).toBeGreaterThan(50);
  });
});

describe('a clip’s own sound', () => {
  it('begins and ends where it was asked to, whatever it did before', () => {
    let doc = editOf(5, 10, 5);
    const id = doc.shots[1].id;
    doc = made(trimShot(doc, id, { in: 3, out: 7 }));
    const short = done(doc, { op: 'reach_sound', shot_id: id, before: 0, after: -3.9 }).doc;
    const wide = done(short, { op: 'reach_sound', shot_id: id, before: -2, after: 1 }).doc;
    expect(plan(wide).shots[1]).toMatchObject({ start: 5, end: 9, from: 7, to: 10 });
  });

  it('goes no further than the film does, and keeps nothing for a shot that comes later', () => {
    const doc = ten(0, 3);
    const id = doc.shots[0].id;
    expect(done(doc, { op: 'reach_sound', shot_id: id, after: 'all' }).doc.shots[0].tail).toBeUndefined();
    expect(refused(doc, { op: 'reach_sound', shot_id: id, after: 2 })).toMatch(/film ends/u);
  });
});

describe('a clip that is played backwards', () => {
  const turned = (from = 0, out = 10) => {
    const doc = ten(from, out);
    return made(turnShot(doc, doc.shots[0].id));
  };
  it('is spoken of by its seconds as filmed', () => {
    const doc = turned(2, 9);
    expect(viewVideoEdit(doc).shots[0]).toMatchObject({ in: 2, out: 9, plays_backwards: true });
    expect(outlineVideoEdit(viewVideoEdit(doc))).toContain('played backwards');
  });

  it('is trimmed, split and held at the seconds asked for', () => {
    const doc = turned();
    const [id] = doc.shots.map((shot) => shot.id);
    const trimmed = done(doc, { op: 'trim_shot', shot_id: id, in: 0, out: 3 });
    expect(viewVideoEdit(trimmed.doc).shots[0]).toMatchObject({ in: 0, out: 3 });
    expect(trimmed.applied[0]).toMatch(/0 s to 3 s/u);
    expect(refused(trimmed.doc, { op: 'split_shot', shot_id: id, at: 8 })).toMatch(/0 s to 3 s/u);
    // It plays from its end, so the part that comes first is the later one.
    expect(viewVideoEdit(done(doc, { op: 'split_shot', shot_id: id, at: 4 }).doc).shots).toMatchObject([{ in: 4, out: 10 }, { in: 0, out: 4 }]);
    expect(plan(done(doc, { op: 'hold_shot', shot_id: id, at: 7, seconds: 1 }).doc).shots[1].start).toBeCloseTo(3, 2);
  });
});

describe('what would change nothing on screen', () => {
  it('is refused where something moves between places along it', () => {
    const doc = editOf(5);
    const moving = made(putPlace(doc, doc.shots[0].id, 2, { zoom: 2 }));
    for (const field of ['zoom', 'x', 'y']) expect(refused(moving, { op: 'set_shot', shot_id: moving.shots[0].id, [field]: 1 }), field).toMatch(/places/u);
    expect(done(moving, { op: 'set_shot', shot_id: moving.shots[0].id, light: 10 }).applied).toEqual(['set shot 1']);
    const worded = made(addText(doc, 1, 'GO'));
    const text = worded.texts[0].id;
    const walking = made(putPlace(worded, text, 2, { x: 0.1 }));
    expect(refused(walking, { op: 'set_words', text_id: text, x: 0.9 })).toMatch(/places/u);
    expect(viewVideoEdit(walking).words[0]).toMatchObject({ also_set: ['places along it'] });
  });

  it('is refused of a picture’s sound', () => {
    const doc = made(addShots(createVideoEditDoc(), [picture(1)]));
    for (const field of [{ volume: 0.5 }, { muted: true }, { fade_in: 1 }]) expect(refused(doc, { op: 'set_shot', shot_id: doc.shots[0].id, ...field })).toMatch(/no sound/u);
  });
});

describe('the shape of a film', () => {
  it('is said with its first clip, and stays as it was asked for', () => {
    const adds = (n: number) => ({ op: 'add_clips', clips: [{ generation_id: creationId(n) }] });
    expect(done(createVideoEditDoc(), adds(11))).toMatchObject({ doc: { aspect: '9:16' }, applied: [expect.stringMatching(/the film is 9:16, as the first of them is/u)] });
    expect(done(createVideoEditDoc(), adds(12)).applied[0]).toMatch(/the film is 16:9.*not known.*set_film/u);
    expect(done(createVideoEditDoc(), { op: 'set_film', aspect: '16:9' }, adds(11)).doc.aspect).toBe('16:9');
    expect(done(done(createVideoEditDoc(), { op: 'set_film', aspect: '1:1' }).doc, adds(11)).doc.aspect).toBe('1:1');
  });
});

describe('what an operation says it did', () => {
  it('counts each shot once, and says where less was done than asked', () => {
    const doc = editOf(5, 6, 0.4);
    const [a, b] = doc.shots.map((shot) => shot.id);
    expect(done(doc, { op: 'remove_shots', shot_ids: [a, a] }).applied).toEqual(['took out 1 shot']);
    expect(done(doc, { op: 'set_transition', shot_id: 'all', kind: 'fade', seconds: 1 }).applied[0]).toMatch(/2 shots come in by fade.*1 of them.*0\.2 s/u);
    expect(refused(editOf(5), { op: 'set_transition', shot_id: 'all', kind: 'fade' })).toMatch(/only one shot/u);
    const joined = made(setJoin(doc, b, { kind: 'fade', seconds: 1 }));
    expect(done(joined, { op: 'trim_shot', shot_id: b, out: 1 }).applied[0]).toMatch(/transition into shot 2 is now 0\.5 s/u);
    expect(done(doc, { op: 'add_captions', captions: [{ from: 0, to: 1, words: 'Hey' }, { from: 1, to: 2, words: '   ' }, { from: 11, to: 90, words: 'Bye' }] }).applied[0]).toMatch(/added 2 captions.*1 had no words.*1 .*ends with the film/u);
  });

  it('refuses a speed that would be pulled back, and moves no sound that is only cut', () => {
    const doc = editOf(20);
    const short = made(addSound(doc, 2, { role: 'effect', name: 'Tap', source: clip(1).source, seconds: 0.06 }));
    expect(refused(short, { op: 'set_sound', sound_id: short.sounds[0].id, speed: 4 })).toMatch(/speed 4/u);
    // One that began before the film does: what is heard of it goes on beginning where it did.
    const led = made(addSound(doc, 0, { role: 'effect', name: 'Wind', source: clip(1).source, seconds: 10 }));
    const early = { ...led, sounds: [{ ...led.sounds[0], shotId: led.shots[0].id, at: -1 }] };
    const { sounds } = plan(done(early, { op: 'set_sound', sound_id: early.sounds[0].id, in: 2 }).doc);
    expect(sounds).toMatchObject([{ start: 0, item: { in: 2 } }]);
    expect(sounds[0].unheard).toBeUndefined();
  });
});

describe('an edit as an agent reads it', () => {
  it('names what was set on sounds, words and the whole film', () => {
    let doc = editOf(20);
    doc = made(addSound(doc, 0, { role: 'music', name: 'Song', source: clip(1).source, seconds: 10 }));
    doc = made(setBeats(doc, doc.sounds[0].id, [1, 2, 3]));
    doc = made(setSound(doc, doc.sounds[0].id, { pitch: 2 }));
    doc = made(addText(doc, 1, 'GO'));
    doc = made(setText(doc, doc.texts[0].id, { ink: '#ff0000', face: 'hand' }));
    doc = made(setFinish(doc, { grain: 20, bars: true }));
    const view = viewVideoEdit(doc);
    expect(view.sounds[0]).toMatchObject({ beats: 3, also_set: expect.arrayContaining(['pitch']) });
    expect(view.words[0]).toMatchObject({ ink: '#ff0000' });
    expect(view.words[0]).not.toHaveProperty('back');
    expect(view.look).toEqual({ grain: 20, bars: true });
  });

  it('says of a clip that is not there that it is not', () => {
    const view = viewVideoEdit(editOf(5, 6), new Map([[creationId(2), 'filming' as const]]));
    expect(view.shots[0]).not.toHaveProperty('state');
    expect(view.shots[1]).toMatchObject({ state: 'filming' });
    expect(outlineVideoEdit(view)).toMatch(/2\. .*still being made/u);
  });

  it('comes in parts that fit, each saying where the next begins', () => {
    let doc = made(addShots(createVideoEditDoc(), Array.from({ length: 200 }, (_, index) => clip(index + 1, 2.8))));
    doc = made(addCaptions(doc, Array.from({ length: 290 }, (_, index) => ({ start: index * 1.9, end: index * 1.9 + 1.2, words: `Line ${index} ${'and so it goes on '.repeat(6)}` }))));
    const whole = viewVideoEdit(doc);
    expect(JSON.stringify(whole).length).toBeGreaterThan(EDIT_VIEW_CHARACTERS);
    const seen = { shots: new Set<unknown>(), words: new Set<unknown>() };
    let from: number | undefined = 0;
    for (let turn = 0; from !== undefined && turn < 20; turn += 1) {
      const view: ReturnType<typeof viewVideoEdit> = fittingEditView(whole, from);
      expect(JSON.stringify(view).length).toBeLessThanOrEqual(EDIT_VIEW_CHARACTERS);
      expect(view).toMatchObject({ length_seconds: 560, shot_count: 200 });
      view.shots.forEach((shot) => seen.shots.add(shot.shot_id));
      view.words.forEach((text) => seen.words.add(text.text_id));
      from = view.shown?.more_from;
    }
    expect([seen.shots.size, seen.words.size]).toEqual([200, 290]);
    expect(fittingEditView(whole, 100, 110).shots.map(({ number }) => number)).toEqual([36, 37, 38, 39, 40]);
    expect(fittingEditView(viewVideoEdit(editOf(5)))).not.toHaveProperty('shown');
  });

  it('says how many lie past the film’s end and are not listed, and that nothing is on after it', () => {
    let doc = made(addShots(createVideoEditDoc(), Array.from({ length: 200 }, (_, index) => clip(index + 1, 2.8))));
    doc = made(addCaptions(doc, Array.from({ length: 280 }, (_, index) => ({ start: index * 2, end: index * 2 + 1.5, words: 'and so it goes on '.repeat(6) }))));
    doc = { ...doc, shots: doc.shots.slice(0, 72) };
    const whole = viewVideoEdit(doc);
    const late = whole.words.filter((text) => text.starts_at === null).length;
    expect(late).toBeGreaterThan(150);
    const part = fittingEditView(whole);
    expect(part.words.filter((text) => text.starts_at === null)).toHaveLength(50);
    expect(part.shown).toMatchObject({ past_the_end_not_listed: late - 50 });
    expect(outlineVideoEdit(part)).toContain(`${late - 50} more sounds, words or layers lie past the film's end`);
    expect(fittingEditView(whole, 10, 20).shown).toMatchObject({ past_the_end_not_listed: late });
    const after = fittingEditView(viewVideoEdit(editOf(5)), 500);
    expect(after).toMatchObject({ shown: { from: 5, to: 5 }, shots: [] });
    expect(outlineVideoEdit(after)).toContain('The film ends at 5 s, so nothing is on from there.');
  });
});
