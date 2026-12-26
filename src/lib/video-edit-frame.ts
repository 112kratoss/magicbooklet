/**
 * The arithmetic of one picture of the film: where a shot, a thing on top and a line of words stand
 * on a stage of any size, and what a shot's colour comes to in numbers. Pure, so the player's small
 * canvas and the export's full one are the same picture at two sizes.
 */
import { VIDEO_EDIT_ASPECTS, type VideoEditAspect, type VideoEditFace, type VideoEditFrame, type VideoEditJoinKind, type VideoEditLayer, type VideoEditLook, type VideoEditText } from './video-edit-doc';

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

/** How much closer a slow camera move stands, which is the room it moves in. */
export const MOVE_ZOOM = 1.14;

/** Where a shot is drawn, `part` of the way through itself. `cover` draws it over the whole stage whatever its own fit is. */
export function placeShot(frame: VideoEditFrame, natural: Size, stage: Size, part: number, cover = frame.fit === 'fill'): Placed {
  const across = frame.turn === 90 || frame.turn === 270;
  const seen: Size = across ? { width: natural.height, height: natural.width } : natural;
  const scales = [stage.width / Math.max(1, seen.width), stage.height / Math.max(1, seen.height)];
  const scale = cover ? Math.max(...scales) : Math.min(...scales);
  const through = Math.min(1, Math.max(0, part));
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

const easeInOut = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** What a join does to one of its two shots: moved by a part of the stage, closer, fainter, or cut to a part of the width. */
export interface JoinEffect {
  x: number;
  scale: number;
  opacity: number;
  /** The part of the stage's width it is drawn in, from the left. */
  reveal: number;
}
const STILL: JoinEffect = { x: 0, scale: 1, opacity: 1, reveal: 1 };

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
    case 'wipe':
      return side === 'in' ? { ...STILL, reveal: eased } : STILL;
    case 'zoom':
      return side === 'in' ? { ...STILL, opacity: eased, scale: 1.3 - 0.3 * eased } : { ...STILL, scale: 1 + 0.5 * eased };
    default:
      return STILL;
  }
}

/* ------------------------------------------------ words ------------------------------------------------ */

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

/** How words stand while they come and go: how faint, how far down, how large, and how many letters are out. */
export function wordsComing(text: Pick<VideoEditText, 'arrive'>, since: number, left: number): { opacity: number; down: number; scale: number; letters: number } {
  const all = { opacity: 1, down: 0, scale: 1, letters: Number.POSITIVE_INFINITY };
  if (text.arrive === 'none') return all;
  if (text.arrive === 'type') return { ...all, letters: Math.floor(since / 0.045) + 1 };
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

export const lookIsPlain = (look: VideoEditLook): boolean => look.light === 0 && look.contrast === 0 && look.colour === 0 && look.warmth === 0;

/** A shot's colour as multipliers: light, contrast about the middle, colour from its own grey, and red against blue. */
export function lookNumbers(look: VideoEditLook): { gain: number; contrast: number; colour: number; red: number; blue: number } {
  return {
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
