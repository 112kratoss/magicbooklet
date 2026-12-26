/**
 * An edit: a creator's clips joined into one film (the video editor, `/create-edit`). This file is
 * the document's shape, its limits, and the one check both sides hold it to. It runs in the browser
 * and on the server: no Node, DOM or server import.
 *
 * The film is one row of shots. Everything else hangs from it: pictures, clips and words belong to a
 * shot and move with it, and a sound stands at its own time. So a shot that changes length moves what
 * is on it and nothing has to be lined up again.
 *
 * A document names what it shows and never where it is stored. A creation is named by its id, which
 * the creator's own library answers. A file from the creator's computer stays in their browser
 * (video-edit-files.ts), and the document holds only what it is called. No field takes a path or a link.
 */

export const VIDEO_EDIT_VERSION = 1;

export const VIDEO_EDIT_ASPECTS = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5 } as const;
export type VideoEditAspect = keyof typeof VIDEO_EDIT_ASPECTS;

export const VIDEO_EDIT_LIMITS = {
  nameLength: 60,
  shots: 50,
  layers: 40,
  texts: 100,
  sounds: 30,
  takes: 20,
  /** The film, in seconds: three minutes at the export's rate is 180 MB, under the 250 MB an upload may be. */
  lengthS: 180,
  /** The shortest anything on the timeline may be. */
  shortestS: 0.1,
  /** A still picture's longest stay. */
  pictureS: 60,
  /** The longest source: a creation, or a file from the creator's computer. */
  sourceS: 7200,
  speedMin: 0.25,
  speedMax: 4,
  volumeMax: 2,
  zoomMax: 4,
  joinMinS: 0.1,
  joinMaxS: 2,
  fadeMaxS: 10,
  wordsLength: 300,
  fileNameLength: 120,
  fileBytes: 2_000_000_000,
  /** The document as it is stored. An edit of fifty shots with words on each is about 40 KB. */
  docBytes: 200_000,
  /** The whole request: the document and the little that travels with it. */
  requestBytes: 260_000,
  editsPerAccount: 50,
} as const;

/** One of the creator's creations, or a file that is only in their browser. */
export type VideoEditSource =
  | { kind: 'creation'; id: string }
  | { kind: 'file'; id: string; name: string; type: string; bytes: number };

export type VideoEditMedia = 'clip' | 'picture';

export const VIDEO_EDIT_FITS = ['fill', 'fit', 'blur'] as const;
export type VideoEditFit = (typeof VIDEO_EDIT_FITS)[number];
export const VIDEO_EDIT_MOVES = ['none', 'in', 'out', 'left', 'right', 'up', 'down'] as const;
export type VideoEditMove = (typeof VIDEO_EDIT_MOVES)[number];
export const VIDEO_EDIT_TURNS = [0, 90, 180, 270] as const;
export type VideoEditTurn = (typeof VIDEO_EDIT_TURNS)[number];

/** How a shot sits in the film's shape. */
export interface VideoEditFrame {
  /** `fill` covers the shape and cuts what is outside, `fit` shows it whole on black, `blur` whole on a blurred copy of itself. */
  fit: VideoEditFit;
  zoom: number;
  /** Where it is held when it is larger than the shape: -1 to 1, 0 the middle. */
  x: number;
  y: number;
  turn: VideoEditTurn;
  flip: boolean;
  /** A slow camera move over the whole shot. */
  move: VideoEditMove;
}

/** A shot's colour, each -100 to 100 and 0 as it was filmed. */
export interface VideoEditLook {
  light: number;
  contrast: number;
  colour: number;
  warmth: number;
}

/** How a shot comes in from the one before it. `cut` has no length. */
export const VIDEO_EDIT_JOINS = ['cut', 'fade', 'black', 'white', 'slide', 'push', 'wipe', 'zoom'] as const;
export type VideoEditJoinKind = (typeof VIDEO_EDIT_JOINS)[number];
export interface VideoEditJoin {
  kind: VideoEditJoinKind;
  seconds: number;
}

export interface VideoEditShot {
  id: string;
  media: VideoEditMedia;
  source: VideoEditSource;
  /** How long the source is, as far as it is known. 0 for a picture, which has no length. */
  long: number;
  /** The part of the source that is used. A picture's is 0 to how long it stays. */
  in: number;
  out: number;
  speed: number;
  /** 1 as filmed. */
  volume: number;
  muted: boolean;
  /** Its sound's own fades, in seconds of the film. */
  fadeIn: number;
  fadeOut: number;
  frame: VideoEditFrame;
  look: VideoEditLook;
  join: VideoEditJoin;
  /** Every take of this shot, by creation, in the order they were made. The one in use is `source`. Empty for a file. */
  takes: string[];
}

/** What stands on a shot and moves with it. */
interface OnAShot {
  id: string;
  shotId: string;
  /** Seconds after its shot begins. */
  at: number;
}

/** A picture or a clip over the film: a logo, a face in the corner. */
export interface VideoEditLayer extends OnAShot {
  media: VideoEditMedia;
  source: VideoEditSource;
  long: number;
  in: number;
  out: number;
  volume: number;
  muted: boolean;
  /** Its middle, 0 to 1 across and down the film. */
  x: number;
  y: number;
  /** Its width as a part of the film's. */
  width: number;
  turn: number;
  opacity: number;
  /** Rounded corners: 0 square, 1 as round as it can be. */
  round: number;
  /** Seconds it takes to come and to go. */
  fade: number;
}

export const VIDEO_EDIT_FACES = ['plain', 'heavy', 'display', 'serif', 'hand', 'mono'] as const;
export type VideoEditFace = (typeof VIDEO_EDIT_FACES)[number];
export const VIDEO_EDIT_BACKS = ['none', 'shadow', 'edge', 'box'] as const;
export type VideoEditBack = (typeof VIDEO_EDIT_BACKS)[number];
export const VIDEO_EDIT_ALIGNS = ['left', 'center', 'right'] as const;
export type VideoEditAlign = (typeof VIDEO_EDIT_ALIGNS)[number];
export const VIDEO_EDIT_ARRIVALS = ['none', 'fade', 'rise', 'pop', 'type'] as const;
export type VideoEditArrival = (typeof VIDEO_EDIT_ARRIVALS)[number];

export interface VideoEditText extends OnAShot {
  seconds: number;
  words: string;
  face: VideoEditFace;
  /** The height of a line, as a part of the film's shorter side. */
  size: number;
  ink: string;
  back: VideoEditBack;
  backInk: string;
  align: VideoEditAlign;
  x: number;
  y: number;
  /** Where a line breaks: a part of the film's width. */
  width: number;
  arrive: VideoEditArrival;
}

export const VIDEO_EDIT_SOUND_ROLES = ['music', 'voice', 'effect'] as const;
export type VideoEditSoundRole = (typeof VIDEO_EDIT_SOUND_ROLES)[number];

/** A sound of its own, at its own time in the film. */
export interface VideoEditSound {
  id: string;
  role: VideoEditSoundRole;
  source: VideoEditSource;
  name: string;
  long: number;
  /** Seconds from the start of the film. */
  at: number;
  in: number;
  out: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  /** Music that goes quiet while a voice is speaking. */
  duck: boolean;
}

export interface VideoEditDoc {
  v: typeof VIDEO_EDIT_VERSION;
  name: string;
  aspect: VideoEditAspect;
  shots: VideoEditShot[];
  layers: VideoEditLayer[];
  texts: VideoEditText[];
  sounds: VideoEditSound[];
}

export const VIDEO_EDIT_PLAIN_FRAME: VideoEditFrame = { fit: 'fill', zoom: 1, x: 0, y: 0, turn: 0, flip: false, move: 'none' };
export const VIDEO_EDIT_PLAIN_LOOK: VideoEditLook = { light: 0, contrast: 0, colour: 0, warmth: 0 };
export const VIDEO_EDIT_CUT: VideoEditJoin = { kind: 'cut', seconds: 0 };

export function createVideoEditDoc(name = 'Untitled edit', aspect: VideoEditAspect = '16:9'): VideoEditDoc {
  return { v: VIDEO_EDIT_VERSION, name, aspect, shots: [], layers: [], texts: [], sounds: [] };
}

/** Times are held to the millisecond, so a document says the same thing on both sides. */
export const editTime = (seconds: number): number => Math.round(seconds * 1000) / 1000;

const ID = /^[a-z][a-z0-9]{3,23}$/;
export const isVideoEditItemId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** An id as the database writes one. A row is named by nothing else. */
export const isVideoEditRowId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value.toLowerCase());

let made = 0;
/** A new id for something in an edit: its kind's letter, then the time and a count, so two made at once differ. */
export function newVideoEditItemId(letter: 's' | 'l' | 't' | 'm', now: number = Date.now(), random: () => number = Math.random): string {
  made = (made + 1) % 1296;
  const tail = Math.floor(random() * 46656).toString(36).padStart(3, '0');
  return `${letter}${now.toString(36)}${made.toString(36).padStart(2, '0')}${tail}`.slice(0, 24);
}

/** Plain words of a length: no control characters but a line break where one is allowed. */
export function isVideoEditText(value: unknown, most: number, lines = false): value is string {
  if (typeof value !== 'string' || value.length < 1 || value.length > most) return false;
  if (value.trim() === '') return false;
  return lines ? !/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/u.test(value) : !/[\u0000-\u001f\u007f\u2028\u2029]/u.test(value);
}

export interface VideoEditIssue {
  /** Where in the document: `shots[2].out`. */
  path: string;
  message: string;
}

const MOST_ISSUES = 20;

type Rule = (value: unknown, path: string, say: (path: string, message: string) => void) => void;

const number = (least: number, most: number): Rule => (value, path, say) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < least || value > most) say(path, `must be a number from ${least} to ${most}`);
};
const whole = (least: number, most: number): Rule => (value, path, say) => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < least || value > most) say(path, `must be a whole number from ${least} to ${most}`);
};
const flag: Rule = (value, path, say) => {
  if (typeof value !== 'boolean') say(path, 'must be true or false');
};
const oneOf = (values: readonly unknown[]): Rule => (value, path, say) => {
  if (!values.includes(value)) say(path, `must be one of ${values.join(', ')}`);
};
const itemId: Rule = (value, path, say) => {
  if (!isVideoEditItemId(value)) say(path, 'must be an id');
};
const creationId: Rule = (value, path, say) => {
  if (!isVideoEditRowId(value)) say(path, 'must be a creation id');
};
const text = (most: number, lines = false): Rule => (value, path, say) => {
  if (!isVideoEditText(value, most, lines)) say(path, `must be 1 to ${most} characters of plain text`);
};
const colour: Rule = (value, path, say) => {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/u.test(value)) say(path, 'must be a colour such as #ffffff');
};
const mime: Rule = (value, path, say) => {
  if (typeof value !== 'string' || !/^(video|audio|image)\/[a-z0-9.+-]{1,60}$/u.test(value)) say(path, 'must be the type of a video, a sound or a picture');
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** An object with exactly these fields: one it does not know is refused, so nothing can travel in a document unread. */
const shape = (fields: Record<string, Rule>): Rule => (value, path, say) => {
  if (!isObject(value)) {
    say(path, 'must be an object');
    return;
  }
  for (const key of Object.keys(value)) if (!Object.hasOwn(fields, key)) say(`${path}.${key}`.replace(/^\./u, ''), 'is not a field of an edit');
  for (const [key, rule] of Object.entries(fields)) rule(value[key], `${path}.${key}`.replace(/^\./u, ''), say);
};
const list = (rule: Rule, most: number): Rule => (value, path, say) => {
  if (!Array.isArray(value)) {
    say(path, 'must be a list');
    return;
  }
  if (value.length > most) {
    say(path, `must hold at most ${most}`);
    return;
  }
  value.forEach((item, index) => rule(item, `${path}[${index}]`, say));
};

const L = VIDEO_EDIT_LIMITS;
const source: Rule = (value, path, say) => {
  if (!isObject(value)) say(path, 'must be an object');
  else if (value.kind === 'creation') shape({ kind: oneOf(['creation']), id: creationId })(value, path, say);
  else if (value.kind === 'file') shape({ kind: oneOf(['file']), id: creationId, name: text(L.fileNameLength), type: mime, bytes: whole(1, L.fileBytes) })(value, path, say);
  else say(`${path}.kind`, 'must be one of creation, file');
};

const span = { in: number(0, L.sourceS), out: number(0, L.sourceS), long: number(0, L.sourceS) };
const onAShot = { id: itemId, shotId: itemId, at: number(0, L.lengthS) };

const DOC = shape({
  v: oneOf([VIDEO_EDIT_VERSION]),
  name: text(L.nameLength),
  aspect: oneOf(Object.keys(VIDEO_EDIT_ASPECTS)),
  shots: list(shape({
    id: itemId,
    media: oneOf(['clip', 'picture']),
    source,
    ...span,
    speed: number(L.speedMin, L.speedMax),
    volume: number(0, L.volumeMax),
    muted: flag,
    fadeIn: number(0, L.fadeMaxS),
    fadeOut: number(0, L.fadeMaxS),
    frame: shape({ fit: oneOf(VIDEO_EDIT_FITS), zoom: number(1, L.zoomMax), x: number(-1, 1), y: number(-1, 1), turn: oneOf(VIDEO_EDIT_TURNS), flip: flag, move: oneOf(VIDEO_EDIT_MOVES) }),
    look: shape({ light: number(-100, 100), contrast: number(-100, 100), colour: number(-100, 100), warmth: number(-100, 100) }),
    join: shape({ kind: oneOf(VIDEO_EDIT_JOINS), seconds: number(0, L.joinMaxS) }),
    takes: list(creationId, L.takes),
  }), L.shots),
  layers: list(shape({
    ...onAShot,
    media: oneOf(['clip', 'picture']),
    source,
    ...span,
    volume: number(0, L.volumeMax),
    muted: flag,
    x: number(-0.5, 1.5),
    y: number(-0.5, 1.5),
    width: number(0.02, 2),
    turn: number(-180, 180),
    opacity: number(0, 1),
    round: number(0, 1),
    fade: number(0, L.fadeMaxS),
  }), L.layers),
  texts: list(shape({
    ...onAShot,
    seconds: number(L.shortestS, L.lengthS),
    words: text(L.wordsLength, true),
    face: oneOf(VIDEO_EDIT_FACES),
    size: number(0.01, 0.5),
    ink: colour,
    back: oneOf(VIDEO_EDIT_BACKS),
    backInk: colour,
    align: oneOf(VIDEO_EDIT_ALIGNS),
    x: number(-0.5, 1.5),
    y: number(-0.5, 1.5),
    width: number(0.05, 1),
    arrive: oneOf(VIDEO_EDIT_ARRIVALS),
  }), L.texts),
  sounds: list(shape({
    id: itemId,
    role: oneOf(VIDEO_EDIT_SOUND_ROLES),
    source,
    name: text(L.fileNameLength),
    ...span,
    at: number(0, L.lengthS),
    volume: number(0, L.volumeMax),
    fadeIn: number(0, L.fadeMaxS),
    fadeOut: number(0, L.fadeMaxS),
    duck: flag,
  }), L.sounds),
});

/** A thousandth of a second, for sums of times that were each rounded. */
export const EDIT_TIME_GRAIN = 0.0015;

/** How long a shot is in the film, before its join. */
export const shotSeconds = (shot: Pick<VideoEditShot, 'in' | 'out' | 'speed'>): number => (shot.out - shot.in) / shot.speed;

/** The joins that lay one shot over the other. The rest go through a plain colour and take no time from the film. */
export const joinOverlaps = (kind: VideoEditJoinKind): boolean => kind !== 'cut' && kind !== 'black' && kind !== 'white';

/** The seconds a shot shares with the one before it: never more than half of either. */
export function joinSeconds(shot: VideoEditShot, before: VideoEditShot | undefined): number {
  if (!before || shot.join.kind === 'cut') return 0;
  return editTime(Math.max(0, Math.min(shot.join.seconds, shotSeconds(shot) / 2, shotSeconds(before) / 2)));
}

/** How long the film is. */
export function videoEditSeconds(doc: Pick<VideoEditDoc, 'shots'>): number {
  return editTime(doc.shots.reduce((total, shot, index) => (
    total + shotSeconds(shot) - (joinOverlaps(shot.join.kind) ? joinSeconds(shot, doc.shots[index - 1]) : 0)
  ), 0));
}

/**
 * What is wrong with a document, or nothing. Every field first, by its own rule; then, of a document
 * whose fields all stand, what they say of each other.
 */
export function validateVideoEditDoc(value: unknown): VideoEditIssue[] {
  const issues: VideoEditIssue[] = [];
  const say = (path: string, message: string) => {
    if (issues.length < MOST_ISSUES) issues.push({ path: path || '$', message });
  };
  DOC(value, '', say);
  if (issues.length > 0) return issues;

  const doc = value as VideoEditDoc;
  const seen = new Set<string>();
  const part = (item: { in: number; out: number; long: number; media?: VideoEditMedia }, path: string) => {
    if (item.out - item.in < L.shortestS - EDIT_TIME_GRAIN) say(`${path}.out`, `must be at least ${L.shortestS} seconds after in`);
    if (item.media === 'picture') {
      if (item.in !== 0) say(`${path}.in`, 'must be 0 for a picture');
      if (item.out > L.pictureS + EDIT_TIME_GRAIN) say(`${path}.out`, `must be at most ${L.pictureS} for a picture`);
    } else if (item.out > item.long + EDIT_TIME_GRAIN) say(`${path}.out`, 'must be inside the source');
  };
  const once = (id: string, path: string) => {
    if (seen.has(id)) say(`${path}.id`, 'is used twice');
    seen.add(id);
  };
  doc.shots.forEach((shot, index) => {
    const path = `shots[${index}]`;
    once(shot.id, path);
    part(shot, path);
    if (shot.source.kind === 'creation' ? !shot.takes.includes(shot.source.id) : shot.takes.length > 0) say(`${path}.takes`, 'must hold the take in use');
    if (new Set(shot.takes).size !== shot.takes.length) say(`${path}.takes`, 'must hold each take once');
    if (shot.join.kind !== 'cut' && shot.join.seconds < L.joinMinS) say(`${path}.join.seconds`, `must be at least ${L.joinMinS}`);
  });
  const shots = new Set(doc.shots.map((shot) => shot.id));
  doc.layers.forEach((layer, index) => {
    const path = `layers[${index}]`;
    once(layer.id, path);
    part(layer, path);
    if (!shots.has(layer.shotId)) say(`${path}.shotId`, 'must name a shot of this edit');
  });
  doc.texts.forEach((item, index) => {
    const path = `texts[${index}]`;
    once(item.id, path);
    if (!shots.has(item.shotId)) say(`${path}.shotId`, 'must name a shot of this edit');
  });
  doc.sounds.forEach((sound, index) => {
    const path = `sounds[${index}]`;
    once(sound.id, path);
    part(sound, path);
  });
  if (videoEditSeconds(doc) > L.lengthS + EDIT_TIME_GRAIN * Math.max(1, doc.shots.length)) say('shots', `must be at most ${L.lengthS} seconds together`);
  return issues;
}

/** What the list says of an edit without reading its document. */
export interface VideoEditSummary {
  shots: number;
  seconds: number;
  /** The first shot's creation, whose picture stands for the edit. Null where the first shot is a file, or there is none. */
  cover: string | null;
}

export function summarizeVideoEditDoc(doc: VideoEditDoc): VideoEditSummary {
  const first = doc.shots[0]?.source;
  return { shots: doc.shots.length, seconds: Math.round(videoEditSeconds(doc) * 10) / 10, cover: first?.kind === 'creation' ? first.id : null };
}

/** The UTF-8 length of a text, counted without an encoder so it runs anywhere. */
export function videoEditTextBytes(value: string): number {
  let bytes = 0;
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Every creation an edit names: the takes in use, the takes put by, and what is on top or heard. */
export function videoEditCreationIds(doc: VideoEditDoc): string[] {
  const ids = new Set<string>();
  const add = (from: VideoEditSource) => {
    if (from.kind === 'creation') ids.add(from.id);
  };
  for (const shot of doc.shots) {
    add(shot.source);
    for (const take of shot.takes) ids.add(take);
  }
  for (const layer of doc.layers) add(layer.source);
  for (const sound of doc.sounds) add(sound.source);
  return [...ids];
}
