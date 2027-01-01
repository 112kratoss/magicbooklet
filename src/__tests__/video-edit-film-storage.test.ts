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
const disk = vi.hoisted(() => ({ room: 0, taken: 0, most: 0, each: 0, brought: [] as string[], refused: 0 }));

vi.mock('@/lib/media-edit', async (original) => ({
  ...(await original<object>()),
  // As it is done: room for the whole of a file is taken before the first byte of it comes, and given back once it is done with.
  withOwnedStoredMedia: async ({ link }: { link: string }, work: (input: unknown) => Promise<unknown>) => {
    await new Promise((go) => { setTimeout(go, 1); });
    if (disk.taken + disk.each > disk.room) {
      disk.refused += 1;
      throw new StagingCapacityError();
    }
    disk.most = Math.max(disk.most, disk.taken += disk.each);
    try {
      await new Promise((go) => { setTimeout(go, 5); });
      disk.brought.push(link);
      return await work({ path: link, leaseFd: 0, bytes: disk.each });
    } finally {
      disk.taken -= disk.each;
    }
  },
}));
vi.mock('@/lib/video-edit-film-files', async (original) => ({
  ...(await original<object>()),
  readSound: async () => { await new Promise((go) => { setTimeout(go, 8); }); return null; },
}));
vi.mock('@/lib/video-edit-film-sources', async (original) => {
  const real = await original<typeof import('@/lib/video-edit-film-sources')>();
  return { ...real, readFilmCreations: vi.fn(real.readFilmCreations) };
});

/** The sounds of a film of six clips, one after another, each of this many bytes. */
async function mixOfSix(each: number) {
  Object.assign(disk, { room: 480 * MB, taken: 0, most: 0, each, brought: [], refused: 0 });
  vi.mocked(readFilmCreations).mockResolvedValueOnce({
    stateOf: () => 'ready', fileOf: (id) => ({ link: id, userId: USER, kind: 'video' }), picturesASecondOf: async () => 30,
    measure: async () => ({ seconds: 5, bytes: each, points: 1, notShownHere: null }),
  });
  const doc = editOf(5, 5, 5, 5, 5, 5);
  const files = await openFilmFiles({ serviceClient: {} as never, userId: USER, doc, pause: async () => {} });
  await Promise.all(doc.shots.map(({ source }) => files.secondsOf(source)));
  await mixFilm(planVideoEdit(doc), files, true);
  await files.close();
  return [...disk.brought].sort();
}
const SIX = Array.from({ length: 6 }, (_, n) => creationId(n + 1));

describe('the sounds of a film on a small disk', () => {
  it.each([10, 50, 70, 90, 120, 200])('are each brought once where a file is %i MB, and never for want of room', async (size) => {
    expect(await mixOfSix(size * MB)).toEqual(SIX);
    expect(disk.taken).toBe(0);
    expect(disk.refused).toBe(0);
  });

  it('wait for what is on its way where that is the room there is', async () => {
    Object.assign(disk, { room: 150 * MB, taken: 0, each: 100 * MB, brought: [], refused: 0 });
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
