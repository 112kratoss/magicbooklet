// What every model of ours shares: the way it takes its label's colour. Imports three.js, so only the
// vendored viewport's side may import this (layout-studio-lazy-boundary.test.ts).
import * as THREE from 'three';

import type { BuiltAsset } from '@/vendor/blockout/viewport/builders';

import { FLAT_OWN_COLOUR_KEY } from './layout-view-looks';

const TINT_SHARE = 0.65;

/** Tints every solid toward a label's colour, as the stand-ins are, or gives each its own back. */
export function tintSolids(group: THREE.Group): BuiltAsset['setTint'] {
  const tint = new THREE.Color();
  return (color) => {
    group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      // A part with a colour of its own keeps it, whatever the thing is labelled.
      if (!mesh.isMesh || mesh.userData[FLAT_OWN_COLOUR_KEY]) return;
      const material = mesh.material as THREE.MeshLambertMaterial;
      material.color.setHex(mesh.userData.origColor as number);
      if (color !== null) material.color.lerp(tint.set(color), TINT_SHARE);
    });
  };
}
