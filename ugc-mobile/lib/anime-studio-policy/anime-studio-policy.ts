/**
 * Anime Studio: one idea in, a finished anime clip out (owner, 2026-12-21). The person types a
 * line ("one punch man vs luffy, rooftop at sunset") and may add a start frame, and an end frame
 * beside it (owner, 2026-12-22); the server writes the scene, draws a first frame when one is
 * needed, films it on Kling 4.5 Preview and, when the provider refuses a try, rewrites the scene
 * and films it again. There is no chat (owner, 2026-12-21: "we dont need the chat right now the
 * agent should be doing those automatically").
 * Plan: docs/plans/anime-studio-plan-2026-12-21.md.
 *
 * What the server and both clients share: the run's choices and their defaults, its stages and
 * their words, and the note that says what the agent changed. Shared with the web by relative
 * import: keep it free of React Native, Expo and Node imports. The folder keeps its own
 * self-contained tsconfig.json.
 *
 * Other templates are made by the same engine (`src/lib/studio-recipe.ts`), so what is said of a
 * run here holds for theirs too. Their own names and words are in a policy module each.
 */

/** Anime Studio among the templates its engine makes: what a run that names none is of. */
export const ANIME_STUDIO_TEMPLATE_ID = 'anime-studio';
export const ANIME_STUDIO_NAME = 'Anime Studio';
export const ANIME_STUDIO_TAGLINE = 'Type a matchup or a moment. We write it, draw it and film it.';
export const ANIME_STUDIO_IDEA_PLACEHOLDER = 'one punch man vs luffy, rooftop at sunset';
/** Room for a matchup, a place and a beat or two; the writer does the rest. */
export const ANIME_STUDIO_IDEA_MAX_CHARS = 400;

/** The film's model and the frame's (owner's decisions, 2026-12-21). */
export const ANIME_STUDIO_VIDEO_MODEL_ID = 'kling-4.5-preview';
export const ANIME_STUDIO_FRAME_MODEL_ID = 'gpt-image-2';
/** 2K: a frame Kling starts a 1080p film from without upscaling it. */
export const ANIME_STUDIO_FRAME_RESOLUTION = '2K';
export const ANIME_STUDIO_ASPECT_RATIO = '16:9';

/**
 * The lengths offered, up to the model's longest (owner, 2026-12-22: "we can go up to 45 right");
 * 10 s is the default (owner, 2026-12-21, "Accept all"). The runs table holds the same list.
 */
export const ANIME_STUDIO_DURATIONS = [5, 10, 15, 30, 45] as const;
export type AnimeStudioDuration = (typeof ANIME_STUDIO_DURATIONS)[number];
export const ANIME_STUDIO_DEFAULT_DURATION: AnimeStudioDuration = 10;

/** Quality chips; 480p is the default, so a first try stays cheap (owner, 2026-12-21). */
export const ANIME_STUDIO_QUALITIES = ['480p', '1080p'] as const;
export type AnimeStudioQuality = (typeof ANIME_STUDIO_QUALITIES)[number];
export const ANIME_STUDIO_DEFAULT_QUALITY: AnimeStudioQuality = '480p';

/**
 * Rewrites after a refused try, for the whole run. The first removes names, titles, logos and
 * signature move names; the second also softens each character's most iconic costume detail
 * and, when the run drew its own frame, draws it again. Then the run stops.
 */
export const ANIME_STUDIO_MAX_REWRITES = 2;

export type AnimeStudioSettings = Readonly<{
  durationSeconds: AnimeStudioDuration;
  quality: AnimeStudioQuality;
}>;

export const ANIME_STUDIO_DEFAULT_SETTINGS: AnimeStudioSettings = {
  durationSeconds: ANIME_STUDIO_DEFAULT_DURATION,
  quality: ANIME_STUDIO_DEFAULT_QUALITY,
};

/** Reads a client's settings, keeping only known values and falling back to the defaults. */
export function readAnimeStudioSettings(value: unknown): AnimeStudioSettings {
  const record = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const duration = ANIME_STUDIO_DURATIONS.find((option) => option === record.durationSeconds);
  const quality = ANIME_STUDIO_QUALITIES.find((option) => option === record.quality);
  return {
    durationSeconds: duration ?? ANIME_STUDIO_DEFAULT_DURATION,
    quality: quality ?? ANIME_STUDIO_DEFAULT_QUALITY,
  };
}

/** The idea as the server takes it: trimmed, inner whitespace folded, at most the cap. */
export function normalizeAnimeStudioIdea(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, ANIME_STUDIO_IDEA_MAX_CHARS);
}

export type AnimeStudioStatus =
  | 'writing'
  | 'drawing'
  | 'filming'
  | 'succeeded'
  | 'failed'
  | 'needs_credits';

export const ANIME_STUDIO_ACTIVE_STATUSES: readonly AnimeStudioStatus[] = ['writing', 'drawing', 'filming'];

export function isAnimeStudioRunActive(status: AnimeStudioStatus): boolean {
  return ANIME_STUDIO_ACTIVE_STATUSES.includes(status);
}

/** The progress line's words. A film made again says so, after a rewrite or as it was; the first one does not. */
export function animeStudioStageLabel(status: AnimeStudioStatus, rewritesUsed: number, filmedAgain = false): string {
  switch (status) {
    case 'writing':
      return rewritesUsed > 0 ? 'Adjusting the scene' : 'Writing the scene';
    case 'drawing':
      return rewritesUsed > 0 ? 'Drawing the first frame again' : 'Drawing the first frame';
    case 'filming':
      if (rewritesUsed > 0) return 'Adjusting the scene and filming again';
      return filmedAgain ? 'Filming it again' : 'Filming';
    case 'succeeded':
      return 'Ready';
    case 'needs_credits':
      return 'Top up to continue';
    case 'failed':
    default:
      return 'This one could not be made';
  }
}

/** The stages a run walks through, for a client's step list; a run without a frame skips one. */
export function animeStudioStages(drawsFrame: boolean): readonly AnimeStudioStatus[] {
  return drawsFrame ? ['writing', 'drawing', 'filming'] : ['writing', 'filming'];
}

export type AnimeStudioChanges = Readonly<{
  /** A real person in the idea was filmed as an original character. */
  realPeopleReplaced: boolean;
  /** The idea was refused by the prompt check, and a version without its sexual content was made. */
  madeNonSexual: boolean;
  /** A refused film was made again without its start frame. */
  frameDropped?: boolean;
  /** It was made without the person's end frame as well: the two go together. */
  endFrameDropped?: boolean;
  /** Characters whose face the film never shows, because the film model turns it down. */
  facesAway?: 'one' | 'some' | 'all';
}>;

/** How a film without them is told of, as it follows "We ". */
const FACES_AWAY_WORDS = {
  one: 'filmed one character without showing their face, which the film model keeps turning down',
  some: 'filmed some of the characters without showing their faces, which the film model keeps turning down',
  all: 'filmed the characters without showing their faces, which the film model keeps turning down',
} as const;

/**
 * The result's one-line note on what the agent changed of what the person gave, or null when it
 * changed nothing. A character is never one of those things: a refused try films the same one again
 * (owner, 2026-12-23: "the people pay for it for the exact person not anyone else"), at most with the
 * camera kept off a face the model refuses, which is said here. `frameDropped` is a template's own way to say its film was made without the frame;
 * null for a frame the person never gave, whose going changes nothing they would know.
 */
export function animeStudioChangeNote(changes: AnimeStudioChanges, frameDropped?: string | null): string | null {
  const parts: string[] = [];
  if (changes.madeNonSexual) parts.push('made a version of your idea without sexual content');
  if (changes.realPeopleReplaced) parts.push('turned real people into original characters');
  if (changes.frameDropped && frameDropped !== null) {
    parts.push(frameDropped ?? `filmed it without the ${changes.endFrameDropped ? 'start and end frames' : 'start frame'}, which the model would not film from`);
  }
  if (changes.facesAway) parts.push(FACES_AWAY_WORDS[changes.facesAway]);
  if (parts.length === 0) return null;
  const sentence = parts.join('; ');
  return `We ${sentence}.`;
}

/** What the person reads when a run ends without a clip, by why it ended. */
export const ANIME_STUDIO_FAILURE_WORDS = {
  refused: 'The model refused every version of this scene we wrote. Try a different idea. You were charged only for what was made.',
  writer: 'We could not write this scene just now. Try again in a minute. You were charged only for what was made.',
  provider: 'The video service could not make this one. Try again in a few minutes. You were charged only for what was made.',
  priceChanged: 'The price changed while this was being made. Start it again to see the new price. You were charged only for what was made.',
} as const;
export type AnimeStudioFailureReason = keyof typeof ANIME_STUDIO_FAILURE_WORDS;

/** How often a client asks after a run that is still going. */
export const ANIME_STUDIO_POLL_MS = 4000;

/** A run as its owner's clients see it (GET /api/anime-studio/runs/:id): never the brief. */
export type AnimeStudioRunView = Readonly<{
  id: string;
  /** The template it is of. */
  template: string;
  /** The shape its clip is made in: the template's own, or the one the writer picked. */
  aspectRatio: string;
  /** The pictures the person gave to make it from, in their order. */
  pictures: ReadonlyArray<{ url: string | null }>;
  status: AnimeStudioStatus;
  stageLabel: string;
  idea: string;
  settings: AnimeStudioSettings;
  drawsFrame: boolean | null;
  givenFrame: boolean;
  rewritesUsed: number;
  title: string | null;
  cast: ReadonlyArray<{ screenName: string }>;
  changeNote: string | null;
  failureMessage: string | null;
  quotedCredits: number;
  frame: { generationId: string; url: string | null } | null;
  video: { generationId: string; url: string | null } | null;
  createdAt: string;
  finishedAt: string | null;
}>;

const STATUSES: readonly AnimeStudioStatus[] = ['writing', 'drawing', 'filming', 'succeeded', 'failed', 'needs_credits'];

function readStep(value: unknown): { generationId: string; url: string | null } | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (typeof record.generationId !== 'string') return null;
  return { generationId: record.generationId, url: typeof record.url === 'string' ? record.url : null };
}

/** Reads one run from an answer, or null for anything that is not one. */
export function readAnimeStudioRunView(value: unknown): AnimeStudioRunView | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const status = record.status as AnimeStudioStatus;
  if (typeof record.id !== 'string' || !STATUSES.includes(status)) return null;
  const rewritesUsed = typeof record.rewritesUsed === 'number' ? record.rewritesUsed : 0;
  return {
    id: record.id,
    template: typeof record.template === 'string' ? record.template : ANIME_STUDIO_TEMPLATE_ID,
    aspectRatio: typeof record.aspectRatio === 'string' ? record.aspectRatio : ANIME_STUDIO_ASPECT_RATIO,
    pictures: Array.isArray(record.pictures)
      ? record.pictures.flatMap((picture) => (picture && typeof picture === 'object'
        ? [{ url: typeof (picture as { url?: unknown }).url === 'string' ? (picture as { url: string }).url : null }]
        : []))
      : [],
    status,
    stageLabel: typeof record.stageLabel === 'string' ? record.stageLabel : animeStudioStageLabel(status, rewritesUsed),
    idea: typeof record.idea === 'string' ? record.idea : '',
    settings: readAnimeStudioSettings(record.settings),
    drawsFrame: typeof record.drawsFrame === 'boolean' ? record.drawsFrame : null,
    givenFrame: record.givenFrame === true,
    rewritesUsed,
    title: typeof record.title === 'string' ? record.title : null,
    cast: Array.isArray(record.cast)
      ? record.cast.flatMap((member) => (member && typeof (member as { screenName?: unknown }).screenName === 'string'
        ? [{ screenName: (member as { screenName: string }).screenName }]
        : []))
      : [],
    changeNote: typeof record.changeNote === 'string' ? record.changeNote : null,
    failureMessage: typeof record.failureMessage === 'string' ? record.failureMessage : null,
    quotedCredits: typeof record.quotedCredits === 'number' ? record.quotedCredits : 0,
    frame: readStep(record.frame),
    video: readStep(record.video),
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : '',
    finishedAt: typeof record.finishedAt === 'string' ? record.finishedAt : null,
  };
}

/**
 * A scene's shape in numbers, and whether it stands taller than it is wide. Both clients draw a wide
 * scene across its card, and a tall one so that all of it is on screen at once.
 */
export function studioSceneShape(aspectRatio: string): Readonly<{ width: number; height: number; tall: boolean }> {
  const [width, height] = (/^[1-9]\d?:[1-9]\d?$/.test(aspectRatio) ? aspectRatio : ANIME_STUDIO_ASPECT_RATIO).split(':').map(Number);
  return { width, height, tall: height > width };
}

/** Why a scene could not be made, its first sentence as the title and what to do about it under that. */
export function studioFailureText(message: string | null): { title: string; body?: string } {
  const words = message ?? 'This one could not be made.';
  const end = words.indexOf('. ');
  return end < 0 ? { title: words } : { title: words.slice(0, end), body: words.slice(end + 2) };
}

/**
 * A studio route as a template's client asks for it: the template is named in the address of every
 * request, reads and writes alike. Anime Studio's name none, as those of installed apps never have.
 */
export function studioPath(path: string, template: string): string {
  return template === ANIME_STUDIO_TEMPLATE_ID ? path : `${path}?template=${encodeURIComponent(template)}`;
}

/** A picture a person gave, a frame or one to draw from, as both clients send it once it is uploaded. */
export type AnimeStudioFrame = Readonly<{ url: string; storagePath: string | null }>;

function frameBody(frame: AnimeStudioFrame): Record<string, unknown> {
  return { url: frame.url, ...(frame.storagePath ? { storagePath: frame.storagePath } : {}) };
}

/** What a person gives a template to make a scene from, beside its length and quality. */
export type StudioGiven = Readonly<{
  idea: string;
  startFrame?: AnimeStudioFrame | null;
  /** Goes only beside a start frame: the model refuses one alone, and so does the server. */
  endFrame?: AnimeStudioFrame | null;
  /** To write and draw from, in order, in the templates that take them; Anime Studio takes none. */
  pictures?: readonly AnimeStudioFrame[];
}>;

/** The body of POST /api/anime-studio/runs; the key also travels as the Idempotency-Key header. */
export function animeStudioStartBody(input: StudioGiven & Readonly<{
  idempotencyKey: string;
  settings: AnimeStudioSettings;
  expectedCostCredits: number | null;
}>): Record<string, unknown> {
  return {
    idempotencyKey: input.idempotencyKey,
    idea: normalizeAnimeStudioIdea(input.idea),
    settings: { durationSeconds: input.settings.durationSeconds, quality: input.settings.quality },
    ...(input.startFrame ? { startFrame: frameBody(input.startFrame) } : {}),
    ...(input.startFrame && input.endFrame ? { endFrame: frameBody(input.endFrame) } : {}),
    ...(input.pictures?.length ? { pictures: input.pictures.map(frameBody) } : {}),
    ...(input.expectedCostCredits !== null ? { expectedCostCredits: input.expectedCostCredits } : {}),
  };
}

/** The code of every answer while the kill switch is on (`ANIME_STUDIO_DISABLED_CODE` on the server). */
export const ANIME_STUDIO_PAUSED_CODE = 'ANIME_STUDIO_DISABLED';

/** Every refusal of a start by the service that looks at its key (`createAnimeStudioRun` on the server). */
const START_REFUSED_CODES: ReadonlySet<string> = new Set([
  'IDEMPOTENCY_KEY_REQUIRED',
  'IDEA_REQUIRED',
  'START_FRAME_REQUIRED',
  'PICTURE_REQUIRED',
  'TOO_MANY_PICTURES',
  'PICTURE_UNREADABLE',
  'UNKNOWN_TEMPLATE',
  'cost_changed',
  'INSUFFICIENT_CREDITS',
]);

/**
 * What a failed start says of the scene its key asked for, which decides whether the key is kept.
 * - `refused`: the server looked at the key and turned the scene down. Nothing was started under it.
 * - `unread`: paused, or any other 4xx (signed out, not let in, asked too often, a server behind the
 *   app, the platform's own), answered before the key was looked at. This press started nothing,
 *   but one before it, whose answer was lost, may have.
 * - `unknown`: no answer (status 0), one that cannot be read, or a fault. The scene may have started.
 * Only `refused` lets the key go: a new one after either of the others could film, and charge, the
 * same scene twice (review of PR 1140).
 */
export function animeStudioStartFailure(status: number, code: string | null): 'refused' | 'unread' | 'unknown' {
  if (code !== null && START_REFUSED_CODES.has(code)) return 'refused';
  return code === ANIME_STUDIO_PAUSED_CODE || (status >= 400 && status < 500) ? 'unread' : 'unknown';
}

/**
 * A run read again, with the addresses already on screen kept: the server signs the frame and
 * the clip afresh on every read, and a picture keyed on its address would load again every poll
 * (the app's review of PR 1136). A step keeps its address while its generation is the same one, and
 * the person's own pictures keep theirs, since a run's never change.
 */
export function keepAnimeStudioRunMedia(previous: AnimeStudioRunView | null, next: AnimeStudioRunView): AnimeStudioRunView {
  if (!previous || previous.id !== next.id) return next;
  const keep = (
    before: AnimeStudioRunView['frame'],
    after: AnimeStudioRunView['frame'],
  ): AnimeStudioRunView['frame'] => (
    before?.url && after && after.generationId === before.generationId ? { ...after, url: before.url } : after
  );
  const frame = keep(previous.frame, next.frame);
  const video = keep(previous.video, next.video);
  if (!next.pictures.length) return frame === next.frame && video === next.video ? next : { ...next, frame, video };
  return { ...next, frame, video, pictures: next.pictures.map((picture, index) => ({ url: previous.pictures[index]?.url ?? picture.url })) };
}

/** The run a screen picks up as it opens: one still being made or waiting on credits, never a finished one. */
export function animeStudioRunToResume(runs: readonly AnimeStudioRunView[]): AnimeStudioRunView | null {
  return runs.find((run) => isAnimeStudioRunActive(run.status) || run.status === 'needs_credits') ?? null;
}
