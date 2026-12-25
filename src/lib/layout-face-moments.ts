/**
 * What faces do, as moments of a prompt's ACTION: "ANA breaks into a wide grin, teeth showing", "BO
 * shakes the head". A change of face in a close view is what the shot is about; one too small to
 * read is a detail, and one that is never in the picture, or only from behind, is not told.
 */

import { cueEnd } from './layout-cues';
import { faceIsRead, SceneFaces, type LayoutShotFace } from './layout-face-report';
import { LAYOUT_MOMENT_WEIGHT, type LayoutMoment, type LayoutMomentProvider } from './layout-handoff-moments';
import { LAYOUT_VIEW_MEASURES } from './layout-shot-report';

/**
 * An expression in words. What the mouth does is apart from the rest of it: a mouth that says a line
 * does something else, and a model told both must break one of the two.
 */
const FACE_WORDS: Readonly<Record<string, { does: string; mouth?: string; saying?: string; /** Said of a face that has it as a cut of a film begins. */ on?: string }>> = {
  neutral: { does: 'lets the face go still', saying: 'speaks with a still face' },
  smirk: { does: 'smirks' },
  smile: { does: 'smiles warmly', mouth: ', lips closed' },
  grin: { does: 'breaks into a wide grin', mouth: ', teeth showing', on: 'grins widely' },
  laugh: { does: 'laughs', mouth: ', mouth open' },
  frown: { does: 'frowns hard', mouth: ', the mouth turned down' },
  sad: { does: 'looks sad, brows lifted', mouth: ' and mouth down' },
  pout: { does: 'pouts', saying: 'looks sulky while speaking' },
  surprise: { does: 'looks surprised, eyes wide', mouth: ' and mouth open' },
  shock: { on: 'is frozen in shock, eyes wide', does: 'freezes in shock, eyes wide', mouth: ' and teeth bared', saying: 'looks shocked while speaking, eyes wide' },
  scream: { does: 'screams', mouth: ', mouth wide open', saying: 'screams the words' },
  shout: { does: 'shouts in anger', saying: 'shouts the words in anger' },
  snarl: { does: 'snarls', mouth: ', teeth bared', saying: 'snarls the words' },
  angry: { does: 'glares, brows down', mouth: ' and mouth tight' },
  'tongue-out': { does: 'sticks the tongue out', on: 'has the tongue out' },
  'eyes-closed': { does: 'closes both eyes', on: 'has both eyes closed' },
};

/** Under this strength an expression is a trace of itself, and under the next it is none. */
const SLIGHT = 0.7;
const NONE = 0.05;
/** The same expression again is told where it is this much stronger or weaker. */
const CHANGED = 0.25;
/** A line that begins this soon after an expression is said with it, seconds. */
const TOGETHER_S = 1;

const DEG = 180 / Math.PI;
/** A head that moves less than this, degrees, only settles. */
const MOVES = 8;
/** The turns of one shake, or the dips of one nod, follow each other this closely, seconds. */
const SAME_GESTURE_S = 1.2;

/** How far a head is turned to its left, dipped, and tilted to its right, degrees. */
const headOf = ({ head }: LayoutShotFace) => ({ turn: (head.headY ?? 0) * DEG, dip: -(head.headX ?? 0) * DEG, tilt: (head.headZ ?? 0) * DEG });

/** For each expression of one person, in order, what the head does as it comes, in words. */
function headWords(faces: readonly LayoutShotFace[]): string[] {
  const heads = faces.map(headOf);
  const words = faces.map(() => '');
  const change = (index: number, way: 'turn' | 'dip' | 'tilt') => heads[index]![way] - (heads[index - 1]?.[way] ?? 0);
  /** The last of the changes from here that go to and fro, one soon after another. */
  const toAndFro = (first: number, way: 'turn' | 'dip'): number => {
    let last = first;
    while (last + 1 < faces.length && faces[last + 1]!.t - faces[last]!.t <= SAME_GESTURE_S && Math.abs(change(last + 1, way)) >= MOVES && change(last + 1, way) * change(last, way) < 0) last++;
    return last;
  };
  for (let index = 0; index < faces.length; index++) {
    const [turned, dipped, tilted] = [change(index, 'turn'), change(index, 'dip'), change(index, 'tilt')];
    if (Math.abs(turned) >= MOVES) {
      const last = toAndFro(index, 'turn');
      // To one side, to the other and back: twice is only a look to a side and back.
      if (last - index >= 2) {
        words[index] = 'shakes the head';
        index = last;
        continue;
      }
    }
    if (dipped >= MOVES) {
      const last = toAndFro(index, 'dip');
      if (last > index) {
        words[index] = 'nods';
        index = last;
        continue;
      }
    }
    const { turn, dip } = heads[index]!;
    const said: string[] = [];
    if (Math.abs(turned) >= MOVES) said.push(Math.abs(turn) < MOVES ? 'turns the head back to the front' : `turns the head to their ${turn > 0 ? 'left' : 'right'}`);
    if (Math.abs(dipped) >= MOVES) said.push(Math.abs(dip) < MOVES ? (dipped > 0 ? 'lowers the chin again' : 'lifts the head again') : dipped > 0 ? 'lowers the chin' : 'lifts the chin');
    if (Math.abs(tilted) >= MOVES) said.push(Math.abs(heads[index]!.tilt) < MOVES ? 'straightens the head' : `tilts the head to their ${heads[index]!.tilt > 0 ? 'right' : 'left'}`);
    words[index] = said.join(' and ');
  }
  return words;
}

export const faceMoments: LayoutMomentProvider = {
  id: 'face',
  momentsOf({ view }) {
    const { scene, shot, nameOf } = view;
    const faces = new SceneFaces(scene, LAYOUT_VIEW_MEASURES).in(shot);
    const moments: LayoutMoment[] = [];
    let unseen = false;
    for (const who of new Set(faces.map((face) => face.who))) {
      const own = faces.filter((face) => face.who === who);
      const heads = headWords(own);
      const lines = (shot.cues ?? []).filter((cue) => cue.kind === 'line' && cue.by === who).map((cue) => ({ from: cue.at, to: cueEnd(cue, shot.duration) }));
      /** What was last told of the face: it is not told again while it stays. */
      let told: { expression: string; strength: number } = { expression: 'neutral', strength: 1 };
      own.forEach((face, index) => {
        if (face.seen === 'out' || face.seen === 'behind') {
          unseen = true;
          return;
        }
        // The face somebody has as a cut of a film begins is told there, and those before it not at all.
        const came = face.shownFrom ?? face.t;
        if (face.until <= view.from) return;
        const atS = Math.max(view.from, came);
        const has = came < view.from;
        const strength = face.strength ?? 1;
        const expression = strength < NONE ? 'neutral' : face.expression;
        const same = expression === told.expression;
        const grown = strength - told.strength;
        const said: string[] = [];
        if (!same || (expression !== 'neutral' && Math.abs(grown) >= CHANGED)) {
          const { on, does: comes, mouth = '', saying } = FACE_WORDS[expression] ?? { does: `has the expression "${expression}"` };
          const does = has ? (on ?? comes) : comes;
          const spoken = lines.filter((line) => line.from < face.until && line.to > atS);
          const together = spoken.some((line) => line.from <= atS + TOGETHER_S);
          const slightly = same ? (grown > 0 ? ', more than before' : ', less than before') : expression !== 'neutral' && strength < SLIGHT ? ', only slightly' : '';
          said.push(`${together ? (saying ?? `${does} while speaking`) : `${does}${spoken.length > 0 ? '' : mouth}`}${slightly}`);
          told = { expression, strength };
        }
        // A head that moved before it was in the picture has moved.
        if (heads[index] && face.shownFrom === undefined && !has) said.push(heads[index]!);
        if (said.length === 0) return;
        moments.push({ atS, lengthS: 0, who, words: `${nameOf(who)} ${said.join(' and ')}`, weight: faceIsRead(face) ? LAYOUT_MOMENT_WEIGHT.story : LAYOUT_MOMENT_WEIGHT.detail });
      });
    }
    moments.sort((a, b) => a.atS - b.atS);
    return { moments, ...(unseen ? { unseen: true } : {}) };
  },
};
