import { MULTI_CREATION_MAX_ITEMS } from '../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';

/**
 * Studio's "Post together" picks, held to the creations still in the library: one archived or
 * deleted while choosing is no longer a pick. The bar's count, each tile's number, the room for
 * one more and the composer's link all read what is left, and the next choice stores it, so the
 * pick that is gone is forgotten then (max review of PR 1156).
 *
 * A pick hidden by a filter is still in the library and stays chosen.
 */

/** What of a selection this reads and answers (`PostTogetherSelection` in `PostTogether.tsx`). */
export interface PostTogetherPicks {
  ids: readonly string[];
  toggle: (id: string) => void;
  /** Stores a whole new list of picks. */
  replace: (ids: string[]) => void;
  positionOf: (id: string) => number | null;
  canAdd: boolean;
}

export function keepAvailablePicks<T extends PostTogetherPicks>(selection: T, available: ReadonlySet<string>): T {
  const ids = selection.ids.filter((id) => available.has(id));
  if (ids.length === selection.ids.length) return selection;
  return {
    ...selection,
    ids,
    positionOf: (id: string) => {
      const index = ids.indexOf(id);
      return index < 0 ? null : index + 1;
    },
    canAdd: ids.length < MULTI_CREATION_MAX_ITEMS,
    toggle: (id: string) => selection.replace(
      ids.includes(id)
        ? ids.filter((chosen) => chosen !== id)
        : ids.length < MULTI_CREATION_MAX_ITEMS ? [...ids, id] : ids,
    ),
  };
}
