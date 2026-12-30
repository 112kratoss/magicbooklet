import 'server-only';

import { cache } from 'react';

import type { SupabaseClient } from '@supabase/supabase-js';
import { unstable_cache } from 'next/cache';

import { logBackendError } from '@/lib/backend-logger';
import { isMissingIncrementalCacheError, STUDIO_TEMPLATE_SWITCHES_CACHE_TAG } from '@/lib/public-page-cache';
import { createServiceClient } from '@/lib/server-helpers';
import { STUDIO_TEMPLATE_PAGES } from '@/lib/studio-template-pages';

/**
 * Which of the studio's templates are shown (owner, 2026-12-31). Their cards and screens are built
 * into the website and the app, so an operator's switch in the console (`/admin/templates`,
 * `studio_template_switches`) is what takes one off: it leaves Templates on both, and a new run of
 * it is refused (`createAnimeStudioRun`), an app that still draws its card included. A run
 * already started goes on to its end, and is still there to be opened. No row means on.
 */

export type StudioTemplateSwitch = Readonly<{
  slug: string;
  name: string;
  isOn: boolean;
  /** When it was last switched, or null for one nobody has touched. */
  changedAt: string | null;
}>;

/** Every template of the studio with its switch, in the order Templates draws them. */
export async function listStudioTemplateSwitches(client: SupabaseClient): Promise<StudioTemplateSwitch[]> {
  const { data, error } = await client.from('studio_template_switches').select('template, is_on, changed_at');
  if (error) throw error;
  const switched = new Map(((data ?? []) as Array<{ template: string; is_on: boolean; changed_at: string }>).map((row) => [row.template, row]));
  return STUDIO_TEMPLATE_PAGES.map(({ slug, name }) => ({
    slug,
    name,
    isOn: switched.get(slug)?.is_on !== false,
    changedAt: switched.get(slug)?.changed_at ?? null,
  }));
}

/** The templates that are on, by id: what the app is told (`GET /api/presets`). */
export async function listShownStudioTemplates(client: SupabaseClient): Promise<string[]> {
  return (await listStudioTemplateSwitches(client)).filter(({ isOn }) => isOn).map(({ slug }) => slug);
}

/** Asked before a new run is priced or started. */
export async function isStudioTemplateOn(client: SupabaseClient, template: string): Promise<boolean> {
  const { data, error } = await client.from('studio_template_switches').select('is_on').eq('template', template).maybeSingle();
  if (error) throw error;
  return (data as { is_on: boolean } | null)?.is_on !== false;
}

export async function setStudioTemplateSwitch(
  client: SupabaseClient,
  { template, isOn, reviewerId }: { template: string; isOn: boolean; reviewerId: string },
): Promise<void> {
  const { error } = await client.from('studio_template_switches').upsert(
    { template, is_on: isOn, changed_by: reviewerId, changed_at: new Date().toISOString() },
    { onConflict: 'template' },
  );
  if (error) throw error;
}

const readSwitchedOff = async () => (await listStudioTemplateSwitches(createServiceClient()))
  .filter(({ isOn }) => !isOn)
  .map(({ slug }) => slug);

/**
 * Kept for the website's ready-made pages, which carry its tag: a switch in the console draws them
 * again at once (`invalidateStudioTemplatePages`). What is kept is the ones that are off, so one that
 * arrives with a later build is on from its first page.
 */
const readKeptSwitchedOff = unstable_cache(readSwitchedOff, ['studio-template-switches:off:v1'], {
  revalidate: 3600,
  tags: [STUDIO_TEMPLATE_SWITCHES_CACHE_TAG],
});

/** Holds nothing. A page that reads it is drawn again in a minute, as `anonymous-home-data.ts` does. */
const readRetryWindowMarker = unstable_cache(async () => true, ['studio-template-switches:retry:v1'], { revalidate: 60 });

/**
 * The same list for the website's own pages. A read that fails shows them all, for a minute: a page
 * is never emptied by a slow database, and a run of one that is off is refused all the same.
 */
export const loadShownStudioTemplates = cache(async (): Promise<string[]> => {
  const all = STUDIO_TEMPLATE_PAGES.map(({ slug }) => slug);
  try {
    const off = await readKeptSwitchedOff().catch((error: unknown) => {
      if (isMissingIncrementalCacheError(error)) return readSwitchedOff();
      throw error;
    });
    return all.filter((slug) => !off.includes(slug));
  } catch (error) {
    logBackendError('studio_template_switches_read_failed', { error });
    // Outside a render there is no window to shorten.
    await readRetryWindowMarker().catch(() => undefined);
    return all;
  }
});
