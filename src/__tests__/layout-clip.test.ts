// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import sharp from 'sharp';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { LayoutClipStopped, makeLayoutClip } from '@/lib/layout-clip-make';
import { LAYOUT_CLIP_FRAME_WORK, LayoutClipPainter, estimateLayoutClipMs, layoutClipEncoderArgs, scriptOfShot } from '@/lib/layout-clip-render';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { layoutFrameTime, planLayoutExport } from '@/lib/layout-export-plan';
import { applyLayoutOps } from '@/lib/layout-ops';
import { PictureOverBudget } from '@/lib/layout-picture-raster';
import { PictureStage } from '@/lib/layout-picture-stage';
import { STAGING_ROOT_NAME } from '@/lib/staging-workspace';
import { getFfmpegPath } from '@/lib/video-poster';
import { probeVideoFile } from '@/lib/video-rendition';

const folder = mkdtempSync(path.join(os.tmpdir(), 'layout-clip-test-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

function made(durationS = 1, more: Record<string, unknown>[] = []): LayoutDoc {
  const result = applyLayoutOps(createLayoutDoc({ docId: 'clip', name: 'Clip' }), [
    { op: 'add_entity', sceneId: 'sc1', entityId: 'ball', assetId: 'prim.cube', x: -2, z: 0, label: 'Ball', color: '#ff0000' },
    { op: 'update_shot', shotId: 'sh1', durationS },
    { op: 'set_marks', shotId: 'sh1', entityId: 'ball', marks: [{ time: 0, x: -2, z: 0 }, { time: durationS, x: 2, z: 0 }] },
    { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.5, z: 9, lookAt: { x: 0, y: 0.5, z: 0 }, focalLengthMm: 35 } },
    ...more,
  ]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
}
const goOn = async () => 'yes' as const;

/** Every frame of a clip as three bytes a pixel. Read exactly: ffmpeg's quick conversion is itself four levels off in red. */
function framesOf(file: string, { width, height }: { width: number; height: number }): Buffer[] {
  const { stdout, status, stderr } = spawnSync(getFfmpegPath(), ['-v', 'error', '-i', file, '-vf', 'scale=in_color_matrix=bt709:in_range=tv:out_range=full:flags=accurate_rnd+full_chroma_int+full_chroma_inp+bicubic', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-fps_mode', 'passthrough', 'pipe:1'], { maxBuffer: 1 << 30 });
  if (status !== 0) throw new Error(String(stderr));
  const size = width * height * 3;
  return Array.from({ length: stdout.length / size }, (_, index) => stdout.subarray(index * size, (index + 1) * size));
}
const apart = (one: Uint8Array, other: Uint8Array): number => {
  let total = 0;
  for (let index = 0; index < one.length; index++) total += Math.abs(one[index]! - other[index]!);
  return total / one.length;
};

describe('the frames of a clip', () => {
  it('are the studio’s export’s: as many, at the same moments, and the still of the end is the shot’s own', () => {
    const doc = made(2.5, [{ op: 'update_shot', shotId: 'sh1', fps: 30 }]);
    const shot = doc.scenes[0]!.shots[0]!;
    const { plan, frames, end, sceneId } = scriptOfShot(doc, 'sh1');
    expect(plan).toEqual(planLayoutExport(shot));
    expect(frames).toHaveLength(75);
    expect(frames.map(({ time }) => time)).toEqual(frames.map((_, index) => layoutFrameTime(plan, index)));
    expect([end.time, sceneId]).toEqual([2.5, 'sc1']);
    expect(() => scriptOfShot(doc, 'sh9')).toThrow(/no such shot/u);
  });

  it('are drawn from any shots in any order, each as it is by itself', () => {
    const doc = made(2, [{ op: 'create_shot', sceneId: 'sc1', shotId: 'sh2', durationS: 2 }, { op: 'set_camera', shotId: 'sh2', mark: { x: 6, y: 2, z: 4, lookAt: { x: 0, y: 0.5, z: 0 }, focalLengthMm: 35 } }]);
    const size = { width: 160, height: 90 };
    const alone = (shotId: string, time: number) => Buffer.from(new LayoutClipPainter(doc, size).draw({ shotId, time }));
    const painter = new LayoutClipPainter(doc, size);
    for (const [shotId, time] of [['sh1', 1.5], ['sh2', 0], ['sh2', 1], ['sh1', 0.5], ['sh1', 0]] as const) {
      expect(Buffer.from(painter.draw({ shotId, time })).equals(alone(shotId, time)), `${shotId} at ${time}`).toBe(true);
    }
    expect(alone('sh1', 0).equals(alone('sh2', 0))).toBe(false);
  });

  it('have as much snow as the studio’s, where a picture has less, and whoever fades is half there', () => {
    const doc = made(2, [
      { op: 'set_effect', sceneId: 'sc1', effectId: 'flakes', kind: 'snow', strength: 1 },
      { op: 'set_presence', entityId: 'ball', spans: [{ fromS: 1, fadeInS: 1 }] },
    ]);
    const size = { width: 320, height: 180 };
    const { scenes: [scene] } = doc;
    const picture = new PictureStage(scene!, scene!.shots[0]!).frameAt(0.5, { ...size, coverage: false }).rgb;
    const clear = new PictureStage({ ...scene!, effects: [] }, scene!.shots[0]!).frameAt(0.5, { ...size, coverage: false }).rgb;
    const painter = new LayoutClipPainter(doc, size);
    expect(apart(painter.draw({ shotId: 'sh1', time: 0.5 }), clear)).toBeGreaterThan(apart(picture, clear) * 2);
    // The ball is red and the background is not: the reddest pixel says how much there is of it.
    const red = (time: number) => {
      const rgb = new LayoutClipPainter(made(2, [{ op: 'set_presence', entityId: 'ball', spans: [{ fromS: 1, fadeInS: 1 }] }]), size).draw({ shotId: 'sh1', time });
      let most = 0;
      for (let at = 0; at < rgb.length; at += 3) most = Math.max(most, rgb[at]! - rgb[at + 1]!);
      return most;
    };
    const [none, half, all] = [red(0.5), red(1.5), red(2)];
    expect(half).toBeGreaterThan(none + (all - none) * 0.3);
    expect(half).toBeLessThan(none + (all - none) * 0.7);
  });

  it('are timed by the mean of a few of them, to the shot’s last fifth, after one that builds the models, with a turn for others after each', async () => {
    const doc = made(5);
    const draw = vi.spyOn(LayoutClipPainter.prototype, 'draw');
    const estimate = async (...times: number[]) => {
      let clock = 0;
      let calls = 0;
      // Asked before and after each frame: the clock moves in between.
      return estimateLayoutClipMs(doc, 'sh1', 5, () => (calls++ % 2 ? (clock += times.shift()!) : clock));
    };
    try {
      let turns = 0;
      const count = setInterval(() => turns++, 0);
      expect(await estimate(900, 40, 60, 50, 45, 55)).toBeCloseTo(50 * 120 * 1.15, 5);
      clearInterval(count);
      expect(turns).toBeGreaterThanOrEqual(3);
      const at = draw.mock.calls.map(([frame]) => frame.time);
      // The clip's last still, then five spread over the shot.
      expect(at[0]).toBe(5);
      expect(at).toHaveLength(6);
      expect(Math.max(...at.slice(1))).toBeGreaterThanOrEqual(4);
      // Light for its first three fifths and a crowd after: the middle one would say 60.
      expect(await estimate(900, 60, 60, 60, 400, 400)).toBeCloseTo(196 * 120 * 1.15, 5);
    } finally {
      draw.mockRestore();
    }
  });
});

describe('what a clip is promised by, where effects come and go', () => {
  const effect = (effectId: string, kind: string, more: Record<string, unknown>) => ({ op: 'set_effect', sceneId: 'sc1', effectId, kind, ...more });
  const near = (z: number) => ({ op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z, lookAt: { x: 0, y: 1.2, z: 0 }, focalLengthMm: 24 } });
  const booms = (count: number, sizeM: number, startS: number) => Array.from({ length: count }, (_, i) => effect(`b${i}`, 'explosion', { at: { x: i - (count - 1) / 2, z: 0 }, startS, sizeM, strength: 1 }));

  it('is a studio’s from the beginning where a burst by the camera is more than a frame may be, though it is over in a moment', async () => {
    for (const [doc, isHere] of [
      [made(8, [near(4), ...booms(4, 5, 3)]), false],
      [made(10, [near(4), ...booms(1, 10, 2)]), false],
      [made(8, [near(7), ...booms(2, 10, 3)]), false],
      [made(10, [near(8), ...booms(1, 5, 2)]), true],
      [made(8, [near(9), ...booms(4, 3, 3)]), true],
    ] as const) {
      const isPromised = (await estimateLayoutClipMs(doc, 'sh1')) !== Infinity;
      expect(isPromised).toBe(isHere);
      if (!isPromised) continue;
      // What is promised is kept: no frame of it is past the limit.
      const { plan, frames } = scriptOfShot(doc, 'sh1');
      const painter = new LayoutClipPainter(doc, plan);
      expect(Math.max(...frames.map((frame) => painter.workOf(frame)))).toBeLessThan(LAYOUT_CLIP_FRAME_WORK);
    }
  }, 60_000);

  it('counts every storm for as long as it lasts, wherever it falls', async () => {
    const storms = [6.5, 18.5, 30.5, 42.5];
    const doc = made(60, [near(8), ...storms.flatMap((startS, i) => [effect(`r${i}`, 'rain', { startS, lengthS: 11 }), effect(`f${i}`, 'fog', { startS, lengthS: 11 })])]);
    // A clock that goes by what is drawn: 200 ms for a frame in a storm, 50 for any other.
    let clock = 0;
    const draw = vi.spyOn(LayoutClipPainter.prototype, 'draw').mockImplementation(({ time }) => {
      clock += storms.some((start) => time >= start && time < start + 11) ? 200 : 50;
      return new Uint8Array(0);
    });
    try {
      const promised = await estimateLayoutClipMs(doc, 'sh1', 5, () => clock);
      const whole = (44 * 200 + 16 * 50) * 24;
      // The second between two storms is counted with them: a little too much, never too little.
      expect(promised / 1.15 / whole).toBeGreaterThanOrEqual(1);
      expect(promised / 1.15 / whole).toBeLessThan(1.1);
      // From a handful of frames.
      expect(draw.mock.calls.length).toBeLessThanOrEqual(8);
    } finally {
      draw.mockRestore();
    }
  });

  it('says what a frame is of work without drawing it, and the same as drawing it does', () => {
    const doc = made(4, [near(6), ...booms(2, 3, 1), effect('f', 'fog', {}), { op: 'set_presence', entityId: 'ball', spans: [{ fromS: 0, toS: 3, fadeOutS: 2 }] }]);
    const size = { width: 320, height: 180 };
    const painter = new LayoutClipPainter(doc, size);
    for (const time of [0.5, 1.4, 2.5]) {
      const { work } = new PictureStage(doc.scenes[0]!, doc.scenes[0]!.shots[0]!, undefined, 'clip').frameAt(time, { ...size, coverage: false });
      expect(painter.workOf({ shotId: 'sh1', time })).toBe(work);
    }
  });
});

describe('a clip too heavy for this server', () => {
  /** Clouds one in another round the camera, which drives into them: the first frame is an ordinary one. */
  const far = { x: 0, y: 1.5, z: 60, panDeg: 180, tiltDeg: 0, focalLengthMm: 35 };
  const clouds = (z: number, at = 1) => made(1, [
    ...Array.from({ length: 30 }, (_, index) => ({ op: 'add_entity', sceneId: 'sc1', entityId: `c${index}`, assetId: 'prop.cloud', x: 0, z: 0, scale: 4 })),
    { op: 'set_camera_marks', shotId: 'sh1', marks: [{ time: 0, x: 0, y: 1.5, z, panDeg: 180, tiltDeg: 0, focalLengthMm: 35 }, { time: at, x: 0, y: 17, z: 0, panDeg: 180, tiltDeg: 0, focalLengthMm: 35 }, ...(at < 1 ? [{ time: 1, ...far }] : [])] },
  ]);

  it('is a studio’s to draw: no frame is drawn past its limit, or coarser than the studio’s', async () => {
    const doc = clouds(0);
    expect(() => new LayoutClipPainter(doc, { width: 1280, height: 720 }).draw({ shotId: 'sh1', time: 1 })).toThrow(PictureOverBudget);
    expect(await estimateLayoutClipMs(doc, 'sh1')).toBe(Infinity);
    // An ordinary full set is far under the limit, and as fine as the studio draws it.
    const full = made(1, [{ op: 'set_environment', sceneId: 'sc1', kit: 'env.forest' }, ...Array.from({ length: 38 }, (_, index) => ({ op: 'add_entity', sceneId: 'sc1', entityId: `p${index}`, assetId: 'person.man', x: (index % 10) - 5, z: -Math.floor(index / 10) * 2 }))]);
    const frame = new PictureStage(full.scenes[0]!, full.scenes[0]!.shots[0]!).frameAt(0, { width: 1280, height: 720, coverage: false });
    expect(frame.coarse).toBe(false);
    expect(frame.work).toBeLessThan(LAYOUT_CLIP_FRAME_WORK / 2);
  });

  it('nor is the largest crowd a scene may hold, before a city, with a giant and what is built', async () => {
    const crowd = (entityId: string, count: number, x: number, z: number) => ({ op: 'add_crowd', sceneId: 'sc1', entityId, count, x, z, doing: 'cheer' });
    const doc = made(1, [
      { op: 'set_environment', sceneId: 'sc1', kit: 'env.openGround', widthM: 400, depthM: 400, surface: 'grass', backdrop: 'city' },
      ...[-1, 0, 1].map((side) => crowd(`mob${side + 1}`, 600, side * 22, -14)), crowd('front', 200, 0, 2),
      { op: 'add_entity', sceneId: 'sc1', entityId: 'titan', assetId: 'animal.giant', x: 0, z: -50, heightM: 30 },
      { op: 'build_object', sceneId: 'sc1', entityId: 'tower', x: 20, z: -40, parts: Array.from({ length: 24 }, (_, index) => ({ shape: 'cylinder', y: index, size: { x: 5, y: 1, z: 5 } })) },
      { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 6, z: 22, lookAt: { x: 0, y: 4, z: -14 }, focalLengthMm: 20 } },
    ]);
    const { width, height } = scriptOfShot(doc, 'sh1').plan;
    const stage = new PictureStage(doc.scenes[0]!, doc.scenes[0]!.shots[0]!);
    const { subjects } = stage.frameAt(0.5, { width: 320, height: 180, samples: 1 });
    for (const id of ['mob0', 'mob1', 'mob2', 'front', 'titan', 'tower']) expect(subjects.get(id)!.covers, id).toBeGreaterThan(0.001);
    expect(stage.frameAt(0.5, { width, height, coverage: false }).work).toBeLessThan(LAYOUT_CLIP_FRAME_WORK * 0.6);
    // Its time is told from frames of its own, crowds and all, and never as without end.
    expect(await estimateLayoutClipMs(doc, 'sh1', 1)).toBeLessThan(Infinity);
  });

  it.each([
    ['2,000 people of four crowds', Array.from({ length: 4 }, (_, index) => ({ op: 'add_crowd', sceneId: 'sc1', entityId: `mob${index}`, count: 500, x: (index % 2) * 24 - 12, z: -8 - Math.floor(index / 2) * 22, doing: 'cheer' }))],
    ['forty things of 24 parts each', Array.from({ length: 39 }, (_, index) => ({ op: 'build_object', sceneId: 'sc1', entityId: `tower${index}`, x: (index % 8) * 3 - 10.5, z: -Math.floor(index / 8) * 3 - 2, parts: Array.from({ length: 24 }, (_none, part) => ({ shape: (['cylinder', 'sphere', 'ring', 'cone'] as const)[part % 4], size: { x: 1.6, y: 0.5, z: 1.6 }, y: part * 0.4 })) }))],
  ] as const)('takes the time of %s to draw them, and is told so', async (_, things) => {
    // The mean of three goes, since both are timed as they are drawn.
    const timed = async (doc: LayoutDoc) => [await estimateLayoutClipMs(doc, 'sh1', 3), await estimateLayoutClipMs(doc, 'sh1', 3), await estimateLayoutClipMs(doc, 'sh1', 3)].sort((one, other) => one - other)[1]!;
    const [bare, full] = [made(1), made(1, [...things])];
    const { width, height } = scriptOfShot(full, 'sh1').plan;
    const { work, coarse } = new PictureStage(full.scenes[0]!, full.scenes[0]!.shots[0]!).frameAt(0.5, { width, height, coverage: false });
    expect(coarse).toBe(false);
    expect(work).toBeLessThan(LAYOUT_CLIP_FRAME_WORK * 0.6);
    expect(new LayoutClipPainter(full, { width: 320, height: 180 }).draw({ shotId: 'sh1', time: 0.5 })).not.toEqual(new LayoutClipPainter(bare, { width: 320, height: 180 }).draw({ shotId: 'sh1', time: 0.5 }));
    const [least, told] = [await timed(bare), await timed(full)];
    expect(told).toBeGreaterThan(least * 1.3);
    expect(told).toBeLessThan(Infinity);
  });

  it('is stopped where such a frame comes only in the middle, and nothing of it is kept', async () => {
    const mayGoOn = vi.fn(goOn);
    const stopped = await makeLayoutClip({ doc: clouds(60, 0.5), shotId: 'sh1', mayGoOn }).catch((error: unknown) => error);
    expect(mayGoOn.mock.calls.length).toBeGreaterThan(1);
    expect(stopped).toBeInstanceOf(LayoutClipStopped);
    expect(stopped).toMatchObject({ why: 'too_heavy' });
  }, 60_000);
});

describe('making a clip', () => {
  it('writes every frame, at the shot’s rate, the size the studio exports, and what is drawn is what is seen', async () => {
    const doc = made(1);
    const { plan, clip, firstFrame, lastFrame, sceneId } = await makeLayoutClip({ doc, shotId: 'sh1', mayGoOn: goOn });
    expect([plan.width, plan.height, plan.frameCount, sceneId]).toEqual([1280, 720, 24, 'sc1']);
    const file = path.join(folder, 'whole.mp4');
    writeFileSync(file, clip);
    expect(await probeVideoFile(file)).toMatchObject({ width: 1280, height: 720, durationSeconds: 1, videoCodec: 'h264', pixelFormat: 'yuv420p', frameRate: 24, audioCodec: null });
    // The index is at the front, so it plays before it is all there.
    expect(clip.indexOf('moov')).toBeLessThan(clip.indexOf('mdat'));

    const seen = framesOf(file, plan);
    expect(seen).toHaveLength(24);
    const painter = new LayoutClipPainter(doc, plan);
    for (const index of [0, 7, 23]) expect(apart(seen[index]!, painter.draw({ shotId: 'sh1', time: index / 24 })), `frame ${index}`).toBeLessThan(1);
    // The check can tell one frame from the next.
    expect(apart(seen[7]!, painter.draw({ shotId: 'sh1', time: 10 / 24 }))).toBeGreaterThan(1);

    const bytes = async (png: Buffer) => sharp(png).removeAlpha().raw().toBuffer();
    expect((await bytes(firstFrame)).equals(Buffer.from(painter.draw({ shotId: 'sh1', time: 0 })))).toBe(true);
    expect((await bytes(lastFrame)).equals(Buffer.from(painter.draw({ shotId: 'sh1', time: 1 })))).toBe(true);
  }, 60_000);

  it('is whole or not there: stopped at any frame, or after the last, it hands back nothing and leaves nothing behind', async () => {
    const doc = made(0.5);
    // A place of its own: what is left behind in the shared one is swept by whoever comes next, and would not be seen.
    const scratch = mkdtempSync(path.join(folder, 'scratch-'));
    vi.stubEnv('TMPDIR', scratch);
    for (const [at, why] of [[0, 'out_of_time'], [5, 'lost'], [12, 'out_of_time']] as const) {
      let asked = 0;
      const mayGoOn = vi.fn(async () => (asked++ >= at ? why : 'yes' as const));
      const stopped = await makeLayoutClip({ doc, shotId: 'sh1', mayGoOn }).catch((error: unknown) => error);
      expect(stopped).toBeInstanceOf(LayoutClipStopped);
      expect(stopped).toMatchObject({ why });
      expect(mayGoOn).toHaveBeenCalledTimes(at + 1);
      expect(readdirSync(path.join(scratch, STAGING_ROOT_NAME)).filter((name) => name.startsWith('item'))).toEqual([]);
    }
    vi.unstubAllEnvs();
  }, 60_000);

  it('ends an encoder that takes nothing, in its own time, and says so', async () => {
    const stuck = path.join(folder, 'stuck.sh');
    writeFileSync(stuck, '#!/bin/sh\nexec sleep 25\n');
    chmodSync(stuck, 0o755);
    vi.stubEnv('FFMPEG_PATH', stuck);
    const began = Date.now();
    try {
      await expect(makeLayoutClip({ doc: made(0.5), shotId: 'sh1', mayGoOn: goOn, encoderWaitMs: 500 })).rejects.toThrow('ffmpeg did nothing for 500 ms.');
    } finally {
      vi.unstubAllEnvs();
    }
    expect(Date.now() - began).toBeLessThan(15_000);
  }, 30_000);

  it('draws the shot’s end first, so one too heavy there costs no other frame', async () => {
    const mayGoOn = vi.fn(goOn);
    const frameAt = vi.spyOn(PictureStage.prototype, 'frameAt').mockImplementation(() => { throw new PictureOverBudget(LAYOUT_CLIP_FRAME_WORK + 1); });
    try {
      await expect(makeLayoutClip({ doc: made(0.5), shotId: 'sh1', mayGoOn })).rejects.toMatchObject({ why: 'too_heavy' });
      expect(frameAt.mock.calls.map(([time]) => time)).toEqual([0.5]);
      expect(mayGoOn).not.toHaveBeenCalled();
    } finally {
      frameAt.mockRestore();
    }
  });

  it('says what the encoder said where it fails', async () => {
    vi.stubEnv('FFMPEG_PATH', '/usr/bin/false');
    try {
      await expect(makeLayoutClip({ doc: made(0.5), shotId: 'sh1', mayGoOn: goOn })).rejects.toThrow(/ffmpeg exited with code 1/u);
    } finally {
      vi.unstubAllEnvs();
    }
  }, 30_000);

  it('is held to the studio’s rate, and shows no frame before its time', () => {
    const { plan } = scriptOfShot(made(1), 'sh1');
    const args = layoutClipEncoderArgs(plan, 'out.mp4');
    expect(args[args.indexOf('-maxrate') + 1]).toBe(String(plan.bitrate));
    expect(args[args.indexOf('-bf') + 1]).toBe('0');
    expect(args[args.indexOf('-g') + 1]).toBe('48');
  });
});
