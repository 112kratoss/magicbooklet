import 'server-only';

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import sharp from '@/lib/image-decoder';
import { LayoutClipPainter, layoutClipEncoderArgs, scriptOfShot, type LayoutClipFrame } from '@/lib/layout-clip-render';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import type { LayoutExportPlan } from '@/lib/layout-export-plan';
import { PictureOverBudget } from '@/lib/layout-picture-raster';
import { mediaEncoderCommand } from '@/lib/media-encoder-limit';
import { createMediaScratchWorkspace } from '@/lib/staging-workspace';
import { getFfmpegPath } from '@/lib/video-poster';

/**
 * The clip was not finished by its deadline, whoever asked for it no longer holds the request, or a
 * frame of it is more than this server draws. Nothing of it is kept.
 */
export class LayoutClipStopped extends Error {
  constructor(readonly why: 'out_of_time' | 'lost' | 'too_heavy') {
    super(`The layout clip was stopped: ${why}.`);
    this.name = 'LayoutClipStopped';
  }
}

/**
 * How long the encoder may take over one frame, and over the end of the file once it has them all. It
 * takes a few hundredths of a second: one that is stuck would hold the wait until the platform ends
 * the whole function, with nothing said.
 */
const ENCODER_WAIT_MS = 30_000;

export interface MadeLayoutClip {
  plan: LayoutExportPlan;
  sceneId: string;
  clip: Buffer;
  firstFrame: Buffer;
  lastFrame: Buffer;
}

/**
 * Draws a shot's clip and its two stills. `mayGoOn` is asked before every frame, and after the last,
 * whether to stop: the clip is whole or it is not there at all.
 */
export async function makeLayoutClip({
  doc,
  shotId,
  mayGoOn,
  encoderWaitMs = ENCODER_WAIT_MS,
}: {
  doc: LayoutDoc;
  shotId: string;
  mayGoOn: () => Promise<'yes' | LayoutClipStopped['why']>;
  encoderWaitMs?: number;
}): Promise<MadeLayoutClip> {
  const { plan, sceneId, frames, end } = scriptOfShot(doc, shotId);
  const painter = new LayoutClipPainter(doc, plan);
  const draw = (frame: LayoutClipFrame): Uint8Array => {
    try {
      return painter.draw(frame);
    } catch (error) {
      throw error instanceof PictureOverBudget ? new LayoutClipStopped('too_heavy') : error;
    }
  };
  // Before the rest: too heavy at its end is known now, not once every frame is made.
  const lastFrame = draw(end);
  // A quarter over what the encoder may write at its ceiling, in whole KiB.
  const maxBytes = Math.ceil((plan.bitrate / 8) * plan.durationS * 1.25 / 1024) * 1024 + 1024 * 1024;
  const workspace = await createMediaScratchWorkspace(maxBytes);
  try {
    const output = path.join(workspace.mediaDirectory, 'clip.mp4');
    const command = await mediaEncoderCommand(getFfmpegPath(), layoutClipEncoderArgs(plan, output), maxBytes);
    const encoder = spawn(command.executable, command.args, { stdio: ['pipe', 'ignore', 'pipe', workspace.readerLeaseFd] });
    const said: Buffer[] = [];
    encoder.stderr!.on('data', (chunk: Buffer) => said.push(chunk));
    let broken: Error | null = null;
    encoder.on('error', (error) => { broken = error; });
    // An encoder that ends early closes its input under the writer: its own words say why.
    encoder.stdin!.on('error', () => {});
    const closed = new Promise<number | null>((resolve) => encoder.on('close', resolve));
    let over = false;
    void closed.then(() => { over = true; });
    const waitedFor = async <T>(what: Promise<T>): Promise<T> => {
      const timer = setTimeout(() => {
        broken ??= new Error(`ffmpeg did nothing for ${encoderWaitMs} ms.`);
        encoder.kill('SIGKILL');
      }, encoderWaitMs);
      try {
        return await what;
      } finally {
        clearTimeout(timer);
      }
    };

    let firstFrame: Uint8Array | null = null;
    try {
      for (const frame of frames) {
        const answer = await mayGoOn();
        if (answer !== 'yes') throw new LayoutClipStopped(answer);
        if (over || broken) break;
        const rgb = draw(frame);
        firstFrame ??= rgb;
        if (!encoder.stdin!.write(rgb)) await waitedFor(Promise.race([once(encoder.stdin!, 'drain').catch(() => {}), closed]));
      }
      encoder.stdin!.end();
      const code = await waitedFor(closed);
      if (broken) throw broken;
      if (code !== 0) throw new Error(`ffmpeg exited with code ${code ?? 'unknown'}: ${Buffer.concat(said).toString('utf8').slice(-2000)}`);
    } catch (error) {
      encoder.kill('SIGKILL');
      // The encoder holds the workspace's lease until it is gone.
      await closed;
      throw error;
    }

    const answer = await mayGoOn();
    if (answer !== 'yes') throw new LayoutClipStopped(answer);
    if ((await stat(output)).size >= maxBytes) throw new Error('The layout clip reached its size limit.');
    const still = (rgb: Uint8Array) => sharp(rgb, { raw: { width: plan.width, height: plan.height, channels: 3 } }).png().toBuffer();
    return { plan, sceneId, clip: await readFile(output), firstFrame: await still(firstFrame!), lastFrame: await still(lastFrame) };
  } finally {
    await workspace.cleanup();
  }
}
