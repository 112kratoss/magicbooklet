/**
 * Making, copying and writing out a layout document, and naming its marks.
 *
 * Nothing here reads a clock or rolls a die. The engine's own factories mint random ids and a
 * random noise seed (src/vendor/blockout/engine/ids.ts, schema.ts); these do not call them. Ids
 * come from the caller, a mark's id is derived from its owner, and a seed is given or hashed from
 * a name. So the same operations on the same document give the same bytes, on any machine.
 */

import { serializeProject } from '@/vendor/blockout/engine/schema';
import type { ActorMark, CameraMark } from '@/vendor/blockout/engine/types';

import {
  LAYOUT_LIMITS,
  type LayoutDoc,
  type LayoutEntityTrack,
  type LayoutScene,
  type LayoutShot,
  type LayoutShotCamera,
} from './layout-doc-limits';

/** FNV-1a, 32 bit, kept to 31 bits: a seed from a name, the same on every run. */
export function hashLayoutSeed(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash & 0x7fffffff;
}

/** The one blocking take a scene has. Every shot of the scene films it. */
export function layoutTakeId(sceneId: string): string {
  return `${sceneId}-take`;
}

/** The id of a scene's environment kit, when it has one. */
export function layoutKitId(sceneId: string): string {
  return `${sceneId}-kit`;
}

export function newLayoutShot(sceneId: string, shotId: string, name: string, durationS = 8): LayoutShot {
  return {
    id: shotId,
    name,
    duration: durationS,
    fps: 24,
    aspect: '16:9',
    blockingTakeId: layoutTakeId(sceneId),
    camera: {
      sensorId: 'super35',
      rig: 'sticks',
      rigIntensity: 0.5,
      seed: hashLayoutSeed(shotId),
      // Every shot made from now on. One stored without it stops at its keys, and goes on doing so.
      path: 'flow',
      marks: [],
      markSeq: 0,
    },
  };
}

export function newLayoutScene(sceneId: string, number: number, shotId: string, name?: string): LayoutScene {
  return {
    id: sceneId,
    name: name ?? `Scene ${number}`,
    number,
    environment: defaultLayoutEnvironment(),
    entities: [],
    blocking: [{ id: layoutTakeId(sceneId), name: 'Master', tracks: [] }],
    shots: [newLayoutShot(sceneId, shotId, `${number}A`)],
  };
}

export function defaultLayoutEnvironment(): LayoutScene['environment'] {
  return { lighting: 'day', sunAzimuth: 0.8, sunElevation: 0.9, fog: 0 };
}

/** A fresh layout: one scene with one empty take and one 8 second shot. */
export function createLayoutDoc(
  options: { docId?: string; name?: string; sceneId?: string; shotId?: string } = {},
): LayoutDoc {
  return {
    version: 1,
    id: options.docId ?? 'layout',
    name: options.name ?? 'Layout',
    settings: { defaultProfileId: 'none' },
    scenes: [newLayoutScene(options.sceneId ?? 'sc1', 1, options.shotId ?? 'sh1')],
  };
}

/**
 * A deep copy of plain data. A layout holds only objects, arrays, numbers, strings and booleans,
 * and this walks them directly: on a scene of thirty people with full routines it takes a fraction
 * of the time `structuredClone` does, which is most of what an operation costs.
 */
export function cloneLayoutData<T>(value: T): T {
  if (Array.isArray(value)) {
    const copy = new Array(value.length);
    for (let i = 0; i < value.length; i++) copy[i] = cloneLayoutData(value[i]);
    return copy as T;
  }
  if (typeof value === 'object' && value !== null) {
    const copy: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      const item = (value as Record<string, unknown>)[key];
      // A key that would re-point a copy's prototype is never copied; the validator refuses it too.
      if (item !== undefined && key !== '__proto__') copy[key] = cloneLayoutData(item);
    }
    return copy as T;
  }
  return value;
}

/** The document as text, keys sorted: two equal documents are the same bytes. */
export function serializeLayoutDoc(doc: LayoutDoc): string {
  return serializeProject(doc);
}

/* ------------------------------------------ mark ids ------------------------------------------ */

/**
 * A mark keeps its id for as long as it exists, and no other mark ever gets it. Retiming a mark,
 * moving it or adding marks around it changes no id, so a selection, an undo entry and a stored
 * revision that name a mark go on meaning that mark.
 *
 * Each list of marks (a subject's track, a shot's camera) carries `markSeq`, the highest number it
 * has ever given out. A new mark takes the next one. Removing a mark does not give its number
 * back, and a track whose marks are all removed stays in the document, empty, to keep its count.
 * The count ends with its owner: removing the entity removes its track, and deleting the shot
 * removes its camera, so an entity or a shot made later under the same id starts again at 1.
 */
export function actorMarkId(entityId: string, number: number): string {
  return `${entityId}.m${number}`;
}

export function cameraMarkId(shotId: string, number: number): string {
  return `${shotId}.c${number}`;
}

/** Thrown when a list of marks has used every number an id can hold. */
export class LayoutMarkIdsSpentError extends Error {
  constructor(owner: string) {
    super(`"${owner}" has named ${LAYOUT_LIMITS.markSeqMax} marks, the most one list can; remove it and make it again`);
    this.name = 'LayoutMarkIdsSpentError';
  }
}

const byTime = (a: { time: number }, b: { time: number }): number => a.time - b.time;

function nameMarks<M extends { id: string; time: number }>(
  owner: string,
  list: { marks: M[]; markSeq: number },
  marks: M[],
  idOf: (owner: string, number: number) => string,
): void {
  const sorted = [...marks].sort(byTime);
  let next = list.markSeq;
  const fresh = sorted.filter((mark) => mark.id === '').length;
  if (next + fresh > LAYOUT_LIMITS.markSeqMax) throw new LayoutMarkIdsSpentError(owner);
  list.marks = sorted.map((mark) => (mark.id === '' ? { ...mark, id: idOf(owner, ++next) } : mark));
  list.markSeq = next;
}

/**
 * Write a subject's marks to its track: sorted by time, the new ones (those with an empty id)
 * named in time order after the highest number the track has ever used.
 */
export function nameActorMarks(track: LayoutEntityTrack, marks: ActorMark[]): void {
  nameMarks(track.entityId, track, marks, actorMarkId);
}

/** The same for a shot's camera marks. */
export function nameCameraMarks(shotId: string, camera: LayoutShotCamera, marks: CameraMark[]): void {
  nameMarks(shotId, camera, marks, cameraMarkId);
}
