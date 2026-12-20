import 'server-only';

/**
 * HTTP for Anime Studio (docs/plans/anime-studio-plan-2026-12-21.md): quote, start, read, resume
 * and list a person's runs. Every answer is the person's own run, read by the service role after
 * the person is verified; a run is driven after the answer (`after()`), and again by the webhook
 * drain and the cron.
 */

import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';
import { BackendRateLimitError } from '@/lib/backend-rate-limit';
import {
  getGenerationRouteResponse,
  postGenerationRouteResponse,
  type GenerationRouteOperationInput,
  type GenerationRouteResult,
} from '@/lib/generation-route-adapter-service';
import { generationSafetySurfaceForRequest } from '@/lib/generation-safety-surface';
import { getVerifiedAuthUserResult } from '@/lib/server-auth-user';
import {
  AnimeStudioRunError,
  createAnimeStudioRun,
  driveAnimeStudioRun,
  quoteAnimeStudioRun,
  readAnimeStudioRun,
  resumeAnimeStudioRun,
  toAnimeStudioRunDto,
  type AnimeStudioRunRow,
} from '@/lib/anime-studio-run-service';
import {
  isAnimeStudioRunActive,
  readAnimeStudioSettings,
} from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

/** Below the routes' 300 s limit, so a pass in `after()` ends with room to let its run go. */
const PASS_BUDGET_MS = 270_000;
const LIST_LIMIT = 12;

export const ANIME_STUDIO_DISABLED_CODE = 'ANIME_STUDIO_DISABLED';

export function isAnimeStudioDisabled(): boolean {
  const value = (process.env.ANIME_STUDIO_DISABLED ?? '').trim().toLowerCase();
  return value === '1' || value === 'true';
}

function refused(status: number, code: string, error: string, extra: Record<string, unknown> = {}): GenerationRouteResult {
  return { ok: false, status, body: { code, error, ...extra } };
}

type Signed = { userId: string; admin: SupabaseClient };

async function signedIn(input: GenerationRouteOperationInput): Promise<Signed | GenerationRouteResult> {
  const userClient = input.createUserSupabase() as unknown as SupabaseClient;
  const { data: { user }, error } = await getVerifiedAuthUserResult(userClient);
  if (error || !user) return refused(401, 'UNAUTHORIZED', 'Sign in to use Anime Studio.');
  return { userId: user.id, admin: input.createAdminSupabase() as unknown as SupabaseClient };
}

function isResult(value: Signed | GenerationRouteResult): value is GenerationRouteResult {
  return 'ok' in value;
}

function driveAfter(input: GenerationRouteOperationInput, admin: SupabaseClient, run: AnimeStudioRunRow, force: boolean) {
  if (!input.runAfterResponse || !isAnimeStudioRunActive(run.status)) return;
  const startedAt = Date.now();
  try {
    input.runAfterResponse(async () => {
      try {
        await driveAnimeStudioRun({
          client: admin,
          runId: run.id,
          lockedBy: `anime-studio:request:${randomUUID()}`,
          passEndsAt: startedAt + PASS_BUDGET_MS,
          force,
        });
      } catch (error) {
        logBackendError('anime_studio_request_pass_failed', { runId: run.id, error });
      }
    });
  } catch (error) {
    logBackendError('anime_studio_request_pass_unscheduled', { runId: run.id, error });
  }
}

function failure(error: unknown, event: string): GenerationRouteResult {
  if (error instanceof AnimeStudioRunError) return refused(error.status, error.code, error.message, error.extra);
  if (error instanceof BackendRateLimitError) return { ok: false, status: 429, body: { code: 'RATE_LIMITED', error: error.message }, rateLimitError: error };
  logBackendError(event, { error });
  return refused(500, 'ANIME_STUDIO_FAILED', 'Anime Studio could not answer just now. Try again in a moment.');
}

export async function quoteAnimeStudioForRoute(input: GenerationRouteOperationInput): Promise<GenerationRouteResult> {
  if (isAnimeStudioDisabled()) return refused(503, ANIME_STUDIO_DISABLED_CODE, 'Anime Studio is paused for now.');
  const signed = await signedIn(input);
  if (isResult(signed)) return signed;
  try {
    const body = (await input.readRequestBody?.()) as Record<string, unknown> | undefined;
    const surface = generationSafetySurfaceForRequest(input.request);
    const quote = await quoteAnimeStudioRun({
      settings: readAnimeStudioSettings(body?.settings),
      hasGivenFrame: body?.hasStartFrame === true,
      platform: surface === 'app' ? 'mobile' : 'web',
    });
    return { ok: true, body: { quote } };
  } catch (error) {
    return failure(error, 'anime_studio_quote_failed');
  }
}

export async function createAnimeStudioRunForRoute(input: GenerationRouteOperationInput): Promise<GenerationRouteResult> {
  if (isAnimeStudioDisabled()) return refused(503, ANIME_STUDIO_DISABLED_CODE, 'Anime Studio is paused for now.');
  const signed = await signedIn(input);
  if (isResult(signed)) return signed;
  try {
    const raw = await input.readRequestBody?.();
    const body = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    // The key travels as the header both clients send on every retry, or in the body.
    const headerKey = input.request.headers.get('idempotency-key');
    const { run, replay } = await createAnimeStudioRun({
      client: signed.admin,
      userId: signed.userId,
      body: headerKey && !body.idempotencyKey ? { ...body, idempotencyKey: headerKey } : body,
      surface: generationSafetySurfaceForRequest(input.request),
    });
    driveAfter(input, signed.admin, run, !replay);
    return { ok: true, body: { run: await toAnimeStudioRunDto(signed.admin, run), ...(replay ? { idempotentReplay: true } : {}) } };
  } catch (error) {
    return failure(error, 'anime_studio_create_failed');
  }
}

export async function getAnimeStudioRunForRoute(input: GenerationRouteOperationInput, runId: string): Promise<GenerationRouteResult> {
  const signed = await signedIn(input);
  if (isResult(signed)) return signed;
  try {
    const run = await readAnimeStudioRun(signed.admin, signed.userId, runId);
    if (!run) return refused(404, 'RUN_NOT_FOUND', 'This scene was not found.');
    // A read that finds its run due drives it: a closed tab or a slow cron never strands one.
    if (isAnimeStudioRunActive(run.status) && Date.parse(run.next_attempt_at) <= Date.now()) {
      driveAfter(input, signed.admin, run, false);
    }
    return { ok: true, body: { run: await toAnimeStudioRunDto(signed.admin, run) } };
  } catch (error) {
    return failure(error, 'anime_studio_read_failed');
  }
}

export async function resumeAnimeStudioRunForRoute(input: GenerationRouteOperationInput, runId: string): Promise<GenerationRouteResult> {
  if (isAnimeStudioDisabled()) return refused(503, ANIME_STUDIO_DISABLED_CODE, 'Anime Studio is paused for now.');
  const signed = await signedIn(input);
  if (isResult(signed)) return signed;
  try {
    const run = await resumeAnimeStudioRun(signed.admin, signed.userId, runId);
    if (!run) return refused(404, 'RUN_NOT_FOUND', 'This scene was not found.');
    driveAfter(input, signed.admin, run, true);
    return { ok: true, body: { run: await toAnimeStudioRunDto(signed.admin, run) } };
  } catch (error) {
    return failure(error, 'anime_studio_resume_failed');
  }
}

export async function listAnimeStudioRunsForRoute(input: GenerationRouteOperationInput): Promise<GenerationRouteResult> {
  const signed = await signedIn(input);
  if (isResult(signed)) return signed;
  try {
    const { data, error } = await signed.admin.from('anime_studio_runs')
      .select('*')
      .eq('user_id', signed.userId)
      .order('created_at', { ascending: false })
      .limit(LIST_LIMIT);
    if (error) throw error;
    const runs = await Promise.all(((data ?? []) as AnimeStudioRunRow[]).map((run) => toAnimeStudioRunDto(signed.admin, run)));
    return { ok: true, body: { runs } };
  } catch (error) {
    return failure(error, 'anime_studio_list_failed');
  }
}

type RunRouteContext = { params: Promise<{ id: string }> };

export function createAnimeStudioRouteHandlers() {
  return {
    quote: {
      POST: (request: Request) => postGenerationRouteResponse({ request, postGenerationForRoute: quoteAnimeStudioForRoute }),
    },
    runs: {
      GET: (request: Request) => getGenerationRouteResponse({ request, getGenerationForRoute: listAnimeStudioRunsForRoute }),
      POST: (request: Request) => postGenerationRouteResponse({ request, postGenerationForRoute: createAnimeStudioRunForRoute }),
    },
    run: {
      GET: async (request: Request, { params }: RunRouteContext) => {
        const { id } = await params;
        return getGenerationRouteResponse({ request, getGenerationForRoute: (input) => getAnimeStudioRunForRoute(input, id) });
      },
    },
    resume: {
      POST: async (request: Request, { params }: RunRouteContext) => {
        const { id } = await params;
        return postGenerationRouteResponse({ request, postGenerationForRoute: (input) => resumeAnimeStudioRunForRoute(input, id) });
      },
    },
  };
}
