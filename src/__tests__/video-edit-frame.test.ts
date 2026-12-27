import { describe, expect, it } from 'vitest';

import { VIDEO_EDIT_JOINS, VIDEO_EDIT_PLAIN_FRAME, VIDEO_EDIT_PLAIN_LOOK, validateVideoEditDoc, type VideoEditFrame } from '@/lib/video-edit-doc';
import {
  MOVE_ZOOM, VIDEO_EDIT_FINISHES, VIDEO_EDIT_LOOKS, countedWords, cropped, faceFont, finishNumbers, hueOf, joinEffect, layOutWords, lookIsPlain, lookNumbers, paced, placeLayer, placeSeen, placeShot, runsOf, shakeAt, strikeEffect, wordsComing,
} from '@/lib/video-edit-frame';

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

  it('moves evenly unless it is told to start or to end slowly, and always goes the whole way', () => {
    const wideAt = (pace: VideoEditFrame['pace'], part: number) => (placeShot(frame({ move: 'in', pace }), wide, wide, part).width / 1920 - 1) / (MOVE_ZOOM - 1);
    expect([0, 0.25, 0.5, 1].map((part) => wideAt(undefined, part))).toEqual([0, 0.25, 0.5, 1].map((part) => expect.closeTo(part, 6)));
    for (const pace of ['soft', 'even', 'launch', 'land'] as const) {
      expect([paced(pace, 0), paced(pace, 1)]).toEqual([0, 1]);
      const steps = Array.from({ length: 21 }, (_, index) => paced(pace, index / 20));
      expect(steps.every((step, index) => index === 0 || step > steps[index - 1])).toBe(true);
    }
    expect(wideAt('launch', 0.5)).toBeCloseTo(0.125);
    expect(wideAt('land', 0.5)).toBeCloseTo(0.875);
    // A shot cut in two goes on where the first half left off, whatever its pace.
    const whole = placeShot(frame({ move: 'in', pace: 'launch' }), wide, wide, 0.6);
    const second = placeShot(frame({ move: 'in', pace: 'launch', moveFrom: 0.4 }), wide, wide, 1 / 3);
    expect(second.width).toBeCloseTo(whole.width, 6);
  });

  it('stands a thing on top by its middle and its share of the width', () => {
    expect(placeLayer({ x: 0.5, y: 0.25, width: 0.5, turn: 0 }, { width: 400, height: 200 }, wide)).toMatchObject({ x: 960, y: 270, width: 960, height: 480 });
  });
});

describe('a join', () => {
  it('starts on one shot and ends on the other, whatever its kind', () => {
    for (const kind of VIDEO_EDIT_JOINS) {
      // These three are done to the picture itself, and the last four to the one after the cut.
      if (['cut', 'black', 'white', 'flash', 'shake', 'impact'].includes(kind)) continue;
      const first = joinEffect(kind, 'in', 0);
      expect(first.opacity === 0 || first.x === 1 || first.reveal === 0, kind).toBe(true);
      expect(joinEffect(kind, 'in', 1)).toEqual({ x: 0, scale: 1, opacity: 1, reveal: 1, smear: 0 });
      expect(joinEffect(kind, 'out', 0)).toMatchObject({ x: expect.closeTo(0), opacity: 1 });
    }
  });

  it('smears a camera that is thrown round, most where it goes fastest, and never past a picture’s edge', () => {
    for (const come of [0, 0.1, 0.3, 0.49, 0.5, 0.7, 0.95, 1]) {
      const [out, into] = [joinEffect('whip', 'out', come), joinEffect('whip', 'in', come)];
      if (come < 1) expect(into.x - out.x).toBeCloseTo(1);
      // The two stand side by side over the whole width: a smear to the left shows what is right of it, and no nothing.
      const [left, right] = [Math.min(out.x, out.x + out.smear), Math.max(into.x + 1, into.x + 1 + into.smear)];
      expect(Math.max(out.x, out.x + out.smear), String(come)).toBeLessThanOrEqual(0.0001);
      expect(right).toBeGreaterThanOrEqual(0.9999);
      expect(left).toBeGreaterThan(-1.4);
    }
    expect(Math.abs(joinEffect('whip', 'in', 0.5).smear)).toBeGreaterThan(0.3);
    expect(joinEffect('whip', 'in', 0).smear).toBeCloseTo(0);
  });

  it('strikes once and leaves the picture as it was', () => {
    for (const kind of ['flash', 'shake', 'impact'] as const) {
      expect(strikeEffect(kind, 0.4, 0.4), kind).toMatchObject({ scale: 1, white: 0, ink: null, x: expect.closeTo(0), y: expect.closeTo(0) });
    }
    expect(strikeEffect('flash', 0, 0.25).white).toBe(1);
    expect(strikeEffect('impact', 0, 0.12).ink).toBe('turned');
    expect(strikeEffect('impact', 0.08, 0.12).ink).toBe('stark');
    // However it is thrown, it is close enough that no edge comes in: at the widest film too.
    for (let since = 0; since < 0.45; since += 1 / 120) {
      const { scale, x, y } = strikeEffect('shake', since, 0.45);
      expect(Math.abs(x) / (21 / 9)).toBeLessThanOrEqual((scale - 1) / 2 + 1e-9);
      expect(Math.abs(y)).toBeLessThanOrEqual((scale - 1) / 2 + 1e-9);
    }
    expect(strikeEffect('fade', 0, 1)).toEqual({ scale: 1, x: 0, y: 0, white: 0, ink: null });
  });
});

describe('a shot whose camera shakes', () => {
  it('shakes once and settles, or goes on, and never shows what is beside the picture', () => {
    expect(shakeAt(undefined, 0.1)).toBeNull();
    expect(shakeAt('once', 0.51)).toBeNull();
    const [soon, late, on] = [shakeAt('once', 0.04)!, shakeAt('once', 0.42)!, shakeAt('through', 40)!];
    expect(soon.scale).toBeGreaterThan(late.scale);
    expect(on.scale).toBeGreaterThan(1.01);
    // In the narrowest shape and the widest, the picture reaches past every edge it is moved from.
    for (const { width, height } of [wide, tall]) {
      for (let picture = 0; picture < 60; picture++) {
        for (const shake of [shakeAt('once', picture / 60), shakeAt('through', picture / 24)]) {
          if (!shake) continue;
          expect(Math.abs(shake.x) * height).toBeLessThanOrEqual(((shake.scale - 1) * width) / 2 + 1e-9);
          expect(Math.abs(shake.y) * height).toBeLessThanOrEqual(((shake.scale - 1) * height) / 2 + 1e-9);
        }
      }
    }
  });
});

describe('the look of the whole film', () => {
  it('is as strong in a small picture of it as in the film itself', () => {
    const film = VIDEO_EDIT_FINISHES.find(({ id }) => id === 'film')!.finish;
    const [small, large] = [finishNumbers(film, { width: 960, height: 540 }), finishNumbers(film, { width: 1920, height: 1080 })];
    expect(small).toMatchObject({ grain: large.grain, edges: large.edges, black: large.black, white: large.white });
    expect(large.cell / small.cell).toBeCloseTo(2);
    expect(finishNumbers(VIDEO_EDIT_FINISHES[0].finish, wide)).toMatchObject({ grain: 0, edges: 0, black: 0, white: 255, bar: 0 });
  });

  it('puts bars where a cinema film has them, and never over more than a little of a tall one', () => {
    const bars = { grain: 0, edges: 0, faded: 0, bars: true };
    expect(1080 - 2 * finishNumbers(bars, wide).bar).toBeCloseTo(1920 / 2.39, -1);
    expect(finishNumbers(bars, tall).bar).toBe(Math.round((1920 * 0.26) / 2));
  });
});

describe('a picture with its sides cut', () => {
  it('is what is left of it, where it lies in the whole', () => {
    expect(cropped(undefined, wide)).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
    expect(cropped({ left: 0.25, top: 0, right: 0.25, bottom: 0.5 }, wide)).toEqual({ x: 480, y: 0, width: 960, height: 540 });
    // What is left stays where it was, at the size it was, and turns round the middle of the whole.
    const whole = { x: 500, y: 300, width: 400, height: 225, turn: 0, flip: false };
    expect(placeSeen(whole, wide, undefined)).toBe(whole);
    expect(placeSeen(whole, wide, { left: 0.5, top: 0, right: 0, bottom: 0 })).toEqual({ ...whole, x: 600, width: 200 });
    const turned = placeSeen({ ...whole, turn: Math.PI / 2 }, wide, { left: 0.5, top: 0, right: 0, bottom: 0 });
    expect([turned.x, turned.y, turned.width, turned.height].map(Math.round)).toEqual([500, 400, 200, 225]);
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

  it('comes a word at a time, with the last of them there long enough to read', () => {
    const at = (since: number, left: number, many: number) => wordsComing({ arrive: 'word' }, since, left, many).words;
    expect([at(0, 2, 4), at(0.27, 1.73, 4), at(0.53, 1.47, 4)]).toEqual([1, 2, 3]);
    // Ten words in one second are all out seven tenths of the way.
    expect(at(0.7, 0.3, 10)).toBeGreaterThanOrEqual(10);
  });

  it('runs a number up to what it is, written as it is written', () => {
    expect(wordsComing({ arrive: 'count' }, 0, 3).count).toBe(0);
    expect(wordsComing({ arrive: 'count' }, 1.4, 1.6).count).toBe(1);
    expect(countedWords('1,00,000 views', 1)).toBe('1,00,000 views');
    expect(countedWords('1,00,000 views', 0)).toBe('0 views');
    expect(countedWords('12,345 of 9.5%', 0.5)).toBe('10,802 of 8.3%');
    expect(countedWords('no number', 0.5)).toBe('no number');
  });

  it('lights what stands between two stars, on into the next line', () => {
    expect(runsOf('The *king', false)).toEqual({ runs: [{ words: 'The ', lit: false }, { words: 'king', lit: true }], lit: true });
    expect(runsOf('wakes* now', true)).toEqual({ runs: [{ words: 'wakes', lit: true }, { words: ' now', lit: false }], lit: false });
  });

  it('names the site’s own face as its page does', () => {
    expect(faceFont('heavy', 40, '"__geist_1"')).toBe('800 40px "__geist_1", "Helvetica Neue", Arial, sans-serif');
    expect(faceFont('display', 40)).toMatch(/^400 40px Impact/u);
  });
});

describe('a shot’s colour', () => {
  it('is nothing at all when nothing is asked', () => {
    expect(lookIsPlain(VIDEO_EDIT_PLAIN_LOOK)).toBe(true);
    expect(lookNumbers(VIDEO_EDIT_PLAIN_LOOK)).toEqual({ gain: 1, contrast: 1, colour: 1, red: 1, blue: 1, parts: [0, 0, 0], from: [0, 0, 0], to: [0, 0, 0], reach: 0, area: [0.5, 0.5, 1, 1], kept: 0 });
  });

  it('changes one part of the light, or one colour, by itself', () => {
    expect(lookIsPlain({ ...VIDEO_EDIT_PLAIN_LOOK, shadows: 20 })).toBe(false);
    expect(lookNumbers({ ...VIDEO_EDIT_PLAIN_LOOK, shadows: 20, highlights: -50 }).parts).toEqual([0.2, 0, -0.5]);
    expect(hueOf('#ff0000')).toEqual([0, 1, 1]);
    expect(hueOf('#0000ff')[0]).toBeCloseTo(2 / 3);
    expect(hueOf('#808080')[1]).toBe(0);
    const area = { x: 0.25, y: 0.5, width: 0.3, height: 0.8 };
    expect(lookNumbers({ ...VIDEO_EDIT_PLAIN_LOOK, area })).toMatchObject({ area: [0.25, 0.5, 0.15, 0.4], kept: 1 });
    expect(lookNumbers({ ...VIDEO_EDIT_PLAIN_LOOK, area: { ...area, only: true } })).toMatchObject({ kept: 2 });
    // With no colour to leave off, there is nothing to draw.
    expect(lookIsPlain({ ...VIDEO_EDIT_PLAIN_LOOK, area })).toBe(true);
    expect(lookNumbers({ ...VIDEO_EDIT_PLAIN_LOOK, swap: { from: '#0000ff', to: '#ff0000', reach: 36 } })).toMatchObject({ reach: 0.1, to: [0, 1, 1] });
  });

  it('has looks that a document may hold, each once', () => {
    const doc = editOf(5);
    for (const { look } of VIDEO_EDIT_LOOKS) expect(validateVideoEditDoc({ ...doc, shots: [{ ...doc.shots[0], look }] })).toEqual([]);
    expect(new Set(VIDEO_EDIT_LOOKS.map(({ id }) => id)).size).toBe(VIDEO_EDIT_LOOKS.length);
  });
});
