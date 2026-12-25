// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { createLayoutDoc, serializeLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { buildLayoutHandoff, type LayoutHandoffModel } from '@/lib/layout-handoff';
import { layoutHandoffModel } from '@/lib/layout-handoff-model';
import { LAYOUT_MOMENT_WEIGHT, type LayoutMoment, type LayoutMomentProvider } from '@/lib/layout-handoff-moments';
import { applyLayoutOps } from '@/lib/layout-ops';

const MODELS = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models;
const on = (id: string): LayoutHandoffModel => layoutHandoffModel(MODELS.find((model) => model.id === id)!)!;
const MUSE = on('muse-video-2.0');
const HAPPY = on('happywan');

const build = (ops: unknown[]): LayoutDoc => {
  const result = applyLayoutOps(createLayoutDoc(), ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
/** The taxi shot: a cab comes down the street to a woman on the right, who walks to it. */
const TAXI: unknown[] = [
  { op: 'set_environment', sceneId: 'sc1', kit: 'env.cityStreet', lighting: 'night' },
  { op: 'update_shot', shotId: 'sh1', durationS: 10, notes: 'June hails a taxi' },
  { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 4.8, z: 2, label: 'JUNE' },
  { op: 'add_entity', sceneId: 'sc1', entityId: 'taxi', assetId: 'vehicle.sedan', x: 2, z: -14, headingDeg: 180, label: 'TAXI', color: '#e5484d' },
  { op: 'set_marks', shotId: 'sh1', entityId: 'taxi', marks: [{ time: 0, x: 2, z: -14 }, { time: 5.5, x: 2, z: 0.5 }] },
  { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: 4.8, z: 2, gait: 'stand' }, { time: 6.3, x: 4.8, z: 2, gait: 'stand' }, { time: 8.3, x: 3.4, z: 0.2, gait: 'walk' }] },
  { op: 'set_camera_marks', shotId: 'sh1', marks: [{ time: 0, x: 3.2, y: 0.9, z: 9.5, panDeg: 0, tiltDeg: 1, focalLengthMm: 32 }, { time: 10, x: 3.2, y: 0.9, z: 6.5, panDeg: 0, tiltDeg: 1, focalLengthMm: 32 }] },
];
const words = (text: string) => text.split(/\s+/u).filter(Boolean).length;

describe('a shot handed to a model that takes no clip', () => {
  const handoff = buildLayoutHandoff(build(TAXI), 'sh1', MUSE);

  it('says the shot with its numbers, in parts, no longer than the model works well with', () => {
    expect(handoff.parts.goal).toBe('June hails a taxi. One continuous 10 s shot, no cuts.');
    expect(handoff.parts.shot).toMatch(/^A city street\. First frame: JUNE on the right \(77% across\), from behind, head to toe/u);
    // How large each is when it stops, and what cuts it: the one thing a model had to guess before.
    expect(handoff.parts.action).toBe(
      "0 to 5.4 s, TAXI drives toward us, up to JUNE, and stops on the left (29% across), about half the frame's height, cut by the left edge. " +
        "6.3 to 8.3 s, JUNE walks to the left and away from us, up to TAXI, and stops in the centre (54% across), head to toe, about half the frame's height.",
    );
    // From where she stands, on the pavement: it is 0.9 m over the road.
    expect(handoff.parts.camera).toBe('Opens on a wide shot from behind JUNE, 32 mm lens, at hip height (0.7 m). The camera slowly pushes forward, 3 m, over the whole shot.');
    expect(handoff.parts.light).toBe('Night.');
    expect(words(handoff.prompt)).toBeLessThanOrEqual(MUSE.wordsFor(10).most);
    expect(handoff.prompt.split('\n').map((line) => line.split(':')[0])).toEqual(['GOAL', 'SHOT', 'ACTION', 'CAMERA', 'LIGHT']);
  });

  it('gives the run\'s settings, no input, and says the layout goes as words alone', () => {
    expect(handoff.settings).toEqual({ aspectRatio: '16:9', duration: MUSE.lengths.find(({ seconds }) => seconds === 10)!.value });
    expect(handoff.settings).not.toHaveProperty('referenceMode');
    expect(handoff.inputs).toEqual([]);
    expect(handoff.does_not_fit).toEqual(['Muse Video 2.0 takes no reference clip, so the layout reaches it only as these words.']);
  });

  it('names what words leave loose, and what the layout does not hold', () => {
    expect(handoff.loose.join(' ')).toMatch(/at the end TAXI is left of JUNE\./u);
    expect(handoff.loose.join(' ')).toMatch(/which hand/u);
    expect(handoff.missing.join(' ')).toMatch(/Looks: how JUNE, TAXI and the place should look/u);
    expect(handoff.missing.join(' ')).toMatch(/always makes sound/u);
    expect(handoff.missing.join(' ')).not.toMatch(/Goal:/u);
  });
});

describe('someone who turns back before a camera that stands still', () => {
  // 6 m to the right by 4 s, then 5 m back to the left by 8 s.
  const doc = build([
    { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.5, z: 10, panDeg: 0, tiltDeg: 0, focalLengthMm: 24 } },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: -3, z: 0, label: 'JUNE' },
    { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: -3, z: 0, gait: 'walk' }, { time: 4, x: 3, z: 0, gait: 'walk' }, { time: 8, x: -2, z: 0, gait: 'walk' }] },
  ]);

  it('is told both ways, with the numbers and, to a model that is shown the clip, without', () => {
    expect(buildLayoutHandoff(doc, 'sh1', MUSE).parts.action).toBe(
      "0 to 8 s, JUNE walks to the right, then back to the left, still moving at the end, on the left (31% across), head to toe, about a quarter of the frame's height.",
    );
    expect(buildLayoutHandoff(doc, 'sh1', on('seedance-2')).parts.action).toBe('0 to 8 s, JUNE walks to the right, then back to the left.');
  });
});

describe('a shot handed to a model that takes a clip', () => {
  const handoff = buildLayoutHandoff(build(TAXI), 'sh1', HAPPY);

  it('opens with what the clip is, says who each stand-in is, and leaves the numbers to the clip', () => {
    expect(handoff.prompt.startsWith(`${HAPPY.clip!.opening}\n\nGOAL: `)).toBe(true);
    expect(handoff.parts.shot).toBe('A city street. JUNE is the blue figure on the right, from behind. TAXI is the red sedan car left of centre, facing us.');
    expect(handoff.prompt).not.toMatch(/% across|mm lens|the frame's height|cut by|whole in frame|head to toe/u);
    // The clip is the camera's path. Words add how the picture opens, and a camera that holds still (layout-handoff-camera.test.ts).
    expect(handoff.parts.camera).toBe('Opens on a wide shot from behind JUNE, at hip height.');
    expect(handoff.inputs).toEqual([{ slot: 'videoReferences', kind: 'video', from: 'request_layout_export', shot_id: 'sh1' }]);
    expect(handoff.does_not_fit).toEqual([]);
  });

  it('says no colour where two subjects share one', () => {
    const doc = build([...TAXI, { op: 'set_label', entityId: 'taxi', label: 'TAXI', color: '#3b82f6' }]);
    expect(buildLayoutHandoff(doc, 'sh1', HAPPY).parts.shot).toMatch(/JUNE is the figure on the right.*TAXI is the sedan car/u);
  });

  it('says when the shot is longer or shorter than a clip or a run can be', () => {
    const at = (durationS: number) => buildLayoutHandoff(build([{ op: 'update_shot', shotId: 'sh1', durationS }]), 'sh1', HAPPY).does_not_fit.join(' ');
    expect(at(60)).toMatch(/clip of 45 s at most/u);
    expect(at(1)).toMatch(/clip of 2 s at least/u);
    expect(at(10)).toBe('');
  });
});

describe('what the handoff does with a shot that says little, or too much', () => {
  it('lists a goal as missing, and never makes one up', () => {
    const handoff = buildLayoutHandoff(build([]), 'sh1', MUSE);
    expect(handoff.parts.goal).toBe('One continuous 8 s shot, no cuts.');
    expect(handoff.missing[0]).toMatch(/^Goal:/u);
    expect(handoff.parts.shot).toMatch(/nobody in view/u);
    expect(handoff.parts.action).toBe('Nobody moves from their place.');
  });

  it('says that nobody moves only where that is so', () => {
    const action = (ops: unknown[]) => buildLayoutHandoff(build(ops), 'sh1', MUSE).parts.action;
    const cab = { op: 'add_entity', sceneId: 'sc1', entityId: 'cab', assetId: 'vehicle.sedan', x: 0, z: 0, label: 'CAB' };
    expect(action([cab])).toBe('Nobody moves from their place.');
    // Far behind the camera, all along: nothing to tell, and nothing to deny.
    expect(action([cab, { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.5, z: -20, panDeg: 0, tiltDeg: 0, focalLengthMm: 35 } }, { op: 'set_marks', shotId: 'sh1', entityId: 'cab', marks: [{ time: 0, x: 0, z: 0 }, { time: 6, x: 10, z: 0 }] }])).toBeUndefined();
    const dance = buildLayoutHandoff(
      build([{ op: 'stage_routine', shotId: 'sh1', kind: 'dance', idPrefix: 'd', performers: 3, x: 0, z: 0 }, { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.5, z: 9, panDeg: 0, tiltDeg: 0, focalLengthMm: 24 } }]),
      'sh1',
      MUSE,
    );
    expect(dance.parts.action).toMatch(/^0 to [78][\d.]* s, the first man, the woman and the second man move on the spot\.$/u);
    expect(dance.missing.join(' ')).toMatch(/What the first man, the woman and the second man do with the body/u);
  });

  it('says a motion is there and has no name, unless someone tells it', () => {
    const doc = build([...TAXI, { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['june'], presetId: 'wave' }].filter((op) => (op as { entityId?: string; op: string }).op !== 'set_marks'));
    expect(buildLayoutHandoff(doc, 'sh1', MUSE).missing.join(' ')).toMatch(/What JUNE does with the body/u);
    const telling: LayoutMomentProvider = { id: 'test', momentsOf: () => ({ moments: [], posesTold: ['june'], missing: ['Say whose hat it is.'] }) };
    const told = buildLayoutHandoff(doc, 'sh1', MUSE, { providers: [telling] }).missing;
    expect(told.join(' ')).not.toMatch(/with the body/u);
    expect(told).toContain('Say whose hat it is.');
  });

  it('cuts details first, keeps the story longest, and says what it cut', () => {
    const moment = (atS: number, weight: number, name: string): LayoutMoment => ({ atS, lengthS: 0, who: null, weight, words: `${name} happens ${'and goes on '.repeat(3)}here` });
    const many = [...Array.from({ length: 12 }, (_, i) => moment(i / 2, LAYOUT_MOMENT_WEIGHT.detail, `detail${i}`)), moment(2, LAYOUT_MOMENT_WEIGHT.story, 'the blow')];
    const provider: LayoutMomentProvider = { id: 'test', momentsOf: () => ({ moments: many }) };
    const handoff = buildLayoutHandoff(build(TAXI), 'sh1', MUSE, { providers: [provider] });
    expect(handoff.prompt).toContain('the blow happens');
    // Of the length the model works well with, which the creator's own note is not counted against.
    expect(words(handoff.prompt) - words('June hails a taxi')).toBeLessThanOrEqual(MUSE.wordsFor(10).most);
    expect(handoff.left_out.length).toBeGreaterThan(1);
    expect(handoff.left_out.join(' ')).not.toContain('the blow');
  });

  it("leaves no move out for the creator's own words, and never says nobody moves when it left the moves out", () => {
    const heard = Array.from({ length: 12 }, (_, i) => ({ cueId: `c${i}`, kind: i % 2 ? 'sound' : 'line', atS: i * 0.8, text: `${'one more word '.repeat(5)}here` }));
    const told = buildLayoutHandoff(build([...TAXI, { op: 'update_shot', shotId: 'sh1', notes: 'She has waited an hour. '.repeat(12).trim() }, { op: 'set_cues', shotId: 'sh1', cues: heard }]), 'sh1', MUSE);
    expect(told.parts.action).toMatch(/JUNE walks/u);
    expect(told.left_out).toEqual(['How the last frame looks.']);
    expect(told.loose.join(' ')).toMatch(/Length: the prompt is \d+ words/u);

    const tight = buildLayoutHandoff(build(TAXI), 'sh1', { ...MUSE, wordsFor: () => ({ fewest: 1, most: 10 }) });
    expect(tight.prompt).not.toMatch(/ACTION|Nobody moves/u);
    expect(tight.left_out.join(' ')).toMatch(/JUNE walks/u);
  });

  it('counts a crowd instead of telling each of them', () => {
    const crowd = Array.from({ length: 9 }, (_, i) => ({ op: 'add_entity', sceneId: 'sc1', entityId: `p${i}`, assetId: 'person.man', x: i - 4, z: -6 }));
    const doc = build([...crowd, { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 10, panDeg: 0, tiltDeg: 0, focalLengthMm: 24 } }]);
    expect(buildLayoutHandoff(doc, 'sh1', MUSE).parts.shot).toMatch(/9 other people in view/u);
  });

  it('is the same answer twice, and changes nothing of the layout', () => {
    const doc = build(TAXI);
    const before = serializeLayoutDoc(doc);
    expect(JSON.stringify(buildLayoutHandoff(doc, 'sh1', MUSE))).toBe(JSON.stringify(buildLayoutHandoff(doc, 'sh1', MUSE)));
    expect(serializeLayoutDoc(doc)).toBe(before);
  });
});

describe('a model as the handoff reads it', () => {
  it('is read off the catalog for every video model on offer, and is null for the others', () => {
    for (const descriptor of MODELS) {
      const model = layoutHandoffModel(descriptor);
      if (descriptor.kind !== 'video') {
        expect(model, descriptor.id).toBeNull();
        continue;
      }
      expect(model!.lengths.length, descriptor.id).toBeGreaterThan(0);
      expect(model!.wordsFor(8).most, descriptor.id).toBeGreaterThan(20);
      expect(() => buildLayoutHandoff(build(TAXI), 'sh1', model!), descriptor.id).not.toThrow();
    }
  });

  it('names a shape the model does not offer, and does not set one', () => {
    const narrow: LayoutHandoffModel = { ...MUSE, aspects: ['9:16'] };
    const handoff = buildLayoutHandoff(build(TAXI), 'sh1', narrow);
    expect(handoff.settings).not.toHaveProperty('aspectRatio');
    expect(handoff.does_not_fit.join(' ')).toMatch(/does not offer the shot's shape, 16:9/u);
  });
});
