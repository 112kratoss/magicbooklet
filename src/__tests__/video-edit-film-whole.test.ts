// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtemp, open, readFile, rm, writeFile, type FileHandle } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { withOwnedStoredMedia } from '@/lib/media-edit';
import { createVideoEditDoc, stockSource, type VideoEditDoc } from '@/lib/video-edit-doc';
import { makeFilmPiece } from '@/lib/video-edit-film-make';
import { runVideoEditFilm } from '@/lib/video-edit-film-run-service';
import { addShots, addSound, type NewVisual, type VideoEditChange } from '@/lib/video-edit-ops';
import { getFfmpegPath } from '@/lib/video-poster';

import { creationId } from './video-edit-test-support';

vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn(), logBackendEvent: vi.fn(), logBackendInfo: vi.fn(), logBackendWarning: vi.fn() }));
vi.mock('@/lib/media-edit', async (original) => ({ ...(await original<object>()), withOwnedStoredMedia: vi.fn() }));

// A film from its request to its file, with everything of the server's real but the database and
// Storage: the queue's rules are proven in supabase/tests/database/video_edit_film_requests.test.sql.

const USER = '00000000-0000-4000-9000-000000000001';
const REQUEST = '4d400000-0000-4000-8000-000000000004';
const FILM = '7a700000-0000-4000-8000-000000000007';

let directory: string;
let lease: FileHandle;
let server: Server;
/** What lies in Storage, by its link. */
const stored = new Map<string, Buffer>();
const reads: string[] = [];

const ffmpeg = (args: string[]): Buffer => {
  const { status, stdout, stderr } = spawnSync(getFfmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 28 });
  if (status !== 0) throw new Error(stderr.toString());
  return stdout;
};

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'film-whole-'));
  lease = await open('/dev/null', 'r');
  for (const [name, colour, hertz] of [['red', 'red', 440], ['blue', 'blue', 660]] as const) {
    const to = path.join(directory, `${name}.mp4`);
    ffmpeg(['-f', 'lavfi', '-i', `color=${colour}:s=320x180:r=24:d=2`, '-f', 'lavfi', '-i', `sine=${hertz}:d=2:r=48000`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', to]);
    stored.set(`${USER}/${name}.mp4`, await readFile(to));
  }
  // What a signed link answers: a file, by parts where parts are asked for.
  server = createServer((request, response) => {
    const file = stored.get(decodeURIComponent(request.url!.slice(1)))!;
    const [, from = '0', to = ''] = /bytes=(\d+)-(\d*)/u.exec(request.headers.range ?? '') ?? [];
    const end = to ? Math.min(Number(to), file.length - 1) : file.length - 1;
    reads.push(request.url!);
    response.writeHead(request.headers.range ? 206 : 200, { 'accept-ranges': 'bytes', 'content-length': end - Number(from) + 1, 'content-range': `bytes ${from}-${end}/${file.length}` });
    response.end(file.subarray(Number(from), end + 1));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  let count = 0;
  vi.mocked(withOwnedStoredMedia).mockImplementation((async ({ link }: { link: string }, work: (input: { path: string; leaseFd: number; bytes: number }) => Promise<unknown>) => {
    const file = stored.get(link.replace(/^generated_videos\//u, ''))!;
    const here = path.join(directory, `brought-${count += 1}.mp4`);
    await writeFile(here, file);
    try { return await work({ path: here, leaseFd: lease.fd, bytes: file.length }); } finally { await rm(here); }
  }) as never);
});
afterAll(async () => {
  server.close();
  await lease.close();
  await rm(directory, { recursive: true, force: true });
});

const of = (change: VideoEditChange): VideoEditDoc => {
  if (!change.ok) throw new Error(change.why);
  return change.doc;
};

it('is made in two runs from the creator’s stored clips, with its sound, and leaves no piece', async () => {
  const clip = (n: number): NewVisual => ({ media: 'clip', source: { kind: 'creation', id: creationId(n) }, seconds: 2 });
  let doc = of(addShots(createVideoEditDoc('Whole', '16:9'), [clip(1), clip(2)], 0));
  doc = of(addSound(doc, 1.5, { role: 'effect', source: stockSource('hit'), name: 'Hit', seconds: 1 }));

  const row = { id: REQUEST, user_id: USER, edit_id: 'e', doc_version: 1, side: 90, fps: 24, captions: true, doc, status: 'waiting', pictures: null as number | null, pictures_done: 0, pieces: [] as string[], tries: 0 };
  const rpc = async (name: string, args: Record<string, never>) => {
    if (name === 'claim_video_edit_film') { Object.assign(row, { status: 'making', tries: row.tries + 1 }); return { data: { status: 'claimed', request: { ...row, pieces: [...row.pieces] } }, error: null }; }
    if (name === 'hand_on_video_edit_film') { Object.assign(row, { status: 'waiting', tries: 0, pieces: [...row.pieces, args.p_piece], pictures: args.p_pictures, pictures_done: args.p_pictures_done }); return { data: { status: 'handed_on' }, error: null }; }
    Object.assign(row, { status: args.p_film_id ? 'done' : `failed: ${args.p_error_code}` });
    return { data: { status: 'finished' }, error: null };
  };
  const rows = [1, 2].map((n) => ({ id: creationId(n), output_url: `generated_videos/${USER}/${n === 1 ? 'red' : 'blue'}.mp4`, status: 'succeeded', category: 'video', user_id: USER, moderation_removed_at: null }));
  const from = (table: string) => {
    const query = { select: () => query, eq: () => (table === 'profiles' ? Promise.resolve({ data: [], error: null }) : query), in: (column: string) => (column === 'user_id' ? query : Promise.resolve({ data: rows, error: null })), maybeSingle: async () => ({ data: { user_id: USER }, error: null }) };
    expect(['video_edit_film_requests', 'generations', 'profiles']).toContain(table);
    return query;
  };
  const storage = {
    from: () => ({
      createSignedUrl: async (file: string) => ({ data: { signedUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/${encodeURIComponent(file)}` }, error: null }),
      upload: async (to: string, blob: Blob) => { stored.set(to, Buffer.from(await blob.arrayBuffer())); return { error: null }; },
      download: async (file: string) => ({ data: new Blob([new Uint8Array(stored.get(file)!)]), error: null }),
      remove: async (paths: string[]) => { for (const one of paths) stored.delete(one); return { error: null }; },
    }),
  };
  vi.mocked(withOwnedStoredMedia).mockClear();
  let film: Buffer | null = null;
  const run = (pictures: number) => {
    let asked = 0;
    return runVideoEditFilm({
      serviceClient: { rpc, from, storage } as never, requestId: REQUEST, env: {}, wake: async () => {}, enforceRateLimit: (async () => ({})) as never, hasRoom: async () => true,
      makePiece: (input) => makeFilmPiece({ ...input, isTimeUp: () => (asked += 1) >= pictures }),
      stage: (async ({ bytes }: { bytes: Buffer }) => { film = bytes; return { ok: true, descriptor: { storagePath: 'x' } }; }) as never,
      save: (async () => ({ ok: true, body: { film: { id: FILM } } })) as never,
    });
  };
  expect(await run(40)).toEqual({ outcome: 'handed_on', picturesDone: 40, pictures: 96 });
  expect(row.pieces).toHaveLength(1);
  expect(stored.has(row.pieces[0]!)).toBe(true);
  // Each clip is measured from afar, and brought only where it is shown: 40 pictures are all of the red one.
  const brought = () => vi.mocked(withOwnedStoredMedia).mock.calls.map(([{ link }]) => link.split('/').at(-1));
  expect(new Set(reads).size).toBe(2);
  expect(brought()).toEqual(['red.mp4']);
  expect(await run(Infinity)).toMatchObject({ outcome: 'made', filmId: FILM, pictures: 96 });
  expect(row.status).toBe('done');
  expect(stored.size).toBe(2);
  // The second run shows the end of the red one and the blue one, and reads both once for their sound: no file twice.
  expect(brought().slice(1)).toEqual(['red.mp4', 'blue.mp4']);

  const kept = path.join(directory, 'film.mp4');
  await writeFile(kept, film!);
  const pictures = ffmpeg(['-i', kept, '-an', '-vf', 'scale=1:1,format=rgb24', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-']);
  expect(pictures.length).toBe(96 * 3);
  const colours = Array.from({ length: 96 }, (_, at) => (pictures[at * 3] > pictures[at * 3 + 2] ? 'red' : 'blue'));
  expect(colours).toEqual([...Array(48).fill('red'), ...Array(48).fill('blue')]);
  const sound = ffmpeg(['-i', kept, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-']);
  expect(sound.length / 4 / 48_000).toBeGreaterThan(3.95);
  expect(sound.length / 4 / 48_000).toBeLessThan(4.1);
}, 30_000);
