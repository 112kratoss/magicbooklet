// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { FACE_EXPRESSIONS } from '@/lib/layout-face';
import { faceMoments } from '@/lib/layout-face-moments';
import { buildLayoutHandoff } from '@/lib/layout-handoff';
import { layoutHandoffModel } from '@/lib/layout-handoff-model';
import { movementMoments } from '@/lib/layout-handoff-movement';
import { viewLayoutShot } from '@/lib/layout-handoff-view';
import { applyLayoutOps } from '@/lib/layout-ops';

// What faces put into a prompt's ACTION.
const MODELS = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models;
const MUSE = layoutHandoffModel(MODELS.find(({ id }) => id === 'muse-video-2.0')!)!;
function staged(...ops: Record<string, unknown>[]): LayoutDoc {
  const result = applyLayoutOps(createLayoutDoc(), [{ op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.actor', x: 0, z: 0, headingDeg: 180, label: 'ANA' }, ...ops]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
}
const face = (...beats: Record<string, unknown>[]) => ({ op: 'perform_face', shotId: 'sh1', entityId: 'ana', beats });
const frame = (size: string, angle = 'front') => ({ op: 'frame_subject', shotId: 'sh1', subjectIds: ['ana'], size, angle });
const asked = (doc: LayoutDoc) => ({ view: viewLayoutShot(doc, 'sh1'), withNumbers: true, footwork: [] });
const told = (doc: LayoutDoc) => faceMoments.momentsOf(asked(doc));

describe('the moments of a face', () => {
  const grin = face({ atS: 1, expression: 'grin' }, { atS: 3, expression: 'sad', strength: 0.4 });

  it('are what the shot is about where it can be read, a detail where it is small, and not told from behind', () => {
    expect(told(staged(grin, frame('CU')))).toEqual({
      moments: [
        { atS: 1, lengthS: 0, who: 'ana', words: 'ANA breaks into a wide grin, teeth showing', weight: 100 },
        { atS: 3, lengthS: 0, who: 'ana', words: 'ANA looks sad, brows lifted and mouth down, only slightly', weight: 100 },
      ],
    });
    expect(told(staged(grin, frame('EWS'))).moments.map(({ weight }) => weight)).toEqual([20, 20]);
    expect(told(staged(grin, frame('CU', 'back')))).toEqual({ moments: [], unseen: true });
  });

  it('have words for every expression', () => {
    for (const { id } of FACE_EXPRESSIONS) expect(told(staged(face({ atS: 2, expression: id }), frame('CU'))).moments[0]!.words, id).not.toMatch(/has the expression/u);
  });

  it('are in the prompt, and a face that changes is not called a body that moves on the spot', () => {
    const doc = staged(face(...Array.from({ length: 12 }, (_, index) => ({ atS: 0.4 * index, expression: index % 2 ? 'laugh' : 'angry', headTurnDeg: index % 2 ? 40 : -40 }))), frame('CU'));
    expect(movementMoments.momentsOf(asked(doc)).moments).toEqual([]);
    expect(movementMoments.momentsOf(asked(staged({ op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['ana'], presetId: 'wave', startS: 0 }, grin, frame('MS')))).moments).toEqual([expect.objectContaining({ words: 'ANA moves on the spot' })]);
    expect(buildLayoutHandoff(staged(grin, frame('CU')), 'sh1', MUSE).parts.action).toBe('1 s, ANA breaks into a wide grin, teeth showing. 3 s, ANA looks sad, brows lifted and mouth down, only slightly.');
  });
});
