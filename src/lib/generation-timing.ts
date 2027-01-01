import { isAudioModel, isImageModel, isMotionModel } from '@/lib/client-generation-models';

export type GenerationKind = 'image' | 'video' | 'motion' | 'audio';
export type GenerationAppStatus = 'processing' | 'waiting' | 'succeeded' | 'failed';
type GenerationProviderState = 'waiting' | 'queuing' | 'generating' | 'success' | 'fail' | null;

export interface GenerationTiming {
  appStatus: GenerationAppStatus;
  providerState: GenerationProviderState;
  phaseLabel: string;
  startedAtMs: number | null;
  updatedAtMs: number | null;
  completedAtMs: number | null;
  elapsedMs: number | null;
  completedInMs: number | null;
  estimatedTotalMs?: number | null;
}

type TimingDescriptor = {
  category?: string | null;
  model?: string | null;
};

type MarketTaskDetails = {
  state?: unknown;
  createTime?: unknown;
  updateTime?: unknown;
  completeTime?: unknown;
  costTime?: unknown;
};

type VeoTaskDetails = {
  successFlag?: unknown;
  createTime?: unknown;
  completeTime?: unknown;
};

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const MIN_PROGRESS_PERCENT = 8;
const MAX_ACTIVE_PROGRESS_PERCENT = 96;

export function getCurrentTimestampMs(): number {
  return Date.now();
}

const IMAGE_MODEL_BASE_ESTIMATE_MS: Record<string, number> = {
  'nano-banana-2-lite': 75_000,
  'nano-banana-2': 120_000,
  'nano-banana-pro': 165_000,
  'gpt-image-2': 120_000,
  'seedream-5-pro': 135_000,
  'flux-2-pro': 120_000,
  'z-image': 75_000,
  'grok-imagine-image': 105_000,
  'grok-imagine-image-2': 105_000,
  'qwen3': 105_000,
  'qwen3-pro': 135_000,
  'ideogram-character': 120_000,
  // GPT Image 2's figure until real GPT Image 2.5 runs give each tier its own.
  'gpt-image-2.5-flare': 120_000,
  'gpt-image-2.5-sunburst': 120_000,
  // Seedream 5 Lite's and Qwen 3's figures until real runs give each its own.
  'seedream-5-flash': 90_000,
  'qwen-image-2.1': 105_000,
  // 2026-11-05: Nano Banana 2's figure for its 2.1 body, and Seedream 5 Flash's for the fast
  // FLUX.3 Klein, until real runs give each its own.
  'nano-banana-2.1': 120_000,
  'flux-3-klein': 90_000,
  // 2026-11-14: Seedream 5 Flash's figure for Seedream 5.5's like body, and GPT Image 2.5's for
  // 2.6, until real runs give each its own.
  'seedream-5.5': 90_000,
  'gpt-image-2.6': 120_000,
  'minimax-h3-image': 105_000,
  // 2026-12-12: Nano Banana 2.1's figure for 3, and GPT Image 2.5's for Kling Image 4.0 (2K and up),
  // until real runs give each its own.
  'nano-banana-3': 120_000,
  'kling-4.0-image': 120_000,
  // Registration audit 2026-08-16: these models had no estimate, which silently
  // disabled their progress bars (estimateGenerationDurationMs returns null).
  'seedream-5-lite': 105_000,
  'wan-2.7-image': 90_000,
  'wan-2.7-image-pro': 120_000,
  'imagen-4-fast': 60_000,
  'imagen-4': 90_000,
  'imagen-4-ultra': 120_000,
  'ideogram-v3': 90_000,
  // 2026-12-19: Kie's sample Ideogram 4.6 Dev task took 21 s at 2048×2048; the resolution
  // estimate adds the 2K and 4K time on top until real runs give it its own figure.
  'ideogram-4.6-dev': 30_000,
  // 2026-12-26: Kie's page says "about 30–65 seconds, not counting queue time" at either size; the
  // resolution estimate adds the 2K time on top until real runs give it its own figure.
  'muse-image-2.0': 50_000,
};

const IMAGE_RESOLUTION_ESTIMATE_MS: Record<string, number> = {
  '1K': 0,
  '2K': 30_000,
  '3K': 50_000,
  '4K': 75_000,
};

const VIDEO_MODEL_BASE_ESTIMATE_MS: Record<string, number> = {
  'kling-3.0-video': 90_000,
  'seedance-1.5-pro': 90_000,
  'seedance-2': 180_000,
  'seedance-2-fast': 120_000,
  'veo-3.1': 210_000,
  'grok-imagine-video': 150_000,
  'seedance-2-5': 180_000,
  // 2026-12-21: 2.5's figure for 2.6 (up to 4k), Fast's for Flash, until real runs give each its own.
  'seedance-2-6': 180_000,
  'seedance-2-5-flash': 120_000,
  'kling-o3': 120_000,
  'minimax-h3': 150_000,
  // Registration audit 2026-08-16: previously missing, so no progress bar.
  'kling-3.0-turbo': 90_000,
  'seedance-2-mini': 120_000,
  'wan-2.7': 150_000,
  'happyhorse-1.1': 150_000,
  'gemini-omni-video': 180_000,
  'hailuo-2.3': 120_000,
  // 2026-10-08: neighbours' figures until real runs give each its own. Flash is Omni's
  // faster tier; Wan 3.0 renders up to 30 s and Prime is its high-speed variant.
  'gemini-omni-1.1-flash': 150_000,
  'wan-3.0': 180_000,
  'wan-3.0-prime': 120_000,
  'grok-imagine-video-1.5': 120_000,
  'pixverse-v6': 120_000,
  // 2026-11-05: neighbours' figures until real runs give each its own. V6 Max is V6's top
  // tier; Kling 4.0 renders up to 30 s like Wan 3.0; Vidu Q4 reaches 4K.
  'pixverse-v6-max': 120_000,
  'kling-4.0': 180_000,
  'vidu-q4': 150_000,
  // 2026-11-14: neighbours' figures until real runs give each its own. Kling 4.0 Flash renders
  // 720p up to 20 s; Gemini Omni 1.2 Flash takes 1.1's figure.
  'kling-4.0-flash': 150_000,
  'gemini-omni-1.2-flash': 150_000,
  // 2026-12-12: Wan 3.0's figures for HappyWan and its Prime tier (the same body, longer clips),
  // and Kling 4.0 Flash's for LTX 2.5, until real runs give each its own.
  'happywan': 180_000,
  'happywan-prime': 120_000,
  'ltx-2.5-fast': 150_000,
  'ltx-2.5-pro': 150_000,
  // 2026-12-16: Kling 4.0's figure (clips up to 30 s) until real runs give Kling 4.5 Preview its
  // own; its clips reach 45 s.
  'kling-4.5-preview': 180_000,
  // 2026-12-19: Kling 4.5 Preview's figure for PixVerse V7 (clips up to 60 s) and Muse Video 2.0
  // (fal reports one to four minutes a render) until real runs give each its own.
  'pixverse-v7': 180_000,
  'muse-video-2.0': 180_000,
  // 2026-12-24: 2.5 Flash's figure for Seedance 2.6 Flash, and Muse Video 2.0's for MAGI-2 (1080p
  // with sound, up to 30 s), until real runs give each its own.
  'seedance-2-6-flash': 120_000,
  'magi-2': 180_000,
};

const MOTION_MODEL_BASE_ESTIMATE_MS: Record<string, number> = {
  'kling-2.6': 180_000,
  'kling-3.0': 240_000,
};

// Catalog-published models can reach clients without ever being added to the
// hand-tuned tables above, and a missing entry must not return null: a null
// estimate silently removes the progress bar, which is how the 2026-08-16
// registration audit found whole cohorts shipping without one. These are the
// medians of each table, applied only when a model id is present but unlisted.
const KIND_DEFAULT_BASE_ESTIMATE_MS: Record<'image' | 'video' | 'motion', number> = {
  image: 105_000,
  video: 150_000,
  motion: 210_000,
};

function normalizeNumericTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1e12 ? value : value * SECOND_MS;
  }

  if (typeof value === 'string' && value.trim()) {
    const numeric = Number(value);
    if (!Number.isNaN(numeric)) {
      return numeric > 1e12 ? numeric : numeric * SECOND_MS;
    }
  }

  return null;
}

function normalizeStringTimestamp(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const numeric = normalizeNumericTimestamp(trimmed);
  if (numeric !== null) {
    return numeric;
  }

  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    const asUtc = Date.parse(`${trimmed.replace(' ', 'T')}Z`);
    if (!Number.isNaN(asUtc)) {
      return asUtc;
    }
  }

  const direct = Date.parse(trimmed);
  if (!Number.isNaN(direct)) {
    return direct;
  }

  return null;
}

function parseProviderTimestamp(value: unknown): number | null {
  if (typeof value === 'string') {
    return normalizeStringTimestamp(value);
  }

  return normalizeNumericTimestamp(value);
}

function normalizeDurationMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value >= 0 ? value : null;
  }

  if (typeof value === 'string' && value.trim()) {
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric >= 0 ? numeric : null;
  }

  return null;
}

export function getGenerationKind(descriptor: TimingDescriptor): GenerationKind {
  if (descriptor.category === 'image') {
    return 'image';
  }

  if (descriptor.category === 'motion') {
    return 'motion';
  }

  if (descriptor.category === 'audio') {
    return 'audio';
  }

  if (descriptor.model) {
    if (isImageModel(descriptor.model)) {
      return 'image';
    }

    if (isMotionModel(descriptor.model)) {
      return 'motion';
    }

    if (isAudioModel(descriptor.model)) {
      return 'audio';
    }
  }

  return 'video';
}

function getReadyLabel(kind: GenerationKind): string {
  switch (kind) {
    case 'image':
      return 'Image ready';
    case 'motion':
      return 'Motion render ready';
    case 'audio':
      return 'Audio ready';
    default:
      return 'Video ready';
  }
}

function getFailedLabel(kind: GenerationKind): string {
  switch (kind) {
    case 'image':
      return 'Image failed';
    case 'motion':
      return 'Motion render failed';
    case 'audio':
      return 'Audio failed';
    default:
      return 'Video failed';
  }
}

function getGeneratingLabel(kind: GenerationKind): string {
  switch (kind) {
    case 'image':
      return 'Generating image';
    case 'motion':
      return 'Generating motion render';
    case 'audio':
      return 'Generating audio';
    default:
      return 'Generating video';
  }
}

function getAppStatusFromProviderState(providerState: GenerationProviderState): GenerationAppStatus {
  if (providerState === 'success') {
    return 'succeeded';
  }

  if (providerState === 'fail') {
    return 'failed';
  }

  if (providerState === 'waiting' || providerState === 'queuing') {
    return 'waiting';
  }

  return 'processing';
}

function coerceProviderState(value: unknown): GenerationProviderState {
  if (
    value === 'waiting' ||
    value === 'queuing' ||
    value === 'generating' ||
    value === 'success' ||
    value === 'fail'
  ) {
    return value;
  }

  return null;
}

function getPhaseLabelForTiming(params: {
  kind: GenerationKind;
  appStatus: GenerationAppStatus;
  providerState: GenerationProviderState;
}): string {
  const { kind, appStatus, providerState } = params;

  if (providerState === 'waiting') {
    return 'Waiting for provider';
  }

  if (providerState === 'queuing') {
    return 'Queued at provider';
  }

  if (providerState === 'generating') {
    return getGeneratingLabel(kind);
  }

  if (providerState === 'success' || appStatus === 'succeeded') {
    return getReadyLabel(kind);
  }

  if (providerState === 'fail' || appStatus === 'failed') {
    return getFailedLabel(kind);
  }

  if (appStatus === 'waiting') {
    return 'Waiting for provider';
  }

  return getGeneratingLabel(kind);
}

function buildGenerationTiming(params: {
  kind: GenerationKind;
  appStatus: GenerationAppStatus;
  providerState: GenerationProviderState;
  startedAtMs?: number | null;
  updatedAtMs?: number | null;
  completedAtMs?: number | null;
  completedInMs?: number | null;
  estimatedTotalMs?: number | null;
  phaseLabel?: string | null;
  nowMs?: number;
}): GenerationTiming {
  const nowMs = params.nowMs ?? Date.now();
  const startedAtMs = params.startedAtMs ?? null;
  const completedAtMs = params.completedAtMs ?? null;
  const completedInMs =
    params.completedInMs ??
    (startedAtMs !== null && completedAtMs !== null ? Math.max(0, completedAtMs - startedAtMs) : null);
  const elapsedMs =
    params.appStatus === 'succeeded' || params.appStatus === 'failed'
      ? completedInMs
      : startedAtMs !== null
        ? Math.max(0, nowMs - startedAtMs)
        : null;

  return {
    appStatus: params.appStatus,
    providerState: params.providerState,
    phaseLabel:
      params.phaseLabel?.trim() ||
      getPhaseLabelForTiming({
        kind: params.kind,
        appStatus: params.appStatus,
        providerState: params.providerState,
      }),
    startedAtMs,
    updatedAtMs: params.updatedAtMs ?? completedAtMs ?? null,
    completedAtMs,
    elapsedMs,
    completedInMs,
    estimatedTotalMs: params.estimatedTotalMs ?? null,
  };
}

export function createLocalGenerationTiming(params: {
  kind: GenerationKind;
  phaseLabel: string;
  startedAtMs?: number;
  appStatus?: GenerationAppStatus;
  estimatedTotalMs?: number | null;
  nowMs?: number;
}): GenerationTiming {
  return buildGenerationTiming({
    kind: params.kind,
    appStatus: params.appStatus ?? 'processing',
    providerState: null,
    phaseLabel: params.phaseLabel,
    startedAtMs: params.startedAtMs ?? (params.nowMs ?? Date.now()),
    estimatedTotalMs: params.estimatedTotalMs,
    nowMs: params.nowMs,
  });
}

export function normalizeStoredGenerationTiming(params: {
  kind: GenerationKind;
  status: string | null | undefined;
  createdAt?: unknown;
  completedAt?: unknown;
  nowMs?: number;
}): GenerationTiming {
  const providerState = coerceProviderState(params.status);
  const appStatus =
    params.status === 'succeeded' || params.status === 'success'
      ? 'succeeded'
      : params.status === 'failed' || params.status === 'fail'
        ? 'failed'
        : params.status === 'waiting'
          ? 'waiting'
          : providerState
            ? getAppStatusFromProviderState(providerState)
            : 'processing';

  return buildGenerationTiming({
    kind: params.kind,
    appStatus,
    providerState,
    startedAtMs: parseProviderTimestamp(params.createdAt),
    completedAtMs: parseProviderTimestamp(params.completedAt),
    nowMs: params.nowMs,
  });
}

export function normalizeMarketGenerationTiming(params: {
  kind: GenerationKind;
  task: MarketTaskDetails | null | undefined;
  fallbackStartedAtMs?: number | null;
  nowMs?: number;
}): GenerationTiming {
  const providerState = coerceProviderState(params.task?.state);

  return buildGenerationTiming({
    kind: params.kind,
    appStatus: getAppStatusFromProviderState(providerState),
    providerState,
    startedAtMs: parseProviderTimestamp(params.task?.createTime) ?? params.fallbackStartedAtMs ?? null,
    updatedAtMs: parseProviderTimestamp(params.task?.updateTime) ?? parseProviderTimestamp(params.task?.completeTime),
    completedAtMs: parseProviderTimestamp(params.task?.completeTime),
    completedInMs: normalizeDurationMs(params.task?.costTime),
    nowMs: params.nowMs,
  });
}

export function normalizeVeoGenerationTiming(params: {
  kind: GenerationKind;
  task: VeoTaskDetails | null | undefined;
  fallbackStartedAtMs?: number | null;
  nowMs?: number;
}): GenerationTiming {
  const successFlag = Number(params.task?.successFlag);
  const providerState: GenerationProviderState =
    successFlag === 1 ? 'success' : successFlag === 2 || successFlag === 3 ? 'fail' : 'generating';
  const startedAtMs = parseProviderTimestamp(params.task?.createTime) ?? params.fallbackStartedAtMs ?? null;
  const completedAtMs = parseProviderTimestamp(params.task?.completeTime);

  return buildGenerationTiming({
    kind: params.kind,
    appStatus: getAppStatusFromProviderState(providerState),
    providerState,
    startedAtMs,
    updatedAtMs: completedAtMs,
    completedAtMs,
    completedInMs:
      startedAtMs !== null && completedAtMs !== null ? Math.max(0, completedAtMs - startedAtMs) : null,
    nowMs: params.nowMs,
  });
}

export function freezeGenerationTiming(timing: GenerationTiming, nowMs = Date.now()): GenerationTiming {
  const elapsedMs =
    timing.completedInMs ??
    (timing.startedAtMs !== null ? Math.max(0, nowMs - timing.startedAtMs) : timing.elapsedMs);

  return {
    ...timing,
    elapsedMs,
    completedInMs: timing.completedInMs ?? elapsedMs ?? null,
  };
}

export function estimateGenerationDurationMs(params: {
  kind: GenerationKind;
  model?: string | null;
  resolution?: string | null;
  mode?: string | null;
  durationSeconds?: number | null;
  isMultiShot?: boolean | null;
  shotCount?: number | null;
  referenceCount?: number | null;
  hasSound?: boolean | null;
  hasReferenceVideo?: boolean | null;
}): number | null {
  if (params.kind === 'image') {
    const baseMs = params.model
      ? IMAGE_MODEL_BASE_ESTIMATE_MS[params.model] ?? KIND_DEFAULT_BASE_ESTIMATE_MS.image
      : null;
    if (!baseMs) {
      return null;
    }

    const resolutionMs = params.resolution ? (IMAGE_RESOLUTION_ESTIMATE_MS[params.resolution] ?? 0) : 0;
    const referenceCount = Math.max(0, params.referenceCount ?? 0);
    const referenceMs = referenceCount > 0 ? 15_000 + Math.min(referenceCount, 16) * 5_000 : 0;

    return baseMs + resolutionMs + referenceMs;
  }

  if (params.kind === 'video') {
    const baseMs = params.model
      ? VIDEO_MODEL_BASE_ESTIMATE_MS[params.model] ?? KIND_DEFAULT_BASE_ESTIMATE_MS.video
      : null;
    if (!baseMs) {
      return null;
    }

    const durationSeconds = Math.max(0, params.durationSeconds ?? 0);
    const referenceCount = Math.max(0, params.referenceCount ?? 0);
    const shotCount = Math.max(0, params.shotCount ?? 0);
    const durationMs = durationSeconds * (
      params.model === 'seedance-2-fast' ? 8_000 :
      params.model === 'seedance-2' ? 10_000 :
      params.model === 'veo-3.1' ? 0 :
      12_000
    );
    // 4k "takes noticeably longer to generate (about 160 seconds for a 5-second video)" on
    // Kling 4.0 (Kie, 2026-12-16). Kling 3.0 Cinematic's 4K mode stores its run as 4k too, so the
    // mode and the resolution count once between them.
    const resolutionMs =
      params.resolution === '4k' || params.resolution === '4K' || params.mode === '4K' ? 150_000 :
      params.resolution === '1080p' ? 45_000 :
      params.resolution === '480p' ? -15_000 :
      0;
    const modeMs = params.mode === 'pro' ? 90_000 : 0;
    const soundMs = params.hasSound ? 30_000 : 0;
    const referenceMs = referenceCount > 0 ? 20_000 + Math.min(referenceCount, 8) * 10_000 : 0;
    const referenceVideoMs = params.hasReferenceVideo ? -30_000 : 0;
    const multiShotMs = params.isMultiShot ? Math.max(1, shotCount || 2) * 45_000 : 0;

    return Math.max(60_000, baseMs + durationMs + resolutionMs + modeMs + soundMs + referenceMs + referenceVideoMs + multiShotMs);
  }

  if (params.kind === 'motion') {
    const baseMs = params.model
      ? MOTION_MODEL_BASE_ESTIMATE_MS[params.model] ?? KIND_DEFAULT_BASE_ESTIMATE_MS.motion
      : null;
    if (!baseMs) {
      return null;
    }

    const durationSeconds = Math.max(0, params.durationSeconds ?? 0);
    const durationMs = durationSeconds * (params.model === 'kling-3.0' ? 10_000 : 8_000);
    const resolutionMs = params.resolution === '1080p' ? 60_000 : 0;

    return baseMs + durationMs + resolutionMs;
  }

  return null;
}

export function withGenerationTimingEstimate(
  timing: GenerationTiming,
  estimatedTotalMs: number | null | undefined
): GenerationTiming {
  if (!estimatedTotalMs) {
    return timing;
  }

  return {
    ...timing,
    estimatedTotalMs,
  };
}

export function getGenerationTimingSummaryLabel(timing: GenerationTiming, nowMs = Date.now()): string | null {
  if (timing.completedInMs !== null) {
    return `Completed in ${formatDurationShort(timing.completedInMs)}`;
  }

  const elapsedMs =
    timing.appStatus === 'processing' || timing.appStatus === 'waiting'
      ? timing.startedAtMs !== null
        ? Math.max(0, nowMs - timing.startedAtMs)
        : timing.elapsedMs
      : timing.elapsedMs ??
        (timing.startedAtMs !== null ? Math.max(0, nowMs - timing.startedAtMs) : null);

  if (elapsedMs === null) {
    return null;
  }

  return `Elapsed ${formatElapsedClock(elapsedMs)}`;
}

export function getGenerationTimingCountdownLabel(timing: GenerationTiming, nowMs = Date.now()): string | null {
  if (
    timing.appStatus === 'succeeded' ||
    timing.appStatus === 'failed' ||
    timing.completedInMs !== null ||
    timing.startedAtMs === null ||
    !timing.estimatedTotalMs
  ) {
    return null;
  }

  const elapsedMs = Math.max(0, nowMs - timing.startedAtMs);
  const remainingMs = timing.estimatedTotalMs - elapsedMs;

  if (remainingMs <= 0) {
    return 'Taking longer than usual';
  }

  return `Est. ${formatCountdownClock(remainingMs)} left`;
}

export function getGenerationTimingProgressPercent(timing: GenerationTiming, nowMs = Date.now()): number | null {
  if (timing.completedInMs !== null || timing.appStatus === 'succeeded') {
    return 100;
  }

  if (timing.startedAtMs === null || !timing.estimatedTotalMs) {
    return null;
  }

  const elapsedMs = Math.max(0, nowMs - timing.startedAtMs);
  const progress = (elapsedMs / timing.estimatedTotalMs) * 100;
  return Math.min(MAX_ACTIVE_PROGRESS_PERCENT, Math.max(MIN_PROGRESS_PERCENT, progress));
}

export function formatElapsedClock(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(durationMs / SECOND_MS));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function formatCountdownClock(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(durationMs / SECOND_MS));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatDurationShort(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.round(durationMs / SECOND_MS));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }

  if (minutes > 0) {
    return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  }

  return `${seconds}s`;
}

export function formatTimeAgoShort(timestampMs: number, nowMs = Date.now()): string {
  const delta = Math.max(0, nowMs - timestampMs);

  if (delta < MINUTE_MS) {
    return `${Math.max(1, Math.floor(delta / SECOND_MS))}s ago`;
  }

  if (delta < HOUR_MS) {
    return `${Math.floor(delta / MINUTE_MS)}m ago`;
  }

  if (delta < DAY_MS) {
    return `${Math.floor(delta / HOUR_MS)}h ago`;
  }

  return `${Math.floor(delta / DAY_MS)}d ago`;
}

export function toIsoTimestamp(timestampMs: number | null): string | null {
  if (timestampMs === null) {
    return null;
  }

  return new Date(timestampMs).toISOString();
}
