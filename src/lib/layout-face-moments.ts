/**
 * What faces do, as moments of a prompt's ACTION: "ANA breaks into a wide grin, teeth showing", "BO
 * shakes the head". A change of face in a close view is what the shot is about; one too small to
 * read is a detail, and one that is never in the picture, or only from behind, is not told.
 */

import { cueEnd } from './layout-cues';
import { faceIsRead, headIsRead, SceneFaces, type LayoutShotFace } from './layout-face-report';
import { LAYOUT_MOMENT_WEIGHT, type LayoutMoment, type LayoutMomentProvider } from './layout-handoff-moments';
import { secondsWords } from './layout-handoff-view';
import { LAYOUT_VIEW_MEASURES } from './layout-shot-report';

/**
 * An expression in words. What the mouth does is apart from the rest of it: a mouth that says a line
 * does something else, and a model told both must break one of the two.
 */
const FACE_WORDS: Readonly<Record<string, { does: string; mouth?: string; saying?: string | null; /** Said of a face that has it as a cut of a film begins. */ on?: string }>> = {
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
  // Nobody speaks with the tongue out.
  'tongue-out': { does: 'sticks the tongue out', saying: null, on: 'has the tongue out' },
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

/** What a head does, as one thing: "turns the head to their left, lifts the chin and tilts it to their right". */
const together = (said: readonly string[]): string => (said.length < 2 ? said.join('') : `${said.slice(0, -1).join(', ')} and ${said[said.length - 1]}`);

/** For each expression of one person, in order, what the head does as it comes, as things to say. */
function headWords(faces: readonly LayoutShotFace[], from: number): string[][] {
  const heads = faces.map(headOf);
  const words: string[][] = faces.map(() => []);
  /** What is told of a head begins at how it was last seen, be it that they came into the picture with it so: from a turn made out of the picture there is no turning back. */
  const before = faces.map((_, index) => faces.slice(0, index).findLastIndex((face) => !face.headOut || face.seen !== 'out'));
  /** Whether a prompt has said how the head was before: of one that turned before a cut of a film began it says nothing. */
  const isKnown = (index: number): boolean => (faces[before[index]!]?.t ?? 0) >= from;
  const change = (index: number, way: 'turn' | 'dip' | 'tilt') => heads[index]![way] - (heads[before[index]!]?.[way] ?? 0);
  /** The last of the changes from here that go to and fro, one soon after another. */
  const toAndFro = (first: number, way: 'turn' | 'dip'): number => {
    let last = first;
    while (
      last + 1 < faces.length &&
      !faces[last + 1]!.headOut &&
      faces[last + 1]!.t - faces[last]!.t <= SAME_GESTURE_S &&
      Math.abs(change(last + 1, way)) >= MOVES &&
      change(last + 1, way) * change(last, way) < 0
    )
      last++;
    return last;
  };
  for (let index = 0; index < faces.length; index++) {
    if (faces[index]!.headOut) continue;
    const [turned, dipped, tilted] = [change(index, 'turn'), change(index, 'dip'), change(index, 'tilt')];
    if (Math.abs(turned) >= MOVES) {
      const last = toAndFro(index, 'turn');
      // To one side, to the other and back: twice is only a look to a side and back.
      if (last - index >= 2) {
        words[index] = ['shakes the head'];
        index = last;
        continue;
      }
    }
    if (dipped >= MOVES) {
      const last = toAndFro(index, 'dip');
      if (last > index) {
        words[index] = ['nods'];
        index = last;
        continue;
      }
    }
    const { turn, dip, tilt } = heads[index]!;
    const said: string[] = [];
    /** "the head" once, and then "it". */
    const head = () => (said.some((words) => words.includes('the head')) ? 'it' : 'the head');
    const again = isKnown(index) ? ' again' : '';
    if (Math.abs(turned) >= MOVES) said.push(Math.abs(turn) < MOVES ? `turns the head ${isKnown(index) ? 'back ' : ''}to the front` : `turns the head to their ${turn > 0 ? 'left' : 'right'}`);
    if (Math.abs(dipped) >= MOVES) said.push(Math.abs(dip) < MOVES ? (dipped > 0 ? `lowers the chin${again}` : `lifts ${head()}${again}`) : dipped > 0 ? 'lowers the chin' : 'lifts the chin');
    if (Math.abs(tilted) >= MOVES) said.push(Math.abs(tilt) < MOVES ? `straightens ${head()}` : `tilts ${head()} to their ${tilt > 0 ? 'right' : 'left'}`);
    words[index] = said;
  }
  return words;
}

export const faceMoments: LayoutMomentProvider = {
  id: 'face',
  momentsOf({ view }) {
    const { scene, shot, nameOf } = view;
    const faces = new SceneFaces(scene, LAYOUT_VIEW_MEASURES, view.evaluator).in(shot, view.from);
    const moments: LayoutMoment[] = [];
    const missing: string[] = [];
    let unseen = false;
    for (const who of new Set(faces.map((face) => face.who))) {
      const own = faces.filter((face) => face.who === who);
      const heads = headWords(own, view.from);
      const lines = (shot.cues ?? []).filter((cue) => cue.kind === 'line' && cue.by === who).map((cue) => ({ from: cue.at, to: cueEnd(cue, shot.duration) }));
      const tell = (atS: number, words: string, read: boolean) =>
        moments.push({ atS, lengthS: 0, who, words: `${nameOf(who)} ${words}`, weight: read ? LAYOUT_MOMENT_WEIGHT.story : LAYOUT_MOMENT_WEIGHT.detail });
      /** What was last told of the face: it is not told again while it stays. */
      let told: { expression: string; strength: number } = { expression: 'neutral', strength: 1 };
      /** What the face does, in words, or null where nothing of it is to be told. `has`: a cut of a film begins with it. */
      const expressionWords = (face: LayoutShotFace, atS: number, has: boolean): string | null => {
        const strength = face.strength ?? 1;
        const expression = strength < NONE ? 'neutral' : face.expression;
        const same = expression === told.expression;
        const grown = strength - told.strength;
        if (same && (expression === 'neutral' || Math.abs(grown) < CHANGED)) return null;
        const { on, does: comes, mouth = '', saying } = FACE_WORDS[expression] ?? { does: `has the expression "${expression}"` };
        const does = has ? (on ?? comes) : comes;
        const spoken = lines.filter((line) => line.from < face.until && line.to > atS);
        const speaks = spoken.some((line) => line.from <= atS + TOGETHER_S);
        if (speaks && saying === null) {
          missing.push(`${nameOf(who)} has the tongue out at ${secondsWords(atS)} s and speaks then, which nobody can: it is left out here. Move the line or the expression.`);
          return null;
        }
        const slightly = same ? (grown > 0 ? ', more than before' : ', less than before') : expression !== 'neutral' && strength < SLIGHT ? ', only slightly' : '';
        told = { expression, strength };
        return `${speaks ? (saying ?? `${does} while speaking`) : `${does}${spoken.length > 0 ? '' : mouth}`}${slightly}`;
      };
      own.forEach((face, index) => {
        // The face somebody has as a cut of a film begins is told there. Those before it are not told, nor is a head that moved before it.
        if (face.until <= view.from) return;
        const head = face.t < view.from ? [] : heads[index]!;
        // From behind there is no face, and the head is still in the picture.
        const hidden = face.seen === 'out' || face.seen === 'behind';
        unseen ||= hidden;
        const came = face.shownFrom ?? face.t;
        const atS = Math.max(view.from, came);
        const does = hidden ? null : expressionWords(face, atS, came < view.from);
        // The face can come into view after the head has moved: those are two moments.
        if (does === null || atS > face.t) {
          if (head.length > 0) tell(face.t, together(head), headIsRead(face));
          if (does !== null) tell(atS, does, faceIsRead(face));
          return;
        }
        // An expression that has a comma of its own ends with one before the head's part.
        tell(atS, head.length === 1 && does.includes(',') ? `${does}, and ${head[0]}` : together([does, ...head]), faceIsRead(face));
      });
    }
    moments.sort((a, b) => a.atS - b.atS);
    return { moments, ...(missing.length > 0 ? { missing } : {}), ...(unseen ? { unseen: true } : {}) };
  },
};
