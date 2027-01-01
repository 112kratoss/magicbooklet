// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { LayoutCue } from '@/lib/layout-cues';
import { withSpokenMouths, withStillFaces } from '@/lib/layout-face-speech';
import type { EntityState } from '@/vendor/blockout/engine/types';

// Whoever says a line of the shot moves their mouth, over the face they wear.
const scene = { entities: ['ana:person.actor', 'cam:person.actor', 'bo:person.man'].map((one) => ({ id: one.split(':')[0]!, assetId: one.split(':')[1]! })) } as never;
const state = (joints: Record<string, number> = {}) => ({ entities: ['ana', 'cam', 'bo'].map((entityId) => ({ entityId, joints }) as unknown as EntityState) });
const line = (by: string | undefined, more: Partial<LayoutCue> = {}): LayoutCue => ({ id: 'c1', kind: 'line', at: 1, length: 2, text: 'We should have left an hour ago', ...(by ? { by } : {}), ...more });
const times = Array.from({ length: 81 }, (_, index) => index / 20);
const jaws = (cues: LayoutCue[], who = 'ana', joints?: Record<string, number>) => times.map((t) => withSpokenMouths(state(joints), scene, { cues }, t).entities.find(({ entityId }) => entityId === who)!.joints?.faceJaw ?? 0);

describe('the mouth of whoever speaks', () => {
  it('opens and shuts while they say their line, and only then', () => {
    const open = jaws([line('ana')]);
    expect(Math.max(...open)).toBeGreaterThan(0.35);
    expect(Math.max(...open)).toBeLessThanOrEqual(0.45);
    times.forEach((t, index) => { if (t <= 1 || t >= 3) expect(open[index], `at ${t}`).toBe(0); });
    const shuts = open.filter((jaw, index) => jaw < 0.05 && times[index]! > 1.2 && times[index]! < 2.8);
    expect(shuts.length).toBeGreaterThan(2);
  });

  it('is nobody else’s, nor one of a person whose head is a ball, a voice over or a sound', () => {
    expect(Math.max(...jaws([line('ana')], 'cam'))).toBe(0);
    for (const cues of [[line('bo')], [line(undefined)], [line('ana', { kind: 'sound' })], []]) {
      const before = state();
      expect(withSpokenMouths(before, scene, { cues }, 1.3)).toBe(before);
    }
    expect(withSpokenMouths(state(), scene, {}, 1.3).entities).toHaveLength(3);
  });

  it('goes on over the face they wear, which is left as it is', () => {
    const open = jaws([line('ana')], 'ana', { faceJaw: 0.6, faceSmile: 1 });
    times.forEach((t, index) => { if (t <= 1 || t >= 3) expect(open[index], `at ${t}`).toBe(0.6); });
    expect(Math.max(...open)).toBeGreaterThan(0.7);
    expect(Math.max(...open)).toBeLessThan(1);
    const before = state({ faceSmile: 1 });
    expect(withSpokenMouths(before, scene, { cues: [line('ana')] }, 1.3).entities[0]!.joints).toMatchObject({ faceSmile: 1 });
    expect(before.entities[0]!.joints).toEqual({ faceSmile: 1 });
  });

  it('has words in a shout and a scream: the jaw falls part of the way back between syllables', () => {
    const fine = Array.from({ length: 401 }, (_, index) => index / 100);
    for (const held of [0.8, 1]) {
      const jaw = fine.map((t) => withSpokenMouths(state({ faceJaw: held }), scene, { cues: [line('ana')] }, t).entities[0]!.joints!.faceJaw!);
      const said = jaw.slice(115, 285);
      expect(Math.max(...said), `${held}`).toBeGreaterThanOrEqual(held);
      expect(Math.min(...said), `${held}`).toBeLessThan(held * 0.45);
      expect(said.filter((value, index) => value < held * 0.45 && said[index - 1]! >= held * 0.45).length, `${held}`).toBeGreaterThan(4);
      // It is held as before until the line, and nothing jumps as the line begins or ends.
      expect([jaw[0], jaw[100], jaw[300], jaw[400]]).toEqual([held, held, held, held]);
      expect(Math.max(...jaw.map((value, index) => Math.abs(value - (jaw[index - 1] ?? value)))), `${held}`).toBeLessThan(0.16);
    }
  });

  it('is still where only places are asked for, and the rest of the body is not', () => {
    expect(withStillFaces(state({ faceJaw: 1, faceSmile: 0.4, headY: 0.3, torsoX: 0.1 })).entities[0]!.joints).toEqual({ headY: 0.3, torsoX: 0.1 });
  });
});
