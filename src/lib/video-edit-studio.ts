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
   * back, not a hundred. `select` picks something once it is done; left out, what the change made is.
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

export function createEditStudio(first: VideoEditDoc): EditStudio {
  let past: VideoEditDoc[] = [];
  let future: VideoEditDoc[] = [];
  let gesture: string | null = null;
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
      const change = make(state.doc);
      if (!change.ok) {
        refusals += 1;
        show({ refused: { why: change.why, count: refusals } });
        return false;
      }
      if (change.doc === state.doc) {
        if (options.select !== undefined) show({ selection: options.select });
        return true;
      }
      const same = options.gesture !== undefined && options.gesture === gesture;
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
      if (selection?.id === state.selection?.id && selection?.kind === state.selection?.kind) return;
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
