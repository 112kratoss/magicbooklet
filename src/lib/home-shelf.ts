import { getPublicPostQualityError } from '@/lib/marketplace-trust';
import { getPostFeedRemixAccess } from '@/lib/post-feed-presentation';
import { remixToolCreatePath, type RemixTool } from '@/lib/remix-tools';
import { getShowcaseItemMediaItems, type ShowcaseFeedItem, type ShowcaseMediaItem } from '@/lib/showcase';

/**
 * The "Make this" shelf that opens Home on the web and in the app: real
 * creations a viewer can make their own in one tap, with at most two action
 * cards (post, invite, earn) for signed-in members.
 *
 * Pure module: no server reads, no React. `home-shelf-server.ts` gathers the
 * posts, prices and viewer facts and hands them here; the API route sends the
 * result to the app (`/api/home/shelf`, `contracts/mobile-api-v1.json`), and
 * the web pages render it directly. What the cards say is in
 * `home-shelf-copy.ts`, which the client component can import alone.
 */

/** The response shape version `/api/home/shelf` sends. */
export const HOME_SHELF_SCHEMA_VERSION = 1;

/**
 * The query an app sends `/api/home/shelf` once it can make a card whose remix
 * comes with a free recipe (`homeShelfPostTakesFreeRecipe`): its member's tap
 * takes the recipe, and its creator takes it for a guest who signs up from the
 * card. An app without it is sent the shelf without those cards. Pinned under
 * `getHomeShelf.query` in `contracts/mobile-api-v1.json`, which the app's
 * request is held to.
 */
export const HOME_SHELF_FREE_RECIPES_PARAM = 'freeRecipes';

/**
 * Below this many creations the shelf renders nothing: two cards and an offer
 * read as a broken row, not a shelf.
 */
export const HOME_SHELF_MIN_CREATIONS = 3;

/** Creations never outnumber this, so the offers stay a minority of the row. */
export const HOME_SHELF_MAX_CREATIONS = 6;

/** Post or Earn sits after the second creation; an action card is never first. */
const HOME_SHELF_LEAD_ACTION_INDEX = 2;

export type HomeShelfBadge = 'new-model';

export interface HomeShelfPin {
  postId: string;
  /**
   * Set by hand for a launch. The catalog's own "New" badge stays on models
   * for months (`selectWhatsNewModels` in home-dashboard.ts says how many), so
   * deriving it from there would mark most of the shelf as new.
   */
  badge?: HomeShelfBadge;
}

export type HomeShelfPrice =
  | { kind: 'credits'; credits: number }
  /** Motion is priced by the length of the clip the viewer brings (owner, 2026-10-20). */
  | { kind: 'clip-length' };

export interface HomeShelfCreator {
  /** Lets the web's card leave with the creator's posts when the viewer blocks or hides them. */
  id: string | null;
  username: string | null;
  name: string | null;
}

export interface HomeShelfCreation {
  kind: 'creation';
  /** The post's id. */
  id: string;
  title: string;
  tool: RemixTool;
  posterUrl: string;
  posterThumbhash: string | null;
  /** The feed's server-chosen stream for a video post; null shows the poster only. */
  clipUrl: string | null;
  modelName: string | null;
  price: HomeShelfPrice | null;
  /**
   * The price fits the welcome credits a new account is given, so a viewer
   * without an account can make this for free once they sign up.
   */
  fitsWelcomeCredits: boolean;
  badge: HomeShelfBadge | null;
  creator: HomeShelfCreator;
  /**
   * The creator page that opens this remix. The create pages carry `remix` and
   * `remixPost` through sign-in, so a signed-out tap lands in the same editor.
   */
  makeHref: string;
}

export type HomeShelfAction =
  | { kind: 'action'; id: 'post' }
  | { kind: 'action'; id: 'invite'; inviterPercent: number; inviteePercent: number }
  | { kind: 'action'; id: 'earn'; creatorSharePercent: number };

export type HomeShelfItem = HomeShelfCreation | HomeShelfAction;

export interface HomeShelfCreationFacts {
  modelName: string | null;
  price: HomeShelfPrice | null;
  /** The welcome grant while its program is enabled; null leaves "Free to try" off. */
  welcomeCredits: number | null;
}

export interface HomeShelfActionFacts {
  /** The active referral program's terms; null while none is active or readable. */
  referral: { inviterPercent: number; inviteePercent: number } | null;
  /** The switch in `home-shelf-lineup.ts`: off until a test sale and payout have worked. */
  earnEnabled: boolean;
  creatorSharePercent: number;
}

const SHELF_TOOLS: ReadonlySet<string> = new Set<RemixTool>(['image', 'video', 'motion']);

export function buildHomeShelfMakeHref(tool: RemixTool, generationId: string, postId: string): string {
  const params = new URLSearchParams({ remix: generationId, remixPost: postId });

  return `${remixToolCreatePath(tool)}?${params.toString()}`;
}

/**
 * Whether the post's remix sits behind a free recipe, as the shelf's shared
 * read sees it (no viewer, so nobody holds the recipe): a card for it opens a
 * creator that takes the recipe on the way (`useRemixSourceRead`), as the feed
 * card's Remix and the post page's do. The app is not sent such a card until
 * it can do the same for someone who signs up from it (`loadHomeShelfForApi`).
 */
export function homeShelfPostTakesFreeRecipe(
  item: Pick<ShowcaseFeedItem, 'generationId' | 'canRemix' | 'remixCapability' | 'remixTarget' | 'asset'>,
): boolean {
  return item.remixCapability === 'unlock_required'
    && getPostFeedRemixAccess({ ...item, asset: item.asset ?? null }) === 'free-unlock';
}

/**
 * What a shelf card's clip streams: what the feed may stream of it
 * (`feedStreamUrl`, the server's `resolvePostVideoFeedStreamUrl`), and for a
 * clip long enough to have a teaser, that teaser. The feed plays a long clip in
 * full since 2026-12-15, one clip at a time and with sound; a shelf clip is a
 * muted ambient loop, two at once in the app, so it keeps the 8-second head.
 * Nothing plays where the server left the feed a poster.
 */
function homeShelfClipUrl(media: ShowcaseMediaItem): string | null {
  if (media.mediaKind !== 'video' || !media.feedStreamUrl) return null;
  return media.teaserUrl ?? media.feedStreamUrl;
}

/**
 * One post as a shelf card, or null when it should not be on the shelf: a
 * pinned post, or a trending one, which comes with a pin of its own id and no
 * badge.
 *
 * A post is checked again on every build rather than trusted: a post can be
 * archived, hidden by moderation, or have its remix put behind a paid recipe
 * after it was pinned, and a card that cannot be made is worse than no card. The
 * read it comes from (`getShowcaseFeedItemsByPostIds`) already drops posts that
 * are not public, archived or hidden by moderation. The tool is the one the
 * remix endpoint opens (`remixTarget`, motion included through creation mode).
 */
export function toHomeShelfCreation(
  item: ShowcaseFeedItem,
  pin: HomeShelfPin,
  facts: HomeShelfCreationFacts,
): HomeShelfCreation | null {
  if (item.id !== pin.postId || item.isNsfw || !item.generationId) return null;
  // A remix that is open to everyone, or one behind a recipe that costs
  // nothing, which the creator page takes as it opens the remix (owner,
  // 2026-11-13). A recipe that is paid for needs the unlock sheet, which a
  // one-tap card cannot offer.
  if (item.remixCapability !== 'public' && !homeShelfPostTakesFreeRecipe(item)) return null;
  const tool = item.remixTarget;
  if (!tool || !SHELF_TOOLS.has(tool)) return null;

  const media = getShowcaseItemMediaItems(item)[0];
  if (!media?.previewUrl || media.sourceUnavailableAt) return null;

  const title = item.title?.trim() ?? '';
  if (!title || getPublicPostQualityError({ title, hasMedia: true })) return null;

  const shelfTool = tool as RemixTool;
  const price = facts.price;

  return {
    kind: 'creation',
    id: item.id,
    title,
    tool: shelfTool,
    posterUrl: media.previewUrl,
    posterThumbhash: media.previewThumbhash ?? null,
    clipUrl: homeShelfClipUrl(media),
    modelName: facts.modelName,
    price,
    fitsWelcomeCredits: price?.kind === 'credits'
      && facts.welcomeCredits !== null
      && price.credits <= facts.welcomeCredits,
    badge: pin.badge ?? null,
    creator: {
      id: item.creator?.id ?? null,
      username: item.creator?.username ?? null,
      name: item.creator?.name ?? null,
    },
    makeHref: buildHomeShelfMakeHref(shelfTool, item.generationId, item.id),
  };
}

/**
 * The action cards a member is offered: at most two, and only ones that fit
 * where they are. Someone who has never posted is asked to post; someone who
 * has is asked to sell, once selling is switched on. Invite goes to every
 * member while a referral program is running. Signed-out visitors and guests
 * are offered none, and the server never asks for them (`home-shelf-server.ts`):
 * a guest cannot post publicly, invite anyone or sell.
 */
export function selectHomeShelfActions(
  member: { hasPosted: boolean },
  facts: HomeShelfActionFacts,
): HomeShelfAction[] {
  const actions: HomeShelfAction[] = [];
  if (!member.hasPosted) {
    actions.push({ kind: 'action', id: 'post' });
  } else if (facts.earnEnabled) {
    actions.push({ kind: 'action', id: 'earn', creatorSharePercent: facts.creatorSharePercent });
  }

  const referral = facts.referral;
  if (referral && (referral.inviterPercent > 0 || referral.inviteePercent > 0)) {
    actions.push({
      kind: 'action',
      id: 'invite',
      inviterPercent: referral.inviterPercent,
      inviteePercent: referral.inviteePercent,
    });
  }

  return actions;
}

/**
 * The shelf's creations in the order it offers them (owner, 2026-12-21): the trending ones first,
 * best first (`home-shelf-trending.ts`), at most one per creator so that one busy creator never
 * fills the row, then the pins (`home-shelf-lineup.ts`) in their order, to fill what trending
 * leaves. A pin is never held to that one per creator: the owner chose each. A pin that is
 * trending takes its trending place, and appears once.
 */
export function poolHomeShelfCreations<C extends HomeShelfCreation>(trending: readonly C[], pinned: readonly C[]): C[] {
  const pool: C[] = [];
  const postIds = new Set<string>();
  const creatorIds = new Set<string>();
  for (const creation of trending) {
    const creatorId = creation.creator.id;
    if (postIds.has(creation.id) || (creatorId !== null && creatorIds.has(creatorId))) continue;
    if (creatorId !== null) creatorIds.add(creatorId);
    postIds.add(creation.id);
    pool.push(creation);
  }
  for (const creation of pinned) {
    if (postIds.has(creation.id)) continue;
    postIds.add(creation.id);
    pool.push(creation);
  }
  return pool;
}

/**
 * The shelf in display order. Post or Earn takes the third place and Invite the
 * last, wherever they arrive in `actions`, so switching Earn off leaves Invite
 * at the end instead of promoting it into the row. Generic so the API can
 * arrange creations that carry their post and get them back the same way.
 */
export function arrangeHomeShelf<C extends HomeShelfCreation>(
  creations: C[],
  actions: HomeShelfAction[],
): Array<C | HomeShelfAction> {
  const shown = creations.slice(0, HOME_SHELF_MAX_CREATIONS);
  if (shown.length < HOME_SHELF_MIN_CREATIONS) return [];

  const lead = actions.find((action) => action.id === 'post' || action.id === 'earn');
  const trailing = actions.find((action) => action.id === 'invite');
  const items: Array<C | HomeShelfAction> = [...shown];
  if (lead) items.splice(HOME_SHELF_LEAD_ACTION_INDEX, 0, lead);
  if (trailing) items.push(trailing);

  return items;
}
