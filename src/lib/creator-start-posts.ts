import type { HomeShelfCreation } from '@/lib/home-shelf';
import type { RemixTool } from '@/lib/remix-tools';

/**
 * "Start from a post" on the creators' empty canvas, and the posts to watch while a run
 * works (owner, 2026-10-28): the Home shelf's creations, the creator's own tool first and,
 * within it, the posts made with the model the creator is on (owner, 2026-12-21: "same tool
 * should be first , then trending items" and "we have to show the same model list also";
 * the shelf is the posts trending this week, then the pins), each priced as the remix its
 * Remix opens. A remix opens on its original's model and settings whatever the balance
 * (owner, 2026-11-01), so a video post's card says what that run costs as the page prices it
 * once open; the server prices it ahead (`creator-start-posts-server.ts`), and no balance
 * changes it.
 */

/** A video post's remix, priced as the page prices it once open: on the post's own model and settings. */
export interface StartPostRemixForecast {
  cost: number;
}

export type CreatorStartPost = HomeShelfCreation & {
  remix: StartPostRemixForecast | null;
  /** The catalog model its Remix opens on: its run's own (`workflow_settings.model`), the one its card names. */
  modelId: string | null;
};

/**
 * How many posts a creator page shows at once: as many as Home's row (`HOME_SHELF_MAX_CREATIONS`,
 * held equal by its test; not imported, so the creators' bundles leave the shelf's module out).
 */
export const CREATOR_START_POSTS_SHOWN = 6;


/**
 * What a card's Remix costs: the run it opens, on the post's own model. A post without a
 * forecast (an image, a motion, a video whose run the server could not read) keeps the
 * shelf's own price, the one its creator page opens on.
 */
export function startPostRemixCost(post: CreatorStartPost): number | null {
  if (post.remix) return post.remix.cost;
  return post.price?.kind === 'credits' ? post.price.credits : null;
}

/**
 * The creator's own tool first (owner, 2026-10-28), and within each tool the posts made with
 * the model the creator is on (`modelId`; none leaves the tool's posts as they came), each group
 * in the shelf's order: trending first, then the pins.
 */
export function orderStartPosts<T extends { tool: RemixTool; modelId?: string | null }>(
  posts: readonly T[],
  tool: RemixTool,
  modelId: string | null = null,
): T[] {
  const group = (post: T) => (post.tool === tool ? 0 : 2) + (modelId && post.modelId === modelId ? 0 : 1);
  return posts
    .map((post, index) => ({ post, index, group: group(post) }))
    .sort((a, b) => a.group - b.group || a.index - b.index)
    .map(({ post }) => post);
}

/**
 * The posts a creator offers, from every post the shelf may show its viewer: its own tool's
 * first, the model it is on first within them, then the rest, at most `limit`. Picked from the
 * whole shelf rather than from what Home shows, so a tool with posts enough of its own fills its
 * row with them instead of with what leads Home.
 */
export function pickStartPosts<T extends { tool: RemixTool; modelId?: string | null }>(
  posts: readonly T[],
  tool: RemixTool,
  limit: number,
  modelId: string | null = null,
): T[] {
  return orderStartPosts(posts, tool, modelId).slice(0, Math.max(0, limit));
}

/**
 * The posts the server hands a creator page, from every post the shelf may show its viewer: of each
 * model's posts, its own tool's and the other tools' apart, the first six in the shelf's order, its
 * own tool's first. Whatever model the page orders by (the one it opens on, one a draft brings back,
 * or one the creator picks), the six it shows of these (`pickStartPosts`) are the six it would show
 * of the whole shelf, and no post that could never be among them is sent.
 */
export function handStartPosts<T extends { tool: RemixTool; modelId?: string | null }>(posts: readonly T[], tool: RemixTool): T[] {
  const handed = new Map<string, number>();
  return orderStartPosts(posts, tool).filter((post) => {
    const group = `${post.tool === tool ? 'own' : 'other'}:${post.modelId ?? ''}`;
    const before = handed.get(group) ?? 0;
    handed.set(group, before + 1);
    return before < CREATOR_START_POSTS_SHOWN;
  });
}
