import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { normalizeCreatorSearchQuery } from '@/lib/public-search';
import { entityResult } from '@/lib/public-search-service';
import {
  SEARCH_STARTER_CREATOR_LIMIT,
  SEARCH_STARTER_ENTITY_LIMIT,
  SEARCH_STARTER_MAX_TERMS,
  SEARCH_STARTER_SEARCH_LIMIT,
  SEARCH_STARTER_SUGGESTED_SEARCHES,
  type SearchStarterCreator,
  type SearchStarterEntity,
  type SearchStarterPeriod,
  type SearchStarterResponse,
  type SearchStarterSearch,
} from '@/lib/search-starter';
import { isSearchableEntity } from '@/lib/search-entity-label';
import { searchThumbnailFromRow } from '@/lib/search-thumbnail';
import { createServiceClient } from '@/lib/server-helpers';

type SearchStarterServiceDependencies = {
  createServiceClient?: typeof createServiceClient;
  /** The hand-picked searches; SEARCH_STARTER_SUGGESTED_SEARCHES by default. */
  suggestedSearches?: readonly string[];
};

export type SearchStarterOptions = {
  /** The verified viewer, a guest included, or null for a visitor with no token. */
  viewerUserId: string | null;
};

const UNEXPECTED_ANSWER = 'search_starter returned an unexpected answer.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/**
 * The database's rows, held to their shape. A row that does not have it is a
 * migration and this file out of step, which must be seen as a failure, not
 * drawn as a creator with no handle or served as an empty list.
 */
function entityFromRow(client: SupabaseClient, row: unknown): SearchStarterEntity {
  if (
    !isRecord(row)
    || !isText(row.query)
    || !row.query.trim()
    || !(row.kind === 'model' || row.kind === 'tool')
    || !isText(row.key)
    || !isText(row.label)
    || typeof row.post_count !== 'number'
    || !Number.isFinite(row.post_count)
    || typeof row.post_count_capped !== 'boolean'
  ) {
    throw new Error(UNEXPECTED_ANSWER);
  }
  // Named as full search names it (a model made here by its catalog name),
  // and searched by the query the database counted, which can differ from
  // that name: the name is drawn, the query is sent. Its picture is of a
  // post that search opens, or null.
  return {
    ...entityResult({
      kind: row.kind,
      key: row.key,
      label: row.label,
      post_count: row.post_count,
      post_count_capped: row.post_count_capped,
    }),
    thumbnail: searchThumbnailFromRow(client, row.thumbnail),
    query: row.query,
  };
}

function creatorFromRow(row: unknown): SearchStarterCreator {
  if (
    !isRecord(row)
    || !isText(row.id)
    || !isText(row.username)
    || !isText(row.display_name)
    || !(row.bio === null || typeof row.bio === 'string')
    || !(row.avatar_url === null || typeof row.avatar_url === 'string')
    || typeof row.public_post_count !== 'number'
    || !Number.isFinite(row.public_post_count)
    || typeof row.is_following !== 'boolean'
  ) {
    throw new Error(UNEXPECTED_ANSWER);
  }
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    bio: row.bio,
    avatarUrl: row.avatar_url,
    publicPostCount: Math.max(0, row.public_post_count),
    isFollowing: row.is_following,
  };
}

function searchFromRow(client: SupabaseClient, row: unknown): SearchStarterSearch {
  if (!isRecord(row) || !isText(row.text)) throw new Error(UNEXPECTED_ANSWER);
  return { text: row.text, thumbnail: searchThumbnailFromRow(client, row.thumbnail) };
}

/**
 * Which period a list is of. A database from before 20261115105944 answers
 * no `periods`, and every list of its is the all-time one; so is anything
 * that is not plainly `week`, since a heading may say "this week" only when
 * that is true.
 */
function periodOf(periods: unknown, list: 'entities' | 'creators' | 'searches'): SearchStarterPeriod {
  return isRecord(periods) && periods[list] === 'week' ? 'week' : 'all';
}

/**
 * Whether `/api/search` would search an entity's query as the database
 * counted it. The route reads `q` with normalizeCreatorSearchQuery (NFKC, one
 * space between words, a leading `@` taken off) before the database
 * lowercases it; the database counted the query lowercased with its spaces
 * collapsed and nothing else. A tool's name is free text, so for one such as
 * "Ｍidjourney" (full-width), "Kling²" or "@studio tool" the route would search
 * other words than those counted, and the row could open fewer posts than it
 * says, or a corrected reading. Such a row is left out, never sent.
 */
function isSearchedAsCounted(query: string): boolean {
  return normalizeCreatorSearchQuery(query).toLowerCase() === query;
}

/**
 * The starter read: one call to `search_starter`, which leaves out, in the
 * database and before its limits, everything the lists must never show: a
 * guest, a suspended or deleting account, either side of a block with the
 * viewer, a creator the viewer follows and the viewer; a model or tool one
 * creator alone uses or whose name holds a withdrawn word; a search that
 * finds no post this viewer may see or holds a withdrawn word; a picture of
 * a labelled post or of a creator blocked with the viewer. Labelled, private
 * and hidden posts count for nothing.
 *
 * A list is this week's where the week has enough in it (`periods`): models,
 * tools and creators by what their posts gained in the last 7 days against
 * their own three weeks before, searches from the phrases posts write. The
 * hand-picked terms sent here fill the searches up to six.
 */
export async function getSearchStarter(
  options: SearchStarterOptions,
  dependencyOverrides?: SearchStarterServiceDependencies,
): Promise<SearchStarterResponse> {
  const client = (dependencyOverrides?.createServiceClient ?? createServiceClient)();
  const terms = (dependencyOverrides?.suggestedSearches ?? SEARCH_STARTER_SUGGESTED_SEARCHES)
    .map((term) => term.trim())
    .filter(Boolean)
    .slice(0, SEARCH_STARTER_MAX_TERMS);
  const { data, error } = await client.rpc('search_starter', {
    p_viewer_user_id: options.viewerUserId,
    p_terms: terms,
    p_entity_limit: SEARCH_STARTER_ENTITY_LIMIT,
    p_creator_limit: SEARCH_STARTER_CREATOR_LIMIT,
    p_search_limit: SEARCH_STARTER_SEARCH_LIMIT,
  });
  if (error) throw error;
  if (
    !isRecord(data)
    || !Array.isArray(data.entities)
    || !Array.isArray(data.creators)
    || !Array.isArray(data.searches)
  ) {
    throw new Error(UNEXPECTED_ANSWER);
  }

  return {
    // The caps are the database's too; held here so the answer's size never
    // rests on one side alone.
    entities: data.entities
      .slice(0, SEARCH_STARTER_ENTITY_LIMIT)
      .map((row) => entityFromRow(client, row))
      .filter((entity) => isSearchableEntity(entity) && isSearchedAsCounted(entity.query)),
    creators: data.creators.slice(0, SEARCH_STARTER_CREATOR_LIMIT).map(creatorFromRow),
    searches: data.searches
      .slice(0, SEARCH_STARTER_SEARCH_LIMIT)
      .map((row) => searchFromRow(client, row))
      // A phrase is searched as the database held it, as an entity's query is.
      .filter((search) => isSearchedAsCounted(search.text.toLowerCase())),
    periods: {
      entities: periodOf(data.periods, 'entities'),
      creators: periodOf(data.periods, 'creators'),
      searches: periodOf(data.periods, 'searches'),
    },
  };
}
