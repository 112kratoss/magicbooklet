import { readFileSync } from 'node:fs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { buildGenerationModelCatalog, type CatalogPlatform } from '@/lib/generation-model-catalog';
import { buildCodeGenerationModelOperations } from '@/lib/generation-model-runtime';
import type { loadPublishedGenerationModelCatalog } from '@/lib/generation-model-catalog-store';
import { parsePresetManifest, type PresetManifest } from '@/lib/generation-preset-manifest';
import { PresetRequestError } from '@/lib/generation-preset-run';
import {
  getPresetForRoute,
  listPresetsForRoute,
  preparePresetStart,
  quotePresetForRoute,
} from '@/lib/generation-preset-service';
import { loadPresetForViewer, reviewLivePresetsForCatalog } from '@/lib/generation-preset-store';

type Row = Record<string, unknown>;

const example = JSON.parse(readFileSync('config/generation-presets/example.json', 'utf8')) as Record<string, unknown>;
const exampleBoxes = example.boxes as Row[];

function manifest(overrides: Record<string, unknown> = {}): PresetManifest {
  const parsed = parsePresetManifest({ ...example, ...overrides });
  if (!parsed.manifest) throw new Error(parsed.issues.join('; '));
  return parsed.manifest;
}

function versionRow(id: string, presetId: string, version: number, source: PresetManifest): Row {
  return {
    id,
    preset_id: presetId,
    version,
    name: source.name,
    tagline: source.tagline,
    description: source.description,
    output_kind: source.output,
    boxes: source.boxes,
    demo: { before: [{ kind: 'image', path: `${source.slug}/v${version}/before-1.jpg`, posterPath: null }], after: null },
    model_kind: source.model.kind,
    model_id: source.model.id,
    settings: source.settings,
    prompt: source.prompt,
    rules: source.rules,
    manifest_hash: 'a'.repeat(64),
    verified_catalog_revision: 'rev-1',
    created_at: '2026-12-01T00:00:00Z',
  };
}

const omni = manifest();
const seedance = manifest({
  slug: 'dance-swap',
  model: { kind: 'video', id: 'seedance-2' },
  settings: { aspectRatio: '9:16', resolution: '480p', referenceMode: 'elements' },
  boxes: [{ ...exampleBoxes[0], handle: null }, exampleBoxes[1]],
});

const TESTER = 'tester-0000-4000-8000-000000000001';

function presetRow(overrides: Row): Row {
  return {
    status: 'live',
    available_web: true,
    available_mobile: false,
    sort_order: 0,
    tester_user_ids: [TESTER],
    disabled_reason: null,
    ...overrides,
  };
}

/** The two preset tables as PostgREST answers them, with every filter applied. */
function createClient(seed: { presets: Row[]; versions: Row[] }) {
  const tables: Record<string, Row[]> = {
    generation_presets: seed.presets.map((row) => ({ ...row })),
    generation_preset_versions: seed.versions.map((row) => ({ ...row })),
  };
  const updates: Array<{ table: string; patch: Row; filters: Array<[string, string, unknown]> }> = [];
  const from = (table: string) => {
    if (!(table in tables)) throw new Error(`Unexpected table: ${table}`);
    const filters: Array<[string, string, unknown]> = [];
    let ordering: Array<[string, boolean]> = [];
    let limit: number | null = null;
    let patch: Row | null = null;
    const matches = () => {
      let rows = tables[table].filter((row) => filters.every(([op, column, value]) => {
        if (op === 'eq') return row[column] === value;
        if (op === 'in') return (value as unknown[]).includes(row[column]);
        if (op === 'notNull') return row[column] !== null && row[column] !== undefined;
        if (op === 'isNull') return row[column] === null || row[column] === undefined;
        return true;
      }));
      for (const [column, ascending] of [...ordering].reverse()) {
        rows = [...rows].sort((a, b) => (a[column] as number) < (b[column] as number) ? (ascending ? -1 : 1) : (a[column] as number) > (b[column] as number) ? (ascending ? 1 : -1) : 0);
      }
      return limit === null ? rows : rows.slice(0, limit);
    };
    const run = (single: boolean) => {
      const rows = matches();
      if (patch) {
        updates.push({ table, patch, filters: [...filters] });
        for (const row of rows) Object.assign(row, patch);
      }
      return { data: single ? rows[0] ?? null : rows, error: null };
    };
    const builder = {
      select: () => builder,
      update: (value: Row) => {
        patch = value;
        return builder;
      },
      eq: (column: string, value: unknown) => {
        filters.push(['eq', column, value]);
        return builder;
      },
      in: (column: string, value: unknown[]) => {
        filters.push(['in', column, value]);
        return builder;
      },
      is: (column: string) => {
        filters.push(['isNull', column, null]);
        return builder;
      },
      not: (column: string) => {
        filters.push(['notNull', column, null]);
        return builder;
      },
      order: (column: string, options?: { ascending?: boolean }) => {
        ordering = [...ordering, [column, options?.ascending !== false]];
        return builder;
      },
      limit: (value: number) => {
        limit = value;
        return builder;
      },
      maybeSingle: async () => run(true),
      single: async () => run(true),
      then: (resolve: (value: ReturnType<typeof run>) => unknown, reject?: (reason: unknown) => unknown) => (
        Promise.resolve(run(false)).then(resolve, reject)
      ),
    };
    return builder;
  };
  const client = {
    from: vi.fn(from),
    storage: { from: () => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/preset_media/${path}` } }) }) },
  } as unknown as SupabaseClient;
  return { client, tables, updates };
}

const loadCatalog = (async ({ platform }: { platform: CatalogPlatform }) => ({
  catalog: buildGenerationModelCatalog({ platform, schemaVersion: 2 }),
  operations: new Map(buildCodeGenerationModelOperations().map((entry) => [entry.modelId, entry])),
  source: 'code',
  releaseId: null,
})) as unknown as typeof loadPublishedGenerationModelCatalog;

const SEED = {
  presets: [
    presetRow({ id: 'p-omni', slug: 'example-transition', live_version_id: 'v-omni-1', sort_order: 2 }),
    presetRow({ id: 'p-dance', slug: 'dance-swap', live_version_id: 'v-dance-1', sort_order: 1 }),
    presetRow({ id: 'p-draft', slug: 'draft-only', status: 'draft', live_version_id: null }),
  ],
  versions: [
    versionRow('v-omni-1', 'p-omni', 1, omni),
    versionRow('v-omni-2', 'p-omni', 2, manifest({ name: 'Example transition, v2' })),
    versionRow('v-dance-1', 'p-dance', 1, seedance),
    versionRow('v-draft-1', 'p-draft', 1, manifest({ slug: 'draft-only' })),
  ],
};

const photo = { box: 'photo', url: 'https://project.supabase.co/storage/v1/object/sign/uploads/u/me.jpg?token=t', storagePath: 'u/me.jpg' };
const clip = (durationSeconds: number) => ({ box: 'clip', url: 'https://project.supabase.co/storage/v1/object/sign/uploads/u/clip.mp4?token=t', storagePath: 'u/clip.mp4', durationSeconds });

describe('which version a viewer may open', () => {
  const web = (userId: string | null, requestedVersion: number | null = null) => ({ slug: 'example-transition', platform: 'web' as const, userId, requestedVersion });

  it('serves everyone the live version, and a tester the staged one they ask for', async () => {
    const { client } = createClient(SEED);
    expect(await loadPresetForViewer(client, web(null))).toMatchObject({ version: { id: 'v-omni-1' }, staged: false });
    expect(await loadPresetForViewer(client, web(TESTER, 2))).toMatchObject({ version: { id: 'v-omni-2' }, staged: true });
    expect(await loadPresetForViewer(client, web(TESTER, 1))).toMatchObject({ version: { id: 'v-omni-1' }, staged: false });
  });

  it('serves anyone else the live version whatever they ask, for the start to compare', async () => {
    const { client } = createClient(SEED);
    expect(await loadPresetForViewer(client, web('stranger', 2))).toMatchObject({ version: { id: 'v-omni-1', version: 1 } });
  });

  it('shows a draft, a disabled template and one off this platform to its testers alone', async () => {
    const { client } = createClient(SEED);
    expect(await loadPresetForViewer(client, { ...web(null), slug: 'draft-only' })).toBeNull();
    expect(await loadPresetForViewer(client, { ...web(TESTER), slug: 'draft-only' })).toMatchObject({ version: { id: 'v-draft-1' }, staged: true });
    expect(await loadPresetForViewer(client, { ...web(null), platform: 'mobile' })).toBeNull();
    expect(await loadPresetForViewer(client, { ...web(TESTER), platform: 'mobile' })).toMatchObject({ version: { id: 'v-omni-2' }, staged: true });
    const disabled = createClient({ ...SEED, presets: [presetRow({ id: 'p-omni', slug: 'example-transition', status: 'disabled', live_version_id: 'v-omni-1' })] });
    expect(await loadPresetForViewer(disabled.client, web(null))).toBeNull();
    expect(await loadPresetForViewer(createClient(SEED).client, { ...web(null), slug: 'no-such-template' })).toBeNull();
  });
});

describe('the preset routes\' service', () => {
  const viewer = (userId: string | null = null) => ({ platform: 'web' as const, userId });

  it('lists the live templates in their order, priced, and tells nothing of how they run', async () => {
    const { client } = createClient(SEED);
    const { presets } = await listPresetsForRoute({ client, platform: 'web', dependencies: { loadCatalog } });
    expect(presets.map((preset) => [preset.slug, preset.price])).toEqual([
      ['dance-swap', { credits: 230, followsLength: true, sampleSeconds: 10 }],
      ['example-transition', { credits: 168, followsLength: false, sampleSeconds: null }],
    ]);
    expect(presets[1].demo.before[0].url).toBe('https://cdn.test/preset_media/example-transition/v1/before-1.jpg');
    expect(JSON.stringify(presets)).not.toMatch(/PLACEHOLDER|gemini-omni-video|seedance-2|imageReferences|@me/);
    expect((await listPresetsForRoute({ client, platform: 'mobile', dependencies: { loadCatalog } })).presets).toEqual([]);
  });

  it('answers PRESET_NOT_FOUND for a template the viewer may not open', async () => {
    const { client } = createClient(SEED);
    await expect(getPresetForRoute({ client, slug: 'draft-only', viewer: viewer(), requestedVersion: null, dependencies: { loadCatalog } }))
      .rejects.toMatchObject({ status: 404, code: 'PRESET_NOT_FOUND' });
    expect((await getPresetForRoute({ client, slug: 'draft-only', viewer: viewer(TESTER), requestedVersion: null, dependencies: { loadCatalog } })).preset)
      .toMatchObject({ slug: 'draft-only', staged: true, price: { credits: 168 } });
  });

  it('quotes the person\'s own clip, and refuses a page that drew another version', async () => {
    const { client } = createClient(SEED);
    expect(await quotePresetForRoute({ client, slug: 'dance-swap', viewer: viewer(), body: { version: 1, inputs: [{ box: 'clip', durationSeconds: 12 }] }, dependencies: { loadCatalog } }))
      .toEqual({ version: 1, costCredits: 276 });
    await expect(quotePresetForRoute({ client, slug: 'example-transition', viewer: viewer(), body: { version: 2, inputs: [] }, dependencies: { loadCatalog } }))
      .rejects.toMatchObject({ status: 409, code: 'PRESET_CHANGED' });
    await expect(quotePresetForRoute({ client, slug: 'dance-swap', viewer: viewer(), body: { version: 1, inputs: [{ box: 'clip', durationSeconds: 40 }] }, dependencies: { loadCatalog } }))
      .rejects.toBeInstanceOf(PresetRequestError);
  });

  it('prepares a start: the version to record and the creators\' body, the hidden prompt in it', async () => {
    const { client } = createClient(SEED);
    const prepared = await preparePresetStart({
      client,
      slug: 'example-transition',
      viewer: { platform: 'web', userId: 'user-1' },
      body: { version: 1, inputs: [photo, clip(8.6)], expectedCostCredits: 168 },
      dependencies: { loadCatalog },
    });
    expect(prepared).toMatchObject({ presetVersionId: 'v-omni-1', version: 1, statusPath: '/api/generate-video' });
    expect(prepared.startBody).toMatchObject({
      kind: 'video',
      modelId: 'gemini-omni-video',
      prompt: omni.prompt,
      settings: { aspectRatio: '9:16', resolution: '720p', referenceMode: 'elements', duration: 8 },
      expectedCostCredits: 168,
      inputs: [
        { slot: 'imageReferences', kind: 'image', handle: '@me', storagePath: 'u/me.jpg' },
        { slot: 'videoReferences', kind: 'video', durationSeconds: 8.6, storagePath: 'u/clip.mp4' },
      ],
    });
    await expect(preparePresetStart({
      client,
      slug: 'example-transition',
      viewer: { platform: 'web', userId: 'user-1' },
      body: { version: 1, inputs: [{ box: 'photo', url: null }, clip(8.6)] },
      dependencies: { loadCatalog },
    })).rejects.toMatchObject({ code: 'INVALID_PRESET_INPUTS', fieldErrors: { 'inputs.photo': 'Add a file here.' } });
  });
});

// The app asks someone about Meta and Sand AI at their first run on one of their models, by the
// model's name (ugc-mobile/lib/ai-data-consent.ts). A preset never tells the app its model.
describe('a preset on a maker the apps ask about on its own', () => {
  const muse = manifest({
    slug: 'on-muse',
    model: { kind: 'video', id: 'muse-video-2.0' },
    settings: { aspectRatio: '9:16', resolution: '720p', duration: 8, referenceMode: 'elements' },
    boxes: [exampleBoxes[0]],
    rules: {},
  });
  const seed = {
    presets: [
      presetRow({ id: 'p-muse', slug: 'on-muse', live_version_id: 'v-muse-1', available_mobile: true, sort_order: 1 }),
      presetRow({ id: 'p-omni', slug: 'example-transition', live_version_id: 'v-omni-1', available_mobile: true, sort_order: 2 }),
    ],
    versions: [versionRow('v-muse-1', 'p-muse', 1, muse), versionRow('v-omni-1', 'p-omni', 1, omni)],
  };

  it('is offered on the web and not in the apps, whose list keeps the others', async () => {
    const { client } = createClient(seed);
    const slugs = async (platform: CatalogPlatform) => (
      (await listPresetsForRoute({ client, platform, dependencies: { loadCatalog } })).presets.map((preset) => preset.slug)
    );
    expect(await slugs('web')).toEqual(['on-muse', 'example-transition']);
    expect(await slugs('mobile')).toEqual(['example-transition']);
  });

  it('is refused to an app that opens, quotes or starts it by its address', async () => {
    const { client } = createClient(seed);
    const mobile = { platform: 'mobile' as const, userId: 'user-1' };
    const notOffered = { status: 404, code: 'PRESET_NOT_FOUND' };
    await expect(getPresetForRoute({ client, slug: 'on-muse', viewer: mobile, requestedVersion: null, dependencies: { loadCatalog } }))
      .rejects.toMatchObject(notOffered);
    await expect(quotePresetForRoute({ client, slug: 'on-muse', viewer: mobile, body: { version: 1, inputs: [] }, dependencies: { loadCatalog } }))
      .rejects.toMatchObject(notOffered);
    await expect(preparePresetStart({ client, slug: 'on-muse', viewer: mobile, body: { version: 1, inputs: [photo], expectedCostCredits: 48 }, dependencies: { loadCatalog } }))
      .rejects.toMatchObject(notOffered);
    // The same start on the web goes ahead.
    expect(await preparePresetStart({ client, slug: 'on-muse', viewer: { platform: 'web', userId: 'user-1' }, body: { version: 1, inputs: [photo], expectedCostCredits: 48 }, dependencies: { loadCatalog } }))
      .toMatchObject({ presetVersionId: 'v-muse-1', startBody: { modelId: 'muse-video-2.0' } });
  });
});

describe('after a catalog release', () => {
  it('disables a live template the release fails, with the check\'s reason, and reads each live version whole', async () => {
    const { client, tables } = createClient(SEED);
    const seen: string[] = [];
    const review = await reviewLivePresetsForCatalog(client, (version, preset) => {
      seen.push(`${preset.slug}:${version.modelKind}:${version.modelId}:${version.prompt.length > 0}`);
      return version.modelId === 'seedance-2' ? 'Model video:seedance-2 left catalog release rev-2.' : null;
    });
    expect(seen.sort()).toEqual(['dance-swap:video:seedance-2:true', 'example-transition:video:gemini-omni-video:true']);
    expect(review).toEqual({ reviewedCount: 2, disabled: [{ slug: 'dance-swap', reason: 'Model video:seedance-2 left catalog release rev-2.' }] });
    expect(tables.generation_presets.find((row) => row.slug === 'dance-swap')).toMatchObject({
      status: 'disabled',
      disabled_reason: 'Model video:seedance-2 left catalog release rev-2.',
    });
    expect(tables.generation_presets.find((row) => row.slug === 'example-transition')).toMatchObject({ status: 'live' });
  });
});
