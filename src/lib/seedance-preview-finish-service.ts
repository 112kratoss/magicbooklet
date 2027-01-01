import type { SupabaseClient } from '@supabase/supabase-js';

import { resolveLinkedAccountIds } from '@/lib/account-identity';
import { enforceBackendRateLimit, MEDIA_GENERATION_RATE_LIMIT } from '@/lib/backend-rate-limit';
import type { CatalogPlatform } from '@/lib/generation-model-catalog';
import {
  loadPublishedGenerationModelCatalog,
  type PublishedGenerationModelCatalogSnapshot,
} from '@/lib/generation-model-catalog-store';
import type { PersistGenerationInputCandidate } from '@/lib/generation-input-media';
import {
  calculateGenerationModelRuntimeCost,
  type GenerationModelOperationalConfig,
} from '@/lib/generation-model-runtime';
import { isQueuedRunHandle } from '@/lib/generation-run-handle';
import {
  generationCostChangedError,
  startSeedancePreviewFinishGeneration,
} from '@/lib/generation-services';
import {
  getGenerationStartIdempotencyKey,
  getGenerationStartLockOwner,
  hashGenerationStartRequest,
  withGenerationStartIdempotency,
} from '@/lib/generation-start-idempotency';
import { loadUnifiedGenerationCatalog } from '@/lib/unified-generation-start-service';
import { wholeSavedPrompt } from '@/lib/whole-saved-prompt';
import {
  isPreviewModel,
  isSeedanceFinishResolution,
  previewFinishResolutions,
  SEEDANCE_FINISHED_PREVIEW_KEY,
  SEEDANCE_PREVIEW_CLIP_SECONDS_KEY,
  SEEDANCE_PREVIEW_WORDS,
  seedanceFinishResolutionLabel,
  seedancePreviewFinishClosesAt,
  seedancePreviewFinishState,
  type PreviewModelId,
  type SeedanceFinishResolution,
  type SeedancePreviewFinishOffer,
} from '../../ugc-mobile/lib/seedance-preview/seedance-preview';

export type { SeedancePreviewFinishOffer };

/**
 * A preview's finish (owner, 2026-12-16 for Seedance 2.5, 2026-12-26 for Kling 4.5 Preview): its
 * offer, what each finish costs, and its start. A finish is priced as a direct run of the preview
 * at the finish's resolution, which is how Kie bills it: the resolution's rate, with-clip where
 * the preview was sent a clip, over the clips' seconds and the output's
 * (seedance-2-5-draft-2026-12-16.md; kling-4-5-preview.md, whose previews take no clip). The
 * price comes from the published catalog's operation, as every start's does.
 */

export const SEEDANCE_PREVIEW_COLUMNS =
  'id, user_id, model, status, prompt, duration, workflow_settings, prediction_id, created_at, archived_at, moderation_removed_at';

export interface SeedancePreviewRow {
  id: string;
  user_id: string;
  model: string | null;
  status: string | null;
  prompt: string | null;
  duration: number | null;
  workflow_settings: Record<string, unknown> | null;
  prediction_id: string | null;
  created_at: string | null;
  archived_at: string | null;
  moderation_removed_at: string | null;
}

export type SeedancePreviewFinishErrorCode =
  | 'NOT_FOUND'
  | 'NOT_A_PREVIEW'
  | 'PREVIEW_NOT_READY'
  | 'PREVIEW_EXPIRED'
  | 'PREVIEW_UNAVAILABLE'
  | 'PREVIEW_FINISH_IN_PROGRESS'
  | 'INVALID_REQUEST';

export class SeedancePreviewFinishError extends Error {
  status: number;
  code: SeedancePreviewFinishErrorCode;

  constructor(message: string, status: number, code: SeedancePreviewFinishErrorCode) {
    super(message);
    this.name = 'SeedancePreviewFinishError';
    this.status = status;
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function settingsOf(row: SeedancePreviewRow): Record<string, unknown> {
  return isRecord(row.workflow_settings) ? row.workflow_settings : {};
}

/**
 * The seconds of each clip the preview was sent, as its start measured them, or null where
 * they are unknown: a finish is then not priced, never priced as if it had no clip.
 */
export function seedancePreviewClipSeconds(row: SeedancePreviewRow): number[] | null {
  const value = settingsOf(row)[SEEDANCE_PREVIEW_CLIP_SECONDS_KEY];
  if (!Array.isArray(value)) return null;
  const seconds = value.map((entry) => (
    typeof entry === 'number' && Number.isFinite(entry) && entry > 0 ? entry : null
  ));
  return seconds.every((entry): entry is number => entry !== null) ? seconds : null;
}

/**
 * The caller's preview: theirs, or made as a guest since linked to them, as Studio's list and the
 * app's Creations show it (`resolveLinkedAccountIds`).
 */
export async function loadOwnSeedancePreview(
  adminSupabase: SupabaseClient,
  userId: string,
  generationId: string,
  ownerUserIds?: string[],
): Promise<SeedancePreviewRow> {
  const owners = ownerUserIds ?? await resolveLinkedAccountIds(adminSupabase, userId);
  const { data, error } = await adminSupabase
    .from('generations')
    .select(SEEDANCE_PREVIEW_COLUMNS)
    .eq('id', generationId)
    .in('user_id', owners)
    .maybeSingle();
  if (error) throw error;
  if (!isRecord(data)) {
    throw new SeedancePreviewFinishError('Creation not found.', 404, 'NOT_FOUND');
  }
  return data as unknown as SeedancePreviewRow;
}

/**
 * Whether a finish of this preview at this resolution is still running. The clients keep a key
 * per finish only in memory, so after a lost answer and a reload a press comes with a new one:
 * this keeps that press from starting, and charging for, the same finish again.
 */
async function seedancePreviewFinishUnderWay(
  adminSupabase: SupabaseClient,
  ownerUserIds: string[],
  previewId: string,
  resolution: SeedanceFinishResolution,
): Promise<boolean> {
  const { data, error } = await adminSupabase
    .from('generations')
    .select('id')
    .in('user_id', ownerUserIds)
    .eq(`workflow_settings->>${SEEDANCE_FINISHED_PREVIEW_KEY}`, previewId)
    .eq('workflow_settings->>resolution', resolution)
    .in('status', ['pending', 'waiting', 'processing'])
    .limit(1);
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

/** Why this preview cannot be finished now, or null when it can. */
export function seedancePreviewFinishRefusal(
  row: SeedancePreviewRow,
  now: number,
): SeedancePreviewFinishError | null {
  const settings = settingsOf(row);
  const state = seedancePreviewFinishState({
    model: row.model,
    resolution: typeof settings.resolution === 'string' ? settings.resolution : null,
    status: row.status,
    createdAt: row.created_at,
  }, now);
  if (state === 'not-a-preview') {
    return new SeedancePreviewFinishError('Only a preview can be finished.', 409, 'NOT_A_PREVIEW');
  }
  if (row.archived_at || row.moderation_removed_at) {
    return new SeedancePreviewFinishError(SEEDANCE_PREVIEW_WORDS.closed, 409, 'PREVIEW_UNAVAILABLE');
  }
  if (state === 'not-ready') {
    return new SeedancePreviewFinishError(SEEDANCE_PREVIEW_WORDS.notReady, 409, 'PREVIEW_NOT_READY');
  }
  if (state === 'closed') {
    return new SeedancePreviewFinishError(SEEDANCE_PREVIEW_WORDS.closed, 409, 'PREVIEW_EXPIRED');
  }
  if (!row.prediction_id || typeof row.duration !== 'number' || !(row.duration > 0)) {
    return new SeedancePreviewFinishError(SEEDANCE_PREVIEW_WORDS.closed, 409, 'PREVIEW_UNAVAILABLE');
  }
  if (seedancePreviewClipSeconds(row) === null) {
    return new SeedancePreviewFinishError(SEEDANCE_PREVIEW_WORDS.closed, 409, 'PREVIEW_UNAVAILABLE');
  }
  return null;
}

/** A finish's price: a direct run of the preview at `resolution`, from the published operation. */
export function priceSeedancePreviewFinish(
  operation: GenerationModelOperationalConfig,
  row: SeedancePreviewRow,
  resolution: SeedanceFinishResolution,
): number {
  const clips = seedancePreviewClipSeconds(row);
  if (clips === null || typeof row.duration !== 'number') {
    throw new SeedancePreviewFinishError(SEEDANCE_PREVIEW_WORDS.closed, 409, 'PREVIEW_UNAVAILABLE');
  }
  return calculateGenerationModelRuntimeCost(
    operation,
    { resolution, duration: row.duration },
    {
      counts: { images: 0, videos: clips.length, audios: 0, preparedAudios: 0, characters: 0 },
      slotCounts: clips.length > 0 ? { videoReferences: clips.length } : {},
      slotDurationsSeconds: clips.length > 0 ? { videoReferences: clips } : {},
      referenceVideoDurationsSeconds: clips,
    },
  );
}

/** The model of a row `seedancePreviewFinishRefusal` let through. */
function requirePreviewModel(row: SeedancePreviewRow): PreviewModelId {
  if (isPreviewModel(row.model)) return row.model;
  throw new SeedancePreviewFinishError(SEEDANCE_PREVIEW_WORDS.closed, 409, 'PREVIEW_UNAVAILABLE');
}

function requirePreviewOperation(
  snapshot: PublishedGenerationModelCatalogSnapshot,
  model: PreviewModelId,
): GenerationModelOperationalConfig {
  const operation = snapshot.operations.get(model);
  if (!operation) {
    throw new SeedancePreviewFinishError(SEEDANCE_PREVIEW_WORDS.closed, 409, 'PREVIEW_UNAVAILABLE');
  }
  return operation;
}

/**
 * The published `finish` provider id, read strictly: the map's resolver falls back to the
 * default id, which would send the finish's body to the preview's own model.
 */
function requireFinishProviderModelId(operation: GenerationModelOperationalConfig): string {
  const configured = operation.providerModelMap.finish;
  if (typeof configured === 'string' && configured.trim()) return configured;
  throw new SeedancePreviewFinishError(SEEDANCE_PREVIEW_WORDS.closed, 409, 'PREVIEW_UNAVAILABLE');
}

export async function readSeedancePreviewFinishOffer({
  adminSupabase,
  userId,
  generationId,
  platform,
  now = Date.now(),
  loadCatalog = loadPublishedGenerationModelCatalog,
}: {
  adminSupabase: SupabaseClient;
  userId: string;
  generationId: string;
  platform: CatalogPlatform;
  now?: number;
  loadCatalog?: typeof loadPublishedGenerationModelCatalog;
}): Promise<SeedancePreviewFinishOffer> {
  const row = await loadOwnSeedancePreview(adminSupabase, userId, generationId);
  const refusal = seedancePreviewFinishRefusal(row, now);
  if (refusal?.code === 'NOT_A_PREVIEW') throw refusal;
  const closesAt = seedancePreviewFinishClosesAt(row.model, row.created_at);
  const offer = {
    generationId: row.id,
    closesAt: closesAt === null ? null : new Date(closesAt).toISOString(),
  };
  if (refusal) {
    return {
      ...offer,
      state: refusal.code === 'PREVIEW_NOT_READY' ? 'not-ready' : 'closed',
      catalogRevision: null,
      options: [],
    };
  }
  const snapshot = await loadUnifiedGenerationCatalog(loadCatalog, platform);
  const operation = requirePreviewOperation(snapshot, requirePreviewModel(row));
  requireFinishProviderModelId(operation);
  return {
    ...offer,
    state: 'open',
    catalogRevision: snapshot.catalog.revision,
    options: previewFinishResolutions(row.model).map((resolution) => ({
      resolution,
      label: seedanceFinishResolutionLabel(resolution),
      costCredits: priceSeedancePreviewFinish(operation, row, resolution),
    })),
  };
}

/** The preview's kept inputs, as copies for the finish's own recipe. */
async function previewInputCandidates(
  adminSupabase: SupabaseClient,
  previewId: string,
): Promise<PersistGenerationInputCandidate[]> {
  const { data, error } = await adminSupabase
    .from('generation_input_media')
    .select('media_type, role, label, storage_path, source_generation_id, sort_order, metadata')
    .eq('generation_id', previewId)
    .order('sort_order', { ascending: true });
  if (error) throw error;
  return (Array.isArray(data) ? data : []).flatMap((row) => {
    if (!isRecord(row) || typeof row.storage_path !== 'string' || typeof row.media_type !== 'string') return [];
    return [{
      mediaType: row.media_type as PersistGenerationInputCandidate['mediaType'],
      role: String(row.role) as PersistGenerationInputCandidate['role'],
      label: typeof row.label === 'string' ? row.label : null,
      sourceStoragePath: row.storage_path,
      sourceGenerationId: typeof row.source_generation_id === 'string' ? row.source_generation_id : null,
      ...(typeof row.sort_order === 'number' ? { sortOrder: row.sort_order } : {}),
      metadata: isRecord(row.metadata) ? row.metadata : null,
    }];
  });
}

function readFinishRequest(body: Record<string, unknown>): {
  resolution: SeedanceFinishResolution;
  expectedCostCredits: number;
} {
  const { resolution, expectedCostCredits } = body;
  if (!isSeedanceFinishResolution(resolution)) {
    throw new SeedancePreviewFinishError('Choose 1080p or 4K.', 400, 'INVALID_REQUEST');
  }
  // The price the person was shown is required: a finish is never charged above it.
  if (typeof expectedCostCredits !== 'number' || !Number.isInteger(expectedCostCredits) || expectedCostCredits < 0) {
    throw new SeedancePreviewFinishError('The finish’s price is missing. Reload, then try again.', 400, 'INVALID_REQUEST');
  }
  return { resolution, expectedCostCredits };
}

/** The model a replayed finish was recorded under: a replay starts nothing, so it read no preview. */
async function replayedFinishModel(
  adminSupabase: SupabaseClient,
  finishGenerationId: string | null | undefined,
): Promise<string | null> {
  if (!finishGenerationId) return null;
  const { data, error } = await adminSupabase
    .from('generations')
    .select('model')
    .eq('id', finishGenerationId)
    .maybeSingle();
  if (error) throw error;
  return isRecord(data) && typeof data.model === 'string' ? data.model : null;
}

export interface SeedancePreviewFinishStartPayload {
  success: true;
  predictionId: string;
  generationId: string | null;
  status: 'waiting' | 'processing';
  queued?: true;
  remainingCredits: number;
  cost: number;
  catalogRevision: string;
  /** The preview's model; null only for a replay whose creation has since been deleted. */
  modelId: string | null;
  idempotentReplay?: true;
}

export async function startSeedancePreviewFinishForRoute({
  request,
  body,
  userId,
  generationId,
  adminSupabase,
  platform,
  now = Date.now(),
  loadCatalog = loadPublishedGenerationModelCatalog,
  startFinish = startSeedancePreviewFinishGeneration,
}: {
  request: Request;
  body: Record<string, unknown>;
  userId: string;
  generationId: string;
  adminSupabase: SupabaseClient;
  platform: CatalogPlatform;
  now?: number;
  loadCatalog?: typeof loadPublishedGenerationModelCatalog;
  startFinish?: typeof startSeedancePreviewFinishGeneration;
}): Promise<SeedancePreviewFinishStartPayload> {
  const { resolution, expectedCostCredits } = readFinishRequest(body);
  await enforceBackendRateLimit(adminSupabase, { ...MEDIA_GENERATION_RATE_LIMIT, key: userId });

  // Read once, so a replay answers a revision too: the published one, as a first start would.
  const snapshot = await loadUnifiedGenerationCatalog(loadCatalog, platform);
  const catalogRevision = snapshot.catalog.revision;
  let startedModel: PreviewModelId | null = null;
  const result = await withGenerationStartIdempotency({
    client: adminSupabase,
    userId,
    idempotencyKey: getGenerationStartIdempotencyKey(request, body),
    // What is finished, and at what: the preview is part of it, so one key for two previews is a
    // conflict. The price shown is not: a retry after the price moved replays the finish it may
    // have started rather than be refused, and the press after that start a second one.
    requestHash: hashGenerationStartRequest({ resolution, seedancePreviewGenerationId: generationId }),
    owner: getGenerationStartLockOwner(request),
    start: async (clientRequestKeyHash) => {
      const owners = await resolveLinkedAccountIds(adminSupabase, userId);
      const row = await loadOwnSeedancePreview(adminSupabase, userId, generationId, owners);
      const refusal = seedancePreviewFinishRefusal(row, now);
      if (refusal) throw refusal;
      if (await seedancePreviewFinishUnderWay(adminSupabase, owners, row.id, resolution)) {
        throw new SeedancePreviewFinishError(SEEDANCE_PREVIEW_WORDS.finishUnderWay, 409, 'PREVIEW_FINISH_IN_PROGRESS');
      }
      const model = requirePreviewModel(row);
      const offered = previewFinishResolutions(model);
      if (!offered.includes(resolution)) {
        throw new SeedancePreviewFinishError(
          `Choose ${offered.map(seedanceFinishResolutionLabel).join(' or ')}.`,
          400,
          'INVALID_REQUEST',
        );
      }
      const operation = requirePreviewOperation(snapshot, model);
      const providerModelId = requireFinishProviderModelId(operation);
      const cost = priceSeedancePreviewFinish(operation, row, resolution);
      // Never charged above the price shown: a higher one sends the person to look again.
      if (cost > expectedCostCredits) throw generationCostChangedError();
      startedModel = model;
      return startFinish({
        creditSupabase: adminSupabase,
        userId,
        clientRequestKeyHash,
        model,
        preview: {
          id: row.id,
          predictionId: row.prediction_id as string,
          // A preview whose prompt was saved cut gives its finish the whole one, where it kept it.
          prompt: row.prompt && wholeSavedPrompt({ prompt: row.prompt, model: row.model, workflowSettings: settingsOf(row) }),
          duration: row.duration as number,
          workflowSettings: settingsOf(row),
          inputs: await previewInputCandidates(adminSupabase, row.id),
        },
        providerModelId,
        resolution,
        cost,
        catalogRevision,
      });
    },
  });

  const queued = isQueuedRunHandle(result);
  return {
    success: true,
    predictionId: result.predictionId,
    generationId: result.generationId ?? null,
    status: queued ? 'waiting' : 'processing',
    ...(queued ? { queued: true as const } : {}),
    remainingCredits: result.remainingCredits,
    cost: result.cost,
    catalogRevision,
    modelId: startedModel ?? await replayedFinishModel(adminSupabase, result.generationId),
    ...(result.idempotentReplay ? { idempotentReplay: true as const } : {}),
  };
}
