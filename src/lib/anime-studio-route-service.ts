import 'server-only';

/**
 * The operations of Anime Studio's routes (docs/plans/anime-studio-plan-2026-12-21.md): quote, start, read, resume
 * and list a person's runs. Every answer is the person's own run, read by the service role after
 * the person is verified; a run is driven after the answer (`after()`), and again by the webhook
 * drain and the cron.
 *
 * The other templates of its engine are asked for on the same routes by `?template=<id>`
 * (`studio-recipes.ts`), in the address so that every answer can say the template's name. A request
 * that names none is Anime Studio's, as every request of an app installed before them is.
 */

import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';
import { BackendRateLimitError } from '@/lib/backend-rate-limit';
import type {
  UnifiedGenerationRouteInput as GenerationRouteOperationInput,
  UnifiedGenerationRouteResult as GenerationRouteResult,
} from '@/lib/unified-generation-route-service';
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
import { findStudioRecipe } from '@/lib/studio-recipes';
import { isStudioTemplateOn } from '@/lib/studio-template-switches';
import {
  ANIME_STUDIO_NAME,
  ANIME_STUDIO_TEMPLATE_ID,
  isAnimeStudioRunActive,
  readAnimeStudioSettings,
} from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

/**
 * Below the routes' 600 s limit, so a pass in `after()` ends with room to let its run go. A template whose
 * writer works in several parts takes five to eight minutes to its film's start, and a person who has closed
 * the page is waited on by nobody but the cron, which comes every ten minutes.
 */
export const ANIME_STUDIO_PASS_BUDGET_MS = 570_000;
const LIST_LIMIT = 12;

export const ANIME_STUDIO_DISABLED_CODE = 'ANIME_STUDIO_DISABLED';

/** Pauses new work in every template the engine makes, not in Anime Studio alone. */
export function isAnimeStudioDisabled(): boolean {
  const value = (process.env.ANIME_STUDIO_DISABLED ?? '').trim().toLowerCase();
  return value === '1' || value === 'true';
}

function refused(status: number, code: string, error: string, extra: Record<string, unknown> = {}): GenerationRouteResult {
  return { ok: false, status, body: { code, error, ...extra } };
}

function requestedTemplate(input: GenerationRouteOperationInput): string {
  // Asked before anything else is read, the pause included, so a bare input must not throw here.
  const url = input.request?.url;
  return (url && new URL(url).searchParams.get('template')) || ANIME_STUDIO_TEMPLATE_ID;
}

function requestedName(input: GenerationRouteOperationInput): string {
  return findStudioRecipe(requestedTemplate(input))?.name ?? ANIME_STUDIO_NAME;
}

function paused(input: GenerationRouteOperationInput): GenerationRouteResult {
  return refused(503, ANIME_STUDIO_DISABLED_CODE, `${requestedName(input)} is paused for now.`);
}

/**
 * A template an operator has switched off (`studio-template-switches.ts`) starts nothing new. The
 * pause's own code, so an app that still draws its card says so rather than offering the price again.
 */
function switchedOff(input: GenerationRouteOperationInput): GenerationRouteResult {
  return refused(503, ANIME_STUDIO_DISABLED_CODE, `${requestedName(input)} is not available right now.`);
}

function unknownTemplate(): GenerationRouteResult {
  return refused(400, 'UNKNOWN_TEMPLATE', 'This template is not available.');
}

type Signed = { userId: string; admin: SupabaseClient };

async function signedIn(input: GenerationRouteOperationInput): Promise<Signed | GenerationRouteResult> {
  const userClient = input.createUserSupabase() as unknown as SupabaseClient;
  const { data: { user }, error } = await getVerifiedAuthUserResult(userClient);
  if (error || !user) return refused(401, 'UNAUTHORIZED', `Sign in to use ${requestedName(input)}.`);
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
          passEndsAt: startedAt + ANIME_STUDIO_PASS_BUDGET_MS,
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

function failure(input: GenerationRouteOperationInput, error: unknown, event: string): GenerationRouteResult {
  if (error instanceof AnimeStudioRunError) return refused(error.status, error.code, error.message, error.extra);
  if (error instanceof BackendRateLimitError) return { ok: false, status: 429, body: { code: 'RATE_LIMITED', error: error.message }, rateLimitError: error };
  logBackendError(event, { error });
  return refused(500, 'ANIME_STUDIO_FAILED', `${requestedName(input)} could not answer just now. Try again in a moment.`);
}

export async function quoteAnimeStudioForRoute(input: GenerationRouteOperationInput): Promise<GenerationRouteResult> {
  if (isAnimeStudioDisabled()) return paused(input);
  const signed = await signedIn(input);
  if (isResult(signed)) return signed;
  const recipe = findStudioRecipe(requestedTemplate(input));
  if (!recipe) return unknownTemplate();
  try {
    if (!(await isStudioTemplateOn(signed.admin, recipe.id))) return switchedOff(input);
    const body = (await input.readRequestBody?.()) as Record<string, unknown> | undefined;
    const surface = generationSafetySurfaceForRequest(input.request);
    const quote = await quoteAnimeStudioRun({
      settings: readAnimeStudioSettings(body?.settings),
      hasGivenFrame: recipe.takes.frames && body?.hasStartFrame === true,
      platform: surface === 'app' ? 'mobile' : 'web',
      recipe,
      pictureCount: readPictureCount(body?.pictureCount, recipe.takes.pictures.max),
    });
    return { ok: true, body: { quote } };
  } catch (error) {
    return failure(input, error, 'anime_studio_quote_failed');
  }
}

function readPictureCount(value: unknown, max: number): number {
  return typeof value === 'number' && Number.isInteger(value) ? Math.min(Math.max(value, 0), max) : 0;
}

export async function createAnimeStudioRunForRoute(input: GenerationRouteOperationInput): Promise<GenerationRouteResult> {
  if (isAnimeStudioDisabled()) return paused(input);
  const signed = await signedIn(input);
  if (isResult(signed)) return signed;
  try {
    if (!(await isStudioTemplateOn(signed.admin, requestedTemplate(input)))) return switchedOff(input);
    const raw = await input.readRequestBody?.();
    const body = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    // The key travels as the header both clients send on every retry, or in the body.
    const headerKey = input.request.headers.get('idempotency-key');
    const { run, replay } = await createAnimeStudioRun({
      client: signed.admin,
      userId: signed.userId,
      template: requestedTemplate(input),
      body: headerKey && !body.idempotencyKey ? { ...body, idempotencyKey: headerKey } : body,
      surface: generationSafetySurfaceForRequest(input.request),
    });
    driveAfter(input, signed.admin, run, !replay);
    return { ok: true, body: { run: await toAnimeStudioRunDto(signed.admin, run), ...(replay ? { idempotentReplay: true } : {}) } };
  } catch (error) {
    return failure(input, error, 'anime_studio_create_failed');
  }
}

export async function getAnimeStudioRunForRoute(input: GenerationRouteOperationInput, runId: string): Promise<GenerationRouteResult> {
  const signed = await signedIn(input);
  if (isResult(signed)) return signed;
  try {
    const run = await readAnimeStudioRun(signed.admin, signed.userId, runId, requestedTemplate(input));
    if (!run) return refused(404, 'RUN_NOT_FOUND', 'This scene was not found.');
    // A read that finds its run due drives it: a closed tab or a slow cron never strands one.
    if (isAnimeStudioRunActive(run.status) && Date.parse(run.next_attempt_at) <= Date.now()) {
      driveAfter(input, signed.admin, run, false);
    }
    return { ok: true, body: { run: await toAnimeStudioRunDto(signed.admin, run) } };
  } catch (error) {
    return failure(input, error, 'anime_studio_read_failed');
  }
}

export async function resumeAnimeStudioRunForRoute(input: GenerationRouteOperationInput, runId: string): Promise<GenerationRouteResult> {
  if (isAnimeStudioDisabled()) return paused(input);
  const signed = await signedIn(input);
  if (isResult(signed)) return signed;
  try {
    const run = await resumeAnimeStudioRun(signed.admin, signed.userId, runId, requestedTemplate(input));
    if (!run) return refused(404, 'RUN_NOT_FOUND', 'This scene was not found.');
    driveAfter(input, signed.admin, run, true);
    return { ok: true, body: { run: await toAnimeStudioRunDto(signed.admin, run) } };
  } catch (error) {
    return failure(input, error, 'anime_studio_resume_failed');
  }
}

/** One template's runs, never every template's: a screen picks up the last one it is answered. */
export async function listAnimeStudioRunsForRoute(input: GenerationRouteOperationInput): Promise<GenerationRouteResult> {
  const signed = await signedIn(input);
  if (isResult(signed)) return signed;
  const recipe = findStudioRecipe(requestedTemplate(input));
  if (!recipe) return unknownTemplate();
  try {
    const { data, error } = await signed.admin.from('anime_studio_runs')
      .select('*')
      .eq('user_id', signed.userId)
      .eq('template', recipe.id)
      .order('created_at', { ascending: false })
      .limit(LIST_LIMIT);
    if (error) throw error;
    const runs = await Promise.all(((data ?? []) as AnimeStudioRunRow[]).map((run) => toAnimeStudioRunDto(signed.admin, run)));
    return { ok: true, body: { runs } };
  } catch (error) {
    return failure(input, error, 'anime_studio_list_failed');
  }
}
