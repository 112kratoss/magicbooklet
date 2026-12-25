import 'server-only';

import { assetSpec, entityHeight } from '@/vendor/blockout/engine/assets';
import { ASPECT_RATIOS } from '@/vendor/blockout/engine/camera';

import { logBackendError } from './backend-logger';
import { layoutKitId } from './layout-doc';
import type { LayoutDoc, LayoutScene, LayoutShot } from './layout-doc-limits';
import { PictureOverBudget, type PictureSubject, type SubjectCoverage } from './layout-picture-raster';
import { PictureStage } from './layout-picture-stage';
import { layoutProblemSubject, type LayoutProblem } from './layout-shot-report';

/**
 * Who a shot's camera cannot see for what stands in front of them. The shot report reads the layout
 * alone, so somebody behind a wall is in the frame to it, at their size and on their mark; only
 * drawing the shot tells. This draws it small, at a few moments and then closer, from the models the
 * pictures are drawn from (layout-picture-stage.ts), and keeps nothing but who is hidden by whom.
 *
 * `findLayoutHidden` is the one door. What it says goes into the report as it stands:
 *
 * - a problem, only where the shot shows nobody it is about: each of them who comes into the frame is
 *   hidden whenever they are in it, by the set or by things, and a look every half second has proved it;
 * - advice, which ends in "unless that is meant", for anybody else hidden for the whole shot or most of
 *   it. Those hidden by somebody else the shot is about, as in a queue or a fight, share one line, and
 *   people and cars that nobody named are not told of;
 * - nothing for a moment behind something, or for whoever rides, is held by or shares a ride with what
 *   hides them (`attachedTo`, any number of steps). What they lie or sit in without that is advice.
 *   Out of the frame is not hidden: the report says that by itself;
 * - nothing of an effect or of fog, which the report tells of by itself (layout-effects-report.ts), and
 *   nothing of anybody while they are not there. Somebody told of here is not told of there again;
 * - that it was not worked out, wherever the work allowed did not reach. A few looks prove nothing.
 *
 * It brings three.js, so it is loaded when a report is made (`loadLayoutHidden`) and by no page.
 */
export const LAYOUT_HIDDEN_LIMITS = {
  /**
   * What it may cost for one answer, all its shots together, in the samples a picture's work is
   * counted in. Counted and never timed, so the same layout gets the same report every time. What
   * that comes to in milliseconds is in the runbook ("A report says who is hidden").
   */
  work: 35_000_000,
  /** What each part of the models costs beside the drawing, in the same samples: to build, and to put in one frame. As measured. A crowd is a few parts and many copies of each. */
  partWork: { mesh: 1100, copy: 60, vertex: 12 },
  frameWork: { mesh: 900, copy: 250, vertex: 4 },
  /** And each mark, and each point of the way to one, whose path is worked out before the first frame. */
  markWork: 700,
  /** Pixels along a frame's longer side. */
  longest: 160,
  /** Looks at the shot, its start and end among them: `first` steps apart in all, then `closer`, then every `finestS` seconds. */
  first: 4,
  closer: 12,
  finestS: 0.5,
  /** Hidden this much, nobody could say who it is or what they do. */
  hidden: 0.9,
  /** The least of a subject's time in the frame that is most of it. Half of it is a wall walked past. */
  most: 0.6,
  /** Metres: what is no taller, and any vehicle, is what somebody over it is in, as a bed or a bathtub. A tree is not. */
  low: 1.5,
  /** In the frame for less of the shot than this, the report calls it hardly in the frame already. */
  inFrame: 0.25,
  /** Messages by who is in the way, the rest told together; and the names in one. */
  messages: 3,
  names: 4,
} as const;

/** Whether a subject fills enough of the frame, and enough of it is inside, to ask whether it is seen: or it is so close that most is outside. */
export const isInThePicture = ({ covers, within }: Pick<SubjectCoverage, 'covers' | 'within'>): boolean => covers >= 0.02 || (covers >= 0.0005 && within >= 0.5);

/** The subjects a shot is about: those with a label and those asked for, or all where that is none. Never the set. */
export function subjectsAShotIsAbout(scene: LayoutScene, asked: readonly string[] = []): ReadonlySet<string> {
  const kit = layoutKitId(scene.id);
  const all = scene.entities.filter((entity) => entity.id !== kit);
  const about = all.filter((entity) => entity.label || asked.includes(entity.id));
  return new Set((about.length > 0 ? about : all).map((entity) => entity.id));
}

/**
 * The problems and the advice about who is hidden, for the reports of one answer, by shot. All of the
 * answer's shots are given at once, since they share the work.
 */
export type LayoutHiddenFinder = (doc: LayoutDoc, shotIds: readonly string[], asked?: readonly string[]) => ReadonlyMap<string, readonly LayoutProblem[]>;

/** Said in place of a finding: the report must not read as if nobody were hidden. `alone`: the answer was of this shot and no other. */
export const hiddenNotWorkedOut = (alone: boolean): LayoutProblem => ({
  kind: 'hidden_unknown',
  severity: 'warning',
  message: alone ? 'who is hidden was not worked out, as this shot is too full or too long: look at it' : 'who is hidden was not worked out: read this shot alone to have it worked out',
});

/** Said where a shot could not be drawn at all, or this could not be loaded. The log has why. */
export const HIDDEN_FAILED: LayoutProblem = {
  kind: 'hidden_unknown',
  severity: 'warning',
  message: 'who is hidden could not be worked out: look at the shot',
};

/** See the head of this file. `work` is a test's to change. */
export function findLayoutHidden(doc: LayoutDoc, shotIds: readonly string[], asked: readonly string[] = [], work: number = LAYOUT_HIDDEN_LIMITS.work): Map<string, readonly LayoutProblem[]> {
  const purse: Purse = { left: work };
  const unknown = [hiddenNotWorkedOut(shotIds.length === 1)];
  const found = new Map<string, readonly LayoutProblem[]>();
  /** What a shot of each scene came to: another is not even built where its first looks cannot be paid. */
  const known = new Map<string, ShotCost>();
  const places = shotIds.map((shotId) => {
    const scene = doc.scenes.find((candidate) => candidate.shots.some((shot) => shot.id === shotId));
    const shot = scene?.shots.find((candidate) => candidate.id === shotId);
    if (!scene || !shot) throw new Error('The layout has no such shot.');
    return { scene, shot };
  });

  const watches: ShotWatch[] = [];
  for (const { scene, shot } of [...places].sort((a, b) => a.scene.entities.length - b.scene.entities.length)) {
    const cast = castOf(scene, asked);
    // One thing alone has nothing in front of it.
    if (cast.about.size > 0 && scene.entities.length > 1) watches.push(new ShotWatch(scene, shot, cast, purse, known));
    else found.set(shot.id, []);
  }
  // An equal share for each, the lighter scenes first, so that what they leave goes to the others. Then
  // what is left altogether goes to the one that needs the least, and on: half the looks at each of
  // four shots would tell nothing of any.
  watches.forEach((watch, index) => watch.goOn(purse.left / (watches.length - index)));
  for (const watch of [...watches].sort((a, b) => a.need - b.need)) watch.goOn(purse.left);
  for (const watch of watches) found.set(watch.shot.id, watch.end === 'failed' ? [HIDDEN_FAILED] : watch.end === null ? unknown : watch.findings());
  return found;
}

type Purse = { left: number };
type ShotCost = { build: number; look: number };

/* ------------------------------------------------ whom it is about ------------------------------------------------ */

/** What stands in front of somebody: what they ride or hold, what they lie or sit in, somebody else the shot is about, a person it is not about, or the set and things. */
type Way = 'own' | 'around' | 'somebody' | 'extra' | 'thing';

interface Cast {
  /** Whom to look for. */
  about: ReadonlySet<string>;
  /** Those of them who, unseen, leave a shot that shows nobody it is about. */
  leads: ReadonlySet<string>;
  isNamed(id: string): boolean;
  /** `isOver`: whether one was over the floor of the other. */
  wayOf(id: string, by: string, isOver: boolean): Way;
  nameOf(id: string): string;
}

/**
 * Whom a shot is about: those with a label and those asked for. Where these are things alone, or
 * nobody, its people, animals and vehicles as well: a name on a briefcase says nothing of the people
 * beside it. Not every chair.
 */
function castOf(scene: LayoutScene, asked: readonly string[]): Cast {
  const kit = layoutKitId(scene.id);
  const byId = new Map(scene.entities.map((entity) => [entity.id, entity]));
  const categoryOf = (id: string): string => (byId.has(id) && id !== kit ? assetSpec(byId.get(id)!.assetId).category : '');
  const heightOf = (id: string): number => {
    const { assetId, transform, params } = byId.get(id)!;
    return entityHeight(assetId, transform.scale, params);
  };
  const isActor = (id: string): boolean => ['people', 'animals', 'vehicles'].includes(categoryOf(id));
  const isNamed = (id: string): boolean => id !== kit && (Boolean(byId.get(id)?.label) || asked.includes(id));
  const ids = scene.entities.map(({ id }) => id).filter((id) => id !== kit);
  const named = ids.filter(isNamed);
  const namedActors = named.filter(isActor);
  const actors = ids.filter(isActor);
  const about = new Set(namedActors.length > 0 ? named : named.length + actors.length > 0 ? [...named, ...actors] : ids);
  /** Whoever is at the bottom of what somebody rides, sits in or is held by, however many steps down. */
  const underOf = (id: string): string => {
    let under = id;
    for (let steps = 0; steps < scene.entities.length && byId.get(under)?.attachedTo !== undefined; steps++) under = byId.get(under)!.attachedTo!;
    return under;
  };
  return {
    about,
    leads: new Set(namedActors.length > 0 ? namedActors : about),
    isNamed,
    wayOf(id, by, isOver) {
      if (underOf(id) === underOf(by)) return 'own';
      if (about.has(by) && isActor(by)) return 'somebody';
      if (['people', 'animals'].includes(categoryOf(by))) return 'extra';
      return isOver && by !== kit && (categoryOf(by) === 'vehicles' || heightOf(by) <= LAYOUT_HIDDEN_LIMITS.low) ? 'around' : 'thing';
    },
    nameOf: (id) => (id === kit ? 'the set' : layoutProblemSubject(byId.get(id), id)),
  };
}

/* ------------------------------------------------ looking at a shot ------------------------------------------------ */

/** What the looks have told of one subject. */
interface Watched {
  /** By the step of each look that had them in the frame: whether they were hidden then. */
  looks: Map<number, boolean>;
  /** Seen at one look at least. */
  shown: boolean;
  /** Who stood in front of them while they were hidden, by how much, and over whose floor they were. */
  behind: Map<string, number>;
  over: Set<string>;
}

function sizeOf({ aspect }: LayoutShot): { width: number; height: number } {
  const ratio = ASPECT_RATIOS[aspect];
  const { longest } = LAYOUT_HIDDEN_LIMITS;
  return ratio >= 1 ? { width: longest, height: Math.round(longest / ratio) } : { width: Math.round(longest * ratio), height: longest };
}

type Parts = { mesh: number; copy: number; vertex: number };

/** What there is to build and to draw of a subject. */
function partsOf(root: PictureSubject['root']): Parts {
  const parts = { mesh: 0, copy: 0, vertex: 0 };
  root.traverse((object) => {
    const { geometry, count = 0 } = object as unknown as { geometry?: { getAttribute(name: string): { count: number } | undefined }; count?: number };
    if (!geometry) return;
    parts.mesh++;
    parts.copy += count;
    parts.vertex += geometry.getAttribute('position')?.count ?? 0;
  });
  return parts;
}

const workOf = (parts: Parts, each: Parts): number => parts.mesh * each.mesh + parts.copy * each.copy + parts.vertex * each.vertex;

/** What the paths of a shot take to work out, known before anything is built. */
function pathWorkOf(scene: LayoutScene, shot: LayoutShot): number {
  const tracks = scene.blocking.find(({ id }) => id === shot.blockingTakeId)?.tracks ?? [];
  const marks = [...tracks.flatMap((track) => track.marks), ...shot.camera.marks];
  return marks.reduce((sum, { via }) => sum + 1 + (via?.length ?? 0), 0) * LAYOUT_HIDDEN_LIMITS.markWork;
}

/** One shot under watch: its first looks, then closer ones at whoever may be hidden for long. */
class ShotWatch {
  /** `settled`: nothing is left to look for. `failed`: it could not be drawn. Null at the last: the work did not reach. */
  end: 'settled' | 'failed' | null = null;
  private readonly watched: ReadonlyMap<string, Watched>;
  /** The looks closest together are this many steps, in which the coarser ones fall as well. */
  private readonly steps: number;
  /** The looks of each round, each a number of steps apart, and whom it is for: set as the round begins. */
  private readonly strides: readonly number[];
  private round = 0;
  private whom: Set<string>;
  private readonly looked = new Set<number>();
  private stage: PictureStage | null = null;
  private parts: ReadonlyMap<string, Parts> = new Map();
  private build = 0;
  /** What the last look cost, and the last of this round, whose looks are not of the same people as the round before. */
  private lastCost = 0;
  private each = 0;

  constructor(private readonly scene: LayoutScene, readonly shot: LayoutShot, private readonly cast: Cast, private readonly purse: Purse, private readonly known: Map<string, ShotCost>) {
    const { first, closer, finestS } = LAYOUT_HIDDEN_LIMITS;
    this.steps = closer * Math.max(1, Math.ceil(shot.duration / (closer * finestS)));
    this.strides = [this.steps / first, this.steps / closer];
    for (let stride = this.steps / closer; stride > 1; ) this.strides = [...this.strides, (stride = Math.ceil(stride / 2))];
    this.watched = new Map([...cast.about].map((id) => [id, { looks: new Map(), shown: false, behind: new Map(), over: new Set() }]));
    this.whom = new Set(cast.about);
  }

  /** Goes on looking for as long as this much lasts, but begins no round of looks that it would not see the end of. */
  goOn(allowance: number): void {
    const keep = this.purse.left - allowance;
    try {
      if (!this.stage && !this.begin(allowance)) return;
      while (this.end === null) {
        const step = this.nextStep();
        // The rounds for proof may end at any look.
        if (step === null || this.each * (this.round > 1 ? 1 : this.looksLeft()) > this.purse.left - keep || !this.lookAt(step)) return;
      }
    } catch (error) {
      logBackendError('layout_hidden_failed', { error });
      this.end = 'failed';
    }
  }

  /** What it would take to go on, about. */
  get need(): number {
    if (this.stage) return this.lastCost * this.looksLeft();
    const scene = this.known.get(this.scene.id);
    return scene ? this.beginningOf(scene) : Infinity;
  }

  private beginningOf({ build, look }: ShotCost): number {
    return pathWorkOf(this.scene, this.shot) + build + look * (LAYOUT_HIDDEN_LIMITS.first + 1);
  }

  /** Builds the shot. False, and nothing is spent, where its first looks are known to come to more than this. */
  private begin(allowance: number): boolean {
    const paths = pathWorkOf(this.scene, this.shot);
    const scene = this.known.get(this.scene.id);
    if ((scene ? this.beginningOf(scene) : paths) >= allowance) return false;
    this.stage = new PictureStage(this.scene, this.shot);
    this.parts = new Map(this.stage.subjects.map(({ id, root }) => [id, partsOf(root)]));
    // What the models take to build is known once they are built, and is bounded by what a scene may hold.
    this.build = [...this.parts.values()].reduce((sum, own) => sum + workOf(own, LAYOUT_HIDDEN_LIMITS.partWork), 0);
    this.purse.left -= paths + this.build;
    return true;
  }

  private looksLeft(): number {
    const stride = this.strides[this.round];
    if (stride === undefined) return 0;
    let left = 0;
    for (let step = 0; step <= this.steps; step += stride) if (!this.looked.has(step)) left++;
    return left;
  }

  /** False where it could not be paid. */
  private lookAt(step: number): boolean {
    const { purse } = this;
    const stage = this.stage!;
    const before = purse.left;
    const time = (step / this.steps) * this.shot.duration;
    // In a crowd most stand in front of nobody who is looked for, and need not be drawn.
    const needed = stage.showWhatMayHide(time, this.whom);
    purse.left -= needed.reduce((sum, id) => sum + workOf(this.parts.get(id)!, LAYOUT_HIDDEN_LIMITS.frameWork), 0);
    if (purse.left <= 0) return false;
    try {
      // Never coarser: too few samples would find somebody hidden who is only small.
      // Nor with smoke or fog in it: whoever those hide the report tells of by itself (layout-effects-report.ts).
      const { subjects, work } = stage.frameAt(time, { ...sizeOf(this.shot), samples: 1, budget: purse.left, mayBeCoarse: false, colours: false, effects: false });
      purse.left -= work;
      for (const id of this.whom) {
        const seen = subjects.get(id);
        const own = this.watched.get(id)!;
        if (!seen || !isInThePicture(seen)) continue;
        const lost = seen.hidden >= LAYOUT_HIDDEN_LIMITS.hidden;
        own.looks.set(step, lost);
        if (!lost) own.shown = true;
        else {
          for (const { id: by, share } of seen.hiddenBy) {
            if (!own.behind.has(by) && stage.isOver(id, by)) own.over.add(by);
            own.behind.set(by, (own.behind.get(by) ?? 0) + share);
          }
        }
      }
    } catch (error) {
      if (error instanceof PictureOverBudget) {
        // It was drawn as far as that went.
        purse.left = 0;
        return false;
      }
      throw error;
    }
    this.lastCost = this.each = before - purse.left;
    this.looked.add(step);
    if (!this.known.has(this.scene.id)) this.known.set(this.scene.id, { build: this.build, look: this.each });
    return true;
  }

  /** The step of the next look, going on to the next round where this one is through; null once there is nothing left to look for. */
  private nextStep(): number | null {
    while (this.end === null) {
      // The last rounds are for proof that the shot shows nobody: the first look that sees one of them ends it.
      const stride = this.strides[this.round];
      if (stride === undefined || (this.round > 1 && !this.showsNobody())) break;
      for (let step = 0; step <= this.steps; step += stride) if (!this.looked.has(step)) return step;
      this.round++;
      this.each = 0;
      if (this.round <= 2) this.whom = this.whomFor(this.round);
      if (this.whom.size === 0) break;
    }
    this.end = 'settled';
    return null;
  }

  private isLostAtAll(id: string): boolean {
    return [...this.watched.get(id)!.looks.values()].some(Boolean);
  }

  /**
   * Whom a closer round is for: whoever would be told of, and all the leads while it may be that none
   * is ever seen. From the second on it is for them alone. Advice says "most of the shot or all of
   * it", which needs no more.
   */
  private whomFor(round: number): Set<string> {
    const told = [...this.watched.keys()].filter((id) => this.isLostTwiceRunning(id) && this.wouldBeTold(id));
    const leads = told.length > 0 && this.showsNobody() ? this.cast.leads : [];
    return new Set(round === 1 ? [...told, ...leads] : leads);
  }

  private isLostTwiceRunning(id: string): boolean {
    const { looks } = this.watched.get(id)!;
    const stride = this.strides[0]!;
    return [...looks].some(([step, lost]) => lost && step % stride === 0 && looks.get(step + stride) === true);
  }

  /** What mostly stands in front of somebody. */
  private wayOf(id: string): Way {
    const sums = new Map<Way, number>();
    const { behind, over } = this.watched.get(id)!;
    for (const [by, share] of behind) {
      const way = this.cast.wayOf(id, by, over.has(by));
      sums.set(way, (sums.get(way) ?? 0) + share);
    }
    return [...sums].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'thing';
  }

  private wouldBeTold(id: string): boolean {
    const way = this.wayOf(id);
    return way !== 'own' && (way !== 'somebody' || this.cast.isNamed(id));
  }

  /** So far, not one of those the shot is about has been seen, and it is the set or things that hide them. */
  private showsNobody(): boolean {
    return [...this.cast.leads].every((id) => !this.watched.get(id)!.shown && (!this.isLostAtAll(id) || this.wayOf(id) === 'thing'));
  }

  /** What there is to say once nothing is left to look for. Before that nothing is claimed: that it was not worked out is said in its place. */
  findings(): LayoutProblem[] {
    if (this.end !== 'settled') return [];
    const { closer, inFrame, most } = LAYOUT_HIDDEN_LIMITS;
    const stride = this.steps / closer;
    const isProof = this.showsNobody();
    const findings: Finding[] = [];
    for (const [id, own] of this.watched) {
      if (!this.isLostTwiceRunning(id) || !this.wouldBeTold(id)) continue;
      // The first and the last look each speak for half as much of the shot as one between.
      const weigh = (steps: readonly number[]): number => steps.reduce((sum, step) => sum + (step === 0 || step === this.steps ? 0.5 : 1), 0);
      const framed = [...own.looks.keys()].filter((step) => step % stride === 0);
      const lost = framed.filter((step) => own.looks.get(step));
      if (weigh(framed) < closer * inFrame || weigh(lost) < weigh(framed) * most) continue;
      const way = this.wayOf(id);
      const isProved = isProof && this.cast.leads.has(id);
      const isInFrameThroughout = framed.length === closer + 1;
      const seconds = Math.round((weigh(lost) / closer) * this.shot.duration * 10) / 10;
      const all = [...own.behind.values()].reduce((sum, share) => sum + share, 0);
      const [[by, much] = ['', 0]] = [...own.behind].sort((a, b) => b[1] - a[1]);
      findings.push({
        id,
        isProblem: isProved,
        isAmongOthers: way === 'somebody',
        by: much >= all * 0.7 ? this.cast.nameOf(by) : `${this.cast.nameOf(by)} and more`,
        long: isProved
          ? isInFrameThroughout ? 'for the whole shot' : 'whenever in the frame'
          : lost.length < framed.length
            ? `for about ${seconds} of the shot's ${this.shot.duration} s`
            : isInFrameThroughout ? MOST_OR_ALL : 'most or all of the time in the frame',
      });
    }
    return problemsOf(findings, this.cast.nameOf);
  }
}

/* ------------------------------------------------ in words ------------------------------------------------ */

const MOST_OR_ALL = 'for most of the shot or all of it';

interface Finding {
  id: string;
  isProblem: boolean;
  /** Hidden by somebody else the shot is about. */
  isAmongOthers: boolean;
  by: string;
  long: string;
}

function problemsOf(findings: readonly Finding[], nameOf: (id: string) => string): LayoutProblem[] {
  const { messages, names: most } = LAYOUT_HIDDEN_LIMITS;
  const say = (severity: LayoutProblem['severity'], ones: readonly Finding[], by: string, long: string): LayoutProblem => {
    const names = ones.slice(0, most).map(({ id }) => nameOf(id));
    if (ones.length > names.length) names.push(`${ones.length - names.length} more`);
    const who = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!;
    const meant = severity === 'error' ? '' : ', unless that is meant';
    return { kind: 'hidden', severity, message: `${who} ${ones.length > 1 ? 'are' : 'is'} hidden by ${by} ${long}: move the camera or what stands in the way${meant}`, entityIds: ones.map(({ id }) => id) };
  };
  /** One message for all who are hidden by the same thing for as long, and one for the rest where that would be many. */
  const grouped = (severity: LayoutProblem['severity'], ones: readonly Finding[], room: number): LayoutProblem[] => {
    const groups = new Map<string, Finding[]>();
    for (const one of ones) groups.set(`${one.by} ${one.long}`, [...(groups.get(`${one.by} ${one.long}`) ?? []), one]);
    const told = [...groups.values()].sort((a, b) => b.length - a.length);
    const apart = told.length > room ? told.slice(0, room - 1) : told;
    const rest = told.slice(apart.length).flat();
    return [...apart.map((group) => say(severity, group, group[0]!.by, group[0]!.long)), ...(rest.length > 0 ? [say(severity, rest, 'what is in front of each', MOST_OR_ALL)] : [])];
  };
  const among = findings.filter((one) => one.isAmongOthers);
  const isOneInFront = among.every(({ by }) => by === among[0]!.by);
  return [
    ...grouped('error', findings.filter((one) => one.isProblem), messages),
    ...grouped('warning', findings.filter((one) => !one.isProblem && !one.isAmongOthers), messages - 1),
    ...(among.length > 0 ? [say('warning', among, isOneInFront ? among[0]!.by : 'others in the shot', MOST_OR_ALL)] : []),
  ];
}
