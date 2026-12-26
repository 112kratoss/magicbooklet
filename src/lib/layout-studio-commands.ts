// What a key or a button does to the studio: the transport's commands, which move the clock and
// the view, and the editing ones, which are the same calls the panels' buttons make. Beside the
// store, not in the page component: the timeline and the page both run these, and a module that
// exports a function beside a component makes Fast Refresh reload the whole page on every edit.
import type { LayoutStudioController } from './layout-studio-controller';
import type { LayoutStudioCommand } from './layout-studio-keymap';
import type { LayoutStudioModal } from './layout-studio-modal';
import { filmOnScreen, layoutStudioClock, setLayoutStudioClock } from './layout-film-player';
import { withCutRemoved } from './layout-film-edit';
import { layoutFilmById, layoutShotById } from './layout-film-frames';
import { selectionIn } from './layout-studio-controller';
import { layoutExportIsDrawing, type LayoutStudioState, type LayoutStudioStore } from './layout-studio-store';
import { snapToFrame, stepFrames } from './layout-studio-timeline-math';
import { LAYOUT_STUDIO_WORDS } from './layout-studio-words';
import { CAMERA_LANE_ID, isKitAsset, sceneOf, selectedEntityIds, selectionIsCamera, selectionSubjectIds, shotOf, takeOf, type ViewSelection } from './layout-view-host';

export type LayoutStudioTransportCommand = Extract<
  LayoutStudioCommand,
  { kind: 'togglePlay' | 'stepFrames' | 'stepSeconds' | 'toStart' | 'toEnd' | 'toggleCameraView' | 'jumpKey' }
>;
/** What the page itself answers: a dialog, or a field it gives the focus. */
export type LayoutStudioPageCommand = Extract<LayoutStudioCommand, { kind: 'openHelp' | 'rename' | 'openAdd' | 'saveNow' }>;
export type LayoutStudioEditCommand = Exclude<LayoutStudioCommand, LayoutStudioTransportCommand | LayoutStudioPageCommand>;

export function isLayoutStudioTransportCommand(command: LayoutStudioCommand): command is LayoutStudioTransportCommand {
  return ['togglePlay', 'stepFrames', 'stepSeconds', 'toStart', 'toEnd', 'toggleCameraView', 'jumpKey'].includes(command.kind);
}

/**
 * What the mark tool marks. The view drops a mark for a subject or for the camera, so with a mark
 * selected, or several subjects, a press on the ground did nothing and nothing said why: a mark
 * stands for the subject or the camera it belongs to, and a group for its first subject. Read as
 * the tool is taken up, and only then: put down, the selection is left as it is.
 */
export function layoutMarkToolSelection(state: Pick<LayoutStudioState, 'doc' | 'sceneId' | 'selection'>): ViewSelection {
  const { selection } = state;
  if (selection?.kind === 'mark') return selection.entityId === CAMERA_LANE_ID ? { kind: 'camera' } : { kind: 'entity', entityId: selection.entityId };
  if (selection?.kind === 'entities') {
    // The first that can be marked, as the panel names it: the set can be in a group and has no marks.
    const scene = sceneOf(state);
    const first = selection.entityIds.find((id) => !isKitAsset(scene?.entities.find((entity) => entity.id === id)?.assetId));
    return first === undefined ? null : { kind: 'entity', entityId: first };
  }
  // An effect has no marks: with nothing selected, a press chooses whose they are.
  if (selection?.kind === 'effect') return null;
  return selection;
}

export function isLayoutStudioPageCommand(command: LayoutStudioCommand): command is LayoutStudioPageCommand {
  return ['openHelp', 'rename', 'openAdd', 'saveNow'].includes(command.kind);
}

/**
 * The times the playhead jumps between: the marks of what is selected, or the camera's keys with
 * the camera selected, or every mark and key of the shot with nothing selected. In order, each once.
 */
export function layoutKeyTimes(state: Pick<LayoutStudioState, 'doc' | 'sceneId' | 'shotId' | 'selection'>): number[] {
  const shot = shotOf(state);
  if (!shot) return [];
  const tracks = takeOf(state)?.tracks ?? [];
  const cameraKeys = shot.camera.marks.map((key) => key.time);
  const subjects = selectionSubjectIds(state.selection);
  const times = selectionIsCamera(state.selection)
    ? cameraKeys
    : subjects.length > 0
      ? tracks.filter((track) => subjects.includes(track.entityId)).flatMap((track) => track.marks.map((mark) => mark.time))
      : [...tracks.flatMap((track) => track.marks.map((mark) => mark.time)), ...cameraKeys];
  return [...new Set(times)].sort((a, b) => a - b);
}

/** Every subject of the open scene, its set left out. */
function subjectIds(state: LayoutStudioState): string[] {
  return (sceneOf(state)?.entities ?? []).filter((entity) => !isKitAsset(entity.assetId)).map((entity) => entity.id);
}

/**
 * What H, Shift+H and Alt+H make of what is out of sight, and of the selection: what was hidden is
 * no longer selected, as nothing can be done to what cannot be seen. Null where the key has nothing
 * to act on. The set is the place and stays in sight when the rest is hidden.
 */
export function layoutHiddenAfter(
  state: LayoutStudioState,
  what: 'selected' | 'others' | 'none',
): { hidden: string[]; selection: ViewSelection; newlyHidden: number } | null {
  if (what === 'none') return state.hidden.length === 0 ? null : { hidden: [], selection: state.selection, newlyHidden: 0 };
  const held = selectedEntityIds(state.selection).filter((id) => !isKitAsset(sceneOf(state)?.entities.find((entity) => entity.id === id)?.assetId));
  if (held.length === 0) return null;
  const going = (what === 'selected' ? held : subjectIds(state).filter((id) => !held.includes(id))).filter((id) => !state.hidden.includes(id));
  if (going.length === 0) return null;
  return { hidden: [...state.hidden, ...going], selection: what === 'selected' ? null : state.selection, newlyHidden: going.length };
}

const selectionOf = (ids: string[]): ViewSelection =>
  ids.length === 0 ? null : ids.length === 1 ? { kind: 'entity', entityId: ids[0] } : { kind: 'entities', entityIds: ids };

/** What A, Alt+A and Ctrl+I make of the selection. */
export function layoutSelectionAfter(state: LayoutStudioState, what: 'all' | 'none' | 'invert'): ViewSelection {
  if (what === 'none') return null;
  // What is out of sight is not selected by a key that selects what is there to see.
  const all = subjectIds(state).filter((id) => !state.hidden.includes(id));
  if (what === 'all') return selectionOf(all);
  const held = selectedEntityIds(state.selection);
  return selectionOf(all.filter((id) => !held.includes(id)));
}

/**
 * Opens a shot of the layout, of this scene or another, at a moment of it. What is selected stays
 * where the shot still has it: the shots of one scene film the same people. Nothing for a shot the
 * layout does not have.
 */
export function openLayoutShot(store: LayoutStudioStore, shotId: string, at = 0): void {
  const state = store.getState();
  const found = state.doc && layoutShotById(state.doc, shotId);
  if (!found) return;
  const place = { doc: state.doc, sceneId: found.scene.id, shotId };
  const elsewhere = state.sceneId !== place.sceneId;
  store.setState({
    sceneId: place.sceneId,
    shotId,
    playing: false,
    time: Math.min(Math.max(0, at), found.shot.duration),
    tool: null,
    filmView: null,
    selection: elsewhere ? null : selectionIn({ ...place, selection: state.selection }),
    // Hidden by the ids of a scene's subjects, which another scene may give to others.
    ...(elsewhere && state.hidden.length > 0 ? { hidden: [] } : {}),
  });
}

/**
 * Selects a cut of a film: its settings are beside the strip, and Delete is its. What was selected
 * in the shot is let go, since one press of Delete is about one thing: somebody selected after it is
 * what the key removes again, with the cut's settings still there.
 */
export function selectFilmCut(store: LayoutStudioStore, filmId: string, index: number): void {
  store.setState({ filmCut: { filmId, index }, selection: null });
}

/**
 * Where the focus goes before a cut is taken out: to the cut that will have its place, or to the open
 * shot's button with none left. The one that had it is about to leave the page and take it along.
 */
export function leaveFilmCut(index: number): void {
  const faces = document.querySelectorAll<HTMLElement>('[data-layout-studio-cut] > button');
  const next = faces.length > 1 ? faces[Math.min(index, faces.length - 2)] : document.querySelector<HTMLElement>('[data-layout-studio-shot-chip]');
  next?.focus();
}

/** Takes a cut out of its film. False where there is no such cut, or the edit was turned down. */
export function removeFilmCut({ store, controller }: { store: LayoutStudioStore; controller: LayoutStudioController }, filmId: string, index: number): boolean {
  const film = layoutFilmById(store.getState().doc, filmId);
  if (!film?.cuts[index] || !controller.commit(LAYOUT_STUDIO_WORDS.film.edits.removed, [withCutRemoved(film, index)])) return false;
  store.setState({ filmCut: null });
  return true;
}

/** Puts a film on screen, from its start or from a cut, with the open shot left as it is. */
export function showLayoutFilm(store: LayoutStudioStore, filmId: string, playing: boolean, from = 0): void {
  store.setState({ playing: false, filmView: { id: filmId, time: from, playing } });
}

/** Runs a transport command against the store. The one place the clock is moved from the page. */
export function runLayoutStudioCommand(store: LayoutStudioStore, command: LayoutStudioTransportCommand): void {
  const state = store.getState();
  // The film's clock while one is on screen, else the shot's.
  const { time, playing, duration, fps } = layoutStudioClock(state);
  const film = filmOnScreen(state);
  const held = (seconds: number): number => Math.min(Math.max(0, seconds), duration);
  switch (command.kind) {
    case 'togglePlay':
      // Play from the end starts the shot, or the film, again.
      setLayoutStudioClock(store, playing ? { playing: false } : { playing: true, time: time >= duration ? 0 : time });
      return;
    case 'stepFrames':
      setLayoutStudioClock(store, { playing: false, time: stepFrames(time, command.frames, fps, duration) });
      return;
    case 'stepSeconds':
      setLayoutStudioClock(store, { playing: false, time: snapToFrame(held(time + command.seconds), fps, duration) });
      return;
    case 'toStart':
      setLayoutStudioClock(store, { playing: false, time: 0 });
      return;
    case 'toEnd':
      setLayoutStudioClock(store, { playing: false, time: duration });
      return;
    case 'toggleCameraView':
      store.setState({ lookThrough: !state.lookThrough });
      return;
    case 'jumpKey': {
      // A frame's width of slack: the playhead sits on a frame, and a key a hair off it is this one.
      const slack = 0.5 / fps;
      // In a film the places to jump between are its cuts.
      const times = film ? film.cuts.map((cut) => cut.startS) : layoutKeyTimes(state);
      const to = command.direction > 0 ? times.find((at) => at > time + slack) : [...times].reverse().find((at) => at < time - slack);
      if (to !== undefined) setLayoutStudioClock(store, { playing: false, time: held(to) });
      return;
    }
  }
}

/** Runs a key's editing command: the same calls the panels' buttons make. */
export function runLayoutStudioEdit(
  { store, controller, modal }: { store: LayoutStudioStore; controller: LayoutStudioController; modal?: LayoutStudioModal },
  command: LayoutStudioEditCommand,
): void {
  const state = store.getState();
  // Deliver's view is the clip: nothing in it is picked up, dragged or removed. Undo, redo and
  // the way to another step stay, except while a clip is being drawn: the controller turns those
  // down then, and says why.
  if (state.mode === 'deliver' && !['undo', 'redo', 'mode'].includes(command.kind)) return;
  // So is a film on screen: Escape goes back to the shot that is open.
  if (state.filmView && !['undo', 'redo', 'mode'].includes(command.kind)) {
    if (command.kind === 'letGo') store.setState({ filmView: null });
    return;
  }
  if (layoutExportIsDrawing(state) && !['undo', 'redo', 'mode'].includes(command.kind)) return;
  switch (command.kind) {
    case 'undo':
      controller.undo();
      return;
    case 'redo':
      controller.redo();
      return;
    case 'duplicate':
      controller.duplicateSelected();
      return;
    case 'duplicateAndHold': {
      // The copy stands where its original does, and is the pointer's at once. Put back, it is
      // taken out again: left there it would stand inside its original, unseen, in every clip.
      const original = state.selection;
      const takeOut = (): void => {
        // As if it had not been made: a redo would stand the copy inside its original again.
        controller.takeBack();
        store.setState({ selection: original });
      };
      if (!controller.duplicateSelected({ inPlace: true })) return;
      // Kept, the move that takes the copy out of its original is the same step as the copy: one
      // Undo takes both back, where two steps left the copy inside its original after the first.
      controller.joinNext();
      if (modal?.begin('move', takeOut)) return;
      // Nothing could take hold of it (the camera's view, the assistant answering): a step aside, then.
      takeOut();
      controller.duplicateSelected();
      return;
    }
    case 'hold':
      modal?.begin(command.transform);
      return;
    case 'select':
      store.setState({ selection: layoutSelectionAfter(state, command.what) });
      return;
    case 'clear':
      controller.clearTransform(command.what);
      return;
    case 'insertKey':
      controller.insertKey();
      return;
    case 'view':
      // Through the shot's camera there is no side to look from: the free view comes back first.
      if (state.lookThrough) store.setState({ lookThrough: false });
      controller.viewFrom(command.side);
      return;
    case 'frame':
      if (state.lookThrough) store.setState({ lookThrough: false });
      controller.frameSelection();
      return;
    case 'orbit':
      if (!state.lookThrough) controller.turnView(command.azimuth, command.polar);
      return;
    case 'zoom':
      if (!state.lookThrough) controller.zoomView(command.factor);
      return;
    case 'hide': {
      const next = layoutHiddenAfter(state, command.what);
      if (!next && command.what === 'selected' && state.selection?.kind === 'effect') controller.announce(LAYOUT_STUDIO_WORDS.outline.effectStays);
      if (!next) return;
      store.setState({ hidden: next.hidden, selection: next.selection });
      controller.announce(next.newlyHidden > 0 ? LAYOUT_STUDIO_WORDS.outline.hid(next.newlyHidden) : LAYOUT_STUDIO_WORDS.outline.shownAll);
      return;
    }
    case 'remove':
      // A key pressed with nothing selected is a slip, not a request to be told off for.
      if (state.selection) controller.removeSelected();
      else if (state.filmCut && state.mode === 'shoot') removeFilmCut({ store, controller }, state.filmCut.filmId, state.filmCut.index);
      return;
    case 'gizmo':
      store.setState({ gizmo: command.gizmo });
      // With something selected the key takes hold of it; with nothing it is the gizmo's mode alone.
      modal?.begin(command.gizmo === 'translate' ? 'move' : 'turn');
      return;
    case 'toggleMarkTool':
      store.setState(state.tool?.kind === 'mark' ? { tool: null } : { tool: { kind: 'mark' }, mode: 'shoot', selection: layoutMarkToolSelection(state) });
      return;
    case 'mode':
      controller.enterMode(command.mode);
      return;
    case 'letGo':
      store.setState(state.tool ? { tool: null } : state.selection ? { selection: null } : { filmCut: null });
      return;
    default:
      command satisfies never;
  }
}
