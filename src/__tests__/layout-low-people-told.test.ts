// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { createLayoutDoc } from '@/lib/layout-doc';
import { buildLayoutHandoff } from '@/lib/layout-handoff';
import { layoutHandoffModel } from '@/lib/layout-handoff-model';
import { applyLayoutOps } from '@/lib/layout-ops';
import { drawnPerson } from '@/lib/layout-drawn-head';
import { add, times } from '@/lib/layout-mannequin';
import { buildLayoutShotReport, projectPoint } from '@/lib/layout-shot-report';
import { ASPECT_RATIOS } from '@/vendor/blockout/engine/camera';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';

// A framing goes to where a head is drawn: near the ground, for somebody knocked down. What the report
// and the prompt then say has to be of the same body, or a good shot is told to be an empty one.
const WORDS_ALONE = layoutHandoffModel(buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models.find(({ id }) => id === 'muse-video-2.0')!)!;
const RIVAL = [
  { op: 'add_entity', sceneId: 'sc1', entityId: 'b', assetId: 'person.man', x: 0, z: -1.2 },
  { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 1, by: 'b', on: 'a', move: 'uppercut', at: 'head', outcome: 'knocks_down' }] },
];
const gait = (gait: string) => [{ op: 'set_marks', shotId: 'sh1', entityId: 'a', marks: [{ time: 0, x: 0, z: 0, gait }] }];
const PEOPLE = ['person.man', 'person.woman', 'person.child', 'person.elderly', 'person.actor'];
const SIZES = ['MS', 'MCU', 'CU', 'ECU'] as const;
const UP_TO = { MS: 'from the waist up', MCU: 'from the chest up', CU: 'head and shoulders', ECU: 'the face filling the frame' };

/** What is said of LIN, framed at `atS`: the report's words at that second and its problems, and the prompt's two frames. */
function told(assetId: string, ops: object[], size: string, atS: number, more: { angle?: string; aspect?: string } = {}) {
  const made = applyLayoutOps(createLayoutDoc(), [
    { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId, x: 0, z: 0, label: 'LIN' },
    { op: 'update_shot', shotId: 'sh1', durationS: 6, aspect: more.aspect ?? '16:9' },
    ...ops,
    { op: 'frame_subject', shotId: 'sh1', subjectIds: ['a'], size, atS, angle: more.angle ?? 'front' },
  ]);
  if (!made.ok) throw new Error(JSON.stringify(made.errors));
  const report = buildLayoutShotReport(made.doc, 'sh1', { samples: 121 });
  const sample = report.subjects.find(({ id }) => id === 'a')!.samples.find(({ t }) => Math.abs(t - atS) < 0.026)!;
  const { shot } = buildLayoutHandoff(made.doc, 'sh1', WORDS_ALONE).parts;
  return { sample, kinds: report.problems.map(({ kind }) => kind), first: /First frame: ([^.]*)\./u.exec(shot ?? '')?.[1], last: /Last frame: ([^.]*)\./u.exec(shot ?? '')?.[1] };
}

describe('somebody who is not on their feet, in a close shot of them', () => {
  it('is in the picture, at the size that was asked for, for everybody and whether they have a face or not', () => {
    for (const assetId of PEOPLE) {
      for (const size of SIZES) {
        for (const [name, ops, atS] of [['knocked down', RIVAL, 5], ['falling', gait('fall'), 2], ['lying', gait('lie'), 2], ['crouching', gait('crouch'), 2], ['sitting', gait('sit'), 2]] as const) {
          for (const angle of ['front', 'left']) {
            const { sample, kinds } = told(assetId, [...ops], size, atS, { angle });
            expect(sample, `${assetId} ${name} in ${size} from the ${angle}`).toMatchObject({ inFrame: true, size });
            expect(kinds, `${assetId} ${name} in ${size} from the ${angle}`).not.toContain('never_in_frame');
          }
        }
      }
    }
  });

  it('is told of in the prompt: lying where they fell, and as much of them as the picture has where they sit or crouch', () => {
    for (const size of SIZES) {
      // They stand first, and the camera is where they will lie.
      expect(told('person.man', RIVAL, size, 5).last).toMatch(/^LIN in the centre \(5\d% across\), lying down$/u);
      expect(told('person.man', gait('fall'), size, 0).first).toMatch(/^LIN in the centre \(50% across\), lying down$/u);
      expect(told('person.man', gait('crouch'), size, 0).first).toBe(`LIN in the centre (50% across), facing us, crouching, ${UP_TO[size]}`);
      expect(told('person.actor', gait('sit'), size, 0).first).toBe(`LIN in the centre (50% across), facing us, sitting, ${UP_TO[size]}`);
    }
    // The whole of them is as tall in the picture as they are drawn, which is less than they stand.
    expect(told('person.man', gait('crouch'), 'WS', 0).first).toBe("LIN in the centre (50% across), facing us, crouching, head to toe, about half the frame's height");
  });

  it('is measured upright as before while they are on their feet, and looked for by the head only where that misses them', () => {
    const upright = told('person.man', [], 'CU', 0);
    expect(upright.sample).toMatchObject({ inFrame: true, size: 'CU', fill: 4.635 });
    // An older person stoops: from the side their head is not over their mark, and nor is the picture.
    for (const aspect of ['16:9', '9:16', '1:1']) {
      for (const angle of ['front', 'left', 'right', 'back']) {
        const stoops = told('person.elderly', [], 'ECU', 0, { aspect, angle });
        expect(stoops.kinds, `${aspect} ${angle}`).toEqual([]);
        expect(stoops.sample.inFrame, `${aspect} ${angle}`).toBe(true);
        expect(stoops.first, `${aspect} ${angle}`).toMatch(/^LIN .*(?:head and shoulders|the face filling the frame)$/u);
      }
    }
  });
});

describe('an extreme close-up of a face', () => {
  it('has both eyes in a tall picture, and the camera is beside the head and not in it', () => {
    for (const aspect of ['16:9', '1:1', '9:16']) {
      const { sample, kinds, first } = told('person.actor', [], 'ECU', 0, { aspect });
      expect(kinds, aspect).toEqual([]);
      expect(sample.size, aspect).toBe('ECU');
      expect(first, aspect).toBe('LIN in the centre (50% across), facing us, the face filling the frame');
    }
  });

  it('is of the eyes and the mouth from a side too, and not of the ear', () => {
    for (const aspect of ['16:9', '1:1', '9:16'] as const) {
      for (const angle of ['front', 'three_quarter_left', 'three_quarter_right', 'left', 'right']) {
        const made = applyLayoutOps(createLayoutDoc(), [
          { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: 'person.actor', x: 2, z: 1, headingDeg: 70, label: 'LIN' },
          { op: 'update_shot', shotId: 'sh1', aspect },
          { op: 'frame_subject', shotId: 'sh1', subjectIds: ['a'], size: 'ECU', angle },
        ]);
        if (!made.ok) throw new Error(JSON.stringify(made.errors));
        const [scene] = made.doc.scenes;
        const { camera, entities } = new ShotEvaluator(scene!, scene!.shots[0]!).evaluate(0);
        const { head, headRadius, ahead } = drawnPerson(scene!.entities.find(({ id }) => id === 'a')!, entities.find(({ entityId }) => entityId === 'a')!)!;
        const nose = projectPoint(camera, ASPECT_RATIOS[aspect], add(head, times(ahead, headRadius)));
        expect(Math.abs(nose.x - 0.5), `${aspect} ${angle}`).toBeLessThan(0.3);
      }
    }
  });

  it('is told to be inside somebody where the camera is in their head or their trunk', () => {
    const at = (y: number, z: number) => {
      const made = applyLayoutOps(createLayoutDoc(), [
        { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: 'person.actor', x: 0, z: 0, label: 'LIN' },
        { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y, z, lookAt: { x: 0, y, z: 3 }, focalLengthMm: 35 } },
      ]);
      if (!made.ok) throw new Error(JSON.stringify(made.errors));
      return buildLayoutShotReport(made.doc, 'sh1').problems.map(({ kind }) => kind).includes('camera_inside_object');
    };
    expect([at(1.6, -0.05), at(1.2, 0.1), at(1.6, -0.22), at(1.2, -0.28)]).toEqual([true, true, false, false]);
  });
});
