import { describe, expect, it, vi } from 'vitest';

import type { VideoEditDoc } from '@/lib/video-edit-doc';
import { addLayer, addText, setFinish, setJoin, setLayer, setShot, setText } from '@/lib/video-edit-ops';
import type { EditLookMaker } from '@/lib/video-edit-look';
import { createEditPainter, type EditPicture } from '@/lib/video-edit-paint';
import { planVideoEdit } from '@/lib/video-edit-time';

import { editOf, made, picture } from './video-edit-test-support';

/** A canvas that only remembers what was drawn on it, and how faintly. */
function remembering() {
  const drawn: Array<{ what: string; alpha: number }> = [];
  /** Words with the colour they were drawn in, pictures with the part of them that was read, and what was laid over it all. */
  const inks: Array<[string, string]> = [];
  const parts: number[][] = [];
  const laid: string[] = [];
  const kept: Array<{ alpha: number; how: string }> = [];
  /** Shapes, by their colour and how they were laid over what was there. */
  const marks: Array<[string, string]> = [];
  const context = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    save: () => void kept.push({ alpha: context.globalAlpha, how: context.globalCompositeOperation }),
    restore: () => {
      const { alpha, how } = kept.pop() ?? { alpha: 1, how: 'source-over' };
      Object.assign(context, { globalAlpha: alpha, globalCompositeOperation: how });
    },
    measureText: (words: string) => ({ width: words.length * 10 }),
    fillText: (words: string) => {
      drawn.push({ what: words, alpha: context.globalAlpha });
      inks.push([words, context.fillStyle]);
    },
    drawImage: (image: { name: string }, ...at: number[]) => {
      drawn.push({ what: image.name, alpha: context.globalAlpha });
      if (at.length === 8) parts.push(at.slice(0, 4));
      if (context.globalCompositeOperation !== 'source-over') laid.push(context.globalCompositeOperation);
    },
    fillRect: () => void laid.push(context.globalCompositeOperation),
    fill: () => void marks.push([context.fillStyle, context.globalCompositeOperation]),
    translate() {}, rotate() {}, scale() {}, beginPath() {}, rect() {}, roundRect() {}, clip() {}, strokeText() {}, moveTo() {}, lineTo() {}, closePath() {}, arc() {},
  };
  return { context: context as unknown as CanvasRenderingContext2D, drawn, inks, parts, laid, marks };
}

const image = (name: string): EditPicture => ({ image: { name } as unknown as EditPicture['image'], width: 1280, height: 720 });
const looks = { apply: vi.fn(() => null), dispose() {} } as unknown as EditLookMaker;

function paint(doc: VideoEditDoc, time: number, held: string | null = null) {
  const { context, ...seen } = remembering();
  const { missing } = createEditPainter(looks).paint(context, planVideoEdit(doc), time, { width: 1280, height: 720 }, { shot: () => image('shot'), layer: () => image('layer'), held });
  return { ...seen, missing };
}

describe('a shot’s colour', () => {
  it('is asked for by as much of it as is there, and not at all where there is none', () => {
    const doc = editOf(5);
    const slow = made(setShot(doc, doc.shots[0].id, { look: { colour: -100, comes: { over: 2 }, goes: { over: 1 } } }));
    const asked = [0, 0.5, 3, 4.75].map((time) => {
      vi.mocked(looks.apply).mockClear();
      paint(slow, time);
      return vi.mocked(looks.apply).mock.calls.map(([, , , much]) => much);
    });
    expect(asked).toEqual([[], [0.25], [1], [0.25]]);
  });
});

describe('what is being worked on, drawn while the film stands still', () => {
  let doc = made(addText(editOf(5), 1, 'The king wakes'));
  const text = doc.texts[0].id;
  doc = made(setText(doc, text, { arrive: 'rise' }));
  doc = made(addLayer(doc, 1, picture(9)));
  const layer = doc.layers[0].id;
  doc = made(setLayer(doc, layer, { fade: 0.5, opacity: 0.6 }));

  it('is seen whole at its own first moment, where its way in would hide it', () => {
    expect(paint(doc, 1).drawn).toEqual([{ what: 'shot', alpha: 1 }, { what: 'layer', alpha: 0 }]);
    expect(paint(doc, 1, text).drawn).toContainEqual({ what: 'The king wakes', alpha: 1 });
    expect(paint(doc, 1, layer).drawn).toContainEqual({ what: 'layer', alpha: 0.6 });
  });

  it('is not drawn outside its time, and nothing else is changed by it', () => {
    expect(paint(doc, 0.5, text).drawn).toEqual([{ what: 'shot', alpha: 1 }]);
    expect(paint(doc, 2.5, text).drawn).toEqual(paint(doc, 2.5).drawn);
  });
});

describe('words, as they are drawn', () => {
  const saying = (patch: Parameters<typeof setText>[2]) => {
    const doc = made(addText(editOf(5), 0, 'The king wakes'));
    return made(setText(doc, doc.texts[0].id, { arrive: 'none', width: 1, ...patch }));
  };

  it('light what stands between two stars, and draw no star', () => {
    expect(paint(saying({ words: 'The *king* wakes', ink: '#ffffff', accent: '#ffcc00' }), 1).inks).toEqual([['The ', '#ffffff'], ['king', '#ffcc00'], [' wakes', '#ffffff']]);
    // Without a colour of its own a star is a star.
    expect(paint(saying({ words: '5 * 5' }), 1).inks).toEqual([['5 * 5', '#ffffff']]);
  });

  it('come one after another, each whole', () => {
    const doc = saying({ words: 'The *king* wakes', accent: '#ffcc00', arrive: 'word' });
    const said = (time: number) => paint(doc, time).inks.map(([words]) => words).join('');
    expect([said(0.05), said(0.3), said(1)]).toEqual(['The', 'The king', 'The king wakes']);
  });

  it('run a number up', () => {
    const doc = saying({ words: '1,200 credits', arrive: 'count' });
    expect(paint(doc, 0.3).inks[0][0]).toMatch(/^\d{3} credits$/u);
    expect(paint(doc, 2).inks[0][0]).toBe('1,200 credits');
  });
});

describe('a thing on top', () => {
  it('is read without the sides that are cut from it, and laid over the film as it is asked', () => {
    const doc = made(addLayer(editOf(5), 0, picture(9)));
    const cut = made(setLayer(doc, doc.layers[0].id, { fade: 0, crop: { left: 0.25, top: 0, right: 0.25, bottom: 0.5 }, blend: 'screen' }));
    const seen = paint(cut, 1);
    expect(seen.parts).toEqual([[320, 0, 640, 360]]);
    expect(seen.laid).toContain('screen');
    expect(paint(doc, 1).parts).toEqual([]);
  });
});

describe('what is drawn over a shot', () => {
  it('is drawn over its own shot alone, and changes nothing that is drawn after it', () => {
    const doc = editOf(5, 5);
    const lined = made(setShot(doc, doc.shots[0].id, { air: { kind: 'rush', much: 50, ink: '#000000' } }));
    const { marks, drawn } = paint(made(addText(lined, 1, 'Hey')), 1.5);
    expect(marks.length).toBeGreaterThan(40);
    expect(new Set(marks.map(([ink]) => ink))).toEqual(new Set(['#000000']));
    expect(drawn.at(-1)).toEqual({ what: 'Hey', alpha: 1 });
    expect(paint(lined, 6).marks).toEqual([]);
    expect(new Set(paint(made(setShot(doc, doc.shots[0].id, { air: { kind: 'embers', much: 50 } })), 1).marks.map(([, how]) => how))).toEqual(new Set(['lighter']));
  });
});

describe('the film as a whole', () => {
  it('has nothing laid over it until it is asked for', () => {
    expect(new Set(paint(editOf(5), 1).laid)).toEqual(new Set(['source-over']));
    const faded = paint(made(setFinish(editOf(5), { faded: 50 })), 1).laid;
    expect(faded).toEqual(expect.arrayContaining(['lighten', 'darken']));
  });

  it('is black and white alone for the moment of a blow, and not after it', () => {
    const doc = editOf(5, 5);
    const struck = made(setJoin(doc, doc.shots[1].id, { kind: 'impact', seconds: 0.12 }));
    expect(paint(struck, 5.01).laid).toContain('difference');
    expect(paint(struck, 5.5).laid).not.toContain('difference');
    expect(paint(struck, 4.9).laid).not.toContain('difference');
  });
});
