// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc, serializeLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import {
  EFFECT_KINDS,
  SCENE_PARTICLES,
  effectBoundsAt,
  effectMoment,
  effectStand,
  fogClarity,
  fogDensity,
  type EffectHost,
  type LayoutEffect,
} from '@/lib/layout-effects';
import { effectsOffTheirBlow, landedBlows, sameBlow, type SceneBlow } from '@/lib/layout-effects-blows';
import { sceneHosts } from '@/lib/layout-effects-hosts';
import { layoutShakesAt, ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { Scene } from '@/vendor/blockout/engine/types';
import { effectMoments } from '@/lib/layout-effects-moments';
import { bitNoise, bitsWanted, putEffectBits, putSceneEffects } from '@/lib/layout-effects-shape';
import { applyLayoutOps } from '@/lib/layout-ops';
import { entitiesInShot, presenceAt, presenceFault, presenceWords } from '@/lib/layout-presence';

const apply = (doc: LayoutDoc, ops: unknown[]): LayoutDoc => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const refusal = (doc: LayoutDoc, ...ops: unknown[]) => {
  const result = applyLayoutOps(doc, ops);
  if (result.ok) throw new Error('it was taken');
  return result.errors[0]!;
};
const stage = () =>
  apply(createLayoutDoc(), [
    { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 0, z: 0, label: 'June' },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'car', assetId: 'vehicle.suv', x: 6, z: 0 },
  ]);
const effectOf = (doc: LayoutDoc, id: string): LayoutEffect => doc.scenes[0]!.effects!.find((effect) => effect.id === id)!;
const nobody = () => null;

describe('when a thing is there', () => {
  it('is always, with no times', () => {
    expect(presenceAt(undefined, 3)).toBe(1);
    expect(presenceAt([], 3)).toBe(1);
  });

  it('comes at its second, over its fade, and stays', () => {
    const spans = [{ from: 6.7, fadeIn: 1.5, fadeOut: 0 }];
    expect(presenceAt(spans, 6.69)).toBe(0);
    expect(presenceAt(spans, 6.7)).toBe(0);
    expect(presenceAt(spans, 7.45)).toBeCloseTo(0.5);
    expect(presenceAt(spans, 8.2)).toBeCloseTo(1);
    expect(presenceAt(spans, 60)).toBe(1);
  });

  it('is gone at the second it goes, and there at once with no fade', () => {
    const spans = [{ from: 1, to: 3, fadeIn: 0, fadeOut: 1 }, { from: 5, fadeIn: 0, fadeOut: 0 }];
    expect([0.99, 1, 2, 2.5, 3, 4.9, 5].map((t) => Number(presenceAt(spans, t).toFixed(3)))).toEqual([0, 1, 1, 0.5, 0, 0, 1]);
    expect(presenceWords(spans, 8)).toBe('there 1-3s (fades out 1s), 5-8s');
  });

  it('says what is wrong with a list of stays', () => {
    expect(presenceFault([{ from: 3, to: 2, fadeIn: 0, fadeOut: 0 }])).toMatchObject({ index: 0 });
    expect(presenceFault([{ from: 1, to: 2, fadeIn: 0.8, fadeOut: 0.8 }])?.message).toMatch(/make them shorter/u);
    expect(presenceFault([{ from: 1, fadeIn: 0, fadeOut: 1 }])?.message).toMatch(/needs toS/u);
    expect(presenceFault([{ from: 0, fadeIn: 0, fadeOut: 0 }, { from: 4, fadeIn: 0, fadeOut: 0 }])).toMatchObject({ index: 1 });
    expect(presenceFault([{ from: 0, to: 4, fadeIn: 1, fadeOut: 1 }, { from: 4, fadeIn: 0, fadeOut: 0 }])).toBeNull();
  });
});

describe('when somebody is there in one shot', () => {
  const shot = { duration: 8, blockingTakeId: 'take' };
  const at = { x: 0, y: 0, z: 0, rotY: 0 };
  const inShot = (entities: Parameters<typeof entitiesInShot>[0]['entities'], marks: Record<string, number[]> = {}) => {
    const tracks = Object.entries(marks).map(([entityId, times]) => ({ entityId, marks: times.map((time) => ({ time })) }));
    return Object.fromEntries(entitiesInShot({ entities, blocking: [{ id: 'take', tracks }] }, shot).map((entity) => [entity.id, entity.presence]));
  };

  it('leaves a scene where everybody always is as it was, object for object', () => {
    const scene = { entities: [{ id: 'ana' }, { id: 'car' }], blocking: [] };
    expect(entitiesInShot(scene, shot)).toBe(scene.entities);
    const some = { entities: [{ id: 'ana' }, { id: 'car', presence: [{ from: 2, fadeIn: 0, fadeOut: 0 }] }], blocking: [] };
    expect(entitiesInShot(some, shot)[0]).toBe(some.entities[0]);
  });

  it('gives a rider the times of what they ride in, down a chain, with its fades', () => {
    const car = { id: 'car', presence: [{ from: 2, to: 6, fadeIn: 1, fadeOut: 0.5 }] };
    const ana = { id: 'ana', attachedTo: 'car', attachedLocal: at };
    const cat = { id: 'cat', attachedTo: 'ana', attachedLocal: at, presence: [{ from: 2.5, fadeIn: 0, fadeOut: 0 }] };
    const there = inShot([cat, ana, car]);
    expect(there.ana).toEqual(car.presence);
    expect(there.cat).toEqual([{ from: 2.5, to: 6, fadeIn: 0.5, fadeOut: 0.5 }]);
    expect(presenceAt(there.cat, 1)).toBe(0);
  });

  it('lets a rider go where their own marks take them out of it', () => {
    const car = { id: 'car', presence: [{ from: 0, to: 5, fadeIn: 0, fadeOut: 0 }] };
    const ana = { id: 'ana', attachedTo: 'car', attachedLocal: at };
    expect(inShot([ana, car], { ana: [4, 7] }).ana).toBeUndefined();
    expect(inShot([ana, car], { ana: [6, 7] }).ana).toEqual([{ from: 0, to: 5, fadeIn: 0, fadeOut: 0 }, { from: 6, fadeIn: 0, fadeOut: 0 }]);
  });

  it('takes an end at the end of the shot for no end, but for a fade, and stays that touch for one', () => {
    expect(inShot([{ id: 'ana', presence: [{ from: 4, to: 8, fadeIn: 0, fadeOut: 0 }] }]).ana).toEqual([{ from: 4, fadeIn: 0, fadeOut: 0 }]);
    const fades = [{ from: 4, to: 8, fadeIn: 0, fadeOut: 1 }];
    expect(inShot([{ id: 'ana', presence: fades }]).ana).toEqual(fades);
    expect(inShot([{ id: 'ana', presence: [{ from: 1, to: 4, fadeIn: 0, fadeOut: 0 }, { from: 4, to: 6, fadeIn: 0, fadeOut: 0 }] }]).ana).toEqual([{ from: 1, to: 6, fadeIn: 0, fadeOut: 0 }]);
  });

  it('is never there where the two are never there together', () => {
    const there = inShot([{ id: 'ana', attachedTo: 'car', attachedLocal: at, presence: [{ from: 0, to: 2, fadeIn: 0, fadeOut: 0 }] }, { id: 'car', presence: [{ from: 5, fadeIn: 0, fadeOut: 0 }] }]);
    expect([0, 1, 3, 6, 8].map((t) => presenceAt(there.ana, t))).toEqual([0, 0, 0, 0, 0]);
    expect(presenceWords(there.ana, 8)).toBe('not there at any time');
  });
});

describe('set_presence', () => {
  it('is kept beside the marks, and cleared by an empty list', () => {
    const doc = apply(stage(), [{ op: 'set_presence', entityId: 'june', spans: [{ fromS: 2, fadeInS: 0.5 }] }]);
    expect(doc.scenes[0]!.entities[0]!.presence).toEqual([{ from: 2, fadeIn: 0.5, fadeOut: 0 }]);
    const moved = apply(doc, [
      { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['june'], presetId: 'wave' },
      { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [] },
      { op: 'move_entity', entityId: 'june', x: 2 },
    ]);
    expect(moved.scenes[0]!.entities[0]!.presence).toEqual(doc.scenes[0]!.entities[0]!.presence);
    expect(serializeLayoutDoc(apply(doc, [{ op: 'set_presence', entityId: 'june', spans: [] }]))).toBe(serializeLayoutDoc(stage()));
  });

  it('refuses the set, a stay that never is, and a field it does not have', () => {
    const doc = apply(stage(), [{ op: 'set_environment', sceneId: 'sc1', kit: 'env.houseInterior' }]);
    expect(refusal(doc, { op: 'set_presence', entityId: 'sc1-kit', spans: [{ fromS: 1 }] }).message).toMatch(/whole shot/u);
    expect(refusal(doc, { op: 'set_presence', entityId: 'june', spans: [{ fromS: 3, toS: 2 }] })).toMatchObject({ path: 'spans.0' });
    expect(refusal(doc, { op: 'set_presence', entityId: 'june', spans: [{ from: 3 }] }).path).toMatch(/^spans\.0/u);
  });
});

describe('set_effect', () => {
  it('makes an effect with what is usual for its kind', () => {
    const doc = apply(stage(), [
      { op: 'set_effect', sceneId: 'sc1', effectId: 'boom', kind: 'explosion', at: { x: 4, z: -6 }, startS: 2, sizeM: 5 },
      { op: 'set_effect', effectId: 'burn', kind: 'fire', at: { entityId: 'car', part: 'middle' } },
      { op: 'set_effect', sceneId: 'sc1', effectId: 'white', kind: 'snow', strength: 1 },
    ]);
    expect(effectOf(doc, 'boom')).toMatchObject({ kind: 'explosion', at: { x: 4, y: 0, z: -6 }, start: 2, length: 2, size: 5, strength: 0.6 });
    expect(effectOf(doc, 'burn')).toMatchObject({ at: { entityId: 'car', part: 'middle' }, start: 0, size: 1.5 });
    expect(effectOf(doc, 'burn')).not.toHaveProperty('length');
    expect(effectOf(doc, 'white')).not.toHaveProperty('at');
    expect(effectOf(doc, 'white')).not.toHaveProperty('size');
    expect(validateLayoutDoc(doc)).toEqual([]);
  });

  it('changes only the fields sent, and lets null run it to the end', () => {
    const made = apply(stage(), [{ op: 'set_effect', sceneId: 'sc1', effectId: 'burn', kind: 'fire', at: { x: 1, z: 1 }, startS: 1, lengthS: 3, sizeM: 2, strength: 0.9 }]);
    const later = apply(made, [{ op: 'set_effect', effectId: 'burn', startS: 2 }]);
    expect(effectOf(later, 'burn')).toEqual({ ...effectOf(made, 'burn'), start: 2 });
    expect(effectOf(apply(later, [{ op: 'set_effect', effectId: 'burn', lengthS: null }]), 'burn')).not.toHaveProperty('length');
    // Another kind measures and lasts differently: a fire's height is not an explosion's width.
    expect(effectOf(apply(later, [{ op: 'set_effect', effectId: 'burn', kind: 'explosion' }]), 'burn')).toMatchObject({ start: 2, size: 5, length: 2, strength: 0.9 });
  });

  it('refuses what cannot be, and says what to send', () => {
    const doc = apply(stage(), [{ op: 'set_effect', sceneId: 'sc1', effectId: 'white', kind: 'snow' }]);
    expect(refusal(doc, { op: 'set_effect', effectId: 'x', kind: 'fire', at: { x: 0, z: 0 } })).toMatchObject({ path: 'sceneId' });
    expect(refusal(doc, { op: 'set_effect', sceneId: 'sc1', effectId: 'x', at: { x: 0, z: 0 } })).toMatchObject({ path: 'kind' });
    expect(refusal(doc, { op: 'set_effect', sceneId: 'sc1', effectId: 'x', kind: 'fire' })).toMatchObject({ path: 'at' });
    expect(refusal(doc, { op: 'set_effect', sceneId: 'sc1', effectId: 'x', kind: 'fire', at: { x: 0, z: 0 }, startS: 8 })).toMatchObject({ path: 'startS' });
    expect(refusal(doc, { op: 'set_effect', effectId: 'white', sizeM: 3 }).message).toMatch(/strength/u);
    expect(refusal(doc, { op: 'set_effect', effectId: 'white', at: { x: 0, z: 0 } })).toMatchObject({ path: 'at' });
    expect(refusal(doc, { op: 'set_effect', effectId: 'white' }).message).toBe('nothing to change');
    expect(refusal(doc, { op: 'set_effect', sceneId: 'sc1', effectId: 'x', kind: 'fire', at: { entityId: 'nobody' } })).toMatchObject({ path: 'at.entityId' });
  });

  it('never lets one id mean two things, whichever came first', () => {
    const doc = apply(stage(), [{ op: 'set_effect', sceneId: 'sc1', effectId: 'boom', kind: 'explosion', at: { x: 0, z: 5 } }]);
    expect(refusal(doc, { op: 'set_effect', sceneId: 'sc1', effectId: 'june', kind: 'snow' }).message).toMatch(/"june" is already used/u);
    expect(refusal(doc, { op: 'add_entity', sceneId: 'sc1', entityId: 'boom', assetId: 'person.man', x: 0, z: 3 }).message).toMatch(/"boom" is already used, by the explosion in scene "sc1"/u);
    expect(refusal(doc, { op: 'create_shot', sceneId: 'sc1', shotId: 'boom' }).message).toMatch(/by the explosion/u);
    expect(refusal(doc, { op: 'move_entity', entityId: 'boom', x: 1 }).message).toMatch(/set_effect/u);
    const twice = structuredClone(doc);
    twice.scenes[0]!.effects![0]!.id = 'june';
    expect(validateLayoutDoc(twice).map((issue) => issue.message).join()).toMatch(/used more than once/u);
  });

  it('goes with whom it is on, with remove_entity, and with the scene', () => {
    const doc = apply(stage(), [
      { op: 'set_effect', effectId: 'burn', kind: 'fire', at: { entityId: 'car' } },
      { op: 'set_effect', sceneId: 'sc1', effectId: 'white', kind: 'snow' },
    ]);
    const result = applyLayoutOps(doc, [{ op: 'remove_entity', entityId: 'car' }]);
    if (!result.ok) throw new Error('refused');
    expect(result.progress).toEqual(['Removed car, with burn']);
    expect(result.doc.scenes[0]!.effects!.map((effect) => effect.id)).toEqual(['white']);
    expect(apply(result.doc, [{ op: 'remove_entity', entityId: 'white' }]).scenes[0]).not.toHaveProperty('effects');
    expect(apply(doc, [{ op: 'reset_scene', sceneId: 'sc1' }]).scenes[0]).not.toHaveProperty('effects');
  });

  it('holds a scene to its cap and a stored document to the same rules', () => {
    const many = Array.from({ length: 24 }, (_, i) => ({ op: 'set_effect', sceneId: 'sc1', effectId: `e${i}`, kind: 'fire', at: { x: i, z: 0 } }));
    const full = apply(stage(), many);
    expect(refusal(full, { op: 'set_effect', sceneId: 'sc1', effectId: 'more', kind: 'snow' }).message).toMatch(/at most 24/u);
    const broken = structuredClone(full) as unknown as { scenes: { effects: Record<string, unknown>[] }[] };
    broken.scenes[0]!.effects[0]!.colour = 'red';
    broken.scenes[0]!.effects[1]!.at = { entityId: 'nobody', part: 'feet' };
    broken.scenes[0]!.effects[2]!.kind = 'magic';
    broken.scenes[0]!.effects[3]!.size = Infinity;
    expect(validateLayoutDoc(broken).map((issue) => issue.path)).toEqual([
      'scenes[0].effects[0].colour',
      'scenes[0].effects[1].at.entityId',
      'scenes[0].effects[2].kind',
      'scenes[0].effects[3].size',
    ]);
  });
});

describe('where an effect is and how much of it there is', () => {
  const fire: LayoutEffect = { id: 'f', kind: 'fire', at: { x: 1, y: 0, z: 2 }, start: 1, length: 4, size: 2, strength: 1, seed: 7 };

  it('comes in, goes out, and is under way at 0 s where it starts there', () => {
    expect(effectMoment(fire, 0.99).playing).toBe(false);
    expect(effectMoment(fire, 1.2).level).toBeCloseTo(0.5);
    expect(effectMoment(fire, 3).level).toBe(1);
    expect(effectMoment(fire, 4.75).level).toBeCloseTo(0.5);
    expect(effectMoment(fire, 5).playing).toBe(false);
    expect(effectMoment({ kind: 'fire', start: 0 }, 0)).toMatchObject({ playing: true, level: 1 });
  });

  it('gives a box, a colour and whether it plays, for a picture made from numbers', () => {
    const bounds = effectBoundsAt(fire, 3, nobody);
    expect(bounds).toMatchObject({ id: 'f', family: 'hot', colour: '#ff7414', playing: true, level: 1, fogDensity: 0 });
    expect(bounds.box).toEqual({ x: 1, y: 1, z: 2, halfWidth: 0.72, halfHeight: 1 });
    expect(effectBoundsAt(fire, 0, nobody)).toMatchObject({ playing: false, box: null });
    expect(effectBoundsAt({ id: 'w', kind: 'fog', start: 0, strength: 1, seed: 1 }, 1, nobody)).toMatchObject({ playing: true, box: null, fogDensity: fogDensity(1) });
  });

  it('follows whom it is on, and is not there while they are not', () => {
    const host: EffectHost = { entity: { assetId: 'person.woman', transform: { position: { x: 0, y: 0, z: 0 }, rotationY: 0, scale: 1 }, presence: [{ from: 2, fadeIn: 0, fadeOut: 0 }] }, position: { x: 9, y: 0, z: 9 } };
    const on: LayoutEffect = { ...fire, start: 0, length: undefined, at: { entityId: 'june', part: 'feet' } };
    expect(effectBoundsAt(on, 1, () => host).playing).toBe(false);
    expect(effectBoundsAt(on, 3, () => host).box).toMatchObject({ x: 9, z: 9 });
    expect(effectBoundsAt(on, 3, nobody).playing).toBe(false);
  });

  it('hides more the thicker the fog and the farther the thing', () => {
    expect(fogClarity(fogDensity(1), 5)).toBeCloseTo(0.05);
    expect(fogClarity(fogDensity(0.2), 10)).toBeGreaterThan(0.8);
  });
});

describe('the bits an effect is drawn with', () => {
  const camera = { x: 0, y: 1.6, z: 10 };
  const bitsOf = (effect: LayoutEffect, t: number, from = camera): number[][] => {
    const found: number[][] = [];
    const moment = effectMoment(effect, t);
    putEffectBits(effect, moment, { stand: effectStand({ ...effect, at: effect.at ?? { x: 0, y: 0, z: 0 } }, t, nobody), camera: from, level: moment.level, bits: bitsWanted(effect) }, (kind, x, y, z, wide, tall, colour) => found.push([kind.length, x, y, z, wide, tall, colour]));
    return found;
  };
  const one = (kind: LayoutEffect['kind'], more: Partial<LayoutEffect> = {}): LayoutEffect => ({ id: 'e', kind, start: 0, strength: 1, seed: 11, size: 4, ...more });

  it.each(['fire', 'smoke', 'explosion', 'snow', 'rain', 'dust', 'aura'] as const)('of %s are a formula of the seed and the time', (kind) => {
    const effect = one(kind, kind === 'explosion' || kind === 'dust' ? { length: 2 } : {});
    const at = bitsOf(effect, 0.8);
    bitsOf(effect, 5);
    expect(bitsOf(effect, 0.8)).toEqual(at);
    expect(bitsOf({ ...effect, seed: 12 }, 0.8)).not.toEqual(at);
    expect(bitsOf(effect, 0.9)).not.toEqual(at);
    expect(at.length).toBeGreaterThan(10);
    expect(at.length).toBeLessThanOrEqual(EFFECT_KINDS.find((each) => each.id === kind)!.particles);
    expect(at.flat().every(Number.isFinite)).toBe(true);
    expect(at.every((bit) => bit[2]! >= 0)).toBe(true);
  });

  it('stay in the box the report and the pictures are told of', () => {
    for (const kind of ['fire', 'smoke', 'explosion'] as const) {
      const effect = one(kind, { at: { x: 0, y: 0, z: 0 }, ...(kind === 'explosion' ? { length: 2 } : {}) });
      for (const t of [0.1, 0.4, 0.9]) {
        const { box } = effectBoundsAt(effect, t, nobody);
        const drawn = bitsOf(effect, t);
        const outside = drawn.filter(([, x, y, z]) => Math.abs(x! - box!.x) > box!.halfWidth * 1.1 || Math.abs(z! - box!.z) > box!.halfWidth * 1.1 || Math.abs(y! - box!.y) > box!.halfHeight * 1.15);
        // An explosion's thrown pieces leave the ball; the rest of it, and all of the others, do not.
        expect(outside.length / drawn.length, `${kind} at ${t}`).toBeLessThan(kind === 'explosion' ? 0.25 : 0.04);
      }
    }
  });

  it('of snow stay where they are when the camera moves through them', () => {
    const here = bitsOf(one('snow'), 2);
    const there = bitsOf(one('snow'), 2, { ...camera, x: 0.5 });
    const places = new Set(here.map(([, x, y, z]) => `${x!.toFixed(4)},${y!.toFixed(4)},${z!.toFixed(4)}`));
    expect(there.filter(([, x, y, z]) => places.has(`${x!.toFixed(4)},${y!.toFixed(4)},${z!.toFixed(4)}`)).length / there.length).toBeGreaterThan(0.85);
  });

  it('are spread evenly by their noise', () => {
    const drawn = Array.from({ length: 4000 }, (_, i) => bitNoise(5, i, 3));
    expect(drawn.reduce((sum, value) => sum + value, 0) / drawn.length).toBeCloseTo(0.5, 1);
    expect(new Set(drawn).size).toBeGreaterThan(3990);
  });
});

describe('effects that go somewhere, burst, or stay on somebody', () => {
  const pair = () =>
    apply(createLayoutDoc(), [
      { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 0, z: 0, label: 'June', headingDeg: 0 },
      { op: 'add_entity', sceneId: 'sc1', entityId: 'ray', assetId: 'person.man', x: 0, z: -6, label: 'Ray' },
    ]);
  const hostsOf = (doc: LayoutDoc, t = 0) => sceneHosts(doc.scenes[0]!, doc.scenes[0]!.shots[0]!, () => t);

  it('need where they go, and refuse it where they go nowhere', () => {
    const doc = pair();
    const beam = { op: 'set_effect', effectId: 'ray1', kind: 'beam', at: { entityId: 'june' } };
    expect(refusal(doc, beam)).toMatchObject({ path: 'to' });
    const made = apply(doc, [{ ...beam, to: { entityId: 'ray' } }]);
    expect(effectOf(made, 'ray1')).toMatchObject({ at: { entityId: 'june', part: 'front' }, to: { entityId: 'ray', part: 'middle' }, length: 1, size: 0.3 });
    expect(validateLayoutDoc(made)).toEqual([]);
    expect(refusal(made, { op: 'set_effect', effectId: 'ray1', to: null })).toMatchObject({ path: 'to' });
    expect(refusal(doc, { op: 'set_effect', effectId: 'x', kind: 'fire', at: { entityId: 'june' }, to: { entityId: 'ray' } }).message).toMatch(/beam, projectile, muzzle_flash, lightning/u);
    expect(refusal(doc, { op: 'set_effect', effectId: 'x', kind: 'impact_flash', at: { entityId: 'june' }, lengthS: null }).message).toMatch(/over in its own time/u);
    expect(refusal(doc, { op: 'set_effect', sceneId: 'sc1', effectId: 'x', kind: 'aura', at: { x: 0, z: 0 } }).message).toMatch(/entityId/u);
  });

  it('keep a colour of their own only where it is not the usual one', () => {
    const made = apply(pair(), [{ op: 'set_effect', effectId: 'ball', kind: 'projectile', at: { entityId: 'june' }, to: { entityId: 'ray' }, family: 'hot' }]);
    expect(effectBoundsAt(effectOf(made, 'ball'), 0.2, hostsOf(made))).toMatchObject({ family: 'hot', colour: '#ff7414' });
    expect(effectOf(apply(made, [{ op: 'set_effect', effectId: 'ball', family: 'energy' }]), 'ball')).not.toHaveProperty('family');
    expect(refusal(made, { op: 'set_effect', effectId: 'ball', family: 'earth' })).toMatchObject({ path: 'family' });
  });

  it('go when either end is removed', () => {
    const made = apply(pair(), [
      { op: 'set_effect', effectId: 'ray1', kind: 'beam', at: { entityId: 'june' }, to: { entityId: 'ray' } },
      { op: 'set_effect', effectId: 'glow', kind: 'aura', at: { entityId: 'june' } },
      { op: 'remove_entity', entityId: 'ray' },
    ]);
    expect(made.scenes[0]!.effects!.map((effect) => effect.id)).toEqual(['glow']);
    expect(validateLayoutDoc(made)).toEqual([]);
  });

  it('leave the hands of whoever faces the target, and arrive as their time ends', () => {
    const made = apply(pair(), [{ op: 'set_effect', effectId: 'ball', kind: 'projectile', at: { entityId: 'june' }, to: { entityId: 'ray' }, startS: 1, lengthS: 0.5 }]);
    const ball = effectOf(made, 'ball');
    const { line: early } = effectBoundsAt(ball, 1.02, hostsOf(made));
    const { line: late } = effectBoundsAt(ball, 1.499, hostsOf(made));
    // Heading 0 faces -Z, toward Ray: her hands are in front of her, on that side.
    expect(early!.to.z).toBeLessThan(-0.4);
    expect(early!.to.z).toBeGreaterThan(-1.2);
    expect(late!.to.z).toBeCloseTo(-6, 1);
    expect(effectBoundsAt(ball, 1.5, hostsOf(made)).playing).toBe(false);
  });

  it('start where the thrower was then, wherever they go next', () => {
    const made = apply(pair(), [
      { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: 0, z: 0, gait: 'walk' }, { time: 4, x: 8, z: 0, gait: 'walk' }] },
      { op: 'set_effect', effectId: 'ball', kind: 'projectile', at: { entityId: 'june', part: 'middle' }, to: { x: 0, y: 1, z: -6 }, startS: 1, lengthS: 2 },
    ]);
    const { place } = effectStand(effectOf(made, 'ball'), 2.5, hostsOf(made, 2.5))!;
    expect(place.x).toBeCloseTo(hostsOf(made)('june', 1)!.position.x);
    expect(hostsOf(made, 2.5)('june')!.position.x).toBeGreaterThan(place.x + 1);
  });

  it('trail behind somebody who moves, and draw nothing of somebody who stands', () => {
    const still = apply(pair(), [{ op: 'set_effect', effectId: 'streak', kind: 'trail', at: { entityId: 'june' } }]);
    const moving = apply(still, [{ op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: 0, z: 0, gait: 'walk' }, { time: 2, x: 12, z: 0, gait: 'run' }] }]);
    const drawn = (doc: LayoutDoc) => {
      const bits: number[] = [];
      putSceneEffects(doc.scenes[0]!.effects!, 1.5, { camera: { x: 0, y: 1.6, z: 12 }, hostOf: hostsOf(doc, 1.5) }, (_kind, x) => bits.push(x));
      return bits;
    };
    expect(drawn(still)).toEqual([]);
    const here = hostsOf(moving, 1.5)('june')!.position.x;
    expect(drawn(moving).length).toBeGreaterThan(20);
    expect(Math.max(...drawn(moving))).toBeLessThan(here);
  });

  it('trail from where somebody came to, and not across a jump or from where they were not', () => {
    const doc = stage();
    const run = effectOf(apply(doc, [{ op: 'set_effect', sceneId: 'sc1', effectId: 'tr', kind: 'trail', at: { entityId: 'june' }, strength: 1 }]), 'tr');
    const june = doc.scenes[0]!.entities.find(({ id }) => id === 'june')!;
    const hosts = (xAt: (t: number) => number, presence?: EffectHost['entity']['presence']) => (t: number) => (_id: string, at = t): EffectHost => ({ entity: { ...june, presence }, position: { x: xAt(at), y: 0, z: 0 } });
    const reach = (hostOf: ReturnType<ReturnType<typeof hosts>>, t: number) => Math.max(...effectStand(run, t, hostOf)!.path.map(({ x }) => Math.abs(x - effectStand(run, t, hostOf)!.place.x)));
    // Walks, is 20 m on from one moment to the next at 4 s, and walks on.
    const jumps = hosts((t) => t + (t >= 4 ? 20 : 0));
    expect(reach(jumps(4.3), 4.3)).toBeLessThan(0.5);
    // A dash of 40 m/s is a way gone, however fast.
    const dash = hosts((t) => Math.max(0, t - 4) * 40);
    expect(reach(dash(4.5), 4.5)).toBeGreaterThan(15);
    // Away from 3 s to 4: what was before is not joined to what is after.
    const back = hosts((t) => t * 2, [{ from: 0, to: 3, fadeIn: 0, fadeOut: 0 }, { from: 4, fadeIn: 0, fadeOut: 0 }]);
    expect(reach(back(4.2), 4.2)).toBeLessThan(0.45);
  });

  it('go with the part of the body they are on, also of somebody who lies down', () => {
    const ops = (more: object) => [
      { op: 'add_entity', sceneId: 'sc1', entityId: 'bo', assetId: 'person.man', x: 3, z: 0, headingDeg: 0 },
      { op: 'set_marks', shotId: 'sh1', entityId: 'bo', marks: [{ time: 0, x: 3, z: 0, gait: 'stand', ...more }] },
      { op: 'set_effect', sceneId: 'sc1', effectId: 'burn', kind: 'fire', at: { entityId: 'bo', part: 'head' } },
    ];
    const headAt = (more: object) => {
      const scene = apply(createLayoutDoc(), ops(more)).scenes[0]!;
      return effectStand(scene.effects![0]!, 1, sceneHosts(scene, scene.shots[0]!))!.place;
    };
    expect(headAt({}).y).toBeCloseTo(1.8, 1);
    // Whoever gives no pose has them as tall as they are drawn too, not as the catalogue has them (1.78 m).
    const { scenes: [scene] } = apply(createLayoutDoc(), ops({}));
    const [bo] = scene!.entities;
    expect(effectStand(scene!.effects![0]!, 1, () => ({ entity: bo!, position: bo!.transform.position }))!.place.y).toBeCloseTo(headAt({}).y, 1);
    const lying = headAt({ gait: 'lie' });
    expect(lying.y).toBeLessThan(0.45);
    // By where the head is, and not over the feet.
    expect(Math.hypot(lying.x - 3, lying.z)).toBeGreaterThan(0.5);
  });

  it('leave dust where it was kicked up, and do not carry it along', () => {
    const doc = apply(pair(), [
      { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: 0, z: 0, gait: 'run' }, { time: 2, x: 12, z: 0, gait: 'run' }] },
      { op: 'set_effect', effectId: 'dust1', kind: 'trail', at: { entityId: 'june', part: 'feet' }, family: 'earth' },
    ]);
    const places = (t: number) => {
      const found = new Set<string>();
      putSceneEffects(doc.scenes[0]!.effects!, t, { camera: { x: 0, y: 1.6, z: 12 }, hostOf: hostsOf(doc, t) }, (_kind, x) => found.add(x.toFixed(3)));
      return found;
    };
    const [now, next] = [places(1.4), places(1.4 + 1 / 30)];
    expect(now.size).toBeGreaterThan(10);
    expect([...next].filter((x) => now.has(x)).length / next.size).toBeGreaterThan(0.8);
  });

  it('stand an aura behind them as the camera sees them, a little taller than they are', () => {
    const made = apply(pair(), [{ op: 'set_effect', effectId: 'glow', kind: 'aura', at: { entityId: 'june' } }]);
    expect(effectOf(made, 'glow').size).toBeGreaterThan(1.9);
    for (const z of [10, -10]) {
      const depths: number[] = [];
      putSceneEffects(made.scenes[0]!.effects!, 1, { camera: { x: 0, y: 1.6, z }, hostOf: hostsOf(made, 1) }, (_kind, _x, _y, at) => depths.push(at));
      expect(depths.length).toBeGreaterThan(40);
      expect(depths.every((at) => Math.sign(at) === -Math.sign(z))).toBe(true);
    }
  });

  it('are all the same drawing twice, inside their caps, and above the ground they stand on', () => {
    const made = apply(
      pair(),
      EFFECT_KINDS.filter((kind) => !kind.weather).map((kind) => ({
        op: 'set_effect',
        effectId: `fx-${kind.id}`,
        kind: kind.id,
        at: { entityId: 'june' },
        strength: 1,
        ...('to' in kind && kind.to === 'must' ? { to: { entityId: 'ray' } } : {}),
      })),
    );
    for (const effect of made.scenes[0]!.effects!) {
      const kind = EFFECT_KINDS.find((each) => each.id === effect.kind)!;
      for (const t of [0.03, 0.11, 0.25, 0.6]) {
        const draw = () => {
          const bits: (string | number)[][] = [];
          putSceneEffects([effect], t, { camera: { x: 3, y: 1.6, z: 9 }, hostOf: hostsOf(made, t) }, (kindOfBit, x, y, z, wide, tall, colour, along) => bits.push([kindOfBit, x, y, z, wide, tall, colour, along?.x ?? 0, along?.y ?? 1, along?.z ?? 0]));
          return bits;
        };
        const bits = draw();
        expect(draw(), effect.id).toEqual(bits);
        // A joint of a bolt is a bar and the ball that closes it, so it has more pieces than bits.
        expect(bits.length, effect.id).toBeLessThanOrEqual(kind.particles * (kind.id === 'lightning' ? 2.4 : 1.1) + 1);
        expect(bits.flat().every((value) => typeof value === 'string' || Number.isFinite(value)), effect.id).toBe(true);
        expect(bits.every((bit) => (bit[4] as number) > 0 && (bit[5] as number) > 0), effect.id).toBe(true);
        expect(bits.every((bit) => (bit[2] as number) > -0.3), effect.id).toBe(true);
      }
    }
  });

  it('share the scene budget when there are too many, and never pass it', () => {
    const many: LayoutEffect[] = Array.from({ length: 24 }, (_, i) => ({ id: `boom-${i}`, kind: 'explosion', at: { x: i, y: 0, z: 0 }, start: 0, length: 2, size: 5, strength: 1, seed: i }));
    const counts = { puff: 0, rod: 0, flake: 0 };
    const seen: string[] = [];
    putSceneEffects([...many, { id: 's', kind: 'snow', start: 0, strength: 1, seed: 1 }, { id: 'r', kind: 'rain', start: 0, strength: 1, seed: 2 }], 0.4, { camera: { x: 0, y: 1.6, z: 9 }, hostOf: nobody }, (kind) => counts[kind]++, (id) => seen.push(id));
    expect(counts.puff).toBeLessThanOrEqual(SCENE_PARTICLES.puffs);
    expect(counts.flake).toBeLessThanOrEqual(SCENE_PARTICLES.flakes);
    expect(seen).toEqual([...many.map((effect) => effect.id), 's', 'r']);
  });

  it('give up their share little by little as another begins, and never in one frame', () => {
    const effects: LayoutEffect[] = [
      { id: 's', kind: 'snow', start: 0, strength: 1, seed: 1 },
      { id: 'r', kind: 'rain', start: 2, strength: 1, seed: 2 },
    ];
    const snowAt = (t: number): number => {
      let [flakes, snow] = [0, 0];
      putSceneEffects(effects, t, { camera: { x: 0, y: 1.6, z: 9 }, hostOf: nobody }, () => flakes++, (id) => (id === 's' ? (snow = flakes) : 0));
      return snow;
    };
    const [before, first] = [snowAt(1.99), snowAt(2.02)];
    expect(first).toBeGreaterThan(before * 0.97);
    // Once it rains in full the snow has given way, and no frame took more than a little of it.
    const frames = Array.from({ length: 60 }, (_, i) => snowAt(2 + i / 24));
    expect(frames.at(-1)).toBeLessThan(before * 0.8);
    for (let i = 1; i < frames.length; i++) expect(frames[i - 1]! - frames[i]!).toBeLessThan(before * 0.12);
  });

  /** How many bits one effect is made of at t. */
  const count = (effect: LayoutEffect, t: number, hostOf = nobody as Parameters<typeof putSceneEffects>[2]['hostOf']): number => {
    let bits = 0;
      putSceneEffects([effect], t, { camera: { x: 0, y: 1.6, z: 9 }, hostOf }, () => bits++);
      return bits;
    };
  it('draw the smallest shockwave there may be', () => {
    expect(count({ id: 'ring', kind: 'shockwave', at: { x: 0, y: 0, z: 0 }, start: 0, length: 0.6, size: 0.1, strength: 0.6, seed: 1 }, 0.2)).toBeGreaterThan(10);
  });

  it('are as many from frame to frame in a weak trail', () => {
    const doc = apply(stage(), [
      { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: -6, z: 0, gait: 'stand' }, { time: 4, x: 6, z: 0, gait: 'run' }] },
      { op: 'set_effect', effectId: 'tail', kind: 'trail', at: { entityId: 'june' }, strength: 0.1 },
    ]);
    const tail = effectOf(doc, 'tail');
    const pieces = Array.from({ length: 24 }, (_, i) => count(tail, 2 + i / 24, hostsOf(doc, 2 + i / 24)));
    expect(Math.max(...pieces) - Math.min(...pieces)).toBeLessThanOrEqual(Math.max(2, Math.min(...pieces) * 0.15));
  });

  it('stay inside the budget of bars too, with as many bolts as a scene may have', () => {
    const bolts: LayoutEffect[] = Array.from({ length: 24 }, (_, i) => ({ id: `bolt-${i}`, kind: 'lightning', at: { x: i, y: 0, z: 0 }, start: 0, length: 2, size: 0.2, strength: 1, seed: i }));
    const counts = { puff: 0, rod: 0, flake: 0 };
    putSceneEffects(bolts, 0.02, { camera: { x: 0, y: 1.6, z: 9 }, hostOf: nobody }, (kind) => counts[kind]++);
    expect(counts.rod).toBeGreaterThan(300);
    expect(counts.rod).toBeLessThanOrEqual(SCENE_PARTICLES.rods);
    expect(counts.puff).toBeLessThanOrEqual(SCENE_PARTICLES.puffs);
  });

  it('jolt the camera where they burst, harder the bigger they are', () => {
    const boom = (size: number): LayoutEffect => ({ id: 'b', kind: 'explosion', at: { x: 0, y: 0, z: 0 }, start: 2, length: 2, size, strength: 0.6, seed: 1 });
    const { scenes: [scene] } = stage();
    const felt = (...effects: LayoutEffect[]) => layoutShakesAt({ ...scene!, effects } as Scene, scene!.shots[0]!);
    const [small, big] = felt(boom(2), boom(10));
    expect(small).toMatchObject({ time: 2, feel: 'hit' });
    expect(big!.strength).toBeGreaterThan(small!.strength);
    expect(big!.reach).toBeGreaterThan(small!.reach!);
    expect(felt({ id: 'f', kind: 'fire', at: { x: 0, y: 0, z: 0 }, start: 0, size: 2, strength: 1, seed: 1 })).toEqual([]);
    expect(layoutShakesAt(scene!, scene!.shots[0]!)).toEqual([]);
  });
});

describe('an effect put on a blow', () => {
  type Beat = { atS: number; move: string; outcome?: string; by?: string; at?: string };
  const fight = (...beats: Beat[]) => ({ op: 'perform_fight', shotId: 'sh1', beats: beats.map((beat) => ({ by: 'june', on: beat.by === 'ray' ? 'june' : 'ray', ...beat })) });
  const JAB = { atS: 1, move: 'jab', outcome: 'dodged' };
  const CROSS = { atS: 2.4, move: 'cross', outcome: 'staggers' };
  const KICK = { atS: 4, move: 'side_kick', outcome: 'blocked' };
  const fought = (...beats: Beat[]) => apply(stage(), [{ op: 'add_entity', sceneId: 'sc1', entityId: 'ray', assetId: 'person.man', x: 1.2, z: 0, label: 'Ray' }, fight(...(beats.length ? beats : [JAB, CROSS, KICK]))]);
  const put = (doc: LayoutDoc, effectId: string, atS: number, kind = 'impact_flash') => apply(doc, [{ op: 'set_effect', effectId, kind, onBlow: { by: 'june', atS } }]);
  const placeOf = (doc: LayoutDoc, id: string) => effectOf(doc, id).at as { x: number; y: number; z: number };
  const stray = (doc: LayoutDoc) => effectsOffTheirBlow(doc.scenes[0]!).map((effect) => effect.id);

  it('is at the end of the limb that strikes, and a ring lies on the ground', () => {
    const doc = fought();
    const scene = doc.scenes[0]!;
    expect(landedBlows(scene).map(({ atS, move }) => [atS, move])).toEqual([[2.4, 'cross'], [4, 'side_kick']]);
    expect(landedBlows(scene, 'ray')).toEqual([]);
    const all = put(put(put(doc, 'hit', 2.5), 'kick', 4), 'ring', 2.4, 'shockwave');
    expect(effectOf(all, 'hit')).toMatchObject({ start: 2.4, blow: { by: 'june' } });
    expect(placeOf(all, 'hit').y).toBeGreaterThan(1.4);
    expect(placeOf(all, 'kick').y).toBeLessThan(1.4);
    expect(placeOf(all, 'ring').y).toBeCloseTo(0, 2);
    expect(stray(all)).toEqual([]);
    expect(refusal(doc, { op: 'set_effect', effectId: 'x', kind: 'dust', onBlow: { by: 'june', atS: 1 } }).message).toMatch(/theirs land at 2\.4, 4 s/u);
    expect(refusal(doc, { op: 'set_effect', effectId: 'x', kind: 'dust', onBlow: { by: 'ray' } }).message).toMatch(/no blow of "ray" lands/u);
  });

  it('goes with that blow when the fight is set again', () => {
    const doc = put(fought(), 'hit', 2.4);
    const starts = (...beats: Beat[]) => effectOf(apply(doc, [fight(...beats)]), 'hit').start;
    expect(starts(JAB, { ...CROSS, atS: 3 }, { ...KICK, atS: 5 })).toBe(3);
    // One put in before it, and one taken out.
    expect(starts({ ...JAB, atS: 0.6 }, { atS: 2, move: 'hook' }, { ...CROSS, atS: 3.2 }, { ...KICK, atS: 5 })).toBe(3.2);
    expect(starts({ ...CROSS, atS: 1.5 }, KICK)).toBe(1.5);
    // The same with two operations in one batch, and the effect made in it.
    const once = apply(fought(), [{ op: 'set_effect', effectId: 'hit', kind: 'dust', onBlow: { by: 'june', atS: 2.4 } }, fight(JAB, { ...CROSS, atS: 3 }, { ...KICK, atS: 5 })]);
    expect(effectOf(once, 'hit').start).toBe(3);
  });

  /** The effects there are after a batch, and what its answer says of those that were on a blow. */
  const after = (doc: LayoutDoc, ...ops: unknown[]) => {
    const result = applyLayoutOps(doc, ops);
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    return { ids: (result.doc.scenes[0]!.effects ?? []).map((effect) => effect.id), doc: result.doc, progress: result.progress, followed: (result.followed ?? []).map(({ effectId, gone }) => [effectId, gone]) };
  };

  it('stays on its blow when its kind changes, and leaves it for a time, a place or a kind of its own', () => {
    const doc = put(fought(), 'hit', 2.4);
    const ring = after(doc, { op: 'set_effect', effectId: 'hit', kind: 'shockwave' }, fight(JAB, { ...CROSS, atS: 3 }, { ...KICK, atS: 5 }));
    expect(effectOf(ring.doc, 'hit')).toMatchObject({ kind: 'shockwave', start: 3, blow: { by: 'june' } });
    expect(placeOf(ring.doc, 'hit').y).toBeCloseTo(0, 2);
    const own = after(doc, { op: 'set_effect', effectId: 'hit', startS: 3 });
    expect(effectOf(own.doc, 'hit').blow).toBeUndefined();
    expect(own.progress[0]).toMatch(/, which is on no blow now$/u);
    expect(after(doc, { op: 'set_effect', effectId: 'hit', strength: 1 }).progress[0]).not.toMatch(/blow/u);
  });

  it('goes with a blow that goes, is dodged now, or is another move, never to another blow, and the answer says so', () => {
    const doc = put(fought(), 'hit', 2.4);
    for (const beats of [[JAB, KICK], [JAB, { ...CROSS, move: 'uppercut' }, KICK]]) {
      const { ids, followed, progress } = after(doc, fight(...beats));
      expect([ids, followed]).toEqual([[], [['hit', true]]]);
      expect(progress[0]).toMatch(/; hit \(impact_flash\) went with the blow it was on, which is there no more$/u);
    }
    const dodged = after(doc, { op: 'set_environment', sceneId: 'sc1', lighting: 'night' }, fight(JAB, { ...CROSS, outcome: 'dodged' }, KICK));
    expect(dodged.ids).toEqual([]);
    expect(dodged.progress[0]).not.toMatch(/hit/u);
    expect(dodged.progress[1]).toMatch(/; hit \(impact_flash\) went with the blow it was on, which is dodged now$/u);
    expect(validateLayoutDoc(dodged.doc)).toEqual([]);
    // One that only moved is told too, and one that did not is not.
    const later = after(doc, fight(JAB, { ...CROSS, atS: 3 }, KICK));
    expect(later.progress[0]).toMatch(/; hit \(impact_flash\) moved with its blow to 3s$/u);
    expect(after(doc, fight(JAB, CROSS, { ...KICK, atS: 5 })).followed).toEqual([]);
  });

  it('is put back on it by a later operation of the same batch, and goes with the one who strikes', () => {
    const doc = put(fought(), 'hit', 2.4);
    const again = after(doc, { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [] }, fight(JAB, { ...CROSS, atS: 3.4 }));
    expect([again.ids, again.followed]).toEqual([['hit'], [['hit', false]]]);
    expect(effectOf(again.doc, 'hit').start).toBe(3.4);
    const alone = after(doc, { op: 'remove_entity', entityId: 'june' });
    expect(alone.ids).toEqual([]);
    expect(alone.progress[0]).toMatch(/hit/u);
  });

  it('goes where the blow lands now when the fighters are moved, and stands still when nothing of it changed', () => {
    const doc = put(fought(), 'hit', 2.4);
    const moved = apply(doc, ['june', 'ray'].map((entityId) => {
      const { position } = doc.scenes[0]!.entities.find((entity) => entity.id === entityId)!.transform;
      return { op: 'move_entity', entityId, x: position.x + 3, z: position.z - 2 };
    }));
    expect(placeOf(moved, 'hit').x).toBeCloseTo(placeOf(doc, 'hit').x + 3, 2);
    expect(placeOf(moved, 'hit').z).toBeCloseTo(placeOf(doc, 'hit').z - 2, 2);
    expect(stray(moved)).toEqual([]);
    const other = apply(doc, [{ op: 'set_environment', sceneId: 'sc1', lighting: 'night' }]);
    expect(other.scenes[0]!.effects).toEqual(doc.scenes[0]!.effects);
  });

  it('is told of when its blow is out of reach, and is still on it', () => {
    const doc = put(fought(), 'hit', 2.4);
    // Only one of them is moved: the report calls it a blow that misses, and no effect can be put on it.
    const apart = apply(doc, [{ op: 'move_entity', entityId: 'ray', x: 6, z: 0 }]);
    expect(stray(apart)).toEqual(['hit']);
    expect(refusal(apart, { op: 'set_effect', effectId: 'x', kind: 'dust', onBlow: { by: 'june' } }).message).toMatch(/no blow of "june" lands/u);
    expect(effectOf(apart, 'hit')).toEqual(effectOf(doc, 'hit'));
  });

  it('is on the blow meant among many alike', () => {
    const jab = (atS: number): SceneBlow => ({ atS, by: 'june', on: 'ray', move: 'jab', at: 'head', outcome: 'lands' });
    const same = (before: number[], after: number[], at: number) => {
      const was = before.map(jab);
      return sameBlow(was, after.map(jab), was[at]!)?.atS ?? null;
    };
    expect(same([1, 2, 3], [2, 3, 4], 1)).toBe(3);
    expect(same([2], [1, 2], 0)).toBe(2);
    expect(same([1, 2, 3], [1, 3], 2)).toBe(3);
    expect(same([1, 2, 3], [1, 3], 1)).toBeNull();
    expect(same([1], [], 0)).toBeNull();
  });

  it('stays on its blow when two of them change places', () => {
    const blow = (move: 'jab' | 'cross', atS: number): SceneBlow => ({ atS, by: 'june', on: 'ray', move, at: 'head', outcome: 'lands' });
    const [jab, cross] = [blow('jab', 2), blow('cross', 3.5)];
    const now = [blow('cross', 2), blow('jab', 3.5)];
    expect([jab, cross].map((one) => sameBlow([jab, cross], now, one))).toEqual([now[1], now[0]]);
    // Two jabs left over and one to be had: it is one's, not both's.
    const was = [blow('jab', 1), blow('jab', 2), blow('cross', 3)];
    const left = [blow('cross', 1), blow('jab', 3)];
    expect(was.slice(0, 2).map((one) => sameBlow(was, left, one)).filter(Boolean)).toEqual([left[1]]);

    const beats = (first: string, second: string) => ({ op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 2, by: 'june', on: 'ray', move: first }, { atS: 3.5, by: 'june', on: 'ray', move: second }] });
    const doc = apply(stage(), [{ op: 'add_entity', sceneId: 'sc1', entityId: 'ray', assetId: 'person.man', x: 1.2, z: 0 }, beats('jab', 'cross'), { op: 'set_effect', effectId: 'hit', kind: 'impact_flash', onBlow: { by: 'june', atS: 2 } }]);
    const swapped = applyLayoutOps(doc, [beats('cross', 'jab')]);
    if (!swapped.ok) throw new Error(JSON.stringify(swapped.errors));
    expect(effectOf(swapped.doc, 'hit').start).toBe(3.5);
    expect(swapped.followed).toEqual([expect.objectContaining({ gone: false, words: 'hit (impact_flash) moved with its blow to 3.5s' })]);
  });

  it('is refused where nobody strikes, and with a place of its own', () => {
    const doc = stage();
    expect(refusal(doc, { op: 'set_effect', effectId: 'x', kind: 'impact_flash', onBlow: { by: 'june' } }).message).toMatch(/no blow of "june" lands/u);
    expect(refusal(doc, { op: 'set_effect', effectId: 'x', kind: 'impact_flash', at: { x: 0, z: 0 }, onBlow: { by: 'june' } })).toMatchObject({ path: 'onBlow' });
    expect(refusal(doc, { op: 'set_effect', effectId: 'x', kind: 'aura', onBlow: { by: 'june' } })).toMatchObject({ path: 'onBlow' });
  });
});

describe('what effects say in a prompt', () => {
  /** What the handoff gives a provider of moments of the scene's first shot. */
  const viewOf = (doc: LayoutDoc, names: Record<string, string> = {}) => {
    const [scene] = doc.scenes;
    const [shot] = scene!.shots;
    const evaluator = new ShotEvaluator(scene!, shot!);
    const at = (time: number) => evaluator.evaluate(time);
    return { scene: { ...scene!, entities: entitiesInShot(scene!, shot!) }, shot: shot!, from: 0, at, stateOf: (id: string, time: number) => at(time).entities.find((state) => state.entityId === id), seen: () => ({ inFrame: true }), nameOf: (id: string) => names[id] ?? id };
  };
  const CAMERA = { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 9, lookAt: { x: 0, y: 1.2, z: 0 }, focalLengthMm: 24 } };

  it('names who, whom and when, and who comes and goes', () => {
    const doc = apply(createLayoutDoc(), [
      { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 0, z: 0 },
      { op: 'add_entity', sceneId: 'sc1', entityId: 'ray', assetId: 'person.man', x: 0, z: -6 },
      { op: 'set_effect', effectId: 'ray1', kind: 'beam', at: { entityId: 'june' }, to: { entityId: 'ray' }, startS: 3 },
      { op: 'set_effect', sceneId: 'sc1', effectId: 'white', kind: 'snow', strength: 1 },
      { op: 'set_presence', entityId: 'ray', spans: [{ fromS: 1, fadeInS: 1 }] },
      CAMERA,
    ]);
    const { moments } = effectMoments.momentsOf({ view: viewOf(doc, { june: 'June', ray: 'Ray' }), withNumbers: false });
    expect(moments.map(({ atS, who, words }) => [atS, who, words])).toEqual([
      [0, null, 'Driving snow fills the air (white in the clip)'],
      [1, 'ray', 'Ray slowly fades into view'],
      [3, 'june', 'A glowing beam shoots from June into Ray (bright cyan in the clip)'],
    ]);
  });

  it('names nobody before they are there, and does not say they appear where one time follows on another', () => {
    const told = (...ops: unknown[]) => effectMoments.momentsOf({ view: viewOf(apply(stage(), [CAMERA, ...ops]), { june: 'June' }), withNumbers: false }).moments.map(({ atS, words }) => [atS, words]);
    const [comes, glow] = told({ op: 'set_presence', entityId: 'june', spans: [{ fromS: 5 }] }, { op: 'set_effect', effectId: 'glow', kind: 'aura', at: { entityId: 'june' } });
    expect([comes![0], glow![0]]).toEqual([5, 5]);
    expect(told({ op: 'set_presence', entityId: 'june', spans: [{ fromS: 0, toS: 3 }, { fromS: 3 }] })).toEqual([]);
  });

  it('is only of what the camera sees, and leaves the blow to the fight', () => {
    const fire = (x: number) => ({ op: 'set_effect', sceneId: 'sc1', effectId: 'burn', kind: 'fire', at: { x, z: 0 }, startS: 2, lengthS: 2 });
    const told = (...ops: unknown[]) => effectMoments.momentsOf({ view: viewOf(apply(stage(), [CAMERA, ...ops]), { june: 'June' }), withNumbers: true });
    expect(told(fire(80))).toEqual({ moments: [], unseen: true });
    expect(told(fire(1)).moments.map(({ words }) => words)).toEqual(['A fire catches, 1.5 m high']);
    expect(told()).toEqual({ moments: [] });
    const blow = told(
      { op: 'add_entity', sceneId: 'sc1', entityId: 'ray', assetId: 'person.man', x: 1.2, z: 0 },
      { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 2, by: 'june', on: 'ray', move: 'cross' }] },
      { op: 'set_effect', effectId: 'hit', kind: 'impact_flash', onBlow: { by: 'june' } },
    );
    expect(blow.moments.map(({ atS, words }) => [atS, words])).toEqual([[2, 'Orange light and sparks burst where the blow of June lands']]);
  });

  it('is a sentence for every kind', () => {
    const effects = EFFECT_KINDS.map((kind): LayoutEffect => ({ id: kind.id, kind: kind.id, start: 1, strength: 0.6, seed: 1, ...(kind.weather ? {} : { at: { entityId: 'june', part: kind.part }, size: kind.size, length: 1 }) }));
    const doc = apply(stage(), [CAMERA]);
    doc.scenes[0]!.effects = effects;
    const { moments } = effectMoments.momentsOf({ view: viewOf(doc, { june: 'June' }), withNumbers: true });
    expect(moments).toHaveLength(EFFECT_KINDS.length);
    for (const { words } of moments) expect(words).toMatch(/^[A-Z].*[^. ]$/u);
    for (const { words } of moments) expect(words).not.toMatch(/ {2}|undefined|null/u);
  });
});
