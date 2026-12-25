/**
 * What goes from a prompt that is longer than a model works well with, and in what order. A figure is
 * missed less than what somebody does: nobody's move, act, fall, blow or expression goes while a
 * number that could go is still there. In this order, until it fits:
 *
 * 1. details, as an expression that nobody can see, and then the last frame (where a move ends is in ACTION too);
 * 2. how each move ends: where, and how large;
 * 3. the camera's metres, degrees and millimetres: what it does stays;
 * 4. in the first frame, the per cent and the share of the height, of all but the two largest and
 *    then of everybody;
 * 5. only then a move, the lightest first and those of whoever has no name before them all, and last what the shot is about: the heavier the moment,
 *    the further over its best length the prompt may go to keep it.
 *
 * A shot is one part, and a film has one for each cut: they are shortened together, the shortest cut
 * first, so that no cut gives up a blow for another's walk. What a creator wrote, the seconds of the
 * cuts and that a camera holds still are not on the list, and never go.
 */

import { LAYOUT_MOMENT_WEIGHT, type LayoutMoment } from './layout-handoff-moments';
import type { InSteps } from './layout-in-steps';

/** Whose figures the first frame still gives. */
export type FrameFigures = 'all' | 'largest' | 'none';

/** What of a part is still told. */
export interface Kept {
  gone: Set<LayoutMoment>;
  /** Told by their short words. */
  short: Set<LayoutMoment>;
  lastFrame: boolean;
  frame: FrameFigures;
  cameraFigures: boolean;
}

export const everythingKept = (): Kept => ({ gone: new Set(), short: new Set(), lastFrame: true, frame: 'all', cameraFigures: true });

/** One shot, or one cut of a film: its text as `kept` has it, piece by piece, with the words a length is counted by. */
export interface PartToShorten {
  lengthS: number;
  /** Whether it is told with figures: beside a clip there are none to go. */
  hasFigures: boolean;
  moments: readonly LayoutMoment[];
  kept: Kept;
  momentText(moment: LayoutMoment, isShort: boolean): string;
  frameText(kept: Kept): string;
  cameraText(kept: Kept): { text: string; uncounted: number };
}

export interface PromptSize {
  /** Those that count. */
  words: number;
  /** How many characters it is over what the model's provider takes. 0 and below fits. */
  over: number;
}

/** How far over its best length a prompt may go, as a multiple of it, to keep a moment of this weight. */
const roomFor = (weight: number): number => (weight >= LAYOUT_MOMENT_WEIGHT.story ? 2 : weight >= LAYOUT_MOMENT_WEIGHT.move ? 1.25 : 1);

export const countWords = (text: string): number => text.split(/\s+/u).filter(Boolean).length;

interface Step {
  room: number;
  /** Takes it, and says how much shorter the prompt is for it. */
  take(): { words: number; characters: number };
}

const sizeOf = (text: string) => ({ words: countWords(text), characters: text.length });
const saved = (before: string, after: string) => ({ words: countWords(before) - countWords(after), characters: before.length - after.length });

function stepsOf(parts: readonly PartToShorten[]): Step[] {
  const lightestFirst = (moments: ReadonlyArray<{ part: PartToShorten; moment: LayoutMoment }>) => [...moments].sort((a, b) => a.moment.weight - b.moment.weight || a.moment.lengthS - b.moment.lengthS);
  const all = lightestFirst(parts.flatMap((part) => part.moments.filter((moment) => !part.kept.gone.has(moment)).map((moment) => ({ part, moment }))));
  // The shortest cut's last frame is the nearest to its first, and its camera goes the least way.
  const byLength = parts.filter(({ hasFigures }) => hasFigures).sort((a, b) => a.lengthS - b.lengthS);
  const drop = ({ part, moment }: (typeof all)[number]): Step => ({
    room: roomFor(moment.weight),
    take() {
      const size = sizeOf(part.momentText(moment, part.kept.short.has(moment)));
      part.kept.gone.add(moment);
      return { ...size, characters: size.characters + 1 };
    },
  });
  /** What changes how a frame is told, where there is anything of it left to change. */
  const reframe = (part: PartToShorten, change: () => void): Step => ({
    room: 1,
    take() {
      const before = part.frameText(part.kept);
      change();
      return saved(before, part.frameText(part.kept));
    },
  });
  const isDetail = ({ moment }: (typeof all)[number]): boolean => moment.weight < LAYOUT_MOMENT_WEIGHT.extra;
  return [
    ...all.filter(isDetail).map(drop),
    ...byLength.filter(({ kept }) => kept.lastFrame).map((part) => reframe(part, () => (part.kept.lastFrame = false))),
    ...all
      .filter((one) => !isDetail(one) && one.moment.short !== undefined)
      .map(({ part, moment }): Step => ({
        room: 1,
        take() {
          part.kept.short.add(moment);
          return saved(part.momentText(moment, false), part.momentText(moment, true));
        },
      })),
    ...byLength
      .filter(({ kept }) => kept.cameraFigures)
      .map((part): Step => ({
        room: 1,
        take() {
          const before = part.cameraText(part.kept);
          part.kept.cameraFigures = false;
          const after = part.cameraText(part.kept);
          const less = saved(before.text, after.text);
          return { ...less, words: less.words - (before.uncounted - after.uncounted) };
        },
      })),
    ...byLength.map((part) => reframe(part, () => (part.kept.frame = 'largest'))),
    ...byLength.map((part) => reframe(part, () => (part.kept.frame = 'none'))),
    ...all.filter((one) => !isDetail(one)).map(drop),
  ];
}

/**
 * Shortens the parts until the prompt they make is `most` words and no longer than its provider
 * takes, or nothing is left that may go. `measure` puts the prompt together and is asked a few times
 * only: what a step saves is counted from the piece it takes away.
 */
export function* shorten(parts: readonly PartToShorten[], most: number, measure: () => PromptSize): InSteps<void> {
  let next = 0;
  let steps: Step[] | null = null;
  for (;;) {
    let { words, over } = measure();
    const from = next;
    while (over > 0 || words > most) {
      const step = (steps ??= stepsOf(parts))[next];
      if (!step || (over <= 0 && words <= most * step.room)) break;
      const less = step.take();
      words -= less.words;
      over -= less.characters;
      next++;
      yield;
    }
    if (next === from) return;
  }
}

/** How long a prompt may be with what is still told: over its best length for the sake of a move or a blow, and not where a figure already made way. */
export function roomLeft(parts: readonly PartToShorten[], most: number): number {
  if (parts.some(({ hasFigures, kept }) => (hasFigures && kept.lastFrame) || kept.short.size > 0 || !kept.cameraFigures || kept.frame !== 'all')) return most;
  const left = parts.flatMap(({ moments, kept }) => moments.filter((moment) => !kept.gone.has(moment)));
  return most * (left.length > 0 ? roomFor(Math.min(...left.map(({ weight }) => weight))) : 1);
}

/** Whether nothing that somebody does was left out. */
export const keptEveryMove = (parts: readonly PartToShorten[]): boolean => parts.every(({ kept }) => [...kept.gone].every(({ weight }) => weight < LAYOUT_MOMENT_WEIGHT.extra));

/** Whose cuts, in a film: " of shots 1 and 3". */
const list = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** The figures that went, for the list of what was left out: `numberOf` gives a cut's number in its film. */
export function figuresGone(parts: readonly PartToShorten[], numberOf?: (part: PartToShorten) => number): string[] {
  const told = (which: (kept: Kept) => boolean, words: string): string[] => {
    const those = parts.filter(({ hasFigures, kept }) => hasFigures && which(kept));
    if (those.length === 0) return [];
    return [numberOf ? `${those.length === 1 ? 'Shot' : 'Shots'} ${list(those.map((part) => String(numberOf(part))))}: ${words}.` : `${words.charAt(0).toUpperCase()}${words.slice(1)}.`];
  };
  return [
    ...told(({ lastFrame }) => !lastFrame, 'how the last frame looks'),
    ...told(({ short }) => short.size > 0, 'where a move ends in the picture, and how large'),
    ...told(({ cameraFigures }) => !cameraFigures, 'the metres, degrees and lens of the camera'),
    ...told(({ frame }) => frame !== 'all', 'where people are in the first frame by per cent, and how tall'),
  ];
}
