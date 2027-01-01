/**
 * The mouths of whoever speaks in a shot: a face opens its mouth with the syllables of the lines it
 * says (`shot.cues`), over the expression it wears. It is worked out as the shot is drawn, in the
 * studio, its clip and the server's pictures alike, and nothing of it is stored: a line that is
 * moved or changed moves the mouth with it.
 */

import type { Scene, Shot, ShotState } from '@/vendor/blockout/engine/types';

import { mouthAt } from './layout-cues';
import { hasFace, isFaceChannel } from './layout-face';

/** How far a syllable opens the jaw, of all the way: talking, and not shouting. */
const SPOKEN_JAW = 0.45;
/** How much of the way an expression holds it open the jaw falls back between syllables: a scream has words in it. */
const FALLS_BACK = 0.6;

/** The state with every speaker's mouth where their line has it. The same state where nobody with a face speaks. */
export function withSpokenMouths<State extends Pick<ShotState, 'entities'>>(state: State, scene: Pick<Scene, 'entities'>, shot: Pick<Shot, 'cues'>, t: number): State {
  const { cues } = shot;
  if (!cues?.some(({ kind, by }) => kind === 'line' && by)) return state;
  const faces = new Set(scene.entities.filter(({ assetId }) => hasFace(assetId)).map(({ id }) => id));
  let spoken = false;
  const entities = state.entities.map((entity) => {
    const { open, saying } = faces.has(entity.entityId) ? mouthAt(cues, entity.entityId, t) : { open: 0, saying: 0 };
    const held = entity.joints?.faceJaw ?? 0;
    if (open === 0 && (saying === 0 || held === 0)) return entity;
    spoken = true;
    // A mouth that is open already falls part of the way back, and opens again with the syllable.
    const jaw = held * (1 - FALLS_BACK * saying * (1 - open));
    return { ...entity, joints: { ...entity.joints, faceJaw: jaw + (1 - jaw) * SPOKEN_JAW * open } };
  });
  return spoken ? { ...state, entities } : state;
}

/** The state with every face still: for where people stand, which a face does not change and which costs a tenth without it. */
export function withStillFaces<State extends Pick<ShotState, 'entities'>>(state: State): State {
  const entities = state.entities.map((entity) =>
    entity.joints && Object.keys(entity.joints).some(isFaceChannel) ? { ...entity, joints: Object.fromEntries(Object.entries(entity.joints).filter(([joint]) => !isFaceChannel(joint))) } : entity,
  );
  return { ...state, entities };
}
