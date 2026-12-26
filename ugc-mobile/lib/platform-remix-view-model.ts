import {
  PLATFORM_REMIX_WORDS,
  platformRemixOf,
  type PlatformRemix,
  type PlatformRemixRecipe,
  type RecipeVersion,
  type RemixLinkRecipeItem,
} from './platform-remix/platform-remix';
import { formatUnlockCreditPrice } from './pricing';
import type { ImmersivePreviewItem } from './immersive-preview-view-model';
import type { MarketplaceResourceDetail, PostResourceBundleResources, ShowcaseFeedItem, ShowcaseMediaItem } from './types';

/**
 * The app's reading of a post's Remix on the platform that made it (owner, 2026-12-24). The rule,
 * and which posts have one, are the shared module's (`lib/platform-remix/`); the web's reading is
 * `getPlatformRemixOffer`. The app has two: a list's summary of the recipe, which is all the reel's
 * rail has, and the recipe itself, which the Details page reads.
 */

/** What the button says where a paid recipe's says its price: the web's "Remix link · Free". */
const FREE = 'Free';

/** What a list says of a post's remix link: never its address, whoever is looking. */
export interface PlatformRemixListing extends Pick<PlatformRemixRecipe, 'accessMode' | 'viewerHasIt' | 'preview' | 'remixLinkCount'> {
  /** "Free", or the price in credits. */
  priceLabel: string;
}

type PostWithPlatformRemix = Pick<ImmersivePreviewItem, 'madeElsewhere' | 'platformRemix' | 'mediaItems'>;

/**
 * A listed post's remix link, or null where its recipe holds none. The caller says the post is
 * media made elsewhere. A list carries published recipes alone, so one that is here is offered to
 * everyone, its creator included, who has it by having written it.
 */
export function readPlatformRemixListing(item: ShowcaseFeedItem, viewerUserId: string | null): PlatformRemixListing | null {
  const { asset } = item;
  if (!asset) return null;
  const accessMode = asset.accessMode === 'free' ? 'free' : 'paid';
  const listing: PlatformRemixListing = {
    accessMode,
    priceLabel: accessMode === 'free' ? FREE : formatUnlockCreditPrice(asset.priceUsdCents),
    viewerHasIt: Boolean(asset.viewerHasUnlocked) || Boolean(viewerUserId && item.creator.id === viewerUserId),
    preview: asset.lockedPreview?.itemPreviews ?? null,
    remixLinkCount: asset.itemCounts?.remix_link ?? asset.lockedPreview?.itemCounts?.remix_link ?? 0,
  };
  return platformRemixOf({ madeElsewhere: true, recipe: { ...listing, items: null } }) ? listing : null;
}

/** A recipe's items as the rule reads them, each with the pictures its card is for. */
function linkItemsOf(resources: PostResourceBundleResources | null | undefined): RemixLinkRecipeItem[] {
  const cardScopes = new Map((resources?.sections ?? []).map((section) => [section.id, section.scope]));
  return (resources?.items ?? []).map((item) => ({
    type: item.type,
    externalUrl: item.externalUrl,
    scope: item.scope,
    cardScope: item.sectionId ? cardScopes.get(item.sectionId) : undefined,
  }));
}

/**
 * The Remix this viewer has on a picture of the post, from its recipe once that is read and from
 * the list until then. `media` is the picture in view; a post of one picture needs none.
 */
export function platformRemixFor({ item, media, bundle }: {
  item: PostWithPlatformRemix;
  media: ShowcaseMediaItem | null | undefined;
  bundle?: MarketplaceResourceDetail | null;
}): PlatformRemix | null {
  if (!item.madeElsewhere) return null;
  const mediaKey = item.mediaItems.length > 1 ? media?.mediaKey?.trim() || media?.id || null : null;
  const listing = item.platformRemix ?? null;
  if (!bundle) return platformRemixOf({ madeElsewhere: true, mediaKey, recipe: listing && { ...listing, items: null } });
  // Their own link is a Remix only while it is one for everyone else (review of #1180), which is
  // while the post is listed with it. Whoever took the recipe keeps theirs, whatever became of it.
  if (bundle.viewerIsOwner && !listing) return null;
  return platformRemixOf({
    madeElsewhere: true,
    mediaKey,
    recipe: {
      accessMode: bundle.accessMode === 'free' ? 'free' : 'paid',
      viewerHasIt: bundle.viewerCanAccess,
      items: bundle.viewerCanAccess ? linkItemsOf(bundle.resources) : null,
      takenItems: bundle.viewerCanAccess && !bundle.viewerIsOwner && bundle.purchasedRevision
        ? linkItemsOf(bundle.purchasedRevision.resources)
        : null,
      preview: bundle.lockedPreview?.itemPreviews ?? null,
      remixLinkCount: bundle.lockedPreview?.itemCounts?.remix_link ?? 0,
    },
  });
}

/** Where a link stands in the recipe, for a page that leads to it: in the recipe as it is now, or in the version they took. Null for a Remix whose link is not read. */
export function remixLinkRowOf(
  remix: PlatformRemix | null,
  bundle: Pick<MarketplaceResourceDetail, 'resources'> | null | undefined,
): { url: string; version: RecipeVersion } | null {
  if (remix?.kind === 'in-recipe') return { url: remix.url, version: remix.version };
  if (remix?.kind !== 'open') return null;
  const holdsIt = bundle?.resources?.items?.some((entry) => entry.type === 'remix_link' && entry.externalUrl?.trim() === remix.url);
  return { url: remix.url, version: holdsIt ? 'current' : 'taken' };
}

/** What the recipe costs: its own price once it is read, the list's until then. */
function recipePriceLabel(
  item: Pick<ImmersivePreviewItem, 'platformRemix'>,
  bundle: Pick<MarketplaceResourceDetail, 'priceUsdCents'> | null | undefined,
) {
  return typeof bundle?.priceUsdCents === 'number'
    ? formatUnlockCreditPrice(bundle.priceUsdCents)
    : item.platformRemix?.priceLabel ?? null;
}

/** Whether two pictures' Remixes come to the same thing: the same link, or the same thing to do first. */
export function sameRemix(one: PlatformRemix | null, other: PlatformRemix | null) {
  if (!one || !other) return one === other;
  return one.kind === other.kind && ('url' in one ? one.url : null) === ('url' in other ? other.url : null);
}

/**
 * The reel's button. It says it is a link, not "Remix", which starts one here; behind a paid
 * recipe the lock and the price, as every other locked Remix on the rail. On a picture no link is
 * for it stays in its place and takes no press: the rail stands on its bottom, so a button that
 * came and went as a reader paged a gallery would move every other one.
 */
export function getPlatformRemixRailButton(
  item: PostWithPlatformRemix & Pick<ImmersivePreviewItem, 'title'>,
  media: ShowcaseMediaItem | null,
): { label: string; locked: boolean; disabled: boolean; accessibilityLabel: string } | null {
  const listing = item.platformRemix;
  if (!listing) return null;
  const locked = !listing.viewerHasIt && listing.accessMode === 'paid';
  return {
    label: locked ? listing.priceLabel : PLATFORM_REMIX_WORDS.link,
    locked,
    disabled: platformRemixFor({ item, media }) === null,
    accessibilityLabel: locked
      ? PLATFORM_REMIX_WORDS.withPaidRecipeSpoken(item.title, listing.priceLabel)
      : listing.viewerHasIt
        ? PLATFORM_REMIX_WORDS.linkSpoken(item.title)
        : PLATFORM_REMIX_WORDS.withFreeRecipeSpoken(item.title),
  };
}

/**
 * What a screen reader hears of the Details page's button: the words drawn on it first, so a voice
 * command that says them finds it, then where the press goes.
 */
export function getPlatformRemixDetailsSpoken(
  remix: PlatformRemix,
  item: Pick<ImmersivePreviewItem, 'title' | 'platformRemix'>,
  bundle?: Pick<MarketplaceResourceDetail, 'priceUsdCents'> | null,
): string {
  if (remix.kind === 'in-recipe') return PLATFORM_REMIX_WORDS.inRecipe;
  if (remix.kind === 'open' && remix.platform) return PLATFORM_REMIX_WORDS.spoken(remix);
  if (remix.kind === 'free-recipe') return PLATFORM_REMIX_WORDS.withFreeRecipeSpoken(item.title);
  const price = remix.kind === 'paid-recipe' ? recipePriceLabel(item, bundle) : null;
  return price ? PLATFORM_REMIX_WORDS.withPaidRecipeSpoken(item.title, price) : PLATFORM_REMIX_WORDS.linkSpoken(item.title);
}

/** The Details page's button, which has the width to name a platform or a price. Null where there is no Remix. */
export function getPlatformRemixDetailsLabel(
  remix: PlatformRemix | null,
  item: Pick<ImmersivePreviewItem, 'platformRemix'>,
  bundle?: Pick<MarketplaceResourceDetail, 'priceUsdCents'> | null,
): string | null {
  if (!remix) return null;
  if (remix.kind === 'open') return remix.platform ? PLATFORM_REMIX_WORDS.on(remix) : PLATFORM_REMIX_WORDS.link;
  if (remix.kind === 'in-recipe') return PLATFORM_REMIX_WORDS.inRecipe;
  if (remix.kind === 'read') return PLATFORM_REMIX_WORDS.link;
  if (remix.kind === 'free-recipe') return PLATFORM_REMIX_WORDS.withRecipe(FREE);
  const price = recipePriceLabel(item, bundle);
  return price ? PLATFORM_REMIX_WORDS.withRecipe(price) : PLATFORM_REMIX_WORDS.link;
}
