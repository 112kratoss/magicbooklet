import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from '../../contracts/model-catalog-transport-v1.json';
const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/server-helpers', () => ({
  createServiceClient: () => ({ rpc }),
}));
import {
  clearModelCatalogReadCache,
  readModelCatalogCurrent,
  readModelCatalogDetails,
  readModelCatalogPage,
} from '@/lib/model-catalog-read-service';
import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
beforeEach(() => {
  clearModelCatalogReadCache();
  vi.stubEnv('GENERATION_MODEL_CATALOG_SOURCE', 'database');
  rpc.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
describe('bounded public catalog reads', () => {
  it('deduplicates current reads and expires the origin revision at 30 seconds', async () => {
    let now = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    rpc.mockResolvedValue({ data: fixture.current, error: null });
    await Promise.all([
      readModelCatalogCurrent('web'),
      readModelCatalogCurrent('web'),
    ]);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenLastCalledWith('read_model_catalog_v1_current', {
      p_platform: 'web',
    });
    now += 29999;
    await readModelCatalogCurrent('web');
    expect(rpc).toHaveBeenCalledTimes(1);
    now += 1;
    await readModelCatalogCurrent('web');
    expect(rpc).toHaveBeenCalledTimes(2);
    // Each platform has its own revision projection, so its own cache entry.
    await readModelCatalogCurrent('mobile');
    expect(rpc).toHaveBeenCalledTimes(3);
    expect(rpc).toHaveBeenLastCalledWith('read_model_catalog_v1_current', {
      p_platform: 'mobile',
    });
  });
  it('uses only the bounded summary RPC in shadow mode, without reading a shadow release', async () => {
    vi.stubEnv('GENERATION_MODEL_CATALOG_SOURCE', 'shadow');
    rpc.mockResolvedValue({ data: fixture.page.models, error: null });
    await readModelCatalogPage({
      platform: 'mobile',
      revision: fixture.current.revision,
      kind: 'image',
      after: { id: 'previous', sortOrder: 2 },
      limit: 32,
    });
    expect(rpc).toHaveBeenCalledExactlyOnceWith('read_model_catalog_v1_page', {
      p_revision: fixture.current.revision,
      p_platform: 'mobile',
      p_kind: 'image',
      p_after_id: 'previous',
      p_after_sort: 2,
      p_limit: 33,
    });
  });
  it('projects requested descriptors through the public allowlist and does not cache unpublished revisions', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(
      readModelCatalogDetails('shadow-test', ['model'], 'web'),
    ).rejects.toMatchObject({ status: 404 });
    const model = buildGenerationModelCatalog({
      platform: 'web',
      schemaVersion: 3,
    }).models[0];
    rpc.mockResolvedValueOnce({
      data: [
        {
          modelId: model.id,
          releaseSchemaVersion: 2,
          webEnabled: true,
          mobileEnabled: false,
          descriptor: {
            ...model,
            providerModelMap: { private: 'private-config' },
            pricingConfig: { secret: 5 },
          },
        },
      ],
      error: null,
    });
    const result = await readModelCatalogDetails('shadow-test', [model.id], 'web');
    expect(JSON.stringify(result)).not.toMatch(
      /private-config|pricingConfig|providerModelMap/,
    );
    expect(result[0].availability).toEqual({ web: true, mobile: false });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith('read_model_catalog_v1_details', {
      p_revision: 'shadow-test',
      p_ids: [model.id],
      p_platform: 'web',
    });
  });
  it('serves a stored slot with how many of its assets may be named', async () => {
    // Kling O3's published subjects slot has carried maxNamed: 3 since 2026-08-24, and the
    // re-parse dropped it, so /details served the slot bare and both creators offered 12
    // subjects where the server takes 3 (read on the Pixel 9a emulator, 2026-10-08).
    const klingO3 = buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 3 })
      .models.find((model) => model.id === 'kling-o3')!;
    const storedSubjects = klingO3.inputModes?.find((mode) => mode.key === 'subjects');
    expect(storedSubjects?.slots[0]).toMatchObject({ key: 'subjectImages', max: 12, maxNamed: 3 });
    rpc.mockResolvedValueOnce({
      data: [{ modelId: klingO3.id, releaseSchemaVersion: 2, webEnabled: true, mobileEnabled: true, descriptor: klingO3 }],
      error: null,
    });
    const [served] = await readModelCatalogDetails('shadow-test', [klingO3.id], 'mobile');
    const servedSubjects = (served as typeof klingO3).inputModes?.find((mode) => mode.key === 'subjects');
    expect(servedSubjects?.slots[0]).toMatchObject({ key: 'subjectImages', max: 12, maxNamed: 3 });
  });
  it('tells the apps who makes each model, from a stored release or the code catalog, and not the web', async () => {
    // The apps ask about a company by this name before a prompt goes to it, so a new company's
    // model needs no app update (ugc-mobile/lib/ai-data-consent.ts).
    const muse = buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 3 })
      .models.find((model) => model.id === 'muse-video-2.0')!;
    rpc.mockResolvedValue({
      data: [{ modelId: muse.id, releaseSchemaVersion: 2, webEnabled: true, mobileEnabled: true, descriptor: muse }],
      error: null,
    });
    expect((await readModelCatalogDetails('published', [muse.id], 'mobile'))[0]).toMatchObject({ id: muse.id, maker: 'Meta' });
    expect((await readModelCatalogDetails('published', [muse.id], 'web'))[0]).not.toHaveProperty('maker');

    vi.stubEnv('GENERATION_MODEL_CATALOG_SOURCE', 'code');
    const { revision } = await readModelCatalogCurrent('mobile');
    expect((await readModelCatalogDetails(revision, [muse.id], 'mobile'))[0]).toMatchObject({ id: muse.id, maker: 'Meta' });
  });
  it('says in a sentence what each listed model is, on both platforms, from a stored release or the code catalog', async () => {
    // The published line is short ("Newer version: PixVerse V7"), and the model list is searched by more than it says.
    rpc.mockResolvedValue({
      data: [
        { id: 'pixverse-v6', kind: 'video', displayName: 'PixVerse V6', description: 'Newer version: PixVerse V7', badge: null, recommended: false, sortOrder: 20_100 },
        { id: 'published-after-this-deploy', kind: 'video', displayName: 'Later', description: 'As it was published', badge: null, recommended: false, sortOrder: 10_100 },
      ],
      error: null,
    });
    const page = { kind: 'video', after: null, limit: 32 } as const;
    for (const platform of ['web', 'mobile'] as const) {
      const [pixverse, later] = await readModelCatalogPage({ ...page, platform, revision: 'published' });
      expect(pixverse).toMatchObject({ description: 'Newer version: PixVerse V7', about: expect.stringContaining('start frame') });
      expect(later.about).toBe('As it was published');
    }

    vi.stubEnv('GENERATION_MODEL_CATALOG_SOURCE', 'code');
    const { revision } = await readModelCatalogCurrent('web');
    const listed = await readModelCatalogPage({ ...page, platform: 'web', revision, limit: 50 });
    expect(listed.every((model) => model.about && model.about !== model.description)).toBe(true);
  });
  it('evicts old request entries when the bounded server cache fills', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    const page = (revision: string) =>
      readModelCatalogPage({
        platform: 'web',
        revision,
        kind: null,
        after: null,
        limit: 32,
      });
    await page('revision-first');
    for (let i = 0; i < 128; i++) await page(`revision-${i}`);
    await page('revision-first');
    expect(rpc).toHaveBeenCalledTimes(130);
  });
});
