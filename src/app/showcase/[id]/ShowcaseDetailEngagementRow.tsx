'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { ArrowDown, ArrowUpRight, Heart, Link2, Loader2, LockKeyhole, MessageCircle, Repeat2 } from 'lucide-react';

import { useAuth } from '@/components/AuthProvider';
import { useNsfwPostRevealed } from '@/components/NsfwPostReveal';
import PostViewCount from '@/components/PostViewCount';
import PublicShareButton from '@/components/PublicShareButton';
import { useOptimisticPostSave } from '@/components/useOptimisticPostSave';
import { claimFreeRecipe, markFreeRecipeClaimed, markFreeRecipeClaimFailed } from '@/lib/free-recipe-claim-client';
import { formatCompactCount } from '@/lib/post-feed-presentation';
import { postRecipeReadPath } from '@/lib/post-recipe-read';
import type { PostResourceBundleDetail } from '@/lib/post-resource-bundles-server';
import { readJsonResponse } from '@/lib/read-json-response';
import { getCurrentInternalPath } from '@/lib/share';
import { requestShowcaseRemix } from '@/lib/showcase-remix-client';

import { PLATFORM_REMIX_WORDS, type PlatformRemix } from '../../../../ugc-mobile/lib/platform-remix/platform-remix';
import type { ViewCountLabels } from '../../../../ugc-mobile/lib/view-count/view-count';

import PostRemixes from './PostRemixes';
import { RECIPE_ALL_ITEMS_LABEL, RECIPE_SECTION_ID, RECIPE_TAKEN_VERSION_LABEL, showRecipeJump } from './recipe-jump';
import { useOpenShowcaseDetailComments, useShowcaseDetailCommentCount } from './ShowcaseDetailCommentCount';

/** How long the claim of a free recipe, and then the read of it, are each waited for before the press says so. */
const RECIPE_TAKE_DEADLINE_MS = 15_000;
/** How long the link a taken recipe brings is owed the focus of the press: the page draws it at once, or not on this picture. */
const TAKE_FOCUS_OWED_MS = 1_000;

/** A request that never answers ends, so the button that waits on it does not spin for good. */
function takeDeadline(): AbortSignal | undefined {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(RECIPE_TAKE_DEADLINE_MS)
    : undefined;
}

/**
 * The verbs under the post — Remix, Save, Comment, Share — plus passive reach
 * (its views, beside saves and comments, and its link visits), framed by
 * hairlines the way the feed card frames its action row. This is the one
 * interactive strip in the document column; the rail keeps only navigation.
 */
/** The recipe's own link at an address, where the recipe has drawn it. */
function recipeLinkDrawn(address: string | undefined): HTMLElement | undefined {
  if (!address) return undefined;
  return Array.from(
    document.getElementById(RECIPE_SECTION_ID)?.querySelectorAll<HTMLElement>('[data-recipe-remix-link]') ?? [],
  ).find((candidate) => candidate.getAttribute('href') === address);
}

export default function ShowcaseDetailEngagementRow({
  postId,
  generationId,
  creatorId = null,
  title,
  shareDescription,
  canRemix,
  saveCount,
  commentCount,
  remixCount,
  viewLabels = null,
  shareVisitCount,
  showComments,
  savesOpen = true,
  recipeRemix = null,
  creatorRemixMark,
  creatorCanRemix = false,
  remixHeld = false,
  remixGenerationId = null,
  remixLabel = 'Remix',
  remixLabelChoices,
  platformRemix = null,
  platformRemixLabels,
  onRecipeTaken,
}: {
  postId: string;
  generationId: string | null;
  /** The post's creator, so a share by them may claim the work. */
  creatorId?: string | null;
  title: string;
  shareDescription: string;
  canRemix: boolean;
  saveCount: number;
  commentCount: number;
  remixCount: number;
  /**
   * The post's views as the shared rule draws them (`postViewCountLabels`):
   * null at 0 and on a post that is not public, which shows no count at all.
   */
  viewLabels?: ViewCountLabels | null;
  shareVisitCount: number;
  /** Comments only mount on public posts; the anchor follows them. */
  showComments: boolean;
  /**
   * Saves are of public posts alone (the server refuses any other), so a post shared by link
   * offers no Save. One made while it was public is the saver's own row and can be taken back.
   */
  savesOpen?: boolean;
  /**
   * The post's Remix comes with its recipe and this viewer has not got it
   * (S1): Remix is drawn with the recipe's price, as the feed's is (B-F3). A
   * paid one is locked and leads to the recipe; a free one takes the recipe
   * and opens the remix in the one click. Null when Remix is open or there
   * is none.
   */
  recipeRemix?: { access: 'paid' | 'free'; priceLabel: string } | null;
  /**
   * The post's creator, in the server's HTML and the render that hydrates it only, where no cookie
   * can be read: wherever their Remix and everyone else's differ, both are drawn and the page's rule
   * (`ownerFirstPaintRules`) shows each their own. Their own creation is theirs to remix, never to
   * claim or to unlock. A post with no creation gives them no Remix of ours; one made elsewhere
   * whose recipe holds a remix link gives them that link (`platformRemix`).
   */
  creatorRemixMark?: string;
  /**
   * The creator's own Remix is the open one (`creatorRemix` in useShowcasePostViewer), or the link
   * out of a post made elsewhere, once their own read of the recipe brings it; else they have none.
   */
  creatorCanRemix?: boolean;
  /**
   * The open Remix waits for the session check: the post's creator while it runs on their cookie
   * (`ownership` 'owner-checking'). Drawn as it will be and inert until the check names them, as
   * their Owner tools are: a press before it would have sent them to sign in.
   */
  remixHeld?: boolean;
  /**
   * On a post of several creations, the one in view: what this row's Remix opens. Sent with the
   * post, which must hold it. Null on every other post, whose Remix is the post's own creation.
   */
  remixGenerationId?: string | null;
  /** What the Remix says: "Remix", or on a post of several creations "Remix with Kling 4.0". */
  remixLabel?: string;
  /**
   * Every label this row's Remix can show as the item in view changes. The button is drawn as
   * wide as the longest, so Save, Comment and Share never move when the name does.
   */
  remixLabelChoices?: readonly string[];
  /**
   * The post was made elsewhere and its recipe holds a remix link (owner, 2026-12-24;
   * `lib/platform-remix`): that link is its Remix, and the app's own is never started from it.
   * Whoever has the recipe gets a link that names the site and opens it in a new tab. For everyone
   * else it is drawn where a creation's Remix that comes with a recipe is (`recipeRemix`), in words
   * of its own, "Remix link · Free": a paid one leads to the recipe, and a free one is taken by the
   * press, which then names the site and opens nothing by itself. While the page cannot yet say
   * whose the recipe is, the open Remix is drawn inert (`canRemix` with `remixHeld`), as for a
   * creation.
   */
  platformRemix?: PlatformRemix | null;
  /**
   * Everything that Remix can say on this post (`getPlatformRemixLabels`): each state of it is
   * drawn as wide as the longest, so Save, Comment and Share stay where they are when the link
   * arrives and when the picture in view changes.
   */
  platformRemixLabels?: readonly string[];
  /** The press took the free recipe that holds the remix link, and read it: the page's to draw now. */
  onRecipeTaken?: (bundle: PostResourceBundleDetail) => void;
}) {
  const router = useRouter();
  const { session, user } = useAuth();
  const [isRemixing, setIsRemixing] = useState(false);
  // What a press could not do. One from taking a post made elsewhere's recipe is that button's
  // alone (`ofRecipeTake`): it goes with the button, where it stood under the working link the
  // recipe's own panel had since made of it (review of #1180).
  const [remixError, setRemixError] = useState<{ message: string; ofRecipeTake?: boolean } | null>(null);
  // The press took the recipe: said until the link the button has become is used.
  const [takenNotice, setTakenNotice] = useState(false);
  const platformLinkRef = useRef<HTMLAnchorElement | null>(null);
  // "Go to remix link" found the recipe without that link drawn (its own filter is on another
  // picture, or the link is in the version the reader took): said under the row, with where it is.
  const [linkNotShown, setLinkNotShown] = useState(false);
  const rowRef = useRef<HTMLDivElement | null>(null);
  // That press's button is gone with the take: the link in its place is owed the focus it had, once,
  // and only for a moment (the time it is owed until; 0 for none). Owed for good, a take that drew
  // no link on the picture in view gave the focus to another picture's link much later.
  const focusOwedUntilRef = useRef(0);
  const liveCommentCount = useShowcaseDetailCommentCount(commentCount);
  const openComments = useOpenShowcaseDetailComments();
  const nsfwRevealed = useNsfwPostRevealed();
  // Under an NSFW gate the thread stays hidden until the post is revealed, and
  // the link to it goes with it.
  const isCommentsShown = showComments && nsfwRevealed !== false;

  const loginHref = () =>
    `/login?returnUrl=${encodeURIComponent(getCurrentInternalPath(`/showcase/${postId}`))}`;

  // Stable identity is load-bearing: the save hook resets its optimistic
  // state whenever `initialItems` changes identity, so an inline array here
  // would reset (and re-render) on every render, forever.
  const initialItems = useMemo(
    () => [{ id: postId, generationId, saveCount }],
    [postId, generationId, saveCount],
  );

  const {
    items,
    savedItemIds,
    toggleSave,
  } = useOptimisticPostSave({
    initialItems,
    accessToken: session?.access_token ?? null,
    isSignedIn: Boolean(user),
    onAuthRequired: () => router.push(loginHref()),
    onError: (error) => console.error('Failed to toggle save from the post page:', error),
    sourceSurface: 'detail-page',
  });

  const isSaved = savedItemIds.has(postId);
  const liveSaveCount = items[0]?.saveCount ?? saveCount;

  // `takeFreeRecipe`: the Remix comes with a recipe that costs nothing and the
  // viewer has not got it, so the click takes it on its way, as the feed
  // card's and the app's Remix do (owner, 2026-11-12). A paid recipe is never
  // taken by this click: its Remix is the link to the recipe.
  const handleRemix = async ({ takeFreeRecipe = false }: { takeFreeRecipe?: boolean } = {}) => {
    // A post made elsewhere has no creation for a remix of ours to start from.
    if (platformRemix) return;
    if (!user || !session?.access_token) {
      router.push(loginHref());
      return;
    }

    setRemixError(null);
    setIsRemixing(true);

    let recipeTaken = false;
    try {
      if (takeFreeRecipe) {
        await claimFreeRecipe(postId, session.access_token);
        recipeTaken = true;
      }
      const { redirectTo } = await requestShowcaseRemix({
        accessToken: session.access_token,
        postId,
        ...(remixGenerationId ? { generationId: remixGenerationId } : {}),
      });
      router.push(redirectTo);
    } catch (error) {
      console.error('Failed to remix shared creation:', error);
      setRemixError({
        message: error instanceof Error && error.message
          ? error.message
          : 'Could not start the remix. Please try again.',
      });
      // The recipe is the viewer's now though the remix did not start: the
      // page is read again, so its Remix is the open one and its panel shows
      // the recipe, as after the panel's own unlock.
      if (recipeTaken) router.refresh();
    } finally {
      setIsRemixing(false);
    }
  };

  // The free recipe that holds the remix link, taken and read: the page then draws the link, named.
  // Nothing is opened here. The reader has not been shown where the link leads until it is drawn,
  // and a tab opened after two requests is one browsers block.
  const takePlatformRecipe = async () => {
    // The button stays a button while it works (`aria-disabled`, never `disabled`: a browser that
    // takes the focus off a disabled control left a keyboard reader on nothing when the take
    // failed), so a second press while one is out is refused here.
    if (isRemixing) return;
    if (!user || !session?.access_token) {
      router.push(loginHref());
      return;
    }

    setRemixError(null);
    setIsRemixing(true);
    // The recipe as the reader now has it, or null where the read does not bring it as theirs. The
    // server answers 200 with the recipe still locked when it could not look the claim up: that is
    // not the recipe, and "The recipe is yours." stood beside "Free" (review of #1180).
    const readTaken = async (accessToken: string): Promise<PostResourceBundleDetail | null> => {
      try {
        const response = await fetch(postRecipeReadPath(postId), {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: takeDeadline(),
        });
        const read = await readJsonResponse(response) as { bundle?: PostResourceBundleDetail | null };
        return response.ok && read.bundle && (read.bundle.viewerCanAccess || read.bundle.viewerIsOwner)
          ? read.bundle
          : null;
      } catch (error) {
        console.error('Failed to read the recipe of a post made elsewhere after taking it:', error);
        return null;
      }
    };

    // Whatever happens from here, the button stops working at the end: an error thrown by anything
    // below (a listener, an analytics tag) left it spinning and refusing every press until a reload
    // (fifth review of #1180).
    try {
      // Whether the server answered the claim itself. An answer that never came (a dropped
      // connection, the 15 s deadline) and the platform's own 502 or 504 after the function may
      // have run both leave a claim that may have landed: the read says, and the row never calls a
      // recipe "failed" that may be theirs (fourth and fifth reviews of #1180). Only a 4xx is the
      // server's refusal, as `isUnconfirmedOutcome` reads an answer.
      let claimAnswered = true;
      try {
        await claimFreeRecipe(postId, session.access_token, { signal: takeDeadline(), callerSettlesUnconfirmed: true });
      } catch (error) {
        console.error('Failed to take the recipe of a post made elsewhere:', error);
        const { status } = error as { status?: number };
        if (status !== undefined && status < 500) {
          // The server refused, and said why.
          setRemixError({
            message: error instanceof Error && error.message ? error.message : 'Failed to get the free recipe.',
            ofRecipeTake: true,
          });
          return;
        }
        claimAnswered = false;
      }

      // The recipe is theirs from here on where the claim answered, whatever becomes of the read: a
      // read that fails says so in its own words, never the browser's "Failed to fetch", and the
      // next press takes nothing twice (the claim answers a recipe already had) and reads again.
      const taken = await readTaken(session.access_token);
      if (taken) {
        if (!claimAnswered) markFreeRecipeClaimed(postId);
        focusOwedUntilRef.current = Date.now() + TAKE_FOCUS_OWED_MS;
        onRecipeTaken?.(taken);
        setTakenNotice(true);
      } else {
        if (!claimAnswered) markFreeRecipeClaimFailed(postId);
        setRemixError({
          message: claimAnswered ? PLATFORM_REMIX_WORDS.recipeTakenUnread : PLATFORM_REMIX_WORDS.recipeTakeUnconfirmed,
          ofRecipeTake: true,
        });
      }
    } catch (error) {
      // Something past the requests threw. Whether the recipe is theirs is then not known here.
      console.error('Failed while taking the recipe of a post made elsewhere:', error);
      setRemixError({ message: PLATFORM_REMIX_WORDS.recipeTakeUnconfirmed, ofRecipeTake: true });
    } finally {
      setIsRemixing(false);
    }
  };

  // The link the post's Remix opens, for a viewer who has its recipe. (No mature post has one: the
  // server reads a mature post with no creation as having no Remix, so nothing here waits for a reveal.)
  const platformLink = platformRemix?.kind === 'open' ? platformRemix : null;
  // The recipe is theirs and its remix link is at an address this button will not name: the Remix
  // leads to that link in the recipe. Offered with the recipe and then drawn only for a link it
  // names, the Remix went once a viewer had paid for it (review of #1180).
  const platformLinkInRecipe = platformRemix?.kind === 'in-recipe' ? platformRemix : null;
  const platformLinkAddress = platformLink?.url ?? (platformLinkInRecipe ? `#recipe:${platformLinkInRecipe.url}` : null);
  // The button the press was on is gone: the link in its place takes the focus it had. Once, for
  // that press alone, and only while nothing else has the focus: run on every change of the
  // address, it pulled the focus off the carousel's Next each time the picture changed, and out of
  // a comment being typed while the two requests were out (review of #1180).
  useEffect(() => {
    const link = platformLinkRef.current;
    // Owed until the page has drawn the link the taken recipe brings, which it does at once.
    if (!link || Date.now() > focusOwedUntilRef.current) return;
    focusOwedUntilRef.current = 0;
    const focused = document.activeElement;
    if (!focused || focused === document.body) link.focus({ preventScroll: true });
  }, [platformLinkAddress]);

  // What the press that took the recipe was told goes with its Remix: on a picture no link is for
  // the line has nothing to speak of, and it does not come back with the next picture.
  const hasPlatformRemix = platformRemix !== null;
  useEffect(() => {
    if (!hasPlatformRemix) setTakenNotice(false);
  }, [hasPlatformRemix]);
  // Where the link is was said of one picture's link: it goes when the Remix is another.
  useEffect(() => {
    setLinkNotShown(false);
  }, [platformLinkAddress]);

  // To the remix link itself, in the recipe: the press lands on it, ready to open. That link and
  // no other: found by its address among the recipe's remix links, where the first of them was
  // taken, which on a post with a link per picture could be another picture's (third review of
  // #1180). Where the recipe has not drawn it (its own filter is on another picture, or the link
  // is in the version the reader bought, which the recipe shows on request), a line under the row
  // says which of the recipe's controls shows it, and the row is brought to the middle of the
  // window with the recipe under it. The browser's own jump to the recipe put that line behind
  // the page's top bar, where only a screen reader had it (fifth review of #1180).
  // The line goes the moment the recipe draws the link, which is when it stops being true. Not
  // when the button loses the focus: emptied then, it gave up its height under the reader's press
  // on the recipe's control, the control moved between the press and its release, and the press
  // was lost (seen in a browser, fifth review of #1180).
  const inRecipeAddress = platformLinkInRecipe?.url;
  useEffect(() => {
    if (!linkNotShown || typeof MutationObserver === 'undefined') return;
    const recipe = document.getElementById(RECIPE_SECTION_ID);
    if (!recipe) return;
    const watcher = new MutationObserver(() => {
      if (recipeLinkDrawn(inRecipeAddress)) setLinkNotShown(false);
    });
    watcher.observe(recipe, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
    return () => watcher.disconnect();
  }, [linkNotShown, inRecipeAddress]);

  const goToRecipeLink = (event: MouseEvent<HTMLAnchorElement>) => {
    setTakenNotice(false);
    showRecipeJump();
    const link = recipeLinkDrawn(platformLinkInRecipe?.url);
    setLinkNotShown(!link);
    event.preventDefault();
    if (!link) {
      rowRef.current?.scrollIntoView?.({ block: 'center' });
      return;
    }
    link.scrollIntoView({ block: 'center' });
    link.focus({ preventScroll: true });
  };

  // The label, in a box as wide as the longest it can become: that one is drawn unseen to hold
  // the width, and the label over it, so the button holds one width while the name changes.
  const remixWords = (suffix = '') => {
    const widest = [remixLabel, ...(remixLabelChoices ?? [])]
      .reduce((longest, choice) => (choice.length > longest.length ? choice : longest), remixLabel);
    if (widest === remixLabel) return `${remixLabel}${suffix}`;
    return (
      <span className="relative inline-block text-left">
        <span aria-hidden="true" className="invisible block">{`${widest}${suffix}`}</span>
        <span className="absolute inset-0 flex items-center justify-center">{`${remixLabel}${suffix}`}</span>
      </span>
    );
  };

  // A post made elsewhere's Remix, in a box as wide as the widest thing it can say there: "Remix
  // link · Free", the held "Remix" and "Remix on Higgsfield" are one width, with room for the
  // arrow, so nothing beside it moves when one becomes the other. Everything it can say is drawn
  // in the one cell, unseen but for what it says now, so the browser finds the widest as drawn
  // (the longest by letters is not always it).
  //
  // A site's name is drawn as one piece that never breaks, and is never cut. Cut from the right it
  // loses the end that says whose site it is (third review of #1180); broken over two lines, the
  // first can read as another site's ("Remix on kling.ai-", fourth review). So in a row too narrow
  // for one line the break falls before the name, the two lines inside the pill's own height, and
  // the rule says only names that fit one line of a 320 px phone (`SAID_HOST_ROOM`).
  const holdsPlatformWidth = (platformRemixLabels?.length ?? 0) > 0;
  const siteAsOnePiece = (label: string) => (label.startsWith(PLATFORM_REMIX_WORDS.onPrefix)
    ? (
        <>
          {PLATFORM_REMIX_WORDS.onPrefix}
          <span className="inline-block whitespace-nowrap" data-platform-remix-site>
            {label.slice(PLATFORM_REMIX_WORDS.onPrefix.length)}
          </span>
        </>
      )
    : label);
  const platformWords = (label: string) => {
    const words = 'min-w-0 text-center';
    // One cell for them all, set here and not by a utility of its own: both stylesheets would carry it.
    const oneCell = { gridArea: '1 / 1' };
    return (
      <span className="grid min-w-0 items-center" data-platform-remix-words>
        {(platformRemixLabels ?? []).filter((choice) => choice !== label).map((choice) => (
          <span key={choice} aria-hidden="true" className={`invisible ${words}`} style={oneCell}>{siteAsOnePiece(choice)}</span>
        ))}
        <span className={words} style={oneCell}>{siteAsOnePiece(label)}</span>
      </span>
    );
  };
  const platformArrowRoom = holdsPlatformWidth ? <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /> : null;

  const lockedRemix = !canRemix && recipeRemix && nsfwRevealed !== false ? recipeRemix : null;
  // In the server's HTML, what everyone else gets (a Remix locked behind the recipe, the open one, or
  // none) and the creator's own (the open Remix of their creation or of a post made elsewhere's
  // link, or none) are both drawn wherever they differ, each marked for the page's rule, so that neither
  // appears nor goes after the page's script, moving Save, Comment and Share along the row (review of
  // #847).
  const othersRemix = lockedRemix ? 'locked' : canRemix ? 'open' : 'none';
  const creatorsRemix = creatorRemixMark ? (creatorCanRemix ? 'open' : 'none') : othersRemix;
  const pitchMark = creatorsRemix !== othersRemix ? creatorRemixMark : undefined;
  // The creator's open Remix where everyone else's is not open: inert until the page names them.
  const creatorsOpenRemixMark = pitchMark && creatorsRemix === 'open' ? pitchMark : undefined;
  // Where everyone else's is locked behind the recipe, a signed-in reader's too before the first
  // paint: their own read of the recipe says which, and until then the page holds it, open and inert
  // (`ownerFirstPaintRules`, owner 2026-11-18).
  const readersHeldRemixMark = creatorsOpenRemixMark && othersRemix === 'locked' ? creatorsOpenRemixMark : undefined;

  // A failed take's words stand only while the button that failed is still drawn.
  const shownError = remixError && (!remixError.ofRecipeTake || platformRemix?.kind === 'free-recipe')
    ? remixError.message
    : null;
  const statusWords = isRemixing && platformRemix?.kind === 'free-recipe'
    ? PLATFORM_REMIX_WORDS.takingRecipe
    : shownError
      ? ''
      : linkNotShown && platformLinkInRecipe
        // The one control that shows it: the version the reader took, or every picture's items.
        ? PLATFORM_REMIX_WORDS.linkNotShown(platformLinkInRecipe.version === 'taken' ? RECIPE_TAKEN_VERSION_LABEL : RECIPE_ALL_ITEMS_LABEL)
        : takenNotice
          ? PLATFORM_REMIX_WORDS.recipeTaken
          : '';

  return (
    <div ref={rowRef} className="mt-6 border-y border-white/8 py-1 text-xs font-semibold text-zinc-400">
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
        {/* A paid recipe's pill leads to the recipe (and rings it, so the click shows), which under an NSFW gate is on the page only after the reveal. */}
        {lockedRemix?.access === 'paid' ? (
          <a
            href="#recipe"
            onClick={() => showRecipeJump()}
            data-post-recipe-pitch={pitchMark}
            aria-label={platformRemix
              ? PLATFORM_REMIX_WORDS.withPaidRecipeSpoken(title, lockedRemix.priceLabel)
              : `Unlock the recipe to remix ${title}, ${lockedRemix.priceLabel}`}
            title={platformRemix ? PLATFORM_REMIX_WORDS.withRecipeHint : undefined}
            className="ui-focus-ring mr-1 inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-full border border-amber-300/20 bg-amber-400/[0.08] px-4 text-xs font-extrabold text-amber-100 transition hover:border-amber-300/35"
          >
            <LockKeyhole className="h-4 w-4 shrink-0" aria-hidden="true" data-remix-lock />
            {platformRemix
              ? <>{platformWords(PLATFORM_REMIX_WORDS.withRecipe(lockedRemix.priceLabel))}{platformArrowRoom}</>
              : `Remix · ${lockedRemix.priceLabel}`}
          </a>
        ) : null}
        {/* A free recipe's pill takes the recipe and opens the remix: one click, nothing to pay for.
            On a post made elsewhere it says what it brings, a link, takes the recipe, and then names
            the site that link opens. */}
        {lockedRemix?.access === 'free' ? (
          <button
            type="button"
            onClick={() => void (platformRemix ? takePlatformRecipe() : handleRemix({ takeFreeRecipe: true }))}
            // Taking a post made elsewhere's recipe keeps the button a button (`takePlatformRecipe`).
            disabled={platformRemix ? undefined : isRemixing}
            aria-disabled={platformRemix && isRemixing ? true : undefined}
            data-post-recipe-pitch={pitchMark}
            aria-label={platformRemix
              ? PLATFORM_REMIX_WORDS.withFreeRecipeSpoken(title)
              : `Get the free recipe and remix ${title}`}
            title={platformRemix ? PLATFORM_REMIX_WORDS.withRecipeHint : undefined}
            // Told while the recipe is being taken: a spinner alone says nothing to a screen reader.
            aria-busy={isRemixing || undefined}
            className="ui-focus-ring mr-1 inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-full border border-[var(--ui-primary-strong)]/40 bg-[var(--ui-primary)]/10 px-4 text-xs font-extrabold text-[var(--ui-primary)] transition hover:bg-[var(--ui-primary)]/20 disabled:opacity-60 aria-disabled:cursor-wait aria-disabled:opacity-60"
          >
            {isRemixing ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" /> : <Repeat2 className="h-4 w-4 shrink-0" aria-hidden="true" />}
            {platformRemix
              ? <>{platformWords(PLATFORM_REMIX_WORDS.withRecipe(lockedRemix.priceLabel))}{platformArrowRoom}</>
              : remixWords(` · ${lockedRemix.priceLabel}`)}
          </button>
        ) : null}
        {platformLink && !remixHeld && !creatorsOpenRemixMark ? (
          // A post made elsewhere, for a viewer who has its recipe: Remix is the recipe's link to the
          // platform that made it. A real link, so it opens, copies and shows its address as one, in
          // a tab that is handed neither this window nor the address it came from.
          <a
            ref={platformLinkRef}
            href={platformLink.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={PLATFORM_REMIX_WORDS.spoken(platformLink)}
            // The button says the platform's name; a mouse resting on it is shown the address.
            title={PLATFORM_REMIX_WORDS.opens(platformLink)}
            // Used, by a press or a middle press: what the take was told has been heard. (Not a
            // right press, which opens the menu to copy the link and is `auxclick` too.)
            onClick={() => setTakenNotice(false)}
            onAuxClick={(event) => {
              if (event.button === 1) setTakenNotice(false);
            }}
            data-platform-remix={platformLink.host}
            className="ui-focus-ring mr-1 inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-full border border-[var(--ui-primary-strong)]/40 bg-[var(--ui-primary)]/10 px-4 text-xs font-extrabold text-[var(--ui-primary)] transition hover:bg-[var(--ui-primary)]/20"
          >
            <Repeat2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            {platformWords(PLATFORM_REMIX_WORDS.on(platformLink))}
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </a>
        ) : platformLinkInRecipe && !remixHeld && !creatorsOpenRemixMark ? (
          // The same Remix, where its link is at an address this button will not name: it goes to
          // that link in the recipe, and rings the recipe so the press shows, as a paid recipe's
          // locked Remix does.
          <a
            ref={platformLinkRef}
            href="#recipe"
            onClick={goToRecipeLink}
            data-platform-remix="in-recipe"
            className="ui-focus-ring mr-1 inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-full border border-[var(--ui-primary-strong)]/40 bg-[var(--ui-primary)]/10 px-4 text-xs font-extrabold text-[var(--ui-primary)] transition hover:bg-[var(--ui-primary)]/20"
          >
            <Repeat2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            {platformWords(PLATFORM_REMIX_WORDS.inRecipe)}
            <ArrowDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </a>
        ) : canRemix || creatorsOpenRemixMark ? (
          // Everyone's open Remix, or in the server's HTML the creator's alone. Dimmed only while a
          // remix is on its way: one waiting for the session looks as it will.
          <button
            type="button"
            onClick={() => void handleRemix()}
            disabled={isRemixing || remixHeld || Boolean(creatorsOpenRemixMark)}
            data-post-recipe-pitch={canRemix ? pitchMark : undefined}
            data-post-remix-owner={creatorsOpenRemixMark}
            data-post-remix-checking={readersHeldRemixMark}
            className={`ui-focus-ring mr-1 inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-full border border-[var(--ui-primary-strong)]/40 bg-[var(--ui-primary)]/10 px-4 text-xs font-extrabold text-[var(--ui-primary)] transition hover:bg-[var(--ui-primary)]/20${
              isRemixing ? ' opacity-60' : ''
            }`}
          >
            {isRemixing ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" /> : <Repeat2 className="h-4 w-4 shrink-0" aria-hidden="true" />}
            {/* A post made elsewhere's Remix while it waits for the recipe's read: as wide as the link it becomes. */}
            {holdsPlatformWidth ? <>{platformWords(PLATFORM_REMIX_WORDS.held)}{platformArrowRoom}</> : remixWords()}
          </button>
        ) : null}
        {/* The count opens the remixes posted from this post (owner, 2026-11-05). */}
        {remixCount > 0 ? <PostRemixes postId={postId} remixCount={remixCount} /> : null}
        {savesOpen || isSaved ? <button
          type="button"
          onClick={() => void toggleSave(postId)}
          aria-pressed={isSaved}
          aria-label={`${isSaved ? 'Remove save from' : 'Save'} ${title}`}
          className={`ui-focus-ring inline-flex min-h-11 items-center gap-2 rounded-full px-2 transition ${
            isSaved ? 'text-[var(--ui-primary)]' : 'hover:text-white'
          }`}
        >
          <Heart className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`} aria-hidden="true" />
          {liveSaveCount > 0 ? formatCompactCount(liveSaveCount) : 'Save'}
        </button> : null}
        {isCommentsShown ? (
          <a
            href="#comments"
            onClick={openComments}
            className="ui-focus-ring inline-flex min-h-11 items-center gap-2 rounded-full px-2 transition hover:text-white"
          >
            <MessageCircle className="h-4 w-4" aria-hidden="true" />
            {liveCommentCount > 0 ? formatCompactCount(liveCommentCount) : 'Comment'}
          </a>
        ) : null}
        {/* A count, not a control: no press, no hover, no tab stop. */}
        <PostViewCount labels={viewLabels} className="inline-flex min-h-11 items-center px-2" />
        <PublicShareButton
          generationId={postId}
          title={title}
          description={shareDescription}
          sourceSurface="detail-page"
          accessToken={session?.access_token ?? null}
          viewerIsOwner={Boolean(creatorId && user?.id === creatorId)}
          className="ui-focus-ring inline-flex min-h-11 items-center gap-2 rounded-full px-2 text-xs font-semibold text-zinc-400 transition hover:text-white"
        />
        {/* Visits through anyone's shared link (`?s=`), as Recipe sales names them: a chain, so the
            eye stays the views' alone. */}
        {shareVisitCount > 0 ? (
          <span
            className="inline-flex min-h-11 items-center gap-2 px-2"
            title={shareVisitCount === 1 ? '1 link visit' : `${shareVisitCount} link visits`}
          >
            <Link2 className="h-4 w-4" aria-hidden="true" />
            {formatCompactCount(shareVisitCount)}
          </span>
        ) : null}
      </div>
      {shownError ? (
        <p role="alert" className="mt-1 pb-2 text-xs font-medium text-rose-300">
          {shownError}
        </p>
      ) : null}
      {/* What a press on this Remix is doing or did: taking the recipe (a spinner alone tells a
          screen reader nothing), the recipe taken, or where the link is. The line is on the page
          before it has anything to say, so a screen reader hears the words arrive, and what it
          says of a taken recipe is the same on every picture. */}
      {platformRemix ? (
        <p role="status" className={statusWords ? 'mt-1 pb-2 text-xs font-medium text-zinc-300' : 'sr-only'}>
          {statusWords}
        </p>
      ) : null}
    </div>
  );
}
