/**
 * The chat assistant of Layout Studio (plan decision 5, Phase 3): what a message to it is, what
 * its answer is, and what a message costs. Shared by the page and the server, so it imports
 * nothing that exists on one side only.
 *
 * A creator says what to change; the server asks a model, which can answer only with the
 * studio's own operations (layout-op-schemas.ts), applies them to the stored layout as one
 * revision by `assistant`, and answers what was done. The page saves before it asks, so the
 * server changes what the creator is looking at, and takes the answer as one step of Undo.
 */

import type { LayoutProject } from './layout-projects';

export const LAYOUT_ASSISTANT_LIMITS = {
  /** What a creator can type in one message. */
  messageCharacters: 2_000,
  /** Earlier turns the page sends with a message, newest kept, and the most of each that is read. */
  historyTurns: 8,
  historyTurnCharacters: 1_000,
  /** The most of a model's reply that is shown. */
  replyCharacters: 600,
  /** One line of `applied`: it can name every subject of a routine by id. */
  appliedLineCharacters: 200,
  /** Problems of the open shot said with an answer. */
  problems: 8,
  /** The most characters of the layout's view a model is given (layout-assistant-prompt.ts). */
  viewCharacters: 24_000,
  /**
   * The most bytes of one request to a model, system prompt included. A token is at least a byte,
   * so this is also the most tokens a request can be counted as, whatever language it is in.
   */
  promptBytes: 72_000,
  /**
   * The most tokens a model is asked to answer with: eighty operations fit in about five thousand.
   * Sent with every request, and nothing is counted on it: whether Kie holds a writer to it is not
   * proved (2026-12-22: Gemini stopped by itself under it twice, and Terra, asked to count to
   * 9,000, had not answered in 300 s). What a message can cost is bounded by time, below.
   */
  outputTokens: 6_000,
  /**
   * How long one call is waited for. The longest honest calls measured took 29 to 33 s (a whole
   * scene, a second subject with marks: 2026-12-22), which the provider's usual 30 s would cut.
   */
  callSeconds: 45,
  /** How long one message may take, every call included. The route's own limit (120 s) is above it. */
  messageSeconds: 90,
  /**
   * The fastest a writer is taken to write, for the worst case: an answer that came back in time
   * cannot hold more than its seconds times this. Measured over whole calls on 2026-12-22: Terra
   * 111 tokens a second at its fastest (3,239 in 29 s), Gemini 161 (2,174 in 13.5 s). This is half
   * as much again as the fastest seen, and an assumption: a call billed above it is logged.
   */
  outputTokensPerSecond: 250,
  /**
   * The most a model is asked for one message: the answer, the notes it may ask for once and the
   * one correction it may be given, with a call of the second writer where the first one failed.
   */
  modelCalls: 4,
} as const;

/**
 * Operations the assistant is not offered and may not send, though the parser knows them: what a
 * message would be charged for and the studio could not show. None now. Making a shot or a scene
 * was one until the studio could open another (the film strip, 2026-12-24).
 */
export const LAYOUT_ASSISTANT_WITHHELD_OPS: readonly string[] = [];
/**
 * Fields of an operation the assistant is not offered and may not send. It is never shown the
 * creator's pictures, so a picture from it would be a guess: they choose one in the studio, by eye.
 */
export const LAYOUT_ASSISTANT_WITHHELD_FIELDS: Readonly<Record<string, { fields: readonly string[]; note: string }>> = {
  set_look: { fields: ['generationId'], note: 'Here it takes words alone: the creator chooses a picture in the studio, under Looks.' },
};
/**
 * What the assistant's model sends to be given the fields of operations its message only names
 * (layout-op-groups.ts): `{"op": "show_operations", "names": ["perform_fight"]}`. Not an operation of
 * a layout: the service answers it once, beside the one correction, and the parser never sees it.
 */
export const LAYOUT_ASSISTANT_SHOW_OP = 'show_operations';
export const LAYOUT_ASSISTANT_WITHHELD_WORDS =
  'The studio cannot show this yet, so it is not available here. Send no operations for it, and say so in reply, with what can be done in the open shot instead.';
/** Why a list of cuts is refused for a film whose cuts the message only counts: the ones not shown would be lost, or made up. */
export const LAYOUT_ASSISTANT_FILM_NOT_SHOWN_WORDS =
  'This film has more cuts than were shown here, so a new list would lose the others. Send no set_film for it, and say in reply that this film is changed one cut at a time: press the cut on the strip under the timeline in Shoot, and its settings open beside it. Or they open one of the shots of the film and ask again.';

/** Why an operation of the assistant's is not taken, whatever the parser would say of it, or null where it may go on. */
export function layoutAssistantWithheldWords(operation: unknown): string | null {
  if (typeof operation !== 'object' || operation === null) return null;
  const name = (operation as { op?: unknown }).op;
  if (typeof name !== 'string') return null;
  if (LAYOUT_ASSISTANT_WITHHELD_OPS.includes(name)) return LAYOUT_ASSISTANT_WITHHELD_WORDS;
  const withheld = Object.prototype.hasOwnProperty.call(LAYOUT_ASSISTANT_WITHHELD_FIELDS, name) ? LAYOUT_ASSISTANT_WITHHELD_FIELDS[name]! : null;
  const sent = withheld?.fields.filter((field) => field in operation) ?? [];
  return sent.length > 0 ? `leave out ${sent.join(', ')}. ${withheld!.note} Say so in reply.` : null;
}

export interface LayoutAssistantTurn {
  role: 'user' | 'assistant';
  text: string;
}

/** `POST /api/layouts/[id]/assistant`, with an `Idempotency-Key` header the page made for this message. */
export interface LayoutAssistantRequest {
  message: string;
  /** The version the page saved and is showing. A layout that has moved on is a conflict, and nothing is asked. */
  docVersion: number;
  /** The shot the creator has open: what "the camera" and "the shot" mean in the message. */
  shotId?: string;
  /** The conversation so far, oldest first. The page holds it; nothing of it is stored. */
  history: LayoutAssistantTurn[];
}

export type LayoutAssistantOutcome =
  /** The layout was changed: `layout` is it, at `docVersion`. */
  | 'applied'
  /** The model answered in words and sent no operations. */
  | 'answered'
  /** The model's operations were refused twice: nothing changed, and nothing was charged. */
  | 'not_applied';

export interface LayoutAssistantProblem {
  shotId: string;
  severity: string;
  /** A sentence of ours with the creator's labels in it. */
  message: string;
}

/** What a message cost, said once it is charged. */
export interface LayoutAssistantCharge {
  credits: number;
  /** The balance after it, where the ledger said. */
  remainingCredits: number | null;
}

export interface LayoutAssistantAnswer {
  outcome: LayoutAssistantOutcome;
  /** The model's words to the creator, as plain text; for `not_applied`, a sentence of ours. */
  reply: string;
  /** What each operation did, a short line each, in order. They repeat labels and names. */
  applied: string[];
  /** Where the layout is now: the request's version unless `outcome` is `applied`. */
  docVersion: number;
  /** The changed layout, for the page to take as one step of Undo. Null when nothing changed, and in a repeat's answer. */
  layout: LayoutProject | null;
  /** What the report of the open shot finds wrong after the change. */
  problems: LayoutAssistantProblem[];
  /** What the message cost. Null where the ledger did not confirm it: the page then says no price. */
  charge: LayoutAssistantCharge | null;
  /** This message was answered before (same `Idempotency-Key`): nothing was asked or charged now. */
  replayed?: true;
}

export type LayoutAssistantErrorCode =
  | 'LAYOUT_ASSISTANT_REQUEST_INVALID'
  /** The price is not set, or the ledger cannot settle by use yet: nobody is asked, nothing is spent. */
  | 'LAYOUT_ASSISTANT_NOT_READY'
  | 'LAYOUT_ASSISTANT_LAYOUT_TOO_LARGE'
  /** No model gave an answer that could be read. Nothing changed and nothing was charged. */
  | 'LAYOUT_ASSISTANT_FAILED'
  /**
   * The server could not tell what became of the message: it may have been applied and charged.
   * Nothing is claimed about either, and the same key asks again without a second charge.
   */
  | 'LAYOUT_ASSISTANT_OUTCOME_UNKNOWN'
  /** A request with this key is still being answered. */
  | 'LAYOUT_ASSISTANT_IN_PROGRESS'
  /** Something else of the account's is still being charged for, and the balance does not cover both: later. */
  | 'LAYOUT_ASSISTANT_ACCOUNT_BUSY'
  /** This key's message failed and was refunded: the page sends the message again under a new key. */
  | 'LAYOUT_ASSISTANT_KEY_USED'
  /** Several of the account's messages asked a model and were charged nothing: none is asked for a while. */
  | 'LAYOUT_ASSISTANT_COOLING_DOWN'
  | 'INSUFFICIENT_CREDITS';

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/gu;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/gu;

/** Text as one line a database and a prompt can hold: no control characters, no half of a pair. */
const oneLine = (value: string): string => value.replace(LONE_SURROGATE, '').replace(CONTROL, ' ').replace(/\s+/gu, ' ').trim();

const cut = (value: string, characters: number): string => {
  const all = [...value];
  return all.length <= characters ? value : all.slice(0, characters).join('');
};

export const LAYOUT_ASSISTANT_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const ID_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/u;

/**
 * A request body as the service takes it. The message is refused when it is empty or too long;
 * the history is the page's own record and is cut to fit rather than refused, since a long
 * conversation must not stop the next message.
 */
export function readLayoutAssistantRequest(
  body: unknown,
): { ok: true; request: LayoutAssistantRequest } | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, error: 'The request body must be a JSON object.' };
  const { message, docVersion, shotId, history } = body as Record<string, unknown>;
  if (typeof message !== 'string') return { ok: false, error: 'message must be text.' };
  // A message keeps its line breaks: a creator may write a shot as a list.
  const said = message
    .replace(LONE_SURROGATE, '')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]+/gu, ' ')
    .replace(/[^\S\n]+/gu, ' ')
    .trim();
  if (said === '') return { ok: false, error: 'Say what to change.' };
  if ([...said].length > LAYOUT_ASSISTANT_LIMITS.messageCharacters) {
    return { ok: false, error: `A message is at most ${LAYOUT_ASSISTANT_LIMITS.messageCharacters} characters.` };
  }
  if (typeof docVersion !== 'number' || !Number.isInteger(docVersion) || docVersion < 1) {
    return { ok: false, error: 'docVersion must be the version the layout was saved at.' };
  }
  if (shotId !== undefined && (typeof shotId !== 'string' || !ID_PATTERN.test(shotId))) return { ok: false, error: 'shotId must be a shot of the layout.' };
  if (history !== undefined && !Array.isArray(history)) return { ok: false, error: 'history must be a list.' };
  const turns: LayoutAssistantTurn[] = [];
  for (const turn of (history as unknown[] | undefined) ?? []) {
    if (typeof turn !== 'object' || turn === null) continue;
    const { role, text } = turn as Record<string, unknown>;
    if ((role !== 'user' && role !== 'assistant') || typeof text !== 'string') continue;
    const line = cut(oneLine(text), LAYOUT_ASSISTANT_LIMITS.historyTurnCharacters);
    if (line !== '') turns.push({ role, text: line });
  }
  return {
    ok: true,
    request: {
      message: said,
      docVersion,
      ...(shotId === undefined ? {} : { shotId }),
      history: turns.slice(-LAYOUT_ASSISTANT_LIMITS.historyTurns),
    },
  };
}

/** A model's reply as the page shows it: one paragraph of plain text, no markup, bounded. */
export function layoutAssistantReplyText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return cut(oneLine(value.replace(/[<>]/gu, '')), LAYOUT_ASSISTANT_LIMITS.replyCharacters);
}

export const layoutAssistantAppliedLine = (line: string): string => {
  const all = [...line];
  return all.length <= LAYOUT_ASSISTANT_LIMITS.appliedLineCharacters ? line : `${all.slice(0, LAYOUT_ASSISTANT_LIMITS.appliedLineCharacters - 1).join('')}…`;
};

// ---------------------------------------------------------------------------------------------
// The price (owner, 2026-12-22: "can we make the credit drop based on how much kie credit is
// depleted", and of a cap, "i dont think we need to cap").

/** The models that can answer, in the order they are asked. Ids are Kie's. */
export const LAYOUT_ASSISTANT_WRITERS = ['gpt-6-1-terra', 'gemini-3.6-flash'] as const;
export type LayoutAssistantWriterId = (typeof LAYOUT_ASSISTANT_WRITERS)[number];

/**
 * Kie's list prices, in its credits a million tokens (read from its model pages, 2026-12-20; an
 * app credit is a Kie credit, $0.005). Gemini's is its price without the half-price offer that
 * ends 2026-12-31. Used for the worst case alone: what a call used is Kie's own figure.
 */
export const LAYOUT_ASSISTANT_WRITER_RATES: Record<LayoutAssistantWriterId, { input: number; output: number }> = {
  'gpt-6-1-terra': { input: 60, output: 300 },
  'gemini-3.6-flash': { input: 90, output: 450 },
};

export interface LayoutAssistantPricing {
  /** What a message costs is what its calls used at Kie, times this. */
  markup: number;
  /** The least a charged message costs, 1 or more. */
  minimumCredits: number;
  /** What an answered call is counted as, in Kie credits, when Kie's answer does not say what it used. */
  fallbackKieCredits: number;
}

/**
 * THE ONE SWITCH, and the price. The owner's, 2026-12-22: "3× (about 4 credits)". A message costs
 * three times what the calls that came back used at Kie, rounded up, at least 1 credit, with no
 * cap of its own (the worst case a message can use is the only ceiling). A call that came back and
 * names no cost counts as 1.2 Kie credits, the measured median of a message (1.19), which is 4
 * credits at three times.
 *
 * To close the assistant again, set this to null and nothing else: the route then answers
 * `LAYOUT_ASSISTANT_NOT_READY` (503) before it reads a layout, asks a model or holds a credit, and
 * the studio shows no way to the panel (`layoutAssistantIsOffered`). No test has to change with
 * it: the pin of the price (layout-assistant.test.ts) skips itself while this is null, and the
 * tests that hold the route closed run again. A change of the three numbers does fail the pin.
 */
export const LAYOUT_ASSISTANT_PRICING: LayoutAssistantPricing | null = { markup: 3, minimumCredits: 1, fallbackKieCredits: 1.2 };

/**
 * The second switch, beside the price: whether a message that is charged also pays for a call of
 * its own that was given up at its timeout, at `layoutAssistantGivenUpCallKieCredits`. NO, by the
 * owner's word of 2026-12-22 ("We absorb it"): a creator pays only for calls that answered, at
 * Kie's own figure or the flat fallback, and a given-up call is ours to carry, bounded by its
 * allowance (six in ten minutes and 24 a day for an account, `LAYOUT_ASSISTANT_GIVEN_UP_RATE_LIMIT`).
 * With YES a message in which the first writer is given up and the second answers costs about 18
 * credits at a markup of 3 (4.76 Kie credits of estimate for the call that gave nothing, and the
 * answer's own 1.19), up to about 27 with the largest request, under a panel that says "usually
 * about 4": the panel's words and the description must then name that figure. Either way the
 * ledger holds, and never goes above, the message's worst case by time.
 */
export const LAYOUT_ASSISTANT_CHARGES_GIVEN_UP_CALLS: boolean = false;

export function isLayoutAssistantPricing(pricing: LayoutAssistantPricing | null): pricing is LayoutAssistantPricing {
  return (
    pricing !== null &&
    Number.isFinite(pricing.markup) &&
    pricing.markup >= 1 &&
    Number.isInteger(pricing.minimumCredits) &&
    pricing.minimumCredits >= 1 &&
    Number.isFinite(pricing.fallbackKieCredits) &&
    pricing.fallbackKieCredits > 0
  );
}

/** What a message whose calls used `kieCredits` together costs: marked up, rounded up once, never under the minimum. */
export function layoutAssistantCredits(kieCredits: number, pricing: Pick<LayoutAssistantPricing, 'markup' | 'minimumCredits'>): number {
  const used = Number.isFinite(kieCredits) && kieCredits > 0 ? kieCredits : 0;
  // Rounded to a millionth first: ten times 0.1 + 0.2 is 3.0000000000000004, which is not a fourth credit.
  const marked = Math.round(used * pricing.markup * 1e6) / 1e6;
  return Math.max(pricing.minimumCredits, Math.ceil(marked));
}

/**
 * What one answered call can have used at most: every byte of the largest request a token, and an
 * answer written at the fastest a writer writes for as long as a call is waited for (11,250
 * tokens). By time and not by the cap on an answer, which is not proved to hold.
 */
export function layoutAssistantCallWorstKieCredits(writer: LayoutAssistantWriterId): number {
  const rate = LAYOUT_ASSISTANT_WRITER_RATES[writer];
  const written = LAYOUT_ASSISTANT_LIMITS.callSeconds * LAYOUT_ASSISTANT_LIMITS.outputTokensPerSecond;
  return (LAYOUT_ASSISTANT_LIMITS.promptBytes * rate.input + written * rate.output) / 1e6;
}

/**
 * What one message can use at most, at the dearer writer's prices: every call it may make read at
 * its largest (4 x 72,000 tokens in), and writing for the whole of the message's time (90 s x 250
 * = 22,500 tokens out, however the calls share the time). 25.92 + 10.125 = 36.045 Kie credits,
 * about $0.18. It bounds what a message is charged as, and is what the ledger holds and never
 * goes above. It does not bound what Kie bills for a call that was given up: that one is not
 * waited for. Who pays for it is `LAYOUT_ASSISTANT_CHARGES_GIVEN_UP_CALLS`.
 */
export function layoutAssistantWorstKieCredits(): number {
  const rates = LAYOUT_ASSISTANT_WRITERS.map((writer) => LAYOUT_ASSISTANT_WRITER_RATES[writer]);
  const read = LAYOUT_ASSISTANT_LIMITS.modelCalls * LAYOUT_ASSISTANT_LIMITS.promptBytes;
  const written = LAYOUT_ASSISTANT_LIMITS.messageSeconds * LAYOUT_ASSISTANT_LIMITS.outputTokensPerSecond;
  return (read * Math.max(...rates.map((rate) => rate.input)) + written * Math.max(...rates.map((rate) => rate.output))) / 1e6;
}

/** What is held before a model is asked: the most the message can cost. The ledger holds less of a smaller balance. */
export function layoutAssistantHoldCredits(pricing: Pick<LayoutAssistantPricing, 'markup' | 'minimumCredits'>): number {
  return layoutAssistantCredits(layoutAssistantWorstKieCredits(), pricing);
}

/**
 * What a call that was given up at its timeout is counted as: Kie may write on and bill it, and
 * says nothing of what. The request as it was sent, every byte a token, and writing at the fastest
 * a writer writes for as long as the call was waited for. Our estimate, not Kie's figure. It is
 * charged to a message only where `LAYOUT_ASSISTANT_CHARGES_GIVEN_UP_CALLS` says so.
 */
export function layoutAssistantGivenUpCallKieCredits(writer: LayoutAssistantWriterId, call: { promptBytes: number; waitedSeconds: number }): number {
  const rate = LAYOUT_ASSISTANT_WRITER_RATES[writer];
  const read = Math.min(Math.max(0, call.promptBytes), LAYOUT_ASSISTANT_LIMITS.promptBytes);
  const written = Math.min(Math.max(0, call.waitedSeconds), LAYOUT_ASSISTANT_LIMITS.callSeconds) * LAYOUT_ASSISTANT_LIMITS.outputTokensPerSecond;
  return (read * rate.input + written * rate.output) / 1e6;
}

/** What a call used at Kie, and how that is known. */
export interface LayoutAssistantCallUse {
  kieCredits: number;
  /**
   * `provider`: Kie's `credits_consumed`. `fallback`: the answer gave none, and the flat figure
   * was taken. `given_up`: the call was not waited out, and is counted at what it can have cost.
   */
  source: 'provider' | 'fallback' | 'given_up';
}

/**
 * What one answered call used: Kie's own figure, which its answers carry (probed 2026-12-22: 0.04
 * for 127 tokens in and 122 out, its list price), or the owner's flat figure where an answer
 * gives none. Never more than the call's worst case, so nothing a provider answers can charge
 * past what was held for.
 */
export function layoutAssistantCallUse({
  writer,
  creditsConsumed,
  pricing,
}: {
  writer: LayoutAssistantWriterId;
  creditsConsumed: number | null;
  pricing: LayoutAssistantPricing;
}): LayoutAssistantCallUse {
  const worst = layoutAssistantCallWorstKieCredits(writer);
  if (creditsConsumed !== null && Number.isFinite(creditsConsumed) && creditsConsumed >= 0) {
    return { kieCredits: Math.min(creditsConsumed, worst), source: 'provider' };
  }
  return { kieCredits: Math.min(pricing.fallbackKieCredits, worst), source: 'fallback' };
}
