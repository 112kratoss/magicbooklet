// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';

import { NextResponse } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

import {
  BackendRateLimitError,
  LAYOUT_ASSISTANT_GIVEN_UP_DAILY_RATE_LIMIT,
  LAYOUT_ASSISTANT_GIVEN_UP_RATE_LIMIT,
  LAYOUT_ASSISTANT_RATE_LIMIT,
  LAYOUT_ASSISTANT_UNPAID_RATE_LIMIT,
} from '@/lib/backend-rate-limit';
import {
  LAYOUT_ASSISTANT_REQUEST_BYTES,
  createLayoutAssistantRouteHandlers,
  type LayoutAssistantRouteAdapterDependencies,
} from '@/lib/layout-assistant-route-adapter-service';
import { requireRegisteredUser } from '@/lib/account-identity';
import { LAYOUT_ASSISTANT_PRICING, isLayoutAssistantPricing } from '@/lib/layout-assistant';
import { layoutAssistantIsOffered } from '@/lib/layout-studio-assistant';
import { routeIdentityPolicy } from '@/lib/route-identity-policy';

vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn(), logBackendInfo: vi.fn() }));

// HTTP for the layout assistant: who is asking, how often, how large the body is, and an answer
// that is private whatever it is. What a message is, and what it costs, is the service's.

const USER = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const KEY = '5e500000-0000-4000-8000-000000000005';
const userClient = { name: 'the caller’s client' } as never;
const serviceClient = { name: 'the service role’s client' } as never;
const context = { params: Promise.resolve({ id: PROJECT }) };
const RESET_AT = '2026-12-22T10:10:00.000Z';

function setup(overrides: LayoutAssistantRouteAdapterDependencies = {}) {
  const dependencies = {
    authenticateRequest: vi.fn(async () => ({ userId: USER, supabase: userClient })),
    createServiceClient: vi.fn(() => serviceClient),
    enforceBackendRateLimit: vi.fn(async () => ({ allowed: true, resetAt: RESET_AT })),
    refundBackendRateLimit: vi.fn(async () => true),
    answerLayoutAssistantMessage: vi.fn(async () => ({ ok: true, status: 200, body: { outcome: 'answered', reply: 'Hi.' } })),
    ...overrides,
  };
  return { dependencies, route: createLayoutAssistantRouteHandlers({ dependencies: dependencies as never }) };
}

const request = (body: unknown, headers: Record<string, string> = { 'Idempotency-Key': KEY }) =>
  new Request(`https://magicbooklet.test/api/layouts/${PROJECT}/assistant`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const isPrivate = (response: Response) => expect(response.headers.get('cache-control')).toMatch(/private, no-store/u);
/** The service, asked for a repeat only, when the ledger has no message under the key. */
const notARepeat = vi.fn(async () => ({ ok: false, status: 409, body: { error: 'Not a repeat.', code: 'LAYOUT_ASSISTANT_COOLING_DOWN' }, notARepeat: true }));

describe('the one switch: LAYOUT_ASSISTANT_PRICING', () => {
  const priced = isLayoutAssistantPricing(LAYOUT_ASSISTANT_PRICING);

  it('opens the panel in the studio exactly when it is set', () => {
    expect(layoutAssistantIsOffered(false)).toBe(priced);
  });

  // The service as it ships, behind the route: nothing is stood in for but who is asking and the
  // counts. Skipped once the owner has set the price, when the same request would go on to the layout.
  it.skipIf(priced)('closes the route while it is null: 503 before a layout is read, a model asked or a credit held', async () => {
    const rpc = vi.fn();
    const from = vi.fn();
    const untouched = { rpc, from } as never;
    const { dependencies } = setup();
    const route = createLayoutAssistantRouteHandlers({
      dependencies: {
        authenticateRequest: vi.fn(async () => ({ userId: USER, supabase: untouched })) as never,
        createServiceClient: vi.fn(() => untouched) as never,
        enforceBackendRateLimit: dependencies.enforceBackendRateLimit as never,
        refundBackendRateLimit: dependencies.refundBackendRateLimit as never,
        // answerLayoutAssistantMessage is the real one.
      },
    });
    const response = await route.POST(request({ message: 'Move June half a metre to her left.', docVersion: 3, history: [] }), context);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'The layout assistant is not available yet.', code: 'LAYOUT_ASSISTANT_NOT_READY' });
    isPrivate(response);
    // Neither client was used: no layout read, no hold, no edit.
    expect(rpc).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
    // Nobody was asked, so the three counts made for the message are given back.
    expect(dependencies.refundBackendRateLimit).toHaveBeenCalledTimes(3);
  });
});

describe('the route at the shipped price', () => {
  // The counterpart of the closed route's test, skipped while the price is null: with the service
  // as it ships and its own price, a message gets past the 503 and on to the layout.
  it.skipIf(!isLayoutAssistantPricing(LAYOUT_ASSISTANT_PRICING))('answers: a message reaches the layout, with the service\'s own price and ledger', async () => {
    const { answerLayoutAssistantMessage } = await import('@/lib/layout-assistant-service');
    const readLayoutProject = vi.fn(async () => ({ ok: false as const, status: 404 as const, body: { error: 'Layout not found', code: 'LAYOUT_NOT_FOUND' } }));
    const { route } = setup({
      // The real service and its defaults; only the layout's read is stood in for.
      answerLayoutAssistantMessage: ((input: Parameters<typeof answerLayoutAssistantMessage>[0]) =>
        answerLayoutAssistantMessage({ ...input, dependencies: { readLayoutProject: readLayoutProject as never } })) as never,
    });
    const response = await route.POST(request({ message: 'Move June half a metre to her left.', docVersion: 3, history: [] }), context);
    expect(response.status).toBe(404);
    expect(readLayoutProject).toHaveBeenCalledTimes(1);
  });
});

describe('POST /api/layouts/[id]/assistant', () => {
  it('hands the service the message, the layout, the caller and the key, and answers what it answers', async () => {
    const { dependencies, route } = setup();
    const body = { message: 'Move June.', docVersion: 3, history: [] };
    const response = await route.POST(request(body), context);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ outcome: 'answered', reply: 'Hi.' });
    isPrivate(response);
    expect(dependencies.answerLayoutAssistantMessage).toHaveBeenCalledWith({
      supabase: userClient,
      serviceClient,
      userId: USER,
      projectId: PROJECT,
      body,
      idempotencyKey: KEY,
    });
    expect(dependencies.enforceBackendRateLimit).toHaveBeenCalledWith(serviceClient, { ...LAYOUT_ASSISTANT_RATE_LIMIT, key: USER });
  });

  it('passes a refusal on with its status, private too', async () => {
    const { route } = setup({
      answerLayoutAssistantMessage: vi.fn(async () => ({ ok: false, status: 402, body: { error: 'You are out of credits.', code: 'INSUFFICIENT_CREDITS', requiredCredits: 1, remainingCredits: 0 } })) as never,
    });
    const response = await route.POST(request({ message: 'x', docVersion: 1 }), context);
    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({ code: 'INSUFFICIENT_CREDITS', requiredCredits: 1 });
    isPrivate(response);
  });

  it('answers a service that throws as the assistant\'s own failure, private too', async () => {
    const { route } = setup({
      answerLayoutAssistantMessage: vi.fn(async () => {
        throw new Error('something nobody foresaw');
      }) as never,
    });
    const response = await route.POST(request({ message: 'x', docVersion: 1 }), context);
    expect(response.status).toBe(500);
    // What the message did is not known here, and the answer says so by its code.
    expect(await response.json()).toEqual({ error: 'The assistant could not answer. Try again.', code: 'LAYOUT_ASSISTANT_OUTCOME_UNKNOWN' });
    isPrivate(response);
  });

  it('gives the service no key when the page sent none: the service refuses it', async () => {
    const { dependencies, route } = setup();
    await route.POST(request({ message: 'x', docVersion: 1 }, {}), context);
    expect(dependencies.answerLayoutAssistantMessage).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: null }));
  });

  it('answers what admission answered, and runs nothing, when the caller is not admitted', async () => {
    const refused = NextResponse.json({ error: 'Sign in.', code: 'UNAUTHENTICATED' }, { status: 401 });
    const { dependencies, route } = setup({ authenticateRequest: vi.fn(async () => refused) as never });
    const response = await route.POST(request({ message: 'x', docVersion: 1 }), context);
    expect(response.status).toBe(401);
    isPrivate(response);
    expect(dependencies.enforceBackendRateLimit).not.toHaveBeenCalled();
    expect(dependencies.answerLayoutAssistantMessage).not.toHaveBeenCalled();
  });

  it('asks admission for a registered account itself: a guest that got past the proxy spends nothing here', async () => {
    const { dependencies, route } = setup();
    await route.POST(request({ message: 'x', docVersion: 1 }), context);
    expect(vi.mocked(dependencies.authenticateRequest).mock.calls[0]![1]).toEqual({ requireIdentity: requireRegisteredUser });
  });

  it('counts every message against the account, and stops a loop before the service', async () => {
    const spent = new BackendRateLimitError({
      allowed: false,
      limit: LAYOUT_ASSISTANT_RATE_LIMIT.limit,
      remaining: 0,
      resetAt: '2026-12-22T10:10:00.000Z',
      retryAfterSeconds: 240,
    } as never);
    const { dependencies, route } = setup({
      enforceBackendRateLimit: vi.fn(async () => {
        throw spent;
      }) as never,
    });
    const response = await route.POST(request({ message: 'x', docVersion: 1 }), context);
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('240');
    expect(await response.json()).toMatchObject({ code: 'RATE_LIMITED' });
    isPrivate(response);
    expect(dependencies.answerLayoutAssistantMessage).not.toHaveBeenCalled();

    // A limit that cannot be checked refuses too: an unchecked message could be the thousandth.
    const broken = setup({
      enforceBackendRateLimit: vi.fn(async () => {
        throw new Error('the database is away');
      }) as never,
    });
    expect((await broken.route.POST(request({ message: 'x', docVersion: 1 }), context)).status).toBe(500);
    expect(broken.dependencies.answerLayoutAssistantMessage).not.toHaveBeenCalled();
  });

  describe('messages that ask a model and are charged nothing', () => {
    const unpaidCount = { scope: LAYOUT_ASSISTANT_UNPAID_RATE_LIMIT.scope, key: USER, windowSeconds: LAYOUT_ASSISTANT_UNPAID_RATE_LIMIT.windowSeconds, resetAt: RESET_AT };

    it('have an allowance much smaller than messages have', () => {
      expect(LAYOUT_ASSISTANT_UNPAID_RATE_LIMIT).toEqual({ scope: 'layout:assistant:unpaid', limit: 5, windowSeconds: 600 });
      expect(LAYOUT_ASSISTANT_UNPAID_RATE_LIMIT.limit).toBeLessThan(LAYOUT_ASSISTANT_RATE_LIMIT.limit / 5);
    });

    it('are counted before anybody is asked, and the count is given back when the message is charged', async () => {
      const { dependencies, route } = setup();
      await route.POST(request({ message: 'Move June.', docVersion: 3 }), context);
      expect(dependencies.enforceBackendRateLimit).toHaveBeenNthCalledWith(2, serviceClient, { ...LAYOUT_ASSISTANT_UNPAID_RATE_LIMIT, key: USER });
      expect(vi.mocked(dependencies.enforceBackendRateLimit).mock.invocationCallOrder[1]).toBeLessThan(
        vi.mocked(dependencies.answerLayoutAssistantMessage).mock.invocationCallOrder[0],
      );
      expect(dependencies.refundBackendRateLimit).toHaveBeenCalledWith(serviceClient, unpaidCount);
    });

    it('give the count back when nobody was asked: a refusal before the first call costs nothing', async () => {
      const { dependencies, route } = setup({
        answerLayoutAssistantMessage: vi.fn(async () => ({ ok: false, status: 402, body: { error: 'You are out of credits.', code: 'INSUFFICIENT_CREDITS' } })) as never,
      });
      expect((await route.POST(request({ message: 'x', docVersion: 1 }), context)).status).toBe(402);
      expect(dependencies.refundBackendRateLimit).toHaveBeenCalledWith(serviceClient, unpaidCount);
    });

    it('keep the count when a model was asked and nothing was charged, and never say so in the answer', async () => {
      for (const ending of [
        { ok: false, status: 502, body: { error: 'The assistant could not answer.', code: 'LAYOUT_ASSISTANT_FAILED' }, unpaidAsk: true },
        { ok: true, status: 200, body: { outcome: 'not_applied', reply: 'I could not make that change.' }, unpaidAsk: true },
      ]) {
        const { dependencies, route } = setup({ answerLayoutAssistantMessage: vi.fn(async () => ending) as never });
        const response = await route.POST(request({ message: 'x', docVersion: 1 }), context);
        expect(response.status).toBe(ending.status);
        expect(await response.json()).toEqual(ending.body);
        expect(dependencies.refundBackendRateLimit).not.toHaveBeenCalledWith(serviceClient, unpaidCount);
      }
    });

    it('keep the count when the message failed in a way nobody foresaw', async () => {
      const { dependencies, route } = setup({
        answerLayoutAssistantMessage: vi.fn(async () => {
          throw new Error('the unforeseen');
        }) as never,
      });
      expect((await route.POST(request({ message: 'x', docVersion: 1 }), context)).status).toBe(500);
      expect(dependencies.refundBackendRateLimit).not.toHaveBeenCalled();
    });

    it('are refused with a cool-down once the allowance is used, before a model is asked or a credit held', async () => {
      const used = new BackendRateLimitError({ allowed: false, limit: 5, remaining: 0, resetAt: RESET_AT, retryAfterSeconds: 420 } as never);
      const { dependencies, route } = setup({
        enforceBackendRateLimit: vi.fn(async (_client: unknown, options: { scope: string }) => {
          if (options.scope === LAYOUT_ASSISTANT_UNPAID_RATE_LIMIT.scope) throw used;
          return { allowed: true, resetAt: RESET_AT };
        }) as never,
        answerLayoutAssistantMessage: notARepeat as never,
      });
      const response = await route.POST(request({ message: 'x', docVersion: 1 }), context);
      expect(response.status).toBe(429);
      expect(response.headers.get('retry-after')).toBe('420');
      expect(await response.json()).toEqual({
        error: 'The assistant could not answer several times running. Give it a few minutes, then try again.',
        code: 'LAYOUT_ASSISTANT_COOLING_DOWN',
        because: 'unanswered',
        retryAfterSeconds: 420,
      });
      isPrivate(response);
      // The service was asked only whether the ledger already has this message, and it has not.
      expect(dependencies.answerLayoutAssistantMessage).toHaveBeenCalledTimes(1);
      expect(dependencies.answerLayoutAssistantMessage).toHaveBeenCalledWith(expect.objectContaining({ repeatOnly: true, idempotencyKey: KEY }));
      expect(dependencies.refundBackendRateLimit).not.toHaveBeenCalled();
    });

    it('still answer a message that was already answered and paid for, from the ledger, through the cool-down', async () => {
      const used = new BackendRateLimitError({ allowed: false, limit: 5, remaining: 0, resetAt: RESET_AT, retryAfterSeconds: 420 } as never);
      const replay = { ok: true, status: 200, body: { outcome: 'applied', reply: 'Moved June.', docVersion: 5, replayed: true, charge: { credits: 3, remainingCredits: 497 } } };
      const { dependencies, route } = setup({
        enforceBackendRateLimit: vi.fn(async (_client: unknown, options: { scope: string }) => {
          if (options.scope === LAYOUT_ASSISTANT_UNPAID_RATE_LIMIT.scope) throw used;
          return { allowed: true, resetAt: RESET_AT };
        }) as never,
        answerLayoutAssistantMessage: vi.fn(async () => replay) as never,
      });
      const response = await route.POST(request({ message: 'x', docVersion: 4 }), context);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(replay.body);
      expect(dependencies.answerLayoutAssistantMessage).toHaveBeenCalledTimes(1);
      expect(dependencies.answerLayoutAssistantMessage).toHaveBeenCalledWith(expect.objectContaining({ repeatOnly: true }));
    });

    it('answer the message all the same when a count cannot be given back', async () => {
      const { route } = setup({
        refundBackendRateLimit: vi.fn(async () => {
          throw new Error('the database is away');
        }) as never,
      });
      expect((await route.POST(request({ message: 'x', docVersion: 1 }), context)).status).toBe(200);
    });

    describe('and calls that were given up at their timeout', () => {
      const tenMinutes = { scope: LAYOUT_ASSISTANT_GIVEN_UP_RATE_LIMIT.scope, key: USER, windowSeconds: 600, resetAt: RESET_AT };
      const day = { scope: LAYOUT_ASSISTANT_GIVEN_UP_DAILY_RATE_LIMIT.scope, key: USER, windowSeconds: 86_400, resetAt: RESET_AT };

      it('have an allowance of their own, in ten minutes and in a day', () => {
        expect(LAYOUT_ASSISTANT_GIVEN_UP_RATE_LIMIT).toEqual({ scope: 'layout:assistant:given-up', limit: 6, windowSeconds: 600 });
        expect(LAYOUT_ASSISTANT_GIVEN_UP_DAILY_RATE_LIMIT).toEqual({ scope: 'layout:assistant:given-up:day', limit: 24, windowSeconds: 86_400 });
      });

      it('are counted before anybody is asked, and the counts given back when no call was given up', async () => {
        const { dependencies, route } = setup();
        await route.POST(request({ message: 'Move June.', docVersion: 3 }), context);
        expect(dependencies.enforceBackendRateLimit).toHaveBeenNthCalledWith(3, serviceClient, { ...LAYOUT_ASSISTANT_GIVEN_UP_RATE_LIMIT, key: USER });
        expect(dependencies.enforceBackendRateLimit).toHaveBeenNthCalledWith(4, serviceClient, { ...LAYOUT_ASSISTANT_GIVEN_UP_DAILY_RATE_LIMIT, key: USER });
        expect(vi.mocked(dependencies.enforceBackendRateLimit).mock.invocationCallOrder[3]).toBeLessThan(
          vi.mocked(dependencies.answerLayoutAssistantMessage).mock.invocationCallOrder[0],
        );
        expect(dependencies.refundBackendRateLimit).toHaveBeenCalledWith(serviceClient, tenMinutes);
        expect(dependencies.refundBackendRateLimit).toHaveBeenCalledWith(serviceClient, day);
      });

      // Money review of 1153: the first writer is given up, the second answers, the message is
      // charged, and the given-up call was counted nowhere.
      it('stay counted when the message was charged all the same, and are never said in the answer', async () => {
        const charged = { ok: true, status: 200, body: { outcome: 'applied', reply: 'Done.', charge: { credits: 16, remainingCredits: 484 } }, abandonedCalls: 1 };
        const { dependencies, route } = setup({ answerLayoutAssistantMessage: vi.fn(async () => charged) as never });
        const response = await route.POST(request({ message: 'x', docVersion: 1 }), context);
        expect(await response.json()).toEqual(charged.body);
        expect(dependencies.refundBackendRateLimit).toHaveBeenCalledTimes(1);
        expect(dependencies.refundBackendRateLimit).toHaveBeenCalledWith(serviceClient, unpaidCount);
        // One call, counted once in each window: nothing more to count.
        expect(dependencies.enforceBackendRateLimit).toHaveBeenCalledTimes(4);
      });

      it('count each call: the second one of a message is counted after it', async () => {
        const failed = { ok: false, status: 502, body: { error: 'The assistant could not answer.', code: 'LAYOUT_ASSISTANT_FAILED' }, unpaidAsk: true, abandonedCalls: 2 };
        const { dependencies, route } = setup({ answerLayoutAssistantMessage: vi.fn(async () => failed) as never });
        expect((await route.POST(request({ message: 'x', docVersion: 1 }), context)).status).toBe(502);
        expect(dependencies.refundBackendRateLimit).not.toHaveBeenCalled();
        expect(dependencies.enforceBackendRateLimit).toHaveBeenCalledTimes(6);
        expect(dependencies.enforceBackendRateLimit).toHaveBeenNthCalledWith(5, serviceClient, { ...LAYOUT_ASSISTANT_GIVEN_UP_RATE_LIMIT, key: USER });
        expect(dependencies.enforceBackendRateLimit).toHaveBeenNthCalledWith(6, serviceClient, { ...LAYOUT_ASSISTANT_GIVEN_UP_DAILY_RATE_LIMIT, key: USER });
      });

      it('answer the message when the second call\'s count is over the allowance: it is counted to it', async () => {
        const failed = { ok: false, status: 502, body: { error: 'The assistant could not answer.', code: 'LAYOUT_ASSISTANT_FAILED' }, unpaidAsk: true, abandonedCalls: 2 };
        let asked = 0;
        const { route } = setup({
          answerLayoutAssistantMessage: vi.fn(async () => failed) as never,
          enforceBackendRateLimit: vi.fn(async () => {
            if (++asked > 4) throw new BackendRateLimitError({ allowed: false, limit: 6, remaining: 0, resetAt: RESET_AT, retryAfterSeconds: 60 } as never);
            return { allowed: true, resetAt: RESET_AT };
          }) as never,
        });
        expect((await route.POST(request({ message: 'x', docVersion: 1 }), context)).status).toBe(502);
      });

      it('refuse the next message with the cool-down once either allowance is used, and give back what was counted for it', async () => {
        for (const scope of [LAYOUT_ASSISTANT_GIVEN_UP_RATE_LIMIT.scope, LAYOUT_ASSISTANT_GIVEN_UP_DAILY_RATE_LIMIT.scope]) {
          const used = new BackendRateLimitError({ allowed: false, limit: 6, remaining: 0, resetAt: RESET_AT, retryAfterSeconds: 7_200 } as never);
          const { dependencies, route } = setup({
            enforceBackendRateLimit: vi.fn(async (_client: unknown, options: { scope: string }) => {
              if (options.scope === scope) throw used;
              return { allowed: true, resetAt: RESET_AT };
            }) as never,
            answerLayoutAssistantMessage: notARepeat as never,
          });
          const response = await route.POST(request({ message: 'x', docVersion: 1 }), context);
          expect(response.status, scope).toBe(429);
          // Said as slowness: messages that were answered and paid for fill this allowance too.
          expect(await response.json()).toMatchObject({
            code: 'LAYOUT_ASSISTANT_COOLING_DOWN',
            because: 'slow',
            retryAfterSeconds: 7_200,
            error: 'The assistant has been slow to answer. Give it a while, then try again.',
          });
          // Nobody is asked: the counts made before the refusal go back.
          expect(dependencies.refundBackendRateLimit, scope).toHaveBeenCalledWith(serviceClient, unpaidCount);
          expect(dependencies.refundBackendRateLimit, scope).toHaveBeenCalledTimes(scope === LAYOUT_ASSISTANT_GIVEN_UP_RATE_LIMIT.scope ? 1 : 2);
          expect(dependencies.answerLayoutAssistantMessage, scope).toHaveBeenCalledWith(expect.objectContaining({ repeatOnly: true }));
        }
      });
    });

    it('are not counted for a body that is refused unread', async () => {
      const { dependencies, route } = setup();
      await route.POST(request('{"message":'), context);
      expect(dependencies.enforceBackendRateLimit).toHaveBeenCalledTimes(1);
    });
  });

  it('refuses a body that is not JSON, or larger than a message and its history can be', async () => {
    const { dependencies, route } = setup();
    const notJson = await route.POST(request('{"message":'), context);
    expect(notJson.status).toBe(400);
    expect(await notJson.json()).toMatchObject({ code: 'LAYOUT_ASSISTANT_REQUEST_INVALID' });
    isPrivate(notJson);

    // A message at its cap with a full history, every character four bytes, fits.
    expect(LAYOUT_ASSISTANT_REQUEST_BYTES).toBe(44_000);
    const full = { message: '🎬'.repeat(2_000), docVersion: 1, history: Array.from({ length: 8 }, () => ({ role: 'user', text: '🎬'.repeat(1_000) })) };
    expect((await route.POST(request(full), context)).status).toBe(200);
    // A document does not: it is never sent here.
    const tooLarge = await route.POST(request({ message: 'x', docVersion: 1, doc: 'x'.repeat(LAYOUT_ASSISTANT_REQUEST_BYTES) }), context);
    expect(tooLarge.status).toBe(413);
    isPrivate(tooLarge);
    const declared = await route.POST(request({ message: 'x', docVersion: 1 }, { 'content-length': String(LAYOUT_ASSISTANT_REQUEST_BYTES + 1) }), context);
    expect(declared.status).toBe(413);
    expect(dependencies.answerLayoutAssistantMessage).toHaveBeenCalledTimes(1);
  });

  it('is a route for registered accounts, and its file a thin shell over this adapter', () => {
    const route = '/api/layouts/[id]/assistant';
    expect(routeIdentityPolicy(route)).toBe('registered');
    const file = `src/app${route}/route.ts`;
    expect(existsSync(file)).toBe(true);
    const source = readFileSync(file, 'utf8');
    expect(source).toContain("import { createLayoutAssistantRouteHandlers } from '@/lib/layout-assistant-route-adapter-service';");
    expect(source).toContain('export const { POST } = createLayoutAssistantRouteHandlers();');
    // Longer than a message's own budget of 90 s, so the service ends a slow message itself.
    expect(source).toContain('export const maxDuration = 120;');
  });
});

describe('the document an answer carries', () => {
  it('has the features it uses named beside it, for a page that may be older than they are', async () => {
    const doc = { scenes: [{ blocking: [{ tracks: [{ marks: [{ keepFacing: true }] }] }] }] };
    const body = { outcome: 'applied', reply: 'Done.', docVersion: 2, layout: { id: PROJECT, title: 'T', doc } };
    const { route } = setup({ answerLayoutAssistantMessage: vi.fn(async () => ({ ok: true, status: 200, body })) as never });
    const response = await route.POST(request({ message: 'Fight.', docVersion: 1, shotId: 'sh1', history: [] }), context);
    expect(await response.json()).toEqual({ ...body, layout: { ...body.layout, features: ['footwork'] } });
  });
});
