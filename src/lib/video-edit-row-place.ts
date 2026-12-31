/**
 * Where in the row something goes that is brought into it. A place is held by the shot it comes after and
 * not by a number: while a picker is open or a file is being read, a shot that was being filmed can arrive,
 * and the number would then name another one.
 */
import type { VideoEditShot } from './video-edit-doc';
import { removeShots } from './video-edit-ops';
import type { EditSelection, EditStudio } from './video-edit-studio';

type Row = readonly Pick<VideoEditShot, 'id'>[];

/** After a shot, and where that one stood when it was named, for when it is gone. */
export type RowPlace = 'start' | 'end' | { after: string; index: number };

export function placeAfter(shots: Row, id: string): RowPlace {
  const at = shots.findIndex((shot) => shot.id === id);
  return at < 0 ? 'end' : { after: id, index: at };
}

/** Before a shot, which is after the one it follows. */
export function placeBefore(shots: Row, id: string): RowPlace {
  const at = shots.findIndex((shot) => shot.id === id);
  return at < 0 ? 'end' : at === 0 ? 'start' : { after: shots[at - 1].id, index: at - 1 };
}

/** How many shots come before a place, in the row as it is now. */
export function placeIndex(shots: Row, place: RowPlace): number {
  if (place === 'start') return 0;
  if (place === 'end') return shots.length;
  const at = shots.findIndex(({ id }) => id === place.after);
  return at < 0 ? Math.min(place.index, shots.length) : at + 1;
}

/**
 * The place the last change left open, in each open edit. It holds for as long as nobody chooses anything
 * and the row is the same shots in the same order: the shot that is chosen by then was chosen by the
 * change and not by a person, so it says nothing about where the next clips are wanted.
 */
const leftOpen = new WeakMap<EditStudio, { place: RowPlace; selection: EditSelection; row: string }>();
const rowOf = (shots: Row): string => shots.map(({ id }) => id).join(' ');

/** Says where the next clips go, once a change has chosen a shot by itself. */
export function leaveOpen(studio: EditStudio, place: RowPlace): void {
  const { doc: { shots }, selection } = studio.getState();
  leftOpen.set(studio, { place, selection, row: rowOf(shots) });
}

/**
 * Where clips go that are brought with no place named: after the shot that is chosen, and at the end while
 * none is. What came in together stays together, so a film put together a few clips at a time is in the
 * order they came, and a shot that was taken out leaves its place to the next one.
 */
export function nextPlace(studio: EditStudio): RowPlace {
  const { doc: { shots }, selection } = studio.getState();
  const left = leftOpen.get(studio);
  if (left && left.selection === selection && left.row === rowOf(shots)) return left.place;
  if (selection?.kind === 'join') return placeBefore(shots, selection.id);
  return selection ? placeAfter(shots, selection.id) : 'end';
}

/** Takes a shot out and chooses the one that follows, as every way of taking one out does. */
export function takeOutShot(studio: EditStudio, id: string): boolean {
  const { shots } = studio.getState().doc;
  const at = shots.findIndex((shot) => shot.id === id);
  const next = shots[at + 1] ?? shots[at - 1];
  const gap = placeBefore(shots, id);
  const taken = studio.change((doc) => removeShots(doc, [id]), { select: next ? { kind: 'shot', id: next.id } : null });
  if (taken) leaveOpen(studio, gap);
  return taken;
}
