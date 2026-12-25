import 'server-only';
import { aiMakerForApps } from './app-model-maker-consent';
import {
  projectGenerationModelDescriptor,
} from './generation-model-catalog';
import { parsePublishedModelDescriptor } from './generation-model-descriptor-parser';
import { createServiceClient } from './server-helpers';
import { logBackendInfo } from './backend-logger';
import {
  catalogSummary,
  ModelCatalogTransportError,
  type ModelCatalogCurrent,
  type ModelCatalogKind,
  type ModelCatalogPlatform,
  type ModelCatalogSummary,
} from './model-catalog-transport';
import { withModelAbout } from './model-about';
import { buildListedGenerationModelCatalog } from './model-list-order';
import { parseModelCatalogCurrent } from '../../ugc-mobile/lib/model-catalog/protocol';

const reads = new Map<string, { expires: number; value: Promise<unknown> }>();
const MAX_CACHED_READS = 128;
function cached<T>(
  key: string,
  ttl: number,
  read: () => Promise<T>,
): Promise<T> {
  const existing = reads.get(key);
  if (existing && existing.expires > Date.now()) {
    logBackendInfo('model_catalog_cache', {
      transportVersion: 1,
      endpoint: key.split(':')[0],
      cache: 'hit',
      entries: reads.size,
    });
    return existing.value as Promise<T>;
  }
  logBackendInfo('model_catalog_cache', {
    transportVersion: 1,
    endpoint: key.split(':')[0],
    cache: 'miss',
    entries: reads.size,
  });
  if (reads.size >= MAX_CACHED_READS) reads.delete(reads.keys().next().value!);
  const value = read().catch((error) => {
    if (reads.get(key)?.value === value) reads.delete(key);
    throw error;
  });
  reads.set(key, { expires: Date.now() + ttl, value });
  return value;
}
export function clearModelCatalogReadCache() {
  reads.clear();
}
function codeCatalog(platform: ModelCatalogPlatform) {
  const source =
    process.env.GENERATION_MODEL_CATALOG_SOURCE ??
    (process.env.NODE_ENV === 'production' ? 'database' : 'code');
  // Shadow mode must never make an unpublished release public.
  return source === 'code'
    ? buildListedGenerationModelCatalog({ platform, schemaVersion: 3 })
    : null;
}
async function rpc(
  name: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  const { data, error } = await createServiceClient().rpc(name, args);
  if (error) throw error;
  if (data === null)
    throw new ModelCatalogTransportError(
      'CATALOG_REVISION_UNAVAILABLE',
      'This published model catalog is unavailable. Refresh the catalog.',
      404,
    );
  return data;
}
export async function readModelCatalogCurrent(
  platform: ModelCatalogPlatform,
): Promise<ModelCatalogCurrent> {
  const code = codeCatalog(platform);
  if (code)
    return {
      transportVersion: 1,
      descriptorSchemaVersion: 3,
      revision: code.revision,
      defaults: code.defaults,
      counts: {
        image: code.models.filter((m) => m.kind === 'image').length,
        video: code.models.filter((m) => m.kind === 'video').length,
        motion: code.models.filter((m) => m.kind === 'motion').length,
      },
    };
  return cached(`current:${platform}`, 30_000, async () =>
    parseModelCatalogCurrent(
      await rpc('read_model_catalog_v1_current', { p_platform: platform }),
    ),
  );
}
export async function readModelCatalogPage(input: {
  platform: ModelCatalogPlatform;
  revision: string;
  kind: ModelCatalogKind | null;
  after: { id: string; sortOrder: number } | null;
  limit: number;
}): Promise<ModelCatalogSummary[]> {
  const code = codeCatalog(input.platform);
  if (code) {
    if (code.revision !== input.revision)
      throw new ModelCatalogTransportError(
        'CATALOG_REVISION_UNAVAILABLE',
        'Refresh the model catalog.',
        404,
      );
    return code.models
      .filter((m) => !input.kind || m.kind === input.kind)
      .sort(
        (a, b) =>
          a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      )
      .filter(
        (m) =>
          !input.after ||
          m.sortOrder > input.after.sortOrder ||
          (m.sortOrder === input.after.sortOrder && m.id > input.after.id),
      )
      .slice(0, input.limit + 1)
      .map((model) => withModelAbout(catalogSummary(model)));
  }
  return cached(
    `page:${JSON.stringify(input)}`,
    60 * 60_000,
    async () =>
      ((await rpc('read_model_catalog_v1_page', {
        p_revision: input.revision,
        p_platform: input.platform,
        p_kind: input.kind,
        p_after_sort: input.after?.sortOrder ?? null,
        p_after_id: input.after?.id ?? null,
        p_limit: input.limit + 1,
      })) as ModelCatalogSummary[]).map(withModelAbout),
  );
}
/**
 * The apps ask before a prompt goes to a company, by its name, so each model they read says who
 * makes it. Not part of a release: it is a fact of the model this build knows for every id, and
 * a model from a maker the app has never heard of then needs no app update.
 */
function withMaker<T extends { id: string }>(
  model: T,
  platform: ModelCatalogPlatform,
): T & { maker?: string } {
  const maker = platform === 'mobile' ? aiMakerForApps(model.id) : null;
  return maker ? { ...model, maker } : model;
}
export async function readModelCatalogDetails(
  revision: string,
  ids: string[],
  platform: ModelCatalogPlatform,
) {
  const code = codeCatalog(platform);
  if (code) {
    if (code.revision !== revision)
      throw new ModelCatalogTransportError(
        'CATALOG_REVISION_UNAVAILABLE',
        'Refresh the model catalog.',
        404,
      );
    return code.models
      .filter((m) => ids.includes(m.id))
      .map((m) => withMaker(m, platform));
  }
  return cached(
    `details:${platform}:${revision}:${ids.join(',')}`,
    60 * 60_000,
    async () => {
      const rows = (await rpc('read_model_catalog_v1_details', {
        p_revision: revision,
        p_ids: ids,
        p_platform: platform,
      })) as Array<{
        modelId: string;
        descriptor: unknown;
        releaseSchemaVersion: number;
        webEnabled?: boolean;
        mobileEnabled?: boolean;
      }>;
      return rows.map((row) =>
        withMaker(
          projectGenerationModelDescriptor(
            parsePublishedModelDescriptor(
              row.descriptor,
              row.modelId,
              row.releaseSchemaVersion,
              // The RPC only returns rows enabled for the requested platform;
              // the descriptor still reports both flags truthfully.
              { web: row.webEnabled === true, mobile: row.mobileEnabled === true },
            ),
            3,
          ),
          platform,
        ),
      );
    },
  );
}
