// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { buildLayoutHandoff, type LayoutHandoffModel } from '@/lib/layout-handoff';
import { crowdMoments } from '@/lib/layout-handoff-crowd';
import { LAYOUT_MOMENT_WEIGHT } from '@/lib/layout-handoff-moments';
import { LAYOUT_MOMENT_PROVIDERS } from '@/lib/layout-handoff-providers';
import { lengthWords, stageWords, whatItIs } from '@/lib/layout-handoff-size';
import { viewLayoutShot } from '@/lib/layout-handoff-view';
import { applyLayoutOps } from '@/lib/layout-ops';

// What a prompt says of crowds, giants, toys, built things and stages: nothing in a grey clip tells
// a model that a figure is 60 m tall, and nothing in marks or joints that a crowd cheers.
type Op = Record<string, unknown>;
const build = (...ops: Op[]): LayoutDoc => {
  const result = applyLayoutOps(createLayoutDoc(), [{ op: 'update_shot', shotId: 'sh1', durationS: 6 }, ...ops]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const camera = (x: number, y: number, z: number, lookAt: { x: number; y: number; z: number }, focalLengthMm = 35): Op => ({ op: 'set_camera', shotId: 'sh1', mark: { x, y, z, lookAt, focalLengthMm } });
const add = (entityId: string, assetId: string, x: number, z: number, more: Op = {}): Op => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x, z, ...more });
const crowd = (entityId: string, count: number, x: number, z: number, more: Op = {}): Op => ({ op: 'add_crowd', sceneId: 'sc1', entityId, count, x, z, headingDeg: 180, ...more });
const marks = (entityId: string, list: Op[]): Op => ({ op: 'set_marks', shotId: 'sh1', entityId, marks: list });
const ahead = camera(0, 2.2, 6, { x: 0, y: 1.4, z: -8 });

const WORDS: LayoutHandoffModel = {
  id: 'model', name: 'Model', lengths: [{ seconds: 6, value: 6 }], mostSecondsWithReferences: null, aspects: ['16:9'], clip: null, pictures: null, needs: null, sound: 'none',
  wordsFor: () => ({ fewest: 60, most: 400 }), mostCharacters: 5000, asSent: (prompt) => prompt,
};
const CLIP: LayoutHandoffModel = { ...WORDS, clip: { slot: 'videoReferences', minSeconds: null, maxSeconds: null, opening: 'The clip.' } };
const told = (model: LayoutHandoffModel, ...ops: Op[]) => buildLayoutHandoff(build(...ops), 'sh1', model);
const momentsOf = (...ops: Op[]) => crowdMoments.momentsOf({ view: viewLayoutShot(build(...ops), 'sh1'), withNumbers: true, footwork: [] });

describe('a crowd in a prompt', () => {
  it('is the people it is, and what they do, and not a figure that stands still', () => {
    const fans = [crowd('fans', 200, 0, -14, { doing: 'cheer', label: 'FANS', color: '#3b82f6' }), ahead];
    const { parts } = told(CLIP, ...fans);
    expect(parts.shot).toBe('FANS is the blue crowd, 200 people close together, across the whole width, facing us.');
    expect(parts.action).toBe('0 to 6 s, everyone in FANS cheers with raised arms, each in their own time.');
    const { shot } = told(WORDS, ...fans).parts;
    expect(shot).toMatch(/First frame: FANS, 200 people close together, across the whole width, facing us, about 1[0-9]0 of them in the frame, the nearest about a third of the frame's height\./u);
    // It ends as it began, which is said once.
    expect(shot).not.toContain('Last frame');
  });

  it('does what it does where it stands, and goes where it goes, one after the other', () => {
    const { parts } = told(CLIP, crowd('army', 60, 0, -40, { arrangement: 'rows', doing: 'cheer', label: 'ARMY' }), marks('army', [{ time: 0, x: 0, z: -40, gait: 'jog' }, { time: 3, x: 0, z: -26, gait: 'jog' }]), camera(0, 3, 4, { x: 0, y: 1.2, z: -30 }));
    expect(parts.shot).toContain('60 people in rows');
    expect(parts.action).toMatch(/^0 to 3 s, ARMY jogs toward us, and stops\. (?:2\.9|3|3\.1) to 6 s, everyone in ARMY cheers with raised arms, in step\.$/u);
  });

  it.each(['stand', 'sit', 'kneel'])('says of one that is told to %s how it is, and has it do nothing', (doing) => {
    const ops = [crowd('fans', 40, 0, -10, { doing, label: 'FANS' }), ahead];
    expect(momentsOf(...ops)).toEqual({ moments: [] });
    const { parts } = told(CLIP, ...ops);
    expect(parts.shot).toContain({ stand: 'facing us.', sit: 'facing us, sitting.', kneel: 'facing us, kneeling.' }[doing]);
    expect(parts.action).toBe('Nobody moves from their place.');
  });

  it('is in the picture when some of its people are, though its middle is not, and is told as unseen when none is', () => {
    const side = (x: number) => [crowd('fans', 300, x, -18, { doing: 'dance', label: 'FANS', widthM: 30, depthM: 14 }), add('ana', 'person.woman', 0, -2, { label: 'ANA' }), ahead];
    const near = told(WORDS, ...side(-19));
    expect(near.parts.shot).toMatch(/FANS, 300 people close together, (?:at the left edge|on the left) \(\d+% to \d+% across\), facing us, (?:about )?\d+ of them in the frame/u);
    expect(near.parts.action).toContain('everyone in FANS dances on the spot');
    expect(momentsOf(...side(-60))).toEqual({ moments: [], unseen: true });
    expect(told(WORDS, ...side(-60)).parts.action).toBeUndefined();
  });

  it('counts as its people among others, and is what someone comes to stand beside', () => {
    const { parts } = told(WORDS, ...Array.from({ length: 4 }, (_, index) => add(`p${index}`, 'person.man', index - 1.5, -4)), crowd('c', 25, 0, -12), add('ana', 'person.woman', 0, 0, { label: 'ANA' }), ahead);
    expect(parts.shot).toContain('29 other people in view');
    const walk = told(CLIP, crowd('fans', 100, 0, -14, { label: 'FANS', widthM: 24, depthM: 8 }), add('ana', 'person.woman', 1.5, 0, { label: 'ANA' }), marks('ana', [{ time: 0, x: 1.5, z: 0, gait: 'walk' }, { time: 5, x: 1.5, z: -9, gait: 'walk' }]), ahead);
    expect(walk.parts.action).toContain('ANA walks away from us, up to FANS');
    const short = told(CLIP, crowd('fans', 100, 0, -14, { label: 'FANS', widthM: 24, depthM: 8 }), add('ana', 'person.woman', 1.5, 0, { label: 'ANA' }), marks('ana', [{ time: 0, x: 1.5, z: 0, gait: 'walk' }, { time: 3, x: 1.5, z: -4, gait: 'walk' }]), ahead);
    expect(short.parts.action).not.toContain('FANS');
  });

  it('goes before a crowd nobody named when the prompt is too long', () => {
    const [named, plain] = momentsOf(crowd('a', 30, -6, -12, { doing: 'clap', label: 'FANS' }), crowd('b', 30, 6, -12, { doing: 'clap' }), ahead).moments;
    expect([named!.weight, plain!.weight]).toEqual([LAYOUT_MOMENT_WEIGHT.move, LAYOUT_MOMENT_WEIGHT.detail]);
    expect(LAYOUT_MOMENT_PROVIDERS).toContain(crowdMoments);
  });
});

describe('how large a thing is, in a prompt', () => {
  it('is said once, where its name does not tell it', () => {
    const giant = [add('titan', 'person.man', 10, -120, { heightM: 60, headingDeg: 180, label: 'TITAN', color: '#a855f7' }), marks('titan', [{ time: 0, x: 10, z: -120, gait: 'walk' }, { time: 6, x: 10, z: -80, gait: 'walk' }]), add('ana', 'person.woman', 0, 0, { label: 'ANA' }), camera(0, 1.6, 6, { x: 3, y: 18, z: -60 }, 20)];
    expect(told(CLIP, ...giant).parts.shot).toMatch(/^TITAN is the purple figure, 60 m tall, in the centre, facing us\. ANA is the blue figure in the centre/u);
    const { shot } = told(WORDS, ...giant).parts;
    expect(shot!.split('60 m tall')).toHaveLength(2);
    expect(shot).toMatch(/Last frame: TITAN /u);
  });

  it('is of giants, toys, dragons, shapes and built things, and of nobody else', () => {
    const { entities } = build(
      add('titan', 'person.man', 0, 0, { heightM: 60 }), add('toy', 'vehicle.sedan', 0, 0, { heightM: 0.08 }), add('drake', 'animal.dragon', 0, 0), add('wolf', 'animal.wolf', 0, 0), add('man', 'person.man', 0, 0), add('tall', 'person.man', 0, 0, { heightM: 2.1 }), add('ship', 'vehicle.ship', 0, 0),
      add('wall', 'prim.wall', 0, 0, { size: { x: 40, y: 6, z: 1 } }), { op: 'build_object', sceneId: 'sc1', entityId: 'mast', x: 0, z: 0, parts: [{ shape: 'cylinder', size: { x: 1, y: 27, z: 1 } }] },
    ).scenes[0]!;
    expect(Object.fromEntries(entities.map((entity) => [entity.id, whatItIs(entity)]))).toEqual({ titan: '60 m tall', toy: expect.stringMatching(/^\d+ cm long$/u), drake: '5 m tall', wolf: null, man: null, tall: null, ship: null, wall: '40 m long', mast: '27 m tall' });
    expect([0.004, 0.08, 0.95, 2.54, 9.96, 60.4].map(lengthWords)).toEqual(['1 cm', '8 cm', '95 cm', '2.5 m', '10 m', '60 m']);
  });

  it('is of its whole width where only that is in the picture', () => {
    const wall = [add('wall', 'prim.cube', -30, -12, { size: { x: 56, y: 8, z: 1 }, label: 'WALL' }), ahead];
    expect(told(WORDS, ...wall).parts.shot).toMatch(/WALL, 56 m long, (?:at the left edge|on the left) \(\d+% across\)/u);
  });

  it('says a dragon in the air flies, and one on the ground goes on foot', () => {
    const flight = (y: number) => told(CLIP, add('drake', 'animal.dragon', -20, -40, { y, label: 'DRAKE' }), marks('drake', [{ time: 0, x: -20, y, z: -40, gait: 'run' }, { time: 6, x: 20, y, z: -40, gait: 'run' }]), camera(0, 2, 6, { x: 0, y: y / 2, z: -40 }, 20)).parts.action;
    expect(flight(14)).toContain('DRAKE flies to the right');
    expect(flight(0)).toContain('DRAKE runs to the right');
  });

  it('asks what a built thing is where no label says it, and only where it is seen', () => {
    const mast = (x: number, more: Op = {}) => ({ op: 'build_object', sceneId: 'sc1', entityId: `m${Math.abs(x)}`, x, z: -20, parts: [{ shape: 'cylinder', size: { x: 1, y: 7, z: 1 } }], ...more });
    expect(told(WORDS, mast(3), ahead).missing.join(' ')).toContain('What is built of plain shapes in the picture (one 7 m tall, on the right): a layout holds the shapes and not what they are.');
    for (const ops of [[mast(3, { label: 'MAST' })], [mast(90)]]) expect(told(WORDS, ...ops, ahead).missing.join(' ')).not.toContain('plain shapes');
  });
});

describe('a stage in a prompt', () => {
  it('is its ground and what is behind it, or the room it is', () => {
    const words = (kit: string, more: Op = {}) => stageWords(build({ op: 'set_environment', sceneId: 'sc1', kit, ...more }).scenes[0]!.entities[0]!);
    expect(words('env.openGround', { widthM: 3000, depthM: 3000, surface: 'water', backdrop: 'mountains' })).toBe('open water with mountains in the distance');
    expect(words('env.openGround', { surface: 'sand' })).toBe('open ground of sand');
    expect(words('env.openGround', { surface: 'white' })).toBe('an open plain white floor');
    expect(words('env.room', { widthM: 12, depthM: 8, heightM: 3 })).toBe('a room 12 m by 8 m, 3 m high, with a floor of wooden boards');
    expect(words('env.forest')).toBeNull();
    expect(told(CLIP, { op: 'set_environment', sceneId: 'sc1', kit: 'env.openGround', surface: 'snow', backdrop: 'trees' }, ahead).parts.shot).toContain('The place is open ground of snow with a line of trees in the distance.');
  });
});
