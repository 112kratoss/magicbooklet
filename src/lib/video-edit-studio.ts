/**
 * An open edit: its document, what is selected, and every change with its way back. Outside React, so
 * the player, the timeline and the panels hear one thing. Nothing but `change` writes the document.
 */
import type { VideoEditDoc } from './video-edit-doc';
import type { VideoEditChange, VideoEditRefusal } from './video-edit-ops';

/** `join` is the place before a shot and `own-sound` what a shot's clip sounds like, both by the shot's id. */
export type EditSelection = { kind: 'shot' | 'join' | 'own-sound' | 'text' | 'layer' | 'sound'; id: string } | null;

export interface EditStudioState {
  doc: VideoEditDoc;
  selection: EditSelection;
  canUndo: boolean;
  canRedo: boolean;
  /** The last change that could not be made, and how many there have been, so the same one twice is said twice. */
  refused: { why: VideoEditRefusal; count: number } | null;
}

export interface EditStudio {
  getState(): EditStudioState;
  subscribe(listener: () => void): () => void;
  /**
   * Makes a change. `gesture` names a drag or a slider being moved: every value on the way is one step
   * back, not a hundred, and each is made from the edit as it was when the gesture began, so a hand that
   * goes out and comes back leaves nothing behind. `select` picks something once it is done; left out,
   * what the change made is.
   */
  change(make: (doc: VideoEditDoc) => VideoEditChange, options?: { gesture?: string; select?: EditSelection }): boolean;
  /** Ends the gesture, so the next with its name is a step of its own. */
  settle(): void;
  /** A fact about the document's sources, not a change of the creator's: nothing to go back from. */
  correct(make: (doc: VideoEditDoc) => VideoEditDoc): void;
  /** Another document altogether: the one stored by another window. */
  replace(doc: VideoEditDoc): void;
  select(selection: EditSelection): void;
  undo(): void;
  redo(): void;
}

const STEPS = 100;

export const sameSelection = (one: EditSelection, other: EditSelection): boolean => one?.kind === other?.kind && one?.id === other?.id;

/** What an id belongs to, by its first letter (newVideoEditItemId). */
const KINDS: Record<string, 'shot' | 'text' | 'layer' | 'sound'> = { s: 'shot', t: 'text', l: 'layer', m: 'sound' };
export const selectionOf = (id: string | undefined): EditSelection => (id && KINDS[id[0]] ? { kind: KINDS[id[0]], id } : null);

/** What is selected, if it is still there: a shot that was undone away is not. */
export function selectionIn(doc: VideoEditDoc, selection: EditSelection): EditSelection {
  if (!selection) return null;
  const has = (items: readonly { id: string }[]) => items.some((item) => item.id === selection.id);
  switch (selection.kind) {
    case 'shot':
    case 'own-sound': return has(doc.shots) ? selection : null;
    case 'join': return doc.shots.findIndex((shot) => shot.id === selection.id) > 0 ? selection : null;
    case 'text': return has(doc.texts) ? selection : null;
    case 'layer': return has(doc.layers) ? selection : null;
    case 'sound': return has(doc.sounds) ? selection : null;
  }
}

/** Whether two states of an edit hold the same. What a change did not touch is the same object in both, so only the rest is read. */
function holdsTheSame(one: VideoEditDoc, other: VideoEditDoc): boolean {
  const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
  const fields = new Set([...Object.keys(one), ...Object.keys(other)]) as Set<keyof VideoEditDoc>;
  return [...fields].every((field) => {
    const [a, b] = [one[field], other[field]];
    return Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((item, index) => same(item, b[index])) : same(a, b);
  });
}

export function createEditStudio(first: VideoEditDoc): EditStudio {
  let past: VideoEditDoc[] = [];
  let future: VideoEditDoc[] = [];
  let gesture: string | null = null;
  /** The gesture that was told it cannot go on. A hand held against a limit is told once. */
  let told: string | null = null;
  let refusals = 0;
  let state: EditStudioState = { doc: first, selection: null, canUndo: false, canRedo: false, refused: null };
  const listeners = new Set<() => void>();

  const show = (next: Partial<Pick<EditStudioState, 'doc' | 'selection' | 'refused'>>) => {
    const doc = next.doc ?? state.doc;
    const wanted = next.selection === undefined ? state.selection : next.selection;
    state = { doc, selection: selectionIn(doc, wanted), canUndo: past.length > 0, canRedo: future.length > 0, refused: next.refused === undefined ? null : next.refused };
    for (const listener of listeners) listener();
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    change(make, options = {}) {
      const same = options.gesture !== undefined && options.gesture === gesture;
      const from = same ? past[past.length - 1] : state.doc;
      const change = make(from);
      if (!change.ok) {
        if (options.gesture !== undefined && options.gesture === told) return false;
        told = options.gesture ?? null;
        refusals += 1;
        show({ refused: { why: change.why, count: refusals } });
        return false;
      }
      // A press for what is there already is no step: Undo would take back nothing that can be seen.
      if (holdsTheSame(change.doc, state.doc)) {
        if (options.select !== undefined) show({ selection: options.select });
        return true;
      }
      if (same && holdsTheSame(change.doc, from)) {
        // Back where the hand began: there is nothing to go back from.
        past = past.slice(0, -1);
        gesture = null;
        show({ doc: from, selection: options.select });
        return true;
      }
      if (!same) past = [...past, state.doc].slice(-STEPS);
      future = [];
      gesture = options.gesture ?? null;
      const made = selectionOf(change.made[change.made.length - 1]);
      // A change to the shot whose sound is chosen leaves its sound chosen.
      const next = made && made.id !== state.selection?.id ? made : state.selection;
      show({ doc: change.doc, selection: options.select !== undefined ? options.select : next });
      return true;
    },
    settle() {
      gesture = null;
      told = null;
    },
    correct(make) {
      const doc = make(state.doc);
      if (doc === state.doc) return;
      // Told to the steps behind as well: going back must not bring the old length again.
      past = past.map(make);
      future = future.map(make);
      show({ doc, refused: state.refused });
    },
    replace(doc) {
      past = [];
      future = [];
      gesture = null;
      show({ doc });
    },
    select(selection) {
      if (sameSelection(selection, state.selection)) return;
      gesture = null;
      show({ selection });
    },
    undo() {
      const before = past[past.length - 1];
      if (!before) return;
      past = past.slice(0, -1);
      future = [state.doc, ...future];
      gesture = null;
      show({ doc: before });
    },
    redo() {
      const next = future[0];
      if (!next) return;
      future = future.slice(1);
      past = [...past, state.doc];
      gesture = null;
      show({ doc: next });
    },
  };
}
