// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import sharp from 'sharp';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { LayoutClipStopped, makeLayoutClip } from '@/lib/layout-clip-make';
import { LayoutClipPainter, estimateLayoutClipMs, layoutClipEncoderArgs, scriptOfShot } from '@/lib/layout-clip-render';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { layoutFrameTime, planLayoutExport } from '@/lib/layout-export-plan';
import { applyLayoutOps } from '@/lib/layout-ops';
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

  it('are timed by a few of them, the first of which builds the models, with a turn for others after each', async () => {
    const doc = made(5);
    const times = [900, 40, 60, 50, 45];
    let clock = 0;
    let calls = 0;
    // Asked before and after each frame: the clock moves in between.
    let turns = 0;
    const count = setInterval(() => turns++, 0);
    const ms = await estimateLayoutClipMs(doc, 'sh1', 5, () => (calls++ % 2 ? (clock += times.shift()!) : clock));
    clearInterval(count);
    expect(ms).toBeCloseTo(50 * 120 * 1.15, 5);
    expect(turns).toBeGreaterThanOrEqual(3);
  });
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
    const left = () => { try { return readdirSync(path.join(os.tmpdir(), STAGING_ROOT_NAME)).filter((name) => name.startsWith('item2-')).length; } catch { return 0; } };
    const before = left();
    for (const [at, why] of [[0, 'out_of_time'], [5, 'lost'], [12, 'out_of_time']] as const) {
      let asked = 0;
      const mayGoOn = vi.fn(async () => (asked++ >= at ? why : 'yes' as const));
      const stopped = await makeLayoutClip({ doc, shotId: 'sh1', mayGoOn }).catch((error: unknown) => error);
      expect(stopped).toBeInstanceOf(LayoutClipStopped);
      expect(stopped).toMatchObject({ why });
      expect(mayGoOn).toHaveBeenCalledTimes(at + 1);
    }
    expect(left()).toBeLessThanOrEqual(before);
  }, 60_000);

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
