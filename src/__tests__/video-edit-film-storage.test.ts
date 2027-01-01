// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { StagingCapacityError } from '@/lib/staging-workspace';
import { mixFilm } from '@/lib/video-edit-film-make';
import { FilmStorageAway, readFilmCreations } from '@/lib/video-edit-film-sources';
import { openFilmFiles } from '@/lib/video-edit-film-storage';
import { planVideoEdit } from '@/lib/video-edit-time';

import { creationId, editOf } from './video-edit-test-support';

// The files of a film on a disk that holds only so many of them. Only Storage, the disk and the decoder
// are stood in for.

const MB = 1_000_000;
const USER = '00000000-0000-4000-9000-000000000001';
const disk = vi.hoisted(() => ({ room: 0, taken: 0, sizeOf: (() => 0) as (link: string) => number, brought: [] as string[], here: new Set<string>(), refused: 0 }));
const empty = (room: number, sizeOf: (link: string) => number) => Object.assign(disk, { room, taken: 0, sizeOf, brought: [], here: new Set(), refused: 0 });

vi.mock('@/lib/media-edit', async (original) => ({
  ...(await original<object>()),
  // As it is done: room for the whole of a file is taken before the first byte of it comes, and given back once it is done with.
  withOwnedStoredMedia: async ({ link }: { link: string }, work: (input: unknown) => Promise<unknown>) => {
    await new Promise((go) => { setTimeout(go, 1); });
    const bytes = disk.sizeOf(link);
    if (disk.taken + bytes > disk.room) {
      disk.refused += 1;
      throw new StagingCapacityError();
    }
    disk.taken += bytes;
    try {
      await new Promise((go) => { setTimeout(go, 5); });
      disk.brought.push(link);
      disk.here.add(link);
      return await work({ path: link, leaseFd: 0, bytes });
    } finally {
      disk.here.delete(link);
      await new Promise((go) => { setTimeout(go, 2); });
      disk.taken -= bytes;
    }
  },
}));
vi.mock('@/lib/video-edit-film-files', async (original) => ({
  ...(await original<object>()),
  // A decoder that is started a moment after it was given its file, and reads it for a while.
  readSound: async ({ path }: { path: string }) => {
    for (let looks = 0; looks < 3; looks += 1) {
      if (!disk.here.has(path)) throw new Error('The file was removed while it was read.');
      await new Promise((go) => { setTimeout(go, 3); });
    }
    return null;
  },
}));
vi.mock('@/lib/video-edit-film-sources', async (original) => {
  const real = await original<typeof import('@/lib/video-edit-film-sources')>();
  return { ...real, readFilmCreations: vi.fn(real.readFilmCreations) };
});

/** The sounds of a film of clips of so many megabytes, one after another. */
async function mixOf(...sizes: number[]) {
  const sizeOf = (link: string) => sizes[sizes.findIndex((_, n) => creationId(n + 1) === link)] * MB;
  empty(480 * MB, sizeOf);
  vi.mocked(readFilmCreations).mockResolvedValueOnce({
    stateOf: () => 'ready', fileOf: (id) => ({ link: id, userId: USER, kind: 'video' }), picturesASecondOf: async () => 30,
    measure: async (id) => ({ seconds: 5, bytes: sizeOf(id), points: 1, notShownHere: null }),
  });
  const doc = editOf(...sizes.map(() => 5));
  const files = await openFilmFiles({ serviceClient: {} as never, userId: USER, doc, pause: async () => {} });
  await Promise.all(doc.shots.map(({ source }) => files.secondsOf(source)));
  await mixFilm(planVideoEdit(doc), files, true);
  await files.close();
  return [...disk.brought].sort();
}
const first = (count: number) => Array.from({ length: count }, (_, n) => creationId(n + 1));

describe('the sounds of a film on a small disk', () => {
  it.each([10, 50, 70, 90, 120, 200])('are each brought once where a file is %i MB, and never for want of room', async (size) => {
    expect(await mixOf(...Array.from({ length: 6 }, () => size))).toEqual(first(6));
    expect(disk.taken).toBe(0);
    expect(disk.refused).toBe(0);
  });

  it.each([[10, 200, 20, 20, 20, 20, 20], [200, 20, 20, 20, 20, 20, 20], [100, 10, 100, 10, 100, 10, 100]])('are never removed while they are read or before their turn, whatever they weigh: %i, %i, %i MB and on', async (...sizes) => {
    expect(await mixOf(...sizes)).toEqual(first(sizes.length));
    expect([disk.taken, disk.refused]).toEqual([0, 0]);
  });

  it('wait for what is on its way where that is the room there is', async () => {
    empty(150 * MB, () => 100 * MB);
    const doc = editOf(5, 5);
    vi.mocked(readFilmCreations).mockResolvedValueOnce({ stateOf: () => 'ready', fileOf: (id) => ({ link: id, userId: USER, kind: 'video' }), picturesASecondOf: async () => 30, measure: async () => ({ seconds: 5, bytes: 100 * MB, points: 1, notShownHere: null }) });
    const files = await openFilmFiles({ serviceClient: {} as never, userId: USER, doc, pause: async () => {} });
    await files.secondsOf(doc.shots[1].source);
    files.coming!(doc.shots[1].source);
    await new Promise((go) => { setTimeout(go, 3); });
    const first = await files.hold(doc.shots[0].source);
    expect(disk.refused).toBeGreaterThan(0);
    first.letGo();
    await files.close();
    expect(disk.taken).toBe(0);
  });
});

describe('whose clips a film may use', () => {
  const clientOf = (accounts: unknown, rows: unknown[] = []) => {
    const generations = { select: () => generations, in: (column: string) => (column === 'id' ? Promise.resolve({ data: rows, error: null }) : generations) };
    return { from: (table: string) => (table === 'profiles' ? { select: () => ({ eq: async () => accounts }) } : generations) } as never;
  };
  beforeEach(() => { vi.mocked(readFilmCreations).mockReset(); });
  const read = async (client: never) => (await vi.importActual<typeof import('@/lib/video-edit-film-sources')>('@/lib/video-edit-film-sources')).readFilmCreations({ serviceClient: client, userId: USER, ids: [creationId(1)] });

  it('is asked again later where the accounts cannot be read: a clip made as a guest is not taken for somebody else’s', async () => {
    await expect(read(clientOf({ data: null, error: { message: 'boom' } }))).rejects.toMatchObject({ name: FilmStorageAway.name });
  });

  it('says of one whose file was found to be gone that it is', async () => {
    const row = { id: creationId(1), user_id: USER, output_url: 'x', status: 'succeeded', category: 'video', moderation_removed_at: null, source_unavailable_at: null };
    expect((await read(clientOf({ data: [], error: null }, [row]))).stateOf(creationId(1))).toBe('ready');
    expect((await read(clientOf({ data: [], error: null }, [{ ...row, source_unavailable_at: '2026-12-01T00:00:00Z' }]))).stateOf(creationId(1))).toBe('gone');
  });
});
