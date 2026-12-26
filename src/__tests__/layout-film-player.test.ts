// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { createLayoutFilmPlayer, layoutStudioClock } from '@/lib/layout-film-player';
import type { LayoutFilmSource } from '@/lib/layout-film-source';
import type { LayoutOpOf } from '@/lib/layout-op-schemas';
import { openLayoutShot, runLayoutStudioCommand, runLayoutStudioEdit, showLayoutFilm } from '@/lib/layout-studio-commands';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import { IDLE_LAYOUT_DELIVER, type LayoutStudioState } from '@/lib/layout-studio-store';
import type { LayoutCleanFrameSource } from '@/lib/layout-view-host';

import { sampleStudioStore } from './layout-studio-test-support';

const FILM: LayoutOpOf<'set_film'> = { op: 'set_film', filmId: 'film-1', cuts: [{ shotId: 'shot-1', toS: 1 }, { shotId: 'shot-2', fromS: 2, toS: 4 }] };

function studio(more: Partial<LayoutStudioState> = {}) {
  const store = sampleStudioStore({ mode: 'shoot', ...more });
  const controller = createLayoutStudioController(store);
  controller.commit('Shot', [{ op: 'create_shot', sceneId: 'scene-1', shotId: 'shot-2', copyCameraFrom: 'shot-1' }]);
  controller.commit('Film', [FILM]);
  const drawn: number[] = [];
  const frames = { showShot: (viewShot: LayoutStudioState['viewShot']) => (store.setState({ viewShot }), true) } as unknown as LayoutCleanFrameSource;
  const makeSource = vi.fn((source: LayoutCleanFrameSource) => {
    return {
      canvas: { name: 'film' },
      plan: { fps: 24, frameCount: 72, aspect: '16:9' },
      draw: (time: number) => {
        source.showShot({ sceneId: 'scene-1', shotId: time < 1 ? 'shot-1' : 'shot-2' });
        drawn.push(Math.round(time * 24));
      },
      release: () => void source.showShot(null),
    } as unknown as LayoutFilmSource;
  });
  const show = vi.fn();
  let queued: ((now: number) => void) | null = null;
  const player = createLayoutFilmPlayer({
    store,
    frames,
    show,
    makeSource,
    requestFrame: (run) => ((queued = run), 1),
    cancelFrame: () => void (queued = null),
  });
  /** Plays the page's frames, `ms` apart. */
  let now = 0;
  const pass = (count: number, ms = 1000 / 24) => {
    for (let i = 0; i < count; i++) {
      now += ms;
      queued?.(now);
    }
  };
  return { store, controller, player, makeSource, show, drawn, pass, waiting: () => queued !== null };
}

describe('a film on the studio screen', () => {
  it('plays by the wall clock over the view, the open shot and its playhead left as they were', () => {
    const h = studio({ time: 3, loop: false });
    showLayoutFilm(h.store, 'film-1', true);
    expect(h.show).toHaveBeenCalledTimes(1);
    expect(h.drawn).toEqual([0]);
    h.pass(13);
    expect(h.drawn.at(-1)).toBe(12);
    // A slow machine drops frames and keeps the time.
    h.pass(2, 200);
    expect(h.store.getState().filmView!.time).toBeCloseTo(0.9, 6);
    expect(h.drawn.at(-1)).toBe(21);
    expect(h.drawn.length).toBeLessThan(20);
    h.pass(20, 200);
    expect(h.store.getState().filmView).toEqual({ id: 'film-1', time: 3, playing: false });
    expect(h.drawn.at(-1)).toBe(71);
    expect(h.waiting()).toBe(false);
    expect(h.store.getState()).toMatchObject({ shotId: 'shot-1', time: 3, playing: false });
    // Closed, the view has the shot back.
    h.store.setState({ filmView: null });
    expect(h.show).toHaveBeenLastCalledWith(null);
    expect(h.store.getState().viewShot).toBeNull();
  });

  it('is the clock the transport moves, and jumps from cut to cut', () => {
    const { store } = studio({ time: 3, loop: true });
    showLayoutFilm(store, 'film-1', false);
    expect(layoutStudioClock(store.getState())).toEqual({ time: 0, playing: false, duration: 3, fps: 24 });
    runLayoutStudioCommand(store, { kind: 'jumpKey', direction: 1 });
    expect(store.getState().filmView!.time).toBe(1);
    runLayoutStudioCommand(store, { kind: 'stepFrames', frames: 2 });
    expect(store.getState().filmView!.time).toBeCloseTo(1 + 2 / 24, 9);
    runLayoutStudioCommand(store, { kind: 'toEnd' });
    runLayoutStudioCommand(store, { kind: 'togglePlay' });
    // From its end it starts again.
    expect(store.getState().filmView).toEqual({ id: 'film-1', time: 0, playing: true });
    expect(store.getState().time).toBe(3);
  });

  it('follows an edit of the film, goes with a film that is gone, and gives way to work on the shot', () => {
    const h = studio();
    showLayoutFilm(h.store, 'film-1', false, 1);
    h.controller.commit('Film', [{ ...FILM, cuts: [...FILM.cuts].reverse() }]);
    expect(h.makeSource).toHaveBeenCalledTimes(2);
    expect(h.store.getState().filmView).not.toBeNull();
    h.controller.commit('No film', [{ ...FILM, cuts: [] }]);
    expect(h.store.getState().filmView).toBeNull();
    h.controller.undo();
    for (const work of [() => h.store.setState({ selection: { kind: 'camera' } }), () => openLayoutShot(h.store, 'shot-2', 9), () => runLayoutStudioEdit(h, { kind: 'letGo' })]) {
      showLayoutFilm(h.store, 'film-1', false);
      work();
      expect(h.store.getState().filmView).toBeNull();
    }
    // The shot it opened, held to its length; Escape took the film down and nothing else.
    expect(h.store.getState()).toMatchObject({ shotId: 'shot-2', time: 8, selection: { kind: 'camera' } });
    // A key that edits does nothing under a film.
    showLayoutFilm(h.store, 'film-1', false);
    const before = h.store.getState().doc;
    runLayoutStudioEdit(h, { kind: 'remove' });
    expect(h.store.getState().doc).toBe(before);
  });

  it('gives the view to an export and takes it up again after', () => {
    const h = studio({ mode: 'deliver' });
    showLayoutFilm(h.store, 'film-1', true);
    h.pass(4);
    h.store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'drawing' } });
    // The export draws the shots it asks for, not the one the film stood on.
    expect(h.store.getState().viewShot).toBeNull();
    const drawn = h.drawn.length;
    h.pass(4);
    expect(h.drawn).toHaveLength(drawn);
    h.store.setState({ deliver: IDLE_LAYOUT_DELIVER });
    expect(h.drawn).toHaveLength(drawn + 1);
    // In Deliver the panel says what is on screen: looking through the camera is no way out of it.
    h.store.setState({ lookThrough: true });
    expect(h.store.getState().filmView).not.toBeNull();
    h.player.stop();
    expect(h.waiting()).toBe(false);
    expect(h.show).toHaveBeenLastCalledWith(null);
  });
});
