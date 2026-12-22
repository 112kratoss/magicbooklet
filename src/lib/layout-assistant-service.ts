import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError, logBackendInfo } from '@/lib/backend-logger';
import { editLayoutWithOps } from '@/lib/layout-agent-service';
import { reportShots } from '@/lib/layout-agent-view';
import {
  LAYOUT_ASSISTANT_KEY_PATTERN,
  LAYOUT_ASSISTANT_LIMITS,
  LAYOUT_ASSISTANT_PRICING,
  LAYOUT_ASSISTANT_WRITERS,
  isLayoutAssistantPricing,
  layoutAssistantAppliedLine,
  layoutAssistantCallUse,
  layoutAssistantCredits,
  layoutAssistantHoldCredits,
  layoutAssistantReplyText,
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
  buildLayoutAssistantSystemPrompt,
  buildLayoutAssistantUserPrompt,
  layoutAssistantPromptBytes,
  readLayoutAssistantAnswer,
  viewLayoutForAssistant,
} from '@/lib/layout-assistant-prompt';
import { LAYOUT_ASSISTANT_USAGE, type LayoutAssistantUsage } from '@/lib/layout-assistant-usage';
import { askLayoutAssistantWriter, type LayoutAssistantAskFunction } from '@/lib/layout-assistant-writer';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import type { LayoutOpError } from '@/lib/layout-ops';
import { readLayoutProject } from '@/lib/layout-project-service';
import type { LayoutProject } from '@/lib/layout-projects';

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
 * What is charged is what the answered calls used at Kie, marked up (layout-assistant.ts), never
 * more than was held. A message that changes nothing because no model could be read, or because
 * its batch was refused twice, or because the layout moved on meanwhile, is not charged.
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
};

export interface LayoutAssistantServiceDependencies {
  readLayoutProject?: typeof readLayoutProject;
  editLayoutWithOps?: typeof editLayoutWithOps;
  ask?: LayoutAssistantAskFunction;
  /** Null where the ledger cannot settle by use, or the price is not set: the message is refused unasked. */
  usage?: LayoutAssistantUsage | null;
  pricing?: LayoutAssistantPricing | null;
  now?: () => number;
}

/** How long one message may take, every call included; the route's own limit is above it. */
export const LAYOUT_ASSISTANT_BUDGET_MS = LAYOUT_ASSISTANT_LIMITS.messageSeconds * 1000;
/** How long one call is waited for: the worst case of a call is this long at the fastest a writer writes. */
export const LAYOUT_ASSISTANT_CALL_MS = LAYOUT_ASSISTANT_LIMITS.callSeconds * 1000;
/** How often a settle is sent before the answer goes without a price. */
const SETTLE_TRIES = 3;
/** No call is begun with less than this left: it could not answer. */
const MIN_CALL_MS = 5_000;

const refuse = (status: Refusal['status'], code: LayoutAssistantErrorCode | 'LAYOUT_VERSION_CONFLICT', error: string, more: Record<string, unknown> = {}): Refusal => ({
  ok: false,
  status,
  body: { error, code, ...more },
});

const NOT_APPLIED_WORDS = 'I could not make that change. Nothing was changed, and this message was not charged. Try saying it another way.';
const FAILED_WORDS = 'The assistant could not answer. Nothing was changed and no credits were charged. Try again.';
const CONFLICT_WORDS = 'The layout has changed since this was asked. Nothing was changed and no credits were charged.';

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
function problemsOf(doc: LayoutDoc, shotId: string): LayoutAssistantProblem[] {
  try {
    const shot = doc.scenes.some((scene) => scene.shots.some((candidate) => candidate.id === shotId)) ? shotId : doc.scenes[0]!.shots[0]!.id;
    return reportShots(doc, [shot])
      .flatMap((report) => report.problems.map((problem) => ({ shotId: report.shot_id, severity: problem.severity, message: problem.message })))
      .slice(0, LAYOUT_ASSISTANT_LIMITS.problems);
  } catch (error) {
    // The change is saved: a report that cannot be made must not turn its answer into a failure.
    logBackendError('layout_assistant_report_failed', { error });
    return [];
  }
}

/** A stored answer as it is replayed: only what an answer holds, whatever the row holds. */
function replayedAnswer(stored: Record<string, unknown>, docVersion: number, charge: { credits: number; remainingCredits: number | null }): LayoutAssistantAnswer {
  const outcome: LayoutAssistantOutcome = stored.outcome === 'applied' || stored.outcome === 'not_applied' ? stored.outcome : 'answered';
  return {
    outcome,
    reply: layoutAssistantReplyText(stored.reply),
    applied: Array.isArray(stored.applied) ? stored.applied.filter((line): line is string => typeof line === 'string').map(layoutAssistantAppliedLine) : [],
    docVersion: typeof stored.docVersion === 'number' ? stored.docVersion : docVersion,
    // The page reads the layout itself: a stored answer does not carry a document.
    layout: null,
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
  dependencies = {},
}: {
  supabase: SupabaseClient;
  serviceClient: SupabaseClient;
  userId: string;
  projectId: string;
  body: unknown;
  /** The `Idempotency-Key` header: a UUID the page made for this message and sends with every retry of it. */
  idempotencyKey: string | null;
  dependencies?: LayoutAssistantServiceDependencies;
}): Promise<LayoutAssistantServiceResult> {
  const read = dependencies.readLayoutProject ?? readLayoutProject;
  const edit = dependencies.editLayoutWithOps ?? editLayoutWithOps;
  const ask = dependencies.ask ?? askLayoutAssistantWriter;
  const usage = dependencies.usage === undefined ? LAYOUT_ASSISTANT_USAGE : dependencies.usage;
  const pricing = dependencies.pricing === undefined ? LAYOUT_ASSISTANT_PRICING : dependencies.pricing;
  const now = dependencies.now ?? (() => Date.now());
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
  if (layout.docVersion !== request.docVersion) {
    return refuse(409, 'LAYOUT_VERSION_CONFLICT', CONFLICT_WORDS, { docVersion: layout.docVersion });
  }

  const view = viewLayoutForAssistant(layout.doc, request.shotId);
  const system = buildLayoutAssistantSystemPrompt();
  const { json } = view;
  const fitted =
    json === null
      ? null
      : historyThatFits(request.history, (turns) => buildLayoutAssistantUserPrompt({ view: { ...view, json }, docVersion: layout.docVersion, history: turns, message: request.message }), system);
  if (fitted === null) {
    return refuse(422, 'LAYOUT_ASSISTANT_LAYOUT_TOO_LARGE', 'This layout is too large for the assistant. Change it by hand, or work in a layout with fewer subjects.');
  }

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
    logBackendError('layout_assistant_hold_failed', { error });
    return refuse(500, 'LAYOUT_ASSISTANT_FAILED', FAILED_WORDS);
  }
  if (!held.ok) {
    if (held.reason === 'insufficient_credits') {
      return refuse(402, 'INSUFFICIENT_CREDITS', 'You are out of credits.', { requiredCredits: pricing.minimumCredits, remainingCredits: held.remainingCredits });
    }
    if (held.reason === 'in_progress') return refuse(409, 'LAYOUT_ASSISTANT_IN_PROGRESS', 'This message is still being answered.');
    if (held.reason === 'pending_elsewhere') {
      // Not a lack of credits: with `creditShortfall` more, the same message would go through now.
      return refuse(409, 'LAYOUT_ASSISTANT_ACCOUNT_BUSY', 'Something of yours is still running. Try again when it finishes.', {
        remainingCredits: held.remainingCredits,
        creditShortfall: held.creditShortfall,
      });
    }
    if (held.reason === 'key_used') return refuse(409, 'LAYOUT_ASSISTANT_KEY_USED', 'This message was not answered and was not charged. Send it again.');
    return refuse(400, 'LAYOUT_ASSISTANT_REQUEST_INVALID', 'An Idempotency-Key header holding a UUID is required.');
  }
  if ('replay' in held) {
    return { ok: true, status: 200, body: replayedAnswer(held.replay, layout.docVersion, { credits: held.chargedCredits, remainingCredits: held.remainingCredits }) };
  }
  const { hold } = held;

  const uses: Array<LayoutAssistantCallUse & { writer: LayoutAssistantWriterId }> = [];
  let calls = 0;
  /** Asks the writers in order until one answers, within the message's calls and time. */
  const askInOrder = async (order: readonly LayoutAssistantWriterId[], user: string) => {
    for (const writer of order) {
      const left = LAYOUT_ASSISTANT_BUDGET_MS - (now() - began);
      if (calls >= LAYOUT_ASSISTANT_LIMITS.modelCalls || left < MIN_CALL_MS) return null;
      calls++;
      const answered = await ask(writer, { system, user, timeoutMs: Math.min(LAYOUT_ASSISTANT_CALL_MS, left) });
      if (!answered.ok) {
        // A call that was given up may still be written, and billed, at Kie: nobody is charged for it.
        logBackendError('layout_assistant_call_failed', { writer, failure: answered.failure, status: answered.status, call: calls });
        continue;
      }
      const use = layoutAssistantCallUse({ writer, creditsConsumed: answered.creditsConsumed, pricing });
      // The worst case rests on how fast a writer writes: one billed above it says that figure is too low.
      if (answered.creditsConsumed !== null && answered.creditsConsumed > use.kieCredits) {
        logBackendError('layout_assistant_call_above_worst_case', { writer, creditsConsumed: answered.creditsConsumed, countedAs: use.kieCredits, outputTokens: answered.outputTokens });
      }
      // Kie's answers say what they used. One that does not is counted at the flat figure, and said.
      if (use.source === 'fallback') {
        logBackendError('layout_assistant_cost_not_given', { writer, inputTokens: answered.inputTokens, outputTokens: answered.outputTokens, countedAs: use.kieCredits });
      }
      uses.push({ writer, ...use });
      return answered;
    }
    return null;
  };

  /** Marks an ending that charged nothing after a model was asked. */
  const unpaid = (result: LayoutAssistantServiceResult): LayoutAssistantServiceResult => (calls > 0 ? { ...result, unpaidAsk: true } : result);
  const release = async (reason: string): Promise<void> => {
    try {
      await usage.release(serviceClient, hold, reason);
    } catch (error) {
      // The stale-charge job gives a pending hold back within ten minutes.
      logBackendError('layout_assistant_release_failed', { error, holdId: hold.id });
    }
  };
  const record = (outcome: string, credits: number) =>
    logBackendInfo('layout_assistant_message', {
      outcome,
      calls,
      answeredBy: uses.map((use) => use.writer),
      kieCredits: uses.reduce((sum, use) => sum + use.kieCredits, 0),
      costKnownBy: uses.map((use) => use.source),
      credits,
      afterMs: now() - began,
    });

  try {
    type Round = { kind: 'applied'; reply: string; layout: LayoutProject; applied: string[] } | { kind: 'answered'; reply: string } | { kind: 'refused'; raw: string; errors?: LayoutOpError[]; unreadable?: string } | { kind: 'stop'; refusal: Refusal };
    /** One ask and what became of its answer. Null: no writer answered. */
    const round = async (order: readonly LayoutAssistantWriterId[], user: string): Promise<{ round: Round; writer: LayoutAssistantWriterId } | null> => {
      const answered = await askInOrder(order, user);
      if (answered === null) return null;
      const { writer } = answered;
      const answer = readLayoutAssistantAnswer(answered.text);
      if (!answer.ok) return { writer, round: { kind: 'refused', raw: answered.text, unreadable: answer.error } };
      if (answer.ops.length === 0) return { writer, round: { kind: 'answered', reply: answer.reply } };
      const edited = await edit({ supabase, serviceClient, userId, projectId, docVersion: layout.docVersion, ops: answer.ops, actor: 'assistant' });
      if (edited.ok) return { writer, round: { kind: 'applied', reply: answer.reply, layout: edited.layout, applied: edited.applied.map(layoutAssistantAppliedLine) } };
      if (edited.kind === 'operations') return { writer, round: { kind: 'refused', raw: answered.text, errors: edited.errors } };
      if (edited.kind === 'conflict') {
        return { writer, round: { kind: 'stop', refusal: refuse(409, 'LAYOUT_VERSION_CONFLICT', CONFLICT_WORDS, { docVersion: edited.layout.docVersion }) } };
      }
      return { writer, round: { kind: 'stop', refusal: edited.failure } };
    };

    let last = await round(LAYOUT_ASSISTANT_WRITERS, fitted.user);
    if (last?.round.kind === 'refused') {
      const repair = buildLayoutAssistantRepairPrompt({
        userPrompt: fitted.user,
        previousAnswer: last.round.raw,
        errors: last.round.errors,
        unreadable: last.round.unreadable,
      });
      // The writer that answered is asked to correct its own answer first.
      const order = [last.writer, ...LAYOUT_ASSISTANT_WRITERS.filter((writer) => writer !== last!.writer)];
      if (layoutAssistantPromptBytes(system, repair) <= LAYOUT_ASSISTANT_LIMITS.promptBytes) last = (await round(order, repair)) ?? last;
    }

    if (last === null) {
      await release('no writer answered');
      record('failed', 0);
      return unpaid(refuse(502, 'LAYOUT_ASSISTANT_FAILED', FAILED_WORDS));
    }
    const result = last.round;
    if (result.kind === 'stop') {
      await release(`stopped: ${result.refusal.body.code}`);
      record(result.refusal.body.code, 0);
      return unpaid(result.refusal);
    }
    if (result.kind === 'refused') {
      await release('the batch was refused twice');
      record('not_applied', 0);
      return unpaid({
        ok: true,
        status: 200,
        body: { outcome: 'not_applied', reply: NOT_APPLIED_WORDS, applied: [], docVersion: layout.docVersion, layout: null, problems: [], charge: { credits: 0, remainingCredits: null } },
      });
    }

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
      problems: changed ? problemsOf(changed.doc, view.shotId) : [],
    };
    let charge: LayoutAssistantAnswer['charge'] = null;
    // The answer is stored without its price: the ledger knows that only once this has settled,
    // and says it itself to a repeat of the message.
    const settlement = { credits: cost, summary: `${answer.outcome}: ${answer.reply}`, answer };
    // Sent again when it fails, a few times and no more: the change is already saved, a settle the
    // ledger never heard would make it free, and a repeat of one it did hear answers the first
    // one's figures and moves nothing. It is never answered with a release, which would give the
    // message away.
    for (let attempt = 1; attempt <= SETTLE_TRIES && charge === null; attempt++) {
      try {
        const settled = await usage.settle(serviceClient, hold, settlement);
        if (settled.ok) {
          charge = { credits: settled.chargedCredits, remainingCredits: settled.remainingCredits };
        } else {
          // Final, and nothing was charged: the hold was given back before this came, or the
          // ledger cannot charge this at all. Sending it again changes nothing, and no release
          // follows it.
          logBackendError('layout_assistant_settle_refused', { reason: settled.reason, holdId: hold.id, credits: cost });
          charge = { credits: 0, remainingCredits: null };
        }
      } catch (error) {
        logBackendError('layout_assistant_settle_failed', { error, holdId: hold.id, credits: cost, attempt });
      }
    }
    // What was kept of the hold is not known here: the page says no price, the sweep of pending
    // charges gives a hold that is still pending back, and this line is what says a message may
    // have gone unpaid.
    if (charge === null) logBackendError('layout_assistant_settle_gave_up', { holdId: hold.id, credits: cost, tries: SETTLE_TRIES });
    record(answer.outcome, charge?.credits ?? cost);
    return { ok: true, status: 200, body: { ...answer, layout: changed, charge } };
  } catch (error) {
    logBackendError('layout_assistant_message_failed', { error });
    await release('the message failed');
    return unpaid(refuse(500, 'LAYOUT_ASSISTANT_FAILED', FAILED_WORDS));
  }
}
