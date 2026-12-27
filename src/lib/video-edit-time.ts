/**
 * Where everything in an edit stands in time. Pure: the player, the export and the timeline all ask
 * this one file, so what is watched, what is exported and what is drawn under the pointer agree.
 */
import {
  EDIT_TIME_GRAIN,
  editTime,
  joinOverlaps,
  joinSeconds,
  shotSeconds,
  type VideoEditDoc,
  type VideoEditLayer,
  type VideoEditShot,
  type VideoEditSound,
  type VideoEditText,
} from './video-edit-doc';

export interface PlacedShot {
  shot: VideoEditShot;
  index: number;
  /** Seconds from the start of the film. `end` is not in it. */
  start: number;
  end: number;
  /** Seconds of its join, taken from the start of this shot and the end of the one before. */
  join: number;
  /** Whether the join lays this shot over the one before it, so both are on screen at once. */
  overlaps: boolean;
}

export interface PlacedItem<Item> {
  item: Item;
  start: number;
  end: number;
}

export interface VideoEditPlan {
  length: number;
  shots: PlacedShot[];
  layers: PlacedItem<VideoEditLayer>[];
  texts: PlacedItem<VideoEditText>[];
  sounds: PlacedItem<VideoEditSound>[];
}

export function planVideoEdit(doc: VideoEditDoc): VideoEditPlan {
  const shots: PlacedShot[] = [];
  let at = 0;
  doc.shots.forEach((shot, index) => {
    const join = joinSeconds(shot, doc.shots[index - 1]);
    const overlaps = join > 0 && joinOverlaps(shot.join.kind);
    const start = editTime(overlaps ? at - join : at);
    const end = editTime(start + shotSeconds(shot));
    shots.push({ shot, index, start, end, join, overlaps });
    at = end;
  });
  const length = editTime(at);
  const starts = new Map(shots.map((placed) => [placed.shot.id, placed.start]));
  // What hangs from a shot may reach past it, but never past the film.
  const hung = <Item extends { shotId: string; at: number }>(items: readonly Item[], secondsOf: (item: Item) => number): PlacedItem<Item>[] => (
    items.flatMap((item) => {
      const from = starts.get(item.shotId);
      if (from === undefined) return [];
      const start = editTime(from + item.at);
      const end = editTime(Math.min(length, start + secondsOf(item)));
      return end > start ? [{ item, start, end }] : [];
    })
  );
  return {
    length,
    shots,
    layers: hung(doc.layers, (layer) => layer.out - layer.in),
    texts: hung(doc.texts, (item) => item.seconds),
    sounds: doc.sounds.flatMap((sound) => {
      const end = editTime(Math.min(length, sound.at + sound.out - sound.in));
      return end > sound.at ? [{ item: sound, start: sound.at, end }] : [];
    }),
  };
}

/** The shot a moment belongs to: in a join, the one coming in. The last shot holds the film's end. */
export function shotAt(plan: VideoEditPlan, time: number): PlacedShot | null {
  for (let index = plan.shots.length - 1; index >= 0; index--) if (time >= plan.shots[index].start) return plan.shots[index];
  return plan.shots[0] ?? null;
}

/** The place in its source that a shot shows at a moment of the film, kept inside the part that is used. */
export function sourceTime(placed: PlacedShot, time: number): number {
  const { shot } = placed;
  return Math.min(shot.out, Math.max(shot.in, shot.in + (time - placed.start) * shot.speed));
}

/** One shot on screen at a moment. */
export interface ShotOnScreen {
  placed: PlacedShot;
  /** Where in its source it is. */
  at: number;
  /** How far through its own length it is, 0 to 1: what a slow camera move goes by. */
  part: number;
  /** How far a join has brought it in: 1 when it is all there. Only the shot coming in has less. */
  come: number;
}

export interface ScreenAt {
  /** From the back: in a join the shot going out, then the one coming in. */
  shots: ShotOnScreen[];
  /** A dip through a plain colour: which, and how much of it is over the picture. */
  dip: { ink: '#000000' | '#ffffff'; amount: number } | null;
}

/** What the row of shots shows at a moment. */
export function screenAt(plan: VideoEditPlan, time: number): ScreenAt {
  const here = shotAt(plan, time);
  if (!here) return { shots: [], dip: null };
  const one = (placed: PlacedShot, come: number): ShotOnScreen => ({
    placed,
    at: sourceTime(placed, time),
    part: Math.min(1, Math.max(0, (time - placed.start) / Math.max(0.001, placed.end - placed.start))),
    come,
  });
  const before = plan.shots[here.index - 1];
  if (here.overlaps && before && time < here.start + here.join) {
    return { shots: [one(before, 1), one(here, Math.min(1, Math.max(0, (time - here.start) / here.join)))], dip: null };
  }
  // A dip takes half its seconds from the end of one shot and half from the start of the next.
  const dipInto = (placed: PlacedShot | undefined): ScreenAt['dip'] => {
    if (!placed || placed.overlaps || placed.join <= 0) return null;
    const amount = 1 - Math.abs(time - placed.start) / (placed.join / 2);
    return amount > 0 ? { ink: placed.shot.join.kind === 'white' ? '#ffffff' : '#000000', amount: Math.min(1, amount) } : null;
  };
  return { shots: [one(here, 1)], dip: dipInto(here) ?? dipInto(plan.shots[here.index + 1]) };
}

/** What stands over the film at a moment, in the order it is drawn. */
export const itemsAt = <Item>(items: readonly PlacedItem<Item>[], time: number): PlacedItem<Item>[] => (
  items.filter((placed) => time >= placed.start && time < placed.end)
);

const ramp = (seconds: number, over: number): number => (over <= 0 ? 1 : Math.min(1, Math.max(0, seconds / over)));

/** How loud a shot's own sound is at a moment: its volume, its fades, and its share of a join. */
export function shotVolumeAt(plan: VideoEditPlan, placed: PlacedShot, time: number): number {
  const { shot } = placed;
  if (shot.muted || shot.media === 'picture' || time < placed.start || time >= placed.end) return 0;
  const next = plan.shots[placed.index + 1];
  const joinIn = placed.join <= 0 ? 1 : placed.overlaps ? ramp(time - placed.start, placed.join) : ramp(time - placed.start, placed.join / 2);
  const joinOut = !next || next.join <= 0 ? 1 : next.overlaps ? ramp(placed.end - time, next.join) : ramp(placed.end - time, next.join / 2);
  return shot.volume * ramp(time - placed.start, shot.fadeIn) * ramp(placed.end - time, shot.fadeOut) * joinIn * joinOut;
}

/** What music comes down to under a voice, and how long it takes to go and to come back. */
export const DUCKED_VOLUME = 0.25;
const DUCK_RAMP_S = 0.3;

/** How loud a sound of its own is at a moment. Music that ducks goes quiet around every voice. */
export function soundVolumeAt(plan: VideoEditPlan, placed: PlacedItem<VideoEditSound>, time: number): number {
  const { item: sound } = placed;
  if (time < placed.start || time >= placed.end) return 0;
  let volume = sound.volume * ramp(time - placed.start, sound.fadeIn) * ramp(placed.end - time, sound.fadeOut);
  if (sound.duck && sound.role === 'music') {
    let quiet = 0;
    for (const other of plan.sounds) {
      if (other.item.role !== 'voice') continue;
      quiet = Math.max(quiet, Math.min(ramp(time - (other.start - DUCK_RAMP_S), DUCK_RAMP_S), ramp(other.end + DUCK_RAMP_S - time, DUCK_RAMP_S)));
    }
    volume *= 1 - quiet * (1 - DUCKED_VOLUME);
  }
  return volume;
}

/** How much of something on top is there at a moment, by its own coming and going. */
export const layerOpacityAt = (placed: PlacedItem<VideoEditLayer>, time: number): number => (
  placed.item.opacity * ramp(time - placed.start, placed.item.fade) * ramp(placed.end - time, placed.item.fade)
);

/* ------------------------------------------ the row, in pixels ------------------------------------------ */

/** The room between two shots, where the button that films or adds something stands. */
export const SEAM_WIDTH = 44;
/** A shot is never drawn narrower than a finger can press. */
export const LEAST_SHOT_WIDTH = 44;

export interface RowTile {
  placed: PlacedShot;
  x: number;
  width: number;
}

/**
 * The row is not one even ruler: there is room between its shots, and a very short shot is drawn wide
 * enough to press. So a moment's place and a place's moment go through the shot they are in.
 */
export interface VideoEditRow {
  tiles: RowTile[];
  width: number;
  xAt(time: number): number;
  timeAt(x: number): number;
  /** Where something laid along the film ends. At a cut that is the end of the shot before it, not the start of the next one, past the room between them. */
  endAt(time: number): number;
}

export function layOutRow(plan: VideoEditPlan, pixelsPerSecond: number, seam: number = SEAM_WIDTH): VideoEditRow {
  const tiles: RowTile[] = [];
  let x = 0;
  for (const placed of plan.shots) {
    const width = Math.max(LEAST_SHOT_WIDTH, Math.round((placed.end - placed.start) * pixelsPerSecond));
    tiles.push({ placed, x, width });
    x += width + seam;
  }
  const width = tiles.length > 0 ? x - seam : 0;
  const inTile = (tile: RowTile, time: number): number => {
    const { start, end } = tile.placed;
    return tile.x + ((time - start) / Math.max(0.001, end - start)) * tile.width;
  };
  // In a join both shots are on: the first half is drawn in the one going out, the second in the one coming in.
  const middle = (tile: RowTile): number => (tile.placed.overlaps ? tile.placed.start + tile.placed.join / 2 : tile.placed.start);
  const xAt = (time: number): number => {
    if (tiles.length === 0) return 0;
    let tile = tiles[0];
    for (const candidate of tiles) if (time >= middle(candidate)) tile = candidate;
    return Math.min(tile.x + tile.width, Math.max(tile.x, inTile(tile, time)));
  };
  return {
    tiles,
    width,
    xAt,
    endAt: (time) => Math.round(xAt(time - EDIT_TIME_GRAIN)),
    timeAt(at) {
      if (tiles.length === 0) return 0;
      let tile = tiles[0];
      for (const candidate of tiles) if (at >= candidate.x - seam / 2) tile = candidate;
      const { start, end } = tile.placed;
      const part = Math.min(1, Math.max(0, (at - tile.x) / Math.max(1, tile.width)));
      return editTime(start + part * (end - start));
    },
  };
}

/** The scale that shows the whole film in a width, within what is still useful to look at. */
export function fitPixelsPerSecond(plan: VideoEditPlan, width: number, seam: number = SEAM_WIDTH): number {
  if (plan.length <= 0) return 40;
  const drawn = plan.shots.reduce((total, placed) => total + placed.end - placed.start, 0);
  return Math.min(80, Math.max(4, (width - seam * Math.max(0, plan.shots.length - 1)) / drawn));
}

/** "0:07.4". */
export function editClock(seconds: number): string {
  const tenths = Math.round(Math.max(0, seconds) * 10);
  const minutes = Math.floor(tenths / 600);
  const rest = tenths - minutes * 600;
  return `${minutes}:${String(Math.floor(rest / 10)).padStart(2, '0')}.${rest % 10}`;
}

/** Where a moment snaps to: a cut, the playhead or the end of something, when one is this near. */
export function snapTime(time: number, marks: readonly number[], within: number): number {
  let best = time;
  let distance = within;
  for (const mark of marks) {
    const away = Math.abs(mark - time);
    if (away <= distance) {
      best = mark;
      distance = away;
    }
  }
  return best;
}

/** The moments worth snapping to: every cut, both ends of the film, and the ends of everything on it but one. */
export function snapMarks(plan: VideoEditPlan, except?: string): number[] {
  const marks = new Set<number>([0, plan.length]);
  for (const placed of plan.shots) marks.add(placed.start).add(placed.end);
  for (const placed of [...plan.layers, ...plan.texts, ...plan.sounds]) if (placed.item.id !== except) marks.add(placed.start).add(placed.end);
  return [...marks].sort((a, b) => a - b);
}
