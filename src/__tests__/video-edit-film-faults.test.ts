// @vitest-environment node
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, closeSync, existsSync, openSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { HLS } from 'mediabunny';

import { createVideoEditDoc, type VideoEditDoc } from '@/lib/video-edit-doc';
import { createMediaScratchWorkspace } from '@/lib/staging-workspace';
import { clearWorkspace, FilmRefusedByFiles, fileSeconds, packedPictures, readClip, readSound } from '@/lib/video-edit-film-files';
import { bytesBrought, joinFilm, makeFilmPiece, type FilmFiles } from '@/lib/video-edit-film-make';
import { FILM_FILE_FORMATS, readFilmCreations } from '@/lib/video-edit-film-sources';
import { planVideoEdit } from '@/lib/video-edit-time';
import { addLayer, addShots, addSound, type NewVisual, type VideoEditChange } from '@/lib/video-edit-ops';
import { getFfmpegPath } from '@/lib/video-poster';

/**
 * The server's films where a file is not what it says, comes late, or breaks off: what the review of
 * 2027-01-01 found. Each of these ended in a film that was wrong and called finished, in a request to
 * somewhere else, or in no film where there could have been one.
 */

const id = (last: number) => `00000000-0000-4000-8000-${String(last).padStart(12, '0')}`;
const USER = '00000000-0000-4000-9000-000000000001';
let directory = '';
let lease = -1;
const at = (name: string) => path.join(directory, name);
const held = (name: string) => ({ path: at(name), leaseFd: lease });
const ffmpeg = (...args: string[]): Buffer => {
  const { status, stdout, stderr } = spawnSync(getFfmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 28 });
  if (status !== 0) throw new Error(String(stderr));
  return stdout;
};
const of = (change: VideoEditChange): VideoEditDoc => {
  if (!change.ok) throw new Error(change.why);
  return change.doc;
};
const clip = (n: number, seconds: number): NewVisual => ({ media: 'clip', source: { kind: 'creation', id: id(n) }, seconds });

beforeAll(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'magicbooklet-film-faults-'));
  // Picture n of each is a flat grey of 8 * n: 30 pictures at 30 a second.
  const GREYS = ['-f', 'lavfi', '-i', "color=c=black:s=64x64:r=30:d=1,format=gray,geq=lum='8*N'"];
  const H264 = ['-c:v', 'libx264', '-crf', '4', '-pix_fmt', 'yuv420p'];
  ffmpeg(...GREYS, ...H264, '-bf', '2', at('plain.mp4'));
  ffmpeg(...GREYS, ...H264, '-bf', '0', '-output_ts_offset', '0.1', at('late.mkv'));
  ffmpeg(...GREYS, '-c:v', 'libvpx-vp9', '-crf', '10', '-b:v', '0', '-pix_fmt', 'yuv420p', '-output_ts_offset', '0.1', at('late.webm'));
  ffmpeg('-f', 'lavfi', '-i', 'color=red:s=64x64:r=30:d=2', '-itsoffset', '0.5', '-f', 'lavfi', '-i', 'sine=f=440:d=1:r=48000', ...H264, '-c:a', 'pcm_s16le', '-output_ts_offset', '0.25', at('late-sound.mkv'));
  ffmpeg('-f', 'lavfi', '-i', 'color=red@0.5:s=64x64:r=30:d=0.5,format=yuva420p', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', at('glass.webm'));
  ffmpeg('-f', 'lavfi', '-i', 'color=red:s=64x64:r=30:d=0.5', ...H264, '-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc', at('bright.mp4'));
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=30:d=2', '-f', 'lavfi', '-i', 'sine=f=440:d=2:r=48000', ...H264, '-c:a', 'aac', at('moving.mp4'));
  ffmpeg('-f', 'lavfi', '-i', 'color=blue:s=3840x2160:r=30:d=0.1', ...H264, '-preset', 'ultrafast', at('large.mp4'));
  lease = openSync(at('plain.mp4'), 'r');
});
afterAll(async () => {
  if (lease >= 0) closeSync(lease);
  if (directory) await rm(directory, { recursive: true, force: true });
});
afterEach(() => { vi.unstubAllEnvs(); });

/** The pictures at these moments, by the number each was made with. */
async function numbersAt(name: string, moments: number[]): Promise<number[]> {
  const pictures = await readClip(held(name), moments);
  const got: number[] = [];
  for (let turn = 0; turn < moments.length; turn++) {
    const { image } = await pictures.next();
    got.push(Math.round((image as unknown as HTMLCanvasElement).getContext('2d')!.getImageData(32, 32, 1, 1).data[0] / 8));
  }
  await pictures.close();
  return got;
}

/** Storage as one address that gives these bytes, whole or in part, whatever they are. */
async function storageOf(bytes: Buffer) {
  const server = createServer((request, response) => {
    const [, from = '0', to = ''] = /bytes=(\d+)-(\d*)/u.exec(request.headers.range ?? '') ?? [];
    const end = to ? Math.min(Number(to), bytes.length - 1) : bytes.length - 1;
    response.writeHead(request.headers.range ? 206 : 200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': end - Number(from) + 1, 'content-range': `bytes ${from}-${end}/${bytes.length}` });
    response.end(bytes.subarray(Number(from), end + 1));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const rows = [{ id: id(1), user_id: USER, output_url: `generated_videos/${USER}/clip.mp4`, status: 'succeeded', category: 'video', moderation_removed_at: null }];
  const query = { select: () => query, eq: async () => ({ data: [], error: null }), in: (column: string) => (column === 'id' ? Promise.resolve({ data: rows, error: null }) : query) };
  const serviceClient = { from: () => query, storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/clip.mp4` }, error: null }) }) } } as never;
  return { creations: await readFilmCreations({ serviceClient, userId: USER, ids: [id(1)] }), close: () => server.close() };
}

describe('a file that names other files', () => {
  it('is none a film reads: no address in it is asked for, from afar or from here', async () => {
    expect(FILM_FILE_FORMATS).not.toContain(HLS);
    const asked: string[] = [];
    const other = createServer((request, response) => { asked.push(request.url!); response.writeHead(404).end(); });
    await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
    const there = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
    const playlist = Buffer.from(`#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-KEY:METHOD=AES-128,URI="${there}/key"\n#EXTINF:2.0,\n${there}/part.ts\n#EXT-X-ENDLIST\n`);
    const { creations, close } = await storageOf(playlist);
    try {
      expect(creations.stateOf(id(1))).toBe('ready');
      await expect(creations.measure(id(1))).rejects.toThrow();
      await expect(creations.picturesASecondOf(id(1))).rejects.toThrow();
      // The same file once it lies in the scratch space, where it could name another one of this machine.
      await writeFile(at('trap.mp4'), `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2.0,\n${at('moving.mp4')}\n#EXT-X-ENDLIST\n`);
      await expect(fileSeconds(held('trap.mp4'))).rejects.toThrow();
      await expect(readClip(held('trap.mp4'), [0])).rejects.toThrow();
      await expect(readSound(held('trap.mp4'), 0, 1, 48_000)).rejects.toThrow();
      expect(asked).toEqual([]);
    } finally {
      other.close();
      close();
    }
  }, 30_000);
});

describe('a clip that begins later than its file', () => {
  it('gives the picture that is on at the moment that is asked for, from its beginning or from within', async () => {
    for (const [name, offset] of [['plain.mp4', 0], ['late.mkv', 0.1], ['late.webm', 0.1]] as const) {
      const moments = [10, 11, 20].map((n) => offset + n / 30 + 0.001);
      expect((await numbersAt(name, [offset, ...moments])).slice(1), name).toEqual([10, 11, 20]);
      expect(await numbersAt(name, moments), name).toEqual([10, 11, 20]);
    }
  }, 30_000);

  it('is heard when its sound begins, and not before', async () => {
    const [left] = (await readSound(held('late-sound.mkv'), 0, 2, 48_000))!;
    const first = left.findIndex((sample) => Math.abs(sample) > 0.01) / 48_000;
    expect(first).toBeGreaterThan(0.74);
    expect(first).toBeLessThan(0.76);
    // And a part of it from within is that part.
    const [part] = (await readSound(held('late-sound.mkv'), 1, 1.5, 48_000))!;
    for (let index = 0; index < part.length; index += 997) expect(part[index]).toBeCloseTo(left[48_000 + index], 4);
  }, 30_000);
});

describe('a sound of half a second in', () => {
  it.each(['click.wav', 'click.mp3', 'click-44.mp3', 'click.m4a', 'click.webm', 'click.flac'])('is heard there from %s, from its beginning and from within', async (name) => {
    if (!existsSync(at('click.wav'))) ffmpeg('-f', 'lavfi', '-i', "aevalsrc='if(between(t,0.5,0.51),0.9,0)':s=48000:d=2", at('click.wav'));
    if (!existsSync(at(name))) ffmpeg('-i', at('click.wav'), ...(name === 'click-44.mp3' ? ['-ar', '44100'] : []), ...(name.endsWith('.webm') ? ['-c:a', 'libopus'] : []), at(name));
    for (const from of [0, 0.3]) {
      const [side] = (await readSound(held(name), from, 1, 48_000))!;
      expect(from + side.findIndex((sample) => Math.abs(sample) > 0.4) / 48_000, String(from)).toBeCloseTo(0.5, 2);
    }
  }, 30_000);
});

describe('a clip this server does not show as the page does', () => {
  it('is known by its header', async () => {
    for (const [name, why] of [['bright.mp4', /HDR/u], ['glass.webm', /see-through/u]] as const) {
      const { creations, close } = await storageOf(await readFile(at(name)));
      try {
        expect((await creations.measure(id(1))).notShownHere, name).toMatch(why);
      } finally {
        close();
      }
    }
  }, 30_000);

  it('is refused, and not shown washed out or on black', async () => {
    for (const name of ['bright.mp4', 'glass.webm']) await expect(readClip(held(name), [0]), name).rejects.toMatchObject({ name: 'FilmRefusedByFiles', why: 'not_made_here' });
  });
});

describe('a film made here', () => {
  let taken = 0;
  const filesOf = (names: Record<string, string>, more: Partial<FilmFiles> = {}): FilmFiles => ({
    hold: async (source) => { taken += 1; return { ...held(names[source.id]), letGo: () => { taken -= 1; } }; },
    secondsOf: async (source) => fileSeconds(held(names[source.id])),
    clear: async () => {},
    ...more,
  });
  const asked = { settings: { side: 90, fps: 30 } as never, mayGoOn: () => 'yes' as const };

  it('does not stand still where the decoder of a clip broke off: it is no film', async () => {
    const doc = of(addShots(createVideoEditDoc('Broken', '16:9'), [clip(1, 2)], 0));
    const files = filesOf({ [id(1)]: 'moving.mp4' });
    expect((await makeFilmPiece({ doc, files, ...asked })).next).toBe(60);
    // Only the clip's decoder is ended, after 12 of its 60 pictures: the encoder is the real one.
    const real = getFfmpegPath();
    await writeFile(at('ended.sh'), `#!/bin/sh\ncase "$*" in *passthrough*) "${real}" "$@" | head -c ${160 * 90 * 4 * 12}; kill -9 $$;; *) exec "${real}" "$@";; esac\n`);
    chmodSync(at('ended.sh'), 0o755);
    vi.stubEnv('FFMPEG_PATH', at('ended.sh'));
    await expect(makeFilmPiece({ doc, files, ...asked })).rejects.toThrow('A clip could not be read');
    expect(taken).toBe(0);
  }, 30_000);

  it('asks nothing of a sound that lies past its end, whose file may be gone', async () => {
    let doc = of(addShots(createVideoEditDoc('Short', '16:9'), [clip(1, 2)], 0));
    doc = of(addSound(doc, 0, { role: 'music', source: { kind: 'creation', id: id(2) }, name: 'Gone', seconds: 1 }));
    doc = { ...doc, sounds: doc.sounds.map((sound) => ({ ...sound, at: 5 })) };
    const measured: string[] = [];
    const files = filesOf({ [id(1)]: 'moving.mp4' }, { secondsOf: async ({ id: one }) => { measured.push(one); if (one === id(2)) throw new Error('gone'); return 2; } });
    expect((await makeFilmPiece({ doc, files, ...asked })).size.frames).toBe(60);
    expect(measured).toEqual([id(1)]);
  }, 30_000);

  it('is not begun on more than there is memory for, whatever is on the screen at once', async () => {
    let doc = of(addShots(createVideoEditDoc('Crowd', '16:9'), [clip(1, 0.1)], 0));
    for (let n = 2; n <= 3; n++) doc = of(addLayer(doc, 0, clip(n, 0.1)));
    const names = { [id(1)]: 'large.mp4', [id(2)]: 'large.mp4', [id(3)]: 'large.mp4' };
    const made = makeFilmPiece({ doc, files: filesOf(names), ...asked });
    await expect(made).rejects.toBeInstanceOf(FilmRefusedByFiles);
    await expect(made).rejects.toMatchObject({ why: 'too_heavy' });
    expect(taken).toBe(0);
    // Two at 4K are what a join has, and there is room for them.
    const two = { ...doc, layers: doc.layers.slice(0, 1) };
    expect((await makeFilmPiece({ doc: two, files: filesOf(names), ...asked })).next).toBe(3);
  }, 30_000);

  it('is refused before its first picture, and not when it comes to what cannot be shown or is too much at once', async () => {
    const doc = of(addShots(createVideoEditDoc('Late', '16:9'), [clip(1, 2), clip(2, 2), clip(3, 2)], 0));
    const looks = (given: Record<string, Partial<{ points: number; notShownHere: string }>>): FilmFiles => filesOf({}, {
      secondsOf: async () => 2, hold: async () => { throw new Error('A file was asked for.'); },
      looksOf: ({ id: one }) => ({ points: 64 * 64, notShownHere: null, ...given[one] }),
    });
    await expect(makeFilmPiece({ doc, files: looks({ [id(3)]: { notShownHere: 'A clip of the film is in HDR.' } }), ...asked })).rejects.toMatchObject({ why: 'not_made_here' });
    const crowded = of(addLayer(of(addLayer(doc, 5, clip(4, 0.5))), 5, clip(5, 0.5)));
    const K4 = { points: 3840 * 2160 };
    await expect(makeFilmPiece({ doc: crowded, files: looks({ [id(3)]: K4, [id(4)]: K4, [id(5)]: K4 }), ...asked })).rejects.toMatchObject({ why: 'too_heavy' });
    // One that begins where the film ends has no picture in it.
    const past = { ...crowded, layers: crowded.layers.slice(0, 1).map((layer) => ({ ...layer, at: 1.999 })) };
    await expect(makeFilmPiece({ doc: past, files: looks({ [id(4)]: { notShownHere: 'A clip of the film is in HDR.' } }), ...asked })).rejects.toThrow('A file was asked for.');
    // Three at 4K one after another are never there together.
    await expect(makeFilmPiece({ doc, files: looks({ [id(1)]: K4, [id(2)]: K4, [id(3)]: K4 }), ...asked })).rejects.toThrow('A file was asked for.');
  }, 30_000);

  it('brings each file once for the sound, however often its clip was cut', async () => {
    const doc = of(addShots(createVideoEditDoc('To and fro', '16:9'), Array.from({ length: 6 }, (_, n) => clip(1 + (n % 2), 1)), 0));
    const names = { [id(1)]: 'moving.mp4', [id(2)]: 'moving.mp4' };
    const files = filesOf(names);
    const { piece } = await makeFilmPiece({ doc, files, ...asked });
    const held: string[] = [];
    const { hold } = files;
    files.hold = (source) => { held.push(source.id); return hold(source); };
    await joinFilm({ doc, files, ...asked, pieces: [async () => piece] });
    expect(held).toEqual([id(1), id(2)]);
    expect(taken).toBe(0);
  }, 30_000);

  it('is not begun where it would bring more here than a film may', async () => {
    const MB = 1_000_000;
    const cutsOf = (clips: number, cuts = 250) => of(addShots(createVideoEditDoc('Cuts', '16:9'), Array.from({ length: cuts }, (_, n) => clip(1 + ((n * 7) % clips), 1)), 0));
    const brought = (doc: VideoEditDoc, each: number, keeps = 120 * MB) => bytesBrought({ plan: planVideoEdit(doc), heard: planVideoEdit(doc), weight: { keeps, bytesOf: () => each } }) / MB;
    // To and fro between two that do not both fit: one of them at every cut, and each once for its sound.
    expect(brought(cutsOf(2), 250 * MB)).toBe(252 * 250);
    // Two that do: twice each, in all.
    expect(brought(cutsOf(2), 50 * MB)).toBe(4 * 50);
    // One clip in forty parts lies here from the first to the last.
    expect(brought(cutsOf(1, 40), 250 * MB)).toBe(2 * 250);

    const files = (each: number) => filesOf({}, { secondsOf: async () => 1, weight: { keeps: 120 * MB, bytesOf: () => each } });
    await expect(makeFilmPiece({ doc: cutsOf(2), files: files(250 * MB), ...asked })).rejects.toMatchObject({ why: 'too_heavy' });
    // Ten of 40 MB, cut 250 times, is a film as people make them: it is begun, and here finds no files.
    expect(brought(cutsOf(10), 40 * MB)).toBeGreaterThan(7_000);
    await expect(makeFilmPiece({ doc: cutsOf(10), files: files(30 * MB), ...asked })).rejects.not.toMatchObject({ why: 'too_heavy' });
    // A later run does not ask: it has pictures to lose.
    await expect(makeFilmPiece({ doc: cutsOf(2), files: files(250 * MB), ...asked, from: 30 })).rejects.not.toMatchObject({ why: 'too_heavy' });
  }, 30_000);

  it('knows what a file weighs from its header', async () => {
    const bytes = await readFile(at('moving.mp4'));
    const { creations, close } = await storageOf(bytes);
    try {
      expect(await creations.measure(id(1))).toEqual({ seconds: expect.closeTo(2, 1), bytes: bytes.length, points: 160 * 90, notShownHere: null });
      expect(await creations.picturesASecondOf(id(1))).toBeCloseTo(30, 0);
    } finally {
      close();
    }
  }, 30_000);

  it('waits for a piece that is long on its way, and does not take its encoder to be stuck', async () => {
    const doc = of(addShots(createVideoEditDoc('Slow', '16:9'), [clip(1, 2)], 0));
    const files = filesOf({ [id(1)]: 'moving.mp4' });
    const { piece } = await makeFilmPiece({ doc, files, ...asked });
    const { film } = await joinFilm({ doc, files, ...asked, writerWaitMs: 2_000, pieces: [async () => { await new Promise((resolve) => setTimeout(resolve, 3_000)); return piece; }] });
    expect(film.length).toBeGreaterThan(piece.length);
  }, 30_000);

  it('is not lost to a workspace that is read for a moment after it was done with', async () => {
    // A program that was given the lease has it for as long as it runs.
    const readFor = async (seconds: number) => {
      const workspace = await createMediaScratchWorkspace(1024);
      await writeFile(path.join(workspace.mediaDirectory, 'piece.mp4'), 'x');
      const reader = spawn('sleep', [String(seconds)], { stdio: ['ignore', 'ignore', 'ignore', workspace.readerLeaseFd] });
      await once(reader, 'spawn');
      return { workspace, folder: path.dirname(workspace.mediaDirectory), ended: once(reader, 'close') };
    };
    const plain = await readFor(0.2);
    await expect(plain.workspace.cleanup()).rejects.toMatchObject({ code: 'EBUSY' });
    await plain.ended;
    await plain.workspace.cleanup();
    const cleared = await readFor(0.2);
    await clearWorkspace(cleared.workspace);
    await expect(stat(cleared.folder)).rejects.toMatchObject({ code: 'ENOENT' });
    // Anything else that goes wrong is said.
    await expect(clearWorkspace({ cleanup: async () => { throw new Error('no disk'); } })).rejects.toThrow('no disk');
    // And one that stays busy is the sweep's.
    await expect(clearWorkspace({ cleanup: async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); } })).resolves.toBeUndefined();
  }, 30_000);

  it('fetches the next sounds while it reads one', async () => {
    const doc = of(addShots(createVideoEditDoc('Cuts', '16:9'), Array.from({ length: 7 }, (_, n) => clip(n + 1, 2)), 0));
    const names = Object.fromEntries(doc.shots.map(({ source }) => [source.id, 'moving.mp4']));
    const coming: string[] = [];
    const held: number[] = [];
    const files = filesOf(names, { coming: ({ id: one }) => { coming.push(one); } });
    const hold = files.hold;
    files.hold = (source) => { held.push(coming.length); return hold(source); };
    const { piece } = await makeFilmPiece({ doc, files, ...asked });
    held.length = 0;
    await joinFilm({ doc, files, ...asked, pieces: [async () => piece] });
    expect(new Set(coming.slice(0, 4))).toEqual(new Set(doc.shots.slice(1, 5).map(({ source }) => source.id)));
    expect(held[0]).toBe(4);
  }, 30_000);

  it('reads its pieces out of memory, and says where one is no film', async () => {
    const { piece } = await makeFilmPiece({ doc: of(addShots(createVideoEditDoc('Piece', '16:9'), [clip(1, 2)], 0)), files: filesOf({ [id(1)]: 'moving.mp4' }), ...asked });
    const bytesOf = async (bytes: Uint8Array) => {
      let sum = 0;
      for await (const part of packedPictures(bytes)) sum += part.length;
      return sum;
    };
    expect(await bytesOf(new Uint8Array(piece))).toBeGreaterThan(1_000);
    // No file at all, half of one, and one whose index comes last, which is not read from a pipe.
    for (const broken of [new Uint8Array(5_000), new Uint8Array(piece.subarray(0, piece.length / 2)), new Uint8Array(await readFile(at('moving.mp4')))]) {
      await expect(bytesOf(broken)).rejects.toThrow('A piece of the film could not be read');
    }
  }, 30_000);
});
