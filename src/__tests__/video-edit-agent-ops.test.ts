import { describe, expect, it } from 'vitest';

import {
  EDIT_AGENT_OPS_PER_BATCH, EDIT_AGENT_OPS_WORDS, EDIT_AGENT_OP_FIELDS, EDIT_AGENT_OP_NAMES, applyEditAgentOps, creationsOfEditOps, readEditAgentOps, type EditAgentMedia,
} from '@/lib/video-edit-agent-ops';
import { outlineVideoEdit, viewVideoEdit } from '@/lib/video-edit-agent-view';
import { createVideoEditDoc, validateVideoEditDoc, type VideoEditDoc } from '@/lib/video-edit-doc';
import { addLayer, reachSound, setShot, trimShot } from '@/lib/video-edit-ops';
import { planVideoEdit } from '@/lib/video-edit-time';

import { creationId, editOf, made, picture } from './video-edit-test-support';

// An agent sees no picture move under its hand. So what it asks for is done to the thousandth, or
// refused with what is possible, and the answer shows the whole film as it then stands.

const clipOf = (seconds: number, shape: Partial<EditAgentMedia> = {}): EditAgentMedia => ({ kind: 'clip', name: 'A clip', seconds, ...shape });
const library = new Map<string, EditAgentMedia>([
  [creationId(1), clipOf(5)], [creationId(2), clipOf(6)], [creationId(3), clipOf(7)],
  [creationId(11), clipOf(8.04, { width: 720, height: 1280 })],
  [creationId(12), clipOf(15.1, { width: 1280, height: 720 })],
  [creationId(13), clipOf(700)],
  [creationId(21), { kind: 'picture', name: 'A picture', seconds: 0 }],
  [creationId(31), { kind: 'sound', name: 'A song', seconds: 120 }],
  [creationId(32), { kind: 'sound', name: 'A line', seconds: 2 }],
]);

const apply = (doc: VideoEditDoc, ...given: unknown[]) => {
  const read = readEditAgentOps(given);
  if (!read.ok) throw new Error(JSON.stringify(read.errors));
  return applyEditAgentOps(doc, read.ops, library);
};
/** What a batch makes of an edit; a refusal fails the test. */
const done = (doc: VideoEditDoc, ...given: unknown[]) => {
  const result = apply(doc, ...given);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  expect(validateVideoEditDoc(result.doc)).toEqual([]);
  return result;
};
const refusal = (doc: VideoEditDoc, ...given: unknown[]) => {
  const result = apply(doc, ...given);
  return result.ok ? null : result.errors[0];
};
const film = () => editOf(5, 6, 7);
const [one, two, three] = [0, 1, 2].map((index) => (doc: VideoEditDoc) => doc.shots[index].id);

describe('what an agent sends', () => {
  it('is told in words that name every operation and every field of it', () => {
    for (const name of EDIT_AGENT_OP_NAMES) {
      expect(EDIT_AGENT_OPS_WORDS).toContain(`${name} {`);
      const [, from] = EDIT_AGENT_OPS_WORDS.split(`${name} {`);
      let open = 1;
      const said = [...from].filter((letter) => {
        if (open > 0) open += letter === '{' ? 1 : letter === '}' ? -1 : 0;
        return open > 0;
      }).join('');
      for (const field of EDIT_AGENT_OP_FIELDS[name]) {
        if (name === 'set_words' && !['text_id', 'words', 'at', 'seconds'].includes(field)) continue;
        expect(said, `${name}.${field}`).toMatch(new RegExp(`\\b${field}\\b`, 'u'));
      }
    }
  });

  it('is read strictly, with all that is wrong said at once', () => {
    const read = readEditAgentOps([
      { op: 'trim_shot', shot_id: 's1', start: 2 }, { op: 'blow_up' }, { op: 'set_shot', shot_id: 's1', volume: 9 }, { op: 'add_clips', clips: [{ generation_id: 'mine' }] }, null,
    ]);
    if (read.ok) throw new Error('read');
    expect(read.errors.map(({ index, op }) => [index, op])).toEqual([[0, 'trim_shot'], [1, 'blow_up'], [2, 'set_shot'], [3, 'add_clips'], [4, '']]);
    expect(read.errors[0].message).toMatch(/start/u);
    expect(read.errors[1].message).toMatch(/They are: add_clips, remove_shots/u);
    expect(read.errors[2].message).toMatch(/^volume: /u);
    expect(read.errors[3].message).toMatch(/clips\.0\.generation_id/u);
    expect(readEditAgentOps(Array.from({ length: EDIT_AGENT_OPS_PER_BATCH + 1 }, () => ({ op: 'set_film' }))).ok).toBe(false);
  });

  it('names each creation it needs once', () => {
    const read = readEditAgentOps([
      { op: 'add_clips', clips: [{ generation_id: creationId(1) }, { generation_id: creationId(2) }] }, { op: 'replace_shot', shot_id: 's1', generation_id: creationId(1) },
      { op: 'add_sound', generation_id: creationId(31), at: 0 }, { op: 'add_sound', stock: 'boom', at: 0 },
    ]);
    expect(read.ok && creationsOfEditOps(read.ops)).toEqual([creationId(1), creationId(2), creationId(31)]);
  });

  it('is done whole or not at all, and leaves the edit it was given alone', () => {
    const doc = film();
    const copy = structuredClone(doc);
    const result = apply(doc, { op: 'trim_shot', shot_id: one(doc), out: 2 }, { op: 'trim_shot', shot_id: 'nobody', out: 2 });
    expect(result).toMatchObject({ ok: false, errors: [{ index: 1, op: 'trim_shot', message: expect.stringMatching(/"nobody" is no shot/u) }] });
    expect(doc).toEqual(copy);
  });
});

describe('a film put together in one call', () => {
  it('has the clips in order, cut to the thousandth, with music, words and joins, each spoken of by the agent’s own names', () => {
    const { doc, refs, applied } = done(
      createVideoEditDoc('New'),
      { op: 'add_clips', clips: [{ generation_id: creationId(11), ref: 'chase', in: 1.234, out: 4.567 }, { generation_id: creationId(21), ref: 'title', stay: 2 }, { generation_id: creationId(12), ref: 'fall', out: 3 }] },
      { op: 'set_transition', shot_id: 'fall', kind: 'fade', seconds: 0.5 },
      { op: 'add_sound', generation_id: creationId(31), at: 0, ref: 'song', in: 30, volume: 0.4 },
      { op: 'add_words', words: 'The end', at: 4, seconds: 1, ref: 'last' },
      { op: 'reach_sound', shot_id: 'chase', after: 1 },
    );
    expect(doc.shots.map(({ media, in: from, out, long }) => [media, from, out, long])).toEqual([['clip', 1.234, 4.567, 8.04], ['picture', 0, 2, 0], ['clip', 0, 3, 15.1]]);
    expect(refs).toEqual({ chase: doc.shots[0].id, title: doc.shots[1].id, fall: doc.shots[2].id, song: doc.sounds[0].id, last: doc.texts[0].id });
    // The first clip gives an empty film its shape, as it does in the editor.
    expect(doc.aspect).toBe('9:16');
    const plan = planVideoEdit(doc);
    expect(plan.length).toBeCloseTo(3.333 + 2 + 3 - 0.5, 3);
    // The music begins where it was asked to and stops with the film.
    expect(doc.sounds[0]).toMatchObject({ role: 'music', in: 30, volume: 0.4 });
    expect(plan.sounds[0]).toMatchObject({ start: 0, end: plan.length });
    expect(doc.sounds[0].out).toBeCloseTo(30 + plan.length, 2);
    expect(plan.shots[0].to).toBeCloseTo(4.333, 3);
    expect(applied).toHaveLength(5);
  });

  it('puts clips after a shot, at the start or at the end', () => {
    const doc = film();
    const ids = (after?: string) => done(doc, { op: 'add_clips', ...(after ? { after } : {}), clips: [{ generation_id: creationId(11) }, { generation_id: creationId(12) }] }).doc.shots.map(({ source }) => Number(source.id.slice(-2)));
    expect(ids()).toEqual([1, 2, 3, 11, 12]);
    expect(ids('start')).toEqual([11, 12, 1, 2, 3]);
    expect(ids(one(doc))).toEqual([1, 11, 12, 2, 3]);
    // A film that has a shape keeps it.
    expect(done(doc, { op: 'add_clips', clips: [{ generation_id: creationId(11) }] }).doc.aspect).toBe(doc.aspect);
    expect(refusal(doc, { op: 'add_clips', after: 'middle', clips: [{ generation_id: creationId(11) }] })?.message).toMatch(/start or end/u);
  });

  it('counts a long clip by the part of it that is used', () => {
    const full = editOf(590);
    expect(done(full, { op: 'add_clips', clips: [{ generation_id: creationId(13), in: 640, out: 645 }] }).doc.shots[1]).toMatchObject({ in: 640, out: 645, long: 700 });
    expect(refusal(full, { op: 'add_clips', clips: [{ generation_id: creationId(12) }] })?.message).toMatch(/longer than 599 seconds/u);
  });

  it('takes a picture by how long it stays and a clip by its part, and never one for the other', () => {
    const empty = createVideoEditDoc('New');
    expect(refusal(empty, { op: 'add_clips', clips: [{ generation_id: creationId(21), out: 2 }] })?.message).toMatch(/is a picture/u);
    expect(refusal(empty, { op: 'add_clips', clips: [{ generation_id: creationId(11), stay: 2 }] })?.message).toMatch(/is a clip/u);
    expect(refusal(empty, { op: 'add_clips', clips: [{ generation_id: creationId(32) }] })?.message).toMatch(/is a sound/u);
    expect(refusal(empty, { op: 'add_sound', generation_id: creationId(21), at: 0 })?.message).toMatch(/is a picture/u);
    expect(refusal(empty, { op: 'add_sound', generation_id: creationId(32), at: 0 })?.message).toMatch(/Add clips first/u);
    expect(done(empty, { op: 'add_clips', clips: [{ generation_id: creationId(21) }] }).doc.shots[0]).toMatchObject({ media: 'picture', out: 4 });
  });

  it('refuses a name that is taken', () => {
    const doc = film();
    const twice = { op: 'add_clips', clips: [{ generation_id: creationId(11), ref: 'a' }, { generation_id: creationId(12), ref: 'a' }] };
    expect(refusal(doc, twice)?.message).toMatch(/ref "a" is taken/u);
    expect(refusal(doc, { op: 'copy_shot', shot_id: one(doc), ref: 'end' })?.message).toMatch(/taken/u);
    expect(refusal(doc, { op: 'copy_shot', shot_id: one(doc), ref: two(doc) })?.message).toMatch(/taken/u);
  });
});

describe('a trim', () => {
  it('is what was asked for, to the thousandth', () => {
    const doc = film();
    expect(done(doc, { op: 'trim_shot', shot_id: two(doc), in: 0.417, out: 3.958 }).doc.shots[1]).toMatchObject({ in: 0.417, out: 3.958 });
    // Another part of the clip altogether, past where it was cut before.
    const cut = made(trimShot(doc, two(doc), { in: 0, out: 1 }));
    expect(done(cut, { op: 'trim_shot', shot_id: two(doc), in: 4, out: 5.5 }).doc.shots[1]).toMatchObject({ in: 4, out: 5.5 });
  });

  it('is refused past the clip’s end with how long it is, and not pulled back in silence', () => {
    const doc = film();
    expect(refusal(doc, { op: 'trim_shot', shot_id: one(doc), out: 5.5 })?.message).toBe('out 5.5 s is past its end: it is 5 s long.');
    expect(refusal(doc, { op: 'trim_shot', shot_id: one(doc), in: 3, out: 3 })?.message).toMatch(/leaves nothing/u);
    expect(refusal(doc, { op: 'trim_shot', shot_id: one(doc) })?.message).toMatch(/Give in, out/u);
    expect(refusal(doc, { op: 'trim_shot', shot_id: one(doc), stay: 3 })?.message).toMatch(/It is a clip/u);
    // Measured by somebody else a hundredth longer, the end is the end.
    expect(done(doc, { op: 'trim_shot', shot_id: one(doc), out: 5.01 }).doc.shots[0].out).toBe(5);
  });

  it('sets how long a picture stays', () => {
    const doc = editOf(5);
    const { doc: shown } = done(doc, { op: 'add_clips', clips: [{ generation_id: creationId(21), ref: 'p' }] }, { op: 'trim_shot', shot_id: 'p', stay: 1.5 });
    expect(shown.shots[1].out).toBe(1.5);
    expect(refusal(shown, { op: 'trim_shot', shot_id: two(shown), out: 2 })?.message).toMatch(/Give stay/u);
  });
});

describe('the row', () => {
  it('has its shots moved, copied, replaced, taken out and cut in two', () => {
    const doc = film();
    const order = (result: { doc: VideoEditDoc }) => result.doc.shots.map(({ id }) => id);
    const [a, b, c] = order({ doc });
    expect(order(done(doc, { op: 'move_shot', shot_id: a, after: c }))).toEqual([b, c, a]);
    expect(order(done(doc, { op: 'move_shot', shot_id: c, after: 'start' }))).toEqual([c, a, b]);
    expect(order(done(doc, { op: 'move_shot', shot_id: a, after: b }))).toEqual([b, a, c]);
    expect(refusal(doc, { op: 'move_shot', shot_id: a, after: a })?.message).toMatch(/no other shot/u);
    expect(order(done(doc, { op: 'remove_shots', shot_ids: [a, c] }))).toEqual([b]);
    const copied = done(doc, { op: 'copy_shot', shot_id: a, ref: 'again' }, { op: 'move_shot', shot_id: 'again', after: 'end' });
    expect(copied.doc.shots[3].source).toEqual(doc.shots[0].source);
    expect(done(doc, { op: 'replace_shot', shot_id: b, generation_id: creationId(12), in: 2, out: 4 }).doc.shots[1]).toMatchObject({ id: b, source: { id: creationId(12) }, in: 2, out: 4, long: 15.1 });
    const split = done(doc, { op: 'split_shot', shot_id: b, at: 2.5, ref: 'rest' }, { op: 'trim_shot', shot_id: 'rest', in: 4 });
    expect(split.doc.shots.map(({ in: from, out }) => [from, out])).toEqual([[0, 5], [0, 2.5], [4, 6], [0, 7]]);
    expect(refusal(doc, { op: 'split_shot', shot_id: b, at: 6 })?.message).toMatch(/not inside the part that is used, 0 s to 6 s/u);
  });

  it('comes in by a transition, and says how long it really is', () => {
    const doc = film();
    expect(done(doc, { op: 'set_transition', shot_id: two(doc), kind: 'fade' }).doc.shots[1].join.kind).toBe('fade');
    // No more than half of the shorter shot.
    const short = done(doc, { op: 'trim_shot', shot_id: one(doc), out: 1 }, { op: 'set_transition', shot_id: two(doc), kind: 'slide', seconds: 2 });
    expect(short.applied[1]).toBe('shot 2 comes in by slide over 0.5 s');
    expect(done(doc, { op: 'set_transition', shot_id: 'all', kind: 'black', seconds: 0.4 }).doc.shots.map(({ join }) => join.kind)).toEqual(['cut', 'black', 'black']);
    expect(refusal(doc, { op: 'set_transition', shot_id: one(doc), kind: 'fade' })?.message).toMatch(/first shot/u);
  });

  it('has a picture held in a clip, with the clip’s sound going on under it where that is asked for', () => {
    const doc = film();
    const longer = done(doc, { op: 'hold_shot', shot_id: two(doc), at: 2, seconds: 1, ref: 'still' });
    expect(longer.doc.shots.map(({ media, in: from, out }) => [media, from, out])).toEqual([['clip', 0, 5], ['clip', 0, 2], ['picture', 0, 1], ['clip', 2, 6], ['clip', 0, 7]]);
    expect(longer.doc.shots[2]).toMatchObject({ id: longer.refs.still, of: 2 });
    expect(planVideoEdit(longer.doc).length).toBe(19);
    const under = done(doc, { op: 'hold_shot', shot_id: two(doc), at: 2, seconds: 1, sound_goes_on: true });
    expect(planVideoEdit(under.doc).length).toBe(18);
    expect(under.doc.shots[1].tail).toBe(1);
    // Its last picture, held where the next shot has not begun.
    const last = done(doc, { op: 'hold_shot', shot_id: two(doc), at: 6, seconds: 1 });
    expect(last.doc.shots[2]).toMatchObject({ media: 'picture', source: { id: creationId(2) } });
    expect(refusal(doc, { op: 'hold_shot', shot_id: two(doc), at: 7, seconds: 1 })?.message).toMatch(/not inside/u);
    const faded = done(doc, { op: 'set_transition', shot_id: three(doc), kind: 'fade', seconds: 1 }).doc;
    expect(refusal(faded, { op: 'hold_shot', shot_id: two(doc), at: 5.8, seconds: 1 })?.message).toMatch(/under the transition/u);
  });

  it('is set shot by shot, and refuses what would leave nothing', () => {
    const doc = film();
    const { doc: next } = done(doc, { op: 'set_shot', shot_id: one(doc), speed: 2, volume: 0.5, fade_out: 0.3, fit: 'fit', zoom: 1.5, x: 0.2, move: 'in', light: 10, flip: true });
    expect(next.shots[0]).toMatchObject({ speed: 2, volume: 0.5, fadeOut: 0.3, frame: { fit: 'fit', zoom: 1.5, x: 0.2, y: 0, move: 'in', flip: true, turn: 0 }, look: { light: 10, contrast: 0 } });
    expect(planVideoEdit(next).shots[0].end).toBe(2.5);
    const sliver = done(doc, { op: 'trim_shot', shot_id: one(doc), out: 0.05 }).doc;
    expect(refusal(sliver, { op: 'set_shot', shot_id: one(doc), speed: 4 })?.message).toMatch(/less than/u);
  });
});

describe('sound', () => {
  it('goes on after its picture as far as there is clip left, and says how far that is', () => {
    const doc = done(film(), { op: 'set_film' }).doc;
    const cut = made(trimShot(doc, one(doc), { in: 1, out: 3 }));
    const heard = (edit: VideoEditDoc) => { const { from, to } = planVideoEdit(edit).shots[0]; return [from, to]; };
    expect(heard(done(cut, { op: 'reach_sound', shot_id: one(doc), after: 1.5 }).doc)).toEqual([0, 3.5]);
    expect(heard(done(cut, { op: 'reach_sound', shot_id: one(doc), after: 'all' }).doc)).toEqual([0, 4]);
    expect(refusal(cut, { op: 'reach_sound', shot_id: one(doc), after: 2.5 })?.message).toMatch(/Only 2 s of the clip is left/u);
    const second = made(trimShot(doc, two(doc), { in: 1 }));
    expect(planVideoEdit(done(second, { op: 'reach_sound', shot_id: two(doc), before: 0.5 }).doc).shots[1].from).toBe(4.5);
    expect(refusal(second, { op: 'reach_sound', shot_id: two(doc), before: 2 })?.message).toMatch(/Only 1 s/u);
    // Nothing again: the sound begins and ends with its picture.
    const back = done(made(reachSound(cut, one(doc), { to: 4 })), { op: 'reach_sound', shot_id: one(doc), after: 0 }).doc;
    expect(back.shots[0].tail).toBeUndefined();
  });

  it('is laid under the film at its moment, or where all of a short one is heard', () => {
    const doc = editOf(5, 5);
    const { doc: next, applied } = done(doc,
      { op: 'add_sound', stock: 'whoosh', at: 4.9, volume: 2 }, { op: 'add_sound', generation_id: creationId(32), at: 6, role: 'voice', ref: 'line', in: 0.5, out: 1.5 },
      { op: 'add_sound', generation_id: creationId(12), at: 0, duck: true, fade_out: 2 },
      { op: 'set_sound', sound_id: 'line', at: 7, volume: 1.5 },
    );
    const plan = planVideoEdit(next);
    expect(plan.sounds.map(({ start }) => start)).toEqual([4.9, 7, 0]);
    expect(next.sounds[1]).toMatchObject({ role: 'voice', in: 0.5, out: 1.5, volume: 1.5, shotId: next.shots[1].id });
    expect(next.sounds[2]).toMatchObject({ role: 'music', duck: true, fadeOut: 2 });
    expect(applied[0]).toBe('added a sound, heard 4.9 s to 5.6 s');
    expect(refusal(doc, { op: 'add_sound', stock: 'hit', at: 10 })?.message).toMatch(/past the film's end, 10 s/u);
    expect(refusal(doc, { op: 'add_sound', at: 1 })?.message).toMatch(/one of generation_id and stock/u);
    expect(refusal(doc, { op: 'set_sound', sound_id: one(doc), volume: 1 })?.message).toMatch(/no sound of this edit/u);
    expect(done(next, { op: 'remove_items', item_ids: [next.sounds[0].id] }).doc.sounds).toHaveLength(2);
    expect(refusal(next, { op: 'remove_items', item_ids: [one(next)] })?.message).toMatch(/remove_shots/u);
  });
});

describe('words and the whole film', () => {
  it('are written, moved and set, and captions stand low on the picture', () => {
    const doc = editOf(5, 5);
    const { doc: next, refs } = done(doc,
      { op: 'add_words', words: 'Part one', at: 1, y: 0.2, ink: '#ffcc00', face: 'display', ref: 'w' }, { op: 'set_words', text_id: 'w', at: 6, seconds: 2, words: 'Part two' },
      { op: 'add_captions', captions: [{ from: 0, to: 1.5, words: 'Run.' }, { from: 7, to: 8, words: 'Now!' }] }, { op: 'set_film', aspect: '4:5', pictures_a_second: 24, bars: true, dark_edges: 20 },
    );
    expect(next.texts.find(({ id }) => id === refs.w)).toMatchObject({ words: 'Part two', shotId: next.shots[1].id, at: 1, seconds: 2, y: 0.2, ink: '#ffcc00', face: 'display' });
    expect(next.texts.filter(({ caption }) => caption)).toHaveLength(2);
    expect(next).toMatchObject({ aspect: '4:5', rate: 24, finish: { bars: true, edges: 20 } });
    expect(refusal(doc, { op: 'add_captions', captions: [{ from: 1, to: 1, words: 'x' }] })?.message).toMatch(/captions\.0/u);
  });
});

describe('an edit as an agent reads it', () => {
  it('says what each shot is and what somebody changed, and nothing of what is plain', () => {
    const doc = film();
    const plain = viewVideoEdit(doc);
    expect(plain.shots[1]).toEqual({ shot_id: two(doc), number: 2, generation_id: creationId(2), kind: 'clip', in: 0, out: 6, clip_seconds: 6, starts_at: 5, ends_at: 11 });
    const { doc: next } = done(doc, { op: 'set_transition', shot_id: two(doc), kind: 'fade', seconds: 0.5 }, { op: 'set_shot', shot_id: two(doc), speed: 2, muted: true }, { op: 'reach_sound', shot_id: three(doc), before: 0 });
    expect(viewVideoEdit(next).shots[1]).toMatchObject({ transition: 'fade', transition_seconds: 0.5, speed: 2, muted: true, starts_at: 4.5, ends_at: 7.5 });
    // What no operation here speaks of is named, so that the shot is not taken for a plain one.
    expect(viewVideoEdit(made(setShot(doc, one(doc), { ramp: 'launch', effect: 'echo' }))).shots[0]).toMatchObject({ also_set: ['speed that changes on the way', 'sound effect'] });
    const over = made(addLayer(doc, 1, picture(9)));
    expect(viewVideoEdit(over).over_the_film).toMatchObject([{ generation_id: creationId(9), starts_at: 1, ends_at: 5 }]);
    const outline = outlineVideoEdit(viewVideoEdit(next));
    expect(outline).toContain(`2. ${two(doc)} clip ${creationId(2)}, 0 to 6 of 6 s, film 4.5 to 7.5 s, comes in by fade`);
  });
});
