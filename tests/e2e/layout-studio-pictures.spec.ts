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
// the same layouts in a real browser, frame against frame, and of each subject its rectangle, its
// colour and how much of it is hidden, against the studio's drawing of that subject alone. In the
// clip's look, with none of the aids a picture adds (the floor's lines, the thirds, the names).
//
// LAYOUT_PICTURE_PROOF_DOCS names a JSON file of more layouts by name, and LAYOUT_PICTURE_PROOF_DIR a
// folder for the numbers and side-by-side sheets of a build's record.
const EXTRA_DOCS = process.env.LAYOUT_PICTURE_PROOF_DOCS;
const EVIDENCE_DIR = process.env.LAYOUT_PICTURE_PROOF_DIR;

/** A subject's edge may be this many pixels from the studio's: two ways of rounding one line. */
const EDGE_ERROR_PIXELS = 1.6;
/**
 * But for the end of an edge that is nearly level, one pixel thick, which may be this many pixels
 * from the studio's: it moves a long way along for a fraction of a pixel up or down.
 */
const LEVEL_EDGE_PIXELS = 4;
/** A subject only one of the two sees is this many pixels of the frame at most. */
const ONE_SIDED_PIXELS = 8;
/** The mean difference of a whole frame, of 255, and of the inside of one subject. */
const FRAME_ERROR = 1;
const SUBJECT_ERROR = 3;
/**
 * How far the hidden share of a subject may be from the studio's. The studio's is read off the pixels
 * inside its outline and ours is of all of it, so of thin limbs half behind somebody the two differ by a few in a hundred.
 */
const HIDDEN_ERROR = 0.06;
/** Colour and hiding are judged of a subject with this many pixels inside its outline, or more. */
const ENOUGH_PIXELS = 100;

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
  add('truck', 'vehicle.pickup', 0, 8, { label: 'Truck', color: '#2f6fde' }), add('crate', 'prim.cube', 0, 9.5, { y: 1.1, label: 'Crate', color: '#e0a100' }), add('cat', 'animal.cat', 0, 9.5, { y: 2.1 }),
  add('ana', 'person.woman', 2, 4, { label: 'Ana', color: '#d33f49' }), add('ball', 'prop.ball', 1.5, -2, { scale: 3, label: 'Ball', color: '#2f9e5a' }),
  { op: 'attach_entity', entityId: 'crate', parentId: 'truck' }, { op: 'attach_entity', entityId: 'cat', parentId: 'crate' },
  { op: 'set_marks', shotId: 'sh1', entityId: 'truck', marks: [{ time: 0, x: 0, z: 8, gait: 'walk' }, { time: 6, x: -2, z: -9, gait: 'walk' }] },
  { op: 'set_marks', shotId: 'sh1', entityId: 'ana', marks: [{ time: 0, x: 2, z: 4, gait: 'run' }, { time: 4, x: 2, z: -6, gait: 'run' }] },
  { op: 'set_camera_options', shotId: 'sh1', rig: 'handheld' },
  { op: 'set_camera', shotId: 'sh1', mark: { x: 5, y: 1.8, z: 9, lookAt: { x: 0, y: 1, z: 0 }, focalLengthMm: 24 } },
]);

/** Six people in six poses and colours, one more behind a box and somebody, and one lost behind a wall. */
const people = () => made([
  ...([['high-kick', 'man'], ['crawl', 'woman'], ['sit-down', 'child'], ['wave', 'elderly'], ['breakdance-freeze', 'man'], ['bow', 'woman']] as const).flatMap(([presetId, who], index) => [
    add(`p${index}`, `person.${who}`, (index - 2.5) * 1.3, index % 2 ? -1 : 0, { label: `P${index}`, headingDeg: index * 60, color: ['#d33f49', '#2f6fde', '#2f9e5a', '#e0a100', '#8a3fd1', '#0f9fb0'][index] }),
    { op: 'apply_motion_preset', shotId: 'sh1', entityIds: [`p${index}`], presetId },
  ]),
  add('lost', 'person.man', -0.6, -4.2, { label: 'Lost', color: '#111111' }), add('wall', 'prim.wall', -0.3, -3, { label: 'Wall', color: '#b0703a' }),
  add('half', 'person.man', 2.2, -4, { label: 'Half', color: '#ff7ad0' }), add('box', 'prim.cube', 2, -3, { label: 'Box', color: '#5a7a20' }),
  { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.7, z: 9, lookAt: { x: 0, y: 0.9, z: 0 }, focalLengthMm: 32 } },
]);

/** Two who fight, one of them on the way down: a body tipped and lowered whole. */
const fight = () => made([
  add('red', 'person.man', -0.6, 0, { headingDeg: -90, label: 'Red', color: '#d33f49' }), add('blue', 'person.woman', 0.6, 0, { headingDeg: 90, label: 'Blue', color: '#2f6fde' }),
  { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 1.2, by: 'red', on: 'blue', move: 'jab', at: 'head', outcome: 'blocked' }, { atS: 2.7, by: 'red', on: 'blue', move: 'uppercut', at: 'head', outcome: 'knocks_down' }] },
  { op: 'set_camera', shotId: 'sh1', mark: { x: 0.6, y: 1.4, z: 7.5, lookAt: { x: 0.6, y: 0.8, z: 0 }, focalLengthMm: 35 } },
]);

/** Three with faces: one near and in the middle of a shouted line, one knocked down and lying there in shock, and one far off with no label. */
const faces = () => made([
  add('ana', 'person.actor', -0.45, 0.2, { headingDeg: 190, label: 'Ana', color: '#2f6fde' }), add('extra', 'person.actor', 2.6, -5, { headingDeg: 160 }),
  add('cam', 'person.actor', 0.5, -1.6, { headingDeg: 90, label: 'Cam', color: '#e0a100' }), add('red', 'person.man', -0.7, -1.6, { headingDeg: -90, label: 'Red', color: '#d33f49' }),
  { op: 'perform_face', shotId: 'sh1', entityId: 'ana', beats: [{ atS: 0, expression: 'shout' }] }, { op: 'perform_face', shotId: 'sh1', entityId: 'cam', beats: [{ atS: 0, expression: 'shock' }] },
  { op: 'set_cues', shotId: 'sh1', cues: [{ cueId: 'l1', kind: 'line', atS: 2.6, by: 'ana', text: 'Get away from him right now' }] },
  { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 1.2, by: 'red', on: 'cam', move: 'uppercut', at: 'head', outcome: 'knocks_down' }] },
  { op: 'set_camera', shotId: 'sh1', mark: { x: 0.5, y: 2.2, z: 1.9, lookAt: { x: 0.75, y: 0.9, z: -1.2 }, focalLengthMm: 18 } },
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

/** How many pixels a subject covers. */
const areaOf = (alone: Uint8Array, empty: Uint8Array): number => {
  let pixels = 0;
  for (let at = 0; at < alone.length; at += 3) if (differs(alone, empty, at)) pixels++;
  return pixels;
};

/**
 * Where a subject's pixels wholly inside its outline are. One on the outline is mixed with what is
 * behind it, so it is never the same twice: neither its colour nor whether it is hidden can be read off it.
 */
function insideOf(alone: Uint8Array, empty: Uint8Array, { width, height }: Size): number[] {
  const found: number[] = [];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      let inside = true;
      for (let near = 0; inside && near < 9; near++) inside = differs(alone, empty, ((y - 1 + Math.floor(near / 3)) * width + x - 1 + (near % 3)) * 3);
      if (inside) found.push((y * width + x) * 3);
    }
  }
  return found;
}

/** The layout with only this entity in its exports, or none. */
function only(doc: LayoutDoc, id: string | null): LayoutDoc {
  const copy = structuredClone(doc);
  for (const scene of copy.scenes) for (const entity of scene.entities) entity.excludeFromExport = entity.id !== id;
  return copy;
}

const OURS = { people, sample: buildSampleLayout, ride, fight, faces };

test('a picture drawn on the server is the frame the studio draws', async ({ page }) => {
  const docs: Record<string, LayoutDoc> = { ...Object.fromEntries(Object.entries(OURS).map(([name, make]) => [name, make()])), ...(EXTRA_DOCS ? JSON.parse(fs.readFileSync(EXTRA_DOCS, 'utf8')) : {}) };
  test.setTimeout(EXTRA_DOCS ? 540_000 : 180_000);
  await page.context().addCookies([{ name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' }]);
  await page.goto('/create-layout?new=sample', { timeout: 0 });
  await expect(page.locator('canvas[data-layout-studio-canvas][data-ready="true"]')).toBeVisible({ timeout: 90_000 });
  await studioHandle(page);

  const frames: { name: string; mean: number; subjects: number; edge: number; worst: string }[] = [];
  const edges: number[] = [];
  const excused: string[] = [];
  const persons = new Set<string>();
  const hiding: { name: string; studio: number; ours: number; behind: string }[] = [];
  let [colours, farthest] = [0, 0];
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
            const mine = new PictureStage(only(doc, entity.id).scenes.find(({ id }) => id === scene.id)!, shot).frameAt(time, size).rgb;
            const wanted = drawnBox(alone, empty, size);
            const seen = ours.subjects.get(entity.id);
            if (!wanted || !seen) {
              const area = Math.max(areaOf(alone, empty), areaOf(mine, empty));
              expect.soft(area, `${at} ${entity.id} is in one frame only, pixels`).toBeLessThanOrEqual(ONE_SIDED_PIXELS);
              if (wanted || seen) excused.push(`${at} ${entity.id}: ${area} pixels in one frame only`);
              continue;
            }
            if (entity.assetId.startsWith('person.')) persons.add(`${name}/${entity.id}`);
            for (const side of ['left', 'top', 'right', 'bottom'] as const) {
              const error = Math.abs(wanted[side] - seen.box[side]) * (side === 'left' || side === 'right' ? size.width : size.height);
              if (error > EDGE_ERROR_PIXELS && error <= LEVEL_EDGE_PIXELS) {
                const thick = Math.max(...[alone, mine].map((rgb) => thicknessBetween(rgb, empty, size, side, wanted[side], seen.box[side])));
                if (thick <= 1) {
                  excused.push(`${at} ${entity.id} ${side}: ${error.toFixed(1)} pixels along a level edge one pixel thick`);
                  continue;
                }
              }
              edges.push(error);
              if (error > edge) [edge, worst] = [error, `${entity.id} ${side}`];
            }
            const inside = insideOf(alone, empty, size);
            if (inside.length < ENOUGH_PIXELS) continue;
            colours++;
            const off = inside.reduce((sum, index) => sum + Math.abs(alone[index]! - mine[index]!) + Math.abs(alone[index + 1]! - mine[index + 1]!) + Math.abs(alone[index + 2]! - mine[index + 2]!), 0) / inside.length / 3;
            farthest = Math.max(farthest, off);
            expect.soft(off, `${at} ${entity.id}, its colour, of 255`).toBeLessThan(SUBJECT_ERROR);
            // Not of a set, whose windows and water the two count differently.
            if (name in OURS && !entity.assetId.startsWith('env.')) {
              const share = inside.filter((index) => differs(alone, studio, index)).length / inside.length;
              hiding.push({ name: `${at} ${entity.id}`, studio: share, ours: seen.hidden, behind: seen.hiddenBy[0]?.id ?? '' });
              expect.soft(Math.abs(share - seen.hidden), `${at} ${entity.id}: hidden ${share.toFixed(2)} in the studio, ${seen.hidden.toFixed(2)} here`).toBeLessThan(HIDDEN_ERROR);
            }
          }
          frames.push({ name: at, mean: total / studio.length, subjects: scene.entities.length, edge, worst });
          sheet.push({ studio, ours: Buffer.from(ours.rgb), size, name: at });
        }
      }
    }
  }
  if (EVIDENCE_DIR) await saveEvidence(EVIDENCE_DIR, frames, edges, [`${colours} subjects’ colours, the farthest ${farthest.toFixed(2)} of 255 off`, ...excused, ...hiding.map((one) => `${one.name}: hidden ${one.studio.toFixed(2)} in the studio, ${one.ours.toFixed(2)} here${one.behind ? `, by ${one.behind}` : ''}`)], sheet);

  // The detector is awake: another moment of the same shot is not the same frame, nor its subjects where they were.
  const doc = docs.sample!;
  const [scene, shot] = [doc.scenes[0]!, doc.scenes[0]!.shots[0]!];
  const size = { width: 640, height: 360 };
  const early = await studioFrame(page, doc, scene.id, shot.id, 0, size);
  const late = new PictureStage(scene, shot).frameAt(shot.duration, size).rgb;
  expect(early.reduce((sum, value, index) => sum + Math.abs(value - late[index]!), 0) / early.length).toBeGreaterThan(FRAME_ERROR * 4);

  // It had enough to look at: people in poses, in their colours, some of them hidden, one wholly.
  expect(persons.size).toBeGreaterThanOrEqual(11);
  expect(edges.length).toBeGreaterThanOrEqual(56);
  expect(colours).toBeGreaterThanOrEqual(14);
  const hiddenOf = (id: string) => hiding.find((one) => one.name.startsWith('people/') && one.name.endsWith(` ${id}`));
  expect(hiddenOf('lost')).toMatchObject({ studio: 1, ours: 1, behind: 'wall' });
  expect(hiddenOf('half')!.studio).toBeGreaterThan(0.25);
  expect(hiddenOf('half')!.studio).toBeLessThan(0.95);
  expect(hiddenOf('p0')!.studio).toBeLessThan(0.02);

  // What is excused is the odd one, never how a picture gets by.
  expect(excused.length, excused.join('\n')).toBeLessThanOrEqual(Math.ceil(edges.length / 100));
  for (const frame of frames) {
    expect.soft(frame.mean, `${frame.name}, whole frame`).toBeLessThan(FRAME_ERROR);
    expect.soft(frame.edge, `${frame.name}, ${frame.worst}, pixels`).toBeLessThan(EDGE_ERROR_PIXELS);
  }
});

/** Somebody half there at 3 s, beside the same moment with them away and with them whole, and never faded. */
const HALF_THERE: Record<string, { who: string; doc: () => LayoutDoc }> = {
  'before a wall': {
    who: 'ana',
    doc: () => made([
      add('wall', 'prim.wall', 0, -2, { scale: 3, label: 'Wall', color: '#b0703a' }), add('ana', 'person.woman', 0, 0, { label: 'Ana', color: '#2f6fde' }),
      { op: 'set_camera', shotId: 'sh1', mark: { x: 0.4, y: 1.5, z: 4.5, lookAt: { x: 0, y: 1, z: 0 }, focalLengthMm: 40 } },
    ]),
  },
  'coming out of a fog': {
    who: 'horse',
    doc: () => made([
      add('horse', 'animal.horse', 0, 0, { headingDeg: 70, label: 'Horse', color: '#8a3fd1' }),
      { op: 'set_effect', sceneId: 'sc1', effectId: 'fog', kind: 'fog', strength: 0.7 },
      { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.5, z: 5, lookAt: { x: 0, y: 1, z: 0 }, focalLengthMm: 32 } },
    ]),
  },
};

test('somebody half there shows what is behind them in the clip, and not a hole through it', async ({ page }) => {
  test.setTimeout(180_000);
  await page.context().addCookies([{ name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' }]);
  await page.goto('/create-layout?new=sample', { timeout: 0 });
  await expect(page.locator('canvas[data-layout-studio-canvas][data-ready="true"]')).toBeVisible({ timeout: 90_000 });
  await studioHandle(page);

  const size = { width: 640, height: 360 };
  const time = 3;
  for (const [name, { who, doc }] of Object.entries(HALF_THERE)) {
    const there = (spans: Record<string, number>[]): LayoutDoc => {
      const result = applyLayoutOps(doc(), [{ op: 'set_presence', entityId: who, spans }]);
      if (!result.ok) throw new Error(JSON.stringify(result.errors));
      return result.doc;
    };
    const frame = (of: LayoutDoc) => studioFrame(page, of, 'sc1', 'sh1', time, size);
    const [away, whole] = [await frame(there([{ fromS: 4 }])), await frame(there([]))];
    const inside = insideOf(whole, away, size);
    expect(inside.length, `${name}: pixels of theirs`).toBeGreaterThan(2000);
    // Halfway in over two seconds. Twice: the materials of a frame were once made anew each time, and the first frame was right by luck.
    const half = there([{ fromS: 2, fadeInS: 2 }]);
    for (const pass of ['first', 'second']) {
      const seen = await frame(half);
      const off = inside.reduce((sum, at) => sum + [0, 1, 2].reduce((most, part) => Math.max(most, Math.abs(seen[at + part]! - (away[at + part]! + whole[at + part]!) / 2)), 0), 0) / inside.length;
      expect(off, `${name}, ${pass} frame: how far their pixels are from halfway between them and what is behind them, of 255`).toBeLessThan(SUBJECT_ERROR);
    }
  }
});

async function saveEvidence(folder: string, frames: { name: string; mean: number; subjects: number; edge: number; worst: string }[], edges: number[], notes: string[], sheet: { studio: Buffer; ours: Buffer; size: Size; name: string }[]): Promise<void> {
  fs.mkdirSync(folder, { recursive: true });
  const sorted = [...edges].sort((a, b) => a - b);
  fs.writeFileSync(path.join(folder, 'numbers.txt'), [
    `${frames.length} frames, ${edges.length} edges of subjects`,
    `edge of a subject, pixels off at 640 x 360: median ${sorted[Math.floor(sorted.length / 2)]!.toFixed(2)}, 95 in 100 under ${sorted[Math.floor(sorted.length * 0.95)]!.toFixed(2)}, worst ${sorted.at(-1)!.toFixed(2)}`,
    ...notes,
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
