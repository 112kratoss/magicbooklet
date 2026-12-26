import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

import { expect, test, type Page } from '@playwright/test';
import ffmpegStatic from 'ffmpeg-static';

import { LayoutClipPainter, layoutClipEncoderArgs, scriptOfShot } from '../../src/lib/layout-clip-render';
import { createLayoutDoc } from '../../src/lib/layout-doc';
import type { LayoutDoc } from '../../src/lib/layout-doc-limits';
import { applyLayoutOps } from '../../src/lib/layout-ops';

import { askStudio, studioHandle } from './support/layout-studio-handle';

// The clip an agent asks for is drawn on the server (src/lib/layout-clip-render.ts), the creator's own
// by the studio in their browser (src/lib/layout-export.ts). This holds the one to the other: the same
// shot made by both, both files read back by the same decoder, and every frame against its own.
//
// LAYOUT_CLIP_PROOF_DOCS names a JSON file of more layouts by name (the first shot of each is made), and
// LAYOUT_CLIP_PROOF_DIR a folder that keeps both clips of each and the numbers, for a build's record.
const EXTRA_DOCS = process.env.LAYOUT_CLIP_PROOF_DOCS;
const KEEP_DIR = process.env.LAYOUT_CLIP_PROOF_DIR;

const FFMPEG = process.env.FFMPEG_PATH ?? ffmpegStatic!;

/** The mean difference of a frame of the two files, of 255: two encoders, and two ways of rounding an edge. */
const FRAME_ERROR = 2;

/** Somebody walks past a crate while the camera pushes in and pans, for two seconds. */
function walk(): LayoutDoc {
  const result = applyLayoutOps(createLayoutDoc({ docId: 'clip', name: 'Clip' }), [
    { op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.woman', x: -3, z: 0, label: 'Ana' },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'crate', assetId: 'prim.cube', x: 0, z: -2, label: 'Crate' },
    { op: 'update_shot', shotId: 'sh1', durationS: 2 },
    { op: 'set_marks', shotId: 'sh1', entityId: 'ana', marks: [{ time: 0, x: -3, z: 0, gait: 'run' }, { time: 2, x: 3, z: 0, gait: 'run' }] },
    { op: 'set_camera', shotId: 'sh1', mark: { x: -2, y: 1.6, z: 8, lookAt: { x: -2, y: 1, z: 0 }, focalLengthMm: 35 } },
    { op: 'add_camera_mark', shotId: 'sh1', mark: { time: 2, x: 1, y: 1.6, z: 5, lookAt: { x: 1.5, y: 1, z: 0 }, focalLengthMm: 35 } },
  ]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
}

/** What comes and goes: somebody with a face fades out before a street while an explosion goes off behind them, in a light fog and snow. */
function goes(): LayoutDoc {
  const effect = (effectId: string, kind: string, more: Record<string, unknown> = {}) => ({ op: 'set_effect', sceneId: 'sc1', effectId, kind, ...more });
  const result = applyLayoutOps(createLayoutDoc({ docId: 'goes', name: 'Goes' }), [
    { op: 'set_environment', sceneId: 'sc1', kit: 'env.cityStreet' },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.actor', x: -0.6, z: 0, headingDeg: 180, label: 'Ana', color: '#d33f49' },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'ben', assetId: 'person.man', x: 0.8, z: -1, headingDeg: 180, label: 'Ben', color: '#2f6fde' },
    { op: 'update_shot', shotId: 'sh1', durationS: 2 },
    { op: 'set_presence', entityId: 'ana', spans: [{ fromS: 0, toS: 1.6, fadeOutS: 1.2 }] },
    effect('boom', 'explosion', { at: { x: 0, z: -4 }, startS: 0.5 }), effect('white', 'fog', { strength: 0.2 }), effect('flakes', 'snow'),
    { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 4, lookAt: { x: 0, y: 1.3, z: 0 }, focalLengthMm: 35 } },
  ]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
}

/** What has a size of its own: a crowd between a built gate and a tower with colours of its own, an army behind it, and a dragon over open ground before a city. */
function sizes(): LayoutDoc {
  const post = (x: number) => ({ shape: 'box', x, y: 0, z: 0, size: { x: 1.2, y: 5, z: 1.2 } });
  const result = applyLayoutOps(createLayoutDoc({ docId: 'sizes', name: 'Sizes' }), [
    { op: 'set_environment', sceneId: 'sc1', kit: 'env.openGround', widthM: 300, depthM: 300, surface: 'sand', backdrop: 'city' },
    { op: 'build_object', sceneId: 'sc1', entityId: 'gate', x: -5, z: -4, parts: [post(-2.5), post(2.5), { shape: 'wedge', x: 0, y: 5, z: 0, size: { x: 6.2, y: 1.5, z: 2 }, color: '#8a3b2e' }] },
    { op: 'build_object', sceneId: 'sc1', entityId: 'tower', x: 6, z: -8, label: 'Tower', color: '#3f8f5b', parts: [{ shape: 'cylinder', size: { x: 4, y: 9, z: 4 } }, { shape: 'ring', y: 5, size: { x: 5.4, y: 5.4, z: 0.6 }, turnDeg: { x: 90 } }, { shape: 'cone', y: 9, size: { x: 5, y: 4, z: 5 }, color: '#5b4632' }] },
    { op: 'add_crowd', sceneId: 'sc1', entityId: 'mob', count: 60, x: 0, z: -3, doing: 'cheer', label: 'Mob', color: '#2f6fde' },
    { op: 'add_crowd', sceneId: 'sc1', entityId: 'army', count: 400, x: 0, z: -30, arrangement: 'rows' },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'dragon', assetId: 'animal.dragon', x: 0, z: -20, y: 9, label: 'Dragon', color: '#d33f49' },
    { op: 'update_shot', shotId: 'sh1', durationS: 2 },
    { op: 'set_marks', shotId: 'sh1', entityId: 'army', marks: [{ time: 0, x: 0, z: -32, gait: 'walk' }, { time: 2, x: 0, z: -29.5, gait: 'walk' }] },
    { op: 'set_marks', shotId: 'sh1', entityId: 'dragon', marks: [{ time: 0, x: -4, z: -26, y: 11, gait: 'run' }, { time: 2, x: 3, z: -12, y: 8, gait: 'run' }] },
    { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 2.4, z: 12, lookAt: { x: 0, y: 4, z: -8 }, focalLengthMm: 24 } },
  ]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
}

/**
 * Two who fade at once, one before the other, and nothing else: a car that points at the camera and
 * somebody beside its boot, who is seen through it. Laid in another order, that one is missing.
 */
function through(isDeeThere = true): LayoutDoc {
  const result = applyLayoutOps(createLayoutDoc({ docId: 'through', name: 'Through' }), [
    { op: 'add_entity', sceneId: 'sc1', entityId: 'car', assetId: 'vehicle.sedan', x: 0, z: 0, headingDeg: 180, label: 'Car', color: '#f2c14e' },
    ...(isDeeThere ? [{ op: 'add_entity', sceneId: 'sc1', entityId: 'dee', assetId: 'person.actor', x: 0.9, z: -1.6, headingDeg: 180, label: 'Dee', color: '#23235b' }] : []),
    { op: 'update_shot', shotId: 'sh1', durationS: 2 },
    ...(isDeeThere ? ['car', 'dee'] : ['car']).map((entityId) => ({ op: 'set_presence', entityId, spans: [{ fromS: 0, toS: 1.8, fadeOutS: 1.6 }] })),
    { op: 'set_camera', shotId: 'sh1', mark: { x: 0.4, y: 1.4, z: 6, lookAt: { x: 0.6, y: 0.9, z: -1 }, focalLengthMm: 75 } },
  ]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
}

/** The server's clip, written as the server writes it. */
async function serverClip(doc: LayoutDoc, shotId: string, file: string) {
  const { plan, frames } = scriptOfShot(doc, shotId);
  const painter = new LayoutClipPainter(doc, plan);
  const encoder = spawn(FFMPEG, layoutClipEncoderArgs(plan, file), { stdio: ['pipe', 'ignore', 'inherit'] });
  const closed = once(encoder, 'close');
  for (const frame of frames) if (!encoder.stdin.write(painter.draw(frame))) await once(encoder.stdin, 'drain');
  encoder.stdin.end();
  expect((await closed)[0]).toBe(0);
  return plan;
}

/** The studio's own, made as it makes one for an agent; null where this browser has no encoder. */
async function studioClip(page: Page, doc: LayoutDoc, sceneId: string, shotId: string): Promise<Buffer | null> {
  const made = await askStudio(page, async (studio, given) => {
    studio.setState({ doc: given.doc, sceneId: given.sceneId, shotId: given.shotId, playing: false, selection: null });
    await studio.deliver.start(given.plan);
    const { phase, clip: made } = studio.state().deliver;
    if (phase !== 'ready' || !made) return { phase, base64: null };
    // The very file its Download gives.
    const clip = await (await fetch(made.url)).blob();
    const url = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.readAsDataURL(clip);
    });
    return { phase, base64: url.slice(url.indexOf(',') + 1) };
  }, { doc, sceneId, shotId, plan: { ...scriptOfShot(doc, shotId).plan } });
  if (made.phase === 'unsupported') return null;
  expect(made.phase).toBe('ready');
  return Buffer.from(made.base64!, 'base64');
}

/** Each frame of a file in turn, three bytes a pixel, held one at a time: a clip's are a gigabyte together. */
async function* framesOf(file: string, size: number): AsyncGenerator<Buffer> {
  const exact = 'scale=out_range=full:flags=accurate_rnd+full_chroma_int+full_chroma_inp+bicubic';
  const decoder = spawn(FFMPEG, ['-v', 'error', '-i', file, '-vf', exact, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-fps_mode', 'passthrough', 'pipe:1'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let held: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of decoder.stdout as AsyncIterable<Buffer>) {
    held.push(chunk);
    bytes += chunk.length;
    if (bytes < size) continue;
    let all = Buffer.concat(held);
    for (; all.length >= size; all = all.subarray(size)) yield all.subarray(0, size);
    held = [all];
    bytes = all.length;
  }
}

function apart(one: Buffer, other: Buffer): number {
  let total = 0;
  for (let index = 0; index < one.length; index++) total += Math.abs(one[index]! - other[index]!);
  return total / one.length;
}

/** What a file says of itself, and when each of its frames is shown, in seconds. */
function readFile(file: string) {
  const said = String(spawnSync(FFMPEG, ['-hide_banner', '-i', file, '-vf', 'showinfo', '-f', 'null', '-'], { maxBuffer: 1 << 28 }).stderr);
  const [, codec, pixels, size] = /Video: (\w+)[^\n]*?, (yuv\w+)[^\n]*?, (\d+x\d+)/u.exec(said) ?? [];
  const [, hours, minutes, seconds] = /Duration: (\d+):(\d+):([\d.]+)/u.exec(said) ?? [];
  return {
    facts: { codec, pixels, size, rate: /([\d.]+) fps/u.exec(said)?.[1], sound: said.includes('Audio:') },
    durationS: Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds),
    times: [...said.matchAll(/pts_time:\s*([\d.]+)/gu)].map((match) => Number(match[1])),
  };
}

test('a clip made on the server is the clip the studio makes, frame for frame', async ({ page }, info) => {
  const docs: Record<string, LayoutDoc> = { walk: walk(), goes: goes(), sizes: sizes(), through: through(), ...(EXTRA_DOCS ? JSON.parse(fs.readFileSync(EXTRA_DOCS, 'utf8')) : {}) };
  test.setTimeout(EXTRA_DOCS ? 900_000 : 360_000);
  await page.context().addCookies([{ name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' }]);
  await page.goto('/create-layout?new=sample', { timeout: 0 });
  await expect(page.locator('canvas[data-layout-studio-canvas][data-ready="true"]')).toBeVisible({ timeout: 90_000 });
  await studioHandle(page);
  await page.getByRole('radio', { name: 'Deliver' }).click();
  await expect(page.locator('canvas[data-layout-studio-clip-canvas]')).toBeVisible();

  const folder = KEEP_DIR ?? info.outputPath('clips');
  fs.mkdirSync(folder, { recursive: true });
  const numbers: string[] = [];
  for (const [name, doc] of Object.entries(docs)) {
    const scene = doc.scenes[0]!;
    const shotId = scene.shots[0]!.id;
    const [ours, theirs] = [path.join(folder, `${name}-server.mp4`), path.join(folder, `${name}-studio.mp4`)];
    const plan = await serverClip(doc, shotId, ours);
    const studio = await studioClip(page, doc, scene.id, shotId);
    if (!studio) {
      test.skip(true, 'This browser has no H.264 encoder: there was no studio clip to compare.');
      return;
    }
    fs.writeFileSync(theirs, studio);

    const [server, wanted] = [readFile(ours), readFile(theirs)];
    expect(server.facts, name).toEqual({ codec: 'h264', pixels: 'yuv420p', size: `${plan.width}x${plan.height}`, rate: String(plan.fps), sound: false });
    expect(server.facts, name).toEqual(wanted.facts);
    expect(Math.abs(server.durationS - wanted.durationS), name).toBeLessThan(1 / plan.fps);
    expect(server.times, name).toHaveLength(plan.frameCount);
    expect(wanted.times, name).toHaveLength(plan.frameCount);
    expect(Math.max(...server.times.map((time, index) => Math.abs(time - wanted.times[index]!))), name).toBeLessThan(0.002);

    const size = plan.width * plan.height * 3;
    const other = framesOf(theirs, size);
    const same: number[] = [];
    /** Each of the server's frames against the studio's of half a second before, for the check on the check. */
    const late: number[] = [];
    const before: Buffer[] = [];
    for await (const frame of framesOf(ours, size)) {
      const match = await other.next();
      if (match.done) break;
      same.push(apart(frame, match.value));
      before.push(Buffer.from(match.value));
      if (before.length > plan.fps / 2) late.push(apart(frame, before.shift()!));
    }
    await other.return(undefined);
    expect(same, name).toHaveLength(plan.frameCount);
    const worst = Math.max(...same);
    const sorted = [...same].sort((a, b) => a - b);
    numbers.push(`${name}: ${plan.frameCount} frames, ${plan.width} x ${plan.height}, difference of 255: median ${sorted[sorted.length >> 1]!.toFixed(2)}, worst ${worst.toFixed(2)} (frame ${same.indexOf(worst)}); half a second apart: median ${[...late].sort((a, b) => a - b)[late.length >> 1]!.toFixed(2)}; bytes: server ${fs.statSync(ours).size}, studio ${studio.length}`);
    if (KEEP_DIR) fs.writeFileSync(path.join(KEEP_DIR, 'numbers.txt'), `${numbers.join('\n')}\n`);
    expect(worst, `${name}, frame ${same.indexOf(worst)}`).toBeLessThan(FRAME_ERROR);
    // Frames that are not each other's are told apart, so a clip that lagged would fail.
    if (name === 'walk') expect([...late].sort((a, b) => a - b)[late.length >> 1]!).toBeGreaterThan(worst * 2);
    // And one who is lost behind the car would be seen to be missing.
    if (name === 'through') {
      const [both, carAlone] = [doc, through(false)].map((one) => Buffer.from(new LayoutClipPainter(one, plan).draw({ shotId, time: 1 })));
      expect(apart(both!, carAlone!)).toBeGreaterThan(FRAME_ERROR * 2);
    }
  }
  console.log(numbers.join('\n'));
});
