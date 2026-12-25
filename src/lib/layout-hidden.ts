import 'server-only';

import { assetSpec } from '@/vendor/blockout/engine/assets';
import { ASPECT_RATIOS } from '@/vendor/blockout/engine/camera';

import { layoutKitId } from './layout-doc';
import type { LayoutDoc, LayoutScene, LayoutShot } from './layout-doc-limits';
import { PictureOverBudget, type PictureSubject, type SubjectCoverage } from './layout-picture-raster';
import { PictureStage } from './layout-picture-stage';
import { layoutProblemSubject, type LayoutProblem } from './layout-shot-report';

/**
 * Who a shot's camera cannot see for what stands in front of them. The shot report reads the layout
 * alone, so somebody behind a wall is in the frame to it, at their size and on their mark; only
 * drawing the shot tells. This draws it small, at a few moments, from the models the pictures are
 * drawn from (layout-picture-stage.ts), and keeps nothing but what is hidden.
 *
 * It answers what the report then says: a problem for somebody who is never seen, advice for
 * somebody hidden for most of the shot, and nothing for a moment behind something. Out of the frame
 * is not hidden: the report says that by itself.
 *
 * It brings three.js, so it is loaded when a report is made (`loadLayoutHidden`) and by no page.
 */
export const LAYOUT_HIDDEN_LIMITS = {
  /**
   * What it may cost for one answer, all its reports together, in the samples a picture's work is
   * counted in: a few ms for two people here, and at the most of it under 0.1 s. Counted and never timed, so the same layout gets the same
   * report every time. A shot past it is said not to have been worked out.
   */
  work: 15_000_000,
  /** What each part of the models costs beside that, in the same samples: to build, and to put in one frame. As measured. */
  partWork: { mesh: 1100, vertex: 12 },
  frameWork: { mesh: 900, vertex: 4 },
  /** Pixels along a frame's longer side. */
  longest: 160,
  /** The shot is looked at at its start, its end and between, this many steps apart in all; first at every `stride` of them, and at the rest only where somebody may be hidden for long. */
  steps: 12,
  stride: 3,
  /** Hidden this much, nobody could say who it is or what they do. */
  hidden: 0.9,
  /** The least of a subject's time in the frame that is most of it. Half of it is a wall walked past. */
  most: 0.6,
  /** Messages by who is in the way; the rest are told together. */
  messages: 3,
  /** With nobody named and more than this many of them, the ones at the back are a crowd's. */
  crowd: 6,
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

/** The problems and the advice of one shot, for its report. */
export type LayoutHiddenFinder = (doc: LayoutDoc, shotId: string, asked?: readonly string[]) => LayoutProblem[];

/** Said in place of a finding: the report must not read as if nobody were hidden. */
export const HIDDEN_NOT_WORKED_OUT: LayoutProblem = {
  kind: 'hidden_unknown',
  severity: 'warning',
  message: 'it was not worked out whether anybody is hidden behind something: too much stands in this shot. Look at it before you call it right',
};

type Look = { step: number; hidden: number; by: SubjectCoverage['hiddenBy'] };

function sizeOf({ aspect }: LayoutShot): { width: number; height: number } {
  const ratio = ASPECT_RATIOS[aspect];
  const { longest } = LAYOUT_HIDDEN_LIMITS;
  return ratio >= 1 ? { width: longest, height: Math.round(longest / ratio) } : { width: Math.round(longest * ratio), height: longest };
}

type Parts = { mesh: number; vertex: number };

/** What there is to build and to draw of a subject. */
function partsOf(root: PictureSubject['root']): Parts {
  const parts = { mesh: 0, vertex: 0 };
  root.traverse((object) => {
    const { geometry, count = 1 } = object as unknown as { geometry?: { getAttribute(name: string): { count: number } | undefined }; count?: number };
    if (!geometry) return;
    parts.mesh += count;
    parts.vertex += (geometry.getAttribute('position')?.count ?? 0) * count;
  });
  return parts;
}

const workOf = (parts: Parts, each: Parts): number => parts.mesh * each.mesh + parts.vertex * each.vertex;

const { steps: STEPS, stride: STRIDE } = LAYOUT_HIDDEN_LIMITS;
const EVERY = Array.from({ length: STEPS + 1 }, (_, step) => step);
const FIRST = EVERY.filter((step) => step % STRIDE === 0);
const BETWEEN = EVERY.filter((step) => step % STRIDE !== 0);
const isLost = (look: Look): boolean => look.hidden >= LAYOUT_HIDDEN_LIMITS.hidden;

/** One finder for one answer: the reports it is asked for share the work above, in the order they are made. */
export function createLayoutHiddenFinder(work: number = LAYOUT_HIDDEN_LIMITS.work): LayoutHiddenFinder {
  let left = work;
  /** What a shot of each scene came to: another of a scene too heavy for what is left is not even built. */
  const known = new Map<string, number>();
  const spend = (cost: number): void => {
    if (cost > left) throw new PictureOverBudget(cost);
    left -= cost;
  };
  return (doc, shotId, asked = []) => {
    const scene = doc.scenes.find((candidate) => candidate.shots.some((shot) => shot.id === shotId));
    const shot = scene?.shots.find((candidate) => candidate.id === shotId);
    if (!scene || !shot) throw new Error('The layout has no such shot.');
    const about = whoMatters(scene, asked);
    // One thing alone has nothing in front of it.
    if (about.size === 0 || scene.entities.length < 2) return [];

    let looks = new Map<string, Look[]>([...about].map((id) => [id, []]));
    let looked: number = FIRST.length;
    try {
      const least = known.get(scene.id) ?? 1;
      if (least > left) throw new PictureOverBudget(least);
      // What it takes to build is known once it is built: at most about 13 ms, by what a scene may hold.
      const start = left;
      const stage = new PictureStage(scene, shot);
      const parts = new Map(stage.subjects.map(({ id, root }) => [id, partsOf(root)]));
      spend([...parts.values()].reduce((sum, own) => sum + workOf(own, LAYOUT_HIDDEN_LIMITS.partWork), 0));
      const look = (step: number, looks: ReadonlyMap<string, Look[]>): void => {
        const time = (step / STEPS) * shot.duration;
        // In a crowd most stand in front of nobody who is asked about, and need not be drawn.
        const needed = stage.showWhatMayHide(time, about);
        spend(needed.reduce((sum, id) => sum + workOf(parts.get(id)!, LAYOUT_HIDDEN_LIMITS.frameWork), 0));
        // Never coarser: too few samples would find somebody hidden who is only small.
        const { subjects, work: drawn } = stage.frameAt(time, { ...sizeOf(shot), samples: 1, budget: left, mayBeCoarse: false, colours: false });
        left -= drawn;
        for (const [id, seen] of looks) {
          const found = subjects.get(id);
          if (found && isInThePicture(found)) seen.push({ step, hidden: found.hidden, by: found.hiddenBy });
        }
      };
      const before = left;
      look(0, looks);
      // One look tells about what the others cost: too many for what is left are not begun.
      const one = before - left;
      known.set(scene.id, start - before + one * FIRST.length);
      if (one * (FIRST.length - 1) > left) throw new PictureOverBudget(one);
      for (const step of FIRST.slice(1)) look(step, looks);
      if (one * BETWEEN.length <= left && [...looks.values()].some((seen) => seen.some(isLost) && seen.filter(isLost).length * 2 >= seen.length)) {
        const closer = new Map<string, Look[]>([...looks].map(([id, seen]) => [id, [...seen]]));
        try {
          for (const step of BETWEEN) look(step, closer);
          looks = closer;
          looked = EVERY.length;
        } catch (error) {
          // The first looks are spread evenly and stand by themselves.
          if (!(error instanceof PictureOverBudget)) throw error;
        }
      }
    } catch (error) {
      if (error instanceof PictureOverBudget) return [HIDDEN_NOT_WORKED_OUT];
      throw error;
    }
    return problemsOf(scene, shot, looks, looked, !scene.entities.some((entity) => about.has(entity.id) && (entity.label || asked.includes(entity.id))));
  };
}

/** Whom to look for: as the pictures do, but where nobody is labelled or asked for the people, animals and vehicles, not every chair. */
function whoMatters(scene: LayoutScene, asked: readonly string[]): ReadonlySet<string> {
  const about = subjectsAShotIsAbout(scene, asked);
  const theirs = scene.entities.filter((entity) => about.has(entity.id));
  if (theirs.some((entity) => entity.label || asked.includes(entity.id))) return about;
  const actors = theirs.filter((entity) => ['people', 'animals', 'vehicles'].includes(assetSpec(entity.assetId).category));
  return actors.length > 0 ? new Set(actors.map((entity) => entity.id)) : about;
}

interface Finding {
  id: string;
  /** Never seen while in the frame, or for this many seconds not. */
  never: boolean;
  /** What hides them is what they ride in. */
  inside: boolean;
  /** In the frame at every moment looked at. */
  always: boolean;
  seconds: number;
  by: string;
}

function problemsOf(scene: LayoutScene, shot: LayoutShot, looks: ReadonlyMap<string, readonly Look[]>, looked: number, nobodyNamed: boolean): LayoutProblem[] {
  const kit = layoutKitId(scene.id);
  const nameOf = (id: string): string => (id === kit ? 'the set' : layoutProblemSubject(scene.entities.find((entity) => entity.id === id), id));
  const findings: Finding[] = [];
  for (const [id, seen] of looks) {
    const lost = seen.filter(isLost);
    // Hardly in the frame is what the report calls it already.
    if (seen.length * 4 < looked || lost.length < Math.max(1, seen.length * LAYOUT_HIDDEN_LIMITS.most)) continue;
    const share = new Map<string, number>();
    for (const { by } of lost) for (const one of by) share.set(one.id, (share.get(one.id) ?? 0) + one.share);
    const [[most, much] = ['', 0]] = [...share].sort((a, b) => b[1] - a[1]);
    const all = [...share.values()].reduce((sum, one) => sum + one, 0);
    findings.push({
      id,
      never: lost.length === seen.length,
      inside: scene.entities.find((entity) => entity.id === id)?.attachedTo === most,
      always: seen.length === looked,
      seconds: Math.round((lost.length / looked) * shot.duration * 10) / 10,
      by: much >= all * 0.7 ? nameOf(most) : `${nameOf(most)} and more`,
    });
  }
  const never = findings.filter((one) => one.never);
  // With nobody named, some out of sight at the back of many is what a crowd is; and who sits in a van is in it.
  const isCrowd = nobodyNamed && looks.size > LAYOUT_HIDDEN_LIMITS.crowd && never.length * 2 < looks.size;
  const isMeant = ({ inside }: Finding): boolean => isCrowd || inside;
  const long = ({ always }: Finding): string => (always ? 'for the whole shot' : 'whenever in the frame');
  return [
    ...messagesOf(never.filter((one) => !isMeant(one)), 'error', nameOf, long, 'whenever in the frame'),
    ...messagesOf(never.filter(isMeant), 'warning', nameOf, long, 'whenever in the frame'),
    ...messagesOf(findings.filter((one) => !one.never), 'warning', nameOf, ({ seconds }) => `for about ${seconds} of the shot's ${shot.duration} s`, 'for most of the shot'),
  ];
}

/** One message for all who are hidden by the same thing for as long, and one for the rest where that would be many. */
function messagesOf(findings: readonly Finding[], severity: LayoutProblem['severity'], nameOf: (id: string) => string, howLong: (one: Finding) => string, restLong: string): LayoutProblem[] {
  const groups = new Map<string, Finding[]>();
  for (const one of findings) {
    const key = `${one.by} ${howLong(one)}`;
    groups.set(key, [...(groups.get(key) ?? []), one]);
  }
  const told = [...groups.values()].sort((a, b) => b.length - a.length);
  const apart = told.length > LAYOUT_HIDDEN_LIMITS.messages ? told.slice(0, LAYOUT_HIDDEN_LIMITS.messages - 1) : told;
  const rest = told.slice(apart.length).flat();
  const say = (ones: readonly Finding[], by: string, long: string): LayoutProblem => {
    const names = ones.slice(0, 6).map(({ id }) => nameOf(id));
    if (ones.length > names.length) names.push(`${ones.length - names.length} more`);
    const who = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!;
    const what = severity === 'error' ? 'move the camera or what stands in the way' : 'move the camera or what stands in the way, unless that is meant';
    return { kind: 'hidden', severity, message: `${who} ${ones.length > 1 ? 'are' : 'is'} hidden by ${by} ${long}: ${what}`, entityIds: ones.map(({ id }) => id) };
  };
  return [
    ...apart.map((ones) => say(ones, ones[0]!.by, howLong(ones[0]!))),
    ...(rest.length > 0 ? [say(rest, 'what is in front of each', restLong)] : []),
  ];
}
