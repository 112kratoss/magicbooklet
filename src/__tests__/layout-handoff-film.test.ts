// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { createLayoutDoc, serializeLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc, LayoutFilmCut } from '@/lib/layout-doc-limits';
import { filmEffectPromptWords } from '@/lib/layout-effects-moments';
import { buildLayoutHandoff, type LayoutHandoffModel } from '@/lib/layout-handoff';
import { buildLayoutFilmHandoff } from '@/lib/layout-handoff-film';
import { filmRuns } from '@/lib/layout-handoff-film-runs';
import { layoutHandoffModel } from '@/lib/layout-handoff-model';
import { LAYOUT_MOMENT_WEIGHT, type LayoutMoment, type LayoutMomentProvider } from '@/lib/layout-handoff-moments';
import { applyLayoutOps } from '@/lib/layout-ops';

// One prompt for a film: a part for each cut, in the film's own seconds, by the writer of a shot's.
const MODELS = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models;
const on = (id: string): LayoutHandoffModel => layoutHandoffModel(MODELS.find((model) => model.id === id)!)!;
const MUSE = on('muse-video-2.0');
const HAPPY = on('happywan');
/** A model with room for every word, so that a test of what is said is not one of what fits. */
const ROOMY: LayoutHandoffModel = { ...MUSE, wordsFor: () => ({ fewest: 60, most: 5000 }), mostCharacters: 50_000 };

type Op = Record<string, unknown>;
const build = (cuts: LayoutFilmCut[], ops: Op[], fadeOut?: number): LayoutDoc => {
  const result = applyLayoutOps(createLayoutDoc(), ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return { ...result.doc, films: [{ id: 'fm1', name: 'Film', cuts, ...(fadeOut ? { fadeOut } : {}) }] };
};
const told = (model: LayoutHandoffModel, cuts: LayoutFilmCut[], ops: Op[], fadeOut?: number) => buildLayoutFilmHandoff(build(cuts, ops, fadeOut), 'fm1', model);
const words = (text: string) => text.split(/\s+/u).filter(Boolean).length;

/** A cab comes down the street to a woman, who walks to it; and a close view of her, by the same clock. */
const TAXI: Op[] = [
  { op: 'set_environment', sceneId: 'sc1', kit: 'env.cityStreet', lighting: 'night' },
  { op: 'update_shot', shotId: 'sh1', durationS: 10, notes: 'June hails a taxi' },
  { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 4.8, z: 2, label: 'JUNE' },
  { op: 'add_entity', sceneId: 'sc1', entityId: 'taxi', assetId: 'vehicle.sedan', x: 2, z: -14, headingDeg: 180, label: 'TAXI', color: '#e5484d' },
  { op: 'set_marks', shotId: 'sh1', entityId: 'taxi', marks: [{ time: 0, x: 2, z: -14 }, { time: 5.5, x: 2, z: 0.5 }] },
  { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: 4.8, z: 2, gait: 'stand' }, { time: 6.3, x: 4.8, z: 2, gait: 'stand' }, { time: 8.3, x: 3.4, z: 0.2, gait: 'walk' }] },
  { op: 'set_camera_marks', shotId: 'sh1', marks: [{ time: 0, x: 3.2, y: 0.9, z: 9.5, panDeg: 0, tiltDeg: 1, focalLengthMm: 32 }, { time: 10, x: 3.2, y: 0.9, z: 6.5, panDeg: 0, tiltDeg: 1, focalLengthMm: 32 }] },
  { op: 'create_shot', sceneId: 'sc1', shotId: 'sh2', durationS: 10, name: 'Close' },
  { op: 'set_camera', shotId: 'sh2', mark: { x: 4.6, y: 1.6, z: 4.2, panDeg: 0, tiltDeg: 0, focalLengthMm: 50 } },
];
const THREE: LayoutFilmCut[] = [{ shotId: 'sh1', from: 0, to: 3 }, { shotId: 'sh2', from: 3, to: 6 }, { shotId: 'sh1', from: 6, to: 10 }];

describe('a film handed to a model in words alone', () => {
  const handoff = told(ROOMY, THREE, TAXI);
  const [first, close, last] = handoff.cuts as [(typeof handoff.cuts)[number], (typeof handoff.cuts)[number], (typeof handoff.cuts)[number]];

  it('has a part for each cut, with its seconds, and says what they share once', () => {
    expect(handoff.prompt.split('\n').map((line) => line.split(/[ (:]/u)[0])).toEqual(['GOAL', 'Shot', 'Shot', 'Shot']);
    expect(handoff.parts.goal).toBe('One film of 10 s in 3 shots, cut from one to the next at the seconds given, and nowhere else.');
    expect(handoff.cuts.map(({ shot, shot_id, at_s, lasts_s }) => [shot, shot_id, at_s, lasts_s])).toEqual([[1, 'sh1', 0, 3], [2, 'sh2', 3, 3], [3, 'sh1', 6, 4]]);
    expect(first.words).toMatch(/^Shot 1 \(0-3 s\): June hails a taxi\. A city street\. First frame: JUNE/u);
    expect(close.words).toMatch(/^Shot 2 \(3-6 s\): First frame: /u);
    // The camera of the first shot, but 90 cm further on by now: another picture.
    expect(last.words).toMatch(/^Shot 3 \(6-10 s\): First frame: /u);
    for (const once of ['June hails a taxi', 'A city street.', 'Night.']) expect(handoff.prompt.split(once), once).toHaveLength(2);
    expect(handoff).toMatchObject({ film_id: 'fm1', shot_id: 'fm1', inputs: [], settings: { duration: 10, aspectRatio: '16:9' } });
    expect(handoff.does_not_fit.join(' ')).not.toMatch(/the times here would not hold/u);
  });

  it('tells each cut what its window shows and nothing of the rest of the shot', () => {
    // The cab is on its way at 3 s, and June has not moved.
    expect(first.words).toMatch(/0 to 3 s, TAXI drives toward us, still moving at the end,/u);
    expect(first.words).not.toMatch(/JUNE walks|and stops/u);
    expect(last.words).toMatch(/6\.3 to 8\.3 s, JUNE walks to the left and away from us, up to TAXI, and stops/u);
    expect(last.words).not.toMatch(/TAXI drives/u);
    // Its first frame is the one at 6 s of the shot, where the cab has come.
    expect(last.words).toMatch(/First frame: .*TAXI on the left \(2\d% across\), facing us, about half/u);
    // The camera's way is that of the window, not of the shot: 0.6 m of the 3, since it starts softly.
    expect(first.words).toContain('The camera slowly pushes forward, 0.6 m, over the whole shot.');
    // Past June's shoulder the close view has the side of the cab, whose middle is outside it, until it has gone by.
    expect(close.words).toMatch(/TAXI at the left edge \(11% across\), facing us, about half the frame's height, cut by the left edge\. Last frame: JUNE [^;.]*\./u);
    expect(close.words).toMatch(/TAXI drives toward us, and leaves the frame/u);
  });

  it('names the shots that have no goal, once each, and holds the cuts against their seconds', () => {
    expect(handoff.missing[0]).toBe("Goal: what happens in shot 2 (sh2), in one sentence. Kept in a shot's notes, it is here next time.");
    expect(handoff.missing.filter((line) => line.startsWith('Looks:'))).toHaveLength(1);
    expect(handoff.missing.filter((line) => line.includes('Sound:'))).toHaveLength(1);
    expect(handoff.loose[0]).toBe('Cuts: a model may cut early, late or not at all. Hold the result against 3 s and 6 s.');
    expect(handoff.loose).toContain('Shots 1 and 3: Left and right: at the end TAXI is left of JUNE.');
  });

  it('calls a shot what it is asked to in what is said beside the prompt, and in the prompt by its number', () => {
    const named = buildLayoutFilmHandoff(build(THREE, TAXI), 'fm1', ROOMY, { shotName: (id) => `“${id === 'sh2' ? 'Close' : 'Wide'}”` });
    expect(named.missing[0]).toContain('what happens in shot 2 (“Close”)');
    expect(named.prompt).toBe(handoff.prompt);
    expect(JSON.stringify([named.missing, named.loose, named.left_out, named.does_not_fit])).not.toMatch(/sh[12]/u);
  });

  it('is the same answer twice, and changes nothing of the layout', () => {
    const doc = build(THREE, TAXI);
    const before = serializeLayoutDoc(doc);
    expect(JSON.stringify(buildLayoutFilmHandoff(doc, 'fm1', MUSE))).toBe(JSON.stringify(buildLayoutFilmHandoff(doc, 'fm1', MUSE)));
    expect(serializeLayoutDoc(doc)).toBe(before);
    expect(() => buildLayoutFilmHandoff(doc, 'gone', MUSE)).toThrow('no film "gone"');
  });

  it('leaves a shot told as it was', () => {
    const doc = build(THREE, TAXI);
    const { films, ...alone } = doc;
    void films;
    expect(buildLayoutHandoff(doc, 'sh1', MUSE)).toEqual(buildLayoutHandoff(alone, 'sh1', MUSE));
    expect(buildLayoutHandoff(doc, 'sh1', MUSE).parts.goal).toBe('June hails a taxi. One continuous 10 s shot, no cuts.');
  });
});

describe('a film handed to a model that takes its clip', () => {
  const handoff = told(HAPPY, THREE, TAXI);

  it("opens with a film's lines, asks for the film's clip, and tells who is whom once by colour", () => {
    expect(handoff.prompt).toMatch(/^Video1 is the layout reference: a plain grey 3D blocking of this film, cut from shot to shot\. Follow its cuts/u);
    expect(handoff.inputs).toEqual([{ slot: 'videoReferences', kind: 'video', from: 'request_layout_export', shot_id: 'fm1' }]);
    expect(handoff.cuts[0]!.words).toContain('JUNE is the blue figure on the right, from behind. TAXI is the red sedan car left of centre, facing us.');
    expect(handoff.cuts[2]!.words).toMatch(/JUNE is on the right, .*TAXI is on the left, facing us\./u);
    expect(handoff.prompt.match(/blue figure/gu)).toHaveLength(1);
    expect(handoff.prompt).not.toMatch(/% across|mm lens/u);
  });

  it('says who a close view is of, and of nobody that they come later when they never do', () => {
    expect(handoff.cuts[1]!.words).toContain('JUNE is on the right, from behind.');
    expect(handoff.prompt).not.toMatch(/comes in later/u);
  });
});

describe('the camera of each cut', () => {
  /** Still from high up for 4 s, down and in until 7 s, and still again there. */
  const DOWN: Op[] = [
    ...TAXI,
    { op: 'set_camera_marks', shotId: 'sh1', marks: [{ time: 0, x: 4.8, y: 5, z: 12, panDeg: 0, tiltDeg: -18, focalLengthMm: 32, holdS: 4 }, { time: 7, x: 4.8, y: 1.6, z: 6, panDeg: 0, tiltDeg: 0, focalLengthMm: 32 }] },
  ];
  const cameraOf = (model: LayoutHandoffModel, cut: LayoutFilmCut, ops = DOWN) => {
    const { words: part } = told(model, [{ shotId: 'sh2', from: 0, to: 3 }, cut], ops).cuts[1]!;
    return part.slice(part.search(/(?:Opens on|Extreme|Wide|Full|Medium|Close)/u)).replace(/ Night\.$/u, '');
  };

  it('is told with every cut, whether the model takes the clip or not, and holds still only where that cut does', () => {
    for (const model of [ROOMY, HAPPY]) {
      const { cuts, prompt } = told(model, THREE, TAXI);
      expect(cuts[1]!.words, model.id).toMatch(/Medium close-up from behind JUNE, .*at eye level.*\. The camera holds still throughout this shot\./u);
      expect(prompt.match(/holds still/gu), model.id).toHaveLength(1);
      expect(prompt, model.id).not.toMatch(/holds still throughout\./u);
      for (const cut of [cuts[0]!, cuts[2]!]) expect(cut.words, model.id).toMatch(/Opens on a wide shot from behind JUNE, .*at hip height/u);
    }
  });

  it("says when it holds and when it moves in the film's seconds, for the window alone", () => {
    // 2 to 9 s of the shot are 3 to 10 s of the film.
    const whole = { shotId: 'sh1', from: 2, to: 9 };
    expect(cameraOf(HAPPY, whole)).toMatch(/ The camera holds still until 5 s, then moves as in the reference video until 8 s, then holds still\.$/u);
    expect(cameraOf(ROOMY, whole)).toMatch(/ The camera holds still until 5 s\. Then it [^.]*pushes forward and sinks, 6\.9 m, tilts up 18°, from 5 to 8 s\. Then it holds still\.$/u);
    // Before the move, inside it and after it: a cut knows nothing of the rest of the shot.
    expect(cameraOf(HAPPY, { shotId: 'sh1', from: 0, to: 3.5 })).toMatch(/from high above[^.]*\. The camera holds still throughout this shot\.$/u);
    expect(cameraOf(HAPPY, { shotId: 'sh1', from: 4.5, to: 6.5 })).not.toMatch(/holds still|reference video/u);
    expect(cameraOf(ROOMY, { shotId: 'sh1', from: 4.5, to: 6.5 })).toMatch(/pushes forward and sinks, \d+(?:\.\d)? m, .*, over the whole shot\.$/u);
    expect(cameraOf(HAPPY, { shotId: 'sh1', from: 7.5, to: 10 })).toMatch(/at eye level\. The camera holds still throughout this shot\.$/u);
    // At half speed the same second of the shot comes twice as late.
    expect(cameraOf(HAPPY, { shotId: 'sh1', from: 2, to: 6, speed: [{ at: 2, rate: 0.5 }] })).toMatch(/ The camera holds still until 7 s, then moves as in the reference video\.$/u);
  });

  it('keeps to whoever it is locked on, and rides what it is fixed to, in that cut', () => {
    const locked: Op[] = [...TAXI, { op: 'aim_lock', shotId: 'sh2', subjectId: 'taxi' }];
    // The cab has stopped at 5.5 s: until then the camera turns after it.
    expect(told(HAPPY, [{ shotId: 'sh2', from: 0, to: 5 }], locked).cuts[0]!.words).toContain('The camera stays in its place throughout this shot. It keeps TAXI in its aim.');
    expect(told(HAPPY, [{ shotId: 'sh2', from: 6, to: 10 }], locked).cuts[0]!.words).toContain('The camera holds still throughout this shot.');
  });
});

describe('how a cut comes in and how fast it plays', () => {
  it('says dissolves, fades and the black at the end by the seconds they take', () => {
    const { cuts } = told(ROOMY, [{ shotId: 'sh1', from: 0, to: 3, in: { kind: 'fade', s: 1 } }, { shotId: 'sh2', from: 3, to: 6, in: { kind: 'dissolve', s: 0.5 } }], TAXI, 0.5);
    expect(cuts[0]!.words).toMatch(/^Shot 1 \(0-3 s\), fading up from black over 1 s: /u);
    expect(cuts[1]!.words).toMatch(/^Shot 2 \(2\.5-5\.5 s\), dissolving in over the end of shot 1 for 0\.5 s: /u);
    expect(cuts[1]!.words).toMatch(/It goes to black over the last 0\.5 s\.$/u);
  });

  it("tells a slowed cut in the film's seconds, and at what speed it plays", () => {
    // 6 to 9 s of the shot at half speed: her walk from 6.3 to 8.3 s is on screen from 3.6 to 7.6 s.
    const half = told(ROOMY, [{ shotId: 'sh2', from: 0, to: 3 }, { shotId: 'sh1', from: 6, to: 9, speed: [{ at: 6, rate: 0.5 }] }], TAXI);
    expect(half.cuts[1]!.words).toMatch(/^Shot 2 \(3-9 s\), in slow motion, 0\.5 of real speed: /u);
    expect(half.cuts[1]!.words).toMatch(/3\.6 to 7\.6 s, JUNE walks/u);
    const ramp = told(ROOMY, [{ shotId: 'sh1', from: 0, to: 4, speed: [{ at: 1, rate: 1 }, { at: 2, rate: 0.5 }] }], TAXI);
    expect(ramp.cuts[0]!.words).toMatch(/, the speed changing: real speed at 1 s, 0\.5 of real speed at 2\.4 s: /u);
  });
});

describe('what is heard in a film', () => {
  const cues = (shotId: string, list: Op[]): Op => ({ op: 'set_cues', shotId, cues: list.map((cue, index) => ({ cueId: `c${index}`, ...cue })) });
  const audio = (cuts: LayoutFilmCut[], ...more: Op[]) => told(ROOMY, cuts, [...TAXI, ...more]);

  it("tells a line that crosses a cut once, at the film's second, though both shots hold it", () => {
    const line = { kind: 'line', by: 'june', text: 'Taxi! Over here, please!' };
    const film = audio(THREE, cues('sh1', [{ ...line, atS: 2.5 }]), cues('sh2', [{ ...line, atS: 2.5 }]));
    expect(film.parts.audio).toBe('2.5 s, JUNE: “Taxi! Over here, please!”');
    expect(film.left_out).toEqual([]);
    // Not twice where the film shows the moment again.
    expect(audio([{ shotId: 'sh1', from: 0, to: 4 }, { shotId: 'sh1', from: 2, to: 4 }], cues('sh1', [{ ...line, atS: 2.5 }])).parts.audio).toBe('2.5 s, JUNE: “Taxi! Over here, please!”');
  });

  it('moves a line to where the film shows it, and says which one no cut shows the start of', () => {
    const film = audio([{ shotId: 'sh1', from: 4, to: 8 }], cues('sh1', [{ kind: 'line', atS: 3.5, text: 'She has waited an hour for this' }, { kind: 'line', by: 'june', atS: 6, text: 'At last' }, { kind: 'line', atS: 9, text: 'Gone' }]));
    expect(film.parts.audio).toBe('2 s, JUNE: “At last”');
    expect(film.left_out).toEqual(['The line “She has waited an hour for this” begins before shot 1 does, at 3.5 s of sh1, so it is not in the prompt.']);
  });

  it('tells rain and music from where they are first heard to where they are last, across the cuts of a scene', () => {
    const rain = { kind: 'sound', atS: 0, lengthS: 10, text: 'steady rain' };
    expect(audio(THREE, cues('sh1', [rain])).parts.audio).toBe('Throughout, steady rain.');
    // Somewhere else in between, it stops and starts again.
    const room: Op[] = [{ op: 'create_scene', sceneId: 'sc2', shotId: 'sh9', name: 'Room' }];
    expect(audio([{ shotId: 'sh1', from: 0, to: 3 }, { shotId: 'sh9', from: 0, to: 3 }, { shotId: 'sh1', from: 6, to: 10 }], cues('sh1', [rain]), ...room).parts.audio).toBe('0 to 3 s, steady rain. 6 to 10 s, steady rain.');
  });
});

describe('a film from place to place', () => {
  const two: Op[] = [
    ...TAXI,
    { op: 'create_scene', sceneId: 'sc2', shotId: 'sh9', name: 'Cafe' },
    { op: 'set_environment', sceneId: 'sc2', kit: 'env.coffeeShop', lighting: 'interiorWarm' },
    { op: 'add_entity', sceneId: 'sc2', entityId: 'june2', assetId: 'person.woman', x: 0, z: 0, label: 'JUNE' },
    { op: 'set_camera', shotId: 'sh9', mark: { x: 0, y: 1.5, z: 4, panDeg: 0, tiltDeg: 0, focalLengthMm: 35 } },
  ];
  const cuts: LayoutFilmCut[] = [{ shotId: 'sh1', from: 0, to: 3 }, { shotId: 'sh9', from: 0, to: 3 }, { shotId: 'sh2', from: 3, to: 6 }];
  const picture = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;

  it('says the place again when it comes back to it, and asks how each is to look', () => {
    const film = told(ROOMY, cuts, two);
    expect(film.cuts.map(({ words: part }) => /\(\d+-\d+ s\)[^:]*: (?:June hails a taxi\. )?(An? [^.]+)\./u.exec(part)?.[1])).toEqual(['A city street', expect.stringMatching(/^An? (?!city)/u), 'A city street']);
    expect(film.cuts[2]!.words).toMatch(/Night\./u);
    const looks = film.missing.find((line) => line.startsWith('Looks:'));
    expect(looks).toMatch(/how JUNE, TAXI, the place in shot 1 and the place in shot 2 should look/u);
  });

  it('sends a picture of somebody once, whichever scene holds it, and by one name', () => {
    const film = told(HAPPY, cuts, [...two, { op: 'set_look', entityId: 'june2', generationId: picture(1), words: 'a red raincoat' }, { op: 'set_look', sceneId: 'sc2', generationId: picture(2) }]);
    expect(film.inputs.filter(({ kind }) => kind === 'image').map((input) => (input as { handle: string }).handle)).toEqual(['@june', '@place_in_shot_2']);
    expect(film.parts.looks).toMatch(/^@june is JUNE: a red raincoat\. @place_in_shot_2 is the place in shot 2\./u);
    expect(film.prompt).toContain('REFERENCES: @june is JUNE');
  });

  it("takes one who looks different in two scenes for two, by the shot's number", () => {
    const film = told(HAPPY, cuts, [...two, { op: 'set_look', entityId: 'june', words: 'a wet coat' }, { op: 'set_look', entityId: 'june2', words: 'a dry dress' }]);
    expect(film.parts.looks).toBe('JUNE: a wet coat. JUNE in shot 2: a dry dress.');
  });
});

describe('a film that is longer to tell than the model works well with', () => {
  const moment = (atS: number, weight: number, name: string): LayoutMoment => ({ atS, lengthS: 0, who: null, weight, words: `${name} happens ${'and goes on '.repeat(4)}here` });
  /** Details in every shot, and one blow in the first. */
  const provider: LayoutMomentProvider = {
    id: 'test',
    momentsOf: ({ view }) => ({
      moments: [
        ...Array.from({ length: 10 }, (_, index) => moment(index + 0.5, LAYOUT_MOMENT_WEIGHT.detail, `detail ${view.shot.id} ${index}`)),
        ...(view.shot.id === 'sh1' ? [moment(2, LAYOUT_MOMENT_WEIGHT.story, 'the blow'), moment(8, LAYOUT_MOMENT_WEIGHT.move, 'the walk')] : []),
      ],
    }),
  };
  const film = (model: LayoutHandoffModel) => buildLayoutFilmHandoff(build(THREE, TAXI), 'fm1', model, { providers: [provider] });

  it('gives up details of every cut before a move or a blow of any, and says of which shot it was', () => {
    const { prompt, left_out: left } = film({ ...ROOMY, wordsFor: () => ({ fewest: 60, most: 240 }) });
    expect(prompt).toContain('the blow happens');
    expect(prompt).toContain('the walk happens');
    // The creator's sentence and that a camera holds still are not counted: 16 words here.
    expect(words(prompt)).toBeLessThanOrEqual(240 + 16);
    expect(left.join(' ')).toMatch(/Shot 2: 3\.5 s, detail sh2 3 happens/u);
    expect(left.join(' ')).not.toMatch(/the blow|the walk/u);
    expect(prompt).not.toMatch(/Nobody moves/u);
  });

  it("holds the whole of it to what the model's provider takes, the names of its pictures written in", () => {
    const { prompt, does_not_fit: wrong } = film({ ...ROOMY, mostCharacters: 1700 });
    expect(prompt.length).toBeLessThanOrEqual(1700);
    expect(wrong.join(' ')).not.toMatch(/characters/u);
    expect(film({ ...ROOMY, mostCharacters: 300 }).does_not_fit.join(' ')).toMatch(/The prompt is \d+ characters and Muse Video 2\.0 takes 300: shorten it by \d+\./u);
  });

  it('asks a lane for what it staged by the clock of the shot', () => {
    const asked: Array<[string, number, number]> = [];
    const watching: LayoutMomentProvider = { id: 'watch', momentsOf: ({ view }) => (asked.push([view.shot.id, view.from, view.shot.duration]), { moments: [moment(7, 100, 'the crash')], missing: ['The crash at 7 s is 2 m off.'] }) };
    const { cuts, missing } = buildLayoutFilmHandoff(build([{ shotId: 'sh2', from: 0, to: 2 }, { shotId: 'sh1', from: 6, to: 9 }], TAXI), 'fm1', ROOMY, { providers: [watching] });
    // To the last frame of each cut, which is not the first of the next.
    expect(asked).toEqual([['sh2', 0, expect.closeTo(2 - 1 / 24, 6)], ['sh1', 6, expect.closeTo(9 - 1 / 24, 6)]]);
    expect(cuts[0]!.words).not.toContain('the crash');
    expect(cuts[1]!.words).toContain('3 s, the crash happens');
    // What is to be put right is put right in the shot.
    expect(missing.at(-1)).toBe('Shots 1 and 2 (seconds of sh2, sh1): The crash at 7 s is 2 m off.');
  });
});

describe('a cut that begins after things in its shot did', () => {
  const at = { x: 0, z: -4 };
  const STREET: Op[] = [
    { op: 'update_shot', shotId: 'sh1', durationS: 10 },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 0, z: 0, headingDeg: 180, label: 'JUNE' },
    { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 3, panDeg: 0, tiltDeg: 0, focalLengthMm: 35 } },
    { op: 'set_effect', sceneId: 'sc1', effectId: 'burn', kind: 'fire', at, startS: 2, sizeM: 2 },
    { op: 'set_effect', sceneId: 'sc1', effectId: 'boom', kind: 'explosion', at, startS: 5.5, sizeM: 2 },
    { op: 'give_face', entityId: 'june' },
    { op: 'perform_face', shotId: 'sh1', entityId: 'june', beats: [{ atS: 1, expression: 'sad' }, { atS: 3, expression: 'grin' }] },
    { op: 'set_focus', shotId: 'sh1', pulls: [{ atS: 1, on: 'june', overS: 0 }] },
  ];
  const doc = build([{ shotId: 'sh1', from: 0, to: 2.5 }, { shotId: 'sh1', from: 6, to: 9 }], STREET);
  const [first, second] = buildLayoutFilmHandoff(doc, 'fm1', ROOMY).cuts.map((cut) => cut.words) as [string, string];

  it('tells them as they stand: a fire that burns, a face that is on, a focus that is there', () => {
    expect(first).toMatch(/fire catches/u);
    expect(first).toMatch(/looks sad/u);
    expect(second).toMatch(/A fire burns/u);
    expect(second).toMatch(/JUNE grins widely, teeth showing/u);
    expect(second).toMatch(/The focus is on JUNE/u);
    expect(second).not.toMatch(/catches|breaks into|sad/u);
  });

  it('does not turn a head again that turned before it, and does tell one that turns in it', () => {
    const turned = [...STREET.slice(0, -2), { op: 'perform_face', shotId: 'sh1', entityId: 'june', beats: [{ atS: 1, expression: 'sad', headTurnDeg: 40 }, { atS: 7.5, expression: 'sad' }] }];
    const [, later] = buildLayoutFilmHandoff(build([{ shotId: 'sh1', from: 0, to: 2.5 }, { shotId: 'sh1', from: 6, to: 9 }], turned), 'fm1', ROOMY).cuts.map((cut) => cut.words);
    expect(later).toMatch(/JUNE looks sad/u);
    // The cut never said that it was turned, so not "back".
    expect(later).toMatch(/JUNE turns the head to the front/u);
    expect(later).not.toMatch(/to their left|to their right/u);
  });

  it('asks once who is filmed where nobody has a name, however many cuts show them', () => {
    const nameless = STREET.map((op) => ('label' in op ? { ...op, label: undefined } : op));
    const { missing } = buildLayoutFilmHandoff(build([{ shotId: 'sh1', from: 0, to: 2.5 }, { shotId: 'sh1', from: 6, to: 9 }], nameless), 'fm1', ROOMY);
    expect(missing.filter((line) => line.startsWith('Looks:'))).toEqual([expect.stringMatching(/^Looks: how the person and the place should look/u)]);
  });

  it('says of what burst before it that it is under way, and what the colours of the clip are for the whole film', () => {
    expect(second).toMatch(/An explosion bursts[^.]*, already under way/u);
    expect(filmEffectPromptWords(doc, doc.films![0]!)).toContain('the bright orange shapes are fire');
    expect(filmEffectPromptWords(doc, { ...doc.films![0]!, cuts: [{ shotId: 'sh1', from: 0, to: 1 }] })).toBe('');
  });
});

describe('a film that is longer than one run', () => {
  const onScreen = (lengths: number[], dissolves: number[] = []) => {
    let startS = 0;
    return lengths.map((lengthS, index) => {
      const cut = { number: index + 1, startS, lengthS, dissolves: dissolves.includes(index + 1) };
      startS += lengthS;
      return cut;
    });
  };
  /** Whole seconds from 3 to 15, as most models have them. */
  const RUNS = Array.from({ length: 13 }, (_, index) => index + 3);
  const shots = (runs: ReturnType<typeof filmRuns>) => runs.map(({ from_shot: from, to_shot: to }) => [from, to]);

  it('is parted at its cuts, in as few runs as will do and of about one length', () => {
    expect(shots(filmRuns(onScreen([6, 6, 6, 6]), RUNS))).toEqual([[1, 2], [3, 4]]);
    // Filled one by one, the last run would be 2 s long.
    expect(shots(filmRuns(onScreen([5, 5, 5, 2]), RUNS))).toEqual([[1, 2], [3, 4]]);
    expect(shots(filmRuns(onScreen([4, 4]), RUNS))).toEqual([[1, 2]]);
  });

  it('keeps a dissolve whole where it can', () => {
    expect(shots(filmRuns(onScreen([6, 6, 6, 5]), [...RUNS, 16, 17, 18]))).toEqual([[1, 2], [3, 4]]);
    expect(shots(filmRuns(onScreen([6, 6, 6, 5], [3]), [...RUNS, 16, 17, 18]))).toEqual([[1, 1], [2, 4]]);
  });

  // Review of the film's prompt, 14: 9 s and 3 s on a model that makes 8 s and nothing else.
  it('is made only in lengths the model has: a part that is none of them is run longer and cut off', () => {
    const parts = (lengths: number[], runs: number[], dissolves: number[] = []) => filmRuns(onScreen(lengths, dissolves), runs).map(({ at_s: at, lasts_s: lasts, run_s: run }) => [at, lasts, run]);
    expect(parts([9, 3], [8])).toEqual([[0, 8, 8], [8, 4, 8]]);
    expect(parts([8, 5, 3], [8])).toEqual([[0, 8, 8], [8, 8, 8]]);
    expect(parts([5, 5, 5], [6, 10])).toEqual([[0, 10, 10], [10, 5, 6]]);
    // Whatever it is cut like, no part is longer than the run it is made in, and together they are the film.
    let seed = 7;
    const any = (most: number) => ((seed = (seed * 48271) % 2147483647) / 2147483647) * most;
    for (let film = 0; film < 300; film++) {
      const lengths = Array.from({ length: 1 + Math.floor(any(12)) }, () => Math.round((0.3 + any(12)) * 24) / 24);
      const offered = [[8], [6, 10], [4, 6, 8], [5, 10], RUNS][film % 5]!;
      const all = parts(lengths, offered);
      const whole = lengths.reduce((sum, length) => sum + length, 0);
      expect(all.reduce((sum, [, lasts]) => sum + lasts!, 0)).toBeCloseTo(whole, 6);
      for (const [index, [at, lasts, run]] of all.entries()) {
        expect(offered).toContain(run);
        expect(lasts).toBeLessThanOrEqual(run! + 0.05);
        if (index > 0) expect(at).toBeCloseTo(all[index - 1]![0]! + all[index - 1]![1]!, 6);
      }
    }
  });

  it('is parted inside a cut only where that one is longer than a run by itself', () => {
    const runs = filmRuns(onScreen([3, 24, 3]), RUNS);
    expect(shots(runs)).toEqual([[1, 2], [2, 3]]);
    expect(runs.map(({ at_s: at, lasts_s: lasts }) => [at, lasts])).toEqual([[0, 15], [15, 15]]);
  });

  it('is told where, by the shots and the seconds, and what the first run would be set to', () => {
    const long: Op[] = [...TAXI, { op: 'update_shot', shotId: 'sh1', durationS: 40 }, { op: 'update_shot', shotId: 'sh2', durationS: 40 }];
    const model: LayoutHandoffModel = { ...HAPPY, lengths: [5, 10, 15].map((seconds) => ({ seconds, value: seconds })) };
    const film = told(model, [{ shotId: 'sh1', from: 0, to: 8 }, { shotId: 'sh2', from: 8, to: 14 }, { shotId: 'sh1', from: 14, to: 20 }, { shotId: 'sh2', from: 20, to: 24 }], long);
    expect(film.runs).toEqual([{ from_shot: 1, to_shot: 2, at_s: 0, lasts_s: 14, run_s: 15 }, { from_shot: 3, to_shot: 4, at_s: 14, lasts_s: 10, run_s: 10 }]);
    expect(film.does_not_fit).toEqual(['The film is 24 s and HappyWan makes 15 s at most in one run. Part it in 2, each a film of its own with a clip and a run of its own: shots 1 to 2 (0 to 14 s, made 15 s long and cut off after 14 s) and shots 3 to 4 (14 to 24 s).']);
    expect(film.settings.duration).toBe(15);
    // One shot longer than a run, slowed: parted at a second of the shot itself.
    const one = told(model, [{ shotId: 'sh1', from: 10, to: 20, speed: [{ at: 10, rate: 0.5 }] }], long);
    expect(one.does_not_fit[0]).toMatch(/Part it in 2, .*: shot 1 \(0 to 10 s\) and shot 1 \(10 to 20 s\)\. Shot 1 is longer than a run by itself: part it at 15 s of sh1\./u);
    // One that fits says nothing of runs.
    expect(told(model, THREE, TAXI)).not.toHaveProperty('runs');
  });

  it('is given the length its part of a longer film was: the shortest that has room for it', () => {
    const model: LayoutHandoffModel = { ...HAPPY, lengths: [4, 6, 8, 10].map((seconds) => ({ seconds, value: seconds })), clip: { ...HAPPY.clip!, minSeconds: 3, maxSeconds: 10 } };
    const long: Op[] = [...TAXI, { op: 'update_shot', shotId: 'sh2', durationS: 40 }];
    const parted = told(model, [{ shotId: 'sh2', from: 0, to: 10 }, { shotId: 'sh2', from: 20, to: 26.5 }], long);
    expect(parted.runs!.map(({ lasts_s: lasts, run_s: run }) => [lasts, run])).toEqual([[10, 10], [6.5, 8]]);
    const part = told(model, [{ shotId: 'sh2', from: 20, to: 26.5 }], long);
    expect(part.settings.duration).toBe(8);
    expect(part.does_not_fit).toEqual(['HappyWan makes no run of 6.5 s: run the film at 8 s and cut off what comes after 6.5 s, or make it 8 s long.']);
    // A shot has one length, which is changed: it is held to the nearest.
    const shot = buildLayoutHandoff(build([], [...TAXI, { op: 'update_shot', shotId: 'sh2', durationS: 10.4 }]), 'sh2', model);
    expect(shot.settings.duration).toBe(10);
  });

  it("is held to the longest clip a model takes, where its runs are longer than that", () => {
    const film = told({ ...HAPPY, clip: { ...HAPPY.clip!, maxSeconds: 6 } }, THREE, TAXI);
    expect(film.does_not_fit[0]).toMatch(/HappyWan makes 6 s at most in one run\. Part it in 2, .*: shots 1 to 2 \(0 to 6 s\) and shot 3 \(6 to 10 s\)/u);
  });

  it('answers for every video model on offer', () => {
    for (const descriptor of MODELS.filter(({ kind }) => kind === 'video')) {
      const model = layoutHandoffModel(descriptor)!;
      expect(() => told(model, THREE, TAXI), descriptor.id).not.toThrow();
    }
  });
});

describe('what is in a film that a name does not tell', () => {
  const crowd: Op[] = [
    { op: 'update_shot', shotId: 'sh1', durationS: 6 },
    { op: 'add_crowd', sceneId: 'sc1', entityId: 'fans', count: 200, arrangement: 'rows', x: 0, z: -14, headingDeg: 180, label: 'FANS' },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 0, z: 0, headingDeg: 180, label: 'JUNE' },
    { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 2, z: 9, panDeg: 0, tiltDeg: 0, focalLengthMm: 28 } },
    { op: 'create_shot', sceneId: 'sc1', shotId: 'sh2', durationS: 6 },
    { op: 'set_camera', shotId: 'sh2', mark: { x: 3, y: 2, z: 8, panDeg: 12, tiltDeg: 0, focalLengthMm: 28 } },
  ];
  const cuts: LayoutFilmCut[] = [{ shotId: 'sh1', from: 0, to: 3 }, { shotId: 'sh2', from: 0, to: 3 }, { shotId: 'sh1', from: 3, to: 6 }];

  it.each([['in words alone', ROOMY], ['beside its clip', { ...HAPPY, wordsFor: ROOMY.wordsFor, mostCharacters: 50_000 }]])('is told once, %s', (_, model) => {
    const { prompt, cuts: told3 } = told(model, cuts, crowd);
    expect(prompt.split('200 people in rows')).toHaveLength(2);
    expect(told3[0]!.words).toContain('200 people in rows');
    expect(told3[1]!.words).toContain('FANS');
  });
});
