import { beforeEach, describe, expect, it, vi } from 'vitest';

type Result = { data: unknown; error: unknown };

const mocks = vi.hoisted(() => ({
  results: {} as Record<string, Result>,
  filters: {} as Record<string, Array<[string, unknown]>>,
  logBackendError: vi.fn(),
}));

/** A table read that takes any chain of filters and answers what the test set for its table. */
function query(table: string) {
  mocks.filters[table] = [];
  const chain = {
    select: () => chain,
    eq: (column: string, value: unknown) => {
      mocks.filters[table].push([column, value]);
      return chain;
    },
    not: (column: string, operator: string, value: unknown) => {
      mocks.filters[table].push([`not ${column} ${operator}`, value]);
      return chain;
    },
    order: () => chain,
    limit: () => chain,
    then: (resolve: (result: Result) => unknown, reject?: (error: unknown) => unknown) => (
      Promise.resolve(mocks.results[table] ?? { data: [], error: null }).then(resolve, reject)
    ),
  };
  return chain;
}

vi.mock('@/lib/server-helpers', () => ({ createServiceClient: () => ({ from: query }) }));
vi.mock('@/lib/backend-logger', () => ({ logBackendError: mocks.logBackendError }));

beforeEach(() => {
  mocks.results = {};
  mocks.filters = {};
  vi.clearAllMocks();
});

describe('the sitemap\'s templates', () => {
  // #992's review: the sitemap listed canvas templates only, and left /templates out when only presets were live.
  it('lists the one-tap templates live on the web first, then the live canvas templates', async () => {
    mocks.results.generation_presets = { data: [{ slug: 'cosplay-transition', updated_at: '2026-12-01T00:00:00.000Z' }], error: null };
    mocks.results.templates = { data: [{ slug: 'product-reveal', updated_at: null }, { slug: ' ', updated_at: null }], error: null };
    const { getIndexableTemplates } = await import('@/lib/sitemap-entries');

    await expect(getIndexableTemplates()).resolves.toEqual([
      { slug: 'cosplay-transition', updated_at: '2026-12-01T00:00:00.000Z' },
      { slug: 'product-reveal', updated_at: null },
    ]);
    expect(mocks.filters.generation_presets).toEqual([
      ['status', 'live'],
      ['available_web', true],
      ['not live_version_id is', null],
    ]);
  });

  it('lists none when either read fails, and says so in the log', async () => {
    mocks.results.generation_presets = { data: null, error: { message: 'down' } };
    mocks.results.templates = { data: [{ slug: 'product-reveal', updated_at: null }], error: null };
    const { getIndexableTemplates } = await import('@/lib/sitemap-entries');

    await expect(getIndexableTemplates()).resolves.toEqual([]);
    expect(mocks.logBackendError).toHaveBeenCalledWith('failed_to_load_template_sitemap_entries', expect.anything());
  });
});
