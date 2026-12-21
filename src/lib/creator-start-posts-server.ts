import 'server-only';

import { unstable_cache } from 'next/cache';

import { logBackendError } from '@/lib/backend-logger';
import { catalogVideoEntryFields } from '@/lib/catalog-video-entry';
import { VIDEO_MODELS } from '@/lib/client-generation-models';
import type { VideoRunMedia } from '@/lib/creator-run-inputs';
import { handStartPosts, type CreatorStartPost, type StartPostRemixForecast } from '@/lib/creator-start-posts';
import {
  fitVideoFormToModel,
  makesVideoLength,
  videoRunOnModel,
  type VideoFormHeld,
  type VideoFormSettings,
  type VideoModelLookup,
  type VideoRegistryEntry,
  type VideoRunOnModel,
} from '@/lib/creator-video-candidates';
import {
  CatalogError,
  GENERATION_MODEL_CATALOG_DESCRIPTOR_SCHEMA_VERSION,
  type GenerationModelCatalog,
  type GenerationModelQuote,
  type GenerationModelQuoteInput,
} from '@/lib/generation-model-catalog';
import { loadPublishedGenerationModelCatalog, quotePublishedGenerationModels } from '@/lib/generation-model-catalog-store';
import {
  HOME_SHELF_REVALIDATE_SECONDS,
  loadHomeShelfCreationsWithPosts,
  loadSharedHomeShelfCreations,
  remixQuoteSettings,
  withoutPost,
  type HomeShelfCreationWithPost,
  type HomeShelfIdentity,
  type ShelfGenerationRow,
} from '@/lib/home-shelf-server';
import type { RemixTool } from '@/lib/remix-tools';
import { createServiceClient } from '@/lib/server-helpers';

/**
 * Server side of the creators' "Start from a post" (`creator-start-posts.ts`): the Home
 * shelf's creations for this viewer, each video post with its remix's run priced on the
 * post's own model and settings, where the remix opens whatever the balance. The run is the
 * page's own (`videoRunOnModel` over entries built from the published catalog as the
 * browser builds them), so a card's price is the one the page shows once the remix opens.
 * What it costs does not depend on who asks, so one build per catalog release serves every
 * viewer.
 */

/** Part of the cache key: bump it whenever what a build holds changes. */
const START_POST_REMIX_BUILD_VERSION = 'creator-start-post-remixes-v3';
/** Part of the models' cache key: bump it whenever what a build holds changes. */
const START_POST_MODELS_BUILD_VERSION = 'creator-start-post-models-v1';

type StoredGeneration = Pick<ShelfGenerationRow, 'id' | 'workflow_settings' | 'share_input_media_for_remix'>;

export interface StartPostRemixDependencies {
  loadGenerations: (generationIds: string[]) => Promise<StoredGeneration[]>;
  /** The published web catalog, with full descriptors (the stored schema, inputs included). */
  loadCatalog: () => Promise<GenerationModelCatalog>;
  quote: (inputs: readonly GenerationModelQuoteInput[]) => Promise<Array<PromiseSettledResult<GenerationModelQuote>>>;
}

async function loadPublishedWebCatalog() {
  const snapshot = await loadPublishedGenerationModelCatalog({
    platform: 'web',
    schemaVersion: GENERATION_MODEL_CATALOG_DESCRIPTOR_SCHEMA_VERSION,
  });
  return snapshot.catalog;
}

const defaultDependencies: StartPostRemixDependencies = {
  async loadGenerations(generationIds) {
    const { data, error } = await createServiceClient()
      .from('generations')
      .select('id, workflow_settings, share_input_media_for_remix')
      .in('id', generationIds);
    if (error) throw error;
    return (data ?? []) as StoredGeneration[];
  },
  loadCatalog: loadPublishedWebCatalog,
  quote: (inputs) => quotePublishedGenerationModels(inputs, { platform: 'web' }),
};

/**
 * A shelf post's remix opens without its creator's media for anyone but its creator (the
 * shelf prices only those), so the run the forecast prices holds none. Its creator gets
 * their media back, so their own cards keep the shelf's price (`loadCreatorStartPosts`).
 */
const HOLDS_NOTHING: VideoFormHeld<VideoRunMedia> = {
  imageReferences: [],
  videoReferences: [],
  audioReferences: [],
  videoElements: [],
  subjects: [],
  hasStartFrame: false,
  hasEndFrame: false,
  preparedVoiceIds: [],
  characterIds: [],
  multiShotSeconds: 0,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * What the run holds once the remix opens: none of its creator's media, and Gemini Omni's
 * prepared voices and characters, which every remix keeps (`sanitizeWorkflowSettingsForRemix`
 * leaves them), at most three of each, as the page restores them.
 */
function heldOnRemix(stored: Record<string, unknown>): VideoFormHeld<VideoRunMedia> {
  const ids = (value: unknown) => (Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())).slice(0, 3)
    : []);
  return { ...HOLDS_NOTHING, preparedVoiceIds: ids(stored.preparedAudioIds), characterIds: ids(stored.characterIds) };
}

/**
 * The form a remix of the post opens with, as the page sets it: each setting the run kept
 * (`fetchRemixData`), the model's first mode where it kept none, and a value the model no
 * longer offers left out, so the fitting that follows gives it the model's default, as the
 * page's own check of its settings against the model does.
 */
function restoredForm(settings: Record<string, unknown>, entry: VideoRegistryEntry): VideoFormSettings {
  const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
  const offered = (value: string | undefined, options: readonly string[]) => (value !== undefined && options.includes(value) ? value : undefined);
  const duration = typeof settings.duration === 'number' && makesVideoLength(entry, settings.duration) ? settings.duration : undefined;
  // Left undefined, a setting takes the model's default in `fitVideoFormToModel`.
  return {
    mode: text(settings.mode) ?? entry.modeOptions[0]?.value ?? '',
    aspectRatio: offered(text(settings.aspectRatio), entry.aspectRatios as readonly string[]),
    resolution: offered(text(settings.resolution), entry.resolutions as readonly string[]),
    duration,
    sound: typeof settings.sound === 'boolean' ? settings.sound : undefined,
    fixedLens: typeof settings.fixedLens === 'boolean' ? settings.fixedLens : undefined,
    isMultiShot: false,
  } as unknown as VideoFormSettings;
}

type Run = VideoRunOnModel<VideoRunMedia>;
type PlannedPost = { postId: string; run: Run };

/**
 * Each run's price, by run. A run the catalog refuses (the model cannot take it) has none, and
 * so does one whose price could not be worked out while others' could: the shelf holds any
 * trending video, so one post's stored settings must not cost every other card its forecast.
 * A catalog that changed under the build, or a failure every run met, fails the build instead,
 * so nothing priced on a stale or unreadable catalog is kept and the cards fall back to the
 * shelf's own prices, where the page would wait and ask again.
 */
async function pricesOf(runs: readonly Run[], quote: StartPostRemixDependencies['quote']): Promise<Map<Run, number | null>> {
  const prices = new Map<Run, number | null>();
  if (runs.length === 0) return prices;
  const answers = await quote(runs.map((run) => run.quoteInput));
  const failures: unknown[] = [];
  answers.forEach((answer, index) => {
    if (answer.status === 'fulfilled') {
      prices.set(runs[index], answer.value.costCredits);
      return;
    }
    const { reason } = answer;
    if (reason instanceof CatalogError && reason.code === 'CATALOG_CHANGED') throw reason;
    const refused = reason instanceof CatalogError
      && (reason.code === 'INVALID_MODEL_SETTINGS' || reason.code === 'MODEL_UNAVAILABLE');
    if (!refused) failures.push(reason);
    prices.set(runs[index], null);
  });
  if (failures.length === 0) return prices;
  if (failures.length === runs.length) throw failures[0];
  logBackendError('creator_start_post_remix_unpriced', { error: failures[0], unpriced: failures.length });
  return prices;
}

/**
 * Each video post's remix priced on its own model and settings (`StartPostRemixForecast`),
 * by post id. A post whose run cannot be read as the page reads it (shared media, which the
 * page brings and prices; a multi-shot run; a model the web no longer offers; an original
 * the catalog will not price) has none, and its card keeps the shelf's own price.
 */
export async function buildStartPostRemixForecasts(
  posts: ReadonlyArray<{ postId: string; generationId: string }>,
  dependencies: Partial<StartPostRemixDependencies> = {},
): Promise<Record<string, StartPostRemixForecast>> {
  if (posts.length === 0) return {};
  const resolved = { ...defaultDependencies, ...dependencies };
  const [generations, catalog] = await Promise.all([
    resolved.loadGenerations(posts.map((post) => post.generationId)),
    resolved.loadCatalog(),
  ]);
  const videoModels = catalog.models.filter((model) => model.kind === 'video');
  const entries = new Map(videoModels.map((model) => [model.id, {
    ...((VIDEO_MODELS as unknown as Record<string, object | undefined>)[model.id] ?? {}),
    ...catalogVideoEntryFields(model),
  } as unknown as VideoRegistryEntry]));
  const models: VideoModelLookup = (modelId) => entries.get(modelId);
  const generationById = new Map(generations.map((generation) => [generation.id, generation]));

  const planned = posts.flatMap((post): PlannedPost[] => {
    const generation = generationById.get(post.generationId);
    const stored = isRecord(generation?.workflow_settings) ? generation.workflow_settings : {};
    const modelId = typeof stored.model === 'string' ? stored.model.trim() : '';
    const descriptor = videoModels.find((model) => model.id === modelId);
    const entry = entries.get(modelId);
    if (!generation || !descriptor || !entry || generation.share_input_media_for_remix === true) return [];
    const visible = remixQuoteSettings(descriptor, stored);
    if (!visible || visible.isMultiShot === true) return [];

    const run = videoRunOnModel({
      modelId,
      catalogRevision: catalog.revision,
      settings: fitVideoFormToModel(modelId, restoredForm(visible, entry), models),
      held: heldOnRemix(stored),
      models,
    });
    return run ? [{ postId: post.postId, run }] : [];
  });

  // Every post's run in one request.
  const prices = await pricesOf(planned.map((post) => post.run), resolved.quote);
  const forecasts: Record<string, StartPostRemixForecast> = {};
  for (const { postId, run } of planned) {
    const cost = prices.get(run) ?? null;
    if (cost !== null) forecasts[postId] = { cost };
  }
  return forecasts;
}

/**
 * Shared by every viewer: the forecasts depend only on the posts and the catalog release,
 * and both are the key (the release's revision, read from the store's short-lived copy), so
 * a release is priced on its own and a post taken off the shelf drops out of the key. The
 * posts are keyed in id order, so trending posts trading places price nothing again. A build
 * that throws is not kept.
 */
const loadCachedStartPostRemixForecasts = unstable_cache(
  async (postsKey: string, catalogRevision: string) => {
    void catalogRevision;
    return buildStartPostRemixForecasts(JSON.parse(postsKey) as Array<{ postId: string; generationId: string }>);
  },
  [START_POST_REMIX_BUILD_VERSION],
  { revalidate: HOME_SHELF_REVALIDATE_SECONDS },
);

/** The forecasts for the shelf's shared build of video posts: none where it has none, or they cannot be built. */
async function loadStartPostRemixForecasts(shelf: readonly HomeShelfCreationWithPost[]): Promise<Record<string, StartPostRemixForecast>> {
  try {
    const catalog = await loadPublishedWebCatalog();
    const videoPosts = shelf.flatMap((creation) => (
      creation.tool === 'video' && creation.price?.kind === 'credits' && creation.post.generationId
        ? [{ postId: creation.id, generationId: creation.post.generationId }]
        : []
    )).sort((a, b) => (a.postId < b.postId ? -1 : a.postId > b.postId ? 1 : 0));
    return videoPosts.length > 0 ? await loadCachedStartPostRemixForecasts(JSON.stringify(videoPosts), catalog.revision) : {};
  } catch (error) {
    logBackendError('creator_start_post_remix_forecasts_failed', { error });
    return {};
  }
}

/**
 * The model each post's remix opens on, by post id: its run's own `workflow_settings.model`, the
 * model its card is named for (`describeShelfPost`) and the creators open its remix on, rather
 * than the generation's `model` column, which a run may fill with its provider's id. A post whose
 * run names none is left out.
 */
export async function buildStartPostModels(
  posts: ReadonlyArray<{ postId: string; generationId: string }>,
  dependencies: Partial<Pick<StartPostRemixDependencies, 'loadGenerations'>> = {},
): Promise<Record<string, string>> {
  if (posts.length === 0) return {};
  const { loadGenerations } = { ...defaultDependencies, ...dependencies };
  // Each run once, in one order, whatever order the posts came in.
  const generations = await loadGenerations([...new Set(posts.map((post) => post.generationId))].sort());
  const runById = new Map(generations.map((generation) => [generation.id, generation.workflow_settings]));
  const models: Record<string, string> = {};
  for (const { postId, generationId } of posts) {
    const stored = runById.get(generationId);
    const modelId = isRecord(stored) && typeof stored.model === 'string' ? stored.model.trim() : '';
    if (modelId) models[postId] = modelId;
  }
  return models;
}

/** Shared by every viewer, as the forecasts are: keyed by the shelf's posts, in id order. A build that throws is not kept. */
const loadCachedStartPostModels = unstable_cache(
  async (postsKey: string) => buildStartPostModels(JSON.parse(postsKey) as Array<{ postId: string; generationId: string }>),
  [START_POST_MODELS_BUILD_VERSION],
  { revalidate: HOME_SHELF_REVALIDATE_SECONDS },
);

/** The models of the shelf's shared build of posts: none where they cannot be read, and the page then orders by tool alone. */
async function loadStartPostModels(shelf: readonly HomeShelfCreationWithPost[]): Promise<Record<string, string>> {
  const posts = shelf.flatMap((creation) => (
    creation.post.generationId ? [{ postId: creation.id, generationId: creation.post.generationId }] : []
  )).sort((a, b) => (a.postId < b.postId ? -1 : a.postId > b.postId ? 1 : 0));
  if (posts.length === 0) return {};
  try {
    return await loadCachedStartPostModels(JSON.stringify(posts));
  } catch (error) {
    logBackendError('creator_start_post_models_failed', { error });
    return {};
  }
}

/** What a creator page needs of the shelf's shared build beyond its cards: each post's model, and each video post's forecast. */
async function loadStartPostFacts(): Promise<{ models: Record<string, string>; forecasts: Record<string, StartPostRemixForecast> }> {
  const shared = await loadSharedHomeShelfCreations();
  const [models, forecasts] = await Promise.all([loadStartPostModels(shared), loadStartPostRemixForecasts(shared)]);
  return { models, forecasts };
}

/**
 * The creators' "Start from a post" for one viewer on one creator: the shelf's creations
 * (none where the Home shelf would draw none), each with the model its remix opens on and each
 * video post with its remix forecast, read alongside, handed as the page needs them
 * (`handStartPosts`): it shows six, its own tool's first and, within them, the model it is on. A
 * viewer's own post keeps the shelf's price: its remix brings their media back, which the
 * forecast does not hold. A forecast that cannot be built leaves the shelf's prices.
 */
export async function loadCreatorStartPosts(identity: HomeShelfIdentity, tool: RemixTool): Promise<CreatorStartPost[]> {
  // The facts are read from the shared build, alongside this viewer's own pool of it.
  const [creations, { models, forecasts }] = await Promise.all([
    loadHomeShelfCreationsWithPosts(identity),
    loadStartPostFacts(),
  ]);
  return handStartPosts(creations.map((creation): CreatorStartPost => ({
    ...withoutPost(creation),
    remix: creation.creator.id !== null && creation.creator.id === identity.viewerUserId ? null : forecasts[creation.id] ?? null,
    modelId: models[creation.id] ?? null,
  })), tool);
}
