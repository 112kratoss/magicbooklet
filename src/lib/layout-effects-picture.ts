/**
 * What comes and goes in a frame of a layout that is drawn with no browser: the same bits the studio
 * draws, all of them in a clip and fewer in a picture, for a renderer that draws a three.js scene on
 * the server.
 *
 * Whoever draws calls `show` before each frame, once everybody stands where the shot has them. It
 * is not for a plan from above, which poses the scene at hundreds of moments to draw its paths:
 * `planEffectWords` is what a plan says instead.
 */
import * as THREE from 'three';

import type { LayoutEntity, LayoutScene, LayoutShot } from './layout-doc-limits';
import { FOG_COLOUR, FOG_HORIZON_M, effectBoundsAt, fogLosesAt, fogsTogether, type EffectHosts, type LayoutEffect } from './layout-effects';
import { sceneHosts } from './layout-effects-hosts';
import { EffectBits, GONE, STUDIO_ROOM, WHOLE, hostsAt, type EffectRoom, type RootOf } from './layout-effects-view';
import type { PictureHaze, PictureVeil } from './layout-picture-raster';
import { entitiesInShot, presenceAt } from './layout-presence';

/** A frame a few hundred pixels wide: a flake is less than one of them, and a puff needs no more than 80 triangles. */
const PICTURE_ROOM: EffectRoom = { puffs: 600, rods: 600, flakes: 1500, roundness: 1 };
/** The same where the picture is full of people or things already: fewer bits, the puffs larger for it, so that a fire is as large as it was. */
const CROWDED_ROOM: EffectRoom = { puffs: 200, rods: 300, flakes: 600, roundness: 1, swell: 1.4 };
/** What everybody and everything in a scene may be made of, in triangles, before its effects get the smaller room. */
const CROWDED_FROM = 24_000;

/** What is drawn: a small picture for an agent, or a frame of a clip, which has every bit the studio's has. */
export type PictureDetail = 'picture' | 'clip';

/**
 * The room a picture has for effects, worked out before anything of it is drawn: what a frame costs
 * is what everybody in it costs and what the effects do, and both are the same process's time.
 */
export function pictureRoom(scene: THREE.Scene, detail: PictureDetail = 'picture'): EffectRoom {
  if (detail === 'clip') return STUDIO_ROOM;
  let triangles = 0;
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) triangles += (mesh.geometry.getIndex()?.count ?? mesh.geometry.getAttribute('position')?.count ?? 0) / 3;
  });
  return triangles > CROWDED_FROM ? CROWDED_ROOM : PICTURE_ROOM;
}

export class PictureEffects {
  /** Made for the first frame that shows them: whoever only asks who is behind a wall draws none. */
  private bits: EffectBits | null = null;
  private readonly entities: ReadonlyMap<string, LayoutEntity>;
  private readonly effects: readonly LayoutEffect[];
  private readonly fogs: readonly LayoutEffect[];
  private past: EffectHosts | null = null;
  /** What is seen through a fog, by id: its bits have in them already what the fog does to them. */
  private readonly bolts: ReadonlySet<string>;

  constructor(private readonly scene: THREE.Scene, private readonly layoutScene: LayoutScene, private readonly shot: LayoutShot, private readonly detail: PictureDetail = 'picture') {
    this.entities = new Map(entitiesInShot(layoutScene, shot).map((entity) => [entity.id, entity]));
    const all = layoutScene.effects ?? [];
    this.effects = all.filter((effect) => effect.kind !== 'fog');
    this.bolts = new Set(all.filter((effect) => effect.kind === 'lightning').map((effect) => effect.id));
    this.fogs = all.filter((effect) => effect.kind === 'fog');
  }

  /** How much there is of somebody at t: 0 for one who is away, 1 for one who is there. */
  thereAt(entityId: string, t: number): number {
    const amount = presenceAt(this.entities.get(entityId)?.presence, t);
    return amount <= GONE ? 0 : amount >= WHOLE ? 1 : amount;
  }

  /** Puts the effects as they are at t before this camera. What it answers is for the drawing: whose the shapes are, to say who is behind which, and the fog. */
  show(t: number, camera: THREE.Vector3, rootOf: RootOf): { veils: PictureVeil[]; haze: PictureHaze | null } {
    if (!this.bits && this.effects.length > 0) {
      this.bits = new EffectBits(pictureRoom(this.scene, this.detail));
      this.past = sceneHosts(this.layoutScene, this.shot);
      this.scene.add(this.bits.root);
    }
    if (this.bits) this.bits.root.visible = true;
    const fogs = this.fogs.map((effect) => ({ id: effect.id, density: effectBoundsAt(effect, t, () => null).fogDensity })).filter((fog) => fog.density > 0);
    const density = fogsTogether(fogs.map((fog) => fog.density));
    this.bits?.draw(this.effects, t, camera, hostsAt(t, this.entities, this.past, rootOf), density);
    const [thickest] = [...fogs].sort((a, b) => b.density - a.density);
    return {
      veils: this.bits?.parts() ?? [],
      haze: thickest ? { id: thickest.id, density, colour: new THREE.Color(FOG_COLOUR), horizonM: FOG_HORIZON_M, losesAtM: fogLosesAt(density), seenThrough: this.bolts } : null,
    };
  }

  /** Leaves them out of the frames that follow. */
  hide(): void {
    if (this.bits) this.bits.root.visible = false;
  }
}

/** What a picture of these scenes shows of what comes and goes, and where it falls short of the clip, in words. '' where there is nothing to say. */
export function pictureEffectWords(scenes: readonly Pick<LayoutScene, 'effects'>[]): string {
  const effects = scenes.flatMap((scene) => scene.effects ?? []);
  return [
    effects.some((effect) => effect.kind === 'fog') ? 'A fog effect is drawn, as it is in the clip.' : '',
    effects.some((effect) => effect.kind === 'snow' || effect.kind === 'rain') ? 'Snow and rain are thinner here than in the clip.' : '',
  ].filter(Boolean).join(' ');
}

/** What a plan from above says of a scene with effects, or with somebody who is not always there. '' for any other. */
export const planEffectWords = (scene: Pick<LayoutScene, 'effects' | 'entities'>): string =>
  scene.effects?.length || scene.entities.some((entity) => entity.presence) ? 'Effects are not on a plan, and everybody is, whenever they are there: the report has the times.' : '';
