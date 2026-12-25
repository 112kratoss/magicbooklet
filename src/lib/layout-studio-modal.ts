// One held transform of the studio: G, R or S takes hold of the selection, the pointer and the keys
// shape it, and Enter or a press confirms it while Esc or the right button puts everything back.
//
// The rules are layout-view-modal.ts's and the drawing is the 3D view's; this is the session between
// them: what is held, the pointer as last heard, and what the studio shows of it. No React, no
// three.js and no DOM: the page hands it the pointer and the keys.
import { isLayoutCrowd } from './layout-crowd';
import type { LayoutStudioState, LayoutStudioStore } from './layout-studio-store';
import { LAYOUT_STUDIO_WORDS } from './layout-studio-words';
import {
  modalDelta,
  modalFigures,
  modalKey,
  NO_MODAL_DELTA,
  type LayoutModalAxis,
  type LayoutModalDelta,
  type LayoutModalKey,
  type LayoutModalKind,
  type LayoutModalSample,
  type LayoutModalState,
} from './layout-view-modal';
import { sceneOf, selectionSubjectIds } from './layout-view-host';

/** What a held transform asks of the 3D view (SceneManager). */
export interface LayoutModalView {
  beginModal(): { target: 'subjects' | 'camera'; shapes?: boolean } | null;
  modalSample(clientX: number, clientY: number): LayoutModalSample;
  modalPivot(): { x: number; y: number } | null;
  /** Draws the selection this far on. Answers the size it could draw, where the layout's limits held it short of the one asked for. */
  previewModal(delta: LayoutModalDelta): number | void;
  endModal(commit: boolean): void;
}

/** What the studio shows of a held transform: the view's readout reads this. */
export interface LayoutModalHud {
  kind: LayoutModalKind;
  axis: LayoutModalAxis | null;
  /** Set where what is held can be sized by one side. */
  shapes?: boolean;
  /** The number being typed, or '' while the pointer leads. */
  typed: string;
  values: { axis: LayoutModalAxis | null; text: string }[];
}

export interface LayoutModalPointerEvent {
  clientX: number;
  clientY: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export interface LayoutStudioModal {
  readonly active: boolean;
  /**
   * Takes hold of the selection, from where the pointer was last heard of. Where it never was the
   * hold starts from the held thing itself, and a typed number still says how far. False where
   * there is nothing to hold. `onPutBack` runs when the creator puts the hold back (Esc, the right
   * button, the window left), after the view has: not when the layout changed under it.
   */
  begin(kind: LayoutModalKind, onPutBack?: () => void): boolean;
  /** A key pressed while something is held. True when the key was the hold's and nothing else may act on it. */
  key(key: LayoutModalKey): boolean;
  /** The pointer moved, over the view or, while something is held, anywhere on the page. */
  pointerMoved(event: LayoutModalPointerEvent): void;
  confirm(): void;
  cancel(): void;
  attachView(view: LayoutModalView | null): void;
}

/** What a change of the studio's would pull out from under a hold: it is put back when any of these does. */
const HELD_OVER = ['doc', 'sceneId', 'shotId', 'selection', 'mode', 'readOnly', 'lookThrough'] as const;

/** Whether a crowd is among what is selected: people of an ordinary height, who have no size to hold. */
function holdsCrowd(state: Pick<LayoutStudioState, 'doc' | 'sceneId' | 'shotId' | 'selection'>): boolean {
  const ids = new Set(selectionSubjectIds(state.selection));
  return sceneOf(state)?.entities.some((entity) => ids.has(entity.id) && isLayoutCrowd(entity)) ?? false;
}

/**
 * `say` is the studio's live region: a hold is told as it begins and when it is put back, for
 * whoever cannot see the readout. One that is kept is said by the edit it becomes.
 */
export function createLayoutStudioModal(store: LayoutStudioStore, say: (text: string, tone?: 'done' | 'refused') => void = () => {}): LayoutStudioModal {
  let view: LayoutModalView | null = null;
  /** Where the pointer was last heard of. */
  let last: { clientX: number; clientY: number } | null = null;
  let held: {
    state: LayoutModalState;
    start: LayoutModalSample;
    now: LayoutModalSample;
    snap: boolean;
    fine: boolean;
    seen: boolean;
    onPutBack?: () => void;
  } | null = null;

  const show = (): void => {
    if (!held || !view) return;
    const pivot = view.modalPivot() ?? held.start.screen;
    const delta = modalDelta(held.state, { start: held.start, now: held.now, pivot, snap: held.snap, fine: held.fine });
    const drawn = view.previewModal(delta);
    // The figure is of what was drawn: a size the layout's limits held short reads as it is.
    const { axis, values } = modalFigures(held.state, typeof drawn === 'number' ? { ...delta, scale: drawn } : delta);
    store.setState({ modal: { kind: held.state.kind, axis, typed: held.state.typed, values, ...(held.state.shapes ? { shapes: true } : {}) } });
  };

  const end = (commit: boolean, byHand = true): void => {
    if (!held) return;
    const { onPutBack } = held;
    held = null;
    // The readout goes first: the view's report of a confirmed hold is an edit, and the studio
    // that takes it is no longer holding anything.
    store.setState({ modal: null });
    if (!commit) say(LAYOUT_STUDIO_WORDS.hold.cancelled);
    view?.endModal(commit);
    if (!commit && byHand) onPutBack?.();
  };

  // A hold is of one selection in one document, as it stood when the hold began. Where either
  // changes under it (a newer copy of the layout is loaded, the step or the view is changed by
  // something other than the hand that holds) everything is put back: kept, it would write how far
  // the old layout's subject went onto the new one's.
  store.subscribe((state, previous) => {
    if (held && HELD_OVER.some((key) => state[key] !== previous[key])) end(false, false);
  });

  return {
    get active() {
      return held !== null;
    },
    begin(kind, onPutBack) {
      if (held || !view) return false;
      // The assistant's answer is a change to exactly the layout it was asked about: nothing is
      // edited until it is back, and a hold that could not be kept is not begun.
      if (store.getState().assistantBusy) {
        say(LAYOUT_STUDIO_WORDS.assistant.waitForAnswer, 'refused');
        return false;
      }
      const crowd = holdsCrowd(store.getState());
      if (kind === 'size' && crowd) {
        say(LAYOUT_STUDIO_WORDS.hold.crowdSize, 'refused');
        return false;
      }
      const at = last;
      const taken = view.beginModal();
      if (!taken) return false;
      // A hold is of the shot at one moment: the camera's is kept to the key in force at it.
      store.setState({ playing: false });
      // The camera is moved and turned, never sized: S with it held is a move.
      const state: LayoutModalState = { kind: taken.target === 'camera' && kind === 'size' ? 'move' : kind, axis: null, typed: '', target: taken.target, ...(taken.shapes ? { shapes: true } : {}), ...(crowd ? { unsized: true } : {}) };
      const pivot = view.modalPivot() ?? { x: 0, y: 0 };
      // With no pointer over the view the hold starts a little off the held thing, so a turn and a
      // size have a direction and a reach to measure from.
      const start = at ? view.modalSample(at.clientX, at.clientY) : { ground: null, height: null, screen: { x: pivot.x + 80, y: pivot.y } };
      held = { state, start, now: start, snap: false, fine: false, seen: at !== null, onPutBack };
      store.setState({ modal: { kind: state.kind, axis: null, typed: '', values: modalFigures(state, NO_MODAL_DELTA).values, ...(state.shapes ? { shapes: true } : {}) } });
      say(LAYOUT_STUDIO_WORDS.hold.began[state.kind]);
      return true;
    },
    key(key) {
      if (!held) return false;
      const result = modalKey(held.state, key);
      if (!result) return false;
      if (result.kind === 'confirm') end(true);
      else if (result.kind === 'cancel') end(false);
      else if (result.state !== held.state) {
        held.state = result.state;
        show();
      }
      return true;
    },
    pointerMoved(event) {
      last = { clientX: event.clientX, clientY: event.clientY };
      if (!held || !view) return;
      held.now = view.modalSample(event.clientX, event.clientY);
      // The first the hold hears of the pointer is where it starts from.
      if (!held.seen) {
        held.start = held.now;
        held.seen = true;
      }
      // A hold begun with the pointer on the sky has no place on the ground to measure from: the
      // first it finds is its start, or nothing would follow the pointer for the rest of the hold.
      if (held.start.ground === null && held.now.ground) held.start = { ...held.start, ground: held.now.ground };
      if (held.start.height === null && held.now.height !== null) held.start = { ...held.start, height: held.now.height };
      held.snap = event.ctrlKey || event.metaKey;
      held.fine = event.shiftKey;
      show();
    },
    confirm: () => end(true),
    cancel: () => end(false),
    attachView(next) {
      // A view that goes away takes its hold with it: there is nothing left to draw it in. It is
      // put back as by the hand, so a copy that was being placed is not left where it was made.
      if (held && next !== view) {
        const { onPutBack } = held;
        held = null;
        store.setState({ modal: null });
        onPutBack?.();
      }
      view = next;
    },
  };
}
