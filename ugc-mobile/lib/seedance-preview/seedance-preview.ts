/**
 * A video preview and its finish, as the server and both clients read them (owner, 2026-12-16 for
 * Seedance 2.5 and 2026-12-26 for Kling 4.5 Preview: Kie's draft mode, offered under the name
 * "Preview" because the app already calls an unpublished post and a creator's kept settings a
 * draft).
 *
 * A preview is a run at the resolution 'preview': Kie is sent 480p with `draft: true` and bills it
 * as a 480p run. Within Kie's window its task id can be finished on the model's own draft endpoint
 * at one of `finishResolutions`: a render that keeps the preview's prompt, inputs, length and
 * ratio, billed at the finish's resolution like a direct run with the same inputs
 * (docs/model-api-references/seedance-2-5-draft-2026-12-16.md and kling-4-5-preview.md, "Draft
 * mode"). The finish is a creation of its own, its recipe the preview's at the finish's resolution.
 *
 * Most names here say Seedance because it came first, and they match what stored recipes, the
 * contract and installed apps read (`seedancePreviewGenerationId`, `seedance_preview`). They cover
 * every model in `PREVIEW_MODELS`.
 *
 * Shared with the web by relative import: keep it free of React Native, Expo and Node
 * imports. The folder keeps its own self-contained tsconfig.json.
 */

/** The resolution a preview runs and is stored under. */
export const SEEDANCE_PREVIEW_RESOLUTION = 'preview';
/** Every resolution a preview of some model can be finished at; `previewFinishResolutions` has one model's. */
export const SEEDANCE_FINISH_RESOLUTIONS = ['1080p', '4k'] as const;
export type SeedanceFinishResolution = (typeof SEEDANCE_FINISH_RESOLUTIONS)[number];

interface PreviewModelRules {
  /** What the model's draft endpoint renders, cheapest first. */
  finishResolutions: readonly SeedanceFinishResolution[];
  /** How many days Kie keeps a draft's task id. */
  windowDays: number;
  /** What a finish keeps, as Kie states it for the model: said under "Make final". */
  keeps: string;
}

/** The models Kie has a draft mode for, and what it allows each one's finish. */
const PREVIEW_MODELS = {
  // bytedance/seedance-2-5-draft. ByteDance now keeps a draft 14 days, but Kie's spec says 7.
  'seedance-2-5': {
    finishResolutions: ['1080p', '4k'],
    windowDays: 7,
    keeps: 'the shot, the motion and the sound',
  },
  // kling-4.5-preview/draft-to-video: 1080p only, 14 days from the draft's success. Kie says the
  // final is "based on the draft" and keeps these, and promises no more.
  'kling-4.5-preview': {
    finishResolutions: ['1080p'],
    windowDays: 14,
    keeps: 'the prompt, the pictures, the length and the shape',
  },
} as const satisfies Record<string, PreviewModelRules>;

export type PreviewModelId = keyof typeof PREVIEW_MODELS;

export function isPreviewModel(model: string | null | undefined): model is PreviewModelId {
  return typeof model === 'string' && Object.hasOwn(PREVIEW_MODELS, model);
}

function previewRules(model: string | null | undefined): PreviewModelRules | null {
  return isPreviewModel(model) ? PREVIEW_MODELS[model] : null;
}

/** What a preview of this model can be finished at; empty for a model with no preview. */
export function previewFinishResolutions(model: string | null | undefined): readonly SeedanceFinishResolution[] {
  return previewRules(model)?.finishResolutions ?? [];
}

/**
 * The recipe setting a preview keeps its clips' measured seconds under, in order (empty for a
 * preview sent no clip): what its finish is priced on, since a finish bills its resolution's
 * with-clip rate over the clips' seconds and the output, as a direct run would.
 */
export const SEEDANCE_PREVIEW_CLIP_SECONDS_KEY = 'seedancePreviewClipSeconds';

/** The recipe setting a finish names the preview it rendered again under. */
export const SEEDANCE_FINISHED_PREVIEW_KEY = 'seedancePreviewGenerationId';

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * A finish asked for at the very end could wait in the admission queue past the window and be
 * refused by Kie after its hold, so the offer closes this much earlier.
 */
export const SEEDANCE_PREVIEW_FINISH_MARGIN_MS = 30 * 60 * 1000;

export const SEEDANCE_PREVIEW_WORDS = {
  /** The resolution option's label in both creators. */
  optionLabel: 'Preview',
  finishHeading: 'Make final',
  finishing: 'Making final…',
  closed: 'This preview can no longer be finished. Run it again to make a new one.',
  notReady: 'A preview can be finished once it is ready.',
  /** Said once a finish has started; it shows up in Creations like any run. */
  started: 'Your final video is on its way. It will appear in your creations.',
  /** A start whose answer never came: it may have started, so the person looks first. */
  unconfirmed: 'We could not confirm the finish started. Check your creations before trying again.',
  /** The server's refusal of a second finish at a resolution while the first is running. */
  finishUnderWay: 'This finish is already on its way. It will appear in your creations.',
  loadFailed: 'Could not load this preview’s finish.',
  startFailed: 'Could not finish this preview.',
} as const;

/** "1080p or 4K": the finishes a model's preview has, as its words name them. */
function finishResolutionWords(rules: PreviewModelRules): string {
  return rules.finishResolutions.map(seedanceFinishResolutionLabel).join(' or ');
}

/** What the web creator says under the Preview option while it is chosen. */
export function previewOptionHint(model: string | null | undefined): string | undefined {
  const rules = previewRules(model);
  return rules
    ? `A quick 480p take you can finish in ${finishResolutionWords(rules)} within ${rules.windowDays} days.`
    : undefined;
}

/** The app's action row under "Make final"; without the model's name, only what is true of every finish. */
export function previewActionHint(model: string | null | undefined): string {
  const rules = previewRules(model);
  return `Render this preview again in ${rules ? finishResolutionWords(rules) : 'full quality'}.`;
}

/** What both clients say above the finishes on offer. */
export function previewFinishBody(model: string | null | undefined): string {
  const rules = previewRules(model);
  return `Render this preview again in full quality.${rules ? ` It keeps ${rules.keeps}.` : ''}`;
}

export interface SeedancePreviewRun {
  model?: string | null;
  /** The run's stored resolution, from its settings. */
  resolution?: string | null;
}

/** Whether a run is a preview of any model that has one. */
export function isPreviewRun(run: SeedancePreviewRun | null | undefined): boolean {
  return isPreviewModel(run?.model) && run?.resolution === SEEDANCE_PREVIEW_RESOLUTION;
}

export function isSeedanceFinishResolution(value: unknown): value is SeedanceFinishResolution {
  return typeof value === 'string'
    && (SEEDANCE_FINISH_RESOLUTIONS as readonly string[]).includes(value);
}

function timeOf(value: string | number | Date | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const time = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

/**
 * When a preview stops being offered a finish: its start plus Kie's window for its model, less the
 * margin. The start is the creation's own (its row's `created_at`), which is never later than Kie's
 * task, so the offer closes before Kie's id runs out, never after.
 */
export function seedancePreviewFinishClosesAt(
  model: string | null | undefined,
  startedAt: string | number | Date | null | undefined,
): number | null {
  const rules = previewRules(model);
  const start = timeOf(startedAt);
  return rules === null || start === null
    ? null
    : start + rules.windowDays * DAY_MS - SEEDANCE_PREVIEW_FINISH_MARGIN_MS;
}

export type SeedancePreviewFinishState = 'not-a-preview' | 'not-ready' | 'open' | 'closed';

/** Whether a creation offers a finish now. Only a preview that succeeded can be finished. */
export function seedancePreviewFinishState(
  run: SeedancePreviewRun & { status?: string | null; createdAt?: string | number | Date | null },
  now: number = Date.now(),
): SeedancePreviewFinishState {
  if (!isPreviewRun(run)) return 'not-a-preview';
  if (run.status !== 'succeeded') return 'not-ready';
  const closesAt = seedancePreviewFinishClosesAt(run.model, run.createdAt);
  if (closesAt === null || now >= closesAt) return 'closed';
  return 'open';
}

export interface SeedancePreviewFinishOption {
  resolution: SeedanceFinishResolution;
  label: string;
  costCredits: number;
}

/** The answer of `GET /api/generations/:id/finish`. */
export interface SeedancePreviewFinishOffer {
  generationId: string;
  state: 'open' | 'closed' | 'not-ready';
  /** When the offer closes, as an ISO time; null when the preview has no start time. */
  closesAt: string | null;
  /** The catalog the prices were read from; null unless the offer is open. */
  catalogRevision: string | null;
  /** The finishes on offer with their prices, 1080p first; empty unless the offer is open. */
  options: SeedancePreviewFinishOption[];
}

/** Reads the offer's answer, or null for one this build cannot read. */
export function parseSeedancePreviewFinishOffer(body: unknown): SeedancePreviewFinishOffer | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const value = body as Record<string, unknown>;
  const state = value.state;
  if (typeof value.generationId !== 'string' || (state !== 'open' && state !== 'closed' && state !== 'not-ready')) {
    return null;
  }
  const options = Array.isArray(value.options)
    ? value.options.flatMap((candidate): SeedancePreviewFinishOption[] => {
      if (!candidate || typeof candidate !== 'object') return [];
      const option = candidate as Record<string, unknown>;
      const costCredits = option.costCredits;
      if (
        !isSeedanceFinishResolution(option.resolution)
        || typeof costCredits !== 'number'
        || !Number.isInteger(costCredits)
        || costCredits < 0
      ) {
        return [];
      }
      return [{
        resolution: option.resolution,
        label: typeof option.label === 'string' && option.label.trim()
          ? option.label
          : seedanceFinishResolutionLabel(option.resolution),
        costCredits,
      }];
    })
    : [];
  return {
    generationId: value.generationId,
    state,
    closesAt: typeof value.closesAt === 'string' ? value.closesAt : null,
    catalogRevision: typeof value.catalogRevision === 'string' ? value.catalogRevision : null,
    options: state === 'open' ? options : [],
  };
}

/** A finish option as both clients' buttons name it: "4K · 1,475 credits". */
export function seedanceFinishOptionLabel(option: Pick<SeedancePreviewFinishOption, 'label' | 'costCredits'>): string {
  const credits = option.costCredits.toLocaleString('en-US');
  return `${option.label} · ${credits} credit${option.costCredits === 1 ? '' : 's'}`;
}

/** "1080p" or "4K", as each finish option is named. */
export function seedanceFinishResolutionLabel(resolution: SeedanceFinishResolution): string {
  return resolution === '4k' ? '4K' : '1080p';
}

/** How long a finish stays on offer: "Finish within 6 days", "…within 5 hours", "…within 20 minutes". */
export function seedancePreviewClosesInLabel(closesAt: number, now: number = Date.now()): string | null {
  const left = closesAt - now;
  if (!Number.isFinite(left) || left <= 0) return null;
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const [count, unit] = left >= day
    ? [Math.floor(left / day), 'day']
    : left >= hour
      ? [Math.floor(left / hour), 'hour']
      : [Math.max(1, Math.floor(left / minute)), 'minute'];
  return `Finish within ${count} ${unit}${count === 1 ? '' : 's'}`;
}
