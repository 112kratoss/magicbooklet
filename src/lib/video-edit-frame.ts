/**
 * The arithmetic of one picture of the film: where a shot, a thing on top and a line of words stand
 * on a stage of any size, and what a shot's colour comes to in numbers. Pure, so the player's small
 * canvas and the export's full one are the same picture at two sizes.
 */
import {
  VIDEO_EDIT_ASPECTS, type VideoEditAspect, type VideoEditComing, type VideoEditCrop, type VideoEditFace, type VideoEditFinish, type VideoEditFrame, type VideoEditJoinKind, type VideoEditLayer, type VideoEditLook, type VideoEditPace, type VideoEditShake, type VideoEditText,
} from './video-edit-doc';

export interface Size {
  width: number;
  height: number;
}

/** A picture on the stage: its middle, its size before it is turned, its turn in radians, and whether it is mirrored. */
export interface Placed extends Size {
  x: number;
  y: number;
  turn: number;
  flip: boolean;
}

/** How far a movement has come, 0 to 1, when this part of its time is gone. */
export function paced(pace: VideoEditPace, part: number): number {
  switch (pace) {
    case 'even': return part;
    case 'launch': return part ** 3;
    case 'land': return 1 - (1 - part) ** 3;
    case 'soft': return part * part * (3 - 2 * part);
  }
}

/** How much closer a slow camera move stands, which is the room it moves in. */
export const MOVE_ZOOM = 1.14;

/** Where a shot is drawn, `part` of the way through itself. `cover` draws it over the whole stage whatever its own fit is. */
export function placeShot(frame: VideoEditFrame, natural: Size, stage: Size, part: number, cover = frame.fit === 'fill'): Placed {
  const across = frame.turn === 90 || frame.turn === 270;
  const seen: Size = across ? { width: natural.height, height: natural.width } : natural;
  const scales = [stage.width / Math.max(1, seen.width), stage.height / Math.max(1, seen.height)];
  const scale = cover ? Math.max(...scales) : Math.min(...scales);
  const { moveFrom = 0, moveTo = 1 } = frame;
  const through = paced(frame.pace ?? 'even', moveFrom + (moveTo - moveFrom) * Math.min(1, Math.max(0, part)));
  const closer = frame.move === 'none' ? 1 : frame.move === 'in' ? 1 + (MOVE_ZOOM - 1) * through : frame.move === 'out' ? MOVE_ZOOM - (MOVE_ZOOM - 1) * through : MOVE_ZOOM;
  const size: Size = { width: natural.width * scale * frame.zoom * closer, height: natural.height * scale * frame.zoom * closer };
  const drawn: Size = across ? { width: size.height, height: size.width } : size;
  // -1 to 1 goes from one edge of the picture to the other, whether it is larger than the stage or smaller.
  const slide = (from: number, room: number) => (-from * room) / 2;
  // A camera that moves left sees what is further left: the picture itself goes right.
  const travel = (1 - 2 * through) * (1 - 1 / closer);
  const panX = frame.move === 'left' ? -travel : frame.move === 'right' ? travel : 0;
  const panY = frame.move === 'up' ? -travel : frame.move === 'down' ? travel : 0;
  return {
    ...size,
    x: stage.width / 2 + slide(frame.x, drawn.width - stage.width) + (panX * drawn.width) / 2,
    y: stage.height / 2 + slide(frame.y, drawn.height - stage.height) + (panY * drawn.height) / 2,
    turn: (frame.turn * Math.PI) / 180,
    flip: frame.flip,
  };
}

/** Where a thing on top is drawn: its width is a part of the stage's, its height its own shape's. */
export function placeLayer(layer: Pick<VideoEditLayer, 'x' | 'y' | 'width' | 'turn'>, natural: Size, stage: Size): Placed {
  const width = layer.width * stage.width;
  return {
    x: layer.x * stage.width,
    y: layer.y * stage.height,
    width,
    height: (width * natural.height) / Math.max(1, natural.width),
    turn: (layer.turn * Math.PI) / 180,
    flip: false,
  };
}

/** Where a thing on top stands to cover a film of this shape (its width over its height): what is left of it in the middle, and as large as it must be. */
export function fillFrame(natural: Size, crop: VideoEditCrop | undefined, shape: number): Pick<VideoEditLayer, 'x' | 'y' | 'width' | 'turn'> {
  const seen = cropped(crop, natural);
  const scales = [shape / seen.width, 1 / seen.height];
  // Kept to a thousandth of the film, and a small film is not quite of its own shape: a clip that is drawn larger or smaller anyway is given
  // what either may leave out. One of the film's own shape is drawn picture for picture, and stays so.
  const own = !crop && Math.abs(scales[0] / scales[1] - 1) < 0.001;
  const width = Math.ceil(((natural.width * Math.max(...scales) * (own ? 1 : 1.002)) / shape) * 1000 - 1e-6) / 1000;
  const scale = (width * shape) / natural.width;
  return {
    x: 0.5 + ((natural.width / 2 - seen.x - seen.width / 2) * scale) / shape,
    y: 0.5 + (natural.height / 2 - seen.y - seen.height / 2) * scale,
    width,
    turn: 0,
  };
}

/** What is left of a picture whose sides are cut: the part of it that is read, and how that part lies in the whole. */
export function cropped(crop: VideoEditCrop | undefined, natural: Size): Size & { x: number; y: number } {
  if (!crop) return { x: 0, y: 0, ...natural };
  return { x: crop.left * natural.width, y: crop.top * natural.height, width: Math.max(1, (1 - crop.left - crop.right) * natural.width), height: Math.max(1, (1 - crop.top - crop.bottom) * natural.height) };
}

/** Where what is left of a cut picture stands: the rest of it stays where it was, so its middle may not be the middle of the whole. */
export function placeSeen(whole: Placed, natural: Size, crop: VideoEditCrop | undefined): Placed {
  if (!crop) return whole;
  const seen = cropped(crop, natural);
  const [across, down] = [whole.width / natural.width, whole.height / natural.height];
  const [x, y] = [(seen.x + seen.width / 2) * across - whole.width / 2, (seen.y + seen.height / 2) * down - whole.height / 2];
  const [along, over] = [Math.cos(whole.turn), Math.sin(whole.turn)];
  return { ...whole, x: whole.x + x * along - y * over, y: whole.y + x * over + y * along, width: seen.width * across, height: seen.height * down };
}

const easeInOut = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** What a join does to one of its two shots: moved by a part of the stage, closer, fainter, or cut to a part of the width. */
export interface JoinEffect {
  x: number;
  scale: number;
  opacity: number;
  /** The part of the stage's width it is drawn in, from the left. */
  reveal: number;
  /** How far it is smeared sideways, as a camera thrown round smears what it sees: a part of the width, less than 0 to the left. */
  smear: number;
}
const STILL: JoinEffect = { x: 0, scale: 1, opacity: 1, reveal: 1, smear: 0 };

/** `come` is how far the join has gone, 0 to 1; `side` is the shot going out or the one coming in. */
export function joinEffect(kind: VideoEditJoinKind, side: 'out' | 'in', come: number): JoinEffect {
  if (come >= 1) return side === 'in' ? STILL : { ...STILL, opacity: 0 };
  const eased = easeInOut(Math.max(0, come));
  switch (kind) {
    case 'fade':
      return side === 'in' ? { ...STILL, opacity: come } : STILL;
    case 'slide':
      return side === 'in' ? { ...STILL, x: 1 - eased } : STILL;
    case 'push':
      return { ...STILL, x: side === 'in' ? 1 - eased : -eased };
    case 'whip': {
      // To the side on which there is more to see, so no edge of the picture comes into it.
      const smear = Math.sin(Math.PI * come) * Math.min(0.34, come < 0.5 ? 1 - eased : eased) * (come < 0.5 ? -1 : 1);
      return { ...STILL, x: side === 'in' ? 1 - eased : -eased, smear };
    }
    case 'wipe':
      return side === 'in' ? { ...STILL, reveal: eased } : STILL;
    case 'zoom':
      return side === 'in' ? { ...STILL, opacity: eased, scale: 1.3 - 0.3 * eased } : { ...STILL, scale: 1 + 0.5 * eased };
    default:
      return STILL;
  }
}

/** What a cut that strikes does to the picture after it: thrown about, white, or for a moment in black and white alone. */
export interface StrikeEffect {
  scale: number;
  /** Parts of the stage's own height, so it is thrown as far in every shape. */
  x: number;
  y: number;
  white: number;
  ink: 'turned' | 'stark' | null;
}

export function strikeEffect(kind: VideoEditJoinKind, since: number, seconds: number): StrikeEffect {
  const left = Math.max(0, 1 - since / Math.max(0.001, seconds));
  const none: StrikeEffect = { scale: 1, x: 0, y: 0, white: 0, ink: null };
  if (kind === 'flash') return { ...none, white: left ** 1.6 };
  if (kind === 'impact') return { ...none, ink: left > 0.5 ? 'turned' : left > 0 ? 'stark' : null };
  return kind === 'shake' ? { ...none, ...shaken(left * left, since) } : none;
}

/** A camera shaken with a force: closer by the room it needs, and never where it was a picture ago. Its places are parts of the stage's height. */
const shaken = (force: number, since: number): Pick<StrikeEffect, 'scale' | 'x' | 'y'> => ({
  scale: 1 + 0.075 * force, x: 0.02 * force * Math.sin(since * 2 * Math.PI * 17), y: 0.016 * force * Math.cos(since * 2 * Math.PI * 13 + 1),
});

/** How long a shake that comes once takes to settle. */
const SHAKE_S = 0.5;

/** How a shot's own shake moves it, so many seconds after it began. Null where it stands still. */
export function shakeAt(shake: VideoEditShake | undefined, since: number): Pick<StrikeEffect, 'scale' | 'x' | 'y'> | null {
  if (shake === 'through') return shaken(0.34, since);
  const left = shake === 'once' ? Math.max(0, 1 - Math.max(0, since) / SHAKE_S) : 0;
  return left > 0 ? shaken(left * left, since) : null;
}

/** The whole film's look in the numbers it is drawn with, for a stage of any size. */
export function finishNumbers(finish: VideoEditFinish, stage: Size): { grain: number; cell: number; edges: number; black: number; white: number; bar: number } {
  return {
    grain: (finish.grain / 100) * 0.62,
    // Grain is as large in a small picture of the film as in the film itself.
    cell: Math.max(0.35, Math.min(stage.width, stage.height) / 620),
    edges: (finish.edges / 100) * 0.85,
    black: Math.round((finish.faded / 100) * 52),
    white: Math.round(255 - (finish.faded / 100) * 26),
    bar: finish.bars ? Math.round((stage.height - Math.max(stage.width / 2.39, stage.height * 0.74)) / 2) : 0,
  };
}

/** Looks for a whole film in one press. */
export const VIDEO_EDIT_FINISHES: ReadonlyArray<{ id: string; finish: VideoEditFinish }> = [
  { id: 'none', finish: { grain: 0, edges: 0, faded: 0, bars: false } },
  { id: 'film', finish: { grain: 30, edges: 22, faded: 18, bars: false } },
  { id: 'cinema', finish: { grain: 14, edges: 30, faded: 6, bars: true } },
  { id: 'old', finish: { grain: 62, edges: 52, faded: 55, bars: false } },
];

/* ------------------------------------------------ words ------------------------------------------------ */

/** Words without the stars that light some of them. */
export const withoutStars = (words: string): string => words.replaceAll('*', '');

/** A line in the pieces it is drawn in: what stands between two stars is lit, and may go on into the next line. */
export function runsOf(line: string, lit: boolean): { runs: Array<{ words: string; lit: boolean }>; lit: boolean } {
  let now = lit;
  const runs = line.split('*').flatMap((words, index) => {
    if (index > 0) now = !now;
    return words ? [{ words, lit: now }] : [];
  });
  return { runs, lit: now };
}

/** Words whose numbers have gone `part` of the way from nothing to what they are, written as they are written. */
export function countedWords(words: string, part: number): string {
  if (part >= 1) return words;
  const gone = 1 - (1 - Math.max(0, part)) ** 3;
  return words.replace(/\d[\d,]*(?:\.\d+)?/gu, (written) => {
    const [whole, after] = written.split('.');
    const now = Number(written.replaceAll(',', '')) * gone;
    const [digits, rest] = now.toFixed(after?.length ?? 0).split('.');
    // Its commas stay where they stood, counted from the right: 1,00,000 is not 100,000.
    const commas = [...whole].reverse().flatMap((letter, index, all) => (letter === ',' ? [all.slice(0, index).filter((other) => other !== ',').length] : []));
    const spaced = [...digits].reverse().flatMap((digit, index) => (commas.includes(index) ? [',', digit] : [digit])).reverse().join('');
    return rest === undefined ? spaced : `${spaced}.${rest}`;
  });
}

/** Faces every Mac and Windows computer has, but for the site's own, which its page loads. */
export const VIDEO_EDIT_FACE_FONTS: Record<VideoEditFace, { weight: number; family: string; tight: number }> = {
  plain: { weight: 500, family: 'Geist Sans, "Helvetica Neue", Arial, sans-serif', tight: 1.18 },
  heavy: { weight: 800, family: 'Geist Sans, "Helvetica Neue", Arial, sans-serif', tight: 1.12 },
  display: { weight: 400, family: 'Impact, "Haettenschweiler", "Arial Narrow Bold", sans-serif', tight: 1.08 },
  serif: { weight: 600, family: 'Georgia, "Times New Roman", serif', tight: 1.2 },
  hand: { weight: 700, family: '"Bradley Hand", "Segoe Print", "Comic Sans MS", cursive', tight: 1.22 },
  mono: { weight: 600, family: '"Courier New", ui-monospace, monospace', tight: 1.2 },
};

/** The site's own family as its page names it, put where the list says "Geist Sans". */
export function faceFont(face: VideoEditFace, pixels: number, siteFamily?: string): string {
  const { weight, family } = VIDEO_EDIT_FACE_FONTS[face];
  const named = siteFamily ? family.replace('Geist Sans', siteFamily) : family.replace('Geist Sans', '"Geist Sans"');
  return `${weight} ${Math.round(pixels * 100) / 100}px ${named}`;
}

export interface WordLine {
  words: string;
  width: number;
  /** Its left edge and its middle, from the block's own middle. */
  x: number;
  y: number;
}

export interface WordBlock extends Size {
  lines: WordLine[];
  pixels: number;
  lineHeight: number;
}

/**
 * Breaks words into lines no wider than their box. A word wider than the box by itself is broken
 * where it must be, so nothing ever leaves the picture unread.
 */
export function layOutWords(text: Pick<VideoEditText, 'words' | 'face' | 'size' | 'width' | 'align'>, stage: Size, measure: (words: string) => number): WordBlock {
  const pixels = text.size * Math.min(stage.width, stage.height);
  const most = Math.max(pixels, text.width * stage.width);
  const lineHeight = pixels * VIDEO_EDIT_FACE_FONTS[text.face].tight;
  const lines: string[] = [];
  for (const paragraph of text.words.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/u).filter(Boolean)) {
      const longer = line ? `${line} ${word}` : word;
      if (measure(longer) <= most) {
        line = longer;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const letter of word) {
        if (line && measure(line + letter) > most) {
          lines.push(line);
          line = '';
        }
        line += letter;
      }
    }
    lines.push(line);
  }
  const widths = lines.map(measure);
  const width = Math.max(1, ...widths);
  const height = lines.length * lineHeight;
  return {
    width,
    height,
    pixels,
    lineHeight,
    lines: lines.map((words, index) => ({
      words,
      width: widths[index],
      x: text.align === 'left' ? -width / 2 : text.align === 'right' ? width / 2 - widths[index] : -widths[index] / 2,
      y: -height / 2 + (index + 0.5) * lineHeight,
    })),
  };
}

/** How words stand while they come and go. */
export interface WordsComing {
  opacity: number;
  down: number;
  scale: number;
  /** How many letters, or how many words, are out. */
  letters: number;
  words: number;
  /** How far a number has run up to what it is. */
  count: number;
}

const COUNT_S = 1.4;
const LONGEST_WORD_GAP_S = 0.26;

/** `many` is how many words there are, and `seconds` how long they stay: the last of them has some time to be read. */
export function wordsComing(text: Pick<VideoEditText, 'arrive'>, since: number, left: number, many = 1): WordsComing {
  const all: WordsComing = { opacity: 1, down: 0, scale: 1, letters: Number.POSITIVE_INFINITY, words: Number.POSITIVE_INFINITY, count: 1 };
  if (text.arrive === 'none') return all;
  if (text.arrive === 'type') return { ...all, letters: Math.floor(since / 0.045) + 1 };
  if (text.arrive === 'word') return { ...all, words: Math.floor(since / Math.min(LONGEST_WORD_GAP_S, ((since + left) * 0.7) / Math.max(1, many)) + 1e-6) + 1 };
  if (text.arrive === 'count') return { ...all, opacity: Math.min(1, since / 0.15), count: Math.min(1, since / Math.min(COUNT_S, (since + left) * 0.7)) };
  const come = Math.min(1, Math.max(0, since / 0.32));
  const go = Math.min(1, Math.max(0, left / 0.24));
  const eased = 1 - (1 - come) ** 3;
  const opacity = eased * go;
  if (text.arrive === 'rise') return { ...all, opacity, down: 0.55 * (1 - eased) };
  // Past its size and back, which is what makes it pop.
  if (text.arrive === 'pop') return { ...all, opacity: Math.min(1, come * 2) * go, scale: come >= 1 ? 1 : 0.6 + 0.4 * (1 + 2.2 * (come - 1) ** 3 + 1.2 * (come - 1) ** 2) };
  return { ...all, opacity };
}

/* ------------------------------------------------ colour ------------------------------------------------ */

/** How far a colour has come, so many seconds after the shot's start, or before its end where it goes. */
export function comingAt(coming: VideoEditComing | undefined, seconds: number): number {
  if (!coming) return 1;
  const { over, from = 0 } = coming;
  return from + (1 - from) * Math.min(1, Math.max(0, seconds / over));
}

/** How much of its colour a shot has, so many seconds into it and before its end: 0 as it was filmed, 1 all of it. */
export const lookAt = ({ comes, goes }: VideoEditLook, since: number, left: number): number => comingAt(comes, since) * comingAt(goes, left);

export const lookIsPlain = (look: VideoEditLook): boolean => (
  look.light === 0 && look.contrast === 0 && look.colour === 0 && look.warmth === 0 && !look.shadows && !look.middle && !look.highlights && !look.swap
);

type Three = [number, number, number];
const rgbOf = (hex: string): Three => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as Three;

/** A colour as its place on the wheel (0 to 1), how strong it is and how light. */
export function hueOf(hex: string): Three {
  const [red, green, blue] = rgbOf(hex);
  const most = Math.max(red, green, blue);
  const across = most - Math.min(red, green, blue);
  if (across === 0) return [0, 0, most];
  const hue = most === red ? ((green - blue) / across + 6) % 6 : most === green ? (blue - red) / across + 2 : (red - green) / across + 4;
  return [hue / 6, across / most, most];
}

/** A shot's colour as multipliers: light, contrast about the middle, colour from its own grey, and red against blue. */
export function lookNumbers(look: VideoEditLook): {
  gain: number; contrast: number; colour: number; red: number; blue: number;
  /** The dark, the middle and the light parts, each -1 to 1. */
  parts: Three;
  /** One colour made another: from which, to which, and how near one has to be. Reach 0 is none. */
  from: Three; to: Three; reach: number;
  /** The oval the colour is left off, by its middle and half its size. Kept 0 is none, 1 leaves it as it was, 2 colours it alone. */
  area: [number, number, number, number]; kept: 0 | 1 | 2;
} {
  const { area } = look;
  return {
    area: area ? [area.x, area.y, area.width / 2, area.height / 2] : [0.5, 0.5, 1, 1],
    kept: area ? (area.only ? 2 : 1) : 0,
    parts: [look.shadows ?? 0, look.middle ?? 0, look.highlights ?? 0].map((value) => value / 100) as Three,
    from: look.swap ? hueOf(look.swap.from) : [0, 0, 0],
    to: look.swap ? hueOf(look.swap.to) : [0, 0, 0],
    reach: look.swap ? look.swap.reach / 360 : 0,
    gain: 2 ** ((look.light / 100) * 1.2),
    contrast: look.contrast >= 0 ? 1 + (look.contrast / 100) * 0.9 : 1 + (look.contrast / 100) * 0.7,
    colour: look.colour >= 0 ? 1 + look.colour / 100 : 1 + look.colour / 100,
    red: 1 + (look.warmth / 100) * 0.22,
    blue: 1 - (look.warmth / 100) * 0.22,
  };
}

/** Looks a person can put on in one press. */
export const VIDEO_EDIT_LOOKS: ReadonlyArray<{ id: string; look: VideoEditLook }> = [
  { id: 'none', look: { light: 0, contrast: 0, colour: 0, warmth: 0 } },
  { id: 'vivid', look: { light: 4, contrast: 18, colour: 32, warmth: 4 } },
  { id: 'cinema', look: { light: -6, contrast: 24, colour: -14, warmth: 12 } },
  { id: 'warm', look: { light: 5, contrast: 6, colour: 8, warmth: 38 } },
  { id: 'cold', look: { light: 0, contrast: 10, colour: -8, warmth: -38 } },
  { id: 'faded', look: { light: 10, contrast: -34, colour: -22, warmth: 8 } },
  { id: 'mono', look: { light: 0, contrast: 16, colour: -100, warmth: 0 } },
];

/** The film's shape that is nearest to a clip's own. */
export function nearestAspect({ width, height }: Size): VideoEditAspect {
  const ratio = Math.log(Math.max(1, width) / Math.max(1, height));
  return (Object.keys(VIDEO_EDIT_ASPECTS) as VideoEditAspect[]).reduce((best, aspect) => (
    Math.abs(Math.log(VIDEO_EDIT_ASPECTS[aspect]) - ratio) < Math.abs(Math.log(VIDEO_EDIT_ASPECTS[best]) - ratio) ? aspect : best
  ));
}
