/**
 * Every change an edit can take, as one function each: a document in, a new document out, and nothing
 * else touched. A change that cannot be made answers why, in a word the page has a sentence for. None
 * of them can leave a document the check would refuse (video-edit-ops.test.ts runs it after each).
 */
import {
  EDIT_TIME_GRAIN,
  VIDEO_EDIT_CUT,
  VIDEO_EDIT_LIMITS,
  VIDEO_EDIT_PLAIN_FRAME,
  VIDEO_EDIT_PLAIN_LOOK,
  editTime,
  isVideoEditText,
  joinOverlaps,
  newVideoEditItemId,
  shotSeconds,
  videoEditSeconds,
  type VideoEditAspect,
  type VideoEditDoc,
  type VideoEditFrame,
  type VideoEditJoin,
  type VideoEditLayer,
  type VideoEditLook,
  type VideoEditMedia,
  type VideoEditShot,
  type VideoEditSound,
  type VideoEditSoundRole,
  type VideoEditSource,
  type VideoEditText,
} from './video-edit-doc';
import { planVideoEdit, shotAt, sourceTime } from './video-edit-time';

export type VideoEditRefusal = 'too_many' | 'too_long' | 'too_short' | 'gone' | 'no_shots' | 'not_words' | 'sped';
export type VideoEditChange = { ok: true; doc: VideoEditDoc; made: string[] } | { ok: false; why: VideoEditRefusal };

const L = VIDEO_EDIT_LIMITS;
const no = (why: VideoEditRefusal): VideoEditChange => ({ ok: false, why });
const yes = (doc: VideoEditDoc, ...made: string[]): VideoEditChange => ({ ok: true, doc, made });
const clamp = (value: number, least: number, most: number): number => Math.min(most, Math.max(least, value));
const swap = <Item extends { id: string }>(items: readonly Item[], next: Item): Item[] => items.map((item) => (item.id === next.id ? next : item));

/** A film past its limit is refused as a whole: nothing is cut to fit behind the person's back. */
const held = (doc: VideoEditDoc, before: VideoEditDoc, ...made: string[]): VideoEditChange => {
  const most = L.lengthS + EDIT_TIME_GRAIN;
  // One already over (a limit that came down) may still be made shorter.
  return videoEditSeconds(doc) > most && videoEditSeconds(doc) > videoEditSeconds(before) ? no('too_long') : yes(doc, ...made);
};

/** Something to put in an edit: a creation or a file, and how long it is. */
export interface NewVisual {
  media: VideoEditMedia;
  source: VideoEditSource;
  /** The clip's length. A picture has none, and stays this long: 4 seconds unless told. */
  seconds: number;
}

const PICTURE_SECONDS = 4;

const partOf = (from: NewVisual): Pick<VideoEditShot, 'in' | 'out' | 'long'> => {
  if (from.media === 'picture') return { in: 0, out: editTime(clamp(from.seconds || PICTURE_SECONDS, L.shortestS, L.pictureS)), long: 0 };
  const long = editTime(clamp(from.seconds, L.shortestS, L.sourceS));
  return { in: 0, out: long, long };
};

export function makeShot(from: NewVisual): VideoEditShot {
  return {
    id: newVideoEditItemId('s'),
    media: from.media,
    source: from.source,
    ...partOf(from),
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

/** The first shot of a film has nothing to come in from. */
const tidy = (shots: VideoEditShot[]): VideoEditShot[] => (
  shots.length > 0 && shots[0].join.kind !== 'cut' ? [{ ...shots[0], join: { ...VIDEO_EDIT_CUT } }, ...shots.slice(1)] : shots
);

export function addShots(doc: VideoEditDoc, items: readonly NewVisual[], index: number = doc.shots.length): VideoEditChange {
  if (items.length === 0) return yes(doc);
  if (doc.shots.length + items.length > L.shots) return no('too_many');
  const at = clamp(Math.round(index), 0, doc.shots.length);
  const made = items.map(makeShot);
  return held({ ...doc, shots: tidy([...doc.shots.slice(0, at), ...made, ...doc.shots.slice(at)]) }, doc, ...made.map((shot) => shot.id));
}

/**
 * Takes shots out. What hangs from one goes with it, but for what reaches past its end: that part
 * stays, on the shot that now follows.
 */
export function removeShots(doc: VideoEditDoc, ids: readonly string[]): VideoEditChange {
  const gone = new Set(ids);
  if (!doc.shots.some((shot) => gone.has(shot.id))) return no('gone');
  const heirOf = (shotId: string): { heir: VideoEditShot | undefined; skipped: number } => {
    let index = doc.shots.findIndex((shot) => shot.id === shotId);
    let skipped = 0;
    while (index < doc.shots.length && gone.has(doc.shots[index].id)) {
      skipped += shotSeconds(doc.shots[index]);
      index += 1;
    }
    return { heir: doc.shots[index], skipped };
  };
  const layers = doc.layers.flatMap((layer) => {
    if (!gone.has(layer.shotId)) return [layer];
    const { heir, skipped } = heirOf(layer.shotId);
    const past = layer.at + (layer.out - layer.in) - skipped;
    if (!heir || past < L.shortestS) return [];
    const at = Math.max(0, layer.at - skipped);
    const cut = Math.max(0, skipped - layer.at);
    return [{ ...layer, shotId: heir.id, at: editTime(at), ...(layer.media === 'picture' ? { out: editTime(layer.out - cut) } : { in: editTime(layer.in + cut) }) }];
  });
  const texts = doc.texts.flatMap((text) => {
    if (!gone.has(text.shotId)) return [text];
    const { heir, skipped } = heirOf(text.shotId);
    const past = text.at + text.seconds - skipped;
    if (!heir || past < L.shortestS) return [];
    return [{ ...text, shotId: heir.id, at: editTime(Math.max(0, text.at - skipped)), seconds: editTime(Math.min(text.seconds, past)) }];
  });
  return yes({ ...doc, shots: tidy(doc.shots.filter((shot) => !gone.has(shot.id))), layers, texts });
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

/** Cuts the shot at a moment in two. What hangs from it goes with the half it begins in. */
export function splitShotAt(doc: VideoEditDoc, time: number): VideoEditChange {
  const plan = planVideoEdit(doc);
  const placed = shotAt(plan, time);
  if (!placed) return no('no_shots');
  if (doc.shots.length >= L.shots) return no('too_many');
  const { shot, index } = placed;
  const cut = editTime(sourceTime(placed, time));
  const least = L.shortestS * Math.max(1, shot.speed);
  if (cut - shot.in < least - EDIT_TIME_GRAIN || shot.out - cut < least - EDIT_TIME_GRAIN) return no('too_short');
  const into = editTime((cut - shot.in) / shot.speed);
  const first: VideoEditShot = { ...shot, out: cut, fadeOut: 0 };
  const second: VideoEditShot = {
    ...structuredClone(shot),
    id: newVideoEditItemId('s'),
    ...(shot.media === 'picture' ? { in: 0, out: editTime(shot.out - cut) } : { in: cut }),
    fadeIn: 0,
    join: { ...VIDEO_EDIT_CUT },
  };
  const follow = <Item extends { shotId: string; at: number }>(items: readonly Item[]): Item[] => items.map((item) => (
    item.shotId === shot.id && item.at >= into - EDIT_TIME_GRAIN ? { ...item, shotId: second.id, at: editTime(Math.max(0, item.at - into)) } : item
  ));
  return yes({
    ...doc,
    shots: [...doc.shots.slice(0, index), first, second, ...doc.shots.slice(index + 1)],
    layers: follow(doc.layers),
    texts: follow(doc.texts),
  }, second.id);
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
  const cut = (next.in - shot.in) / shot.speed;
  const follow = <Item extends { shotId: string; at: number }>(items: readonly Item[]): Item[] => (
    cut === 0 ? [...items] : items.map((item) => (item.shotId === id ? { ...item, at: editTime(Math.max(0, item.at - cut)) } : item))
  );
  return held({ ...doc, shots: swap(doc.shots, next), layers: follow(doc.layers), texts: follow(doc.texts) }, doc, id);
}

export interface ShotPatch {
  speed?: number;
  volume?: number;
  muted?: boolean;
  fadeIn?: number;
  fadeOut?: number;
  frame?: Partial<VideoEditFrame>;
  look?: Partial<VideoEditLook>;
}

const within = (value: number | undefined, least: number, most: number, now: number): number => (
  value === undefined || !Number.isFinite(value) ? now : Math.round(clamp(value, least, most) * 1000) / 1000
);

function patched(shot: VideoEditShot, patch: ShotPatch): VideoEditShot {
  // A shot sped up must still last the shortest there is.
  const fastest = Math.min(L.speedMax, (shot.out - shot.in) / L.shortestS);
  const speed = shot.media === 'picture' ? 1 : within(patch.speed, L.speedMin, Math.max(L.speedMin, fastest), shot.speed);
  const { frame, look } = shot;
  return {
    ...shot,
    speed,
    volume: within(patch.volume, 0, L.volumeMax, shot.volume),
    muted: patch.muted ?? shot.muted,
    fadeIn: within(patch.fadeIn, 0, L.fadeMaxS, shot.fadeIn),
    fadeOut: within(patch.fadeOut, 0, L.fadeMaxS, shot.fadeOut),
    frame: {
      fit: patch.frame?.fit ?? frame.fit,
      zoom: within(patch.frame?.zoom, 1, L.zoomMax, frame.zoom),
      x: within(patch.frame?.x, -1, 1, frame.x),
      y: within(patch.frame?.y, -1, 1, frame.y),
      turn: patch.frame?.turn ?? frame.turn,
      flip: patch.frame?.flip ?? frame.flip,
      move: patch.frame?.move ?? frame.move,
    },
    look: {
      light: within(patch.look?.light, -100, 100, look.light),
      contrast: within(patch.look?.contrast, -100, 100, look.contrast),
      colour: within(patch.look?.colour, -100, 100, look.colour),
      warmth: within(patch.look?.warmth, -100, 100, look.warmth),
    },
  };
}

/** Changes a shot's own settings. A new speed keeps what hangs from it on the same picture. */
export function setShot(doc: VideoEditDoc, id: string, patch: ShotPatch): VideoEditChange {
  const shot = doc.shots.find((candidate) => candidate.id === id);
  if (!shot) return no('gone');
  const next = patched(shot, patch);
  const rate = shot.speed / next.speed;
  const follow = <Item extends { shotId: string; at: number }>(items: readonly Item[]): Item[] => (
    rate === 1 ? [...items] : items.map((item) => (item.shotId === id ? { ...item, at: editTime(clamp(item.at * rate, 0, L.lengthS)) } : item))
  );
  return held({ ...doc, shots: swap(doc.shots, next), layers: follow(doc.layers), texts: follow(doc.texts) }, doc, id);
}

/** Gives every shot this one's colour. */
export function lookForAll(doc: VideoEditDoc, look: VideoEditLook): VideoEditChange {
  return yes({ ...doc, shots: doc.shots.map((shot) => ({ ...shot, look: { ...look } })) });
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

/**
 * Uses another take of a shot. The part that was used is kept where the new take is long enough for
 * it; a shot that was used whole stays used whole, so a longer take is not cut to the old one's length.
 */
export function chooseTake(doc: VideoEditDoc, id: string, creationId: string, seconds: number): VideoEditChange {
  const shot = doc.shots.find((candidate) => candidate.id === id);
  if (!shot || !shot.takes.includes(creationId)) return no('gone');
  const long = shot.media === 'picture' ? 0 : editTime(clamp(seconds, L.shortestS, L.sourceS));
  const wasWhole = shot.in <= EDIT_TIME_GRAIN && Math.abs(shot.out - shot.long) <= 0.05;
  const part = shot.media === 'picture'
    ? { in: shot.in, out: shot.out }
    : wasWhole || shot.in > long - L.shortestS
      ? { in: 0, out: long }
      : { in: shot.in, out: editTime(Math.min(shot.out, long)) };
  if (part.out - part.in < L.shortestS) part.in = 0;
  return held({ ...doc, shots: swap(doc.shots, { ...shot, source: { kind: 'creation', id: creationId }, long, ...part }) }, doc, id);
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
  const part = from.media === 'picture' ? { in: 0, out: editTime(clamp(shotSeconds(shot), L.shortestS, L.pictureS)), long: 0 } : { in: made.in, out: made.out, long: made.long };
  const next: VideoEditShot = { ...shot, media: from.media, source: from.source, takes: made.takes, ...part, ...(from.media === 'picture' ? { speed: 1 } : {}) };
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
  return held({ ...doc, shots: swap(doc.shots, { ...shot, media, source, takes, long, in: made.in, out: made.out }) }, doc, id);
}

/**
 * Settles what is known of a source once its file has loaded: a clip asked for at five seconds comes
 * back at 5.04. What was used whole is used whole still; nothing reaches past the real end.
 */
export function settleSource(doc: VideoEditDoc, sourceId: string, seconds: number): VideoEditDoc {
  const long = editTime(clamp(seconds, L.shortestS, L.sourceS));
  let changed = false;
  const settle = <Item extends { source: VideoEditSource; in: number; out: number; long: number; media?: VideoEditMedia; speed?: number }>(item: Item): Item => {
    if (item.source.id !== sourceId || item.media === 'picture' || Math.abs(item.long - long) < 0.02) return item;
    changed = true;
    const wasWhole = Math.abs(item.out - item.long) < 0.02;
    const out = wasWhole ? long : Math.min(item.out, long);
    const from = item.in > out - L.shortestS * Math.max(1, item.speed ?? 1) ? 0 : item.in;
    return { ...item, long, in: from, out: editTime(out) };
  };
  const next: VideoEditDoc = { ...doc, shots: doc.shots.map(settle), layers: doc.layers.map(settle), sounds: doc.sounds.map(settle) };
  return changed && videoEditSeconds(next) <= L.lengthS + EDIT_TIME_GRAIN ? next : changed ? { ...next, shots: doc.shots } : doc;
}

/* ------------------------------------------- what hangs from a shot ------------------------------------------- */

/** The shot under a moment, and how far into it the moment is. */
function hangAt(doc: VideoEditDoc, time: number): { shotId: string; at: number } | null {
  const plan = planVideoEdit(doc);
  const placed = shotAt(plan, clamp(time, 0, Math.max(0, plan.length - L.shortestS)));
  return placed ? { shotId: placed.shot.id, at: editTime(clamp(time, 0, plan.length) < placed.start ? 0 : clamp(time - placed.start, 0, Math.max(0, placed.end - placed.start - L.shortestS))) } : null;
}

export const VIDEO_EDIT_TITLE: Omit<VideoEditText, 'id' | 'shotId' | 'at' | 'words'> = {
  seconds: 3, face: 'heavy', size: 0.11, ink: '#ffffff', back: 'shadow', backInk: '#000000', align: 'center', x: 0.5, y: 0.5, width: 0.86, arrive: 'fade',
};
export const VIDEO_EDIT_CAPTION: Omit<VideoEditText, 'id' | 'shotId' | 'at' | 'words'> = {
  seconds: 2.5, face: 'heavy', size: 0.06, ink: '#ffffff', back: 'edge', backInk: '#000000', align: 'center', x: 0.5, y: 0.84, width: 0.86, arrive: 'none',
};

export function addText(doc: VideoEditDoc, time: number, words: string, style: Omit<VideoEditText, 'id' | 'shotId' | 'at' | 'words'> = VIDEO_EDIT_TITLE): VideoEditChange {
  if (doc.texts.length >= L.texts) return no('too_many');
  if (!isVideoEditText(words, L.wordsLength, true)) return no('not_words');
  const hung = hangAt(doc, time);
  if (!hung) return no('no_shots');
  const text: VideoEditText = { ...style, id: newVideoEditItemId('t'), ...hung, words };
  return yes({ ...doc, texts: [...doc.texts, text] }, text.id);
}

export type TextPatch = Partial<Omit<VideoEditText, 'id' | 'shotId' | 'at'>>;

export function setText(doc: VideoEditDoc, id: string, patch: TextPatch): VideoEditChange {
  const text = doc.texts.find((candidate) => candidate.id === id);
  if (!text) return no('gone');
  if (patch.words !== undefined && !isVideoEditText(patch.words, L.wordsLength, true)) return no('not_words');
  const next: VideoEditText = {
    ...text,
    ...patch,
    seconds: editTime(within(patch.seconds, L.shortestS, L.lengthS, text.seconds)),
    size: within(patch.size, 0.01, 0.5, text.size),
    x: within(patch.x, -0.5, 1.5, text.x),
    y: within(patch.y, -0.5, 1.5, text.y),
    width: within(patch.width, 0.05, 1, text.width),
  };
  return yes({ ...doc, texts: swap(doc.texts, next) }, id);
}

/** Gives every text this one's letters, colours and way in. Each keeps its own words, place and size. */
export function textStyleForAll(doc: VideoEditDoc, id: string): VideoEditChange {
  const text = doc.texts.find((candidate) => candidate.id === id);
  if (!text) return no('gone');
  const { face, ink, back, backInk, align, arrive } = text;
  return yes({ ...doc, texts: doc.texts.map((other) => ({ ...other, face, ink, back, backInk, align, arrive })) });
}

export function addLayer(doc: VideoEditDoc, time: number, from: NewVisual): VideoEditChange {
  if (doc.layers.length >= L.layers) return no('too_many');
  const hung = hangAt(doc, time);
  if (!hung) return no('no_shots');
  const layer: VideoEditLayer = {
    id: newVideoEditItemId('l'), ...hung, media: from.media, source: from.source, ...partOf(from),
    volume: 1, muted: false, x: 0.78, y: 0.24, width: 0.32, turn: 0, opacity: 1, round: 0.12, fade: 0,
  };
  return yes({ ...doc, layers: [...doc.layers, layer] }, layer.id);
}

export type LayerPatch = Partial<Pick<VideoEditLayer, 'volume' | 'muted' | 'x' | 'y' | 'width' | 'turn' | 'opacity' | 'round' | 'fade'>>;

export function setLayer(doc: VideoEditDoc, id: string, patch: LayerPatch): VideoEditChange {
  const layer = doc.layers.find((candidate) => candidate.id === id);
  if (!layer) return no('gone');
  return yes({
    ...doc,
    layers: swap(doc.layers, {
      ...layer,
      volume: within(patch.volume, 0, L.volumeMax, layer.volume),
      muted: patch.muted ?? layer.muted,
      x: within(patch.x, -0.5, 1.5, layer.x),
      y: within(patch.y, -0.5, 1.5, layer.y),
      width: within(patch.width, 0.02, 2, layer.width),
      turn: within(patch.turn, -180, 180, layer.turn),
      opacity: within(patch.opacity, 0, 1, layer.opacity),
      round: within(patch.round, 0, 1, layer.round),
      fade: within(patch.fade, 0, L.fadeMaxS, layer.fade),
    }),
  }, id);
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
    return moved.ok ? setText(moved.doc, id, { seconds: end - start }) : moved;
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
    return now ? yes({ ...moved.doc, layers: swap(moved.doc.layers, { ...now, ...part }) }, id) : no('gone');
  }
  const sound = doc.sounds.find((candidate) => candidate.id === id);
  if (!sound) return no('gone');
  if (edge.end !== undefined) return yes({ ...doc, sounds: swap(doc.sounds, { ...sound, ...partWithin(sound, { out: sound.in + (edge.end - sound.at) }, L.shortestS) }) }, id);
  const by = clamp((edge.start ?? sound.at) - sound.at, Math.max(-sound.in, -sound.at), sound.out - sound.in - L.shortestS);
  return yes({ ...doc, sounds: swap(doc.sounds, { ...sound, at: editTime(sound.at + by), in: editTime(sound.in + by) }) }, id);
}

/** Takes words, things on top and sounds out. */
export function removeItems(doc: VideoEditDoc, ids: readonly string[]): VideoEditChange {
  const gone = new Set(ids);
  const keep = (item: { id: string }) => !gone.has(item.id);
  const next = { ...doc, layers: doc.layers.filter(keep), texts: doc.texts.filter(keep), sounds: doc.sounds.filter(keep) };
  return next.layers.length + next.texts.length + next.sounds.length === doc.layers.length + doc.texts.length + doc.sounds.length ? no('gone') : yes(next);
}

export function duplicateItem(doc: VideoEditDoc, id: string): VideoEditChange {
  const text = doc.texts.find((candidate) => candidate.id === id);
  if (text) {
    if (doc.texts.length >= L.texts) return no('too_many');
    const copy = { ...text, id: newVideoEditItemId('t'), y: within(text.y + 0.08, -0.5, 1.5, text.y) };
    return yes({ ...doc, texts: [...doc.texts, copy] }, copy.id);
  }
  const layer = doc.layers.find((candidate) => candidate.id === id);
  if (layer) {
    if (doc.layers.length >= L.layers) return no('too_many');
    const copy = { ...layer, id: newVideoEditItemId('l'), y: within(layer.y + 0.08, -0.5, 1.5, layer.y) };
    return yes({ ...doc, layers: [...doc.layers, copy] }, copy.id);
  }
  const sound = doc.sounds.find((candidate) => candidate.id === id);
  if (!sound) return no('gone');
  if (doc.sounds.length >= L.sounds) return no('too_many');
  const copy = { ...sound, id: newVideoEditItemId('m'), at: editTime(clamp(sound.at + sound.out - sound.in, 0, L.lengthS)) };
  return yes({ ...doc, sounds: [...doc.sounds, copy] }, copy.id);
}

/* ------------------------------------------------- sounds ------------------------------------------------- */

export interface NewSound {
  role: VideoEditSoundRole;
  source: VideoEditSource;
  name: string;
  seconds: number;
}

export function addSound(doc: VideoEditDoc, time: number, from: NewSound): VideoEditChange {
  if (doc.sounds.length >= L.sounds) return no('too_many');
  const long = editTime(clamp(from.seconds, L.shortestS, L.sourceS));
  const at = editTime(clamp(time, 0, L.lengthS - L.shortestS));
  // Music stops with the film; the rest of it is still there to be pulled out.
  const left = Math.max(L.shortestS, videoEditSeconds(doc) - at);
  const out = from.role === 'music' && doc.shots.length > 0 ? Math.min(long, left) : Math.min(long, L.lengthS - at);
  const sound: VideoEditSound = {
    id: newVideoEditItemId('m'), role: from.role, source: from.source, name: from.name.trim().slice(0, L.fileNameLength) || 'Sound', long,
    at, in: 0, out: editTime(Math.max(L.shortestS, out)), volume: from.role === 'music' ? 0.6 : 1, fadeIn: 0, fadeOut: from.role === 'music' ? 1.5 : 0, duck: from.role === 'music',
  };
  return yes({ ...doc, sounds: [...doc.sounds, sound] }, sound.id);
}

export type SoundPatch = Partial<Pick<VideoEditSound, 'role' | 'at' | 'volume' | 'fadeIn' | 'fadeOut' | 'duck' | 'name'>>;

export function setSound(doc: VideoEditDoc, id: string, patch: SoundPatch): VideoEditChange {
  const sound = doc.sounds.find((candidate) => candidate.id === id);
  if (!sound) return no('gone');
  if (patch.name !== undefined && !isVideoEditText(patch.name, L.fileNameLength)) return no('not_words');
  return yes({
    ...doc,
    sounds: swap(doc.sounds, {
      ...sound,
      role: patch.role ?? sound.role,
      name: patch.name ?? sound.name,
      duck: patch.duck ?? sound.duck,
      at: editTime(within(patch.at, 0, L.lengthS - L.shortestS, sound.at)),
      volume: within(patch.volume, 0, L.volumeMax, sound.volume),
      fadeIn: within(patch.fadeIn, 0, L.fadeMaxS, sound.fadeIn),
      fadeOut: within(patch.fadeOut, 0, L.fadeMaxS, sound.fadeOut),
    }),
  }, id);
}

export function splitSoundAt(doc: VideoEditDoc, id: string, time: number): VideoEditChange {
  const sound = doc.sounds.find((candidate) => candidate.id === id);
  if (!sound) return no('gone');
  if (doc.sounds.length >= L.sounds) return no('too_many');
  const into = editTime(time - sound.at);
  if (into < L.shortestS || sound.out - sound.in - into < L.shortestS) return no('too_short');
  const second: VideoEditSound = { ...sound, id: newVideoEditItemId('m'), at: editTime(sound.at + into), in: editTime(sound.in + into), fadeIn: 0 };
  return yes({ ...doc, sounds: [...swap(doc.sounds, { ...sound, out: editTime(sound.in + into), fadeOut: 0 }), second] }, second.id);
}

/** Takes a clip's own sound out of its shot and lays it under the film, where it can be moved by itself. */
export function detachSound(doc: VideoEditDoc, id: string, name: string): VideoEditChange {
  const placed = planVideoEdit(doc).shots.find((candidate) => candidate.shot.id === id);
  if (!placed || placed.shot.media === 'picture') return no('gone');
  if (doc.sounds.length >= L.sounds) return no('too_many');
  const { shot } = placed;
  // A sound of its own plays at its own pace, so a clip sped up would come apart from it.
  if (shot.speed !== 1) return no('sped');
  const sound: VideoEditSound = {
    id: newVideoEditItemId('m'), role: 'effect', source: shot.source, name: name.trim().slice(0, L.fileNameLength) || 'Sound', long: shot.long,
    at: placed.start, in: shot.in, out: shot.out, volume: shot.volume, fadeIn: shot.fadeIn, fadeOut: shot.fadeOut, duck: false,
  };
  return yes({ ...doc, shots: swap(doc.shots, { ...shot, muted: true }), sounds: [...doc.sounds, sound] }, sound.id);
}

/* ------------------------------------------------- the film ------------------------------------------------- */

export function setAspect(doc: VideoEditDoc, aspect: VideoEditAspect): VideoEditChange {
  return yes(doc.aspect === aspect ? doc : { ...doc, aspect });
}

export function renameEdit(doc: VideoEditDoc, name: string): VideoEditChange {
  const plain = name.replace(/\s+/gu, ' ').trim().slice(0, L.nameLength).trim();
  return isVideoEditText(plain, L.nameLength) ? yes(doc.name === plain ? doc : { ...doc, name: plain }) : no('not_words');
}

/** Whether a join lays one shot over the other, which makes the film shorter by its length. */
export const joinShortensFilm = (join: VideoEditJoin): boolean => joinOverlaps(join.kind);
