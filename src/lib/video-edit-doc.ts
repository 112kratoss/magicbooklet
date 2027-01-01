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

export const VIDEO_EDIT_ASPECTS = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5, '4:3': 4 / 3, '21:9': 21 / 9 } as const;
export type VideoEditAspect = keyof typeof VIDEO_EDIT_ASPECTS;

export const VIDEO_EDIT_LIMITS = {
  nameLength: 60,
  /** A film of ten minutes, cut often: with every one of these in it, it is about 300 KB. */
  shots: 250,
  layers: 100,
  texts: 300,
  sounds: 300,
  takes: 20,
  /**
   * How wide a thing on top may be, in widths of the film, and how far its middle may stand from the film's, in widths and heights of it.
   * Most of a clip may be cut away and the rest cover the film: the whole of it is then that much larger, and its middle that far off.
   */
  layerWidthMin: 0.02,
  layerWidthMax: 200,
  layerOff: 100,
  /** Places along one thing that moves. */
  points: 60,
  /** Volumes along one sound: a clip in which a hundred lines were made louder holds this many. */
  levels: 400,
  /** Beats in one piece of music. */
  beats: 2000,
  /**
   * The film, in seconds: the ten minutes a posted video may be (post-video-limits.ts), less one, since a
   * file's sound may run a moment past its pictures. One of up to four minutes is exported at its best;
   * a longer one is packed tighter, to stay under the 250 MB an upload may be (video-edit-export-plan.ts).
   */
  lengthS: 599,
  /** The shortest anything on the timeline may be: one picture of a film at thirty a second. */
  shortestS: 0.03,
  /** A still picture's longest stay: a logo may stand over the whole film. */
  pictureS: 599,
  /** The longest source: a creation, or a file from the creator's computer. */
  sourceS: 7200,
  /** The longest file that is turned round or changed in pitch: the page holds a copy of all of it. */
  copiedS: 900,
  speedMin: 0.1,
  speedMax: 4,
  /** Four times as loud as it was made, for what a model made too quiet. */
  volumeMax: 4,
  zoomMax: 4,
  joinMinS: 0.04,
  joinMaxS: 2,
  fadeMaxS: 10,
  pitchMax: 12,
  wordsLength: 300,
  fileNameLength: 120,
  fileBytes: 2_000_000_000,
  /** The document as it is stored. An edit of fifty shots with words on each is about 40 KB. */
  docBytes: 400_000,
  /** The whole request: the document and the little that travels with it. */
  requestBytes: 460_000,
  editsPerAccount: 50,
  /** Earlier versions of one edit that are kept. */
  versions: 20,
} as const;

/** Sounds the editor makes itself, so nobody has to look for a whoosh (video-edit-stock.ts). */
export const VIDEO_EDIT_STOCK = ['whoosh', 'swish', 'hit', 'boom', 'drop', 'riser', 'pop', 'click', 'tick', 'ding', 'shutter', 'glitch', 'sword', 'heart', 'wind', 'rain'] as const;
export type VideoEditStock = (typeof VIDEO_EDIT_STOCK)[number];

/**
 * What something is played from. `back` plays it from its end to its start: everything that speaks of a
 * moment in it then speaks of the turned copy (video-edit-sources.ts makes it).
 */
export type VideoEditSource =
  /** One of the creator's creations. */
  | { kind: 'creation'; id: string; back?: true }
  /** A file that is only in their browser. */
  | { kind: 'file'; id: string; name: string; type: string; bytes: number; back?: true }
  /** A plain colour to put words on, which its id says: `card-1a1a1a`. */
  | { kind: 'card'; id: string; back?: undefined }
  /** One of the editor's own sounds: `stock-whoosh`. */
  | { kind: 'stock'; id: string; back?: true };

/** What everything read out of a source is kept by: turned round it is another film. */
export const sourceKey = ({ id, back }: Pick<VideoEditSource, 'id' | 'back'>): string => (back ? `${id}/back` : id);

/** The same as it was filmed, whichever way round it is played. */
export function forwards(source: VideoEditSource): VideoEditSource {
  const filmed = { ...source };
  delete filmed.back;
  return filmed;
}

export const cardSource = (ink: string): VideoEditSource => ({ kind: 'card', id: `card-${ink.replace('#', '').toLowerCase()}` });
export const cardInk = ({ id }: Pick<VideoEditSource, 'id'>): string => `#${id.slice(5)}`;
export const stockSource = (name: VideoEditStock): VideoEditSource => ({ kind: 'stock', id: `stock-${name}` });

export type VideoEditMedia = 'clip' | 'picture';

export const VIDEO_EDIT_FITS = ['fill', 'fit', 'blur'] as const;
export type VideoEditFit = (typeof VIDEO_EDIT_FITS)[number];
export const VIDEO_EDIT_MOVES = ['none', 'in', 'out', 'left', 'right', 'up', 'down'] as const;
export type VideoEditMove = (typeof VIDEO_EDIT_MOVES)[number];
/** How a camera gets from one place to the next: gently at both ends, evenly, slow at first, or slow at the end. */
export const VIDEO_EDIT_PACES = ['soft', 'even', 'launch', 'land'] as const;
export type VideoEditPace = (typeof VIDEO_EDIT_PACES)[number];
/** A camera that shakes: once, as a blow lands on the shot's first picture, or for as long as the shot lasts. */
export const VIDEO_EDIT_SHAKES = ['once', 'through'] as const;
export type VideoEditShake = (typeof VIDEO_EDIT_SHAKES)[number];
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
  /** The part of its move it goes through, where a moving shot was cut in two or held still. */
  moveFrom?: number;
  moveTo?: number;
  /** Without one a slow move is even, and one from place to place is soft. */
  pace?: VideoEditPace;
  shake?: VideoEditShake;
}

/** One colour made another, wherever it is in the picture: the blue of a floor, and not the skin on it. */
export interface VideoEditSwap {
  from: string;
  to: string;
  /** How far from `from` a colour may be and still be taken, in degrees of the colour wheel. */
  reach: number;
}

/**
 * An oval in the clip's own picture, by its middle and its size as parts of that picture, soft at its
 * edge. A shot's colour is left off what is in it, or with `only` is on that alone.
 */
export interface VideoEditArea {
  x: number;
  y: number;
  width: number;
  height: number;
  only?: true;
}

/** A shot's colour coming in from its start, or going again before its end: a held picture whose colour drains away and comes back. */
export interface VideoEditComing {
  /** Seconds it takes. */
  over: number;
  /** How much of it there is at the very start, or the very end, 0 to 1, in a shot that was cut in two on the way. */
  from?: number;
}

/** A shot's colour, each -100 to 100 and 0 as it was filmed. */
export interface VideoEditLook {
  light: number;
  contrast: number;
  colour: number;
  warmth: number;
  /** The dark, the middle and the light parts by themselves. */
  shadows?: number;
  middle?: number;
  highlights?: number;
  swap?: VideoEditSwap;
  area?: VideoEditArea;
  comes?: VideoEditComing;
  goes?: VideoEditComing;
}

/** The whole film's look, over every shot: each 0 to 100. */
export interface VideoEditFinish {
  grain: number;
  /** Darker towards the corners. */
  edges: number;
  /** Blacks that are grey, as an old print's are. */
  faded: number;
  /** Black above and below, as a cinema film has on a television. */
  bars: boolean;
}

/** What is drawn over a shot's own picture: lines to its middle, lines across, or what hangs and falls in the air (video-edit-air.ts). */
export const VIDEO_EDIT_AIRS = ['rush', 'streaks', 'dust', 'embers', 'rain', 'snow'] as const;
export type VideoEditAirKind = (typeof VIDEO_EDIT_AIRS)[number];
export interface VideoEditAir {
  kind: VideoEditAirKind;
  /** 0 to 100. */
  much: number;
  /** The colour of lines. White without one. */
  ink?: string;
}

/** How a shot comes in from the one before it. `cut` has no length. */
export const VIDEO_EDIT_JOINS = ['cut', 'fade', 'black', 'white', 'slide', 'push', 'wipe', 'zoom', 'whip', 'flash', 'shake', 'impact'] as const;
export type VideoEditJoinKind = (typeof VIDEO_EDIT_JOINS)[number];
export interface VideoEditJoin {
  kind: VideoEditJoinKind;
  seconds: number;
}

/** How a shot's speed changes on its way, about the speed it has: `dip` is slow in the middle, `rush` fast there. */
export const VIDEO_EDIT_RAMPS = ['launch', 'land', 'dip', 'rush'] as const;
export type VideoEditRamp = (typeof VIDEO_EDIT_RAMPS)[number];
/** Pictures a second a shot is drawn at when that is fewer than were filmed: anime is drawn on every second or third one. */
export const VIDEO_EDIT_DRAWN = [12, 8] as const;
export type VideoEditDrawn = (typeof VIDEO_EDIT_DRAWN)[number];
export const VIDEO_EDIT_SOUND_EFFECTS = ['echo', 'hall', 'stadium', 'phone', 'muffled'] as const;
export type VideoEditSoundEffect = (typeof VIDEO_EDIT_SOUND_EFFECTS)[number];

/** How loud something is at one moment of its source, on top of its own volume. Between two of them it goes evenly. */
export interface VideoEditLevel {
  at: number;
  volume: number;
}

/** Where a shot is held in the shape at one moment of its source. */
export interface VideoEditFramePlace {
  at: number;
  zoom: number;
  x: number;
  y: number;
}

/** What a sound may be made to sound like, a clip's own or one by itself. */
interface Voiced {
  /** Half tones higher, or lower where it is less than 0, at the same pace. */
  pitch?: number;
  effect?: VideoEditSoundEffect;
  levels?: VideoEditLevel[];
}

export interface VideoEditShot extends Voiced {
  id: string;
  media: VideoEditMedia;
  source: VideoEditSource;
  /** Of a picture that is one moment of a clip, held still: which moment. */
  of?: number;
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
  /** Seconds its sound begins before its picture and goes on after it. Less than 0: it begins later, or stops sooner. */
  lead?: number;
  tail?: number;
  ramp?: VideoEditRamp;
  /** The part of its ramp it goes through, where a ramped shot was cut in two. */
  rampFrom?: number;
  rampTo?: number;
  drawn?: VideoEditDrawn;
  frame: VideoEditFrame;
  /** Where it is held on the way, in place of `frame`'s zoom and place. */
  places?: VideoEditFramePlace[];
  look: VideoEditLook;
  air?: VideoEditAir;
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

/** What is left of a picture once its sides are cut: each side's part of it, 0 to 0.95. */
export interface VideoEditCrop {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Where a thing on top stands at one moment, in seconds after it appears. */
export interface VideoEditLayerPlace {
  at: number;
  x: number;
  y: number;
  width: number;
  turn: number;
  opacity: number;
}

/** How a thing on top meets the film under it: only its light is seen (`screen`: fire, sparks), or only its dark. */
export const VIDEO_EDIT_BLENDS = ['screen', 'multiply'] as const;
export type VideoEditBlend = (typeof VIDEO_EDIT_BLENDS)[number];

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
  /** Seconds it takes to come, and to go where `fadeOut` does not say otherwise. */
  fade: number;
  fadeOut?: number;
  crop?: VideoEditCrop;
  blend?: VideoEditBlend;
  places?: VideoEditLayerPlace[];
}

export const VIDEO_EDIT_FACES = ['plain', 'heavy', 'display', 'serif', 'hand', 'mono'] as const;
export type VideoEditFace = (typeof VIDEO_EDIT_FACES)[number];
export const VIDEO_EDIT_BACKS = ['none', 'shadow', 'edge', 'box'] as const;
export type VideoEditBack = (typeof VIDEO_EDIT_BACKS)[number];
export const VIDEO_EDIT_ALIGNS = ['left', 'center', 'right'] as const;
export type VideoEditAlign = (typeof VIDEO_EDIT_ALIGNS)[number];
/** `word` brings the words one after another, `count` runs a number up to what it is. */
export const VIDEO_EDIT_ARRIVALS = ['none', 'fade', 'rise', 'pop', 'type', 'word', 'count'] as const;
export type VideoEditArrival = (typeof VIDEO_EDIT_ARRIVALS)[number];

/** Where words stand at one moment, in seconds after they appear. */
export interface VideoEditTextPlace {
  at: number;
  x: number;
  y: number;
  size: number;
}

export interface VideoEditText extends OnAShot {
  seconds: number;
  /** With an `accent`, what stands between two stars is in that colour. */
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
  accent?: string;
  /** What somebody says in the film: it can be left out of an export or saved as a file, and music makes way for it. */
  caption?: true;
  places?: VideoEditTextPlace[];
}

export const VIDEO_EDIT_SOUND_ROLES = ['music', 'voice', 'effect'] as const;
export type VideoEditSoundRole = (typeof VIDEO_EDIT_SOUND_ROLES)[number];

/** A sound of its own: at its own time in the film, or on a shot and moving with it. */
export interface VideoEditSound extends Voiced {
  id: string;
  role: VideoEditSoundRole;
  source: VideoEditSource;
  name: string;
  /** Who speaks it, where its words were written here: one of EDIT_VOICES (video-edit-made-sounds.ts). */
  speaker?: string;
  long: number;
  /** The shot it belongs to. Music has none. */
  shotId?: string;
  /** Seconds from the start of that shot, or of the film. Less than 0 leads into the shot from the one before. */
  at: number;
  in: number;
  out: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  /** Music that goes quiet while a voice is speaking. */
  duck: boolean;
  speed?: number;
  /** Where its beats are, in seconds of its source. */
  beats?: number[];
}

/** Pictures a second: what the film is cut by, and what it is exported at unless somebody says otherwise. */
export const VIDEO_EDIT_RATES = [24, 30, 60] as const;
export type VideoEditRate = (typeof VIDEO_EDIT_RATES)[number];

export interface VideoEditDoc {
  v: typeof VIDEO_EDIT_VERSION;
  name: string;
  aspect: VideoEditAspect;
  shots: VideoEditShot[];
  layers: VideoEditLayer[];
  texts: VideoEditText[];
  sounds: VideoEditSound[];
  finish?: VideoEditFinish;
  rate?: VideoEditRate;
}

export const VIDEO_EDIT_PLAIN_FRAME: VideoEditFrame = { fit: 'fill', zoom: 1, x: 0, y: 0, turn: 0, flip: false, move: 'none' };
export const VIDEO_EDIT_PLAIN_LOOK: VideoEditLook = { light: 0, contrast: 0, colour: 0, warmth: 0 };
export const VIDEO_EDIT_CUT: VideoEditJoin = { kind: 'cut', seconds: 0 };
export const VIDEO_EDIT_PLAIN_FINISH: VideoEditFinish = { grain: 0, edges: 0, faded: 0, bars: false };
export const VIDEO_EDIT_NO_CROP: VideoEditCrop = { left: 0, top: 0, right: 0, bottom: 0 };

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

/** Half of a character that is written with two: the database takes none (layout-doc-limits.ts). */
const HALF = /\p{Surrogate}/u;

/** Plain words of a length: no control characters but a line break where one is allowed, and no half of a character. */
export function isVideoEditText(value: unknown, most: number, lines = false): value is string {
  if (typeof value !== 'string' || value.length < 1 || value.length > most) return false;
  if (value.trim() === '' || HALF.test(value)) return false;
  return lines ? !/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/u.test(value) : !/[\u0000-\u001f\u007f\u2028\u2029]/u.test(value);
}

/**
 * Words made fit for an edit, wherever they come from: a tab or another control character (a PDF is full of
 * them) is a space, and what is too long is cut between two characters and never through one. One that got
 * past here would have every later save refused.
 */
export function plainVideoEditText(value: string, most: number, lines = false): string {
  const broken = value.replace(/\r\n?|[\u2028\u2029]/gu, '\n');
  const plain = (lines ? broken.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/gu, ' ') : broken.replace(/[\u0000-\u001f\u007f]/gu, ' ')).replace(/\p{Surrogate}/gu, '');
  if (plain.length <= most) return plain;
  const code = plain.charCodeAt(most - 1);
  return plain.slice(0, code >= 0xd800 && code <= 0xdbff ? most - 1 : most);
}
/** The same for a name: one line, with nothing around it. Empty where nothing is left. */
export const plainVideoEditName = (value: string, most: number): string => plainVideoEditText(value.trim(), most).trim();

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

/** What may be left out. A plain setting is, so an edit is as small as what was done to it. */
const maybe = (rule: Rule): Rule => (value, path, say) => {
  if (value !== undefined) rule(value, path, say);
};

const L = VIDEO_EDIT_LIMITS;
const back = maybe(oneOf([true]));
const CARD = /^card-[0-9a-f]{6}$/u;
const SOURCES: Record<VideoEditSource['kind'], Rule> = {
  creation: shape({ kind: oneOf(['creation']), id: creationId, back }),
  file: shape({ kind: oneOf(['file']), id: creationId, name: text(L.fileNameLength), type: mime, bytes: whole(1, L.fileBytes), back }),
  card: shape({ kind: oneOf(['card']), id: (value, path, say) => (typeof value === 'string' && CARD.test(value) ? undefined : say(path, 'must name a colour')) }),
  stock: shape({ kind: oneOf(['stock']), id: oneOf(VIDEO_EDIT_STOCK.map((name) => `stock-${name}`)), back }),
};
const sourceOf = (...kinds: VideoEditSource['kind'][]): Rule => (value, path, say) => {
  if (!isObject(value)) say(path, 'must be an object');
  else {
    const kind = kinds.find((known) => known === value.kind);
    if (kind) SOURCES[kind](value, path, say);
    else say(`${path}.kind`, `must be one of ${kinds.join(', ')}`);
  }
};

const span = { in: number(0, L.sourceS), out: number(0, L.sourceS), long: number(0, L.sourceS) };
const onAShot = { id: itemId, shotId: itemId, at: number(0, L.lengthS) };
const moment = number(0, L.sourceS);
const voiced = {
  pitch: maybe(whole(-L.pitchMax, L.pitchMax)),
  effect: maybe(oneOf(VIDEO_EDIT_SOUND_EFFECTS)),
  levels: maybe(list(shape({ at: moment, volume: number(0, L.volumeMax) }), L.levels)),
};
const slider = number(-100, 100);
const amount = number(0, 100);

const COMING = shape({ over: number(0.01, 10), from: maybe(number(0, 1)) });

const DOC = shape({
  v: oneOf([VIDEO_EDIT_VERSION]),
  name: text(L.nameLength),
  aspect: oneOf(Object.keys(VIDEO_EDIT_ASPECTS)),
  shots: list(shape({
    id: itemId,
    media: oneOf(['clip', 'picture']),
    source: sourceOf('creation', 'file', 'card'),
    of: maybe(moment),
    ...span,
    ...voiced,
    speed: number(L.speedMin, L.speedMax),
    volume: number(0, L.volumeMax),
    muted: flag,
    fadeIn: number(0, L.fadeMaxS),
    fadeOut: number(0, L.fadeMaxS),
    lead: maybe(number(-L.lengthS, L.pictureS)),
    tail: maybe(number(-L.lengthS, L.pictureS)),
    ramp: maybe(oneOf(VIDEO_EDIT_RAMPS)),
    rampFrom: maybe(number(0, 1)),
    rampTo: maybe(number(0, 1)),
    drawn: maybe(oneOf(VIDEO_EDIT_DRAWN)),
    places: maybe(list(shape({ at: moment, zoom: number(1, L.zoomMax), x: number(-1, 1), y: number(-1, 1) }), L.points)),
    frame: shape({ fit: oneOf(VIDEO_EDIT_FITS), zoom: number(1, L.zoomMax), x: number(-1, 1), y: number(-1, 1), turn: oneOf(VIDEO_EDIT_TURNS), flip: flag, move: oneOf(VIDEO_EDIT_MOVES), moveFrom: maybe(number(0, 1)), moveTo: maybe(number(0, 1)), pace: maybe(oneOf(VIDEO_EDIT_PACES)), shake: maybe(oneOf(VIDEO_EDIT_SHAKES)) }),
    look: shape({
      light: slider, contrast: slider, colour: slider, warmth: slider, shadows: maybe(slider), middle: maybe(slider), highlights: maybe(slider),
      swap: maybe(shape({ from: colour, to: colour, reach: number(5, 90) })),
      area: maybe(shape({ x: number(0, 1), y: number(0, 1), width: number(0.05, 2), height: number(0.05, 2), only: maybe(oneOf([true])) })),
      comes: maybe(COMING),
      goes: maybe(COMING),
    }),
    air: maybe(shape({ kind: oneOf(VIDEO_EDIT_AIRS), much: amount, ink: maybe(colour) })),
    join: shape({ kind: oneOf(VIDEO_EDIT_JOINS), seconds: number(0, L.joinMaxS) }),
    takes: list(creationId, L.takes),
  }), L.shots),
  layers: list(shape({
    ...onAShot,
    media: oneOf(['clip', 'picture']),
    source: sourceOf('creation', 'file'),
    ...span,
    volume: number(0, L.volumeMax),
    muted: flag,
    x: number(0.5 - L.layerOff, 0.5 + L.layerOff),
    y: number(0.5 - L.layerOff, 0.5 + L.layerOff),
    width: number(L.layerWidthMin, L.layerWidthMax),
    turn: number(-180, 180),
    opacity: number(0, 1),
    round: number(0, 1),
    fade: number(0, L.fadeMaxS),
    fadeOut: maybe(number(0, L.fadeMaxS)),
    crop: maybe(shape({ left: number(0, 0.95), top: number(0, 0.95), right: number(0, 0.95), bottom: number(0, 0.95) })),
    blend: maybe(oneOf(VIDEO_EDIT_BLENDS)),
    places: maybe(list(shape({ at: moment, x: number(0.5 - L.layerOff, 0.5 + L.layerOff), y: number(0.5 - L.layerOff, 0.5 + L.layerOff), width: number(L.layerWidthMin, L.layerWidthMax), turn: number(-180, 180), opacity: number(0, 1) }), L.points)),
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
    accent: maybe(colour),
    caption: maybe(oneOf([true])),
    places: maybe(list(shape({ at: moment, x: number(-0.5, 1.5), y: number(-0.5, 1.5), size: number(0.01, 0.5) }), L.points)),
  }), L.texts),
  sounds: list(shape({
    id: itemId,
    role: oneOf(VIDEO_EDIT_SOUND_ROLES),
    source: sourceOf('creation', 'file', 'stock'),
    name: text(L.fileNameLength),
    speaker: maybe(text(L.fileNameLength)),
    ...span,
    ...voiced,
    shotId: maybe(itemId),
    // As long before its shot as the shot is into the film.
    at: number(-L.lengthS, L.lengthS),
    volume: number(0, L.volumeMax),
    fadeIn: number(0, L.fadeMaxS),
    fadeOut: number(0, L.fadeMaxS),
    duck: flag,
    speed: maybe(number(L.speedMin, L.speedMax)),
    beats: maybe(list(moment, L.beats)),
  }), L.sounds),
  finish: maybe(shape({ grain: amount, edges: amount, faded: amount, bars: flag })),
  rate: maybe(oneOf(VIDEO_EDIT_RATES)),
});

/** A thousandth of a second, for sums of times that were each rounded. */
export const EDIT_TIME_GRAIN = 0.0015;

/** How long each way of coming in takes until somebody says otherwise: a strike is over before it is noticed. */
export const VIDEO_EDIT_JOIN_LONG: Record<VideoEditJoinKind, number> = {
  cut: 0, fade: 0.5, black: 0.6, white: 0.5, slide: 0.45, push: 0.45, wipe: 0.5, zoom: 0.5, whip: 0.3, flash: 0.25, shake: 0.45, impact: 0.12,
};

/** How long a shot is in the film, before its join. */
export const shotSeconds = (shot: Pick<VideoEditShot, 'in' | 'out' | 'speed'>): number => (shot.out - shot.in) / shot.speed;

/** How long a sound of its own is in the film. */
export const soundSeconds = (sound: Pick<VideoEditSound, 'in' | 'out' | 'speed'>): number => (sound.out - sound.in) / (sound.speed ?? 1);

/** The joins that go through a plain colour, half in one shot and half in the next. */
export const joinDips = (kind: VideoEditJoinKind): boolean => kind === 'black' || kind === 'white';
/** The joins that are a hard cut with something done to the first moments of the shot after it. */
export const joinStrikes = (kind: VideoEditJoinKind): boolean => kind === 'flash' || kind === 'shake' || kind === 'impact';
/** The joins that lay one shot over the other. The rest take no time from the film. */
export const joinOverlaps = (kind: VideoEditJoinKind): boolean => kind !== 'cut' && !joinDips(kind) && !joinStrikes(kind);

/** The seconds a shot shares with the one before it: never more than half of either. */
export function joinSeconds(shot: VideoEditShot, before: VideoEditShot | undefined): number {
  if (!before || shot.join.kind === 'cut') return 0;
  // A strike is all in the shot after the cut.
  if (joinStrikes(shot.join.kind)) return editTime(Math.max(0, Math.min(shot.join.seconds, shotSeconds(shot))));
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
  // What goes along something is read from its first moment to its last.
  const inOrder = (items: readonly { at: number }[] | undefined, path: string) => {
    if (items && (items.length === 0 || items.some((item, index) => index > 0 && item.at <= items[index - 1].at))) say(path, 'must be in order, each at its own moment');
  };
  doc.shots.forEach((shot, index) => {
    const path = `shots[${index}]`;
    once(shot.id, path);
    part(shot, path);
    if (shot.source.kind === 'creation' ? !shot.takes.includes(shot.source.id) : shot.takes.length > 0) say(`${path}.takes`, 'must hold the take in use');
    if (new Set(shot.takes).size !== shot.takes.length) say(`${path}.takes`, 'must hold each take once');
    if (shot.join.kind !== 'cut' && shot.join.seconds < L.joinMinS) say(`${path}.join.seconds`, `must be at least ${L.joinMinS}`);
    if (shot.of !== undefined && (shot.media === 'clip' || shot.source.kind === 'card')) say(`${path}.of`, 'is only for a picture held from a clip');
    if (shot.media === 'clip' && shot.source.kind === 'card') say(`${path}.media`, 'must be a picture for a plain colour');
    if ((shot.rampFrom ?? 0) >= (shot.rampTo ?? 1)) say(`${path}.rampTo`, 'must be after rampFrom');
    if ((shot.frame.moveFrom ?? 0) > (shot.frame.moveTo ?? 1)) say(`${path}.frame.moveTo`, 'must not be before moveFrom');
    inOrder(shot.levels, `${path}.levels`);
    inOrder(shot.places, `${path}.places`);
  });
  const shots = new Set(doc.shots.map((shot) => shot.id));
  doc.layers.forEach((layer, index) => {
    const path = `layers[${index}]`;
    once(layer.id, path);
    part(layer, path);
    if (!shots.has(layer.shotId)) say(`${path}.shotId`, 'must name a shot of this edit');
    if (layer.crop && (layer.crop.left + layer.crop.right > 0.95 + 1e-6 || layer.crop.top + layer.crop.bottom > 0.95 + 1e-6)) say(`${path}.crop`, 'must leave some of the picture');
    inOrder(layer.places, `${path}.places`);
  });
  doc.texts.forEach((item, index) => {
    const path = `texts[${index}]`;
    once(item.id, path);
    if (!shots.has(item.shotId)) say(`${path}.shotId`, 'must name a shot of this edit');
    inOrder(item.places, `${path}.places`);
  });
  doc.sounds.forEach((sound, index) => {
    const path = `sounds[${index}]`;
    once(sound.id, path);
    part(sound, path);
    if (sound.shotId !== undefined && !shots.has(sound.shotId)) say(`${path}.shotId`, 'must name a shot of this edit');
    if (sound.shotId === undefined && sound.at < 0) say(`${path}.at`, 'must be in the film');
    inOrder(sound.levels, `${path}.levels`);
    if (sound.beats?.some((beat, at, beats) => at > 0 && beat <= beats[at - 1])) say(`${path}.beats`, 'must be in order');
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

/** The creations seen in the film, in the order they come: what a post of it says it was made of. */
export function videoEditSeenSources(doc: VideoEditDoc): Array<Extract<VideoEditSource, { kind: 'creation' }>> {
  const seen = new Set<string>();
  return [...doc.shots, ...doc.layers].flatMap(({ source }) => {
    if (source.kind !== 'creation' || seen.has(source.id)) return [];
    seen.add(source.id);
    return [source];
  });
}
