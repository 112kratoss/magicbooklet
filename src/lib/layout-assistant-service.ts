import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError, logBackendInfo } from '@/lib/backend-logger';
import { editLayoutWithOps, findLandedLayoutBatch } from '@/lib/layout-agent-service';
import { loadLayoutHidden, reportShots } from '@/lib/layout-agent-view';
import {
  LAYOUT_ASSISTANT_KEY_PATTERN,
  LAYOUT_ASSISTANT_LIMITS,
  LAYOUT_ASSISTANT_CHARGES_GIVEN_UP_CALLS,
  LAYOUT_ASSISTANT_PRICING,
  LAYOUT_ASSISTANT_FILM_NOT_SHOWN_WORDS,
  LAYOUT_ASSISTANT_WRITERS,
  isLayoutAssistantPricing,
  layoutAssistantAppliedLine,
  layoutAssistantCallUse,
  layoutAssistantCredits,
  layoutAssistantGivenUpCallKieCredits,
  layoutAssistantHoldCredits,
  layoutAssistantReplyText,
  layoutAssistantWithheldWords,
  layoutAssistantWorstKieCredits,
  readLayoutAssistantRequest,
  type LayoutAssistantAnswer,
  type LayoutAssistantCallUse,
  type LayoutAssistantErrorCode,
  type LayoutAssistantOutcome,
  type LayoutAssistantPricing,
  type LayoutAssistantProblem,
  type LayoutAssistantTurn,
  type LayoutAssistantWriterId,
} from '@/lib/layout-assistant';
import {
  buildLayoutAssistantRepairPrompt,
  buildLayoutAssistantShownPrompt,
  buildLayoutAssistantSystemPrompt,
  buildLayoutAssistantUserPrompt,
  layoutAssistantOpGroups,
  layoutAssistantOpGroupsNamed,
  layoutAssistantPromptBytes,
  readLayoutAssistantAnswer,
  viewLayoutForAssistant,
  type LayoutAssistantRefusedAnswer,
} from '@/lib/layout-assistant-prompt';
import { LAYOUT_ASSISTANT_USAGE, type LayoutAssistantHold, type LayoutAssistantUsage } from '@/lib/layout-assistant-usage';
import { askLayoutAssistantWriter, type LayoutAssistantAskFunction } from '@/lib/layout-assistant-writer';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import type { LayoutOpError } from '@/lib/layout-ops';
import { readLayoutProject } from '@/lib/layout-project-service';
import { summarizeLayoutDoc, type LayoutProject } from '@/lib/layout-projects';

/**
 * One message to the layout assistant (plan decision 5), from the request to the charge.
 *
 * Everything that can refuse a message without a model is done first, in the order of what it
 * costs to find out: the request's shape, whether the assistant can be charged for at all, the
 * layout and its version, whether the layout fits a prompt. Then credits are held, and only then
 * is a model asked.
 *
 * A model's power is the operations and nothing else. Its answer is parsed as `{reply, ops}`; the
 * operations go through `editLayoutWithOps`, the path an agent's take, to the same parser, budgets
 * and version counter as every other change, and are saved as one revision by `assistant`. A
 * batch the parser refuses is sent back once with the refusals; refused again, nothing is changed
 * and nothing is charged.
 *
 * What is charged is what the message's calls used at Kie, marked up (layout-assistant.ts): Kie's
 * own figure for each call that named one, the flat fallback for an answered call that named none,
 * and nothing for a call given up at its timeout unless the owner's switch says a message pays our
 * estimate of it (`LAYOUT_ASSISTANT_CHARGES_GIVEN_UP_CALLS`). Never more than the ceiling the hold was asked with, the
 * message's worst case; a hold smaller than the charge is made up from the balance by the ledger.
 * A message that changes nothing because no model could be read, or because its batch was refused
 * twice, or because the layout moved on meanwhile, is not charged. One whose batch was refused
 * and which then answered in words is: both calls were answered.
 *
 * A message is known by its key. A repeat of one that already changed the layout comes from a
 * page that never heard the answer, with the version it had before: so a message made for an
 * older version is first asked after at the ledger, and only a key the ledger does not know is
 * told that the layout has moved on.
 */

type Refusal = {
  ok: false;
  status: 400 | 402 | 404 | 409 | 410 | 413 | 422 | 500 | 502 | 503;
  body: { error: string; code: string } & Record<string, unknown>;
};
export type LayoutAssistantServiceResult = ({ ok: true; status: 200; body: LayoutAssistantAnswer } | Refusal) & {
  /**
   * A model was asked and the message was charged nothing: no writer answered, its batch was
   * refused twice, the layout moved on, or it failed. Each call may be billed to us by Kie all the
   * same, so the route counts these against an allowance of their own. Not part of the answer.
   */
  unpaidAsk?: true;
  /**
   * How many calls were given up at their timeout, whatever became of the message: Kie may write
   * such a call on and bill it. The route counts them against an allowance of their own. Not part
   * of the answer.
   */
  abandonedCalls?: number;
  /** Asked for a repeat only (`repeatOnly`), and the ledger has no message under this key. Not an answer. */
  notARepeat?: true;
};

export interface LayoutAssistantServiceDependencies {
  readLayoutProject?: typeof readLayoutProject;
  findLandedLayoutBatch?: typeof findLandedLayoutBatch;
  editLayoutWithOps?: typeof editLayoutWithOps;
  ask?: LayoutAssistantAskFunction;
  /** Null where the ledger cannot settle by use, or the price is not set: the message is refused unasked. */
  usage?: LayoutAssistantUsage | null;
  pricing?: LayoutAssistantPricing | null;
  now?: () => number;
  /** Waits between two tries of a settle. */
  wait?: (ms: number) => Promise<void>;
  /** Whether a charged message pays for its given-up calls: `LAYOUT_ASSISTANT_CHARGES_GIVEN_UP_CALLS` unless given. */
  chargeGivenUpCalls?: boolean;
}

/** How long one message may take, every call included; the route's own limit is above it. */
export const LAYOUT_ASSISTANT_BUDGET_MS = LAYOUT_ASSISTANT_LIMITS.messageSeconds * 1000;
/** How long one call is waited for: the worst case of a call is this long at the fastest a writer writes. */
export const LAYOUT_ASSISTANT_CALL_MS = LAYOUT_ASSISTANT_LIMITS.callSeconds * 1000;
/** How often a settle is sent before the answer goes without a price, and how long is waited before the second and the third. */
const SETTLE_TRIES = 3;
const SETTLE_PAUSES_MS = [250, 1_000];
/** No call is begun with less than this left: it could not answer. */
const MIN_CALL_MS = 5_000;

const refuse = (status: Refusal['status'], code: LayoutAssistantErrorCode | 'LAYOUT_VERSION_CONFLICT', error: string, more: Record<string, unknown> = {}): Refusal => ({
  ok: false,
  status,
  body: { error, code, ...more },
});
/**
 * What became of the message is not known here: it may be a repeat of one that was applied and
 * charged, or it failed after its change was saved. It claims nothing, and the page says so.
 */
const unknownOutcome = (): Refusal => refuse(500, 'LAYOUT_ASSISTANT_OUTCOME_UNKNOWN', UNKNOWN_WORDS);

const NOT_APPLIED_WORDS = 'I could not make that change. Nothing was changed, and this message was not charged. Try saying it another way.';
const FAILED_WORDS = 'The assistant could not answer. Nothing was changed and no credits were charged. Try again.';
const CONFLICT_WORDS = 'The layout has changed since this was asked. Nothing was changed and no credits were charged.';
/** Where what became of the message is not known: it claims nothing about the layout or the charge. */
const UNKNOWN_WORDS = 'The assistant could not answer. Try again.';

/** The earlier turns that fit beside everything else in one request, the newest kept. */
function historyThatFits(history: readonly LayoutAssistantTurn[], build: (turns: readonly LayoutAssistantTurn[]) => string, system: string): { turns: readonly LayoutAssistantTurn[]; user: string } | null {
  for (let dropped = 0; dropped <= history.length; dropped++) {
    const turns = history.slice(dropped);
    const user = build(turns);
    if (layoutAssistantPromptBytes(system, user) <= LAYOUT_ASSISTANT_LIMITS.promptBytes) return { turns, user };
  }
  return null;
}

/** What the open shot's report finds wrong in a layout the assistant has just changed. */
async function problemsOf(doc: LayoutDoc, shotId: string): Promise<LayoutAssistantProblem[]> {
  try {
    const shot = doc.scenes.some((scene) => scene.shots.some((candidate) => candidate.id === shotId)) ? shotId : doc.scenes[0]!.shots[0]!.id;
    return reportShots(doc, [shot], { hidden: await loadLayoutHidden() })
      .flatMap((report) => [...report.problems, ...report.warnings].map((problem) => ({ shotId: report.shot_id, severity: problem.severity, message: problem.message })))
      .slice(0, LAYOUT_ASSISTANT_LIMITS.problems);
  } catch (error) {
    // The change is saved: a report that cannot be made must not turn its answer into a failure.
    logBackendError('layout_assistant_report_failed', { error });
    return [];
  }
}

/** A stored answer as it is replayed: only what an answer holds, whatever the row holds. */
function replayedAnswer(stored: Record<string, unknown>, layout: LayoutProject, charge: { credits: number; remainingCredits: number | null }): LayoutAssistantAnswer {
  const outcome: LayoutAssistantOutcome = stored.outcome === 'applied' || stored.outcome === 'not_applied' ? stored.outcome : 'answered';
  const docVersion = typeof stored.docVersion === 'number' ? stored.docVersion : layout.docVersion;
  return {
    outcome,
    reply: layoutAssistantReplyText(stored.reply),
    applied: Array.isArray(stored.applied) ? stored.applied.filter((line): line is string => typeof line === 'string').map(layoutAssistantAppliedLine) : [],
    docVersion,
    // A stored answer does not carry a document. The layout as it stands is the one this change
    // left where nothing has changed it since; otherwise the page reads the layout itself.
    layout: outcome === 'applied' && layout.docVersion === docVersion ? layout : null,
    problems: [],
    // What the ledger charged, by the ledger's own word: the stored answer was written before it had.
    charge,
    replayed: true,
  };
}

export async function answerLayoutAssistantMessage({
  supabase,
  serviceClient,
  userId,
  projectId,
  body,
  idempotencyKey,
  repeatOnly = false,
  dependencies = {},
}: {
  supabase: SupabaseClient;
  serviceClient: SupabaseClient;
  userId: string;
  projectId: string;
  body: unknown;
  /** The `Idempotency-Key` header: a UUID the page made for this message and sends with every retry of it. */
  idempotencyKey: string | null;
  /**
   * Answer only if the ledger already has this message (its stored answer, or that it is still
   * being answered), and ask nobody otherwise (`notARepeat`). For the route, when an allowance is
   * used up: a creator must still be able to fetch the answer of a message they paid for.
   */
  repeatOnly?: boolean;
  dependencies?: LayoutAssistantServiceDependencies;
}): Promise<LayoutAssistantServiceResult> {
  const read = dependencies.readLayoutProject ?? readLayoutProject;
  const findLanded = dependencies.findLandedLayoutBatch ?? findLandedLayoutBatch;
  const edit = dependencies.editLayoutWithOps ?? editLayoutWithOps;
  const ask = dependencies.ask ?? askLayoutAssistantWriter;
  const usage = dependencies.usage === undefined ? LAYOUT_ASSISTANT_USAGE : dependencies.usage;
  const pricing = dependencies.pricing === undefined ? LAYOUT_ASSISTANT_PRICING : dependencies.pricing;
  const now = dependencies.now ?? (() => Date.now());
  const wait = dependencies.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const chargeGivenUpCalls = dependencies.chargeGivenUpCalls ?? LAYOUT_ASSISTANT_CHARGES_GIVEN_UP_CALLS;
  const began = now();

  const parsed = readLayoutAssistantRequest(body);
  if (!parsed.ok) return refuse(400, 'LAYOUT_ASSISTANT_REQUEST_INVALID', parsed.error);
  if (idempotencyKey === null || !LAYOUT_ASSISTANT_KEY_PATTERN.test(idempotencyKey)) {
    return refuse(400, 'LAYOUT_ASSISTANT_REQUEST_INVALID', 'An Idempotency-Key header holding a UUID is required.');
  }
  const { request } = parsed;
  if (usage === null || !isLayoutAssistantPricing(pricing)) {
    return refuse(503, 'LAYOUT_ASSISTANT_NOT_READY', 'The layout assistant is not available yet.');
  }

  const found = await read({ supabase, userId, projectId });
  if (!found.ok) return found;
  const { layout } = found.body;

  /**
   * This message's own change, where the layout's history shows it: the revision one version on
   * from the one the message was made for holds the very document its operations give. Told by
   * what the document holds, since another of the creator's messages can be answered at the same
   * time and its change is one version on and the assistant's too. Null where the history shows
   * something else and `unknown` where it could not be read: the hold then goes back either way,
   * which errs on the creator's side.
   */
  const landedChange = async (ops: readonly unknown[]): Promise<{ layout: LayoutProject; applied: string[] } | 'unknown' | null> => {
    // All of it: this is asked from the `catch` of the message, and a throw here, in the read or
    // in what is made of it, would leave that `catch` with the hold neither kept nor given back.
    try {
      const found = await findLanded({ supabase, userId, projectId, base: layout.doc, docVersion: layout.docVersion, ops });
      if (found.state === 'unknown') {
        // What says a change may have gone unpaid: its save was not answered, and neither was this.
        logBackendError('layout_assistant_landed_check_failed', { projectId, docVersion: layout.docVersion });
        return 'unknown';
      }
      if (found.state === 'absent') return null;
      const landed = {
        layout: { ...layout, docVersion: layout.docVersion + 1, doc: found.doc, summary: summarizeLayoutDoc(found.doc), updatedAt: new Date(now()).toISOString() },
        applied: found.applied,
      };
      logBackendInfo('layout_assistant_landed_change_recognised', { projectId, docVersion: layout.docVersion + 1 });
      return landed;
    } catch (error) {
      logBackendError('layout_assistant_landed_check_failed', { error });
      return 'unknown';
    }
  };

  const release = async (hold: LayoutAssistantHold, reason: string): Promise<void> => {
    try {
      await usage.release(serviceClient, hold, reason);
    } catch (error) {
      // The stale-charge job gives a pending hold back within ten minutes.
      logBackendError('layout_assistant_release_failed', { error, holdId: hold.id });
    }
  };
  type Started = { held: LayoutAssistantHold } | { ended: LayoutAssistantServiceResult };
  /**
   * Asks the ledger for the message's hold. A key it already has is answered here and holds
   * nothing: its stored answer, that it is still being answered, or that it was given back.
   */
  const start = async (): Promise<Started> => {
    let held: Awaited<ReturnType<LayoutAssistantUsage['hold']>>;
    try {
      held = await usage.hold(serviceClient, {
        userId,
        credits: layoutAssistantHoldCredits(pricing),
        idempotencyKey,
        message: request.message,
        model: LAYOUT_ASSISTANT_WRITERS[0],
      });
    } catch (error) {
      // The ledger could not be reached, or the account has no profile: nothing is held, nobody is asked.
      // Not said to have changed or charged nothing: this key may be a repeat of a message that did.
      logBackendError('layout_assistant_hold_failed', { error });
      return { ended: unknownOutcome() };
    }
    if (!held.ok) {
      if (held.reason === 'insufficient_credits') {
        return { ended: refuse(402, 'INSUFFICIENT_CREDITS', 'You are out of credits.', { requiredCredits: pricing.minimumCredits, remainingCredits: held.remainingCredits }) };
      }
      if (held.reason === 'in_progress') return { ended: refuse(409, 'LAYOUT_ASSISTANT_IN_PROGRESS', 'This message is still being answered.') };
      if (held.reason === 'pending_elsewhere') {
        // Not a lack of credits: with `creditShortfall` more, the same message would go through now.
        return {
          ended: refuse(409, 'LAYOUT_ASSISTANT_ACCOUNT_BUSY', 'Something of yours is still running. Try again when it finishes.', {
            remainingCredits: held.remainingCredits,
            creditShortfall: held.creditShortfall,
          }),
        };
      }
      if (held.reason === 'key_used') return { ended: refuse(409, 'LAYOUT_ASSISTANT_KEY_USED', 'This message was not answered and was not charged. Send it again.') };
      return { ended: refuse(400, 'LAYOUT_ASSISTANT_REQUEST_INVALID', 'An Idempotency-Key header holding a UUID is required.') };
    }
    if ('replay' in held) {
      // A key is one message to one layout: what it did to another is not this layout's answer.
      if (typeof held.replay.layoutId === 'string' && held.replay.layoutId !== projectId) {
        return { ended: refuse(409, 'LAYOUT_ASSISTANT_KEY_USED', 'This message was sent before, to another layout. Send it again.') };
      }
      return { ended: { ok: true, status: 200, body: replayedAnswer(held.replay, layout, { credits: held.chargedCredits, remainingCredits: held.remainingCredits }) } };
    }
    return { held: held.hold };
  };

  // A message made for an older version than the stored one is either new, and then the layout has
  // moved on under it, or the repeat of a message that itself moved the layout: the page that
  // sends it never heard the answer, and still has the version from before. The ledger knows which.
  const behind = layout.docVersion !== request.docVersion;
  const movedOn = (): Refusal => refuse(409, 'LAYOUT_VERSION_CONFLICT', CONFLICT_WORDS, { docVersion: layout.docVersion });
  const notARepeat = (): LayoutAssistantServiceResult => ({ ...refuse(409, 'LAYOUT_ASSISTANT_COOLING_DOWN', 'Not a repeat.'), notARepeat: true });
  if (behind || repeatOnly) {
    let known: Awaited<ReturnType<LayoutAssistantUsage['find']>>;
    try {
      known = await usage.find(serviceClient, { userId, idempotencyKey });
    } catch (error) {
      logBackendError('layout_assistant_key_lookup_failed', { error });
      return unknownOutcome();
    }
    if (known === null) return repeatOnly ? notARepeat() : movedOn();
    const repeated = await start();
    if ('ended' in repeated) return repeated.ended;
    // The ledger held for a key it had just said it knew, which it does not do: nothing of this
    // message is known to it after all. The hold goes back, and the message is a new one.
    logBackendError('layout_assistant_known_key_was_held', { holdId: repeated.held.id });
    await release(repeated.held, 'held for a key that was thought known');
    return repeatOnly ? notARepeat() : movedOn();
  }

  const groups = layoutAssistantOpGroups(layout.doc, request);
  const view = viewLayoutForAssistant(layout.doc, request.shotId, groups, await loadLayoutHidden());
  const system = buildLayoutAssistantSystemPrompt();
  const { json } = view;
  /** The message with the notes of these groups, and as many earlier turns as fit. */
  const messageWith = (given: readonly string[]) =>
    json === null
      ? null
      : historyThatFits(
          request.history,
          (turns) => buildLayoutAssistantUserPrompt({ view: { ...view, json }, docVersion: layout.docVersion, history: turns, message: request.message, groups: given }),
          system,
        );
  const fitted = messageWith(groups);
  if (fitted === null) {
    return refuse(422, 'LAYOUT_ASSISTANT_LAYOUT_TOO_LARGE', 'This layout is too large for the assistant. Change it by hand, or work in a layout with fewer subjects.');
  }

  const started = await start();
  if ('ended' in started) return started.ended;
  const hold = started.held;

  const uses: Array<LayoutAssistantCallUse & { writer: LayoutAssistantWriterId }> = [];
  let calls = 0;
  /** Calls given up at their timeout: Kie may write them on, and bill them. */
  let abandoned = 0;
  /** What the given-up calls nobody is charged for can have cost, by our estimate, in Kie credits. */
  let absorbed = 0;
  /** Asks the writers in order until one answers, within the message's calls and time. */
  const askInOrder = async (order: readonly LayoutAssistantWriterId[], user: string) => {
    for (const writer of order) {
      const left = LAYOUT_ASSISTANT_BUDGET_MS - (now() - began);
      if (calls >= LAYOUT_ASSISTANT_LIMITS.modelCalls || left < MIN_CALL_MS) return null;
      calls++;
      const timeoutMs = Math.min(LAYOUT_ASSISTANT_CALL_MS, left);
      const answered = await ask(writer, { system, user, timeoutMs });
      if (!answered.ok) {
        const named = answered.creditsConsumed ?? null;
        let countedAs = 0;
        let absorbedNow = 0;
        if (named !== null) {
          // An answer that could not be used (cut short, no text) and that Kie names a cost for: it is billed.
          const use = layoutAssistantCallUse({ writer, creditsConsumed: named, pricing });
          uses.push({ writer, ...use });
          countedAs = use.kieCredits;
        } else if (answered.failure === 'timeout') {
          // Given up, not ended: Kie may write it on and bill it, and says nothing of what. It is
          // counted for the route's allowance whatever the message's end. Whether a message that is
          // charged also pays our estimate of it is the owner's switch, and no unless they say so.
          abandoned++;
          const estimate = layoutAssistantGivenUpCallKieCredits(writer, { promptBytes: layoutAssistantPromptBytes(system, user), waitedSeconds: timeoutMs / 1000 });
          if (chargeGivenUpCalls) {
            countedAs = estimate;
            uses.push({ writer, kieCredits: countedAs, source: 'given_up' });
          } else {
            // Ours to carry, and written down as the estimate it was decided on: Kie names no figure for it.
            absorbedNow = estimate;
            absorbed += estimate;
          }
        }
        logBackendError('layout_assistant_call_failed', {
          writer,
          failure: answered.failure,
          status: answered.status,
          call: calls,
          creditsConsumed: named,
          countedAs,
          ...(absorbedNow > 0 ? { absorbedKieCredits: absorbedNow } : {}),
        });
        continue;
      }
      const use = layoutAssistantCallUse({ writer, creditsConsumed: answered.creditsConsumed, pricing });
      // The worst case rests on how fast a writer writes: one billed above it says that figure is
      // too low. (`written` and `read` are counts: the logger hides any field named for a token.)
      if (answered.creditsConsumed !== null && answered.creditsConsumed > use.kieCredits) {
        logBackendError('layout_assistant_call_above_worst_case', { writer, creditsConsumed: answered.creditsConsumed, countedAs: use.kieCredits, written: answered.outputTokens, read: answered.inputTokens });
      }
      // Kie's answers say what they used. One that does not is counted at the flat figure, and said.
      if (use.source === 'fallback') {
        logBackendError('layout_assistant_cost_not_given', { writer, read: answered.inputTokens, written: answered.outputTokens, countedAs: use.kieCredits });
      }
      uses.push({ writer, ...use });
      return answered;
    }
    return null;
  };

  /** What the route counts of an ending: the calls that were given up, and whether a model was asked for nothing. */
  const counted = (result: LayoutAssistantServiceResult, charged: boolean): LayoutAssistantServiceResult => ({
    ...result,
    ...(!charged && calls > 0 ? { unpaidAsk: true as const } : {}),
    ...(abandoned > 0 ? { abandonedCalls: abandoned } : {}),
  });
  const unpaid = (result: LayoutAssistantServiceResult): LayoutAssistantServiceResult => counted(result, false);
  const record = (outcome: string, credits: number) =>
    logBackendInfo('layout_assistant_message', {
      outcome,
      calls,
      givenUp: abandoned,
      // An estimate, in Kie credits, of the given-up calls nobody was charged for.
      ...(absorbed > 0 ? { absorbedKieCredits: absorbed } : {}),
      countedFor: uses.map((use) => use.writer),
      kieCredits: uses.reduce((sum, use) => sum + use.kieCredits, 0),
      costKnownBy: uses.map((use) => use.source),
      credits,
      afterMs: now() - began,
    });

  /** How a message that was answered ends: a change that was saved, or words alone. */
  type Ended = { kind: 'applied'; reply: string; layout: LayoutProject; applied: string[] } | { kind: 'answered'; reply: string };
  /** Every batch this message sent to be saved, with the words it came with, in order. */
  const sent: Array<{ ops: readonly unknown[]; reply: string }> = [];

  /** Settles the hold for what the message used and answers it. */
  const conclude = async (result: Ended): Promise<LayoutAssistantServiceResult> => {
    const changed = result.kind === 'applied' ? result.layout : null;
    // What the message cost. The ledger is told this as it is: it charges the hold, makes a short
    // one up from the balance of that moment, never goes above the ceiling the hold was asked
    // with, and records what went unpaid. What was charged is the ledger's to say.
    // Each call is held to its own worst case, and the calls together to the message's: they share its time.
    const cost = layoutAssistantCredits(Math.min(uses.reduce((sum, use) => sum + use.kieCredits, 0), layoutAssistantWorstKieCredits()), pricing);
    const answer = {
      outcome: (changed ? 'applied' : 'answered') as LayoutAssistantOutcome,
      reply: result.reply,
      applied: result.kind === 'applied' ? result.applied : [],
      docVersion: changed ? changed.docVersion : layout.docVersion,
      problems: changed ? await problemsOf(changed.doc, view.shotId) : [],
    };
    type Settled = { kind: 'done'; charge: NonNullable<LayoutAssistantAnswer['charge']> } | { kind: 'amount' } | { kind: 'unknown' };
    /**
     * Settles the hold for an amount. The answer is stored without its price: the ledger knows
     * that only once this has settled, and says it itself to a repeat of the message. The layout
     * it answered for is stored with it: a key is one message to one layout.
     *
     * Sent again when it fails, a few times and no more: the change is already saved, a settle the
     * ledger never heard would make it free, and a repeat of one it did hear answers the first
     * one's figures and moves nothing. It is never answered with a release, which would give the
     * message away.
     */
    const settleFor = async (credits: number): Promise<Settled> => {
      const settlement = { credits, summary: `${answer.outcome}: ${answer.reply}`, answer: { ...answer, layoutId: projectId } };
      for (let attempt = 1; attempt <= SETTLE_TRIES; attempt++) {
        // A moment between tries: a ledger that is away for a second would otherwise use all three at once.
        if (attempt > 1) await wait(SETTLE_PAUSES_MS[attempt - 2] ?? 1_000);
        try {
          const settled = await usage.settle(serviceClient, hold, settlement);
          if (settled.ok) return { kind: 'done', charge: { credits: settled.chargedCredits, remainingCredits: settled.remainingCredits } };
          if (settled.reason === 'invalid_amount') return { kind: 'amount' };
          // Final, and nothing was charged: the hold was given back before this came, or the
          // ledger has no hold of this message's. Sending it again changes nothing, and no
          // release follows it.
          logBackendError('layout_assistant_settle_refused', { reason: settled.reason, holdId: hold.id, credits });
          return { kind: 'done', charge: { credits: 0, remainingCredits: null } };
        } catch (error) {
          logBackendError('layout_assistant_settle_failed', { error, holdId: hold.id, credits, attempt });
        }
      }
      return { kind: 'unknown' };
    };
    let settled = await settleFor(cost);
    if (settled.kind === 'amount') {
      // The ledger cannot take the figure, and the hold is still out, up to the whole balance.
      // It is not left there: the message is settled for the flat figure a call with no cost is
      // counted as (not the worst case, which is wrong for the creator), never above the ceiling.
      const flat = Math.min(layoutAssistantCredits(pricing.fallbackKieCredits, pricing), layoutAssistantHoldCredits(pricing));
      logBackendError('layout_assistant_settle_amount_refused', { holdId: hold.id, credits: cost, settledFor: flat });
      settled = await settleFor(flat);
      if (settled.kind === 'amount') {
        if (changed === null) {
          // Nothing was applied, so giving the hold back gives nothing away.
          await release(hold, 'no amount could be settled, and nothing was applied');
          settled = { kind: 'done', charge: { credits: 0, remainingCredits: null } };
        } else {
          settled = { kind: 'unknown' };
        }
      }
    }
    const charge = settled.kind === 'done' ? settled.charge : null;
    // What was kept of the hold is not known here: the page says no price, the sweep of pending
    // charges gives a hold that is still pending back, and this line is what says a message may
    // have gone unpaid.
    if (charge === null) logBackendError('layout_assistant_settle_gave_up', { holdId: hold.id, credits: cost, tries: SETTLE_TRIES });
    record(answer.outcome, charge?.credits ?? cost);
    return counted({ ok: true, status: 200, body: { ...answer, layout: changed, charge } }, true);
  };

  try {
    type Round = Ended | { kind: 'refused'; raw: string; ops?: unknown[]; errors?: LayoutOpError[]; unreadable?: string } | { kind: 'asked'; raw: string; groups: string[] } | { kind: 'stop'; refusal: Refusal };
    /** One ask and what became of its answer. Null: no writer answered. */
    const round = async (order: readonly LayoutAssistantWriterId[], user: string): Promise<{ round: Round; writer: LayoutAssistantWriterId } | null> => {
      const answered = await askInOrder(order, user);
      if (answered === null) return null;
      const { writer } = answered;
      const answer = readLayoutAssistantAnswer(answered.text);
      if (!answer.ok) return { writer, round: { kind: 'refused', raw: answered.text, unreadable: answer.error } };
      if (answer.ops.length === 0) return { writer, round: { kind: 'answered', reply: answer.reply } };
      // Asked for the fields of operations the message only names: nothing beside it is applied.
      const named = layoutAssistantOpGroupsNamed(answer.ops);
      if (named.asked) return { writer, round: { kind: 'asked', raw: answered.text, groups: named.groups } };
      // What the assistant is not offered it may not send either: the studio could not show it.
      const withheld = answer.ops.flatMap((op, index): LayoutOpError[] => {
        const message = layoutAssistantWithheldWords(op);
        if (message !== null) return [{ index, op: (op as { op: string }).op, message }];
        // Nor a list of cuts for a film it was not shown the cuts of: they would be made up.
        const { op: name, filmId, cuts } = (typeof op === 'object' && op !== null ? op : {}) as { op?: unknown; filmId?: unknown; cuts?: unknown };
        const invented = name === 'set_film' && typeof filmId === 'string' && view.filmsCounted.includes(filmId) && !(Array.isArray(cuts) && cuts.length === 0);
        return invented ? [{ index, op: 'set_film', path: 'cuts', message: LAYOUT_ASSISTANT_FILM_NOT_SHOWN_WORDS }] : [];
      });
      if (withheld.length > 0) return { writer, round: { kind: 'refused', raw: answered.text, ops: answer.ops, errors: withheld } };
      const change = { supabase, serviceClient, userId, projectId, docVersion: layout.docVersion, ops: answer.ops, actor: 'assistant' as const };
      // A save that throws is a save that was not answered, like one the service says failed.
      const tryEdit = async (): Promise<Awaited<ReturnType<typeof edit>>> => {
        try {
          return await edit(change);
        } catch (error) {
          logBackendError('layout_assistant_edit_threw', { error });
          return { ok: false, kind: 'service', failure: { ok: false, status: 500, body: { error: 'Failed to save the layout.', code: 'LAYOUT_STORAGE_FAILED' } } };
        }
      };
      const unanswered = (result: Awaited<ReturnType<typeof edit>>): boolean => !result.ok && result.kind === 'service' && result.failure.status >= 500;
      sent.push({ ops: answer.ops, reply: answer.reply });
      let edited = await tryEdit();
      // A save that landed and whose answer was lost comes back as the service's failure, and
      // giving the hold back for it would give the change away. Sent once more, it is known as
      // its own repeat and answered as saved; one that had not landed is saved now.
      const firstUnanswered = unanswered(edited);
      if (firstUnanswered) edited = await tryEdit();
      // The repeat can go unanswered too, or be met by a newer version that somebody else wrote
      // after the first one landed. Given back then, the hold was the least of it: the page was
      // told the message changed nothing and to send it again, and the second sending applied the
      // change a second time. So the history is asked whether this batch is what took the layout
      // on from the version it was made for; where it is, the change is told and charged.
      if (firstUnanswered && !edited.ok && (unanswered(edited) || edited.kind === 'conflict')) {
        const landed = await landedChange(answer.ops);
        if (landed !== null && landed !== 'unknown') {
          return { writer, round: { kind: 'applied', reply: answer.reply, layout: landed.layout, applied: landed.applied.map(layoutAssistantAppliedLine) } };
        }
        // Not known is not "nothing was changed": a conflict would be answered in those words. The
        // hold goes back, and the page is told it could not be told.
        if (landed === 'unknown' && edited.kind === 'conflict') return { writer, round: { kind: 'stop', refusal: unknownOutcome() } };
      }
      if (edited.ok) return { writer, round: { kind: 'applied', reply: answer.reply, layout: edited.layout, applied: edited.applied.map(layoutAssistantAppliedLine) } };
      if (edited.kind === 'operations') return { writer, round: { kind: 'refused', raw: answered.text, ops: answer.ops, errors: edited.errors } };
      if (edited.kind === 'conflict') {
        return { writer, round: { kind: 'stop', refusal: refuse(409, 'LAYOUT_VERSION_CONFLICT', CONFLICT_WORDS, { docVersion: edited.layout.docVersion }) } };
      }
      return { writer, round: { kind: 'stop', refusal: edited.failure } };
    };

    let last = await round(LAYOUT_ASSISTANT_WRITERS, fitted.user);
    // It may ask for notes once and be corrected once, in whichever order it needs them. The calls
    // of a message are counted for all of its rounds together (`askInOrder`), so is their time.
    let given: readonly string[] = groups;
    let shown = false;
    let corrected = false;
    let refused: LayoutAssistantRefusedAnswer | null = null;
    while (last?.round.kind === 'refused' || last?.round.kind === 'asked') {
      const before: Extract<Round, { kind: 'refused' | 'asked' }> = last.round;
      const again = before.kind === 'asked' && shown;
      if (corrected && (before.kind === 'refused' || again)) break;
      // The notes of an operation sent without them come with its correction: its fields were a guess.
      const wanted = before.kind === 'asked' ? before.groups : layoutAssistantOpGroupsNamed(before.ops ?? []).groups;
      const missing = wanted.filter((group) => !given.includes(group));
      const noted = missing.length === 0 ? messageWith(given) : messageWith([...given, ...missing]);
      let next: string | null;
      if (before.kind === 'asked' && !again) {
        // Null: the notes it asked for do not fit beside the layout, and without them it could only guess.
        // The refused answer is what gives way where the message is near the limit: the round is worth more.
        const showing = (characters: number) => noted && buildLayoutAssistantShownPrompt(noted.user, before.groups.length > 0, refused && { ...refused, previousAnswer: refused.previousAnswer.slice(0, characters) });
        next = showing(Infinity);
        if (refused && next !== null && layoutAssistantPromptBytes(system, next) > LAYOUT_ASSISTANT_LIMITS.promptBytes) next = showing(500);
        shown = true;
      } else {
        refused = {
          previousAnswer: before.raw,
          errors: before.kind === 'refused' ? before.errors : undefined,
          unreadable: before.kind === 'refused' ? before.unreadable : 'It asked for the fields of more operations a second time.',
        };
        next = buildLayoutAssistantRepairPrompt({ userPrompt: (noted ?? messageWith(given) ?? fitted).user, ...refused, shown });
        corrected = true;
      }
      if (noted !== null) given = [...given, ...missing];
      if (next === null || layoutAssistantPromptBytes(system, next) > LAYOUT_ASSISTANT_LIMITS.promptBytes) break;
      // The writer that answered is asked again first.
      const { writer }: { writer: LayoutAssistantWriterId } = last;
      const answered = await round([writer, ...LAYOUT_ASSISTANT_WRITERS.filter((other) => other !== writer)], next);
      if (answered === null) break;
      last = answered;
    }

    if (last === null) {
      await release(hold, 'no writer answered');
      record('failed', 0);
      return unpaid(refuse(502, 'LAYOUT_ASSISTANT_FAILED', FAILED_WORDS));
    }
    const result = last.round;
    if (result.kind === 'stop') {
      await release(hold, `stopped: ${result.refusal.body.code}`);
      record(result.refusal.body.code, 0);
      return unpaid(result.refusal);
    }
    if (result.kind === 'refused' || result.kind === 'asked') {
      await release(hold, result.kind === 'asked' ? 'it asked for notes and did not answer with them' : 'the batch was refused twice');
      record('not_applied', 0);
      return unpaid({
        ok: true,
        status: 200,
        body: { outcome: 'not_applied', reply: NOT_APPLIED_WORDS, applied: [], docVersion: layout.docVersion, layout: null, problems: [], charge: { credits: 0, remainingCredits: null } },
      });
    }

    return await conclude(result);
  } catch (error) {
    logBackendError('layout_assistant_message_failed', { error });
    // A change may have been saved before this. Given back unasked, the hold would give it away:
    // the page is told it cannot be told, sends the message again, and is answered that it was
    // not charged. So the history is asked, as for a save that was not answered, whether a batch
    // this message sent is what took the layout on; where it is, the change is told and charged.
    for (const batch of [...sent].reverse()) {
      const landed = await landedChange(batch.ops);
      if (landed === 'unknown') break;
      if (landed === null) continue;
      try {
        return await conclude({ kind: 'applied', reply: batch.reply, layout: landed.layout, applied: landed.applied.map(layoutAssistantAppliedLine) });
      } catch (again) {
        // Not given back: the change is saved. A hold still pending goes back with the sweep of
        // pending charges, and this line is what says the message may have gone unpaid.
        logBackendError('layout_assistant_message_failed_after_landed_change', { error: again, holdId: hold.id });
        return counted(unknownOutcome(), true);
      }
    }
    // Nothing was saved, or the history could not say: the hold goes back, which errs on the
    // creator's side, and nothing is said of the layout or the charge.
    await release(hold, 'the message failed');
    return unpaid(unknownOutcome());
  }
}
