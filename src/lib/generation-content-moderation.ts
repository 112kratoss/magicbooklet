/**
 * The second check on a generation, after the word gate (`generation-prompt-safety`):
 * OpenAI's moderation model reads the prompts and the input pictures of the exact
 * request about to go to the provider, and refuses one it rates as sexual.
 *
 * Why both. Google Play's reviewer got nudity out of prompts that named none
 * ("Make it more seductive", 2026-11-30), and every review round of the word gate
 * found new wordings it missed. A word list is free, instant and never down; a
 * model reads meaning and pictures. The word gate runs first, so the requests it
 * already refuses never reach OpenAI.
 *
 * Where. On the provider body the start has built
 * (`submitOrQueueKieTask`), before admission and before Kie is called, so a refusal
 * refunds the hold and costs nothing at the provider. The owner chose to refuse
 * before generation rather than refund after it ("if we began to refund after
 * generation its a loss for our side").
 *
 * What. OpenAI's `sexual` category, on text and pictures, and `sexual/minors` on
 * text, at OpenAI's own threshold (`categories`, not the scores). Measured on
 * 2026-11-30: it flagged "a girl in a tiny bikini bending over" (0.93), "make them
 * kiss passionately in bed" (0.92) and "she slowly unbuttons her shirt" (0.68),
 * which the word gate lets through, and none of 25 look-alikes ("Model in black
 * lingerie, studio lighting, editorial" scored 0.565, under the threshold).
 * Violence and the other categories are not refused here: the app's content rating
 * allows them, and this check is about sexual content.
 *
 * Whose. An app's starts only: the website's skip this check
 * (`generation-safety-surface`, the owner's decision of 2026-11-30). A start
 * whose client is unknown, such as an agent's, is checked.
 *
 * When OpenAI cannot answer about the prompts (no key, a timeout, an error), the
 * request goes ahead on the word gate alone and the miss is logged: failing closed
 * would stop every creation whenever OpenAI is down. A picture it could not check
 * is different, since no word gate reads pictures: the caller refuses the start,
 * so neither a slow file, a quota used up by refused starts nor a picture past
 * `MAX_MODERATED_IMAGES` gets one through.
 *
 * A picture goes to OpenAI as small copies the server makes of it
 * (`moderation-image-copy`), not by its URL: OpenAI could not download a
 * creator's own 2K PNGs (2026-12-12). A picture with no copy in time
 * (`moderationImageCopyBudgetMs`) goes by its URL, as every picture did
 * before. A copy OpenAI cannot answer about leaves its picture unchecked, as a
 * URL it cannot download does; the URL is not tried after it.
 *
 * The endpoint is free (https://developers.openai.com/api/docs/guides/moderation):
 * 250 requests a minute and 5,000 a day on the free tier, 500 a minute and no daily
 * limit on Build, which the account's embeddings limit says it is on (2026-12-28). A start makes one text
 * request and one per picture, two for one with transparency, for at most
 * `MAX_MODERATED_IMAGES` pictures. A project's texts take
 * several (`MODERATED_CHARACTERS_PER_REQUEST`): its prompts pass 100,000 characters.
 */

import { moderationImageCopy } from '@/lib/moderation-image-copy';

export const OPENAI_MODERATION_ENDPOINT = 'https://api.openai.com/v1/moderations';
export const OPENAI_MODERATION_MODEL = 'omni-moderation-latest';
export const GENERATION_CONTENT_MODERATION_TIMEOUT_MS = 4_000;
/**
 * A picture's own, longer: prompts that go unanswered are let through, and a picture is not. Of
 * fifty sent ten at a time, up to five took more than four seconds (2026-12-28).
 */
export const PICTURE_MODERATION_TIMEOUT_MS = 10_000;
/**
 * How long all of a start's pictures have, their copies included. Fifty took 5 seconds (2026-12-28),
 * and a start whose pictures OpenAI is not answering about is refused well inside the app's two minutes.
 */
export const PICTURE_CHECKS_BUDGET_MS = 30_000;
/** Picture requests on their way at once: fifty sent together were each slower for it. */
export const MODERATION_IMAGE_REQUEST_CONCURRENCY = 10;
/**
 * How long until a picture whose request failed is asked about once more. One unanswered picture
 * refuses the start, and fifty are fifty chances of a slow answer or a full minute's allowance.
 */
export const MODERATION_IMAGE_RETRY_DELAY_MS = 1_000;
/**
 * The most pictures one start is checked for, so the most it can send: HappyWan's 50
 * (`generation-input-asset-cap.test.ts` holds this to every model's own cap).
 */
export const MAX_MODERATED_IMAGES = 50;
/**
 * What one request asks about, so that it answers within the timeout: 8 texts of 32,500
 * characters took 2.2 seconds (2026-12-23). A longer text goes in a request of its own.
 */
export const MODERATED_CHARACTERS_PER_REQUEST = 32_000;
export const MODERATED_TEXTS_PER_REQUEST = 16;
/** Text requests on their way at once. */
const TEXT_REQUEST_CONCURRENCY = 4;
/** Copies made at once: each holds a picture of up to an upload's size while it is shrunk. */
export const MODERATION_IMAGE_COPY_CONCURRENCY = 4;
/**
 * All of a start's copies, from the start of the check: at least this long
 * before the pictures still without one go by URL.
 */
export const MODERATION_IMAGE_COPY_BUDGET_MS = 6_000;
/**
 * What each picture adds once a start has more than the least above covers. Fifty 10 MB PNGs took
 * 8 seconds on one core of an M-series Mac (2026-12-28), more than the six, and a server's core is
 * slower: the last ones would have gone by URL, which OpenAI cannot download at that size, and the
 * start been refused. Fifty have 20 seconds, well inside the app's two minutes for a start.
 */
export const MODERATION_IMAGE_COPY_BUDGET_PER_IMAGE_MS = 400;

/** How long a start with this many pictures waits for their copies. */
export function moderationImageCopyBudgetMs(imageCount: number): number {
  return Math.max(MODERATION_IMAGE_COPY_BUDGET_MS, imageCount * MODERATION_IMAGE_COPY_BUDGET_PER_IMAGE_MS);
}

export type GenerationContentModerationVerdict =
  | { outcome: 'allowed' }
  | { outcome: 'refused'; category: 'sexual' | 'sexual/minors'; input: 'text' | 'image' }
  | {
    outcome: 'unchecked';
    reason: string;
    /** The prompts could not be checked. */
    textUnchecked: boolean;
    checkedImages: number;
    /** Pictures not checked: failed, or past `MAX_MODERATED_IMAGES`. */
    uncheckedImages: number;
  };

/**
 * `full` refuses sexual content in prompts and pictures and anything sexual
 * about minors; `minors_only` asks about the prompts alone and refuses only
 * `sexual/minors`, for the website's text-only starts.
 */
export type GenerationContentModerationMode = 'full' | 'minors_only';

type ModerationDependencies = {
  apiKey?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retryDelayMs?: number;
  /** The inline copies sent in a picture's place, or null to send its URL; null too once `deadline` passes. */
  imageCopy?: (url: string, deadline: AbortSignal) => Promise<string[] | null>;
};

// Keys that carry a picture for the model; video and audio keys never do.
const IMAGE_KEY = /(?:image|frame|photo|picture|input_urls|element_input)/i;
const NOT_IMAGE_KEY = /(?:video|audio|voice|music|sound|mask)/i;
const IMAGE_EXTENSION = /\.(?:jpe?g|png|webp|gif)$/i;
const NOT_IMAGE_EXTENSION = /\.(?:mp4|mov|m4v|webm|mkv|avi|mp3|wav|m4a|aac|ogg|flac|heic|heif|svg)$/i;

function urlPath(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.pathname : null;
  } catch {
    return null;
  }
}

/**
 * Collects the picture URLs in a provider request body, at any depth: a URL under
 * an image or frame key (`image_urls`, `first_frame_url`, `input_urls`), or any URL
 * whose path ends in a picture extension. Video and audio are never collected, and
 * neither is a format OpenAI cannot read, so a request with a clip still gets its
 * text and pictures checked.
 */
export function collectProviderImageUrls(body: unknown, key = '', depth = 0): string[] {
  if (depth > 5 || body === null || body === undefined) return [];
  if (typeof body === 'string') {
    const path = urlPath(body);
    if (!path || NOT_IMAGE_EXTENSION.test(path)) return [];
    const imageKey = IMAGE_KEY.test(key) && !NOT_IMAGE_KEY.test(key);
    return imageKey || IMAGE_EXTENSION.test(path) ? [body] : [];
  }
  if (Array.isArray(body)) {
    return body.flatMap((entry) => collectProviderImageUrls(entry, key, depth + 1));
  }
  if (typeof body === 'object') {
    return Object.entries(body as Record<string, unknown>).flatMap(([entryKey, value]) => (
      NOT_IMAGE_KEY.test(entryKey) ? [] : collectProviderImageUrls(value, entryKey, depth + 1)
    ));
  }
  return [];
}

// Keys whose URL is ours, not an input: the provider's callback.
const NOT_INPUT_KEY = /(?:call_?back|webhook|notify)/i;
// A file referred to by the provider's own id: a Seedance asset, a Grok image by task.
const PROVIDER_FILE_KEY = /(?:^|_)(?:asset|assets|asset_ids?|task_id)$|^asset|Asset/;

/**
 * Whether a provider request carries any picture, video or audio file: a URL
 * other than our callback, a provider asset id, or a `asset://` reference.
 * A start that does is held to the apps' rules on every surface, since nothing
 * can tell whether its picture is of a real person.
 */
export function providerBodyHasMediaInputs(body: unknown, key = '', depth = 0): boolean {
  if (depth > 5 || body === null || body === undefined) return false;
  if (typeof body === 'string') {
    const value = body.trim();
    if (!value || NOT_INPUT_KEY.test(key)) return false;
    if (value.startsWith('asset://')) return true;
    if (PROVIDER_FILE_KEY.test(key)) return true;
    return urlPath(value) !== null;
  }
  if (Array.isArray(body)) return body.some((entry) => providerBodyHasMediaInputs(entry, key, depth + 1));
  if (typeof body === 'object') {
    return Object.entries(body as Record<string, unknown>).some(([entryKey, value]) => (
      providerBodyHasMediaInputs(value, entryKey, depth + 1)
    ));
  }
  return false;
}

type ModerationResult = { categories?: Record<string, boolean> };

class ModerationAnswerError extends Error {
  constructor(readonly status: number) {
    super(`OpenAI moderation answered ${status}`);
  }

  /** Whether asking again could be answered otherwise: a full minute's allowance or their fault, not a picture they cannot read. */
  get mayPass(): boolean {
    return this.status === 408 || this.status === 429 || this.status >= 500;
  }
}

/** Runs what it is given, at most `limit` at a time, in the order it was given. */
function atMost(limit: number): <R>(task: () => Promise<R>) => Promise<R> {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async (task) => {
    if (running >= limit) await new Promise<void>((resolve) => { waiting.push(resolve); });
    running += 1;
    try {
      return await task();
    } finally {
      running -= 1;
      waiting.shift()?.();
    }
  };
}

/** Runs `task` on each item, at most `limit` at a time, answering in the items' order. */
function mapAtMost<T, R>(items: ReadonlyArray<T>, limit: number, task: (item: T) => Promise<R>): Array<Promise<R>> {
  const run = atMost(limit);
  return items.map((item) => run(() => task(item)));
}

/** The texts in order, in lists one request each can answer in time. */
function textRequests(texts: readonly string[]): string[][] {
  const requests: string[][] = [];
  let characters = 0;
  for (const text of texts) {
    const current = requests.at(-1);
    if (current && current.length < MODERATED_TEXTS_PER_REQUEST && characters + text.length <= MODERATED_CHARACTERS_PER_REQUEST) {
      current.push(text);
      characters += text.length;
    } else {
      requests.push([text]);
      characters = text.length;
    }
  }
  return requests;
}

async function requestModeration(
  input: unknown,
  deps: Required<Pick<ModerationDependencies, 'fetchImpl' | 'timeoutMs'>> & { apiKey: string },
): Promise<ModerationResult[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs);
  try {
    const response = await deps.fetchImpl(OPENAI_MODERATION_ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${deps.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: OPENAI_MODERATION_MODEL, input }),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null) as { results?: ModerationResult[] } | null;
    if (!response.ok || !Array.isArray(data?.results)) {
      throw new ModerationAnswerError(response.status);
    }
    return data.results;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Asks OpenAI about the prompts (one result each, in one request unless they are more than it
 * answers in time) and each picture (one request each, or one per copy where copies could be
 * made, asked once more where it fails). Any refusal wins, `sexual/minors` before `sexual`; otherwise a part that
 * could not be checked makes the verdict `unchecked`, which the caller lets through.
 */
export async function moderateGenerationContent(
  content: {
    prompts: ReadonlyArray<string | null | undefined>;
    imageUrls: ReadonlyArray<string>;
    mode?: GenerationContentModerationMode;
  },
  deps: ModerationDependencies = {},
): Promise<GenerationContentModerationVerdict> {
  const minorsOnly = content.mode === 'minors_only';
  const prompts = content.prompts.filter((prompt): prompt is string => typeof prompt === 'string' && prompt.trim().length > 0);
  const imageUrls = minorsOnly ? [] : [...new Set(content.imageUrls)];
  const checkedImageUrls = imageUrls.slice(0, MAX_MODERATED_IMAGES);
  const apiKey = deps.apiKey === undefined ? process.env.OPENAI_API_KEY?.trim() : deps.apiKey?.trim();
  if (!apiKey) {
    return { outcome: 'unchecked', reason: 'not_configured', textUnchecked: prompts.length > 0, checkedImages: 0, uncheckedImages: imageUrls.length };
  }
  if (prompts.length === 0 && checkedImageUrls.length === 0) return { outcome: 'allowed' };

  const request = {
    apiKey,
    fetchImpl: deps.fetchImpl ?? fetch,
    timeoutMs: deps.timeoutMs ?? GENERATION_CONTENT_MODERATION_TIMEOUT_MS,
  };
  const makeCopies = deps.imageCopy ?? moderationImageCopy;
  const copyDeadline = AbortSignal.timeout(moderationImageCopyBudgetMs(checkedImageUrls.length));
  const imageCopies = (url: string) => makeCopies(url, copyDeadline).catch(() => null);
  const runPicture = atMost(MODERATION_IMAGE_REQUEST_CONCURRENCY);
  const retryDelayMs = deps.retryDelayMs ?? MODERATION_IMAGE_RETRY_DELAY_MS;
  // One picture without an answer refuses the start, so the rest are not asked about.
  let pictureUnanswered = false;
  const picturesBy = Date.now() + PICTURE_CHECKS_BUDGET_MS;
  const askOnce = (source: string) => {
    const left = picturesBy - Date.now();
    if (left <= 0) throw new Error('not asked: out of time');
    return requestModeration(
      [{ type: 'image_url', image_url: { url: source } }],
      { ...request, timeoutMs: Math.min(deps.timeoutMs ?? PICTURE_MODERATION_TIMEOUT_MS, left) },
    );
  };
  // The second ask keeps the first's place: behind the other pictures, it would come after each of
  // them had waited for an OpenAI that is down.
  const askAboutPicture = (source: string): Promise<ModerationResult[]> => runPicture(async () => {
    if (pictureUnanswered) throw new Error('not asked: another picture went unanswered');
    try {
      try {
        return await askOnce(source);
      } catch (error) {
        if (error instanceof ModerationAnswerError && !error.mayPass) throw error;
        await new Promise((resolve) => { setTimeout(resolve, retryDelayMs); });
        return await askOnce(source);
      }
    } catch (error) {
      pictureUnanswered = true;
      throw error;
    }
  });
  // One request for each copy of a picture (two for one with transparency), or for its URL.
  const checkPicture = async (copies: Promise<string[] | null>, url: string): Promise<ModerationResult[]> => {
    const sources = (await copies) ?? [url];
    const answers = await Promise.all(sources.map(askAboutPicture));
    return answers.flat();
  };
  const [textParts, imageParts] = await Promise.all([
    Promise.allSettled(mapAtMost(textRequests(prompts), TEXT_REQUEST_CONCURRENCY, (texts) => requestModeration(texts, request))),
    Promise.allSettled(mapAtMost(checkedImageUrls, MODERATION_IMAGE_COPY_CONCURRENCY, imageCopies)
      .map((copies, index) => checkPicture(copies, checkedImageUrls[index]))),
  ]);

  // Every text is looked at for a minor before any is answered for as sexual: of fifty prompts, an
  // earlier sexual one must not hide what a later one is.
  const textResults = textParts.flatMap((part) => (part.status === 'fulfilled' ? part.value : []));
  if (textResults.some((result) => result.categories?.['sexual/minors'])) {
    return { outcome: 'refused', category: 'sexual/minors', input: 'text' };
  }
  if (!minorsOnly && textResults.some((result) => result.categories?.sexual)) {
    return { outcome: 'refused', category: 'sexual', input: 'text' };
  }
  for (const part of imageParts) {
    if (part.status === 'fulfilled' && part.value.some((result) => result.categories?.sexual)) {
      return { outcome: 'refused', category: 'sexual', input: 'image' };
    }
  }

  const failedText = textParts.find((part) => part.status === 'rejected');
  const failedImages = imageParts.filter((part) => part.status === 'rejected').length;
  const uncheckedImages = failedImages + (imageUrls.length - checkedImageUrls.length);
  if (failedText || uncheckedImages > 0) {
    const reason = failedText
      ? (failedText.reason instanceof Error ? failedText.reason.message : 'text check failed')
      : failedImages > 0 ? 'picture check failed' : 'too many pictures';
    return {
      outcome: 'unchecked',
      reason,
      textUnchecked: failedText !== undefined,
      checkedImages: checkedImageUrls.length - failedImages,
      uncheckedImages,
    };
  }
  return { outcome: 'allowed' };
}
