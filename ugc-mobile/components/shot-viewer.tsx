import { StatusBar } from 'expo-status-bar';
import { Lock, Repeat2 } from 'lucide-react-native';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Platform, ScrollView, Share, Text, useWindowDimensions, View, type AccessibilityActionEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { StableMediaImage } from '@/components/media-preview';
import { RecoverableVideoPreview } from '@/components/recoverable-video-preview';
import { ResourcePrompt } from '@/components/resource-prompt';
import { SourceToolLogo } from '@/components/source-tool-logo';
import { AppText, IconButton, PrimaryButton, SecondaryButton } from '@/components/ui';
import { copyToClipboard } from '@/lib/copy-to-clipboard';
import { useAuth } from '@/lib/auth';
import { env } from '@/lib/env';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { useReducedMotion } from '@/lib/motion';
import { creationItemLabel, remixWithModelLabel } from '@/lib/multi-creation-post-policy/multi-creation-post-policy';
import { useIsFocused } from '@/lib/navigation-hooks';
import { BackGlyph, ShareGlyph } from '@/lib/platform-glyphs';
import {
  PROJECT_WORDS,
  shotFrame,
  shotName,
  shotPlaceLabel,
} from '@/lib/post-project-policy/post-project-policy';
import { promptOfShot } from '@/lib/post-project-policy/project-page';
import { getResourceSectionState } from '@/lib/post-details-view-model';
import { projectShotHref, SHOT_BAR_HEIGHT, shotSharePath, shotStageHeight } from '@/lib/project-shot-viewer';
import { shareLinkContent } from '@/lib/share-sheet-content';
import { createShowcaseFeedClientEventId } from '@/lib/showcase-feed-events';
import { getShowcaseMediaPreviewUrl, getShowcasePlaybackUrl, resolveShowcaseViewerImageSource } from '@/lib/showcase-media';
import { useNavigationBarSurface } from '@/lib/system-bars';
import { appTheme, mediaColors } from '@/lib/theme';
import { ThemeScope, useAppTheme } from '@/lib/theme-context';
import type { GenerationShareSourceSurface, ShowcaseMediaItem } from '@/lib/types';
import { useBundleUnlock } from '@/lib/use-bundle-unlock';
import { useScreenSideInsets } from '@/lib/use-content-frame';
import { usePostRecipe } from '@/lib/use-post-recipe';
import { useShotRemix } from '@/lib/use-shot-remix';
import { buildShareUrl } from '@/lib/viewer-actions';

/** The words beside the picture, where the window is wide enough for both. */
const PANEL_WIDTH = 340;
/** No player is built while the screen fades in: its first frames are the fade's. */
const OPENING_MS = 260;

/** What a shot stands on, and what stands in for one on its way: black in both schemes, as in the reel. */
export function ShotGround({ children }: { children: React.ReactNode }) {
  // Not under a screen opened over it, which brings its own bars.
  const isFocused = useIsFocused();
  useNavigationBarSurface(isFocused ? 'dark' : null);
  return (
    <ThemeScope scheme="dark">
      {isFocused ? <StatusBar style="light" /> : null}
      {children}
    </ThemeScope>
  );
}

interface ShotViewerProps {
  project: ImmersivePreviewItem;
  /** At least one. */
  shots: ShowcaseMediaItem[];
  initialIndex: number;
  /** The feed's delivery the project was opened from: a share and a Remix count for it. */
  deliveryId?: string | null;
  /** The page it was opened from: a share counts there, in its link and in the count. */
  surface: GenerationShareSourceSurface;
  onClose: () => void;
  onIndexChange?: (index: number) => void;
}

/**
 * A project's shots, full screen (owner, 2026-12-23): one plays at a time, over its title, what it
 * was made with and its exact prompt, and a swipe goes to the next. Remix stays in one place under
 * them and starts from the shot on screen.
 */
export function ShotViewer(props: ShotViewerProps) {
  return <ShotGround><ShotPager {...props} /></ShotGround>;
}

function ShotPager({ project, shots, initialIndex, deliveryId, surface, onClose, onIndexChange }: ShotViewerProps) {
  const theme = useAppTheme();
  const { api } = useAuth();
  const insets = useSafeAreaInsets();
  const sides = useScreenSideInsets();
  const window = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const listRef = useRef<FlatList<ShowcaseMediaItem>>(null);
  const [start] = useState(() => Math.min(Math.max(initialIndex, 0), shots.length - 1));
  // The shot on screen. A project read again may have it elsewhere, or no longer: then the one that
  // stands in its place, or the last there is.
  const [onScreen, setOnScreen] = useState(() => ({ index: start, id: shots[start]!.id }));
  const found = shots.findIndex((candidate) => candidate.id === onScreen.id);
  const index = found < 0 ? Math.min(onScreen.index, shots.length - 1) : found;
  if (onScreen.index !== index || onScreen.id !== shots[index]!.id) setOnScreen({ index, id: shots[index]!.id });
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setOpened(true), reducedMotion ? 0 : OPENING_MS);
    return () => clearTimeout(timer);
  }, [reducedMotion]);

  const width = window.width - sides.left - sides.right;
  const beside = width >= 760 && width > window.height;
  const shot = shots[index]!;
  const returnTo = projectShotHref(project, index, { deliveryId, surface });
  const { query: recipeQuery, bundle, unlock } = usePostRecipe(project, true);
  const recipeItems = bundle?.resources?.items ?? null;
  const recipeState = getResourceSectionState({ hasUnlock: Boolean(unlock), bundle, isError: recipeQuery.isError });
  const recipe = useBundleUnlock({
    authReturnTo: returnTo,
    target: unlock
      ? {
        postId: unlock.postId,
        resourceId: unlock.resourceId,
        accessMode: unlock.accessMode,
        priceUsdCents: typeof bundle?.priceUsdCents === 'number' ? bundle.priceUsdCents : null,
        priceLabel: unlock.priceLabel,
      }
      : null,
  });
  const postId = project.showcasePostId;
  const record = (eventType: 'share' | 'remix_start') => {
    if (!deliveryId || !postId) return;
    void api
      .recordShowcaseFeedEvent({ clientEventId: createShowcaseFeedClientEventId(), deliveryId, postId, eventType, sourceSurface: 'showcase-reel' })
      .catch(() => undefined);
  };
  const { remixShot, startingId } = useShotRemix(returnTo, () => record('remix_start'));
  // As the server says. The creator's own read says nothing of a Remix: they make the shot again
  // from their creation.
  const remixOpen = project.sourceType === 'owner-post'
    || project.remixAccess === 'open'
    || project.remixAccess === 'free-unlock';
  const offersRemix = Boolean(shot.creation) && remixOpen;
  // The place the bar keeps through a shot that offers none.
  const someRemix = remixOpen && shots.some((candidate) => candidate.creation);

  const pageWidth = width;
  /** Where the pager stands. */
  const placed = useRef({ width: pageWidth, index: start });
  const land = useCallback((next: number) => {
    const target = Math.min(Math.max(next, 0), shots.length - 1);
    placed.current.index = target;
    setOnScreen({ index: target, id: shots[target]!.id });
    onIndexChange?.(target);
  }, [onIndexChange, shots]);
  const step = (by: -1 | 1) => {
    const next = index + by;
    if (next < 0 || next >= shots.length) return;
    listRef.current?.scrollToIndex({ index: next, animated: !reducedMotion });
    land(next);
  };

  // A window that changes its width leaves the pager between two shots, and a project read again
  // may have moved the one on screen.
  useEffect(() => {
    const before = placed.current;
    if (before.width === pageWidth && before.index === index) return;
    placed.current = { width: pageWidth, index };
    listRef.current?.scrollToOffset({ offset: pageWidth * index, animated: false });
    if (before.index !== index) onIndexChange?.(index);
  }, [index, onIndexChange, pageWidth]);

  const frame = useMemo(() => shotFrame(shots), [shots]);
  const barHeight = someRemix && !beside ? appTheme.touch.default + appTheme.spacing.gap * 2 + insets.bottom : 0;
  const pageHeight = window.height - insets.top - SHOT_BAR_HEIGHT - barHeight;
  const stage = beside
    ? { width: pageWidth - PANEL_WIDTH, height: pageHeight - insets.bottom }
    : { width: pageWidth, height: shotStageHeight(frame, pageWidth, pageHeight) };

  // One its creator keeps private has no link to send.
  const canShare = Boolean(postId && project.canShare && project.sharePath);
  const share = async () => {
    if (!postId) return;
    const url = buildShareUrl(env.siteUrl, shotSharePath(postId, index), surface);
    const result = await Share.share(shareLinkContent({ title: `${shotName(shot.shotTitle, index)} · ${project.title}`, url }, Platform.OS)).catch(() => null);
    // Counted for the project, on iOS as in the reel: Android's sheet answers "shared" either way.
    if (Platform.OS !== 'ios' || result?.action !== Share.sharedAction) return;
    void api.shareShowcasePost(postId, { sourceSurface: surface }).catch(() => undefined);
    record('share');
  };

  const remixButton = offersRemix ? (
    <PrimaryButton
      label={remixWithModelLabel(shot.creation!.modelLabel)}
      icon={Repeat2}
      loading={startingId === shot.id}
      disabled={startingId !== null && startingId !== shot.id}
      onPress={() => remixShot(project, shot)}
    />
  ) : null;

  return (
    <View testID="shot-viewer" style={{ flex: 1, backgroundColor: mediaColors.mediaGround, paddingTop: insets.top, paddingLeft: sides.left, paddingRight: sides.right }}>
      <View style={{ height: SHOT_BAR_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12 }}>
        <IconButton icon={BackGlyph} label="Back to the project" variant="plain" onPress={onClose} />
        {/* Swiped by eye; a screen reader moves it up and down. */}
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={shotPlaceLabel(index, shots.length)}
          accessibilityActions={[{ name: 'increment', label: 'Next shot' }, { name: 'decrement', label: 'Previous shot' }]}
          onAccessibilityAction={(event: AccessibilityActionEvent) => step(event.nativeEvent.actionName === 'increment' ? 1 : -1)}
          style={{ flex: 1, minWidth: 0, minHeight: appTheme.touch.compact, alignItems: 'center', justifyContent: 'center' }}
        >
          <Text numberOfLines={1} style={{ color: theme.colors.text, ...appTheme.type.label, fontVariant: ['tabular-nums'] }}>
            {shotPlaceLabel(index, shots.length)}
          </Text>
        </View>
        {canShare
          ? <IconButton icon={ShareGlyph} label="Share this shot" variant="plain" onPress={() => void share()} />
          : <View style={{ width: appTheme.touch.default }} />}
      </View>

      <FlatList
        ref={listRef}
        data={shots}
        keyboardShouldPersistTaps="never"
        horizontal
        pagingEnabled
        decelerationRate="fast"
        showsHorizontalScrollIndicator={false}
        keyExtractor={(item) => item.id}
        // Its first set is the shot it opens on and the one either side: opened at an offset, a list
        // mounts no more until it is scrolled, and the first swipe would uncover an empty page.
        initialScrollIndex={Math.max(start - 1, 0)}
        initialNumToRender={3}
        contentOffset={{ x: pageWidth * start, y: 0 }}
        getItemLayout={(_, at) => ({ length: pageWidth, offset: pageWidth * at, index: at })}
        maxToRenderPerBatch={2}
        windowSize={3}
        onMomentumScrollEnd={(event) => land(Math.round(event.nativeEvent.contentOffset.x / pageWidth))}
        // The neighbours are drawn once the screen has opened.
        renderItem={({ item, index: at }) => (opened || at === start ? (
          <ShotPage
            shot={item}
            index={at}
            active={at === index}
            plays={opened && at === index}
            autoPlay={!reducedMotion}
            width={pageWidth}
            stage={stage}
            beside={beside}
            bottomInset={barHeight > 0 ? 0 : insets.bottom}
            prompt={promptOfShot(recipeItems, item.mediaKey)}
            // To someone known to be without it: not while the recipe is read, nor to its holder or creator.
            promptOffer={!item.creation ? null : recipeState === 'error' ? (
              <SecondaryButton
                label="Could not read its prompt. Try again"
                loading={recipeQuery.isFetching}
                loadingLabel="Loading…"
                onPress={() => void recipeQuery.refetch()}
              />
            ) : recipeState === 'locked' && unlock ? (
              <View style={{ gap: 8 }}>
                <SecondaryButton
                  label={`See the exact prompt · ${recipe.priceLabel ?? unlock.priceLabel}`}
                  icon={Lock}
                  loading={recipe.isPending}
                  disabled={recipe.shortfall > 0}
                  onPress={recipe.request}
                />
                {recipe.shortfallMessage || recipe.error ? (
                  <AppText variant="bodySm" color="danger" accessibilityRole="alert">{recipe.shortfallMessage ?? recipe.error}</AppText>
                ) : null}
              </View>
            ) : null}
            remixButton={beside && at === index ? remixButton : null}
          />
        ) : <View style={{ width: pageWidth }} />)}
        style={{ flex: 1 }}
      />

      {barHeight > 0 ? (
        // It grows with its button, which takes two lines at the largest text sizes.
        <View style={{ minHeight: barHeight, paddingVertical: appTheme.spacing.gap, paddingBottom: appTheme.spacing.gap + insets.bottom, paddingHorizontal: appTheme.spacing.screen }}>
          {remixButton}
        </View>
      ) : null}
    </View>
  );
}

const ShotPage = memo(function ShotPage({
  shot, index, active, plays, autoPlay, width, stage, beside, bottomInset, prompt, promptOffer, remixButton,
}: {
  shot: ShowcaseMediaItem;
  index: number;
  active: boolean;
  /** Whether its clip has a player: the shot on screen alone, once the screen has opened. */
  plays: boolean;
  autoPlay: boolean;
  width: number;
  stage: { width: number; height: number };
  beside: boolean;
  bottomInset: number;
  prompt: string | null;
  promptOffer: React.ReactNode;
  remixButton: React.ReactNode;
}) {
  const theme = useAppTheme();
  const label = shot.creation ? creationItemLabel(shot.creation) : null;
  const name = shotName(shot.shotTitle, index);
  const words = (
    <View style={{ gap: appTheme.spacing.gap, paddingHorizontal: appTheme.spacing.screen, paddingTop: 18, paddingBottom: 24 + bottomInset }}>
      {shot.shotTitle?.trim() ? (
        <Text accessibilityRole="header" selectable style={{ color: theme.colors.text, ...appTheme.type.sectionTitle }}>{name}</Text>
      ) : null}
      {label ? (
        <View accessible accessibilityLabel={label.spoken} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <SourceToolLogo label={label.name} size={24} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: theme.colors.text, ...appTheme.type.bodySm, fontWeight: '800' }}>{label.name}</Text>
            {label.detail ? (
              <Text style={{ color: theme.colors.muted, ...appTheme.type.caption, fontVariant: ['tabular-nums'] }}>{label.detail}</Text>
            ) : null}
          </View>
        </View>
      ) : shot.creationDeleted ? (
        <AppText variant="bodySm" color="muted">{PROJECT_WORDS.deletedShot}</AppText>
      ) : null}
      {remixButton}
      {prompt ? (
        <View style={{ gap: 4 }}>
          <Text accessibilityRole="header" style={{ color: theme.colors.textSecondary, ...appTheme.type.label }}>Exact prompt</Text>
          <ResourcePrompt text={prompt} onCopy={(text) => copyToClipboard(text)} />
        </View>
      ) : promptOffer}
    </View>
  );
  const media = <ShotStage shot={shot} name={name} plays={plays} autoPlay={autoPlay} width={stage.width} height={stage.height} />;
  const hidden = { accessibilityElementsHidden: !active, importantForAccessibility: active ? 'auto' as const : 'no-hide-descendants' as const };

  if (beside) {
    return (
      <View {...hidden} style={{ width, flexDirection: 'row' }}>
        {media}
        <ScrollView keyboardShouldPersistTaps="never" style={{ width: PANEL_WIDTH }}>{words}</ScrollView>
      </View>
    );
  }
  return (
    <ScrollView {...hidden} keyboardShouldPersistTaps="never" style={{ width }} showsVerticalScrollIndicator={false}>
      {media}
      {words}
    </ScrollView>
  );
});

/** The picture or clip of a shot, whole, on black; a clip's poster stands under it until it draws. */
function ShotStage({ shot, name, plays, autoPlay, width, height }: {
  shot: ShowcaseMediaItem;
  name: string;
  plays: boolean;
  autoPlay: boolean;
  width: number;
  height: number;
}) {
  const [failedDisplayUrl, setFailedDisplayUrl] = useState<string | null>(null);
  const poster = getShowcaseMediaPreviewUrl(shot);
  const thumbhash = shot.preview?.thumbhash ?? shot.previewThumbhash;
  const fill = { width, height };
  if (shot.mediaKind === 'video') {
    return (
      <View style={{ ...fill, backgroundColor: mediaColors.mediaGround }}>
        {poster ? (
          <StableMediaImage
            url={poster}
            cacheKey={shot.preview?.cacheKey ?? shot.previewCacheKey ?? shot.id}
            thumbhash={thumbhash}
            contentFit="contain"
            style={{ position: 'absolute', ...fill }}
          />
        ) : null}
        {plays ? (
          <RecoverableVideoPreview
            url={getShowcasePlaybackUrl(shot)}
            autoPlay={autoPlay}
            nativeControls
            contentFit="contain"
            style={{ ...fill, backgroundColor: 'transparent' }}
          />
        ) : null}
      </View>
    );
  }
  const source = resolveShowcaseViewerImageSource(shot, failedDisplayUrl);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={name} style={{ ...fill, backgroundColor: mediaColors.mediaGround }}>
      <StableMediaImage
        url={source.url}
        cacheKey={source.cacheKey ?? shot.id}
        thumbhash={thumbhash}
        contentFit="contain"
        loadingSketch
        onError={source.rendition === 'display' ? () => setFailedDisplayUrl(source.url) : undefined}
        style={fill}
      />
    </View>
  );
}
