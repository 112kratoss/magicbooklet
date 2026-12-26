/**
 * How a part of the studio puts what it stages into a prompt's ACTION: moments, each a time and a
 * sentence. The handoff (layout-handoff.ts) asks every provider for its own, sorts them, says their
 * times, and leaves the lightest out when the prompt is longer than the model works best with.
 *
 * To add yours: write a `LayoutMomentProvider` in a module of your own, reading your own data, and
 * put it at the end of `LAYOUT_MOMENT_PROVIDERS` in layout-handoff-providers.ts. Nothing else of the
 * handoff changes. Rules a provider keeps:
 *
 * - `words` is a whole sentence with no time and no full stop: "JUNE walks to the TAXI". Name people
 *   with `view.nameOf`, and places with `placeWords(across, withNumbers)` (layout-handoff-view.ts).
 * - Say only what the layout holds. What a creator must add themselves goes in `missing`.
 * - The same layout gives the same moments: no clock, no chance.
 * - Where `withNumbers` is false the model is shown the clip: say what happens, not where or how large.
 */

import type { LayoutShotView } from './layout-handoff-view';

/** How much a moment matters when some must go. Between two of one weight the shorter goes first. */
export const LAYOUT_MOMENT_WEIGHT = {
  /** The shot is about this: a blow that lands, an explosion, a face that changes in a close-up. */
  story: 100,
  /** Someone goes somewhere, sits, falls. */
  move: 60,
  /** The same of whoever has no name: before anybody else's move, and after the figures. */
  extra: 40,
  /** True, and not missed: a guard raised, a smile that nobody can see. */
  detail: 20,
} as const;

export interface LayoutMoment {
  /** Seconds from the start of the shot. */
  atS: number;
  /** How long it takes; 0 for a thing that happens at once. */
  lengthS: number;
  /** The subject it is of, or null for one of the whole picture (rain starts). */
  who: string | null;
  words: string;
  /** The same with no figure in it, where `words` has any: told when a prompt has no room for more. What happens is in both. */
  short?: string;
  /** One of LAYOUT_MOMENT_WEIGHT, or a number between. */
  weight: number;
  /** The words say which hand `who` does it with: "a left jab". Whoever has no such moment is listed as loose. */
  tellsHand?: boolean;
}

/** A stretch of the shot in which the steps someone takes are part of what a provider tells: a fight's. */
export interface LayoutFootwork {
  who: string;
  from: number;
  to: number;
}

export interface LayoutMomentRequest {
  view: LayoutShotView;
  withNumbers: boolean;
  /** Every provider's `footworkOf`: where someone goes in one of these stretches is not told as a move. */
  footwork: readonly LayoutFootwork[];
}

export interface LayoutMomentAnswer {
  moments: LayoutMoment[];
  /** What the layout shows and cannot put in words, for the creator to add: a whole sentence. */
  missing?: string[];
  /**
   * Subjects whose poses these moments tell. A pose nobody tells is listed as missing, since a
   * motion is stored as joints with no name.
   */
  posesTold?: string[];
  /** Something moves that no moment here tells, being out of the picture throughout: then a prompt with no moments does not say that nobody moves. */
  unseen?: boolean;
}

export interface LayoutMomentProvider {
  /** Whose it is: "movement", "fight", "face", "effects". */
  id: string;
  /** Asked of every provider before any moments are. */
  footworkOf?(view: LayoutShotView): LayoutFootwork[];
  momentsOf(request: LayoutMomentRequest): LayoutMomentAnswer;
}
