import type { HomeShelfCreation } from '@/lib/home-shelf';
import type { RemixTool } from '@/lib/remix-tools';

/**
 * "Start from a post" on the creators' empty canvas, and the posts to watch while a run
 * works (owner, 2026-10-28): the Home shelf's creations, the creator's own tool first
 * (owner, 2026-12-21: "same tool should be first , then trending items"; the shelf is the
 * posts trending this week, then the pins), each priced as the remix its Remix opens. A
 * remix opens on its original's model and settings whatever the balance (owner,
 * 2026-11-01), so a video post's card says what that run costs as the page prices it once
 * open; the server prices it ahead (`creator-start-posts-server.ts`), and no balance
 * changes it.
 */

/** A video post's remix, priced as the page prices it once open: on the post's own model and settings. */
export interface StartPostRemixForecast {
  cost: number;
}

export type CreatorStartPost = HomeShelfCreation & { remix: StartPostRemixForecast | null };

/**
 * What a card's Remix costs: the run it opens, on the post's own model. A post without a
 * forecast (an image, a motion, a video whose run the server could not read) keeps the
 * shelf's own price, the one its creator page opens on.
 */
export function startPostRemixCost(post: CreatorStartPost): number | null {
  if (post.remix) return post.remix.cost;
  return post.price?.kind === 'credits' ? post.price.credits : null;
}

/** The creator's own tool first, then the rest, each group in the shelf's order (owner, 2026-10-28). */
export function orderStartPosts<T extends { tool: RemixTool }>(posts: readonly T[], tool: RemixTool): T[] {
  return [...posts.filter((post) => post.tool === tool), ...posts.filter((post) => post.tool !== tool)];
}

/**
 * The posts a creator offers, from every post the shelf may show its viewer: its own tool's
 * first, then the rest, at most `limit` (the Home shelf's row). Picked from the whole shelf
 * rather than from what Home shows, so a tool with posts enough of its own fills its row
 * with them instead of with what leads Home.
 */
export function pickStartPosts<T extends { tool: RemixTool }>(posts: readonly T[], tool: RemixTool, limit: number): T[] {
  return orderStartPosts(posts, tool).slice(0, Math.max(0, limit));
}
