/**
 * A scene with only the movement some of its entities depend on: their own tracks, and those of what
 * they ride or board. Where one person is costs the engine every track it is given, so a question
 * about one is asked of a scene that holds little else.
 */

import type { LayoutBlockingTake, LayoutScene } from './layout-doc-limits';

/** Everybody who rides `id` or whom they ride, or boards them at a mark, at however many removes, and `id`. */
export function ridesWith(scene: LayoutScene, take: LayoutBlockingTake | undefined, id: string): Set<string> {
  const beside = new Map<string, string[]>();
  const join = (a: string, b: string | undefined) => {
    if (b === undefined) return;
    for (const [one, other] of [[a, b], [b, a]] as const) beside.set(one, [...(beside.get(one) ?? []), other]);
  };
  for (const entity of scene.entities) join(entity.id, entity.attachedTo);
  for (const track of take?.tracks ?? []) for (const mark of track.marks) join(track.entityId, mark.attachTo);
  const together = new Set([id]);
  for (const each of together) for (const other of beside.get(each) ?? []) together.add(other);
  return together;
}

export function leanScene(scene: LayoutScene, take: LayoutBlockingTake, entityIds: readonly (string | undefined)[]): LayoutScene {
  const needed = new Set<string>();
  const ahead = [...entityIds];
  for (let id = ahead.pop(); id !== undefined || ahead.length > 0; id = ahead.pop()) {
    if (id === undefined || needed.has(id)) continue;
    needed.add(id);
    const own = id;
    ahead.push(scene.entities.find((candidate) => candidate.id === own)?.attachedTo);
    for (const track of take.tracks) if (track.entityId === own) for (const mark of track.marks) if (mark.attachTo) ahead.push(mark.attachTo);
  }
  const tracks = take.tracks.filter((track) => needed.has(track.entityId));
  return { ...scene, blocking: scene.blocking.map((each) => (each === take ? { ...take, tracks } : each)) };
}
