import type {
  GenerationListItem,
  OwnerPostListItem,
  ProfileResponse,
  ProfileShareSourceSurface,
  ProfileStatsResponse,
  ShowcaseFeedItem,
} from '@/lib/types';
import {
  buildImmersiveShowcaseItems,
  getGenerationOutputCount,
  type ImmersivePreviewItem,
  type PreviewViewerSource,
} from './immersive-preview-view-model';

import { isCreationLibraryMember } from './creation-library';
import {
  getGenerationKind,
  getGenerationLabel,
  getGenerationRenderableMediaKind,
  type GenerationMediaKind,
} from './generation-media';
import { formatCompactCount, formatRelativeTime } from './home-view-model';
import { currentInviteShareCode } from './invite-share-code-state';
import { withInviteShareCode } from './invite-share-link/invite-share-link';
import type { WarmImage } from './media-image-warmup';
import { mediaItemAspectRatio } from './media-zoom-transition';
import { POST_VISIBILITY_WORDS } from './post-publish-policy/post-visibility';
import { projectOfMedia, type ProjectSummary } from './post-project-policy/post-project-policy';
import { FREE_RECIPE_LABEL, UNKNOWN_AMOUNT_LABEL, formatUnlockCreditPrice } from './pricing';
import { creationSelectionRefusal, MULTI_CREATION_WORDS } from './multi-creation-post-policy/multi-creation-post-policy';
import { postViewCountLabels, type ViewCountLabels } from './view-count/view-count';

export type ProfilePreviewState = 'image' | 'videoPoster' | 'videoFallback' | 'text' | 'audio' | 'artFallback';

export interface ProfileMediaCard {
  id: string;
  title: string;
  label: 'Saved' | 'Creation' | 'Post';
  meta: string;
  mediaUrl: string | null;
  previewUrl?: string | null;
  previewThumbhash?: string | null;
  previewCacheKey?: string;
  previewExpiresAt?: string | null;
  previewStatus?: 'pending' | 'processing' | 'ready' | 'failed';
  mediaKind: 'image' | 'video' | null;
  /**
   * width / height of the media as the reel draws it, for a tile the reel grows
   * out of; null when the media's size is unknown. The cell crops the media to
   * its own shape, which is not this one.
   */
  aspectRatio?: number | null;
  /**
   * The post as the reel lists it, for a tile the reel grows out of: the window
   * carries its rail and caption from the first frame (`ZoomStill.post`).
   */
  post?: ImmersivePreviewItem | null;
  /** A creation that is words, or sound, rather than a picture or video. */
  previewKind?: 'text' | 'audio';
  previewText?: string;
  previewState?: ProfilePreviewState;
  previewStatusLabel?: string;
  isGridReady?: boolean;
  /** A project whose cover is still being made: its tile waits on a plate, and the list is read again. */
  isCoverOnItsWay?: boolean;
  isArchived?: boolean;
  /** A run that failed: listed under the Failed scope, its tile opens the run's status page. */
  runFailed?: boolean;
  /** Moderation took the creation down: the tile says so on a plate and never draws its media. */
  moderationRemoved?: boolean;
  /**
   * What a template's output reports in place of its post state: a finished
   * step of a run that ended without succeeding, which can never be posted.
   */
  templateNote?: string | null;
  /**
   * On a Creation: why it cannot go in a post with other creations ("Post together"), or null
   * when it can (`creationSelectionRefusal`). The server checks again at publish.
   */
  postTogetherRefusal?: string | null;
  /**
   * How many files the run made, when it made more than one: the tile marks
   * it, and the details slide lists them all.
   */
  outputCount?: number | null;
  /** On a project's tile, what its count says of it; null on any other post. */
  project?: ProjectSummary | null;
  badge?: string;
  detailLabel?: string;
  statusLabel?: string;
  linkedPostLabel?: string;
  visibilityLabel?: string;
  mediaTypeLabel?: string;
  avatarUrl?: string | null;
  avatarLabel?: string;
  countLabel?: string;
  /**
   * A Posts tile's views, drawn bottom left beside its state (post view counts;
   * `lib/view-count`): null at 0, for a post that is not public or archived, and
   * where the server leaves the count out. Creations and Saved draw none.
   */
  viewLabels?: ViewCountLabels | null;
  viewerSource: PreviewViewerSource;
  sourceId: string;
  artVariant: 'kingdom' | 'city' | 'runner' | 'tree' | 'portal';
  href: string;
}

export interface ProfileStat {
  label: 'Creations' | 'Posts' | 'Saved';
  value: string;
}

export type ProfileMediaTab = 'Saved' | 'Creations' | 'Posts';

/**
 * Where the profile tab opens with no route params. `Creations` because it is
 * the first stat the hero card prints, the first segment of the control below
 * it, and the only one of the three that is the reader's own work -- the screen
 * used to open on media saved from other people.
 */
export const DEFAULT_PROFILE_MEDIA_TAB: ProfileMediaTab = 'Creations';

export type ProfileMediaSwipeDirection = 'left' | 'right';

/**
 * Same order as `getProfileStats` below, which the hero card prints directly
 * above this control. Design principles' Consistency — "once you establish a
 * behavior or appearance for an element, apply it throughout": the counts and
 * the control that switches between the collections they count cannot list
 * them two different ways.
 */
export const PROFILE_MEDIA_TABS: ProfileMediaTab[] = ['Creations', 'Posts', 'Saved'];

export const FALLBACK_PROFILE_MEDIA: ProfileMediaCard[] = [
  {
    id: 'preview-saved-island',
    title: 'Saved Island',
    label: 'Saved',
    meta: 'Preview',
    mediaUrl: null,
    mediaKind: 'image',
    previewState: 'artFallback',
    isGridReady: true,
    avatarLabel: 'Preview',
    countLabel: '0',
    viewerSource: 'profile-saved',
    sourceId: 'preview-saved-island',
    artVariant: 'tree',
    href: '/showcase',
  },
  {
    id: 'preview-crystal-portal',
    title: 'Crystal Portal',
    label: 'Creation',
    meta: 'Preview',
    mediaUrl: null,
    mediaKind: 'image',
    previewState: 'artFallback',
    isGridReady: true,
    avatarLabel: 'Preview',
    countLabel: '0',
    viewerSource: 'profile-creations',
    sourceId: 'preview-crystal-portal',
    artVariant: 'portal',
    href: '/(tabs)/creator',
  },
  {
    id: 'preview-cyber-shot',
    title: 'Cyber Shot',
    label: 'Post',
    meta: 'Preview',
    mediaUrl: null,
    mediaKind: 'video',
    previewState: 'artFallback',
    isGridReady: true,
    avatarLabel: 'Preview',
    countLabel: '0',
    viewerSource: 'profile-posts',
    sourceId: 'preview-cyber-shot',
    artVariant: 'city',
    // The composer, where a post is made, as the Saved and Creation samples
    // open where theirs are found and made; it sends a signed-out visitor to
    // sign in and back. It opened Your Sales, a seller's money screen.
    href: '/post/new',
  },
];

export function getProfileName(profile: ProfileResponse | null | undefined, email?: string | null) {
  return profile?.displayName?.trim()
    || profile?.username?.trim()
    || profile?.suggestedUsername?.trim()
    || getEmailLocalPart(email)
    || 'Creator';
}

export function getProfileHandle(profile: ProfileResponse | null | undefined, email?: string | null) {
  const handle = profile?.username?.trim() || profile?.suggestedUsername?.trim() || getEmailLocalPart(email) || 'creator';
  return `@${handle.replace(/^@+/, '')}`;
}

export function getProfileInitials(profile: ProfileResponse | null | undefined, email?: string | null) {
  const name = getProfileName(profile, email);
  const words = name
    .replace(/@/g, '')
    .split(/[\s._-]+/)
    .map((word) => word.trim())
    .filter((word) => word && !/^\d+$/.test(word));

  if (words.length === 0) return 'C';
  return words.slice(0, 2).map((word) => word[0]?.toUpperCase()).join('') || 'C';
}

/** Drawn in a stat slot until its number is known: a 0 there reads as an empty library. */
export const UNKNOWN_PROFILE_STAT_VALUE = UNKNOWN_AMOUNT_LABEL;

/**
 * The server's total when the profile carries one (`stats` on /api/profile,
 * counted with the rules the library lists apply). Until a server without it
 * is gone, a loaded library falls back to what has been paged in so far, with
 * a `+` when more pages wait, rather than claiming a total nobody gave us. A
 * library that has not answered yet is unknown, never 0.
 */
function profileStatValue(total: number | null | undefined, count: number, hasMore: boolean | undefined, loaded: boolean) {
  if (typeof total === 'number' && Number.isFinite(total)) return formatCompactCount(total);
  if (!loaded) return UNKNOWN_PROFILE_STAT_VALUE;
  const value = formatCompactCount(count);
  return hasMore ? `${value}+` : value;
}

export function getProfileStats({
  totals,
  generationsCount,
  generationsHasMore,
  generationsLoaded = true,
  postsCount,
  postsHasMore,
  postsLoaded = true,
  savedCount,
  savedHasMore,
  savedLoaded = true,
}: {
  /** The profile's server-counted totals, when it has them. */
  totals?: Pick<ProfileStatsResponse, 'creations' | 'posts' | 'saved'> | null;
  generationsCount: number;
  generationsHasMore?: boolean;
  /** False until the library's first page has answered. */
  generationsLoaded?: boolean;
  postsCount: number;
  postsHasMore?: boolean;
  postsLoaded?: boolean;
  savedCount: number;
  savedHasMore?: boolean;
  savedLoaded?: boolean;
}): ProfileStat[] {
  return [
    { label: 'Creations', value: profileStatValue(totals?.creations, generationsCount, generationsHasMore, generationsLoaded) },
    { label: 'Posts', value: profileStatValue(totals?.posts, postsCount, postsHasMore, postsLoaded) },
    { label: 'Saved', value: profileStatValue(totals?.saved, savedCount, savedHasMore, savedLoaded) },
  ];
}

export type ProfilePostsScope = 'active' | 'archived';
/** Creations have a third scope: the runs that failed. */
export type ProfileCreationsScope = ProfilePostsScope | 'failed';

/** A chip over a library, typed by that library's own scopes: Posts' chips cannot name Failed. */
export interface ProfileScopeOption<Scope extends string> {
  value: Scope;
  label: string;
}

function scopeOptionLabel(name: string, count: number | undefined) {
  return count === undefined ? name : `${name} (${count})`;
}

/**
 * The scope chips over Creations, in order. Failed runs have a chip of their
 * own beside Active: as a strip above the Active grid, an account with a run of
 * failures saw rows of them before its first creation. The chip shows while a
 * run failed (the server's total, `getOwnerCreationScopeCounts`), and stays
 * while it is the one chosen, so clearing the last failure from it leaves its
 * empty state in place rather than moving the page under the reader.
 */
export function getProfileCreationsScopeOptions(
  value: ProfileCreationsScope,
  counts?: Record<ProfileCreationsScope, number>,
): ProfileScopeOption<ProfileCreationsScope>[] {
  const options: ProfileScopeOption<ProfileCreationsScope>[] = [
    { value: 'active', label: scopeOptionLabel('Active', counts?.active) },
  ];
  if ((counts?.failed ?? 0) > 0 || value === 'failed') {
    options.push({ value: 'failed', label: scopeOptionLabel('Failed', counts?.failed) });
  }
  options.push({ value: 'archived', label: scopeOptionLabel('Archived', counts?.archived) });
  return options;
}

/** The scope chips over Posts, Active and Archived: a post is never a failed run. */
export function getProfilePostsScopeOptions(
  counts?: Record<ProfilePostsScope, number>,
): ProfileScopeOption<ProfilePostsScope>[] {
  return [
    { value: 'active', label: scopeOptionLabel('Active', counts?.active) },
    { value: 'archived', label: scopeOptionLabel('Archived', counts?.archived) },
  ];
}

/**
 * The Active and Archived counts on the Posts scope control. The server's
 * totals when the profile carries them, as the Posts stat above it does, so an
 * account with 200 posts does not read "Active (24)" until it scrolls; the
 * loaded tiles otherwise. Archiving moves both totals locally
 * (`adjustProfileStats`), so the chips move with the grid.
 */
export function getOwnerPostScopeCounts(
  totals: Pick<ProfileStatsResponse, 'posts' | 'archivedPosts'> | null | undefined,
  loaded: Record<ProfilePostsScope, number>,
): Record<ProfilePostsScope, number> {
  const posts = totals?.posts;
  const archivedPosts = totals?.archivedPosts;
  return {
    active: typeof posts === 'number' && Number.isFinite(posts) ? posts : loaded.active,
    archived: typeof archivedPosts === 'number' && Number.isFinite(archivedPosts) ? archivedPosts : loaded.archived,
  };
}

/**
 * The Active, Failed and Archived counts on the Creations scope control: the
 * server's totals, counted by the rules the lists apply (`owner_profile_counts`),
 * as the Posts chips and the header's Creations figure read theirs. The loaded
 * runs used to be counted instead, so failures past the first page went
 * unnamed until the reader scrolled to them. A total the server does not send
 * falls back to the loaded count, and archiving moves the totals locally
 * (`creationStatsDelta`).
 */
export function getOwnerCreationScopeCounts(
  totals: Pick<ProfileStatsResponse, 'creations' | 'failedCreations' | 'archivedCreations'> | null | undefined,
  loaded: Record<ProfileCreationsScope, number>,
): Record<ProfileCreationsScope, number> {
  const total = (value: number | undefined, fallback: number) => (
    typeof value === 'number' && Number.isFinite(value) ? value : fallback
  );
  return {
    active: total(totals?.creations, loaded.active),
    failed: total(totals?.failedCreations, loaded.failed),
    archived: total(totals?.archivedCreations, loaded.archived),
  };
}

/**
 * The server's total for the scope a Profile tab shows, counted by the rules the
 * lists apply, or null when it sends none (an older server, a count that
 * failed). Paging reads it to know when a scope smaller than a screenful is
 * whole.
 */
export function getProfileScopeTotal(
  totals: ProfileStatsResponse | null | undefined,
  ...[tab, scope]: ProfileMediaTabScope
): number | null {
  const total = tab === 'Saved'
    ? totals?.saved
    : tab === 'Posts'
      ? scope === 'archived' ? totals?.archivedPosts : totals?.posts
      : scope === 'failed'
        ? totals?.failedCreations
        : scope === 'archived' ? totals?.archivedCreations : totals?.creations;
  return typeof total === 'number' && Number.isFinite(total) ? total : null;
}

/** Under the Wallet card's figure: the payout balance, not the lifetime earnings Your Sales tracks. */
export const WALLET_AVAILABLE_CAPTION = 'Available to withdraw';
/** Under the Wallet card's dash when the payout state could not be read. */
export const WALLET_UNAVAILABLE_CAPTION = 'Balance unavailable';

/**
 * What the profile's Wallet card says. It showed lifetime tracked earnings, a
 * figure a payout request never lowers, so after the first request it claimed
 * money that was no longer there (audit 03-2); it now shows the payout state's
 * withdrawable balance. A failed read wins over a balance still cached from an
 * earlier one, which is the overstatement this card was fixed for. Until the
 * first answer the figure is the dash. The spoken label says what is drawn.
 */
export function getWalletCardContent(payout: {
  data: { availableUsd: string } | null | undefined;
  isError: boolean;
}) {
  if (payout.isError) {
    return {
      value: UNKNOWN_AMOUNT_LABEL,
      caption: WALLET_UNAVAILABLE_CAPTION,
      accessibilityLabel: 'Wallet, balance unavailable',
    };
  }
  const availableUsd = payout.data?.availableUsd;
  if (!availableUsd) {
    return {
      value: UNKNOWN_AMOUNT_LABEL,
      caption: WALLET_AVAILABLE_CAPTION,
      accessibilityLabel: 'Wallet, balance loading',
    };
  }
  return {
    value: availableUsd,
    caption: WALLET_AVAILABLE_CAPTION,
    accessibilityLabel: `Wallet, ${availableUsd} available to withdraw`,
  };
}

/**
 * Sharing your own page is filed as `profile`, as the web files it, and the
 * link carries `?s=profile`, so a visit it brings can be credited to it. It
 * used to go out as `creator-profile`, counted as a visitor's share.
 */
export const OWN_PROFILE_SHARE_SOURCE: ProfileShareSourceSurface = 'profile';

/**
 * It also carries the sharer's invite, `&r=<code>`, as every link the app sends
 * out does (`buildShareUrl` in `viewer-actions.ts`): the signed-in account's by
 * default.
 */
export function ownProfileShareUrl(
  siteUrl: string,
  username: string,
  inviteCode: string | null = currentInviteShareCode(),
) {
  return withInviteShareCode(
    `${siteUrl.replace(/\/$/, '')}/creators/${encodeURIComponent(username)}?s=${OWN_PROFILE_SHARE_SOURCE}`,
    inviteCode,
  );
}

/**
 * A library tab with the scope its chips have chosen, which only that tab's own
 * scopes can be: Posts are never asked about Failed. Saved has no chips, and a
 * scope left out is Active.
 */
export type ProfileMediaTabScope =
  | [tab: 'Creations', scope?: ProfileCreationsScope]
  | [tab: 'Posts', scope?: ProfilePostsScope]
  | [tab: 'Saved'];

export function getProfileMediaEmptyTitle(...[tab, scope]: ProfileMediaTabScope) {
  if (tab === 'Saved') return 'No saved media yet';
  if (tab === 'Creations') {
    if (scope === 'archived') return 'No archived creations';
    return scope === 'failed' ? 'No failed creations' : 'No creations yet';
  }
  return scope === 'archived' ? 'No archived posts' : 'No posts yet';
}

export const PROFILE_MEDIA_EMPTY_BODY = 'This section will fill as you save media, create generations, or publish posts.';

/** Under the empty title. An empty Failed scope is the good case, so it never promises to fill. */
export function getProfileMediaEmptyBody(...[tab, scope]: ProfileMediaTabScope) {
  if (tab === 'Creations' && scope === 'failed') return 'A run that fails shows here. Open it to see what went wrong.';
  return PROFILE_MEDIA_EMPTY_BODY;
}

export function getProfileMediaSwipeTarget(currentTab: ProfileMediaTab, direction: ProfileMediaSwipeDirection) {
  const currentIndex = PROFILE_MEDIA_TABS.indexOf(currentTab);
  if (currentIndex === -1) return currentTab;

  const targetIndex = direction === 'left'
    ? Math.min(PROFILE_MEDIA_TABS.length - 1, currentIndex + 1)
    : Math.max(0, currentIndex - 1);

  return PROFILE_MEDIA_TABS[targetIndex] ?? currentTab;
}

export function generationToProfileMediaCard(item: GenerationListItem): ProfileMediaCard {
  const kind = getGenerationKind(item);
  const mediaKind = getGenerationRenderableMediaKind(kind);
  const outputUrl = item.media?.url ?? item.output_urls?.[0] ?? item.output_url ?? null;
  // A sound file's address is never handed on as `mediaUrl` or as a poster:
  // both are read by picture and video components, and the tile opens the card
  // feed, which is where an audio creation plays. What moderation took down,
  // of any kind, draws the plate that says so instead of itself.
  const isAudio = kind === 'audio';
  const moderationRemoved = Boolean(item.moderation_removed_at);
  const withheld = isAudio || moderationRemoved;
  const mediaUrl = withheld ? null : outputUrl;
  const posterUrl = withheld ? null : item.media?.previewUrl ?? item.previewUrl ?? item.preview_url ?? null;
  // Whether a real derivative exists, as opposed to the source standing in for
  // one: the route answers an image with no poster yet by echoing its own
  // `output_url` back as `preview_url`, so a non-null poster proves nothing on
  // its own.
  const posterReady = item.media?.gridReady ?? Boolean(posterUrl);
  const previewUrl = posterReady ? posterUrl : null;
  const previewText = kind === 'text' && !moderationRemoved
    ? item.prompt || item.description || item.title || 'Saved text generation'
    : undefined;
  const previewState = getGenerationPreviewState({
    kind, mediaKind, mediaUrl, posterReady, posterUrl, previewText, hasAudio: isAudio && !moderationRemoved && Boolean(outputUrl),
  });
  const isArchived = Boolean(item.archived_at);
  // A finished creation earns a tile whether or not its poster job did. The
  // derivative decides what the tile *draws* -- with one it paints the 720px
  // poster, without one a plate -- but it cannot decide whether the reader's
  // own finished work appears in their own library at all. Poster extraction
  // is a separate pipeline that fails on its own schedule, and a video whose
  // ffmpeg run gave up used to vanish from the grid while still playing
  // perfectly in the viewer.
  //
  // The grid still never paints the source itself: streaming originals into a
  // wall of thumbnails is exactly the egress the derivative exists to avoid.
  // A creation whose only source is gone keeps its tile too: the explicit
  // "no longer available" plate is the honest state, and hiding it would read
  // as deletion.
  const sourceUnavailable = Boolean(item.source_unavailable_at);
  // The library rule the card feed and the reel apply as well, so a tile can
  // only ever open onto a list that contains it.
  const isGridReady = isCreationLibraryMember(item, isArchived ? 'archived' : 'active');
  const label = getGenerationLabel(kind, item.audioKind);
  // A template's output carries no prompt: the template names it.
  const isTemplate = item.origin === 'template';
  const runStatus = isTemplate ? item.template?.runStatus : undefined;

  return {
    id: item.id,
    title: item.title || (isTemplate ? item.template?.templateTitle?.trim() || 'Template result' : null) || item.prompt || 'Untitled creation',
    label: 'Creation',
    meta: formatRelativeTime(item.completed_at ?? item.created_at),
    mediaUrl,
    previewUrl,
    previewThumbhash: item.media?.thumbhash ?? null,
    previewCacheKey: item.media?.cacheKey ?? posterUrl ?? item.id,
    previewExpiresAt: item.media?.expiresAt ?? null,
    previewStatus: item.media?.status ?? (posterUrl ? 'ready' : 'pending'),
    mediaKind,
    previewKind: kind === 'text' ? 'text' : previewState === 'audio' ? 'audio' : undefined,
    previewText,
    previewState,
    // "Preview unavailable" is true of the poster and false of the creation:
    // the media is right there, one tap away. Only a card with no media to
    // reach keeps the blunt label.
    previewStatusLabel: moderationRemoved
      ? 'Removed by moderation'
      : sourceUnavailable
        ? 'File no longer available'
        : previewState === 'videoFallback' || (previewState === 'artFallback' && Boolean(mediaUrl))
          ? 'Tap to view media'
          : undefined,
    isGridReady,
    isArchived,
    runFailed: item.status === 'failed',
    moderationRemoved,
    templateNote: runStatus === 'cancelled' || runStatus === 'failed' ? `From template · run ${runStatus}` : null,
    postTogetherRefusal: moderationRemoved || isArchived
      ? MULTI_CREATION_WORDS.refusedUnavailable
      : creationSelectionRefusal({
        status: item.status,
        isTemplateResult: isTemplate,
        model: item.model,
        outputUnavailable: sourceUnavailable,
        // A motion run's output is a clip, which such a post takes as any clip.
        mediaKind: kind === 'motion' ? 'video' : kind,
      }),
    outputCount: getGenerationOutputCount(item),
    badge: label,
    detailLabel: label,
    statusLabel: generationStatusLabel(item.status),
    linkedPostLabel: item.linked_post_id
      ? item.linked_post_archived_at
        ? 'Archived post'
        : item.linked_post_visibility === 'unlisted'
          // As the viewer's chip says it (`getViewerStateChip`): never the stored word.
          ? 'Link-only post'
          : item.linked_post_visibility
            ? `${capitalize(item.linked_post_visibility)} post`
            : 'Linked post'
      : 'Not posted',
    countLabel: '0',
    // A creation's views are its linked post's (post view counts): the owner
    // creations read sends that post's total, and the shared rule decides the
    // rest -- nothing for a creation that was never posted (no count travels
    // with one), nothing for a private, unlisted or archived post, nothing at
    // 0, and nothing where moderation withheld the count. So the tile needs no
    // condition of its own beyond having labels, exactly as a Post tile does.
    viewLabels: postViewCountLabels({
      viewCount: item.linked_post_view_count,
      visibility: item.linked_post_visibility,
      archived: Boolean(item.linked_post_archived_at),
    }),
    viewerSource: 'profile-creations',
    sourceId: item.id,
    artVariant: kind === 'text' ? 'tree' : kind === 'motion' ? 'runner' : kind === 'video' ? 'city' : 'kingdom',
    href: '/profile',
  };
}

/**
 * The picture a tile draws, under the key it is cached by, or null for a tile
 * that draws a plate. `previewState` is the whole answer, so the tile does not
 * second-guess it. It used to fall through to "any image card can paint its own
 * media", which reached past a state that had already decided otherwise: a
 * creation whose poster job failed would pull its full-size original into a grid
 * cell, which is the egress the 720px derivative exists to avoid. Where there is
 * no poster there is a plate.
 */
export function profileTileImage(item: ProfileMediaCard): WarmImage | null {
  const url = item.previewState === 'videoPoster'
    ? item.previewUrl
    : item.previewState === 'image'
      ? item.previewUrl ?? item.mediaUrl
      : null;
  return url ? { url, cacheKey: item.previewCacheKey ?? item.id } : null;
}

export function ownerPostToProfileMediaCard(item: OwnerPostListItem): ProfileMediaCard {
  const isTextPost = item.category === 'text' || item.postFormat === 'text';
  const primaryMedia = item.mediaItems?.[0];
  const descriptor = primaryMedia?.preview;
  // The media's only source is gone: draw the plate with an explicit label and
  // never hand the dead address to an image or player.
  const sourceUnavailable = Boolean(primaryMedia?.sourceUnavailableAt);
  const previewUrl = sourceUnavailable ? null : descriptor?.previewUrl ?? primaryMedia?.previewUrl ?? null;
  const mediaUrl = sourceUnavailable ? null : item.mediaUrl;
  const project = projectOfMedia(item.mediaItems);
  const previewStatus = descriptor?.status ?? primaryMedia?.previewStatus ?? (previewUrl ? 'ready' : 'pending');
  const isCoverOnItsWay = project !== null && !sourceUnavailable && !previewUrl && previewStatus !== 'failed';
  const previewText =
    item.body?.trim()
    || item.prompt?.trim()
    || item.description?.trim()
    || item.title
    || 'A creator-ready idea from the Magic Booklet community.';

  return {
    id: item.id,
    title: item.title || 'Untitled post',
    label: 'Post',
    meta: item.visibility || formatRelativeTime(item.createdAt),
    mediaUrl,
    previewUrl,
    previewThumbhash: descriptor?.thumbhash ?? primaryMedia?.previewThumbhash ?? null,
    previewCacheKey: descriptor?.cacheKey ?? primaryMedia?.previewCacheKey ?? previewUrl ?? item.id,
    previewExpiresAt: descriptor?.expiresAt ?? null,
    previewStatus,
    mediaKind: item.mediaKind,
    project,
    isCoverOnItsWay,
    previewKind: isTextPost ? 'text' : undefined,
    previewText,
    previewState: getProfilePreviewState({
      mediaKind: item.mediaKind,
      mediaUrl,
      previewKind: isTextPost ? 'text' : undefined,
      previewText,
      previewUrl,
    }),
    previewStatusLabel: sourceUnavailable
      ? 'File no longer available'
      : isCoverOnItsWay
        ? 'Preparing…'
        : item.mediaKind === 'video' && !previewUrl ? 'Preview unavailable' : undefined,
    // An image post whose media lives on `posts.output_url` has no `post_media`
    // row to carry a descriptor, so the old check saw no preview and dropped it
    // -- hiding published posts from the grid entirely while the web profile
    // still listed them. getProfilePreviewState already renders that case from
    // `mediaUrl`, so the filter has to accept it too or it discards tiles the
    // renderer could draw. Videos still require a poster, matching `gridReady`
    // being defined as `mediaKind === 'image'` in showcase-media. A project is
    // here without one: its cut has only just gone up when its publish lands
    // on this grid, and its creator would find it missing.
    // Readiness is about whether the tile can be drawn. Whether an archived
    // post belongs in the grid is the grid's call: the Posts tab shows active
    // and archived posts as two scopes, so an archived post must stay
    // renderable rather than be dropped here.
    isGridReady: isTextPost
      ? Boolean(previewText.trim())
      : Boolean(
        sourceUnavailable
        || (descriptor?.gridReady ?? primaryMedia?.gridReady ?? previewUrl)
        || (item.mediaKind === 'image' && mediaUrl)
        || project,
      ),
    isArchived: Boolean(item.archivedAt),
    badge: ownerPostBadge(item),
    statusLabel: item.archivedAt ? 'Archived' : 'Published',
    visibilityLabel: postVisibilityLabel(item.visibility),
    mediaTypeLabel: ownerPostBadge(item),
    countLabel: '0',
    viewLabels: postViewCountLabels({
      viewCount: item.viewCount,
      visibility: item.visibility,
      archived: Boolean(item.archivedAt),
    }),
    viewerSource: 'profile-posts',
    sourceId: item.id,
    artVariant: item.bundle ? 'portal' : item.mediaKind === 'video' ? 'city' : isTextPost ? 'tree' : 'kingdom',
    href: `/showcase/${item.id}`,
  };
}

/**
 * Whether an owned post belongs to one scope of the Posts library: the rule the
 * grid draws its tiles with, and the card feed a tile opens filters by, so the
 * feed holds exactly the posts the grid around the tapped tile showed.
 */
export function isOwnerPostLibraryMember(item: OwnerPostListItem, scope: ProfilePostsScope) {
  const card = ownerPostToProfileMediaCard(item);
  return Boolean(card.isGridReady) && (scope === 'archived' ? Boolean(card.isArchived) : !card.isArchived);
}

export function showcaseToSavedProfileMediaCard(item: ShowcaseFeedItem): ProfileMediaCard {
  const isTextPost = item.category === 'text' || item.postFormat === 'text';
  const previewText = isTextPost ? item.body || item.prompt || item.title : undefined;
  const primaryMedia = item.mediaItems?.[0];
  const descriptor = primaryMedia?.preview;
  const previewUrl = descriptor?.previewUrl ?? primaryMedia?.previewUrl ?? null;

  return {
    id: item.id,
    title: item.title || item.prompt || 'Saved media',
    label: 'Saved',
    meta: item.creator.name,
    mediaUrl: item.mediaUrl,
    previewUrl,
    previewThumbhash: descriptor?.thumbhash ?? primaryMedia?.previewThumbhash ?? null,
    previewCacheKey: descriptor?.cacheKey ?? primaryMedia?.previewCacheKey ?? previewUrl ?? item.id,
    previewExpiresAt: descriptor?.expiresAt ?? null,
    previewStatus: descriptor?.status ?? primaryMedia?.previewStatus ?? (previewUrl ? 'ready' : 'pending'),
    mediaKind: item.mediaKind,
    // Read exactly as the reel reads its first slide, which is this media: the
    // zoom out of this tile lands where the reel draws it.
    aspectRatio: mediaItemAspectRatio(primaryMedia),
    project: projectOfMedia(item.mediaItems),
    // Saved tiles open the reel, which lists them as a saved post.
    post: buildImmersiveShowcaseItems('profile-saved', [item])[0] ?? null,
    previewKind: isTextPost ? 'text' : undefined,
    previewText,
    previewState: getProfilePreviewState({
      mediaKind: item.mediaKind,
      mediaUrl: item.mediaUrl,
      previewKind: isTextPost ? 'text' : undefined,
      previewText,
      previewUrl,
    }),
    previewStatusLabel: item.mediaKind === 'video' && !previewUrl ? 'Preview unavailable' : undefined,
    isGridReady: isTextPost
      ? Boolean(previewText?.trim())
      : descriptor?.gridReady ?? primaryMedia?.gridReady ?? Boolean(previewUrl),
    isArchived: false,
    avatarUrl: item.creator.avatar,
    avatarLabel: item.creator.name || item.creator.username || 'Creator',
    countLabel: formatCompactCount(item.saveCount),
    viewerSource: 'profile-saved',
    sourceId: item.id,
    artVariant: item.creationMode === 'motion' ? 'runner' : item.category === 'video' ? 'city' : 'tree',
    href: `/showcase/${item.id}`,
  };
}

export function savedShowcaseToProfileMediaCards(items: ShowcaseFeedItem[] | null | undefined) {
  return (items ?? [])
    .filter((item) => item.isSaved)
    .map(showcaseToSavedProfileMediaCard)
    .filter((card) => card.isGridReady);
}

function ownerPostBadge(item: OwnerPostListItem) {
  if (item.bundle?.accessMode === 'free') return FREE_RECIPE_LABEL;
  if (item.bundle?.accessMode === 'paid') return formatUnlockCreditPrice(item.bundle.priceUsdCents);
  // A text post is "Text", beside Image, Video and Motion (decision 10,
  // 2026-10-17); "Prompt" names a real prompt only.
  if (item.category === 'text' || item.postFormat === 'text') return 'Text';
  if (item.mediaKind === 'video' || item.category === 'video') return 'Video';
  return 'Post';
}

function generationStatusLabel(status: string | null | undefined) {
  if (status === 'succeeded') return 'Ready';
  if (status === 'processing') return 'Rendering';
  if (status === 'waiting' || status === 'pending') return 'Queued';
  if (status === 'failed') return 'Failed';
  return status ? capitalize(status) : 'Draft';
}

/**
 * What a creation's tile draws.
 *
 * Split from the shared `getProfilePreviewState` because posts and creations
 * disagree about the source: an image post whose media lives on
 * `posts.output_url` has no derivative row and is meant to render from the
 * source, while a creation always has a poster pipeline behind it and must
 * fall back to a plate instead of pulling a full-size original into a grid
 * cell.
 */
function getGenerationPreviewState({
  kind,
  mediaKind,
  mediaUrl,
  posterReady,
  posterUrl,
  previewText,
  hasAudio,
}: {
  kind: GenerationMediaKind;
  mediaKind: 'image' | 'video' | null;
  mediaUrl: string | null;
  posterReady: boolean;
  posterUrl: string | null;
  previewText?: string;
  /** An audio creation with a file to play. */
  hasAudio: boolean;
}): ProfilePreviewState {
  if (kind === 'text') return previewText?.trim() ? 'text' : 'artFallback';
  // Sound has no poster to wait for. Its tile is the audio plate, or, for a
  // file that is gone, the same plate every other unavailable creation draws.
  if (kind === 'audio') return hasAudio ? 'audio' : 'artFallback';
  if (posterReady && posterUrl) return mediaKind === 'video' ? 'videoPoster' : 'image';
  if (mediaKind === 'video' && mediaUrl) return 'videoFallback';
  return 'artFallback';
}

function getProfilePreviewState({
  mediaKind,
  mediaUrl,
  previewKind,
  previewText,
  previewUrl,
}: {
  mediaKind: 'image' | 'video' | null;
  mediaUrl: string | null;
  previewKind?: 'text';
  previewText?: string;
  previewUrl?: string | null;
}): ProfilePreviewState {
  if (previewKind === 'text' && previewText?.trim()) return 'text';
  if (mediaKind === 'video') return previewUrl ? 'videoPoster' : mediaUrl ? 'videoFallback' : 'artFallback';
  if (mediaKind === 'image' && (previewUrl || mediaUrl)) return 'image';
  return 'artFallback';
}

function postVisibilityLabel(visibility: string | null | undefined) {
  if (!visibility) return 'Private';
  // "Anyone with the link" in the pickers; the stored word is never shown.
  if (visibility === 'unlisted') return POST_VISIBILITY_WORDS.unlisted.shortLabel;
  return capitalize(visibility);
}

function capitalize(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return value;
  return `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}`;
}

function getEmailLocalPart(email?: string | null) {
  const localPart = email?.split('@')[0]?.trim();
  return localPart || null;
}

/**
 * First character to show when a creator has no avatar image.
 *
 * Callers pass whatever label they have — sometimes a display name, often a
 * handle. A handle leads with `@`, so taking `name[0]` blindly badges every
 * avatar-less creator with the same "@" instead of their own initial.
 *
 * Only *leading* punctuation is stripped, and any letter is kept whatever the
 * script, so non-Latin names still get their own initial rather than a
 * placeholder.
 */
export function getAvatarInitial(name: string) {
  const cleaned = name.trim().replace(/^[@#~!?.,:;'"`^*_+=\-\/\\|()[\]{}<>\s]+/, '');
  return cleaned[0]?.toUpperCase() || 'C';
}
