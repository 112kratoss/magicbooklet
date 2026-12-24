/**
 * A Remix that opens somewhere else (owner, 2026-12-24).
 *
 * A post of media made elsewhere has no creation of ours behind it, so the app's own Remix has
 * nothing to start from (`resolvePostRemixCapability`). Its creator can put a remix link in its
 * recipe: the address on the platform that made it. This is the rule by which that link is the
 * post's Remix, for the web's post page and the app alike: the button names the site it opens and
 * opens it.
 *
 * The link is the recipe's, so it is offered as the recipe is: whoever has the recipe opens it, a
 * free recipe is taken with the press, and a paid one is led to. Nothing here reads a link the
 * server did not send: a viewer without the recipe is sent no address at all.
 *
 * Shared with the web by relative import: no React Native, Expo or Node imports.
 */

/** A remix link as the button opens it: the address as its creator wrote it, and the site it names. */
export interface RemixLinkTarget {
  url: string;
  host: string;
}

/** The longest site name a button says. A longer one is left to the recipe's own link. */
const LONGEST_HOST = 40;

/**
 * An address the button will name: http or https, then a host of plain labels that ends in a
 * word, an optional port, and a path with no space, backslash or control character.
 *
 * Read by this pattern and never by `URL`: a browser's and React Native's disagree. React Native
 * 0.88 takes everything up to the last "@" for a sign-in name, so it reads
 * "https://evil.example/x@higgsfield.ai/" as higgsfield.ai, where every browser opens
 * evil.example. A button that named the first and opened the second would send people to a
 * stranger under a platform's name. So the host has to follow the two slashes at once, with
 * nothing a parser could take for a name, an escape or a number: whatever this accepts, every
 * parser reads the same way.
 */
const NAMED_WEB_ADDRESS = new RegExp(
  '^https?://'
  + '((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+[a-z]{2,})'
  + '(?::[0-9]{1,5})?'
  + '(?:[/?#][^\\s\\\\\\u0000-\\u001f\\u007f]*)?$',
  'i',
);

/**
 * The site a remix link opens, or null where it is not an address the button will name.
 *
 * The name is the whole host, in small letters, a "www" included. Taken off, "www.github.io" read
 * "github.io" and "www.co.uk" read "co.uk": on a domain that hands out names under it, "www" is
 * one more customer's, and the button would name the platform and open that customer's page
 * (review of #1180). Telling such a domain from a company's own takes the public suffix list.
 */
export function readRemixLinkTarget(value: string | null | undefined): RemixLinkTarget | null {
  const url = typeof value === 'string' ? value.trim() : '';
  if (!url) return null;
  const host = NAMED_WEB_ADDRESS.exec(url)?.[1]?.toLowerCase();
  if (!host || host.length > LONGEST_HOST) return null;
  return { url, host };
}

/** What this rule reads of a recipe's item. */
export interface RemixLinkRecipeItem {
  type: string;
  externalUrl?: string | null;
  /** The pictures the item is for (`PostResourceItemScope`); none, or the whole post, where it names none. */
  scope?: { kind: string; mediaKeys?: readonly string[] } | null;
}

/** The pictures a recipe item is for, or null where it is for the whole post, as the recipe's panel reads a scope. */
function picturesOf(item: RemixLinkRecipeItem): readonly string[] | null {
  const keys = item.scope?.kind === 'media' ? item.scope.mediaKeys ?? [] : [];
  return keys.length > 0 ? keys : null;
}

/** Whether a recipe item is a remix link that holds an address at all, one the button names or not. */
function isRemixLink(item: RemixLinkRecipeItem): boolean {
  return item.type === 'remix_link' && typeof item.externalUrl === 'string' && item.externalUrl.trim() !== '';
}

/**
 * A recipe's remix link for the picture in view: the first one that is for that picture and reads,
 * else the first for the whole post. Never another picture's: the composer lets a link apply to
 * chosen pictures, and the recipe's panel shows it under those alone (review of #1180).
 *
 * With no picture named (`mediaKey` left out, by a page that shows one picture or knows none), the
 * whole post's link, else the first that reads.
 */
export function remixLinkOfRecipe(
  items: readonly RemixLinkRecipeItem[] | null | undefined,
  mediaKey?: string | null,
): RemixLinkTarget | null {
  let wholePost: RemixLinkTarget | null = null;
  let any: RemixLinkTarget | null = null;
  for (const item of items ?? []) {
    if (item.type !== 'remix_link') continue;
    const target = readRemixLinkTarget(item.externalUrl);
    if (!target) continue;
    const pictures = picturesOf(item);
    if (pictures && mediaKey && pictures.includes(mediaKey)) return target;
    if (!pictures) wholePost ??= target;
    any ??= target;
  }
  return wholePost ?? (mediaKey ? null : any);
}

/**
 * What the post's Remix does:
 *
 * - `open`: the viewer has the recipe and its link is here. The press opens it.
 * - `in-recipe`: the viewer has the recipe, and its remix link is not one the button opens: an
 *   address it will not name, or a link for another picture than the one in view. The press leads
 *   to the recipe, where the link is an item. Without it the Remix a viewer was offered with the
 *   recipe, and may have paid for, went once the recipe was theirs (review of #1180).
 * - `read`: the viewer has the recipe, and this read holds its summary alone (a card in a list).
 *   The press reads the recipe, then opens its link.
 * - `free-recipe`: the link comes with a recipe that costs nothing. The press takes the recipe, as
 *   the app's own Remix takes a free one, and the button then names the site. It does not open the
 *   link by itself: nobody is sent to a site whose name they have not been shown.
 * - `paid-recipe`: the link comes with a recipe that costs credits. The press leads to the recipe:
 *   credits are never spent by a press on Remix.
 */
export type PlatformRemix =
  | ({ kind: 'open' } & RemixLinkTarget)
  | { kind: 'in-recipe' }
  | { kind: 'read' }
  | { kind: 'free-recipe' }
  | { kind: 'paid-recipe' };

export interface PlatformRemixRecipe {
  accessMode: 'free' | 'paid';
  /** The viewer has the recipe: they made it, bought it or took it. */
  viewerHasIt: boolean;
  /** Its items, where this read holds them (the viewer's own read of a recipe they have); else null. */
  items: readonly RemixLinkRecipeItem[] | null;
  /** How many remix links its summary counts (`itemCounts.remix_link`), which everyone is told. */
  remixLinkCount: number;
}

/**
 * A post's Remix on the platform that made it, or null where it has none.
 *
 * Only a post of media made elsewhere whose creator allows remixes has one: the post the server
 * reads as `remixCapability: 'unsupported'`. Not a post with a Remix of its own, which keeps that
 * one. Not a post whose creator switched remixes off, nor one whose creation has since been
 * deleted: "no creation on the row" is not "made elsewhere", and the server's reading tells them
 * apart where the row alone does not (review of #1180). Not a written post. On all of those a
 * remix link stays an item of the recipe.
 */
export function platformRemixOf(post: {
  /** The post is media made elsewhere whose creator allows remixes (`remixCapability: 'unsupported'`). */
  madeElsewhere: boolean;
  recipe: PlatformRemixRecipe | null;
  /** The picture in view, where the page shows several: a link for another picture is never opened. */
  mediaKey?: string | null;
}): PlatformRemix | null {
  const { recipe } = post;
  if (!post.madeElsewhere || !recipe) return null;

  if (!recipe.viewerHasIt) {
    if (recipe.remixLinkCount <= 0) return null;
    return { kind: recipe.accessMode === 'free' ? 'free-recipe' : 'paid-recipe' };
  }

  if (recipe.items === null) return recipe.remixLinkCount > 0 ? { kind: 'read' } : null;
  const target = remixLinkOfRecipe(recipe.items, post.mediaKey);
  if (target) return { kind: 'open', ...target };
  return recipe.items.some(isRemixLink) ? { kind: 'in-recipe' } : null;
}

export const PLATFORM_REMIX_WORDS = {
  /** The button, once its link is known: "Remix on higgsfield.ai". */
  on: (host: string) => `Remix on ${host}`,
  /** What a screen reader hears of it: the press leaves the app. */
  spoken: (host: string) => `Remix on ${host}, outside Magic Booklet`,
  /** The button where the recipe is the viewer's and its link is one the button does not open: it leads to the recipe. */
  inRecipe: 'Remix link in the recipe',
  /**
   * Said once a press has taken the free recipe. That press opens nothing: the site is named
   * first, and the next press goes there.
   */
  recipeTaken: (host: string | null) => (host
    ? `The recipe is yours. Remix on ${host} opens its link.`
    : 'The recipe is yours.'),
} as const;
