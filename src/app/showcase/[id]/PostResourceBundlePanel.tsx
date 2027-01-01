'use client';

import { isUnconfirmedOutcome, readJsonResponse } from '@/lib/read-json-response';
import { createBatchedUrlResolver } from '@/components/ResourceMediaPreview';
import { requestConfirmation } from '@/components/feedback-state';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ChevronDown,
  CircleCheck,
  Copy,
  Download,
  ExternalLink,
  EyeOff,
  Images,
  Link2,
  Loader2,
  NotebookText,
  Paperclip,
  Play,
  RefreshCw,
  Repeat2,
  ShoppingCart,
  SlidersHorizontal,
  Sparkles,
  TextQuote,
  Workflow,
  type LucideIcon,
} from 'lucide-react';

import { useAuth } from '@/components/AuthProvider';
import {
  POST_RESOURCE_FILE_URL_BATCH_LIMIT,
  buildPostResourceBundleLockedPreview,
  describePostResourceKinds,
  formatPostResourceBundleCountSummary,
  formatPostResourceDownloadName,
  formatPostResourcePriceLabel,
  formatUnlockCountLabel,
  formatUsdCents,
  getPostResourceKinds,
  getPostResourceKindLabel,
  normalizePostResourceItems,
  type PostResourceAttachment,
  type PostResourceBundleLockedPreview,
  type PostResourceFileDisposition,
  type PostResourceItem,
  type PostResourceItemScope,
  type PostResourceKind,
  type PostResourceSection,
  type PostResourceSignedFileUrl,
} from '@/lib/post-resource-bundles';
import { isPostResourceWebCashEligible } from '@/lib/post-resource-commerce';
import type { ShowcaseMediaItem } from '@/lib/showcase';
import { FREE_RECIPE_LABEL, OWN_RECIPE_LABEL, RECIPE_CHECKING_LABEL, RECIPE_UNLOCKED_LABEL } from '@/lib/showcase-asset-labels';
import { getCurrentInternalPath } from '@/lib/share';
import { RECIPE_RETURN_ANCHOR } from '@/lib/pricing-return';
import { trackProductEvent } from '@/lib/product-analytics';
import { RECIPE_UNSPENDABLE_CREDITS_NOTE, formatRecipeCreditShortfall } from '@/lib/recipe-credit-shortfall';
import {
  UNLOCKED_RECIPES_PATH,
  buildRecipeTopUpHref,
  describeRecipeCardPreview,
  describeRecipeFile,
  describeRecipeGroup,
  groupRecipeForReading,
  parseGenerationSetupNotes,
  recipeItemKind,
  recipeLinkLabel,
  shouldShowRecipeItemTitle,
  type RecipeGroupKind,
  type RecipeReadingGroup,
} from '@/app/showcase/recipe-reading';
import { forgetKeptSearchPages } from '@/lib/search-kept-pages';
import { forgetViewerUnlockedRecipes } from '@/lib/viewer-unlocked-recipes';
import { RECIPE_ALL_ITEMS_LABEL, RECIPE_TAKEN_VERSION_LABEL } from './recipe-jump';
import RecipeMediaGallery from './RecipeMediaGallery';
import {
  clearRazorpayCheckoutIntentKey,
  getOrCreateRazorpayCheckoutIntentKey,
  loadRazorpayCheckout,
  pollBundleUntilUnlocked,
  type RazorpayCheckoutVerificationResult,
  readCheckoutAccessToken,
  RECIPE_PAYMENT_RECEIVED_MESSAGE,
  verifyRazorpayCheckoutUntilSettled,
} from '@/lib/razorpay-checkout-client';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, handler: (payload: unknown) => void) => void;
    };
  }
}

const RAZORPAY_CHECKOUT_SCRIPT_ID = 'post-resource-bundle-razorpay-checkout';

/** The rows a project's recipe draws before "Show all", each a shot's prompt. */
const ROWS_SHOWN_FIRST = 6;

/** One icon per kind of group, the app's set: a prompt, its references and a file no longer look alike. */
const RECIPE_GROUP_ICONS: Record<RecipeGroupKind, LucideIcon> = {
  prompt: TextQuote,
  references: Images,
  settings: SlidersHorizontal,
  notes: NotebookText,
  workflow: Workflow,
  files: Paperclip,
  links: Link2,
};

type RecipeGroup = RecipeReadingGroup<PostResourceItem, PostResourceSection>;

export interface PostResourceBundlePanelProps {
  postId: string;
  /**
   * The post's proof media, used to let a buyer filter a package down to one
   * output. Scoped resources otherwise read as a bare count.
   */
  mediaItems?: ShowcaseMediaItem[];
  /**
   * A project's recipe: a prompt for every shot, whose title says which ("Shot 3 · The arrival ·
   * Kling 4.0"). "Applies to 1 selected output" is not said again under each, and each is a row
   * that opens: thirty of them in full ran to eighty screens, with the comments below.
   */
  itemsNameOutputs?: boolean;
  /** Buyer-library screens resolve files by purchase UUID, including after detachment. */
  fileUrlEndpoint?: string;
  /**
   * The post is marked mature: the outputs' stills and every resource preview
   * stay covered until the viewer presses Show, once for the whole panel. The
   * press is the consent, so it asks the server nothing.
   */
  coverMedia?: boolean;
  title: string;
  /** The post page passes true when the bundle title just repeats the post title. */
  suppressTitle?: boolean;
  summary: string;
  previewText: string;
  priceLabel: string;
  priceUsdCents: number;
  priceNote: string | null;
  isFree: boolean;
  viewerCanAccess: boolean;
  viewerIsOwner: boolean;
  resourceKinds: PostResourceKind[];
  lockedPreview: PostResourceBundleLockedPreview | null;
  /** Paid unlocks: a paid recipe's "N sold". */
  salesCount: number | null;
  /** Free unlocks, which stopped counting as sales on 2026-10-17: a free recipe's "N opened". */
  freeUnlockCount: number | null;
  initialResources: {
    promptText: string | null;
    notesMarkdown: string | null;
    workflowShareUrl: string | null;
    attachments: PostResourceAttachment[];
    allowRemix: boolean;
    sections?: PostResourceSection[];
    items?: PostResourceItem[];
  } | null;
  /**
   * Set only when the creator edited the bundle after this viewer bought it.
   * Snapshotting the purchase is pointless unless the buyer can actually reach
   * it, so the panel offers an explicit switch between the current version and
   * the one they paid for.
   */
  purchasedRevision?: {
    revisionNumber: number;
    purchasedAt: string;
    title: string;
    summary: string;
    previewText: string;
    accessMode: 'free' | 'paid';
    priceUsdCents: number;
    /** Purchase-time proof outputs preserve scoped navigation after edits/deletion. */
    mediaItems?: ShowcaseMediaItem[];
    resources: {
      promptText: string | null;
      notesMarkdown: string | null;
      workflowShareUrl: string | null;
      attachments: PostResourceAttachment[];
      allowRemix: boolean;
      sections?: PostResourceSection[];
      items?: PostResourceItem[];
    };
  } | null;
  /**
   * The recipe comes with the post's Remix (recipe rule S1, 2026-10-27): named
   * before buying and pointed at after. The host decides, since only it knows
   * whether the post can be remixed at all.
   */
  remixIncluded?: boolean;
  /**
   * The post page's path, for the way back from buying credits ("Back to the
   * recipe" on Pricing). The reel passes the post page it opens.
   */
  returnPath?: string;
  /** The host has just unlocked it (the reel): the panel says so, as it does after its own unlock. */
  announceUnlock?: boolean;
  /**
   * The post page only: the recipe's creator, whom the page knows before their own read of the
   * recipe has brought it (`ownership` in useShowcasePostViewer), while the recipe it holds is the
   * one everyone else reads, locked. Their recipe reads "Your recipe" and offers nothing, and its
   * body is held: 'opening' while that read is out or still to be asked, 'failed' once it failed
   * or the session check it waits for outlasted its deadline, with Try again
   * (`onRetryCreatorRead`). The read that lands starts the panel again from it.
   */
  creatorHold?: 'opening' | 'failed' | null;
  /** Try again on `creatorHold` 'failed': the page asks again what held it, the read or the check. */
  onRetryCreatorRead?: () => void;
  /**
   * The post page only: a signed-in reader whose own read of the recipe is still out
   * (`recipeChecking` in useShowcasePostViewer). Whether they have it is not known yet, so the recipe
   * is held, offered to them nowhere and called theirs nowhere ("Checking…"), until that read starts
   * the panel again from what it says (owner, 2026-11-18: "Yes, hold it").
   */
  readerChecking?: boolean;
  /**
   * The post page's server HTML and the render that hydrates it only, where no cookie can be read:
   * the recipe's creator. Everyone else's offer and the creator's held recipe are both drawn, each
   * marked for the page's rule, which shows each their own before the first paint
   * (`ownerFirstPaintRules`).
   */
  creatorMark?: string;
  /**
   * The panel unlocked or re-read the recipe for this viewer. The post page
   * passes it: its other parts (Remix, the rail, the bottom bar) follow the
   * viewer's recipe from the browser, because the page the server sends is the
   * same cached one for everyone and drawing it again would not move them.
   * Without it the panel asks the host's page to draw again from the server.
   */
  onAccessChange?: (bundle: BundleRefreshPayload) => void;
}

export interface BundleRefreshPayload {
  viewerCanAccess: boolean;
  viewerIsOwner: boolean;
  resources: {
    promptText: string | null;
    notesMarkdown: string | null;
    workflowShareUrl: string | null;
    attachments: PostResourceAttachment[];
    allowRemix: boolean;
    sections?: PostResourceSection[];
    items?: PostResourceItem[];
  } | null;
}

/**
 * The default scope — everything applies to every output — is the norm, so
 * labeling it is noise. Only a deliberate narrowing is worth a line.
 */
function formatResourceScopeLabel(scope: PostResourceItemScope | null | undefined): string | null {
  if (!scope || scope.kind === 'all') {
    return null;
  }

  const selectedOutputCount = new Set(scope.mediaKeys).size;
  if (selectedOutputCount === 0) {
    return null;
  }

  return `Applies to ${selectedOutputCount} selected ${selectedOutputCount === 1 ? 'output' : 'outputs'}`;
}

function scopeMatchesMediaKey(
  scope: PostResourceItemScope | null | undefined,
  selectedMediaKey: string | null
): boolean {
  if (!selectedMediaKey || !scope || scope.kind === 'all') {
    return true;
  }
  // A media scope naming no output narrows nothing, the same way the mobile
  // panel normalizes it -- otherwise it would hide itself under every filter.
  if (scope.mediaKeys.length === 0) {
    return true;
  }
  return scope.mediaKeys.includes(selectedMediaKey);
}

function isMediaScope(scope: PostResourceItemScope | null | undefined): boolean {
  return scope?.kind === 'media' && scope.mediaKeys.length > 0;
}

function MatureMediaPlate({ onShow }: { onShow: () => void }) {
  return (
    <div className="mb-3 flex min-h-32 max-w-sm flex-col items-center justify-center gap-2 rounded-xl border border-white/10 bg-zinc-950 px-4 py-5 text-center">
      <EyeOff aria-hidden="true" className="h-5 w-5 text-zinc-500" />
      <p className="text-sm font-semibold text-zinc-200">Mature content</p>
      <button
        type="button"
        aria-label="Show mature content"
        onClick={onShow}
        className="ui-focus-ring inline-flex min-h-10 items-center rounded-full border border-white/15 bg-white/[0.06] px-4 text-xs font-semibold text-zinc-100 transition hover:bg-white/[0.12]"
      >
        Show
      </button>
    </div>
  );
}

export default function PostResourceBundlePanel({
  postId,
  mediaItems = [],
  itemsNameOutputs = false,
  fileUrlEndpoint,
  coverMedia = false,
  title,
  suppressTitle = false,
  summary,
  previewText,
  priceLabel,
  priceUsdCents,
  priceNote,
  isFree,
  viewerCanAccess,
  viewerIsOwner,
  resourceKinds,
  lockedPreview,
  salesCount,
  freeUnlockCount,
  initialResources,
  purchasedRevision = null,
  remixIncluded = false,
  returnPath,
  announceUnlock = false,
  creatorHold = null,
  onRetryCreatorRead,
  readerChecking = false,
  creatorMark,
  onAccessChange,
}: PostResourceBundlePanelProps) {
  const router = useRouter();
  const { session, credits, marketplaceSpendableCredits, updateCredits } = useAuth();
  const [hasAccess, setHasAccess] = useState(viewerCanAccess || viewerIsOwner);
  const [resources, setResources] = useState(initialResources);
  const [showPurchasedRevision, setShowPurchasedRevision] = useState(false);
  const [selectedScopeMediaKey, setSelectedScopeMediaKey] = useState<string | null>(null);
  const [matureMediaShown, setMatureMediaShown] = useState(false);
  const mediaCovered = coverMedia && !matureMediaShown;
  // The buyer sees the creator's latest by default -- honest improvements reach
  // them for free -- but never loses the version they paid for.
  const showingPurchasedRevision = Boolean(showPurchasedRevision && purchasedRevision);
  const activeResources = showingPurchasedRevision && purchasedRevision
    ? purchasedRevision.resources
    : resources;
  const activeTitle = showingPurchasedRevision && purchasedRevision ? purchasedRevision.title : title;
  const activeSummary = showingPurchasedRevision && purchasedRevision ? purchasedRevision.summary : summary;
  const activePreviewText = showingPurchasedRevision && purchasedRevision ? purchasedRevision.previewText : previewText;
  const activeIsFree = showingPurchasedRevision && purchasedRevision
    ? purchasedRevision.accessMode === 'free'
    : isFree;
  // The count its label names: "N opened" is free unlocks, "N sold" paid ones.
  const activeUnlockCount = activeIsFree ? freeUnlockCount : salesCount;
  const activePriceUsdCents = showingPurchasedRevision && purchasedRevision
    ? purchasedRevision.priceUsdCents
    : priceUsdCents;
  // The purchased version has no quote in the viewer's currency, so both
  // versions are priced in dollars: a rupee latest beside a dollar purchase
  // read as two different prices.
  const activePriceLabel = formatPostResourcePriceLabel(activePriceUsdCents);
  const activeResourceKinds = useMemo(
    () => showingPurchasedRevision && activeResources
      ? getPostResourceKinds(activeResources)
      : resourceKinds,
    [activeResources, resourceKinds, showingPurchasedRevision]
  );
  const activeMediaItems = showingPurchasedRevision && purchasedRevision?.mediaItems
    ? purchasedRevision.mediaItems
    : mediaItems;
  const scopeLabelOf = (scope: PostResourceItemScope | null | undefined) => (
    itemsNameOutputs ? null : formatResourceScopeLabel(scope)
  );
  const [allRowsShown, setAllRowsShown] = useState(false);
  const [workingAction, setWorkingAction] = useState<'free' | 'razorpay' | 'credits' | 'file' | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // An unlock this viewer just made: "Recipe unlocked", and where it is kept.
  const [unlockNotice, setUnlockNotice] = useState<'unlocked' | 'already' | null>(announceUnlock ? 'unlocked' : null);
  // The item whose Copy just copied, which says so itself for a moment.
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  // The credit unlock answered 409 RESOURCE_PRICE_CHANGED: the price the server
  // holds now, while the page still shows the one it was drawn with. A fresh
  // read of the page (a new price prop) supersedes it.
  const [priceChange, setPriceChange] = useState<{ fromPriceCredits: number; priceCredits: number } | null>(null);
  // A payment the sheet took and this page has not yet seen settle.
  const [awaitingPaymentConfirmation, setAwaitingPaymentConfirmation] = useState(false);
  // The credit unlock answered 402 INSUFFICIENT_CREDITS.
  const [creditsRefused, setCreditsRefused] = useState(false);

  const summaryLine = useMemo(
    () => activeSummary || activePreviewText || describePostResourceKinds(activeResourceKinds),
    [activePreviewText, activeResourceKinds, activeSummary]
  );
  const preview = useMemo<PostResourceBundleLockedPreview>(() => (
    showingPurchasedRevision && activeResources
      ? buildPostResourceBundleLockedPreview(activeResources)
      : lockedPreview ?? {
      resourceKinds: activeResourceKinds,
      attachmentPreviews: [],
      itemCounts: {},
      itemPreviews: [],
      sectionCount: 0,
      sectionPreviews: [],
      hasPrompt: activeResourceKinds.includes('prompt'),
      hasNotes: activeResourceKinds.includes('notes'),
      hasWorkflow: activeResourceKinds.includes('workflow'),
      hasRemix: activeResourceKinds.includes('remix'),
      updatedAt: null,
    }
  ), [activeResourceKinds, activeResources, lockedPreview, showingPurchasedRevision]);
  const isPromptOnlyUnlock =
    preview.resourceKinds.length === 1 &&
    preview.resourceKinds[0] === 'prompt' &&
    preview.hasPrompt &&
    !preview.hasWorkflow &&
    !preview.hasNotes &&
    !preview.hasRemix &&
    (preview.cardPreviews?.length ?? 0) === 0 &&
    preview.attachmentPreviews.length === 0;
  const bundleCountSummary = useMemo(
    () => formatPostResourceBundleCountSummary(preview),
    [preview]
  );
  // The recipe in the order both clients read it (the shared rule): the
  // creator's cards, then the rest by kind, its references after the prompt.
  // An older recipe's loose fields read as the items they stand for.
  const readingGroups = useMemo<RecipeGroup[]>(() => {
    if (!activeResources) return [];
    const items = activeResources.items?.length
      ? activeResources.items
      : normalizePostResourceItems(undefined, activeResources);
    return groupRecipeForReading(items, activeResources.sections ?? []);
  }, [activeResources]);
  const visibleReadingGroups = useMemo(
    () => readingGroups
      // The section's own scope gates the whole card first; an item only
      // narrows further, and falls back to its section when it has no scope.
      .filter((group) => scopeMatchesMediaKey(group.section?.scope, selectedScopeMediaKey))
      .map((group) => {
        const inScope = (item: PostResourceItem) => scopeMatchesMediaKey(item.scope ?? group.section?.scope, selectedScopeMediaKey);
        return { ...group, items: group.items.filter(inScope), media: group.media.filter(inScope) };
      })
      .filter((group) => group.items.length + group.media.length > 0),
    [readingGroups, selectedScopeMediaKey]
  );
  const groupHeadingId = useId();
  const creditShortfallId = useId();
  const isRecipeVisible = hasAccess || viewerIsOwner;
  // The creator's own recipe before their read of it lands: theirs, held, never offered to them.
  const heldForCreator = !isRecipeVisible && creatorHold !== null;
  // A signed-in reader's before their read of it lands: held, neither offered nor called theirs.
  const checkingForReader = !isRecipeVisible && !heldForCreator && readerChecking;
  // Offered to this viewer: its price or "Free recipe", what an unlock gives and the ways to get it.
  const offered = !isRecipeVisible && !heldForCreator && !checkingForReader;
  // In the post page's server HTML: everyone else's offer, marked, beside the creator's held recipe.
  const offerMark = offered ? creatorMark : undefined;
  const basePriceCredits = Math.max(0, Math.round(priceUsdCents));
  const creditCost = priceChange && priceChange.fromPriceCredits === basePriceCredits
    ? priceChange.priceCredits
    : basePriceCredits;
  const priceChanged = creditCost !== basePriceCredits;
  const formattedCreditCost = creditCost.toLocaleString('en-US');
  const offersCashCheckout = !isFree && isPostResourceWebCashEligible(creditCost);
  // The viewer's quote was for the old price; until the page is read again
  // the new one is shown in dollars.
  const cashPriceLabel = priceChanged ? formatUsdCents(creditCost) : priceLabel;
  const accessPriceLabel = formatPostResourcePriceLabel(creditCost, cashPriceLabel);
  const offerLabel = isFree ? FREE_RECIPE_LABEL : accessPriceLabel;
  const allPublicCardPreviews = (preview.cardPreviews ?? []).filter((card) => card.publicTitle.trim().length > 0);
  const selectableMedia = useMemo(
    () => activeMediaItems.filter((item) => Boolean(item.mediaKey)),
    [activeMediaItems]
  );
  const hasScopedResources = activeResources
    ? (activeResources.items ?? []).some((item) => isMediaScope(item.scope))
      || (activeResources.sections ?? []).some((section) => isMediaScope(section.scope))
    : allPublicCardPreviews.some((card) => isMediaScope(card.scope));
  const showMediaScopeFilter = hasScopedResources && selectableMedia.length > 1;
  const publicCardPreviews = selectedScopeMediaKey
    ? allPublicCardPreviews.filter((card) => scopeMatchesMediaKey(card.scope, selectedScopeMediaKey))
    : allPublicCardPreviews;
  // The chips' stills are this panel's only pictures of the outputs, and a
  // recipe of prompts alone has no preview plate to press, so the row offers
  // its own Show.
  const chipStillsCovered = mediaCovered
    && selectableMedia.some((item) => item.previewUrl && item.mediaKind === 'image');
  const mediaScopeFilter = showMediaScopeFilter ? (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">Items for</div>
        {chipStillsCovered ? (
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <EyeOff aria-hidden="true" className="h-3.5 w-3.5 text-zinc-500" />
            Mature content
            <button
              type="button"
              aria-label="Show mature content"
              onClick={() => setMatureMediaShown(true)}
              className="ui-focus-ring inline-flex min-h-8 items-center rounded-full border border-white/15 bg-white/[0.06] px-3 text-xs font-semibold text-zinc-100 transition hover:bg-white/[0.12]"
            >
              Show
            </button>
          </div>
        ) : null}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setSelectedScopeMediaKey(null)}
          aria-pressed={selectedScopeMediaKey === null}
          className={`rounded-full border px-3 py-2 text-xs font-semibold transition ${
            selectedScopeMediaKey === null
              ? 'border-emerald-300/35 bg-emerald-400/15 text-emerald-50'
              : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:text-white'
          }`}
        >
          {RECIPE_ALL_ITEMS_LABEL}
        </button>
        {selectableMedia.map((item, index) => {
          const mediaKey = item.mediaKey!;
          const selected = selectedScopeMediaKey === mediaKey;
          return (
            <button
              key={mediaKey}
              type="button"
              onClick={() => setSelectedScopeMediaKey(selected ? null : mediaKey)}
              aria-pressed={selected}
              aria-label={`Show items for output ${index + 1}`}
              className={`flex items-center gap-2 rounded-full border py-1.5 pl-1.5 pr-3 text-xs font-semibold transition ${
                selected
                  ? 'border-emerald-300/35 bg-emerald-400/15 text-emerald-50'
                  : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:text-white'
              }`}
            >
              <span className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-full bg-black">
                {item.previewUrl && item.mediaKind === 'image' && !mediaCovered ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.previewUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  <Play className="h-3 w-3 text-zinc-400" />
                )}
              </span>
              {index + 1}
            </button>
          );
        })}
      </div>
    </div>
  ) : null;

  // Drawn only while the recipe is locked to this viewer.
  const accessLabel = isFree
    ? 'Get the full recipe free with one click.'
    : `Unlock the full recipe for ${accessPriceLabel}.`;
  // Welcome and referral credits count in the balance but cannot buy a recipe,
  // so the shortfall is judged on the spendable part alone, and only when it is
  // known: an unknown figure claims nothing, and the server's answer decides.
  const spendableCredits = session?.access_token && typeof marketplaceSpendableCredits === 'number'
    ? marketplaceSpendableCredits
    : null;
  const holdsUnspendableCredits = spendableCredits !== null && typeof credits === 'number' && credits > spendableCredits;
  const hasKnownInsufficientCredits = spendableCredits !== null && spendableCredits < creditCost;
  // "You need 25 more credits. Welcome and referral credits can't be spent on
  // recipes.": the app's line under its held unlock, in the warning colour.
  // Not while a cash payment is being confirmed: that buyer has paid.
  const creditShortfallMessage = awaitingPaymentConfirmation
    ? null
    : formatRecipeCreditShortfall(spendableCredits, creditCost, { holdsUnspendableCredits });
  const offersBuyCredits = hasKnownInsufficientCredits || creditsRefused;
  const isAnyActionWorking = workingAction !== null;

  useEffect(() => {
    // Scope keys may differ between the live and purchased versions. Returning
    // to the unfiltered view prevents a valid resource set from looking empty
    // merely because the previous version's selected key no longer exists.
    setSelectedScopeMediaKey(null);
  }, [showPurchasedRevision]);

  const stopBundlePoll = useRef<(() => void) | null>(null);
  // A verify can finish after the buyer has left the page; no wait starts then.
  const unmounted = useRef(false);
  useEffect(() => {
    const poll = stopBundlePoll;
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      poll.current?.();
    };
  }, []);

  // "Copied" shows on the button pressed, where the eye already is: the
  // panel's message slot sat above every item, off screen on a long recipe
  // (B-F18). The app's Copy does the same.
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
  }, []);
  const copyText = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setError(null);
      setCopiedKey(key);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopiedKey(null), 2000);
    } catch (copyError) {
      setError(copyError instanceof Error ? copyError.message : 'Failed to copy.');
      setFeedback(null);
    }
  };

  const applyBundleAccess = (bundle: BundleRefreshPayload) => {
    const nowHasAccess = bundle.viewerCanAccess || bundle.viewerIsOwner;
    // The recipe has just become the viewer's: a search Back would redraw from
    // what it kept still prices it (search-kept-pages.ts). A refresh that
    // changes nothing keeps them.
    if (nowHasAccess && !hasAccess) {
      forgetKeptSearchPages();
      forgetViewerUnlockedRecipes();
    }
    setHasAccess(nowHasAccess);
    setResources(bundle.resources);

    if (onAccessChange) {
      onAccessChange(bundle);
      return;
    }

    // The host's remix button is rendered from server-computed props
    // (canRemix), which just changed with this unlock. Re-fetch the RSC
    // payload so it appears without a hard reload; client state set above
    // survives a soft refresh.
    router.refresh();
  };

  const fetchLatestBundle = async (accessToken = session?.access_token) => {
    const response = await fetch(`/api/posts/${postId}/resource-bundle`, {
      headers: accessToken
        ? {
            Authorization: `Bearer ${accessToken}`,
          }
        : undefined,
    });
    const data = await readJsonResponse(response);

    if (!response.ok || !data?.bundle) {
      throw new Error(data.error || 'Failed to refresh recipe access.');
    }

    const bundle = data.bundle as BundleRefreshPayload;
    applyBundleAccess(bundle);
    return bundle;
  };

  // The server's split of the balance stands over the page's own estimate.
  const applyServerBalance = (total: unknown, spendable: unknown) => {
    if (typeof total !== 'number') {
      return;
    }
    if (typeof spendable === 'number') {
      updateCredits(total, { marketplaceSpendableCredits: spendable });
    } else {
      updateCredits(total);
    }
  };

  // The sheet took the money but this page could not see the purchase settle.
  // Razorpay's webhook settles it, so the page says the payment is in, holds
  // the buy buttons (another press would charge again), and reads the recipe
  // again until it opens.
  const awaitPaidRecipe = () => {
    if (unmounted.current) {
      return;
    }
    setError(null);
    setFeedback(RECIPE_PAYMENT_RECEIVED_MESSAGE);
    setAwaitingPaymentConfirmation(true);
    stopBundlePoll.current?.();
    stopBundlePoll.current = pollBundleUntilUnlocked<BundleRefreshPayload>({
      postId,
      token: readCheckoutAccessToken,
      onUnlocked: (bundle) => {
        stopBundlePoll.current = null;
        setAwaitingPaymentConfirmation(false);
        setFeedback(null);
        applyBundleAccess(bundle);
        setUnlockNotice('unlocked');
        trackProductEvent('recipe_checkout_succeeded', { method: 'razorpay', post_id: postId });
      },
    });
  };

  const ensureAuthenticated = () => {
    if (session?.access_token) {
      return true;
    }

    // Back to the recipe after signing in, whatever section the address named (as the top-up's
    // way back, buildRecipeTopUpHref): a Marketplace tile no longer opens the post at #recipe.
    const here = getCurrentInternalPath(`/showcase/${postId}`);
    const hashIndex = here.indexOf('#');
    const recipe = `${hashIndex >= 0 ? here.slice(0, hashIndex) : here}${RECIPE_RETURN_ANCHOR}`;
    router.push(`/login?returnUrl=${encodeURIComponent(recipe)}`);
    return false;
  };

  const unlockFree = async () => {
    if (!ensureAuthenticated()) {
      return;
    }

    try {
      trackProductEvent('recipe_unlock_started', { method: 'free', post_id: postId });
      setWorkingAction('free');
      setFeedback(null);
      setError(null);

      const response = await fetch(`/api/posts/${postId}/resource-bundle/unlock-free`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session?.access_token}`,
        },
      });
      const data = await readJsonResponse(response);

      if (!response.ok) {
        throw new Error(data.error || 'Failed to get the free recipe.');
      }

      // The server has said it is theirs: lists of cards read their recipes again, whatever the
      // recipe's own read below does (viewer-unlocked-recipes.ts).
      forgetViewerUnlockedRecipes();
      await fetchLatestBundle();
      setUnlockNotice('unlocked');
      trackProductEvent('recipe_unlock_succeeded', { method: 'free', post_id: postId });
    } catch (unlockError) {
      trackProductEvent('recipe_unlock_failed', { method: 'free', post_id: postId });
      setError(unlockError instanceof Error ? unlockError.message : 'Failed to get the free recipe.');
    } finally {
      setWorkingAction(null);
    }
  };

  const startCheckout = async () => {
    if (!ensureAuthenticated()) {
      return;
    }

    try {
      trackProductEvent('recipe_checkout_started', { method: 'razorpay', post_id: postId });
      setWorkingAction('razorpay');
      setFeedback(null);
      setError(null);

      // Fetched while the order is created; a failed load surfaces where it
      // is awaited, below, and not as an unhandled rejection before that.
      const checkoutScript = loadRazorpayCheckout(RAZORPAY_CHECKOUT_SCRIPT_ID);
      checkoutScript.catch(() => undefined);

      const checkoutIntentScope = `post-resource:${postId}`;
      const clientIntentKey = getOrCreateRazorpayCheckoutIntentKey(checkoutIntentScope);
      const orderResponse = await fetch(`/api/posts/${postId}/resource-bundle/order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token}`,
        },
        body: JSON.stringify({
          locale: typeof navigator !== 'undefined' ? navigator.language : null,
          clientIntentKey,
        }),
      });
      const orderData = await readJsonResponse(orderResponse);

      if (!orderResponse.ok) {
        if (
          orderData.code === 'CHECKOUT_PAYLOAD_MISMATCH'
          || orderData.code === 'RESOURCE_QUOTE_CHANGED'
        ) {
          clearRazorpayCheckoutIntentKey(checkoutIntentScope);
        }
        throw new Error(orderData.error || 'Failed to start checkout.');
      }
      // A 200 with no order in it (a page the platform put in its place) would open the sheet
      // with no order and no amount.
      if (!orderData.alreadyPurchased && !orderData.orderId) {
        throw new Error('Failed to start checkout.');
      }

      if (orderData.alreadyPurchased) {
        clearRazorpayCheckoutIntentKey(checkoutIntentScope);
        forgetViewerUnlockedRecipes();
        await fetchLatestBundle();
        setUnlockNotice('already');
        return;
      }

      await checkoutScript;
      if (!window.Razorpay) {
        throw new Error('Razorpay checkout could not load. Check your connection and try again.');
      }

      const razorpay = new window.Razorpay({
        key: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
        amount: orderData.amount,
        currency: orderData.currency,
        name: 'Magic Booklet recipe',
        description: orderData.bundleTitle || title,
        order_id: orderData.orderId,
        handler: async (response: {
          razorpay_payment_id: string;
          razorpay_order_id: string;
          razorpay_signature: string;
        }) => {
          // The sheet has taken the money; from here on, nothing says "try again".
          setError(null);
          setFeedback('Confirming your payment…');
          setWorkingAction('razorpay');
          let verification: RazorpayCheckoutVerificationResult;
          try {
            verification = await verifyRazorpayCheckoutUntilSettled({
              url: `/api/posts/${postId}/resource-bundle/verify`,
              token: readCheckoutAccessToken,
              body: response,
            });
          } catch {
            // A dropped network, a timeout, a 5xx or an ended session after
            // payment: the webhook settles this order, and the intent key
            // would reopen the paid order on the next press.
            clearRazorpayCheckoutIntentKey(checkoutIntentScope);
            setWorkingAction(null);
            awaitPaidRecipe();
            return;
          }

          // The payment is bound to this order now; no later checkout may reopen it.
          clearRazorpayCheckoutIntentKey(checkoutIntentScope);
          if (verification.state === 'settled') {
            try {
              // Read with the session as it is now: the one from the click can
              // have expired in the sheet, and would read the recipe as locked.
              const bundle = await fetchLatestBundle(await readCheckoutAccessToken());
              if (bundle.viewerCanAccess || bundle.viewerIsOwner) {
                setFeedback(null);
                setUnlockNotice('unlocked');
                trackProductEvent('recipe_checkout_succeeded', { method: 'razorpay', post_id: postId });
                return;
              }
            } catch {
              // Bought, but the read did not come back: the wait below reads again.
            } finally {
              setWorkingAction(null);
            }
          } else {
            setWorkingAction(null);
          }

          awaitPaidRecipe();
        },
        theme: {
          color: '#34d399',
        },
      });

      razorpay.on('payment.failed', (payload: unknown) => {
        trackProductEvent('recipe_checkout_failed', { method: 'razorpay', post_id: postId });
        const errorPayload = payload as { error?: { description?: string } } | null;
        setError(errorPayload?.error?.description || 'Payment failed. Please try again.');
      });

      razorpay.open();
    } catch (checkoutError) {
      trackProductEvent('recipe_checkout_failed', { method: 'razorpay', post_id: postId });
      setError(checkoutError instanceof Error ? checkoutError.message : 'Failed to start checkout.');
    } finally {
      setWorkingAction(null);
    }
  };

  const unlockWithCredits = async () => {
    if (!ensureAuthenticated()) {
      return;
    }

    // The spend cannot be undone, so it is confirmed first. (A known shortfall
    // never gets here: the button is disabled and "Buy credits" shows instead.)
    const confirmedPriceCredits = creditCost;
    const confirmed = await requestConfirmation({
      title: 'Unlock this recipe?',
      message: `${formattedCreditCost} credits will come off your balance.`,
      confirmLabel: `Unlock for ${formattedCreditCost} credits`,
    });
    if (!confirmed) {
      return;
    }

    try {
      trackProductEvent('recipe_unlock_started', { method: 'credits', post_id: postId });
      setWorkingAction('credits');
      setFeedback(null);
      setError(null);
      setUnlockNotice(null);

      // The price the buyer said yes to: the server charges nothing if it has
      // moved since the page was drawn (S3), where it used to charge the new one.
      const response = await fetch(`/api/posts/${postId}/resource-bundle/unlock-with-credits`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token}`,
        },
        body: JSON.stringify({ expectedPriceCredits: confirmedPriceCredits }),
      });
      const data = await readJsonResponse(response);

      if (!response.ok || !data?.success) {
        if (response.status === 402 && data?.code === 'INSUFFICIENT_CREDITS') {
          // The server's count is what refused, so it replaces the page's.
          applyServerBalance(data.remainingCredits, data.marketplaceSpendableCredits);
          setCreditsRefused(true);
        }
        if (response.status === 409 && data?.code === 'RESOURCE_PRICE_CHANGED' && typeof data.priceCredits === 'number') {
          // Nothing was charged. The page shows the price the server holds,
          // the buyer confirms again at it, and the page is read again for
          // the rest (the quote in their currency, a switch to free).
          const priceCredits = Math.max(0, Math.round(data.priceCredits));
          setPriceChange({ fromPriceCredits: basePriceCredits, priceCredits });
          trackProductEvent('recipe_unlock_failed', { method: 'credits', post_id: postId });
          setError(priceCredits > 0 ? `The price changed to ${priceCredits.toLocaleString('en-US')} credits.` : 'This recipe is free now.');
          router.refresh();
          return;
        }
        if (isUnconfirmedOutcome(response, data)) {
          // An HTML 502/504 (or an unreadable success) after the charge may have run.
          throw new Error('We could not confirm the unlock. Check your balance and this recipe before trying again.');
        }
        throw new Error(data.error || 'Failed to unlock with credits.');
      }

      applyServerBalance(data.credits, data.marketplaceSpendableCredits);

      forgetViewerUnlockedRecipes();
      await fetchLatestBundle();
      setUnlockNotice(data.alreadyProcessed ? 'already' : 'unlocked');
      trackProductEvent('recipe_unlock_succeeded', { method: 'credits', post_id: postId });
    } catch (unlockError) {
      trackProductEvent('recipe_unlock_failed', { method: 'credits', post_id: postId });
      setError(unlockError instanceof Error ? unlockError.message : 'Failed to unlock with credits.');
    } finally {
      setWorkingAction(null);
    }
  };

  const fetchResourceFileUrl = useCallback(async (
    storagePath: string,
    signal?: AbortSignal,
    disposition: PostResourceFileDisposition = 'attachment',
  ): Promise<string> => {
    const response = await fetch(fileUrlEndpoint ?? `/api/posts/${postId}/resource-bundle/file-url`, {
      signal,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(session?.access_token
          ? {
              Authorization: `Bearer ${session.access_token}`,
            }
          : {}),
      },
      body: JSON.stringify({ storagePath, disposition }),
    });
    const data = await readJsonResponse(response);

    if (!response.ok || !data.signedUrl) {
      throw new Error(data.error || 'Failed to open resource file.');
    }

    return data.signedUrl as string;
  }, [fileUrlEndpoint, postId, session]);

  const fetchResourceFileUrls = useCallback(async (
    storagePaths: string[],
    signal: AbortSignal,
  ): Promise<ReadonlyMap<string, string>> => {
    const response = await fetch(fileUrlEndpoint ?? `/api/posts/${postId}/resource-bundle/file-url`, {
      signal,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
      },
      body: JSON.stringify({ storagePaths, disposition: 'inline' }),
    });
    const data = await readJsonResponse(response);

    if (!response.ok || !Array.isArray(data.files)) {
      throw new Error(data.error || 'Failed to open resource file.');
    }

    return new Map((data.files as PostResourceSignedFileUrl[]).map((file) => [file.storagePath, file.url]));
  }, [fileUrlEndpoint, postId, session]);

  // Every preview the panel draws is signed in one request (one entitlement
  // load on the server, one count against the signing limit) where each used
  // to sign itself. The buyer-library route takes the same batch form.
  const signPreviewUrl = useMemo(
    () => createBatchedUrlResolver(fetchResourceFileUrls, POST_RESOURCE_FILE_URL_BATCH_LIMIT),
    [fetchResourceFileUrls]
  );

  const resolveResourceFileUrl = async (
    storagePath: string,
    disposition: PostResourceFileDisposition,
  ): Promise<string | null> => {
    if (!isFree && !ensureAuthenticated()) {
      return null;
    }

    return fetchResourceFileUrl(storagePath, undefined, disposition);
  };

  const openResourceFile = async (storagePath: string) => {
    try {
      setWorkingAction('file');
      setFeedback(null);
      setError(null);

      // Signed as an attachment, the file Open was pressed to view was saved instead.
      const signedUrl = await resolveResourceFileUrl(storagePath, 'inline');
      if (signedUrl) {
        window.open(signedUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (fileError) {
      setError(fileError instanceof Error ? fileError.message : 'Failed to open resource file.');
    } finally {
      setWorkingAction(null);
    }
  };

  const downloadResourceFile = async (storagePath: string, filename: string) => {
    try {
      setWorkingAction('file');
      setFeedback(null);
      setError(null);

      const signedUrl = await resolveResourceFileUrl(storagePath, 'attachment');
      if (signedUrl) {
        const anchor = document.createElement('a');
        anchor.href = signedUrl;
        anchor.download = filename;
        anchor.rel = 'noreferrer';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      }
    } catch (fileError) {
      setError(fileError instanceof Error ? fileError.message : 'Failed to download resource file.');
    } finally {
      setWorkingAction(null);
    }
  };

  // In UTC, the server's zone, as the post's own date is (PostRelativeTime): the post page is drawn
  // on the server and hydrated in the reader's zone, and a recipe updated after 18:30 UTC read a day
  // later in India ("Nov 3" on the server, "Nov 4" in the browser), so React threw the server's HTML
  // away and drew the whole page again, the marks set before the first paint with it (sweep of
  // 2026-11-18).
  const formattedUpdatedAt = preview.updatedAt
    ? new Date(preview.updatedAt).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : null;
  // A Copy button that says "Copied" itself, for a moment, once it has.
  const renderCopyButton = (value: string, key: string, what: string) => {
    const copied = copiedKey === key;
    return (
      <button
        type="button"
        onClick={() => void copyText(value, key)}
        aria-label={copied ? `Copied ${what}` : `Copy ${what}`}
        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-medium text-zinc-100 transition hover:bg-white/[0.08]"
      >
        {copied ? <CircleCheck className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
        <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
      </button>
    );
  };

  // One renderer for every item a group reads: its title, description, file
  // facts and a scope line only when narrowed, then its text and actions. No
  // role or remix-use enums: those are composer vocabulary. `showTitle` is
  // false for a lone item named after its card ("Prompt" under "Prompt or
  // script"); `copyInHeader` when the card's own name carries its Copy. Saved
  // settings read as keys and values, a prompt in a box of its own, as in
  // the app. Pictures and clips are not items here: the card's gallery holds
  // them.
  const renderResourceItem = (
    item: PostResourceItem,
    key: string,
    { showTitle, copyInHeader }: { showTitle: boolean; copyInHeader: boolean },
  ) => {
    const scopeLabel = scopeLabelOf(item.scope);
    const fileMeta = item.storagePath ? describeRecipeFile(item.contentType, item.sizeBytes) || null : null;
    const generationSetup = item.type === 'settings' || item.type === 'note'
      ? parseGenerationSetupNotes(item.textContent)
      : null;
    const copyButton = item.textContent && !copyInHeader
      ? renderCopyButton(item.textContent, key, item.title)
      : null;
    const hasHeading = showTitle || Boolean(item.description) || Boolean(fileMeta) || Boolean(scopeLabel);
    // No empty row above the text when there is nothing to put in it: a lone
    // prompt's Copy used to sit alone at the far edge of one (the owner's
    // screenshot, 2026-10-29).
    const bodyGap = hasHeading || copyButton ? 'mt-3' : '';

    return (
      <div key={key} className="min-w-0 py-4 first:pt-0 last:pb-0">
        {hasHeading || copyButton ? (
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              {showTitle ? (
                <div className="text-sm font-semibold text-white">{item.title}</div>
              ) : null}
              {item.description ? (
                <p className="mt-1 text-sm leading-6 text-zinc-400">{item.description}</p>
              ) : null}
              {fileMeta ? <p className="mt-1 text-xs text-zinc-500">{fileMeta}</p> : null}
              {scopeLabel ? <p className="mt-1 text-xs text-emerald-100/70">{scopeLabel}</p> : null}
            </div>
            {copyButton}
          </div>
        ) : null}

        {generationSetup ? (
          <dl className={`${bodyGap} grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-6 gap-y-2 rounded-xl border border-white/8 bg-black/25 px-4 py-3 text-sm`}>
            {generationSetup.entries.map((entry, index) => (
              <div key={`${entry.key}:${index}`} className="contents">
                <dt className="text-zinc-400">{entry.key}</dt>
                <dd className="min-w-0 font-medium text-zinc-100 [overflow-wrap:anywhere]">{entry.value}</dd>
              </div>
            ))}
          </dl>
        ) : item.textContent && item.type === 'prompt' ? (
          <p className={`${bodyGap} whitespace-pre-wrap rounded-xl border border-white/8 bg-black/25 px-4 py-3 text-[15px] leading-7 text-zinc-100 [overflow-wrap:anywhere]`}>
            {item.textContent}
          </p>
        ) : item.textContent ? (
          <p className={`${bodyGap} whitespace-pre-wrap text-sm leading-7 text-zinc-200 [overflow-wrap:anywhere]`}>{item.textContent}</p>
        ) : null}

        {item.externalUrl || item.storagePath ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {item.externalUrl ? (
              <a
                href={item.externalUrl}
                target="_blank"
                rel="noreferrer"
                // Where the post's Remix leads when it does not open this link itself (`goToRecipeLink`).
                data-recipe-remix-link={item.type === 'remix_link' ? '' : undefined}
                className="ui-focus-ring inline-flex min-h-11 items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 text-sm font-medium text-zinc-100 transition hover:bg-white/[0.08]"
              >
                <ExternalLink className="h-4 w-4" />
                {recipeLinkLabel(item.type)}
              </a>
            ) : null}
            {item.storagePath ? (
              <>
                <button
                  type="button"
                  onClick={() => void openResourceFile(item.storagePath ?? '')}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-500/10 px-4 py-2 text-sm font-medium text-emerald-50 transition hover:bg-emerald-500/15"
                >
                  <ExternalLink className="h-4 w-4" />
                  Open file
                </button>
                <button
                  type="button"
                  onClick={() => void downloadResourceFile(item.storagePath ?? '', formatPostResourceDownloadName(item.title, item.contentType))}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 text-sm font-medium text-zinc-100 transition hover:bg-white/[0.08]"
                >
                  <Download className="h-4 w-4" />
                  Download
                </button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  // An item as a row that opens on its text, with its Copy beside it either way.
  const renderResourceRow = (item: PostResourceItem, key: string) => (
    <div key={key} className="relative min-w-0 py-1">
      <details className="group">
        <summary
          className="ui-focus-ring flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg text-sm font-semibold text-white [&::-webkit-details-marker]:hidden"
          // The room its Copy stands in, "Copied" included.
          style={{ paddingRight: '6rem' }}
        >
          <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-zinc-400 transition-transform group-open:rotate-180" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{item.title}</span>
        </summary>
        <p className="mb-3 mt-1 whitespace-pre-wrap rounded-xl border border-white/8 bg-black/25 px-4 py-3 text-[15px] leading-7 text-zinc-100 [overflow-wrap:anywhere]">
          {item.textContent}
        </p>
      </details>
      <div className="absolute right-0 top-1">{renderCopyButton(item.textContent ?? '', key, item.title)}</div>
    </div>
  );

  // One card per group, as the app draws them: an icon for what it holds, its
  // name and how much is in it, then its text, then its pictures and clips.
  const renderRecipeGroup = (group: RecipeGroup) => {
    const Icon = RECIPE_GROUP_ICONS[group.kind];
    const itemCount = group.items.length + group.media.length;
    const subtitle = describeRecipeGroup(group);
    const description = group.section?.description?.trim() || null;
    const sectionScopeLabel = scopeLabelOf(group.section?.scope);
    const headingId = `${groupHeadingId}-${group.id}`;
    // A card of one text and nothing else carries its Copy by its name.
    const lone = group.items.length === 1 && group.media.length === 0 ? group.items[0] : null;
    const loneShowsTitle = lone ? shouldShowRecipeItemTitle({ title: group.title, itemCount }, lone) : true;
    const headerCopy = lone?.textContent && !loneShowsTitle && !lone.description
      ? renderCopyButton(lone.textContent, `${group.id}:copy`, group.title)
      : null;
    const asRows = itemsNameOutputs && group.items.length > 1;
    const shownItems = asRows && !allRowsShown ? group.items.slice(0, ROWS_SHOWN_FIRST) : group.items;

    return (
      <section
        key={group.id}
        aria-labelledby={headingId}
        className="min-w-0 rounded-2xl border border-white/8 bg-white/[0.025] p-4 sm:p-5"
      >
        <div className="flex items-start gap-3">
          <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-400/10 text-emerald-200">
            <Icon className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1 pt-0.5">
            <h3 id={headingId} className="text-base font-semibold leading-6 text-white [overflow-wrap:anywhere]">{group.title}</h3>
            {subtitle ? <p className="text-xs leading-5 text-zinc-500">{subtitle}</p> : null}
            {description ? <p className="mt-1 text-sm leading-6 text-zinc-400">{description}</p> : null}
            {sectionScopeLabel ? <p className="mt-1 text-xs text-emerald-100/70">{sectionScopeLabel}</p> : null}
          </div>
          {headerCopy ? <div className="shrink-0">{headerCopy}</div> : null}
        </div>

        {group.items.length > 0 ? (
          <div className="mt-4 divide-y divide-white/8">
            {shownItems.map((item, index) => {
              const key = `${group.id}:${item.id ?? `${item.type}:${item.title}`}:${index}`;
              return asRows && item.type === 'prompt' && item.textContent
                ? renderResourceRow(item, key)
                : renderResourceItem(item, key, {
                    showTitle: shouldShowRecipeItemTitle({ title: group.title, itemCount }, item),
                    copyInHeader: item === lone && headerCopy !== null,
                  });
            })}
          </div>
        ) : null}
        {shownItems.length < group.items.length ? (
          <button type="button" onClick={() => setAllRowsShown(true)} className="ui-button ui-button-secondary ui-focus-ring mt-4 w-full">
            {`Show all ${group.items.length} prompts`}
          </button>
        ) : null}

        {group.media.length > 0 ? (
          <RecipeMediaGallery
            key={`${postId}:${group.id}`}
            items={group.media}
            title={group.title}
            signUrl={signPreviewUrl}
            onDownload={(item) => void downloadResourceFile(
              item.storagePath ?? '',
              formatPostResourceDownloadName(item.title, item.contentType),
            )}
            // Under the cover nothing is signed or loaded; names and downloads stay.
            coverPlate={mediaCovered ? <MatureMediaPlate onShow={() => setMatureMediaShown(true)} /> : null}
            scopeLabelFor={(item) => scopeLabelOf(item.scope)}
            className={group.items.length > 0 ? 'mt-5' : 'mt-4'}
          />
        ) : null}
      </section>
    );
  };

  return (
    <section id="recipe" className="min-w-0 scroll-mt-24">
      <span id="resources" aria-hidden className="sr-only" />

      {/*
        * One quiet header line carries everything the old three boxes said:
        * what this is, its state, its track record, its freshness.
        */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-zinc-500">
        <span className="font-semibold uppercase tracking-[0.2em] text-emerald-300/80">Recipe</span>
        <span className="rounded-full border border-emerald-300/25 bg-emerald-300 px-2.5 py-0.5 font-bold text-slate-950">
          {/* One word for one state: a recipe the viewer has is "Unlocked" here as on every card, and
              the creator's own is "Your recipe" whether their read of it has landed or not. */}
          {isRecipeVisible
            ? (viewerIsOwner ? OWN_RECIPE_LABEL : RECIPE_UNLOCKED_LABEL)
            : heldForCreator
              ? OWN_RECIPE_LABEL
              : checkingForReader
                ? RECIPE_CHECKING_LABEL
                : offerMark
                  ? (
                      <>
                        <span data-post-recipe-pitch={offerMark}>{offerLabel}</span>
                        <span data-post-recipe-owner={offerMark}>{OWN_RECIPE_LABEL}</span>
                        <span data-post-recipe-checking={offerMark}>{RECIPE_CHECKING_LABEL}</span>
                      </>
                    )
                  : offerLabel}
        </span>
        {typeof activeUnlockCount === 'number' ? (
          <span>{formatUnlockCountLabel(activeIsFree ? 'free' : 'paid', activeUnlockCount)}</span>
        ) : null}
        {formattedUpdatedAt ? <span>Updated {formattedUpdatedAt}</span> : null}
      </div>

      {!suppressTitle ? (
        <h2 className="mt-3 text-lg font-semibold tracking-tight text-white">{activeTitle}</h2>
      ) : null}

      {offered ? (
        <div data-post-recipe-pitch={offerMark} className="mt-4 space-y-4">
          <p className="max-w-2xl text-sm leading-7 text-zinc-300">{summaryLine}</p>
          <p className="text-sm leading-7 text-zinc-300">{accessLabel}</p>

          {mediaScopeFilter}

          <div className="flex flex-wrap items-center gap-2">
            {activeResourceKinds.map((kind) => (
              <span
                key={kind}
                className="inline-flex items-center rounded-full border border-emerald-300/20 bg-emerald-500/10 px-3 py-1 text-sm font-medium text-emerald-50"
              >
                {getPostResourceKindLabel(kind)}
              </span>
            ))}
            {remixIncluded ? (
              // The post's Remix comes with this recipe (S1): said before
              // buying, where it was found only after (B-F3).
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/20 bg-emerald-500/10 px-3 py-1 text-sm font-medium text-emerald-50">
                <Repeat2 className="h-3.5 w-3.5" aria-hidden="true" />
                Remix included
              </span>
            ) : null}
            {bundleCountSummary ? (
              <span className="text-xs text-zinc-400">{`Includes ${bundleCountSummary}`}</span>
            ) : null}
            {priceNote && offersCashCheckout && !priceChanged ? (
              <span className="text-xs text-zinc-400">{priceNote}</span>
            ) : null}
          </div>

          {allPublicCardPreviews.length > 0 && publicCardPreviews.length === 0 ? (
            <p className="text-sm text-zinc-400">No items apply to this output.</p>
          ) : null}

          {publicCardPreviews.length > 0 ? (
            <div className="space-y-2">
              {publicCardPreviews.map((card) => {
                // The kind only where the title does not already say it, the
                // count only past one ("Prompt or script · prompt · 1 item", B-F16).
                const { kindLabel, countLabel } = describeRecipeCardPreview({
                  title: card.publicTitle,
                  resourceType: card.resourceType,
                  itemCount: card.itemCount,
                });
                const Icon = RECIPE_GROUP_ICONS[recipeItemKind({ type: card.resourceType, contentType: null, textContent: null })];
                const scopeLabel = scopeLabelOf(card.scope);
                const facts = [kindLabel, countLabel, scopeLabel].filter(Boolean).join(' · ');

                return (
                  <div key={card.sectionId} className="flex items-center gap-3 rounded-xl border border-white/8 bg-white/[0.02] px-4 py-3">
                    <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-400/10 text-emerald-200">
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-white [overflow-wrap:anywhere]">{card.publicTitle}</div>
                      {facts ? <div className="text-xs text-zinc-500">{facts}</div> : null}
                    </div>
                    {card.hasRemix ? <span className="shrink-0 text-xs font-medium text-emerald-200">Remix included</span> : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          {preview.attachmentPreviews.length > 0 ? (
            <div className="space-y-2">
              {preview.attachmentPreviews.map((attachment, index) => {
                const meta = attachment.kind === 'file'
                  ? describeRecipeFile(attachment.contentType, attachment.sizeBytes) || 'File'
                  : 'Link';

                return (
                  <div
                    key={`${attachment.label}-${index}`}
                    className="flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-white/[0.02] px-4 py-2.5"
                  >
                    <span className="min-w-0 truncate text-sm font-medium text-zinc-100">{attachment.label}</span>
                    {meta ? <span className="shrink-0 text-xs text-zinc-500">{meta}</span> : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          {/* A recipe of one prompt says the one thing it hides. Any other
              recipe is already listed above, in its own words: a fixed line
              here promised notes, workflows, files and remix to every recipe
              (B-F5). */}
          {isPromptOnlyUnlock ? (
            <p className="text-xs leading-6 text-zinc-500">
              The prompt text stays locked until this recipe is unlocked.
            </p>
          ) : null}
        </div>
      ) : null}

      {heldForCreator || offerMark ? (
        // The creator's own recipe while the page holds the one everyone else reads: held in the
        // panel's frame until their own read brings it. In the server's HTML it is drawn beside the
        // offer, for the page's rule to show the creator theirs (`ownerFirstPaintRules`).
        <div data-post-recipe-held={offerMark} className="mt-4">
          {creatorHold === 'failed' ? (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm leading-6 text-zinc-300">The recipe could not be opened.</p>
              <button
                type="button"
                onClick={onRetryCreatorRead}
                className="ui-focus-ring inline-flex min-h-11 items-center gap-2 rounded-full border border-white/12 bg-white/[0.05] px-4 text-sm font-semibold text-zinc-100 transition hover:bg-white/[0.09]"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Try again
              </button>
            </div>
          ) : (
            <p role="status" className="inline-flex items-center gap-2 text-sm leading-6 text-zinc-400">
              <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
              Opening your recipe…
            </p>
          )}
        </div>
      ) : null}

      {checkingForReader || offerMark ? (
        // A signed-in reader's recipe while their own read of it is out: neither offered nor theirs
        // until it says which. In the server's HTML it is drawn beside the offer, for the page's rule
        // to show a browser holding a session this and a visitor the offer (`ownerFirstPaintRules`).
        <div data-post-recipe-checking={offerMark} className="mt-4">
          <p role="status" className="inline-flex items-center gap-2 text-sm leading-6 text-zinc-400">
            <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
            Checking your recipes…
          </p>
        </div>
      ) : null}

      {/* Unlock actions and their outcomes; each block gates itself. */}
      <div className="mt-1">
        {offered && isFree ? (
          <button
            type="button"
            onClick={() => void unlockFree()}
            disabled={isAnyActionWorking}
            data-post-recipe-pitch={offerMark}
            className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-emerald-300 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-emerald-200 disabled:cursor-not-allowed disabled:opacity-70"
          >
            {workingAction === 'free' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {workingAction === 'free' ? 'Getting recipe…' : 'Get free recipe'}
          </button>
        ) : null}

        {offered && !isFree ? (
          <div data-post-recipe-pitch={offerMark} className={`mt-5 grid gap-3 ${offersCashCheckout ? 'sm:grid-cols-2' : ''}`}>
            {offersCashCheckout ? (
              <button
                type="button"
                onClick={() => void startCheckout()}
                disabled={isAnyActionWorking || awaitingPaymentConfirmation}
                className="inline-flex min-h-20 flex-col items-center justify-center gap-1 rounded-2xl border border-emerald-300/30 bg-emerald-300 px-4 py-3 text-center text-sm font-semibold text-slate-950 transition hover:bg-emerald-200 disabled:cursor-not-allowed disabled:opacity-70"
              >
                <span className="inline-flex items-center gap-2">
                  {workingAction === 'razorpay' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShoppingCart className="h-4 w-4" />}
                  {`Pay ${cashPriceLabel}`}
                </span>
                <span className="text-xs font-medium text-slate-800">Secure checkout</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => void unlockWithCredits()}
              disabled={isAnyActionWorking || hasKnownInsufficientCredits || awaitingPaymentConfirmation}
              aria-describedby={creditShortfallMessage ? creditShortfallId : undefined}
              className="inline-flex min-h-20 flex-col items-center justify-center gap-1 rounded-2xl border border-emerald-300/25 bg-white/[0.04] px-4 py-3 text-center text-sm font-semibold text-emerald-50 transition hover:border-emerald-300/45 hover:bg-emerald-500/10 disabled:cursor-not-allowed disabled:opacity-55"
            >
              <span className="inline-flex items-center gap-2">
                {workingAction === 'credits' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Use {formattedCreditCost} credits
              </span>
              <span className="text-xs font-medium text-zinc-300">
                {offersCashCheckout ? `Credit cost: ${formattedCreditCost} credits` : 'Credit-only purchase'}
              </span>
            </button>
          </div>
        ) : null}

        {offered && !isFree ? (
          // Why "Use credits" is held, said where the buyer looks next (the app's warning line). The
          // live region stays mounted, so a line that arrives later (the server's 402) is announced.
          <div data-post-recipe-pitch={offerMark} role="status">
            {creditShortfallMessage ? (
              <p id={creditShortfallId} className="mt-3 text-sm font-medium leading-6 text-[var(--ui-accent-commerce)]">
                {creditShortfallMessage}
              </p>
            ) : null}
          </div>
        ) : null}

        {offered && !isFree && (!session?.access_token || spendableCredits !== null || offersBuyCredits) ? (
          <div data-post-recipe-pitch={offerMark} className="mt-3 flex flex-wrap items-center gap-3 text-xs text-zinc-400">
            {!session?.access_token ? <span>Sign in to see your credit balance</span> : null}
            {spendableCredits !== null ? <span>{`${spendableCredits.toLocaleString('en-US')} credits available`}</span> : null}
            {/* Short, the warning line above says it; otherwise it explains a balance smaller than the total. */}
            {holdsUnspendableCredits && !creditShortfallMessage ? <span>{RECIPE_UNSPENDABLE_CREDITS_NOTE}</span> : null}
            {offersBuyCredits ? (
              // With the way back: Pricing offers "Back to the recipe" (B-F8).
              <a
                href={buildRecipeTopUpHref(returnPath ?? `/showcase/${postId}`)}
                className="ui-focus-ring inline-flex min-h-11 items-center justify-center rounded-full border border-emerald-300/40 bg-emerald-500/10 px-4 text-sm font-semibold text-emerald-100 transition hover:border-emerald-300/60 hover:bg-emerald-500/20"
              >
                Buy credits
              </a>
            ) : null}
          </div>
        ) : null}

        {feedback ? (
          <div className="mt-4 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-50">
            {feedback}
          </div>
        ) : null}

        {unlockNotice && isRecipeVisible ? (
          // Where a bought recipe is kept, said where it was got (B-F9).
          <div role="status" className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-50">
            <span className="inline-flex items-center gap-2 font-semibold">
              <CircleCheck className="h-4 w-4 text-emerald-300" aria-hidden="true" />
              {unlockNotice === 'already' ? 'This recipe was already on your account' : 'Recipe unlocked'}
            </span>
            <Link
              href={UNLOCKED_RECIPES_PATH}
              prefetch={false}
              className="font-semibold text-emerald-200 underline-offset-4 transition hover:text-emerald-100 hover:underline"
            >
              Unlocked recipes
            </Link>
          </div>
        ) : null}

        {error ? (
          <div className="mt-4 rounded-2xl border border-rose-500/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">
            {error}
          </div>
        ) : null}
      </div>

      {isRecipeVisible ? (
        <div className="mt-5 space-y-5">
          {purchasedRevision ? (
            <div className="rounded-2xl border border-amber-300/20 bg-amber-300/[0.06] px-4 py-3">
              <p className="text-xs leading-5 text-amber-100/90">
                The creator has updated this recipe since you bought it. You can read either version.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setShowPurchasedRevision(false)}
                  aria-pressed={!showPurchasedRevision}
                  className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                    showPurchasedRevision
                      ? 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                      : 'border-emerald-300/40 bg-emerald-300/10 text-emerald-200'
                  }`}
                >
                  Latest version
                </button>
                <button
                  type="button"
                  onClick={() => setShowPurchasedRevision(true)}
                  aria-pressed={showPurchasedRevision}
                  className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                    showPurchasedRevision
                      ? 'border-amber-300/40 bg-amber-300/10 text-amber-100'
                      : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {RECIPE_TAKEN_VERSION_LABEL}
                </button>
              </div>
              <div className="mt-3 border-t border-amber-200/10 pt-3 text-xs leading-5 text-amber-50/75">
                <p>{summaryLine}</p>
                <p className="mt-1 font-medium text-amber-100">
                  {showingPurchasedRevision ? 'Purchased version' : 'Latest version'}
                  {' · '}
                  {activeIsFree ? 'Free' : activePriceLabel}
                </p>
              </div>
            </div>
          ) : null}

          {mediaScopeFilter}

          {selectedScopeMediaKey !== null && readingGroups.length > 0 && visibleReadingGroups.length === 0 ? (
            <p className="text-sm text-zinc-400">No items apply to this output.</p>
          ) : null}

          {/* The order both clients read: the creator's cards as they
              arranged them, then the rest by kind, Prompt → References →
              Settings → Notes → Workflow → Files → Links, the creation's own
              references straight after the prompt that names them. An older
              recipe's loose fields read as the same cards. */}
          {visibleReadingGroups.length > 0 ? (
            <div className="space-y-3">
              {visibleReadingGroups.map((group) => renderRecipeGroup(group))}
            </div>
          ) : null}

          {remixIncluded ? (
            // Remix came with it (S1); the post's Remix button is where it is used, or a project's shot.
            <p className="flex items-center gap-2 text-sm leading-7 text-zinc-300">
              <Repeat2 className="h-4 w-4 text-emerald-300" aria-hidden="true" />
              {itemsNameOutputs ? 'Remix included — open a shot to remix it' : 'Remix included — use Remix on this post'}
            </p>
          ) : null}

          {viewerIsOwner ? (
            <p className="border-t border-white/8 pt-4 text-sm leading-6 text-emerald-100/80">
              Owner preview. {isFree ? 'People add this recipe before seeing it.' : 'Buyers must unlock the recipe before seeing it.'}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
