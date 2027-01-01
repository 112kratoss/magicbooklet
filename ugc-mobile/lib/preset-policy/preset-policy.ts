/**
 * One-tap templates (presets): what both clients and the server share
 * (docs/plans/one-tap-templates-plan-2026-11-30.md, agreed 2026-12-01).
 *
 * A template is one generation chosen in advance except the person's files.
 * The server keeps its model, settings and prompt; a client is told only what
 * it draws: the name, the demo, the boxes to fill and the price. This module
 * reads those answers, builds the two requests a page sends (the quote and the
 * start), holds a box's rules, and says every word both pages say about them.
 *
 * Imported by the server (`src/lib/generation-preset-*.ts`), the web's
 * `/templates` pages and the app's template screens, by relative import, so it
 * stays free of React Native, Expo and Node imports.
 */

import { isAiMakerName } from '../model-catalog/protocol';
import { remixInputSlotAction } from '../remix-input-slots/remix-input-slots';

export type PresetBoxKind = 'image' | 'video' | 'audio';
export type PresetOutputKind = 'image' | 'video';

/** A box the person fills: their photo, their clip. */
export interface PresetBox {
  /** The box's name in requests: `photo`, `clip`. */
  key: string;
  kind: PresetBoxKind;
  /** "Your photo". */
  label: string;
  /** One line under the box: what works best. */
  tip: string | null;
  required: boolean;
  /** A clip's shortest and longest length the run takes, in seconds; null where there is no bound. */
  minSeconds: number | null;
  maxSeconds: number | null;
}

export interface PresetMedia {
  kind: 'image' | 'video';
  url: string;
  /** A still for a clip, drawn before it plays. */
  posterUrl: string | null;
}

/** The sample run the page shows: the files that went in, and what came out. */
export interface PresetDemo {
  before: PresetMedia[];
  after: PresetMedia | null;
}

/**
 * The price before the person's files are measured. `credits` is exact when
 * `followsLength` is false; otherwise it is the price of a run with a clip of
 * `sampleSeconds`, and the page asks the quote once the clip is picked.
 */
export interface PresetPrice {
  credits: number;
  followsLength: boolean;
  sampleSeconds: number | null;
}

export interface PresetSummary {
  slug: string;
  /** The version the page drew; a start for another is refused with `PRESET_CHANGED`. */
  version: number;
  name: string;
  tagline: string | null;
  description: string | null;
  outputKind: PresetOutputKind;
  /** The result's shape ("9:16"), for the frame it is drawn in; null when the model picks it. */
  aspectRatio: string | null;
  demo: PresetDemo;
  boxes: PresetBox[];
  /** Null when the price could not be worked out: the page draws no price and no Generate. */
  price: PresetPrice | null;
  /** A staged version shown to one of its testers, not to everyone. */
  staged: boolean;
  /**
   * To the apps: who makes the model it runs on, when the app must ask a person about that company
   * by name first (`lib/ai-data-consent.ts`). The page still never says which model it is.
   */
  aiMaker?: string;
}

/** `GET /api/presets?platform=web|mobile`. */
export interface PresetListResponse {
  presets: PresetSummary[];
  /** The studio's own templates that are switched on, by id. A server that could not say leaves it out. */
  studioTemplates?: string[];
}

/** `GET /api/presets/:slug`, with `?version=` for a tester. */
export interface PresetResponse {
  preset: PresetSummary;
}

/** `POST /api/presets/:slug/quote`. */
export interface PresetQuoteResponse {
  version: number;
  costCredits: number;
}

/**
 * `POST /api/presets/:slug/runs`: the creators' start answer, the template it ran, and the status
 * route the page follows the run on (`${statusPath}?id=${predictionId}`).
 */
export interface PresetStartResponse {
  predictionId: string;
  generationId: string | null;
  status: 'processing' | 'waiting';
  queued: boolean;
  cost: number;
  remainingCredits: number;
  statusPath: string;
  preset: { slug: string; version: number };
}

/** What a page knows of a box it filled: the clip's length once measured, the file once uploaded. */
export interface PresetFilledBox {
  box: string;
  durationSeconds?: number | null;
  url?: string | null;
  storagePath?: string | null;
}

/** The refusals a preset route answers beside the creators' start codes. */
export const PRESET_NOT_FOUND_CODE = 'PRESET_NOT_FOUND';
export const PRESET_CHANGED_CODE = 'PRESET_CHANGED';
export const INVALID_PRESET_INPUTS_CODE = 'INVALID_PRESET_INPUTS';

export const PRESET_REFUSAL_WORDS: Record<string, string> = {
  [PRESET_NOT_FOUND_CODE]: 'This template is not available.',
  [PRESET_CHANGED_CODE]: 'This template was just updated. Check it again, then generate.',
  [INVALID_PRESET_INPUTS_CODE]: 'Check the boxes marked below, then generate again.',
};

/**
 * The creators' start's refusals a new price answers, with nothing held: the price rose since the
 * page drew it (`cost_changed`), the clip measured longer than the page read it
 * (`REFERENCE_DURATION_CHANGED`, which carries the new figure as `costCredits`), or a catalog
 * release landed between the two reads (`CATALOG_CHANGED`). The page asks the quote again for the
 * same files, shows the new price, and starts only on the next press, at that price.
 */
export const PRESET_PRICE_REFUSAL_CODES: ReadonlySet<string> = new Set(['cost_changed', 'REFERENCE_DURATION_CHANGED', 'CATALOG_CHANGED']);

/** What the page says once a price refusal is answered: the new price, or that one is coming. */
export function presetPriceChangedWords(credits: number | null): string {
  return credits === null
    ? 'The price of this run changed. Getting the new price…'
    : `The price is now ${presetCreditWords(credits)}. Generate again to go on.`;
}

/** Beside a photo box: the person in it must be the one making it, or have agreed. */
export const PRESET_CONSENT_LINE = 'Use a photo of yourself, or of someone who agreed.';

/** Under a clip template's Generate: the result keeps only the model's own sound (owner, 2026-12-01). */
export const PRESET_SOUND_LINE = 'Add your music when you share.';

/** The catalog's heading on both clients. */
export const PRESET_CATALOG_TITLE = 'Templates';

/** The box keys a request names: what the server's preset manifests allow. */
const BOX_KEY_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// A canvas template opens at /templates/<its id> as well as its slug, so a preset's slug never has
// an id's shape: an address that does is a canvas template's, and no client asks for a preset there.
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BOX_KINDS: ReadonlySet<string> = new Set<PresetBoxKind>(['image', 'video', 'audio']);

export function isPresetSlug(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 3 && value.length <= 64 && SLUG_PATTERN.test(value)
    && !ID_PATTERN.test(value);
}

export function isPresetBoxKey(value: unknown): value is string {
  return typeof value === 'string' && BOX_KEY_PATTERN.test(value);
}

/** "168 credits", "1 credit": the creators' words for a price. */
export function presetCreditWords(credits: number): string {
  return `${credits} ${credits === 1 ? 'credit' : 'credits'}`;
}

/**
 * The price line before the person's files are measured: the exact price, or
 * what a sample clip costs ("About 230 credits for a 10-second clip").
 */
export function presetPriceLine(price: PresetPrice | null): string | null {
  if (!price) return null;
  if (!price.followsLength || !price.sampleSeconds) return presetCreditWords(price.credits);
  return `About ${presetCreditWords(price.credits)} for a ${price.sampleSeconds}-second clip`;
}

/** The price a page shows: the quote of the person's own files once there is one, else the line above. */
export function presetShownPrice(price: PresetPrice | null, quotedCredits: number | null): string | null {
  if (typeof quotedCredits === 'number') return presetCreditWords(quotedCredits);
  return presetPriceLine(price);
}

/**
 * The price Generate may start at: the quote of the person's files, or the
 * preset's own price when it does not follow a clip's length. Null while a
 * length-priced template waits for its quote.
 */
export function presetStartPrice(price: PresetPrice | null, quotedCredits: number | null): number | null {
  if (typeof quotedCredits === 'number') return quotedCredits;
  if (price && !price.followsLength) return price.credits;
  return null;
}

/** "Generate · 168 credits", or "Generate" while the price is unknown. */
export function presetGenerateLabel(credits: number | null): string {
  return typeof credits === 'number' ? `Generate · ${presetCreditWords(credits)}` : 'Generate';
}

/** An empty box's call to action, in the remix boxes' words ("Add your image", "Add your video"). */
export function presetBoxAction(box: Pick<PresetBox, 'kind'>): string {
  const role = box.kind === 'video' ? 'reference_video' : box.kind === 'audio' ? 'reference_audio' : 'reference_image';
  return remixInputSlotAction({ kind: box.kind, role });
}

/** What is wrong with a clip of this length for this box, or null when it fits. */
export function presetClipProblem(
  box: Pick<PresetBox, 'kind' | 'minSeconds' | 'maxSeconds'>,
  durationSeconds: number | null | undefined,
): string | null {
  if (box.kind === 'image') return null;
  if (typeof durationSeconds !== 'number' || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return null;
  const noun = box.kind === 'audio' ? 'track' : 'clip';
  if (typeof box.maxSeconds === 'number' && durationSeconds > box.maxSeconds + 0.05) {
    return `Use a ${noun} of ${box.maxSeconds} seconds or less.`;
  }
  if (typeof box.minSeconds === 'number' && durationSeconds < box.minSeconds - 0.05) {
    return `Use a ${noun} of at least ${box.minSeconds} seconds.`;
  }
  return null;
}

/** Whether every box the run needs is filled. */
export function presetBoxesReady(
  boxes: readonly Pick<PresetBox, 'key' | 'required'>[],
  filled: ReadonlySet<string>,
): boolean {
  return boxes.every((box) => !box.required || filled.has(box.key));
}

/** The body of `POST /api/presets/:slug/quote`: the version and each filled box's measured length. */
export function presetQuoteBody(version: number, filled: readonly PresetFilledBox[]) {
  return {
    version,
    inputs: filled.map((input) => ({
      box: input.box,
      ...(typeof input.durationSeconds === 'number' ? { durationSeconds: input.durationSeconds } : {}),
    })),
  };
}

/**
 * The body of `POST /api/presets/:slug/runs`: the version, each box's uploaded
 * file, and the price the page showed, which the start never charges above.
 * The start sends an `Idempotency-Key` header with it, made once per press.
 */
export function presetStartBody(version: number, filled: readonly PresetFilledBox[], expectedCostCredits: number | null) {
  return {
    version,
    inputs: filled.map((input) => ({
      box: input.box,
      url: input.url ?? null,
      ...(input.storagePath ? { storagePath: input.storagePath } : {}),
      ...(typeof input.durationSeconds === 'number' ? { durationSeconds: input.durationSeconds } : {}),
    })),
    ...(typeof expectedCostCredits === 'number' ? { expectedCostCredits } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readText(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;
}

function readSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function readMedia(value: unknown): PresetMedia | null {
  if (!isRecord(value)) return null;
  const kind = value.kind === 'video' ? 'video' : value.kind === 'image' ? 'image' : null;
  const url = readText(value.url, 2048);
  if (!kind || !url) return null;
  return { kind, url, posterUrl: readText(value.posterUrl, 2048) };
}

function readBox(value: unknown): PresetBox | null {
  if (!isRecord(value) || !isPresetBoxKey(value.key) || !BOX_KINDS.has(value.kind as string)) return null;
  const label = readText(value.label, 80);
  if (!label) return null;
  return {
    key: value.key,
    kind: value.kind as PresetBoxKind,
    label,
    tip: readText(value.tip, 200),
    required: value.required !== false,
    minSeconds: readSeconds(value.minSeconds),
    maxSeconds: readSeconds(value.maxSeconds),
  };
}

function readPrice(value: unknown): PresetPrice | null {
  if (!isRecord(value)) return null;
  const credits = value.credits;
  if (typeof credits !== 'number' || !Number.isSafeInteger(credits) || credits < 0) return null;
  const followsLength = value.followsLength === true;
  return { credits, followsLength, sampleSeconds: followsLength ? readSeconds(value.sampleSeconds) : null };
}

/** A preset as a client reads it: anything malformed is left out, and a preset without boxes is none. */
export function readPresetSummary(value: unknown): PresetSummary | null {
  if (!isRecord(value) || !isPresetSlug(value.slug)) return null;
  const version = value.version;
  const name = readText(value.name, 80);
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1 || !name) return null;
  const outputKind = value.outputKind === 'image' ? 'image' : value.outputKind === 'video' ? 'video' : null;
  if (!outputKind) return null;
  const boxes = (Array.isArray(value.boxes) ? value.boxes : []).map(readBox).filter((box): box is PresetBox => box !== null);
  if (boxes.length === 0) return null;
  const demo = isRecord(value.demo) ? value.demo : {};
  return {
    slug: value.slug,
    version,
    name,
    tagline: readText(value.tagline, 160),
    description: readText(value.description, 2000),
    outputKind,
    aspectRatio: readText(value.aspectRatio, 16),
    demo: {
      before: (Array.isArray(demo.before) ? demo.before : []).map(readMedia).filter((media): media is PresetMedia => media !== null),
      after: readMedia(demo.after),
    },
    boxes,
    price: readPrice(value.price),
    staged: value.staged === true,
    ...(isAiMakerName(value.aiMaker) ? { aiMaker: value.aiMaker } : {}),
  };
}

/** `GET /api/presets` as a client reads it. */
export function readPresetList(value: unknown): PresetSummary[] {
  if (!isRecord(value) || !Array.isArray(value.presets)) return [];
  return value.presets.map(readPresetSummary).filter((preset): preset is PresetSummary => preset !== null);
}

/** The studio's templates `GET /api/presets` says are on, or null from an answer that does not say. */
export function readShownStudioTemplates(value: unknown): string[] | null {
  if (!isRecord(value) || !Array.isArray(value.studioTemplates)) return null;
  return value.studioTemplates.filter((template): template is string => typeof template === 'string');
}

const STATUS_PATHS: ReadonlySet<string> = new Set(['/api/generate-image', '/api/generate-video', '/api/generate']);

/** A start's answer as a client reads it, or null for anything else: never a status route it does not know. */
export function readPresetStartResponse(value: unknown): PresetStartResponse | null {
  if (!isRecord(value) || value.success !== true) return null;
  const { predictionId, generationId, status, cost, remainingCredits, statusPath, preset } = value;
  if (typeof predictionId !== 'string' || !predictionId) return null;
  if (status !== 'processing' && status !== 'waiting') return null;
  if (typeof cost !== 'number' || typeof remainingCredits !== 'number') return null;
  if (typeof statusPath !== 'string' || !STATUS_PATHS.has(statusPath)) return null;
  if (!isRecord(preset) || !isPresetSlug(preset.slug) || typeof preset.version !== 'number') return null;
  return {
    predictionId,
    generationId: typeof generationId === 'string' ? generationId : null,
    status,
    queued: value.queued === true,
    cost,
    remainingCredits,
    statusPath,
    preset: { slug: preset.slug, version: preset.version },
  };
}

/** `POST /api/presets/:slug/quote` as a client reads it, or null for anything else. */
export function readPresetQuote(value: unknown): PresetQuoteResponse | null {
  if (!isRecord(value)) return null;
  const { version, costCredits } = value;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) return null;
  if (typeof costCredits !== 'number' || !Number.isSafeInteger(costCredits) || costCredits < 0) return null;
  return { version, costCredits };
}

/** Answers that say the start under this key is, or may be, under way. */
const PRESET_START_UNDER_WAY_CODES: ReadonlySet<string> = new Set([
  'submission_pending',
  'GENERATION_START_IN_PROGRESS',
  'GENERATION_ADAPTER_UNAVAILABLE',
]);

/**
 * Refusals made before anything is held, so a new press is a new run: the creators' own
 * (`isAmbiguousWebStartFailure` on the web, `generation-attempts.ts` in the app) and a template's.
 */
const PRESET_START_REFUSED_CODES: ReadonlySet<string> = new Set([
  'insufficient_credits',
  'invalid_input_media',
  'service_misconfigured',
  'provider_busy',
  'provider_unavailable',
  'provider_rejected',
  'prompt_blocked',
  'INVALID_GENERATION_REQUEST',
  'INVALID_MODEL_SETTINGS',
  'MODEL_UNAVAILABLE',
  'RATE_LIMITED',
  'GENERATION_SERVICE_UNAVAILABLE',
  'UNAUTHORIZED',
  PRESET_NOT_FOUND_CODE,
]);

/** Said while a start's outcome is unknown: the page keeps its key and body, and asks again with them. */
export const PRESET_UNCONFIRMED_WORDS = 'We could not confirm that your run started. Check again: the same run is never charged twice.';

/** Said when the start never left the device: nothing began. */
export const PRESET_UNSENT_WORDS = 'Could not reach Magic Booklet. Nothing was charged. Try again.';

/**
 * A Check again the server could not answer for: refused before it looked the key up (the
 * template or its boxes as they are now, the key's request, the clip's link), so nothing says
 * whether the run started. The words name no cause, since the refusal is often not about the
 * run (#988's third recheck); Studio, or a new run, settles it.
 */
export const PRESET_CHECK_UNANSWERED_WORDS = 'Check again cannot tell whether this run started. Open Studio to see, or start a new run.';

/** What a template's main button does (`presetMainAction`). */
export type PresetMainAction = 'sign-in' | 'check-again' | 'top-up' | 'generate';

/**
 * What a template's main button does: sign in; ask again while a start may have begun or a run
 * goes on unseen; and, once the run's price is known, sell credits in Generate's place when the
 * balance this client knows is short of it (owner, 2026-11-02: "wherever a creator's balance is
 * short of the run, the main button is Top Up Credits"), so nobody picks or uploads a file to
 * learn they are short. A flat price is known before any file; a clip's, once it is quoted. The
 * server's balance still decides a start: a stale balance only offers the sheet, and a 402 opens
 * it too.
 */
export function presetMainAction({
  signedIn,
  held,
  busy,
  startPrice,
  balance,
}: {
  signedIn: boolean;
  held: boolean;
  busy: boolean;
  startPrice: number | null;
  balance: number | null;
}): PresetMainAction {
  if (!signedIn) return 'sign-in';
  if (held) return 'check-again';
  if (!busy && startPrice !== null && balance !== null && balance < startPrice) return 'top-up';
  return 'generate';
}

/** Beside the choice to give up a start whose outcome is unknown, as the creators offer it. */
export const PRESET_NEW_RUN_WORDS = 'Your last run may already be under way: check Studio first. A new run is charged again.';

/**
 * Refusals the server can make to a start before it looks its key up: who is asking, the rate
 * limit, the template and its boxes as they are now, and a key bound to another request. To a
 * first start each is final; to a Check again none proves that the first attempt started nothing
 * (the server answers a run it started under the key first, `replayPresetStart`, but a first
 * attempt still in flight has no run yet), so the page keeps its start.
 */
const PRESET_BEFORE_KEY_CODES: ReadonlySet<string> = new Set([
  'UNAUTHORIZED',
  'RATE_LIMITED',
  PRESET_NOT_FOUND_CODE,
  PRESET_CHANGED_CODE,
  INVALID_PRESET_INPUTS_CODE,
  'INVALID_GENERATION_REQUEST',
]);

export type PresetStartOutcome =
  /**
   * No answer says whether the run began: keep the key and the exact body, and ask again with
   * them. On a Check again, `message` is the server's refusal of that check, which said nothing
   * of the first attempt.
   */
  | { kind: 'unconfirmed'; message?: string }
  /** The request never left: nothing began, nothing was charged. */
  | { kind: 'unsent' }
  /** The balance is short of the run: nothing was held. */
  | { kind: 'short' }
  /**
   * The price moved, with nothing held (`PRESET_PRICE_REFUSAL_CODES`): the page re-prices the same
   * files, with the answer's figure and measured lengths where it gives them. The answer ends the
   * start: its key is bound to the old price, so the next press is a new start with a new key.
   */
  | { kind: 'price'; credits: number | null; lengths: Array<{ box: string; durationSeconds: number }> }
  /** The template changed under the page: it is read again. */
  | { kind: 'reload'; message: string }
  /** The server refused boxes, each with its problem. */
  | { kind: 'boxes'; message: string; problems: Record<string, string> }
  /** Any other refusal made before anything was held. */
  | { kind: 'refused'; message: string };

/**
 * What a start's answer means for the page, by the creators' rule: a refusal is final only when
 * its code says the server refused before it held anything; no answer, an answer saying the start
 * is under way, and a 5xx or 409 without such a code may have started the run, so the page keeps
 * its key and body and asks again with them rather than make a new one (a new key would start,
 * and charge, a second run). `status` 0 is no answer; `sent: false` says the request never left.
 * A 2xx the page cannot read is no answer either: asking again under the same key returns the run.
 *
 * `replay` is a Check again, the kept start sent once more: a request that never left, a refusal
 * made before the key is looked up (`PRESET_BEFORE_KEY_CODES`), and a key bound to another
 * request (`IDEMPOTENCY_KEY_*`, which proves the first attempt reached the server) say nothing of
 * the first attempt, and keep it (#988's recheck).
 */
export function presetStartOutcome(
  status: number,
  body: unknown,
  { sent = true, replay = false }: { sent?: boolean; replay?: boolean } = {},
): PresetStartOutcome {
  if (status === 0) return sent || replay ? { kind: 'unconfirmed' } : { kind: 'unsent' };
  if (status >= 200 && status < 300) return { kind: 'unconfirmed' };
  const record = isRecord(body) ? body : {};
  const code = typeof record.code === 'string' ? record.code : '';
  const error = typeof record.error === 'string' && record.error.trim() ? record.error : null;
  if (replay && (PRESET_BEFORE_KEY_CODES.has(code) || code.startsWith('IDEMPOTENCY_KEY_') || status === 401 || status === 429)) {
    // Words for the check itself, never a first start's ("check the boxes marked below"), which
    // ask for steps a page holding its start does not offer (#992's second recheck).
    if (status === 401 || code === 'UNAUTHORIZED') return { kind: 'unconfirmed', message: 'Sign in again, then check again.' };
    if (status === 429 || code === 'RATE_LIMITED') return { kind: 'unconfirmed', message: 'Too many checks at once. Wait a minute, then check again.' };
    return { kind: 'unconfirmed', message: PRESET_CHECK_UNANSWERED_WORDS };
  }
  if (status === 402 || code === 'insufficient_credits') return { kind: 'short' };
  if (PRESET_PRICE_REFUSAL_CODES.has(code)) {
    const credits = typeof record.costCredits === 'number' && Number.isSafeInteger(record.costCredits) && record.costCredits >= 0
      ? record.costCredits
      : null;
    const lengths = (Array.isArray(record.inputs) ? record.inputs : []).flatMap((input: unknown) => (
      isRecord(input) && isPresetBoxKey(input.box) && typeof input.durationSeconds === 'number' && input.durationSeconds > 0
        ? [{ box: input.box, durationSeconds: input.durationSeconds }]
        : []
    ));
    return { kind: 'price', credits, lengths };
  }
  if (code === PRESET_CHANGED_CODE) return { kind: 'reload', message: PRESET_REFUSAL_WORDS[code] };
  if (code === INVALID_PRESET_INPUTS_CODE) {
    const problems: Record<string, string> = {};
    for (const [field, problem] of Object.entries(isRecord(record.fieldErrors) ? record.fieldErrors : {})) {
      const box = field.replace(/^inputs\./, '');
      if (field.startsWith('inputs.') && isPresetBoxKey(box) && typeof problem === 'string') problems[box] = problem;
    }
    return { kind: 'boxes', message: PRESET_REFUSAL_WORDS[code], problems };
  }
  if (PRESET_START_UNDER_WAY_CODES.has(code)) return { kind: 'unconfirmed' };
  if (PRESET_START_REFUSED_CODES.has(code) || code.startsWith('IDEMPOTENCY_KEY_')) {
    return { kind: 'refused', message: PRESET_REFUSAL_WORDS[code] ?? error ?? 'The run could not start.' };
  }
  if (status >= 500 || status === 409) return { kind: 'unconfirmed' };
  return { kind: 'refused', message: error ?? 'The run could not start.' };
}
