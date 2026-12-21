// The glide of the 3D view's own camera after a drag, bounded by the clock.
//
// The view's controls damp: each step takes a fixed share of what is left of a turn, so a drag
// that is let go glides to rest. Upstream stepped them once a frame with a fixed share, which ties
// the glide to the frame rate: at sixty frames a second it is over in about a second, at ten it
// lasts seven, and through its tail the camera moves by less than the controls call a move for a
// few frames, then by enough, so frames go on being drawn at odd moments long after the hand has
// left. The view draws on demand, and a studio that draws while nothing happens is a fault.
//
// Here the share is taken by the clock, so the glide is the same length at any frame rate, and it
// ends: a set time after the pointer is let go the last of it is applied in one step and the
// camera is at rest, which the view can then say. No three.js: the controls are whatever damps.

/** How long the camera may glide after a drag or a scroll is let go. */
export const VIEW_GLIDE_MS = 600;
/** The share of a turn taken in a frame at sixty a second: upstream's damping factor. */
export const VIEW_DAMPING_AT_60 = 0.12;

/** The share to take in a frame that took `dtSeconds`, leaving what frames of a sixtieth would. */
export function viewDampingFor(dtSeconds: number): number {
  if (!(dtSeconds > 0)) return 0;
  return 1 - Math.pow(1 - VIEW_DAMPING_AT_60, dtSeconds * 60);
}

/** What the glide needs of the view's controls: three's OrbitControls, or a stand-in. */
export interface GlidingControls {
  enableDamping: boolean;
  dampingFactor: number;
  /** Steps the camera. True when it moved by enough to be drawn. */
  update(): boolean;
}

export interface ViewGlide {
  /** A drag or a scroll began: the camera is the pointer's until it is let go. */
  began(): void;
  /** It was let go at `now` (milliseconds): the glide has until `VIEW_GLIDE_MS` later. */
  ended(now: number): void;
  /** One frame's step of the controls. True when the frame is to be drawn. */
  step(now: number, dtSeconds: number): boolean;
  /** No pointer holds the camera and no glide is left to run. */
  readonly atRest: boolean;
}

export function createViewGlide(controls: GlidingControls): ViewGlide {
  let held = false;
  let endsAt: number | null = null;
  // Whether the camera has moved since it was let go: the resting pose is then drawn once, even
  // where the last step is smaller than the controls call a move.
  let glided = false;
  return {
    began() {
      held = true;
      endsAt = null;
    },
    ended(now) {
      held = false;
      endsAt = now + VIEW_GLIDE_MS;
      glided = false;
    },
    step(now, dtSeconds) {
      if (!held && endsAt !== null && now >= endsAt) {
        endsAt = null;
        // With the damping off, one step applies all that is left and leaves nothing to glide.
        controls.enableDamping = false;
        let moved: boolean;
        try {
          moved = controls.update();
        } finally {
          controls.enableDamping = true;
        }
        return moved || glided;
      }
      controls.dampingFactor = viewDampingFor(dtSeconds);
      const moved = controls.update();
      if (moved && endsAt !== null) glided = true;
      return moved;
    },
    get atRest() {
      return !held && endsAt === null;
    },
  };
}
