import { useMemo, useSyncExternalStore } from 'react';

import { MULTI_CREATION_MAX_ITEMS } from './multi-creation-post-policy/multi-creation-post-policy';

/**
 * The library's "Post together" (owner, 2026-12-22): while it is on, a creation's tile chooses
 * instead of opening, numbered in the order chosen, which is the order the post shows them in.
 * Two to five go in a post (`multi-creation-post-policy`); the server checks each again at publish.
 *
 * The picks are kept outside the library's screen, so they are still there when the composer is
 * left by Back (changing one pick is not choosing them all again). They end on Cancel, on
 * Android's back key while the library is in front (`post-together-back-key.ts`), when the
 * library leaves its finished creations, and once the composer has made the post.
 */

/** The ids after a press on one: taken out if chosen, added at the end while there is room. */
export function togglePostTogetherId(ids: readonly string[], id: string): string[] {
  if (ids.includes(id)) return ids.filter((chosen) => chosen !== id);
  return ids.length < MULTI_CREATION_MAX_ITEMS ? [...ids, id] : [...ids];
}

/** 1 for the first chosen, 2 for the second…; null for a creation not chosen. */
export function postTogetherPosition(ids: readonly string[], id: string): number | null {
  const index = ids.indexOf(id);
  return index < 0 ? null : index + 1;
}

/** The composer on the chosen creations, in the order chosen. */
export function postTogetherHref(ids: readonly string[]): string {
  return `/post/together?generationIds=${ids.map(encodeURIComponent).join(',')}`;
}

export interface PostTogetherSelection {
  /** Selecting is on: tiles choose instead of opening. */
  active: boolean;
  /** The chosen creations, in the order chosen. */
  ids: readonly string[];
  start: () => void;
  cancel: () => void;
  toggle: (id: string) => void;
  /** Whether one more can be chosen. */
  canAdd: boolean;
}

type SelectionState = { active: boolean; ids: readonly string[] };

const NOTHING_CHOSEN: SelectionState = { active: false, ids: [] };
let selection: SelectionState = NOTHING_CHOSEN;
const listeners = new Set<() => void>();

function setSelection(next: SelectionState) {
  selection = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function readSelection() {
  return selection;
}

function startPostTogether() {
  if (!selection.active) setSelection({ active: true, ids: selection.ids });
}

function togglePostTogether(id: string) {
  setSelection({ active: true, ids: togglePostTogetherId(selection.ids, id) });
}

/** Ends a choosing: Cancel, the library leaving its finished creations, and a post just made. */
export function clearPostTogetherSelection() {
  if (selection !== NOTHING_CHOSEN) setSelection(NOTHING_CHOSEN);
}

export function usePostTogetherSelection(): PostTogetherSelection {
  const state = useSyncExternalStore(subscribe, readSelection, readSelection);
  return useMemo(
    () => ({
      active: state.active,
      ids: state.ids,
      start: startPostTogether,
      cancel: clearPostTogetherSelection,
      toggle: togglePostTogether,
      canAdd: state.ids.length < MULTI_CREATION_MAX_ITEMS,
    }),
    [state],
  );
}
