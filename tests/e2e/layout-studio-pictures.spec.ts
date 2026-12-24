import fs from 'node:fs';
import path from 'node:path';

import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';

import { createLayoutDoc } from '../../src/lib/layout-doc';
import type { LayoutDoc } from '../../src/lib/layout-doc-limits';
import { applyLayoutOps } from '../../src/lib/layout-ops';
import { PictureStage } from '../../src/lib/layout-picture-stage';
import { buildSampleLayout } from '../../src/lib/layout-studio-sample-scene';

import { askStudio, studioHandle } from './support/layout-studio-handle';

// The pictures the agent tools answer with are drawn on the server by a rasteriser of ours
// (src/lib/layout-picture-raster.ts), from the studio's own models. This holds them to the studio:
// the same layouts in a real browser, frame against frame, and each subject's rectangle against
// the one the studio draws for that subject alone. In the clip's look, with none of the aids a
// picture adds (the floor's lines, the thirds, the names).
//
// LAYOUT_PICTURE_PROOF_DOCS names a JSON file of more layouts by name, and LAYOUT_PICTURE_PROOF_DIR a
// folder for the numbers and side-by-side sheets of a build's record.
const EXTRA_DOCS = process.env.LAYOUT_PICTURE_PROOF_DOCS;
const EVIDENCE_DIR = process.env.LAYOUT_PICTURE_PROOF_DIR;

/** A subject's edge may be this many pixels from the studio's: two ways of rounding one line. */
const EDGE_ERROR_PIXELS = 1.6;
/** The mean difference of a whole frame, of 255. */
const FRAME_ERROR = 1;

type Size = { width: number; height: number };

function made(ops: Record<string, unknown>[]): LayoutDoc {
  const result = applyLayoutOps(createLayoutDoc({ docId: 'pictures', name: 'Pictures' }), ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
}
const add = (entityId: string, assetId: string, x: number, z: number, more: Record<string, unknown> = {}) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x, z, ...more });

/** On a street and tall: a truck with a crate on it, a runner, and a camera held by hand. */
const ride = () => made([
  { op: 'set_environment', sceneId: 'sc1', kit: 'env.cityStreet' },
  { op: 'update_shot', shotId: 'sh1', aspect: '9:16' },
  add('truck', 'vehicle.pickup', 0, 8, { label: 'Truck' }), add('crate', 'prim.cube', 0, 9.5, { y: 1.1, label: 'Crate' }), add('cat', 'animal.cat', 0, 9.5, { y: 2.1 }),
  add('ana', 'person.woman', 2, 4, { label: 'Ana' }), add('ball', 'prop.ball', 1.5, -2, { scale: 3, label: 'Ball' }),
  { op: 'attach_entity', entityId: 'crate', parentId: 'truck' }, { op: 'attach_entity', entityId: 'cat', parentId: 'crate' },
  { op: 'set_marks', shotId: 'sh1', entityId: 'truck', marks: [{ time: 0, x: 0, z: 8, gait: 'walk' }, { time: 6, x: -2, z: -9, gait: 'walk' }] },
  { op: 'set_marks', shotId: 'sh1', entityId: 'ana', marks: [{ time: 0, x: 2, z: 4, gait: 'run' }, { time: 4, x: 2, z: -6, gait: 'run' }] },
  { op: 'set_camera_options', shotId: 'sh1', rig: 'handheld' },
  { op: 'set_camera', shotId: 'sh1', mark: { x: 5, y: 1.8, z: 9, lookAt: { x: 0, y: 1, z: 0 }, focalLengthMm: 24 } },
]);

/** Of a studio's PNG, three bytes a pixel. */
const bytesOf = async (png: string): Promise<Buffer> => sharp(Buffer.from(png.slice(png.indexOf(',') + 1), 'base64')).removeAlpha().raw().toBuffer();

type Box = { left: number; top: number; right: number; bottom: number };
type Side = keyof Box;

const differs = (rgb: Uint8Array, empty: Uint8Array, at: number): boolean =>
  Math.max(Math.abs(rgb[at]! - empty[at]!), Math.abs(rgb[at + 1]! - empty[at + 1]!), Math.abs(rgb[at + 2]! - empty[at + 2]!)) > 2;

/** The rectangle of what differs from the background, as shares of the frame; null where nothing does. */
function drawnBox(rgb: Uint8Array, empty: Uint8Array, { width, height }: Size): Box | null {
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!differs(rgb, empty, (y * width + x) * 3)) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return right < 0 ? null : { left: left / width, top: top / height, right: (right + 1) / width, bottom: (bottom + 1) / height };
}

/**
 * How thick, in pixels, what is drawn between two places of one side is. An edge that is nearly level
 * ends a long way along for a fraction of a pixel up or down, in a strip one pixel thick.
 */
function thicknessBetween(rgb: Uint8Array, empty: Uint8Array, { width, height }: Size, side: Side, one: number, other: number): number {
  const across = side === 'left' || side === 'right';
  const [along, deep] = across ? [width, height] : [height, width];
  let thickest = 0;
  for (let line = Math.round(Math.min(one, other) * along); line < Math.round(Math.max(one, other) * along); line++) {
    let count = 0;
    for (let step = 0; step < deep; step++) if (differs(rgb, empty, (across ? step * width + line : line * width + step) * 3)) count++;
    thickest = Math.max(thickest, count);
  }
  return thickest;
}

async function studioFrame(page: Page, doc: LayoutDoc, sceneId: string, shotId: string, time: number, size: Size): Promise<Buffer> {
  const png = await askStudio(page, async (studio, given) => {
    studio.setState({ doc: given.doc, sceneId: given.sceneId, shotId: given.shotId, playing: false, lookThrough: true, selection: null });
    return (await studio.cleanFrame({ time: given.time, look: 'flat', ...given.size })).png;
  }, { doc, sceneId, shotId, time, size });
  return bytesOf(png);
}

/** The layout with only this entity in its exports, or none. */
function only(doc: LayoutDoc, id: string | null): LayoutDoc {
  const copy = structuredClone(doc);
  for (const scene of copy.scenes) for (const entity of scene.entities) entity.excludeFromExport = entity.id !== id;
  return copy;
}

test('a picture drawn on the server is the frame the studio draws', async ({ page }) => {
  const docs: Record<string, LayoutDoc> = { sample: buildSampleLayout(), ride: ride(), ...(EXTRA_DOCS ? JSON.parse(fs.readFileSync(EXTRA_DOCS, 'utf8')) : {}) };
  test.setTimeout(EXTRA_DOCS ? 540_000 : 180_000);
  await page.context().addCookies([{ name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' }]);
  await page.goto('/create-layout?new=sample', { timeout: 0 });
  await expect(page.locator('canvas[data-layout-studio-canvas][data-ready="true"]')).toBeVisible({ timeout: 90_000 });
  await studioHandle(page);

  const frames: { name: string; mean: number; subjects: number; edge: number; worst: string }[] = [];
  const edges: number[] = [];
  const level: string[] = [];
  const sheet: { studio: Buffer; ours: Buffer; size: Size; name: string }[] = [];
  for (const [name, doc] of Object.entries(docs)) {
    for (const scene of doc.scenes) {
      for (const shot of scene.shots) {
        const size = shot.aspect === '9:16' ? { width: 202, height: 360 } : { width: 640, height: 360 };
        for (const share of EXTRA_DOCS ? [0.4, 1] : [0.4]) {
          const time = share * shot.duration;
          const at = `${name}/${shot.id}@${time.toFixed(2)}`;
          const studio = await studioFrame(page, doc, scene.id, shot.id, time, size);
          const ours = new PictureStage(scene, shot).frameAt(time, size);
          let total = 0;
          for (let index = 0; index < studio.length; index++) total += Math.abs(studio[index]! - ours.rgb[index]!);
          const empty = await studioFrame(page, only(doc, null), scene.id, shot.id, time, size);
          let edge = 0;
          let worst = '';
          for (const entity of scene.entities) {
            const alone = await studioFrame(page, only(doc, entity.id), scene.id, shot.id, time, size);
            const wanted = drawnBox(alone, empty, size);
            const got = ours.subjects.get(entity.id)?.box ?? null;
            // A sliver one of the two sees and the other does not is no wider than a pixel or two.
            if (!wanted || !got) {
              const box = wanted ?? got;
              if (box) expect(Math.min(box.right - box.left, box.bottom - box.top), `${at} ${entity.id} is in one frame only`).toBeLessThan(2.5 / size.width);
              continue;
            }
            for (const side of ['left', 'top', 'right', 'bottom'] as const) {
              const error = Math.abs(wanted[side] - got[side]) * (side === 'left' || side === 'right' ? size.width : size.height);
              if (error > EDGE_ERROR_PIXELS) {
                const [mine, bare] = [entity.id, null].map((id) => new PictureStage(only(doc, id).scenes.find(({ id: of }) => of === scene.id)!, shot).frameAt(time, size).rgb);
                const thick = Math.max(thicknessBetween(alone, empty, size, side, wanted[side], got[side]), thicknessBetween(mine!, bare!, size, side, wanted[side], got[side]));
                if (thick <= 1) {
                  level.push(`${at} ${entity.id} ${side}: ${error.toFixed(1)} pixels along a level edge one pixel thick`);
                  continue;
                }
              }
              edges.push(error);
              if (error > edge) [edge, worst] = [error, `${entity.id} ${side}`];
            }
          }
          frames.push({ name: at, mean: total / studio.length, subjects: scene.entities.length, edge, worst });
          sheet.push({ studio, ours: Buffer.from(ours.rgb), size, name: at });
        }
      }
    }
  }
  if (EVIDENCE_DIR) await saveEvidence(EVIDENCE_DIR, frames, edges, level, sheet);

  // The detector is awake: another moment of the same shot is not the same frame, nor its subjects where they were.
  const doc = docs.sample!;
  const [scene, shot] = [doc.scenes[0]!, doc.scenes[0]!.shots[0]!];
  const size = { width: 640, height: 360 };
  const early = await studioFrame(page, doc, scene.id, shot.id, 0, size);
  const late = new PictureStage(scene, shot).frameAt(shot.duration, size).rgb;
  expect(early.reduce((sum, value, index) => sum + Math.abs(value - late[index]!), 0) / early.length).toBeGreaterThan(FRAME_ERROR * 4);

  // Level edges are the odd one, never how a picture gets by.
  expect(level.length, level.join('\n')).toBeLessThanOrEqual(edges.length / 100);
  for (const frame of frames) {
    expect.soft(frame.mean, `${frame.name}, whole frame`).toBeLessThan(FRAME_ERROR);
    expect.soft(frame.edge, `${frame.name}, ${frame.worst}, pixels`).toBeLessThan(EDGE_ERROR_PIXELS);
  }
});

async function saveEvidence(folder: string, frames: { name: string; mean: number; subjects: number; edge: number; worst: string }[], edges: number[], level: string[], sheet: { studio: Buffer; ours: Buffer; size: Size; name: string }[]): Promise<void> {
  fs.mkdirSync(folder, { recursive: true });
  const sorted = [...edges].sort((a, b) => a - b);
  fs.writeFileSync(path.join(folder, 'numbers.txt'), [
    `${frames.length} frames, ${(edges.length + level.length) / 4} subject outlines`,
    `edge of a subject, pixels off at 640 x 360: median ${sorted[Math.floor(sorted.length / 2)]!.toFixed(2)}, 95 in 100 under ${sorted[Math.floor(sorted.length * 0.95)]!.toFixed(2)}, worst ${sorted.at(-1)!.toFixed(2)}`,
    ...level,
    `whole frame, mean difference of 255: usual ${(frames.reduce((sum, frame) => sum + frame.mean, 0) / frames.length).toFixed(2)}, worst ${Math.max(...frames.map((frame) => frame.mean)).toFixed(2)}`,
    ...frames.map((frame) => `${frame.name.padEnd(30)} mean ${frame.mean.toFixed(2)}  worst edge ${frame.edge.toFixed(2)} px ${frame.worst}`),
  ].join('\n'));
  // Pairs, the studio's on the left, six pairs a sheet.
  for (let first = 0; first < sheet.length; first += 6) {
    const pairs = sheet.slice(first, first + 6);
    const parts = pairs.flatMap(({ studio, ours, size }, index) => [studio, ours].map((input, side) => ({
      input, raw: { ...size, channels: 3 as const }, left: (index % 2) * 1310 + side * 648 + Math.floor((640 - size.width) / 2), top: Math.floor(index / 2) * 370,
    })));
    const whole = await sharp({ create: { width: 2608, height: Math.ceil(pairs.length / 2) * 370, channels: 3, background: '#111111' } }).composite(parts).png().toBuffer();
    await sharp(whole).resize(1600).jpeg({ quality: 85 }).toFile(path.join(folder, `studio-left-ours-right-${String(first / 6 + 1).padStart(2, '0')}.jpg`));
  }
}
