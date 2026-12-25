// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { LayoutOpsResult } from '@/lib/layout-agent-service';
import {
  LAYOUT_ASSISTANT_CHARGES_GIVEN_UP_CALLS,
  LAYOUT_ASSISTANT_LIMITS,
  LAYOUT_ASSISTANT_PRICING,
  isLayoutAssistantPricing,
  layoutAssistantCallWorstKieCredits,
  layoutAssistantGivenUpCallKieCredits,
  layoutAssistantHoldCredits,
  layoutAssistantWorstKieCredits,
  type LayoutAssistantWriterId,
} from '@/lib/layout-assistant';
import { layoutAssistantPromptBytes } from '@/lib/layout-assistant-prompt';
import { answerLayoutAssistantMessage, type LayoutAssistantServiceDependencies } from '@/lib/layout-assistant-service';
import { LAYOUT_ASSISTANT_USAGE, type LayoutAssistantHold, type LayoutAssistantUsage } from '@/lib/layout-assistant-usage';
import type { LayoutAssistantAsk, LayoutAssistantAskResult } from '@/lib/layout-assistant-writer';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import type { LayoutProject } from '@/lib/layout-projects';
import { buildSampleLayout } from '@/lib/layout-studio-sample-scene';

vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn(), logBackendInfo: vi.fn() }));

const USER = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const KEY = '5e500000-0000-4000-8000-000000000005';
const PRICING = { markup: 3, minimumCredits: 1, fallbackKieCredits: 2 };
const clients = { supabase: {} as SupabaseClient, serviceClient: {} as SupabaseClient };

/** A layout in storage, changed only as the real path changes one: by a batch the real parser takes. */
function storage(version = 4, doc: LayoutDoc = buildSampleLayout()) {
  const state = { doc, version, edits: [] as Array<{ actor: string; docVersion: number; ops: unknown[] }> };
  const project = (): LayoutProject => ({
    id: PROJECT,
    title: state.doc.name,
    docVersion: state.version,
    summary: { scenes: 1, shots: 1, subjects: 3 },
    createdAt: '2026-12-22T08:00:00+00:00',
    updatedAt: '2026-12-22T09:00:00+00:00',
    doc: state.doc,
  });
  const readLayoutProject = vi.fn(async () => ({ ok: true as const, status: 200 as const, body: { layout: project() } }));
  const editLayoutWithOps = vi.fn(async ({ docVersion, ops, actor }: { docVersion: number; ops: readonly unknown[]; actor: string }): Promise<LayoutOpsResult> => {
    if (docVersion !== state.version) return { ok: false, kind: 'conflict', layout: project(), lastChange: null };
    const before = state.doc;
    const applied = applyLayoutOps(before, ops);
    if (!applied.ok) return { ok: false, kind: 'operations', errors: applied.errors };
    state.doc = applied.doc;
    state.version++;
    state.edits.push({ actor, docVersion, ops: [...ops] });
    remember();
    return { ok: true, layout: project(), before, applied: applied.progress, replayed: false };
  });
  // The history: the document each version held. The real rule is asked of it (`findLandedLayoutBatch`
  // reads one revision by its version), so what the service is told is what the real one would say.
  const history = new Map<number, LayoutDoc>([[version, doc]]);
  const remember = (): void => void history.set(state.version, state.doc);
  const findLandedLayoutBatch = vi.fn(async ({ base, docVersion, ops }: { base: LayoutDoc; docVersion: number; ops: readonly unknown[] }) => {
    const applied = applyLayoutOps(base, ops);
    const next = history.get(docVersion + 1);
    if (!applied.ok || !next) return { state: 'absent' as const };
    return JSON.stringify(next) === JSON.stringify(applied.doc) ? { state: 'landed' as const, doc: applied.doc, applied: applied.progress } : { state: 'absent' as const };
  });
  return { state, history, remember, readLayoutProject, findLandedLayoutBatch, editLayoutWithOps };
}

/**
 * The ledger as pull request 1149 has it: holds the ceiling or the whole balance, charges what was
 * used up to that ceiling, from the hold and, where a short hold does not cover it, from the
 * balance of that moment; says itself what it charged, to the settle and to a repeat.
 */
function ledger(balance = 500) {
  const state = {
    balance,
    held: 0,
    ceiling: 0,
    kept: [] as number[],
    released: [] as string[],
    stored: new Map<string, { answer: Record<string, unknown>; charged: number }>(),
    running: new Set<string>(),
    used: new Set<string>(),
  };
  let key = '';
  const usage: LayoutAssistantUsage = {
    find: vi.fn(async (_client, input) => {
      if (state.running.has(input.idempotencyKey)) return 'pending' as const;
      return state.stored.has(input.idempotencyKey) || state.used.has(input.idempotencyKey) ? ('settled' as const) : null;
    }),
    hold: vi.fn(async (_client, input) => {
      const before = state.stored.get(input.idempotencyKey);
      if (before) return { ok: true as const, replay: before.answer, chargedCredits: before.charged, remainingCredits: state.balance };
      if (state.running.has(input.idempotencyKey)) return { ok: false as const, reason: 'in_progress' as const };
      if (state.used.has(input.idempotencyKey)) return { ok: false as const, reason: 'key_used' as const };
      if (state.balance < 1) return { ok: false as const, reason: 'insufficient_credits' as const, remainingCredits: state.balance };
      key = input.idempotencyKey;
      state.ceiling = input.credits;
      state.held = Math.min(input.credits, state.balance);
      state.balance -= state.held;
      return { ok: true as const, hold: { id: 'hold-1', heldCredits: state.held } };
    }),
    settle: vi.fn(async (_client, hold: LayoutAssistantHold, input) => {
      // A repeat of a settle that landed answers its figures and moves nothing.
      const before = state.stored.get(key);
      if (before) return { ok: true as const, chargedCredits: before.charged, remainingCredits: state.balance };
      const wanted = Math.min(input.credits, state.ceiling);
      const fromBalance = Math.min(Math.max(0, wanted - hold.heldCredits), state.balance);
      const charged = Math.min(wanted, hold.heldCredits) + fromBalance;
      state.balance += hold.heldCredits - Math.min(wanted, hold.heldCredits) - fromBalance;
      state.held = 0;
      state.kept.push(charged);
      state.stored.set(key, { answer: input.answer, charged });
      return { ok: true as const, chargedCredits: charged, remainingCredits: state.balance };
    }),
    release: vi.fn(async (_client, hold: LayoutAssistantHold, reason: string) => {
      state.balance += hold.heldCredits;
      state.held = 0;
      state.released.push(reason);
      state.used.add(key);
    }),
  };
  return { state, usage };
}

type Script = Array<LayoutAssistantAskResult | ((writer: LayoutAssistantWriterId, ask: LayoutAssistantAsk) => LayoutAssistantAskResult)>;
/** Models that answer what the test says, in order, and record what they were sent. */
function writers(script: Script) {
  const asked: Array<{ writer: LayoutAssistantWriterId } & LayoutAssistantAsk> = [];
  const ask = vi.fn(async (writer: LayoutAssistantWriterId, request: LayoutAssistantAsk) => {
    asked.push({ writer, ...request });
    const next = script.shift();
    if (!next) throw new Error(`a call the test did not expect, of ${writer}`);
    return typeof next === 'function' ? next(writer, request) : next;
  });
  return { ask, asked };
}

const says = (writer: LayoutAssistantWriterId, answer: unknown, creditsConsumed: number | null = 0.8): LayoutAssistantAskResult => ({
  ok: true,
  writer,
  text: typeof answer === 'string' ? answer : JSON.stringify(answer),
  creditsConsumed,
  inputTokens: 9_000,
  outputTokens: 400,
});
const fails = (writer: LayoutAssistantWriterId, failure: 'provider' | 'timeout' | 'network' | 'empty' = 'provider'): LayoutAssistantAskResult => ({ ok: false, writer, failure, status: 500 });

const TERRA = 'gpt-6-1-terra' as const;
const GEMINI = 'gemini-3.6-flash' as const;
const moveKenji = { op: 'move_entity', entityId: 'kenji', x: 4, z: 2 };
const moveNobody = { op: 'move_entity', entityId: 'june', x: 4, z: 2 };

function message(overrides: { body?: unknown; key?: string | null; dependencies?: LayoutAssistantServiceDependencies } = {}) {
  return answerLayoutAssistantMessage({
    ...clients,
    userId: USER,
    projectId: PROJECT,
    body: overrides.body ?? { message: 'Move Kenji next to Amara.', docVersion: 4, shotId: 'shot-1' },
    idempotencyKey: overrides.key === undefined ? KEY : overrides.key,
    dependencies: overrides.dependencies,
  });
}

function world(script: Script, { balance = 500, version = 4, doc }: { balance?: number; version?: number; doc?: LayoutDoc } = {}) {
  const layouts = storage(version, doc);
  const credits = ledger(balance);
  const models = writers(script);
  const dependencies: LayoutAssistantServiceDependencies = {
    readLayoutProject: layouts.readLayoutProject as unknown as LayoutAssistantServiceDependencies['readLayoutProject'],
    findLandedLayoutBatch: layouts.findLandedLayoutBatch as unknown as LayoutAssistantServiceDependencies['findLandedLayoutBatch'],
    editLayoutWithOps: layouts.editLayoutWithOps as unknown as LayoutAssistantServiceDependencies['editLayoutWithOps'],
    ask: models.ask,
    usage: credits.usage,
    pricing: PRICING,
    // The pauses between two tries of a settle are not waited out here.
    wait: vi.fn(async () => {}),
  };
  return { layouts, credits, models, dependencies };
}

beforeEach(() => vi.clearAllMocks());

describe('a message that cannot be asked', () => {
  it('is refused for its shape before anything is read', async () => {
    const { layouts, credits, models, dependencies } = world([]);
    expect(await message({ body: { message: '', docVersion: 4 }, dependencies })).toMatchObject({ status: 400, body: { code: 'LAYOUT_ASSISTANT_REQUEST_INVALID', error: 'Say what to change.' } });
    for (const key of [null, '', 'not-a-uuid', '00000000-0000-0000-0000-000000000000']) {
      expect(await message({ key, dependencies }), String(key)).toMatchObject({ status: 400, body: { code: 'LAYOUT_ASSISTANT_REQUEST_INVALID' } });
    }
    expect(layouts.readLayoutProject).not.toHaveBeenCalled();
    expect(credits.usage.hold).not.toHaveBeenCalled();
    expect(models.ask).not.toHaveBeenCalled();
  });

  it('is refused, unasked and unheld, while the price is not set or the ledger cannot settle by use', async () => {
    for (const missing of [{ pricing: null }, { usage: null }, { pricing: { ...PRICING, markup: 0.5 } }]) {
      const { layouts, credits, models, dependencies } = world([]);
      expect(await message({ dependencies: { ...dependencies, ...missing } })).toMatchObject({ status: 503, body: { code: 'LAYOUT_ASSISTANT_NOT_READY' } });
      expect(layouts.readLayoutProject).not.toHaveBeenCalled();
      expect(credits.usage.hold).not.toHaveBeenCalled();
      expect(models.ask).not.toHaveBeenCalled();
    }
  });

  // The ledger is wired; the price is the one thing missing (LAYOUT_ASSISTANT_PRICING). Skipped
  // once the owner has set it: then the service's defaults are open, and the tests above hold the rest.
  it.skipIf(isLayoutAssistantPricing(LAYOUT_ASSISTANT_PRICING))('is so with the service\'s own defaults while the price is not set, whatever else is ready', async () => {
    expect(LAYOUT_ASSISTANT_USAGE).not.toBeNull();
    const { layouts, credits, models } = world([]);
    // The real price, with a ledger and a model that would both answer.
    const result = await message({ dependencies: { readLayoutProject: layouts.readLayoutProject as never, ask: models.ask, usage: credits.usage } });
    expect(result).toEqual({ ok: false, status: 503, body: { error: 'The layout assistant is not available yet.', code: 'LAYOUT_ASSISTANT_NOT_READY' } });
    expect(layouts.readLayoutProject).not.toHaveBeenCalled();
    expect(credits.usage.hold).not.toHaveBeenCalled();
    expect(models.ask).not.toHaveBeenCalled();
  });

  it('is a conflict when the layout has moved on from what the page saved, before a credit is held', async () => {
    const { credits, models, dependencies } = world([], { version: 6 });
    expect(await message({ dependencies })).toMatchObject({ status: 409, body: { code: 'LAYOUT_VERSION_CONFLICT', docVersion: 6 } });
    expect(credits.usage.hold).not.toHaveBeenCalled();
    expect(models.ask).not.toHaveBeenCalled();
  });

  it('passes on what the layout\'s own read refuses', async () => {
    const { credits, dependencies } = world([]);
    dependencies.readLayoutProject = vi.fn(async () => ({ ok: false as const, status: 404 as const, body: { error: 'Layout not found.', code: 'LAYOUT_NOT_FOUND' as const } })) as never;
    expect(await message({ dependencies })).toMatchObject({ status: 404, body: { code: 'LAYOUT_NOT_FOUND' } });
    expect(credits.usage.hold).not.toHaveBeenCalled();
  });

  it('is the assistant\'s own failure, not a bare one, when the ledger cannot be reached for the hold, and claims nothing about a charge', async () => {
    const { layouts, models, dependencies } = world([]);
    dependencies.usage = { ...dependencies.usage!, hold: vi.fn(async () => { throw new Error('the database is away'); }) };
    // This key may be a repeat of a message that was answered and charged: nothing is said of that.
    expect(await message({ dependencies })).toEqual({ ok: false, status: 500, body: { error: 'The assistant could not answer. Try again.', code: 'LAYOUT_ASSISTANT_OUTCOME_UNKNOWN' } });
    expect(models.ask).not.toHaveBeenCalled();
    expect(layouts.state.version).toBe(4);
  });

  it('says that something else is still running, not that credits are short, when a short hold is refused beside it', async () => {
    const { models, dependencies } = world([]);
    dependencies.usage = {
      ...dependencies.usage!,
      hold: vi.fn(async () => ({ ok: false as const, reason: 'pending_elsewhere' as const, remainingCredits: 12, creditShortfall: 99 })),
    };
    // With how many more credits would let it through now, for the page to offer.
    expect(await message({ dependencies })).toEqual({
      ok: false,
      status: 409,
      body: { error: 'Something of yours is still running. Try again when it finishes.', code: 'LAYOUT_ASSISTANT_ACCOUNT_BUSY', remainingCredits: 12, creditShortfall: 99 },
    });
    expect(models.ask).not.toHaveBeenCalled();
  });

  it('opens the way to more credits for an account with none, and asks nobody', async () => {
    const { models, dependencies } = world([], { balance: 0 });
    expect(await message({ dependencies })).toMatchObject({ status: 402, body: { code: 'INSUFFICIENT_CREDITS', requiredCredits: 1, remainingCredits: 0 } });
    expect(models.ask).not.toHaveBeenCalled();
  });
});

describe('a message that changes the layout', () => {
  it('holds the worst case, asks the first writer once, applies its operations as the assistant\'s and charges what was used', async () => {
    const { layouts, credits, models, dependencies } = world([says(TERRA, { reply: 'Kenji is beside Amara now.', ops: [moveKenji] }, 0.74)]);
    const result = await message({ dependencies });

    expect(result.status).toBe(200);
    if (!result.ok) throw new Error('refused');
    expect(result.body).toMatchObject({ outcome: 'applied', reply: 'Kenji is beside Amara now.', docVersion: 5, charge: { credits: 3, remainingCredits: 497 } });
    expect(result.body.applied).toHaveLength(1);
    expect(result.body.replayed).toBeUndefined();
    // The changed layout rides with the answer, for the page to take as one step of Undo.
    const kenji = result.body.layout!.doc.scenes[0].entities.find((entity) => entity.id === 'kenji')!;
    expect(kenji.transform.position).toMatchObject({ x: 4, z: 2 });
    expect(layouts.state.edits).toEqual([{ actor: 'assistant', docVersion: 4, ops: [moveKenji] }]);

    // What was set aside is the most a message can cost; what is kept is what it used, marked up.
    expect(credits.usage.hold).toHaveBeenCalledWith(clients.serviceClient, expect.objectContaining({ userId: USER, credits: layoutAssistantHoldCredits(PRICING), idempotencyKey: KEY, message: 'Move Kenji next to Amara.' }));
    expect(credits.state).toMatchObject({ balance: 497, held: 0, kept: [3], released: [] });

    expect(models.asked).toHaveLength(1);
    const [asked] = models.asked;
    expect(asked.writer).toBe(TERRA);
    expect(asked.system).toContain('You are the layout assistant in Layout Studio');
    expect(asked.user).toContain('LAYOUT (data, at version 4)');
    expect(asked.user).toContain('"label":"KENJI"');
    expect(asked.user).toContain('REQUEST\nopen shot: shot-1, in scene scene-1\nMove Kenji next to Amara.\n\nEND OF REQUEST.');
  });

  it('is told who is hidden behind something, before its change and after', async () => {
    const doc = applyLayoutOps(createLayoutDoc({ name: 'Jetty' }), [
      { op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.woman', x: 0, z: 0, label: 'Ana' },
      { op: 'add_entity', sceneId: 'sc1', entityId: 'screen', assetId: 'prim.wall', x: 0, z: 2 },
      { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.4, z: 6, lookAt: { x: 0, y: 1, z: 0 }, focalLengthMm: 35 } },
    ]);
    if (!doc.ok) throw new Error(JSON.stringify(doc.errors));
    const { dependencies, models } = world([says(TERRA, { reply: 'Brighter.', ops: [{ op: 'move_entity', entityId: 'ana', x: 0.1, z: 0 }] })], { doc: doc.doc });
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(models.asked[0].user).toMatch(/PROBLEMS: Ana is hidden by Wall segment \(screen\) for the whole shot/u);
    expect(result.body.problems).toEqual([{ shotId: 'sh1', severity: 'error', message: expect.stringMatching(/^Ana is hidden by Wall segment \(screen\)/u) }]);
  });

  it('says what the open shot\'s report finds wrong after the change', async () => {
    // Amara sent far from the camera: whatever the open shot's report makes of it comes back.
    const { dependencies } = world([says(TERRA, { reply: 'Moved.', ops: [{ op: 'move_entity', entityId: 'amara', x: 400, z: 400 }] })]);
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(result.body.outcome).toBe('applied');
    for (const problem of result.body.problems) expect(problem).toMatchObject({ shotId: 'shot-1', severity: expect.any(String), message: expect.any(String) });
    expect(result.body.problems.length).toBeLessThanOrEqual(8);
    // Advice is said as well as what is wrong: 400 m away is off the street's floor.
    expect(result.body.problems).toContainEqual({ shotId: 'shot-1', severity: 'warning', message: expect.stringContaining('off the floor of City street') });
  });

  it('refuses a new list of cuts for a film whose cuts the message only counted, and takes one for the film it was shown', async () => {
    const cuts = Array.from({ length: 40 }, (_, index) => ({ shotId: 'shot-1', fromS: index / 8, toS: (index + 1) / 8, in: { kind: 'fade', s: 0.05 }, speed: [{ atS: index / 8, rate: 0.5 }, { atS: (index + 1) / 8, rate: 0.75 }] }));
    const made = applyLayoutOps(buildSampleLayout(), ['one', 'two', 'three'].map((filmId) => ({ op: 'set_film', filmId, cuts })));
    if (!made.ok) throw new Error(JSON.stringify(made.errors));
    const short = (filmId: string) => ({ op: 'set_film', filmId, cuts: [{ shotId: 'shot-1', toS: 2 }] });
    const { dependencies, layouts, models } = world([says(TERRA, { reply: 'Shorter.', ops: [short('three')] }), says(TERRA, { reply: 'Shorter.', ops: [short('one')] })], { doc: made.doc });
    const result = await message({ body: { message: 'Make cut 3 of the film shorter.', docVersion: 4, shotId: 'shot-1' }, dependencies });
    if (!result.ok) throw new Error('refused');
    expect(models.asked[0]!.user).toContain('The cuts of two, three are counted (cut_count) and not shown');
    expect(models.asked[1]!.user).toContain('This film has more cuts than were shown here');
    expect(models.asked[1]!.user).toContain('Or they open one of the shots of the film and ask again.');
    expect(layouts.state.edits.map((edit) => edit.ops)).toEqual([[short('one')]]);
    expect(layouts.state.doc.films!.map((film) => film.cuts.length)).toEqual([1, 40, 40]);
  });

  it('stores an answer to replay without the document', async () => {
    const { credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    await message({ dependencies });
    const stored = credits.state.stored.get(KEY)!.answer;
    expect(stored).toMatchObject({ outcome: 'applied', reply: 'Done.', docVersion: 5 });
    expect(stored).not.toHaveProperty('layout');
    // Nor its price: the ledger knows that only once this is settled, and says it itself.
    expect(stored).not.toHaveProperty('charge');
    expect(JSON.stringify(stored).length).toBeLessThan(2_000);
  });

  it('answers a repeat of an applied message from the ledger: nobody asked, nothing applied or charged again', async () => {
    const { layouts, credits, models, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    await message({ dependencies });
    // The page did not hear the answer and sends the message again, as it was: the same key, and
    // the version it had (4). It cannot know the layout is at 5 now. (Money review of 1153: sent
    // with a 5 the page could not have, this test passed while the real repeat was answered 409
    // "nothing was changed and no credits were charged".)
    const again = await message({ dependencies });
    if (!again.ok) throw new Error(`refused: ${JSON.stringify(again.body)}`);
    expect(again.body).toMatchObject({ outcome: 'applied', reply: 'Done.', docVersion: 5, replayed: true, charge: { credits: 3, remainingCredits: 497 } });
    // The layout as that change left it comes with it, since nothing has changed it since.
    expect(again.body.layout).toMatchObject({ id: PROJECT, docVersion: 5 });
    expect(again.unpaidAsk).toBeUndefined();
    expect(models.asked).toHaveLength(1);
    expect(layouts.state.edits).toHaveLength(1);
    expect(credits.state.kept).toEqual([3]);
    expect(credits.usage.settle).toHaveBeenCalledTimes(1);
  });

  it('answers a repeat of a message it is still settling as still being answered, not as a layout that moved', async () => {
    const { layouts, credits, models, dependencies } = world([], { version: 5 });
    // The first request saved its change (the layout is at 5) and has not settled yet.
    credits.state.running.add(KEY);
    expect(await message({ dependencies })).toMatchObject({ status: 409, body: { code: 'LAYOUT_ASSISTANT_IN_PROGRESS' } });
    expect(models.ask).not.toHaveBeenCalled();
    expect(layouts.state.edits).toHaveLength(0);
  });

  it('still refuses a new message made for an older version, before anything is held', async () => {
    const { credits, models, dependencies } = world([], { version: 5 });
    expect(await message({ dependencies })).toMatchObject({ status: 409, body: { code: 'LAYOUT_VERSION_CONFLICT', docVersion: 5 } });
    expect(credits.usage.hold).not.toHaveBeenCalled();
    expect(models.ask).not.toHaveBeenCalled();
  });

  it('does not answer a key with what it did to another layout', async () => {
    const { credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    await message({ dependencies });
    const elsewhere = await answerLayoutAssistantMessage({
      ...clients,
      userId: USER,
      projectId: '33333333-3333-4333-8333-333333333333',
      body: { message: 'Move Kenji next to Amara.', docVersion: 4, shotId: 'shot-1' },
      idempotencyKey: KEY,
      dependencies,
    });
    expect(elsewhere).toMatchObject({ status: 409, body: { code: 'LAYOUT_ASSISTANT_KEY_USED' } });
    expect(credits.state.kept).toEqual([3]);
  });

  it('tells the ledger what the message cost, and says what the ledger charged: a balance smaller than the price is all that is taken', async () => {
    const { credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] }, 2.4)], { balance: 2 });
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    // 2.4 Kie credits at 3 is 8; the account had 2.
    expect(result.body.charge).toEqual({ credits: 2, remainingCredits: 0 });
    expect(credits.state.kept).toEqual([2]);
    // The ledger is told what the message cost, not what could be kept of it: it is the one that
    // caps, and that records what a short balance left unpaid.
    expect(credits.usage.settle).toHaveBeenCalledWith(clients.serviceClient, { id: 'hold-1', heldCredits: 2 }, expect.objectContaining({ credits: 8 }));
    // A repeat, sent as the first was, is told what the ledger charged, by the ledger.
    const again = await message({ dependencies });
    if (!again.ok) throw new Error(`refused: ${JSON.stringify(again.body)}`);
    expect(again.body).toMatchObject({ replayed: true, charge: { credits: 2, remainingCredits: 0 } });
  });

  it('charges a short hold in full when the balance has grown by the time it settles', async () => {
    const { credits, dependencies } = world(
      [
        () => {
          // Credits bought while the model was writing.
          credits.state.balance += 10;
          return says(TERRA, { reply: 'Done.', ops: [moveKenji] }, 2.4);
        },
      ],
      { balance: 2 },
    );
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    // Held 2 of a price of 8: the other 6 come from the balance of that moment, and the answer says 8.
    expect(result.body.charge).toEqual({ credits: 8, remainingCredits: 4 });
    expect(credits.state.kept).toEqual([8]);
  });

  it('asks the ledger for its worst case as the ceiling no settle of the message goes above', async () => {
    const { credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] }, 90_000)]);
    await message({ dependencies });
    expect(vi.mocked(credits.usage.hold).mock.calls[0][1].credits).toBe(layoutAssistantHoldCredits(PRICING));
    // A figure no call can have used is counted at the call's worst case, which is under the ceiling.
    expect(credits.state.kept[0]).toBeLessThanOrEqual(layoutAssistantHoldCredits(PRICING));
  });

  it('charges a figure no call can have used as the call\'s worst case, not as given', async () => {
    const { credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] }, 90_000)]);
    await message({ dependencies });
    expect(credits.state.kept).toEqual([Math.ceil(layoutAssistantCallWorstKieCredits(TERRA) * 3)]);
  });

  it('counts a call whose answer gives no figure at the owner\'s flat one, and says so in the log', async () => {
    const { logBackendError } = await import('@/lib/backend-logger');
    const { credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] }, null)]);
    await message({ dependencies });
    // 2 Kie credits flat, at 3.
    expect(credits.state.kept).toEqual([6]);
    expect(logBackendError).toHaveBeenCalledWith('layout_assistant_cost_not_given', expect.objectContaining({ writer: TERRA, countedAs: 2 }));
  });

  it('adds a message\'s calls up before it rounds, once', async () => {
    // Two calls of 0.2 Kie credits at 3: 1.2, which is 2 credits, not 1 and 1.
    const { credits, dependencies } = world([says(TERRA, { reply: 'Moved June.', ops: [moveNobody] }, 0.2), says(TERRA, { reply: 'Moved Kenji.', ops: [moveKenji] }, 0.2)]);
    await message({ dependencies });
    expect(credits.state.kept).toEqual([2]);
  });

  it('sends a settle that failed again, which the ledger answers without charging twice', async () => {
    const { credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    const settle = credits.usage.settle;
    let tries = 0;
    credits.usage.settle = vi.fn(async (...args: Parameters<typeof settle>) => {
      if (++tries === 1) throw new Error('the ledger did not answer');
      return settle(...args);
    });
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(result.body).toMatchObject({ outcome: 'applied', charge: { credits: 3, remainingCredits: 497 } });
    expect(credits.usage.settle).toHaveBeenCalledTimes(2);
    // The same settle both times.
    expect(vi.mocked(credits.usage.settle).mock.calls[1]).toEqual(vi.mocked(credits.usage.settle).mock.calls[0]);
    expect(credits.state.kept).toEqual([3]);
  });

  it('answers the change with no price when the ledger never confirmed one', async () => {
    const { layouts, credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    credits.usage.settle = vi.fn(async () => {
      throw new Error('the ledger is away');
    });
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    // The change is saved and is answered as saved.
    expect(result.body).toMatchObject({ outcome: 'applied', docVersion: 5, charge: null });
    expect(layouts.state.version).toBe(5);
    // A few tries, and an end: then the message is answered, and the log says it may be unpaid.
    expect(credits.usage.settle).toHaveBeenCalledTimes(3);
    // A moment before the second and a longer one before the third: an outage of a second does not use all three.
    expect(vi.mocked(dependencies.wait!).mock.calls).toEqual([[250], [1_000]]);
    expect(credits.usage.release).not.toHaveBeenCalled();
    const { logBackendError } = await import('@/lib/backend-logger');
    expect(logBackendError).toHaveBeenCalledWith('layout_assistant_settle_gave_up', expect.objectContaining({ holdId: 'hold-1', credits: 3, tries: 3 }));
  });

  it('takes a settle the ledger will never apply as final: one settle, no release, and the answer says the message was free', async () => {
    const { logBackendError } = await import('@/lib/backend-logger');
    for (const reason of ['already_refunded', 'no_hold'] as const) {
      const { layouts, credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
      credits.usage.settle = vi.fn(async () => ({ ok: false as const, reason }));
      const result = await message({ dependencies });
      if (!result.ok) throw new Error('refused');
      expect(result.body, reason).toMatchObject({ outcome: 'applied', docVersion: 5, charge: { credits: 0, remainingCredits: null } });
      expect(layouts.state.version).toBe(5);
      expect(credits.usage.settle, reason).toHaveBeenCalledTimes(1);
      expect(credits.usage.release, reason).not.toHaveBeenCalled();
      expect(logBackendError).toHaveBeenCalledWith('layout_assistant_settle_refused', expect.objectContaining({ reason, holdId: 'hold-1' }));
    }
  });
});

describe('a message answered in words', () => {
  it('changes nothing and is charged by use', async () => {
    const { layouts, credits, dependencies } = world([says(TERRA, { reply: 'Amara walks 6.5 m in the shot.', ops: [] }, 0.2)]);
    const result = await message({ body: { message: 'How far does Amara walk?', docVersion: 4 }, dependencies });
    if (!result.ok) throw new Error('refused');
    expect(result.body).toEqual({ outcome: 'answered', reply: 'Amara walks 6.5 m in the shot.', applied: [], docVersion: 4, problems: [], layout: null, charge: { credits: 1, remainingCredits: 499 } });
    expect(layouts.editLayoutWithOps).not.toHaveBeenCalled();
    expect(credits.state.kept).toEqual([1]);
  });
});

describe('what a message can cost is bounded by time', () => {
  it('waits 45 seconds for a call, and no longer than the message has left', async () => {
    let clock = 0;
    const { models, dependencies } = world([
      () => {
        clock += 45_000;
        return fails(TERRA, 'timeout');
      },
      () => {
        clock += 30_000;
        return says(GEMINI, { reply: 'Moved June.', ops: [moveNobody] });
      },
      // The correction goes to the writer that answered, with what is left of the message's 90 s.
      says(GEMINI, { reply: 'Done.', ops: [moveKenji] }),
    ]);
    dependencies.now = () => clock;
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(result.body.outcome).toBe('applied');
    expect(models.asked.map((ask) => ask.timeoutMs)).toEqual([45_000, 45_000, 15_000]);
  });

  it('asks nobody once the message is out of time, and counts that as an ask nobody paid for', async () => {
    let clock = 0;
    const { models, dependencies } = world([
      () => {
        clock += 45_000;
        return fails(TERRA, 'timeout');
      },
      () => {
        clock += 43_000;
        return fails(GEMINI, 'timeout');
      },
    ]);
    dependencies.now = () => clock;
    expect(await message({ dependencies })).toMatchObject({ status: 502, unpaidAsk: true });
    expect(models.asked.map((ask) => ask.timeoutMs)).toEqual([45_000, 45_000]);
  });

  it('charges calls that each stayed under their own worst case as no more than the message\'s, since they share its time', async () => {
    // Two calls of Gemini at its worst (11.54 each) are 23.09, under the message's 36.045: charged as given.
    const each = layoutAssistantCallWorstKieCredits(GEMINI);
    const { credits, dependencies } = world([
      fails(TERRA),
      says(GEMINI, { reply: 'Moved June.', ops: [moveNobody] }, each),
      says(GEMINI, { reply: 'Done.', ops: [moveKenji] }, each),
    ]);
    await message({ dependencies });
    expect(credits.state.kept).toEqual([Math.ceil(2 * each * 3)]);
    expect(credits.state.kept[0]).toBeLessThanOrEqual(layoutAssistantHoldCredits(PRICING));
  });

  it('says in the log when a call was billed above what the worst case allows a call', async () => {
    const { logBackendError } = await import('@/lib/backend-logger');
    const { dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] }, 90)]);
    await message({ dependencies });
    expect(logBackendError).toHaveBeenCalledWith(
      'layout_assistant_call_above_worst_case',
      expect.objectContaining({ writer: TERRA, creditsConsumed: 90, countedAs: layoutAssistantCallWorstKieCredits(TERRA) }),
    );
  });
});

describe('a message that asked a model and charged nothing', () => {
  it('is marked for the route, whichever way it ended', async () => {
    // No writer answered.
    expect((await message({ dependencies: world([fails(TERRA), fails(GEMINI)]).dependencies })).unpaidAsk).toBe(true);
    // The batch was refused twice.
    const refused = world([says(TERRA, { reply: 'x', ops: [moveNobody] }), says(TERRA, { reply: 'x', ops: [moveNobody] })]);
    expect((await message({ dependencies: refused.dependencies })).unpaidAsk).toBe(true);
    // It failed after asking.
    const thrown = world([
      () => {
        throw new Error('the unforeseen');
      },
    ]);
    expect(await message({ dependencies: thrown.dependencies })).toMatchObject({ status: 500, unpaidAsk: true });
  });

  it('is not marked when it was charged, when it only answered in words, or when nobody was asked', async () => {
    const applied = await message({ dependencies: world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]).dependencies });
    expect(applied).toMatchObject({ status: 200 });
    expect(applied.unpaidAsk).toBeUndefined();
    const words = await message({ dependencies: world([says(TERRA, { reply: 'Kenji is by the door.', ops: [] })]).dependencies });
    expect(words.unpaidAsk).toBeUndefined();
    // Refused before the first call: out of credits, a stale version, a bad request.
    expect((await message({ dependencies: world([], { balance: 0 }).dependencies })).unpaidAsk).toBeUndefined();
    expect((await message({ dependencies: world([], { version: 9 }).dependencies })).unpaidAsk).toBeUndefined();
    expect((await message({ body: { message: '', docVersion: 4 }, dependencies: world([]).dependencies })).unpaidAsk).toBeUndefined();
  });
});

describe('a repeat asked for through a cool-down', () => {
  const repeat = (dependencies: LayoutAssistantServiceDependencies, body?: unknown) =>
    answerLayoutAssistantMessage({
      ...clients,
      userId: USER,
      projectId: PROJECT,
      body: body ?? { message: 'Move Kenji next to Amara.', docVersion: 4, shotId: 'shot-1' },
      idempotencyKey: KEY,
      repeatOnly: true,
      dependencies,
    });

  it('is answered from the ledger when the message was answered before, applied or in words', async () => {
    const applied = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    await message({ dependencies: applied.dependencies });
    expect(await repeat(applied.dependencies)).toMatchObject({ status: 200, body: { outcome: 'applied', replayed: true, docVersion: 5, charge: { credits: 3 } } });
    const words = world([says(TERRA, { reply: 'Kenji is by the door.', ops: [] })]);
    await message({ dependencies: words.dependencies });
    expect(await repeat(words.dependencies)).toMatchObject({ status: 200, body: { outcome: 'answered', replayed: true, reply: 'Kenji is by the door.' } });
    expect(applied.models.asked).toHaveLength(1);
    expect(words.models.asked).toHaveLength(1);
  });

  it('asks nobody and holds nothing for a message the ledger does not have, and says it is not a repeat', async () => {
    const { layouts, credits, models, dependencies } = world([]);
    expect(await repeat(dependencies)).toMatchObject({ ok: false, notARepeat: true });
    expect(credits.usage.hold).not.toHaveBeenCalled();
    expect(models.ask).not.toHaveBeenCalled();
    expect(layouts.state.edits).toHaveLength(0);
  });

  it('is still closed while the price is not set, and still only for the caller\'s own layout', async () => {
    const { dependencies } = world([]);
    expect(await repeat({ ...dependencies, pricing: null })).toMatchObject({ status: 503 });
    const refusal = { ok: false as const, status: 404 as const, body: { error: 'Layout not found', code: 'LAYOUT_NOT_FOUND' } };
    expect(await repeat({ ...dependencies, readLayoutProject: vi.fn(async () => refusal) as never })).toEqual(refusal);
  });
});

describe('a ledger that cannot say whether it knows a key', () => {
  it('ends a message made for an older version without a claim about the layout or the charge', async () => {
    const { credits, models, dependencies } = world([], { version: 5 });
    credits.usage.find = vi.fn(async () => {
      throw new Error('the database is away');
    });
    expect(await message({ dependencies })).toEqual({ ok: false, status: 500, body: { error: 'The assistant could not answer. Try again.', code: 'LAYOUT_ASSISTANT_OUTCOME_UNKNOWN' } });
    expect(credits.usage.hold).not.toHaveBeenCalled();
    expect(models.ask).not.toHaveBeenCalled();
  });

  it('is not asked at all for a message made for the stored version: the hold itself knows a repeat', async () => {
    const { credits, dependencies } = world([says(TERRA, { reply: 'Kenji is by the door.', ops: [] })]);
    await message({ dependencies });
    expect(credits.usage.find).not.toHaveBeenCalled();
  });
});

describe('a settle the ledger refuses for its amount', () => {
  // The hold is out, up to the whole balance, and stays out until the ten-minute sweep if the
  // message stops here; and the change it made is then free.
  const refuseFirst = (credits: ReturnType<typeof ledger>, times: number) => {
    const settle = credits.usage.settle;
    let tries = 0;
    credits.usage.settle = vi.fn(async (...args: Parameters<typeof settle>) => (++tries <= times ? { ok: false as const, reason: 'invalid_amount' as const } : settle(...args)));
  };

  it('is settled again for the flat figure, so the hold does not stay out and the change is not free', async () => {
    const { layouts, credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    refuseFirst(credits, 1);
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(layouts.state.version).toBe(5);
    expect(credits.usage.settle).toHaveBeenCalledTimes(2);
    // The flat figure a call with no cost is counted as (2 Kie credits here), marked up: never the worst case.
    expect(vi.mocked(credits.usage.settle).mock.calls[1][2].credits).toBe(6);
    expect(result.body.charge).toEqual({ credits: 6, remainingCredits: 494 });
    expect(credits.state).toMatchObject({ held: 0, kept: [6], released: [] });
    const { logBackendError } = await import('@/lib/backend-logger');
    expect(logBackendError).toHaveBeenCalledWith('layout_assistant_settle_amount_refused', expect.objectContaining({ holdId: 'hold-1', credits: 3, settledFor: 6 }));
  });

  it('never settles for more than the message\'s ceiling, whatever the flat figure is', async () => {
    const { credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    dependencies.pricing = { markup: 3, minimumCredits: 1, fallbackKieCredits: 1_000 };
    refuseFirst(credits, 1);
    await message({ dependencies });
    expect(vi.mocked(credits.usage.settle).mock.calls[1][2].credits).toBe(layoutAssistantHoldCredits(dependencies.pricing));
  });

  it('gives the hold back where nothing was applied and no amount is taken', async () => {
    const { layouts, credits, dependencies } = world([says(TERRA, { reply: 'Kenji is by the door.', ops: [] })]);
    refuseFirst(credits, 2);
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(result.body).toMatchObject({ outcome: 'answered', reply: 'Kenji is by the door.', charge: { credits: 0, remainingCredits: null } });
    expect(layouts.state.version).toBe(4);
    expect(credits.state).toMatchObject({ balance: 500, held: 0, kept: [], released: ['no amount could be settled, and nothing was applied'] });
  });

  it('says loudly, and gives nothing away by a refund, where the change was applied and no amount is taken', async () => {
    const { credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    refuseFirst(credits, 2);
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(result.body).toMatchObject({ outcome: 'applied', docVersion: 5, charge: null });
    expect(credits.usage.release).not.toHaveBeenCalled();
    const { logBackendError } = await import('@/lib/backend-logger');
    expect(logBackendError).toHaveBeenCalledWith('layout_assistant_settle_gave_up', expect.objectContaining({ holdId: 'hold-1' }));
  });
});

describe('a shot the assistant makes', () => {
  // Withheld until the studio could open another shot (page review of 1153): it can since the film strip.
  it('reaches the layout as any other change does', async () => {
    const { layouts, dependencies } = world([
      says(TERRA, { reply: 'Added a close-up.', ops: [{ op: 'create_shot', sceneId: 'scene-1', shotId: 'closeup', copyCameraFrom: 'shot-1' }] }),
    ]);
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(result.body).toMatchObject({ outcome: 'applied', reply: 'Added a close-up.' });
    expect(layouts.editLayoutWithOps).toHaveBeenCalledTimes(1);
  });
});

describe('a save whose answer was lost', () => {
  // Money review of 1153, nit 1: the save landed, its answer did not come back, the hold was
  // given back and the page was told nothing had changed.
  it('is sent once more, and what the layout service then says is what the message is', async () => {
    const { layouts, credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    const real = layouts.editLayoutWithOps;
    let tries = 0;
    dependencies.editLayoutWithOps = vi.fn(async (input: Parameters<typeof real>[0]) => {
      if (++tries === 1) {
        // It landed, and its answer was lost.
        await real(input);
        return { ok: false as const, kind: 'service' as const, failure: { ok: false as const, status: 500 as const, body: { error: 'Could not save the layout', code: 'LAYOUT_SAVE_FAILED' } } };
      }
      // The layout service knows its own repeat: the same batch from the same version is answered as saved.
      return { ok: true as const, layout: (await layouts.readLayoutProject()).body.layout, applied: ['Moved KENJI'], replayed: true };
    }) as never;
    const result = await message({ dependencies });
    if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.body)}`);
    expect(result.body).toMatchObject({ outcome: 'applied', docVersion: 5 });
    expect(tries).toBe(2);
    expect(layouts.state.edits).toHaveLength(1);
    expect(credits.state.kept).toEqual([3]);
    expect(credits.state.released).toEqual([]);
  });

  // Review of the whole feature, 2026-12-24: the repeat can fail too. The hold was given back, the
  // page was told the message changed nothing, and sending it again applied the change twice.
  const failure = { ok: false as const, kind: 'service' as const, failure: { ok: false as const, status: 500 as const, body: { error: 'Could not save the layout', code: 'LAYOUT_SAVE_FAILED' } } };

  it('is told and charged as applied when the repeat fails as well and the history holds the change', async () => {
    const { layouts, credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    const real = layouts.editLayoutWithOps;
    let tries = 0;
    dependencies.editLayoutWithOps = vi.fn(async (input: Parameters<typeof real>[0]) => {
      // The first lands and its answer is lost; the second is not answered either.
      if (++tries === 1) await real(input);
      return failure;
    }) as never;
    const result = await message({ dependencies });
    if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.body)}`);
    expect(result.body).toMatchObject({ outcome: 'applied', docVersion: 5 });
    expect(result.body.layout).toMatchObject({ docVersion: 5, doc: layouts.state.doc });
    // What changed is told, as for any applied message.
    expect(result.body.applied.length).toBeGreaterThan(0);
    expect(layouts.state.edits).toHaveLength(1);
    expect(credits.state.kept).toEqual([3]);
    expect(credits.state.released).toEqual([]);
  });

  it('is told and charged as applied when the repeat meets a newer version that somebody wrote after it landed', async () => {
    const { layouts, credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    const real = layouts.editLayoutWithOps;
    let tries = 0;
    dependencies.editLayoutWithOps = vi.fn(async (input: Parameters<typeof real>[0]) => {
      if (++tries === 1) {
        await real(input);
        // An agent saves version 6 before the repeat arrives.
        await real({ ...input, docVersion: 5, ops: [{ op: 'set_label', entityId: 'amara', label: 'A' }], actor: 'agent' });
        return failure;
      }
      return real(input);
    }) as never;
    const result = await message({ dependencies });
    if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.body)}`);
    // What this message did, at the version it made: the page hears of the agent's 6 by its own way.
    expect(result.body).toMatchObject({ outcome: 'applied', docVersion: 5 });
    expect(credits.state.kept).toEqual([3]);
    expect(credits.state.released).toEqual([]);
  });

  it("is not charged for another message's change, which is one version on and the assistant's too", async () => {
    // Two of a creator's messages can be answered at once (two tabs). The other one's save lands
    // as version 5 by the assistant while both tries of this one fail: nothing of this one is there.
    const { layouts, credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    const real = layouts.editLayoutWithOps;
    let tries = 0;
    dependencies.editLayoutWithOps = vi.fn(async (input: Parameters<typeof real>[0]) => {
      if (++tries === 1) await real({ ...input, ops: [{ op: 'set_label', entityId: 'amara', label: 'Other message' }] });
      return failure;
    }) as never;
    expect(await message({ dependencies })).toMatchObject({ status: 500, unpaidAsk: true });
    expect(layouts.state.edits).toEqual([expect.objectContaining({ actor: 'assistant', docVersion: 4 })]);
    expect(credits.state.kept).toEqual([]);
    expect(credits.state.released).toHaveLength(1);
  });

  it('gives the hold back when both tries failed and the layout stands where it stood, or the history cannot be read', async () => {
    const untouched = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    untouched.dependencies.editLayoutWithOps = vi.fn(async () => failure) as never;
    expect(await message({ dependencies: untouched.dependencies })).toMatchObject({ status: 500, unpaidAsk: true });
    expect(untouched.credits.state.released).toHaveLength(1);

    // Not known is not landed: the hold goes back, which errs on the creator's side.
    const unread = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    const real = unread.layouts.editLayoutWithOps;
    let tries = 0;
    unread.dependencies.editLayoutWithOps = vi.fn(async (input: Parameters<typeof real>[0]) => {
      if (++tries === 1) await real(input);
      return failure;
    }) as never;
    unread.dependencies.findLandedLayoutBatch = vi.fn(async () => ({ state: 'unknown' as const })) as never;
    expect(await message({ dependencies: unread.dependencies })).toMatchObject({ status: 500, unpaidAsk: true });
    expect(unread.credits.state.released).toHaveLength(1);
    expect(unread.credits.state.kept).toEqual([]);
  });

  it('says it cannot tell, and not that nothing changed, when the repeat is met by a newer version and the history cannot be read', async () => {
    const { layouts, credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    const real = layouts.editLayoutWithOps;
    let tries = 0;
    dependencies.editLayoutWithOps = vi.fn(async (input: Parameters<typeof real>[0]) => {
      if (++tries === 1) {
        await real(input);
        await real({ ...input, docVersion: 5, ops: [{ op: 'set_label', entityId: 'amara', label: 'A' }], actor: 'agent' });
        return failure;
      }
      return real(input);
    }) as never;
    dependencies.findLandedLayoutBatch = vi.fn(async () => ({ state: 'unknown' as const })) as never;
    const result = await message({ dependencies });
    expect(result).toMatchObject({ ok: false, status: 500, body: { code: 'LAYOUT_ASSISTANT_OUTCOME_UNKNOWN' } });
    expect(credits.state.kept).toEqual([]);
    expect(credits.state.released).toHaveLength(1);
  });

  it('answers a conflict as one where somebody else wrote the next version and the first try did not land', async () => {
    const { layouts, credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    const real = layouts.editLayoutWithOps;
    let tries = 0;
    dependencies.editLayoutWithOps = vi.fn(async (input: Parameters<typeof real>[0]) => {
      if (++tries === 1) {
        // The first try never arrives; an agent writes version 5 meanwhile.
        await real({ ...input, ops: [{ op: 'set_label', entityId: 'amara', label: 'A' }], actor: 'agent' });
        return failure;
      }
      return real(input);
    }) as never;
    expect(await message({ dependencies })).toMatchObject({ ok: false, status: 409, body: { code: 'LAYOUT_VERSION_CONFLICT' } });
    expect(credits.state.kept).toEqual([]);
    expect(credits.state.released).toHaveLength(1);
  });

  it('takes a save that throws as a save that was not answered', async () => {
    const { layouts, credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    const real = layouts.editLayoutWithOps;
    let tries = 0;
    dependencies.editLayoutWithOps = vi.fn(async (input: Parameters<typeof real>[0]) => {
      if (++tries === 1) {
        await real(input);
        throw new Error('socket hang up');
      }
      // The layout service knows its own repeat.
      return { ok: true as const, layout: (await layouts.readLayoutProject()).body.layout, applied: ['Moved KENJI'], replayed: true };
    }) as never;
    const result = await message({ dependencies });
    if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.body)}`);
    expect(result.body).toMatchObject({ outcome: 'applied', docVersion: 5 });
    expect(credits.state.kept).toEqual([3]);
  });

  it('is not sent again for a refusal the layout service means: that ends the message', async () => {
    const { credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    dependencies.editLayoutWithOps = vi.fn(async () => ({
      ok: false as const,
      kind: 'service' as const,
      failure: { ok: false as const, status: 413 as const, body: { error: 'The layout is too large', code: 'LAYOUT_TOO_LARGE' } },
    })) as never;
    expect(await message({ dependencies })).toMatchObject({ status: 413, unpaidAsk: true });
    expect(dependencies.editLayoutWithOps).toHaveBeenCalledTimes(1);
    expect(credits.state.released).toHaveLength(1);
  });
});

describe('a call that was given up', () => {
  // Money review of 1153: Terra times out, Gemini answers, the message is charged for Gemini's
  // call alone and Terra's, which Kie may still write and bill, was counted nowhere.
  // The owner's switch (`LAYOUT_ASSISTANT_CHARGES_GIVEN_UP_CALLS`), off by their word of
  // 2026-12-22: the creator pays for the calls that answered, and the given-up one is counted
  // for its allowance.
  it('is counted and not charged, by the owner\'s "We absorb it": the message costs what the call that answered used', async () => {
    expect(LAYOUT_ASSISTANT_CHARGES_GIVEN_UP_CALLS).toBe(false);
    const { credits, models, dependencies } = world([fails(TERRA, 'timeout'), says(GEMINI, { reply: 'Done.', ops: [moveKenji] }, 0.5)]);
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(result.body.outcome).toBe('applied');
    expect(result.abandonedCalls).toBe(1);
    expect(result.unpaidAsk).toBeUndefined();
    // 0.5 Kie credits at three times, rounded up.
    expect(credits.state.kept).toEqual([2]);
    expect(result.body.charge).toEqual({ credits: 2, remainingCredits: 498 });
    // What we absorbed is written down, as the estimate the owner decided on: the call's line and the message's.
    const { logBackendError, logBackendInfo } = await import('@/lib/backend-logger');
    const absorbed = layoutAssistantGivenUpCallKieCredits(TERRA, { promptBytes: layoutAssistantPromptBytes(models.asked[0].system, models.asked[0].user), waitedSeconds: 45 });
    expect(absorbed).toBeGreaterThan(3);
    expect(logBackendError).toHaveBeenCalledWith('layout_assistant_call_failed', expect.objectContaining({ writer: TERRA, failure: 'timeout', countedAs: 0, absorbedKieCredits: absorbed }));
    expect(logBackendInfo).toHaveBeenCalledWith('layout_assistant_message', expect.objectContaining({ givenUp: 1, absorbedKieCredits: absorbed, kieCredits: 0.5, credits: 2 }));
  });

  it('with the switch on is charged to the message at what it can have cost in the time it was waited for, and counted', async () => {
    const { credits, models, dependencies } = world([fails(TERRA, 'timeout'), says(GEMINI, { reply: 'Done.', ops: [moveKenji] }, 0.5)]);
    dependencies.chargeGivenUpCalls = true;
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(result.body.outcome).toBe('applied');
    expect(result.abandonedCalls).toBe(1);
    expect(result.unpaidAsk).toBeUndefined();
    const prompt = layoutAssistantPromptBytes(models.asked[0].system, models.asked[0].user);
    const givenUp = layoutAssistantGivenUpCallKieCredits(TERRA, { promptBytes: prompt, waitedSeconds: 45 });
    // The request as it was sent, read at Terra's price, and 45 s of writing at 250 tokens a second.
    expect(givenUp).toBeCloseTo((prompt * 60 + 45 * 250 * 300) / 1e6, 10);
    expect(credits.state.kept).toEqual([Math.ceil((0.5 + givenUp) * 3)]);
  });

  it('is counted when the message ends unpaid too, and charged to nobody', async () => {
    const { credits, dependencies } = world([fails(TERRA, 'timeout'), fails(GEMINI, 'timeout')]);
    expect(await message({ dependencies })).toMatchObject({ status: 502, unpaidAsk: true, abandonedCalls: 2 });
    expect(credits.state.kept).toEqual([]);
  });

  it('is not a call Kie refused or one that never reached it: those are neither counted nor charged', async () => {
    const { credits, dependencies } = world([fails(TERRA, 'provider'), says(GEMINI, { reply: 'Done.', ops: [moveKenji] }, 0.5)]);
    const result = await message({ dependencies });
    expect(result.abandonedCalls).toBeUndefined();
    expect(credits.state.kept).toEqual([2]);
  });

  it('that Kie did name a cost for (an answer cut short) is charged that, and not counted as given up', async () => {
    const { credits, dependencies } = world([{ ...fails(TERRA, 'empty'), creditsConsumed: 1.8 }, says(GEMINI, { reply: 'Done.', ops: [moveKenji] }, 0.5)]);
    const result = await message({ dependencies });
    expect(result.abandonedCalls).toBeUndefined();
    expect(credits.state.kept).toEqual([Math.ceil((1.8 + 0.5) * 3)]);
  });

  it('never takes a message above its own worst case, whatever its calls add up to', async () => {
    // Four calls that each cost their own worst (a figure no call can have used is counted as
    // that): two cut short, two answered. 7.695 + 11.5425 twice over is 38.475, and the calls of
    // one message share its 90 s, so the message's own 36.045 is what it is charged as.
    const { credits, dependencies } = world([
      { ...fails(TERRA, 'empty'), creditsConsumed: 90 },
      says(GEMINI, { reply: 'Moved June.', ops: [moveNobody] }, 90),
      { ...fails(GEMINI, 'empty'), creditsConsumed: 90 },
      says(TERRA, { reply: 'Done.', ops: [moveKenji] }, 90),
    ]);
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(2 * layoutAssistantCallWorstKieCredits(TERRA) + 2 * layoutAssistantCallWorstKieCredits(GEMINI)).toBeGreaterThan(layoutAssistantWorstKieCredits());
    expect(credits.state.kept).toEqual([layoutAssistantHoldCredits(PRICING)]);
    expect(credits.state.kept[0]).toBe(Math.ceil(layoutAssistantWorstKieCredits() * 3));
  });
});

describe('a writer that fails', () => {
  it('is followed by the other, and a call Kie refused costs nothing: only the one that answered is charged', async () => {
    const { credits, models, dependencies } = world([fails(TERRA, 'provider'), says(GEMINI, { reply: 'Done.', ops: [moveKenji] }, 0.5)]);
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(result.body.outcome).toBe('applied');
    expect(models.asked.map((ask) => ask.writer)).toEqual([TERRA, GEMINI]);
    // The same request went to both.
    expect(models.asked[1].user).toBe(models.asked[0].user);
    expect(credits.state.kept).toEqual([2]);
  });

  it('with the other failing too, changes nothing, gives the hold back and says so', async () => {
    const { layouts, credits, models, dependencies } = world([fails(TERRA), fails(GEMINI, 'empty')]);
    expect(await message({ dependencies })).toMatchObject({
      status: 502,
      body: { code: 'LAYOUT_ASSISTANT_FAILED', error: 'The assistant could not answer. Nothing was changed and no credits were charged. Try again.' },
      unpaidAsk: true,
    });
    expect(models.asked).toHaveLength(2);
    expect(layouts.state.version).toBe(4);
    expect(credits.state).toMatchObject({ balance: 500, kept: [], released: ['no writer answered'] });
  });

  it('by throwing gives the hold back too', async () => {
    const { credits, dependencies } = world([
      () => {
        throw new Error('boom');
      },
    ]);
    // Whether a change was saved before it threw is not known here: the words claim nothing.
    expect(await message({ dependencies })).toMatchObject({ status: 500, body: { error: 'The assistant could not answer. Try again.', code: 'LAYOUT_ASSISTANT_OUTCOME_UNKNOWN' } });
    expect(credits.state).toMatchObject({ balance: 500, kept: [] });
    expect(credits.state.released).toHaveLength(1);
  });
});

describe('a batch the parser refuses', () => {
  it('is sent back once with what was refused, to the writer that wrote it, and both calls are charged', async () => {
    const { layouts, credits, models, dependencies } = world([
      says(TERRA, { reply: 'Moved June.', ops: [moveNobody] }, 0.8),
      says(TERRA, { reply: 'Moved Kenji.', ops: [moveKenji] }, 0.9),
    ]);
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(result.body).toMatchObject({ outcome: 'applied', reply: 'Moved Kenji.', docVersion: 5 });
    expect(models.asked.map((ask) => ask.writer)).toEqual([TERRA, TERRA]);
    const repair = models.asked[1].user;
    expect(repair.startsWith(models.asked[0].user)).toBe(true);
    expect(repair).toContain('IT WAS NOT APPLIED. Nothing changed. What was refused:');
    expect(repair).toContain('- operation 1 (move_entity)');
    expect(repair).toContain('"entityId":"june"');
    // Only the corrected batch reached the layout: 1.7 Kie credits at 3.
    expect(layouts.state.edits).toHaveLength(1);
    expect(credits.state.kept).toEqual([6]);
  });

  it('refused again changes nothing and costs nothing, and says so in our words', async () => {
    const { layouts, credits, models, dependencies } = world([
      says(TERRA, { reply: 'Moved June.', ops: [moveNobody] }),
      says(TERRA, { reply: 'Moved June again.', ops: [moveNobody] }),
    ]);
    const result = await message({ dependencies });
    expect(result).toEqual({
      ok: true,
      status: 200,
      body: {
        outcome: 'not_applied',
        reply: 'I could not make that change. Nothing was changed, and this message was not charged. Try saying it another way.',
        applied: [],
        docVersion: 4,
        layout: null,
        problems: [],
        charge: { credits: 0, remainingCredits: null },
      },
      // Two calls were made and nobody paid: the route counts it against the allowance for those.
      unpaidAsk: true,
    });
    expect(models.asked).toHaveLength(2);
    expect(layouts.state.version).toBe(4);
    expect(credits.state).toMatchObject({ balance: 500, kept: [], released: ['the batch was refused twice'] });
  });

  it('may be answered the second time in words: then that is the answer', async () => {
    const { credits, dependencies } = world([
      says(TERRA, { reply: 'Moved June.', ops: [moveNobody] }, 0.5),
      says(TERRA, { reply: 'There is nobody called June in this layout.', ops: [] }, 0.5),
    ]);
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(result.body).toMatchObject({ outcome: 'answered', reply: 'There is nobody called June in this layout.', docVersion: 4, layout: null });
    expect(credits.state.kept).toEqual([3]);
  });

  it('is what an unreadable answer is, too', async () => {
    const { models, dependencies } = world([says(TERRA, 'Sure! I moved Kenji for you.'), says(TERRA, { reply: 'Moved Kenji.', ops: [moveKenji] })]);
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(result.body.outcome).toBe('applied');
    expect(models.asked[1].user).toContain('IT WAS NOT APPLIED: It was not JSON. Nothing changed.');
    expect(models.asked[1].user).toContain('Sure! I moved Kenji for you.');
  });

  it('asks a model four times at the very most, whatever fails', async () => {
    const { credits, models, dependencies } = world([
      fails(TERRA),
      says(GEMINI, { reply: 'Moved June.', ops: [moveNobody] }),
      // The correction is asked of the writer that answered, then of the other.
      fails(GEMINI),
      says(TERRA, { reply: 'Moved June.', ops: [moveNobody] }),
    ]);
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(result.body.outcome).toBe('not_applied');
    expect(models.asked.map((ask) => ask.writer)).toEqual([TERRA, GEMINI, GEMINI, TERRA]);
    expect(credits.state.kept).toEqual([]);
  });

  it('keeps its first answer\'s refusal when no writer answers the correction', async () => {
    const { credits, models, dependencies } = world([says(TERRA, { reply: 'Moved June.', ops: [moveNobody] }), fails(TERRA), fails(GEMINI)]);
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(result.body.outcome).toBe('not_applied');
    expect(models.asked).toHaveLength(3);
    expect(credits.state.balance).toBe(500);
  });
});

describe('an operation whose fields the message only names', () => {
  const show = (names: unknown) => ({ op: 'show_operations', names });
  const jab = { op: 'perform_fight', shotId: 'shot-1', beats: [{ atS: 1.5, by: 'kenji', on: 'amara', move: 'jab', outcome: 'lands' }] };

  it('is given with them when the model asks, and nothing sent beside the asking is applied', async () => {
    const { layouts, credits, models, dependencies } = world([
      says(TERRA, { reply: '', ops: [moveKenji, show(['perform_fight'])] }, 0.8),
      says(TERRA, { reply: 'Kenji lands a jab.', ops: [jab] }, 0.9),
    ]);
    const result = await message({ dependencies });
    if (!result.ok) throw new Error('refused');
    expect(result.body).toMatchObject({ outcome: 'applied', reply: 'Kenji lands a jab.' });
    const [first, second] = models.asked;
    expect(first!.user).not.toContain('NOTES (more operations');
    expect(second!.user.startsWith('NOTES (more operations, written as in OPERATIONS)\nperform_fight(')).toBe(true);
    expect(second!.user).toContain(first!.user);
    expect(second!.user).toContain('They are in NOTES. Answer now, in the same form: show_operations cannot be sent again.');
    expect(second!.system).toBe(first!.system);
    expect(layouts.state.edits.map((edit) => edit.ops)).toEqual([[jab]]);
    // Both calls were answered: 1.7 Kie credits at 3.
    expect(credits.state.kept).toEqual([6]);
  });

  it('leaves the answer its one correction, before the notes or after them', async () => {
    const early = { ...jab, beats: [{ ...jab.beats[0]!, atS: 0.1 }] };
    const guess = { op: 'perform_fight', shotId: 'shot-1', hits: 3 };
    for (const answers of [[show(['perform_fight']), early, jab], [moveNobody, show(['perform_fight']), jab]]) {
      const { layouts, credits, models, dependencies } = world(answers.map((op) => says(TERRA, { reply: 'Kenji lands a jab.', ops: [op] }, 0.8)));
      const result = await message({ dependencies });
      if (!result.ok) throw new Error('refused');
      expect(result.body).toMatchObject({ outcome: 'applied' });
      expect(models.asked).toHaveLength(3);
      expect(models.asked[2]!.user).toContain('perform_fight(');
      // Whichever came first, the one that was refused and why are before it as it writes the last.
      const refused = answers[0] === moveNobody ? moveNobody : early;
      expect(models.asked[2]!.user).toContain(JSON.stringify(refused).slice(1, -1));
      expect(models.asked[2]!.user).toMatch(/IT WAS NOT APPLIED\. Nothing changed\. What was refused:\n- operation 1 \(\w+\)/u);
      expect(layouts.state.edits.at(-1)!.ops).toEqual([jab]);
      // Three calls answered: 2.4 Kie credits at 3.
      expect(credits.state.kept).toEqual([8]);
    }
    // One correction, and not a second.
    const twice = world([show(['perform_fight']), early, guess, jab].map((op) => says(TERRA, { reply: 'x', ops: [op] })));
    expect(await message({ dependencies: twice.dependencies })).toMatchObject({ ok: true, body: { outcome: 'not_applied', charge: { credits: 0 } } });
    expect(twice.models.asked).toHaveLength(3);
    expect(twice.models.asked[2]!.user).toContain('show_operations cannot be sent again.');
  });

  it('keeps the round where the refused answer would take the message past its limit', async () => {
    const was = LAYOUT_ASSISTANT_LIMITS.promptBytes;
    const limits = LAYOUT_ASSISTANT_LIMITS as { promptBytes: number };
    const { models, dependencies } = world([
      says(TERRA, { reply: 'नमस्ते '.repeat(3_000), ops: [moveNobody] }),
      // The first two rounds fit, and the limit comes down to what the third takes without the long answer.
      () => {
        limits.promptBytes = layoutAssistantPromptBytes(models.asked[0]!.system, models.asked[0]!.user) + 6_000;
        return says(TERRA, { reply: 'x', ops: [show(['perform_fight'])] });
      },
      says(TERRA, { reply: 'Kenji lands a jab.', ops: [jab] }),
    ]);
    try {
      expect(await message({ dependencies })).toMatchObject({ ok: true, body: { outcome: 'applied' } });
      expect(models.asked).toHaveLength(3);
      expect(models.asked[2]!.user).toContain('What was refused:');
    } finally {
      limits.promptBytes = was;
    }
  });

  it('is found by a loose asking too', async () => {
    for (const op of [{ op: 'show_operations', names: 'perform_fight, stage_routine' }, { op: 'show_operations', name: 'perform_fight' }, show(['fight'])]) {
      const { models, dependencies } = world([says(TERRA, { reply: 'x', ops: [op] }), says(TERRA, { reply: 'Done.', ops: [jab] })]);
      expect(await message({ dependencies })).toMatchObject({ ok: true, body: { outcome: 'applied' } });
      expect(models.asked[1]!.user).toContain('perform_fight(shotId');
    }
  });

  it('is asked for once: asked for again it is corrected, and one that only asks changes nothing and costs nothing', async () => {
    const { layouts, credits, models, dependencies } = world([show(['perform_fight']), show(['stage_routine']), show(['stage_routine'])].map((op) => says(TERRA, { reply: 'x', ops: [op] })));
    const result = await message({ dependencies });
    expect(result).toMatchObject({ ok: true, body: { outcome: 'not_applied', charge: { credits: 0 } }, unpaidAsk: true });
    expect(models.asked).toHaveLength(3);
    expect(models.asked[2]!.user).toContain('IT WAS NOT APPLIED: It asked for the fields of more operations a second time.');
    expect(layouts.state.edits).toEqual([]);
    expect(credits.state).toMatchObject({ balance: 500, released: ['it asked for notes and did not answer with them'] });
  });

  it('that is no operation is said to be none, whatever was sent as its name', async () => {
    for (const names of [['fly_a_dragon'], 'move_entity', [{}], undefined, ['constructor']]) {
      const { models, dependencies } = world([says(TERRA, { reply: 'x', ops: [show(names)] }), says(TERRA, { reply: 'Moved Kenji.', ops: [moveKenji] })]);
      const result = await message({ dependencies });
      expect(result).toMatchObject({ ok: true, body: { outcome: 'applied' } });
      expect(models.asked[1]!.user).toContain('None of those is under MORE OPERATIONS');
      expect(models.asked[1]!.user).not.toContain('NOTES (more operations');
    }
  });

  it('comes with its correction when the model guessed them', async () => {
    const { models, dependencies } = world([says(TERRA, { reply: 'x', ops: [{ op: 'perform_fight', shotId: 'shot-1', hits: 3 }] }), says(TERRA, { reply: 'Done.', ops: [jab] })]);
    const result = await message({ dependencies });
    expect(result).toMatchObject({ ok: true, body: { outcome: 'applied' } });
    expect(models.asked[1]!.user.startsWith('NOTES (more operations')).toBe(true);
    expect(models.asked[1]!.user).toContain('IT WAS NOT APPLIED. Nothing changed. What was refused:');
  });

  it('is in the first message where the request or the layout is about it, so nothing is asked twice', async () => {
    const { models, dependencies } = world([says(TERRA, { reply: 'Kenji lands a jab.', ops: [jab] })]);
    expect(await message({ dependencies, body: { message: 'Have Kenji punch Amara.', docVersion: 4, shotId: 'shot-1' } })).toMatchObject({ ok: true, body: { outcome: 'applied' } });
    expect(models.asked).toHaveLength(1);
    expect(models.asked[0]!.user.startsWith('NOTES (more operations')).toBe(true);
  });

  it('never makes more than four calls of a message', async () => {
    const { credits, models, dependencies } = world([fails(TERRA), says(GEMINI, { reply: 'x', ops: [show(['perform_fight'])] }), fails(GEMINI), says(TERRA, { reply: 'x', ops: [moveNobody] })]);
    expect(await message({ dependencies })).toMatchObject({ ok: true, body: { outcome: 'not_applied' } });
    expect(models.asked.map((ask) => ask.writer)).toEqual([TERRA, GEMINI, GEMINI, TERRA]);
    expect(credits.state.kept).toEqual([]);
  });
});

describe('a layout that moves on while a model is asked', () => {
  it('is not changed by the answer: a conflict, and the hold given back', async () => {
    const { layouts, credits, dependencies } = world([
      () => {
        // An agent saved while the model was writing.
        layouts.state.version = 5;
        return says(TERRA, { reply: 'Done.', ops: [moveKenji] });
      },
    ]);
    expect(await message({ dependencies })).toMatchObject({ status: 409, body: { code: 'LAYOUT_VERSION_CONFLICT', docVersion: 5 } });
    expect(layouts.state.edits).toEqual([]);
    expect(credits.state).toMatchObject({ balance: 500, kept: [] });
  });

  it('passes on a refusal of the save itself, uncharged', async () => {
    const { credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    dependencies.editLayoutWithOps = vi.fn(async () => ({
      ok: false as const,
      kind: 'service' as const,
      failure: { ok: false as const, status: 413 as const, body: { error: 'The layout is too large.', code: 'LAYOUT_TOO_LARGE' as const } },
    })) as never;
    expect(await message({ dependencies })).toMatchObject({ status: 413, body: { code: 'LAYOUT_TOO_LARGE' } });
    expect(credits.state).toMatchObject({ balance: 500, kept: [] });
  });
});

describe('a message whose key was used', () => {
  it('is refused while its first is being answered, and for good once that was given back', async () => {
    const { credits, models, dependencies } = world([]);
    credits.state.running.add(KEY);
    expect(await message({ dependencies })).toMatchObject({ status: 409, body: { code: 'LAYOUT_ASSISTANT_IN_PROGRESS' } });
    credits.state.running.clear();
    credits.state.used.add(KEY);
    expect(await message({ dependencies })).toMatchObject({ status: 409, body: { code: 'LAYOUT_ASSISTANT_KEY_USED' } });
    expect(models.ask).not.toHaveBeenCalled();
  });
});

describe('a long conversation', () => {
  it('loses its oldest turns before a request grows past what one may be', async () => {
    // A layout with a few hundred marks, eight turns of a thousand four-byte characters and a
    // message of two thousand: more than one request holds.
    let doc: LayoutDoc = buildSampleLayout();
    for (let person = 0; person < 10; person++) {
      const x = 20 + person * 2;
      const applied = applyLayoutOps(doc, [
        { op: 'add_entity', sceneId: 'scene-1', entityId: `extra${person}`, assetId: 'person.man', x, z: 0 },
        {
          op: 'set_marks',
          shotId: 'shot-1',
          entityId: `extra${person}`,
          // Each leg bends through five points, which is most of what a mark is in the view.
          marks: Array.from({ length: 10 }, (_, index) => ({
            time: index * 0.6,
            x,
            z: index * 0.25,
            gait: 'walk',
            ...(index > 0 ? { via: Array.from({ length: 5 }, (_unused, point) => ({ x: x + 0.011 * (point + 1), z: (index - 1) * 0.25 + 0.041 * (point + 1) })) } : {}),
          })),
        },
      ]);
      if (!applied.ok) throw new Error(JSON.stringify(applied.errors));
      doc = applied.doc;
    }
    const { models, dependencies } = world([says(TERRA, { reply: 'Ok.', ops: [] })], { doc });
    const history = Array.from({ length: 8 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', text: `${index}${'🎬'.repeat(999)}` }));
    const result = await message({ body: { message: '🎬'.repeat(2_000), docVersion: 4, history }, dependencies });
    expect(result.status).toBe(200);
    const { system, user } = models.asked[0];
    // The layout came whole, marks and all: it is the conversation that gave way.
    expect(user).toContain('"mark_id":"extra9.m10"');
    expect(new TextEncoder().encode(system).length + new TextEncoder().encode(user).length).toBeLessThanOrEqual(72_000);
    // The newest turn is still there; the oldest is not.
    expect(user).toContain('you: 7🎬');
    expect(user).not.toContain('creator: 0🎬');
  });
});

// Left open by the review of the whole feature (2026-12-24): where something throws after the
// change was saved, the hold was given back without the history being asked whether it had landed.
describe('a message that fails after its change was saved', () => {
  /** The ledger does not answer the first settle, and the pause before the second one throws. */
  const failsAfterTheSave = (dependencies: LayoutAssistantServiceDependencies, usage: LayoutAssistantUsage): void => {
    const settle = usage.settle;
    let settles = 0;
    usage.settle = vi.fn(async (...input: Parameters<typeof settle>) => {
      if (++settles === 1) throw new Error('the ledger did not answer');
      return settle(...input);
    });
    let pauses = 0;
    dependencies.wait = vi.fn(async () => {
      if (++pauses === 1) throw new Error('the pause was cut short');
    });
  };

  it('is told and charged as applied where the history holds the change', async () => {
    const { layouts, credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    failsAfterTheSave(dependencies, credits.usage);
    const result = await message({ dependencies });
    if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.body)}`);
    expect(result.body).toMatchObject({ outcome: 'applied', reply: 'Done.', docVersion: 5, applied: ['Moved kenji'], charge: { credits: 3 } });
    expect(result.body.layout).toMatchObject({ docVersion: 5 });
    // Applied once, charged once, and nothing given back: given back, the change was free, and the
    // page was told to send the message again.
    expect(layouts.state.edits).toHaveLength(1);
    expect(layouts.findLandedLayoutBatch).toHaveBeenCalledTimes(1);
    expect(credits.state.kept).toEqual([3]);
    expect(credits.state.released).toEqual([]);
    expect(result).not.toHaveProperty('unpaidAsk');
    // A repeat of the message is answered from the ledger with what the first one did.
    const again = await message({ body: { message: 'Move Kenji next to Amara.', docVersion: 4, shotId: 'shot-1' }, dependencies });
    expect(again).toMatchObject({ ok: true, body: { outcome: 'applied', docVersion: 5, replayed: true } });
    expect(layouts.state.edits).toHaveLength(1);
  });

  it('gives the hold back, and says it cannot tell, where the history does not hold the change or cannot be read', async () => {
    for (const state of ['absent', 'unknown'] as const) {
      const { credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
      failsAfterTheSave(dependencies, credits.usage);
      dependencies.findLandedLayoutBatch = vi.fn(async () => ({ state })) as never;
      expect(await message({ dependencies }), state).toMatchObject({ ok: false, status: 500, body: { code: 'LAYOUT_ASSISTANT_OUTCOME_UNKNOWN' }, unpaidAsk: true });
      expect(credits.state.released, state).toEqual(['the message failed']);
      expect(credits.state.kept, state).toEqual([]);
    }
  });

  it('gives the hold back too where the history was read and what it holds cannot be made an answer of', async () => {
    const { credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    failsAfterTheSave(dependencies, credits.usage);
    // A change the history has, with a document nothing can be told of: a throw past the read.
    dependencies.findLandedLayoutBatch = vi.fn(async () => ({ state: 'landed', doc: null, applied: [] })) as never;
    expect(await message({ dependencies })).toMatchObject({ ok: false, status: 500, body: { code: 'LAYOUT_ASSISTANT_OUTCOME_UNKNOWN' }, unpaidAsk: true });
    expect(credits.state.released).toEqual(['the message failed']);
    expect(credits.state.kept).toEqual([]);
  });

  it('asks the history nothing where no change was sent to be saved', async () => {
    const { layouts, credits, dependencies } = world([says(TERRA, { reply: 'She is two metres from him.', ops: [] })]);
    failsAfterTheSave(dependencies, credits.usage);
    expect(await message({ dependencies })).toMatchObject({ ok: false, status: 500, body: { code: 'LAYOUT_ASSISTANT_OUTCOME_UNKNOWN' } });
    expect(layouts.findLandedLayoutBatch).not.toHaveBeenCalled();
    expect(credits.state.released).toEqual(['the message failed']);
  });

  it('leaves the hold where it is, and says it cannot tell, where the change landed and the message fails a second time', async () => {
    const { credits, dependencies } = world([says(TERRA, { reply: 'Done.', ops: [moveKenji] })]);
    // Every pause throws: the settle is never heard, by the first pass or by the one after it.
    credits.usage.settle = vi.fn(async () => {
      throw new Error('the ledger did not answer');
    });
    dependencies.wait = vi.fn(async () => {
      throw new Error('the pause was cut short');
    });
    const result = await message({ dependencies });
    expect(result).toMatchObject({ ok: false, status: 500, body: { code: 'LAYOUT_ASSISTANT_OUTCOME_UNKNOWN' } });
    // Not given back by this message: the change is saved. The sweep of pending charges has it.
    expect(credits.state.released).toEqual([]);
    expect(result).not.toHaveProperty('unpaidAsk');
  });
});
