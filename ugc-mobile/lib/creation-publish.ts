import type { InfiniteData, QueryClient } from '@tanstack/react-query';

import type { MagicbookletApiClient } from '@/lib/api-client';
import {
  buildCreationMadeWithRow,
  buildOptimisticOwnerPostListItem,
  buildPublishGenerationPostPayload,
  createMadeWithRow,
  foldRecipeSummaryIntoPreview,
  getComposerVisibility,
  getCreationPostTitleSuggestion,
  getDefaultPostComposerDraft,
  migratePostComposerResourceDraftToCards,
  sanitizePostComposerResourceCardIds,
  upsertOptimisticOwnerPostInfiniteData,
  validatePostComposerDraft,
  willAttachGenerationReferences,
  withCreationRecipeDefaults,
  withRestoredCreationChoices,
  type PostComposerDraft,
  type PostComposerValidationOptions,
  type PostComposerValidationResult,
} from '@/lib/post-new-view-model';
import { truncateInfiniteDataToFirstPage } from '@/lib/profile-media-query';
import { adjustProfileStats, invalidateProfileStats } from '@/lib/profile-stats';
import { refreshShowcaseFeedTimelines } from '@/lib/showcase-feed-lane-refresh';
import type { GenerationListItem, OwnerPostsResponse } from '@/lib/types';

/**
 * A creation's post: what its draft starts as, how it is sent and what a publish moves in the
 * caches. Lifted out of the composer (`app/post/new.tsx`) so anything else that publishes a
 * creation holds the composer's own draft and sends it the composer's own way (the creator's
 * publish card on wide windows, W5 of the large-screen plan). One publish path:
 * `__tests__/creation-publish.test.ts` fails if the composer grows a second copy.
 */

/** The draft a new post opens on, before anything is chosen: an upload of media, made with nothing yet. */
export function getNewPostStart(): PostComposerDraft {
  return {
    ...getDefaultPostComposerDraft(),
    mode: 'upload',
    proofMode: 'media',
    category: 'image',
    madeWithRows: [createMadeWithRow()],
  };
}

/**
 * Where a post of a creation starts: the creation as media, made with Magic Booklet and its model,
 * a title suggested for the recipe it starts on, and (for a new post) a free recipe with the exact
 * prompt in it (owner, 2026-11-03). A draft that already holds this creation is returned as it is.
 * `keepsRecipe` is an edit's: a saved post's recipe is the post's own, never the defaults.
 */
export function startCreationDraft(
  current: PostComposerDraft,
  creation: GenerationListItem,
  options: { keepsRecipe?: boolean } = {},
): PostComposerDraft {
  if (current.selectedGenerationId === creation.id) return current;
  const category = creation.category === 'video' || creation.category === 'motion' || creation.category === 'ugc-ad'
    ? 'video'
    : 'image';
  const withRecipe = options.keepsRecipe ? current : withCreationRecipeDefaults(current, creation);
  return {
    ...withRecipe,
    mode: 'creation',
    proofMode: 'media',
    selectedGenerationId: creation.id,
    title: current.title || getCreationPostTitleSuggestion(creation, withRecipe.resource.accessMode).title,
    contentText: '',
    sourceTool: 'Magic Booklet',
    sourceToolSlug: 'magicbooklet',
    madeWithRows: [buildCreationMadeWithRow(creation.model)],
    category,
  };
}

/**
 * A draft kept on the device, as it opens again over where its post starts (`starting`). The
 * creation choices an older build's draft lacks come from the start (an edit's from its post), and
 * a new post's draft on No recipe for a creation that carries one moves to Free or its remix's
 * terms (#711's review). `creation` is the creation a new post was opened for; an edit has none.
 */
export function restoreKeptDraft(
  kept: PostComposerDraft,
  starting: PostComposerDraft,
  creation: GenerationListItem | null,
  options: { isEdit: boolean; opensPublic?: boolean },
): PostComposerDraft {
  return withRestoredCreationChoices({
    ...kept,
    // An older build could save a draft as unlisted, which is private now.
    // Opened from Share, the post is being published, as in the prefill.
    visibility: options.opensPublic ? 'public' : getComposerVisibility(kept.visibility),
    // Drafts saved by older builds can carry duplicate card ids; dedupe
    // them before they become React keys and edit/remove targets. Their
    // summary, a field the composer no longer has, becomes the one preview.
    resource: foldRecipeSummaryIntoPreview(sanitizePostComposerResourceCardIds(
      migratePostComposerResourceDraftToCards(kept.resource),
    )),
    // A creation's Made with is locked to the row publishing stores, so it
    // is the creation's, never the kept one: older builds kept the
    // model's id there.
    ...(creation && !options.isEdit ? { madeWithRows: [buildCreationMadeWithRow(creation.model)] } : {}),
  }, starting, creation, { isEdit: options.isEdit });
}

/** The `from` parameter the creator's publish card opens the composer with: the draft it opens on was typed a moment ago, on the card. */
export const CREATOR_CARD_HAND_OVER = 'creator-card';

/**
 * What the composer says as it opens on a kept draft: media that could not be brought back, or
 * that the unfinished post was recovered. Handed over from the creator's card nothing was
 * recovered, the person was typing it a moment ago, so nothing is said (lost media still is).
 */
export function describeKeptDraftOpened(
  lostMessage: string | null,
  options: { handedOver: boolean },
): { tone: 'danger' | 'neutral'; title: string; body: string } | null {
  if (lostMessage) return { tone: 'danger', title: 'Some media could not be restored', body: lostMessage };
  if (options.handedOver) return null;
  return { tone: 'neutral', title: 'Draft restored', body: 'Your unfinished post was recovered on this device.' };
}

/** The mature switch of a post, in the composer and on the creator's publish card. */
export const MATURE_POST_LABEL = 'Mark as NSFW / mature';
export const MATURE_POST_DETAIL = 'Cover this post until viewers choose to reveal it. Community rules still apply.';

/**
 * What is said once a new post is made: live, shared by link (its recipe, when it has one, on offer
 * from the link: decision D5), or private, where a recipe waits as a draft.
 */
export function describeNewPostSaved(draft: Pick<PostComposerDraft, 'visibility' | 'resource'>): string {
  const hasRecipe = draft.resource.accessMode !== 'none';
  if (draft.visibility === 'public') return 'Your post is now live in your profile.';
  if (draft.visibility === 'unlisted') {
    return hasRecipe
      ? 'Your post is saved. Anyone with the link can open it and unlock its recipe.'
      : 'Your post is saved. Anyone with the link can open it.';
  }
  return hasRecipe
    ? 'Your post is saved. Its recipe stays a draft until the post is public or shared by link.'
    : 'Your post is saved to your profile.';
}

/**
 * Whether a draft can be sent, and the words for what stops it: the composer's checks, with the
 * creation's saved inputs counted as recipe items where a publish copies them in, and a creation's
 * post held until its creation is read (`skipCreationRead` for an edit, whose post has it already).
 */
export function validateDraftForPublish(
  draft: PostComposerDraft,
  creation: GenerationListItem | null,
  skipCreationRead = false,
  options: PostComposerValidationOptions = {},
): PostComposerValidationResult {
  const result = validatePostComposerDraft(draft, {
    ...options,
    // A publish or an edit's save copies the creation's saved inputs into its recipe.
    includesCreationReferences: willAttachGenerationReferences(creation, draft),
  });
  if (!result.valid) return result;
  if (draft.mode === 'creation' && !creation && !skipCreationRead) {
    return { valid: false, message: 'Choose a finished creation before publishing.' };
  }
  return result;
}

/**
 * Publishes a creation as the draft says, through `/api/showcase/publish`. The server holds one
 * post per creation (`posts.generation_id` is unique), so a repeat writes over that post; the
 * idempotency key and its refusals are `POST /api/posts`'s, the upload and text branch's.
 */
export function publishCreationDraft(
  api: Pick<MagicbookletApiClient, 'publishGeneration'>,
  creation: GenerationListItem,
  draft: PostComposerDraft,
  options: {
    /**
     * Never over a post the creation already has (the server answers 409 `CREATION_ALREADY_POSTED`
     * with the post's id, as it does the app's Share link). The composer opens only on a creation
     * with no post and writes over none unasked; a card left on screen can be out of date.
     */
    onlyIfUnposted?: boolean;
  } = {},
) {
  const payload = buildPublishGenerationPostPayload(creation, draft);
  return api.publishGeneration(options.onlyIfUnposted ? { ...payload, onlyIfUnposted: true } : payload);
}

/** What a post just made changes on screen before any read comes back. */
export function applyNewPostToCaches(
  queryClient: QueryClient,
  userId: string | null | undefined,
  postId: string | null | undefined,
  draft: PostComposerDraft,
) {
  // The header's Posts count moves now; the profile refetch confirms it.
  adjustProfileStats(queryClient, userId, { posts: 1 });
  const optimisticPost = buildOptimisticOwnerPostListItem(postId, draft);
  if (optimisticPost) {
    queryClient.setQueryData<InfiniteData<OwnerPostsResponse>>(
      ['profile-owner-posts', userId],
      (current) => upsertOptimisticOwnerPostInfiniteData(current, optimisticPost)
    );
  }
  // Your Sales keeps the list it read, so a post made with a recipe, a new
  // listing, was missing from it; an edit refreshes it with the screens it
  // returns to.
  void queryClient.invalidateQueries({ queryKey: ['seller-dashboard-posts', userId] });
}

/** The reads a new or saved post makes stale. */
export async function invalidatePostCaches(queryClient: QueryClient, userId: string | null | undefined) {
  // Collapse the paginated profile caches first — invalidating them while several pages are
  // loaded would refetch every one of those pages.
  queryClient.setQueryData(['profile-generations', userId], truncateInfiniteDataToFirstPage);
  queryClient.setQueryData(['profile-owner-posts', userId], truncateInfiniteDataToFirstPage);

  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ['post-new-generations', userId] }),
    queryClient.invalidateQueries({ queryKey: ['profile-generations', userId] }),
    queryClient.invalidateQueries({ queryKey: ['profile-owner-posts', userId] }),
    // The header's post count and the seller total ride on the profile.
    invalidateProfileStats(queryClient, userId),
    queryClient.invalidateQueries({ queryKey: ['generations', userId] }),
    // Only the Recent timeline is read again, where the new post belongs at
    // the top. Reading a ranked lane again re-ranked every loaded page of Home
    // and Explore behind the composer (`showcase-feed-lane-refresh.ts`).
    refreshShowcaseFeedTimelines(queryClient),
    // Home's shelf asks a member who has never posted to post; after a first
    // post it offers the next thing instead.
    queryClient.invalidateQueries({ queryKey: ['home-shelf'] }),
  ]);
}

/** The screens a saved edit can return to, which still hold the post as it was. */
export async function invalidateEditedPostCaches(queryClient: QueryClient, userId: string | null | undefined, postId: string) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ['immersive-preview-source'] }),
    queryClient.invalidateQueries({ queryKey: ['showcase-post', postId] }),
    queryClient.invalidateQueries({ queryKey: ['owner-text-post', postId] }),
    queryClient.invalidateQueries({ queryKey: ['seller-dashboard-posts', userId] }),
    // The post page keeps its recipe for a minute, and showed the price and cards from before the save.
    queryClient.invalidateQueries({ queryKey: ['post-resource-bundle', postId] }),
    // A project's shots are read apart from the post (`projectQueryKeys`).
    queryClient.invalidateQueries({ queryKey: ['project', postId] }),
  ]);
}
