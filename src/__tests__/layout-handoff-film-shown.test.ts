// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc, LayoutFilmCut } from '@/lib/layout-doc-limits';
import { buildLayoutHandoff, type LayoutHandoffModel } from '@/lib/layout-handoff';
import { buildLayoutFilmHandoff } from '@/lib/layout-handoff-film';
import { layoutHandoffModel } from '@/lib/layout-handoff-model';
import { applyLayoutOps } from '@/lib/layout-ops';

// Review of the film's prompt, 25 December: a cut tells what its picture shows, and no more. Each case
// is the smallest that told something else.
const MODELS = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models;
const on = (id: string): LayoutHandoffModel => layoutHandoffModel(MODELS.find((model) => model.id === id)!)!;
const room = (model: LayoutHandoffModel): LayoutHandoffModel => ({ ...model, wordsFor: () => ({ fewest: 60, most: 5000 }), mostCharacters: 50_000 });
const [WORDS, CLIP] = [room(on('muse-video-2.0')), room(on('happywan'))];

type Op = Record<string, unknown>;
const doc = (ops: Op[], cuts?: LayoutFilmCut[], fadeOut?: number): LayoutDoc => {
  const result = applyLayoutOps(createLayoutDoc(), ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return cuts ? { ...result.doc, films: [{ id: 'fm1', name: 'Film', cuts, ...(fadeOut ? { fadeOut } : {}) }] } : result.doc;
};
const film = (ops: Op[], cuts: LayoutFilmCut[], model = WORDS) => buildLayoutFilmHandoff(doc(ops, cuts), 'fm1', model);
const cutsOf = (ops: Op[], cuts: LayoutFilmCut[], model = WORDS) => film(ops, cuts, model).cuts.map(({ words }) => words);
const put = (id: string, x: number, z: number, more: Op = {}): Op => ({ op: 'add_entity', sceneId: 'sc1', entityId: id, assetId: 'person.man', x, z, label: id.toUpperCase(), ...more });
const lasts = (durationS: number, shotId = 'sh1'): Op => ({ op: 'update_shot', shotId, durationS });
const camera = (x = 0, z = 7, more: Op = {}): Op => ({ op: 'set_camera', shotId: 'sh1', mark: { x, y: 1.6, z, panDeg: 0, tiltDeg: -3, focalLengthMm: 35, ...more } });

/** Two who fight, somebody 8 m off who watches, and a close view of the one who watches. */
const WATCHED: Op[] = [
  lasts(7),
  put('kai', -0.6, 0, { headingDeg: -90 }),
  put('ren', 0.6, 0, { headingDeg: 90 }),
  put('ana', 8, 0),
  camera(),
  { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 1, by: 'kai', on: 'ren', move: 'jab' }, { atS: 3, by: 'ren', on: 'kai', move: 'hook' }, { atS: 4, by: 'kai', on: 'ren', move: 'cross', outcome: 'staggers' }] },
  { op: 'create_shot', sceneId: 'sc1', shotId: 'sh2', durationS: 7 },
  { op: 'frame_subject', shotId: 'sh2', subjectIds: ['ana'], size: 'CU', angle: 'front' },
];

describe('what a cut tells is in its picture', () => {
  it('tells no blow of two who are out of it, in words alone and beside the clip', () => {
    for (const model of [WORDS, CLIP]) {
      const [fight, face] = cutsOf(WATCHED, [{ shotId: 'sh1', from: 0, to: 2 }, { shotId: 'sh2', from: 2, to: 5 }], model);
      expect(fight).toContain('KAI lands a left jab on REN');
      expect(face).not.toMatch(/KAI|REN|\bhook|\bcross/u);
      // They fight on where nobody sees them, so nor is it said that nobody moves.
      expect(face).not.toContain('Nobody moves');
    }
    const alone = buildLayoutHandoff(doc(WATCHED), 'sh2', WORDS);
    expect(alone.parts.action ?? '').not.toMatch(/KAI|REN/u);
    expect(alone.missing.join(' ')).not.toContain('with the body');
  });

  it('nor who appears, who is in focus or whom somebody walks up to, 8 m out of it', () => {
    const [away] = cutsOf(
      [lasts(6), put('june', 0, 0), put('ren', 8, 0), camera(), { op: 'set_presence', entityId: 'ren', spans: [{ fromS: 3 }] }, { op: 'set_focus', shotId: 'sh1', pulls: [{ atS: 0, on: 'ren' }] }],
      [{ shotId: 'sh1', from: 1, to: 5 }],
    );
    expect(away).not.toContain('REN');
    const walks = (camX: number) => cutsOf([lasts(6), put('june', 0, 0), put('ren', 7, 0), camera(camX), { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: 0, z: 0, gait: 'stand' }, { time: 5, x: 5.8, z: 0, gait: 'walk' }] }], [{ shotId: 'sh1', from: 0, to: 6 }])[0]!;
    expect(walks(0)).toMatch(/JUNE walks to the right/u);
    expect(walks(0)).not.toContain('REN');
    expect(walks(6)).toContain('up to REN');
  });

  it('nor up to whom somebody walks, of one the picture never has', () => {
    const goes = (ren: number, to: number) => buildLayoutHandoff(doc([lasts(6), put('june', -2, 0), put('ren', ren, 0), camera(), { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: -2, z: 0, gait: 'walk' }, { time: 6, x: to, z: 0, gait: 'walk' }] }]), 'sh1', WORDS).prompt;
    expect(goes(1.5, 0.7)).toMatch(/JUNE walks [^.]*up to REN/u);
    // He stands a step past the edge of the picture, and she stops inside it.
    expect(goes(2.8, 1.95)).toMatch(/JUNE walks [^.]*and stops/u);
    expect(goes(2.8, 1.95)).not.toContain('REN');
  });

  it('names a car that stands across the edge of the picture all through', () => {
    const { prompt } = buildLayoutHandoff(doc([lasts(5), put('june', 0.6, 0), put('taxi', -3, 0, { assetId: 'vehicle.sedan', headingDeg: 90, color: '#eab308' }), { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.4, z: 5, panDeg: 0, tiltDeg: -4, focalLengthMm: 35 } }]), 'sh1', CLIP);
    expect(prompt).toMatch(/TAXI is the yellow sedan car /u);
    expect(prompt).not.toContain('comes in later');
  });

  it('ends with the last frame it shows, not the first of the next cut', () => {
    const ops = (spans: Op[]): Op[] => [lasts(5), put('ana', -1, 0), put('kai', 1, 0), camera(), { op: 'set_presence', entityId: 'kai', spans }];
    const halves: LayoutFilmCut[] = [{ shotId: 'sh1', from: 0, to: 3 }, { shotId: 'sh1', from: 3, to: 5 }];
    for (const model of [WORDS, CLIP]) {
      expect(cutsOf(ops([{ fromS: 3 }]), halves, model)[0]).not.toContain('KAI');
      expect(cutsOf(ops([{ fromS: 0, toS: 3 }]), halves, model)[1]).not.toContain('KAI');
    }
    // What is said of the end is still said by the seconds of the cut.
    const pushes = cutsOf([lasts(6), put('ana', 0, 0), { op: 'set_camera_marks', shotId: 'sh1', marks: [{ time: 0, x: 0, y: 1.6, z: 9, panDeg: 0, tiltDeg: 0 }, { time: 1, x: 0, y: 1.6, z: 9, panDeg: 0, tiltDeg: 0 }, { time: 6, x: 0, y: 1.6, z: 4, panDeg: 0, tiltDeg: 0 }] }], [{ shotId: 'sh1', from: 0, to: 6, speed: [{ at: 0, rate: 0.5 }] }]);
    expect(pushes[0]).toMatch(/holds still until 2 s\. Then it pushes forward, 5 m, from 2 to 12 s|holds still until 2 s\. Then it slowly pushes forward, 5 m, from 2 to 12 s/u);
  });

  it('tells who crouches and who lies on the ground as that, in the first frame of a cut and of a shot', () => {
    const ops: Op[] = [
      lasts(6),
      put('kai', -1, 0),
      put('ren', 1, 0),
      camera(),
      { op: 'set_marks', shotId: 'sh1', entityId: 'kai', marks: [{ time: 0, x: -1, z: 0, gait: 'stand' }, { time: 2, x: -1, z: 0, gait: 'crouch', holdS: 4 }] },
      { op: 'set_marks', shotId: 'sh1', entityId: 'ren', marks: [{ time: 0, x: 1, z: 0, gait: 'stand' }, { time: 2, x: 1, z: 0, gait: 'fall', holdS: 4 }] },
    ];
    const [later] = cutsOf(ops, [{ shotId: 'sh1', from: 4, to: 6 }]);
    expect(later).toMatch(/KAI [^;]*crouching/u);
    expect(later).toMatch(/REN [^;.]*lying down/u);
    expect(cutsOf(ops, [{ shotId: 'sh1', from: 4, to: 6 }], CLIP)[0]).toMatch(/KAI is the [^.]*crouching/u);
  });

  it('says that somebody comes back only of one who went, and that nobody moves of nobody in mid-stride', () => {
    const passes: Op[] = [lasts(5), put('june', -3, 0), { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: -3, z: 0, gait: 'walk', easeOut: 0 }, { time: 5, x: 3.5, z: 0, gait: 'walk', easeIn: 0 }] }, camera(0, 7, { tiltDeg: 0 })];
    const [out] = cutsOf(passes, [{ shotId: 'sh1', from: 3.7, to: 4.6 }]);
    expect(out).toMatch(/JUNE walks to the right, and leaves the frame/u);
    for (const cut of [{ shotId: 'sh1', from: 1, to: 1.25 }, { shotId: 'sh1', from: 1, to: 1.25, speed: [{ at: 1, rate: 0.1 }] }]) {
      const [stride] = cutsOf(passes, [cut]);
      expect(stride).toMatch(/JUNE walks to the right/u);
      expect(stride).not.toMatch(/Nobody moves|comes back/u);
    }
    const back = cutsOf([lasts(6), put('june', 0, 0), { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: -1, z: 0, gait: 'stand' }, { time: 3, x: 1, z: 0, gait: 'walk' }, { time: 6, x: -1, z: 0, gait: 'walk' }] }, camera()], [{ shotId: 'sh1', from: 0, to: 6 }]);
    expect(back[0]).toMatch(/JUNE walks to the right, then back to the left/u);
  });
});

describe('what a cut says of the cuts round it', () => {
  it('calls a camera the camera of an earlier shot only where it stands as that one did', () => {
    const goes: Op[] = [lasts(10), put('kai', 0, 0, { headingDeg: 90 }), { op: 'set_camera_marks', shotId: 'sh1', marks: [{ time: 0, x: 0, y: 1.6, z: 5, lookAt: { x: 0, y: 1, z: 0 } }, { time: 2, x: 0, y: 1.6, z: 5, lookAt: { x: 0, y: 1, z: 0 } }, { time: 8, x: 5, y: 1.6, z: 0, lookAt: { x: 0, y: 1, z: 0 } }] }];
    const second = (from: number, to: number) => cutsOf(goes, [{ shotId: 'sh1', from: 0, to: 2 }, { shotId: 'sh1', from, to }])[1];
    expect(second(8, 10)).not.toContain('again');
    expect(second(2, 4)).toContain('the camera of shot 1 again');
    // From the same place it is another picture, looking another way or with another lens.
    const stays = (more: Op): Op[] => [lasts(10), put('kai', 0, 0), { op: 'set_camera_marks', shotId: 'sh1', marks: [{ time: 0, x: 0, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0, focalLengthMm: 24 }, { time: 3, x: 0, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0, focalLengthMm: 24 }, { time: 4, x: 0, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0, focalLengthMm: 24, ...more }] }];
    const later = (more: Op) => cutsOf(stays(more), [{ shotId: 'sh1', from: 0, to: 2 }, { shotId: 'sh1', from: 5, to: 8 }])[1];
    expect(later({})).toContain('the camera of shot 1 again');
    expect(later({ focalLengthMm: 135 })).not.toContain('again');
    expect(later({ panDeg: 40 })).not.toContain('again');
    expect(later({ tiltDeg: 30 })).not.toContain('again');
  });

  it('tells a sound as often as it is heard, and as long', () => {
    const horn = (at: number, s = 0.5) => ({ cueId: `horn-${at}`, kind: 'sound', atS: at, lengthS: s, text: 'a car horn' });
    const sounds = (cues: Op[], cuts: LayoutFilmCut[]) => film([lasts(10), put('june', 0, 0), camera(), { op: 'set_cues', shotId: 'sh1', cues }], cuts).parts.audio;
    expect(sounds([horn(1), horn(8)], [{ shotId: 'sh1', from: 0, to: 10 }])).toBe('1 to 1.5 s, a car horn. 8 to 8.5 s, a car horn.');
    expect(sounds([horn(1), horn(8)], [{ shotId: 'sh1', from: 0, to: 3 }, { shotId: 'sh1', from: 3, to: 6 }, { shotId: 'sh1', from: 6, to: 10 }])).toBe('1 to 1.5 s, a car horn. 8 to 8.5 s, a car horn.');
    // Shown twice with a silent cut between.
    expect(sounds([horn(2, 1)], [{ shotId: 'sh1', from: 1, to: 4 }, { shotId: 'sh1', from: 6, to: 8 }, { shotId: 'sh1', from: 1, to: 4 }])).toBe('1 to 2 s, a car horn. 6 to 7 s, a car horn.');
    // Rain goes on over a cut away and back.
    expect(sounds([{ cueId: 'rain', kind: 'sound', atS: 0, lengthS: 10, text: 'rain' }], [{ shotId: 'sh1', from: 0, to: 3 }, { shotId: 'sh1', from: 5, to: 8 }, { shotId: 'sh1', from: 0, to: 4 }])).toBe('Throughout, rain.');
  });

  it('goes to black before a cut that fades up from it', () => {
    const [first, second] = cutsOf([lasts(6), put('june', 0, 0), camera()], [{ shotId: 'sh1', from: 0, to: 3 }, { shotId: 'sh1', from: 3, to: 6, in: { kind: 'fade', s: 1 } }]);
    expect(first).toMatch(/It goes to black over the last 1 s\.$/u);
    expect(second).toContain('fading up from black over 1 s');
    expect(second).not.toContain('goes to black');
  });

  it('says how fast the camera goes by the clock of the film', () => {
    const push: Op[] = [lasts(6), put('ana', 0, 0), { op: 'set_camera_marks', shotId: 'sh1', marks: [{ time: 0, x: 0, y: 1.6, z: 9, panDeg: 0, tiltDeg: 0 }, { time: 1, x: 0, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0 }, { time: 6, x: 0, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0 }] }];
    expect(cutsOf(push, [{ shotId: 'sh1', from: 0, to: 1 }])[0]).toContain('quickly pushes forward, 4 m');
    expect(cutsOf(push, [{ shotId: 'sh1', from: 0, to: 1, speed: [{ at: 0, rate: 0.1 }] }])[0]).toContain('slowly pushes forward, 4 m');
  });

  it('tells a jump of the camera beside the clip too, and does not promise that there is no cut', () => {
    const jumps: Op[] = [lasts(6), put('june', 0, 0), { op: 'set_camera_marks', shotId: 'sh1', marks: [{ time: 0, x: 0, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0 }, { time: 3, x: 0, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0 }, { time: 3.02, x: 5, y: 1.6, z: 0, panDeg: 90, tiltDeg: 0 }, { time: 6, x: 5, y: 1.6, z: 0, panDeg: 90, tiltDeg: 0 }] }];
    const one = film(jumps, [{ shotId: 'sh1', from: 1, to: 5 }], CLIP);
    expect(one.cuts[0]!.words).toContain('The camera holds still until 2 s, then jumps to another place at 2 s, as a cut does, then holds still.');
    expect(one.parts.goal).toBe('One 4 s shot, with no cut but where the camera jumps at 2 s.');
    const shot = buildLayoutHandoff(doc(jumps), 'sh1', CLIP);
    expect(shot.parts.goal).toBe('One 6 s shot, with no cut but where the camera jumps at 3 s.');
    expect(shot.parts.camera).toContain('then jumps to another place at 3 s, as a cut does');
  });
});

describe('the seconds of a cut', () => {
  // Each of these passed with its rule taken out, before there was a test of it.
  it('names nobody beside the clip who is never in it, where a later look would bring them in', () => {
    const { prompt } = buildLayoutHandoff(doc([lasts(5), put('june', 0, 0), put('ren', 30, 0), camera()]), 'sh1', CLIP);
    expect(prompt).toContain('JUNE is the');
    expect(prompt).not.toContain('REN');
  });

  it('are the film’s for a jolt and for the focus, and a jolt that is over before it is not told', () => {
    const ops: Op[] = [
      lasts(8),
      put('june', -0.6, 0),
      put('ren', 0.6, 0),
      camera(),
      { op: 'set_camera_shakes', shotId: 'sh1', shakes: [{ atS: 1 }, { atS: 5 }] },
      { op: 'set_focus', shotId: 'sh1', pulls: [{ atS: 0, on: 'june' }, { atS: 6, on: 'ren', overS: 1 }] },
    ];
    const cuts: LayoutFilmCut[] = [{ shotId: 'sh1', from: 2, to: 4 }, { shotId: 'sh1', from: 4, to: 8 }];
    for (const model of [WORDS, CLIP]) {
      const [calm, jolted] = cutsOf(ops, cuts, model);
      expect(calm).toContain('The camera holds still throughout this shot. The focus is on JUNE.');
      expect(jolted).toContain('The camera stays in its place throughout this shot. The camera jolts at 3 s. The focus is on JUNE, then goes to REN from 4 to 5 s.');
    }
  });
});

describe('a fight in a cut between its blows', () => {
  const FIGHT: Op[] = [
    lasts(9),
    put('kai', -0.6, 0, { headingDeg: -90 }),
    put('ren', 0.6, 0, { headingDeg: 90 }),
    camera(),
    { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 1, by: 'kai', on: 'ren', move: 'jab' }, { atS: 3, by: 'kai', on: 'ren', move: 'cross', outcome: 'knocks_down' }, { atS: 7, by: 'ren', on: 'kai', move: 'hook' }] },
  ];

  it('is not a walk of somebody on guard, nor a pose that nobody has named', () => {
    const between = film(FIGHT, [{ shotId: 'sh1', from: 5.6, to: 6.4 }]);
    expect(between.cuts[0]!.words).not.toMatch(/KAI (?:moves|walks)/u);
    expect(between.missing.join(' ')).not.toContain('with the body');
  });

  it('tells a fall that is under way as the cut begins', () => {
    const [falls] = cutsOf(FIGHT, [{ shotId: 'sh1', from: 3.1, to: 4.1 }]);
    expect(falls).toMatch(/REN is going down from a blow/u);
    expect(cutsOf(FIGHT, [{ shotId: 'sh1', from: 5, to: 6 }])[0]).not.toContain('going down');
  });
});

describe('small untruths', () => {
  it('two people nobody has named, with looks of their own in two scenes, are told apart', () => {
    const { parts } = film(
      [
        lasts(4),
        { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: 'person.man', x: 0, z: 0 },
        camera(),
        { op: 'set_look', entityId: 'a', words: 'a red coat' },
        { op: 'create_scene', sceneId: 'sc2', shotId: 'two', name: 'Two' },
        lasts(4, 'two'),
        { op: 'add_entity', sceneId: 'sc2', entityId: 'b', assetId: 'person.man', x: 0, z: 0 },
        { op: 'set_camera', shotId: 'two', mark: { x: 0, y: 1.6, z: 7, panDeg: 0, tiltDeg: -3 } },
        { op: 'set_look', entityId: 'b', words: 'a blue suit' },
      ],
      [{ shotId: 'sh1', from: 0, to: 4 }, { shotId: 'two', from: 0, to: 4 }],
    );
    expect(parts.looks).toBe('The man: a red coat. The man in shot 2: a blue suit.');
  });

  it('nor is one who has a look taken for one of another scene who has none', () => {
    const two = (first: Op[], second: Op[]) =>
      film(
        [
          lasts(4),
          { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: 'person.man', x: 0, z: 0 },
          camera(),
          ...first,
          { op: 'create_scene', sceneId: 'sc2', shotId: 'two', name: 'Two' },
          lasts(4, 'two'),
          { op: 'add_entity', sceneId: 'sc2', entityId: 'b', assetId: 'person.man', x: 0, z: 0 },
          { op: 'set_camera', shotId: 'two', mark: { x: 0, y: 1.6, z: 7, panDeg: 0, tiltDeg: -3 } },
          ...second,
        ],
        [{ shotId: 'sh1', from: 0, to: 2 }, { shotId: 'two', from: 0, to: 4 }, { shotId: 'sh1', from: 2, to: 4 }],
      );
    const red = (entityId: string): Op => ({ op: 'set_look', entityId, words: 'a red coat' });
    expect(two([red('a')], []).parts.looks).toBe('The man in shots 1 and 3: a red coat.');
    expect(two([], [red('b')]).parts.looks).toBe('The man in shot 2: a red coat.');
    // Who looks the same may be the same, and so may two of whom nothing is said.
    for (const same of [two([red('a')], [red('b')]), two([], [])]) expect(same.prompt).not.toMatch(/man in shot/u);
  });

  it('says short things by numbers that differ, and real speed of what is as good as that', () => {
    const quick = cutsOf([lasts(4), put('june', 0, 0), camera()], [{ shotId: 'sh1', from: 0, to: 2 }, { shotId: 'sh1', from: 2, to: 2 + 1 / 24 }, { shotId: 'sh1', from: 1, to: 4, speed: [{ at: 1, rate: 1.03 }] }]);
    expect(quick[1]).toMatch(/^Shot 2 \(2-2\.04 s\)/u);
    expect(quick[2]).not.toMatch(/sped up|speed/u);
  });

  it('says of a line that the film ends before it is said', () => {
    const { loose } = film([lasts(8), put('june', 0, 0), camera(), { op: 'set_cues', shotId: 'sh1', cues: [{ cueId: 'l', kind: 'line', atS: 2.6, by: 'june', text: 'We have to go now, before they come back here' }] }], [{ shotId: 'sh1', from: 0, to: 3 }]);
    expect(loose.join(' ')).toContain('The line “We have to go now, before they come back here” takes about 4 s to say, and the film ends 0.4 s after it begins: it may be cut off.');
  });

  it('tells a face only where the cut has it in the picture, and as it is by then', () => {
    // She stands before the camera and is shocked, and walks out of the picture with that face.
    const ops: Op[] = [
      lasts(8),
      { op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.actor', x: 0, z: 0, headingDeg: 180, label: 'ANA' },
      camera(0, 2),
      { op: 'perform_face', shotId: 'sh1', entityId: 'ana', beats: [{ atS: 1, expression: 'shock' }] },
      { op: 'set_marks', shotId: 'sh1', entityId: 'ana', marks: [{ time: 0, x: 0, z: 0, gait: 'stand' }, { time: 4, x: 0, z: 0, gait: 'stand' }, { time: 6, x: 6, z: 0, gait: 'walk' }] },
    ];
    for (const model of [WORDS, CLIP]) {
      const [comes, stays, gone] = cutsOf(ops, [{ shotId: 'sh1', from: 0, to: 2 }, { shotId: 'sh1', from: 2, to: 4 }, { shotId: 'sh1', from: 6.5, to: 8 }], model);
      expect(comes).toMatch(/1 s, ANA freezes in shock/u);
      expect(stays).toMatch(/2 s, ANA is frozen in shock/u);
      expect(gone).not.toMatch(/shock/u);
    }
  });

  it('does not turn a head back that it never said was turned, and does not burst again what burst a second ago', () => {
    const turned: Op[] = [lasts(6), put('kai', 0, 0), { op: 'give_face', entityId: 'kai' }, { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: -1.6, panDeg: 180, tiltDeg: 0, focalLengthMm: 50 } }, { op: 'perform_face', shotId: 'sh1', entityId: 'kai', beats: [{ atS: 1, expression: 'neutral', headTurnDeg: 40 }, { atS: 4, expression: 'neutral', headTurnDeg: 0 }] }];
    const [back] = cutsOf(turned, [{ shotId: 'sh1', from: 3, to: 6 }]);
    expect(back).toMatch(/KAI (?:[^.]*)turns the head to the front/u);
    expect(cutsOf(turned, [{ shotId: 'sh1', from: 0, to: 6 }])[0]).toContain('turns the head back to the front');
    const burst: Op[] = [lasts(6), put('kai', 0, 0), camera(), { op: 'set_effect', sceneId: 'sc1', effectId: 'boom', kind: 'explosion', startS: 1, at: { x: 1, y: 0, z: -2 } }];
    const [after] = cutsOf(burst, [{ shotId: 'sh1', from: 2, to: 4 }]);
    expect(after).toMatch(/smoke and the last burning pieces of an explosion/iu);
    expect(after).not.toContain('bursts');
  });
});
