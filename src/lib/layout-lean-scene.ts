/**
 * A scene with only the movement some of its entities depend on: their own tracks, and those of what
 * they ride or board. Where one person is costs the engine every track it is given, so a question
 * about one is asked of a scene that holds little else.
 */

import type { LayoutBlockingTake, LayoutScene } from './layout-doc-limits';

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
