import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const service = vi.hoisted(() => ({ createServiceClient: vi.fn() }));
vi.mock('@/lib/server-helpers', () => service);

// Next's cache: what it was set up with, and the answer it keeps when a test gives it one.
const nextCache = vi.hoisted(() => ({ setUp: [] as unknown[], kept: undefined as string[] | undefined }));
vi.mock('next/cache', () => ({
  unstable_cache: (read: () => Promise<string[]>, key: string[], options: unknown) => {
    nextCache.setUp.push({ key, options });
    return async () => nextCache.kept ?? read();
  },
}));

import { setBackendLogSink } from '@/lib/backend-logger';
import { STUDIO_TEMPLATE_SWITCHES_CACHE_TAG } from '@/lib/public-page-cache';
import {
  isStudioTemplateOn,
  listShownStudioTemplates,
  listStudioTemplateSwitches,
  loadShownStudioTemplates,
  setStudioTemplateSwitch,
} from '@/lib/studio-template-switches';

type Row = { template: string; is_on: boolean; changed_at: string; changed_by?: string };

/** The three calls the module makes of its one table. */
function database(rows: Row[] = [], error: Error | null = null) {
  const upsert = vi.fn(async (row: Row, _options: unknown) => {
    if (!error) rows.splice(0, rows.length, ...rows.filter(({ template }) => template !== row.template), row);
    return { error };
  });
  const from = vi.fn((_table: string) => ({
    select: () => ({
      then: (resolve: (answer: unknown) => unknown) => Promise.resolve({ data: error ? null : rows, error }).then(resolve),
      eq: (_column: string, template: string) => ({
        maybeSingle: async () => ({ data: rows.find((row) => row.template === template) ?? null, error }),
      }),
    }),
    upsert,
  }));
  return { client: { from } as never, rows, from, upsert };
}

const AT = '2026-12-31T04:00:00.000Z';
const ALL = ['anime-studio', 'in-the-hood', 'manga-to-anime'];

describe('the studio\'s templates and their switches', () => {
  const logged: unknown[] = [];
  let restoreLog = () => {};
  beforeEach(() => {
    logged.length = 0;
    restoreLog = setBackendLogSink((record) => logged.push(record));
  });
  afterEach(() => restoreLog());

  it('has every template on until one is switched off', async () => {
    const { client } = database();
    expect(await listShownStudioTemplates(client)).toEqual(ALL);
    expect((await listStudioTemplateSwitches(client))[0]).toEqual({ slug: 'anime-studio', name: 'Anime Studio', isOn: true, changedAt: null });
    expect(await isStudioTemplateOn(client, 'anime-studio')).toBe(true);
  });

  it('takes one off and puts it back, saying who and when', async () => {
    const db = database();
    await setStudioTemplateSwitch(db.client, { template: 'in-the-hood', isOn: false, reviewerId: 'operator' });
    expect(db.upsert).toHaveBeenCalledWith(
      { template: 'in-the-hood', is_on: false, changed_by: 'operator', changed_at: expect.stringMatching(/Z$/) },
      { onConflict: 'template' },
    );
    expect(await listShownStudioTemplates(db.client)).toEqual(['anime-studio', 'manga-to-anime']);
    expect(await isStudioTemplateOn(db.client, 'in-the-hood')).toBe(false);
    expect(await isStudioTemplateOn(db.client, 'anime-studio')).toBe(true);

    await setStudioTemplateSwitch(db.client, { template: 'in-the-hood', isOn: true, reviewerId: 'operator' });
    expect(await listShownStudioTemplates(db.client)).toEqual(ALL);
  });

  it('never names a template this build does not have', async () => {
    const { client } = database([{ template: 'made-by-a-later-build', is_on: true, changed_at: AT }]);
    expect(await listShownStudioTemplates(client)).toEqual(ALL);
  });

  it('keeps which are off for the website\'s pages, under the tag a switch clears', async () => {
    expect(nextCache.setUp).toEqual([
      { key: [expect.any(String)], options: { revalidate: 3600, tags: [STUDIO_TEMPLATE_SWITCHES_CACHE_TAG] } },
    ]);
    // The ones that are off, never the ones that are on: an answer kept from before a build that
    // brings a new template must not hide it.
    nextCache.kept = ['in-the-hood'];
    try {
      expect(await loadShownStudioTemplates()).toEqual(['anime-studio', 'manga-to-anime']);
    } finally {
      nextCache.kept = undefined;
    }
  });

  it('fails a start it cannot check, and shows a page whole rather than empty', async () => {
    const broken = database([], new Error('timeout'));
    await expect(isStudioTemplateOn(broken.client, 'anime-studio')).rejects.toThrow('timeout');
    await expect(setStudioTemplateSwitch(broken.client, { template: 'anime-studio', isOn: false, reviewerId: 'operator' })).rejects.toThrow('timeout');

    service.createServiceClient.mockReturnValue(broken.client);
    expect(await loadShownStudioTemplates()).toEqual(ALL);
    expect(JSON.stringify(logged)).toContain('studio_template_switches_read_failed');
  });
});
