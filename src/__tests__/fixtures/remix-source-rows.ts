import { createStoredRows } from '@/__tests__/fixtures/stored-rows';

type Row = Record<string, unknown>;
type Source = { id: string; user_id: string };

/** A source's post as the feed shows it: public, live, visible and the creator's own. */
export function exposedPostOf(source: Source) {
  return {
    id: `post-of-${source.id}`,
    user_id: source.user_id,
    generation_id: source.id,
    category: 'image',
    post_format: 'media',
    source_kind: 'magicbooklet',
    visibility: 'public',
    archived_at: null,
    review_status: 'visible',
    is_nsfw: false,
  };
}

/** A source's post shared by link: "Anyone with the link", stored `unlisted`, under an id of its own. */
export function linkOnlyPostOf(source: Source, postId: string) {
  return { ...exposedPostOf(source), id: postId, visibility: 'unlisted' };
}

/**
 * A creation as the remix gate reads one that is shared by link: not public, with its own
 * archive and removal marks, which the gate asks of a link-only creation (`remix-access.ts`).
 */
export function linkOnlySource<T extends Source>(source: T) {
  return { ...source, is_public: false, archived_at: null, moderation_removed_at: null };
}

export type RemixSourceRowOptions = {
  /** The source's post, exposed by default. */
  posts?: Row[];
  /** `post_resource_bundles` rows: a recipe on the post. */
  recipes?: Row[];
  /** `post_resource_bundle_purchases` rows: who unlocked which recipe. */
  purchases?: Row[];
  /** `user_blocks` rows: who blocked whom. */
  blocks?: Array<{ blocker_user_id: string; blocked_user_id: string }>;
  /** Guest profiles and the account each was linked into. */
  profiles?: Array<{ id: string; merged_into_user_id: string }>;
  /**
   * `post_media` rows that name their creation: the items of a multi-creation post
   * (`post_media.generation_id`). None by default, as on every other post.
   */
  postMedia?: Array<{ id: string; post_id: string; generation_id: string | null }>;
};

/**
 * What a generation start reads before it credits a run to someone else's
 * public source (`source-generation.ts`, asking `remix-access.ts`): the
 * caller's linked accounts, the source's post, any block between the two, a
 * recipe on the post and who unlocked it. By default the post is exposed, with
 * no recipe and no block, so the run is credited.
 */
export function remixSourceTables(
  source: Source | null,
  {
    posts = source ? [exposedPostOf(source)] : [],
    recipes = [],
    purchases = [],
    blocks = [],
    profiles = [],
    postMedia = [],
  }: RemixSourceRowOptions = {},
) {
  return {
    profiles,
    posts,
    post_media: postMedia,
    user_blocks: blocks,
    post_resource_bundles: recipes,
    post_resource_bundle_purchases: purchases,
  };
}

/** Those tables as stored rows (`createStoredRows`), which refuse any other table. */
export function createRemixSourceRows(source: Source | null, options: RemixSourceRowOptions = {}) {
  return createStoredRows(remixSourceTables(source, options));
}
