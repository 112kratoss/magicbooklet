import { getPostFeedRemixAccess } from '@/lib/post-feed-presentation';
import type { PostRemixCapability, PostRemixTarget, PostResourceBundleResources } from '@/lib/post-resource-bundles';
import type { PostResourceBundleDetail } from '@/lib/post-resource-bundles-server';
import type { ShowcaseMediaItem } from '@/lib/showcase';
import { formatRecipeCreditPrice } from '@/lib/showcase-asset-labels';

import {
  likelyRemixSitesOf,
  PLATFORM_REMIX_WORDS,
  platformRemixLabel,
  platformRemixOf,
  type PlatformRemix,
  type RemixLinkRecipeItem,
} from '../../../../ugc-mobile/lib/platform-remix/platform-remix';
import { knownSourceToolSlug } from '../../../../ugc-mobile/lib/source-tool-brand/source-tool-brand';

import type { BundleRefreshPayload, PostResourceBundlePanelProps } from './PostResourceBundlePanel';

/**
 * One reading of a post's recipe for every place that draws its panel: the
 * post page, the post once an NSFW reveal brings it (D4, 2026-10-27), and the
 * web reel after an unlock (B-F1), which drew a partial card of its own. Each
 * gets the recipe as `PostResourceBundleDetail` (the post read, the reveal,
 * `GET /api/posts/{id}/resource-bundle`).
 */

function normalizeComparableText(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

export interface RecipeRemixOffer {
  /**
   * The post's Remix comes with its recipe (S1): said in the panel before and
   * after buying.
   */
  remixIncluded: boolean;
  /** Remix is locked behind the recipe for this viewer: the row draws it so, with the price. */
  recipeRemix: { access: 'paid' | 'free'; priceLabel: string } | null;
}

/**
 * Whether a post's Remix comes with its recipe, and how the post page offers
 * it to this viewer: open, or locked behind the recipe with its price ("Remix
 * · 900 credits", "Remix · Free"), as the feed's card offers it
 * (`getPostFeedRemixAccess`). A post with no creation has no Remix of ours, so
 * its recipe neither names nor offers one (owner, 2026-11-17); a post made
 * elsewhere's Remix is its recipe's link out (`getPlatformRemixOffer`).
 */
export function getRecipeRemixOffer(post: {
  /** The post's creation, the only thing a Remix starts from. */
  generationId: string | null;
  canRemix: boolean;
  remixCapability?: PostRemixCapability;
  remixTarget?: PostRemixTarget;
  bundle: Pick<PostResourceBundleDetail, 'allowRemix' | 'accessMode' | 'priceUsdCents'> | null;
}): RecipeRemixOffer {
  const remixAccess = getPostFeedRemixAccess({
    asset: post.bundle ? { allowRemix: post.bundle.allowRemix, accessMode: post.bundle.accessMode } : null,
    generationId: post.generationId,
    canRemix: post.canRemix,
    remixCapability: post.remixCapability,
    remixTarget: post.remixTarget,
  });

  return {
    remixIncluded: Boolean(post.bundle?.allowRemix) && remixAccess !== null,
    recipeRemix: post.bundle && remixAccess === 'paid-unlock'
      ? { access: 'paid', priceLabel: formatRecipeCreditPrice(post.bundle.priceUsdCents) }
      : post.bundle && remixAccess === 'free-unlock'
        ? { access: 'free', priceLabel: 'Free' }
        : null,
  };
}

export interface PlatformRemixOffer {
  /** The post's Remix on the platform that made it, as this viewer has it; null where it has none. */
  remix: PlatformRemix | null;
  /** It comes with a recipe this viewer has not got: the row draws it locked, with the price. */
  recipeRemix: RecipeRemixOffer['recipeRemix'];
  /** What the row's button says of it, for the width the page holds; null where it says nothing. */
  label: string | null;
}

/** What the rule reads of a recipe's contents: its items, and the cards they sit in. */
type RecipeLinkSource = Pick<PostResourceBundleResources, 'items' | 'sections'>;

/** A recipe's items as the rule reads them, each with the pictures its card is for. */
function remixLinkItemsOf(resources: RecipeLinkSource | null | undefined): RemixLinkRecipeItem[] {
  const cardScopes = new Map((resources?.sections ?? []).map((section) => [section.id, section.scope]));
  return (resources?.items ?? []).map((item) => ({
    type: item.type,
    externalUrl: item.externalUrl,
    scope: item.scope,
    cardScope: item.sectionId ? cardScopes.get(item.sectionId) : undefined,
  }));
}

/** What `getPlatformRemixOffer` reads of a post. */
export interface PlatformRemixPost {
  /**
   * The post is media made elsewhere whose creator allows remixes: the one the server reads as
   * `remixCapability: 'unsupported'`. "No creation on the row" is not it: a creation post has none
   * once its creation is deleted, and reads `none`, as a post whose creator switched remixes off
   * does (review of #1180). A mature post made elsewhere reads `none` too.
   */
  madeElsewhere: boolean;
  bundle: Pick<
    PostResourceBundleDetail,
    'status' | 'retiredAt' | 'accessMode' | 'priceUsdCents' | 'viewerCanAccess' | 'viewerIsOwner' | 'lockedPreview'
  > & {
    resources: RecipeLinkSource | null;
    purchasedRevision: { resources: RecipeLinkSource } | null;
  } | null;
}

/**
 * The Remix of a post made elsewhere (owner, 2026-12-24; `lib/platform-remix`): its recipe's remix
 * link, which opens the platform that made it. The link is the recipe's, so it is offered as a
 * creation's Remix is where the recipe holds it back: open for whoever has the recipe, and for
 * everyone else locked with the recipe's price, "Remix link · Free" or "Remix link · 900 credits".
 * A viewer without the recipe is sent no link, only which pictures one is for
 * (`lockedPreview.itemPreviews`), so the Remix is offered on those pictures and no other.
 */
export function getPlatformRemixOffer(post: PlatformRemixPost & {
  /** The picture in view: a remix link for another picture is never the one opened. */
  mediaKey?: string | null;
}): PlatformRemixOffer {
  const { bundle } = post;
  // The creator's own recipe is a Remix only while it is one for everyone else: a recipe not yet
  // out, or one they have withdrawn, gave them a named link on a post that offers none (review of
  // #1180). Whoever took the recipe keeps theirs, whatever became of it.
  const offeredToAnyone = Boolean(bundle && bundle.status === 'published' && !bundle.retiredAt);
  const viewerHasIt = Boolean(bundle && (bundle.viewerIsOwner ? offeredToAnyone : bundle.viewerCanAccess));
  const remix = platformRemixOf({
    madeElsewhere: post.madeElsewhere && Boolean(bundle && (!bundle.viewerIsOwner || offeredToAnyone)),
    mediaKey: post.mediaKey,
    recipe: bundle
      ? {
          accessMode: bundle.accessMode === 'free' ? 'free' : 'paid',
          viewerHasIt,
          items: viewerHasIt ? remixLinkItemsOf(bundle.resources) : null,
          // A buyer holds the version they bought, which the panel shows them beside the newer one.
          takenItems: viewerHasIt && !bundle.viewerIsOwner && bundle.purchasedRevision
            ? remixLinkItemsOf(bundle.purchasedRevision.resources)
            : null,
          preview: bundle.lockedPreview?.itemPreviews?.map((item) => ({ type: item.type, scope: item.scope })) ?? null,
          remixLinkCount: bundle.lockedPreview?.itemCounts?.remix_link ?? 0,
        }
      : null,
  });
  const recipeRemix: PlatformRemixOffer['recipeRemix'] = !bundle
    ? null
    : remix?.kind === 'paid-recipe'
      ? { access: 'paid', priceLabel: formatRecipeCreditPrice(bundle.priceUsdCents) }
      : remix?.kind === 'free-recipe'
        ? { access: 'free', priceLabel: 'Free' }
        : null;

  return { remix, recipeRemix, label: platformRemixLabel(remix, recipeRemix?.priceLabel) };
}

/**
 * Everything the row's Remix can say on a post made elsewhere: what everyone is offered (the
 * recipe's price), what it says while a read is out ("Remix"), what it says for this viewer on each
 * of the post's pictures, and, before a link is read, the name the button is likely to say (the
 * sites of the tool the post names, `likelyRemixSitesOf`). The row draws its Remix as wide as the
 * widest, so Save, Comment and Share do not move when a reader's own read of the recipe brings the
 * link, nor when the picture in view changes (review of #1180: they moved about 109 px, and a
 * press on Save as the read landed fell on the link out).
 *
 * The offer and the held word are in the list whoever is looking, so the list only grows when a
 * read lands and the box never shrinks: on a paid recipe it lost about 20 px as "Remix link · 900
 * credits" left the list (third review of #1180). What cannot be known before the read is a link
 * to a site other than the tool's own: the box then grows by that name, which the rule keeps short
 * (a host too wide for one line of a phone is not said). Empty where the post has no such Remix.
 */
export function getPlatformRemixLabels(post: PlatformRemixPost & {
  /** The post's pictures, by key; none where the page shows one picture or knows none. */
  mediaKeys: readonly string[];
  /**
   * The tool the post says it was made with (`sourceTool`, the name it stores; the page's read
   * carries no slug). Room is held for its site's name, never words. Read by the catalog's own
   * names for a tool, so "Runway ML" holds room for "Runway".
   */
  madeWith?: string | null;
}): string[] {
  const { bundle } = post;
  const pictures: Array<string | null> = post.mediaKeys.length > 0 ? [...post.mediaKeys] : [null];
  const said = pictures.flatMap((mediaKey) => {
    const { label } = getPlatformRemixOffer({ madeElsewhere: post.madeElsewhere, bundle, mediaKey });
    return label ? [label] : [];
  });
  if (!bundle || said.length === 0) return [];
  const offered = PLATFORM_REMIX_WORDS.withRecipe(
    bundle.accessMode === 'free' ? 'Free' : formatRecipeCreditPrice(bundle.priceUsdCents),
  );
  // Every site of the tool the post names, by the name it stores ("Magnific") or by the tool that
  // is a name of ("Runway ML" is Runway): the link can be at any of them, and room held for one
  // name alone moved the row when the link was at another (fourth and fifth reviews of #1180).
  const likelySites = [
    ...likelyRemixSitesOf(post.madeWith),
    ...likelyRemixSitesOf(knownSourceToolSlug({ label: post.madeWith })),
  ];
  return [...new Set([
    PLATFORM_REMIX_WORDS.held,
    offered,
    ...said,
    ...likelySites.map((site) => PLATFORM_REMIX_WORDS.on({ site })),
  ])];
}

/** The recipe as the viewer now has it, after the panel or a project's shot took it or read it again. */
export function recipeWithAccess(bundle: PostResourceBundleDetail, access: BundleRefreshPayload): PostResourceBundleDetail {
  return {
    ...bundle,
    viewerCanAccess: access.viewerCanAccess,
    viewerIsOwner: access.viewerIsOwner,
    // What the panel draws from now on; the page reads no more of it than the panel does.
    resources: access.resources ? { workflowSnapshot: null, ...bundle.resources, ...access.resources } : null,
  };
}

/**
 * What the panel reads of a recipe: all of it the post page has, and all a
 * reel can make up from its answer and the listing beneath it.
 */
export type RecipePanelSource = Pick<
  PostResourceBundleDetail,
  | 'title'
  | 'summary'
  | 'previewText'
  | 'accessMode'
  | 'priceUsdCents'
  | 'viewerCanAccess'
  | 'viewerIsOwner'
  | 'resourceKinds'
  | 'salesCount'
  | 'freeUnlockCount'
  | 'resources'
  | 'purchasedRevision'
> & {
  priceQuote: Pick<PostResourceBundleDetail['priceQuote'], 'formatted' | 'note'>;
  lockedPreview: PostResourceBundleDetail['lockedPreview'] | null;
};

/** The panel's props for a recipe as the server reads it for this viewer. */
export function buildRecipePanelProps(
  bundle: RecipePanelSource,
  options: {
    postId: string;
    mediaItems: ShowcaseMediaItem[];
    /** The post's title as the page shows it: a recipe titled the same is not titled twice. */
    displayTitle?: string;
    remixIncluded: boolean;
    returnPath?: string;
    coverMedia?: boolean;
  },
): PostResourceBundlePanelProps {
  return {
    postId: options.postId,
    mediaItems: options.mediaItems,
    coverMedia: options.coverMedia,
    title: bundle.title,
    suppressTitle: options.displayTitle !== undefined
      && normalizeComparableText(bundle.title) === normalizeComparableText(options.displayTitle),
    summary: bundle.summary,
    previewText: bundle.previewText,
    priceLabel: bundle.priceQuote.formatted,
    priceUsdCents: bundle.priceUsdCents,
    priceNote: bundle.priceQuote.note,
    isFree: bundle.accessMode === 'free',
    viewerCanAccess: bundle.viewerCanAccess,
    viewerIsOwner: bundle.viewerIsOwner,
    resourceKinds: bundle.resourceKinds,
    lockedPreview: bundle.lockedPreview,
    salesCount: bundle.salesCount,
    freeUnlockCount: bundle.freeUnlockCount,
    initialResources: bundle.resources
      ? {
          promptText: bundle.resources.promptText,
          notesMarkdown: bundle.resources.notesMarkdown,
          workflowShareUrl: bundle.resources.workflowShareUrl,
          attachments: bundle.resources.attachments,
          allowRemix: bundle.resources.allowRemix,
          sections: bundle.resources.sections,
          items: bundle.resources.items,
        }
      : null,
    purchasedRevision: bundle.purchasedRevision
      ? {
          revisionNumber: bundle.purchasedRevision.revisionNumber,
          purchasedAt: bundle.purchasedRevision.purchasedAt,
          title: bundle.purchasedRevision.title,
          summary: bundle.purchasedRevision.summary,
          previewText: bundle.purchasedRevision.previewText,
          accessMode: bundle.purchasedRevision.accessMode,
          priceUsdCents: bundle.purchasedRevision.priceUsdCents,
          mediaItems: bundle.purchasedRevision.mediaItems,
          resources: {
            promptText: bundle.purchasedRevision.resources.promptText,
            notesMarkdown: bundle.purchasedRevision.resources.notesMarkdown,
            workflowShareUrl: bundle.purchasedRevision.resources.workflowShareUrl,
            attachments: bundle.purchasedRevision.resources.attachments,
            allowRemix: bundle.purchasedRevision.resources.allowRemix,
            sections: bundle.purchasedRevision.resources.sections,
            items: bundle.purchasedRevision.resources.items,
          },
        }
      : null,
    remixIncluded: options.remixIncluded,
    returnPath: options.returnPath,
  };
}
