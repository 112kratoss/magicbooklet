import type { ImmersivePreviewItem } from './immersive-preview-view-model';
import { platformRemixFor } from './platform-remix-view-model';
import { PLATFORM_REMIX_WORDS, type PlatformRemix } from './platform-remix/platform-remix';
import type { MarketplaceResourceDetail, PostResourceBundleFreeUnlockResponse, ShowcaseMediaItem } from './types';

/** What a press on a post's remix link comes to. Nothing has been opened, and no credits spent. */
export type PlatformRemixPressResult =
  /** The recipe's link for this picture: the caller names its site, and opens it on a yes. */
  | Extract<PlatformRemix, { kind: 'open' }>
  /** The link is at an address the app will not name: the caller leads to the recipe, which holds it. */
  | Extract<PlatformRemix, { kind: 'in-recipe' }>
  /** The recipe costs credits and is not theirs: the caller opens its unlock. */
  | { kind: 'locked' }
  /** No link for this picture: it never had one, or its creator has since taken it out. */
  | { kind: 'gone' };

/** A request that may have landed though no answer came: the network (no status), a timeout or a 5xx. */
function mayHaveLanded(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status !== 'number' || status === 0 || status === 408 || status >= 500;
}

/**
 * The requests behind one press on a post's remix link, in the reel and on the Details page. A free
 * recipe is taken with the press, as the app's own Remix takes one; a paid one is never bought
 * here. Then the recipe is read, since no list carries an address.
 *
 * A claim that never answered is settled by reading the recipe: it may have landed, so it is never
 * said to have failed. Rejects with the words to show.
 */
export async function pressPlatformRemix({ item, media, takesFreeRecipe, claim, readRecipe, onRecipeTaken }: {
  item: ImmersivePreviewItem;
  /** The picture in view. */
  media: ShowcaseMediaItem | null;
  /** False straight after an unlock, which the loaded post may not say yet. */
  takesFreeRecipe: boolean;
  claim: () => Promise<PostResourceBundleFreeUnlockResponse>;
  /** The recipe; `fresh` where one read moments ago will not do. */
  readRecipe: (options: { fresh: boolean }) => Promise<MarketplaceResourceDetail>;
  /** The recipe is theirs: the caches learn it, and it is said where this press took it. */
  onRecipeTaken: (claim: { justTaken: boolean }) => Promise<void>;
}): Promise<PlatformRemixPressResult> {
  const listed = platformRemixFor({ item, media });
  // The reel's button takes no press there; the ••• menu's row, which knows no picture, does.
  if (!listed) return { kind: 'gone' };
  if (takesFreeRecipe && listed.kind === 'paid-recipe') return { kind: 'locked' };

  const takes = takesFreeRecipe && listed.kind === 'free-recipe';
  if (takes) {
    const justTaken = await claim().then((answer) => answer.alreadyPurchased !== true, async (error: unknown) => {
      if (!mayHaveLanded(error)) throw error;
      const settled = await readRecipe({ fresh: true }).catch(() => null);
      if (!settled?.viewerCanAccess) throw new Error(PLATFORM_REMIX_WORDS.recipeTakeUnconfirmed);
      return true;
    });
    await onRecipeTaken({ justTaken });
  }

  const bundle = await readRecipe({ fresh: false }).catch((error: unknown) => {
    throw takes ? new Error(PLATFORM_REMIX_WORDS.recipeTakenUnread) : error;
  });
  const remix = platformRemixFor({ item, media, bundle });
  if (remix?.kind === 'open' || remix?.kind === 'in-recipe') return remix;
  return remix ? { kind: 'locked' } : { kind: 'gone' };
}
