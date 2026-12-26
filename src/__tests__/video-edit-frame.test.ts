import { describe, expect, it } from 'vitest';

import { VIDEO_EDIT_JOINS, VIDEO_EDIT_PLAIN_FRAME, VIDEO_EDIT_PLAIN_LOOK, validateVideoEditDoc, type VideoEditFrame } from '@/lib/video-edit-doc';
import { MOVE_ZOOM, VIDEO_EDIT_LOOKS, faceFont, joinEffect, layOutWords, lookIsPlain, lookNumbers, placeLayer, placeShot, wordsComing } from '@/lib/video-edit-frame';

import { editOf } from './video-edit-test-support';

const wide = { width: 1920, height: 1080 };
const tall = { width: 1080, height: 1920 };
const frame = (over: Partial<VideoEditFrame> = {}): VideoEditFrame => ({ ...VIDEO_EDIT_PLAIN_FRAME, ...over });
/** The edges of what is drawn, once it is turned. */
const edges = (placed: ReturnType<typeof placeShot>) => {
  const across = Math.abs(Math.sin(placed.turn)) > 0.5;
  const [w, h] = across ? [placed.height, placed.width] : [placed.width, placed.height];
  return { left: placed.x - w / 2, right: placed.x + w / 2, top: placed.y - h / 2, bottom: placed.y + h / 2 };
};

describe('where a shot stands', () => {
  it('fills the shape and cuts the rest, or shows all of it', () => {
    expect(placeShot(frame(), wide, wide, 0)).toMatchObject({ x: 960, y: 540, width: 1920, height: 1080 });
    const filled = placeShot(frame(), wide, tall, 0);
    expect(filled.height).toBe(1920);
    expect(filled.width).toBeGreaterThan(1080);
    const whole = placeShot(frame({ fit: 'fit' }), wide, tall, 0);
    expect([whole.width, whole.height]).toEqual([1080, 607.5]);
    expect(placeShot(frame({ fit: 'blur' }), wide, tall, 0).width).toBe(1080);
  });

  it('is held at either edge, and never past it', () => {
    expect(edges(placeShot(frame({ x: 1 }), wide, tall, 0)).right).toBeCloseTo(1080);
    expect(edges(placeShot(frame({ x: -1 }), wide, tall, 0)).left).toBeCloseTo(0);
    expect(edges(placeShot(frame({ zoom: 2, y: -1 }), wide, wide, 0)).top).toBeCloseTo(0);
    expect(edges(placeShot(frame({ fit: 'fit', y: 1 }), wide, tall, 0)).bottom).toBeCloseTo(1920);
  });

  it('is turned with its shape: a wide clip stood up fills a tall film', () => {
    const turned = placeShot(frame({ turn: 90 }), wide, tall, 0);
    expect([turned.width, turned.height]).toEqual([1920, 1080]);
    expect(edges(turned)).toEqual({ left: 0, right: 1080, top: 0, bottom: 1920 });
  });

  it('never shows an edge while the camera moves', () => {
    for (const move of ['none', 'in', 'out', 'left', 'right', 'up', 'down'] as const) {
      for (const turn of [0, 90] as const) {
        for (let part = 0; part <= 1; part += 0.1) {
          const at = edges(placeShot(frame({ move, turn }), wide, tall, part));
          expect(at.left, `${move} ${part}`).toBeLessThanOrEqual(0.001);
          expect(at.top).toBeLessThanOrEqual(0.001);
          expect(at.right).toBeGreaterThanOrEqual(1079.999);
          expect(at.bottom).toBeGreaterThanOrEqual(1919.999);
        }
      }
    }
    expect(placeShot(frame({ move: 'in' }), wide, wide, 1).width).toBeCloseTo(1920 * MOVE_ZOOM);
    // A camera that goes left ends on the picture's left edge.
    expect(edges(placeShot(frame({ move: 'left' }), wide, wide, 1)).left).toBeCloseTo(0);
    expect(edges(placeShot(frame({ move: 'right' }), wide, wide, 1)).right).toBeCloseTo(1920);
  });

  it('stands a thing on top by its middle and its share of the width', () => {
    expect(placeLayer({ x: 0.5, y: 0.25, width: 0.5, turn: 0 }, { width: 400, height: 200 }, wide)).toMatchObject({ x: 960, y: 270, width: 960, height: 480 });
  });
});

describe('a join', () => {
  it('starts on one shot and ends on the other, whatever its kind', () => {
    for (const kind of VIDEO_EDIT_JOINS) {
      if (kind === 'cut' || kind === 'black' || kind === 'white') continue;
      const first = joinEffect(kind, 'in', 0);
      expect(first.opacity === 0 || first.x === 1 || first.reveal === 0, kind).toBe(true);
      expect(joinEffect(kind, 'in', 1)).toEqual({ x: 0, scale: 1, opacity: 1, reveal: 1 });
      expect(joinEffect(kind, 'out', 0)).toMatchObject({ x: expect.closeTo(0), opacity: 1 });
    }
  });
});

describe('words', () => {
  const measure = (words: string) => words.length * 10;
  const text = { words: 'The king wakes at last', face: 'heavy' as const, size: 0.05, width: 0.1, align: 'center' as const };

  it('breaks where the box ends, at a space, and stays in the middle', () => {
    const block = layOutWords(text, { width: 1200, height: 400 }, measure);
    expect(block.lines.map((line) => line.words)).toEqual(['The king', 'wakes at', 'last']);
    expect(block.lines[0]).toMatchObject({ x: -40, width: 80 });
    expect(block.lines[1].y).toBeCloseTo(0);
    expect(layOutWords({ ...text, align: 'right' }, { width: 1200, height: 400 }, measure).lines[2].x).toBe(0);
  });

  it('keeps the lines a person made, and breaks a word too long for any line', () => {
    expect(layOutWords({ ...text, words: 'One\n\nTwo' }, { width: 1200, height: 400 }, measure).lines.map((line) => line.words)).toEqual(['One', '', 'Two']);
    const long = layOutWords({ ...text, words: 'Supercalifragilistic' }, { width: 1200, height: 400 }, measure);
    expect(long.lines.every((line) => line.width <= 120)).toBe(true);
    expect(long.lines.map((line) => line.words).join('')).toBe('Supercalifragilistic');
  });

  it('is the same picture at any size', () => {
    const small = layOutWords(text, { width: 600, height: 200 }, (words) => words.length * 5);
    const large = layOutWords(text, { width: 1200, height: 400 }, measure);
    expect(small.lines.map((line) => line.words)).toEqual(large.lines.map((line) => line.words));
    expect(large.height).toBeCloseTo(small.height * 2);
  });

  it('comes in and goes out, and is all there between', () => {
    for (const arrive of ['none', 'fade', 'rise', 'pop', 'type'] as const) {
      const there = wordsComing({ arrive }, 2, 2);
      expect(there).toMatchObject({ opacity: 1, down: 0, scale: 1 });
      expect(there.letters).toBeGreaterThan(40);
    }
    expect(wordsComing({ arrive: 'fade' }, 0, 2).opacity).toBe(0);
    expect(wordsComing({ arrive: 'rise' }, 1, 0).opacity).toBe(0);
    expect(wordsComing({ arrive: 'type' }, 0.1, 2).letters).toBe(3);
    expect(Math.max(...[0.1, 0.15, 0.2, 0.25, 0.3].map((since) => wordsComing({ arrive: 'pop' }, since, 2).scale))).toBeGreaterThan(1);
  });

  it('names the site’s own face as its page does', () => {
    expect(faceFont('heavy', 40, '"__geist_1"')).toBe('800 40px "__geist_1", "Helvetica Neue", Arial, sans-serif');
    expect(faceFont('display', 40)).toMatch(/^400 40px Impact/u);
  });
});

describe('a shot’s colour', () => {
  it('is nothing at all when nothing is asked', () => {
    expect(lookIsPlain(VIDEO_EDIT_PLAIN_LOOK)).toBe(true);
    expect(lookNumbers(VIDEO_EDIT_PLAIN_LOOK)).toEqual({ gain: 1, contrast: 1, colour: 1, red: 1, blue: 1 });
  });

  it('has looks that a document may hold, each once', () => {
    const doc = editOf(5);
    for (const { look } of VIDEO_EDIT_LOOKS) expect(validateVideoEditDoc({ ...doc, shots: [{ ...doc.shots[0], look }] })).toEqual([]);
    expect(new Set(VIDEO_EDIT_LOOKS.map(({ id }) => id)).size).toBe(VIDEO_EDIT_LOOKS.length);
  });
});
