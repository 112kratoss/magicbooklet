import { useMemo } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';

import { MediaZoomSourceView, useMediaZoomSource } from '@/components/media-zoom';
import { ProjectChip, withSpokenProject } from '@/components/project-chip';
import { ReturnedVideoCornerMark } from '@/components/returned-video-corner-mark';
import { ReturnedVideoPreview } from '@/components/returned-video-preview';
import { PinBadge, VideoCornerPlay, VideoPinPreview, VisualFallbackPreview } from '@/components/showcase-pin-marks';
import { ShowcaseMediaPreview } from '@/components/showcase-media-preview';
import { TextPostPlate } from '@/components/text-post-plate';
import { CreatorAvatar } from '@/components/ui';
import {
  buildSearchPostPin,
  searchPostPinMediaHeight,
  searchPostPinFooterHeight,
  splitSearchPostColumns,
  type SearchPostPin,
} from '@/lib/search-post-masonry';
import type { AppleZoomOpen } from '@/lib/apple-zoom';
import { buildImmersiveShowcaseItems } from '@/lib/immersive-preview-view-model';
import { mediaItemAspectRatio, showcaseMediaZoomPreview } from '@/lib/media-zoom-transition';
import { projectOfMedia } from '@/lib/post-project-policy/post-project-policy';
import { searchPostMaxMediaHeight } from '@/lib/search-post-grid';
import { getShowcaseMediaPreviewUrl, getShowcasePlaybackUrl, getShowcasePreviewMediaItems, hasShowcasePreviewMedia } from '@/lib/showcase-media';
import { buildTextPostPlate } from '@/lib/text-post-plate-view-model';
import { accentColor, appTheme, themes } from '@/lib/theme';
import { MotionView, usePressMotion } from '@/lib/motion';
import { useAppTheme } from '@/lib/theme-context';
import type { ShowcaseFeedItem, ShowcaseMediaItem } from '@/lib/types';
import { useContentFrame } from '@/lib/use-content-frame';

/** What a search's post opens with: the post, and the zoom its tile hands the push on iOS 18 (null under none). */
export type OpenSearchPost = (item: ShowcaseFeedItem, zoom: AppleZoomOpen | null) => void;

/** A pin with no picture has no media to list; never written to. */
const NO_MEDIA: ShowcaseMediaItem[] = [];

// As Explore's grid spaces its pins (`getShowcaseGridLayout`), less a little:
// the search's results sit inside the screen's margins.
const COLUMN_GAP = 10;
const PIN_GAP = 18;

function SearchPostPinCard({
  pin,
  width,
  height,
  onOpen,
}: {
  pin: SearchPostPin;
  width: number;
  height: number;
  onOpen: OpenSearchPost;
}) {
  const theme = useAppTheme();
  const { card, item } = pin;
  const accent = card ? accentColor(card.accent, theme.colors) : theme.colors.primary;
  const pictured = Boolean(card) && hasShowcasePreviewMedia(item);
  const mediaItems = pictured ? getShowcasePreviewMediaItems(item) : NO_MEDIA;
  const cover = mediaItems[0];
  const project = projectOfMedia(mediaItems);
  // The picture is what opens: the reel grows out of this rectangle and comes
  // back into it, as from a pin of Explore's. A result used to open the post's
  // own page first, which drew its empty ground for the length of its read and
  // then put the reel in its place (2026-12-09: three frames of the app's
  // light ground before the dark reel on the Pixel 9a emulator, and no way
  // back into the pin).
  const zoomSource = useMediaZoomSource({
    itemId: item.id,
    radius: appTheme.radii.md,
    // The media's own shape, not the pin's crop of it.
    aspectRatio: mediaItemAspectRatio(cover),
    preview: showcaseMediaZoomPreview(cover),
    // The post as the reel lists it, so the window it grows in carries its rail
    // and caption from the first frame.
    post: pictured ? buildImmersiveShowcaseItems('showcase-feed', [item])[0] ?? null : null,
    enabled: pictured,
  });
  const open = () => zoomSource.capture((zoom) => onOpen(item, zoom));
  // Pressed as Explore's pin is (app/(tabs)/showcase.tsx): the picture springs
  // in where the app flies the zoom itself, and stands still where UIKit's zoom
  // takes it, which grows the reel out of the pin as it stands at the tap. It
  // dimmed, whole, caption and all (max review of PR 1057, P7).
  const pressMotion = usePressMotion(Boolean(zoomSource.appleZoomId), { scale: appTheme.motion.scale.pressed });
  // The stream the reel plays of this post, when its pin is one poster of a
  // clip: what a closing reel hands back (components/returned-video-preview.tsx).
  const returnedVideoUrl = mediaItems.length === 1 && cover?.mediaKind === 'video' && Boolean(getShowcaseMediaPreviewUrl(cover))
    ? getShowcasePlaybackUrl(cover)
    : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={withSpokenProject(pin.label, project)}
      testID="search-post-pin"
      onPress={open}
      onPressIn={() => {
        pressMotion.onPressIn();
        zoomSource.prepare();
      }}
      onPressOut={pressMotion.onPressOut}
      style={{ gap: 6 }}
    >
      <MotionView style={pressMotion.animatedStyle}>
      <View
        style={{
          width,
          height,
          overflow: 'hidden',
          borderRadius: appTheme.radii.md,
          borderCurve: 'continuous',
          // No ground while a reel's close is to land its picture here, as on
          // Explore's pins (app/(tabs)/showcase.tsx): the pin is empty until it
          // does, and the ground showed as an empty box the picture arrived in
          // (max review of PR 1057, finding 2).
          backgroundColor: zoomSource.returnPicture?.covers ? undefined : theme.colors.mediaPlaceholder,
        }}
      >
        <MediaZoomSourceView source={zoomSource} style={{ width, height }}>
          {!card ? (
            // A post with no picture has its writing to show, as on the reel,
            // its title with it: no caption under the pin names it.
            <TextPostPlate
              testID="search-text-post-plate"
              content={buildTextPostPlate(item)}
              size="feature"
              bodyLines={5}
            />
          ) : pictured ? (
            <ShowcaseMediaPreview
              mediaItems={mediaItems}
              height={height}
              width={width}
              accent={accent}
              radius={appTheme.radii.md}
              recyclingKey={`search:${item.id}`}
              // Still in search: a list of results plays nothing of its own accord.
              videoActivation="never"
              videoBackdrop="none"
              videoContentFit="cover"
              onPress={open}
            />
          ) : pin.video ? (
            // No poster yet: Explore's video plate, not a picture's (review of #793).
            <VideoPinPreview accent={accent} height={height} radius={appTheme.radii.md} />
          ) : (
            <VisualFallbackPreview accent={accent} height={height} radius={appTheme.radii.md} />
          )}
          {/* A reel closing into this pin hands it the clip it was playing, and
              the pin carries on with it over its poster until the results are
              next dragged, as a Saved tile on Profile does. Nothing here starts
              a clip of its own accord. */}
          {returnedVideoUrl ? <ReturnedVideoPreview key={item.id} url={returnedVideoUrl} /> : null}
          {/* Explore's marks, on dark glass over the picture in both schemes. */}
          {pin.badge && card?.unlock ? <PinBadge label={pin.badge} accent={accentColor(card.unlock.accent, themes.dark.colors)} /> : null}
          {pin.video ? <ReturnedVideoCornerMark><VideoCornerPlay /></ReturnedVideoCornerMark> : null}
          {project ? <ProjectChip project={project} countOnly style={{ position: 'absolute', right: 10, bottom: 10 }} /> : null}
        </MediaZoomSourceView>
      </View>
      </MotionView>
      <View style={{ gap: 2, paddingHorizontal: 2 }}>
        {/* Who and when on one line, as the feed's cards say it ("@luna · 3d ago"):
            the handle gives way, the date stays whole. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          <CreatorAvatar uri={item.creator.avatar} name={pin.handle} size={22} />
          <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.colors.muted, ...appTheme.type.caption, fontWeight: '700' }}>
            {pin.handle}
          </Text>
          <Text numberOfLines={1} style={{ flexShrink: 0, color: theme.colors.faint, ...appTheme.type.caption }}>
            {`· ${pin.date}`}
          </Text>
        </View>
        {pin.madeWith ? (
          <Text numberOfLines={2} style={{ color: theme.colors.faint, ...appTheme.type.caption }}>
            {pin.madeWith}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/**
 * Search posts drawn as Explore draws its posts (search UX audit 2026-11-13,
 * finding 3): a masonry of pictures at their own shape, Explore's badge and
 * video mark, the creator by @handle, and a quiet line that says what each
 * was made with and when (`lib/search-post-masonry.ts`). `columns` is two on a
 * phone, or one at the accessibility text sizes, and more across a wider
 * window (`lib/search-post-grid.ts`). The search
 * is narrowed to `narrowedTo` when a model or tool filter is on: a post made
 * with it says so first.
 */
export function SearchPostMasonry({
  items,
  columns,
  narrowedTo = null,
  onOpen,
  testID,
}: {
  items: readonly ShowcaseFeedItem[];
  columns: number;
  narrowedTo?: { id: string; label: string } | null;
  onOpen: OpenSearchPost;
  testID?: string;
}) {
  const { width: windowWidth, fontScale } = useWindowDimensions();
  // Laid out in the search screen's room: the window less its side insets on a
  // phone, the room beside the rail or the sidebar on a wider one (W7).
  const { width: frameWidth, height: frameHeight } = useContentFrame();
  const count = Math.max(1, columns);
  const columnWidth = (frameWidth - appTheme.spacing.screen * 2 - COLUMN_GAP * (count - 1)) / count;
  // A phone's 320; in a wider window the phone's tallest shape, and never more
  // than half the frame's height, as Explore's.
  const maxMediaHeight = searchPostMaxMediaHeight(columnWidth, windowWidth, frameHeight);
  const narrowedId = narrowedTo?.id ?? null;
  const narrowedLabel = narrowedTo?.label ?? null;
  const pins = useMemo(
    () => items.map((item) => buildSearchPostPin(item, {
      narrowedTo: narrowedId && narrowedLabel ? { id: narrowedId, label: narrowedLabel } : null,
    })),
    [items, narrowedId, narrowedLabel],
  );
  // Each pin's whole height, its lines as drawn included, so the shorter column is the one that is.
  const split = splitSearchPostColumns(pins, count, (pin) => searchPostPinMediaHeight(pin, columnWidth, maxMediaHeight) + searchPostPinFooterHeight(pin, columnWidth, fontScale));
  return (
    <View testID={testID} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: COLUMN_GAP }}>
      {split.map((column, index) => (
        <View key={index} style={{ flex: 1, minWidth: 0, gap: PIN_GAP }}>
          {column.map((pin) => (
            <SearchPostPinCard
              key={pin.id}
              pin={pin}
              width={columnWidth}
              height={searchPostPinMediaHeight(pin, columnWidth, maxMediaHeight)}
              onOpen={onOpen}
            />
          ))}
        </View>
      ))}
    </View>
  );
}
