/**
 * Sends what an edit pays for, and says what came of it in the few ways the editor acts on
 * (video-edit-starts.ts). An answer that says neither yes nor no may have begun something.
 */
import { isAmbiguousWebStartFailure, requestWebGenerationStart, WebCatalogRequestError } from './generation-model-client';
import type { CatalogGenerationRequestPayload } from './generation-model-adapters';
import { announceGenerationStarted } from './generation-status-client';
import type { LayoutFetch } from './layout-session-fetch';
import { inTime, START_MOST_MS, type EditApi } from './video-edit-api';
import type { EditSoundAsk } from './video-edit-made-sounds';
import type { StartAnswer } from './video-edit-starts';
import { VIDEO_EDIT_WORDS } from './video-edit-words';

const words = VIDEO_EDIT_WORDS.starts;

/** What the site says before it looks for what a key has started. */
const SAID_FIRST_CODES = new Set(['UNAUTHORIZED', 'RATE_LIMITED', 'GENERATION_SERVICE_UNAVAILABLE']);
const SAID_FIRST = new Set([401, 403, 408, 425]);

/** What a start that threw means. */
export function startAnswerOf(error: unknown): Extract<StartAnswer, { ok: false }> {
  if (isAmbiguousWebStartFailure(error)) return { ok: false, why: 'unsure', message: '' };
  const refusal = error instanceof WebCatalogRequestError ? error : null;
  const code = refusal?.code ?? '';
  const unread = SAID_FIRST.has(refusal?.status ?? 0) || SAID_FIRST_CODES.has(code);
  // The one that key had begun is over, and paid back: a new press sends a new one.
  const message = code === 'IDEMPOTENCY_KEY_REUSED' ? words.ended : error instanceof Error && error.message ? error.message : words.notStarted;
  return {
    ok: false,
    why: code === 'insufficient_credits' ? 'credits' : code === 'cost_changed' ? 'price' : code === 'CATALOG_CHANGED' || code === 'MODEL_UNAVAILABLE' ? 'models' : 'refused',
    message,
    ...(unread ? { unread: true as const } : {}),
  };
}

async function sendStart(start: () => Promise<{ generationId: string | null; remainingCredits: number }>): Promise<StartAnswer> {
  try {
    const started = await start();
    announceGenerationStarted();
    // What is left is shown at once, in the top bar and in the form.
    window.dispatchEvent(new CustomEvent('credits_updated', { detail: { credits: started.remainingCredits } }));
    return { ok: true, creationId: started.generationId };
  } catch (error) {
    const answer = startAnswerOf(error);
    if (answer.why === 'credits') window.dispatchEvent(new Event('credits_updated'));
    return answer;
  }
}

/** A shot, sent as the video creator sends its own. */
export const sendShot = (fetcher: LayoutFetch, run: CatalogGenerationRequestPayload, key: string): Promise<StartAnswer> => (
  sendStart(() => inTime(START_MOST_MS, (signal) => requestWebGenerationStart(run, { idempotencyKey: key, fetcher: fetcher as typeof fetch, signal })))
);

/** A voice or a sound, refused in the words the site's own starts are. */
export const sendSound = (api: Pick<EditApi, 'startSound'>, ask: EditSoundAsk, shownCredits: number, key: string): Promise<StartAnswer> => sendStart(async () => {
  const answer = await api.startSound(ask, shownCredits, key);
  if (answer.ok && typeof answer.body.generationId === 'string') return answer.body;
  if (answer.ok) throw new WebCatalogRequestError('', 502);
  const { error, fieldErrors } = answer.body as { error?: unknown; fieldErrors?: Record<string, unknown> };
  const [said] = [...Object.values(fieldErrors ?? {}), error].filter((message) => typeof message === 'string');
  throw new WebCatalogRequestError(said ?? '', answer.status, answer.code ?? undefined);
});
