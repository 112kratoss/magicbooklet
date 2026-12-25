import { ArchiveRestore, FileText, Globe, ImageOff, Images, Layers, Link2, LockKeyhole, MessageCircle, Repeat2, Wand2 } from 'lucide-react-native';
import { router } from 'expo-router';
import { memo } from 'react';
import { Text, View } from 'react-native';

import { AudioCreationPlayer } from '@/components/audio-creation-player';
import { FeedCardAction, FeedCardShell } from '@/components/feed-card-shell';
import { RemixCreditLine } from '@/components/remix-credit-line';
import { ViewerActionsMenu } from '@/components/viewer-actions-menu';
import { MediaZoomSourceView, useMediaZoomSource } from '@/components/media-zoom';
import { hexWithAlpha } from '@/lib/eased-fade';
import { FEED_CARD_MEDIA_RADIUS, feedCardMediaWidth } from '@/lib/feed-card-geometry';
import { formatOutputCount } from '@/lib/immersive-preview-view-model';
import type { AppleZoomOpen } from '@/lib/apple-zoom';
import { PostReadMore, PostTextBlock } from '@/components/post-text-block';
import { ProjectChip } from '@/components/project-chip';
import { ShowcaseMediaPreview } from '@/components/showcase-media-preview';
import {
  canExpandProfileFeedBody,
  getProfileFeedMediaHeight,
  type ProfileFeedCard,
} from '@/lib/profile-feed-card-view-model';
import { mediaItemAspectRatio, showcaseMediaZoomPreview } from '@/lib/media-zoom-transition';
import { projectOfMedia } from '@/lib/post-project-policy/post-project-policy';
import { ShareGlyph } from '@/lib/platform-glyphs';
import { accentColor, appTheme, mediaColors, type ThemeColors } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import { getProfileFeedCardSlots, type ViewerStateTone } from '@/lib/viewer-actions';

export const ProfileFeedCardView = memo(function ProfileFeedCardView({
  card,
  contentWidth,
  mediaWatchdog = false,
  showActiveVideo,
  screenFocused,
  pendingAction,
  pendingItemAction = null,
  onOpen,
  onReadMore,
  onActionsOpen,
  onAction,
}: {
  card: ProfileFeedCard;
  contentWidth: number;
  /** Arms display deadlines for the card's media; only while the feed is focused. */
  mediaWatchdog?: boolean;
  showActiveVideo: boolean;
  /** The feed is the screen in front: an audio creation may only sound while its player can be reached. */
  screenFocused: boolean;
  pendingAction: string | null;
  /**
   * The action in flight on this card's own item, where one is (`pendingAction` is the feed's,
   * which greys every card). Share link, made from the ••• menu, spins Publish: the card's own
   * way to post the creation, and the post the link is for.
   */
  pendingItemAction?: string | null;
  /** Opens the post, carrying the zoom the tile hands the push on iOS 18 (lib/apple-zoom.ts). */
  onOpen: (zoom: AppleZoomOpen | null) => void;
  onReadMore: () => void;
  onActionsOpen: () => void;
  onAction: (action: string) => void;
}) {
  const theme = useAppTheme();
  const accent = accentColor(card.accent, theme.colors);
  // The inset media and measured zoom source keep exactly the same width.
  const mediaWidth = feedCardMediaWidth(contentWidth);
  const mediaHeight = getProfileFeedMediaHeight(card, mediaWidth);
  const item = card.item;
  // The media is what opens: the reel grows out of this rectangle and shrinks
  // back into it.
  const zoomSource = useMediaZoomSource({
    radius: FEED_CARD_MEDIA_RADIUS,
    itemId: item.id,
    // The media's shape as the reel reads it — not the card's, which caps tall
    // media at 4:5 and crops the rest.
    aspectRatio: mediaItemAspectRatio(item.mediaItems?.[0]),
    preview: showcaseMediaZoomPreview(item.mediaItems?.[0]),
    // The card already holds the post as the reel lists it, so the window it
    // grows in carries the rail and caption with it.
    post: item,
    enabled: card.hasMedia,
  });
  const slots = getProfileFeedCardSlots(item);
  const project = projectOfMedia(item.mediaItems);
  const outputsLabel = formatOutputCount(item.details?.generationInfo?.outputCount);

  return (
    <FeedCardShell
      categoryLabel={card.categoryLabel}
      creatorAvatar={card.creatorAvatar}
      creatorLabel={card.creatorLabel}
      creatorName={card.creatorName}
      onMorePress={onActionsOpen}
      moreAccessibilityLabel={`More options for ${card.title}`}
      renderMoreMenu={({ trigger, renderButton }) => (
        <ViewerActionsMenu
          item={item}
          accessibilityLabel={`More options for ${card.title}`}
          trigger={trigger}
          onFallbackPress={onActionsOpen}
          renderButton={renderButton}
        />
      )}
      onOpen={() => zoomSource.capture(onOpen)}
      onOpenTouchStart={zoomSource.prepare}
      nativeZoom={Boolean(zoomSource.appleZoomId)}
      openAccessibilityLabel={outputsLabel ? `Open ${card.title}, ${outputsLabel}` : `Open ${card.title}`}
      statusChip={card.state ? <ProfileStateChip label={card.state.label} tone={card.state.tone} /> : null}
      timeLabel={card.timeLabel}
      title={card.title}
      creditLine={item.details?.remixCredit ? (
        <RemixCreditLine
          numberOfLines={2}
          remixCredit={item.details.remixCredit}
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
      readMore={card.bodyText && canExpandProfileFeedBody(card, mediaWidth)
        ? <PostReadMore onPress={onReadMore} />
        : null}
      media={card.hasMedia ? (
        <MediaZoomSourceView source={zoomSource}>
          <ShowcaseMediaPreview
            accent={accent}
            mediaItems={item.mediaItems}
            width={mediaWidth}
            height={mediaHeight}
            radius={FEED_CARD_MEDIA_RADIUS}
            recyclingKey={`profile-feed:${card.id}`}
            videoActivation={showActiveVideo ? 'visible' : 'never'}
            watchdog={mediaWatchdog}
            diagnosticsSurface="profile-feed"
            videoBackdrop="none"
            videoContentFit="cover"
          />
          {project ? <ProjectChip project={project} style={{ position: 'absolute', right: 10, top: 10 }} /> : null}
          {outputsLabel ? <OutputsBadge label={outputsLabel} /> : null}
        </MediaZoomSourceView>
      ) : card.sourceUnavailable ? (
        <UnavailableMediaPlate height={mediaHeight} />
      ) : null}
      player={card.audio ? (
        <View
          style={{
            borderRadius: FEED_CARD_MEDIA_RADIUS,
            borderCurve: 'continuous',
            borderWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surfaceInset,
            paddingHorizontal: appTheme.spacing.gap,
            paddingVertical: appTheme.spacing.compact,
          }}
        >
          <AudioCreationPlayer
            itemId={item.id}
            audio={card.audio}
            label={card.categoryLabel}
            reachable={screenFocused}
          />
        </View>
      ) : undefined}
      actions={slots.map((slot) => (
        <FeedCardAction
          key={slot.id}
          accessibilityLabel={`${slot.a11yLabel ?? slot.label} — ${card.title}`}
          disabled={Boolean(pendingAction) && pendingAction !== slot.action}
          icon={slot.action === 'view-shots'
            ? <Layers size={appTheme.icon.default} color={theme.colors.primary} />
            : profileActionIcon(slot.id, item.visibility ?? item.linkedPostVisibility, theme.colors)}
          // Share reads from its icon alone, the same as on the Home card, which
          // keeps the ownership actions the only labelled things in the row.
          label={slot.id === 'share' ? undefined : slot.label}
          loading={slot.id === 'publish' && pendingItemAction === 'share-link'}
          onPress={() => slot.action && onAction(slot.action)}
          tone={slot.tone}
        />
      ))}
    />
  );
});

function profileActionIcon(
  id: string,
  visibility: string | null | undefined,
  colors: ThemeColors,
) {
  const muted = colors.faint;

  if (id === 'publish') return <Globe size={appTheme.icon.default} color={colors.primary} />;
  if (id === 'unlock') return <Wand2 size={appTheme.icon.default} color={colors.success} />;
  if (id === 'restore') return <ArchiveRestore size={appTheme.icon.default} color={colors.success} />;
  if (id === 'visibility') {
    // The icon reports where the post (or the creation's linked post) sits now.
    // Shared by link is neither locked nor on show: it gets the link's own mark.
    if (visibility === 'unlisted') return <Link2 size={appTheme.icon.default} color={colors.warning} />;
    return visibility === 'private'
      ? <LockKeyhole size={appTheme.icon.default} color={colors.warning} />
      : <Globe size={appTheme.icon.default} color={colors.success} />;
  }
  if (id === 'comment') return <MessageCircle size={appTheme.icon.default} color={muted} />;
  if (id === 'share') return <ShareGlyph size={18} color={muted} />;
  if (id === 'details') return <FileText size={18} color={muted} />;
  return <Repeat2 size={appTheme.icon.default} color={colors.primary} />;
}

/**
 * Where a creation whose only file is gone would draw its media. The card is the
 * one the reader tapped, so it shows that creation's own state — the same words
 * as its grid tile — rather than no media at all, and never asks for the file.
 */
function UnavailableMediaPlate({ height }: { height: number }) {
  const theme = useAppTheme();
  return (
    <View
      testID="profile-feed-media-unavailable"
      accessible
      accessibilityLabel="This file is no longer available. Its only copy expired at the provider before it could be saved."
      style={{
        height,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        paddingHorizontal: appTheme.spacing.card,
        backgroundColor: theme.colors.surfaceInset,
      }}
    >
      <ImageOff size={appTheme.icon.feature} color={theme.colors.faint} />
      <Text style={{ color: theme.colors.text, ...appTheme.type.label, textAlign: 'center' }}>
        This file is no longer available
      </Text>
      <Text style={{ color: theme.colors.muted, ...appTheme.type.caption, textAlign: 'center' }}>
        Its only copy expired at the provider before it could be saved.
      </Text>
    </View>
  );
}

/**
 * The media is the first file of a run that made several, which is all the
 * library sends; this says how many, in the web Studio's words, and the
 * details slide lists them. Drawn like the carousel's page counter.
 */
function OutputsBadge({ label }: { label: string }) {
  return (
    <View
      testID="profile-feed-outputs-badge"
      pointerEvents="none"
      style={{
        position: 'absolute',
        right: 10,
        bottom: 10,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        borderRadius: appTheme.radii.pill,
        borderWidth: 1,
        borderColor: hexWithAlpha(mediaColors.onMedia, 0.1),
        backgroundColor: hexWithAlpha(mediaColors.mediaGround, 0.68),
        paddingHorizontal: 8,
        paddingVertical: 1,
      }}
    >
      <Images size={appTheme.icon.xs} color={mediaColors.onMedia} />
      <Text style={{ color: mediaColors.onMedia, ...appTheme.type.caption, fontWeight: '800' }}>{label}</Text>
    </View>
  );
}

function ProfileStateChip({ label, tone }: { label: string; tone: ViewerStateTone }) {
  const theme = useAppTheme();
  const semantic = tone === 'neutral' ? theme.semantic.neutral : theme.semantic[tone];

  return (
    <View
      style={{
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: appTheme.radii.pill,
        borderWidth: 1,
        borderColor: semantic.border,
        backgroundColor: semantic.background,
      }}
    >
      <Text style={{ color: semantic.foreground, ...appTheme.type.caption, fontSize: 11, fontWeight: '800' }}>
        {label}
      </Text>
    </View>
  );
}
