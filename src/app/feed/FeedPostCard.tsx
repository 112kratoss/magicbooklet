'use client';

import { CircleCheck, Heart, Layers, Loader2, LockKeyhole, MessageCircle, Repeat2, ShoppingBag } from 'lucide-react';
import Link from 'next/link';
import { memo, useCallback, useState } from 'react';

import PostCommentAvatar from '@/components/PostCommentAvatar';
import PostComments from '@/components/PostComments';
import PostViewCount from '@/components/PostViewCount';
import PublicShareButton from '@/components/PublicShareButton';
import {
    getShowcaseRecommendation,
    ShowcaseFeedbackMenu,
    useFeedCardTelemetry,
    type ShowcaseFeedbackAction,
} from '@/app/showcase/ShowcaseFeedInteraction';
import { FEED_CARD_PLACEHOLDER_ATTRIBUTE } from '@/app/feed/WindowedFeedList';
import ShowcaseMediaCarousel from '@/app/showcase/ShowcaseMediaCarousel';
import RemixCreditLine from '@/app/showcase/RemixCreditLine';
import { coverPlaysInFeed } from '@/app/showcase/use-most-visible-video-tile';
import { buildShowcaseDetailPath } from '@/lib/share';
import { getPostFeedRecipeChip, type PostFeedCard } from '@/lib/post-feed-presentation';
import type { ShowcaseMediaItem } from '@/lib/showcase';

import { remixWithModelLabel } from '../../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import {
    PROJECT_SHOTS_SECTION,
    PROJECT_WORDS,
    projectOfMedia,
    shotCountLabel,
} from '../../../ugc-mobile/lib/post-project-policy/post-project-policy';
import { postViewCountLabels } from '../../../ugc-mobile/lib/view-count/view-count';

export interface FeedDetailContext {
    from: string;
    returnTo: string;
}

// Home's lanes are the feed's only place (the /feed page sends its visitors there).
const DEFAULT_DETAIL_CONTEXT: FeedDetailContext = { from: 'home', returnTo: '/' };

/**
 * Everything on the card that owns its own click. The card-level handler below
 * defers to all of it, so adding an interactive element needs no change here
 * unless it is neither a link nor a button — in which case mark it
 * `data-feed-card-inert`.
 */
const INTERACTIVE_SELECTOR = [
  'a[href]',
  'button',
  'input',
  'textarea',
  'select',
  'label',
  'video',
  'audio',
  'summary',
  '[role="dialog"]',
  '[role="menu"]',
  '[contenteditable="true"]',
  '[data-feed-card-inert]',
].join(', ');

interface FeedPostCardProps {
    card: PostFeedCard;
    isSaved: boolean;
    expanded: boolean;
    commentsOpen: boolean;
    accessToken: string | null;
    /** The viewer wrote this post, so a share by them may claim the work. */
    viewerIsOwner?: boolean;
    /** Signed-out viewers' feed choices hold for the visit only; the menu says so. */
    signedIn?: boolean;
    /** A remix request for this post is in flight. */
    remixing?: boolean;
    /**
     * This card's clip is the one the feed plays, muted: the clip most in view
     * (`useMostVisibleVideoTile`), on every device.
     */
    autoPlayMedia?: boolean;
    /**
     * Hands the frame around the card's media to the feed's one observer,
     * which picks the clip most in view; the function it returns lets the
     * frame go. Called only while the cover can play. Without it the card
     * never takes the playing turn.
     */
    observeVideoTile?: (id: string, frame: Element) => () => void;
    /** Prioritizes the above-the-fold cover that can become the page LCP. */
    priorityMedia?: boolean;
    /** Bounded server-inlined data URL for that priority cover. */
    priorityPoster?: {
        mediaId: string;
        dataUrl: string;
    } | null;
    /**
     * Where detail links say the viewer came from (and return to): Home's
     * lane, which the feed passes with its chip, by default Home itself.
     */
    detailContext?: FeedDetailContext;
    /** The card's position in the lane, reported with a share. */
    cardIndex: number;
    /**
     * The feed has drawn and measured this card before this mount of it
     * (`WindowedFeedList`): it is laid out in full, never as a placeholder.
     */
    laidOutInFull?: boolean;
    /*
     * Every handler takes the post id, so the lane can hand one stable
     * function to every card. Inline closures per card re-rendered all 24
     * mounted cards on every scroll frame, memo or not.
     */
    onToggleExpanded: (postId: string) => void;
    onToggleComments: (postId: string) => void;
    onToggleSave: (postId: string) => void;
    onShared?: (postId: string, cardIndex: number) => void;
    onCommentCountChange: (postId: string, commentCount: number) => void;
    onOpenMedia: (postId: string, mediaIndex: number) => void;
    /**
     * The card's media failed to load: the lane removes the card when the
     * media is gone for this viewer (`removed`), and the card offers a retry
     * otherwise.
     */
    onMediaUnavailable?: (postId: string, mediaItem: ShowcaseMediaItem) => Promise<'removed' | 'retry'>;
    /** Opens the post page. Fired by a click on the card outside any control. */
    onOpenPost: (postId: string) => void;
    /**
     * The post was opened a way the card does not navigate itself (its title
     * link, a new tab, Read more): tells the ranker as `onOpenPost` does, and
     * does not navigate.
     */
    onRecordOpen: (postId: string) => void;
    /**
     * Warms the post page on hover or focus, so the click that follows is a
     * cache hit rather than a cold round trip. Safe to call repeatedly.
     */
    onPrefetchPost: (postId: string) => void;
    /** Not interested / Hide creator from the card's menu. */
    onFeedback: (postId: string, action: ShowcaseFeedbackAction) => void;
    /** Starts the remix from the card; of a post of several creations, the one in view. */
    onRemix: (postId: string, generationId?: string) => void;
    /** The recipe chip was followed to the post's resources. */
    onOpenResources?: (postId: string) => void;
    /** Report content / Report user / Block user, as the app's card menu offers. */
    onReportContent: (postId: string) => void;
    onReportUser: (postId: string) => void;
    onBlockUser: (postId: string) => void;
}

const FEED_CARD_FRAME_CLASS = 'cursor-pointer overflow-hidden rounded-3xl border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-1)] transition hover:border-[var(--ui-border-default)]';
// A card off screen skips its layout and paint, and until it has been drawn
// once it stands at the placeholder's height, not its own. A card the feed has
// drawn and measured before (`laidOutInFull`) is placed by that measure, and
// so is every card after it: it is laid out in full from its first frame, or
// it would be measured again as a placeholder and move them all.
const FEED_CARD_PLACEHOLDER_CLASS = '[content-visibility:auto] [contain-intrinsic-size:auto_640px]';

/**
 * A post as Reddit frames one: a thin attribution line, then the title as the
 * loudest thing on the card, then the body, then media as an attachment. A text
 * post is the same card with nothing attached — its body simply clamps, and the
 * card click is what opens the rest.
 */
function FeedPostCardView({
    card,
    isSaved,
    expanded,
    commentsOpen,
    accessToken,
    viewerIsOwner = false,
    signedIn = false,
    remixing = false,
    autoPlayMedia = false,
    observeVideoTile,
    cardIndex,
    laidOutInFull = false,
    priorityMedia = false,
    priorityPoster = null,
    detailContext = DEFAULT_DETAIL_CONTEXT,
    onToggleExpanded,
    onToggleComments,
    onToggleSave,
    onShared,
    onCommentCountChange,
    onOpenMedia,
    onMediaUnavailable,
    onOpenPost,
    onRecordOpen,
    onPrefetchPost,
    onFeedback,
    onRemix,
    onOpenResources,
    onReportContent,
    onReportUser,
    onBlockUser,
}: FeedPostCardProps) {
    const { item } = card;
    // The card is built without the viewer; whose post it is comes from the
    // lane, and the viewer's own recipe reads "Your recipe" (`getPostFeedRecipeChip`).
    const recipeChip = viewerIsOwner ? getPostFeedRecipeChip(item, { isOwner: true }) : card.recipeChip;
    const viewLabels = postViewCountLabels(item);
    // The boundary the card sits in reports how far its inline video played
    // (`QualifiedImpressionBoundary`); outside one there is nothing to report.
    const telemetry = useFeedCardTelemetry();
    // A comment written under a ranked card is credited to the delivery that
    // showed it; the server checks it belongs to the viewer.
    const deliveryId = getShowcaseRecommendation(item)?.deliveryId ?? null;
    const mediaItems = (item.mediaItems ?? []).slice().sort((left, right) => left.sortOrder - right.sortOrder);
    // A post of several creations: Remix starts from the one in view, and says so ("Remix with
    // Kling 4.0"), as the chip over the media names it. Its width is the longest name's, so the
    // actions beside it stay put while the creations go by.
    const [mediaIndex, setMediaIndex] = useState(0);
    const creationsInPost = mediaItems.flatMap((media) => (media.creation ? [media.creation] : []));
    const creationInView = creationsInPost.length > 0
        ? mediaItems[Math.min(mediaIndex, mediaItems.length - 1)]?.creation ?? null
        : null;
    const remixLabel = creationInView ? remixWithModelLabel(creationInView.modelLabel) : card.remixLabel;
    const widestRemixLabel = creationsInPost
        .map((creation) => remixWithModelLabel(creation.modelLabel))
        .reduce((longest, label) => (label.length > longest.length ? label : longest), remixLabel);
    const showMedia = card.kind !== 'text' && mediaItems.length > 0;
    const cover = mediaItems[0];
    // A project leads to its shots where another post offers Remix: each shot has its own there.
    const project = projectOfMedia(item.mediaItems);
    // Only a cover the carousel can stream takes the playing turn, as on
    // Explore's tiles: a picture, a poster-only clip or a missing source never
    // holds it while a playable card waits.
    const coverPlays = coverPlaysInFeed(cover);
    const measureVideoFrame = useCallback(
        (frame: HTMLDivElement | null) => (
            frame && coverPlays && observeVideoTile ? observeVideoTile(item.id, frame) : undefined
        ),
        [coverPlays, item.id, observeVideoTile]
    );
    // The frame takes the cover's true shape — no cropping — and a max-height on
    // the viewport is what stops a very tall portrait from eating the screen.
    // Without server dimensions the carousel measures the cover on load.
    const coverAspectRatio = cover?.width && cover?.height
        ? cover.width / cover.height
        : 'auto';
    // The post page credits a report or a comment to the delivery the card
    // was opened from.
    const detailHref = buildShowcaseDetailPath(item.id, { ...detailContext, deliveryId });
    const recipeHref = buildShowcaseDetailPath(item.id, { ...detailContext, section: 'resources', deliveryId });

    // Reddit's rule: the media expands in place, and everywhere else on the card
    // opens the post. The title stays a real <Link> — it is the one focusable
    // permalink, so keyboard and screen-reader users get exactly one link, and
    // hover/right-click still show the URL. This handler is pointer convenience
    // layered on top of it, with no role and no tab stop of its own.
    // `Element`, not `HTMLElement`: most clicks on a control land on its icon,
    // an <svg> or a <path>, and those are SVGElements. Read as the card's own,
    // a click on the heart saved the post and opened it too.
    const isOwnClick = (target: EventTarget | null) =>
        !(target instanceof Element) || !target.closest(INTERACTIVE_SELECTOR);

    const openInNewTab = () => {
        onRecordOpen(item.id);
        window.open(detailHref, '_blank', 'noopener,noreferrer');
    };

    return (
        <article
            className={laidOutInFull ? FEED_CARD_FRAME_CLASS : `${FEED_CARD_FRAME_CLASS} ${FEED_CARD_PLACEHOLDER_CLASS}`}
            // Named for the feed's list, which takes a measure of this card
            // for its own height only once what is inside it is drawn.
            {...(laidOutInFull ? {} : { [FEED_CARD_PLACEHOLDER_ATTRIBUTE]: '' })}
            // Pointing at a card is the earliest honest signal that it is about
            // to be opened. Warming here is why the click feels instant; the
            // post links stay `prefetch={false}` so nothing is fetched for
            // cards the viewer merely scrolled past.
            onPointerEnter={() => onPrefetchPost(item.id)}
            onFocus={() => onPrefetchPost(item.id)}
            onClick={(event) => {
                if (event.defaultPrevented) return;
                // A double or triple click is selecting text, not navigating.
                if (event.detail >= 2) return;
                if (!isOwnClick(event.target)) return;
                // A click that ends a drag-select lands here too; navigating
                // would throw away the selection the reader just made.
                const selection = window.getSelection();
                if (selection && !selection.isCollapsed) return;
                if (event.metaKey || event.ctrlKey) {
                    openInNewTab();
                    return;
                }
                // Shift (new window) and Alt (download) are the browser's.
                if (event.shiftKey || event.altKey) return;
                onOpenPost(item.id);
            }}
            onAuxClick={(event) => {
                if (event.button !== 1) return;
                if (!isOwnClick(event.target)) return;
                event.preventDefault(); // suppress middle-click autoscroll
                openInNewTab();
            }}
        >
            <div className="flex items-center gap-2 px-4 pt-4 sm:px-5">
                {item.creator.username ? (
                    <Link
                        href={`/creators/${item.creator.username}`}
                        prefetch={false}
                        className="ui-focus-ring flex min-w-0 items-center gap-2 rounded-full"
                    >
                        <PostCommentAvatar avatarUrl={item.creator.avatar} name={item.creator.name} size={24} />
                        <span className="truncate text-xs font-bold text-[var(--ui-text-secondary)]">
                            {card.creatorLabel}
                        </span>
                    </Link>
                ) : (
                    <div className="flex min-w-0 items-center gap-2">
                        <PostCommentAvatar avatarUrl={item.creator.avatar} name={item.creator.name} size={24} />
                        <span className="truncate text-xs font-bold text-[var(--ui-text-secondary)]">
                            {card.creatorLabel}
                        </span>
                    </div>
                )}
                <span className="text-xs text-[var(--ui-text-faint)]">{`· ${card.timeLabel}`}</span>
                <div className="ml-auto flex shrink-0 items-center gap-1.5">
                    {card.kind === 'text' ? (
                        <span className="rounded-full border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-2)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--ui-text-muted)]">
                            {item.isNsfw ? 'NSFW · 18+' : card.categoryLabel}
                        </span>
                    ) : null}
                    {/* The same menu the showcase grid and the app's cards carry. */}
                    <ShowcaseFeedbackMenu
                        variant="inline"
                        itemTitle={card.title}
                        creator={item.creator}
                        canHideCreator={!viewerIsOwner && Boolean(item.creator.id)}
                        sessionOnly={!signedIn}
                        onSelect={(action) => onFeedback(item.id, action)}
                        onReportContent={viewerIsOwner ? undefined : () => onReportContent(item.id)}
                        onReportUser={() => onReportUser(item.id)}
                        onBlockUser={() => onBlockUser(item.id)}
                    />
                </div>
            </div>

            <div className="flex flex-col gap-2 px-4 pt-2 sm:px-5">
                {/*
                    h3, not h2: a card is an item inside the feed, not a section
                    of the page. As an h2 every post title on `/` was a
                    top-level heading, so the document outline of the site's
                    highest-authority page read as a list of whatever had most
                    recently been published — "test", "fake mask", "minnal2.0".
                    Styling is unchanged; this is the outline only.
                */}
                <h3 className="text-lg font-extrabold leading-snug tracking-[-0.01em] text-[var(--ui-text-primary)] sm:text-xl">
                    <Link
                        href={detailHref}
                        prefetch={false}
                        className="ui-focus-ring rounded-lg hover:text-white"
                        // The link navigates, or opens a tab or window, by
                        // itself; the ranker hears of it here. Alt-click
                        // downloads the page rather than opening the post.
                        onClick={(event) => {
                            if (!event.altKey) onRecordOpen(item.id);
                        }}
                        onAuxClick={(event) => {
                            if (event.button === 1) onRecordOpen(item.id);
                        }}
                    >
                        {card.title}
                    </Link>
                </h3>

                {/* A remix credits what it remixed (owner, 2026-11-05), carried by the card. */}
                <RemixCreditLine credit={item.remixCredit} compact />

                {card.metadataLabel ? (
                    <p className="text-xs font-bold tracking-wide text-[var(--ui-text-faint)]">
                        {card.metadataLabel}
                    </p>
                ) : null}

                {card.body ? (
                    <PostBody
                        body={card.body}
                        clampLines={card.clampLines}
                        canExpand={card.canExpandBody}
                        expanded={expanded}
                        onToggle={() => {
                            // Read more is how the web card opens the rest of
                            // the post (the app's opens the post page), so it
                            // is an open; Show less is not.
                            if (!expanded) onRecordOpen(item.id);
                            onToggleExpanded(item.id);
                        }}
                    />
                ) : null}
            </div>

            {showMedia ? (
                // Inert to the card handler: the carousel's viewport has its own
                // click handler on a bare <div>, which `closest('button')` would
                // not match — without this a media click could both open the
                // lightbox and navigate to the post. It is also the frame the
                // feed measures to pick the clip most in view: its height is
                // the media's, so its share in view is the clip's.
                <div ref={measureVideoFrame} data-feed-card-inert className="mt-3 px-4 sm:px-5">
                    <ShowcaseMediaCarousel
                        mediaItems={mediaItems}
                        title={card.title}
                        // One column, so media keeps its real shape instead of being
                        // cropped into the grid's 4:5 tile, and a second slide with a
                        // different shape is contained rather than cut.
                        aspectRatio={coverAspectRatio}
                        fit="contain"
                        sizes="(min-width: 768px) 640px, 100vw"
                        priority={priorityMedia}
                        priorityPoster={priorityPoster}
                        autoPlayVideo={autoPlayMedia || undefined}
                        // Home's feed player: the pointer shows the bar (seek,
                        // time, full screen) instead of starting the clip, and
                        // the sound button stays.
                        inlineControls
                        // A post of several creations: the frame names the one in view.
                        namesCreationInView
                        // `w-full` is load-bearing: with `width: auto`, CSS
                        // aspect-ratio transfers the max-height back into width,
                        // shrinking the frame to a left-aligned column. Full width
                        // turns the frame into a bounded stage — landscape media
                        // fills it edge to edge, tall portraits sit centered — and
                        // the tighter cap keeps the next post within reach.
                        viewportClassName="w-full max-h-[min(60vh,35rem)] rounded-2xl border border-[var(--ui-border-subtle)]"
                        onIndexChange={creationsInPost.length > 0 ? setMediaIndex : undefined}
                        onOpen={(openedIndex) => onOpenMedia(item.id, openedIndex)}
                        onMediaUnavailable={onMediaUnavailable
                            ? (mediaItem) => onMediaUnavailable(item.id, mediaItem)
                            : undefined}
                        onVideoProgress={telemetry?.reportVideoProgress}
                    />
                </div>
            ) : null}

            <div className="mt-2 flex flex-wrap items-center gap-1 px-2 pb-2 sm:px-3">
                {project ? (
                    <Link
                        href={buildShowcaseDetailPath(item.id, { ...detailContext, section: PROJECT_SHOTS_SECTION, deliveryId })}
                        prefetch={false}
                        aria-label={`${PROJECT_WORDS.seeShots}: ${card.title}, ${shotCountLabel(project.shotCount)}`}
                        onClick={(event) => {
                            if (!event.altKey) onRecordOpen(item.id);
                        }}
                        className="ui-focus-ring inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--ui-primary-strong)]/40 bg-[var(--ui-primary)]/10 px-4 text-xs font-extrabold text-[var(--ui-primary)] transition hover:bg-[var(--ui-primary)]/20"
                    >
                        <Layers className="h-4 w-4" aria-hidden="true" />
                        {shotCountLabel(project.shotCount)}
                    </Link>
                ) : card.remixAccess === 'paid-unlock' ? (
                    // The creator sells the remix with the recipe: the pill
                    // opens the recipe where it is sold, with the lock and the
                    // price where "Remix" would be, and the row names that
                    // price once. Heard as the recipe chip is, `resource_open`.
                    <Link
                        href={recipeHref}
                        prefetch={false}
                        aria-label={`Unlock ${card.title} to remix it, ${card.remixLabel}`}
                        onClick={() => onOpenResources?.(item.id)}
                        className="ui-focus-ring inline-flex min-h-11 items-center gap-2 rounded-full border border-amber-300/20 bg-amber-400/[0.08] px-4 text-xs font-extrabold text-amber-100 transition hover:border-amber-300/35"
                    >
                        <LockKeyhole className="h-4 w-4" aria-hidden="true" />
                        {card.remixLabel}
                    </Link>
                ) : card.remixAccess ? (
                    // The product's differentiated verb leads the row as a labeled
                    // pill; save/comment/share are universal socials and follow.
                    // It starts the remix here, as the app's card does, taking
                    // a free unlock on the way.
                    <button
                        type="button"
                        onClick={() => (creationInView ? onRemix(item.id, creationInView.generationId) : onRemix(item.id))}
                        // An item whose creation was deleted has nothing to start from.
                        disabled={remixing || (creationsInPost.length > 0 && !creationInView)}
                        aria-busy={remixing || undefined}
                        className="ui-focus-ring inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--ui-primary-strong)]/40 bg-[var(--ui-primary)]/10 px-4 text-xs font-extrabold text-[var(--ui-primary)] transition hover:bg-[var(--ui-primary)]/20 disabled:opacity-70"
                    >
                        {remixing
                            ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                            : <Repeat2 className="h-4 w-4" aria-hidden="true" />}
                        {widestRemixLabel === remixLabel ? remixLabel : (
                            <span className="relative inline-block text-left">
                                <span aria-hidden="true" className="invisible block">{widestRemixLabel}</span>
                                <span className="absolute inset-0 flex items-center justify-center">{remixLabel}</span>
                            </span>
                        )}
                    </button>
                ) : null}
                {/* Never disabled: every tap flips the heart, as in the app
                    (`useOptimisticPostSave` keeps the requests in order). */}
                <ActionButton
                    label={card.saveLabel}
                    ariaLabel={`${isSaved ? 'Remove save from' : 'Save'} ${card.title}`}
                    pressed={isSaved}
                    onClick={() => onToggleSave(item.id)}
                    icon={<Heart className={`h-4 w-4 ${isSaved ? 'fill-current text-[var(--ui-primary)]' : ''}`} />}
                />
                <ActionButton
                    label={card.commentLabel}
                    ariaLabel={`${commentsOpen ? 'Hide' : 'Show'} comments on ${card.title}`}
                    pressed={commentsOpen}
                    onClick={() => onToggleComments(item.id)}
                    icon={<MessageCircle className="h-4 w-4" />}
                />
                <PublicShareButton
                    generationId={item.id}
                    title={card.title}
                    description={card.body || item.prompt}
                    sourceSurface="feed"
                    accessToken={accessToken}
                    viewerIsOwner={viewerIsOwner}
                    onShared={onShared ? () => onShared(item.id, cardIndex) : undefined}
                    iconOnly
                    className="ui-focus-ring inline-flex h-11 w-11 items-center justify-center rounded-full text-[var(--ui-text-muted)] transition hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text-primary)]"
                />
                {/* The post's views and its recipe chip, together at the row's far
                    end: where a phone has no room for them they go under the
                    actions as one, still at the end, never one of the actions. */}
                {viewLabels || recipeChip ? (
                    <div data-feed-card-row-end className="ml-auto flex items-center gap-1">
                        {/* The post's views in the row, as X shows them: a count, not a
                            control, so a click on it is the card's (it opens the post). */}
                        <PostViewCount
                            labels={viewLabels}
                            className="inline-flex items-center px-2 py-1 text-xs font-bold text-[var(--ui-text-muted)]"
                        />
                        {recipeChip ? (
                            // The recipe behind the post, at the row's far end and only
                            // where it adds something: a price, a free recipe on a card
                            // with no Remix, one the viewer has ("Unlocked", with a
                            // check) or their own (`getPostFeedRecipeChip`). It opens the
                            // post at its recipe, as the bar it replaced did.
                            <Link
                                href={recipeHref}
                                prefetch={false}
                                aria-label={`${recipeChip.label}: ${card.title}`}
                                onClick={() => onOpenResources?.(item.id)}
                                className={`ui-focus-ring inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-xs font-bold transition ${
                                    recipeChip.tone === 'paid'
                                        ? 'border border-amber-300/20 bg-amber-400/[0.08] text-amber-100 hover:border-amber-300/35'
                                        : 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text-primary)]'
                                }`}
                            >
                                {recipeChip.kind === 'unlocked'
                                    ? <CircleCheck className="h-4 w-4" aria-hidden="true" data-recipe-chip-icon="check" />
                                    : <ShoppingBag className="h-4 w-4" aria-hidden="true" />}
                                {recipeChip.label}
                            </Link>
                        ) : null}
                    </div>
                ) : null}
            </div>

            {commentsOpen ? (
                // Composer and reply threads are for reading and typing in, not
                // a click target for the post.
                <div data-feed-card-inert className="border-t border-[var(--ui-border-subtle)] px-4 py-4 sm:px-5">
                    <PostComments
                        postId={item.id}
                        postCreatorId={item.creator.id}
                        commentCount={item.commentCount}
                        deliveryId={deliveryId}
                        onCommentCountChange={(commentCount) => onCommentCountChange(item.id, commentCount)}
                    />
                </div>
            ) : null}
        </article>
    );
}

function PostBody({
    body,
    clampLines,
    canExpand,
    expanded,
    onToggle,
}: {
    body: string;
    clampLines: number;
    canExpand: boolean;
    expanded: boolean;
    onToggle: () => void;
}) {
    return (
        <div className="flex flex-col gap-1">
            <p
                // Keeps the card's pointer cursor: a click here opens the post like
                // the rest of the card, and dragging still selects the text.
                className="whitespace-pre-wrap text-sm leading-6 text-[var(--ui-text-muted)]"
                // `canExpand` is part of the condition, not just `expanded`: a
                // restored scroll snapshot can carry an expanded id for a card
                // that no longer offers the toggle, which would otherwise leave
                // an unclamped body with no way to collapse it.
                style={expanded && canExpand ? undefined : {
                    display: '-webkit-box',
                    WebkitBoxOrient: 'vertical',
                    WebkitLineClamp: clampLines,
                    overflow: 'hidden',
                }}
            >
                {body}
            </p>
            {canExpand ? (
                <button
                    type="button"
                    onClick={onToggle}
                    aria-expanded={expanded}
                    className="ui-focus-ring inline-flex min-h-11 items-center self-start rounded-full px-2 text-xs font-extrabold text-[var(--ui-primary)] hover:bg-[var(--ui-surface-2)]"
                >
                    {expanded ? 'Show less' : 'Read more'}
                </button>
            ) : null}
        </div>
    );
}

function ActionButton({
    label,
    ariaLabel,
    icon,
    pressed,
    onClick,
}: {
    label: string;
    ariaLabel: string;
    icon: React.ReactNode;
    pressed?: boolean;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            aria-label={ariaLabel}
            aria-pressed={pressed}
            className={`ui-focus-ring inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-xs font-bold transition ${
                pressed
                    ? 'bg-[var(--ui-surface-3)] text-[var(--ui-text-primary)]'
                    : 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text-primary)]'
            }`}
        >
            {icon}
            {label}
        </button>
    );
}

export default memo(FeedPostCardView);
