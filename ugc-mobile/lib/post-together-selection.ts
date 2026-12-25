import { useMemo, useSyncExternalStore } from 'react';

import { PROJECT_MAX_SHOTS } from './post-project-policy/post-project-policy';

/**
 * The library's choosing of several creations (owner, 2026-12-22 and 2026-12-23): while it is on,
 * a creation's tile chooses instead of opening, numbered in the order chosen, which is the order
 * they are shown in. Two to five can go in one post (`multi-creation-post-policy`), up to fifty in
 * a project (`post-project-policy`); the server checks each again at publish.
 *
 * The picks are kept outside the library's screen, so they are still there when the composer is
 * left by Back (changing one pick is not choosing them all again). They end on Cancel, on
 * Android's back key while the library is in front (`post-together-back-key.ts`), when the
 * library leaves its finished creations, and once the composer has made the post.
 */

/** The ids after a press on one: taken out if chosen, added at the end while there is room. */
export function togglePostTogetherId(ids: readonly string[], id: string): string[] {
  if (ids.includes(id)) return ids.filter((chosen) => chosen !== id);
  return ids.length < PROJECT_MAX_SHOTS ? [...ids, id] : [...ids];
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

/** A new project of the chosen creations, in the order chosen; an empty one on none. */
export function newProjectHref(ids: readonly string[] = []): string {
  return ids.length > 0 ? `/post/project?generationIds=${ids.map(encodeURIComponent).join(',')}` : '/post/project';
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

/**
 * Ends the choice a project was made of, and no other: one changed since, or one that has nothing to
 * do with it (a project started from New Post), is still its creator's.
 */
export function endPostTogetherSelectionOf(ids: readonly string[]) {
  if (ids.length > 0 && ids.length === selection.ids.length && ids.every((id, index) => id === selection.ids[index])) clearPostTogetherSelection();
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
      canAdd: state.ids.length < PROJECT_MAX_SHOTS,
    }),
    [state],
  );
}
