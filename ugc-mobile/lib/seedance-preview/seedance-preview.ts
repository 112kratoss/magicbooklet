/**
 * Seedance 2.5's Preview and its finish, as the server and both clients read them (owner,
 * 2026-12-16: Kie's draft mode, offered under the name "Preview" because the app already calls
 * an unpublished post and a creator's kept settings a draft).
 *
 * A preview is a Seedance 2.5 run at the resolution 'preview': Kie is sent 480p with
 * `draft: true` and bills it as a 480p run. Within Kie's window its task id can be finished
 * on `bytedance/seedance-2-5-draft` at 1080p or 4k: a fresh render that keeps the preview's
 * prompt, inputs, length, ratio and sound, billed at the finish's resolution like a direct
 * run with the same inputs (docs/model-api-references/seedance-2-5-draft-2026-12-16.md).
 * The finish is a creation of its own, its recipe the preview's at the finish's resolution.
 *
 * Shared with the web by relative import: keep it free of React Native, Expo and Node
 * imports. The folder keeps its own self-contained tsconfig.json.
 */

export const SEEDANCE_PREVIEW_MODEL_ID = 'seedance-2-5';
/** The resolution a preview runs and is stored under. */
export const SEEDANCE_PREVIEW_RESOLUTION = 'preview';
/** What `bytedance/seedance-2-5-draft` takes, and so what a preview can be finished at. */
export const SEEDANCE_FINISH_RESOLUTIONS = ['1080p', '4k'] as const;
export type SeedanceFinishResolution = (typeof SEEDANCE_FINISH_RESOLUTIONS)[number];

/**
 * The recipe setting a preview keeps its clips' measured seconds under, in order (empty for a
 * preview sent no clip): what its finish is priced on, since a finish bills its resolution's
 * with-clip rate over the clips' seconds and the output, as a direct run would.
 */
export const SEEDANCE_PREVIEW_CLIP_SECONDS_KEY = 'seedancePreviewClipSeconds';

/** The recipe setting a finish names the preview it rendered again under. */
export const SEEDANCE_FINISHED_PREVIEW_KEY = 'seedancePreviewGenerationId';

/** Kie keeps a draft's task id 7 days. ByteDance now keeps one 14, but Kie's spec says 7. */
export const SEEDANCE_PREVIEW_FINISH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * A finish asked for at the very end could wait in the admission queue past the window and be
 * refused by Kie after its hold, so the offer closes this much earlier.
 */
export const SEEDANCE_PREVIEW_FINISH_MARGIN_MS = 30 * 60 * 1000;

export const SEEDANCE_PREVIEW_WORDS = {
  /** The resolution option's label in both creators. */
  optionLabel: 'Preview',
  /** What the web creator says under the option while it is chosen. */
  optionHint: 'A quick 480p take you can finish in 1080p or 4K within 7 days.',
  finishHeading: 'Make final',
  finishBody: 'Render this preview again in full quality. It keeps the shot, the motion and the sound.',
  finishing: 'Making final…',
  closed: 'This preview can no longer be finished. Run it again to make a new one.',
  notReady: 'A preview can be finished once it is ready.',
  /** The app's action row under "Make final". */
  actionHint: 'Render this preview again in 1080p or 4K.',
  /** Said once a finish has started; it shows up in Creations like any run. */
  started: 'Your final video is on its way. It will appear in your creations.',
  /** A start whose answer never came: it may have started, so the person looks first. */
  unconfirmed: 'We could not confirm the finish started. Check your creations before trying again.',
  /** The server's refusal of a second finish at a resolution while the first is running. */
  finishUnderWay: 'This finish is already on its way. It will appear in your creations.',
  loadFailed: 'Could not load this preview’s finish.',
  startFailed: 'Could not finish this preview.',
} as const;

export interface SeedancePreviewRun {
  model?: string | null;
  /** The run's stored resolution, from its settings. */
  resolution?: string | null;
}

export function isSeedancePreviewRun(run: SeedancePreviewRun | null | undefined): boolean {
  return Boolean(
    run
    && run.model === SEEDANCE_PREVIEW_MODEL_ID
    && run.resolution === SEEDANCE_PREVIEW_RESOLUTION,
  );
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
 * When a preview stops being offered a finish: its start plus Kie's window, less the margin.
 * The start is the creation's own (its row's `created_at`), which is never later than Kie's
 * task, so the offer closes before Kie's id runs out, never after.
 */
export function seedancePreviewFinishClosesAt(
  startedAt: string | number | Date | null | undefined,
): number | null {
  const start = timeOf(startedAt);
  return start === null
    ? null
    : start + SEEDANCE_PREVIEW_FINISH_WINDOW_MS - SEEDANCE_PREVIEW_FINISH_MARGIN_MS;
}

export type SeedancePreviewFinishState = 'not-a-preview' | 'not-ready' | 'open' | 'closed';

/** Whether a creation offers a finish now. Only a preview that succeeded can be finished. */
export function seedancePreviewFinishState(
  run: SeedancePreviewRun & { status?: string | null; createdAt?: string | number | Date | null },
  now: number = Date.now(),
): SeedancePreviewFinishState {
  if (!isSeedancePreviewRun(run)) return 'not-a-preview';
  if (run.status !== 'succeeded') return 'not-ready';
  const closesAt = seedancePreviewFinishClosesAt(run.createdAt);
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
