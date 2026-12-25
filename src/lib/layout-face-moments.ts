/**
 * What faces do, as moments of a prompt's ACTION: "ANA breaks into a wide grin, teeth showing". A
 * change of face in a close view is what the shot is about; one too small to read is a detail, and
 * one from behind or out of the picture is not told.
 */

import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';

import { faceIsRead, shotFaces } from './layout-face-report';
import { LAYOUT_MOMENT_WEIGHT, type LayoutMoment, type LayoutMomentProvider } from './layout-handoff-moments';
import { LAYOUT_VIEW_MEASURES } from './layout-shot-report';

const FACE_WORDS: Readonly<Record<string, string>> = {
  neutral: 'lets the face go still',
  smirk: 'smirks',
  smile: 'smiles warmly, lips closed',
  grin: 'breaks into a wide grin, teeth showing',
  laugh: 'laughs, mouth open',
  frown: 'frowns hard, the mouth turned down',
  sad: 'looks sad, brows lifted and mouth down',
  pout: 'pouts',
  surprise: 'looks surprised, eyes wide and mouth open',
  shock: 'freezes in shock, eyes wide and teeth bared',
  scream: 'screams, mouth wide open',
  shout: 'shouts in anger',
  snarl: 'snarls, teeth bared',
  angry: 'glares, brows down and mouth tight',
  'tongue-out': 'sticks the tongue out',
  'eyes-closed': 'closes both eyes',
};

/** Under this strength an expression is a trace of itself. */
const SLIGHT = 0.7;

export const faceMoments: LayoutMomentProvider = {
  id: 'face',
  momentsOf({ view }) {
    const { scene, shot, nameOf } = view;
    const faces = shotFaces(scene, shot, new ShotEvaluator(scene, shot), LAYOUT_VIEW_MEASURES);
    const shown = faces.filter(({ seen }) => seen !== 'out' && seen !== 'behind');
    const moments = shown.map((face): LayoutMoment => {
      const does = FACE_WORDS[face.expression] ?? `has the expression "${face.expression}"`;
      const slightly = face.strength !== undefined && face.strength < SLIGHT ? ', only slightly' : '';
      return { atS: face.t, lengthS: 0, who: face.who, words: `${nameOf(face.who)} ${does}${slightly}`, weight: faceIsRead(face) ? LAYOUT_MOMENT_WEIGHT.story : LAYOUT_MOMENT_WEIGHT.detail };
    });
    return { moments, ...(shown.length < faces.length ? { unseen: true } : {}) };
  },
};
