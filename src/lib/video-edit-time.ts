/**
 * Where everything in an edit stands in time. Pure: the player, the export and the timeline all ask
 * this one file, so what is watched, what is exported and what is drawn under the pointer agree.
 */
import {
  EDIT_TIME_GRAIN,
  editTime,
  joinDips,
  joinOverlaps,
  joinSeconds,
  joinStrikes,
  shotSeconds,
  soundSeconds,
  type VideoEditDoc,
  type VideoEditFinish,
  type VideoEditFramePlace,
  type VideoEditJoinKind,
  type VideoEditLayer,
  type VideoEditLayerPlace,
  type VideoEditLevel,
  type VideoEditRamp,
  type VideoEditShot,
  type VideoEditSound,
  type VideoEditText,
  type VideoEditTextPlace,
} from './video-edit-doc';
import { paced } from './video-edit-frame';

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
  /** When its own sound is heard: with its picture, but where it was pulled past a cut. */
  from: number;
  to: number;
}

export interface PlacedItem<Item> {
  item: Item;
  start: number;
  end: number;
  /** Of a sound that belongs to a shot and begins before the film does: the seconds of it that nobody hears. */
  unheard?: number;
}

export interface VideoEditPlan {
  length: number;
  shots: PlacedShot[];
  layers: PlacedItem<VideoEditLayer>[];
  texts: PlacedItem<VideoEditText>[];
  sounds: PlacedItem<VideoEditSound>[];
  /** The look over all of it. */
  finish?: VideoEditFinish;
}

const LEAST_HEARD_S = 0.03;

export function planVideoEdit(doc: VideoEditDoc): VideoEditPlan {
  const shots: PlacedShot[] = [];
  let at = 0;
  doc.shots.forEach((shot, index) => {
    const join = joinSeconds(shot, doc.shots[index - 1]);
    const overlaps = join > 0 && joinOverlaps(shot.join.kind);
    const start = editTime(overlaps ? at - join : at);
    const end = editTime(start + shotSeconds(shot));
    shots.push({ shot, index, start, end, join, overlaps, from: start, to: end });
    at = end;
  });
  const length = editTime(at);
  // A sound reaches no further than its clip does, nor out of the film, and never less than a picture's time of it is left.
  for (const placed of shots) {
    const { shot, start, end } = placed;
    if (shot.media === 'picture' || (!shot.lead && !shot.tail)) continue;
    placed.from = editTime(Math.max(0, start - Math.min(shot.lead ?? 0, shot.in / shot.speed)));
    placed.to = editTime(Math.min(length, end + Math.min(shot.tail ?? 0, (shot.long - shot.out) / shot.speed)));
    if (placed.to - placed.from < LEAST_HEARD_S) placed.to = editTime(Math.min(length, placed.from + LEAST_HEARD_S));
  }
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
      const begins = editTime((sound.shotId === undefined ? 0 : starts.get(sound.shotId) ?? 0) + sound.at);
      const start = Math.max(0, begins);
      const end = editTime(Math.min(length, begins + soundSeconds(sound)));
      return end > start ? [{ item: sound, start, end, ...(begins < 0 ? { unheard: -begins } : {}) }] : [];
    }),
    ...(doc.finish ? { finish: doc.finish } : {}),
  };
}

/**
 * The same film with all that is seen in it on whole pictures, `rate` of them a second, as its file has it.
 * A plan's moments are kept to a thousandth: asked for picture by picture, a cut at 0.667 s would come one
 * picture late, and show once more what was cut away. Sound is not made of pictures and keeps its own times.
 */
export function planOnPictures(plan: VideoEditPlan, rate: number): VideoEditPlan {
  const on = (time: number): number => Math.round(time * rate) / rate;
  const put = <Placed extends { start: number; end: number }>(placed: Placed): Placed => ({ ...placed, start: on(placed.start), end: on(placed.end) });
  return {
    ...plan,
    length: on(plan.length),
    // Where one lies over the other they do so for a whole number of pictures too.
    shots: plan.shots.map((placed, index) => ({ ...put(placed), join: placed.overlaps ? on(plan.shots[index - 1].end) - on(placed.start) : placed.join })),
    layers: plan.layers.map(put),
    texts: plan.texts.map(put),
  };
}

/** The shot a moment belongs to: in a join, the one coming in. The last shot holds the film's end. */
export function shotAt(plan: VideoEditPlan, time: number): PlacedShot | null {
  for (let index = plan.shots.length - 1; index >= 0; index--) if (time >= plan.shots[index].start) return plan.shots[index];
  return plan.shots[0] ?? null;
}

/** A shot by itself, as if the film began with it. */
export function placeAlone(shot: VideoEditShot): PlacedShot {
  const end = shotSeconds(shot);
  return { shot, index: 0, start: 0, end, join: 0, overlaps: false, from: 0, to: end };
}

/** How far from its own speed a shot goes where its speed changes: at its slowest it is 0.15 of it, at its fastest 1.85. */
const RAMP = 0.85;

const wholePlace = (ramp: VideoEditRamp, part: number): number => {
  const turn = (RAMP * Math.sin(2 * Math.PI * part)) / (2 * Math.PI);
  if (ramp === 'launch') return part + RAMP * (part * part - part);
  if (ramp === 'land') return part - RAMP * (part * part - part);
  return ramp === 'dip' ? part + turn : part - turn;
};
const wholeSpeed = (ramp: VideoEditRamp, part: number): number => {
  if (ramp === 'launch') return 1 + RAMP * (2 * part - 1);
  if (ramp === 'land') return 1 - RAMP * (2 * part - 1);
  return 1 + (ramp === 'dip' ? RAMP : -RAMP) * Math.cos(2 * Math.PI * part);
};
export type Ramped = Pick<VideoEditShot, 'ramp' | 'rampFrom' | 'rampTo'>;

/** How far through its clip a shot is when it is `part` of the way through its time. The shot is as long as it was: only where the time goes changes. */
export function rampPlace({ ramp, rampFrom = 0, rampTo = 1 }: Ramped, part: number): number {
  if (!ramp) return part;
  const [first, last] = [wholePlace(ramp, rampFrom), wholePlace(ramp, rampTo)];
  return (wholePlace(ramp, rampFrom + (rampTo - rampFrom) * part) - first) / Math.max(1e-6, last - first);
}

/** How many times its own speed a shot goes at there. */
export function rampSpeed({ ramp, rampFrom = 0, rampTo = 1 }: Ramped, part: number): number {
  if (!ramp) return 1;
  const across = Math.max(1e-6, wholePlace(ramp, rampTo) - wholePlace(ramp, rampFrom));
  return (wholeSpeed(ramp, rampFrom + (rampTo - rampFrom) * part) * (rampTo - rampFrom)) / across;
}

/** How far through a shot a moment is, 0 to 1. */
export const partOf = (placed: PlacedShot, time: number): number => Math.min(1, Math.max(0, (time - placed.start) / Math.max(0.001, placed.end - placed.start)));

/** The moment of its source that is heard with a shot at a moment of the film. Before its picture and after it, the clip goes on at the shot's own speed. */
export function soundTime(placed: PlacedShot, time: number): number {
  const { shot, start, end } = placed;
  if (!shot.ramp) return shot.in + (time - start) * shot.speed;
  if (time <= start) return shot.in + (time - start) * shot.speed;
  if (time >= end) return shot.out + (time - end) * shot.speed;
  return shot.in + (shot.out - shot.in) * rampPlace(shot, partOf(placed, time));
}

/** A clip's part ends before the moment it ends at: what is there is the first picture that was cut away. */
const BEFORE_END_S = 0.004;

/** The place in its source that a shot shows at a moment of the film, kept inside the part that is used. */
export function sourceTime(placed: PlacedShot, time: number): number {
  const { shot } = placed;
  return shot.of ?? Math.max(shot.in, Math.min(shot.out - BEFORE_END_S, soundTime(placed, time)));
}

/** The picture that is drawn at a moment: the one there, or, of a shot drawn fewer times a second, the last one that was drawn. */
export function pictureTime(placed: PlacedShot, time: number): number {
  const { drawn } = placed.shot;
  return sourceTime(placed, drawn ? placed.start + pictureStep(placed, time) / drawn : time);
}

/** Which drawing of a shot that is drawn fewer times a second is on at a moment. */
export const pictureStep = (placed: PlacedShot, time: number): number => Math.floor((Math.max(0, time - placed.start) + 0.001) * (placed.shot.drawn ?? 1));

/**
 * The moment a shot's own move is seen as it was at. A still picture has nothing else to draw fewer times
 * a second, so there it is the move that goes in steps.
 */
export const moveTime = (placed: PlacedShot, time: number): number => (
  placed.shot.media === 'picture' && placed.shot.drawn ? placed.start + pictureStep(placed, time) / placed.shot.drawn : time
);

/** How fast its clip goes by at a moment. */
export const speedAt = (placed: PlacedShot, time: number): number => (
  placed.shot.speed * (placed.shot.ramp && time > placed.start && time < placed.end ? rampSpeed(placed.shot, partOf(placed, time)) : 1)
);

/** When a moment of its source is on in the film: what is kept by the source (a level, a place, a beat) is drawn by this. */
export function filmTimeOf(placed: PlacedShot, moment: number): number {
  const { shot, start, end } = placed;
  if (!shot.ramp || moment <= shot.in) return start + (moment - shot.in) / shot.speed;
  if (moment >= shot.out) return end + (moment - shot.out) / shot.speed;
  let [from, to] = [start, end];
  for (let turn = 0; turn < 30; turn++) {
    const middle = (from + to) / 2;
    if (soundTime(placed, middle) < moment) from = middle;
    else to = middle;
  }
  return (from + to) / 2;
}
/** The same of a sound of its own. */
export const soundFilmTimeOf = ({ item, start, unheard = 0 }: PlacedItem<VideoEditSound>, moment: number): number => start - unheard + (moment - item.in) / (item.speed ?? 1);
/** The moment of its source that is heard of a sound of its own at a moment of the film. */
export const soundSourceTime = ({ item, start, unheard = 0 }: PlacedItem<VideoEditSound>, time: number): number => item.in + (time - start + unheard) * (item.speed ?? 1);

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
  /** A cut that strikes: how, how many seconds ago, and how long it goes on. */
  strike: { kind: VideoEditJoinKind; since: number; seconds: number } | null;
}

/** What the row of shots shows at a moment. */
export function screenAt(plan: VideoEditPlan, time: number): ScreenAt {
  const here = shotAt(plan, time);
  if (!here) return { shots: [], dip: null, strike: null };
  const one = (placed: PlacedShot, come: number): ShotOnScreen => ({ placed, at: pictureTime(placed, time), part: partOf(placed, moveTime(placed, time)), come });
  const before = plan.shots[here.index - 1];
  if (here.overlaps && before && time < here.start + here.join) {
    return { shots: [one(before, 1), one(here, Math.min(1, Math.max(0, (time - here.start) / here.join)))], dip: null, strike: null };
  }
  // A dip takes half its seconds from the end of one shot and half from the start of the next.
  const dipInto = (placed: PlacedShot | undefined): ScreenAt['dip'] => {
    if (!placed || placed.join <= 0 || !joinDips(placed.shot.join.kind)) return null;
    const amount = 1 - Math.abs(time - placed.start) / (placed.join / 2);
    return amount > 0 ? { ink: placed.shot.join.kind === 'white' ? '#ffffff' : '#000000', amount: Math.min(1, amount) } : null;
  };
  const { kind } = here.shot.join;
  const since = Math.max(0, time - here.start);
  return {
    shots: [one(here, 1)],
    dip: dipInto(here) ?? dipInto(plan.shots[here.index + 1]),
    strike: joinStrikes(kind) && here.join > 0 && since < here.join ? { kind, since, seconds: here.join } : null,
  };
}

/** What stands over the film at a moment, in the order it is drawn. */
export const itemsAt = <Item>(items: readonly PlacedItem<Item>[], time: number): PlacedItem<Item>[] => (
  items.filter((placed) => time >= placed.start && time < placed.end)
);

const ramp = (seconds: number, over: number): number => (over <= 0 ? 1 : Math.min(1, Math.max(0, seconds / over)));

/** Between two things in order: the first and the second about a moment, and how far from one to the other it is. */
export function between<Item extends { at: number }>(items: readonly Item[], moment: number): { before: Item; after: Item; part: number } {
  const next = items.findIndex((item) => item.at > moment);
  if (next === 0) return { before: items[0], after: items[0], part: 0 };
  if (next < 0) return { before: items[items.length - 1], after: items[items.length - 1], part: 0 };
  const [before, after] = [items[next - 1], items[next]];
  return { before, after, part: (moment - before.at) / Math.max(1e-6, after.at - before.at) };
}

/** What the volumes set along a sound come to at a moment of its source. */
export function levelAt(levels: readonly VideoEditLevel[] | undefined, moment: number): number {
  if (!levels?.length) return 1;
  const { before, after, part } = between(levels, moment);
  return before.volume + (after.volume - before.volume) * part;
}

const mix = (from: number, to: number, part: number): number => from + (to - from) * part;

/** Where a shot is held in the shape at a moment. */
export function framePlaceAt(placed: PlacedShot, time: number): Pick<VideoEditFramePlace, 'zoom' | 'x' | 'y'> {
  const { places, frame } = placed.shot;
  if (!places?.length) return { zoom: frame.zoom, x: frame.x, y: frame.y };
  const { before, after, part } = between(places, soundTime(placed, moveTime(placed, time)));
  const to = paced(frame.pace ?? 'soft', part);
  return { zoom: mix(before.zoom, after.zoom, to), x: mix(before.x, after.x, to), y: mix(before.y, after.y, to) };
}

/** Where a thing on top stands at a moment. */
export function layerPlaceAt({ item, start }: PlacedItem<VideoEditLayer>, time: number): Omit<VideoEditLayerPlace, 'at'> {
  if (!item.places?.length) return { x: item.x, y: item.y, width: item.width, turn: item.turn, opacity: item.opacity };
  const { before, after, part } = between(item.places, time - start);
  const to = paced('soft', part);
  return {
    x: mix(before.x, after.x, to), y: mix(before.y, after.y, to), width: mix(before.width, after.width, to),
    turn: mix(before.turn, after.turn, to), opacity: mix(before.opacity, after.opacity, to),
  };
}

/** Where words stand at a moment. */
export function textPlaceAt({ item, start }: PlacedItem<VideoEditText>, time: number): Omit<VideoEditTextPlace, 'at'> {
  if (!item.places?.length) return { x: item.x, y: item.y, size: item.size };
  const { before, after, part } = between(item.places, time - start);
  const to = paced('soft', part);
  return { x: mix(before.x, after.x, to), y: mix(before.y, after.y, to), size: mix(before.size, after.size, to) };
}

/** How loud a shot's own sound is at a moment: its volume, the volumes along it, its fades, and its share of a join. */
export function shotVolumeAt(plan: VideoEditPlan, placed: PlacedShot, time: number): number {
  const { shot } = placed;
  if (shot.muted || shot.media === 'picture' || time < placed.from || time >= placed.to) return 0;
  // The seconds over which a join takes a sound with it. One that was pulled past the cut is not the join's any more.
  const joined = (coming: PlacedShot | undefined, pulled: number | undefined): number => (
    !coming || coming.join <= 0 || pulled ? 0 : coming.overlaps ? coming.join : joinDips(coming.shot.join.kind) ? coming.join / 2 : 0
  );
  const next = plan.shots[placed.index + 1];
  return shot.volume * levelAt(shot.levels, soundTime(placed, time))
    * ramp(time - placed.from, shot.fadeIn) * ramp(placed.to - time, shot.fadeOut)
    * ramp(time - placed.start, joined(placed, shot.lead)) * ramp(placed.end - time, joined(next, shot.tail));
}

/** What music comes down to under a voice, and how long it takes to go and to come back. */
export const DUCKED_VOLUME = 0.25;
const DUCK_RAMP_S = 0.3;

/** How loud a sound of its own is at a moment. Music that ducks goes quiet around every voice, and around every caption: that is when somebody in a clip speaks. */
export function soundVolumeAt(plan: VideoEditPlan, placed: PlacedItem<VideoEditSound>, time: number): number {
  const { item: sound } = placed;
  if (time < placed.start || time >= placed.end) return 0;
  let volume = sound.volume * levelAt(sound.levels, soundSourceTime(placed, time)) * ramp(time - placed.start, sound.fadeIn) * ramp(placed.end - time, sound.fadeOut);
  if (sound.duck && sound.role === 'music') {
    let quiet = 0;
    const under = (other: { start: number; end: number }) => {
      quiet = Math.max(quiet, Math.min(ramp(time - (other.start - DUCK_RAMP_S), DUCK_RAMP_S), ramp(other.end + DUCK_RAMP_S - time, DUCK_RAMP_S)));
    };
    for (const other of plan.sounds) if (other.item.role === 'voice') under(other);
    for (const other of plan.texts) if (other.item.caption) under(other);
    volume *= 1 - quiet * (1 - DUCKED_VOLUME);
  }
  return volume;
}

/** How much of something on top is there at a moment, by its own coming and going. */
export const layerOpacityAt = (placed: PlacedItem<VideoEditLayer>, time: number): number => (
  ramp(time - placed.start, placed.item.fade) * ramp(placed.end - time, placed.item.fadeOut ?? placed.item.fade)
);

/* ------------------------------------------ the row, in pixels ------------------------------------------ */

/** The room between two shots, where the button that puts something there stands. */
export const SEAM_WIDTH = 44;
/** Seen from near, a shot is never drawn narrower than a finger can press. */
export const LEAST_SHOT_WIDTH = 44;

/** How near the row is looked at: the pixels a second takes, the room between two shots, and the least a shot is drawn. */
export interface RowView {
  scale: number;
  seam: number;
  least: number;
}

export interface RowTile {
  placed: PlacedShot;
  x: number;
  width: number;
}

/**
 * The row is not one even ruler: there is room between its shots, and a very short shot is drawn wider
 * than it is long. So a moment's place and a place's moment go through the shot they are in.
 */
export interface VideoEditRow {
  tiles: RowTile[];
  width: number;
  xAt(time: number): number;
  timeAt(x: number): number;
  /** Where something laid along the film ends. At a cut that is the end of the shot before it, not the start of the next one, past the room between them. */
  endAt(time: number): number;
}

export function layOutRow(plan: VideoEditPlan, pixelsPerSecond: number, { seam = SEAM_WIDTH, least = LEAST_SHOT_WIDTH }: Partial<RowView> = {}): VideoEditRow {
  const tiles: RowTile[] = [];
  let from = 0;
  for (const placed of plan.shots) {
    const to = from + Math.max(least, (placed.end - placed.start) * pixelsPerSecond);
    // Its ends stand on whole pixels. What is rounded is not handed on, or a hundred shots would be a hundred times out.
    const x = Math.round(from);
    tiles.push({ placed, x, width: Math.max(1, Math.round(to) - x) });
    from = to + seam;
  }
  const last = tiles[tiles.length - 1];
  const width = last ? last.x + last.width : 0;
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

/** As near as a short film is shown by itself, in pixels a second. */
const NEAREST_FIT = 80;
/** The most of a width the room between the shots may take when all of them are in it. */
const SEAMS_PART = 0.25;

/**
 * The view that has the whole film in a width, however many shots it is made of: once there are too many
 * for a finger's width each, the room between them shrinks, and with it the least a shot is drawn.
 */
export function fitRow({ shots }: VideoEditPlan, width: number): RowView {
  if (shots.length === 0) return { scale: 40, seam: SEAM_WIDTH, least: LEAST_SHOT_WIDTH };
  const seam = Math.min(SEAM_WIDTH, (width * SEAMS_PART) / Math.max(1, shots.length - 1));
  let left = width - seam * (shots.length - 1);
  // Half of an even share: the shortest can still be seen, and the longer ones still show that they are longer.
  const least = Math.min(LEAST_SHOT_WIDTH, left / shots.length / 2);
  let drawn = shots.map(({ start, end }) => end - start);
  for (;;) {
    const scale = left / drawn.reduce((total, long) => total + long, 0);
    const wide = drawn.filter((long) => long * scale >= least);
    if (wide.length === drawn.length) return { scale: Math.min(NEAREST_FIT, scale), seam, least };
    // What the short ones are given over their length comes from the others, and may leave another one short.
    left -= (drawn.length - wide.length) * least;
    drawn = wide;
  }
}

/** The same row from another distance: from nearer there is a finger's room again between two shots, and on each. */
export function rowFrom(fit: RowView, scale: number): RowView {
  const nearer = Math.max(1, scale / fit.scale);
  return { scale, seam: Math.min(SEAM_WIDTH, fit.seam * nearer), least: Math.min(LEAST_SHOT_WIDTH, fit.least * nearer) };
}

/** "0:07.4". */
export function editClock(seconds: number): string {
  const tenths = Math.round(Math.max(0, seconds) * 10);
  const minutes = Math.floor(tenths / 600);
  const rest = tenths - minutes * 600;
  return `${minutes}:${String(Math.floor(rest / 10)).padStart(2, '0')}.${rest % 10}`;
}

/** Which picture of the film a moment is, counted from 1 as people count them. A moment is held to a thousandth, which can fall just short of the picture it stands for. */
export const filmPicture = (seconds: number, rate: number): number => Math.floor((Math.max(0, seconds) + 0.001) * rate) + 1;
/** The nearest moment on which a picture of a film at this rate begins. */
export const onPicture = (seconds: number, rate: number): number => editTime(Math.round(seconds * rate) / rate);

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

/** When the beats of a piece of music are on in the film. */
export const beatsOf = (placed: PlacedItem<VideoEditSound>): number[] => (
  (placed.item.beats ?? []).map((beat) => editTime(soundFilmTimeOf(placed, beat))).filter((time) => time >= placed.start && time < placed.end)
);

/** The moments worth snapping to: every cut, every beat, both ends of the film, and the ends of everything on it but one. */
export function snapMarks(plan: VideoEditPlan, except?: string): number[] {
  const marks = new Set<number>([0, plan.length]);
  for (const placed of plan.shots) marks.add(placed.start).add(placed.end);
  for (const placed of [...plan.layers, ...plan.texts, ...plan.sounds]) if (placed.item.id !== except) marks.add(placed.start).add(placed.end);
  for (const placed of plan.sounds) if (placed.item.id !== except) for (const beat of beatsOf(placed)) marks.add(beat);
  return [...marks].sort((a, b) => a - b);
}
