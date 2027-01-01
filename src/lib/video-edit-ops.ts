/**
 * Every change an edit can take, as one function each: a document in, a new document out, and nothing
 * else touched. A change that cannot be made answers why, in a word the page has a sentence for. None
 * of them can leave a document the check would refuse (video-edit-ops.test.ts runs it after each).
 */
import { clamp, held, lean, no, swap, within, yes, type VideoEditChange } from './video-edit-change';
import {
  EDIT_TIME_GRAIN,
  VIDEO_EDIT_CUT,
  VIDEO_EDIT_LIMITS,
  VIDEO_EDIT_PLAIN_FINISH,
  VIDEO_EDIT_PLAIN_FRAME,
  VIDEO_EDIT_PLAIN_LOOK,
  editTime,
  isVideoEditText,
  joinOverlaps,
  joinSeconds,
  newVideoEditItemId,
  plainVideoEditName,
  plainVideoEditText,
  shotSeconds,
  soundSeconds,
  sourceKey,
  videoEditSeconds,
  type VideoEditAir,
  type VideoEditArea,
  type VideoEditComing,
  type VideoEditAspect,
  type VideoEditBlend,
  type VideoEditCrop,
  type VideoEditDoc,
  type VideoEditDrawn,
  type VideoEditFinish,
  type VideoEditFrame,
  type VideoEditJoin,
  type VideoEditLayer,
  type VideoEditLevel,
  type VideoEditLook,
  type VideoEditMedia,
  type VideoEditRamp,
  type VideoEditRate,
  type VideoEditShake,
  type VideoEditShot,
  type VideoEditSound,
  type VideoEditSoundEffect,
  type VideoEditSoundRole,
  type VideoEditSource,
  type VideoEditSwap,
  type VideoEditText,
} from './video-edit-doc';
import { comingAt } from './video-edit-frame';
import { filmTimeOf, framePlaceAt, layerPlaceAt, levelAt, partOf, pictureTime, placeAlone, planVideoEdit, rampPlace, shotAt, soundTime, textPlaceAt, type PlacedItem, type PlacedShot, type VideoEditPlan } from './video-edit-time';

export type { VideoEditChange, VideoEditRefusal } from './video-edit-change';

const L = VIDEO_EDIT_LIMITS;

/** Something to put in an edit: a creation or a file, and how long it is. */
export interface NewVisual {
  media: VideoEditMedia;
  source: VideoEditSource;
  /** The clip's length. A picture has none, and stays this long: 4 seconds unless told. */
  seconds: number;
}

const PICTURE_SECONDS = 4;

const wholeOf = (from: NewVisual): Pick<VideoEditShot, 'in' | 'out' | 'long'> => {
  if (from.media === 'picture') return { in: 0, out: editTime(clamp(from.seconds || PICTURE_SECONDS, L.shortestS, L.pictureS)), long: 0 };
  const long = editTime(clamp(from.seconds, L.shortestS, L.sourceS));
  return { in: 0, out: long, long };
};

export function makeShot(from: NewVisual): VideoEditShot {
  return {
    id: newVideoEditItemId('s'),
    media: from.media,
    source: from.source,
    ...wholeOf(from),
    speed: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    frame: { ...VIDEO_EDIT_PLAIN_FRAME },
    look: { ...VIDEO_EDIT_PLAIN_LOOK },
    join: { ...VIDEO_EDIT_CUT },
    takes: from.source.kind === 'creation' ? [from.source.id] : [],
  };
}

/** Where a clip that comes in stops. A recording longer than any film comes in with as much of its beginning as there is room for: what is wanted of it is trimmed out of that. */
const asMuchAsFits = (out: number, room: number): number => (out > L.lengthS && room >= L.shortestS ? editTime(Math.min(out, room)) : out);

/** The first shot of a film has nothing to come in from. */
const tidy = (shots: VideoEditShot[]): VideoEditShot[] => (
  shots.length > 0 && shots[0].join.kind !== 'cut' ? [{ ...shots[0], join: { ...VIDEO_EDIT_CUT } }, ...shots.slice(1)] : shots
);

export function addShots(doc: VideoEditDoc, items: readonly NewVisual[], index: number = doc.shots.length): VideoEditChange {
  if (items.length === 0) return yes(doc);
  if (doc.shots.length + items.length > L.shots) return no('too_many');
  const at = clamp(Math.round(index), 0, doc.shots.length);
  let room = L.lengthS - videoEditSeconds(doc);
  const made = items.map((item) => {
    const shot = makeShot(item);
    const fitted = { ...shot, out: asMuchAsFits(shot.out, room) };
    room -= shotSeconds(fitted);
    return fitted;
  });
  return held({ ...doc, shots: tidy([...doc.shots.slice(0, at), ...made, ...doc.shots.slice(at)]) }, doc, ...made.map((shot) => shot.id));
}

/**
 * Takes shots out. What hangs from one goes with it, but for what reaches past its end: that part
 * stays, on the shot that now follows.
 */
export function removeShots(doc: VideoEditDoc, ids: readonly string[]): VideoEditChange {
  const gone = new Set(ids);
  if (!doc.shots.some((shot) => gone.has(shot.id))) return no('gone');
  const { shots: placed } = planVideoEdit(doc);
  /** The shot that now follows, and how long after the one taken out it began: where the two lay over each other, that much sooner. */
  const heirOf = (shotId: string): { heir: VideoEditShot | undefined; skipped: number } => {
    const index = placed.findIndex(({ shot }) => shot.id === shotId);
    const heir = placed.slice(index).find(({ shot }) => !gone.has(shot.id));
    return { heir: heir?.shot, skipped: heir ? heir.start - placed[index].start : 0 };
  };
  const layers = doc.layers.flatMap((layer) => {
    if (!gone.has(layer.shotId)) return [layer];
    const { heir, skipped } = heirOf(layer.shotId);
    const long = layer.out - layer.in;
    if (!heir || layer.at + long - skipped < L.shortestS) return [];
    const at = Math.max(0, layer.at - skipped);
    const cut = editTime(Math.max(0, skipped - layer.at));
    const places = placesFrom(layer.places, cut, (time) => layerPlaceAt({ item: layer, start: 0, end: long }, time));
    return [lean({ ...layer, shotId: heir.id, at: editTime(at), places, ...(layer.media === 'picture' ? { out: editTime(layer.out - cut) } : { in: editTime(layer.in + cut) }) })];
  });
  const texts = doc.texts.flatMap((text) => {
    if (!gone.has(text.shotId)) return [text];
    const { heir, skipped } = heirOf(text.shotId);
    const past = text.at + text.seconds - skipped;
    if (!heir || past < L.shortestS) return [];
    const places = placesFrom(text.places, editTime(Math.max(0, skipped - text.at)), (time) => textPlaceAt({ item: text, start: 0, end: text.seconds }, time));
    return [lean({ ...text, shotId: heir.id, at: editTime(Math.max(0, text.at - skipped)), seconds: editTime(Math.min(text.seconds, past)), places })];
  });
  // A sound is not cut into: one that reaches past stays whole, or half a word would be left of a line.
  const sounds = doc.sounds.flatMap((sound) => {
    if (sound.shotId === undefined || !gone.has(sound.shotId)) return [sound];
    const { heir, skipped } = heirOf(sound.shotId);
    if (!heir || sound.at + soundSeconds(sound) - skipped < L.shortestS) return [];
    return [{ ...sound, shotId: heir.id, at: editTime(Math.max(0, sound.at - skipped)) }];
  });
  return yes({ ...doc, shots: tidy(doc.shots.filter((shot) => !gone.has(shot.id))), layers, texts, sounds });
}

/** Something that lies on a shot: with a shot before it, or a sound of a cut, it goes by the cut and not by the picture. */
type OnShot = { shotId?: string; at: number; role?: VideoEditSoundRole };
const byItsCut = (item: OnShot): boolean => item.at < 0 || (item.role === 'effect' && item.at <= EDIT_TIME_GRAIN);

/** What lies on a shot, moved by a rule. */
function onShot(doc: VideoEditDoc, id: string, move: <Item extends OnShot>(item: Item) => Item): Pick<VideoEditDoc, 'layers' | 'texts' | 'sounds'> {
  const each = <Item extends OnShot>(items: readonly Item[]): Item[] => items.map((item) => (item.shotId === id ? move(item) : item));
  return { layers: each(doc.layers), texts: each(doc.texts), sounds: each(doc.sounds) };
}

/** What lies on a shot stays on the same picture when the shot shows another part of its clip, or shows it at another pace. */
function withItsPicture(doc: VideoEditDoc, shot: VideoEditShot, next: VideoEditShot): Pick<VideoEditDoc, 'layers' | 'texts' | 'sounds'> {
  const [was, is] = [placeAlone(shot), placeAlone(next)];
  return onShot(doc, shot.id, (item) => (byItsCut(item) ? item : { ...item, at: editTime(clamp(filmTimeOf(is, soundTime(was, item.at)), 0, L.lengthS)) }));
}

/** Moves a shot to a place in the row, counted as the row reads without it. */
export function moveShot(doc: VideoEditDoc, id: string, to: number): VideoEditChange {
  const shot = doc.shots.find((candidate) => candidate.id === id);
  if (!shot) return no('gone');
  const rest = doc.shots.filter((candidate) => candidate.id !== id);
  const at = clamp(Math.round(to), 0, rest.length);
  const shots = tidy([...rest.slice(0, at), shot, ...rest.slice(at)]);
  if (shots.every((candidate, index) => candidate.id === doc.shots[index].id)) return yes(doc);
  return held({ ...doc, shots }, doc, id);
}

export function duplicateShot(doc: VideoEditDoc, id: string): VideoEditChange {
  const index = doc.shots.findIndex((shot) => shot.id === id);
  if (index < 0) return no('gone');
  if (doc.shots.length >= L.shots) return no('too_many');
  const copy: VideoEditShot = { ...structuredClone(doc.shots[index]), id: newVideoEditItemId('s'), join: { ...VIDEO_EDIT_CUT } };
  return held({ ...doc, shots: [...doc.shots.slice(0, index + 1), copy, ...doc.shots.slice(index + 1)] }, doc, copy.id);
}

/** What goes along a picture, counted from a later moment: what stood there then is where it now begins. */
export function placesFrom<Place extends { at: number }>(places: readonly Place[] | undefined, by: number, there: (at: number) => Omit<Place, 'at'>): Place[] | undefined {
  if (!places || by === 0) return places ? [...places] : undefined;
  const left = places.map((place) => ({ ...place, at: editTime(place.at - by) }));
  const after = left.filter((place) => place.at > 0);
  return after.length === left.length ? left : [{ ...there(by), at: 0 } as Place, ...after];
}

/** Two sets of volumes along one sound as one: at every moment of either, as loud as both together make it. */
function levelsTogether(one: readonly VideoEditLevel[] | undefined, other: readonly VideoEditLevel[]): VideoEditLevel[] | undefined {
  const moments = [...new Set([...(one ?? []), ...other].map(({ at }) => at))].sort((a, b) => a - b);
  if (moments.length > L.levels) return one ? [...one] : undefined;
  return moments.map((at) => ({ at, volume: Math.round(clamp(levelAt(one, at) * levelAt(other, at), 0, L.volumeMax) * 1000) / 1000 }));
}

type Fading = Pick<VideoEditSound, 'volume' | 'fadeIn' | 'fadeOut' | 'levels'>;

/**
 * The fades of a sound in the two halves a cut makes of it, `into` seconds of its `long`. One that is cut
 * goes on in both from what it was there: as volumes along the half that lost its beginning or its end.
 */
function fadeHalves({ volume, fadeIn, fadeOut, levels }: Fading, long: number, into: number, momentAt: (seconds: number) => number): [Partial<Fading>, Partial<Fading>] {
  const rest = long - into;
  const first: Partial<Fading> = { fadeOut: 0 };
  const second: Partial<Fading> = { fadeIn: 0 };
  const quieter = (share: number) => Math.round(volume * share * 1000) / 1000;
  if (into < fadeIn) {
    Object.assign(first, { fadeIn: editTime(into), volume: quieter(into / fadeIn) });
    second.levels = levelsTogether(levels, [{ at: momentAt(into), volume: into / fadeIn }, { at: momentAt(Math.min(long, fadeIn)), volume: Math.min(1, long / fadeIn) }]);
  }
  if (rest < fadeOut) {
    first.levels = levelsTogether(levels, [{ at: momentAt(Math.max(0, long - fadeOut)), volume: Math.min(1, long / fadeOut) }, { at: momentAt(into), volume: rest / fadeOut }]);
    Object.assign(second, { fadeOut: editTime(rest), volume: quieter(rest / fadeOut) });
  }
  return [first, second];
}

/** A clip's own sound in the two halves of its shot: what was trimmed off it stays off, and what reaches past a cut goes on doing so. */
function soundHalves(placed: PlacedShot, at: number): [Partial<VideoEditShot>, Partial<VideoEditShot>] {
  const { shot, from, to } = placed;
  if (shot.media === 'picture') return [{ fadeOut: 0 }, { fadeIn: 0 }];
  const none: Partial<VideoEditShot> = { muted: true, lead: undefined, tail: undefined };
  // All of it is on one side of the cut.
  if (from >= at - EDIT_TIME_GRAIN) return [none, { lead: from - at > EDIT_TIME_GRAIN ? editTime(at - from) : undefined }];
  if (to <= at + EDIT_TIME_GRAIN) return [{ tail: at - to > EDIT_TIME_GRAIN ? editTime(to - at) : undefined }, none];
  const [first, second] = fadeHalves(shot, to - from, at - from, (seconds) => editTime(clamp(soundTime(placed, from + seconds), 0, shot.long)));
  return [{ ...first, tail: undefined }, { ...second, lead: undefined }];
}

/** A shot's settings in the two halves of it that a cut makes, `into` seconds after its start: each plays as it did in the whole. */
function halves(placed: PlacedShot, cut: number, into: number): [Partial<VideoEditShot>, Partial<VideoEditShot>] {
  const { shot } = placed;
  const { ramp, rampFrom = 0, rampTo = 1, frame, places } = shot;
  const part = clamp(into / shotSeconds(shot), 0, 1);
  const [heardFirst, heardSecond] = soundHalves(placed, placed.start + into);
  const first: Partial<VideoEditShot> = { out: cut, ...heardFirst };
  const second: Partial<VideoEditShot> = { ...(shot.media === 'picture' ? { in: 0, out: editTime(shot.out - cut) } : { in: cut }), ...heardSecond };
  if (ramp) {
    // Each half goes at the pace the whole had there, which is not the whole's own.
    const place = rampPlace(shot, part);
    const pace = (share: number, time: number) => Math.round(clamp((shot.speed * share) / Math.max(1e-6, time), L.speedMin, L.speedMax) * 1e6) / 1e6;
    const middle = rampFrom + (rampTo - rampFrom) * part;
    Object.assign(first, { speed: pace(place, part), rampFrom: shot.rampFrom, rampTo: middle });
    Object.assign(second, { speed: pace(1 - place, 1 - part), rampFrom: middle, rampTo: shot.rampTo });
  }
  if (frame.move !== 'none') {
    const { moveFrom = 0, moveTo = 1 } = frame;
    const middle = moveFrom + (moveTo - moveFrom) * part;
    first.frame = { ...frame, moveFrom, moveTo: middle };
    second.frame = { ...frame, moveFrom: middle, moveTo };
  }
  const { look } = shot;
  if (look.goes) first.look = lean({ ...look, goes: comingAfter(look.goes, (1 - part) * shotSeconds(shot)) });
  if (look.comes) second.look = lean({ ...look, comes: comingAfter(look.comes, part * shotSeconds(shot)) });
  // A blow lands once.
  if (frame.shake === 'once') second.frame = lean({ ...(second.frame ?? frame), shake: undefined });
  // A picture's places are counted from its own start, a clip's by what it shows.
  if (places && shot.media === 'picture') second.places = placesFrom(places, cut, (at) => framePlaceAt(placeAlone(shot), at));
  return [first, second];
}

/** Cuts a shot in two at a moment of what it shows. What lies on it goes with the half it begins in. */
function cutShot(doc: VideoEditDoc, placed: PlacedShot, moment: number): VideoEditChange {
  if (doc.shots.length >= L.shots) return no('too_many');
  const { shot, index } = placed;
  const cut = editTime(clamp(moment, shot.in, shot.out));
  const least = L.shortestS * Math.max(1, shot.speed);
  if (cut - shot.in < least - EDIT_TIME_GRAIN || shot.out - cut < least - EDIT_TIME_GRAIN) return no('too_short');
  const into = editTime(filmTimeOf(placeAlone(shot), cut));
  const [one, two] = halves(placed, cut, into);
  const second: VideoEditShot = lean({ ...structuredClone(shot), ...two, id: newVideoEditItemId('s'), join: { ...VIDEO_EDIT_CUT } });
  return yes({
    ...doc,
    shots: [...doc.shots.slice(0, index), lean({ ...shot, ...one }), second, ...doc.shots.slice(index + 1)],
    ...onShot(doc, shot.id, (item) => (item.at >= into - EDIT_TIME_GRAIN ? { ...item, shotId: second.id, at: editTime(Math.max(0, item.at - into)) } : item)),
  }, second.id);
}

/** Splits a shot at a moment of what it shows. */
export function splitShotIn(doc: VideoEditDoc, id: string, moment: number): VideoEditChange {
  const placed = planVideoEdit(doc).shots.find(({ shot }) => shot.id === id);
  if (!placed) return no('gone');
  const change = cutShot(doc, placed, moment);
  // A transition or a dip takes no more than half of either shot, and a strike no more than the shot it is in: with less of one left it would be shorter, by a cut that is meant to change nothing.
  return change.ok && joinedSeconds(doc) - joinedSeconds(change.doc) > EDIT_TIME_GRAIN * 2 ? no('joined') : change;
}

/** How much of an edit lies in the joins of its shots. What a cut shortens of it, the film grows by. */
export const joinedSeconds = ({ shots }: VideoEditDoc): number => shots.reduce((sum, shot, index) => sum + joinSeconds(shot, shots[index - 1]), 0);

/** Splits the shot that is on at a moment of the film. */
export function splitShotAt(doc: VideoEditDoc, time: number): VideoEditChange {
  const placed = shotAt(planVideoEdit(doc), time);
  return placed ? splitShotIn(doc, placed.shot.id, soundTime(placed, time)) : no('no_shots');
}

/** How long a held picture stays unless told. */
const HOLD_SECONDS = 1;

/**
 * Holds the picture at a moment: the film stops on it, and all that comes after moves along. A still
 * picture, which holds already, stays longer. The clip goes on afterwards from where it stopped.
 */
export function holdAt(doc: VideoEditDoc, time: number, seconds: number = HOLD_SECONDS): VideoEditChange {
  const change = stillAt(doc, time, seconds);
  return change.ok ? held(change.doc, doc, ...change.made) : change;
}

/** The same with the clip's sound going on under the picture, in one: a film near its limit has room for it, since it gets no longer. */
export function holdOverAt(doc: VideoEditDoc, time: number, seconds: number): VideoEditChange {
  const change = stillAt(doc, time, seconds);
  if (!change.ok) return change;
  const laid = runSoundUnder(change.doc, change.made[0]);
  return laid.ok ? held(laid.doc, doc, ...change.made) : laid;
}

function stillAt(doc: VideoEditDoc, time: number, seconds: number): VideoEditChange {
  const placed = shotAt(planVideoEdit(doc), time);
  if (!placed) return no('no_shots');
  const { shot, index } = placed;
  if (shot.media === 'picture') return trimShot(doc, shot.id, { out: shot.out + seconds });
  if (doc.shots.length + 2 > L.shots) return no('too_many');
  const part = partOf(placed, time);
  const { moveFrom = 0, moveTo = 1, move } = shot.frame;
  const through = moveFrom + (moveTo - moveFrom) * part;
  const still: VideoEditShot = lean({
    ...makeShot({ media: 'picture', source: shot.source, seconds }),
    of: editTime(pictureTime(placed, time)),
    takes: [...shot.takes],
    look: lookOfHeld(placed, time),
    frame: lean({ ...shot.frame, ...framePlaceAt(placed, time), ...(move === 'none' ? {} : { moveFrom: through, moveTo: through }), shake: shot.frame.shake === 'once' ? undefined : shot.frame.shake }),
  });
  // The colour goes on coming while the picture is held, so the rest of the clip is that much further.
  const later = (rest: VideoEditShot): VideoEditShot => (rest.look.comes ? { ...rest, look: lean({ ...rest.look, comes: comingAfter(rest.look.comes, seconds) }) } : rest);
  const cut = cutShot(doc, placed, soundTime(placed, time));
  if (cut.ok) return yes({ ...cut.doc, shots: [...cut.doc.shots.slice(0, index + 1), still, later(cut.doc.shots[index + 1]), ...cut.doc.shots.slice(index + 2)] }, still.id);
  // Too near one of its ends to be cut: the picture stands before the shot, or after it.
  if (part < 0.5) return yes({ ...doc, shots: [...doc.shots.slice(0, index), { ...still, join: shot.join }, later({ ...shot, join: { ...VIDEO_EDIT_CUT } }), ...doc.shots.slice(index + 1)] }, still.id);
  return yes({ ...doc, shots: [...doc.shots.slice(0, index + 1), still, ...doc.shots.slice(index + 1)] }, still.id);
}

/** A picture held in a clip, with the part of the clip before it and what is left of it after. Null for any other shot. */
function heldIn(doc: VideoEditDoc, id: string): { still: PlacedShot; before: PlacedShot; after: VideoEditShot | null; under: number } | null {
  const { shots } = planVideoEdit(doc);
  const index = shots.findIndex(({ shot }) => shot.id === id);
  const [before, still, next] = [shots[index - 1], shots[index], shots[index + 1]];
  if (still?.shot.of === undefined || !before || before.shot.media === 'picture' || sourceKey(before.shot.source) !== sourceKey(still.shot.source)) return null;
  const { out, long, speed, tail = 0 } = before.shot;
  // What comes next is the rest of the clip where it goes on from the picture, or from where its sound has run on to.
  const goesOn = next && next.shot.media !== 'picture' && sourceKey(next.shot.source) === sourceKey(still.shot.source)
    && [out, out + tail * speed].some((from) => Math.abs(next.shot.in - from) <= EDIT_TIME_GRAIN * 2);
  // Under it there is as much sound as there is clip, from the clip's last picture to the next shot's first.
  const under = clamp((next ? next.start : still.end) - before.end, 0, Math.min(L.pictureS, (long - out) / speed));
  return { still, before, after: goesOn ? next.shot : null, under: editTime(under) };
}

/** Whether a clip falls silent under a picture held in it, though its sound could go on. */
export function stopsUnder(doc: VideoEditDoc, id: string): boolean {
  const parts = heldIn(doc, id);
  return parts !== null && !parts.before.shot.muted && parts.under > 0.01 && Math.abs((parts.before.shot.tail ?? 0) - parts.under) > 0.01;
}

/**
 * Lays a held picture over what comes after it, in place of pushing it along: the clip's sound runs on
 * under it and the film is as long as it was. It hides a few bad pictures without anybody hearing it.
 */
export function runSoundUnder(doc: VideoEditDoc, id: string): VideoEditChange {
  const parts = heldIn(doc, id);
  if (!parts) return no('gone');
  const { still, before, after, under } = parts;
  const { shot } = before;
  const next: VideoEditDoc = { ...doc, shots: swap(doc.shots, lean({ ...shot, tail: under > 0 ? under : undefined })) };
  if (!after) return held(next, doc, id);
  const from = editTime(shot.out + under * shot.speed);
  // What lies on the part that is covered is heard, or seen, where that part's sound now is: under the picture.
  const was = placeAlone(after);
  const covered = onShot(next, after.id, (item) => {
    const moment = soundTime(was, item.at);
    return byItsCut(item) || moment >= from - EDIT_TIME_GRAIN ? item : { ...item, shotId: still.shot.id, at: editTime(Math.max(0, before.end - still.start + (moment - shot.out) / shot.speed)) };
  });
  const laid: VideoEditDoc = { ...next, ...covered };
  // The picture may cover all that is left of the clip.
  const change = after.out - from < L.shortestS * after.speed ? removeShots(laid, [after.id]) : trimShot(laid, after.id, { in: from });
  return change.ok ? held(change.doc, doc, id) : change;
}

/** A part of a source, kept inside it and never shorter than the shortest. */
function partWithin(item: { media?: VideoEditMedia; in: number; out: number; long: number }, edge: { in?: number; out?: number }, shortest: number): { in: number; out: number } {
  if (item.media === 'picture') return { in: 0, out: editTime(clamp(edge.out ?? (edge.in === undefined ? item.out : item.out - edge.in), shortest, L.pictureS)) };
  const from = edge.in === undefined ? item.in : clamp(edge.in, 0, (edge.out ?? item.out) - shortest);
  const to = edge.out === undefined ? item.out : clamp(edge.out, from + shortest, item.long);
  return { in: editTime(Math.max(0, from)), out: editTime(to) };
}

/**
 * Trims a shot by either end. Trimmed at its start, what hangs from it stays on the same picture: it
 * moves back by what was cut.
 */
export function trimShot(doc: VideoEditDoc, id: string, edge: { in?: number; out?: number }): VideoEditChange {
  const shot = doc.shots.find((candidate) => candidate.id === id);
  if (!shot) return no('gone');
  const next: VideoEditShot = { ...shot, ...partWithin(shot, edge, L.shortestS * Math.max(1, shot.speed)) };
  if (next.in === shot.in && next.out === shot.out) return yes(doc);
  return held({ ...doc, shots: swap(doc.shots, next), ...(next.in === shot.in && !shot.ramp ? {} : withItsPicture(doc, shot, next)) }, doc, id);
}

/** Lets a clip's own sound begin before its picture or after it, and stop so: both given as moments of the film. */
export function reachSound(doc: VideoEditDoc, id: string, edge: { from?: number; to?: number }): VideoEditChange {
  const placed = planVideoEdit(doc).shots.find((candidate) => candidate.shot.id === id);
  if (!placed || placed.shot.media === 'picture') return no('gone');
  const { shot, start, end } = placed;
  const [first, last] = [Math.max(0, start - Math.min(L.pictureS, shot.in / shot.speed)), end + Math.min(L.pictureS, (shot.long - shot.out) / shot.speed)];
  // The end that is held stops short of the other one, which stays where it is.
  const from = edge.from === undefined ? clamp(placed.from, first, last) : clamp(edge.from, first, Math.max(first, placed.to - L.shortestS));
  const to = edge.to === undefined ? clamp(placed.to, first, last) : clamp(edge.to, Math.min(last, placed.from + L.shortestS), last);
  const plain = (seconds: number) => (Math.abs(seconds) < EDIT_TIME_GRAIN * 2 ? undefined : editTime(seconds));
  return yes({ ...doc, shots: swap(doc.shots, lean({ ...shot, lead: plain(start - from), tail: plain(to - end) })) }, id);
}

/** A setting that may be taken off again: null is without it. */
type Off<Value> = Value | null;
const setting = <Value>(value: Off<Value> | undefined, now: Value | undefined): Value | undefined => (value === undefined ? now : value ?? undefined);

export type FramePatch = Partial<Omit<VideoEditFrame, 'moveFrom' | 'moveTo' | 'shake'>> & { shake?: Off<VideoEditShake> };

export interface ShotPatch {
  speed?: number;
  ramp?: Off<VideoEditRamp>;
  drawn?: Off<VideoEditDrawn>;
  volume?: number;
  muted?: boolean;
  fadeIn?: number;
  fadeOut?: number;
  pitch?: number;
  effect?: Off<VideoEditSoundEffect>;
  frame?: FramePatch;
  look?: Partial<Omit<VideoEditLook, 'swap' | 'area' | 'comes' | 'goes'>> & { swap?: Off<VideoEditSwap>; area?: Off<VideoEditArea>; comes?: Off<VideoEditComing>; goes?: Off<VideoEditComing> };
  air?: Off<VideoEditAir>;
}

/** Half tones, and nothing where there are none. */
const pitched = (pitch: number | undefined, now: number | undefined): number | undefined => Math.round(within(pitch, -L.pitchMax, L.pitchMax, now ?? 0)) || undefined;

function lookOf(look: VideoEditLook, patch: ShotPatch['look'] = {}): VideoEditLook {
  const part = (value: number | undefined, now: number | undefined) => within(value, -100, 100, now ?? 0) || undefined;
  return lean({
    light: within(patch.light, -100, 100, look.light),
    contrast: within(patch.contrast, -100, 100, look.contrast),
    colour: within(patch.colour, -100, 100, look.colour),
    warmth: within(patch.warmth, -100, 100, look.warmth),
    shadows: part(patch.shadows, look.shadows),
    middle: part(patch.middle, look.middle),
    highlights: part(patch.highlights, look.highlights),
    swap: setting(patch.swap, look.swap),
    area: patch.area ? areaOf(patch.area) : setting(patch.area, look.area),
    comes: patch.comes ? comingOf(patch.comes) : setting(patch.comes, look.comes),
    goes: patch.goes ? comingOf(patch.goes) : setting(patch.goes, look.goes),
  });
}

const comingOf = ({ over }: VideoEditComing): VideoEditComing => ({ over: editTime(within(over, 0.01, 10, 1)) });

/** What is left of a colour's coming, or going, in a shot that has lost so many seconds at that end. */
function comingAfter(coming: VideoEditComing | undefined, seconds: number): VideoEditComing | undefined {
  const over = coming ? editTime(coming.over - seconds) : 0;
  return coming && over >= 0.01 ? { over, from: Math.round(comingAt(coming, seconds) * 1e6) / 1e6 } : undefined;
}

/** The colour of a picture held at a moment of a shot. What was still coming goes on; what had begun to go waits where it was. */
function lookOfHeld({ shot: { look }, start, end }: PlacedShot, time: number): VideoEditLook {
  const { comes, goes, ...kept } = structuredClone(look);
  const left = comingAt(goes, end - time);
  if (left === 1) return lean({ ...kept, comes: comingAfter(comes, time - start) });
  return Object.fromEntries(Object.entries(kept).map(([key, value]) => [key, typeof value === 'number' ? Math.round(value * left) : value])) as unknown as VideoEditLook;
}

const areaOf = ({ x, y, width, height, only }: VideoEditArea): VideoEditArea => {
  const part = (value: number, least: number, most: number) => Math.round(within(value, least, most, 0.5) * 10_000) / 10_000;
  return lean({ x: part(x, 0, 1), y: part(y, 0, 1), width: part(width, 0.05, 2), height: part(height, 0.05, 2), only });
};

function patched(shot: VideoEditShot, patch: ShotPatch): VideoEditShot {
  // A shot sped up must still last the shortest there is.
  const fastest = Math.min(L.speedMax, (shot.out - shot.in) / L.shortestS);
  const speed = shot.media === 'picture' ? 1 : within(patch.speed, L.speedMin, Math.max(L.speedMin, fastest), shot.speed);
  const { frame } = shot;
  const ramp = shot.media === 'picture' ? undefined : setting(patch.ramp, shot.ramp);
  // A new move goes all the way through, whatever part of the old one was left.
  const moved = patch.frame?.move !== undefined && patch.frame.move !== frame.move;
  return lean({
    ...shot,
    speed,
    ramp,
    rampFrom: ramp === shot.ramp ? shot.rampFrom : undefined,
    rampTo: ramp === shot.ramp ? shot.rampTo : undefined,
    drawn: setting(patch.drawn, shot.drawn),
    pitch: pitched(patch.pitch, shot.pitch),
    effect: setting(patch.effect, shot.effect),
    volume: within(patch.volume, 0, L.volumeMax, shot.volume),
    muted: patch.muted ?? shot.muted,
    fadeIn: within(patch.fadeIn, 0, L.fadeMaxS, shot.fadeIn),
    fadeOut: within(patch.fadeOut, 0, L.fadeMaxS, shot.fadeOut),
    frame: lean({
      fit: patch.frame?.fit ?? frame.fit,
      zoom: within(patch.frame?.zoom, 1, L.zoomMax, frame.zoom),
      x: within(patch.frame?.x, -1, 1, frame.x),
      y: within(patch.frame?.y, -1, 1, frame.y),
      turn: patch.frame?.turn ?? frame.turn,
      flip: patch.frame?.flip ?? frame.flip,
      move: patch.frame?.move ?? frame.move,
      moveFrom: moved ? undefined : frame.moveFrom,
      moveTo: moved ? undefined : frame.moveTo,
      pace: setting(patch.frame?.pace, frame.pace),
      shake: setting(patch.frame?.shake, frame.shake),
    }),
    look: lookOf(shot.look, patch.look),
    air: patch.air === undefined ? shot.air : patch.air === null ? undefined : lean({ kind: patch.air.kind, much: Math.round(clamp(patch.air.much, 0, 100)), ink: patch.air.ink }),
  });
}

/** Changes a shot's own settings. A new speed keeps what hangs from it on the same picture. */
export function setShot(doc: VideoEditDoc, id: string, patch: ShotPatch): VideoEditChange {
  const shot = doc.shots.find((candidate) => candidate.id === id);
  if (!shot) return no('gone');
  const next = patched(shot, patch);
  const samePace = next.speed === shot.speed && next.ramp === shot.ramp;
  return held({ ...doc, shots: swap(doc.shots, next), ...(samePace ? {} : withItsPicture(doc, shot, next)) }, doc, id);
}

/** Gives every shot this one's colour. Where in a picture it is, and how slowly it comes and goes, is each shot's own. */
export function lookForAll(doc: VideoEditDoc, look: VideoEditLook): VideoEditChange {
  return yes({ ...doc, shots: doc.shots.map((shot) => ({ ...shot, look: lean({ ...structuredClone(look), area: shot.look.area, comes: shot.look.comes, goes: shot.look.goes }) })) });
}

/** Has every shot fill the shape, or stand in it, as this one does. Where each is held in it stays its own. */
export function fitForAll(doc: VideoEditDoc, fit: VideoEditFrame['fit']): VideoEditChange {
  return yes({ ...doc, shots: doc.shots.map((shot) => ({ ...shot, frame: { ...shot.frame, fit } })) });
}

/** Draws every clip this many times a second, or as often as it was filmed. */
export function drawnForAll(doc: VideoEditDoc, drawn: VideoEditDrawn | null): VideoEditChange {
  return yes({ ...doc, shots: doc.shots.map((shot) => (shot.media === 'picture' ? shot : lean({ ...shot, drawn: drawn ?? undefined }))) });
}

/** What was set along something, in the same places once it is turned round. What lay past its end (a longer take was there) is let go. */
function roundOf<Item extends { at: number }>(items: readonly Item[] | undefined, long: number): Item[] | undefined {
  const left = items?.filter((item) => item.at <= long).map((item) => ({ ...item, at: editTime(long - item.at) })).reverse();
  return left?.length ? left : undefined;
}

type Turnable = Pick<VideoEditSound, 'in' | 'out' | 'long' | 'levels' | 'beats'> & { places?: Array<{ at: number }> };

/** The part of a clip or a sound that is used, and what was set along it, counted from its other end. */
function fromItsEnd<Item extends Turnable>(item: Item): Item {
  const { long } = item;
  return lean({
    ...item, in: editTime(Math.max(0, long - item.out)), out: editTime(long - item.in),
    levels: roundOf(item.levels, long), places: roundOf(item.places, long), beats: roundOf(item.beats?.map((at) => ({ at })), long)?.map(({ at }) => at),
  });
}

/** Turns a clip round, so it plays from its end to its start. What was set along it goes with its picture. */
export function turnShot(doc: VideoEditDoc, id: string): VideoEditChange {
  const shot = doc.shots.find((candidate) => candidate.id === id);
  if (!shot || shot.media === 'picture' || shot.source.kind === 'card') return no('gone');
  const { back, ...source } = shot.source;
  if (!back && shot.long > L.copiedS) return no('long_file');
  return yes({
    ...doc,
    shots: swap(doc.shots, lean({ ...fromItsEnd(shot), source: back ? source : { ...source, back: true as const }, lead: shot.tail, tail: shot.lead })),
  }, id);
}

const cleanJoin = (join: VideoEditJoin): VideoEditJoin => (
  join.kind === 'cut' ? { ...VIDEO_EDIT_CUT } : { kind: join.kind, seconds: Math.round(clamp(join.seconds, L.joinMinS, L.joinMaxS) * 1000) / 1000 }
);

/** How a shot comes in from the one before it. */
export function setJoin(doc: VideoEditDoc, id: string, join: VideoEditJoin): VideoEditChange {
  const index = doc.shots.findIndex((shot) => shot.id === id);
  if (index < 0) return no('gone');
  if (index === 0) return yes(doc);
  return held({ ...doc, shots: swap(doc.shots, { ...doc.shots[index], join: cleanJoin(join) }) }, doc, id);
}

/** The same join between every two shots. */
export function joinForAll(doc: VideoEditDoc, join: VideoEditJoin): VideoEditChange {
  return held({ ...doc, shots: doc.shots.map((shot, index) => (index === 0 ? shot : { ...shot, join: cleanJoin(join) })) }, doc);
}

/* ------------------------------------------- takes and filming ------------------------------------------- */

/** Puts a take by, for a shot, without using it yet. The oldest that is not in use goes past the limit. */
export function addTake(doc: VideoEditDoc, id: string, creationId: string): VideoEditChange {
  const shot = doc.shots.find((candidate) => candidate.id === id);
  if (!shot || shot.source.kind !== 'creation') return no('gone');
  if (shot.takes.includes(creationId)) return yes(doc);
  const inUse = shot.source.id;
  let takes = [...shot.takes, creationId];
  while (takes.length > L.takes) {
    const oldest = takes.findIndex((take) => take !== inUse && take !== creationId);
    takes = takes.filter((_, index) => index !== oldest);
  }
  return yes({ ...doc, shots: swap(doc.shots, { ...shot, takes }) }, id);
}

/** What a clip that was filmed on from another leaves out at an end, at most: the picture the two share. */
const SHARED_S = 0.06;

/**
 * Uses another take of a shot. The part that was used is kept where the new take is long enough for
 * it; a shot that was used whole stays used whole, so a longer take is not cut to the old one's length.
 */
export function chooseTake(doc: VideoEditDoc, id: string, creationId: string, seconds: number): VideoEditChange {
  const shot = doc.shots.find((candidate) => candidate.id === id);
  if (!shot || !shot.takes.includes(creationId)) return no('gone');
  const long = shot.media === 'picture' ? 0 : editTime(clamp(seconds, L.shortestS, L.sourceS));
  const after = Math.max(0, shot.long - shot.out);
  const part = shot.media === 'picture'
    ? { in: shot.in, out: shot.out }
    : shot.in <= SHARED_S && after <= SHARED_S
      ? { in: shot.in, out: editTime(long - after) }
      : shot.in > long - L.shortestS
        ? { in: 0, out: long }
        : { in: shot.in, out: editTime(Math.min(shot.out, long)) };
  if (part.out - part.in < L.shortestS) part.in = 0;
  return held({ ...doc, shots: swap(doc.shots, { ...shot, source: { kind: 'creation', id: creationId, ...(shot.source.kind === 'creation' && shot.source.back ? { back: true as const } : {}) }, long, ...part }) }, doc, id);
}

/** Drops a take that is not the one in use. */
export function dropTake(doc: VideoEditDoc, id: string, creationId: string): VideoEditChange {
  const shot = doc.shots.find((candidate) => candidate.id === id);
  if (!shot || !shot.takes.includes(creationId)) return no('gone');
  if (shot.source.kind === 'creation' && shot.source.id === creationId) return yes(doc);
  return yes({ ...doc, shots: swap(doc.shots, { ...shot, takes: shot.takes.filter((take) => take !== creationId) }) }, id);
}

/** Puts something else in a shot's place: its colour, its place in the frame and how it comes in stay. */
export function replaceShot(doc: VideoEditDoc, id: string, from: NewVisual): VideoEditChange {
  const shot = doc.shots.find((candidate) => candidate.id === id);
  if (!shot) return no('gone');
  const made = makeShot(from);
  // A picture stays as long as what it replaces did; a clip starts over, whole.
  const part = from.media === 'picture'
    ? { in: 0, out: editTime(clamp(shotSeconds(shot), L.shortestS, L.pictureS)), long: 0 }
    : { in: made.in, out: asMuchAsFits(made.out, (L.lengthS - videoEditSeconds(doc) + shotSeconds(shot)) * shot.speed), long: made.long };
  // What was set along the old clip says nothing of this one.
  const next: VideoEditShot = {
    ...shot, media: from.media, source: from.source, takes: made.takes, ...part, ...(from.media === 'picture' ? { speed: 1 } : {}),
    of: undefined, drawn: from.media === shot.media ? shot.drawn : undefined, levels: undefined, places: undefined, lead: undefined, tail: undefined, pitch: undefined, effect: undefined,
  };
  return held({ ...doc, shots: swap(doc.shots, patched(next, {})) }, doc, id);
}

/** Seconds left out at either end of a new shot. */
export interface FilmSkip {
  start?: number;
  end?: number;
}

/** A shot that is being filmed, as long as it was asked to be. `skip` is the picture it shares with the shot at either end, which would be seen twice. */
function filmedShot(creationId: string, seconds: number, skip: FilmSkip): VideoEditShot {
  const whole = makeShot({ media: 'clip', source: { kind: 'creation', id: creationId }, seconds });
  const from = Math.min(skip.start ?? 0, whole.long - L.shortestS);
  return { ...whole, in: editTime(Math.max(0, from)), out: editTime(Math.max(from + L.shortestS, whole.long - (skip.end ?? 0))) };
}

/** Puts a shot that is being filmed in its place: after a shot, or at the end. */
export function addFilmedShot(doc: VideoEditDoc, after: string | null, creationId: string, seconds: number, skip: FilmSkip = {}): VideoEditChange {
  const index = after === null ? doc.shots.length : doc.shots.findIndex((shot) => shot.id === after) + 1;
  if (after !== null && index === 0) return no('gone');
  if (doc.shots.length >= L.shots) return no('too_many');
  const shot = filmedShot(creationId, seconds, skip);
  return held({ ...doc, shots: tidy([...doc.shots.slice(0, index), shot, ...doc.shots.slice(index)]) }, doc, shot.id);
}

/** Films a shot that was never made once more: the new clip takes its place, and what hangs from it and how it comes in stay. */
export function refilmShot(doc: VideoEditDoc, id: string, creationId: string, seconds: number, skip: FilmSkip = {}): VideoEditChange {
  const shot = doc.shots.find((candidate) => candidate.id === id);
  if (!shot) return no('gone');
  const { media, source, takes, long, ...made } = filmedShot(creationId, seconds, skip);
  return held({ ...doc, shots: swap(doc.shots, lean({ ...shot, media, source, takes, long, in: made.in, out: made.out, of: undefined })) }, doc, id);
}

/**
 * Settles what is known of the sources once their files have loaded, `secondsOf` by sourceKey: a clip
 * asked for at five seconds comes back at 5.04. What was used whole is used whole still; nothing reaches
 * past the real end. An edit that says all of it already is answered as it is, the same object.
 */
export function settleSources(doc: VideoEditDoc, secondsOf: (key: string) => number | null): VideoEditDoc {
  const settle = <Item extends Turnable & { source: VideoEditSource; media?: VideoEditMedia; speed?: number }>(item: Item): Item => {
    const seconds = item.media === 'picture' ? null : secondsOf(sourceKey(item.source));
    const long = seconds === null ? item.long : editTime(clamp(seconds, L.shortestS, L.sourceS));
    if (Math.abs(item.long - long) < 0.02) return item;
    // The real end of what is turned round is where it begins, so it is settled as it was filmed: the part that is used stays the same pictures.
    const filmed = item.source.back ? fromItsEnd(item) : item;
    const wasWhole = Math.abs(filmed.out - filmed.long) < 0.02;
    const out = wasWhole ? long : Math.min(filmed.out, long);
    const from = filmed.in > out - L.shortestS * Math.max(1, item.speed ?? 1) ? 0 : filmed.in;
    const settled = { ...filmed, long, in: from, out: editTime(out) };
    return item.source.back ? fromItsEnd(settled) : settled;
  };
  const all = <Item extends Turnable & { source: VideoEditSource; media?: VideoEditMedia; speed?: number }>(items: Item[]): Item[] => {
    const settled = items.map(settle);
    return settled.some((item, index) => item !== items[index]) ? settled : items;
  };
  const shots = all(doc.shots);
  // Clips that would take the film past its limit stay as long as they were thought to be.
  const next = { shots: videoEditSeconds({ shots }) <= L.lengthS + EDIT_TIME_GRAIN ? shots : doc.shots, layers: all(doc.layers), sounds: all(doc.sounds) };
  return next.shots === doc.shots && next.layers === doc.layers && next.sounds === doc.sounds ? doc : stillEndingWithFilm(doc, { ...doc, ...next });
}

/** A sound that ended with the film ends with it still where it is longer than was thought: what is said last would lie past the end, and not be heard. */
function stillEndingWithFilm(was: VideoEditDoc, now: VideoEditDoc): VideoEditDoc {
  const grew = now.sounds.map((sound, index) => soundSeconds(sound) - soundSeconds(was.sounds[index]) > EDIT_TIME_GRAIN);
  if (!grew.includes(true)) return now;
  const [before, after] = [planVideoEdit(was), planVideoEdit(now)];
  const beginsIn = ({ sounds }: VideoEditPlan, id: string): number | null => {
    const placed = sounds.find(({ item }) => item.id === id);
    return placed ? placed.start - (placed.unheard ?? 0) : null;
  };
  const sounds = now.sounds.map((sound, index) => {
    const [from, begins] = [beginsIn(before, sound.id), beginsIn(after, sound.id)];
    if (!grew[index] || from === null || begins === null || Math.abs(from + soundSeconds(was.sounds[index]) - before.length) > EDIT_TIME_GRAIN * 2) return sound;
    const past = Math.min(begins, begins + soundSeconds(sound) - after.length);
    return past > 0 ? { ...sound, at: editTime(sound.at - past) } : sound;
  });
  return { ...now, sounds };
}

/** The same for one source. */
export const settleSource = (doc: VideoEditDoc, key: string, seconds: number): VideoEditDoc => settleSources(doc, (other) => (other === key ? seconds : null));

/* ------------------------------------------- what hangs from a shot ------------------------------------------- */

/** The shot under a moment, and how far into it the moment is. */
function hangAt(doc: VideoEditDoc, time: number): { shotId: string; at: number } | null {
  const plan = planVideoEdit(doc);
  // As it was told, to the end of the shot: only past the end of the film would nothing of it be seen.
  const moment = clamp(time, 0, Math.max(0, plan.length - L.shortestS));
  const placed = shotAt(plan, moment);
  return placed ? { shotId: placed.shot.id, at: editTime(Math.max(0, moment - placed.start)) } : null;
}

/** A sound that begins this near before a cut leads into the shot after it. */
const LEADS_IN_S = 0.4;

/** What a sound belongs to where it begins at a moment: the shot that is there, or the one it leads into. */
function hangSoundAt(doc: VideoEditDoc, time: number): { shotId: string; at: number } | null {
  const plan = planVideoEdit(doc);
  const here = shotAt(plan, time);
  if (!here) return null;
  const next = plan.shots[here.index + 1];
  const placed = next && next.start - time <= LEADS_IN_S && time - here.start > LEADS_IN_S ? next : here;
  return { shotId: placed.shot.id, at: editTime(time - placed.start) };
}

export const VIDEO_EDIT_TITLE: Omit<VideoEditText, 'id' | 'shotId' | 'at' | 'words'> = {
  seconds: 3, face: 'heavy', size: 0.11, ink: '#ffffff', back: 'shadow', backInk: '#000000', align: 'center', x: 0.5, y: 0.5, width: 0.86, arrive: 'fade',
};
export const VIDEO_EDIT_CAPTION: Omit<VideoEditText, 'id' | 'shotId' | 'at' | 'words'> = {
  seconds: 2.5, face: 'heavy', size: 0.06, ink: '#ffffff', back: 'edge', backInk: '#000000', align: 'center', x: 0.5, y: 0.84, width: 0.86, arrive: 'none', caption: true,
};

export function addText(doc: VideoEditDoc, time: number, words: string, style: Omit<VideoEditText, 'id' | 'shotId' | 'at' | 'words'> = VIDEO_EDIT_TITLE): VideoEditChange {
  if (doc.texts.length >= L.texts) return no('too_many');
  const plain = plainVideoEditText(words, L.wordsLength, true);
  if (!isVideoEditText(plain, L.wordsLength, true)) return no('not_words');
  const hung = hangAt(doc, time);
  if (!hung) return no('no_shots');
  const text: VideoEditText = { ...style, id: newVideoEditItemId('t'), ...hung, words: plain };
  return yes({ ...doc, texts: [...doc.texts, text] }, text.id);
}

export type TextPatch = Partial<Omit<VideoEditText, 'id' | 'shotId' | 'at' | 'accent' | 'caption' | 'places'>> & { accent?: Off<string>; caption?: boolean };

export function setText(doc: VideoEditDoc, id: string, patch: TextPatch): VideoEditChange {
  const text = doc.texts.find((candidate) => candidate.id === id);
  if (!text) return no('gone');
  const words = patch.words === undefined ? text.words : plainVideoEditText(patch.words, L.wordsLength, true);
  if (!isVideoEditText(words, L.wordsLength, true)) return no('not_words');
  const next: VideoEditText = lean({
    ...text,
    ...patch,
    words,
    accent: setting(patch.accent, text.accent),
    caption: (patch.caption ?? text.caption) ? true as const : undefined,
    seconds: editTime(within(patch.seconds, L.shortestS, L.lengthS, text.seconds)),
    size: within(patch.size, 0.01, 0.5, text.size),
    x: within(patch.x, -0.5, 1.5, text.x),
    y: within(patch.y, -0.5, 1.5, text.y),
    width: within(patch.width, 0.05, 1, text.width),
  });
  return yes({ ...doc, texts: swap(doc.texts, next) }, id);
}

/** Gives every text this one's letters, colours and way in. Each keeps its own words, place and size. */
export function textStyleForAll(doc: VideoEditDoc, id: string): VideoEditChange {
  const text = doc.texts.find((candidate) => candidate.id === id);
  if (!text) return no('gone');
  const { face, ink, back, backInk, align, arrive, accent } = text;
  return yes({ ...doc, texts: doc.texts.map((other) => lean({ ...other, face, ink, back, backInk, align, arrive, accent })) });
}

export function addLayer(doc: VideoEditDoc, time: number, from: NewVisual): VideoEditChange {
  if (doc.layers.length >= L.layers) return no('too_many');
  const hung = hangAt(doc, time);
  if (!hung) return no('no_shots');
  const layer: VideoEditLayer = {
    id: newVideoEditItemId('l'), ...hung, media: from.media, source: from.source, ...wholeOf(from),
    volume: 1, muted: false, x: 0.78, y: 0.24, width: 0.32, turn: 0, opacity: 1, round: 0.12, fade: 0,
  };
  return yes({ ...doc, layers: [...doc.layers, layer] }, layer.id);
}

export type LayerPatch = Partial<Pick<VideoEditLayer, 'volume' | 'muted' | 'x' | 'y' | 'width' | 'turn' | 'opacity' | 'round' | 'fade'>> & {
  fadeOut?: Off<number>;
  crop?: Partial<VideoEditCrop>;
  blend?: Off<VideoEditBlend>;
};

/** What is left of a picture whose sides are cut: always some of it. */
function cropOf(crop: VideoEditCrop | undefined, patch: Partial<VideoEditCrop> | undefined): VideoEditCrop | undefined {
  if (!patch) return crop;
  const MOST = 0.95;
  const now = { left: 0, top: 0, right: 0, bottom: 0, ...crop };
  // The side that is being moved stops where the other one stands.
  const side = (one: keyof VideoEditCrop, other: keyof VideoEditCrop) => within(patch[one], 0, patch[other] === undefined ? MOST - now[other] : MOST, now[one]);
  const next = { left: side('left', 'right'), top: side('top', 'bottom'), right: side('right', 'left'), bottom: side('bottom', 'top') };
  if (next.left + next.right > MOST) next.right = Math.max(0, Math.round((MOST - next.left) * 1000) / 1000);
  if (next.top + next.bottom > MOST) next.bottom = Math.max(0, Math.round((MOST - next.top) * 1000) / 1000);
  return next.left + next.top + next.right + next.bottom === 0 ? undefined : next;
}

export function setLayer(doc: VideoEditDoc, id: string, patch: LayerPatch): VideoEditChange {
  const layer = doc.layers.find((candidate) => candidate.id === id);
  if (!layer) return no('gone');
  return yes({
    ...doc,
    layers: swap(doc.layers, lean({
      ...layer,
      volume: within(patch.volume, 0, L.volumeMax, layer.volume),
      muted: patch.muted ?? layer.muted,
      x: within(patch.x, 0.5 - L.layerOff, 0.5 + L.layerOff, layer.x),
      y: within(patch.y, 0.5 - L.layerOff, 0.5 + L.layerOff, layer.y),
      width: within(patch.width, L.layerWidthMin, L.layerWidthMax, layer.width),
      turn: within(patch.turn, -180, 180, layer.turn),
      opacity: within(patch.opacity, 0, 1, layer.opacity),
      round: within(patch.round, 0, 1, layer.round),
      fade: within(patch.fade, 0, L.fadeMaxS, layer.fade),
      fadeOut: patch.fadeOut === null ? undefined : patch.fadeOut === undefined ? layer.fadeOut : within(patch.fadeOut, 0, L.fadeMaxS, 0),
      crop: cropOf(layer.crop, patch.crop),
      blend: setting(patch.blend, layer.blend),
    })),
  }, id);
}

/** Shows another part of a clip on top. It comes when it came, and goes when that part has been seen. */
export function trimLayer(doc: VideoEditDoc, id: string, edge: { in?: number; out?: number }): VideoEditChange {
  const layer = doc.layers.find((candidate) => candidate.id === id);
  if (!layer) return no('gone');
  const next = { ...layer, ...partWithin(layer, edge, L.shortestS) };
  return next.in === layer.in && next.out === layer.out ? yes(doc, id) : yes({ ...doc, layers: swap(doc.layers, next) }, id);
}

/** Moves words, or something on top, to a moment of the film: it then hangs from the shot that is there. */
export function moveHung(doc: VideoEditDoc, id: string, time: number): VideoEditChange {
  const hung = hangAt(doc, time);
  if (!hung) return no('no_shots');
  const text = doc.texts.find((candidate) => candidate.id === id);
  if (text) return yes({ ...doc, texts: swap(doc.texts, { ...text, ...hung }) }, id);
  const layer = doc.layers.find((candidate) => candidate.id === id);
  if (layer) return yes({ ...doc, layers: swap(doc.layers, { ...layer, ...hung }) }, id);
  return no('gone');
}

/** Trims words, something on top or a sound by either end, given as moments of the film. */
export function trimItem(doc: VideoEditDoc, id: string, edge: { start?: number; end?: number }): VideoEditChange {
  const plan = planVideoEdit(doc);
  const text = plan.texts.find((placed) => placed.item.id === id);
  if (text) {
    const end = text.start + text.item.seconds;
    if (edge.end !== undefined) return setText(doc, id, { seconds: Math.max(L.shortestS, edge.end - text.start) });
    const start = clamp(edge.start ?? text.start, 0, end - L.shortestS);
    const moved = moveHung(doc, id, start);
    if (!moved.ok) return moved;
    const places = placesFrom(text.item.places, editTime(start - text.start), (at) => textPlaceAt({ ...text, start: 0 }, at));
    return setText({ ...moved.doc, texts: moved.doc.texts.map((item) => (item.id === id ? lean({ ...item, places }) : item)) }, id, { seconds: end - start });
  }
  const layer = plan.layers.find((placed) => placed.item.id === id);
  if (layer) {
    const { item } = layer;
    if (edge.end !== undefined) return yes({ ...doc, layers: swap(doc.layers, { ...item, ...partWithin(item, { out: item.in + (edge.end - layer.start) }, L.shortestS) }) }, id);
    const start = clamp(edge.start ?? layer.start, 0, layer.start + (item.out - item.in) - L.shortestS);
    const by = Math.max(start - layer.start, item.media === 'picture' ? -L.pictureS : -item.in);
    const part = item.media === 'picture' ? { in: 0, out: editTime(clamp(item.out - by, L.shortestS, L.pictureS)) } : { in: editTime(item.in + by), out: item.out };
    const moved = moveHung(doc, id, layer.start + by);
    if (!moved.ok) return moved;
    const now = moved.doc.layers.find((candidate) => candidate.id === id);
    const places = placesFrom(item.places, editTime(by), (at) => layerPlaceAt({ ...layer, start: 0 }, at));
    return now ? yes({ ...moved.doc, layers: swap(moved.doc.layers, lean({ ...now, ...part, places })) }, id) : no('gone');
  }
  const heard = plan.sounds.find((placed) => placed.item.id === id);
  if (!heard) return no('gone');
  const { item: sound, start, unheard = 0 } = heard;
  const speed = sound.speed ?? 1;
  const begins = start - unheard;
  if (edge.end !== undefined) return yes({ ...doc, sounds: swap(doc.sounds, { ...sound, ...partWithin(sound, { out: sound.in + (Math.max(edge.end, start + L.shortestS) - begins) * speed }, L.shortestS * Math.max(1, speed)) }) }, id);
  // What is left is long enough in the film, and in the sound as well.
  const most = Math.min(soundSeconds(sound), plan.length - begins) - L.shortestS * Math.max(1, 1 / speed);
  const by = Math.min(most, Math.max((edge.start ?? start) - begins, -sound.in / speed, -begins));
  return yes({ ...doc, sounds: swap(doc.sounds, { ...sound, at: editTime(clamp(sound.at + by, sound.shotId === undefined ? 0 : -L.lengthS, L.lengthS)), in: editTime(clamp(sound.in + by * speed, 0, sound.long)) }) }, id);
}

const heardIn = (doc: VideoEditDoc, id: string): PlacedItem<VideoEditSound> | undefined => planVideoEdit(doc).sounds.find((placed) => placed.item.id === id);

/** A sound with what would lie before the film trimmed off its start: it begins with what is heard of it, and can be moved from there. */
const fromHeard = ({ item, unheard = 0 }: PlacedItem<VideoEditSound>): VideoEditSound => (
  unheard === 0 ? item : { ...item, at: editTime(item.at + unheard), in: editTime(item.in + unheard * (item.speed ?? 1)) }
);

/** When a sound begins in the film, whatever it belongs to. */
function soundStart(doc: VideoEditDoc, sound: VideoEditSound): number {
  const shot = sound.shotId === undefined ? undefined : planVideoEdit(doc).shots.find((placed) => placed.shot.id === sound.shotId);
  return editTime(Math.max(0, (shot?.start ?? 0) + sound.at));
}

/** At least this much of a sound is heard, or all of a shorter one: put at the film's end, it would be paid for and nowhere. */
const LEAST_HEARD_S = 0.5;
/** The last moment of the film a sound of so many seconds may be moved to. */
const lastStart = (doc: VideoEditDoc, seconds: number): number => Math.max(0, videoEditSeconds(doc) - Math.min(seconds, LEAST_HEARD_S));
/** Where a new sound begins: at its moment, or, where next to nothing of it would be heard from there, so that it ends with the film. */
const startOfNew = (doc: VideoEditDoc, time: number, seconds: number): number => (
  editTime(time <= lastStart(doc, seconds) + EDIT_TIME_GRAIN ? Math.max(0, time) : Math.max(0, videoEditSeconds(doc) - seconds))
);

/** Takes words, things on top and sounds out. */
export function removeItems(doc: VideoEditDoc, ids: readonly string[]): VideoEditChange {
  const gone = new Set(ids);
  const keep = (item: { id: string }) => !gone.has(item.id);
  const next = { ...doc, layers: doc.layers.filter(keep), texts: doc.texts.filter(keep), sounds: doc.sounds.filter(keep) };
  return next.layers.length + next.texts.length + next.sounds.length === doc.layers.length + doc.texts.length + doc.sounds.length ? no('gone') : yes(next);
}

/** Puts a second one beside something: a sound right after itself. */
export function duplicateItem(doc: VideoEditDoc, id: string): VideoEditChange {
  const text = doc.texts.find((candidate) => candidate.id === id);
  if (text) {
    if (doc.texts.length >= L.texts) return no('too_many');
    const copy = beside(text, newVideoEditItemId('t'));
    return yes({ ...doc, texts: [...doc.texts, copy] }, copy.id);
  }
  const layer = doc.layers.find((candidate) => candidate.id === id);
  if (layer) {
    if (doc.layers.length >= L.layers) return no('too_many');
    const copy = beside(layer, newVideoEditItemId('l'));
    return yes({ ...doc, layers: [...doc.layers, copy] }, copy.id);
  }
  const heard = heardIn(doc, id);
  if (!heard) return no('gone');
  if (doc.sounds.length >= L.sounds) return no('too_many');
  const sound = fromHeard(heard);
  const start = startOfNew(doc, heard.start + soundSeconds(sound), soundSeconds(sound));
  const copy = { ...structuredClone(sound), id: newVideoEditItemId('m'), at: editTime(clamp(sound.at + start - heard.start, sound.shotId === undefined ? 0 : -L.lengthS, L.lengthS)) };
  return yes({ ...doc, sounds: [...doc.sounds, copy] }, copy.id);
}

/** A copy of something over the film, a little lower all the way, so it does not lie exactly on what it is a copy of. */
function beside<Item extends { id: string; y: number; places?: Array<{ at: number; y: number }> }>(item: Item, id: string): Item {
  const lower = (y: number) => within(y + 0.08, -0.5, 1.5, y);
  return lean({ ...structuredClone(item), id, y: lower(item.y), places: item.places?.map((place) => ({ ...place, y: lower(place.y) })) });
}

/* ------------------------------------------------- sounds ------------------------------------------------- */

export interface NewSound {
  role: VideoEditSoundRole;
  source: VideoEditSource;
  name: string;
  /** Who speaks it, where it was made here. */
  speaker?: string;
  seconds: number;
}

const soundNameOf = (name: string): string => plainVideoEditName(name, L.fileNameLength) || 'Sound';

export function addSound(doc: VideoEditDoc, time: number, from: NewSound): VideoEditChange {
  // There is no film yet that it could be heard in.
  if (doc.shots.length === 0) return no('no_shots');
  if (doc.sounds.length >= L.sounds) return no('too_many');
  const long = editTime(clamp(from.seconds, L.shortestS, L.sourceS));
  const at = startOfNew(doc, time, long);
  // Music stops with the film; the rest of it is still there to be pulled out.
  const out = Math.min(long, from.role === 'music' ? videoEditSeconds(doc) - at : L.lengthS - at);
  // Music goes by the film; a voice or a noise belongs to what is seen, and moves with it.
  const hung = from.role === 'music' ? null : hangSoundAt(doc, at);
  const sound: VideoEditSound = {
    id: newVideoEditItemId('m'), role: from.role, source: from.source, name: soundNameOf(from.name), ...(from.speaker ? { speaker: from.speaker } : {}), long,
    ...(hung ?? { at }), in: 0, out: editTime(Math.max(L.shortestS, out)), volume: from.role === 'music' ? 0.6 : 1, fadeIn: 0, fadeOut: from.role === 'music' ? 1.5 : 0, duck: from.role === 'music',
  };
  return yes({ ...doc, sounds: [...doc.sounds, sound] }, sound.id);
}

/** Puts another sound where one stands: its place, its volume and what is done to it stay. What was marked along the old one goes with it. */
export function replaceSound(doc: VideoEditDoc, id: string, from: NewSound): VideoEditChange {
  const heard = heardIn(doc, id);
  // It begins where the old one was first heard, or its own beginning would be missing.
  const sound = heard ? fromHeard(heard) : doc.sounds.find((candidate) => candidate.id === id);
  if (!sound) return no('gone');
  const { role, source, speaker } = from;
  const start = soundStart(doc, sound);
  const long = editTime(clamp(from.seconds, L.shortestS, L.sourceS));
  const speed = clamp(sound.speed ?? 1, L.speedMin, Math.max(L.speedMin, long / L.shortestS));
  // Music stops with the film, as it does when it is added.
  const ends = role === 'music' && doc.shots.length > 0 ? Math.max(start + L.shortestS, videoEditSeconds(doc)) : L.lengthS;
  return yes({
    ...doc,
    sounds: swap(doc.sounds, lean({
      ...sound, role, source, name: soundNameOf(from.name), speaker, long, in: 0, out: editTime(Math.max(L.shortestS, Math.min(long, (ends - start) * speed))),
      speed: speed === 1 ? undefined : speed, duck: role === sound.role ? sound.duck : role === 'music', levels: undefined, beats: undefined,
    })),
  }, id);
}

export type SoundPatch = Partial<Pick<VideoEditSound, 'role' | 'volume' | 'fadeIn' | 'fadeOut' | 'duck' | 'name' | 'speed' | 'pitch'>> & {
  /** When it begins, as a moment of the film. */
  at?: number;
  /** Whether it belongs to the shot it begins in and moves with it, or stands at its own time in the film. */
  follows?: boolean;
  effect?: Off<VideoEditSoundEffect>;
};

export function setSound(doc: VideoEditDoc, id: string, patch: SoundPatch): VideoEditChange {
  const stands = doc.sounds.find((candidate) => candidate.id === id);
  if (!stands) return no('gone');
  const name = patch.name === undefined ? stands.name : plainVideoEditText(patch.name, L.fileNameLength);
  if (!isVideoEditText(name, L.fileNameLength)) return no('not_words');
  const heard = heardIn(doc, id);
  const now = soundStart(doc, stands);
  const start = patch.at === undefined ? now : editTime(within(patch.at, 0, lastStart(doc, soundSeconds(stands)), now));
  const follows = patch.follows ?? stands.shotId !== undefined;
  // One that is not moved keeps what it belongs to. One that is moved begins with what is heard of it.
  const stays = follows === (stands.shotId !== undefined) && start === now;
  const sound = stays || !heard ? stands : fromHeard(heard);
  const place = stays ? { shotId: sound.shotId, at: sound.at } : { shotId: undefined, at: Math.min(L.lengthS, start), ...(follows ? hangSoundAt(doc, start) : null) };
  const fastest = Math.max(L.speedMin, Math.min(L.speedMax, (sound.out - sound.in) / L.shortestS));
  const speed = within(patch.speed, L.speedMin, fastest, sound.speed ?? 1);
  return yes({
    ...doc,
    sounds: swap(doc.sounds, lean({
      ...sound,
      role: patch.role ?? sound.role,
      name,
      duck: patch.duck ?? sound.duck,
      ...place,
      speed: speed === 1 ? undefined : speed,
      pitch: pitched(patch.pitch, sound.pitch),
      effect: setting(patch.effect, sound.effect),
      volume: within(patch.volume, 0, L.volumeMax, sound.volume),
      fadeIn: within(patch.fadeIn, 0, L.fadeMaxS, sound.fadeIn),
      fadeOut: within(patch.fadeOut, 0, L.fadeMaxS, sound.fadeOut),
    })),
  }, id);
}

/** Uses another part of a sound, given as moments of the sound itself. Where it begins in the film stays. */
export function cutSound(doc: VideoEditDoc, id: string, part: { in: number; out: number }): VideoEditChange {
  const sound = doc.sounds.find((candidate) => candidate.id === id);
  if (!sound) return no('gone');
  return yes({ ...doc, sounds: swap(doc.sounds, { ...sound, ...partWithin(sound, part, L.shortestS * Math.max(1, sound.speed ?? 1)) }) }, id);
}

/** Turns a sound round, so it plays from its end to its start: what a riser is made of. */
export function turnSound(doc: VideoEditDoc, id: string): VideoEditChange {
  const sound = doc.sounds.find((candidate) => candidate.id === id);
  if (!sound || sound.source.kind === 'card') return no('gone');
  const { back, ...source } = sound.source;
  if (!back && sound.long > L.copiedS) return no('long_file');
  return yes({ ...doc, sounds: swap(doc.sounds, { ...fromItsEnd(sound), source: back ? source : { ...source, back: true as const } }) }, id);
}

/** Cuts a sound in two at a moment of the film: heard one after the other, the halves sound as the whole did. */
export function splitSoundAt(doc: VideoEditDoc, id: string, time: number): VideoEditChange {
  const heard = heardIn(doc, id);
  if (!heard) return no('gone');
  if (doc.sounds.length >= L.sounds) return no('too_many');
  const sound = fromHeard(heard);
  const speed = sound.speed ?? 1;
  const long = heard.end - heard.start;
  const into = editTime(time - heard.start);
  const least = L.shortestS * Math.max(1, 1 / speed);
  if (into < least || long - into < least) return no('too_short');
  const momentAt = (seconds: number) => editTime(clamp(sound.in + seconds * speed, 0, sound.long));
  const cut = momentAt(into);
  const [one, two] = fadeHalves(sound, long, into, momentAt);
  const second: VideoEditSound = lean({ ...structuredClone(sound), ...two, id: newVideoEditItemId('m'), at: editTime(Math.min(L.lengthS, sound.at + into)), in: cut });
  return yes({ ...doc, sounds: [...swap(doc.sounds, lean({ ...sound, ...one, out: cut })), second] }, second.id);
}

/** Takes a clip's own sound out of its shot and lays it under the film, where it can be moved by itself. */
export function detachSound(doc: VideoEditDoc, id: string, name: string): VideoEditChange {
  const placed = planVideoEdit(doc).shots.find((candidate) => candidate.shot.id === id);
  if (!placed || placed.shot.media === 'picture') return no('gone');
  if (doc.sounds.length >= L.sounds) return no('too_many');
  const { shot } = placed;
  // A sound of its own goes at one pace all through, so a clip that changes its own would come apart from it.
  if (shot.ramp) return no('sped');
  const sound: VideoEditSound = lean({
    id: newVideoEditItemId('m'), role: 'effect' as const, source: shot.source, name: soundNameOf(name), long: shot.long,
    shotId: shot.id, at: editTime(placed.from - placed.start),
    in: editTime(clamp(soundTime(placed, placed.from), 0, shot.long)), out: editTime(clamp(soundTime(placed, placed.to), 0, shot.long)),
    volume: shot.volume, fadeIn: shot.fadeIn, fadeOut: shot.fadeOut, duck: false,
    speed: shot.speed === 1 ? undefined : shot.speed, pitch: shot.pitch, effect: shot.effect, levels: shot.levels,
  });
  if (sound.out - sound.in < L.shortestS) return no('too_short');
  const quiet = lean({ ...shot, muted: true, lead: undefined, tail: undefined, pitch: undefined, effect: undefined, levels: undefined });
  return yes({ ...doc, shots: swap(doc.shots, quiet), sounds: [...doc.sounds, sound] }, sound.id);
}

/* ------------------------------------------------- the film ------------------------------------------------- */

export function setAspect(doc: VideoEditDoc, aspect: VideoEditAspect): VideoEditChange {
  return yes(doc.aspect === aspect ? doc : { ...doc, aspect });
}

/** The look of the whole film, over every shot. All of it at nothing is none. */
export function setFinish(doc: VideoEditDoc, patch: Partial<VideoEditFinish>): VideoEditChange {
  const now = doc.finish ?? VIDEO_EDIT_PLAIN_FINISH;
  const next: VideoEditFinish = {
    grain: within(patch.grain, 0, 100, now.grain), edges: within(patch.edges, 0, 100, now.edges), faded: within(patch.faded, 0, 100, now.faded), bars: patch.bars ?? now.bars,
  };
  return yes(lean({ ...doc, finish: next.grain + next.edges + next.faded === 0 && !next.bars ? undefined : next }));
}

/** How many pictures a second the film is cut by. */
export function setRate(doc: VideoEditDoc, rate: VideoEditRate): VideoEditChange {
  return yes(doc.rate === rate ? doc : { ...doc, rate });
}

export function renameEdit(doc: VideoEditDoc, name: string): VideoEditChange {
  const plain = plainVideoEditName(name.replace(/\s+/gu, ' '), L.nameLength);
  return isVideoEditText(plain, L.nameLength) ? yes(doc.name === plain ? doc : { ...doc, name: plain }) : no('not_words');
}

/** Whether a join lays one shot over the other, which makes the film shorter by its length. */
export const joinShortensFilm = (join: VideoEditJoin): boolean => joinOverlaps(join.kind);
