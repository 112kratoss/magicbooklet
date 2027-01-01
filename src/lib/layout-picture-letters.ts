/**
 * Writing in a picture with letters of our own, five dots by seven. A server has no fonts to rely
 * on, and what is written is only entity and shot ids and seconds, whose characters are these.
 * Anything else is drawn as an empty box, so a gap is seen to be one.
 */
export interface Canvas {
  width: number;
  height: number;
  /** Three bytes a pixel, top row first. */
  rgb: Uint8Array;
}

export type Tone = readonly [number, number, number];

// Seven rows a letter, five bits a row, the leftmost dot the highest bit.
const LETTERS: Record<string, readonly number[]> = {
  a: [0, 0, 14, 1, 15, 17, 15], b: [16, 16, 30, 17, 17, 17, 30], c: [0, 0, 14, 17, 16, 17, 14], d: [1, 1, 15, 17, 17, 17, 15],
  e: [0, 0, 14, 17, 31, 16, 14], f: [6, 9, 8, 28, 8, 8, 8], g: [0, 15, 17, 17, 15, 1, 14], h: [16, 16, 30, 17, 17, 17, 17],
  i: [4, 0, 12, 4, 4, 4, 14], j: [2, 0, 6, 2, 2, 18, 12], k: [16, 16, 18, 20, 24, 20, 18], l: [12, 4, 4, 4, 4, 4, 14],
  m: [0, 0, 26, 21, 21, 21, 21], n: [0, 0, 30, 17, 17, 17, 17], o: [0, 0, 14, 17, 17, 17, 14], p: [0, 0, 30, 17, 30, 16, 16],
  q: [0, 0, 15, 17, 15, 1, 1], r: [0, 0, 22, 25, 16, 16, 16], s: [0, 0, 15, 16, 14, 1, 30], t: [8, 8, 28, 8, 8, 9, 6],
  u: [0, 0, 17, 17, 17, 19, 13], v: [0, 0, 17, 17, 17, 10, 4], w: [0, 0, 17, 17, 21, 21, 10], x: [0, 0, 17, 10, 4, 10, 17],
  y: [0, 0, 17, 17, 15, 1, 14], z: [0, 0, 31, 2, 4, 8, 31],
  '0': [14, 17, 19, 21, 25, 17, 14], '1': [4, 12, 4, 4, 4, 4, 14], '2': [14, 17, 1, 6, 8, 16, 31], '3': [30, 1, 1, 14, 1, 1, 30],
  '4': [2, 6, 10, 18, 31, 2, 2], '5': [31, 16, 30, 1, 1, 17, 14], '6': [6, 8, 16, 30, 17, 17, 14], '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14], '9': [14, 17, 17, 15, 1, 2, 12],
  '-': [0, 0, 0, 14, 0, 0, 0], _: [0, 0, 0, 0, 0, 0, 31], '.': [0, 0, 0, 0, 0, 12, 12], ' ': [0, 0, 0, 0, 0, 0, 0],
};
const NO_LETTER = [31, 17, 17, 17, 17, 17, 31];

export const LETTER_WIDTH = 6;
export const LETTER_HEIGHT = 7;

/** How wide a piece of writing is, in pixels, at a size of `scale` pixels a dot. */
export const writingWidth = (text: string, scale: number): number => Math.max(0, [...text].length * LETTER_WIDTH - 1) * scale;

export function fillBox({ width, height, rgb }: Canvas, left: number, top: number, wide: number, high: number, [r, g, b]: Tone, opacity = 1): void {
  for (let y = Math.max(0, Math.floor(top)); y < Math.min(height, Math.floor(top) + high); y++) {
    for (let x = Math.max(0, Math.floor(left)); x < Math.min(width, Math.floor(left) + wide); x++) {
      const at = (y * width + x) * 3;
      rgb[at] = rgb[at]! + (r - rgb[at]!) * opacity;
      rgb[at + 1] = rgb[at + 1]! + (g - rgb[at + 1]!) * opacity;
      rgb[at + 2] = rgb[at + 2]! + (b - rgb[at + 2]!) * opacity;
    }
  }
}

/** Writes from a top left corner. What falls outside the canvas is not drawn. */
export function write(canvas: Canvas, text: string, left: number, top: number, tone: Tone, scale = 1): void {
  let x = Math.floor(left);
  for (const character of text) {
    const rows = LETTERS[character] ?? NO_LETTER;
    rows.forEach((row, down) => {
      for (let across = 0; across < 5; across++) {
        if (row & (16 >> across)) fillBox(canvas, x + across * scale, top + down * scale, scale, scale, tone);
      }
    });
    x += LETTER_WIDTH * scale;
  }
}

/** A straight line between two points, `thick` pixels wide. It may start or end far off the canvas. */
export function drawLine(canvas: Canvas, from: readonly [number, number], to: readonly [number, number], tone: Tone, thick = 1, opacity = 1): void {
  // Cut to the canvas first (Liang and Barsky), so a line to a far place costs what is seen of it.
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  let [enter, leave] = [0, 1];
  for (const [step, room] of [[-dx, from[0] + thick], [dx, canvas.width + thick - from[0]], [-dy, from[1] + thick], [dy, canvas.height + thick - from[1]]] as const) {
    if (step === 0) {
      if (room < 0) return;
      continue;
    }
    if (step < 0) enter = Math.max(enter, room / step);
    else leave = Math.min(leave, room / step);
  }
  if (enter > leave) return;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * (leave - enter)));
  for (let step = 0; step <= steps; step++) {
    const share = enter + ((leave - enter) * step) / steps;
    fillBox(canvas, Math.round(from[0] + dx * share - thick / 2), Math.round(from[1] + dy * share - thick / 2), thick, thick, tone, opacity);
  }
}
