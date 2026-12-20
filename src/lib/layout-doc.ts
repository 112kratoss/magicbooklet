/**
 * Making, copying and writing out a layout document, and naming its marks.
 *
 * Nothing here reads a clock or rolls a die. The engine's own factories mint random ids and a
 * random noise seed (src/vendor/blockout/engine/ids.ts, schema.ts); these do not call them. Ids
 * come from the caller, a mark's id is derived from its owner, and a seed is given or hashed from
 * a name. So the same operations on the same document give the same bytes, on any machine.
 */

import { serializeProject } from '@/vendor/blockout/engine/schema';
import type { ActorMark, CameraMark, Scene, Shot } from '@/vendor/blockout/engine/types';

import { LAYOUT_ACTOR_MARK_ID_PATTERN, LAYOUT_CAMERA_MARK_ID_PATTERN, type LayoutDoc } from './layout-doc-limits';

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

export function newLayoutShot(sceneId: string, shotId: string, name: string, durationS = 8): Shot {
  return {
    id: shotId,
    name,
    duration: durationS,
    fps: 24,
    aspect: '16:9',
    blockingTakeId: layoutTakeId(sceneId),
    camera: { sensorId: 'super35', rig: 'sticks', rigIntensity: 0.5, seed: hashLayoutSeed(shotId), marks: [] },
  };
}

export function newLayoutScene(sceneId: string, number: number, shotId: string, name?: string): Scene {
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

export function defaultLayoutEnvironment(): Scene['environment'] {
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
 * A mark keeps its id for as long as it exists: retiming it, moving it or adding marks around it
 * changes no id, so an editor can hold on to "the selected mark" by id. A new mark takes the next
 * number after the highest in its track, which is read off the document and so the same on every
 * run. A number can come back after its mark is removed and a new one added.
 */
export function actorMarkId(entityId: string, number: number): string {
  return `${entityId}.m${number}`;
}

export function cameraMarkId(shotId: string, number: number): string {
  return `${shotId}.c${number}`;
}

function highestMarkNumber(ids: Iterable<string>, pattern: RegExp, owner: string): number {
  let highest = 0;
  for (const id of ids) {
    const match = pattern.exec(id);
    if (match && match[1] === owner) highest = Math.max(highest, Number(match[2]));
  }
  return highest;
}

const byTime = (a: { time: number }, b: { time: number }): number => a.time - b.time;

/**
 * Sort a subject's marks by time and name the new ones (those with an empty id), in time order,
 * after the highest number already in the list.
 */
export function nameActorMarks(entityId: string, marks: ActorMark[]): ActorMark[] {
  const sorted = [...marks].sort(byTime);
  let next = highestMarkNumber(
    sorted.map((mark) => mark.id),
    LAYOUT_ACTOR_MARK_ID_PATTERN,
    entityId,
  );
  return sorted.map((mark) => (mark.id === '' ? { ...mark, id: actorMarkId(entityId, ++next) } : mark));
}

/** The same for a shot's camera marks. */
export function nameCameraMarks(shotId: string, marks: CameraMark[]): CameraMark[] {
  const sorted = [...marks].sort(byTime);
  let next = highestMarkNumber(
    sorted.map((mark) => mark.id),
    LAYOUT_CAMERA_MARK_ID_PATTERN,
    shotId,
  );
  return sorted.map((mark) => (mark.id === '' ? { ...mark, id: cameraMarkId(shotId, ++next) } : mark));
}
