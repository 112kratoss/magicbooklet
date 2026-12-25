// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { LayoutCue } from '@/lib/layout-cues';
import { withSpokenMouths } from '@/lib/layout-face-speech';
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
    expect(Math.min(...open)).toBe(0.6);
    expect(Math.max(...open)).toBeGreaterThan(0.7);
    expect(Math.max(...open)).toBeLessThan(1);
    const before = state({ faceSmile: 1 });
    expect(withSpokenMouths(before, scene, { cues: [line('ana')] }, 1.3).entities[0]!.joints).toMatchObject({ faceSmile: 1 });
    expect(before.entities[0]!.joints).toEqual({ faceSmile: 1 });
  });
});
