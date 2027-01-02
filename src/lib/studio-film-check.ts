import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import type { AnimeStudioRunRow } from '@/lib/anime-studio-run-service';
import type { AnimeStudioScene } from '@/lib/anime-studio-writer';
import { logBackendError, logBackendInfo, logBackendWarning } from '@/lib/backend-logger';
import { resolveOwnedStoredMediaUrl } from '@/lib/server-helpers';
import { findStudioRecipe, studioTemplateIds } from '@/lib/studio-recipes';
import { wakeStudioWriter } from '@/lib/studio-write-wake';

/**
 * A look at a finished film against what it was made from, by models, with nobody waiting for it
 * (`StudioRecipe.checksFilm`). The person has their clip by then. What is found is kept on the run and logged for the
 * operators: nothing is made again because of it, and nobody is charged for it.
 *
 * It is made in a server call of its own, the one a part of a write is made in (`studio-write-wake.ts`): the pass that
 * ends the run starts it, and the cron starts it again for a film that is still to be looked at.
 *
 * It is switched off unless `STUDIO_FILM_CHECK` is `1`. It sends a person's pictures and their finished film to two AI
 * models for our own records, while the privacy page and the app's question say that what they give is sent only to make
 * their result (review of PR 1254): those words are changed before it is switched on.
 */

/** One thing that is wrong with a film. */
export type StudioFilmFault = Readonly<{
  /** missing: a panel that is not in it. act: another act. turned: facing the other way, or on the other side. */
  kind: 'missing' | 'order' | 'person' | 'act' | 'turned' | 'place' | 'wounds' | 'line' | 'speaker';
  /** The scene's moment, from 1. */
  moment: number;
  /** The second of the film it is seen or heard at. */
  at?: number;
  told: string;
}>;

export type StudioFilmCheck = Readonly<{
  /** How many moments the film has to show, and how many of them could be looked at. */
  moments: number;
  seen: number;
  /** Whether its lines could be listened to; null for a film in which nobody speaks. */
  heard: boolean | null;
  faults: readonly StudioFilmFault[];
}>;

/** How a run's look at its film stands (`anime_studio_runs.film_check`). */
export type StudioFilmCheckState =
  | Readonly<{ status: 'pending'; tries: number }>
  | Readonly<{ status: 'checked'; tries: number; checkedAt: string } & StudioFilmCheck>
  | Readonly<{ status: 'given_up'; tries: number }>;

export type StudioFilmCheckInput = Readonly<{
  scene: AnimeStudioScene;
  /** Links that can be read without a session. */
  filmUrl: string;
  pageUrls: readonly string[];
  /** What the run drew and the film was given, by the names it went under. */
  drawings: ReadonlyArray<Readonly<{ handle: string; url: string }>>;
  /** Absolute time (ms) it must be answered by. */
  answerBy: number;
}>;

const TABLE = 'anime_studio_runs';
const MOST_TRIES = 3;
/** The longest one look may take, inside a run's lease (`ANIME_STUDIO_LOCK_TTL_MS`), which is not renewed for it. */
const LOOK_MS = 280_000;
const LEASE_MS = 5 * 60_000;
/** A film this old that nobody has looked at was not started on, or its look died. */
const LEFT_ALONE_MS = 3 * 60_000;
/** Looks the cron starts in one pass: each asks some forty questions of models that everybody shares. */
const MOST_STARTED = 1;

export const FILM_CHECK_PENDING: StudioFilmCheckState = { status: 'pending', tries: 0 };

export function isStudioFilmCheckOn(): boolean {
  return process.env.STUDIO_FILM_CHECK === '1';
}

type Dependencies = Readonly<{
  now: () => number;
  signMedia: typeof resolveOwnedStoredMediaUrl;
  wake: (runId: string) => Promise<unknown>;
}>;
const DEFAULT_DEPENDENCIES: Dependencies = {
  now: () => Date.now(),
  signMedia: (...args) => resolveOwnedStoredMediaUrl(...args),
  wake: (runId) => wakeStudioWriter(runId),
};

/** The films still to be looked at that nobody is looking at, oldest first. */
function waiting(client: SupabaseClient, nowMs: number, limit: number) {
  return client.from(TABLE).select('id')
    .in('template', studioTemplateIds())
    .eq('status', 'succeeded')
    .eq('film_check->>status', 'pending')
    .or(`locked_at.is.null,locked_at.lt.${new Date(nowMs - LEASE_MS).toISOString()}`)
    .lte('updated_at', new Date(nowMs - LEFT_ALONE_MS).toISOString())
    .order('updated_at', { ascending: true })
    .limit(limit);
}

/** Never throws, and neither does the start below: runs people wait for share the cron's job with these. */
export async function hasStudioFilmsToCheck(client: SupabaseClient, nowMs: number = Date.now()): Promise<boolean> {
  return (await findWaiting(client, nowMs, 1)).length > 0;
}

async function findWaiting(client: SupabaseClient, nowMs: number, limit: number): Promise<Array<{ id: string }>> {
  if (!isStudioFilmCheckOn()) return [];
  try {
    const { data, error } = await waiting(client, nowMs, limit);
    if (error) throw error;
    return (data ?? []) as Array<{ id: string }>;
  } catch (error) {
    logBackendWarning('studio_film_checks_not_found', { error });
    return [];
  }
}

/** Starts a call for each film that is still to be looked at: the cron's part. */
export async function startStudioFilmChecks(client: SupabaseClient, dependencies: Partial<Dependencies> = {}): Promise<{ started: number }> {
  const deps = { ...DEFAULT_DEPENDENCIES, ...dependencies };
  let started = 0;
  for (const { id } of await findWaiting(client, deps.now(), MOST_STARTED)) {
    try {
      await deps.wake(id);
      started += 1;
    } catch (cause) {
      logBackendWarning('studio_film_check_not_started', { runId: id, error: cause });
    }
  }
  return { started };
}

async function claim(client: SupabaseClient, runId: string, lockedBy: string, nowMs: number): Promise<(AnimeStudioRunRow & { film_check: StudioFilmCheckState }) | null> {
  const { data: found, error: unread } = await client.from(TABLE).select('film_check').eq('id', runId).eq('status', 'succeeded').maybeSingle();
  if (unread) throw unread;
  const before = (found as { film_check?: StudioFilmCheckState | null } | null)?.film_check;
  if (before?.status !== 'pending') return null;
  const nowIso = new Date(nowMs).toISOString();
  const isFree = `locked_at.is.null,locked_at.lt.${new Date(nowMs - LEASE_MS).toISOString()}`;
  if (before.tries >= MOST_TRIES) {
    // Its last look died before it could say that it was the last: started again for ever, each would be paid for.
    const given: StudioFilmCheckState = { status: 'given_up', tries: before.tries };
    const { error } = await client.from(TABLE).update({ film_check: given, locked_at: null, locked_by: null, updated_at: nowIso })
      .eq('id', runId).eq('film_check->>status', 'pending').or(isFree);
    if (error) throw error;
    return null;
  }
  const { data, error } = await client.from(TABLE)
    // A look that dies with its function has had its try all the same.
    .update({ locked_at: nowIso, locked_by: lockedBy, updated_at: nowIso, film_check: { status: 'pending', tries: before.tries + 1 } })
    .eq('id', runId)
    .in('template', studioTemplateIds())
    .eq('status', 'succeeded')
    .eq('film_check->>status', 'pending')
    .or(isFree)
    .select('*')
    .maybeSingle();
  if (error) throw error;
  return data as (AnimeStudioRunRow & { film_check: StudioFilmCheckState }) | null;
}

/** Looks at one finished film, if it is still to be looked at and nobody is. */
export async function checkStudioFilm(
  input: Readonly<{ client: SupabaseClient; runId: string; lockedBy: string; endsAt: number }>,
  dependencies: Partial<Dependencies> = {},
): Promise<StudioFilmCheckState | null> {
  const deps = { ...DEFAULT_DEPENDENCIES, ...dependencies };
  const { client, runId, lockedBy } = input;
  if (!isStudioFilmCheckOn()) return null;
  const row = await claim(client, runId, lockedBy, deps.now());
  if (!row) return null;
  const { tries } = row.film_check;
  let state: StudioFilmCheckState = tries >= MOST_TRIES ? { status: 'given_up', tries } : { status: 'pending', tries };
  try {
    const found = await look(client, row, Math.min(input.endsAt, deps.now() + LOOK_MS), deps);
    if (found === 'nothing to look at') state = { status: 'given_up', tries };
    else if (found) state = { status: 'checked', tries, checkedAt: new Date(deps.now()).toISOString(), ...found };
  } catch (error) {
    logBackendError('studio_film_check_failed', { runId, tries, error });
  }
  const { error } = await client.from(TABLE)
    .update({ film_check: state, locked_at: null, locked_by: null, updated_at: new Date(deps.now()).toISOString() })
    .eq('id', runId)
    .eq('locked_by', lockedBy);
  if (error) throw error;
  if (state.status === 'checked') {
    const { faults, moments, seen, heard } = state;
    const byKind = Object.fromEntries([...new Set(faults.map(({ kind }) => kind))].map((kind) => [kind, faults.filter((fault) => fault.kind === kind).length]));
    // What is wrong in words stays on the run: it tells what is in a person's own film.
    logBackendInfo('studio_film_checked', { runId, template: row.template, moments, seen, heard, faults: faults.length, ...byKind });
  }
  return state;
}

async function look(client: SupabaseClient, row: AnimeStudioRunRow, answerBy: number, deps: Dependencies): Promise<StudioFilmCheck | null | 'nothing to look at'> {
  const check = findStudioRecipe(row.template)?.checksFilm;
  if (!check || !row.scene || !row.video_generation_id) return 'nothing to look at';
  const drawn = (row.drawings ?? []).filter(({ generationId }) => generationId);
  const { data, error } = await client.from('generations').select('id,output_url').in('id', [row.video_generation_id, ...drawn.map(({ generationId }) => generationId)]);
  if (error) throw error;
  const sign = async (url: string | null | undefined) => (url ? await deps.signMedia(client, url, row.user_id) : null);
  const linkOf = (id: string | null) => sign(((data ?? []) as Array<{ id: string; output_url: string | null }>).find((generation) => generation.id === id)?.output_url);
  const [filmUrl, ...pageUrls] = await Promise.all([linkOf(row.video_generation_id), ...(row.given_pictures ?? []).map(({ url, storagePath }) => sign(storagePath ?? url))]);
  // The person deleted one of them since: there is nothing to hold against the other.
  if (!filmUrl || pageUrls.length === 0 || pageUrls.some((url) => !url)) return 'nothing to look at';
  const drawings = (await Promise.all(drawn.map(async ({ handle, generationId }) => ({ handle, url: await linkOf(generationId) })))).flatMap(({ handle, url }) => (url ? [{ handle, url }] : []));
  return await check({ scene: row.scene, filmUrl, pageUrls: pageUrls as string[], drawings, answerBy });
}
