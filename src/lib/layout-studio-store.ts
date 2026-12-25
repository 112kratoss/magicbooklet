// The layout studio's state: one small store per open studio, with no React and no three.js in it.
// The 3D view reads it through a host (layout-view-host.ts) and React reads it with
// `useLayoutStudio` (use-layout-studio.ts), each from its own slice.
//
// Three kinds of state live here and change at three speeds. The document changes when an edit is
// committed. The session (mode, selection, tool, which view) changes on a press. The clock (time,
// playing) changes every frame while a shot plays, which is why nothing drawn by React selects
// `time`: the playhead and the timecode are written straight to the page by a subscriber.
import type { LayoutDoc } from './layout-doc-limits';
import type { LayoutModalHud } from './layout-studio-modal';
import {
  sceneOf,
  selectedEntityIds,
  shotOf,
  type LayoutShotPlace,
  type ViewSelection,
  type ViewportGesture,
  type ViewportHost,
  type ViewportHostState,
} from './layout-view-host';

/** Where the open layout stands with the server. `local` is a layout not yet stored: the sample. */
export type LayoutSaveState = 'local' | 'unsaved' | 'saving' | 'saved' | 'failed' | 'conflict';

/**
 * Why the layout's last save, or the copy asked for, was not stored. `failed`: nothing is known
 * (no answer, a server error, too many requests), and the same request may well go through.
 * `missing`: the layout is gone from the server. `refused`: the server turned it down, with its
 * code and its sentence.
 */
export type LayoutSaveProblem = { kind: 'failed' } | { kind: 'missing' } | { kind: 'refused'; code: string | null; message: string };

/** What the studio last had to say, for its live region and its toast. `n` makes a repeat a change. */
export interface LayoutStudioNotice {
  text: string;
  tone: 'done' | 'refused';
  n: number;
}

/**
 * Whether the layout the page was opened on is here yet. The sample is `ready` at once. `outdated`:
 * it uses something this page's code does not know (layout-features.ts), so nothing of it is open
 * and the page is to be reloaded.
 */
export type LayoutLoadState = 'ready' | 'loading' | 'missing' | 'failed' | 'outdated';

/** Where the making of a layout clip stands. */
export type LayoutDeliverPhase = 'idle' | 'checking' | 'unsupported' | 'drawing' | 'ready' | 'cancelled' | 'failed';

/** A clip that was made, kept on this page until the next one is. */
export interface LayoutDeliveredClip {
  /** Object URLs of the clip and its first and last frames, for the player, the stills and Download. */
  url: string;
  firstFrameUrl: string | null;
  lastFrameUrl: string | null;
  fileName: string;
  bytes: number;
  frames: number;
  width: number;
  height: number;
  fps: number;
  durationS: number;
  aspect: string;
  /** How long the export took, in milliseconds. */
  ms: number;
  /** The document it was made from: a layout edited since holds another, and the clip is then old. */
  doc: LayoutDoc;
  /** The model it was made for, whose limits it was held to: the one the video creator opens on. Null with no model to hold it to. */
  modelId: string | null;
  sceneId: string;
  /** The shot it is of, or the film, by the id the export is recorded under. */
  shotId: string;
  /** The film it is of. None for a shot's. */
  filmId?: string | null;
}

export interface LayoutDeliverState {
  phase: LayoutDeliverPhase;
  /** Frames drawn of the frames to draw, while `drawing`. */
  done: number;
  total: number;
  clip: LayoutDeliveredClip | null;
  /** Where sending the clip to the creator's account stands; `stored` has an `exportId`. */
  storing: 'idle' | 'storing' | 'stored' | 'failed';
  /** Why it failed, where there is more to say than that it did: the clip is on record with another layout. */
  storeProblem: 'clipInUse' | null;
  /** The export's record on the server: what the video creator opens on. */
  exportId: string | null;
  /**
   * The layout that record belongs to. The studio can come to show another one with the same clip
   * still in hand (a copy kept after a conflict), and an export is read through its own layout.
   */
  exportLayoutId: string | null;
}

/**
 * A clip an agent asked for, while this studio makes it. `waiting`: the request is this studio's,
 * and the creator is in the middle of something, so the layout is not held yet. It is kept apart
 * from Deliver's clip, which is the creator's own and stays as it is.
 */
export interface LayoutAgentExportState {
  phase: 'waiting' | 'drawing' | 'storing';
  /** The shot the clip is of, which need not be the one that is open. */
  sceneId: string;
  shotId: string;
  /** The agent's name, or null where it has none to show. */
  askedBy: string | null;
  /** The film the clip is of, where it is of one: `sceneId` and `shotId` are then its first cut's. */
  filmId?: string | null;
  /** The shot's own name, or the film's, as the creator reads it on the timeline. */
  shotName: string;
  done: number;
  total: number;
}

/** Whether the creator's own export is being drawn. */
export function creatorExportIsDrawing(state: { deliver: Pick<LayoutDeliverState, 'phase'> }): boolean {
  return state.deliver.phase === 'checking' || state.deliver.phase === 'drawing';
}

/** Whether an agent's clip is being drawn, in whichever step the creator is on. */
export function agentClipIsDrawing(state: { agentExport?: Pick<LayoutAgentExportState, 'phase'> | null }): boolean {
  return state.agentExport?.phase === 'drawing';
}

/**
 * Whether a clip is being drawn, for the creator or for an agent. While it is, the layout stands
 * still and the step stays open: a frame drawn after an edit would be of another document than the
 * frames before it.
 */
export function layoutExportIsDrawing(state: {
  deliver: Pick<LayoutDeliverState, 'phase'>;
  agentExport?: Pick<LayoutAgentExportState, 'phase'> | null;
}): boolean {
  return creatorExportIsDrawing(state) || agentClipIsDrawing(state);
}

/**
 * Whether a clip is being drawn, or one of the creator's own is on its way to their account, or
 * failed to get there and can be sent again from Deliver. The creator may edit meanwhile, but
 * nothing else puts another document under it: what is stored is recorded as a clip of the
 * document that is open.
 */
export function layoutExportIsUnfinished(state: Pick<LayoutStudioState, 'agentExport' | 'deliver' | 'doc' | 'mode'>): boolean {
  const { storing, clip } = state.deliver;
  const canBeSentAgain = storing === 'failed' && state.mode === 'deliver' && clip?.doc === state.doc;
  return layoutExportIsDrawing(state) || storing === 'storing' || canBeSentAgain;
}

export const IDLE_LAYOUT_DELIVER: LayoutDeliverState = { phase: 'idle', done: 0, total: 0, clip: null, storing: 'idle', storeProblem: null, exportId: null, exportLayoutId: null };

export type LayoutGuides = 'none' | 'thirds' | 'safe' | 'phone';

export interface LayoutStudioState extends ViewportHostState {
  title: string;
  deliver: LayoutDeliverState;
  /** The clip being made for an agent, or null. */
  agentExport: LayoutAgentExportState | null;
  /** A shot put before the view to be drawn, not opened (`LayoutCleanFrameSource.showShot`), or null. */
  viewShot: LayoutShotPlace | null;
  /** The newest change of an agent's the server told of: past `docVersion`, it is still to be taken. */
  agentChange: { layoutId: string; docVersion: number } | null;
  /** The model the clip is being made for, once one is chosen in Deliver. */
  deliverModelId: string | null;
  /** The film Deliver makes the clip of, or null for the open shot. */
  deliverFilmId: string | null;
  /** The film on screen in place of the open shot, with a clock of its own (layout-film-player.ts), or null. */
  filmView: { id: string; time: number; playing: boolean } | null;
  /** The lines laid over a framed picture to compose by. The studio's own, in no layout and no clip. */
  guides: LayoutGuides;
  /** The cut that is selected on the film strip, by its film and its place in it, or null. */
  filmCut: { filmId: string; index: number } | null;
  /** The film the strip shows, where there is more than one. */
  stripFilmId: string | null;
  loadState: LayoutLoadState;
  /** What a drag of the gizmo does: move the selection, or turn it. */
  gizmo: 'translate' | 'rotate';
  /** The transform the keyboard is holding (layout-studio-modal.ts), as the view's readout shows it, or null. */
  modal: LayoutModalHud | null;
  /** The stored layout's id, or null while the layout lives only on this page. */
  layoutId: string | null;
  /** The stored layout's version as the server last gave it: a save names it, and a stale one is refused. */
  docVersion: number;
  saveState: LayoutSaveState;
  /** Set with `failed`, and with `conflict` when the copy asked for could not be made. */
  saveProblem: LayoutSaveProblem | null;
  /**
   * A save failed and none has landed since. An edit turns `failed` back into `unsaved`, which
   * says nothing of whether the next try will land, so leaving is asked about while this stands.
   */
  saveFailing: boolean;
  canUndo: boolean;
  canRedo: boolean;
  notice: LayoutStudioNotice | null;
  /**
   * The assistant is answering a message (layout-studio-assistant.ts). The layout was saved for it
   * and its answer is a change to exactly that version, so nothing is edited until it is back.
   */
  assistantBusy: boolean;
}

export type LayoutStudioListener = (state: LayoutStudioState, previous: LayoutStudioState) => void;

export interface LayoutStudioStore {
  getState(): LayoutStudioState;
  /** Merges a patch. A patch that changes nothing tells no listener. */
  setState(patch: Partial<LayoutStudioState>): void;
  subscribe(listener: LayoutStudioListener): () => void;
}

/**
 * What changing step does besides changing step. Any change puts the tool down: a tool belongs to
 * the panel that offered it. Deliver also lets the selection go and stops the shot, since its view
 * is the clip's own picture, which holds no selection. A film on screen is taken down.
 */
export function enterLayoutMode(mode: LayoutStudioState['mode']): Partial<LayoutStudioState> {
  const change = { mode, tool: null, filmView: null };
  return mode === 'deliver' ? { ...change, selection: null, playing: false } : change;
}

/**
 * What stops when the 3D view is gone: the clocks, the shot's and the film's, with nobody to draw
 * them. A film on screen in Shoot is taken down with the view. In Deliver it stays, at rest: the
 * panel says the clip is of it, and the view that comes back shows it again.
 */
export function layoutViewLost({ mode, filmView }: Pick<LayoutStudioState, 'mode' | 'filmView'>): Partial<LayoutStudioState> {
  return { playing: false, filmView: mode === 'deliver' && filmView ? { ...filmView, playing: false } : null };
}

/** A studio's state with nothing open, for a caller to fill in what it has. */
export function initialLayoutStudioState(overrides: Partial<LayoutStudioState> = {}): LayoutStudioState {
  return {
    title: '',
    deliver: IDLE_LAYOUT_DELIVER,
    agentExport: null,
    viewShot: null,
    agentChange: null,
    deliverModelId: null,
    deliverFilmId: null,
    filmView: null,
    guides: 'none',
    filmCut: null,
    stripFilmId: null,
    loadState: 'ready',
    gizmo: 'translate',
    modal: null,
    layoutId: null,
    docVersion: 0,
    saveState: 'local',
    saveProblem: null,
    saveFailing: false,
    canUndo: false,
    canRedo: false,
    notice: null,
    assistantBusy: false,
    mode: 'stage',
    readOnly: false,
    doc: null,
    sceneId: null,
    shotId: null,
    selection: null,
    tool: null,
    lookThrough: false,
    pipSize: 'small',
    showMarks: true,
    showPaths: true,
    hidden: [],
    playing: false,
    time: 0,
    loop: true,
    ...overrides,
  };
}

export function createLayoutStudioStore(initial: LayoutStudioState): LayoutStudioStore {
  let state = initial;
  const listeners = new Set<LayoutStudioListener>();
  return {
    getState: () => state,
    setState(patch) {
      const keys = Object.keys(patch) as (keyof LayoutStudioState)[];
      if (keys.every((key) => Object.is(state[key], patch[key]))) return;
      const previous = state;
      state = { ...state, ...patch };
      // A copy, so a listener that unsubscribes while being told does not skip the next one.
      for (const listener of [...listeners]) listener(state, previous);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The length of the open shot in seconds, or 0 with no shot. */
export function shotDuration(state: LayoutStudioState): number {
  return shotOf(state)?.duration ?? 0;
}

/** The open shot's frame rate, or 24 with no shot. */
export function shotFps(state: LayoutStudioState): number {
  return shotOf(state)?.fps ?? 24;
}

/** A time held to the open shot, in seconds. */
export function clampToShot(state: LayoutStudioState, time: number): number {
  return Math.min(Math.max(Number.isFinite(time) ? time : 0, 0), shotDuration(state));
}

/**
 * What a press in the view makes of the selection. A plain press selects what it landed on, or
 * nothing. A shift-press on a subject adds it to the selection or takes it out; a shift-press on
 * nothing keeps the selection.
 */
export function selectionAfterPick(
  selection: ViewSelection,
  target: Extract<ViewportGesture, { kind: 'picked' }>['target'],
  additive: boolean,
): ViewSelection {
  if (!target) return additive ? selection : null;
  if (target.kind === 'camera') return { kind: 'camera' };
  if (target.kind === 'effect') return { kind: 'effect', effectId: target.effectId };
  if (!additive) return { kind: 'entity', entityId: target.entityId };
  const held = selectedEntityIds(selection);
  const next = held.includes(target.entityId) ? held.filter((id) => id !== target.entityId) : [...held, target.entityId];
  if (next.length === 0) return null;
  return next.length === 1 ? { kind: 'entity', entityId: next[0] } : { kind: 'entities', entityIds: next };
}

/**
 * What the view is told is open. While an agent's clip is drawn, or a shot is shown to be drawn
 * (`viewShot`, which goes first), that is the shot being drawn, at rest and with nothing to take hold of: the frames come from the view's one scene, where a
 * subject under the hand is drawn where the hand has it. The studio around the view keeps the
 * shot, the selection and the clock the creator left.
 */
function stateForView(state: LayoutStudioState): LayoutStudioState {
  const drawn = state.viewShot ?? (agentClipIsDrawing(state) ? state.agentExport : null);
  if (!drawn) return state;
  const { sceneId, shotId } = drawn;
  const still = { ...state, readOnly: true, playing: false };
  return state.sceneId === sceneId && state.shotId === shotId ? still : { ...still, sceneId, shotId, selection: null, time: 0 };
}

/**
 * The host the 3D view is handed. A press that picks something is a session write and is made here.
 * Every other gesture would change the document, which only its owner may do, so it goes to
 * `onGesture`.
 */
export function createViewportHost(
  store: LayoutStudioStore,
  onGesture: (gesture: Exclude<ViewportGesture, { kind: 'picked' }>) => void = () => {},
): ViewportHost {
  // The view asks many times a frame, and most answers are the store's own state.
  let asked: LayoutStudioState | null = null;
  let told: LayoutStudioState | null = null;
  const forView = (state: LayoutStudioState): LayoutStudioState => {
    if (state !== asked || !told) {
      told = stateForView(state);
      asked = state;
    }
    return told;
  };
  return {
    getState: () => forView(store.getState()),
    subscribe: (listener) => store.subscribe((state, previous) => listener(forView(state), stateForView(previous))),
    setClock(patch) {
      const state = store.getState();
      store.setState({
        ...(patch.time === undefined ? {} : { time: clampToShot(state, patch.time) }),
        ...(patch.playing === undefined ? {} : { playing: patch.playing }),
      });
    },
    report(gesture) {
      if (gesture.kind === 'picked') {
        const state = store.getState();
        // A press meant for a tool, or on another shot than the creator's, picks nothing of theirs.
        if (state.viewShot) return;
        if (agentClipIsDrawing(state) && (state.tool || forView(state).shotId !== state.shotId || forView(state).sceneId !== state.sceneId)) return;
        const picked = gesture.target?.kind === 'entity' ? gesture.target.entityId : null;
        store.setState({
          selection: selectionAfterPick(store.getState().selection, gesture.target, gesture.additive),
          // Through the shot's camera every subject is drawn and can be pressed. One that was out
          // of sight in the free view comes back into it: what is selected can be moved and
          // removed, and nothing is that cannot be seen.
          ...(picked !== null && state.hidden.includes(picked) ? { hidden: state.hidden.filter((id) => id !== picked) } : {}),
        });
        return;
      }
      if (store.getState().readOnly) return;
      onGesture(gesture);
    },
  };
}

/** How many subjects the open scene holds, its set not counted. */
export function subjectCount(state: LayoutStudioState): number {
  return (sceneOf(state)?.entities ?? []).filter((entity) => !entity.assetId.startsWith('env.')).length;
}
