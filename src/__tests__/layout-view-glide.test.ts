import { PerspectiveCamera } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { describe, expect, it } from 'vitest';

import { createViewGlide, VIEW_GLIDE_MS, viewDampingFor } from '@/lib/layout-view-glide';

// The view's own controls, as the viewport sets them up, with no renderer: `update()` is arithmetic.
function controls() {
  const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
  camera.position.set(9, 7, 9);
  const made = new OrbitControls(camera, document.createElement('div'));
  made.enableDamping = true;
  made.dampingFactor = 0.12;
  made.target.set(0, 1, 0);
  made.update();
  return made;
}

/** The last move of a drag before the button is let go: about 13px on a 900px view. */
const letGo = (made: OrbitControls): void => {
  (made as unknown as { _rotateLeft(angle: number): void })._rotateLeft(0.09);
};

/** Frames the view would draw in each window of time, stepping at `fps`: a frame is drawn when a step answers true. */
function framesDrawn(step: (now: number, dt: number) => boolean, fps: number, windows: [number, number][]): number[] {
  const drawn = windows.map(() => 0);
  const dt = 1 / fps;
  for (let tick = 1; tick * dt * 1000 <= windows[windows.length - 1][1]; tick++) {
    const now = tick * dt * 1000;
    if (!step(now, dt)) continue;
    windows.forEach(([from, to], index) => {
      if (now > from && now <= to) drawn[index]++;
    });
  }
  return drawn;
}

describe("the glide of the view's camera after a drag", () => {
  it('went on by the frame, not by the clock, as upstream stepped it: a slow machine was still drawing seconds later', () => {
    // What the spec met on CI's software renderer: 1.2 s after a drag, four frames in 400 ms of
    // doing nothing. The damping takes a fixed share of what is left at every step, so at ten
    // steps a second the same glide lasts six times as long as at sixty.
    const slow = controls();
    letGo(slow);
    const [atTenASecond] = framesDrawn(() => slow.update(), 10, [[1200, 1600]]);
    // Every step of those 400 ms drew.
    expect(atTenASecond).toBeGreaterThanOrEqual(4);
    const fast = controls();
    letGo(fast);
    const [atSixtyASecond] = framesDrawn(() => fast.update(), 60, [[1200, 1600]]);
    expect(atSixtyASecond).toBeLessThanOrEqual(1);
  });

  it('ends, at any frame rate, a set time after the drag is let go', () => {
    for (const fps of [10, 20, 30, 60, 120]) {
      const made = controls();
      const glide = createViewGlide(made);
      expect(glide.atRest).toBe(true);
      glide.began();
      letGo(made);
      expect(glide.atRest).toBe(false);
      glide.ended(0);
      expect(glide.atRest).toBe(false);
      const [gliding, after] = framesDrawn((now, dt) => glide.step(now, dt), fps, [
        [0, VIEW_GLIDE_MS + 1000 / fps],
        [VIEW_GLIDE_MS + 1000 / fps, VIEW_GLIDE_MS + 3000],
      ]);
      // It glides: frames are drawn while it does. Then it is at rest, and says so.
      expect(gliding, `${fps} fps`).toBeGreaterThan(2);
      expect(after, `${fps} fps`).toBe(0);
      expect(glide.atRest, `${fps} fps`).toBe(true);
      // The controls are left as they were found, damping on, for the next drag.
      expect(made.enableDamping).toBe(true);
    }
  });

  it('comes to rest in the same place at any frame rate, to within what the eye can tell', () => {
    const rest = (fps: number) => {
      const made = controls();
      const glide = createViewGlide(made);
      glide.began();
      letGo(made);
      glide.ended(0);
      framesDrawn((now, dt) => glide.step(now, dt), fps, [[0, VIEW_GLIDE_MS + 500]]);
      return made.object.position.clone();
    };
    const at60 = rest(60);
    // A whole glide turns the view by what the last move asked for, however many steps it is cut into.
    expect(rest(10).distanceTo(at60)).toBeLessThan(0.05);
    expect(rest(120).distanceTo(at60)).toBeLessThan(0.05);
  });

  it('is held open while the pointer is down, and draws nothing for a scroll that left nothing to glide', () => {
    const made = controls();
    const glide = createViewGlide(made);
    glide.began();
    letGo(made);
    // Held for a long while without moving: no end comes, and it is not at rest.
    framesDrawn((now, dt) => glide.step(now, dt), 60, [[0, 5000]]);
    expect(glide.atRest).toBe(false);
    glide.ended(5000);
    framesDrawn((now, dt) => glide.step(now, dt), 60, [[0, 5000 + VIEW_GLIDE_MS + 100]]);
    expect(glide.atRest).toBe(true);

    // A wheel begins and ends in one event, and the controls have applied it by then: the glide's
    // end has nothing to draw.
    const wheeled = controls();
    const after = createViewGlide(wheeled);
    after.began();
    after.ended(0);
    const [drawn] = framesDrawn((now, dt) => after.step(now, dt), 60, [[0, VIEW_GLIDE_MS + 500]]);
    expect(drawn).toBe(0);
    expect(after.atRest).toBe(true);
  });

  it('damps by the clock: the share taken in a frame grows with the time the frame took', () => {
    expect(viewDampingFor(1 / 60)).toBeCloseTo(0.12, 9);
    // Two frames at 120 a second leave what one at 60 leaves.
    expect((1 - viewDampingFor(1 / 120)) ** 2).toBeCloseTo(0.88, 9);
    expect(1 - viewDampingFor(0.1)).toBeCloseTo(0.88 ** 6, 9);
    expect(viewDampingFor(0)).toBe(0);
    expect(viewDampingFor(-1)).toBe(0);
    // A tab that slept: never more than the whole of what is left.
    expect(viewDampingFor(60)).toBeLessThanOrEqual(1);
  });
});
