import { useIsFocused } from '@/lib/navigation-hooks';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { AudioLines, ChevronRight, ImageIcon, Play, Rocket, Type } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';

import { StableMediaImage } from '@/components/media-preview';
import { SkeletonBone } from '@/components/skeleton';
import { AppText, Card, PrimaryButton, SecondaryButton } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { hexWithAlpha } from '@/lib/eased-fade';
import { getGenerationKind, getGenerationLabel } from '@/lib/generation-media';
import { MIN_HIT_TARGET_PT } from '@/lib/hit-target';
import {
  HOME_RAIL_RECENT_LIMIT,
  homeRailBlocks,
  homeRailModelHref,
  homeRailModels,
  homeRailWorkspace,
  type HomeRailBlock,
  type HomeRailModels,
  type HomeRailWorkspace,
} from '@/lib/home-context-rail-view-model';
import { useHomeRailModels } from '@/lib/home-rail-models';
import { immersiveViewerHref, profileMediaFeedHref } from '@/lib/immersive-preview-view-model';
import { openSignUpSheet, signUpNeededToCreate } from '@/lib/join-navigation';
import type { ModelCatalogKind, ModelCatalogSummary } from '@/lib/model-catalog/protocol';
import { refreshProfileLibraryHead } from '@/lib/profile-library-head';
import {
  flattenProfileGenerationPages,
  formatRenderingStartedLabel,
  isQueuedCreationStatus,
  profileGenerationsQueryOptions,
} from '@/lib/profile-media-query';
import { PROFILE_GALLERY_ASPECT_RATIO, PROFILE_GALLERY_GAP, profileGridLayout } from '@/lib/profile-grid-layout';
import { profileTileImage, type ProfileMediaCard } from '@/lib/profile-view-model';
import { HOME_CONTEXT_RAIL_WIDTH } from '@/lib/readable-column';
import { accentColor, appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import type { GenerationListItem } from '@/lib/types';
import { useActiveGenerationCount } from '@/lib/use-active-generations';
import { useProfileMediaRevalidation } from '@/lib/use-profile-media-revalidation';
import { useWelcomeOfferCredits } from '@/lib/welcome-offer';
import { welcomeCreditsLabel, welcomeSignInLabel } from '@/lib/welcome-popup-policy/welcome-offer';

/**
 * Home's context rail (W2 of the foldables and tablets plan): beside Home's
 * column where the frame holds two panes (`homePanes` in
 * `lib/readable-column.ts`), as the web's rail stands beside its feed. A pane of
 * its own: it scrolls by itself and stays in view while the feed scrolls, and
 * the feed's scroll, pull to refresh and scroll-to-top stay the column's.
 *
 * It reads only what the app already loads (`lib/home-context-rail-view-model.ts`
 * says what each block shows): Profile's Creations library through Profile's own
 * query and cache, and the creators' model catalog as the phone stored it
 * (`lib/home-rail-models.ts`). Home mounts it only in two panes, so a phone never
 * runs its readers.
 */

const CARD_PADDING = appTheme.spacing.card;
/** The cards' inner width: the rail, less each card's hairline and padding. */
const CARD_INNER_WIDTH = HOME_CONTEXT_RAIL_WIDTH - 2 - CARD_PADDING * 2;
/**
 * Profile's grid in small, the grid a tile opens onto: its columns are what
 * Profile's rule gives a page the card's width (`profileGridLayout`). The card
 * is narrower than any phone in every window the rail is drawn in, so its class
 * is a phone's, named here rather than read from the width, and its grid is a
 * phone's three. The tiles share the card's width.
 */
const TILE_COLUMNS = profileGridLayout(CARD_INNER_WIDTH, 'compact').columns;
const TILE_WIDTH = Math.floor((CARD_INNER_WIDTH - PROFILE_GALLERY_GAP * (TILE_COLUMNS - 1)) / TILE_COLUMNS);
const TILE_HEIGHT = Math.round(TILE_WIDTH / PROFILE_GALLERY_ASPECT_RATIO);
const MODEL_ROW_HEIGHT = 56;

const KIND_LABELS: Record<ModelCatalogKind, string> = { image: 'Image', video: 'Video', motion: 'Motion' };
const KIND_ICONS = { image: ImageIcon, video: Play, motion: Rocket } as const;

/** The rail's name, said with its first heading where a reader enters it after the feed. */
export const HOME_CONTEXT_RAIL_LABEL = 'Beside the feed';

function openCreations() {
  router.push({ pathname: '/profile', params: { tab: 'Creations' } } as never);
}

export function HomeContextRail({
  topInset,
  bottomPadding,
  onDrawnChange,
  onListsRunsChange,
}: {
  /** Where the column's content starts: the rail's first card lines up with the top bar. */
  topInset: number;
  /** The room the column keeps at its foot, above the navigation. */
  bottomPadding: number;
  /** Whether the rail has a block to draw: with none Home centres its column as in one pane. */
  onDrawnChange: (drawn: boolean) => void;
  /**
   * Whether the rail lists running runs: until it does (its library loading,
   * failed, or read before the run began) Home's shelf keeps its renders line.
   */
  onListsRunsChange: (listsRuns: boolean) => void;
}) {
  const { user, isGuest, identityUserId, api, credits } = useAuth();
  const welcomeCredits = useWelcomeOfferCredits();
  const queryClient = useQueryClient();
  const isFocused = useIsFocused();
  // Profile's library owner (`profile-dashboard.tsx`): the account's, or a
  // guest's own creations, which Profile lists too.
  const ownerId = user?.id ?? (isGuest ? identityUserId ?? undefined : undefined);
  // Profile's query, under its key: a library Profile has read is drawn from
  // its cache, and one read here is there when Profile opens.
  const library = useInfiniteQuery({
    ...profileGenerationsQueryOptions(api, ownerId),
    enabled: Boolean(ownerId),
  });
  const items = useMemo(
    () => (library.data ? flattenProfileGenerationPages(library.data.pages) : undefined),
    [library.data]
  );
  const workspace = homeRailWorkspace({ ownerId, items, isError: library.isError });
  const catalog = useHomeRailModels(api, isFocused);
  const models = homeRailModels(catalog);
  const blocks = homeRailBlocks({
    signUp: signUpNeededToCreate({ credits, hasUser: Boolean(user) }),
    workspace,
    models,
  });

  // The library's first page again, merged, as Profile refreshes it: on the
  // screen gaining focus and the app coming back, spaced by Profile's gate.
  const refreshHead = useCallback(
    () => refreshProfileLibraryHead({ api, queryClient, userId: ownerId, library: 'Creations' }),
    [api, ownerId, queryClient]
  );
  useProfileMediaRevalidation({
    enabled: isFocused && Boolean(ownerId),
    scope: 'Creations',
    hasData: Boolean(library.data),
    isFetching: library.isFetching,
    isStale: library.isStale,
    refresh: refreshHead,
  });
  // A run started or ended: the count Home and the tab bar already read
  // (`useActiveGenerationCount`) changed, so the running rows and the newest
  // creations are read again. The count polls only while a run works.
  const activeCount = useActiveGenerationCount();
  const countSeen = useRef(activeCount);
  const hasLibrary = Boolean(library.data);
  useEffect(() => {
    if (countSeen.current === activeCount) return;
    countSeen.current = activeCount;
    if (hasLibrary) void refreshHead().catch(() => undefined);
  }, [activeCount, hasLibrary, refreshHead]);

  const drawn = blocks.length > 0;
  useEffect(() => {
    onDrawnChange(drawn);
  }, [drawn, onDrawnChange]);
  const listsRuns = workspace.state === 'ready' && workspace.running.length > 0;
  useEffect(() => {
    onListsRunsChange(listsRuns);
  }, [listsRuns, onListsRunsChange]);

  if (!drawn) return null;
  return (
    <HomeContextRailView
      blocks={blocks}
      workspace={workspace}
      models={models}
      welcomeCredits={welcomeCredits}
      // Times on the running rows are as of the page they came from, as on
      // Profile's strip: a clock read in render would be kept by the compiler.
      asOf={library.dataUpdatedAt}
      topInset={topInset}
      bottomPadding={bottomPadding}
      onRetryWorkspace={() => void library.refetch()}
      onRetryModels={catalog.retry}
    />
  );
}

export function HomeContextRailView({
  blocks,
  workspace,
  models,
  welcomeCredits,
  asOf,
  topInset,
  bottomPadding,
  onRetryWorkspace,
  onRetryModels,
}: {
  blocks: HomeRailBlock[];
  workspace: HomeRailWorkspace;
  models: HomeRailModels;
  /** The credits signing up is promised to give, or null for no promise. */
  welcomeCredits: number | null;
  asOf: number;
  topInset: number;
  bottomPadding: number;
  onRetryWorkspace: () => void;
  onRetryModels: () => void;
}) {
  const theme = useAppTheme();
  return (
    <ScrollView
      testID="home-context-rail"
      // No label here: React Native gives `region` no trait on iOS, VoiceOver
      // speaks no label of a view that is not an element, and on Android a
      // labelled scroll view is one more stop. The rail's name is said with its
      // first heading instead (`spokenTitle`).
      // The status bar's tap scrolls the feed (iOS takes the one scroll view that asks).
      scrollsToTop={false}
      // The default written out, as Home's list writes it: neither pane holds a field.
      keyboardShouldPersistTaps="never"
      showsVerticalScrollIndicator={false}
      contentInsetAdjustmentBehavior="never"
      // The top bar's row starts 10 under the column's top inset (Home's list header).
      contentContainerStyle={{ paddingTop: topInset + 10, paddingBottom: bottomPadding, gap: appTheme.spacing.screen }}
      // The page's own colour, over nothing but the list's empty side (its rows
      // and footers keep to the column). On Android the gesture handler finds a
      // touch's handler by its own walk, which passes a view with no handler and
      // no background on to what lies under it: a drag from the rail's blank
      // space, or a gap between its cards, pulled the feed's refresh. A
      // background makes the rail the touch's view, so its drag is its own.
      style={{ flex: 1, backgroundColor: theme.colors.background }}
    >
      {blocks.map((block, index) => {
        const first = index === 0;
        if (block === 'sign-up') return <SignUpCard key={block} first={first} welcomeCredits={welcomeCredits} />;
        if (block === 'workspace') return <WorkspaceCard key={block} first={first} workspace={workspace} asOf={asOf} onRetry={onRetryWorkspace} />;
        return <ModelsCard key={block} first={first} models={models} onRetry={onRetryModels} />;
      })}
    </ScrollView>
  );
}

/**
 * What a screen reader says for a block's heading: the first one carries the
 * rail's name, so it is said where a reader enters the rail (after the feed in
 * reading order) and with the heading a reader's rotor lands on.
 */
function spokenTitle(title: string, first: boolean) {
  return first ? `${HOME_CONTEXT_RAIL_LABEL}, ${title}` : undefined;
}

/**
 * The ask Home's top bar makes of a visitor with nothing to spend, moved here
 * beside the feed: the same rule (`signUpNeededToCreate`), the same promise
 * (`lib/welcome-offer.ts`) and the same sheet.
 */
function SignUpCard({ first, welcomeCredits }: { first: boolean; welcomeCredits: number | null }) {
  const title = welcomeCredits === null ? 'Sign in to create' : `Join free and get ${welcomeCreditsLabel(welcomeCredits)}`;
  return (
    <Card>
      <AppText heading variant="cardTitle" accessibilityLabel={spokenTitle(title, first)}>
        {title}
      </AppText>
      <AppText variant="bodySm" color="muted">
        Make images, videos and motion clips, follow your renders as they finish, and keep everything you make in one place.
      </AppText>
      <PrimaryButton
        label="Sign in"
        accessibilityLabel={welcomeSignInLabel(welcomeCredits)}
        onPress={() => openSignUpSheet(router, '/(tabs)')}
      />
    </Card>
  );
}

/**
 * A block's title, with its See all on the same line. The row is 44pt tall, so
 * See all's own box is (a slop reaches no further than the parent's bounds on
 * Android), and it gives the extra back in its margins: in the card it takes the
 * title's line, so every block's title sits at its card's top as the sign-up
 * card's does. The 10pt it reaches each side stay inside the card's padding
 * above and its gap below.
 */
const HEADING_ROW_MARGIN = -(MIN_HIT_TARGET_PT - appTheme.type.cardTitle.lineHeight) / 2;

function BlockHeading({ title, first, action }: { title: string; first: boolean; action?: { label: string; hint: string; onPress: () => void } }) {
  const theme = useAppTheme();
  return (
    <View
      style={{
        minHeight: MIN_HIT_TARGET_PT,
        marginVertical: HEADING_ROW_MARGIN,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: appTheme.spacing.compact,
      }}
    >
      <AppText heading variant="cardTitle" numberOfLines={1} accessibilityLabel={spokenTitle(title, first)} style={{ flexShrink: 1 }}>
        {title}
      </AppText>
      {action ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action.label}
          accessibilityHint={action.hint}
          onPress={action.onPress}
          style={({ pressed }) => ({
            alignSelf: 'stretch',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 2,
            paddingLeft: appTheme.spacing.compact,
            opacity: pressed ? appTheme.opacity.pressed : 1,
          })}
        >
          <AppText variant="label" color="muted">{action.label}</AppText>
          <ChevronRight size={appTheme.icon.sm} color={theme.colors.muted} />
        </Pressable>
      ) : null}
    </View>
  );
}

function BlockError({ body, onRetry }: { body: string; onRetry: () => void }) {
  return (
    <View style={{ gap: appTheme.spacing.gap }}>
      <AppText variant="bodySm" color="muted">{body}</AppText>
      <SecondaryButton label="Try again" onPress={onRetry} />
    </View>
  );
}

/** The creator's own work: runs still rendering, then the newest creations. Each opens what it opens on Profile. */
function WorkspaceCard({ first, workspace, asOf, onRetry }: { first: boolean; workspace: HomeRailWorkspace; asOf: number; onRetry: () => void }) {
  return (
    <Card>
      <BlockHeading
        title="Your creations"
        first={first}
        action={workspace.state === 'ready'
          ? { label: 'See all', hint: 'Opens your creations', onPress: openCreations }
          : undefined}
      />
      {workspace.state === 'loading' ? (
        <View accessibilityRole="progressbar" accessibilityLabel="Loading your creations" style={{ gap: PROFILE_GALLERY_GAP }}>
          {[0, 1].map((row) => (
            <View key={row} style={{ flexDirection: 'row', gap: PROFILE_GALLERY_GAP }}>
              {Array.from({ length: TILE_COLUMNS }, (_, column) => (
                <SkeletonBone key={column} width={TILE_WIDTH} height={TILE_HEIGHT} radius={appTheme.radii.sm} strong={(row + column) % 3 === 0} />
              ))}
            </View>
          ))}
        </View>
      ) : workspace.state === 'error' ? (
        <BlockError body="Your creations could not load." onRetry={onRetry} />
      ) : workspace.state === 'ready' ? (
        <>
          {workspace.running.length > 0 ? (
            <View style={{ gap: 2 }}>
              {workspace.running.map((item) => <RunningRow key={item.id} item={item} asOf={asOf} />)}
              {workspace.moreRunning > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${workspace.moreRunning} more rendering`}
                  accessibilityHint="Opens your creations"
                  onPress={openCreations}
                  style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? appTheme.opacity.pressed : 1 })}
                >
                  <AppText variant="label" color="muted">{`${workspace.moreRunning} more rendering`}</AppText>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          {workspace.recent.length > 0 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: PROFILE_GALLERY_GAP }}>
              {workspace.recent.slice(0, HOME_RAIL_RECENT_LIMIT).map((card) => <CreationTile key={card.id} card={card} />)}
            </View>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

/** A run still rendering: a tap opens its status page in the reel, as Profile's Rendering tile does. */
function RunningRow({ item, asOf }: { item: GenerationListItem; asOf: number }) {
  const theme = useAppTheme();
  const label = getGenerationLabel(getGenerationKind(item), item.audioKind);
  const started = formatRenderingStartedLabel(item.created_at, asOf, item.status);
  const spoken = isQueuedCreationStatus(item.status)
    ? `${label}, ${started.toLowerCase()}`
    : `${label}, rendering, ${started.toLowerCase()}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityHint="Opens the run's status"
      onPress={() => router.push(immersiveViewerHref({ source: 'profile-creations', initialId: item.id }) as never)}
      style={({ pressed }) => ({
        minHeight: 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: appTheme.spacing.gap,
        opacity: pressed ? appTheme.opacity.pressed : 1,
      })}
    >
      <ActivityIndicator size="small" color={theme.colors.primary} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <AppText variant="label" numberOfLines={1}>{label}</AppText>
        <AppText variant="caption" color="muted" numberOfLines={1}>{started}</AppText>
      </View>
      <ChevronRight size={appTheme.icon.sm} color={theme.colors.faint} />
    </Pressable>
  );
}

/**
 * A creation as Profile's grid draws it, in small: its poster (never its
 * source, `profileTileImage`), or a plate naming what it is. A tap opens the
 * card feed at it, as the grid's tile does.
 */
function CreationTile({ card }: { card: ProfileMediaCard }) {
  const theme = useAppTheme();
  const picture = profileTileImage(card);
  const kind = card.previewKind === 'text' ? 'text' : card.previewKind === 'audio' ? 'audio' : card.mediaKind;
  const Glyph = kind === 'text' ? Type : kind === 'audio' ? AudioLines : kind === 'video' ? Play : ImageIcon;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${card.badge ?? 'Creation'}, ${card.title}`}
      accessibilityHint="Opens it in your creations"
      onPress={() => router.push(profileMediaFeedHref({ source: card.viewerSource, initialId: card.sourceId }) as never)}
      style={({ pressed }) => ({
        width: TILE_WIDTH,
        height: TILE_HEIGHT,
        overflow: 'hidden',
        borderRadius: appTheme.radii.sm,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surfaceInset,
        opacity: pressed ? appTheme.opacity.pressed : 1,
      })}
    >
      {picture ? (
        <StableMediaImage
          url={picture.url}
          cacheKey={picture.cacheKey}
          thumbhash={card.previewThumbhash}
          contentFit="cover"
          transition={120}
          diagnosticsSurface="home-rail"
          style={{ position: 'absolute', inset: 0 }}
        />
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: appTheme.spacing.compact, gap: 6 }}>
          <Glyph size={appTheme.icon.default} color={theme.colors.faint} />
          <AppText variant="caption" color="muted" numberOfLines={2} style={{ textAlign: 'center' }}>
            {card.previewStatusLabel ?? card.badge ?? 'Creation'}
          </AppText>
        </View>
      )}
    </Pressable>
  );
}

/** The web rail's model news: New models first, each opening its creator with it chosen. */
function ModelsCard({ first, models, onRetry }: { first: boolean; models: HomeRailModels; onRetry: () => void }) {
  return (
    <Card>
      <BlockHeading title={models.state === 'ready' ? models.heading : 'Models'} first={first} />
      {models.state === 'loading' ? (
        <View accessibilityRole="progressbar" accessibilityLabel="Loading models" style={{ gap: appTheme.spacing.compact }}>
          {[0, 1, 2].map((row) => (
            <View key={row} style={{ height: MODEL_ROW_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: appTheme.spacing.gap }}>
              <SkeletonBone width={36} height={36} radius={appTheme.radii.xs} />
              <View style={{ flex: 1, gap: 6 }}>
                <SkeletonBone width="55%" height={12} strong={row === 0} />
                <SkeletonBone width="80%" height={10} />
              </View>
            </View>
          ))}
        </View>
      ) : models.state === 'error' ? (
        <BlockError body="Models could not load." onRetry={onRetry} />
      ) : models.state === 'ready' ? (
        <View>
          {models.models.map((model) => <ModelRow key={model.id} model={model} />)}
        </View>
      ) : null}
    </Card>
  );
}

function ModelRow({ model }: { model: ModelCatalogSummary }) {
  const theme = useAppTheme();
  const accent = accentColor(model.kind, theme.colors);
  const Glyph = KIND_ICONS[model.kind];
  const kind = KIND_LABELS[model.kind];
  const badge = model.badge?.trim() || null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${model.displayName}, ${kind}${badge ? `, ${badge}` : ''}`}
      accessibilityHint="Opens the creator with this model"
      onPress={() => router.push(homeRailModelHref(model) as never)}
      style={({ pressed }) => ({
        minHeight: MODEL_ROW_HEIGHT,
        flexDirection: 'row',
        alignItems: 'center',
        gap: appTheme.spacing.gap,
        opacity: pressed ? appTheme.opacity.pressed : 1,
      })}
    >
      <View
        style={{
          width: 36,
          height: 36,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: appTheme.radii.xs,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: hexWithAlpha(accent, 0.4),
          backgroundColor: hexWithAlpha(accent, 0.12),
        }}
      >
        <Glyph size={appTheme.icon.sm} color={accent} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: appTheme.spacing.compact }}>
          <AppText variant="label" numberOfLines={1} style={{ flexShrink: 1 }}>{model.displayName}</AppText>
          {badge ? <AppText variant="caption" color={accent} numberOfLines={1}>{badge}</AppText> : null}
        </View>
        <AppText variant="caption" color="muted" numberOfLines={1}>{model.description || kind}</AppText>
      </View>
    </Pressable>
  );
}
