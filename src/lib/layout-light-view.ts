/**
 * The scene's lamps, in the studio's 3D view. With no lamps in the layout nothing is made, so every
 * layout without them is drawn exactly as before; and the exported look hides every light there is.
 * They cast no shadows: each would cost six more passes over the scene.
 */

import * as THREE from 'three';

import type { V3 } from '@/vendor/blockout/engine/types';

import { lampPosition, type LayoutLamp } from './layout-light';

const REACH_M = 14;
/** What level 1 is, in the renderer's own units: about twice one of the club preset's lights. */
const FULL = 80;

export interface LayoutLampRig {
  /** Makes the lights what the layout holds. */
  set(lamps: readonly LayoutLamp[] | undefined): void;
  /** Puts each where it is now: one on a car goes with the car, wherever the car is drawn. */
  follow(drawnOf: (entityId: string) => THREE.Object3D | undefined): void;
}

/** `aids` is the view's group of editor aids, which no export draws: a small bulb shows where each lamp is. */
export function createLampRig(scene: THREE.Scene, aids: THREE.Object3D): LayoutLampRig {
  const rig: Array<{ lamp: LayoutLamp; light: THREE.PointLight; bulb: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial> }> = [];
  const put = ({ light, bulb }: (typeof rig)[number], { x, y, z }: V3) => {
    light.position.set(x, y, z);
    bulb.position.set(x, y, z);
  };
  const drop = (from: number) => {
    for (const { light, bulb } of rig.splice(from)) {
      scene.remove(light);
      light.dispose();
      aids.remove(bulb);
      bulb.geometry.dispose();
      bulb.material.dispose();
    }
  };
  return {
    set(lamps = []) {
      drop(lamps.length);
      lamps.forEach((lamp, index) => {
        let one = rig[index];
        if (!one) {
          one = { lamp, light: new THREE.PointLight(), bulb: new THREE.Mesh(new THREE.SphereGeometry(0.08, 12, 8), new THREE.MeshBasicMaterial()) };
          one.light.distance = REACH_M;
          rig.push(one);
          scene.add(one.light);
          aids.add(one.bulb);
        }
        one.lamp = lamp;
        one.light.color.set(lamp.color);
        one.light.intensity = lamp.level * FULL;
        one.bulb.material.color.set(lamp.color);
        put(one, lampPosition(lamp));
      });
    },
    follow(drawnOf) {
      for (const one of rig) {
        const on = one.lamp.on ? drawnOf(one.lamp.on) : undefined;
        if (on) put(one, lampPosition(one.lamp, { position: on.position, heading: on.rotation.y }));
      }
    },
  };
}
