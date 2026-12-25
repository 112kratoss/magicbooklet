import { describe, expect, it } from 'vitest';

import { createLayoutDoc, serializeLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import {
  filmCutMoment,
  filmCutSeconds,
  layoutClipPlace,
  layoutFilmFrames,
  layoutFilmTimesOf,
  planLayoutFilm,
} from '@/lib/layout-film-frames';
import { filmInput } from '@/lib/layout-film-ops';
import { buildLayoutFilmReport, renderLayoutFilmReport } from '@/lib/layout-film-report';
import { filmsTouchedBy, reportFilms, viewLayoutFilms } from '@/lib/layout-film-view';
import { shotsTouchedBy } from '@/lib/layout-agent-view';
import type { LayoutOp } from '@/lib/layout-op-schemas';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport, LAYOUT_REPORT_RENDER_LIMIT } from '@/lib/layout-shot-report';

const apply = (doc: LayoutDoc, ...ops: Record<string, unknown>[]): LayoutDoc => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const refusal = (doc: LayoutDoc, ...ops: Record<string, unknown>[]) => {
  const result = applyLayoutOps(doc, ops);
  if (result.ok) throw new Error('it was applied');
  return result.errors[0]!;
};

/** Two people, JUNE at x -1 and MARCO at x 1, and four 8 s shots that all film them. */
const staged = (): LayoutDoc =>
  apply(
    createLayoutDoc(),
    { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: -1, z: 0, headingDeg: 180, label: 'JUNE' },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'marco', assetId: 'person.man', x: 1, z: 0, headingDeg: 180, label: 'MARCO' },
    { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 7, lookAt: { x: 0, y: 1, z: 0 } } },
    ...['close', 'back', 'sky'].map((shotId) => ({ op: 'create_shot', sceneId: 'sc1', shotId })),
    { op: 'frame_subject', shotId: 'close', subjectIds: ['june'], size: 'CU' },
    { op: 'set_camera', shotId: 'back', mark: { x: 0, y: 1.6, z: -7, lookAt: { x: 0, y: 1, z: 0 } } },
    { op: 'set_camera', shotId: 'sky', mark: { x: 0, y: 1.6, z: 7, panDeg: 0, tiltDeg: 80 } },
  );

const FILM = {
  op: 'set_film',
  filmId: 'film1',
  name: 'Whiteout',
  cuts: [
    { shotId: 'sh1', toS: 2.5 },
    { shotId: 'close', fromS: 2.5, toS: 4 },
    { shotId: 'sky', fromS: 4, toS: 6 },
  ],
};
const filmed = (more: Record<string, unknown> = {}): LayoutDoc => apply(staged(), { ...FILM, ...more });

describe('a cut played at its own speed', () => {
  it('lasts its time over its rate, added up along a line of speed, and finds its way back', () => {
    expect(filmCutSeconds({ from: 1, to: 3 })).toBe(2);
    expect(filmCutSeconds({ from: 1, to: 3, speed: [{ at: 1, rate: 0.5 }] })).toBe(4);
    const ramp = { from: 2, to: 4, speed: [{ at: 2.5, rate: 1 }, { at: 3, rate: 0.25 }] };
    // 0.5 s at life, half a second from 1 to 0.25, then a second at a quarter.
    expect(filmCutSeconds(ramp)).toBeCloseTo(0.5 + (0.5 * Math.log(0.25)) / (0.25 - 1) + 4, 9);
    for (const at of [0, 0.3, 0.5, 0.9, 1.4, 3, 5]) {
      // The moment a cut shows, and how long it takes to get there, undo each other.
      const moment = filmCutMoment(ramp, at);
      expect(filmCutSeconds({ ...ramp, to: moment })).toBeCloseTo(at, 9);
    }
    expect(filmCutMoment(ramp, 0)).toBe(2);
    expect(filmCutMoment(ramp, 99)).toBe(4);
  });

  it('reads a speed outside its window as part of the same line', () => {
    const cut = { from: 1, to: 2, speed: [{ at: 0, rate: 1 }, { at: 2, rate: 0.5 }] };
    expect(filmCutSeconds(cut)).toBeCloseTo(Math.log(0.5 / 0.75) / -0.25, 9);
  });
});

describe('the frames of a film', () => {
  it('gives every frame its shot and moment, each cut starting exactly where its window does', () => {
    const { plan, frames } = layoutFilmFrames(filmed(), 'film1')!;
    expect(plan).toMatchObject({ fps: 24, aspect: '16:9', frameCount: 144, durationS: 6 });
    expect(plan.cuts.map((cut) => [cut.number, cut.shotId, cut.startFrame, cut.frameCount])).toEqual([
      [1, 'sh1', 0, 60],
      [2, 'close', 60, 36],
      [3, 'sky', 96, 48],
    ]);
    expect(frames).toHaveLength(144);
    expect(frames[0]).toEqual({ shotId: 'sh1', time: 0 });
    expect(frames[59]).toEqual({ shotId: 'sh1', time: 59 / 24 });
    expect(frames[60]).toEqual({ shotId: 'close', time: 2.5 });
    expect(frames[143]!.time).toBeCloseTo(4 + 47 / 24, 9);
  });

  it('never drifts: forty cuts that each fall between two frames stay within half a frame', () => {
    const cuts = Array.from({ length: 40 }, () => ({ shotId: 'sh1', fromS: 0, toS: 1.02 }));
    const { plan } = layoutFilmFrames(filmed({ cuts }), 'film1')!;
    expect(Math.abs(plan.frameCount - 40 * 1.02 * 24)).toBeLessThanOrEqual(0.5);
    for (const cut of plan.cuts) expect(Math.abs(cut.frameCount - 1.02 * 24)).toBeLessThan(1);
    plan.cuts.slice(1).forEach((cut, index) => expect(cut.startFrame).toBe(plan.cuts[index]!.startFrame + plan.cuts[index]!.frameCount));
  });

  it('lays a dissolve over the end of the cut before, both shots moving, and shortens the film by it', () => {
    const [first, second, third] = FILM.cuts;
    const { plan, frames } = layoutFilmFrames(filmed({ cuts: [first, { ...second, in: { kind: 'dissolve', s: 0.5 } }, third] }), 'film1')!;
    expect(plan.frameCount).toBe(144 - 12);
    expect(plan.cuts[1]).toMatchObject({ startFrame: 48, frameCount: 36, inFrames: 12 });
    expect(frames[47]!.mix).toBeUndefined();
    const mixed = frames.slice(48, 60);
    expect(mixed.every((frame) => frame.shotId === 'sh1' && frame.mix?.kind === 'shot')).toBe(true);
    expect(mixed[0]!.mix).toEqual({ kind: 'shot', shotId: 'close', time: 2.5, share: 1 / 13 });
    expect(mixed[11]!.mix).toMatchObject({ time: 2.5 + 11 / 24, share: 12 / 13 });
    expect(frames[60]).toEqual({ shotId: 'close', time: 3 });
  });

  it('comes up from black, goes through it in the middle, and goes down to it at the end', () => {
    const [first, second, third] = FILM.cuts;
    const fade = { kind: 'fade', s: 0.25 };
    const { plan, frames } = layoutFilmFrames(filmed({ cuts: [{ ...first, in: fade }, { ...second, in: fade }, third], fadeOutS: 0.5 }), 'film1')!;
    expect(plan.frameCount).toBe(144);
    const black = (frame: number) => (frames[frame]!.mix?.kind === 'black' ? frames[frame]!.mix!.share : 0);
    expect(black(0)).toBe(1);
    expect(black(5)).toBeCloseTo(1 / 6, 9);
    expect(black(6)).toBe(0);
    // The cut before is black in its last frame, the next in its first.
    expect(black(59)).toBe(1);
    expect(black(60)).toBe(1);
    expect(black(66)).toBe(0);
    expect(black(131)).toBe(0);
    expect(black(143)).toBe(1);
  });

  it('is a pure function of the document: asked twice, or after a round trip through JSON, the same', () => {
    const doc = filmed({ cuts: [{ ...FILM.cuts[0], speed: [{ atS: 0, rate: 1 }, { atS: 2, rate: 0.3 }] }, FILM.cuts[1]] });
    expect(layoutFilmFrames(JSON.parse(serializeLayoutDoc(doc)) as LayoutDoc, 'film1')).toEqual(layoutFilmFrames(doc, 'film1'));
    expect(layoutFilmFrames(doc, 'nothing')).toBeNull();
  });

  it('says when a moment of a shot is on screen: slowed, twice, or never', () => {
    const doc = filmed({ cuts: [{ shotId: 'sh1', toS: 2, speed: 0.5 }, { shotId: 'close', fromS: 0, toS: 1 }, { shotId: 'sh1', fromS: 1, toS: 3 }] });
    const film = doc.films![0]!;
    const plan = planLayoutFilm(doc, film)!;
    expect(layoutFilmTimesOf(film, plan, 'sh1', 1.5)).toEqual([
      { cut: 1, atS: 3, rate: 0.5 },
      { cut: 3, atS: 5.5, rate: 1 },
    ]);
    expect(layoutFilmTimesOf(film, plan, 'sh1', 5)).toEqual([]);
  });
});

describe('set_film', () => {
  it('stores the cuts in the shot’s seconds, filled in, and nothing for what was not said', () => {
    const doc = apply(staged(), { op: 'set_film', filmId: 'film1', cuts: [{ shotId: 'sh1' }, { shotId: 'close', fromS: 2, speed: 1 }] });
    expect(doc.films).toEqual([{ id: 'film1', name: 'Film 1', cuts: [{ shotId: 'sh1', from: 0, to: 8 }, { shotId: 'close', from: 2, to: 8 }] }]);
    expect(validateLayoutDoc(doc)).toEqual([]);
  });

  it('replaces the whole film and keeps its name, and a film sent back as it is read is the same film', () => {
    const doc = filmed({ fadeOutS: 0.5 });
    const again = apply(doc, { op: 'set_film', filmId: 'film1', cuts: [{ shotId: 'sky' }] });
    expect(again.films).toEqual([{ id: 'film1', name: 'Whiteout', cuts: [{ shotId: 'sky', from: 0, to: 8 }] }]);
    const slowed = filmed({ cuts: [{ ...FILM.cuts[0], in: { kind: 'fade', s: 0.3 }, speed: [{ atS: 1, rate: 0.4 }] }, FILM.cuts[1]], fadeOutS: 0.5 });
    expect(serializeLayoutDoc(apply(slowed, filmInput(slowed.films![0]!) as unknown as Record<string, unknown>))).toBe(serializeLayoutDoc(slowed));
  });

  it('leaves a layout whose film is removed as one that never had any', () => {
    expect(serializeLayoutDoc(apply(filmed(), { op: 'set_film', filmId: 'film1', cuts: [] }))).toBe(serializeLayoutDoc(staged()));
  });

  it('writes its shape and rate to the shots it uses and to no other, and says so', () => {
    const result = applyLayoutOps(staged(), [{ ...FILM, aspect: '9:16', fps: 30 }]);
    if (!result.ok) throw new Error('refused');
    expect(result.doc.scenes[0]!.shots.map((shot) => [shot.id, shot.aspect, shot.fps])).toEqual([
      ['sh1', '9:16', 30],
      ['close', '9:16', 30],
      ['back', '16:9', 24],
      ['sky', '9:16', 30],
    ]);
    expect(result.progress).toEqual(['Cut the film Whiteout: 3 cuts, 6 s; sh1, close, sky set to 9:16 at 30 fps']);
  });

  it('refuses what is not a film, naming the cut and what to send', () => {
    const doc = staged();
    const cuts = (...list: Record<string, unknown>[]) => refusal(doc, { op: 'set_film', filmId: 'film1', cuts: list });
    expect(cuts({ shotId: 'gone' })).toMatchObject({ path: 'cuts.0.shotId', message: 'no shot "gone"' });
    expect(cuts({ shotId: 'sh1' }, { shotId: 'close', toS: 9 })).toMatchObject({ path: 'cuts.1.toS', message: 'cut 2 runs to 9 s and shot "close" lasts 8 s' });
    expect(cuts({ shotId: 'sh1', fromS: 3, toS: 3 }).path).toBe('cuts.0.toS');
    expect(cuts({ shotId: 'sh1', in: { kind: 'dissolve', s: 0.5 } }).message).toContain('nothing to dissolve from');
    expect(cuts({ shotId: 'sh1', speed: [{ atS: 1, rate: 1 }, { atS: 1, rate: 2 }] }).message).toBe('cut 1 has two speeds at one time');
    expect(cuts({ shotId: 'sh1', speed: 0 }).path).toContain('cuts.0.speed');
    expect(cuts({ shotId: 'sh1', toS: 0.3 }).message).toContain('the shortest clip is 0.5 s');
    expect(refusal(doc, { op: 'set_film', filmId: 'film1', cuts: [] }).message).toContain('no film "film1" to remove');
    expect(refusal(doc, { op: 'set_film', filmId: 'sh1', cuts: [{ shotId: 'sh1' }] }).message).toBe('id "sh1" is already used');
    // Two transitions that want more of a cut than there is.
    expect(cuts({ shotId: 'sh1', toS: 1, in: { kind: 'fade', s: 0.7 } }, { shotId: 'close', in: { kind: 'dissolve', s: 0.6 } })).toMatchObject({
      index: 0,
      op: 'set_film',
      message: 'cut 1 lasts 1 s and its transitions take 1.3 s; make it longer or them shorter',
    });
  });

  it('refuses more than a clip holds, slow motion counted, and more films than a layout keeps', () => {
    const eight = Array.from({ length: 8 }, () => ({ shotId: 'sh1' }));
    expect(refusal(staged(), { op: 'set_film', filmId: 'film1', cuts: eight }).message).toContain('the film lasts 64 s and one film may last 60 s');
    expect(refusal(staged(), { op: 'set_film', filmId: 'film1', cuts: [{ shotId: 'sh1', speed: 0.1 }] }).message).toContain('lasts 80 s');
    const four = apply(staged(), ...[1, 2, 3, 4].map((n) => ({ op: 'set_film', filmId: `f${n}`, cuts: [{ shotId: 'sh1' }] })));
    expect(refusal(four, { op: 'set_film', filmId: 'f5', cuts: [{ shotId: 'sh1' }] }).message).toBe('a layout holds at most 4 films');
  });

  // Review of the film (S18). Every cut is drawn as a frame at the least, so these passed by their
  // seconds and the clip they made was refused after all of it had been drawn.
  it('is measured in the frames its clip has, too many of them and too few', () => {
    const doc = apply(createLayoutDoc(), { op: 'update_shot', shotId: 'sh1', durationS: 60 });
    const flicker = Array.from({ length: 39 }, () => ({ shotId: 'sh1', toS: 0.04, speed: 2 }));
    expect(refusal(doc, { op: 'set_film', filmId: 'f', name: 'F', cuts: [{ shotId: 'sh1', toS: 59 }, ...flicker] }).message).toContain('one film may last 60 s');
    expect(refusal(doc, { op: 'set_film', filmId: 'f', name: 'F', cuts: [{ shotId: 'sh1', toS: 0.4999 }], fps: 25 }).message).toContain('the shortest clip is 0.5 s');
    // And what the clip's own check takes is taken here: a hundredth over sixty seconds is no frame.
    const longest = apply(doc, { op: 'set_film', filmId: 'f', name: 'F', cuts: [{ shotId: 'sh1', toS: 59.5 }, { shotId: 'sh1', toS: 0.51 }] });
    expect(planLayoutFilm(longest, longest.films![0]!)!.durationS).toBe(60);
  });

  it('keeps a shot a film uses: it is neither deleted nor cut shorter than its cuts', () => {
    const doc = filmed();
    expect(refusal(doc, { op: 'delete_shot', shotId: 'close' }).message).toBe('cut 2 of film "film1" uses this shot; take that cut out of the film first');
    expect(refusal(doc, { op: 'update_shot', shotId: 'sky', durationS: 5 }).message).toBe('cut 3 of film "film1" shows this shot to 6 s; have that cut of the film end sooner first');
    expect(apply(doc, { op: 'update_shot', shotId: 'sky', durationS: 6 }).scenes[0]!.shots[3]!.duration).toBe(6);
    expect(apply(doc, { op: 'delete_shot', shotId: 'back' }).scenes[0]!.shots).toHaveLength(3);
    // A speed the cut heads for past its own end is shown to nobody: the shot may end before it, and the cut plays as it did.
    const ramped = apply(doc, { ...FILM, cuts: [{ shotId: 'sky', toS: 3, speed: [{ atS: 1, rate: 1 }, { atS: 5, rate: 0.2 }] }] });
    const shorter = apply(ramped, { op: 'update_shot', shotId: 'sky', durationS: 4 });
    expect(validateLayoutDoc(shorter)).toEqual([]);
    expect(shorter.films![0]!.cuts[0]!.speed).toEqual([{ at: 1, rate: 1 }, { at: 4, rate: expect.closeTo(0.4, 9) }]);
    expect(filmCutSeconds(shorter.films![0]!.cuts[0]!)).toBeCloseTo(filmCutSeconds(ramped.films![0]!.cuts[0]!), 9);
    // One batch may change the film and then the shot.
    apply(doc, { ...FILM, cuts: [FILM.cuts[0]] }, { op: 'delete_shot', shotId: 'close' });
  });

  it('gives its id to nothing else', () => {
    expect(refusal(filmed(), { op: 'create_shot', sceneId: 'sc1', shotId: 'film1' }).message).toBe('id "film1" is already used');
  });
});

describe('a stored film', () => {
  it('is held to the rules whoever wrote it', () => {
    const broken = (change: (film: Record<string, unknown> & { cuts: Record<string, unknown>[] }) => void) => {
      const doc = JSON.parse(serializeLayoutDoc(filmed())) as LayoutDoc;
      change(doc.films![0] as never);
      return validateLayoutDoc(doc).map((issue) => issue.path);
    };
    expect(broken((film) => (film.id = 'sh1'))).toEqual(['films[0].id']);
    expect(broken((film) => (film.cuts = []))).toEqual(['films[0].cuts']);
    expect(broken((film) => (film.fadeOut = Infinity))).toEqual(['films[0].fadeOut']);
    expect(broken((film) => (film.cuts[1]!.shotId = 'gone'))).toEqual(['films[0].cuts[1].shotId']);
    expect(broken((film) => (film.cuts[1]!.to = 1e9))).toEqual(['films[0].cuts[1].to']);
    expect(broken((film) => (film.cuts[1]!.speed = [{ at: 1, rate: NaN }]))).toEqual(['films[0].cuts[1].speed[0].rate']);
    expect(broken((film) => (film.cuts[1]!.speed = [{ at: 2, rate: 1 }, { at: 1, rate: 1 }]))).toEqual(['films[0].cuts[1].speed[1].at']);
    expect(broken((film) => (film.cuts[1]!.in = { kind: 'wipe', s: 1 }))).toEqual(['films[0].cuts[1].in.kind']);
    expect(broken((film) => (film.cuts[0]!.mood = 'sad'))).toEqual(['films[0].cuts[0].mood']);
    expect(validateLayoutDoc({ ...filmed(), films: 'one' }).map((issue) => issue.path)).toEqual(['films']);
  });
});

describe('a new shot', () => {
  const shape = (doc: LayoutDoc, id: string) => {
    const shot = doc.scenes.flatMap((scene) => scene.shots).find((each) => each.id === id)!;
    return [shot.aspect, shot.fps];
  };
  it('takes the shape and rate every shot of the layout has, and the usual ones where they differ', () => {
    const tall = apply(createLayoutDoc(), { op: 'update_shot', shotId: 'sh1', aspect: '9:16', fps: 30 });
    const more = apply(tall, { op: 'create_shot', sceneId: 'sc1', shotId: 'sh2' }, { op: 'create_scene', sceneId: 'sc2', shotId: 'sh3' });
    expect(shape(more, 'sh2')).toEqual(['9:16', 30]);
    expect(shape(more, 'sh3')).toEqual(['9:16', 30]);
    const mixed = apply(more, { op: 'update_shot', shotId: 'sh2', aspect: '1:1' }, { op: 'create_shot', sceneId: 'sc1', shotId: 'sh4' });
    expect(shape(mixed, 'sh4')).toEqual(['16:9', 30]);
  });
});

describe('the report of a film', () => {
  it('tells each cut: when, which moments, who is in it, how large and where', () => {
    const report = buildLayoutFilmReport(filmed(), 'film1')!;
    expect(report).toMatchObject({ durationS: 6, frameCount: 144, fps: 24, aspect: '16:9' });
    expect(report.cuts[1]).toMatchObject({ number: 2, shotId: 'close', startS: 2.5, startFrame: 60, lengthS: 1.5, fromS: 2.5, toS: 4, in: { kind: 'cut', s: 0 }, speed: null });
    expect(report.cuts[0]!.shows.map((seen) => seen.id).sort()).toEqual(['june', 'marco']);
    expect(report.cuts[1]!.shows.map((seen) => [seen.id, seen.size])).toEqual([['june', 'CU']]);
    expect(report.cuts[2]!.shows).toEqual([]);
    const text = renderLayoutFilmReport(report);
    expect(text.split('\n').slice(0, 1)).toEqual(['FILM film1 "Whiteout" 6s 144 frames 24fps 16:9 cuts:3']);
    expect(text).toContain('\n2 2.5s f60 for 1.5s close 2.5-4: JUNE CU front @');
    expect(text).toContain('\n3 4s f96 for 2s sky 4-6: nobody named');
    expect(text).toContain('\nPROBLEMS: none');
  });

  it('says how far a cut slows and when in the film that is', () => {
    const report = buildLayoutFilmReport(filmed({ cuts: [FILM.cuts[0], { ...FILM.cuts[1], speed: [{ atS: 2.5, rate: 1 }, { atS: 3, rate: 0.25 }] }] }), 'film1')!;
    expect(report.cuts[1]!.speed).toMatchObject({ slowest: 0.25, fastest: 1, fastestAtS: 2.5 });
    expect(renderLayoutFilmReport(report)).toContain(`close 2.5-4 slows to x0.25 at ${Number(report.cuts[1]!.speed!.slowestAtS.toFixed(2))}s`);
  });

  it('calls a shot of another shape a problem, and says what mends it', () => {
    const doc = apply(filmed(), { op: 'update_shot', shotId: 'sky', aspect: '9:16' });
    const report = buildLayoutFilmReport(doc, 'film1')!;
    expect(report.problems.filter((problem) => problem.severity === 'error').map((problem) => problem.message)).toEqual([
      'the film is 16:9, as its first cut is, and cut 3 (sky) is 9:16: set_film with aspect gives every shot one shape',
    ]);
  });

  const kinds = (...cuts: Record<string, unknown>[]) => buildLayoutFilmReport(filmed({ cuts }), 'film1')!.problems.map((problem) => problem.kind);

  it('advises on a jump cut, on people who change sides, and on action seen twice', () => {
    const near = apply(filmed(), { op: 'set_camera', shotId: 'sky', mark: { x: 0.8, y: 1.6, z: 7, lookAt: { x: 0, y: 1, z: 0 } } });
    const jump = buildLayoutFilmReport(apply(near, { ...FILM, cuts: [{ shotId: 'sh1', toS: 2 }, { shotId: 'sky', fromS: 2, toS: 4 }] }), 'film1')!;
    expect(jump.problems.map((problem) => problem.kind)).toEqual(['jump_cut']);
    expect(jump.problems[0]!.message).toMatch(/^cut 2 is a jump cut on (JUNE|MARCO): the camera sees the same size from \d+° round/u);
    expect(kinds({ shotId: 'sh1', toS: 2 }, { shotId: 'back', fromS: 2, toS: 4 })).toEqual(['sides_swap']);
    expect(kinds({ shotId: 'sh1', toS: 4 }, { shotId: 'close', fromS: 2, toS: 4 })).toEqual(['action_repeats']);
    // One shot that runs on, only slower, is no cut to look at.
    expect(kinds({ shotId: 'sh1', toS: 2 }, { shotId: 'sh1', fromS: 2, toS: 4, speed: 0.5 })).toEqual([]);
  });

  it('advises where a runner turns round over a cut', () => {
    const run = apply(staged(), { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: -4, z: 0, gait: 'run' }, { time: 4, x: 6, z: 0, gait: 'run' }] }, { op: 'remove_entity', entityId: 'marco' });
    const report = buildLayoutFilmReport(apply(run, { ...FILM, cuts: [{ shotId: 'sh1', toS: 1.6 }, { shotId: 'back', fromS: 1.6, toS: 3 }] }), 'film1')!;
    expect(report.problems.map((problem) => problem.message)).toEqual([
      'JUNE goes right across the picture and, from cut 2, left: its camera is on the other side of the way they go',
    ]);
  });

  // Review of the film (S13): each of these was advice that would have spoiled the cut it was about.
  it('matches the action where a dissolve starts, and says nothing of two pictures that never meet', () => {
    // The action goes on under the dissolve: four seconds, then from the third with one of dissolve.
    const matched = { shotId: 'close', fromS: 3, toS: 6, in: { kind: 'dissolve', s: 1 } };
    expect(kinds({ shotId: 'sh1', toS: 4 }, matched)).toEqual([]);
    expect(kinds({ shotId: 'sh1', toS: 4 }, { ...matched, in: { kind: 'fade', s: 1 } })).toEqual(['action_repeats']);
    expect(kinds({ shotId: 'sh1', toS: 4 }, { ...matched, fromS: 1 })).toEqual(['action_repeats']);
    const near = apply(filmed(), { op: 'set_camera', shotId: 'sky', mark: { x: 0.8, y: 1.6, z: 7, lookAt: { x: 0, y: 1, z: 0 } } });
    const joined = (kind?: string) => buildLayoutFilmReport(apply(near, { ...FILM, cuts: [{ shotId: 'sh1', toS: 2 }, { shotId: 'sky', fromS: 2, toS: 4, ...(kind ? { in: { kind, s: 0.5 } } : {}) }] }), 'film1')!.problems.map((problem) => problem.kind);
    expect([joined(), joined('fade'), joined('dissolve')]).toEqual([['jump_cut'], [], []]);
  });

  it('does not send somebody who stands still across the picture when the camera pans', () => {
    const pan = (shotId: string, z: number, turns: [number, number]) => ({ op: 'set_camera_marks', shotId, marks: turns.map((panDeg, i) => ({ time: i * 4, x: 0, y: 1.6, z, panDeg, tiltDeg: 0 })) });
    const still = apply(staged(), { op: 'remove_entity', entityId: 'marco' }, pan('sh1', 7, [-25, 25]), pan('back', -7, [155, 205]));
    const report = buildLayoutFilmReport(apply(still, { ...FILM, cuts: [{ shotId: 'sh1', toS: 2 }, { shotId: 'back', fromS: 2, toS: 4 }] }), 'film1')!;
    expect(report.problems).toEqual([]);
  });

  it('points at a cut that shows nobody, and not at one somebody walks into', () => {
    const kinds = (doc: LayoutDoc) => buildLayoutFilmReport(doc, 'film1')!.problems.filter((problem) => problem.kind === 'empty_cut').map(({ message, severity, t }) => [message, severity, t]);
    expect(kinds(filmed())).toEqual([['cut 3 (sky) shows nobody who has a name', 'warning', 4]]);
    const entered = apply(filmed({ cuts: [{ shotId: 'close', toS: 6 }] }), { op: 'set_marks', shotId: 'close', entityId: 'june', marks: [{ time: 0, x: -9, z: 0, gait: 'walk' }, { time: 6, x: -1, z: 0, gait: 'walk' }] });
    expect(kinds(entered)).toEqual([]);
    // Nor is somebody there who has not appeared yet, or who is gone.
    const once = filmed({ cuts: [{ shotId: 'close', toS: 2 }, { shotId: 'close', fromS: 4, toS: 6 }] });
    expect(kinds(once)).toEqual([]);
    const later = apply(once, ...['june', 'marco'].map((entityId) => ({ op: 'set_presence', entityId, spans: [{ fromS: 3 }] })));
    expect(kinds(later)).toEqual([['cut 1 (close) shows nobody who has a name', 'warning', 0]]);
    expect(buildLayoutFilmReport(later, 'film1')!.cuts[1]!.shows.length).toBeGreaterThan(0);
    // With nobody named there is nobody to miss.
    expect(kinds(apply(createLayoutDoc(), { ...FILM, cuts: [{ shotId: 'sh1' }] }))).toEqual([]);
  });

  it('names who is in none of the cuts, and where a long film parts', () => {
    const alone = buildLayoutFilmReport(filmed({ cuts: [FILM.cuts[1]] }), 'film1')!;
    expect(alone.problems.map((problem) => problem.message)).toEqual(["MARCO is in none of the film's cuts"]);
    const long = buildLayoutFilmReport(filmed({ cuts: Array.from({ length: 6 }, (_, index) => ({ shotId: index % 2 ? 'close' : 'sh1' })) }), 'film1')!;
    expect(long.problems.find((problem) => problem.kind === 'film_long')!.message).toBe('the film lasts 48 s and a clip ends at 60 s: it parts best in two films at cut 4, 24 s in');
  });

  it('stays inside a report’s length with forty cuts, dropping who is in them before a cut', () => {
    const cuts = Array.from({ length: 40 }, (_, index) => ({ shotId: ['sh1', 'close', 'back'][index % 3], fromS: 1, toS: 2.3, in: index ? { kind: 'dissolve', s: 0.1 } : undefined, speed: 0.95 }));
    const text = renderLayoutFilmReport(buildLayoutFilmReport(filmed({ cuts }), 'film1')!);
    expect(text.length).toBeLessThanOrEqual(LAYOUT_REPORT_RENDER_LIMIT);
    expect(text).toContain('cuts:40');
    expect(text).toMatch(/PROBLEMS: none\nWARNINGS \(advice\): /u);
    expect(text).toMatch(/\(\+\d+ more cuts\)/u);
  });
});

describe('a shot that leaves somebody out', () => {
  // Review of the film (S10): another shot silenced it, one with no camera at all included, so a
  // shot turned to the wall said it had no problems.
  it('is warned of where it shows nobody at all, whatever the scene’s other shots show', () => {
    const said = (doc: LayoutDoc, shotId: string) => buildLayoutShotReport(doc, shotId).problems.flatMap(({ kind, severity, entityIds }) => (/_in_frame$/u.test(kind) ? [[kind, severity, ...(entityIds ?? [])]] : []));
    expect(said(staged(), 'sky')).toEqual([['nobody_in_frame', 'warning']]);
    expect(said(staged(), 'close')).toEqual([]);
    const away = apply(createLayoutDoc(), { op: 'add_entity', sceneId: 'sc1', entityId: 'ann', assetId: 'person.woman', x: 0, z: 0, label: 'ANN' }, { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 5, panDeg: 180, tiltDeg: 0 } });
    const lost = [['never_in_frame', 'error', 'ann'], ['nobody_in_frame', 'warning']];
    expect(said(away, 'sh1')).toEqual(lost);
    // A shot that is only made, with no camera of its own yet, shows nobody.
    const { doc } = applyLayoutOps(away, [{ op: 'create_shot', sceneId: 'sc1', shotId: 'sh2' }]) as { doc: LayoutDoc };
    expect(doc.scenes[0]!.shots[1]!.camera.marks).toEqual([]);
    expect(said(doc, 'sh1')).toEqual(lost);
    // With nobody named there is nobody to miss.
    expect(said(apply(away, { op: 'set_label', entityId: 'ann', label: null }), 'sh1')).toEqual([]);
  });

  it('is a problem only where no shot of the scene shows them', () => {
    const doc = staged();
    const missing = (each: LayoutDoc, shotId: string) => buildLayoutShotReport(each, shotId).problems.filter((problem) => problem.kind === 'never_in_frame').map((problem) => problem.message);
    expect(missing(doc, 'close')).toEqual([]);
    expect(missing(doc, 'sky')).toEqual([]);
    const lost = apply(doc, { op: 'move_entity', entityId: 'marco', x: 90 });
    expect(missing(lost, 'close')).toEqual(['MARCO is never in frame']);
  });
});

describe('a film for an agent', () => {
  it('is read in the operation’s own words, with when each cut is on screen', () => {
    const [film] = viewLayoutFilms(filmed({ cuts: [FILM.cuts[0], { ...FILM.cuts[1], speed: [{ atS: 2.5, rate: 0.5 }] }] }));
    expect(film).toMatchObject({ film_id: 'film1', name: 'Whiteout', duration_s: 5.5, frame_count: 132 });
    expect(film!.cuts).toEqual([
      { shotId: 'sh1', fromS: 0, toS: 2.5, on_screen_s: 0, lasts_s: 2.5 },
      { shotId: 'close', fromS: 2.5, toS: 4, speed: [{ atS: 2.5, rate: 0.5 }], on_screen_s: 2.5, lasts_s: 3 },
    ]);
    expect(viewLayoutFilms(staged())).toEqual([]);
  });

  it('is reported when it is cut or a shot of it is changed, and its shots only when it wrote to them', () => {
    const doc = filmed();
    const cut = [FILM as unknown as LayoutOp];
    expect(shotsTouchedBy(cut, doc)).toEqual([]);
    expect(filmsTouchedBy(cut, doc, [])).toEqual(['film1']);
    expect(shotsTouchedBy([{ ...FILM, aspect: '9:16' } as unknown as LayoutOp], doc)).toEqual(['sh1', 'close', 'sky']);
    expect(filmsTouchedBy([], doc, ['back'])).toEqual([]);
    expect(filmsTouchedBy([], doc, ['sky'])).toEqual(['film1']);
    expect(reportFilms(doc, ['film1', 'gone']).map((report) => report.film_id)).toEqual(['film1']);
    // Always one, and no more once whoever asks is out of time.
    const more = apply(doc, { ...FILM, filmId: 'film2' }, { ...FILM, filmId: 'film3' });
    let left = 1;
    expect(reportFilms(more, ['film1', 'film2', 'film3'], () => left-- > 0).map((report) => report.film_id)).toEqual(['film1', 'film2']);
    expect(reportFilms(more, ['film1', 'film2'], () => false).map((report) => report.film_id)).toEqual(['film1']);
  });

  it('is asked for by its id where a shot goes', () => {
    expect(layoutClipPlace(filmed(), 'film1')).toMatchObject({ sceneId: 'sc1', shotId: 'film1', film: { id: 'film1' } });
    expect(layoutClipPlace(filmed(), 'close')).toEqual({ sceneId: 'sc1', shotId: 'close', film: null });
    expect(layoutClipPlace(filmed(), 'none')).toBeNull();
  });
});
