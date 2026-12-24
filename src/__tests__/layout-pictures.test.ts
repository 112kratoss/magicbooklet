// @vitest-environment node
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import { drawLine, write, writingWidth } from '@/lib/layout-picture-letters';
import { LAYOUT_PICTURE_LIMITS, drawLayoutPictures } from '@/lib/layout-pictures';

function made(ops: Record<string, unknown>[]): LayoutDoc {
  let doc = createLayoutDoc({ docId: 'sheet', name: 'Sheet' });
  for (let first = 0; first < ops.length; first += 80) {
    const result = applyLayoutOps(doc, ops.slice(first, first + 80));
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    doc = result.doc;
  }
  return doc;
}
const add = (entityId: string, assetId: string, x: number, z: number, more: Record<string, unknown> = {}) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x, z, ...more });
const camera = (shotId: string, x: number, z: number) => ({ op: 'set_camera', shotId, mark: { x, y: 1.6, z, lookAt: { x: 0, y: 1, z: 0 }, focalLengthMm: 35 } });
const shots = (count: number) => Array.from({ length: count }, (_, index) => ({ op: 'create_shot', sceneId: 'sc1', shotId: `more${index}`, durationS: 2 }));
const pixels = async (data: string) => sharp(Buffer.from(data, 'base64')).removeAlpha().raw().toBuffer({ resolveWithObject: true });

describe('the pictures of a layout', () => {
  it('lays a tall shot’s frames in one row and a wide one’s in two', async () => {
    const tall = await drawLayoutPictures(made([add('ana', 'person.woman', 0, 0), { op: 'update_shot', shotId: 'sh1', aspect: '9:16' }, camera('sh1', 0, 6)]), { kind: 'shot', shotId: 'sh1' });
    expect(tall.width).toBeGreaterThan(tall.height * 2);
    const wide = await drawLayoutPictures(made([add('ana', 'person.woman', 0, 0), camera('sh1', 0, 6)]), { kind: 'shot', shotId: 'sh1' });
    expect(wide.height).toBeGreaterThan(2 * 225);
    expect(wide.drawn.map((one) => one.at_s)).toEqual([0, 1.6, 3.2, 4.8, 6.4, 8]);
  });

  it('shows twelve shots at most and names the rest, and stops at its time and says what is missing', async () => {
    const doc = made([add('ana', 'person.woman', 0, 0), camera('sh1', 0, 6), ...shots(11)]);
    const all = doc.scenes[0]!.shots.map((shot) => shot.id);
    const { drawn, notDrawn, words } = await drawLayoutPictures(doc, { kind: 'shots', shotIds: [...all, 'sh1'] });
    expect(drawn).toHaveLength(LAYOUT_PICTURE_LIMITS.shots * 2);
    expect(notDrawn).toEqual(['sh1']);
    expect(words).toMatch(/Not in the picture: sh1/u);

    let clock = 0;
    const slow = await drawLayoutPictures(doc, { kind: 'shot', shotId: 'sh1' }, () => (clock += 700));
    expect(slow.drawn.length).toBeGreaterThan(0);
    expect(slow.drawn.length).toBeLessThan(6);
    expect(slow.notDrawn.length + slow.drawn.length).toBe(6);
  });

  it('draws the heaviest scene the limits allow in good time and under an answer’s size', async () => {
    const people = Array.from({ length: 40 }, (_, index) => add(`p${index}`, 'person.man', (index % 10) * 1.2 - 6, -Math.floor(index / 10) * 2, { label: `P ${index}` }));
    const doc = made([{ op: 'set_environment', sceneId: 'sc1', kit: 'env.forest' }, ...people, camera('sh1', 0, 8), ...shots(11)]);
    const began = performance.now();
    const { image } = await drawLayoutPictures(doc, { kind: 'shots', shotIds: doc.scenes[0]!.shots.map((shot) => shot.id) });
    // Generous for a busy runner: the guard itself is 1.5 s, and a frame here about 30 ms.
    expect(performance.now() - began).toBeLessThan(15_000);
    expect(Buffer.from(image.data, 'base64').byteLength).toBeLessThan(512 * 1024);
  }, 30_000);

  it('draws a plan with -z up the page and x to the right, every subject on it', async () => {
    const doc = made([add('north', 'prim.cube', 0, -6, { label: 'N', color: '#ff0000' }), add('east', 'prim.cube', 6, 0, { label: 'E', color: '#0000ff' }), camera('sh1', -6, 6)]);
    const { image, words } = await drawLayoutPictures(doc, { kind: 'above', shotId: 'sh1' });
    expect(words).toMatch(/-z is up the page and \+x to the right/u);
    const { data, info } = await pixels(image.data);
    const middleOf = (test: (r: number, g: number, b: number) => boolean) => {
      let [x, y, n] = [0, 0, 0];
      for (let at = 0; at < data.length; at += 3) {
        if (!test(data[at]!, data[at + 1]!, data[at + 2]!)) continue;
        x += (at / 3) % info.width;
        y += Math.floor(at / 3 / info.width);
        n++;
      }
      return { x: x / n / info.width, y: y / n / info.height, n };
    };
    const red = middleOf((r, g, b) => r > 170 && g < 60 && b < 60);
    const blue = middleOf((r, g, b) => b > 170 && r < 60 && g < 60);
    expect(red.n).toBeGreaterThan(50);
    expect(red.y).toBeLessThan(blue.y - 0.2);
    expect(blue.x).toBeGreaterThan(red.x + 0.2);
  });

  it('keeps a room’s walls on its plan and takes its ceiling off', async () => {
    const plan = (kit: string) => drawLayoutPictures(made([{ op: 'set_environment', sceneId: 'sc1', kit }, add('ana', 'person.woman', 2, 0, { label: 'Ana', color: '#ff0000' }), camera('sh1', 0, 4)]), { kind: 'above', shotId: 'sh1' });
    for (const kit of ['env.parkingGarage', 'env.houseFull', 'env.casino']) {
      const { data } = await pixels((await plan(kit)).image.data);
      let red = 0;
      for (let at = 0; at < data.length; at += 3) if (data[at]! > 170 && data[at + 1]! < 60) red++;
      expect(red, kit).toBeGreaterThan(20);
    }
  });

  it('is the same bytes twice', async () => {
    const doc = made([add('ana', 'person.woman', 0, 0, { label: 'Ana' }), camera('sh1', 2, 6)]);
    const once = async () => (await drawLayoutPictures(doc, { kind: 'shot', shotId: 'sh1' })).image.data;
    expect(await once()).toBe(await once());
  });
});

describe('the letters of a picture', () => {
  const canvas = (width: number, height: number) => ({ width, height, rgb: new Uint8Array(width * height * 3) });
  const drawnIn = (text: string) => {
    const page = canvas(12, 9);
    write(page, text, 0, 0, [255, 255, 255]);
    return Buffer.from(page.rgb).toString('hex');
  };

  it('has one of its own for every character an id or a second is written in, and a box for the rest', () => {
    const letters = [...'abcdefghijklmnopqrstuvwxyz0123456789-_.'];
    expect(new Set(letters.map(drawnIn)).size).toBe(letters.length);
    expect(letters.map(drawnIn)).not.toContain(drawnIn('É'));
    expect(drawnIn('É')).toBe(drawnIn('!'));
    expect(writingWidth('ab', 2)).toBe(22);
    expect(writingWidth('', 1)).toBe(0);
  });

  it('writes and rules lines past the edges without a fault', () => {
    const page = canvas(10, 10);
    write(page, 'wide words', -5, -3, [255, 0, 0], 2);
    drawLine(page, [-1e6, 5], [1e6, 5], [0, 255, 0]);
    expect(page.rgb[(5 * 10 + 9) * 3 + 1]).toBe(255);
    drawLine(page, [-50, -50], [-20, -90], [0, 0, 255]);
    expect(page.rgb.filter((_, index) => index % 3 === 2).every((value) => value === 0)).toBe(true);
  });
});
