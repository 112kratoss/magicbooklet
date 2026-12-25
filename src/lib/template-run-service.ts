import 'server-only';
import { logBackendError, logBackendWarning } from '@/lib/backend-logger';

import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';

import type { SupabaseClient } from '@supabase/supabase-js';

import { canUserCreateDurableUpload } from '@/lib/account-deletion-guard';
import { resolveLinkedAccountIds } from '@/lib/account-identity';
import { appAsksAboutModelAlone } from '@/lib/app-model-maker-consent';
import { CatalogError } from '@/lib/generation-model-catalog';
import {
} from '@/lib/generation-services';
import { syncGenerationStatuses } from '@/lib/generation-status-sync';
import {
  getGenerationStartRefusal,
  getProviderInputRefusal,
  getPublicGenerationStartFailure,
  normalizeGenerationStartFailureCode,
  PROVIDER_INPUT_REFUSED_MESSAGE,
  requiresReplacementGenerationInput,
  type GenerationStartFailureCode,
} from '@/lib/generation-public-failure';
import {
  loadCompiledDraftForTemplate,
  loadMediaTemplateRow,
  resolveTemplateCatalogMediaUrl,
} from '@/lib/media-template-service';
import {
  isRecord,
  MediaTemplateError,
  type CompiledTemplateGraph,
  type TemplateInputSlot,
  type TemplateMediaKind,
  type TemplateRunDto,
  type TemplateRunLinkedPostDto,
  type TemplateRunStatus,
  type TemplateVersionSnapshot,
} from '@/lib/media-template-types';
import {
  getTemplateStepDefinitions,
} from '@/lib/template-graph-compiler';
import { enqueueTemplateRunJob } from '@/lib/template-run-jobs';
import {
  getTemplateInputExtensions,
  getTemplateInputMaxBytes,
  validateTemplateInputBlob,
  validateTemplateInputDescriptor,
} from '@/lib/template-input-preflight';
import {
  abortNullableUploadByteConsumption,
  abortUploadBytesBeforeIssue,
  completeUploadByteConsumptions,
  isDefinitiveSupabaseMutationRejection,
  markUploadBytesIssued,
  reserveUploadBytes,
  type UploadConsumptionClaim,
} from '@/lib/upload-byte-admission';
import { parseCanonicalStorageLocation } from '@/lib/storage-ownership';
import {
  deleteReservedObjectAndConfirm,
  finalizeUploadForConsumption,
} from '@/lib/upload-finalization';
import { resolveOwnedStoredMediaUrl } from '@/lib/server-helpers';
import { resolveTemplateRunMedia, type TemplateMediaGeneration } from '@/lib/template-run-media-delivery';
import { notifyTemplateRunStepRefused, notifyTemplateRunStopped } from '@/lib/mobile-notifications';
import {
  notifyRunStepGenerationFailed,
  notifyRunStepStartFailure,
} from '@/lib/run-step-start-failure-notification';
import {
  getIncomingEdges,
  getNodeById,
  inspectWorkflowNodeDependencies,
  isApprovalGateNode,
  normalizeWorkflowGraph,
  updateNodeRunState,
  type ApprovalGateNodeData,
  type ImageInputNodeData,
  type VideoInputNodeData,
  type WorkflowCanvasGraph,
  type WorkflowCanvasNode,
} from '@/lib/workflow-canvas';
import { executeWorkflowRunnableNode } from '@/lib/workflow-runner';
import { withProviderAdmissionTurn } from '@/lib/provider-admission';

const TEMPLATE_INPUT_BUCKET = 'template_inputs' as const;
const TEMPLATE_CATALOG_OUTDATED_MESSAGE =
  'This template was published against a model catalog that is no longer available. It cannot generate until its creator republishes it.';
const TEMPLATE_CANCELLED_MID_GENERATION_MESSAGE =
  'This step was already generating when the run was cancelled, so its credits stay spent.';
// What a person is told who approves or retries a step of a run that has ended.
const TEMPLATE_RUN_ENDED_MESSAGE = 'This run has ended. Start a new run to try the template again.';
// What an account is told that starts, uploads to, approves or retries a run
// it started as a guest before signing in (see `RunAccess`).
const TEMPLATE_RUN_FROM_LINKED_GUEST_MESSAGE =
  'Runs started before you signed in can only be viewed or cancelled. Start a new run to try the template again.';
// What the person reads on a run the worker could not carry on with.
export const TEMPLATE_RUN_ABANDONED_MESSAGE =
  'This run stopped because of a problem on our side and could not be resumed. Start a new run to try again.';
// Without a note of its own, a cancelled step is drawn with the retry advice
// a failed one gets, which nobody can follow in a run that has ended.
const TEMPLATE_ABANDONED_STEP_MESSAGE = 'This step was not finished because the run stopped.';
const TEMPLATE_ABANDONED_MID_GENERATION_MESSAGE =
  'This step was still generating when the run stopped, so its credits stay spent.';
// What the person reads on a step the database refused to start. A row that
// was ever started follows its generation and is not started again, so a step
// that gets this never held credits.
const TEMPLATE_STEP_REFUSED_MESSAGE =
  'This step could not be started because of a problem on our side. No credits were used for it. Retry it to continue.';
// A retry is a new row for the same node, and this one would be refused as a
// new row too.
const TEMPLATE_STEP_REFUSED_FOR_GOOD_MESSAGE =
  'This step could not be started because of a problem on our side, and retrying it will not help. No credits were used for it. Start a new run to try again.';
// What a step the worker tries again by itself says while it waits. The
// provider's own words ask for a retry, which is offered only once the wait
// is over.
const TEMPLATE_STEP_BUSY_WAIT_MESSAGE = 'The provider is busy. We\'ll keep trying for up to 30 minutes.';
const MAX_IDEMPOTENCY_KEY_LENGTH = 256;
const ACTIVE_GENERATION_STATUSES = new Set(['pending', 'waiting', 'processing']);
const TERMINAL_RUN_STATUSES = new Set<TemplateRunStatus>(['succeeded', 'failed', 'cancelled']);
// How long a step is tried again while the provider, or our own gate in front
// of it, turns it away as busy. Each try that gets as far as the gate holds
// and returns the step's credits and leaves a refunded generation behind, so
// the wait has to end. The step then fails with the busy message, and a retry
// by hand starts the wait again.
const STEP_BUSY_RETRY_WINDOW_MS = 30 * 60 * 1000;

const RUN_SELECT = [
  'id', 'template_id', 'template_version_id', 'user_id', 'graph_snapshot',
  'graph_hash', 'input_manifest', 'input_storage_paths', 'output_node_id',
  'output_kind', 'status', 'estimated_total_credits',
  'estimated_remaining_credits', 'credits_used', 'result_url',
  'result_generation_id',
  'error_message', 'is_test', 'source_canvas_revision', 'catalog_revision',
  'completed_at', 'inputs_deleted_at', 'usage_counted_at', 'created_at',
  'updated_at',
].join(', ');

const STEP_SELECT = [
  'id', 'run_id', 'node_id', 'attempt', 'kind', 'media_kind', 'label',
  'status', 'generation_id', 'output_url', 'error_message', 'can_retry',
  'estimated_credits', 'input_snapshot', 'output_snapshot', 'approved_at',
  'started_at', 'finished_at', 'created_at',
].join(', ');

const GENERATION_SELECT = [
  'id', 'status', 'prediction_id', 'output_url', 'error_message', 'cost',
  'actual_cost', 'template_run_id', 'template_run_step_id', 'created_at',
  'completed_at',
  'user_id', 'playback_rendition_path', 'playback_rendition_source',
  'playback_rendition_status', 'preview_url', 'preview_status',
].join(', ');

type TemplateRunRow = {
  id: string;
  template_id: string;
  template_version_id: string | null;
  user_id: string;
  graph_snapshot: unknown;
  graph_hash: string;
  input_manifest: unknown;
  input_storage_paths: unknown;
  output_node_id: string;
  output_kind: TemplateMediaKind;
  status: TemplateRunStatus;
  estimated_total_credits: number;
  estimated_remaining_credits: number;
  credits_used: number;
  result_url: string | null;
  result_generation_id: string | null;
  error_message: string | null;
  is_test: boolean;
  source_canvas_revision: number | null;
  catalog_revision: string | null;
  completed_at: string | null;
  inputs_deleted_at: string | null;
  usage_counted_at: string | null;
  created_at: string;
  updated_at: string;
};

type TemplateRunStepRow = {
  id: string;
  run_id: string;
  node_id: string;
  attempt: number;
  kind: 'generation' | 'approval';
  media_kind: TemplateMediaKind;
  label: string;
  status: 'queued' | 'processing' | 'awaiting_approval' | 'succeeded' | 'failed' | 'cancelled';
  generation_id: string | null;
  output_url: string | null;
  error_message: string | null;
  can_retry: boolean;
  estimated_credits: number;
  input_snapshot: unknown;
  output_snapshot: unknown;
  approved_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
};

type GenerationRow = TemplateMediaGeneration & {
  id: string;
  status: string;
  prediction_id: string | null;
  output_url: string | null;
  error_message: string | null;
  cost: number | null;
  actual_cost: number | null;
  template_run_id: string | null;
  template_run_step_id: string | null;
  created_at: string;
  completed_at: string | null;
};

type RunState = {
  run: TemplateRunRow;
  snapshot: TemplateVersionSnapshot;
  steps: TemplateRunStepRow[];
  latestSteps: Map<string, TemplateRunStepRow>;
  generations: Map<string, GenerationRow>;
};

function asInputSlots(value: unknown): TemplateInputSlot[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const key = typeof entry.key === 'string' ? entry.key : '';
    const kind = entry.kind === 'image' || entry.kind === 'video' ? entry.kind : null;
    const label = typeof entry.label === 'string' ? entry.label : '';
    if (!key || !kind || !label) return [];
    const description = typeof entry.description === 'string' && entry.description.trim()
      ? entry.description.trim()
      : undefined;
    return [{ key, kind, label, ...(description ? { description } : {}), required: true as const }];
  });
}

function asStoragePaths(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && Boolean(entry[1])));
}

function asSnapshot(run: TemplateRunRow): TemplateVersionSnapshot {
  if (!isRecord(run.graph_snapshot) || !isRecord(run.graph_snapshot.graph)) {
    throw new MediaTemplateError('Template run configuration is invalid.', 500, 'INVALID_RUN_SNAPSHOT');
  }
  const value = run.graph_snapshot;
  return {
    ...(value as unknown as TemplateVersionSnapshot),
    graph: value.graph as Record<string, unknown>,
    graphHash: typeof value.graphHash === 'string' ? value.graphHash : run.graph_hash,
    outputNodeId: typeof value.outputNodeId === 'string' ? value.outputNodeId : run.output_node_id,
    outputKind: value.outputKind === 'image' || value.outputKind === 'video'
      ? value.outputKind
      : run.output_kind,
    inputSlots: asInputSlots(value.inputSlots ?? run.input_manifest),
    inputNodeIds: isRecord(value.inputNodeIds)
      ? Object.fromEntries(Object.entries(value.inputNodeIds)
        .filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
      : {},
    nodeCosts: isRecord(value.nodeCosts)
      ? Object.fromEntries(Object.entries(value.nodeCosts)
        .filter((entry): entry is [string, number] => typeof entry[1] === 'number'))
      : {},
    estimatedTotalCredits: typeof value.estimatedTotalCredits === 'number'
      ? value.estimatedTotalCredits
      : run.estimated_total_credits,
    catalogRevision: typeof value.catalogRevision === 'string' ? value.catalogRevision : run.catalog_revision,
    templateId: typeof value.templateId === 'string' ? value.templateId : run.template_id,
    templateVersionId: typeof value.templateVersionId === 'string' ? value.templateVersionId : run.template_version_id,
    templateTitle: typeof value.templateTitle === 'string' ? value.templateTitle : 'Template creation',
    sourceCanvasId: typeof value.sourceCanvasId === 'string' ? value.sourceCanvasId : '',
    sourceCanvasRevision: typeof value.sourceCanvasRevision === 'number'
      ? value.sourceCanvasRevision
      : run.source_canvas_revision ?? 0,
  };
}

function latestStepsByNode(steps: TemplateRunStepRow[]) {
  const latest = new Map<string, TemplateRunStepRow>();
  for (const step of steps) {
    const current = latest.get(step.node_id);
    if (!current || step.attempt > current.attempt) latest.set(step.node_id, step);
  }
  return latest;
}

function stepFailureCode(step: TemplateRunStepRow): GenerationStartFailureCode | null {
  if (!isRecord(step.output_snapshot)) return null;
  return normalizeGenerationStartFailureCode(step.output_snapshot.failureCode);
}

function failureSnapshot(step: TemplateRunStepRow, failureCode: GenerationStartFailureCode) {
  return {
    ...(isRecord(step.output_snapshot) ? step.output_snapshot : {}),
    failureCode,
  };
}

/** When a step that is waiting on a busy provider was first turned away. */
function stepBusySince(step: TemplateRunStepRow): number | null {
  if (!isRecord(step.output_snapshot)) return null;
  const since = step.output_snapshot.busySince;
  const time = typeof since === 'string' ? Date.parse(since) : Number.NaN;
  return Number.isFinite(time) ? time : null;
}

/**
 * Whether a step is the attempt a retry by hand wrote when the write that sets
 * its run going again was lost. The worker leaves a run that waits on the
 * person alone, and a client that read the run again knows only this attempt,
 * so retrying it is what sets the run going. The caller passes the latest
 * attempt of its node. An attempt 0 has not been tried and waits on the steps
 * before it; one waiting out a busy provider is the worker's to try.
 */
function isStrandedRetryAttempt(run: Pick<TemplateRunRow, 'status'>, step: TemplateRunStepRow) {
  return step.kind === 'generation'
    && step.status === 'queued'
    && step.attempt > 0
    && step.can_retry
    && stepBusySince(step) === null
    && (run.status === 'needs_attention' || run.status === 'awaiting_approval');
}

/**
 * Who a run is loaded for. A run is its owner's: the identity that started
 * it, a guest's included (D4). A guest's run keeps the guest's id after the
 * guest signs in, as everything a guest made does (the link moves balances
 * only), so `ownerOrLinked` also admits the account the guest was linked to:
 * it reads the run and may cancel it, as it reads, archives and deletes the
 * guest's other creations. Starting, uploading, approving and retrying stay
 * the owner's: each sets paid work going that is charged to the run's owner,
 * whose credits the link moved to the account, and its uploads are kept
 * under the owner's id. Such an account is told why rather than "not found".
 */
type RunAccess = 'owner' | 'ownerOrLinked';

async function loadOwnedRun(
  client: SupabaseClient,
  runId: string,
  userId: string,
  access: RunAccess = 'owner',
): Promise<TemplateRunRow> {
  const { data, error } = await client.from('template_runs').select(RUN_SELECT)
    .eq('id', runId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (data) return data as unknown as TemplateRunRow;
  const linkedRun = await loadLinkedGuestRun(client, runId, userId);
  if (!linkedRun) throw new MediaTemplateError('Template run not found.', 404, 'RUN_NOT_FOUND');
  if (access === 'ownerOrLinked') return linkedRun;
  throw new MediaTemplateError(TEMPLATE_RUN_FROM_LINKED_GUEST_MESSAGE, 409, 'RUN_FROM_LINKED_GUEST');
}

/**
 * The run when its owner is a guest identity since linked to this account,
 * otherwise null. Asked only after the caller's own read missed, so a run of
 * one's own costs no lookup. A failed lookup of the linked ids reads as none
 * (`resolveLinkedAccountIds`), which leaves the run someone else's.
 */
async function loadLinkedGuestRun(client: SupabaseClient, runId: string, userId: string) {
  const linkedIds = (await resolveLinkedAccountIds(client, userId)).filter((id) => id !== userId);
  if (!linkedIds.length) return null;
  const { data, error } = await client.from('template_runs').select(RUN_SELECT)
    .eq('id', runId).in('user_id', linkedIds).maybeSingle();
  if (error) throw error;
  return data as unknown as TemplateRunRow | null;
}

async function loadRunSteps(client: SupabaseClient, runId: string): Promise<TemplateRunStepRow[]> {
  const { data, error } = await client.from('template_run_steps').select(STEP_SELECT)
    .eq('run_id', runId).order('attempt', { ascending: true }).order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as unknown as TemplateRunStepRow[];
}

async function loadRunGenerations(client: SupabaseClient, runId: string): Promise<Map<string, GenerationRow>> {
  const { data, error } = await client.from('generations').select(GENERATION_SELECT)
    .eq('template_run_id', runId);
  if (error) throw error;
  return new Map(((data ?? []) as unknown as GenerationRow[]).map((row) => [row.id, row]));
}

type StepGeneration = Pick<GenerationRow, 'id' | 'status' | 'created_at' | 'template_run_id'>;

/** The generation a step row was started with. A step row has at most one. */
async function loadStepGeneration(client: SupabaseClient, stepId: string) {
  const { data, error } = await client.from('generations').select('id, status, created_at, template_run_id')
    .eq('template_run_step_id', stepId).maybeSingle();
  if (error) throw error;
  return data as StepGeneration | null;
}

async function loadRunState(
  client: SupabaseClient,
  runId: string,
  userId: string,
  access: RunAccess = 'owner',
): Promise<RunState> {
  const run = await loadOwnedRun(client, runId, userId, access);
  const [steps, generations] = await Promise.all([
    loadRunSteps(client, run.id),
    loadRunGenerations(client, run.id),
  ]);
  return {
    run,
    snapshot: asSnapshot(run),
    steps,
    latestSteps: latestStepsByNode(steps),
    generations,
  };
}

/**
 * The post the owner made from a run's result. A guest cannot post, so the
 * post made from a guest's run is the account's the guest was linked to,
 * which `ownerIds` names when that account is the reader. A post deleted
 * after it sold is kept as a tombstone for its buyers and counts as gone. A
 * failed read leaves the run without it rather than failing the whole run read.
 */
async function loadLinkedResultPost(
  client: SupabaseClient,
  ownerIds: string[],
  generationId: string,
): Promise<TemplateRunLinkedPostDto | null> {
  const { data, error } = await client.from('posts').select('id, visibility, archived_at, tombstoned_at')
    .eq('generation_id', generationId).in('user_id', ownerIds).maybeSingle();
  if (error) {
    logBackendError('template_run_linked_post_unavailable', { generationId, error });
    return null;
  }
  const post = data as {
    id: string;
    visibility: TemplateRunLinkedPostDto['visibility'];
    archived_at: string | null;
    tombstoned_at: string | null;
  } | null;
  if (!post || post.tombstoned_at) return null;
  return { id: post.id, visibility: post.archived_at ? 'private' : post.visibility };
}

function generationCredits(generations: Iterable<GenerationRow>): number {
  let credits = 0;
  for (const generation of generations) {
    if (typeof generation.actual_cost === 'number') credits += Math.max(0, generation.actual_cost);
    else if (generation.status !== 'failed') credits += Math.max(0, generation.cost ?? 0);
  }
  return credits;
}

/** `readerUserId` is who the run is read for: its owner, or an account its guest owner was linked to. */
async function toRunDto(
  client: SupabaseClient,
  state: RunState,
  readerUserId: string = state.run.user_id,
): Promise<TemplateRunDto> {
  const inputSlots = asInputSlots(state.run.input_manifest);
  const storedInputs = asStoragePaths(state.run.input_storage_paths);
  const publicInputs = Object.fromEntries(inputSlots.flatMap((slot) => storedInputs[slot.key]
    ? [[slot.key, 'uploaded']]
    : []));
  const graph = normalizeWorkflowGraph(state.snapshot.graph as Partial<WorkflowCanvasGraph>);
  const orderedLatestSteps = topologicalNodes(graph).flatMap((node) => {
    const step = state.latestSteps.get(node.id);
    return step ? [step] : [];
  });
  const resultGenerationId = state.run.result_generation_id;
  const [media, linkedPost] = await Promise.all([
    resolveTemplateRunMedia({
      client, ownerId: state.run.user_id, runId: state.run.id, generations: state.generations.values(),
      outputs: [
        ...orderedLatestSteps.map((step) => ({ url: step.output_url, generationId: step.generation_id, kind: step.media_kind })),
        { url: state.run.result_url, generationId: resultGenerationId, kind: state.run.output_kind },
      ],
    }),
    resultGenerationId
      ? loadLinkedResultPost(client, Array.from(new Set([state.run.user_id, readerUserId])), resultGenerationId)
      : null,
  ]);
  const steps = orderedLatestSteps.map((step, index) => ({
    id: step.id,
    kind: step.kind,
    mediaKind: step.media_kind,
    status: step.status,
    label: step.label,
    outputUrl: media[index].url,
    ...(media[index].renditionUrl ? { renditionUrl: media[index].renditionUrl } : {}),
    ...(media[index].previewUrl ? { previewUrl: media[index].previewUrl } : {}),
    errorMessage: step.error_message,
    failureCode: stepFailureCode(step),
    canRetry: (step.can_retry && (step.status === 'failed' || step.status === 'awaiting_approval'))
      || isStrandedRetryAttempt(state.run, step),
    estimatedRetryCredits: Math.max(0, step.estimated_credits),
  }));
  const resultMedia = media[orderedLatestSteps.length];
  const resultUrl = resultMedia.url;
  return {
    id: state.run.id,
    templateId: state.run.template_id,
    templateTitle: state.snapshot.templateTitle,
    userId: state.run.user_id,
    status: state.run.status,
    inputSlots,
    inputs: publicInputs,
    steps,
    result: resultUrl && resultGenerationId
      ? {
        generationId: resultGenerationId,
        kind: state.run.output_kind,
        url: resultUrl,
        ...(resultMedia.renditionUrl ? { renditionUrl: resultMedia.renditionUrl } : {}),
        ...(resultMedia.previewUrl ? { previewUrl: resultMedia.previewUrl } : {}),
        linkedPost,
      }
      : null,
    estimatedTotalCredits: Math.max(0, state.run.estimated_total_credits),
    estimatedRemainingCredits: Math.max(0, state.run.estimated_remaining_credits),
    // The worker summary can predate late settlement, especially after cancel.
    // All attempts are loaded (including refunded/retried generations); reads
    // must report their current cost without executing or mutating the run.
    creditsUsed: generationCredits(state.generations.values()),
    errorMessage: state.run.error_message,
    isTest: Boolean(state.run.is_test),
    createdAt: state.run.created_at,
    updatedAt: state.run.updated_at,
  };
}

function createSnapshot(params: {
  compiled: CompiledTemplateGraph;
  templateId: string;
  templateVersionId: string | null;
  templateTitle: string;
  sourceCanvasId: string;
  sourceCanvasRevision: number;
}): TemplateVersionSnapshot {
  return {
    ...params.compiled,
    templateId: params.templateId,
    templateVersionId: params.templateVersionId,
    templateTitle: params.templateTitle,
    sourceCanvasId: params.sourceCanvasId,
    sourceCanvasRevision: params.sourceCanvasRevision,
    demoOutputUrl: null,
  };
}

async function insertRunWithSteps(params: {
  client: SupabaseClient;
  templateId: string;
  templateVersionId: string | null;
  userId: string;
  snapshot: TemplateVersionSnapshot;
  isTest: boolean;
  clientRequestKeyHash: string | null;
}) {
  const { client, snapshot } = params;
  const { data, error } = await client.from('template_runs').insert({
    template_id: params.templateId,
    template_version_id: params.templateVersionId,
    user_id: params.userId,
    graph_snapshot: snapshot,
    graph_hash: snapshot.graphHash,
    input_manifest: snapshot.inputSlots,
    output_node_id: snapshot.outputNodeId,
    output_kind: snapshot.outputKind,
    estimated_total_credits: snapshot.estimatedTotalCredits,
    estimated_remaining_credits: snapshot.estimatedTotalCredits,
    is_test: params.isTest,
    client_request_key_hash: params.clientRequestKeyHash,
    source_canvas_revision: snapshot.sourceCanvasRevision,
    catalog_revision: snapshot.catalogRevision,
  }).select(RUN_SELECT).single();
  let inserted = true;
  let run = data as unknown as TemplateRunRow | null;
  if (error) {
    const code = isRecord(error) && typeof error.code === 'string' ? error.code : '';
    if (code !== '23505' || !params.clientRequestKeyHash) throw error;
    const { data: existing, error: existingError } = await client.from('template_runs')
      .select(RUN_SELECT)
      .eq('user_id', params.userId)
      .eq('template_id', params.templateId)
      .eq('is_test', params.isTest)
      .eq('client_request_key_hash', params.clientRequestKeyHash)
      .maybeSingle();
    if (existingError) throw existingError;
    if (!existing) throw error;
    inserted = false;
    run = existing as unknown as TemplateRunRow;
  }
  if (!run) throw new MediaTemplateError('Failed to create template run.', 500, 'RUN_CREATE_FAILED');
  const definitions = getTemplateStepDefinitions(snapshot);
  if (!definitions.length) {
    if (inserted) await client.from('template_runs').delete().eq('id', run.id);
    throw new MediaTemplateError('The template has no runnable media steps.', 400, 'EMPTY_TEMPLATE_RUN');
  }
  const existingSteps = await loadRunSteps(client, run.id);
  const existingKeys = new Set(existingSteps.map((step) => `${step.node_id}:${step.attempt}`));
  const missingDefinitions = definitions.filter((definition) => !existingKeys.has(`${definition.nodeId}:0`));
  const { error: stepError } = missingDefinitions.length
    ? await client.from('template_run_steps').insert(missingDefinitions.map((definition) => ({
    run_id: run.id,
    node_id: definition.nodeId,
    attempt: 0,
    kind: definition.kind,
    media_kind: definition.mediaKind,
    label: definition.label,
    status: 'queued',
    can_retry: definition.canRetry,
    estimated_credits: definition.estimatedCredits,
  })))
    : { error: null };
  const stepErrorCode = isRecord(stepError) && typeof stepError.code === 'string' ? stepError.code : '';
  if (stepError && stepErrorCode !== '23505') {
    if (inserted) await client.from('template_runs').delete().eq('id', run.id);
    throw stepError;
  }
  return loadRunState(client, run.id, params.userId);
}

function getTemplateRunIdempotencyKey(params: {
  body: unknown;
  headerKey?: string | null;
}): string | null {
  const body = isRecord(params.body) ? params.body : {};
  const bodyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey : null;
  const normalize = (value: string | null | undefined, source: string) => {
    if (value == null) return null;
    const key = value.trim();
    if (!key || key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
      throw new MediaTemplateError(
        `${source} idempotency key must contain 1–${MAX_IDEMPOTENCY_KEY_LENGTH} characters.`,
        400,
        'INVALID_IDEMPOTENCY_KEY',
      );
    }
    return key;
  };
  const headerKey = normalize(params.headerKey, 'Header');
  const normalizedBodyKey = normalize(bodyKey, 'Request');
  if (headerKey && normalizedBodyKey && headerKey !== normalizedBodyKey) {
    throw new MediaTemplateError(
      'Idempotency-Key header and request body idempotency key must match.',
      400,
      'IDEMPOTENCY_KEY_MISMATCH',
    );
  }
  return headerKey ?? normalizedBodyKey;
}

function templateRunIdempotencyHash(params: {
  userId: string;
  templateId: string;
  isTest: boolean;
  key: string | null;
}) {
  if (!params.key) return null;
  return createHash('sha256')
    .update(`template-run-create:${params.userId}:${params.templateId}:${params.isTest ? 'test' : 'consumer'}:${params.key}`)
    .digest('hex');
}

async function loadIdempotentTemplateRun(params: {
  client: SupabaseClient;
  userId: string;
  templateId: string;
  isTest: boolean;
  clientRequestKeyHash: string | null;
}) {
  if (!params.clientRequestKeyHash) return null;
  const { data, error } = await params.client.from('template_runs')
    .select(RUN_SELECT)
    .eq('user_id', params.userId)
    .eq('template_id', params.templateId)
    .eq('is_test', params.isTest)
    .eq('client_request_key_hash', params.clientRequestKeyHash)
    .maybeSingle();
  if (error) throw error;
  const runId = isRecord(data) && typeof data.id === 'string' ? data.id : null;
  return runId ? loadRunState(params.client, runId, params.userId) : null;
}

/**
 * The app is not told which models a template runs, so it cannot ask about a maker it asks
 * about by the model's name (app-model-maker-consent.ts). Such a template runs on the website.
 */
function assertTemplateRunsInApp(fromApp: boolean | undefined, snapshot: Pick<TemplateVersionSnapshot, 'graph'>) {
  if (!fromApp) return;
  const { nodes } = normalizeWorkflowGraph(snapshot.graph as Partial<WorkflowCanvasGraph>);
  if (!nodes.some((node) => appAsksAboutModelAlone((node.data as { model?: unknown }).model))) return;
  throw new MediaTemplateError('This template runs on the website for now, not in the app.', 409, 'TEMPLATE_NOT_IN_APP');
}

export async function createTemplateRun(params: {
  client: SupabaseClient;
  templateId: string;
  userId: string;
  /** The request came from the app (`isIdentifiedMobileClient`), as in the three below. */
  fromApp?: boolean;
  isTest?: boolean;
  body?: unknown;
  idempotencyKey?: string | null;
}): Promise<TemplateRunDto> {
  const isTest = Boolean(params.isTest);
  const requestKey = getTemplateRunIdempotencyKey({
    body: params.body,
    headerKey: params.idempotencyKey,
  });
  if (isTest) {
    const draft = await loadCompiledDraftForTemplate({
      client: params.client,
      templateId: params.templateId,
      userId: params.userId,
      body: params.body ?? {},
    });
    const snapshot = createSnapshot({
      compiled: draft.compiled,
      templateId: draft.template.id,
      templateVersionId: null,
      templateTitle: draft.template.name,
      sourceCanvasId: draft.canvas.id,
      sourceCanvasRevision: draft.canvas.revision,
    });
    const clientRequestKeyHash = templateRunIdempotencyHash({
      userId: params.userId,
      templateId: draft.template.id,
      isTest: true,
      key: requestKey,
    });
    const replay = await loadIdempotentTemplateRun({
      client: params.client,
      userId: params.userId,
      templateId: draft.template.id,
      isTest: true,
      clientRequestKeyHash,
    });
    if (replay) return toRunDto(params.client, replay);
    return toRunDto(params.client, await insertRunWithSteps({
      client: params.client,
      templateId: draft.template.id,
      templateVersionId: null,
      userId: params.userId,
      snapshot,
      isTest: true,
      clientRequestKeyHash,
    }));
  }

  const template = await loadMediaTemplateRow(params.client, params.templateId);
  if (!template || template.status !== 'active' || template.is_active !== true || !template.active_version_id) {
    throw new MediaTemplateError('Template not found.', 404, 'TEMPLATE_NOT_FOUND');
  }
  const { data: version, error } = await params.client.from('template_versions')
    .select('id, template_id, graph_snapshot').eq('id', template.active_version_id)
    .eq('template_id', template.id).maybeSingle();
  if (error) throw error;
  if (!version || !isRecord(version.graph_snapshot)) {
    throw new MediaTemplateError('Template version not found.', 404, 'TEMPLATE_VERSION_NOT_FOUND');
  }
  const snapshot = version.graph_snapshot as unknown as TemplateVersionSnapshot;
  assertTemplateRunsInApp(params.fromApp, snapshot);
  const clientRequestKeyHash = templateRunIdempotencyHash({
    userId: params.userId,
    templateId: template.id,
    isTest: false,
    key: requestKey,
  });
  const replay = await loadIdempotentTemplateRun({
    client: params.client,
    userId: params.userId,
    templateId: template.id,
    isTest: false,
    clientRequestKeyHash,
  });
  if (replay) return toRunDto(params.client, replay);
  return toRunDto(params.client, await insertRunWithSteps({
    client: params.client,
    templateId: template.id,
    templateVersionId: version.id,
    userId: params.userId,
    snapshot,
    isTest: false,
    clientRequestKeyHash,
  }));
}

function sanitizeUploadFileName(value: unknown, kind: TemplateMediaKind, mimeType: string) {
  const fallbackExtension = kind === 'image'
    ? mimeType === 'image/png' ? '.png' : mimeType === 'image/webp' ? '.webp' : '.jpg'
    : mimeType === 'video/webm' ? '.webm' : mimeType === 'video/quicktime' ? '.mov' : '.mp4';
  const raw = typeof value === 'string' ? value : 'input';
  const rawExtension = path.extname(raw).toLowerCase();
  const allowedExtensions = getTemplateInputExtensions(kind);
  const extension = allowedExtensions.includes(rawExtension) ? rawExtension : fallbackExtension;
  const stem = path.basename(raw, rawExtension).toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'input';
  return `${stem}${extension}`;
}

export async function createTemplateInputUploadIntent(params: {
  body: unknown;
  client: SupabaseClient;
  runId: string;
  userId: string;
}) {
  const run = await loadOwnedRun(params.client, params.runId, params.userId);
  if (run.status !== 'collecting_inputs') {
    throw new MediaTemplateError('Inputs can no longer be changed for this run.', 409, 'RUN_ALREADY_STARTED');
  }
  const input = isRecord(params.body) ? params.body : {};
  const slotKey = typeof input.slotKey === 'string' ? input.slotKey.trim() : '';
  const slot = asInputSlots(run.input_manifest).find((candidate) => candidate.key === slotKey);
  if (!slot) throw new MediaTemplateError('Unknown template input.', 400, 'INVALID_INPUT_SLOT');
  const mimeType = typeof input.mimeType === 'string' ? input.mimeType.trim().toLowerCase() : '';
  const sizeBytes = Number(input.sizeBytes);
  validateTemplateInputDescriptor({ kind: slot.kind, mimeType, sizeBytes });
  const deletionState = await canUserCreateDurableUpload(params.client, params.userId);
  if (!deletionState.allowed) {
    if (deletionState.error) {
      logBackendError('template_input_account_deletion_guard_failed', {
        error: deletionState.error,
        userId: params.userId,
      });
      throw new MediaTemplateError(
        'Failed to verify account upload eligibility.',
        500,
        'UPLOAD_ELIGIBILITY_FAILED',
      );
    }
    throw new MediaTemplateError(
      'Uploads are disabled because this account is being deleted.',
      409,
      'ACCOUNT_DELETION_IN_PROGRESS',
    );
  }
  const fileName = sanitizeUploadFileName(input.fileName, slot.kind, mimeType);
  const uploadId = randomUUID();
  const objectPath = `${params.userId}/${run.id}/staging/${slot.key}/${uploadId}-${fileName}`;
  const byteReservation = await reserveUploadBytes(params.client, {
    uploadId,
    userId: params.userId,
    bucket: TEMPLATE_INPUT_BUCKET,
    storagePath: objectPath,
    declaredBytes: sizeBytes,
    // Image and video slots share one 100 MB bucket. The signed PUT can ignore
    // the declared kind, so admission must reserve the surface maximum.
    reservedBytes: getTemplateInputMaxBytes('video'),
    expectedContentType: mimeType,
  });
  if (!byteReservation.ok) {
    throw new MediaTemplateError(
      byteReservation.error,
      byteReservation.status,
      byteReservation.code,
    );
  }
  const { data, error } = await params.client.storage.from(TEMPLATE_INPUT_BUCKET).createSignedUploadUrl(objectPath);
  if (error || !data?.token) {
    await abortUploadBytesBeforeIssue(params.client, {
      uploadId: byteReservation.uploadId,
      userId: params.userId,
    });
    throw new MediaTemplateError('Failed to prepare the template input upload.', 500, 'UPLOAD_SIGN_FAILED');
  }
  const issued = await markUploadBytesIssued(params.client, {
    uploadId: byteReservation.uploadId,
    userId: params.userId,
    tokenTtlSeconds: 2 * 60 * 60,
  });
  if (!issued.ok) {
    throw new MediaTemplateError(
      'Failed to activate the template input upload.',
      500,
      'UPLOAD_SIGN_FAILED',
    );
  }
  return {
    success: true,
    uploadId: byteReservation.uploadId,
    bucket: TEMPLATE_INPUT_BUCKET,
    path: objectPath,
    storagePath: `${TEMPLATE_INPUT_BUCKET}/${objectPath}`,
    token: data.token,
    signedUploadUrl: data.signedUrl ?? null,
    expiresInSeconds: 2 * 60 * 60,
  };
}

function templateInputObjectPath(value: string, ownerUserId?: string) {
  return parseCanonicalStorageLocation(value, {
    allowedBuckets: [TEMPLATE_INPUT_BUCKET],
    ownerUserId,
  })?.filePath ?? '';
}

export async function finalizeTemplateRunInputs(params: {
  body: unknown;
  client: SupabaseClient;
  runId: string;
  userId: string;
}): Promise<TemplateRunDto> {
  const state = await loadRunState(params.client, params.runId, params.userId);
  if (state.run.status !== 'collecting_inputs') {
    throw new MediaTemplateError('Inputs can no longer be changed for this run.', 409, 'RUN_ALREADY_STARTED');
  }
  const candidates = isRecord(params.body) && Array.isArray(params.body.inputs) ? params.body.inputs : [];
  const submitted = new Map<string, string>();
  for (const candidate of candidates) {
    if (isRecord(candidate) && typeof candidate.slotKey === 'string' && typeof candidate.storagePath === 'string') {
      submitted.set(candidate.slotKey, candidate.storagePath);
    }
  }
  const slots = asInputSlots(state.run.input_manifest);
  const existing = asStoragePaths(state.run.input_storage_paths);
  const finalized = { ...existing };
  const newFinalPaths: string[] = [];
  const stagingPaths: string[] = [];
  const consumptionClaims: Array<{
    claim: UploadConsumptionClaim | null;
    storagePath: string;
  }> = [];
  const replacedFinalPaths: string[] = [];
  let durableUpdateOutcomeUnknown = false;
  try {
    for (const slot of slots) {
      const submittedPath = submitted.get(slot.key);
      if (!submittedPath) {
        if (!finalized[slot.key]) {
          throw new MediaTemplateError(`Upload ${slot.label} before continuing.`, 400, 'MISSING_TEMPLATE_INPUT');
        }
        continue;
      }
      const objectPath = templateInputObjectPath(submittedPath, params.userId);
      const expectedPrefix = `${params.userId}/${state.run.id}/staging/${slot.key}/`;
      if (!objectPath.startsWith(expectedPrefix)) {
        throw new MediaTemplateError(`Upload ${slot.label} before continuing.`, 400, 'INVALID_TEMPLATE_INPUT_PATH');
      }
      const finalization = await finalizeUploadForConsumption(params.client, {
        bucket: TEMPLATE_INPUT_BUCKET,
        storagePath: objectPath,
        userId: params.userId,
        disposition: 'delete',
      });
      if (!finalization.ok) {
        throw new MediaTemplateError(
          `${slot.label} could not be verified.`,
          finalization.status,
          finalization.code,
        );
      }
      consumptionClaims.push({
        claim: finalization.consumptionClaim,
        storagePath: objectPath,
      });
      const { data: blob, error: downloadError } = await params.client.storage.from(TEMPLATE_INPUT_BUCKET).download(objectPath);
      if (downloadError || !blob) {
        throw new MediaTemplateError(`${slot.label} could not be verified.`, 400, 'INVALID_INPUT_FILE');
      }
      await validateTemplateInputBlob({ blob, objectPath, slot });
      const fileName = path.posix.basename(objectPath).replace(/[^a-zA-Z0-9._-]+/g, '-') || 'input.bin';
      const finalObjectPath = `${params.userId}/${state.run.id}/final/${slot.key}/${randomUUID()}-${fileName}`;
      const { error: uploadError } = await params.client.storage.from(TEMPLATE_INPUT_BUCKET)
        .upload(finalObjectPath, blob, { contentType: blob.type || undefined, upsert: false });
      if (uploadError) throw new MediaTemplateError('Failed to finalize a template input.', 500, 'INPUT_FINALIZE_FAILED');
      newFinalPaths.push(finalObjectPath);
      stagingPaths.push(objectPath);
      if (finalized[slot.key]) {
        replacedFinalPaths.push(templateInputObjectPath(finalized[slot.key], params.userId));
      }
      finalized[slot.key] = `${TEMPLATE_INPUT_BUCKET}/${finalObjectPath}`;
    }
    for (const key of submitted.keys()) {
      if (!slots.some((slot) => slot.key === key)) {
        throw new MediaTemplateError('Unknown template input.', 400, 'INVALID_INPUT_SLOT');
      }
    }
    durableUpdateOutcomeUnknown = true;
    const updateResult = await params.client.from('template_runs')
      .update({ input_storage_paths: finalized, error_message: null })
      .eq('id', state.run.id)
      .eq('user_id', params.userId)
      .eq('status', 'collecting_inputs')
      // Final copies were prepared from this exact input set. A concurrent
      // finalizer must not replace it and leave the winning copies unreferenced.
      .eq('input_storage_paths', JSON.stringify(state.run.input_storage_paths))
      .select('id')
      .maybeSingle();
    const updatedRun = updateResult.data;
    const updateError = updateResult.error;
    if (updateError || !updatedRun) {
      durableUpdateOutcomeUnknown = Boolean(
        updateError && !isDefinitiveSupabaseMutationRejection(updateResult),
      );
      throw updateError ?? new MediaTemplateError(
        'Template inputs changed before this upload could be saved. Try again.',
        409,
        'TEMPLATE_INPUT_CONFLICT',
      );
    }
    durableUpdateOutcomeUnknown = false;
  } catch (error) {
    if (!durableUpdateOutcomeUnknown) {
      await Promise.all(consumptionClaims.map(({ claim }) => (
        abortNullableUploadByteConsumption(params.client, claim)
      )));
      await Promise.all(newFinalPaths.map((storagePath) => (
        deleteReservedObjectAndConfirm(params.client, TEMPLATE_INPUT_BUCKET, storagePath)
      )));
    }
    throw error;
  }
  const completed = await completeUploadByteConsumptions(
    params.client,
    consumptionClaims.map(({ claim }) => claim),
  );
  if (!completed.ok) {
    throw new MediaTemplateError(completed.error, 500, 'INPUT_FINALIZE_FAILED');
  }
  for (const stagingPath of stagingPaths) {
    const deleted = await deleteReservedObjectAndConfirm(
      params.client,
      TEMPLATE_INPUT_BUCKET,
      stagingPath,
    );
    if (!deleted) {
      logBackendError('failed_to_remove_finalized_template_input_staging_object', {
        storagePath: stagingPath,
      });
    }
  }
  const replacedPaths = replacedFinalPaths.filter(Boolean);
  if (replacedPaths.length) {
    const { error } = await params.client.storage.from(TEMPLATE_INPUT_BUCKET).remove(replacedPaths);
    if (error) logBackendError('failed_to_remove_replaced_template_input_objects', { error: error });
  }
  return toRunDto(params.client, await loadRunState(params.client, state.run.id, params.userId));
}

function topologicalNodes(graph: WorkflowCanvasGraph): WorkflowCanvasNode[] {
  const indegree = new Map(graph.nodes.map((node) => [node.id, 0]));
  const outgoing = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (!indegree.has(edge.source) || !indegree.has(edge.target)) continue;
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge.target]);
  }
  const queue = graph.nodes.filter((node) => indegree.get(node.id) === 0).map((node) => node.id);
  const result: WorkflowCanvasNode[] = [];
  while (queue.length) {
    const nodeId = queue.shift()!;
    const node = getNodeById(graph, nodeId);
    if (node) result.push(node);
    for (const target of outgoing.get(nodeId) ?? []) {
      const next = (indegree.get(target) ?? 0) - 1;
      indegree.set(target, next);
      if (next === 0) queue.push(target);
    }
  }
  return result.length === graph.nodes.length ? result : graph.nodes;
}

async function hydrateRunGraph(client: SupabaseClient, state: RunState) {
  let graph = normalizeWorkflowGraph(state.snapshot.graph as Partial<WorkflowCanvasGraph>);
  const inputs = asStoragePaths(state.run.input_storage_paths);
  const signedCache = new Map<string, string | null>();
  const signOwnedOutput = async (value: string | null) => {
    if (!value) return null;
    const cacheKey = `owned:${value}`;
    if (!signedCache.has(cacheKey)) {
      signedCache.set(
        cacheKey,
        await resolveOwnedStoredMediaUrl(client, value, state.run.user_id),
      );
    }
    return signedCache.get(cacheKey) ?? null;
  };
  const signConsumerInput = async (value: string | null, slotKey: string) => {
    if (!value) return null;
    const objectPath = templateInputObjectPath(value, state.run.user_id);
    const requiredPrefix = `${state.run.user_id}/${state.run.id}/final/${slotKey}/`;
    if (!objectPath.startsWith(requiredPrefix)) return null;
    const canonicalValue = `${TEMPLATE_INPUT_BUCKET}/${objectPath}`;
    const cacheKey = `consumer:${canonicalValue}`;
    if (!signedCache.has(cacheKey)) {
      signedCache.set(
        cacheKey,
        await resolveOwnedStoredMediaUrl(client, canonicalValue, state.run.user_id),
      );
    }
    return signedCache.get(cacheKey) ?? null;
  };
  const signCatalogAsset = async (value: string | null) => {
    if (!value) return null;
    const cacheKey = `catalog:${value}`;
    if (!signedCache.has(cacheKey)) {
      signedCache.set(cacheKey, await resolveTemplateCatalogMediaUrl(client, value, {
        creatorUserId: null,
        templateId: state.snapshot.templateId,
        activeVersionId: state.snapshot.templateVersionId,
      }));
    }
    return signedCache.get(cacheKey) ?? null;
  };
  graph = {
    ...graph,
    nodes: await Promise.all(graph.nodes.map(async (node) => {
      if (node.type !== 'image-input' && node.type !== 'video-input') return node;
      const data = node.data as ImageInputNodeData | VideoInputNodeData;
      const isConsumerInput = data.templateInput.mode === 'consumer';
      const storagePath = isConsumerInput
        ? inputs[data.templateInput.key] ?? null
        : data.storagePath;
      const signedUrl = isConsumerInput
        ? await signConsumerInput(storagePath, data.templateInput.key)
        : await signCatalogAsset(storagePath);
      if (node.type === 'image-input') {
        return { ...node, data: { ...data, storagePath, imageUrl: signedUrl } as ImageInputNodeData };
      }
      return { ...node, data: { ...data, storagePath, videoUrl: signedUrl } as VideoInputNodeData };
    })),
  };
  for (const step of state.latestSteps.values()) {
    const outputUrl = step.status === 'succeeded' ? await signOwnedOutput(step.output_url) : null;
    graph = updateNodeRunState(graph, step.node_id, {
      status: step.status === 'cancelled' ? 'failed' : step.status,
      generationId: step.generation_id,
      outputUrl,
      error: step.error_message,
      cost: step.estimated_credits,
      updatedAt: step.finished_at ?? step.started_at,
    });
  }
  return graph;
}

function generationIdempotencyHash(runId: string, nodeId: string, attempt: number) {
  return createHash('sha256').update(`template-run:${runId}:${nodeId}:${attempt}`).digest('hex');
}

function rawSourceOutput(state: RunState, graph: WorkflowCanvasGraph, sourceNode: WorkflowCanvasNode) {
  const sourceStep = state.latestSteps.get(sourceNode.id);
  if (sourceStep?.status === 'succeeded' && sourceStep.output_url) return sourceStep.output_url;
  if (sourceNode.type === 'image-input') return (sourceNode.data as ImageInputNodeData).storagePath;
  if (sourceNode.type === 'video-input') return (sourceNode.data as VideoInputNodeData).storagePath;
  return null;
}

async function refreshGenerationSteps(
  client: SupabaseClient,
  state: Pick<RunState, 'latestSteps' | 'generations'>,
) {
  const updates: PromiseLike<unknown>[] = [];
  for (const step of state.latestSteps.values()) {
    if (step.kind !== 'generation' || !step.generation_id || step.status !== 'processing') continue;
    const generation = state.generations.get(step.generation_id);
    if (!generation) continue;
    if (generation.status === 'succeeded' && generation.output_url) {
      updates.push(client.from('template_run_steps').update({
        status: 'succeeded',
        output_url: generation.output_url,
        error_message: null,
        output_snapshot: { cost: Math.max(0, generation.actual_cost ?? generation.cost ?? step.estimated_credits) },
        finished_at: generation.completed_at ?? new Date().toISOString(),
      }).eq('id', step.id).eq('status', 'processing'));
    } else if (generation.status === 'failed') {
      const failure = getPublicGenerationStartFailure({
        message: generation.error_message || 'This generation could not be completed.',
      });
      updates.push(client.from('template_run_steps').update({
        status: 'failed',
        error_message: failure.message,
        output_snapshot: failureSnapshot(step, failure.code),
        finished_at: generation.completed_at ?? new Date().toISOString(),
      }).eq('id', step.id).eq('status', 'processing'));
    }
  }
  await Promise.all(updates);
}

/**
 * Resolve the generation that produced the public result without exposing or
 * trusting graph data from the client. Approval nodes are pass-through gates,
 * so walk their single upstream edge until the successful generation step is
 * reached. Any ambiguity fails closed.
 */
function resolveCanonicalResultGenerationId(
  state: RunState,
  resultUrl: string,
): string | null {
  const graph = normalizeWorkflowGraph(state.snapshot.graph as Partial<WorkflowCanvasGraph>);
  const visited = new Set<string>();
  let nodeId = state.run.output_node_id;

  while (!visited.has(nodeId)) {
    visited.add(nodeId);
    const node = getNodeById(graph, nodeId);
    const step = state.latestSteps.get(nodeId);
    if (!node || !step || step.status !== 'succeeded' || step.output_url !== resultUrl) {
      return null;
    }

    if (step.kind === 'generation') {
      if (!step.generation_id) return null;
      const generation = state.generations.get(step.generation_id);
      return generation
        && generation.status === 'succeeded'
        && generation.output_url === resultUrl
        && generation.template_run_id === state.run.id
        && generation.template_run_step_id === step.id
        ? generation.id
        : null;
    }

    if (!isApprovalGateNode(node)) return null;
    const incomingEdges = getIncomingEdges(graph, node.id);
    if (incomingEdges.length !== 1) return null;
    nodeId = incomingEdges[0]!.source;
  }

  return null;
}

async function updateRunProgress(client: SupabaseClient, state: RunState) {
  const latest = Array.from(state.latestSteps.values());
  const creditsUsed = generationCredits(state.generations.values());
  const remaining = latest.reduce((total, step) => (
    step.kind === 'generation' && (step.status === 'queued' || step.status === 'failed')
      ? total + Math.max(0, step.estimated_credits)
      : total
  ), 0);
  const outputStep = state.latestSteps.get(state.run.output_node_id);
  if (latest.length && latest.every((step) => step.status === 'succeeded') && outputStep?.output_url) {
    const resultGenerationId = resolveCanonicalResultGenerationId(state, outputStep.output_url);
    if (!resultGenerationId) {
      throw new MediaTemplateError(
        'The final template result could not be verified.',
        409,
        'INVALID_CANONICAL_RESULT',
      );
    }
    const { data, error } = await client.rpc('record_template_run_success', {
      p_run_id: state.run.id,
      p_result_url: outputStep.output_url,
      p_credits_used: creditsUsed,
      p_result_generation_id: resultGenerationId,
    });
    if (error) throw error;
    if (data !== true) {
      throw new MediaTemplateError(
        'The final template result could not be verified.',
        409,
        'INVALID_CANONICAL_RESULT',
      );
    }
    return;
  }
  const status: TemplateRunStatus = latest.some((step) => step.status === 'failed')
    ? 'needs_attention'
    : latest.some((step) => step.status === 'processing')
      ? 'processing'
      : latest.some((step) => step.status === 'awaiting_approval')
        ? 'awaiting_approval'
        : latest.some((step) => step.status === 'queued')
          ? 'queued'
          : state.run.status;
  const failedStep = latest.find((step) => step.status === 'failed');
  await client.from('template_runs').update({
    status,
    credits_used: creditsUsed,
    estimated_remaining_credits: remaining,
    error_message: status === 'needs_attention'
      ? failedStep?.error_message || 'A workflow step needs another try.'
      : null,
  }).eq('id', state.run.id).neq('status', 'cancelled');
}

/**
 * Puts a step that is in line behind the generation its row was started with,
 * as a step that is processing is. Returns whether this call moved it:
 * another pass may have taken the row first.
 */
async function followStepGeneration(
  client: SupabaseClient,
  run: Pick<TemplateRunRow, 'id' | 'user_id'>,
  step: TemplateRunStepRow,
  generation: Pick<GenerationRow, 'id' | 'status' | 'created_at'>,
) {
  const { data, error } = await client.from('template_run_steps').update({
    status: 'processing',
    generation_id: generation.id,
    error_message: null,
    started_at: step.started_at ?? generation.created_at,
    finished_at: null,
  }).eq('id', step.id).eq('status', 'queued').select('id').maybeSingle();
  if (error) throw error;
  if (!data) return false;
  logBackendWarning('template_run_step_followed_its_generation', {
    runId: run.id,
    stepId: step.id,
    nodeId: step.node_id,
    generationId: generation.id,
    generationStatus: generation.status,
  });
  // The step is about to fail with this generation's reason. Whoever put the
  // row back in line may never have said that it failed; one that was
  // announced then is not announced twice.
  if (generation.status === 'failed') {
    await notifyRunStepGenerationFailed({ client, generationId: generation.id, userId: run.user_id });
  }
  return true;
}

/**
 * Takes the steps that are in line but were already started out of the line.
 * Returns whether there were any.
 *
 * The database keeps one generation per step row and never starts a row
 * twice. Asked to, it answers that the step has already started or that its
 * request key is used, or it replays the start it made. The row would stay in
 * line for good: the run shows as running, and a result the person paid for
 * is never shown. So such a row is not started. It follows its generation and
 * takes its result or its failure, and a step that fails this way is retried
 * by hand as its next attempt, like any other.
 *
 * The worker leaves no row like this. An edit by hand does, and so does a
 * pass that lost its lease and wrote over the pass that had taken the row.
 */
async function followStartedSteps(client: SupabaseClient, state: RunState) {
  const startedWith = new Map<string, GenerationRow>();
  for (const generation of state.generations.values()) {
    if (generation.template_run_step_id) startedWith.set(generation.template_run_step_id, generation);
  }
  let found = false;
  for (const step of state.latestSteps.values()) {
    const generation = step.kind === 'generation' && step.status === 'queued' ? startedWith.get(step.id) : null;
    if (!generation) continue;
    found = true;
    await followStepGeneration(client, state.run, step, generation);
  }
  return found;
}

/**
 * Decides what a start the database refused (a 409) means for the step, and
 * returns where the step stands now if this call moved it.
 *
 * The loser of two passes on one row gets this answer while the other pass
 * has the row: the row is no longer in line, and what that pass wrote stands.
 * A pass whose run was ended under it gets it too, and whatever ended the run
 * deals with its steps. Nothing is written in either case.
 *
 * A row that is still in line was refused for what it is, and is refused
 * again on every later pass while its run shows as running. If it turns out
 * to have a generation of its own, it follows that. With nothing behind it,
 * the step fails here, where the person can see it, and they are told.
 */
async function endRefusedStep(
  client: SupabaseClient,
  run: Pick<TemplateRunRow, 'id' | 'user_id'>,
  step: TemplateRunStepRow,
  error: unknown,
): Promise<{ status: 'failed'; error: string } | { status: 'processing'; generationId: string } | null> {
  const [current, row] = await Promise.all([
    client.from('template_runs').select('status').eq('id', run.id).maybeSingle(),
    client.from('template_run_steps').select('status').eq('id', step.id).maybeSingle(),
  ]);
  if (current.error) throw current.error;
  if (row.error) throw row.error;
  const runStatus = (current.data as Pick<TemplateRunRow, 'status'> | null)?.status;
  if (!runStatus || TERMINAL_RUN_STATUSES.has(runStatus)) return null;
  if ((row.data as Pick<TemplateRunStepRow, 'status'> | null)?.status !== 'queued') return null;

  const generation = await loadStepGeneration(client, step.id);
  if (generation && generation.template_run_id === run.id) {
    return await followStepGeneration(client, run, step, generation)
      ? { status: 'processing', generationId: generation.id }
      : null;
  }

  const refusal = getGenerationStartRefusal(error);
  // A retry is a new row with a new request key, which is what a row refused
  // for its key or for the generation on it needs. A row refused for its
  // context would be refused as a new row too.
  const canRetry = step.can_retry && refusal !== 'invalid_template_context';
  const message = canRetry ? TEMPLATE_STEP_REFUSED_MESSAGE : TEMPLATE_STEP_REFUSED_FOR_GOOD_MESSAGE;
  const { data: failed, error: failError } = await client.from('template_run_steps').update({
    status: 'failed',
    can_retry: canRetry,
    error_message: message,
    output_snapshot: failureSnapshot(step, 'provider_rejected'),
    finished_at: new Date().toISOString(),
  }).eq('id', step.id).eq('status', 'queued').select('id').maybeSingle();
  if (failError) throw failError;
  if (!failed) return null;

  logBackendError('template_run_step_start_refused', {
    runId: run.id,
    stepId: step.id,
    nodeId: step.node_id,
    attempt: step.attempt,
    refusal,
    canRetry,
    error,
  });
  await notifyTemplateRunStepRefused(client, { runId: run.id, stepId: step.id, userId: run.user_id, canRetry });
  return { status: 'failed', error: message };
}

async function advanceTemplateRun(client: SupabaseClient, runId: string, userId: string) {
  let state = await loadRunState(client, runId, userId);
  if (
    TERMINAL_RUN_STATUSES.has(state.run.status)
    || state.run.status === 'needs_attention'
    || state.run.status === 'collecting_inputs'
  ) return state;
  if (await followStartedSteps(client, state)) {
    // What became of those generations is known already, and is recorded
    // before anything is started after them. The rows are read again whether
    // this pass moved them or another pass had.
    state = await loadRunState(client, runId, userId);
    await refreshGenerationSteps(client, state);
    state = await loadRunState(client, runId, userId);
  }
  let graph = await hydrateRunGraph(client, state);
  for (const node of topologicalNodes(graph)) {
    const step = state.latestSteps.get(node.id);
    if (!step || step.status !== 'queued') continue;
    const dependency = inspectWorkflowNodeDependencies(graph, node);
    if (dependency.kind === 'queued') continue;
    if (dependency.kind === 'blocked') {
      // Read from the graph, which carries what this pass has done as well as
      // what it started from (a cancelled step is hydrated as failed). A step
      // that failed a moment ago must not take the steps after it down too:
      // they stay in line for when it is retried.
      const hasFailedUpstream = getIncomingEdges(graph, node.id).some((edge) => (
        getNodeById(graph, edge.source)?.data.runState.status === 'failed'
      ));
      if (hasFailedUpstream) continue;
      await client.from('template_run_steps').update({
        status: 'failed',
        error_message: 'This step is missing a required workflow input.',
        finished_at: new Date().toISOString(),
      }).eq('id', step.id).eq('status', 'queued');
      graph = updateNodeRunState(graph, node.id, { status: 'failed', error: dependency.message });
      continue;
    }
    if (isApprovalGateNode(node)) {
      const sourceEdge = getIncomingEdges(graph, node.id)[0];
      const sourceNode = sourceEdge ? getNodeById(graph, sourceEdge.source) : null;
      const pendingOutput = sourceNode ? rawSourceOutput(state, graph, sourceNode) : null;
      if (!pendingOutput) continue;
      const approval = node.data as ApprovalGateNodeData;
      await client.from('template_run_steps').update({
        status: 'awaiting_approval',
        output_url: pendingOutput,
        output_snapshot: { mediaKind: approval.mediaKind, allowRetry: approval.allowRetry },
        started_at: new Date().toISOString(),
      }).eq('id', step.id).eq('status', 'queued');
      graph = updateNodeRunState(graph, node.id, { status: 'awaiting_approval' });
      continue;
    }
    try {
      // A step the provider turned away keeps its turn in the line by the time of
      // that first refusal (provider-admission.ts).
      const result = await withProviderAdmissionTurn(stepBusySince(step), () => executeWorkflowRunnableNode({
        supabase: client,
        userId,
        node,
        graph,
        catalogRevision: state.run.catalog_revision,
        // The run's revision was compiled server-side at publish/test time, so
        // quote against that exact release instead of freshness-checking it
        // against the current catalog — a later publish must not strand runs.
        quoteAtPinnedRevision: true,
        clientRequestKeyHash: generationIdempotencyHash(state.run.id, node.id, step.attempt),
        persistInputMedia: false,
        privateRecipe: true,
        templateContext: {
          runId: state.run.id,
          stepId: step.id,
          templateId: state.snapshot.templateId,
          templateVersionId: state.snapshot.templateVersionId,
        },
      }));
      if (result.status === 'blocked') {
        await client.from('template_run_steps').update({
          status: 'failed',
          error_message: 'This step is missing a required workflow input.',
          finished_at: new Date().toISOString(),
        }).eq('id', step.id);
        graph = updateNodeRunState(graph, node.id, { status: 'failed' });
      } else {
        await client.from('template_run_steps').update({
          input_snapshot: result.input_snapshot,
          output_snapshot: result.output_snapshot,
          error_message: null,
        }).eq('id', step.id);
        graph = updateNodeRunState(graph, node.id, {
          status: result.status,
          generationId: result.generation_id,
        });
      }
    } catch (error) {
      if (error instanceof CatalogError) {
        // The pinned catalog release can no longer serve this step (release
        // pruned or model retired). Retrying is deterministic — fail the step
        // loudly so the run surfaces needs_attention instead of sitting in
        // queued while the durable job defers forever.
        await client.from('template_run_steps').update({
          status: 'failed',
          can_retry: false,
          error_message: TEMPLATE_CATALOG_OUTDATED_MESSAGE,
          output_snapshot: failureSnapshot(step, 'provider_rejected'),
          finished_at: new Date().toISOString(),
        }).eq('id', step.id);
        graph = updateNodeRunState(graph, node.id, {
          status: 'failed',
          error: TEMPLATE_CATALOG_OUTDATED_MESSAGE,
        });
        continue;
      }
      const refusal = getProviderInputRefusal(error);
      if (refusal !== null) {
        // Refused before anything was held, for what the provider would refuse after the
        // hold (provider-input-limits). A retry sends the same prompt and the same files,
        // so the step ends here and a new run is the way on. The words name the template's
        // model and its limit: the creator's test run of their own draft says them, and a
        // run of a published template, whose recipe and model stay private (Studio shows
        // its result's model as `template-workflow`), says the public copy.
        const message = state.run.is_test ? refusal : PROVIDER_INPUT_REFUSED_MESSAGE;
        logBackendWarning('template_run_step_input_refused', {
          runId: state.run.id,
          stepId: step.id,
          nodeId: step.node_id,
          attempt: step.attempt,
          isTest: state.run.is_test,
          error,
        });
        await client.from('template_run_steps').update({
          status: 'failed',
          can_retry: false,
          error_message: message,
          output_snapshot: failureSnapshot(step, 'provider_rejected'),
          finished_at: new Date().toISOString(),
        }).eq('id', step.id);
        graph = updateNodeRunState(graph, node.id, { status: 'failed', error: message });
        continue;
      }
      const status = isRecord(error) && typeof error.status === 'number' ? error.status : 500;
      if (status !== 409) {
        const failure = getPublicGenerationStartFailure(error);
        const submissionPending = failure.code === 'submission_pending';
        const busySince = failure.code === 'provider_busy' || failure.code === 'provider_unavailable'
          ? stepBusySince(step) ?? Date.now()
          : null;
        const retryableBackpressure = busySince !== null
          && Date.now() - busySince < STEP_BUSY_RETRY_WINDOW_MS;
        // A busy start that got as far as holding credits has used this step
        // row up: the database keeps one generation per step row, so the
        // refused, refunded generation stays on it and
        // `start_template_generation` will not start the row again. The step
        // goes back in line as its next attempt, as a retry by hand does. A
        // start refused before the hold left the row unused, and it waits as
        // it is. A refused generation whose refund did not land still holds
        // its credits: the step follows it, and nothing is started beside it.
        const refused = busySince !== null ? await loadStepGeneration(client, step.id) : null;
        const stillHeld = refused !== null && refused.status !== 'failed';
        const retryAsNextAttempt = retryableBackpressure && refused?.status === 'failed';
        const stepStatus = submissionPending || stillHeld
          ? 'processing'
          : retryableBackpressure && !refused ? 'queued' : 'failed';
        const outputSnapshot = {
          ...failureSnapshot(step, failure.code),
          ...(busySince !== null ? { busySince: new Date(busySince).toISOString() } : {}),
        };
        // A step that ends here has no request waiting to carry the reason, so
        // a start that was refused and refunded is announced from the worker.
        // One that goes back in line has not failed, though its credits were
        // returned too, and neither has the refused attempt of a step that is
        // being tried again as its next one.
        if (stepStatus === 'failed' && !retryAsNextAttempt) {
          await notifyRunStepStartFailure({ client, error, userId });
        }
        if (retryAsNextAttempt) {
          await insertRetryStep(client, step, {
            error_message: TEMPLATE_STEP_BUSY_WAIT_MESSAGE,
            output_snapshot: outputSnapshot,
          });
        }
        await client.from('template_run_steps').update({
          status: stepStatus,
          error_message: stepStatus === 'queued' ? TEMPLATE_STEP_BUSY_WAIT_MESSAGE : failure.message,
          output_snapshot: outputSnapshot,
          finished_at: stepStatus === 'failed' ? new Date().toISOString() : null,
        }).eq('id', step.id);
        graph = updateNodeRunState(graph, node.id, {
          status: retryAsNextAttempt ? 'queued' : stepStatus,
          error: failure.message,
        });
      } else {
        // The database would not start this row. Either another pass has it,
        // or it will never be started: the two are told apart from the rows.
        const refused = await endRefusedStep(client, state.run, step, error);
        if (refused) graph = updateNodeRunState(graph, node.id, refused);
      }
    }
  }
  state = await loadRunState(client, runId, userId);
  await updateRunProgress(client, state);
  return loadRunState(client, runId, userId);
}

/**
 * Deletes a finished run's uploads. False when storage did not let them go,
 * or the run could not be told they are gone: the run keeps their paths.
 */
async function removeTemplateRunInputs(
  client: SupabaseClient,
  run: Pick<TemplateRunRow, 'id' | 'user_id' | 'input_storage_paths'>,
) {
  const paths = Object.values(asStoragePaths(run.input_storage_paths))
    .map((value) => templateInputObjectPath(value, run.user_id)).filter(Boolean);
  if (paths.length) {
    const { error } = await client.storage.from(TEMPLATE_INPUT_BUCKET).remove(paths);
    if (error) {
      logBackendError('failed_to_clean_up_template_inputs', { runId: run.id, error: error });
      return false;
    }
  }
  const { error: recordError } = await client.from('template_runs').update({
    input_storage_paths: {},
    inputs_deleted_at: new Date().toISOString(),
  }).eq('id', run.id);
  if (recordError) {
    logBackendError('failed_to_clean_up_template_inputs', { runId: run.id, error: recordError });
    return false;
  }
  return true;
}

/**
 * A run that ends without its result still leaves what the person paid for in
 * their library: the output of every generation step that finished, earlier
 * attempts included. A creator's test run stays on the canvas, as its result
 * does. Returns the database's error when it refused the read or the write.
 */
async function keepFinishedStepOutputs(client: SupabaseClient, run: Pick<TemplateRunRow, 'id' | 'is_test'>) {
  if (run.is_test) return null;
  const { data, error } = await client.from('template_run_steps').select('id')
    .eq('run_id', run.id).eq('kind', 'generation').eq('status', 'succeeded');
  if (error) return error;
  const stepIds = ((data ?? []) as Array<Pick<TemplateRunStepRow, 'id'>>).map((step) => step.id);
  if (!stepIds.length) return null;
  const { error: keepError } = await client.from('generations').update({ studio_visible: true })
    .eq('template_run_id', run.id).in('template_run_step_id', stepIds).eq('status', 'succeeded');
  return keepError;
}

async function cleanupTemplateRunInputs(client: SupabaseClient, state: RunState) {
  if (state.run.inputs_deleted_at || !['succeeded', 'failed', 'cancelled'].includes(state.run.status)) return state;
  if (!await removeTemplateRunInputs(client, state.run)) return state;
  return loadRunState(client, state.run.id, state.run.user_id);
}

async function preflightStoredTemplateRunInputs(client: SupabaseClient, state: RunState) {
  const inputs = asStoragePaths(state.run.input_storage_paths);
  for (const slot of asInputSlots(state.run.input_manifest)) {
    const storagePath = inputs[slot.key];
    const objectPath = storagePath ? templateInputObjectPath(storagePath, state.run.user_id) : '';
    const expectedPrefix = `${state.run.user_id}/${state.run.id}/final/${slot.key}/`;
    if (!objectPath.startsWith(expectedPrefix)) {
      throw new MediaTemplateError(`Upload ${slot.label} before starting.`, 400, 'MISSING_TEMPLATE_INPUT');
    }
    const { data: blob, error } = await client.storage.from(TEMPLATE_INPUT_BUCKET).download(objectPath);
    if (error || !blob) {
      throw new MediaTemplateError(`${slot.label} could not be verified. Upload it again.`, 400, 'INVALID_INPUT_FILE');
    }
    await validateTemplateInputBlob({ blob, objectPath, slot });
  }
}

export async function startTemplateRun(params: {
  adminClient: SupabaseClient;
  runId: string;
  userId: string;
  fromApp?: boolean;
}): Promise<TemplateRunDto> {
  let state = await loadRunState(params.adminClient, params.runId, params.userId);
  assertTemplateRunsInApp(params.fromApp, state.snapshot);
  if (state.run.status === 'collecting_inputs') {
    const inputs = asStoragePaths(state.run.input_storage_paths);
    const missing = asInputSlots(state.run.input_manifest).find((slot) => !inputs[slot.key]);
    if (missing) throw new MediaTemplateError(`Upload ${missing.label} before starting.`, 400, 'MISSING_TEMPLATE_INPUT');
    await preflightStoredTemplateRunInputs(params.adminClient, state);
    const { error } = await params.adminClient.from('template_runs').update({ status: 'queued', error_message: null })
      .eq('id', state.run.id).eq('user_id', params.userId).eq('status', 'collecting_inputs');
    if (error) throw error;
  } else if (!['queued', 'processing'].includes(state.run.status)) {
    return toRunDto(params.adminClient, state);
  }
  await enqueueTemplateRunJob(params.adminClient, state.run.id);
  state = await loadRunState(params.adminClient, state.run.id, params.userId);
  return toRunDto(params.adminClient, state);
}

/** Pure owned read. Template execution belongs to the leased worker; a GET
 * must never poll providers, start paid nodes, or become required for progress.
 * A guest's run stays readable by the account the guest was linked to. */
export async function getTemplateRun(params: {
  adminClient: SupabaseClient;
  runId: string;
  userId: string;
}): Promise<TemplateRunDto> {
  return toRunDto(
    params.adminClient,
    await loadRunState(params.adminClient, params.runId, params.userId, 'ownerOrLinked'),
    params.userId,
  );
}

export async function syncTemplateRun(params: {
  adminClient: SupabaseClient;
  runId: string;
  userId: string;
  request?: Request;
  userClient?: SupabaseClient;
}): Promise<TemplateRunDto> {
  let state = await loadRunState(params.adminClient, params.runId, params.userId);
  const activeIds = Array.from(state.latestSteps.values()).flatMap((step) => {
    if (step.status !== 'processing' || !step.generation_id) return [];
    const generation = state.generations.get(step.generation_id);
    return generation && ACTIVE_GENERATION_STATUSES.has(generation.status) ? [generation.id] : [];
  });
  if (activeIds.length) {
    try {
      await syncGenerationStatuses({
        supabase: params.adminClient,
        creditSupabase: params.adminClient,
        generationIds: activeIds,
      });
    } catch (error) {
      logBackendError('failed_to_synchronize_template_generations', { error: error });
    }
  }
  state = await loadRunState(params.adminClient, params.runId, params.userId);
  await refreshGenerationSteps(params.adminClient, state);
  state = await advanceTemplateRun(params.adminClient, params.runId, params.userId);
  state = await cleanupTemplateRunInputs(params.adminClient, state);
  return toRunDto(params.adminClient, state);
}

async function loadOwnedStep(client: SupabaseClient, runId: string, stepId: string, userId: string) {
  const state = await loadRunState(client, runId, userId);
  const step = state.steps.find((candidate) => candidate.id === stepId);
  if (!step) throw new MediaTemplateError('Template run step not found.', 404, 'STEP_NOT_FOUND');
  if (state.latestSteps.get(step.node_id)?.id !== step.id) {
    throw new MediaTemplateError('This step has already been replaced by a newer attempt.', 409, 'STALE_STEP_ATTEMPT');
  }
  return { state, step };
}

export async function approveTemplateRunStep(params: {
  adminClient: SupabaseClient;
  runId: string;
  stepId: string;
  userId: string;
  fromApp?: boolean;
}): Promise<TemplateRunDto> {
  const { state, step } = await loadOwnedStep(params.adminClient, params.runId, params.stepId, params.userId);
  assertTemplateRunsInApp(params.fromApp, state.snapshot);
  // A run that ended keeps a checkpoint waiting when the write that closes its
  // steps did not land. Approved, it would set going again a run whose uploads
  // are deleted and whose owner was told it stopped.
  if (TERMINAL_RUN_STATUSES.has(state.run.status)) {
    throw new MediaTemplateError(TEMPLATE_RUN_ENDED_MESSAGE, 409, 'RUN_TERMINAL');
  }
  if (step.kind !== 'approval' || step.status !== 'awaiting_approval' || !step.output_url) {
    throw new MediaTemplateError('This checkpoint is not waiting for approval.', 409, 'APPROVAL_NOT_READY');
  }
  const { data, error } = await params.adminClient.rpc('approve_template_checkpoint', {
    p_run_id: state.run.id,
    p_step_id: step.id,
    p_user_id: params.userId,
  });
  if (error) throw error;
  if (data !== 'approved') {
    if (data === 'RUN_TERMINAL') throw new MediaTemplateError(TEMPLATE_RUN_ENDED_MESSAGE, 409, 'RUN_TERMINAL');
    if (data === 'RUN_NOT_FOUND' || data === 'STEP_NOT_FOUND') {
      throw new MediaTemplateError('Template run step not found.', 404, data);
    }
    throw new MediaTemplateError('This checkpoint was already handled.', 409,
      data === 'STALE_STEP_ATTEMPT' ? data : 'APPROVAL_ALREADY_HANDLED');
  }
  const next = await loadRunState(params.adminClient, state.run.id, params.userId);
  return toRunDto(params.adminClient, next);
}

/**
 * Queues the next attempt of a step. `waiting` is what a step the worker is
 * still trying shows while it waits; a retry by hand starts clean.
 */
async function insertRetryStep(
  client: SupabaseClient,
  step: TemplateRunStepRow,
  waiting?: { error_message: string; output_snapshot: Record<string, unknown> },
) {
  const nextAttempt = step.attempt + 1;
  const { data, error } = await client.from('template_run_steps').insert({
    run_id: step.run_id,
    node_id: step.node_id,
    attempt: nextAttempt,
    kind: step.kind,
    media_kind: step.media_kind,
    label: step.label,
    status: 'queued',
    can_retry: step.can_retry,
    estimated_credits: step.estimated_credits,
    ...waiting,
  }).select(STEP_SELECT).single();
  if (error) {
    const code = isRecord(error) && typeof error.code === 'string' ? error.code : '';
    if (code !== '23505') throw error;
    const { data: existing, error: existingError } = await client.from('template_run_steps')
      .select(STEP_SELECT)
      .eq('run_id', step.run_id)
      .eq('node_id', step.node_id)
      .eq('attempt', nextAttempt)
      .maybeSingle();
    if (existingError) throw existingError;
    if (!existing) throw error;
    return existing as unknown as TemplateRunStepRow;
  }
  return data as unknown as TemplateRunStepRow;
}

async function resumeGenerationRetry(client: SupabaseClient, runId: string) {
  const { error } = await client.from('template_runs').update({ status: 'queued', error_message: null })
    .eq('id', runId).in('status', ['awaiting_approval', 'needs_attention']);
  if (error) throw error;
  await enqueueTemplateRunJob(client, runId);
}

export async function retryTemplateRunStep(params: {
  adminClient: SupabaseClient;
  runId: string;
  stepId: string;
  userId: string;
  fromApp?: boolean;
}): Promise<TemplateRunDto> {
  const state = await loadRunState(params.adminClient, params.runId, params.userId);
  assertTemplateRunsInApp(params.fromApp, state.snapshot);
  if (TERMINAL_RUN_STATUSES.has(state.run.status)) {
    throw new MediaTemplateError(TEMPLATE_RUN_ENDED_MESSAGE, 409, 'RUN_TERMINAL');
  }
  const step = state.steps.find((candidate) => candidate.id === params.stepId);
  if (!step) throw new MediaTemplateError('Template run step not found.', 404, 'STEP_NOT_FOUND');
  const current = state.latestSteps.get(step.node_id);
  if (current?.id !== step.id) {
    if (current && current.attempt === step.attempt + 1) {
      // The attempt can commit before resuming the run or enqueueing succeeds.
      // A repeated request must finish that work without inserting another attempt.
      if (current.kind === 'generation' && current.status === 'queued') {
        await resumeGenerationRetry(params.adminClient, state.run.id);
        return toRunDto(params.adminClient, await loadRunState(params.adminClient, state.run.id, params.userId));
      }
      return toRunDto(params.adminClient, state);
    }
    throw new MediaTemplateError(
      'This step has already been replaced by a newer attempt.',
      409,
      'STALE_STEP_ATTEMPT',
    );
  }
  if (isStrandedRetryAttempt(state.run, step)) {
    await resumeGenerationRetry(params.adminClient, state.run.id);
    return toRunDto(params.adminClient, await loadRunState(params.adminClient, state.run.id, params.userId));
  }
  if (!step.can_retry || !['failed', 'awaiting_approval'].includes(step.status)) {
    throw new MediaTemplateError('This step cannot be retried right now.', 409, 'STEP_NOT_RETRYABLE');
  }
  if (step.kind === 'generation') {
    if (step.status !== 'failed') throw new MediaTemplateError('This generation is still active.', 409, 'STEP_NOT_RETRYABLE');
    if (requiresReplacementGenerationInput({
      code: stepFailureCode(step),
      message: step.error_message,
    })) {
      throw new MediaTemplateError(
        'This upload cannot be reused. Start a new run with a replacement image.',
        409,
        'NEW_INPUT_REQUIRED',
      );
    }
    await insertRetryStep(params.adminClient, step);
  } else {
    const graph = normalizeWorkflowGraph(state.snapshot.graph as Partial<WorkflowCanvasGraph>);
    const gate = getNodeById(graph, step.node_id);
    const sourceEdge = gate ? getIncomingEdges(graph, gate.id)[0] : null;
    const sourceStep = sourceEdge ? state.latestSteps.get(sourceEdge.source) : null;
    if (!sourceStep || sourceStep.kind !== 'generation' || sourceStep.status !== 'succeeded') {
      throw new MediaTemplateError('The generation before this checkpoint cannot be retried.', 409, 'UPSTREAM_STEP_NOT_RETRYABLE');
    }
    const { data: result, error: retryError } = await params.adminClient.rpc('retry_template_checkpoint', {
      p_run_id: state.run.id,
      p_step_id: step.id,
      p_source_step_id: sourceStep.id,
      p_user_id: params.userId,
    });
    if (retryError) throw retryError;
    if (result !== 'retried' && result !== 'existing') {
      const code = typeof result === 'string' ? result : 'STEP_NOT_RETRYABLE';
      throw new MediaTemplateError(
        code === 'RUN_TERMINAL'
          ? TEMPLATE_RUN_ENDED_MESSAGE
          : 'This checkpoint was already handled. Refresh the run before retrying.',
        code === 'RUN_NOT_FOUND' || code === 'STEP_NOT_FOUND' ? 404 : 409,
        code,
      );
    }
    const next = await loadRunState(params.adminClient, state.run.id, params.userId);
    return toRunDto(params.adminClient, next);
  }
  await resumeGenerationRetry(params.adminClient, state.run.id);
  const next = await loadRunState(params.adminClient, state.run.id, params.userId);
  return toRunDto(params.adminClient, next);
}

/**
 * Cancelling sets nothing going and spends nothing, so the account a guest
 * was linked to may cancel the guest's run as well as read it (`RunAccess`);
 * the run stays the guest's.
 */
export async function cancelTemplateRun(client: SupabaseClient, runId: string, userId: string): Promise<TemplateRunDto> {
  let state = await loadRunState(client, runId, userId, 'ownerOrLinked');
  if (!TERMINAL_RUN_STATUSES.has(state.run.status)) {
    // Settle provider work that already finished before deciding what the
    // cancel interrupts: a completed generation should read succeeded with its
    // real cost on the books, not be blanket-cancelled.
    const activeIds = Array.from(state.latestSteps.values()).flatMap((step) => {
      if (step.status !== 'processing' || !step.generation_id) return [];
      const generation = state.generations.get(step.generation_id);
      return generation && ACTIVE_GENERATION_STATUSES.has(generation.status) ? [generation.id] : [];
    });
    if (activeIds.length) {
      try {
        await syncGenerationStatuses({
          supabase: client,
          creditSupabase: client,
          generationIds: activeIds,
          // The person cancelling is waiting on this request with the run in
          // front of them. A failure found here is settled and refunded, and
          // their answer is not held behind a push about it.
          notifyFailures: false,
        });
      } catch (error) {
        logBackendError('failed_to_synchronize_template_generations', { error: error });
      }
      state = await loadRunState(client, runId, userId, 'ownerOrLinked');
    }
    // A generation can finish before a pass of the worker records it on its
    // step, so this runs whether or not one was still active.
    await refreshGenerationSteps(client, state);
    const now = new Date().toISOString();
    // A run that could not be cancelled keeps its steps: closing them would
    // leave it in progress with nothing left to run. The person can ask again.
    const { error: cancelError } = await client.from('template_runs').update({
      status: 'cancelled',
      completed_at: now,
      error_message: null,
    }).eq('id', state.run.id).eq('user_id', state.run.user_id);
    if (cancelError) throw cancelError;
    // From here the run is cancelled whatever becomes of its steps, so a
    // write the database refuses is logged and the person is still answered.
    const { error: waitingError } = await client.from('template_run_steps').update({
      status: 'cancelled',
      finished_at: now,
    }).eq('run_id', state.run.id).in('status', ['queued', 'awaiting_approval']);
    if (waitingError) logBackendError('template_run_cancel_cleanup_failed', { runId, error: waitingError });
    // There is no provider-side cancellation, so in-flight work keeps running
    // and keeps its charge — say so instead of pretending it stopped.
    const { error: generatingError } = await client.from('template_run_steps').update({
      status: 'cancelled',
      finished_at: now,
      error_message: TEMPLATE_CANCELLED_MID_GENERATION_MESSAGE,
    }).eq('run_id', state.run.id).eq('status', 'processing');
    if (generatingError) logBackendError('template_run_cancel_cleanup_failed', { runId, error: generatingError });
    const keepError = await keepFinishedStepOutputs(client, state.run);
    if (keepError) logBackendError('template_run_cancel_cleanup_failed', { runId, error: keepError });
  }
  const cancelledState = await loadRunState(client, runId, userId, 'ownerOrLinked');
  return toRunDto(client, await cleanupTemplateRunInputs(client, cancelledState), userId);
}

/**
 * Ends a run the worker could not get through one pass of for the give-up
 * time, and tells the person. The job processor's sweep calls it for a run
 * that has no live ticket left.
 *
 * It reads nothing a pass reads first: a run whose stored graph cannot be
 * read, which is one of the ways a run gets here, is ended like any other.
 *
 * `idleBefore` is when the give-up time began. The run is ended only if
 * nothing has written it since: a pass that worked, the person and another
 * sweep each move `updated_at` past it. Returns whether this call ended it.
 */
export async function abandonTemplateRun(params: {
  client: SupabaseClient;
  runId: string;
  userId: string;
  idleBefore: string;
  /** What the run's last pass failed with, for the operator's log. */
  lastError?: string | null;
}): Promise<boolean> {
  const { client, runId, userId } = params;
  const now = new Date().toISOString();
  const { data: ended, error } = await client.from('template_runs').update({
    status: 'failed',
    completed_at: now,
    error_message: TEMPLATE_RUN_ABANDONED_MESSAGE,
  }).eq('id', runId).eq('user_id', userId)
    .in('status', ['queued', 'processing'])
    .lt('updated_at', params.idleBefore)
    .select('id, user_id, input_storage_paths, is_test')
    .maybeSingle();
  if (error) throw error;
  if (!ended) return false;
  const endedRun = ended as unknown as Pick<TemplateRunRow, 'id' | 'user_id' | 'input_storage_paths' | 'is_test'>;

  // The run has ended. What follows tidies it, and none of it undoes that.
  try {
    // A generation that finished while no pass could record it is what its
    // step shows: its result, or its failure, whose credits its own
    // settlement has returned.
    const [steps, generations] = await Promise.all([
      loadRunSteps(client, runId),
      loadRunGenerations(client, runId),
    ]);
    await refreshGenerationSteps(client, { latestSteps: latestStepsByNode(steps), generations });
    // A write the database refuses is answered with an error, not thrown. It
    // is logged here, and the rest of the tidying still runs.
    const { error: waitingError } = await client.from('template_run_steps').update({
      status: 'cancelled',
      finished_at: now,
      error_message: TEMPLATE_ABANDONED_STEP_MESSAGE,
    }).eq('run_id', runId).in('status', ['queued', 'awaiting_approval']);
    if (waitingError) logBackendError('template_run_abandon_cleanup_failed', { runId, error: waitingError });
    // What is still processing is with the provider, which cannot be told to
    // stop, and keeps its charge.
    const { error: generatingError } = await client.from('template_run_steps').update({
      status: 'cancelled',
      finished_at: now,
      error_message: TEMPLATE_ABANDONED_MID_GENERATION_MESSAGE,
    }).eq('run_id', runId).eq('status', 'processing');
    if (generatingError) logBackendError('template_run_abandon_cleanup_failed', { runId, error: generatingError });
    const keepError = await keepFinishedStepOutputs(client, endedRun);
    if (keepError) logBackendError('template_run_abandon_cleanup_failed', { runId, error: keepError });
    await removeTemplateRunInputs(client, endedRun);
  } catch (cleanupError) {
    logBackendError('template_run_abandon_cleanup_failed', { runId, error: cleanupError });
  }

  logBackendError('template_run_abandoned', { runId, userId, lastError: params.lastError ?? null });
  await notifyTemplateRunStopped(client, { runId, userId });
  return true;
}
