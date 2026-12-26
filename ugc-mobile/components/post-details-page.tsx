import { Copy, Crown, ExternalLink, FileText, Lock, MessageCircle, MoreVertical, Repeat2 } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { AccessibilityInfo, ActivityIndicator, Linking, Pressable, ScrollView, Text, View } from 'react-native';

import { router } from 'expo-router';

import { RemixCreditLine } from '@/components/remix-credit-line';
import { ResourcePrompt } from '@/components/resource-prompt';
import { GenerationOutputs, GenerationReferences } from '@/components/generation-references';
import { PostResourceBundleContent, ResourceRevisionSwitch } from '@/components/post-resource-bundle-content';
import { PostViewCountLine } from '@/components/post-view-count';
import { ResourceAction } from '@/components/resource-action';
import { ResourceKindRow } from '@/components/resource-kind-row';
import { CreatorAvatar, IconButton, iconButtonMenuTrigger, Pill, PrimaryButton, SecondaryButton } from '@/components/ui';
import { ProjectShots } from '@/components/project-shots';
import { SaveHeart } from '@/components/save-heart';
import { ViewerActionsMenu } from '@/components/viewer-actions-menu';
import { NO_SIDE_INSETS, type SideInsets } from '@/lib/app-shell-layout';
import { useAuth } from '@/lib/auth';
import { copyToClipboard } from '@/lib/copy-to-clipboard';
import { creatorProfilePress } from '@/lib/creator-profile-opening';
import { SourceToolLogo } from '@/components/source-tool-logo';
import { describeGenerationSetup, formatGenerationSetupLine } from '@/lib/generation-setup/generation-setup';
import { creationItemLabel, MULTI_CREATION_WORDS, remixWithModelLabel, type PostMediaCreation } from '@/lib/multi-creation-post-policy/multi-creation-post-policy';
import { postCreations } from '@/lib/post-creations';
import { projectOfMedia } from '@/lib/post-project-policy/post-project-policy';
import { formatCompactCount } from '@/lib/home-view-model';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { useReducedMotion } from '@/lib/motion';
import { useIsFocused } from '@/lib/navigation-hooks';
import { PLATFORM_REMIX_WORDS } from '@/lib/platform-remix/platform-remix';
import { getPlatformRemixDetailsLabel, getPlatformRemixDetailsSpoken, platformRemixFor, remixLinkRowOf } from '@/lib/platform-remix-view-model';
import {
  buildGenerationStats,
  buildPostDetailsMeta,
  commentCountLabel,
  getDetailsBackLabel,
  getDetailsPrimaryAction,
  getDetailsTitle,
  getResourceSectionState,
  getUnlockPriceLabel,
  postRemixesLink,
  prepareUnlockedResourcesForDetails,
  type PostDetailsSection,
} from '@/lib/post-details-view-model';
import { BackGlyph, ShareGlyph } from '@/lib/platform-glyphs';
import { formatLockedBundleFacts, formatPostResourceBundleCountSummary } from '@/lib/post-resource-bundle-view-model';
import { accentColor, appTheme, type ToolAccent } from '@/lib/theme';
import type { GenerationShareSourceSurface, ShowcaseMediaItem } from '@/lib/types';
import { useAppTheme } from '@/lib/theme-context';
import { useBundleUnlock } from '@/lib/use-bundle-unlock';
import { answerRemixLinkLead, useRemixLinkLead, useRemixLinkRunning } from '@/lib/remix-link-state';
import { askToLeaveForRemix, openRemixLink, usePlatformRemixPress } from '@/lib/use-platform-remix-press';
import { usePostGenerationSetup } from '@/lib/use-post-generation-setup';
import { usePostRecipe } from '@/lib/use-post-recipe';
import { verticalHitSlop } from '@/lib/hit-target';

/** The creator byline reads as a single line of text; its reach is widened rather than its height. */
const CREATOR_ROW_HEIGHT = 36;

/**
 * A composed title is capped at 100 characters, which is five or six lines of
 * the display face — so this bound never touches one. What it catches is a
 * creation whose "title" is its whole prompt: a fifteen-line script set at 30pt
 * pushed the creator, the facts and every action below the fold, and Layout is
 * explicit that essential information must not be crowded out by a detail that
 * is "available in other parts of the window" — this one is, in full, in the
 * Prompt section directly beneath it.
 */
const DETAILS_TITLE_MAX_LINES = 6;

/** The page's margin at each side, inside the window's own insets. */
const PAGE_MARGIN = 22;

/** A recipe drawn afresh is on the screen by then, and the scroll to a row of it is over by then. */
const RECIPE_DRAWN_MS = 60;
const SCROLL_MS = 350;

/** Menu rows that open this page: left out of its own. */
const DETAILS_PAGE_ACTIONS = ['view-details', 'view-shots'];

/**
 * The details behind a post: who made it, the prompt, the story, and the
 * creator's unlockable resources. One surface, two hosts — the reel's
 * swipe-left page and the text post screen's second page — so it carries its
 * own header and its own way back.
 */
export function PostDetailsPage({
  active,
  authReturnTo,
  bottomInset,
  height,
  hostRendersPostText = false,
  initialSection,
  item,
  mediaInView = null,
  onActionsOpen,
  onBack,
  onComments,
  onCreatorOpen,
  onRecreate,
  remixCreation = null,
  onSave,
  onShare,
  parts = Number.POSITIVE_INFINITY,
  remixLoading,
  saveLoading,
  shareSurface,
  sideInsets = NO_SIDE_INSETS,
  topInset,
  width,
}: {
  active: boolean;
  /**
   * Where "Sign in to unlock" comes back to: the screen this page is on.
   * Without it, sign-in ends on Home and the reader has lost the post.
   */
  authReturnTo?: string;
  bottomInset: number;
  height: number;
  /**
   * True when the host already shows the post's title and body in full — the
   * text post page does. Over the reel, where the details page is the only
   * place the post is named without truncation, it does not.
   */
  hostRendersPostText?: boolean;
  /**
   * The section the page leads with: a card's Read more opens the one holding
   * its previewed text, and a recipe opened from search leads with the
   * creator's resources.
   */
  initialSection?: PostDetailsSection;
  item: ImmersivePreviewItem;
  /** The picture the reader came from: a remix link can be for some of a post's pictures alone. */
  mediaInView?: ShowcaseMediaItem | null;
  onActionsOpen?: () => void;
  onBack?: () => void;
  onComments?: () => void;
  onCreatorOpen?: (item: ImmersivePreviewItem) => void;
  onRecreate: (item: ImmersivePreviewItem) => void;
  /** On a post of several creations: the creation Remix starts from, the one last in view. */
  remixCreation?: PostMediaCreation | null;
  onSave: (item: ImmersivePreviewItem) => void;
  onShare: (item: ImmersivePreviewItem) => void;
  /**
   * How many of the page's parts to draw, top to bottom: the post's facts, then
   * its actions with the prompt and story, then its recipe. The reel builds the
   * page of a slide beside the one in view a part at a time while it rests
   * (lib/reel-slide-build.ts), so no frame builds the whole page; every other
   * host draws it whole.
   */
  parts?: number;
  remixLoading?: boolean;
  saveLoading: boolean;
  /** What a share made on this page counts for, where the item's source does not say: a post's own page. */
  shareSurface?: GenerationShareSourceSurface;
  /**
   * The window's side insets the page spans (W8): its header and text keep
   * clear of them. None where the page stands inside them already (the reel's
   * details panel, which takes the right inset itself).
   */
  sideInsets?: SideInsets;
  topInset: number;
  width: number;
}) {
  const theme = useAppTheme();
  const details = item.details;
  const actionsDrawn = parts >= 2;
  const recipeDrawn = parts >= 3;
  const { api, user } = useAuth();
  const [fileLoadingPath, setFileLoadingPath] = useState<string | null>(null);
  const [resourceError, setResourceError] = useState<string | null>(null);
  // Which bundle the reader switched to the version they unlocked; any other
  // bundle shows its latest.
  const [purchasedRevisionFor, setPurchasedRevisionFor] = useState<string | null>(null);

  const { query: resourceQuery, bundle, unlock } = usePostRecipe(item, active);
  // The creation's settings, under Made with: everyone's to see (owner, 2026-11-03).
  const generationSetup = usePostGenerationSetup(item, active);
  // A project's shots stand on the page itself, each with its own Remix (owner, 2026-12-23).
  const project = projectOfMedia(item.mediaItems);
  // The creations of a post that holds several; none for every other post.
  const creations = project ? [] : postCreations(item.mediaItems);

  const listedPrice = item.resource && item.resource.resourceId === unlock?.resourceId ? item.resource.priceUsdCents ?? null : null;
  const bundleUnlock = useBundleUnlock({
    authReturnTo,
    target: unlock
      ? {
        postId: unlock.postId,
        resourceId: unlock.resourceId,
        accessMode: unlock.accessMode,
        // The list's price until the recipe is read. A purchase always names the price that was
        // asked about: the server then refuses one the creator has changed since, and asks again,
        // where a purchase with no price is charged whatever it costs now (review of #1209).
        priceUsdCents: bundle?.priceUsdCents ?? listedPrice,
        priceLabel: unlock.priceLabel,
      }
      : null,
  });

  // The Remix of media made on another platform: its recipe's link back there (owner, 2026-12-24).
  // Only beside the recipe's own card: with none on the page there is nowhere for it to lead.
  const platformRemix = unlock ? platformRemixFor({ item, media: mediaInView, bundle }) : null;
  const pressRemixLink = usePlatformRemixPress(active ? { id: item.id, media: mediaInView } : null);
  const remixLinkRunning = useRemixLinkRunning(item.id);
  const reducedMotion = useReducedMotion();
  const scrollRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  const recipeRef = useRef<View>(null);
  const linkRowRef = useRef<View>(null);
  const linkAddressRef = useRef<Text>(null);
  // Where a press led in the recipe: its link, or its card where there is none to read yet. `at`
  // makes each press a new one, and draws the recipe afresh, with every picture's items shown: the
  // reader's own filter could be hiding the link they asked for.
  const [recipeLead, setRecipeLead] = useState<{ at: number; url: string | null }>({ at: 0, url: null });
  useEffect(() => {
    if (recipeLead.at === 0) return undefined;
    // The recipe has been drawn afresh, and its new rows are native views a moment after this runs:
    // measured or focused at once, they are not there yet.
    const scrolling = setTimeout(() => {
      const target = linkRowRef.current ?? recipeRef.current;
      if (!target || !contentRef.current) return;
      target.measureLayout(contentRef.current, (_x, y) => {
        scrollRef.current?.scrollTo({ y: Math.max(0, y - appTheme.spacing.panel), animated: !reducedMotion });
      });
    }, RECIPE_DRAWN_MS);
    // The address, once the page is still: the row around it is no element of a screen reader's.
    const focusing = setTimeout(() => {
      if (linkAddressRef.current) AccessibilityInfo.sendAccessibilityEvent(linkAddressRef.current, 'focus');
    }, RECIPE_DRAWN_MS + (reducedMotion ? 0 : SCROLL_MS));
    return () => {
      clearTimeout(scrolling);
      clearTimeout(focusing);
    };
  }, [recipeLead, reducedMotion]);

  const leadToRecipe = (link: { url: string; version: 'current' | 'taken' } | null) => {
    if (link && unlock) setPurchasedRevisionFor(link.version === 'taken' ? unlock.resourceId : null);
    setRecipeLead((last) => ({ at: last.at + 1, url: link?.url ?? null }));
  };
  // The reel, or this page's own ••• row, asks for the link: led to once the recipe is read and drawn.
  const leadAsked = useRemixLinkLead(item.id);
  const isFocused = useIsFocused();
  const recipeRead = Boolean(unlock) && !resourceQuery.isFetching;
  useEffect(() => {
    // By the page in front alone: the same post can be open on a screen under this one.
    if (!leadAsked || !active || !isFocused || !recipeDrawn || !recipeRead) return;
    answerRemixLinkLead(leadAsked);
    leadToRecipe(remixLinkRowOf(platformRemix, bundle));
  });

  const resolveResourceFileUrl = useCallback((storagePath: string) => {
    const postId = item.showcasePostId ?? item.ownerPostId ?? item.id;
    // Inline, so a file the browser can show opens rather than downloads.
    return api.resolvePostResourceFileUrl(postId, storagePath, { disposition: 'inline' });
  }, [api, item.id, item.ownerPostId, item.showcasePostId]);

  const openResourceUrl = useCallback(async (url: string) => {
    setResourceError(null);
    await Linking.openURL(url);
  }, []);

  if (!details) {
    return <View style={{ width, height, backgroundColor: theme.colors.app }} />;
  }

  const sectionState = getResourceSectionState({
    hasUnlock: Boolean(unlock),
    bundle,
    isError: resourceQuery.isError,
  });
  const canAccess = sectionState === 'unlocked';
  const resourceKinds = bundle?.resourceKinds ?? unlock?.resourceKinds ?? [];
  // Sent only when the creator has edited the bundle since this viewer
  // unlocked it; the latest stays the default, as on the web.
  const purchasedRevision = canAccess ? bundle?.purchasedRevision ?? null : null;
  const shownRevision = purchasedRevision && unlock && purchasedRevisionFor === unlock.resourceId
    ? purchasedRevision
    : null;
  const activeResources = shownRevision?.resources ?? bundle?.resources ?? null;
  const prepared = canAccess && activeResources
    ? prepareUnlockedResourcesForDetails(activeResources, { detailsPrompt: details.prompt })
    : null;
  // What the web sells a locked recipe with: its track record and freshness,
  // what it includes, and the creator's own summary of it.
  const lockedFacts = bundle && unlock
    ? formatLockedBundleFacts({
      accessMode: bundle.accessMode ?? unlock.accessMode,
      salesCount: bundle.salesCount,
      freeUnlockCount: bundle.freeUnlockCount,
      updatedAt: bundle.lockedPreview?.updatedAt,
    })
    : '';
  const includesSummary = formatPostResourceBundleCountSummary(bundle?.lockedPreview);
  const lockedSummary = [bundle?.summary, bundle?.previewText, unlock?.previewText]
    .map((text) => text?.trim())
    .find(Boolean) ?? 'The prompt, files and notes behind this result.';

  const copyText = (text: string) => copyToClipboard(text);

  const openResourceFile = async ({ storagePath }: { storagePath: string; title: string; contentType: string | null }) => {
    try {
      setResourceError(null);
      setFileLoadingPath(storagePath);
      const signedUrl = await resolveResourceFileUrl(storagePath);
      await Linking.openURL(signedUrl);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not open this file.';
      setResourceError(message);
    } finally {
      setFileLoadingPath(null);
    }
  };

  const unlockAccent: ToolAccent = unlock?.accessMode === 'free' ? 'workflow' : 'commerce';
  // The hook's price follows a reprice the server reported before the read of
  // the recipe catches up (S3).
  const unlockPriceLabel = bundleUnlock.priceLabel ?? getUnlockPriceLabel(unlock, bundle);
  // A creation post's recipe comes with its Remix (S1). The card says so once,
  // in a pill, where a bare "Remix" kind said it least clearly; only on a post
  // that has a Remix at all, since a legacy recipe on an upload can still
  // carry the stored flag.
  const postRemixes = project !== null || item.availableActions.includes('recreate') || item.availableActions.includes('unlock-remix');
  const includesRemix = postRemixes && Boolean(bundle?.allowRemix ?? unlock?.allowRemix);
  const lockedKinds = includesRemix ? resourceKinds.filter((kind) => kind !== 'remix') : resourceKinds;
  const primaryAction = getDetailsPrimaryAction(item, { canAccess });
  const platformRemixLabel = getPlatformRemixDetailsLabel(platformRemix, item, bundle);
  const pressPlatformRemix = () => {
    if (!platformRemix) return;
    if (platformRemix.kind === 'open') {
      // The button names a platform it knows; any other site is named by the question.
      void (platformRemix.platform ? openRemixLink(platformRemix) : askToLeaveForRemix(platformRemix));
      return;
    }
    if (platformRemix.kind === 'in-recipe') {
      leadToRecipe(platformRemix);
      return;
    }
    if (platformRemix.kind === 'paid-recipe') {
      // To its card, which says what it holds and any shortfall, and the question the card's own
      // button asks: with the card already in view, going to it alone would look like nothing.
      leadToRecipe(null);
      // Unread, the card can say neither the price now nor a refusal: it is read again first.
      if (bundle || !user) bundleUnlock.request();
      else void resourceQuery.refetch();
      return;
    }
    void pressRemixLink({ item, media: mediaInView, bundle }).then((next) => {
      if (!next) return;
      // To sign-in, and back to this page.
      if (next.kind === 'sign-in') bundleUnlock.request();
      else leadToRecipe(next.kind === 'in-recipe' ? next : null);
    });
  };
  const generationStats = buildGenerationStats(details.generationInfo ?? null);
  // A failed run's reason, as its settlement stored it; the web's failed card prints the same line.
  const failureReason = details.generationInfo?.failureReason?.trim() || null;
  // The slide shows a run's first file, which is all the library sends; a run
  // of several lists every one under its facts.
  const outputCount = details.generationInfo?.outputCount ?? 0;
  // The Comments button, where the post takes comments and the page can open them. It carries
  // the count, so the line under the title leaves it out.
  const openComments = item.canComment ? onComments : undefined;
  // The remix count opens the post's remixes (owner, 2026-11-05), so the line leaves it out.
  const remixesLink = postRemixesLink(item);
  const meta = buildPostDetailsMeta(item, undefined, {
    commentsOnButton: Boolean(openComments),
    remixesOnLink: Boolean(remixesLink),
  });
  const canOpenCreator = Boolean(onCreatorOpen && item.creatorUsername);
  const commentCount = Math.max(0, item.commentCount ?? 0);
  // A text post derives both `prompt` and `body` from the same paragraph, so
  // showing the caption after the host already printed it prints it twice.
  const captionText = hostRendersPostText
    && normalizeComparable(details.body) === normalizeComparable(item.displayText)
    ? ''
    : details.body;

  // Most posts carry no unlock. A card announcing that absence is the page
  // telling the reader about something that is not there.
  const recipeCard = unlock && sectionState !== 'none' ? (
    sectionState === 'unlocked' ? (
      <View style={{ gap: 12 }}>
        <ResourcesHeading
          pills={[
            // The creator reads their own recipe by owning it, not by
            // having unlocked it; the web panel says so too.
            { label: bundle?.viewerIsOwner ? 'Owner access' : 'Unlocked', accent: 'workflow' },
            ...(prepared?.hasRemixAccess && postRemixes ? [{ label: 'Remix included', accent: 'primary' as ToolAccent }] : []),
          ]}
        />
        {purchasedRevision ? (
          <View style={{ gap: 8 }}>
            <Text style={{ color: theme.colors.muted, ...appTheme.type.bodySm }}>
              The creator has updated this recipe since you bought it. You can read either version.
            </Text>
            <ResourceRevisionSwitch
              selected={shownRevision ? 'purchased' : 'latest'}
              onSelect={(revision) => setPurchasedRevisionFor(revision === 'purchased' ? unlock.resourceId : null)}
            />
          </View>
        ) : null}
        {prepared && !prepared.isEmpty ? (
          <PostResourceBundleContent
            fileLoadingPath={fileLoadingPath}
            itemsNameOutputs={project !== null}
            key={recipeLead.at}
            linkRow={recipeLead.url ? { url: recipeLead.url, ref: linkRowRef, addressRef: linkAddressRef } : null}
            mediaItems={shownRevision?.mediaItems ?? item.mediaItems}
            onCopy={copyText}
            onError={setResourceError}
            onOpenFile={openResourceFile}
            onOpenUrl={openResourceUrl}
            readStills={active}
            resolveFileUrl={resolveResourceFileUrl}
            resources={prepared.resources}
          />
        ) : null}
        {resourceError ? <ErrorText message={resourceError} /> : null}
      </View>
    ) : (
      <View style={{ borderRadius: appTheme.radii.xl, borderCurve: 'continuous', borderWidth: 1, borderColor: `${accentColor(unlockAccent, theme.colors)}55`, backgroundColor: theme.colors.surface, padding: appTheme.spacing.card, gap: appTheme.spacing.gap }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
          <View style={{ flex: 1, gap: 5 }}>
            <Text style={{ color: theme.colors.text, ...appTheme.type.cardTitle, fontWeight: '800' }}>Recipe</Text>
            {lockedFacts ? (
              <Text style={{ color: theme.colors.muted, ...appTheme.type.caption }}>{lockedFacts}</Text>
            ) : null}
            <Text style={{ color: theme.colors.muted, ...appTheme.type.bodySm }}>{lockedSummary}</Text>
          </View>
          {unlockPriceLabel || includesRemix ? (
            <View style={{ alignItems: 'flex-end', gap: 6 }}>
              {unlockPriceLabel ? <Pill label={unlockPriceLabel} accent={unlockAccent} /> : null}
              {includesRemix ? <Pill label="Remix included" accent="primary" /> : null}
            </View>
          ) : null}
        </View>
        <ResourceKindRow kinds={lockedKinds} on="surface" />
        {includesSummary ? (
          <Text style={{ color: theme.colors.muted, ...appTheme.type.caption }}>{`Includes ${includesSummary}`}</Text>
        ) : null}
        {sectionState === 'loading' ? (
          <ActivityIndicator color={theme.colors.primary} />
        ) : sectionState === 'error' ? (
          <View style={{ gap: 10 }}>
            <ErrorText message={resourceQuery.error instanceof Error ? resourceQuery.error.message : 'Could not load this recipe.'} />
            <SecondaryButton label="Try again" icon={FileText} onPress={() => void resourceQuery.refetch()} />
          </View>
        ) : (
          <>
            <PostResourceBundleContent
              itemsNameOutputs={project !== null}
              lockedPreview={bundle?.lockedPreview}
              mediaItems={item.mediaItems}
              resources={null}
            />
            <View style={{ gap: 10 }}>
              {/* Free is one tap; a paid unlock asks first, and is not
                  offered while the known balance is short of it
                  (`useBundleUnlock`). */}
              <PrimaryButton
                disabled={bundleUnlock.shortfall > 0}
                label={!user ? 'Sign in to unlock' : unlock.accessMode === 'free' ? 'Get free recipe' : unlockPriceLabel ? `Unlock for ${unlockPriceLabel}` : 'Unlock with credits'}
                icon={Lock}
                loading={bundleUnlock.isPending}
                onPress={bundleUnlock.request}
              />
              {bundleUnlock.shortfallMessage ? (
                <Text style={{ color: theme.semantic.warning.foreground, ...appTheme.type.label }}>
                  {bundleUnlock.shortfallMessage}
                </Text>
              ) : null}
              {bundleUnlock.offersCredits ? (
                <SecondaryButton label="Get credits" icon={Crown} onPress={bundleUnlock.goToCredits} />
              ) : null}
              {bundleUnlock.error ? <ErrorText message={bundleUnlock.error} /> : null}
            </View>
          </>
        )}
      </View>
    )
  ) : null;
  const resourcesCard = recipeCard ? <View ref={recipeRef} collapsable={false}>{recipeCard}</View> : null;
  // A recipe opened from search leads with the card it was opened for, under
  // the post's name, as the web search lands on the post's `#recipe`; any
  // other way in keeps the card where the page closes.
  const resourcesLead = initialSection === 'resources';

  return (
    <View style={{ width, height, backgroundColor: theme.colors.app }}>
      <DetailsHeader
        backLabel={getDetailsBackLabel(item)}
        item={item}
        onActionsOpen={onActionsOpen}
        onBack={onBack}
        sideInsets={sideInsets}
        title={getDetailsTitle(item)}
        topInset={topInset}
      />
      <ScrollView
        ref={scrollRef}
        innerViewRef={contentRef as RefObject<View>}
        keyboardShouldPersistTaps="never"
        contentContainerStyle={{
          paddingTop: 8,
          paddingBottom: bottomInset + 36,
          paddingLeft: PAGE_MARGIN + sideInsets.left,
          paddingRight: PAGE_MARGIN + sideInsets.right,
          gap: appTheme.spacing.panel,
        }}
        showsVerticalScrollIndicator={false}
      >
        <View style={{ gap: 10 }}>
          {hostRendersPostText ? null : (
            <Text
              numberOfLines={DETAILS_TITLE_MAX_LINES}
              selectable
              style={{ color: theme.colors.text, ...appTheme.type.pageTitle, fontWeight: '800' }}
            >
              {details.title}
            </Text>
          )}
          {/* Labelled in both states: Android never clears a label that goes
              back to undefined, so "Open …" would outlive the link. */}
          <Pressable
            accessibilityRole={canOpenCreator ? 'button' : undefined}
            accessibilityLabel={canOpenCreator
              ? `Open ${meta.creatorLabel} profile`
              : [meta.creatorLabel, meta.timeLabel].filter(Boolean).join(' · ')}
            disabled={!canOpenCreator}
            // Their page is read once the finger has rested here (`creatorProfilePress`).
            {...creatorProfilePress(item.creatorUsername, () => onCreatorOpen?.(item))}
            hitSlop={verticalHitSlop(CREATOR_ROW_HEIGHT)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 9,
              minHeight: CREATOR_ROW_HEIGHT,
              alignSelf: 'flex-start',
              opacity: pressed ? appTheme.opacity.pressed : 1,
            })}
          >
            <CreatorAvatar name={meta.creatorLabel} uri={details.creatorAvatar} size={28} />
            <Text numberOfLines={1} style={{ color: theme.colors.text, ...appTheme.type.bodySm, fontWeight: '800' }}>
              {meta.creatorLabel}
            </Text>
            {meta.timeLabel ? (
              <Text style={{ color: theme.colors.faint, ...appTheme.type.bodySm }}>
                {`· ${meta.timeLabel}`}
              </Text>
            ) : null}
          </Pressable>
          {/* A remix names what it remixed, automatically (owner, 2026-11-05). */}
          <RemixCreditLine
            remixCredit={details.remixCredit}
            numberOfLines={2}
            onOpenPost={(postId) => router.push(`/post/${encodeURIComponent(postId)}` as never)}
            onOpenCreator={(username) => router.push(`/creators/${encodeURIComponent(username)}` as never)}
          />
          {/* "Image · Made with Z-Image", and at the end of that line the post's
              views. This page is where the app keeps them: the reel's rail gave
              them up to stop taking half the screen, as the web's phone rail
              already had (`ShowcaseReelViewer`, which puts them in the details
              header there). Every other surface — a Home card's actions, a
              profile tile, a creator's total — is unchanged. */}
          {meta.metaParts.length > 0 || item.viewLabels ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: appTheme.spacing.compact }}>
              {meta.metaParts.length > 0 ? (
                <Text style={{ color: theme.colors.muted, ...appTheme.type.bodySm, flexShrink: 1 }}>
                  {meta.metaParts.join(' · ')}
                </Text>
              ) : null}
              <PostViewCountLine labels={item.viewLabels} style={{ marginLeft: 'auto' }} />
            </View>
          ) : null}
          {remixesLink ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={remixesLink.label}
              accessibilityHint="Opens the remixes posted from this post"
              onPress={() => router.push(remixesLink.href as never)}
              hitSlop={verticalHitSlop(appTheme.type.bodySm.lineHeight)}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                alignSelf: 'flex-start',
                opacity: pressed ? appTheme.opacity.pressed : 1,
              })}
            >
              <Repeat2 size={appTheme.icon.sm} color={theme.colors.text} />
              <Text style={{ color: theme.colors.text, ...appTheme.type.bodySm, fontWeight: '700' }}>
                {remixesLink.label}
              </Text>
            </Pressable>
          ) : null}
          {/* "9:16 · 1K · JPG", in the web post page's words; VoiceOver names each value. */}
          {generationSetup.entries.length > 0 ? (
            <Text
              accessibilityLabel={describeGenerationSetup(generationSetup.entries)}
              style={{ color: theme.colors.muted, ...appTheme.type.bodySm }}
            >
              {formatGenerationSetupLine(generationSetup.entries)}
            </Text>
          ) : generationSetup.pending ? (
            // The line's place, held while the post's read brings it, so nothing under it moves as it lands.
            <Text
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={{ color: theme.colors.muted, ...appTheme.type.bodySm }}
            >
              {' '}
            </Text>
          ) : null}
          {/* A post of several creations (owner, 2026-12-22): each one's model, the settings its
              creator chose and what the run cost, in the post's order, as the web post page's
              rail and line say them. */}
          {creations.length > 0 ? (
            <View style={{ gap: 10, paddingTop: 4 }}>
              <Text
                accessibilityRole="header"
                style={{ color: theme.colors.muted, ...appTheme.type.caption, textTransform: 'uppercase' }}
              >
                {MULTI_CREATION_WORDS.rail}
              </Text>
              {creations.map((creation, index) => {
                const label = creationItemLabel(creation);
                // The one the reader came from, which is the one the button below would remix.
                const inView = remixCreation?.generationId === creation.generationId;
                return (
                  <View
                    key={creation.generationId}
                    accessible
                    accessibilityLabel={`${index + 1}. ${label.spoken}${inView ? `, ${MULTI_CREATION_WORDS.inView.toLowerCase()}` : ''}`}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}
                  >
                    <SourceToolLogo label={label.name} size={24} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={{ color: theme.colors.text, ...appTheme.type.bodySm, fontWeight: '800' }}>
                        {label.name}
                      </Text>
                      {label.detail ? (
                        <Text style={{ color: theme.colors.muted, ...appTheme.type.caption, fontVariant: ['tabular-nums'] }}>
                          {label.detail}
                        </Text>
                      ) : null}
                    </View>
                    {inView ? (
                      <Text style={{ color: theme.colors.primary, ...appTheme.type.caption, fontWeight: '800' }}>
                        {MULTI_CREATION_WORDS.inView}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
          ) : null}
        </View>
        {resourcesLead && recipeDrawn ? resourcesCard : null}

        {/* A creation's production facts are real information; a post's
            "0 saves · 0 remixes · Showcase" was not.
            Cost used to be the fallback for a missing duration, so a video —
            the expensive kind — never showed what it had cost. Each fact now
            takes its own tile, and the row wraps rather than squeezing three
            of them into a phone's width. */}
        {generationStats.length > 0 ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {generationStats.map((stat) => (
              <DetailStat key={stat.label} label={stat.label} value={stat.value} />
            ))}
          </View>
        ) : null}

        {active && user && item.sourceType === 'generation' && item.generationId && outputCount > 1 ? (
          <GenerationOutputs key={`${user.id}:${item.generationId}`} generationId={item.generationId} count={outputCount} />
        ) : null}

        {failureReason ? (
          <DetailSection title="Why it failed">
            <Text style={{ color: theme.colors.textSecondary, ...appTheme.type.body }}>{failureReason}</Text>
          </DetailSection>
        ) : null}

        {/* The one thing to do leads on its own line; the things to do with
            it share the next. Four pills in a flow wrap left the last one
            orphaned on a row of its own. */}
        {actionsDrawn ? (
        <View style={{ gap: 10 }}>
          {platformRemix && platformRemixLabel ? (
            <PrimaryButton
              label={platformRemixLabel}
              accessibilityLabel={remixLinkRunning && platformRemix.kind === 'free-recipe'
                ? PLATFORM_REMIX_WORDS.takingRecipe
                : getPlatformRemixDetailsSpoken(platformRemix, item, bundle)}
              icon={Repeat2}
              trailingIcon={platformRemix.kind === 'open' ? ExternalLink : undefined}
              // Until the recipe is read the button can say neither where it goes nor what a paid
              // one costs now; a read that failed is made again by the press.
              loading={remixLinkRunning || (!bundle && resourceQuery.isFetching && platformRemix.kind !== 'free-recipe')}
              loadingLabel={remixLinkRunning && platformRemix.kind === 'free-recipe' ? PLATFORM_REMIX_WORDS.takingRecipe : undefined}
              onPress={pressPlatformRemix}
            />
          ) : primaryAction ? (
            <PrimaryButton
              // On a post of several creations, the one Remix starts from is named.
              label={remixCreation && primaryAction.label === 'Remix' ? remixWithModelLabel(remixCreation.modelLabel) : primaryAction.label}
              icon={Repeat2}
              loading={remixLoading}
              onPress={() => void onRecreate(item)}
            />
          ) : null}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {/* A post shared by link takes no saves, so Save is left out as on every other surface
                (an old save keeps `canSave`, so Saved still takes it back); the buttons left share
                the row evenly, as they do without Comments. */}
            {item.canSave ? (
              <SecondaryButton
                label={item.isSaved ? 'Saved' : 'Save'}
                icon={<SaveHeart saved={item.isSaved} size={appTheme.icon.sm} />}
                loading={saveLoading}
                onPress={() => onSave(item)}
                style={{ flex: 1 }}
              />
            ) : null}
            <SecondaryButton
              disabled={!item.canShare}
              label="Share"
              icon={ShareGlyph}
              onPress={() => void onShare(item)}
              style={{ flex: 1 }}
            />
            {openComments ? (
              <SecondaryButton
                accessibilityLabel="Comments"
                // The count is the label's text, which the label above replaces for a screen reader. Never
                // undefined: Android keeps a value set back to undefined (hig-accessibility-label-states).
                accessibilityValue={{ text: commentCount > 0 ? commentCountLabel(commentCount) : '' }}
                // With none yet the glyph stands alone: "Comment" in a third of a phone's width
                // left no room for the word beside its glyph.
                label={commentCount > 0 ? formatCompactCount(commentCount) : ''}
                icon={MessageCircle}
                onPress={openComments}
                style={{ flex: 1 }}
              />
            ) : null}
          </View>
        </View>
        ) : null}

        {actionsDrawn && project ? (
          <ProjectShots active={active} item={item} shareSurface={shareSurface} width={width - PAGE_MARGIN * 2 - sideInsets.left - sideInsets.right} />
        ) : null}

        {actionsDrawn && initialSection === 'story' && captionText ? (
          <DetailSection title="Story">
            <CopyableText text={captionText} onCopy={copyText} />
          </DetailSection>
        ) : null}

        {actionsDrawn ? (
          <DetailSection title="Prompt">
            {details.prompt ? (
              <ResourcePrompt text={details.prompt} onCopy={copyText} initiallyExpanded={initialSection === 'prompt'} />
            ) : null}
          </DetailSection>
        ) : null}

        {actionsDrawn ? (
          <DetailSection title="Story">
            {initialSection !== 'story' && captionText ? (
              <CopyableText text={captionText} onCopy={copyText} />
            ) : null}
          </DetailSection>
        ) : null}

        {recipeDrawn && active && user && item.sourceType === 'generation' && item.generationId ? (
          <GenerationReferences key={`${user.id}:${item.generationId}`} generationId={item.generationId} />
        ) : null}

        {resourcesLead || !recipeDrawn ? null : resourcesCard}
      </ScrollView>
    </View>
  );
}

/**
 * The page's own chrome. Back here returns to the media (or the post), never
 * out of the screen — that is the host's arrow, which steps aside while this
 * page is showing. Opaque, so content scrolling under it stays legible.
 */
function DetailsHeader({
  backLabel,
  item,
  onActionsOpen,
  onBack,
  sideInsets,
  title,
  topInset,
}: {
  backLabel: string;
  item: ImmersivePreviewItem;
  /**
   * Opens the actions sheet where native menus are missing; elsewhere the ⋮
   * opens the item's native menu (`components/viewer-actions-menu.tsx`).
   */
  onActionsOpen?: () => void;
  onBack?: () => void;
  sideInsets: SideInsets;
  title: string;
  topInset: number;
}) {
  const theme = useAppTheme();
  return (
    <View
      style={{
        paddingTop: topInset + 4,
        paddingBottom: 6,
        paddingLeft: 12 + sideInsets.left,
        paddingRight: 12 + sideInsets.right,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        backgroundColor: theme.colors.app,
      }}
    >
      {onBack ? (
        <IconButton icon={BackGlyph} label={backLabel} onPress={onBack} />
      ) : (
        <View style={{ width: appTheme.touch.default, height: appTheme.touch.default }} />
      )}
      <Text numberOfLines={1} style={{ flex: 1, textAlign: 'center', color: theme.colors.text, ...appTheme.type.cardTitle, fontWeight: '800' }}>
        {title}
      </Text>
      {onActionsOpen ? (
        <ViewerActionsMenu
          item={item}
          excludeActions={DETAILS_PAGE_ACTIONS}
          accessibilityLabel="More options"
          trigger={iconButtonMenuTrigger(theme.colors)}
          onFallbackPress={onActionsOpen}
          renderButton={(onPress) => (
            <IconButton icon={MoreVertical} label="More options" onPress={onPress} />
          )}
        />
      ) : (
        <View style={{ width: appTheme.touch.default, height: appTheme.touch.default }} />
      )}
    </View>
  );
}


function ResourcesHeading({ pills }: { pills: Array<{ label: string; accent: ToolAccent }> }) {
  const theme = useAppTheme();
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: theme.colors.text, ...appTheme.type.cardTitle, fontWeight: '800' }}>
        Recipe
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        {pills.map((pill) => <Pill key={pill.label} label={pill.label} accent={pill.accent} />)}
      </View>
    </View>
  );
}

function ErrorText({ message }: { message: string }) {
  const theme = useAppTheme();
  return (
    <Text selectable style={{ color: theme.semantic.danger.foreground, ...appTheme.type.label }}>
      {message}
    </Text>
  );
}

function DetailStat({ label, value }: { label: string; value: string }) {
  const theme = useAppTheme();
  return (
    <View style={{ flexGrow: 1, flexBasis: 148, borderRadius: appTheme.radii.md, borderCurve: 'continuous', backgroundColor: theme.colors.surfaceStrong, padding: appTheme.spacing.gap, gap: 4 }}>
      <Text numberOfLines={1} style={{ color: theme.colors.muted, ...appTheme.type.caption, textTransform: 'uppercase' }}>{label}</Text>
      <Text numberOfLines={1} style={{ color: theme.colors.text, ...appTheme.type.bodySm, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{value}</Text>
    </View>
  );
}

/**
 * A section only exists when it has something to say. A heading over
 * "No prompt provided" is a label for an absence — it costs a line of the
 * reader's attention to tell them nothing.
 */
function DetailSection({ title, children }: { title: string; children: React.ReactNode }) {
  const theme = useAppTheme();
  if (!children) return null;

  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: theme.colors.text, ...appTheme.type.cardTitle, fontWeight: '800' }}>{title}</Text>
      {children}
    </View>
  );
}

function normalizeComparable(value: string) {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function CopyableText({ text, onCopy }: { text: string; onCopy: (text: string) => Promise<void> }) {
  const theme = useAppTheme();
  return (
    <View style={{ borderRadius: appTheme.radii.md, borderCurve: 'continuous', backgroundColor: theme.colors.surface, padding: appTheme.spacing.gap, gap: appTheme.spacing.gap }}>
      <Text selectable style={{ color: theme.colors.textSecondary, ...appTheme.type.bodySm }}>{text}</Text>
      <View style={{ flexDirection: 'row' }}>
        <ResourceAction
          confirmLabel="Copied"
          icon={<Copy size={appTheme.icon.xs} color={theme.colors.success} />}
          label="Copy"
          onPress={() => onCopy(text)}
        />
      </View>
    </View>
  );
}

