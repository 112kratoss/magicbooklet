import { CheckCircle2, Layers, Lock, MessageCircle, Repeat2, ShoppingBag } from 'lucide-react-native';
import { router } from 'expo-router';
import { memo, useCallback, useContext, useState } from 'react';
import { View } from 'react-native';

import { FeedCardAction, FeedCardShell } from '@/components/feed-card-shell';
import { FeedSoundButton } from '@/components/feed-sound-button';
import { PostViewCount } from '@/components/post-view-count';
import { ProjectChip } from '@/components/project-chip';
import { RemixCreditLine } from '@/components/remix-credit-line';
import { NativeMenu } from '@/components/native-menu';
import { MediaZoomSourceView, useMediaZoomSource } from '@/components/media-zoom';
import { FEED_CARD_MEDIA_RADIUS, feedCardMediaWidth } from '@/lib/feed-card-geometry';
import type { AppleZoomOpen } from '@/lib/apple-zoom';
import { creatorProfilePress } from '@/lib/creator-profile-opening';
import { feedClipCarriesSound, useFeedSoundMuted } from '@/lib/feed-sound';
import { FeedVideoActivationContext, useFeedVideoActivation, useFeedVideoDrawn } from '@/lib/feed-video-activation';
import { usePreviewPlaybackAllowed } from '@/lib/use-preview-playback-allowed';
import { PostReadMore, PostTextBlock } from '@/components/post-text-block';
import { SaveHeart } from '@/components/save-heart';
import { ShowcaseMediaPreview } from '@/components/showcase-media-preview';
import {
  canExpandHomeFeedBody,
  getHomeFeedMediaHeight,
  type HomeFeedCard,
} from '@/lib/home-feed-view-model';
import { ShareGlyph } from '@/lib/platform-glyphs';
import { showcaseMediaZoomPreview } from '@/lib/media-zoom-transition';
import { buildImmersiveShowcaseItems } from '@/lib/immersive-preview-view-model';
import type { NativeMenuModel } from '@/lib/native-menu';
import { remixWithModelLabel } from '@/lib/multi-creation-post-policy/multi-creation-post-policy';
import { creationInView, feedCardMediaIndex, holdsCreations } from '@/lib/post-creations';
import { PROJECT_WORDS, projectOfMedia, shotCountLabel } from '@/lib/post-project-policy/post-project-policy';
import { readRemixCredit } from '@/lib/remix-credit/remix-credit';
import { getShowcasePreviewMediaItems } from '@/lib/showcase-media';
import type { ShowcaseMediaItem } from '@/lib/types';
import { capMediaFrame } from '@/lib/readable-column';
import { accentColor, appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

/** A capped picture, narrower than its row, sits in the middle of it. */
const CAPPED_MEDIA_PLACE = { alignSelf: 'center' } as const;
/** The speaker's 44pt place from the clip's corner: its 32pt disc then sits 10pt in. */
const SOUND_BUTTON_INSET = 4;

export const HomeFeedCardView = memo(function HomeFeedCardView({
  card,
  contentWidth,
  mediaMaxHeight = null,
  onOpen,
  onReadMore,
  onFeedbackOpen,
  feedbackMenu,
  onCreatorOpen,
  onSave,
  onComments,
  commentsOpen,
  onCommentControlRef,
  onOpenShots,
  onRemix,
  onShare,
  onAssetPress,
  onVideoProgress,
  onMediaUnavailable,
  remixLoading,
}: {
  card: HomeFeedCard;
  contentWidth: number;
  /**
   * The tallest the card's picture may be drawn, `null` for no cap: a phone's
   * window has none, a wider one 80% of its height (`feedMediaMaxHeight`).
   */
  mediaMaxHeight?: number | null;
  /** Opens the post, carrying the zoom the tile hands the push on iOS 18 (lib/apple-zoom.ts). */
  onOpen: (zoom: AppleZoomOpen | null) => void;
  onReadMore: () => void;
  onFeedbackOpen: () => void;
  /** The ⋮ menu; `onFeedbackOpen` opens the sheet where native menus are missing. */
  feedbackMenu: NativeMenuModel;
  onCreatorOpen: () => void;
  onSave: () => void;
  onComments: () => void;
  /**
   * Beside the feed (two panes), whether this post's thread is the one open
   * there: its comment control is then drawn selected. Left out in one pane,
   * where the control is the plain button it always was.
   */
  commentsOpen?: boolean;
  /** The comment control, for Home to hand focus back to when the thread beside the feed closes. */
  onCommentControlRef?: (node: View | null) => void;
  /** On a project, in Remix's place: opens its shots. */
  onOpenShots: () => void;
  /** Starts the remix; of a post of several creations, the one in view (its id is given). */
  onRemix: (generationId?: string) => void;
  onShare: () => void;
  /** Opens the post's details, where the recipe is. */
  onAssetPress: () => void;
  /** How far the card's video has played inline, for the feed's ranking (Home). */
  onVideoProgress?: (progress: number, durationMs: number | null) => void;
  /** A picture of the card failed to load; Home removes the card when its media is gone (lib/gone-feed-media.ts). */
  onMediaUnavailable?: (mediaItem: ShowcaseMediaItem) => void;
  remixLoading?: boolean;
}) {
  const theme = useAppTheme();
  const accent = accentColor(card.accent, theme.colors);
  const hasMedia = card.previewKind !== 'text' && Boolean(card.mediaUrl);
  // A remix's credit, read once: a card that is no remix draws no line and leaves no gap.
  const remixCredit = readRemixCredit(card.item.remixCredit);
  // The inset media and measured zoom source keep exactly the same width.
  const mediaWidth = feedCardMediaWidth(contentWidth);
  // Cap and centre (`lib/readable-column.ts`): past the cap the frame keeps
  // its shape, narrower, centred under the byline. Never on a phone.
  const mediaFrame = capMediaFrame(
    { width: mediaWidth, height: hasMedia ? getHomeFeedMediaHeight(card, mediaWidth) : 0 },
    mediaMaxHeight,
  );
  const mediaCapped = mediaFrame.width < mediaWidth;
  const bodyWidth = mediaWidth;
  // Subscribed per card, so an election re-renders this card and no other,
  // and the list never re-renders for playback (lib/feed-video-activation.ts).
  const activationStore = useContext(FeedVideoActivationContext);
  const videoActivation = useFeedVideoActivation(activationStore, card.id);
  const reportVideoReady = useCallback(
    (ready: boolean) => activationStore?.setReady(card.id, ready),
    [activationStore, card.id],
  );
  // The media is what opens: the reel grows out of this rectangle, carrying
  // this picture, and shrinks back into it when the reader comes back.
  const mediaItems = getShowcasePreviewMediaItems(card.item);
  // A post of several creations: Remix starts from the one in view, which the chip over the
  // media names. A place whose creation was deleted has nothing to start from.
  // The place is kept with the post it was reported for: the list reuses this card for another
  // post without mounting it again (FlashList), and a place left over from the last post made
  // Remix start a creation the chip did not name (max review of PR 1156, finding 7).
  const [placeInPost, setPlaceInPost] = useState({ postId: card.id, index: 0 });
  const mediaIndex = feedCardMediaIndex(placeInPost, card.id);
  const setMediaIndex = (index: number) => setPlaceInPost({ postId: card.id, index });
  // A project leads to its shots where another post offers Remix: each shot has its own there.
  const project = projectOfMedia(mediaItems);
  const severalCreations = !project && holdsCreations(mediaItems);
  const creationShown = creationInView(mediaItems, mediaIndex);
  // Home's speaker (lib/feed-sound.ts): over a clip that is playing and has
  // sound to give. Only such a card listens to the choice, so a toggle draws
  // again the cards it is heard in and no other. Playing means drawn: before
  // the first frame, or on the poster after a failure, nothing is heard.
  const carriesSound = hasMedia && feedClipCarriesSound(mediaItems);
  const soundMuted = useFeedSoundMuted(carriesSound);
  const previewsAllowed = usePreviewPlaybackAllowed();
  const videoDrawn = useFeedVideoDrawn(activationStore, card.id);
  const playing = previewsAllowed && videoActivation === 'visible' && videoDrawn;
  const zoomSource = useMediaZoomSource({
    radius: FEED_CARD_MEDIA_RADIUS,
    itemId: card.item.id,
    aspectRatio: card.aspectRatio ?? null,
    preview: showcaseMediaZoomPreview(mediaItems[0]),
    // The post as the reel lists it, so the window it grows in carries its rail
    // and caption from the first frame.
    post: buildImmersiveShowcaseItems('showcase-feed', [card.item])[0] ?? null,
    enabled: hasMedia,
  });

  return (
    <FeedCardShell
      madeWith={card.madeWith}
      creatorAvatar={card.creatorAvatar}
      creatorLabel={card.creatorLabel}
      creatorName={card.creatorName}
      // Their page is read once the finger has rested on the byline (`creatorProfilePress`).
      creatorPress={creatorProfilePress(card.item.creator.username, onCreatorOpen)}
      onMorePress={onFeedbackOpen}
      moreAccessibilityLabel={`More options for ${card.title}`}
      renderMoreMenu={({ trigger, renderButton }) => (
        <NativeMenu
          model={feedbackMenu}
          accessibilityLabel={`More options for ${card.title}`}
          trigger={trigger}
          onFallbackPress={onFeedbackOpen}
          renderButton={renderButton}
        />
      )}
      onOpen={() => zoomSource.capture(onOpen)}
      onOpenTouchStart={zoomSource.prepare}
      nativeZoom={Boolean(zoomSource.appleZoomId)}
      openAccessibilityLabel={`Open ${card.title}`}
      timeLabel={card.timeLabel}
      title={card.title}
      creditLine={remixCredit ? (
        <RemixCreditLine
          numberOfLines={2}
          remixCredit={remixCredit}
          onOpenPost={(postId) => router.push(`/post/${encodeURIComponent(postId)}` as never)}
          onOpenCreator={(username) => router.push(`/creators/${encodeURIComponent(username)}` as never)}
        />
      ) : null}
      body={card.bodyText ? (
        <PostTextBlock
          text={card.bodyText}
          clampLines={card.bodyLines}
        />
      ) : null}
      readMore={card.bodyText && canExpandHomeFeedBody(card, bodyWidth)
        ? <PostReadMore onPress={onReadMore} />
        : null}
      media={hasMedia ? (
        <MediaZoomSourceView source={zoomSource} style={mediaCapped ? CAPPED_MEDIA_PLACE : undefined}>
          <ShowcaseMediaPreview
            accent={accent}
            mediaItems={mediaItems}
            width={mediaFrame.width}
            height={mediaFrame.height}
            radius={FEED_CARD_MEDIA_RADIUS}
            recyclingKey={`home-feed:${card.id}`}
            onIndexChange={severalCreations ? setMediaIndex : undefined}
            videoActivation={videoActivation}
            onVideoReadyChange={reportVideoReady}
            onVideoProgress={onVideoProgress}
            onMediaUnavailable={onMediaUnavailable}
            videoBackdrop="none"
            videoContentFit="cover"
            videoSound={carriesSound && !soundMuted}
          />
          {project ? <ProjectChip project={project} style={{ position: 'absolute', right: 10, top: 10 }} /> : null}
        </MediaZoomSourceView>
      ) : null}
      mediaOverlay={carriesSound && playing ? (
        <View
          pointerEvents="box-none"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: mediaFrame.height,
            alignItems: mediaCapped ? 'center' : 'flex-start',
          }}
        >
          <View
            pointerEvents="box-none"
            style={{
              width: mediaFrame.width,
              height: mediaFrame.height,
              alignItems: 'flex-end',
              justifyContent: 'flex-end',
              padding: SOUND_BUTTON_INSET,
            }}
          >
            <FeedSoundButton muted={soundMuted} />
          </View>
        </View>
      ) : null}
      actions={(
        <>
          <FeedCardAction
            accessibilityLabel={card.isSaved ? `Remove ${card.title} from saved` : `Save ${card.title}`}
            icon={<SaveHeart saved={card.isSaved} size={appTheme.icon.compact} />}
            label={card.saveLabel}
            onPress={onSave}
          />
          <FeedCardAction
            accessibilityLabel={`Comments on ${card.title}`}
            controlRef={onCommentControlRef}
            icon={<MessageCircle size={appTheme.icon.compact} color={commentsOpen ? theme.colors.primary : theme.colors.faint} />}
            label={card.commentLabel}
            onPress={onComments}
            selected={commentsOpen}
          />
          {/* Drawn for every post that can be remixed, whoever is looking: the
              tap takes a free unlock on its way, and a paid one opens its sheet,
              which the lock and the price say before the tap. */}
          {project ? (
            <FeedCardAction
              accessibilityLabel={`${PROJECT_WORDS.seeShots}: ${card.title}, ${shotCountLabel(project.shotCount)}`}
              icon={<Layers size={appTheme.icon.compact} color={theme.colors.faint} />}
              label={shotCountLabel(project.shotCount)}
              onPress={onOpenShots}
            />
          ) : card.remixAccess ? (
            <FeedCardAction
              accessibilityLabel={creationShown && card.remixAccess !== 'paid-unlock'
                ? remixWithModelLabel(creationShown.modelLabel)
                : card.remixAccessibilityLabel}
              disabled={severalCreations && !creationShown}
              icon={card.remixAccess === 'paid-unlock'
                ? <Lock size={appTheme.icon.compact} color={theme.colors.commerce} />
                : <Repeat2 size={appTheme.icon.compact} color={theme.colors.faint} />}
              label={card.remixLabel}
              tone={card.remixAccess === 'paid-unlock' ? 'commerce' : 'default'}
              loading={remixLoading}
              onPress={() => (creationShown ? onRemix(creationShown.generationId) : onRemix())}
            />
          ) : null}
          <FeedCardAction
            accessibilityLabel={`Share ${card.title}`}
            icon={<ShareGlyph size={appTheme.icon.compact} color={theme.colors.faint} />}
            onPress={onShare}
          />
          {/* The post's views and its recipe chip, together at the row's far end
              (post view counts, as the web's card has them): where a phone has no
              room for them they go under the actions as one, still at the end,
              and never push an action onto a line of its own. At the largest text
              sizes, where the two do not fit one line, the chip goes under the
              views, both on the right, rather than past the card's edge (review of
              #929). The views are a count, never a control. */}
          {card.viewLabels || card.recipeChip ? (
            <View
              testID="home-feed-card-row-end"
              style={{ marginLeft: 'auto', flexShrink: 1, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}
            >
              <PostViewCount labels={card.viewLabels} />
              {/* The recipe behind the post, last in the row and only where it
                  adds something: a price, a free recipe on a card with no Remix,
                  one the viewer has ("Unlocked", with a check) or their own
                  (`homeRecipeChip`). */}
              {card.recipeChip ? (
                <FeedCardAction
                  accessibilityLabel={card.recipeChip.accessibilityLabel}
                  icon={card.recipeChip.kind === 'unlocked' ? (
                    <CheckCircle2 size={appTheme.icon.compact} color={theme.colors.success} />
                  ) : (
                    <ShoppingBag
                      size={appTheme.icon.compact}
                      color={card.recipeChip.tone === 'paid' ? theme.colors.commerce : theme.colors.faint}
                    />
                  )}
                  label={card.recipeChip.label}
                  tone={card.recipeChip.tone === 'paid' ? 'commerce' : 'default'}
                  onPress={onAssetPress}
                />
              ) : null}
            </View>
          ) : null}
        </>
      )}
    />
  );
});
