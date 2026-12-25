// A film on the studio's screen: which one, its clock, and who draws it. Beside the shot's own clock
// (`time`, `playing`), not in it: the shot that is open, its playhead and its selection are as they
// were when the film is closed. No React.
import type { LayoutDoc } from './layout-doc-limits';
import { layoutFilmById, planLayoutFilm, type LayoutFilmPlan } from './layout-film-frames';
import { createLayoutFilmSource, type LayoutFilmSource } from './layout-film-source';
import { layoutClipSize } from './layout-export-plan';
import { layoutExportIsDrawing, shotDuration, shotFps, type LayoutStudioState, type LayoutStudioStore } from './layout-studio-store';
import type { LayoutCleanFrameSource } from './layout-view-host';

const plans = new WeakMap<LayoutDoc, Map<string, LayoutFilmPlan | null>>();

/** A film's plan, worked out once for a document: the same object while the document is the same. */
export function layoutFilmPlanOf(doc: LayoutDoc | null, filmId: string | null | undefined): LayoutFilmPlan | null {
  if (!doc || !filmId) return null;
  const known = plans.get(doc) ?? new Map<string, LayoutFilmPlan | null>();
  if (!plans.has(doc)) plans.set(doc, known);
  if (!known.has(filmId)) {
    const film = layoutFilmById(doc, filmId);
    known.set(filmId, film && planLayoutFilm(doc, film));
  }
  return known.get(filmId) ?? null;
}

/** The film on screen, or null while a shot is. */
export const filmOnScreen = (state: Pick<LayoutStudioState, 'doc' | 'filmView'>): LayoutFilmPlan | null =>
  layoutFilmPlanOf(state.doc, state.filmView?.id);

export interface LayoutStudioClock {
  time: number;
  playing: boolean;
  duration: number;
  fps: number;
}

/** The clock of what is on screen: the film's while one is, else the open shot's. */
export function layoutStudioClock(state: LayoutStudioState): LayoutStudioClock {
  const film = filmOnScreen(state);
  return film && state.filmView
    ? { time: state.filmView.time, playing: state.filmView.playing, duration: film.durationS, fps: film.fps }
    : { time: state.time, playing: state.playing, duration: shotDuration(state), fps: shotFps(state) };
}

/** Moves the clock of what is on screen. */
export function setLayoutStudioClock(store: LayoutStudioStore, patch: { time?: number; playing?: boolean }): void {
  const { filmView } = store.getState();
  store.setState(filmView ? { filmView: { ...filmView, ...patch } } : patch);
}

/** A pause longer than this between two frames is a page that was hidden, not a slow frame. */
const LONGEST_STEP_S = 0.25;

export interface LayoutFilmPlayerOptions {
  store: LayoutStudioStore;
  frames: LayoutCleanFrameSource;
  /** Puts the film's picture over the view, or takes it away. */
  show(canvas: HTMLCanvasElement | null): void;
  requestFrame?(run: (nowMs: number) => void): number;
  cancelFrame?(handle: number): void;
  makeSource?: typeof createLayoutFilmSource;
}

/**
 * Draws the film on screen, with the same source its clip is made from: what is seen is what is
 * exported. Its clock is the wall's, so a slow machine drops frames and keeps the cuts in time.
 */
export function createLayoutFilmPlayer({
  store,
  frames,
  show,
  requestFrame = (run) => window.requestAnimationFrame(run),
  cancelFrame = (handle) => window.cancelAnimationFrame(handle),
  makeSource = createLayoutFilmSource,
}: LayoutFilmPlayerOptions): { stop(): void } {
  let source: LayoutFilmSource | null = null;
  let of: { doc: LayoutDoc | null; id: string } | null = null;
  let drawnFrame = -1;
  let shown: HTMLCanvasElement | null = null;
  let handle: number | null = null;
  let last: number | null = null;
  // Drawing puts a shot before the view, which is a change of the store's state heard here too.
  let drawing = false;

  const putDown = () => {
    source?.release();
    source = null;
    of = null;
    drawnFrame = -1;
  };
  const rest = () => {
    if (handle !== null) cancelFrame(handle);
    handle = null;
    last = null;
  };
  const tick = (now: number) => {
    handle = requestFrame(tick);
    const passed = last === null ? 0 : Math.min(LONGEST_STEP_S, (now - last) / 1000);
    last = now;
    const state = store.getState();
    const plan = filmOnScreen(state);
    if (!plan || !state.filmView || passed === 0) return;
    const time = state.filmView.time + passed;
    if (time < plan.durationS) setLayoutStudioClock(store, { time });
    else setLayoutStudioClock(store, state.loop ? { time: 0 } : { time: plan.durationS, playing: false });
  };

  const sync = (state: LayoutStudioState, previous: LayoutStudioState | null) => {
    if (drawing) return;
    const { filmView, doc } = state;
    if (filmView && !filmOnScreen(state)) return store.setState({ filmView: null });
    // Something of the shot's was picked up or opened: the shot is what is wanted on screen. Not in
    // Deliver, whose panel says which of the two the clip is of.
    if (
      filmView &&
      state.mode !== 'deliver' &&
      previous?.filmView === filmView &&
      (['selection', 'tool', 'lookThrough', 'shotId', 'sceneId', 'mode'] as const).some((key) => state[key] !== previous[key])
    ) {
      return store.setState({ filmView: null });
    }
    if (!filmView) {
      rest();
      if (source) putDown();
      if (shown) show(null);
      shown = null;
      return;
    }
    // An export draws with the same view: its frames go first, and the film's last picture stays up.
    if (layoutExportIsDrawing(state)) {
      rest();
      drawing = true;
      putDown();
      drawing = false;
      return;
    }
    drawing = true;
    try {
      if (!of || of.doc !== doc || of.id !== filmView.id) {
        putDown();
        source = doc && makeSource(frames, doc, filmView.id);
        of = { doc, id: filmView.id };
      }
      if (source) {
        const frame = Math.min(Math.floor(filmView.time * source.plan.fps + 1e-6), source.plan.frameCount - 1);
        if (frame !== drawnFrame) {
          const { width, height } = layoutClipSize(source.plan.aspect);
          source.draw(frame / source.plan.fps, width, height);
          drawnFrame = frame;
        }
        if (shown !== source.canvas) show((shown = source.canvas));
      }
    } finally {
      drawing = false;
    }
    if (filmView.playing && handle === null) handle = requestFrame(tick);
    if (!filmView.playing) rest();
  };

  const unsubscribe = store.subscribe(sync);
  sync(store.getState(), null);
  return {
    stop() {
      unsubscribe();
      rest();
      drawing = true;
      putDown();
      if (shown) show(null);
      shown = null;
    },
  };
}
