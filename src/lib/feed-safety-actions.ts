import { pushToast, requestConfirmation } from '@/components/feedback-state';
import {
  blockCreator,
  reportCreator,
  reportPostContent,
  unblockCreator,
  type SafetySurface,
} from '@/lib/moderation-client';
import { takeBlockedCreatorOffMarketplacePages } from '@/lib/marketplace-pages-memory';
import { forgetBlockedCreatorForVisit, takeBlockedCreatorOffClientFeeds } from '@/lib/showcase-client-cache';
import { forgetKeptListPages } from '@/lib/list-return';
import { forgetKeptSearchPages } from '@/lib/search-kept-pages';

/**
 * The three safety rows of a post's menu, each asked for, sent and answered one
 * way wherever the menu is drawn: the feed card, Explore's tile, the reel, a
 * creator's page, and a post's own page (its creator rows). Worded as the app's
 * Home words them.
 *
 * `cancelled`: the viewer said no and nothing was sent. `done` and `failed`
 * carry the line to show. The caller owns everything else: who may ask (the
 * server takes these from registered accounts only) and what leaves the screen.
 */
export type FeedSafetyOutcome =
  | { status: 'cancelled' }
  | { status: 'done'; message: string }
  | { status: 'failed'; message: string };

interface FeedSafetyRequest {
  accessToken: string;
  surface: SafetySurface;
  /** Runs once the viewer has confirmed, before anything is sent. */
  onSend?: () => void;
}

/**
 * A feed takes a reported post away. A creator's page and the viewer's saved
 * posts are lists of their own, not a feed, and a post's page is the post
 * itself: the post stays where it is, and the answer says only that it was
 * reported.
 */
const KEEPS_REPORTED_POST: ReadonlySet<SafetySurface> = new Set(['creator-page', 'saved', 'post-page']);

/**
 * Shows a finished action's line as a toast, for a page with no notice bar of
 * its own. A toast is drawn above the reel and outlives a change of page.
 */
export function toastSafetyOutcome(outcome: FeedSafetyOutcome) {
  if (outcome.status === 'cancelled') return;
  pushToast({ tone: outcome.status === 'done' ? 'success' : 'error', message: outcome.message });
}

function failed(prefix: string, error: unknown): FeedSafetyOutcome {
  return {
    status: 'failed',
    message: error instanceof Error && error.message ? `${prefix} ${error.message}` : prefix,
  };
}

export async function reportPostAfterConfirmation({
  postId,
  accessToken,
  surface,
  onSend,
  deliveryId,
}: FeedSafetyRequest & {
  postId: string;
  /** The feed delivery it was reported from, when a ranked feed showed it. */
  deliveryId?: string | null;
}): Promise<FeedSafetyOutcome> {
  const confirmed = await requestConfirmation({
    title: 'Report content?',
    message: 'Magic Booklet will send this post to the moderation team for a safety review.',
    confirmLabel: 'Report content',
    tone: 'danger',
  });
  if (!confirmed) return { status: 'cancelled' };
  onSend?.();
  try {
    await reportPostContent({ postId, accessToken, surface, deliveryId });
    // A search Back would redraw from what it kept may hold the post: asked again instead.
    forgetKeptSearchPages();
    forgetKeptListPages();
    return {
      status: 'done',
      message: KEEPS_REPORTED_POST.has(surface)
        ? 'Content reported. Our moderation team will take a look.'
        : 'Content reported and removed from your feed.',
    };
  } catch (error) {
    return failed('Could not report this post.', error);
  }
}

export async function reportCreatorAfterConfirmation({
  userId,
  accessToken,
  surface,
  onSend,
}: FeedSafetyRequest & { userId: string }): Promise<FeedSafetyOutcome> {
  const confirmed = await requestConfirmation({
    title: 'Report this creator?',
    message: 'Our moderation team will review their recent activity.',
    confirmLabel: 'Report user',
    tone: 'danger',
  });
  if (!confirmed) return { status: 'cancelled' };
  onSend?.();
  try {
    await reportCreator({ userId, accessToken, surface });
    forgetKeptSearchPages();
    forgetKeptListPages();
    return { status: 'done', message: 'Creator reported. Our moderation team will take a look.' };
  } catch (error) {
    return failed('Could not report this creator.', error);
  }
}

export async function blockCreatorAfterConfirmation({
  userId,
  creatorName,
  accessToken,
  onSend,
}: Omit<FeedSafetyRequest, 'surface'> & { userId: string; creatorName: string }): Promise<FeedSafetyOutcome> {
  const confirmed = await requestConfirmation({
    title: 'Block this creator?',
    message: 'You will stop seeing their posts and neither of you can follow the other.',
    confirmLabel: 'Block',
    tone: 'danger',
  });
  if (!confirmed) return { status: 'cancelled' };
  onSend?.();
  try {
    await blockCreator({ userId, accessToken });
    // Wherever the block was made, no page this tab goes on to may draw their
    // posts again: not from the copy it kept (Explore, the home feed), and
    // not from Explore's first page, which the server builds for everyone.
    takeBlockedCreatorOffClientFeeds(userId);
    // Nor a search Back would redraw from what it kept, nor a Marketplace listing's later pages.
    forgetKeptSearchPages();
    forgetKeptListPages();
    takeBlockedCreatorOffMarketplacePages(userId);
    return { status: 'done', message: `${creatorName} is blocked. Their posts are gone from your feed.` };
  } catch (error) {
    return failed('Could not block this creator.', error);
  }
}

/**
 * Takes a block back, from the list of whom the viewer has blocked or from the
 * blocked creator's own page. Asked first: it lets the other person see and
 * follow the viewer again.
 */
export async function unblockCreatorAfterConfirmation({
  userId,
  creatorLabel,
  accessToken,
  onSend,
}: {
  userId: string;
  /** How the list names them: `@handle`, or their name when they have no handle. */
  creatorLabel: string;
  accessToken: string;
  /** Runs once the viewer has confirmed, before anything is sent. */
  onSend?: () => void;
}): Promise<FeedSafetyOutcome> {
  const confirmed = await requestConfirmation({
    title: `Unblock ${creatorLabel}?`,
    message: 'Their posts will return to your feeds, and you can follow each other again.',
    confirmLabel: 'Unblock',
  });
  if (!confirmed) return { status: 'cancelled' };
  onSend?.();
  try {
    await unblockCreator({ userId, accessToken });
    // Explore stops leaving them out for the rest of this visit too.
    forgetBlockedCreatorForVisit(userId);
    return { status: 'done', message: `${creatorLabel} is unblocked.` };
  } catch (error) {
    return failed('Could not unblock this creator.', error);
  }
}
