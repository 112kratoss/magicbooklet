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
/** The same where the picture is full of people or things already: fewer bits, the puffs larger for it, so that a fire is as large as it was. */
const CROWDED_ROOM: EffectRoom = { puffs: 200, rods: 300, flakes: 600, roundness: 1, swell: 1.4 };
/** What everybody and everything in a scene may be made of, in triangles, before its effects get the smaller room. */
const CROWDED_FROM = 24_000;

/**
 * The room a picture has for effects, worked out before anything of it is drawn: what a frame costs
 * is what everybody in it costs and what the effects do, and both are the same process's time.
 */
export function pictureRoom(scene: THREE.Scene): EffectRoom {
  let triangles = 0;
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) triangles += (mesh.geometry.getIndex()?.count ?? mesh.geometry.getAttribute('position')?.count ?? 0) / 3;
  });
  return triangles > CROWDED_FROM ? CROWDED_ROOM : PICTURE_ROOM;
}

export class PictureEffects {
  private readonly bits: EffectBits | null;
  private readonly entities: ReadonlyMap<string, LayoutEntity>;
  private readonly effects: readonly LayoutEffect[];
  private readonly fogs: readonly LayoutEffect[];
  private readonly past: EffectHosts | null;
  /** What is seen through a fog, by id: its bits have in them already what the fog does to them. */
  private readonly bolts: ReadonlySet<string>;

  constructor(scene: THREE.Scene, layoutScene: LayoutScene, shot: LayoutShot) {
    this.entities = new Map(entitiesInShot(layoutScene, shot).map((entity) => [entity.id, entity]));
    const all = layoutScene.effects ?? [];
    this.effects = all.filter((effect) => effect.kind !== 'fog');
    this.bolts = new Set(all.filter((effect) => effect.kind === 'lightning').map((effect) => effect.id));
    this.fogs = all.filter((effect) => effect.kind === 'fog');
    this.bits = this.effects.length > 0 ? new EffectBits(pictureRoom(scene)) : null;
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
    const fogs = this.fogs.map((effect) => ({ id: effect.id, density: effectBoundsAt(effect, t, () => null).fogDensity })).filter((fog) => fog.density > 0);
    const density = fogsTogether(fogs.map((fog) => fog.density));
    this.bits?.draw(this.effects, t, camera, hostsAt(t, this.entities, this.past, rootOf), density);
    const [thickest] = [...fogs].sort((a, b) => b.density - a.density);
    return {
      veils: this.bits?.parts() ?? [],
      haze: thickest ? { id: thickest.id, density, colour: new THREE.Color(FOG_COLOUR), horizonM: FOG_HORIZON_M, losesAtM: fogLosesAt(density), seenThrough: this.bolts } : null,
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
