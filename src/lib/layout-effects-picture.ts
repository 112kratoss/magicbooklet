/**
 * What comes and goes in a picture of a layout that is drawn with no browser: the same bits the
 * studio draws, fewer of them, for a renderer that draws a three.js scene on the server.
 *
 * Whoever draws calls `show` before each frame, once everybody stands where the shot has them. It
 * is not for a plan from above, which poses the scene at hundreds of moments to draw its paths:
 * `planEffectWords` is what a plan says instead.
 */
import * as THREE from 'three';

import type { LayoutEntity, LayoutScene, LayoutShot } from './layout-doc-limits';
import { FOG_COLOUR, FOG_HORIZON_M, effectBoundsAt, fogLosesAt, fogsTogether, type EffectHosts, type LayoutEffect } from './layout-effects';
import { sceneHosts } from './layout-effects-hosts';
import { EffectBits, hostsAt, type EffectRoom, type RootOf } from './layout-effects-view';
import type { PictureHaze, PictureVeil } from './layout-picture-raster';
import { entitiesInShot, isPresentAt } from './layout-presence';

/** A frame a few hundred pixels wide: a flake is less than one of them, and a puff needs no more than 80 triangles. */
const PICTURE_ROOM: EffectRoom = { puffs: 600, rods: 600, flakes: 1500, roundness: 1 };

export class PictureEffects {
  private readonly bits: EffectBits | null;
  private readonly entities: ReadonlyMap<string, LayoutEntity>;
  private readonly effects: readonly LayoutEffect[];
  private readonly fogs: readonly LayoutEffect[];
  private readonly past: EffectHosts | null;

  constructor(scene: THREE.Scene, layoutScene: LayoutScene, shot: LayoutShot) {
    this.entities = new Map(entitiesInShot(layoutScene, shot).map((entity) => [entity.id, entity]));
    const all = layoutScene.effects ?? [];
    this.effects = all.filter((effect) => effect.kind !== 'fog');
    this.fogs = all.filter((effect) => effect.kind === 'fog');
    this.bits = this.effects.length > 0 ? new EffectBits(PICTURE_ROOM) : null;
    this.past = this.bits ? sceneHosts(layoutScene, shot) : null;
    if (this.bits) scene.add(this.bits.root);
  }

  /**
   * Puts the effects as they are at t before this camera, and leaves out whoever is not there. What
   * it answers is for the drawing: whose the shapes are, to say who is behind which, and the fog.
   */
  show(t: number, camera: THREE.Vector3, rootOf: RootOf): { veils: PictureVeil[]; haze: PictureHaze | null } {
    for (const entity of this.entities.values()) {
      const root = entity.presence && rootOf(entity.id);
      if (root) root.visible = isPresentAt(entity.presence, t);
    }
    this.bits?.draw(this.effects, t, camera, hostsAt(t, this.entities, this.past, rootOf));
    const fogs = this.fogs.map((effect) => ({ id: effect.id, density: effectBoundsAt(effect, t, () => null).fogDensity })).filter((fog) => fog.density > 0);
    const density = fogsTogether(fogs.map((fog) => fog.density));
    const [thickest] = [...fogs].sort((a, b) => b.density - a.density);
    return {
      veils: this.bits?.parts() ?? [],
      haze: thickest ? { id: thickest.id, density, colour: new THREE.Color(FOG_COLOUR), horizonM: FOG_HORIZON_M, losesAtM: fogLosesAt(density) } : null,
    };
  }
}

/** What a picture of these scenes shows of what comes and goes, and where it falls short of the clip, in words. '' where there is nothing to say. */
export function pictureEffectWords(scenes: readonly Pick<LayoutScene, 'effects' | 'entities'>[]): string {
  const effects = scenes.flatMap((scene) => scene.effects ?? []);
  const fades = scenes.some((scene) => scene.entities.some((entity) => entity.presence?.some((span) => span.fadeIn > 0 || span.fadeOut > 0)));
  return [
    effects.some((effect) => effect.kind === 'fog') ? 'A fog effect is drawn, as it is in the clip.' : '',
    effects.some((effect) => effect.kind === 'snow' || effect.kind === 'rain') ? 'Snow and rain are thinner here than in the clip.' : '',
    fades ? 'Somebody who fades is drawn whole or not at all.' : '',
  ].filter(Boolean).join(' ');
}

/** What a plan from above says of a scene with effects, or with somebody who is not always there. '' for any other. */
export const planEffectWords = (scene: Pick<LayoutScene, 'effects' | 'entities'>): string =>
  scene.effects?.length || scene.entities.some((entity) => entity.presence) ? 'Effects are not on a plan, and everybody is, whenever they are there: the report has the times.' : '';
