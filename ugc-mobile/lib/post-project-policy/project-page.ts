/**
 * What a project's page reads of its shots (owner, 2026-12-23), the same in both clients: how many
 * it draws before "Show all", the shot a link names and the prompt that goes with one.
 *
 * It is shared with the web by relative import: keep it free of React Native, Expo and Node
 * imports.
 */

/** The shots drawn before "Show all": the comments and the recipe under them stay in reach. */
export const SHOTS_SHOWN_FIRST = 12;

/** The query that opens one shot (`/showcase/<id>?shot=3`), counted from 1 as the page counts them. */
export const SHOT_PARAM = 'shot';

/** The shot a link names, as an index, or null for one that names none a project of this size has. */
export function readShotParam(value: string | null | undefined, total: number): number | null {
  if (!value || !/^\d{1,3}$/.test(value)) return null;
  const index = Number(value) - 1;
  return index >= 0 && index < total ? index : null;
}

/** A recipe's item, as far as this reads it. */
interface RecipeItem {
  type: string;
  textContent: string | null;
  scope?: { kind: 'all' } | { kind: 'media'; mediaKeys: readonly string[] };
}

/**
 * The exact prompt of a shot, from the recipe as this viewer may read it: a prompt names the
 * files it belongs to. Null while they have not got the recipe, and for a shot it holds none of.
 */
export function promptOfShot(items: readonly RecipeItem[] | null | undefined, mediaKey: string | undefined): string | null {
  if (!items || !mediaKey) return null;
  const item = items.find((candidate) => (
    candidate.type === 'prompt'
    && candidate.scope?.kind === 'media'
    && candidate.scope.mediaKeys.includes(mediaKey)
  ));
  return item?.textContent?.trim() || null;
}
