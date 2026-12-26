import { describe, expect, it, vi } from 'vitest';

import type { VideoEditDoc } from '@/lib/video-edit-doc';
import { addLayer, addText, setLayer, setText } from '@/lib/video-edit-ops';
import type { EditLookMaker } from '@/lib/video-edit-look';
import { createEditPainter, type EditPicture } from '@/lib/video-edit-paint';
import { planVideoEdit } from '@/lib/video-edit-time';

import { editOf, made, picture } from './video-edit-test-support';

/** A canvas that only remembers what was drawn on it, and how faintly. */
function remembering() {
  const drawn: Array<{ what: string; alpha: number }> = [];
  const alphas: number[] = [];
  const context = {
    globalAlpha: 1,
    save: () => void alphas.push(context.globalAlpha),
    restore: () => void (context.globalAlpha = alphas.pop() ?? 1),
    measureText: (words: string) => ({ width: words.length * 10 }),
    fillText: (words: string) => void drawn.push({ what: words, alpha: context.globalAlpha }),
    drawImage: (image: { name: string }) => void drawn.push({ what: image.name, alpha: context.globalAlpha }),
    fillRect() {}, translate() {}, rotate() {}, scale() {}, beginPath() {}, rect() {}, roundRect() {}, clip() {}, fill() {}, strokeText() {},
  };
  return { context: context as unknown as CanvasRenderingContext2D, drawn };
}

const image = (name: string): EditPicture => ({ image: { name } as unknown as EditPicture['image'], width: 1280, height: 720 });
const looks = { apply: vi.fn(() => null), dispose() {} } as unknown as EditLookMaker;

function paint(doc: VideoEditDoc, time: number, held: string | null = null) {
  const { context, drawn } = remembering();
  const { missing } = createEditPainter(looks).paint(context, planVideoEdit(doc), time, { width: 1280, height: 720 }, { shot: () => image('shot'), layer: () => image('layer'), held });
  return { drawn, missing };
}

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
