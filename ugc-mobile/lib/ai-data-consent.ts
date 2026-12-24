import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';

import { showConfirmDialog } from '@/lib/dialog';
import { isAiMakerName } from '@/lib/generation-model-catalog';

/**
 * Permission to send a person's prompts and media to the AI services that make
 * their images and videos.
 *
 * Nothing leaves the phone for an AI service before this is given. App Review
 * rejected 0.1.6 (55) under guidelines 5.1.1(i) and 5.1.2(i): an app that sends
 * personal data to a third-party AI service has to say what it sends, name who
 * receives it, and ask first. Every path that does so passes
 * `ensureAiDataConsent`: generating, enhancing a prompt and preparing a Seedance
 * reference on the create screen, and starting, retrying or approving a template
 * run.
 *
 * The question is also put when a creation screen first opens
 * (`askAiDataConsentOnOpen`). App Review rejected 0.1.8 (58) under the same
 * two guidelines on 2026-10-05: the reviewer's account had no credits, a
 * balance below the price disables Generate, and so the question could not be
 * reached and the screen said nothing about where a prompt goes.
 *
 * Held per phone, like the Appearance choice (`lib/appearance.ts`), in one
 * process-wide store: the create screen asks, and Settings → AI data sharing
 * shows and changes the same answer.
 */

/**
 * Which list of makers an answer was given to.
 *
 * A maker new to the app needs no update of it (owner, 2026-12-25: models from a new company
 * must show and run without one, and nobody who answered is asked everything again). The server
 * says who makes each model (`maker` on its descriptor), and a maker the person's answer does
 * not cover is asked about on its own, by that name, at their first run on it. The list below is
 * what a first answer names at once: add a maker to `AI_MODEL_MAKERS` when the app is next
 * updated, raise this with it, and give it a line in `LATER_MAKERS`.
 */
// 2: PixVerse joined the makers (PixVerse V6, 2026-10-08).
// 3: ShengShu (Vidu Q4) and Lightricks (LTX 2.5) joined them (2026-12-13).
// 4: Anthropic joined them, for an Advanced Enhance written by Claude (2026-12-20).
// 5: Meta (Muse Video 2.0) and Sand AI (MAGI-2) joined them (2026-12-25), asked about one by one.
export const AI_DATA_CONSENT_VERSION = 5;

/**
 * The oldest answer that still holds. Raise it to the current version only when what is sent,
 * or why, changes: then every phone is asked again. Up to version 4 a new maker did that too.
 */
const OLDEST_ANSWER_THAT_HOLDS = 4;

export const AI_DATA_CONSENT_STORAGE_KEY = 'magicbooklet.ai-data-consent.v1';

/**
 * The companies whose models the app can send a request to, through Kie.ai. The
 * prompt enhancer is OpenAI's GPT, and Google's Gemini when GPT fails; an
 * Advanced Enhance is the model picked beside Enhance, OpenAI's, Google's or
 * Anthropic's (`lib/enhance-writers/`).
 * `src/__tests__/ai-data-recipients.test.ts`
 * fails when a model in `src/lib/models.ts` has a maker missing from this list.
 */
export const AI_MODEL_MAKERS = [
  'Google',
  'OpenAI',
  'ByteDance',
  'Kuaishou',
  'Alibaba',
  'MiniMax',
  'xAI',
  'Ideogram',
  'Black Forest Labs',
  'PixVerse',
  'ShengShu',
  'Lightricks',
  'Anthropic',
  'Meta',
  'Sand AI',
] as const;

/**
 * The listed makers an older answer that still holds does not cover, each with the version that
 * named it. `modelIds` recognises its models where the server's word is missing: a run saved to
 * be checked again, or a descriptor kept since before the server said the maker.
 */
const LATER_MAKERS = [
  { maker: 'Meta', since: 5, modelIds: /^muse-/ },
  { maker: 'Sand AI', since: 5, modelIds: /^magi-/ },
] as const;

/** Who a run on this model goes to, for the question and the start; null when nobody has said. */
export function aiMakerOfModel(model: { id: string; maker?: string | null } | null | undefined): string | null {
  if (!model) return null;
  return model.maker ?? LATER_MAKERS.find((entry) => entry.modelIds.test(model.id))?.maker ?? null;
}

export function formatAiModelMakers(conjunction: 'or' | 'and' = 'or', alsoNamed: readonly string[] = []) {
  const makers = [...AI_MODEL_MAKERS, ...alsoNamed];
  return `${makers.slice(0, -1).join(', ')} ${conjunction} ${makers[makers.length - 1]}`;
}

function isListed(maker: string) {
  return (AI_MODEL_MAKERS as readonly string[]).includes(maker);
}

export const AI_DATA_CONSENT_TITLE = 'Share your prompts and media with AI services?';

// What is sent, who receives it, why, and what never goes: the four things
// 5.1.2(i) asks an app to say before it sends anything.
export function aiDataConsentMessage(alsoNamed: readonly string[] = []) {
  return 'To create, Magic Booklet sends your prompt and any photos, videos or audio you add to Kie.ai, '
    + 'which runs our AI models, and to the company that made the model: '
    + `${formatAiModelMakers('or', alsoNamed)}. `
    + 'It’s sent only to make your result, and never with your name or email. '
    + 'You can change this in Settings → AI data sharing.';
}

export const AI_DATA_CONSENT_MESSAGE = aiDataConsentMessage();

/** Put to someone whose answer does not cover this maker: the same four things, about it alone. */
export function laterMakerConsentTitle(maker: string) {
  return `Share your prompts and media with ${maker}?`;
}

export function laterMakerConsentMessage(maker: string) {
  return `${maker} makes this model, and wasn’t on the list when you allowed sharing. `
    + 'To create with it, Magic Booklet sends your prompt and any photos, videos or audio you add to Kie.ai, '
    + `which runs our AI models, and to ${maker}. `
    + 'It’s sent only to make your result, and never with your name or email. '
    + 'You can change this in Settings → AI data sharing.';
}

/**
 * The same facts at more length, for Settings → AI data sharing. All of the
 * app's wording that names these companies lives in this file, the one the
 * provider-name guard in `__tests__/backend-boundary.test.ts` lets through.
 */
export const AI_DATA_SHARED_ITEMS =
  'Your prompt, and any photos, videos or audio you add. Only when you generate, enhance a prompt, start a template or prepare a Seedance reference.';

export const AI_DATA_RECIPIENTS =
  'Kie.ai, which runs our AI models, and the company that made the model you choose: '
  + `${formatAiModelMakers('or')}. Enhance prompt uses OpenAI’s GPT, or Google’s Gemini when GPT can’t answer; `
  + 'an Advanced Enhance uses the model you pick, from OpenAI, Google or Anthropic.';

export const AI_DATA_USE =
  'Only to make the result you asked for. Your name, email and payment details are never sent.';

type StoredAiDataConsent = {
  version: number;
  grantedAt: string;
  /** Makers that version did not name and the person has allowed, each by its name. */
  also?: string[];
};

export type AiDataConsentSnapshot = {
  /** False until the stored answer has been read, so a screen can wait rather than flash "not allowed". */
  hydrated: boolean;
  /** When permission was given on this phone, or null when it has not been. */
  grantedAt: string | null;
  /** Listed makers that answer does not cover: each is asked about before anything goes to it. */
  stillToAsk: readonly string[];
  /** Makers the person has allowed that this build's list does not name. */
  alsoAllowed: readonly string[];
};

export function parseStoredAiDataConsent(raw: string | null): StoredAiDataConsent | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Record<keyof StoredAiDataConsent, unknown>> | null;
    const version = value?.version;
    if (typeof version !== 'number' || !Number.isInteger(version)) return null;
    if (version < OLDEST_ANSWER_THAT_HOLDS || version > AI_DATA_CONSENT_VERSION) return null;
    if (typeof value?.grantedAt !== 'string' || Number.isNaN(Date.parse(value.grantedAt))) return null;
    const also = Array.isArray(value.also) ? [...new Set((value.also as unknown[]).filter(isAiMakerName))] : [];
    return { version, grantedAt: value.grantedAt, ...(also.length > 0 ? { also } : {}) };
  } catch {
    return null;
  }
}

/** Whether an answer covers sharing with this maker: it was on the list answered to, or allowed since. */
function covers(given: StoredAiDataConsent, maker: string) {
  if (given.also?.includes(maker)) return true;
  const later = LATER_MAKERS.find((entry) => entry.maker === maker);
  return later ? later.since <= given.version : isListed(maker);
}

function snapshotOf(given: StoredAiDataConsent | null): AiDataConsentSnapshot {
  return {
    hydrated: true,
    grantedAt: given?.grantedAt ?? null,
    stillToAsk: given ? AI_MODEL_MAKERS.filter((maker) => !covers(given, maker)) : [],
    alsoAllowed: (given?.also ?? []).filter((maker) => !isListed(maker)),
  };
}

const NOT_READ_YET: AiDataConsentSnapshot = { hydrated: false, grantedAt: null, stillToAsk: [], alsoAllowed: [] };

// The answer in force, and what screens read of it.
let answer: StoredAiDataConsent | null = null;
let snapshot: AiDataConsentSnapshot = NOT_READ_YET;
let hydration: Promise<void> | null = null;
let pendingRequest: Promise<boolean> | null = null;
// Whether a creation screen has put the question in this run of the app.
let askedOnOpen = false;
// Counts answers given in this process, so a slow first read cannot overwrite one.
let answers = 0;
const listeners = new Set<() => void>();

function publish(next: StoredAiDataConsent | null) {
  answer = next;
  snapshot = snapshotOf(next);
  for (const listener of listeners) listener();
}

function store(next: StoredAiDataConsent) {
  answers += 1;
  publish(next);
  return AsyncStorage.setItem(AI_DATA_CONSENT_STORAGE_KEY, JSON.stringify(next)).catch(() => undefined);
}

/** Reads the stored answer once. A failed read counts as no permission, so the person is asked. */
export function hydrateAiDataConsent() {
  if (hydration) return hydration;
  const answersBefore = answers;
  hydration = AsyncStorage.getItem(AI_DATA_CONSENT_STORAGE_KEY)
    .then((raw) => parseStoredAiDataConsent(raw))
    .catch(() => null)
    .then((stored) => {
      publish(answers === answersBefore ? stored : answer);
    });
  return hydration;
}

/** "25 Sep 2026", in the phone's own order. An unreadable value gives nothing rather than "Invalid Date". */
export function formatAiDataConsentDate(grantedAt: string) {
  const parsed = new Date(grantedAt);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function getAiDataConsentSnapshot() {
  return snapshot;
}

export function hasAiDataConsent() {
  return snapshot.grantedAt !== null;
}

/**
 * Takes effect at once. A failed write keeps the permission for this session,
 * and the next launch asks again: that errs toward asking.
 */
export function grantAiDataConsent(now: Date = new Date(), alsoNamed: string[] = []) {
  return store({
    version: AI_DATA_CONSENT_VERSION,
    grantedAt: now.toISOString(),
    ...(alsoNamed.length > 0 ? { also: alsoNamed } : {}),
  });
}

/** Adds one maker to an answer that holds, whose version and date stay as they were. */
function allowLaterMaker(maker: string) {
  // Withdrawn while the question was up: there is no answer left to add to.
  if (!answer) return Promise.resolve();
  return store({ ...answer, also: [...(answer.also ?? []), maker] });
}

/** Nothing more is sent until permission is given again, when the next request asks. */
export function withdrawAiDataConsent() {
  answers += 1;
  // Settings says "you’ll be asked again the next time you create".
  askedOnOpen = false;
  publish(null);
  return AsyncStorage.removeItem(AI_DATA_CONSENT_STORAGE_KEY).catch(() => undefined);
}

function askToShare(title: string, message: string) {
  return showConfirmDialog({ title, message, confirmLabel: 'Allow', cancelLabel: 'Don’t Allow' });
}

/**
 * The gate in front of every request that sends a prompt or media to an AI
 * service. Resolves true when permission was already given, or is given now;
 * anything else resolves false, and the caller sends nothing.
 *
 * A run passes who makes its model (`aiMakerOfModel`, a preset's `aiMaker`). When
 * the person's answer does not cover that company, they are asked about it alone,
 * by name, once; then the start names it, without which the server refuses the run
 * (`src/lib/app-model-maker-consent.ts`). An enhance, a Seedance reference and a
 * studio template go to makers every answer that holds has named, so they pass none.
 * A creator's workflow template can hold any model and does not say which: the
 * server runs none for the apps that goes to a maker asked about alone.
 *
 * Asked with the app's own dialog: the system alert on iOS, which shows over
 * the modal screens the create flow lives in. The buttons are the pair iOS uses
 * for its own permission requests. "Cancel" would read as cancelling the
 * generation, not as declining to share.
 *
 * A call made while the question is still open resolves false, and only the
 * call that asked goes ahead on Allow. A double tap on Generate can land before
 * the dialog is up, and the two taps must not start two runs. Once permission
 * is stored, every step here settles in microtasks, before the next touch is
 * handled, so a caller's own in-flight guard still sees the second tap.
 */
export function ensureAiDataConsent(maker?: string | null): Promise<boolean> {
  if (pendingRequest) return Promise.resolve(false);
  const request = (async () => {
    await hydrateAiDataConsent();
    if (!answer) {
      // This question names every listed maker, the later ones too, and this run's when it is not one.
      const alsoNamed = maker && !isListed(maker) ? [maker] : [];
      const allowed = await askToShare(AI_DATA_CONSENT_TITLE, aiDataConsentMessage(alsoNamed));
      if (allowed) await grantAiDataConsent(new Date(), alsoNamed);
      return allowed;
    }
    if (!maker || covers(answer, maker)) return true;
    const allowed = await askToShare(laterMakerConsentTitle(maker), laterMakerConsentMessage(maker));
    if (allowed) await allowLaterMaker(maker);
    return allowed && hasAiDataConsent();
  })();
  pendingRequest = request;
  void request.finally(() => {
    if (pendingRequest === request) pendingRequest = null;
  }).catch(() => undefined);
  return request;
}

/**
 * Puts the question when a creation screen comes into view, before anything is
 * typed or added there, so it does not depend on Generate being pressable.
 *
 * Once in a run of the app. Someone who answers "Don’t Allow" is not asked on
 * every visit, and is still asked when they generate, enhance, prepare a
 * Seedance reference or start a template. Nothing is asked of someone who has
 * already allowed it.
 */
export function askAiDataConsentOnOpen() {
  if (askedOnOpen) return;
  askedOnOpen = true;
  void ensureAiDataConsent();
}

/** Runs `send`, a template's start, only once permission is in hand; `maker` as above, for a preset. */
export async function withAiDataConsent(send: () => void, maker?: string | null) {
  if (await ensureAiDataConsent(maker)) send();
}

export function subscribeAiDataConsent(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAiDataConsent(): AiDataConsentSnapshot {
  useEffect(() => {
    void hydrateAiDataConsent();
  }, []);
  return useSyncExternalStore(subscribeAiDataConsent, getAiDataConsentSnapshot, getAiDataConsentSnapshot);
}

/** Test seam: the module holds process state, so a suite has to be able to reset it. */
export function resetAiDataConsentForTests() {
  listeners.clear();
  answer = null;
  snapshot = NOT_READ_YET;
  hydration = null;
  pendingRequest = null;
  askedOnOpen = false;
  answers = 0;
}
