import 'server-only';

/**
 * Anime Studio's runs (docs/plans/anime-studio-plan-2026-12-21.md): creating one, quoting it,
 * driving it one pass at a time, and reading it for its owner. Other templates' runs are made here
 * too: what is one template's own is in the recipe its row names (`studio-recipe.ts`).
 *
 * A pass claims the run (a lease on its row, taken by a conditional update), asks
 * `nextAnimeStudioAction` what to do, does it, stores what it did, and goes on until the run has
 * to wait for a generation, a writer or a later try. It is driven from the start request's
 * `after()`, from the Kie webhook's drain once a generation settles (a trigger makes the run due),
 * from the backend-jobs cron, and from a status read that finds it due. A template whose writers are
 * waited for has each part of its write made in a server call of its own, which the pass that finds
 * the write due starts, and which starts the next one (`studio-write-wake.ts`).
 *
 * The frame and the film are started through `startUnifiedGenerationForRoute`, the start the
 * creators and MCP's `create_media` use, so they are ordinary creations: charged on their own
 * hold, refunded by the pipeline when they fail, stored in Studio, posted with their recipe. Each
 * start carries an idempotency key made from the run, the step and the try, written to the row
 * before the start is sent, so a pass that dies mid-start replays the same start next time.
 */

import { createHash } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  AiUsageLedgerError,
  markAiUsageSucceeded,
  readCreditBalance,
  refundAiUsageLedger,
  startAiUsageLedger,
  type AiUsageLedger,
} from '@/lib/ai-usage-ledger';
import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import { FILM_TRIES_COUNT_FOR_MS, readFilmTries, withOwnNames, type FilmTry, type RememberedFilm } from '@/lib/film-refusal-memory';
import type { GenerationModelQuoteInput } from '@/lib/generation-model-catalog';
import { quotePublishedGenerationModel } from '@/lib/generation-model-catalog-store';
import { getGenerationPromptSafetyViolation } from '@/lib/generation-prompt-safety';
import {
  getHeldProviderSubmissionGenerationId,
  getInProgressStartGenerationId,
  getPublicGenerationStartFailure,
} from '@/lib/generation-public-failure';
import { hashGenerationStartIdempotencyKey } from '@/lib/generation-start-idempotency';
import { withGenerationSafetySurface, type GenerationSafetySurface } from '@/lib/generation-safety-surface';
import { getPromptEnhancementCost, PROMPT_ENHANCER_PROVIDER_MODEL } from '@/lib/prompt-enhancer';
import { withProviderAdmissionTurn } from '@/lib/provider-admission';
import { notifyStudioRunStopped } from '@/lib/mobile-notifications';
import { measurePicture, pictureSizeProblem } from '@/lib/picture-size';
import { resolveOwnedStoredMediaUrl } from '@/lib/server-helpers';
import { getUserOwnedStoredMediaLocation } from '@/lib/storage-ownership';
import { startUnifiedGenerationForRoute } from '@/lib/unified-generation-start-service';
import {
  afterFailedDrawing,
  afterRefusedDrawing,
  FILM_JUDGED_AFTER_MS,
  MOST_DRAWING_BREAKS,
  MOST_DRAWING_REFUSALS,
  MOST_LEAD_REFUSALS,
  nextAnimeStudioAction,
  rewriteAfterRefusal,
  sortGenerationFailure,
  sortStartFailure,
  statusAfterWrite,
  type AnimeStudioAction,
  type AnimeStudioRewrite,
  type AnimeStudioRunState,
  type AnimeStudioStep,
  type AnimeStudioTry,
} from '@/lib/anime-studio-run-machine';
import { AnimeStudioWriterError, type AnimeStudioScene, type StudioDrawing } from '@/lib/anime-studio-writer';
import {
  STUDIO_FILM_DELETED,
  STUDIO_FRAME_DELETED,
  studioAspectRatio,
  studioFailureWords,
  StudioPicturesRefusedError,
  type StudioDrawingModel,
  type StudioRecipe,
  type StudioRunFailureReason,
} from '@/lib/studio-recipe';
import { FILM_CHECK_PENDING, isStudioFilmCheckOn, type StudioFilmCheckState } from '@/lib/studio-film-check';
import { findStudioRecipe, studioTemplateIds } from '@/lib/studio-recipes';
import { ANIME_STUDIO_RECIPE } from '@/lib/studio-recipe-anime-studio';
import { isStudioTemplateOn } from '@/lib/studio-template-switches';
import { IMAGE_MODELS, VIDEO_MODELS } from '@/lib/models';
import { studioSteps, withStudioUpdate, type StudioDrawingTold, type StudioMade } from '@/lib/studio-run-updates';
import { canWakeStudioWriter, wakeStudioWriter } from '@/lib/studio-write-wake';
import {
  ANIME_STUDIO_PAUSED_CODE,
  ANIME_STUDIO_TEMPLATE_ID,
  animeStudioChangeNote,
  animeStudioStageLabel,
  isAnimeStudioRunActive,
  animeStudioIdeaTooLongWords,
  isAnimeStudioIdeaTooLong,
  normalizeAnimeStudioIdea,
  readAnimeStudioSettings,
  readStudioUpdates,
  studioRunClock,
  type AnimeStudioChanges,
  type AnimeStudioSettings,
  type AnimeStudioRunView,
  type AnimeStudioStatus,
  type StudioUpdate,
} from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';
import { isPreviewModel, isPreviewRun, SEEDANCE_PREVIEW_RESOLUTION } from '../../ugc-mobile/lib/seedance-preview/seedance-preview';

const TABLE = 'anime_studio_runs';
const ACTIVE_STATUSES = ['writing', 'drawing', 'filming'] as const;
/** A lease older than this is taken over: a pass that died leaves its run to the next one. */
export const ANIME_STUDIO_LOCK_TTL_MS = 5 * 60_000;
/** How often a pass that waits for a writer renews its lease: one answer may take longer than a dead pass's is waited for. */
const LEASE_RENEWED_EVERY_MS = 60_000;
/** How long a run handed on to a call of its own is left to it: past that, whoever finds the run due hands it on again. */
const WRITER_CALL_HEAD_START_MS = 20_000;
/** The writer's room in a pass where its recipe names none; a pass with less left hands the write to the next. */
const WRITE_BUDGET_MS = 110_000;
const MAX_WRITE_TRIES = 3;
const WRITER_RETRY_MS = 60_000;
/** How soon a waiting run is looked at again when no webhook wakes it first. */
const WAIT_MS = 45_000;
const BUSY_RETRY_MS = 60_000;
/** Before a picture the image service lost is asked for again, and twice as long the next time: it may be down for a moment. */
const BROKEN_RETRY_MS = 60_000;
/** A start the provider keeps turning away is given up after this long. */
const BUSY_GIVE_UP_MS = 30 * 60_000;
/**
 * A picture our own safety check could not read is asked about again for this long, each wait as long as all before
 * it: every try leaves a failed creation. One failed check ended a run whose script and frame were made and charged
 * (2026-12-27); one it can never read is not waited on for long. With the page closed only the cron looks again,
 * every ten minutes, and this leaves it two tries.
 */
const UNCHECKED_GIVE_UP_MS = 15 * 60_000;
/** What a start that got somewhere leaves of the waits before it. */
const NOT_WAITING = { busy_since: null, unchecked_since: null } as const;
/** The least time a pass must have left to begin a start. */
const START_BUDGET_MS = 60_000;
const MAX_ACTIONS_PER_PASS = 8;
/** Runs of the last days whose films are looked back on, the latest first. */
const MOST_RUNS_REMEMBERED = 300;
export const ANIME_STUDIO_BATCH_LIMIT = 5;

export type AnimeStudioQuote = Readonly<{
  writer: number;
  /** The first frame, or the most a run's drawings can cost together. */
  frame: number;
  /** What one drawing costs, by its kind, in a template that draws some. */
  drawings?: Readonly<Record<string, number>>;
  video: number;
  total: number;
  catalogRevision: string;
}>;

/** A picture the person gave: a frame of the film, or one to write and draw from. */
type GivenPicture = Readonly<{ url: string; storagePath: string | null }>;
/** What became of one of the scene's drawings: made, or refused, or broken, so many times so far; and who refused it last. */
type StudioDrawn = Readonly<{ handle: string; generationId: string | null; refusals?: number; breaks?: number; refusedBy?: 'model' | 'check'; /** The tries that failed, by their creations: none is announced as a failure of the person's. */ lost?: readonly string[] }>;
/** A drawing with what became of it. */
type DrawingSoFar = StudioDrawing & Readonly<{ generationId: string | null; refusals: number; breaks: number; mostRefusals: number }>;
type WriterCharge = Readonly<{ eventId: string; cost: number; userId: string; remainingCredits: number }>;

export type AnimeStudioRunRow = {
  id: string;
  user_id: string;
  /** The recipe it is made by (`studio-recipes.ts`). */
  template: string;
  idempotency_key: string;
  /** Empty only beside pictures, in a template that needs no words. */
  idea: string;
  duration_seconds: number;
  quality: string;
  surface: GenerationSafetySurface;
  given_frame: GivenPicture | null;
  /** Only ever beside a start frame: the table holds the model's own rule. */
  given_end_frame: GivenPicture | null;
  /** The person's pictures to write and draw from, in their order; null when they gave none. */
  given_pictures: GivenPicture[] | null;
  idea_refused: boolean;
  /** The person's tick box; a run from before it has it on. */
  edit_if_refused?: boolean;
  status: AnimeStudioStatus;
  resume_status: AnimeStudioStatus | null;
  scene: AnimeStudioScene | null;
  draws_frame: boolean | null;
  frame_generation_id: string | null;
  video_generation_id: string | null;
  write_try: number;
  frame_try: number;
  video_try: number;
  rewrites_used: number;
  resends_used: number;
  pending_rewrite: AnimeStudioRewrite | null;
  changes: Partial<AnimeStudioChanges> | null;
  /** The scene's drawings that are made or were refused; the one under way is `frame_generation_id`. */
  drawings?: readonly StudioDrawn[] | null;
  /**
   * The picture or the film under way once more, which a deletion does not clear as it clears the two links: a link
   * that is gone while this stands is one the person deleted, and not one that was never started.
   */
  started_generation_id?: string | null;
  /** The look the person chose, in a template with several. */
  look?: string | null;
  /** The language the person chose for what is said, in a template with several; null where their client gave no choice. */
  language?: string | null;
  /** What a look at the finished film found, in a template whose films are looked at (`studio-film-check.ts`). */
  film_check?: StudioFilmCheckState | null;
  /** What became of each film it finished or had refused (`film-refusal-memory.ts`). */
  film_tries?: FilmTry[] | null;
  /** What it has told the person so far (`studio-run-updates.ts`). */
  updates?: readonly StudioUpdate[] | null;
  quoted_credits: number;
  quote: Partial<AnimeStudioQuote> | null;
  writer_charge: WriterCharge | null;
  failure_reason: StudioRunFailureReason | null;
  busy_since: string | null;
  /** Since when our safety check has not read a picture of it: a wait of its own, begun over by any other answer. */
  unchecked_since?: string | null;
  next_attempt_at: string;
  locked_at: string | null;
  locked_by: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
};

type GenerationRow = {
  id: string;
  status: string;
  error_message: string | null;
  output_url: string | null;
  cost: number | null;
  created_at?: string | null;
  completed_at?: string | null;
  model?: string | null;
  resolution?: string | null;
};

export class AnimeStudioRunError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly extra: Record<string, unknown> = {}) {
    super(message);
    this.name = 'AnimeStudioRunError';
  }
}

function settingsOf(row: Pick<AnimeStudioRunRow, 'duration_seconds' | 'quality'>): AnimeStudioSettings {
  return readAnimeStudioSettings({ durationSeconds: row.duration_seconds, quality: row.quality });
}

/**
 * The recipe a run is made by. A pass takes only the runs of templates this build makes, so the
 * fallback is for a read of another build's run, which is still its owner's to look at. One priced before its
 * template drew pictures goes on as it was begun (`StudioRecipe.before`).
 */
function recipeOf(row: Pick<AnimeStudioRunRow, 'template' | 'quote'>): StudioRecipe {
  const recipe = findStudioRecipe(row.template) ?? ANIME_STUDIO_RECIPE;
  return recipe.before && !row.quote?.drawings ? recipe.before : recipe;
}

function writeBudgetOf(recipe: Pick<StudioRecipe, 'writeBudgetMs'>): number {
  return recipe.writeBudgetMs ?? WRITE_BUDGET_MS;
}

function frameSettings(frame: StudioDrawingModel, aspectRatio: string) {
  return { aspectRatio, ...(frame.resolution ? { resolution: frame.resolution } : {}) };
}

/**
 * A 480p film is asked for as the model's Preview where it has one: the same render at the same
 * price, which can be made final in 1080p for two weeks. A plain 480p run never can
 * (docs/model-api-references/kling-4-5-preview.md, "Draft mode").
 */
function videoSettings({ modelId, settings: own }: StudioRecipe['film'], settings: AnimeStudioSettings, aspectRatio: string) {
  const sizes: readonly string[] = Object.entries(VIDEO_MODELS).find(([id]) => id === modelId)?.[1].resolutions ?? [];
  // HappyWan and its kin write a size with a capital P.
  const spelled = sizes.find((size) => size.toLowerCase() === settings.quality) ?? settings.quality;
  const resolution = settings.quality === '480p' && isPreviewModel(modelId) ? SEEDANCE_PREVIEW_RESOLUTION : spelled;
  return { aspectRatio, resolution, duration: settings.durationSeconds, ...own };
}

/**
 * The price of a run, from the published catalog: the writer's fixed charge, a frame unless the
 * person gave one or the template draws none (or the dearest set of drawings its template makes),
 * and the film, which costs the same with an end frame as without. The frame is quoted even when the writer may decide against drawing one, and a template
 * of several shapes at its dearest, since the writer picks: the person is shown the most the run can
 * cost and charged only what it made.
 */
export async function quoteAnimeStudioRun(input: {
  settings: AnimeStudioSettings;
  hasGivenFrame: boolean;
  platform: 'web' | 'mobile';
  /** Anime Studio's when not given. */
  recipe?: StudioRecipe;
  /** How many of the person's pictures the frame is drawn from. */
  pictureCount?: number;
  /** The run's shape once its scene is written; every shape the template makes before. */
  aspectRatio?: string;
  /**
   * The one start the price is read again for: the film's alone, or one picture's beside the film's. What is made
   * already is not priced again, or a model taken off the list would end a run that needs nothing more of it.
   */
  start?: Readonly<{ step: AnimeStudioStep; drawing?: string }>;
}, dependencies: { quote?: typeof quotePublishedGenerationModel } = {}): Promise<AnimeStudioQuote> {
  const quote = dependencies.quote ?? quotePublishedGenerationModel;
  const recipe = input.recipe ?? ANIME_STUDIO_RECIPE;
  const { start } = input;
  const drawn = input.hasGivenFrame || start?.step === 'video' ? null : recipe.frame;
  const dearest = async (request: (aspectRatio: string) => GenerationModelQuoteInput) => {
    const quotes = await Promise.all((input.aspectRatio ? [input.aspectRatio] : recipe.aspectRatios)
      .map((aspectRatio) => quote(request(aspectRatio), { platform: input.platform })));
    return quotes.reduce((most, next) => (next.costCredits > most.costCredits ? next : most));
  };
  const video = await dearest((aspectRatio) => ({
    kind: 'video',
    modelId: recipe.film.modelId,
    settings: videoSettings(recipe.film, input.settings, aspectRatio),
    // Made from the pictures, the film is given each of them, and the run's drawings before them.
    inputCounts: { images: recipe.film.fromPictures ? Math.max(1, input.pictureCount ?? 0) + (recipe.drawings?.most.length ?? 0) : 1 },
  }));
  const frame = drawn && await dearest((aspectRatio) => ({
    kind: 'image',
    modelId: drawn.modelId,
    settings: frameSettings(drawn, aspectRatio),
    inputCounts: { images: input.pictureCount ?? 0 },
  }));
  const kinds = Object.entries(recipe.drawings?.kinds ?? {}).filter(([kind]) => !start || kind === start.drawing);
  const drawings = recipe.drawings && Object.fromEntries(await Promise.all(kinds.map(async ([kind, model]) => [kind, (await dearest((aspectRatio) => ({
    kind: 'image',
    modelId: model.modelId,
    settings: frameSettings(model, model.aspectRatio ?? aspectRatio),
    inputCounts: { images: input.pictureCount ?? 0 },
  }))).costCredits] as const)));
  const writer = getPromptEnhancementCost();
  const frameCost = drawings ? recipe.drawings!.most.reduce((all, kind) => all + (drawings[kind] ?? 0), 0) : frame?.costCredits ?? 0;
  return {
    writer,
    frame: frameCost,
    ...(drawings ? { drawings } : {}),
    video: video.costCredits,
    total: writer + frameCost + video.costCredits,
    catalogRevision: video.catalogRevision,
  };
}

function readGivenPicture(value: unknown): GivenPicture | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const url = typeof record.url === 'string' ? record.url.trim() : '';
  const storagePath = typeof record.storagePath === 'string' && record.storagePath.trim() ? record.storagePath.trim() : null;
  if (!url && !storagePath) return null;
  return { url: url || storagePath!, storagePath };
}

/**
 * One of the pictures a template takes: a file in the person's own storage, the same one by its
 * address and by its path. The start refuses any other, once the writer has been shown it and paid
 * for; and of two files the writer would judge one while the model was given the other.
 */
function readOwnPicture(value: unknown, userId: string): GivenPicture {
  const picture = readGivenPicture(value);
  const [file, same] = [picture?.url, picture?.storagePath ?? picture?.url]
    .map((reference) => (reference ? getUserOwnedStoredMediaLocation(reference, userId) : null));
  if (!picture || !file || file.bucket !== same?.bucket || file.filePath !== same.filePath) {
    throw new AnimeStudioRunError('One of your pictures could not be read. Add it again.', 400, 'PICTURE_UNREADABLE');
  }
  return picture;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** What the person gave a template, read by what it takes; refused where it cannot be made from that. */
function readGiven(recipe: StudioRecipe, body: Record<string, unknown>, userId: string) {
  const { takes, words } = recipe;
  const idea = normalizeAnimeStudioIdea(body.idea);
  if (isAnimeStudioIdeaTooLong(idea)) throw new AnimeStudioRunError(animeStudioIdeaTooLongWords(idea.length), 400, 'IDEA_TOO_LONG');
  const sent: unknown[] = Array.isArray(body.pictures) ? body.pictures : [];
  if (sent.length > takes.pictures.max) {
    throw new AnimeStudioRunError(
      takes.pictures.max === 0 ? `${recipe.name} takes no pictures.` : `Use at most ${takes.pictures.max} ${takes.pictures.max === 1 ? 'picture' : 'pictures'}.`,
      400,
      'TOO_MANY_PICTURES',
    );
  }
  if (sent.length < takes.pictures.min) throw new AnimeStudioRunError(words.nothingGiven, 400, 'PICTURE_REQUIRED');
  const pictures = sent.map((picture) => readOwnPicture(picture, userId));
  if (!idea && (takes.idea === 'required' || !pictures.length)) {
    throw new AnimeStudioRunError(words.nothingGiven, 400, 'IDEA_REQUIRED');
  }
  let frame = takes.frames ? readGivenPicture(body.startFrame) : null;
  // A template that draws no frame films from the person's first picture, as from a start frame.
  if (!recipe.frame && !recipe.film.fromPictures) frame ??= pictures[0] ?? null;
  const endFrame = takes.frames ? readGivenPicture(body.endFrame) : null;
  if (endFrame && !frame) throw new AnimeStudioRunError('Add a start frame to use an end frame.', 400, 'START_FRAME_REQUIRED');
  return { idea, frame, endFrame, pictures };
}

/**
 * Makes a run. A repeat of the same key answers the run already made. The idea passes the same
 * prompt check as every creation: one it refuses is still made, as a version without sexual
 * content (owner, 2026-12-21, the plan's "one fixed line").
 */
export async function createAnimeStudioRun(input: {
  client: SupabaseClient;
  userId: string;
  /** The template asked for; Anime Studio when not given. */
  template?: string;
  body: Record<string, unknown>;
  surface: GenerationSafetySurface;
}, dependencies: { quote?: typeof quoteAnimeStudioRun; readBalance?: typeof readCreditBalance; measure?: typeof measurePicture } = {}): Promise<{ run: AnimeStudioRunRow; replay: boolean }> {
  const { client, userId, body, surface } = input;
  const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
  if (!UUID_PATTERN.test(idempotencyKey)) {
    throw new AnimeStudioRunError('Send an idempotency key with the run.', 400, 'IDEMPOTENCY_KEY_REQUIRED');
  }

  const existing = await readRunByKey(client, userId, idempotencyKey);
  if (existing) return { run: existing, replay: true };

  // Looked up only once the key has been: a build that does not make the template must not say
  // so of a run that another build already made under it.
  const recipe = findStudioRecipe(input.template ?? ANIME_STUDIO_TEMPLATE_ID);
  if (!recipe) throw new AnimeStudioRunError('This template is not available.', 400, 'UNKNOWN_TEMPLATE');
  // After the key too: a repeat of a start whose answer was lost is answered with its run, which is
  // being made and paid for, whatever an operator has switched off since. The pause's own code, so an
  // app that still draws the card says why.
  if (!(await isStudioTemplateOn(client, recipe.id))) {
    throw new AnimeStudioRunError(`${recipe.name} is not available right now.`, 503, ANIME_STUDIO_PAUSED_CODE);
  }
  const given = readGiven(recipe, body, userId);
  const settings = readAnimeStudioSettings(body.settings);

  const quote = await (dependencies.quote ?? quoteAnimeStudioRun)({
    settings,
    hasGivenFrame: Boolean(given.frame),
    platform: surface === 'app' ? 'mobile' : 'web',
    recipe,
    pictureCount: given.pictures.length,
  });
  const expected = typeof body.expectedCostCredits === 'number' ? body.expectedCostCredits : null;
  if (expected !== null && quote.total > expected) {
    throw new AnimeStudioRunError(
      `This scene now costs ${quote.total} credits, not ${expected}.`,
      409,
      'cost_changed',
      { costCredits: quote.total },
    );
  }
  const balance = await (dependencies.readBalance ?? readCreditBalance)(client, userId);
  if (balance < quote.total) {
    throw new AnimeStudioRunError(
      `This scene costs ${quote.total} credits and you have ${balance}.`,
      402,
      'INSUFFICIENT_CREDITS',
      { costCredits: quote.total, remainingCredits: balance },
    );
  }

  await refuseUnfilmable(client, userId, recipe, given.pictures, dependencies.measure ?? measurePicture);

  // A line break inside a phrase would hide it from the check, and the writers and the film model read past one.
  const ideaRefused = getGenerationPromptSafetyViolation([given.idea, given.idea.replace(/\s+/g, ' ')]) !== null;
  const { data, error } = await client.from(TABLE).insert({
    user_id: userId,
    template: recipe.id,
    idempotency_key: idempotencyKey,
    idea: given.idea,
    duration_seconds: settings.durationSeconds,
    quality: settings.quality,
    surface,
    given_frame: given.frame,
    given_end_frame: given.endFrame,
    given_pictures: given.pictures.length ? given.pictures : null,
    idea_refused: ideaRefused,
    // An app from before the box sends nothing of it, and goes on being edited.
    edit_if_refused: body.editIfRefused !== false,
    ...(recipe.looks ? { look: recipe.looks.find((look) => look === body.look) ?? recipe.looks[0] } : {}),
    ...(recipe.languages ? { language: recipe.languages.find((language) => language === body.language) ?? null } : {}),
    status: 'writing',
    quoted_credits: quote.total,
    quote,
    updates: withStudioUpdate([], given.idea ? 'Got your idea.' : given.pictures.length > 1 ? 'Got your pictures.' : 'Got your picture.', Date.now()),
  }).select('*').single();

  if (error) {
    // Two sends of one key raced: the other made it.
    if ((error as { code?: string }).code === '23505') {
      const raced = await readRunByKey(client, userId, idempotencyKey);
      if (raced) return { run: raced, replay: true };
    }
    throw error;
  }
  return { run: data as AnimeStudioRunRow, replay: false };
}

/** Turns down a picture that the film's model would, before anything is written, drawn and paid for: by the code an app that is out already knows. */
async function refuseUnfilmable(client: SupabaseClient, userId: string, { film }: StudioRecipe, pictures: readonly GivenPicture[], measure: typeof measurePicture): Promise<void> {
  const { limits, label } = film.fromPictures ?? {};
  if (!limits || !label) return;
  const sizes = await Promise.all(pictures.map(async ({ url, storagePath }) => {
    const link = await resolveOwnedStoredMediaUrl(client, storagePath ?? url, userId);
    return link ? await measure(link) : null;
  }));
  for (const [index, size] of sizes.entries()) {
    const problem = size && pictureSizeProblem(label(index + 1), size, limits);
    if (problem) throw new AnimeStudioRunError(problem, 400, 'PICTURE_UNREADABLE');
  }
}

async function readRunByKey(client: SupabaseClient, userId: string, key: string): Promise<AnimeStudioRunRow | null> {
  const { data, error } = await client.from(TABLE).select('*')
    .eq('user_id', userId).eq('idempotency_key', key).maybeSingle();
  if (error) throw error;
  return (data as AnimeStudioRunRow | null) ?? null;
}

/** One of the person's runs, by the template it is asked for as; another template's is not found. */
export async function readAnimeStudioRun(client: SupabaseClient, userId: string, runId: string, template: string): Promise<AnimeStudioRunRow | null> {
  if (!UUID_PATTERN.test(runId)) return null;
  const { data, error } = await client.from(TABLE).select('*')
    .eq('id', runId).eq('user_id', userId).eq('template', template).maybeSingle();
  if (error) throw error;
  return (data as AnimeStudioRunRow | null) ?? null;
}

async function readGenerations(client: SupabaseClient, ids: Array<string | null>): Promise<Map<string, GenerationRow>> {
  const wanted = ids.filter((id): id is string => Boolean(id));
  if (!wanted.length) return new Map();
  const { data, error } = await client.from('generations')
    .select('id, status, error_message, output_url, cost, created_at, completed_at, model, resolution:workflow_settings->>resolution')
    .in('id', wanted);
  if (error) throw error;
  return new Map(((data ?? []) as unknown as GenerationRow[]).map((row) => [row.id, row]));
}

function tryOf(generation: GenerationRow | undefined, id: string | null): AnimeStudioTry | null {
  if (!id) return null;
  if (!generation) return { generationId: id, status: 'failed', errorMessage: null, isDeleted: true };
  if (generation.status === 'failed') {
    const tookMs = Date.parse(generation.completed_at ?? '') - Date.parse(generation.created_at ?? '');
    return { generationId: id, status: 'failed', errorMessage: generation.error_message, ...(tookMs > 0 ? { tookMs } : {}) };
  }
  // A render counts once its file is stored, not when the provider says it is done.
  if (generation.status === 'succeeded' && generation.output_url) {
    return { generationId: id, status: 'succeeded', errorMessage: null };
  }
  return { generationId: id, status: 'processing', errorMessage: null };
}

/**
 * The scene's drawings, with what became of each so far. None are drawn for more than the person was shown: a run
 * priced by a build without them has none, and of a plan dearer than the price only what fits in it. One drawn from
 * another of them (`StudioDrawing.from`) goes with the last of those it could be drawn from.
 */
function drawingsOf(row: Pick<AnimeStudioRunRow, 'template' | 'scene' | 'quote' | 'drawings' | 'edit_if_refused'>): DrawingSoFar[] {
  const prices = recipeOf(row).drawings && row.quote?.drawings;
  if (!prices) return [];
  let left = row.quote?.frame ?? 0;
  const all: DrawingSoFar[] = [];
  for (const drawing of row.scene?.drawings ?? []) {
    const price = prices[drawing.kind] ?? Infinity;
    const isOver = ({ handle }: StudioDrawing) => !drawing.from?.includes(handle);
    if (price > left || (drawing.from && all.every((one) => isOver(one) || isGivenUp(one)))) continue;
    left -= price;
    const drawn = row.drawings?.find(({ handle }) => handle === drawing.handle);
    all.push({
      ...drawing, generationId: drawn?.generationId ?? null, refusals: drawn?.refusals ?? 0, breaks: drawn?.breaks ?? 0,
      mostRefusals: isNotFilmedWithout(drawing, row) ? MOST_LEAD_REFUSALS : MOST_DRAWING_REFUSALS,
    });
  }
  return all;
}

/** The picture a drawing is drawn from, before the person's own: the first made of those it names. */
function drawnFrom(drawing: StudioDrawing | undefined, drawings: ReturnType<typeof filmDrawings>) {
  return drawing?.from?.flatMap((handle) => drawings.find((drawn) => drawn.handle === handle) ?? [])[0];
}

/** The main character's sheet, for a person who wants nothing of their scene changed: the run ends when it is refused. */
function isNotFilmedWithout({ isLead }: StudioDrawing, row: Pick<AnimeStudioRunRow, 'edit_if_refused'>): boolean {
  return isLead === true && row.edit_if_refused === false;
}

type DrawingTries = Omit<StudioDrawn, 'handle'> & Pick<DrawingSoFar, 'mostRefusals'>;

function isGivenUp({ generationId, refusals = 0, breaks = 0, mostRefusals }: DrawingTries): boolean {
  return generationId === null && (refusals >= mostRefusals || breaks >= MOST_DRAWING_BREAKS);
}

/** Given up because the image service lost it each time. */
function hasBroken(drawn: DrawingTries | undefined): boolean {
  return drawn?.generationId === null && (drawn.breaks ?? 0) >= MOST_DRAWING_BREAKS;
}

function isDrawingLeft(drawn: DrawingTries): boolean {
  return drawn.generationId === null && !isGivenUp(drawn);
}

/** The drawing under way, or the next to be asked for. */
function nextDrawing(row: Parameters<typeof drawingsOf>[0]) {
  return drawingsOf(row).find(isDrawingLeft);
}

/** The drawing under way settled: made as this generation, or refused or broken once more. The next is a try of its own. */
function drawingSettled(row: AnimeStudioRunRow, became: string | Readonly<{ refusedBy?: 'model' | 'check' }>): Partial<AnimeStudioRunRow> {
  const underWay = nextDrawing(row);
  if (!underWay) return { frame_generation_id: null };
  const { handle, refusals, breaks } = underWay;
  const before = row.drawings?.find((drawn) => drawn.handle === handle)?.lost ?? [];
  const lost = [...before, ...(typeof became !== 'string' && row.frame_generation_id ? [row.frame_generation_id] : [])];
  const now: StudioDrawn = {
    handle,
    ...(typeof became === 'string' ? { generationId: became }
      : became.refusedBy ? { generationId: null, refusals: refusals + 1, breaks, refusedBy: became.refusedBy }
        : { generationId: null, refusals, breaks: breaks + 1 }),
    ...(lost.length ? { lost } : {}),
  };
  return {
    drawings: [...(row.drawings ?? []).filter((drawn) => drawn.handle !== handle), now],
    frame_generation_id: null,
    frame_try: Math.max(1, row.frame_try) + 1,
  };
}

/** The generations a run is waiting for, films from, or is. */
function generationIdsOf(row: Pick<AnimeStudioRunRow, 'frame_generation_id' | 'video_generation_id' | 'drawings'>): Array<string | null> {
  return [row.frame_generation_id, row.video_generation_id, ...(row.drawings ?? []).map(({ generationId }) => generationId)];
}

/** Whether a scene is made from a photo of somebody real, who is then in all that is made of it. */
function filmsPhoto(scene: Pick<AnimeStudioScene, 'photographed' | 'withoutPictures'> | null): boolean {
  return scene?.photographed === true && scene.withoutPictures !== true;
}

export function toMachineState(row: AnimeStudioRunRow, generations: Map<string, GenerationRow>): AnimeStudioRunState {
  const drawings = drawingsOf(row);
  const next = drawings.find(isDrawingLeft);
  // The link of what is under way is cleared with the creation it names.
  const underWay = (step: AnimeStudioStep, id: string | null) => (
    tryOf(generations.get(id ?? ''), id ?? (row.status === (step === 'frame' ? 'drawing' : 'filming') ? row.started_generation_id ?? null : null))
  );
  return {
    status: row.status,
    givenFrame: Boolean(row.given_frame),
    drawsFrame: row.draws_frame,
    frame: underWay('frame', row.frame_generation_id),
    video: underWay('video', row.video_generation_id),
    rewritesUsed: row.rewrites_used,
    resendsUsed: row.resends_used,
    filmRefusals: readFilmTries(row.film_tries).filter(({ refused }) => refused).length,
    pendingRewrite: row.pending_rewrite,
    editIfRefused: row.edit_if_refused !== false,
    ideaRefused: row.idea_refused,
    ...(recipeOf(row).filmsWithoutRefusedFrame ? { filmsWithoutRefusedFrame: true } : {}),
    ...(recipeOf(row).drawings ? {
      drawingsLeft: drawings.filter(isDrawingLeft).length,
      drawingsMade: drawings.filter(({ generationId }) => generationId !== null).length,
      drawingBreaks: next?.breaks ?? 0,
      ...(next && isNotFilmedWithout(next, row) ? { drawingTriesLeft: next.mostRefusals - next.refusals } : {}),
      ...(next?.isNeeded || hasBroken(drawings[drawings.findIndex((one) => one === next) - 1]) ? { drawingEndsRun: true as const } : {}),
    } : {}),
    // Once the pictures are left out, what the film opens on was drawn from words.
    ...(filmsPhoto(row.scene) ? { photographed: true } : {}),
  };
}

/** A UUID made from the run, the step and the try: the same start always carries the same key. */
export function animeStudioStartKey(runId: string, step: AnimeStudioStep, tryNumber: number): string {
  const hex = createHash('sha256').update(`anime-studio:${runId}:${step}:${tryNumber}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * The request a run's start is made under. The start reads three things from it: the idempotency
 * key, which client the catalog is read for, and a lock owner. None is the person's: a run's
 * starts are made by the server on their behalf, as a template run's steps are.
 */
function runStartRequest(surface: GenerationSafetySurface, key: string): Request {
  const headers: Record<string, string> = { 'Idempotency-Key': key };
  if (surface === 'app') headers['x-magicbooklet-client'] = 'mobile';
  return new Request('https://magicbooklet.com/api/anime-studio/runs', { method: 'POST', headers });
}

export type AnimeStudioPassDependencies = {
  now: () => number;
  /** In place of the recipe's own writer, for the tests. */
  write?: StudioRecipe['write'];
  start: typeof startUnifiedGenerationForRoute;
  signMedia: typeof resolveOwnedStoredMediaUrl;
  /** The parts' prices at the catalog's current release, read again before every start. */
  quote: (input: Parameters<typeof quoteAnimeStudioRun>[0]) => Promise<AnimeStudioQuote>;
  /** Starts the call a part of a write is made in, where one can be started. */
  canWakeWriter: () => boolean;
  wakeWriter: (runId: string) => Promise<unknown>;
  /** Tells the person that a run ended before its film was begun. */
  tellStopped: typeof notifyStudioRunStopped;
};

// Read when called, not when this module loads: routes and jobs that only import the processor
// keep working under test mocks of the modules these come from.
const DEFAULT_PASS_DEPENDENCIES: AnimeStudioPassDependencies = {
  now: () => Date.now(),
  start: (...args) => startUnifiedGenerationForRoute(...args),
  signMedia: (...args) => resolveOwnedStoredMediaUrl(...args),
  quote: (input) => quoteAnimeStudioRun(input),
  canWakeWriter: () => canWakeStudioWriter(),
  wakeWriter: (runId) => wakeStudioWriter(runId),
  tellStopped: (...args) => notifyStudioRunStopped(...args),
};

type Outcome = {
  patch: Partial<AnimeStudioRunRow>;
  /** Go on with the next action in this pass. */
  continue: boolean;
  /** When to look again, from now, if the pass stops here. */
  waitMs?: number;
};

type PassContext = {
  client: SupabaseClient;
  lockedBy: string;
  deps: AnimeStudioPassDependencies;
  passEndsAt: number;
};

/** What a generation made and cost, as its step tells it; none of one that is not there or made nothing. */
function madeOf(generation: GenerationRow | undefined): StudioMade | undefined {
  if (generation?.status !== 'succeeded' || !generation.output_url) return undefined;
  const { id, cost, model, created_at: from, completed_at: to } = generation;
  const known = Object.entries({ ...IMAGE_MODELS, ...VIDEO_MODELS }).find(([modelId]) => modelId === model)?.[1];
  return { generationId: id, credits: cost ?? 0, model: known?.displayName ?? null, took: from && to && Date.parse(to) > Date.parse(from) ? studioRunClock(from, to) : null };
}

/** What is under way after this step: what it started, and nothing once that is settled or the run has moved on. */
function startedAfter(patch: Partial<AnimeStudioRunRow>): Pick<AnimeStudioRunRow, 'started_generation_id'> | Record<string, never> {
  const started = patch.frame_generation_id ?? patch.video_generation_id;
  if (started) return { started_generation_id: started };
  return patch.status || 'frame_generation_id' in patch || 'video_generation_id' in patch ? { started_generation_id: null } : {};
}

/** What is told of the picture under way: what it is, and how its try ended where this step says so. */
function drawingTold(row: AnimeStudioRunRow, patch: Partial<AnimeStudioRunRow>, drawings: NonNullable<StudioRecipe['drawings']>): StudioDrawingTold | null {
  const drawing = nextDrawing(row);
  if (!drawing) return null;
  const now = patch.drawings?.find(({ handle }) => handle === drawing.handle);
  return {
    told: drawing.told,
    isAskedAgain: drawing.refusals + drawing.breaks > 0,
    aspectRatio: drawings.kinds[drawing.kind].aspectRatio,
    ...(now?.generationId === null ? { failed: { by: (now.breaks ?? 0) > drawing.breaks ? 'break' : now.refusedBy ?? 'model', isLeftOut: isGivenUp({ ...now, mostRefusals: drawing.mostRefusals }) } } : {}),
  };
}

async function savePatch(context: PassContext, row: AnimeStudioRunRow, patch: Partial<AnimeStudioRunRow>, generations?: Map<string, GenerationRow>): Promise<AnimeStudioRunRow> {
  if (!Object.keys(patch).length) return row;
  const told = patch.updates ?? readStudioUpdates(row.updates);
  const madeBy = (id: string | null) => madeOf(id ? generations?.get(id) : undefined);
  const { drawings } = recipeOf(row);
  const updates = studioSteps(row, patch, {
    ...(patch.scene ? { script: recipeOf(row).tells?.(patch.scene) ?? { story: patch.scene.scene, lines: patch.scene.lines ?? [] } } : {}),
    frame: madeBy(row.frame_generation_id),
    film: madeBy(row.video_generation_id),
    ...(drawings ? { drawing: drawingTold(row, patch, drawings) } : {}),
  }).reduce((list, step) => withStudioUpdate(list, step, context.deps.now()), told);
  const { data, error } = await context.client.from(TABLE)
    // Each step done renews the lease: a pass may run longer than a dead one's is waited for.
    .update({ ...patch, ...startedAfter(patch), ...(updates !== told ? { updates } : {}), locked_at: new Date(context.deps.now()).toISOString(), updated_at: new Date(context.deps.now()).toISOString() })
    .eq('id', row.id)
    .eq('locked_by', context.lockedBy)
    .select('*')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('anime studio run lease lost');
  return data as AnimeStudioRunRow;
}

/** Holds the run for as long as `work` takes: a lease is renewed while its pass lives, and no longer. */
async function holding<T>({ client, deps, lockedBy }: PassContext, runId: string, work: () => Promise<T>): Promise<T> {
  const renewal = setInterval(() => {
    // One that fails is made up for by the next: the lease outlasts four of them.
    void client.from(TABLE)
      .update({ locked_at: new Date(deps.now()).toISOString() })
      .eq('id', runId)
      .eq('locked_by', lockedBy)
      .then(({ error }) => { if (error) logBackendWarning('anime_studio_lease_not_renewed', { runId, error }); }, () => undefined);
  }, LEASE_RENEWED_EVERY_MS);
  try {
    return await work();
  } finally {
    clearInterval(renewal);
  }
}

function failPatch(context: PassContext, reason: StudioRunFailureReason): Partial<AnimeStudioRunRow> {
  return {
    status: 'failed',
    failure_reason: reason,
    resume_status: null,
    pending_rewrite: null,
    finished_at: new Date(context.deps.now()).toISOString(),
  };
}

function needsCreditsPatch(resume: AnimeStudioStatus): Partial<AnimeStudioRunRow> {
  // A wait for a busy provider starts again after the top-up (PR 1135's review).
  return { status: 'needs_credits', resume_status: resume, ...NOT_WAITING };
}

function changesAfterWrite(row: AnimeStudioRunRow, scene: AnimeStudioScene): AnimeStudioChanges {
  const previous = row.changes ?? {};
  const rewrite = row.pending_rewrite;
  const frameDropped = Boolean(previous.frameDropped) || scene.filmWithoutFrame === true;
  return {
    // A photo left out of what is made has its person drawn as somebody else, whatever the cast says.
    realPeopleReplaced: Boolean(previous.realPeopleReplaced) || scene.withoutPictures === true
      || scene.cast.some((member) => member.realPerson),
    madeNonSexual: Boolean(previous.madeNonSexual) || row.idea_refused || rewrite?.refusal === 'prompt_gate',
    frameDropped,
    endFrameDropped: frameDropped && Boolean(row.given_end_frame),
    ...facesAwayIn(scene),
    // Of a film that is still the person's own prompt, and of one a writer has told anew since.
    ...(scene.asTyped?.changes.length ? { reworded: true } : {}),
    ...(previous.retold || (row.scene?.asTyped && !scene.asTyped) ? { retold: true } : {}),
  };
}

/** Whose faces a scene never shows, as the person is told of it: of those it films, where its writer says who they are. */
function facesAwayIn(scene: FilmedScene): Pick<AnimeStudioChanges, 'facesAway'> {
  const cast = filmedCast(scene);
  const away = cast.filter(({ faceAway }) => faceAway).length;
  if (away === 0) return {};
  return { facesAway: away === cast.length ? 'all' : away === 1 ? 'one' : 'some' };
}

/** A scene, with who is in its film where its writer keeps that (`MangaScene.filmed`). */
type FilmedScene = Pick<AnimeStudioScene, 'cast'> & Readonly<{ filmed?: readonly string[] }>;

function filmedCast({ cast, filmed }: FilmedScene): readonly AnimeStudioScene['cast'][number][] {
  const own = cast.filter(({ screenName }) => filmed?.includes(screenName));
  return own.length ? own : cast;
}

/**
 * The run's films with the one that has just settled: finished, or refused once it was made. One the
 * provider lost, or turned down unmade, says nothing of who was in it. Who that was is kept only for a
 * template that looks back on it, and only of characters the film model knows from their own series:
 * other people's films are staged by it, so nobody real and nobody a person made up is ever in it. One
 * with no name of their own is kept as somebody, so that the others are not blamed for them.
 */
function withSettledFilm(context: PassContext, row: AnimeStudioRunRow, generations: Map<string, GenerationRow>): Partial<AnimeStudioRunRow> {
  const film = row.status === 'filming' ? toMachineState(row, generations).video : null;
  if (!film || !row.scene || film.status === 'processing') return {};
  const refused = film.status === 'failed';
  if (refused && (sortGenerationFailure(film.errorMessage) !== 'content_filter' || (film.tookMs ?? 0) < FILM_JUDGED_AFTER_MS)) return {};
  const isKept = recipeOf(row).keepsRefusedFacesAway === true && !filmsPhoto(row.scene);
  const characters = (isKept ? withOwnNames(filmedCast(row.scene), row.scene.sourceWorks) : []).filter(({ realPerson, known }) => known === true && !realPerson)
    .map(({ sourceNames, faceAway }) => ({ names: [...sourceNames], face: faceAway !== true }));
  return { film_tries: [...readFilmTries(row.film_tries), { at: new Date(context.deps.now()).toISOString(), refused, characters }] };
}

/** Every film of the last days, this run's among them; none when they cannot be read, which only costs a try. */
async function recentFilmTries(context: PassContext): Promise<RememberedFilm[]> {
  const since = new Date(context.deps.now() - FILM_TRIES_COUNT_FOR_MS).toISOString();
  const { data, error } = await context.client.from(TABLE)
    .select('film_tries')
    .not('film_tries', 'is', null)
    .gte('updated_at', since)
    .order('updated_at', { ascending: false })
    .limit(MOST_RUNS_REMEMBERED);
  if (error) {
    logBackendWarning('anime_studio_film_tries_not_read', { error });
    return [];
  }
  return ((data ?? []) as Array<Pick<AnimeStudioRunRow, 'film_tries'>>).map((row) => readFilmTries(row.film_tries).filter(({ at }) => at >= since)).filter((film) => film.length > 0);
}

/** Settles the write's charge, and answers what of it stands: nothing of one that was given back. */
async function settleWriterCharge(context: PassContext, row: AnimeStudioRunRow, outcome: 'succeeded' | 'refunded', note: string): Promise<number> {
  const charge = row.writer_charge;
  if (!charge) return 0;
  const ledger: AiUsageLedger = { eventId: charge.eventId, cost: charge.cost, userId: charge.userId, remainingCredits: charge.remainingCredits };
  try {
    if (outcome === 'succeeded') await markAiUsageSucceeded(context.client, ledger, note);
    else await refundAiUsageLedger(context.client, ledger, new Error(note));
    return outcome === 'succeeded' ? charge.cost : 0;
  } catch (error) {
    // Refunded already, where the write took longer than a charge is held for; or left held, and the stale-charge
    // run refunds it after ten minutes (stale-ai-usage-refunds.ts).
    logBackendError('anime_studio_writer_charge_settle_failed', { runId: row.id, outcome, error });
    return 0;
  }
}

/**
 * A write tells the person how far it is while it is waited for. Each message is stored as it comes, one
 * after another, and all of them again with the write's own step. One that cannot be stored costs the write nothing.
 */
async function telling(context: PassContext, row: AnimeStudioRunRow, write: (tell: (words: string) => void) => Promise<Outcome>): Promise<Outcome> {
  let updates: readonly StudioUpdate[] = readStudioUpdates(row.updates);
  const before = updates;
  let storing: Promise<unknown> = Promise.resolve();
  let done = false;
  const outcome = await write((words) => {
    const next = withStudioUpdate(updates, words, context.deps.now());
    if (done || next === updates) return;
    updates = next;
    storing = storing.then(async () => {
      const { error } = await context.client.from(TABLE).update({ updates: next }).eq('id', row.id).eq('locked_by', context.lockedBy);
      if (error) throw error;
    }).catch((error: unknown) => logBackendWarning('anime_studio_update_not_stored', { runId: row.id, error }));
  });
  done = true;
  await storing;
  return updates === before ? outcome : { ...outcome, patch: { ...outcome.patch, updates } };
}

async function doWrite(context: PassContext, row: AnimeStudioRunRow, tell: (words: string) => void): Promise<Outcome> {
  const now = context.deps.now();
  const recipe = recipeOf(row);
  // A write may take several parts: each but the last is stored `unfinished`, and is no scene of the run's yet.
  const begun = row.scene?.unfinished ? row.scene : undefined;
  const budgetMs = begun ? recipe.finishBudgetMs ?? writeBudgetOf(recipe) : writeBudgetOf(recipe);
  if (context.passEndsAt - now < budgetMs) return { patch: {}, continue: false, waitMs: 0 };
  // A rewrite is owed until its last part is written, whatever parts of it are stored by then.
  const firstWrite = !row.scene || (begun !== undefined && !row.pending_rewrite);

  let current = row;
  if (firstWrite && !current.writer_charge) {
    try {
      const ledger = await startAiUsageLedger(context.client, {
        userId: row.user_id,
        cost: getPromptEnhancementCost(),
        feature: 'prompt_enhancement',
        provider: 'kie',
        model: PROMPT_ENHANCER_PROVIDER_MODEL,
        medium: 'video',
        inputPrompt: row.idea,
        idempotencyKey: `anime-studio:${row.id}:writer`,
      });
      current = await savePatch(context, current, {
        writer_charge: { eventId: ledger.eventId, cost: ledger.cost, userId: ledger.userId, remainingCredits: ledger.remainingCredits },
      });
    } catch (error) {
      if (error instanceof AiUsageLedgerError && error.code === 'INSUFFICIENT_CREDITS') {
        return { patch: needsCreditsPatch('writing'), continue: false };
      }
      // A charge started by a pass that died before it was stored (PR 1135's review): it is held
      // until the stale-charge run refunds it, within ten minutes, and its key is then used up.
      // The run waits for that, then ends with nothing charged rather than retrying for ever.
      if (error instanceof AiUsageLedgerError && error.code === 'AI_USAGE_IN_PROGRESS') {
        return { patch: {}, continue: false, waitMs: WRITER_RETRY_MS };
      }
      if (error instanceof AiUsageLedgerError && (error.code === 'AI_USAGE_KEY_ALREADY_USED' || error.code === 'AI_USAGE_REPLAY_UNAVAILABLE')) {
        return { patch: failPatch(context, 'writer'), continue: false };
      }
      throw error;
    }
  }

  const settings = settingsOf(current);
  const rewrite = current.pending_rewrite && current.scene
    ? { ...current.pending_rewrite, previous: current.scene }
    : null;
  // The film is made from the person's pictures whatever the writers were shown, so a scene written
  // without one that could not be read would end somewhere else (PR 1141's review). Only a film
  // made from words alone goes on without them.
  const signPicture = async (picture: GivenPicture | null) => {
    if (!picture) return null;
    const url = await context.deps.signMedia(context.client, picture.storagePath ?? picture.url, current.user_id);
    if (!url && !rewrite?.filmWithoutFrame) throw new AnimeStudioWriterError('The person\'s picture could not be read');
    return url;
  };

  if (firstWrite && !begun && recipe.words.writing !== null) tell(recipe.words.writing ?? 'Writing the scene.');
  let scene: AnimeStudioScene;
  try {
    const filmTries = recipe.keepsRefusedFacesAway ? await recentFilmTries(context) : [];
    const [givenFrameUrl, givenEndFrameUrl, ...pictureUrls] = await Promise.all(
      [current.given_frame, current.given_end_frame, ...(current.given_pictures ?? [])].map(signPicture),
    );
    scene = await holding(context, current.id, () => (context.deps.write ?? recipe.write)({
      idea: current.idea,
      durationSeconds: settings.durationSeconds,
      quality: settings.quality,
      givenFrameUrl,
      givenEndFrameUrl,
      ...(recipe.looks ? { look: current.look ?? recipe.looks[0] } : {}),
      ...(recipe.languages ? { language: current.language ?? null } : {}),
      // All of them or none: with one missing, the rest would stand in each other's places.
      ...(pictureUrls.length ? { pictureUrls: pictureUrls.every((url) => url !== null) ? pictureUrls : [] } : {}),
      ideaRefused: current.idea_refused,
      rewrite,
      ...(begun ? { begun } : {}),
      ...(filmTries.length ? { filmTries } : {}),
      // On a rewrite the film's frame is the run's, not the new casting's (PR 1135's re-check).
      ...(rewrite ? { runHasFrame: Boolean(current.given_frame) || current.draws_frame === true } : {}),
      // Writers that are waited for have all there is of the pass, and not only the least it began with.
      answerBy: (recipe.writesInCallsOfItsOwn ? context.passEndsAt : now + budgetMs) - 5_000,
      tell,
    }));
  } catch (error) {
    if (error instanceof StudioPicturesRefusedError) {
      // The writer read the pictures and will not work from them: asking again changes nothing.
      logBackendWarning('anime_studio_pictures_refused', { runId: current.id, template: recipe.id, reason: error.reason });
      if (firstWrite) await settleWriterCharge(context, current, 'refunded', `${recipe.name} could not use the picture`);
      return { patch: failPatch(context, `input:${error.reason}`), continue: false };
    }
    const tries = current.write_try + 1;
    logBackendWarning('anime_studio_write_failed', {
      runId: current.id, tries, rewrite: Boolean(rewrite),
      error: error instanceof AnimeStudioWriterError ? error.message : error,
    });
    if (tries >= MAX_WRITE_TRIES) {
      if (firstWrite) await settleWriterCharge(context, current, 'refunded', `${recipe.name} could not write the scene`);
      return { patch: { ...failPatch(context, 'writer'), write_try: tries }, continue: false };
    }
    return { patch: { write_try: tries }, continue: false, waitMs: WRITER_RETRY_MS };
  }

  // Nothing was written of a prompt that is filmed as it was typed, and nothing is charged for it.
  const charged = firstWrite && !scene.unfinished
    ? await settleWriterCharge(context, current, scene.asTyped ? 'refunded' : 'succeeded', scene.asTyped ? 'Filmed as it was typed' : scene.brief)
    : 0;
  // A photo of somebody real goes to each model once, and what began with them is not made with
  // anybody else (`rewriteAfterRefusal`). That goes by what the first write saw. A template that
  // looks at the pictures again may see them only now, or take them back: the run ends then too.
  if (rewrite && (filmsPhoto(scene) ? rewrite.refusal !== 'prompt_gate' : filmsPhoto(rewrite.previous))) {
    return { patch: failPatch(context, 'refused'), continue: false };
  }
  // The part done is kept, so a try at the rest that fails does not do it again.
  if (scene.unfinished) return { patch: { scene, write_try: 0 }, continue: true };
  const drawsFrame = scene.drawsFrame && recipe.frame !== null;
  const status = statusAfterWrite({
    givenFrame: Boolean(current.given_frame),
    pendingRewrite: current.pending_rewrite,
    frame: null,
  }, drawsFrame || drawingsOf({ ...current, scene }).some(isDrawingLeft));
  const rewriting = Boolean(current.pending_rewrite);
  return {
    patch: {
      scene,
      status,
      draws_frame: rewriting ? current.draws_frame : (drawsFrame && !current.given_frame),
      write_try: 0,
      pending_rewrite: null,
      rewrites_used: rewriting ? current.rewrites_used + 1 : current.rewrites_used,
      changes: changesAfterWrite(current, scene),
      // With what of it stands, which is what its step tells.
      ...(rewriting || !current.writer_charge ? {} : { writer_charge: { ...current.writer_charge, cost: charged } }),
      // A rewrite films again from scratch; a frame drawn again is a new try too.
      ...(rewriting ? { video_generation_id: null, video_try: current.video_try + 1 } : {}),
      ...(status === 'drawing' && current.frame_generation_id
        ? { frame_generation_id: null, frame_try: current.frame_try + 1 }
        : {}),
    },
    continue: true,
  };
}

/** A picture the film starts from or ends on. */
type FilmFrame = GivenPicture & Readonly<{ slot: 'startFrame' | 'endFrame'; sourceGenerationId: string | null }>;

/**
 * The pictures a film is made from: the person's own, or the frame the run drew; none once a
 * rewrite has dropped them.
 */
function filmFrames(row: AnimeStudioRunRow, generations: Map<string, GenerationRow>): FilmFrame[] {
  if (row.scene?.filmWithoutFrame) return [];
  if (row.given_frame) {
    return [
      { slot: 'startFrame', ...row.given_frame, sourceGenerationId: null },
      ...(row.given_end_frame ? [{ slot: 'endFrame' as const, ...row.given_end_frame, sourceGenerationId: null }] : []),
    ];
  }
  const drawn = row.draws_frame && row.frame_generation_id ? generations.get(row.frame_generation_id) : undefined;
  return drawn?.output_url ? [{ slot: 'startFrame', url: drawn.output_url, storagePath: null, sourceGenerationId: drawn.id }] : [];
}

/** The drawings a film is given; one with no address was deleted since it was drawn. */
function filmDrawings(row: AnimeStudioRunRow, generations: Map<string, GenerationRow>) {
  return drawingsOf(row).flatMap(({ handle, label, generationId }) => (
    generationId ? [{ handle, label, generationId, url: generations.get(generationId)?.output_url ?? null }] : []
  ));
}

/**
 * The person's pictures as a film made from them is given them, each under the name its writer calls it by, and
 * before them what the run drew.
 */
function filmPictures({ handle, label }: NonNullable<StudioRecipe['film']['fromPictures']>, { given_pictures: pictures }: AnimeStudioRunRow, drawings: ReturnType<typeof filmDrawings>) {
  return [
    ...drawings.map((drawn) => ({
      slot: 'imageReferences', kind: 'image', url: drawn.url, sourceGenerationId: drawn.generationId, handle: drawn.handle, label: drawn.label,
    })),
    ...(pictures ?? []).map(({ url, storagePath }, index) => ({
      slot: 'imageReferences', kind: 'image', url, ...(storagePath ? { storagePath } : {}), handle: handle(index + 1), label: label(index + 1),
    })),
  ];
}

/** The price of the picture under way: one drawing's, or the first frame's. */
function framePriceOf(quote: Partial<AnimeStudioQuote> | null, drawing: Pick<StudioDrawing, 'kind'> | undefined): number | undefined {
  return drawing ? quote?.drawings?.[drawing.kind] : quote?.frame;
}

function startBody(
  row: AnimeStudioRunRow,
  step: AnimeStudioStep,
  frames: readonly FilmFrame[],
  drawings: ReturnType<typeof filmDrawings>,
  catalogRevision: string,
) {
  const recipe = recipeOf(row);
  const scene = row.scene!;
  const settings = settingsOf(row);
  const aspectRatio = studioAspectRatio(recipe, scene);
  const picture = (slot: string, { url, storagePath }: GivenPicture) => (
    { slot, kind: 'image', url, ...(storagePath ? { storagePath } : {}) }
  );
  if (step === 'frame') {
    // Drawn only in a template that draws one, or pictures of its own (`doWrite`).
    const drawing = nextDrawing(row);
    const by: StudioDrawingModel = drawing ? recipe.drawings!.kinds[drawing.kind] : recipe.frame!;
    const first = drawnFrom(drawing, drawings);
    return {
      kind: 'image',
      modelId: by.modelId,
      catalogRevision,
      prompt: drawing?.prompt ?? scene.framePrompt,
      settings: frameSettings(by, by.aspectRatio ?? aspectRatio),
      // In the order the writer saw them, which is how its frame prompt speaks of them, after what it is drawn from.
      inputs: [
        ...(first ? [{ slot: 'imageReferences', kind: 'image', url: first.url, sourceGenerationId: first.generationId }] : []),
        ...(scene.withoutPictures || drawing?.alone ? [] : (row.given_pictures ?? []).map((given) => picture('imageReferences', given))),
      ],
      expectedCostCredits: framePriceOf(row.quote, drawing),
    };
  }
  return {
    kind: 'video',
    modelId: recipe.film.modelId,
    catalogRevision,
    prompt: recipe.film.brief?.(scene, drawings.map(({ handle }) => handle)) ?? scene.brief,
    settings: videoSettings(recipe.film, settings, aspectRatio),
    inputs: recipe.film.fromPictures ? filmPictures(recipe.film.fromPictures, row, drawings) : frames.map((frame) => ({
      ...picture(frame.slot, frame),
      ...(frame.sourceGenerationId ? { sourceGenerationId: frame.sourceGenerationId } : {}),
    })),
    expectedCostCredits: row.quote?.video,
  };
}

/** A start error's own code: `failureCode` on a GenerationServiceError, `code` on the rest. */
function errorCodeOf(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const record = error as { failureCode?: unknown; code?: unknown };
  if (typeof record.failureCode === 'string') return record.failureCode;
  return typeof record.code === 'string' ? record.code : null;
}

/** The generation a start holds under its key, from the error or by the key's hash, unless it failed. */
async function heldStartGenerationId(context: PassContext, row: AnimeStudioRunRow, key: string, error: unknown): Promise<string | null> {
  const fromError = getHeldProviderSubmissionGenerationId(error) ?? getInProgressStartGenerationId(error);
  if (fromError) return fromError;
  const { data } = await context.client.from('generations')
    .select('id,status')
    .eq('user_id', row.user_id)
    .eq('client_request_key_hash', hashGenerationStartIdempotencyKey(row.user_id, key))
    .maybeSingle();
  const found = data as { id?: string; status?: string } | null;
  return found?.id && found.status !== 'failed' ? found.id : null;
}

async function doStart(context: PassContext, row: AnimeStudioRunRow, step: AnimeStudioStep, generations: Map<string, GenerationRow>): Promise<Outcome> {
  if (!row.scene) return { patch: { status: 'writing' }, continue: true };
  // Written by a build whose template drew a frame, and reached by one whose template draws none.
  const drawing = step === 'frame' ? nextDrawing(row) : undefined;
  if (step === 'frame' && !drawing && !recipeOf(row).frame) return { patch: { status: 'filming', draws_frame: false }, continue: true };
  const frames = filmFrames(row, generations);
  const drawings = filmDrawings(row, generations);
  // The frame a run drew is a creation of the person's, which they may delete. Filmed from words
  // alone, the clip could show anybody, at the full price. Nor is another picture drawn for a film without it.
  if (drawings.some(({ url }) => !url) || (step === 'video' && row.draws_frame && !row.scene.filmWithoutFrame && frames.length === 0)) {
    return { patch: failPatch(context, STUDIO_FRAME_DELETED), continue: false };
  }
  const tryField = step === 'frame' ? 'frame_try' : 'video_try';
  const idField = step === 'frame' ? 'frame_generation_id' : 'video_generation_id';
  // The try is written before the start is sent: a pass that dies after the provider took it
  // sends the same key again, and the start answers the generation it already made.
  let current = row;
  const tryNumber = Math.max(1, current[tryField]);
  if (current[tryField] !== tryNumber) current = await savePatch(context, current, { [tryField]: tryNumber });

  const busySinceMs = current.busy_since ? Date.parse(current.busy_since) : null;
  // The price is read again at the catalog's current release: a release published while the run
  // wrote, waited or stopped for credits must not end it (PR 1135's review). A part dearer than
  // quoted ends it as a price change; a start is never charged above the part's quoted price.
  const recipe = recipeOf(current);
  let catalogRevision: string;
  try {
    const fresh = await context.deps.quote({
      settings: settingsOf(current),
      hasGivenFrame: Boolean(current.given_frame),
      platform: current.surface === 'app' ? 'mobile' : 'web',
      recipe,
      pictureCount: current.given_pictures?.length ?? 0,
      aspectRatio: studioAspectRatio(recipe, current.scene),
      start: { step, ...(drawing ? { drawing: drawing.kind } : {}) },
    });
    // A run with no stored price for the part is never charged for it: a missing quote fails safe. And nothing is
    // drawn, and paid for, for a film that has grown too dear to be made.
    const isDearer = (now: number | undefined, quoted: number | undefined) => now === undefined || now > (quoted ?? 0);
    if (isDearer(fresh.video, current.quote?.video) || (step === 'frame' && isDearer(framePriceOf(fresh, drawing), framePriceOf(current.quote, drawing)))) {
      return { patch: failPatch(context, 'priceChanged'), continue: false };
    }
    catalogRevision = fresh.catalogRevision;
  } catch (error) {
    logBackendWarning('anime_studio_requote_failed', { runId: current.id, step, error });
    const now = context.deps.now();
    const since = busySinceMs ?? now;
    if (now - since > BUSY_GIVE_UP_MS) return { patch: failPatch(context, 'provider'), continue: false };
    return { patch: { busy_since: new Date(since).toISOString(), unchecked_since: null }, continue: false, waitMs: BUSY_RETRY_MS };
  }

  const key = animeStudioStartKey(current.id, step, tryNumber);
  const body = { ...startBody(current, step, frames, drawings, catalogRevision), idempotencyKey: key };
  try {
    const payload = await withGenerationSafetySurface(current.surface, () => withProviderAdmissionTurn(busySinceMs, () => context.deps.start({
      request: runStartRequest(current.surface, key),
      body,
      userId: current.user_id,
      callerIsGuest: false,
      supabase: context.client,
      adminSupabase: context.client,
    })));
    if (!payload.generationId) throw new Error('The start answered no generation.');
    return { patch: { [idField]: payload.generationId, ...NOT_WAITING }, continue: true };
  } catch (error) {
    const code = errorCodeOf(error);
    // The start's own "still starting" refusal carries its generation but no code (re-check).
    const own = code === 'cost_changed' ? 'price'
      : code === 'IDEMPOTENCY_KEY_REUSED' ? 'reused'
        : code === 'CATALOG_CHANGED' ? 'catalog'
          : code === 'GENERATION_START_IN_PROGRESS' || getInProgressStartGenerationId(error) !== null ? 'pending'
            : null;
    const failure = own ? null : getPublicGenerationStartFailure(error);
    const sort = own ?? sortStartFailure(failure!.code, failure!.message);
    logBackendWarning('anime_studio_start_failed', { runId: current.id, step, tryNumber, sort, code: failure?.code ?? code });
    const now = context.deps.now();
    switch (sort) {
      case 'reused': {
        // The catalog moved between two sends of one try. If the first send made a generation
        // (a pass cut off before it stored it), the run follows that one: a new try beside it
        // would charge twice (PR 1135's re-check). Only a key with nothing live behind it moves on.
        const held = await heldStartGenerationId(context, current, key, error);
        if (held) return { patch: { [idField]: held, ...NOT_WAITING }, continue: false, waitMs: WAIT_MS };
        return { patch: { [tryField]: tryNumber + 1 }, continue: false, waitMs: 0 };
      }
      case 'catalog':
        // A release was published between the price read and the start: read it again.
        return { patch: {}, continue: false, waitMs: 0 };
      case 'pending': {
        // The start holds a generation (queued, or an earlier send of this key still starting, as
        // after a pass cut off mid-start): the run follows that generation rather than failing,
        // so a start Kie took is never charged beside a failed run (PR 1135's review).
        const held = await heldStartGenerationId(context, current, key, error);
        if (held) return { patch: { [idField]: held, ...NOT_WAITING }, continue: false, waitMs: WAIT_MS };
        const since = busySinceMs ?? now;
        if (now - since > BUSY_GIVE_UP_MS) return { patch: failPatch(context, 'provider'), continue: false };
        return { patch: { busy_since: new Date(since).toISOString(), unchecked_since: null }, continue: false, waitMs: BUSY_RETRY_MS };
      }
      case 'unchecked': {
        const since = current.unchecked_since ? Date.parse(current.unchecked_since) : now;
        if (now - since > UNCHECKED_GIVE_UP_MS) return { patch: failPatch(context, 'provider'), continue: false };
        // The wait for a busy provider goes on beside it, so the two together end as well.
        return { patch: { unchecked_since: new Date(since).toISOString() }, continue: false, waitMs: Math.max(BUSY_RETRY_MS, now - since) };
      }
      case 'busy': {
        const since = busySinceMs ?? now;
        if (now - since > BUSY_GIVE_UP_MS) return { patch: failPatch(context, 'provider'), continue: false };
        return { patch: { busy_since: new Date(since).toISOString(), unchecked_since: null }, continue: false, waitMs: BUSY_RETRY_MS };
      }
      case 'credits':
        return { patch: needsCreditsPatch(current.status), continue: false };
      case 'price':
        return { patch: failPatch(context, 'priceChanged'), continue: false };
      case 'prompt_gate':
      case 'content_filter':
      case 'real_person': {
        if (drawing) return await perform(context, current, afterRefusedDrawing(toMachineState(current, generations), sort === 'prompt_gate' ? 'check' : 'model'), generations);
        const rewrite = rewriteAfterRefusal(toMachineState(current, generations), step, sort);
        if (!rewrite) return { patch: failPatch(context, 'refused'), continue: false };
        return { patch: { pending_rewrite: rewrite, status: 'writing', [tryField]: tryNumber + 1, ...NOT_WAITING }, continue: true };
      }
      case 'glitch':
      case 'final':
      default:
        if (drawing) return await perform(context, current, afterFailedDrawing(toMachineState(current, generations), failure?.message), generations);
        return { patch: failPatch(context, 'provider'), continue: false };
    }
  }
}

async function perform(context: PassContext, row: AnimeStudioRunRow, action: AnimeStudioAction, generations: Map<string, GenerationRow>): Promise<Outcome> {
  // Kept with the step it leads to, so a film is counted once however often the pass is cut off.
  const settled = action.type === 'none' ? {} : withSettledFilm(context, row, generations);
  switch (action.type) {
    case 'none':
      return { patch: {}, continue: false };
    case 'write':
      return telling(context, row, (tell) => doWrite(context, row, tell));
    case 'start':
      return doStart(context, row, action.step, generations);
    case 'wait':
      return { patch: {}, continue: false, waitMs: WAIT_MS };
    case 'resend': {
      const tryField = action.step === 'frame' ? 'frame_try' : 'video_try';
      const idField = action.step === 'frame' ? 'frame_generation_id' : 'video_generation_id';
      return {
        patch: { ...settled, [idField]: null, [tryField]: row[tryField] + 1, ...(action.refused ? {} : { resends_used: row.resends_used + 1 }) },
        continue: true,
      };
    }
    case 'keepDrawing':
      return { patch: drawingSettled(row, row.frame_generation_id!), continue: true };
    case 'drawingFailed': {
      const patch = { ...drawingSettled(row, { refusedBy: action.refusedBy }), ...NOT_WAITING };
      const broke = nextDrawing(row);
      const isAskedAgain = !action.refusedBy && broke !== undefined && broke.breaks + 1 < MOST_DRAWING_BREAKS;
      return isAskedAgain ? { patch, continue: false, waitMs: BROKEN_RETRY_MS * 2 ** broke.breaks } : { patch, continue: true };
    }
    case 'deleted':
      return { patch: failPatch(context, action.step === 'frame' ? STUDIO_FRAME_DELETED : STUDIO_FILM_DELETED), continue: false };
    case 'rewrite':
      return { patch: { ...settled, pending_rewrite: action.rewrite, status: 'writing', write_try: 0 }, continue: true };
    case 'advance':
      return { patch: { status: action.to }, continue: true };
    case 'succeed':
      return {
        patch: {
          ...settled, status: 'succeeded', finished_at: new Date(context.deps.now()).toISOString(), pending_rewrite: null,
          ...(recipeOf(row).checksFilm && isStudioFilmCheckOn() ? { film_check: FILM_CHECK_PENDING } : {}),
        },
        continue: false,
      };
    case 'fail':
      return { patch: { ...settled, ...failPatch(context, action.reason) }, continue: false };
    default:
      return { patch: {}, continue: false };
  }
}

/** Takes a run's lease if it is due and free (or its lease is stale), answering the claimed row. */
async function claimRun(
  client: SupabaseClient,
  runId: string,
  lockedBy: string,
  now: number,
  force: boolean,
  statuses: readonly AnimeStudioStatus[] = ACTIVE_STATUSES,
): Promise<AnimeStudioRunRow | null> {
  const nowIso = new Date(now).toISOString();
  const staleBefore = new Date(now - ANIME_STUDIO_LOCK_TTL_MS).toISOString();
  let query = client.from(TABLE)
    .update({ locked_at: nowIso, locked_by: lockedBy, updated_at: nowIso })
    .eq('id', runId)
    // A template this build does not make is left to the build that does.
    .in('template', studioTemplateIds())
    .in('status', [...statuses])
    .or(`locked_at.is.null,locked_at.lt.${staleBefore}`);
  if (!force) query = query.lte('next_attempt_at', nowIso);
  const { data, error } = await query.select('*').maybeSingle();
  if (error) throw error;
  return (data as AnimeStudioRunRow | null) ?? null;
}

/**
 * One pass over one run. `force` takes a run that is not yet due (the start request's own pass,
 * a resume); a lease held by a live pass is never taken. Answers the run as the pass left it, or
 * null when it could not take the run.
 */
export async function driveAnimeStudioRun(input: {
  client: SupabaseClient;
  runId: string;
  lockedBy: string;
  /** Absolute time (ms) the pass must be done by: the function's own limit, less a margin. */
  passEndsAt: number;
  force?: boolean;
  /** Take the run only in these states (the webhook drain: runs waiting on a generation). */
  statuses?: readonly AnimeStudioStatus[];
  /** Stop before a write, leaving it to the cron or the person's next read (the webhook drain). */
  noWrites?: boolean;
  /** This is the call a part of a write was handed on to: it makes one, and hands the next on. */
  writerCall?: boolean;
  /** Hand nothing on: the call that was to write could not be started, so this pass does. */
  writesHere?: boolean;
}, dependencies: Partial<AnimeStudioPassDependencies> = {}): Promise<AnimeStudioRunRow | null> {
  const deps = { ...DEFAULT_PASS_DEPENDENCIES, ...dependencies };
  const context: PassContext = { client: input.client, lockedBy: input.lockedBy, deps, passEndsAt: input.passEndsAt };
  let row = await claimRun(input.client, input.runId, input.lockedBy, deps.now(), input.force === true, input.statuses);
  if (!row) return null;

  let waitMs = WAIT_MS;
  const handsOn = !input.writesHere && writesInCalls(recipeOf(row), deps);
  let handOn = false;
  try {
    let lastAction: AnimeStudioAction | null = null;
    for (let step = 0; step < MAX_ACTIONS_PER_PASS; step += 1) {
      const generations = await readGenerations(input.client, generationIdsOf(row));
      const action = nextAnimeStudioAction(toMachineState(row, generations));
      // A start takes up to about a minute (moderation, the admission turn, the provider's
      // answer): one begun too near the deadline could be cut off part-way. It is handed to
      // the next pass instead (PR 1135's review).
      if (action.type === 'start' && input.passEndsAt - deps.now() < START_BUDGET_MS) {
        waitMs = 0;
        handOn = handsOn;
        break;
      }
      // One part to a call: its first write is this call's own, and any other pass has none. One that comes up once
      // the call has done something else (a start refused as it was sent) is its own only with the time for it.
      if (action.type === 'write' && handsOn && (!input.writerCall || lastAction?.type === 'write'
        || (lastAction && input.passEndsAt - deps.now() < writeBudgetOf(recipeOf(row))))) {
        handOn = true;
        break;
      }
      if (action.type === 'write' && input.noWrites) {
        waitMs = 0;
        break;
      }
      lastAction = action;
      const outcome = await perform(context, row, action, generations);
      row = await savePatch(context, row, outcome.patch, generations);
      if (!outcome.continue || !isAnimeStudioRunActive(row.status)) {
        waitMs = outcome.waitMs ?? WAIT_MS;
        break;
      }
    }
    // A generation that settled while this pass held the run woke it through the trigger, and
    // the release below would push that back by a wait: look once more before letting go.
    if (lastAction?.type === 'wait' && isAnimeStudioRunActive(row.status)) {
      const settled = await readGenerations(input.client, generationIdsOf(row));
      if (nextAnimeStudioAction(toMachineState(row, settled)).type !== 'wait') waitMs = 0;
    }
  } catch (error) {
    logBackendError('anime_studio_pass_failed', { runId: input.runId, error });
    waitMs = WRITER_RETRY_MS;
    handOn = false;
  } finally {
    const nextAttemptAt = new Date(deps.now() + (handOn ? WRITER_CALL_HEAD_START_MS : waitMs)).toISOString();
    const { data } = await input.client.from(TABLE)
      .update({ locked_at: null, locked_by: null, next_attempt_at: nextAttemptAt, updated_at: new Date(deps.now()).toISOString() })
      .eq('id', input.runId)
      .eq('locked_by', input.lockedBy)
      .select('*')
      .maybeSingle();
    if (data) row = data as AnimeStudioRunRow;
  }
  // Its pictures say nothing of their own (`notifyGenerationStatus`). A film that failed has said so itself, and what
  // the person deleted is no news to them.
  if (row.status === 'failed' && row.quote?.drawings && row.drawings?.length && !row.video_generation_id && ![STUDIO_FRAME_DELETED, STUDIO_FILM_DELETED].includes(row.failure_reason ?? '')) {
    const recipe = findStudioRecipe(row.template);
    if (recipe) await deps.tellStopped(input.client, { runId: row.id, userId: row.user_id, name: recipe.name, why: studioFailureWords(recipe, row.failure_reason ?? 'provider', row.edit_if_refused !== false) });
  }
  // Nor does one of its pictures say that the next could not be paid for.
  if (row.status === 'needs_credits' && row.quote?.drawings) {
    const name = findStudioRecipe(row.template)?.name;
    // The step it waits at: what is made so far, and what was lost or refused on the way.
    const drawings = row.drawings ?? [];
    const waitingAt = [row.resume_status, drawings.filter(({ generationId }) => generationId).length, drawings.reduce((sum, { refusals = 0, breaks = 0 }) => sum + refusals + breaks, 0), row.video_try].join('-');
    if (name) await deps.tellStopped(input.client, { runId: row.id, userId: row.user_id, name, why: 'There are not enough credits for its next step. Top up to continue.', waitingAt });
  }
  if (row.status === 'succeeded' && row.film_check?.status === 'pending' && deps.canWakeWriter()) {
    // The person has their film. Left alone, the cron starts the look at it (`startStudioFilmChecks`).
    await deps.wakeWriter(row.id).catch((error: unknown) => logBackendWarning('studio_film_check_not_started', { runId: row.id, error }));
  }
  if (!handOn) return row;
  // Once nobody holds the run: the call this starts takes it.
  try {
    await deps.wakeWriter(row.id);
    return row;
  } catch (error) {
    logBackendError('anime_studio_writer_call_not_started', { runId: row.id, error });
  }
  // Left to the next pass it would only be handed on again.
  return input.noWrites ? row : await driveAnimeStudioRun({ ...input, force: true, writesHere: true }, dependencies) ?? row;
}

/** Whether a write of this template is made in calls of its own here (`StudioRecipe.writesInCallsOfItsOwn`). */
function writesInCalls(recipe: StudioRecipe, deps: Pick<AnimeStudioPassDependencies, 'canWakeWriter'>): boolean {
  return recipe.writesInCallsOfItsOwn === true && deps.canWakeWriter();
}

/** Drives the runs that are due, oldest first: the cron's and the webhook drain's work. */
export async function processAnimeStudioRuns(input: {
  client: SupabaseClient;
  lockedBy: string;
  limit?: number;
  passEndsAt: number;
  /** Only runs in these states: the webhook drain takes runs waiting on a generation. */
  statuses?: readonly AnimeStudioStatus[];
  /** Never write in this pass: a write takes up to two minutes (the webhook drain). */
  noWrites?: boolean;
}, dependencies: Partial<AnimeStudioPassDependencies> = {}): Promise<{ driven: number }> {
  const now = (dependencies.now ?? Date.now)();
  const canWakeWriter = dependencies.canWakeWriter ?? DEFAULT_PASS_DEPENDENCIES.canWakeWriter;
  const limit = input.limit ?? ANIME_STUDIO_BATCH_LIMIT;
  const staleBefore = new Date(now - ANIME_STUDIO_LOCK_TTL_MS).toISOString();
  const { data, error } = await input.client.from(TABLE)
    .select('id, template, status, quote')
    .in('template', studioTemplateIds())
    .in('status', [...(input.statuses ?? ACTIVE_STATUSES)])
    .lte('next_attempt_at', new Date(now).toISOString())
    .or(`locked_at.is.null,locked_at.lt.${staleBefore}`)
    .order('next_attempt_at', { ascending: true })
    // More than are taken: the runs left for a longer pass, below, must not be all it reads.
    .limit(limit * 4);
  if (error) throw error;
  let driven = 0;
  for (const { id, template, status, quote } of (data ?? []) as Array<Pick<AnimeStudioRunRow, 'id' | 'template' | 'status' | 'quote'>>) {
    const leftMs = input.passEndsAt - (dependencies.now ?? Date.now)();
    if (leftMs < WRITE_BUDGET_MS || driven >= limit) break;
    // Taken now, a longer write than this pass has left would be handed back behind every run due
    // since. Left alone it keeps its place, and is the next pass's first. One that is made in calls of its
    // own needs no time of this pass.
    const recipe = recipeOf({ template, quote });
    if (status === 'writing' && leftMs < writeBudgetOf(recipe) && !writesInCalls(recipe, { canWakeWriter })) continue;
    const result = await driveAnimeStudioRun({
      client: input.client,
      lockedBy: input.lockedBy,
      passEndsAt: input.passEndsAt,
      runId: id,
      ...(input.statuses ? { statuses: input.statuses } : {}),
      ...(input.noWrites ? { noWrites: true } : {}),
    }, dependencies);
    if (result) driven += 1;
  }
  return { driven };
}

/**
 * Puts a run stopped for credits back on its way, once the person has topped up. One of a template
 * this build does not make stays where it is: no pass would take it, and it would read as being made.
 */
export async function resumeAnimeStudioRun(client: SupabaseClient, userId: string, runId: string, template: string): Promise<AnimeStudioRunRow | null> {
  const run = await readAnimeStudioRun(client, userId, runId, template);
  if (!run || run.status !== 'needs_credits' || !run.resume_status || !findStudioRecipe(run.template)) return run;
  const { data, error } = await client.from(TABLE)
    .update({
      status: run.resume_status, resume_status: null, next_attempt_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      updates: withStudioUpdate(readStudioUpdates(run.updates), 'Carrying on from where it stopped.', Date.now()),
    })
    .eq('id', run.id)
    .eq('status', 'needs_credits')
    .select('*')
    .maybeSingle();
  if (error) throw error;
  return (data as AnimeStudioRunRow | null) ?? run;
}

export type AnimeStudioRunDto = AnimeStudioRunView;

/** A stage as the template names it on a first try; after a refusal every template says the same. */
function stageLabelOf(recipe: StudioRecipe, row: Pick<AnimeStudioRunRow, 'status' | 'rewrites_used' | 'film_tries'> & Partial<Pick<AnimeStudioRunRow, 'pending_rewrite'>>): string {
  const stages: Readonly<Partial<Record<AnimeStudioStatus, string>>> = recipe.words.stages ?? {};
  const filmedAgain = row.status === 'filming' && readFilmTries(row.film_tries).some(({ refused }) => refused);
  // One being written counts: a rewrite reads no pages again, whatever its template says of a first write.
  const rewrites = row.rewrites_used + (row.pending_rewrite ? 1 : 0);
  return (rewrites === 0 && !filmedAgain ? stages[row.status] : undefined) ?? animeStudioStageLabel(row.status, rewrites, filmedAgain);
}

/** The run as its owner sees it: never the names it was written from, nor the brief. */
export async function toAnimeStudioRunDto(
  client: SupabaseClient,
  row: AnimeStudioRunRow,
  dependencies: { signMedia?: typeof resolveOwnedStoredMediaUrl } = {},
): Promise<AnimeStudioRunDto> {
  const sign = dependencies.signMedia ?? resolveOwnedStoredMediaUrl;
  const recipe = recipeOf(row);
  const updates = readStudioUpdates(row.updates);
  const generations = await readGenerations(client, [...new Set([row.frame_generation_id, row.video_generation_id, ...updates.map(({ media: made }) => made?.generationId ?? null)])]);
  const media = async (id: string | null) => {
    if (!id) return null;
    const generation = generations.get(id);
    const ready = generation?.status === 'succeeded' && generation.output_url;
    return { generationId: id, url: ready ? await sign(client, generation!.output_url!, row.user_id) : null };
  };
  const film = row.video_generation_id ? generations.get(row.video_generation_id) : undefined;
  const preview = film?.status === 'succeeded' && film.model && film.created_at && isPreviewRun(film)
    ? { model: film.model, createdAt: film.created_at }
    : null;
  const video = await media(row.video_generation_id);
  const frame = await media(row.draws_frame ? row.frame_generation_id : null);
  // A step's picture or clip has the run's own address where it is the run's own, so it is loaded once.
  const stepMedia = async (id: string) => [frame, video].find((made) => made?.generationId === id) ?? (await media(id))!;
  const changes: AnimeStudioChanges = {
    realPeopleReplaced: row.changes?.realPeopleReplaced ?? false,
    frameDropped: row.changes?.frameDropped ?? false,
    endFrameDropped: row.changes?.endFrameDropped ?? false,
    madeNonSexual: row.changes?.madeNonSexual ?? row.idea_refused,
    ...(row.changes?.facesAway ? { facesAway: row.changes.facesAway } : {}),
    ...(row.changes?.reworded ? { reworded: true } : {}),
    ...(row.changes?.retold ? { retold: true } : {}),
  };
  // A frame the studio drew for itself is nothing the person would miss: only one they gave is spoken of.
  const frameDropped = recipe.words.frameDropped === undefined && !row.given_frame ? null : recipe.words.frameDropped;
  return {
    id: row.id,
    template: row.template,
    aspectRatio: (findStudioRecipe(row.template) ? null : row.scene?.aspectRatio) ?? studioAspectRatio(recipe, row.scene),
    pictures: await Promise.all((row.given_pictures ?? []).map(async (picture) => (
      { url: await sign(client, picture.storagePath ?? picture.url, row.user_id) }
    ))),
    status: row.status,
    stageLabel: stageLabelOf(recipe, row),
    idea: row.idea,
    settings: settingsOf(row),
    drawsFrame: row.draws_frame,
    givenFrame: Boolean(row.given_frame),
    rewritesUsed: row.rewrites_used,
    // A write still under way has none yet, and both clients say the idea in its place.
    title: row.scene?.title || null,
    cast: (row.scene?.cast ?? []).map((member) => ({ screenName: member.screenName })),
    changeNote: row.status === 'succeeded' ? animeStudioChangeNote(changes, frameDropped) : null,
    failureMessage: row.status === 'failed' ? studioFailureWords(recipe, row.failure_reason ?? 'provider', row.edit_if_refused !== false || filmsPhoto(row.scene)) : null,
    quotedCredits: row.quoted_credits,
    frame,
    video: video && preview ? { ...video, preview } : video,
    updates: await Promise.all(updates.map(async (update) => (
      update.media ? { ...update, media: { ...update.media, ...await stepMedia(update.media.generationId) } } : update
    ))),
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

/** Whether any run is due now: the cron's probe before it takes the job's lock. */
export async function hasDueAnimeStudioRuns(client: SupabaseClient, nowMs: number = Date.now()): Promise<boolean> {
  const staleBefore = new Date(nowMs - ANIME_STUDIO_LOCK_TTL_MS).toISOString();
  const { data, error } = await client.from(TABLE)
    .select('id')
    .in('template', studioTemplateIds())
    .in('status', [...ACTIVE_STATUSES])
    .lte('next_attempt_at', new Date(nowMs).toISOString())
    .or(`locked_at.is.null,locked_at.lt.${staleBefore}`)
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}
