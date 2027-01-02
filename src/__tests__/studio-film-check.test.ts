import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const recipe = vi.hoisted(() => ({ checksFilm: vi.fn() }));
vi.mock('@/lib/studio-recipes', () => ({
  studioTemplateIds: () => ['manga-to-anime'],
  findStudioRecipe: (id: string) => (id === 'manga-to-anime' ? recipe : null),
}));
const logged = vi.hoisted(() => vi.fn());
vi.mock('@/lib/backend-logger', () => ({ logBackendInfo: logged, logBackendWarning: vi.fn(), logBackendError: vi.fn() }));

import { checkStudioFilm, hasStudioFilmsToCheck, startStudioFilmChecks } from '@/lib/studio-film-check';
import { fakeStudioDatabase, type StudioRow } from './studio-run-test-support';

const NOW = Date.parse('2027-01-02T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const FOUND = { moments: 3, seen: 3, heard: true, faults: [{ kind: 'turned', moment: 2, at: 3, told: 'The swordswoman faces left.' }, { kind: 'turned', moment: 3, told: 'x' }, { kind: 'line', moment: 1, told: 'y' }] };

function open(change: StudioRow = {}) {
  const db = fakeStudioDatabase();
  db.tables.anime_studio_runs.push({
    id: 'run-1', template: 'manga-to-anime', user_id: 'user-1', status: 'succeeded', scene: { title: 'x' }, video_generation_id: 'film',
    given_pictures: [{ url: 'https://x.test/1.png', storagePath: 'uploads/user-1/1.png' }], locked_at: null, locked_by: null, updated_at: ago(10 * 60_000),
    drawings: [{ handle: '@sheet_1', generationId: 'sheet' }, { handle: '@place_1', generationId: null, refusals: 2 }], film_check: { status: 'pending', tries: 0 }, ...change,
  });
  db.tables.generations.push({ id: 'film', output_url: 'film.mp4' }, { id: 'sheet', output_url: 'sheet.png' });
  const signMedia = vi.fn(async (_client: unknown, url: string, owner: string) => `${url}?for=${owner}`);
  return {
    row: () => db.tables.anime_studio_runs[0],
    signMedia,
    check: () => checkStudioFilm({ client: db.client, runId: 'run-1', lockedBy: 'me', endsAt: NOW + 570_000 }, { now: () => NOW, signMedia: signMedia as never }),
    client: db.client,
    forget: (id: string) => db.tables.generations.splice(db.tables.generations.findIndex((generation) => generation.id === id), 1),
  };
}

beforeEach(() => { vi.clearAllMocks(); vi.stubEnv('STUDIO_FILM_CHECK', '1'); recipe.checksFilm.mockReset().mockResolvedValue(FOUND); });

describe('the look at a finished film', () => {
  it('is given the film, the pages and what was drawn, by links of their owner\'s, and keeps what it found on the run', async () => {
    const run = open();
    expect(await run.check()).toMatchObject({ status: 'checked', tries: 1, ...FOUND });
    expect(recipe.checksFilm).toHaveBeenCalledExactlyOnceWith({
      scene: { title: 'x' }, filmUrl: 'film.mp4?for=user-1', pageUrls: ['uploads/user-1/1.png?for=user-1'], drawings: [{ handle: '@sheet_1', url: 'sheet.png?for=user-1' }], answerBy: NOW + 280_000,
    });
    // The person's run is as it was: done, with nothing made again.
    expect(run.row()).toMatchObject({ status: 'succeeded', locked_at: null, locked_by: null, film_check: { status: 'checked', checkedAt: new Date(NOW).toISOString() } });
    expect(await run.check()).toBeNull();
  });

  it('is logged by how much of what is wrong, and never in words', async () => {
    await open().check();
    expect(logged).toHaveBeenCalledExactlyOnceWith('studio_film_checked', { runId: 'run-1', template: 'manga-to-anime', moments: 3, seen: 3, heard: true, faults: 3, turned: 2, line: 1 });
    expect(JSON.stringify(logged.mock.calls)).not.toContain('swordswoman');
  });

  it('is given up once its tries are used, though the last of them died before it could say so', async () => {
    // Each try is counted as it begins. One that was killed left the run waiting, and the cron began it again for ever.
    const run = open({ film_check: { status: 'pending', tries: 3 } });
    expect(await run.check()).toBeNull();
    expect(recipe.checksFilm).not.toHaveBeenCalled();
    expect(run.row()).toMatchObject({ film_check: { status: 'given_up', tries: 3 }, locked_at: null, locked_by: null });
    // One that is still being looked at is left to whoever is looking.
    const looking = open({ film_check: { status: 'pending', tries: 3 }, locked_at: ago(60_000), locked_by: 'another' });
    await looking.check();
    expect(looking.row()).toMatchObject({ film_check: { status: 'pending', tries: 3 }, locked_by: 'another' });
  });

  it('is left to whoever has it, and to no run that is not done', async () => {
    for (const change of [{ locked_at: ago(60_000), locked_by: 'another' }, { status: 'filming' }, { film_check: null }, { film_check: { status: 'checked', tries: 1 } }, { template: 'another' }]) {
      expect(await open(change).check()).toBeNull();
    }
    expect(recipe.checksFilm).not.toHaveBeenCalled();
    expect(await open({ locked_at: ago(6 * 60_000), locked_by: 'dead' }).check()).toMatchObject({ status: 'checked' });
  });

  it('is tried three times in all, whether it fails or nobody could look', async () => {
    const run = open();
    recipe.checksFilm.mockRejectedValueOnce(new Error('down')).mockResolvedValue(null);
    expect(await run.check()).toEqual({ status: 'pending', tries: 1 });
    expect(await run.check()).toEqual({ status: 'pending', tries: 2 });
    expect(await run.check()).toEqual({ status: 'given_up', tries: 3 });
    expect(run.row()).toMatchObject({ status: 'succeeded', locked_at: null });
    expect(await run.check()).toBeNull();
  });

  it('is given up at once where the film or a page was deleted', async () => {
    const run = open();
    run.forget('film');
    expect(await run.check()).toEqual({ status: 'given_up', tries: 1 });
    expect(recipe.checksFilm).not.toHaveBeenCalled();
  });
});

describe('the cron\'s part of it', () => {
  it('starts a look for each film left alone for a while, and goes on past one that will not start', async () => {
    const run = open();
    expect(await hasStudioFilmsToCheck(run.client, NOW)).toBe(true);
    const wake = vi.fn(async () => undefined);
    expect(await startStudioFilmChecks(run.client, { now: () => NOW, wake })).toEqual({ started: 1 });
    expect(wake).toHaveBeenCalledExactlyOnceWith('run-1');
    expect(recipe.checksFilm).not.toHaveBeenCalled();
    expect(await startStudioFilmChecks(run.client, { now: () => NOW, wake: async () => { throw new Error('no'); } })).toEqual({ started: 0 });
  });

  it('sends nothing of anybody\'s anywhere while it is switched off, not even of a film that waited for it', async () => {
    for (const value of ['', '0']) {
      vi.stubEnv('STUDIO_FILM_CHECK', value);
      const run = open({});
      expect(await hasStudioFilmsToCheck(run.client, NOW)).toBe(false);
      const wake = vi.fn(async () => undefined);
      expect(await startStudioFilmChecks(run.client, { now: () => NOW, wake })).toEqual({ started: 0 });
      expect(await checkStudioFilm({ client: run.client, runId: 'run-1', lockedBy: 'me', endsAt: NOW + 600_000 }, { now: () => NOW })).toBeNull();
      expect(wake).not.toHaveBeenCalled();
      expect(recipe.checksFilm).not.toHaveBeenCalled();
      expect(run.row().film_check).toEqual({ status: 'pending', tries: 0 });
    }
  });

  it('never takes the job it shares with the runs people wait for down with it', async () => {
    const broken = { from: () => { throw new Error('no such column'); } } as never;
    expect(await hasStudioFilmsToCheck(broken, NOW)).toBe(false);
    expect(await startStudioFilmChecks(broken, { now: () => NOW, wake: async () => undefined })).toEqual({ started: 0 });
  });

  it('leaves alone one that has only just ended, which the run\'s own pass started', async () => {
    for (const change of [{ updated_at: ago(60_000) }, { film_check: { status: 'given_up', tries: 3 } }, { locked_at: ago(1_000) }]) {
      expect(await hasStudioFilmsToCheck(open(change).client, NOW)).toBe(false);
    }
  });
});
