/**
 * The mouths of whoever speaks in a shot: a face opens its mouth with the syllables of the lines it
 * says (`shot.cues`), over the expression it wears. It is worked out as the shot is drawn, in the
 * studio, its clip and the server's pictures alike, and nothing of it is stored: a line that is
 * moved or changed moves the mouth with it.
 */

import type { Scene, Shot, ShotState } from '@/vendor/blockout/engine/types';

import { mouthOpenAt } from './layout-cues';
import { hasFace } from './layout-face';

/** How far a syllable opens the jaw, of all the way: talking, and not shouting. */
const SPOKEN_JAW = 0.45;

/** The state with every speaker's mouth where their line has it. The same state where nobody with a face speaks. */
export function withSpokenMouths<State extends Pick<ShotState, 'entities'>>(state: State, scene: Pick<Scene, 'entities'>, shot: Pick<Shot, 'cues'>, t: number): State {
  const { cues } = shot;
  if (!cues?.some(({ kind, by }) => kind === 'line' && by)) return state;
  const faces = new Set(scene.entities.filter(({ assetId }) => hasFace(assetId)).map(({ id }) => id));
  let spoken = false;
  const entities = state.entities.map((entity) => {
    const open = faces.has(entity.entityId) ? mouthOpenAt(cues, entity.entityId, t) : 0;
    if (open === 0) return entity;
    spoken = true;
    const jaw = entity.joints?.faceJaw ?? 0;
    // A mouth that is open already opens by what is left: a laugh goes on under the words.
    return { ...entity, joints: { ...entity.joints, faceJaw: jaw + (1 - jaw) * SPOKEN_JAW * open } };
  });
  return spoken ? { ...state, entities } : state;
}
