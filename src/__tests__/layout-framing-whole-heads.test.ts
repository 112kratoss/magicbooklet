import { describe, expect, it } from 'vitest';

import { frameSubjectsPose, type LayoutFramingRequest } from '@/lib/layout-camera-framing';
import { createLayoutDoc } from '@/lib/layout-doc';
import { add, crownOf, headOf, mannequinRig, stagedBody } from '@/lib/layout-mannequin';
import { applyLayoutOps } from '@/lib/layout-ops';
import { ASPECT_RATIOS, verticalFov } from '@/vendor/blockout/engine/camera';
import { ShotEvaluator, drawnEnds } from '@/vendor/blockout/engine/evaluate';
import type { ShotSizeId, V3 } from '@/vendor/blockout/engine/types';

const PEOPLE = ['person.man', 'person.woman', 'person.child', 'person.elderly', 'person.actor'];
const RIVAL = [
  { op: 'add_entity', sceneId: 'sc1', entityId: 'b', assetId: 'person.man', x: 0, z: -1.2 },
  { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 1, by: 'b', on: 'a', move: 'uppercut', at: 'head', outcome: 'lands' }] },
];
const marks = (...of: object[]) => [{ op: 'set_marks', shotId: 'sh1', entityId: 'a', marks: of }];

/** Where a head is in the picture a framing makes: 1 is the top edge or the right one, -1 the other. And both ends of the body. */
function headInFrame(assetId: string, size: ShotSizeId, atS: number, ops: object[] = [], scale = 1, view: Pick<LayoutFramingRequest, 'angle' | 'height'> = {}) {
  const made = applyLayoutOps(createLayoutDoc({ docId: 'heads', name: 'Heads' }), [{ op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId, x: 0, z: 0, scale }, ...ops] as never);
  if (!made.ok) throw new Error(JSON.stringify(made.errors));
  const scene = made.doc.scenes[0]!;
  const shot = scene.shots[0]!;
  const { position, pan, tilt, focal } = frameSubjectsPose(scene, shot, { subjectIds: ['a'], size, atS, ...view });
  const halfUp = Math.tan(verticalFov(shot.camera.sensorId, focal, shot.aspect) / 2);
  const seen = (p: V3) => {
    const [x, y, z] = [p.x - position.x, p.y - position.y, p.z - position.z];
    const flat = -Math.sin(pan) * x - Math.cos(pan) * z;
    const deep = flat * Math.cos(tilt) + y * Math.sin(tilt);
    return { up: (y * Math.cos(tilt) - flat * Math.sin(tilt)) / deep / halfUp, right: (Math.cos(pan) * x - Math.sin(pan) * z) / deep / halfUp / ASPECT_RATIOS[shot.aspect] };
  };
  const entity = scene.entities.find(({ id }) => id === 'a')!;
  const state = new ShotEvaluator(scene, shot).evaluate(atS).entities.find(({ entityId }) => entityId === 'a')!;
  const middle = headOf(stagedBody(entity, state));
  const radius = mannequinRig(assetId).headR * scale;
  const ends = Object.values(drawnEnds(entity, state)).map((end) => seen(add(state.position, end)));
  return { middle: seen(middle), crown: seen({ ...middle, y: middle.y + radius }), chin: seen({ ...middle, y: middle.y - radius }), ends };
}

describe('a framing goes by what is drawn of a person', () => {
  it('has the whole head of anybody who stands in it, close to the top edge, down to a close-up', () => {
    for (const assetId of PEOPLE) {
      for (const scale of [0.5, 1, 2]) {
        for (const size of ['FS', 'MS', 'MCU', 'CU'] as const) {
          const { crown, chin } = headInFrame(assetId, size, 0, [], scale);
          const name = `${assetId} at ${scale} in ${size}`;
          expect(crown.up, name).toBeLessThanOrEqual(1);
          expect(crown.up, name).toBeGreaterThan(0.75);
          expect(chin.up, name).toBeGreaterThan(-0.6);
        }
      }
      expect(Math.abs(headInFrame(assetId, 'ECU', 0).middle.up), assetId).toBeLessThan(0.75);
    }
  });

  it('follows the head into a guard, a run, a crouch and a seat', () => {
    for (const [name, atS, ops] of [
      ['in a guard', 0.5, RIVAL],
      ['hit', 1.05, RIVAL],
      ['running', 1.3, marks({ time: 0, x: 0, z: 0, gait: 'stand' }, { time: 3, x: 0, z: -14, gait: 'run' })],
      ['crouching', 1, marks({ time: 0, x: 0, z: 0, gait: 'crouch' })],
      ['sitting', 1, marks({ time: 0, x: 0, z: 0, gait: 'sit' })],
    ] as const) {
      for (const assetId of PEOPLE) {
        for (const size of ['MS', 'MCU', 'CU'] as const) {
          const { crown, chin, middle } = headInFrame(assetId, size, atS, [...ops]);
          expect(crown.up, `${assetId} ${name} in ${size}`).toBeLessThanOrEqual(1.02);
          expect(chin.up, `${assetId} ${name} in ${size}`).toBeGreaterThan(-0.6);
          expect(Math.abs(middle.right), `${assetId} ${name} in ${size}`).toBeLessThan(0.1);
        }
      }
    }
  });

  const VIEWS = (['front', 'left', 'three_quarter_right'] as const).flatMap((angle) => (['eye', 'low', 'high'] as const).map((height) => ({ angle, height })));
  const GAITS = ['sit', 'crouch', 'lie', 'fall'] as const;

  it.each(['16:9', '1:1', '9:16'])('has the whole of somebody who sits or lies in the middle of a full shot and a wide one, in %s', (aspect) => {
    for (const gait of GAITS)
      for (const size of ['FS', 'WS'] as const)
        for (const view of VIEWS) {
          const { ends } = headInFrame('person.actor', size, 1, [{ op: 'update_shot', shotId: 'sh1', aspect }, ...marks({ time: 0, x: 0, z: 0, gait })], 1, view);
          const name = `${gait} in ${size}, ${view.angle} ${view.height}`;
          for (const { up, right } of ends) expect(Math.max(Math.abs(up), Math.abs(right)), name).toBeLessThan(1);
          // The nearer end of a body that lies along the view is seen larger, and so a little further out.
          for (const way of ['up', 'right'] as const) expect(Math.abs(ends[0]![way] + ends[1]![way]), name).toBeLessThan(0.3);
        }
  });

  it('has the head of somebody who lies across a tall frame in the picture, in every size', () => {
    for (const assetId of ['person.man', 'person.actor'])
      for (const gait of ['lie', 'fall'] as const)
        for (const size of ['MS', 'MCU', 'CU', 'ECU'] as const)
          for (const view of VIEWS) {
            const { middle, ends } = headInFrame(assetId, size, 1, [{ op: 'update_shot', shotId: 'sh1', aspect: '9:16' }, ...marks({ time: 0, x: 0, z: 0, gait })], 1, view);
            const name = `${assetId} ${gait} in ${size}, ${view.angle} ${view.height}`;
            expect(Math.max(Math.abs(middle.up), Math.abs(middle.right)), name).toBeLessThan(1);
            // All of it, where a frame that narrow can hold a head.
            if (size === 'MS' || size === 'MCU') expect(Math.max(Math.abs(ends[0]!.up), Math.abs(ends[0]!.right)), name).toBeLessThan(1);
          }
  });

  it('knows how tall the plain people are drawn, and that the one with a face is as tall as the catalogue says', () => {
    expect(crownOf('person.man')).toBeCloseTo(1.92, 2);
    expect(crownOf('person.actor')).toBeCloseTo(1.72, 2);
  });
});
