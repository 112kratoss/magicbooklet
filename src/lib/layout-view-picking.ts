// Two rules of how the layout studio's 3D view reads a pointer. Only three.js's types are imported,
// so nothing of three.js reaches a bundle through this file.
import type * as THREE from 'three';

const ignoreRaycast: THREE.Object3D['raycast'] = () => {};

/**
 * Takes every sprite under `object` out of ray tests.
 *
 * three.js's `Sprite.raycast` reads `raycaster.camera.matrixWorld`, and a ray that was built from a
 * point and a direction has no camera, so it throws. Upstream's viewport casts such a ray straight
 * down to find what a dropped object should rest on, through entity roots that hold their label
 * sprites, so placing anything failed as soon as one entity had a label (upstream issue 8, still
 * true on three 0.187). A label is never something to stand on or to pick, so it is taken out of ray
 * tests where it is made, and the failing case cannot be reached from any ray.
 */
export function makeUnpickable<T extends THREE.Object3D>(object: T): T {
  object.traverse((child) => {
    if ((child as THREE.Sprite).isSprite) child.raycast = ignoreRaycast;
  });
  return object;
}

/** How far a press may travel, in CSS pixels, and still be a click on what it started over. */
export const CLICK_SLOP_PX = 4;

/**
 * Whether a press that went down at `down` and came up at `up` was a click. A press that travelled
 * further was a drag of the view (an orbit), and selects nothing: upstream selected on the way down,
 * so starting an orbit over a subject also selected it.
 */
export function isClick(down: { x: number; y: number }, up: { x: number; y: number }): boolean {
  return Math.hypot(up.x - down.x, up.y - down.y) <= CLICK_SLOP_PX;
}
