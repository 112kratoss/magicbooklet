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
  /** The recipe costs credits and is not theirs, and holds a link for this picture: the caller sells
   * it, at the price just read, which the list's can be behind. */
  | { kind: 'locked'; priceUsdCents: number | null }
  /** No link for this picture: it never had one, or its creator has since taken it out. */
  | { kind: 'gone' };

/** How long a press waits for each answer: the web's wait. The app's own is 30 s, with a second try. */
export const PLATFORM_REMIX_WAIT_MS = 15_000;
const NO_ANSWER = 'No answer. Check your connection and try again.';

function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(NO_ANSWER)), PLATFORM_REMIX_WAIT_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

function statusOf(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : 0;
}

/** A request that may have landed though no answer came: the network (no status), a timeout or a 5xx. */
function mayHaveLanded(error: unknown) {
  const status = statusOf(error);
  return status === 0 || status === 408 || status >= 500;
}

/** The server's answer that the recipe is not free (400), or not there (404), whatever the list said. */
function isNotOffered(error: unknown) {
  return [400, 404].includes(statusOf(error));
}

/**
 * The requests behind one press on a post's remix link, in the reel and on the Details page. A free
 * recipe is taken with the press, as the app's own Remix takes one; a paid one is never bought
 * here, and is read before it is offered, so nobody is sold a link its creator has taken out. The
 * recipe is read either way, since no list carries an address.
 *
 * `bundle` is the recipe the button was drawn from, where the page has read it; without it the
 * press starts from the list, and what the read then says stands over what the list said.
 *
 * A claim that never answered is settled by reading the recipe: it may have landed, so it is never
 * said to have failed. Once the recipe is theirs, a failure says so. Rejects with the words to show.
 */
export async function pressPlatformRemix({ item, media, bundle = null, afterUnlock = false, claim, readRecipe, onRecipeTaken }: {
  item: ImmersivePreviewItem;
  /** The picture in view. */
  media: ShowcaseMediaItem | null;
  bundle?: MarketplaceResourceDetail | null;
  /** The recipe was unlocked just now, which the post in hand may not say yet. */
  afterUnlock?: boolean;
  claim: () => Promise<PostResourceBundleFreeUnlockResponse>;
  /** The recipe; `fresh` where one read moments ago, or on its way already, will not do. */
  readRecipe: (options: { fresh: boolean }) => Promise<MarketplaceResourceDetail>;
  /** The recipe is theirs: the caches learn it, and it is said where this press took it. What fails here, or never ends, holds nothing up. */
  onRecipeTaken: (claim: { justTaken: boolean }) => Promise<void>;
}): Promise<PlatformRemixPressResult> {
  let theirs = afterUnlock;
  let priceUsdCents: number | null = null;

  const take = async () => {
    const taken = await inTime(claim()).then(
      (answer) => ({ justTaken: answer.alreadyPurchased !== true }),
      async (error: unknown) => {
        if (isNotOffered(error)) return null;
        if (!mayHaveLanded(error)) throw error;
        const settled = await inTime(readRecipe({ fresh: true })).catch(() => null);
        if (!settled?.viewerCanAccess) throw new Error(PLATFORM_REMIX_WORDS.recipeTakeUnconfirmed);
        return { justTaken: true };
      },
    );
    if (!taken) return false;
    theirs = true;
    await inTime(onRecipeTaken(taken)).catch(() => undefined);
    return true;
  };

  const read = async ({ fresh }: { fresh: boolean }) => {
    const recipe = await inTime(readRecipe({ fresh })).catch((error: unknown) => {
      if (theirs) throw new Error(PLATFORM_REMIX_WORDS.recipeTakenUnread);
      if (statusOf(error) === 404) return null;
      throw error;
    });
    priceUsdCents = recipe?.priceUsdCents ?? null;
    return recipe && platformRemixFor({ item, media, bundle: recipe });
  };

  const pressed = platformRemixFor({ item, media, bundle });
  if (!pressed) return { kind: 'gone' };

  // Refused, it is no longer what the button said: the recipe is read afresh, and answers instead.
  const refused = pressed.kind === 'free-recipe' && !theirs && !(await take());
  let remix = await read({ fresh: refused });
  // Free by now, whatever the list said.
  if (remix?.kind === 'free-recipe' && !theirs && !refused && await take()) remix = await read({ fresh: false });

  if (!remix) return { kind: 'gone' };
  if (remix.kind === 'open' || remix.kind === 'in-recipe') return remix;
  // Theirs, and this read does not know it yet: never offered for sale again.
  if (theirs) throw new Error(PLATFORM_REMIX_WORDS.recipeTakenUnread);
  return { kind: 'locked', priceUsdCents };
}
