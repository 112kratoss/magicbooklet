// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { cardSource, createVideoEditDoc, type VideoEditDoc, type VideoEditSource } from '@/lib/video-edit-doc';
import { fileSeconds, pictureOnAt } from '@/lib/video-edit-film-files';
import { FilmStopped, joinFilm, makeFilmPiece, type FilmAsked, type FilmFiles } from '@/lib/video-edit-film-make';
import { addLayer, addShots, addSound, setJoin, setSound, trimShot, type NewVisual, type VideoEditChange } from '@/lib/video-edit-ops';
import { getFfmpegPath } from '@/lib/video-poster';

/**
 * The film a server makes of an edit, made for real out of small clips. That it is the picture the page
 * draws and the sound the page mixes was measured against Chrome's own exports (2026-12-31, in the archive's
 * record); here it is held to what a film must be: every picture there, each cut on its own picture, the
 * right colours, and the sound where it belongs.
 */

const id = (last: number) => `00000000-0000-4000-8000-${String(last).padStart(12, '0')}`;
const RED = id(1), BLUE = id(2), TUNE = id(3), SHAPE = id(4), TRAP = id(5);
let directory = '';
let lease = -1;
const files: Record<string, string> = {};

const run = (args: string[]): Buffer => {
  const { status, stdout, stderr } = spawnSync(getFfmpegPath(), ['-hide_banner', '-loglevel', 'error', ...args], { maxBuffer: 100_000_000 });
  if (status !== 0) throw new Error(String(stderr));
  return stdout;
};

beforeAll(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'magicbooklet-film-'));
  const at = (name: string) => path.join(directory, name);
  const HD = ['-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-pix_fmt', 'yuv420p'];
  run(['-f', 'lavfi', '-i', 'color=c=0xd01010:s=160x90:r=24:d=1', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:d=1', ...HD, '-c:a', 'aac', '-shortest', '-y', at('red.mp4')]);
  run(['-f', 'lavfi', '-i', 'color=c=0x1010d0:s=160x90:r=24:d=1', ...HD, '-y', at('blue.mp4')]);
  run(['-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=44100:d=1', '-y', at('tune.wav')]);
  run(['-f', 'lavfi', '-i', 'color=c=0x10d010:s=64x64', '-frames:v', '1', '-y', at('shape.png')]);
  await writeFile(at('trap.mp4'), `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2.0,\n${at('red.mp4')}\n#EXT-X-ENDLIST\n`);
  Object.assign(files, { [RED]: at('red.mp4'), [BLUE]: at('blue.mp4'), [TUNE]: at('tune.wav'), [SHAPE]: at('shape.png'), [TRAP]: at('trap.mp4') });
  lease = openSync(at('red.mp4'), 'r');
});

afterAll(async () => {
  if (lease >= 0) closeSync(lease);
  if (directory) await rm(directory, { recursive: true, force: true });
});

const of = (change: VideoEditChange): VideoEditDoc => {
  if (!change.ok) throw new Error(change.why);
  return change.doc;
};
const clip = (from: string, seconds = 1): NewVisual => ({ media: 'clip', source: { kind: 'creation', id: from }, seconds });
/** How many files are held now. Every one that is taken is let go of, whatever becomes of the film. */
let held = 0;
/** How often a film said that it needs none of its files any more. */
let cleared = 0;
const holdPath = (kept: string | undefined) => {
  if (!kept) throw new Error('That file is not here.');
  held += 1;
  return { path: kept, leaseFd: lease, letGo: () => { held -= 1; } };
};
const filmFiles: FilmFiles = {
  hold: async (source: VideoEditSource) => holdPath(files[source.id]),
  secondsOf: async (source) => {
    const file = holdPath(files[source.id]);
    return fileSeconds(file).finally(file.letGo);
  },
  clear: async () => { cleared += 1; expect(held).toBe(0); },
};
let pieceCount = 0;
/** A film as the server makes it: pieces of so many pictures, or one of them all, and then the join. */
async function make(doc: VideoEditDoc, { every = Infinity, ...more }: Partial<FilmAsked> & { every?: number } = {}) {
  const asked: FilmAsked = { doc, settings: { side: 90, fps: 24 }, files: filmFiles, mayGoOn: () => 'yes', ...more };
  const pieces: string[] = [];
  let next = 0;
  for (let frames = 1; next < frames;) {
    let turns = 0;
    const made = await makeFilmPiece({ ...asked, from: next, isTimeUp: () => (turns += 1) >= every });
    [next, frames] = [made.next, made.size.frames];
    const kept = path.join(directory, `piece-${pieceCount += 1}.mp4`);
    await writeFile(kept, made.piece);
    pieces.push(kept);
  }
  const { size, film } = await joinFilm({ ...asked, pieces: pieces.map((kept) => async () => new Uint8Array(await readFile(kept))) });
  return { size, film, pieces: pieces.length };
}
/** A film's file, decoded: every picture whole, or every sample. */
async function decoded(film: Buffer, args: string[]): Promise<Buffer> {
  const kept = path.join(directory, `decoded-${pieceCount += 1}.mp4`);
  await writeFile(kept, film);
  return run(['-i', kept, ...args, '-']);
}

/** The colour in the middle of every picture of a film, or at another place of it. */
async function coloursOf(film: Buffer, x = 80, y = 45): Promise<number[][]> {
  const kept = path.join(directory, `film-${Math.random().toString(36).slice(2)}.mp4`);
  await writeFile(kept, film);
  const raw = run(['-i', kept, '-vf', `crop=2:2:${x}:${y},scale=1:1:in_color_matrix=bt709:in_range=tv:out_range=full,format=rgb24`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-']);
  return Array.from({ length: raw.length / 3 }, (_, index) => [...raw.subarray(index * 3, index * 3 + 3)]);
}
const near = (colour: number[], wanted: number[]) => colour.every((part, index) => Math.abs(part - wanted[index]) < 12);
const [red, blue, green] = [[0xd0, 0x10, 0x10], [0x10, 0x10, 0xd0], [0x10, 0xd0, 0x10]];

describe('a film made on the server', () => {
  it('has every picture, and each cut on its own', async () => {
    let doc = of(addShots(createVideoEditDoc('Two', '16:9'), [clip(RED), clip(BLUE)], 0));
    // A cut a hair past a whole picture, as every third one is.
    doc = of(trimShot(doc, doc.shots[0].id, { out: 0.667 }));
    const { size, film } = await make(doc);
    expect(size).toMatchObject({ width: 160, height: 90, fps: 24, frames: 40 });
    const colours = await coloursOf(film);
    expect(colours).toHaveLength(40);
    expect(colours.slice(0, 16).every((colour) => near(colour, red))).toBe(true);
    expect(colours.slice(16).every((colour) => near(colour, blue))).toBe(true);
  }, 30_000);

  it('draws one shot into the next, a plain colour, and what lies over the film', async () => {
    let doc = of(addShots(createVideoEditDoc('Three', '16:9'), [clip(RED), clip(BLUE), { media: 'picture', source: cardSource('#10d010'), seconds: 0.5 }], 0));
    doc = of(setJoin(doc, doc.shots[1].id, { kind: 'fade', seconds: 0.5 }));
    doc = of(addLayer(doc, 0, { media: 'picture', source: { kind: 'creation', id: SHAPE }, seconds: 0.25 }));
    doc = { ...doc, layers: doc.layers.map((layer) => ({ ...layer, x: 0.15, y: 0.2, width: 0.2 })) };
    const { film } = await make(doc);
    const colours = await coloursOf(film);
    expect(colours).toHaveLength(48);
    // Half way through the fade both are there.
    expect(near(colours[18], [0x70, 0x10, 0x70])).toBe(true);
    expect(near(colours[30], blue)).toBe(true);
    expect(near(colours[40], green)).toBe(true);
    const corner = await coloursOf(film, 24, 18);
    expect([corner[0], corner[5]].every((colour) => near(colour, green))).toBe(true);
    expect(near(corner[6], red)).toBe(true);
  }, 30_000);

  it('puts each sound where it belongs, as loud as it was set', async () => {
    let doc = of(addShots(createVideoEditDoc('Sound', '16:9'), [clip(RED), clip(BLUE)], 0));
    doc = of(addSound(doc, 1, { role: 'effect', source: { kind: 'creation', id: TUNE }, name: 'Tune', seconds: 1 }));
    doc = of(setSound(doc, doc.sounds[0].id, { volume: 0.5 }));
    const { film } = await make(doc, { settings: { side: 90, fps: 24, loud: false } });
    const kept = path.join(directory, 'sound.mp4');
    await writeFile(kept, film);
    const raw = run(['-i', kept, '-map', '0:a', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-']);
    const samples = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
    /** How much of a tone there is in a part of the film, and how high the part goes. */
    const tone = (hertz: number, from: number, to: number) => {
      let [cos, sin] = [0, 0];
      const part = samples.subarray(from * 48_000, to * 48_000);
      part.forEach((sample, index) => { const turn = (2 * Math.PI * hertz * index) / 48_000; cos += sample * Math.cos(turn); sin += sample * Math.sin(turn); });
      return (2 * Math.hypot(cos, sin)) / part.length;
    };
    // The clip's own 440 for the first second, and the tune at half its height for the next.
    expect(tone(440, 0.1, 0.9)).toBeGreaterThan(0.1);
    expect(tone(880, 0.1, 0.9)).toBeLessThan(0.002);
    expect(tone(880, 1.1, 1.9) / tone(440, 0.1, 0.9)).toBeCloseTo(0.5, 1);
    expect(tone(440, 1.1, 1.9)).toBeLessThan(0.002);
  }, 30_000);

  it('has no sound at all where nothing is heard', async () => {
    const { film } = await make(of(addShots(createVideoEditDoc('Quiet', '16:9'), [clip(BLUE)], 0)));
    const kept = path.join(directory, 'quiet.mp4');
    await writeFile(kept, film);
    const { stderr } = spawnSync(getFfmpegPath(), ['-hide_banner', '-i', kept], { encoding: 'utf8' });
    expect(stderr).toMatch(/Video: h264/);
    expect(stderr).toMatch(/bt709/);
    expect(stderr).not.toMatch(/Audio:/);
  }, 30_000);

  it('is the same film made in many runs as in one: every picture, and the sound across the joins', async () => {
    let doc = of(addShots(createVideoEditDoc('Runs', '16:9'), [clip(RED), clip(BLUE), clip(RED)], 0));
    doc = of(setJoin(doc, doc.shots[1].id, { kind: 'fade', seconds: 0.5 }));
    doc = { ...doc, finish: { grain: 40, edges: 20, faded: 0, bars: false } };
    const before = cleared;
    const [whole, runs] = [await make(doc), await make(doc, { every: 7 })];
    // Its files are let go of before the whole is written: the two together may be more than the disk holds.
    expect(cleared - before).toBe(2);
    expect(whole.pieces).toBe(1);
    expect(runs.pieces).toBeGreaterThan(8);
    expect(runs.size).toEqual(whole.size);
    const RAW = ['-an', '-vf', 'format=rgb24', '-fps_mode', 'passthrough', '-f', 'rawvideo'];
    const [one, other] = [await decoded(whole.film, RAW), await decoded(runs.film, RAW)];
    expect(one.length).toBe(whole.size.frames * 160 * 90 * 3);
    expect(other.length).toBe(one.length);
    let far = 0;
    for (let at = 0; at < one.length; at++) far += Math.abs(one[at] - other[at]);
    // Grain moves with every picture: one lost or shown twice would put it out of step from there on.
    expect(far / one.length).toBeLessThan(3);
    const SOUND = ['-vn', '-f', 's16le'];
    expect((await decoded(runs.film, SOUND)).equals(await decoded(whole.film, SOUND))).toBe(true);
    expect(held).toBe(0);
  }, 30_000);

  it('is whole or not there: it stops when it is told to, and leaves nothing behind', async () => {
    const doc = of(addShots(createVideoEditDoc('Late', '16:9'), [clip(RED), clip(BLUE)], 0));
    let asked = 0;
    await expect(make(doc, { mayGoOn: () => ((asked += 1) > 10 ? 'out_of_time' : 'yes') })).rejects.toMatchObject({ why: 'out_of_time' });
    expect(asked).toBe(11);
    await expect(make(doc, { mayGoOn: () => 'lost' })).rejects.toBeInstanceOf(FilmStopped);
    expect(held).toBe(0);
    // The next film finds room and makes its own: no reader or encoder of the stopped ones holds anything.
    expect((await make(doc)).size.frames).toBe(48);
  }, 30_000);

  it('never follows a playlist that was stored as a clip', async () => {
    const before = (await readdir(directory)).filter((name) => !name.startsWith('piece'));
    await expect(make(of(addShots(createVideoEditDoc('Trap', '16:9'), [clip(TRAP)], 0)))).rejects.toThrow();
    expect((await readdir(directory)).filter((name) => !name.startsWith('piece'))).toEqual(before);
    expect(held).toBe(0);
  }, 30_000);

  it('says so where a file is missing, and makes nothing', async () => {
    await expect(make(of(addShots(createVideoEditDoc('Gone', '16:9'), [clip(id(99))], 0)))).rejects.toThrow('not here');
    expect(held).toBe(0);
  });
});

describe('which picture of a clip is on at a moment', () => {
  const times = Array.from({ length: 24 }, (_, index) => index / 24);

  it('is the last that began, and at the edge of one that one', () => {
    expect(pictureOnAt(times, 0)).toBe(0);
    expect(pictureOnAt(times, 0.5)).toBe(12);
    // An edit's moments are kept to a thousandth: 1/24 is said as 0.042 or as 0.041.
    expect(pictureOnAt(times, 0.041)).toBe(1);
    expect(pictureOnAt(times, 0.039)).toBe(0);
    expect(pictureOnAt(times, 9)).toBe(23);
  });

  it('is the first for a clip that begins later than its file', () => {
    expect(pictureOnAt([0.08, 0.12], 0)).toBe(0);
  });
});
