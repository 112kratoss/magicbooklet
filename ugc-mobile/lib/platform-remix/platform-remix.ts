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
 * server did not send: a viewer without the recipe is sent no address at all, only which pictures
 * a remix link is for.
 *
 * Shared with the web by relative import: no React Native, Expo or Node imports.
 */

/** A remix link as the button opens it. */
export interface RemixLinkTarget {
  /** The address, as its creator wrote it. */
  url: string;
  /** The site it opens: the whole host, in small letters. */
  host: string;
  /** What the button calls that site: a platform's name where the host is one of its own, else the host. */
  site: string;
  /** That platform's slug in the Made with catalog, for its tile; null for any other site. */
  platform: string | null;
}

/** A domain's own host and its "www". Every other name under it is listed by hand or not at all. */
const own = (domain: string): string[] => [domain, `www.${domain}`];

/**
 * The sites the button calls by name (owner, 2026-12-24: "dont forget to have the bets ui ux
 * for our app"): "Remix on Higgsfield" where "Remix on higgsfield.ai" read like an address bar.
 *
 * The name is still decided by where the link goes, never by the tool a post says it was made
 * with. A host has a name only where it is written here, whole: no other name under a domain
 * counts, so a platform that hands out names to its users lends its name to none of them, and a
 * look-alike ("higgsfield.xyz", "higgsfield.ai.evil.example") reads as the host it is. An "app."
 * is listed only where the platform answers there (looked up 2026-12-24, review of #1180: ten of
 * the sixteen first granted did not exist, and one answered nothing we could read).
 *
 * `slug` is the tool's in the Made with catalog and `name` one of the names kept for that tool
 * there (its label, or an alias of its tile, `source-tool-brand`), so the byline's "Made with
 * Kling AI" and the button's "Remix on Kling AI" say one name; `platform-remix.test.ts` holds
 * them to it. A tool can have two sites with a name each: Freepik's is Magnific's now, and only
 * Luma's older site is its Dream Machine.
 *
 * Left out on purpose: chatgpt.com, where anyone can publish a page of their own under the
 * platform's host, so its links read by their host; and Sora, closed since April 2026.
 */
export const PLATFORM_SITES: ReadonlyArray<{
  slug: string;
  name: string;
  /** Every host that is the site's, each named whole. */
  hosts: readonly string[];
}> = [
  { slug: 'higgsfield', name: 'Higgsfield', hosts: own('higgsfield.ai') },
  { slug: 'midjourney', name: 'Midjourney', hosts: own('midjourney.com') },
  {
    slug: 'runway',
    name: 'Runway',
    hosts: [...own('runwayml.com'), 'app.runwayml.com', ...own('runway.com'), 'app.runway.com'],
  },
  { slug: 'kling', name: 'Kling AI', hosts: [...own('kling.ai'), ...own('klingai.com'), 'app.klingai.com'] },
  { slug: 'luma-dream-machine', name: 'Luma Dream Machine', hosts: ['dream-machine.lumalabs.ai'] },
  { slug: 'luma-dream-machine', name: 'Luma', hosts: [...own('lumalabs.ai'), 'app.lumalabs.ai'] },
  { slug: 'krea', name: 'Krea', hosts: own('krea.ai') },
  { slug: 'suno', name: 'Suno', hosts: own('suno.com') },
  { slug: 'ideogram', name: 'Ideogram', hosts: own('ideogram.ai') },
  { slug: 'leonardo-ai', name: 'Leonardo.Ai', hosts: [...own('leonardo.ai'), 'app.leonardo.ai'] },
  { slug: 'freepik', name: 'Freepik', hosts: own('freepik.com') },
  { slug: 'freepik', name: 'Magnific', hosts: own('magnific.com') },
  { slug: 'pika', name: 'Pika', hosts: own('pika.art') },
  { slug: 'capcut', name: 'CapCut', hosts: own('capcut.com') },
  { slug: 'dreamina', name: 'Dreamina', hosts: ['dreamina.capcut.com'] },
  { slug: 'adobe-firefly', name: 'Adobe Firefly', hosts: ['firefly.adobe.com'] },
  { slug: 'comfyui', name: 'ComfyUI', hosts: [...own('comfy.org'), 'app.comfy.org', 'cloud.comfy.org'] },
  { slug: 'elevenlabs', name: 'ElevenLabs', hosts: own('elevenlabs.io') },
];

const PLATFORM_OF_HOST: ReadonlyMap<string, { slug: string; name: string }> = new Map(
  PLATFORM_SITES.flatMap((site) => site.hosts.map((host) => [host, site] as const)),
);

/**
 * Our own site. A link to it is not a Remix somewhere else: the button would say "outside Magic
 * Booklet" of a page inside it (review of #1180). It is not named: the button leads to it in the
 * recipe, as to any address it will not name.
 */
const OWN_HOSTS: ReadonlySet<string> = new Set(own('magicbooklet.com'));

/**
 * The room a host may take on the button, in the width of a digit. A host is said whole, on one
 * line, or not at all:
 *
 * - cut short to fit a phone's row it lost its end, the part that says whose site it is, and
 *   "Remix on higgsfield.ai.remix-logi…" opened another domain (third review of #1180, when 40
 *   characters were said and the page cut them);
 * - left to wrap, it broke at a hyphen or at the line's end: "Remix on kling.ai-" above
 *   "app.example.com", and "…ww.co" above a lone "m" (fourth review, when 24 characters were said).
 *
 * So the page draws the name as one piece that never breaks, and this keeps to names that fit one
 * line of the narrowest phone's row: 204 px for the words at 320 px wide, where the widest name of
 * this room is 188 px in the Mac's and iPhone's own letters (8 percent to spare) and 163 px in
 * Android's (measured 2026-12-25, at the fifth review of #1180).
 * Counted by the room each letter takes, since an m is three times an i. A wider host is not
 * said: its link stays in the recipe, and the button leads there. A listed site is said by its
 * name, whatever its host.
 */
const SAID_HOST_ROOM = 22;

/** The room a host's letters take, in the width of a digit. */
function roomOf(host: string): number {
  let room = 0;
  for (const letter of host) {
    room += 'mw'.includes(letter) ? 1.4 : 'ijl'.includes(letter) ? 0.45 : 'frt.-'.includes(letter) ? 0.7 : 1;
  }
  return room;
}

/** Whether `inner` stands in `host` as a name of its own: set off by a dot, a hyphen or the host's end on each side. */
function standsIn(host: string, inner: string): boolean {
  const edge = (letter: string | undefined) => letter === undefined || letter === '.' || letter === '-';
  for (let at = host.indexOf(inner); at !== -1; at = host.indexOf(inner, at + 1)) {
    if (edge(host[at - 1]) && edge(host[at + inner.length])) return true;
  }
  return false;
}

/**
 * Whether a host that is no listed site's carries a listed site's host, or ours: inside it, set
 * off by a dot or a hyphen ("kling.ai-app.example.com", "higgsfield.ai.go.example",
 * "user.higgsfield.ai"), or at its start letter for letter, whatever follows, with or without a
 * "www" glued on ("kling.aiapp.com", "wwwhiggsfield.ai"). Said on a button it reads as that
 * platform at a glance, and wholly so on the line a narrow row breaks it into (fourth and fifth
 * reviews of #1180). It is not said. That takes in a name under a platform's own domain that the
 * list does not hold: which of those are the platform's and which a customer's is what the list
 * is for. A host that only ends like a listed one, inside a longer word ("sparkling.ai"), is
 * another name and is said.
 */
function carriesKnownHost(host: string): boolean {
  const unglued = host.startsWith('www') ? host.slice(3) : host;
  const carries = (known: string) => standsIn(host, known) || host.startsWith(known) || unglued.startsWith(known);
  for (const known of PLATFORM_OF_HOST.keys()) if (carries(known)) return true;
  for (const known of OWN_HOSTS) if (carries(known)) return true;
  return false;
}

/**
 * An address the button will name: http or https, then a host of plain labels that ends in a
 * word, an optional port, and a path with no space, backslash or control character.
 *
 * Read by this pattern and never by `URL`: a browser's and React Native's disagree. React Native
 * 0.88 takes everything up to the last "@" for a sign-in name, so it reads
 * "https://evil.example/x@higgsfield.ai/" as higgsfield.ai, where every browser opens
 * evil.example. A button that named the first and opened the second would send people to a
 * stranger under a platform's name. So the host has to follow the two slashes at once, with
 * nothing a parser could take for a name, an escape or a number: an address this accepts, a
 * browser opens at this host or does not open at all (a port past 65535, a malformed "xn--"
 * label), and the server stores none a browser will not open. `platform-remix.test.ts` holds a
 * few thousand made-up addresses to that.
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
  if (!host || OWN_HOSTS.has(host)) return null;
  const platform = PLATFORM_OF_HOST.get(host) ?? null;
  if (!platform && (roomOf(host) > SAID_HOST_ROOM || carriesKnownHost(host))) return null;
  return { url, host, site: platform?.name ?? host, platform: platform?.slug ?? null };
}

/**
 * The names the button is likely to say on a post made with a tool, before any link is read: every
 * site kept for that tool, found by its slug or by any of those names ("higgsfield", "Kling AI",
 * "Magnific"), the catalog's own name first. For room alone, never for words: a page holds the
 * button's width for them while a reader's own read of the recipe is out, so the row beside the
 * button does not move when the link arrives, at whichever of the tool's sites it is. What the
 * button says is always read from the link.
 */
export function likelyRemixSitesOf(tool: string | null | undefined): string[] {
  const wanted = tool?.trim().toLowerCase();
  if (!wanted) return [];
  const slug = PLATFORM_SITES.find((site) => site.slug === wanted || site.name.toLowerCase() === wanted)?.slug;
  return slug ? PLATFORM_SITES.filter((site) => site.slug === slug).map((site) => site.name) : [];
}

/** The pictures something in a recipe is for (`PostResourceItemScope`). */
export type RemixLinkScope = { kind: string; mediaKeys?: readonly string[] } | null | undefined;

/** What this rule reads of a recipe's item. */
export interface RemixLinkRecipeItem {
  type: string;
  externalUrl?: string | null;
  /** The pictures the item is for; none, or the whole post, where it names none. */
  scope?: RemixLinkScope;
  /**
   * The pictures its card is for, where it sits in one. The recipe's panel shows a card under its
   * own pictures first and an item only narrows that, so a link with no scope of its own in a card
   * for one picture is that picture's (review of #1180). Both composers write the two together.
   */
  cardScope?: RemixLinkScope;
}

/** What everyone is told of a recipe's item, the viewer without the recipe included: never an address. */
export type RemixLinkPreviewItem = Pick<RemixLinkRecipeItem, 'type' | 'scope' | 'cardScope'>;

/** The pictures a scope names, or null where it is for the whole post: a scope that names none narrows nothing. */
function keysOf(scope: RemixLinkScope): readonly string[] | null {
  const keys = scope?.kind === 'media' ? scope.mediaKeys ?? [] : [];
  return keys.length > 0 ? keys : null;
}

/**
 * The pictures a recipe item is shown under, as the recipe's panel reads its card's scope and then
 * its own: null for the whole post, and none at all where the two name different pictures.
 */
function picturesOf(item: RemixLinkPreviewItem): readonly string[] | null {
  const card = keysOf(item.cardScope);
  const narrowed = keysOf(item.scope);
  if (!card) return narrowed;
  if (!narrowed) return card;
  return narrowed.filter((key) => card.includes(key));
}

/** Whether a recipe item is a remix link that holds an address at all, one the button names or not. */
function isRemixLink(item: RemixLinkRecipeItem): boolean {
  return item.type === 'remix_link' && typeof item.externalUrl === 'string' && item.externalUrl.trim() !== '';
}

/** A recipe's remix link for one picture, as the button has it. */
export type PictureRemixLink =
  /** An address the button names and opens. */
  | { kind: 'named'; target: RemixLinkTarget }
  /**
   * A link at an address the button will not name: it is in the recipe, and the button leads to
   * it there. `url` is the address as its creator wrote it, by which a page finds that link among
   * the recipe's own. The button never opens it.
   */
  | { kind: 'unnamed'; url: string };

/** Which version of a recipe holds a link: the recipe as it stands, or the one the viewer took. */
export type RecipeVersion = 'current' | 'taken';

/**
 * A recipe's remix link for the picture in view: the picture's own, else the whole post's. Never
 * another picture's: the composer lets a link apply to chosen pictures, and the recipe's panel
 * shows it under those alone (review of #1180). Null where no link is for this picture.
 *
 * A picture's own link comes first even where the button will not name it: the whole post's link
 * is not opened in its place, since it is not the one this picture's creator gave it (review of
 * #1180). Among the links of one kind, the first the button names.
 *
 * With no picture named (`mediaKey` left out, by a page that shows one picture or knows none), the
 * whole post's link, else any.
 */
export function remixLinkOfPicture(
  items: readonly RemixLinkRecipeItem[] | null | undefined,
  mediaKey?: string | null,
): PictureRemixLink | null {
  const links = (items ?? []).filter(isRemixLink);
  const wholePost = links.filter((item) => picturesOf(item) === null);
  const inOrder = mediaKey
    ? [links.filter((item) => picturesOf(item)?.includes(mediaKey)), wholePost]
    : [wholePost, links];
  for (const candidates of inOrder) {
    if (candidates.length === 0) continue;
    for (const item of candidates) {
      const target = readRemixLinkTarget(item.externalUrl);
      if (target) return { kind: 'named', target };
    }
    return { kind: 'unnamed', url: (candidates[0].externalUrl ?? '').trim() };
  }
  return null;
}

/**
 * The remix link a viewer without the recipe was told of for a picture: read by the item's own
 * pictures alone, as `lockedPreview.itemPreviews` tells them (the card an item sits in is not
 * told). The picture's own before the whole post's, as everywhere else.
 */
function remixLinkAsPreviewed(
  items: readonly RemixLinkRecipeItem[] | null | undefined,
  mediaKey?: string | null,
): RemixLinkRecipeItem | null {
  const links = (items ?? []).filter(isRemixLink);
  const own = mediaKey ? links.find((item) => keysOf(item.scope)?.includes(mediaKey)) : undefined;
  return own ?? links.find((item) => keysOf(item.scope) === null) ?? (mediaKey ? null : links[0] ?? null);
}

/** Whether a recipe holds a remix link for the picture in view, from what everyone is told of its items. */
function previewHoldsRemixLink(preview: readonly RemixLinkPreviewItem[], mediaKey?: string | null): boolean {
  return preview.some((item) => {
    if (item.type !== 'remix_link') return false;
    const pictures = picturesOf(item);
    return !mediaKey || pictures === null || pictures.includes(mediaKey);
  });
}

/**
 * What the post's Remix does:
 *
 * - `open`: the viewer has the recipe and its link for the picture in view is here. The press opens it.
 * - `in-recipe`: the viewer has the recipe, and the link for the picture in view is at an address
 *   the button will not name, or is one the recipe shows under another picture though it was
 *   offered on this one. The press leads to that link in the recipe (`url` says which, and
 *   `version` whether the recipe as it stands holds it or only the version the viewer took). Without
 *   it the Remix a viewer was offered with the recipe, and may have paid for, went once the recipe
 *   was theirs (review of #1180).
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
  | { kind: 'in-recipe'; url: string; version: RecipeVersion }
  | { kind: 'read' }
  | { kind: 'free-recipe' }
  | { kind: 'paid-recipe' };

export interface PlatformRemixRecipe {
  accessMode: 'free' | 'paid';
  /** The viewer has the recipe: they made it, bought it or took it. */
  viewerHasIt: boolean;
  /** Its items, where this read holds them (the viewer's own read of a recipe they have); else null. */
  items: readonly RemixLinkRecipeItem[] | null;
  /**
   * The items of the version the viewer took, where the recipe has changed since. A Remix that
   * came with the recipe stays theirs: a link its creator has since taken out is still in the
   * version they hold, as the recipe's panel shows it (review of #1180).
   */
  takenItems?: readonly RemixLinkRecipeItem[] | null;
  /**
   * What everyone is told of its items (`lockedPreview.itemPreviews`): their kind and the pictures
   * they are for. Where a read holds it, a viewer without the recipe is offered the Remix only on
   * a picture a link is for, the pictures it will open on once the recipe is theirs. Offered on
   * every picture, a viewer bought "Remix" on picture 3 for a link that was picture 1's (review
   * of #1180).
   */
  preview?: readonly RemixLinkPreviewItem[] | null;
  /** How many remix links its summary counts (`itemCounts.remix_link`), for a read with no more than that. */
  remixLinkCount: number;
}

/**
 * A post's Remix on the platform that made it, or null where it has none.
 *
 * Only a post of media made elsewhere whose creator allows remixes has one: the post the server
 * reads as `remixCapability: 'unsupported'`. Not a post with a Remix of its own, which keeps that
 * one. Not a post whose creator switched remixes off, nor one whose creation has since been
 * deleted: "no creation on the row" is not "made elsewhere", and the server's reading tells them
 * apart where the row alone does not (review of #1180). Not a written post. Not a mature post: the
 * server reads one with no creation as having no Remix. On all of those a remix link stays an item
 * of the recipe.
 *
 * And only on a picture a remix link is for, the same pictures before and after the recipe is had.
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

  // With no items to read (the recipe is not theirs, or this read is a list's summary), what
  // everyone is told says which pictures a link is for.
  if (!recipe.viewerHasIt || recipe.items === null) {
    const offered = recipe.preview
      ? previewHoldsRemixLink(recipe.preview, post.mediaKey)
      : recipe.remixLinkCount > 0;
    if (!offered) return null;
    if (recipe.viewerHasIt) return { kind: 'read' };
    return { kind: recipe.accessMode === 'free' ? 'free-recipe' : 'paid-recipe' };
  }

  const current = remixLinkOfPicture(recipe.items, post.mediaKey);
  const link = current ?? remixLinkOfPicture(recipe.takenItems, post.mediaKey);
  if (link) {
    return link.kind === 'named'
      ? { kind: 'open', ...link.target }
      : { kind: 'in-recipe', url: link.url, version: current ? 'current' : 'taken' };
  }
  // Offered on this picture, by what everyone is told, and the recipe shows its link under another
  // (an item's own pictures are wider than its card's, which no viewer without the recipe is
  // told): what was offered, and may have been paid for, is still led to (third review of #1180).
  if (!recipe.preview || !previewHoldsRemixLink(recipe.preview, post.mediaKey)) return null;
  const previewedNow = remixLinkAsPreviewed(recipe.items, post.mediaKey);
  const previewed = previewedNow ?? remixLinkAsPreviewed(recipe.takenItems, post.mediaKey);
  return previewed
    ? { kind: 'in-recipe', url: (previewed.externalUrl ?? '').trim(), version: previewedNow ? 'current' : 'taken' }
    : null;
}

/** What the button says of a Remix, for a page that holds one width for everything it can say. */
export function platformRemixLabel(remix: PlatformRemix | null, priceLabel?: string | null): string | null {
  if (!remix) return null;
  if (remix.kind === 'open') return PLATFORM_REMIX_WORDS.on(remix);
  if (remix.kind === 'in-recipe') return PLATFORM_REMIX_WORDS.inRecipe;
  if (remix.kind === 'read') return null;
  return priceLabel ? PLATFORM_REMIX_WORDS.withRecipe(priceLabel) : null;
}

/**
 * A site's name in a phone's own dialog, which wraps its words where it likes: a line may break
 * after a hyphen, and "chatgpt.com-" above "share.app" reads as another site's (review of #1209).
 * A word joiner after each hyphen, which draws nothing, keeps the name in one piece.
 */
const unbroken = (site: string) => site.replace(/-/g, '-\u2060');

export const PLATFORM_REMIX_WORDS = {
  /**
   * How the button's words begin once its link is known. What follows is the site, which a page
   * draws as one piece that never breaks: a name broken over two lines can read, on the first,
   * as another site's.
   */
  onPrefix: 'Remix on ',
  /** The button, once its link is known: "Remix on Higgsfield", or "Remix on someone.example.com". */
  on: (target: Pick<RemixLinkTarget, 'site'>) => `Remix on ${target.site}`,
  /**
   * What a screen reader hears of it: where the press goes, and that it leaves the app. The address
   * is said too where the button says a platform's name.
   */
  spoken: (target: Pick<RemixLinkTarget, 'site' | 'host'>) => (target.site === target.host
    ? `Remix on ${target.site}, outside Magic Booklet`
    : `Remix on ${target.site}, at ${target.host}, outside Magic Booklet`),
  /** What a mouse resting on the button is shown: the address it opens. */
  opens: (target: Pick<RemixLinkTarget, 'host'>) => `Opens ${target.host} in a new tab`,
  /**
   * The button for a viewer without the recipe: "Remix link · Free", "Remix link · 900 credits".
   * Not a creation's "Remix · Free", which starts a remix here with the one press: this one comes
   * to a link out, and says so before anything is taken or paid for (review of #1180).
   */
  withRecipe: (priceLabel: string) => `Remix link · ${priceLabel}`,
  /** What a screen reader hears of that button: its own words first, then what the press does. */
  withFreeRecipeSpoken: (title: string) => `Remix link · Free. Gets the free recipe of ${title}, which holds a link to remix it on another site`,
  withPaidRecipeSpoken: (title: string, priceLabel: string) => `Remix link · ${priceLabel}. Goes to the recipe of ${title}, which holds a link to remix it on another site`,
  /** What a mouse resting on that button is shown. */
  withRecipeHint: 'The recipe holds a link to remix this on another site',
  /** The button where the recipe is the viewer's and its link is at an address the button will not name: it leads to that link. */
  inRecipe: 'Go to remix link',
  /**
   * The app's button on the reel and, on the Details page, for a site not in the list above: a
   * phone's button has no line sure to hold a whole host at every text size, so the question asked
   * before leaving (`leaveTitle`) names the site instead.
   */
  link: 'Remix link',
  /** What a screen reader hears of the app's button once the recipe is the viewer's. */
  linkSpoken: (title: string) => `Remix link of ${title}, to remix it on another site`,
  /** The app asks before it leaves for a site its button did not name: which one, and that it is outside. */
  leaveTitle: (target: Pick<RemixLinkTarget, 'site'>) => `Remix on ${unbroken(target.site)}?`,
  leaveBody: (target: Pick<RemixLinkTarget, 'host'>) => `This opens ${unbroken(target.host)}, outside Magic Booklet.`,
  leaveConfirm: 'Open link',
  /** The picture in view has no link: it is another picture's, or its creator has since taken it out. */
  noLinkTitle: 'No remix link here',
  noLinkBody: 'The creator has not added one for this picture or video, or has taken it out.',
  /** The button while a page cannot yet say whose the recipe is: drawn, and takes no press. */
  held: 'Remix',
  /** Said while a press is taking the free recipe: a spinner alone tells a screen reader nothing. */
  takingRecipe: 'Getting the recipe…',
  /**
   * The claim never answered, and the recipe could not be read to see whether it landed. Never
   * "failed": the recipe may be theirs. The next press takes nothing twice.
   */
  recipeTakeUnconfirmed: 'Could not confirm the recipe was taken. Try again.',
  /**
   * The recipe has not drawn the link the button leads to: its own filter is on another picture,
   * or the link is in the version the reader took. Said with the one control of the recipe that
   * shows it, which a page names.
   */
  linkNotShown: (control: string) => `The remix link is in the recipe: choose “${control}” to see it.`,
  /** Said once a press has taken the free recipe. That press opens nothing: the site is named first, and the next press goes there. */
  recipeTaken: 'The recipe is yours.',
  /** The recipe was taken and the page could not read it: the next press reads it again, and takes nothing twice. */
  recipeTakenUnread: 'The recipe is yours, but it could not be opened here. Try again.',
} as const;
