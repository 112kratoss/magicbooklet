import { Image } from 'expo-image';
import { router } from 'expo-router';
import { FileText, Globe, Heart, Images, Layers, Link2, Lock, LockKeyhole, MessageCircle, MoreHorizontal, Repeat2, Wand2 } from 'lucide-react-native';
import { cloneElement, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { ActivityIndicator, Animated, Easing, Pressable, Text, View } from 'react-native';

import { creatorProfilePress } from '@/lib/creator-profile-opening';
import { verticalHitSlop } from '@/lib/hit-target';
import { formatCompactCount } from '@/lib/home-view-model';
import { getLockedRemixRailLabel, hasImmersiveDetailsPage, type ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { useReducedMotion } from '@/lib/motion';
import { ShareGlyph } from '@/lib/platform-glyphs';
import { getPlatformRemixRailButton } from '@/lib/platform-remix-view-model';
import { useRemixLinkRunning } from '@/lib/remix-link-state';
import { REEL_RAIL_COLUMN_GAP, reelChromeLayoutFor, splitReelRail } from '@/lib/reel-chrome-layout';
import { buildReelCaption, getRailCountLabel } from '@/lib/reel-overlay-view-model';
import { useReelStageSides } from '@/lib/reel-stage-sides';
import type { ShowcaseMediaItem } from '@/lib/types';
import { REEL_CREATOR_ROW_HEIGHT, REEL_FOLLOW_PILL_HIT_SLOP, reelCaptionBottom } from '@/lib/reel-progress-view-model';
import { appTheme, mediaColors, type AppTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import {
  getRailActionOpacity,
  getSaveHeartIconProps,
  getSaveHeartTapAnimationSpec,
  getViewerActionSlots,
  getViewerStateChip,
  type SaveHeartTapAnimationSpec,
  type ViewerStateTone,
} from '@/lib/viewer-actions';
import { viewerTopBadgeTop } from '@/lib/viewer-chrome';
import { renderReelIcon } from '@/components/reel-icon';
import { RemixCreditLine } from '@/components/remix-credit-line';
import { ViewerActionsMenu } from '@/components/viewer-actions-menu';
import { CreationChip } from '@/components/creation-chip';
import { holdsCreations, immersiveItemForCreation } from '@/lib/post-creations';

/**
 * A reel slide's chrome — the right rail, the creator and caption block, the
 * media counter and the scrim behind the text — as one component, drawn in two
 * places: over the slide in the reel (`app/viewer.tsx`), and inside the window
 * a post grows in out of its tile (`components/media-zoom.tsx`), so that the
 * reader sees the whole post from the first frame of that growth rather than a
 * bare picture that is dressed once it lands. Both draw the same layout from the
 * same item, so the one hands over to the other without a pixel changing.
 */

/**
 * The creator byline reads as a single line of text; its reach is widened
 * rather than its height. Shared with the progress bar, which keeps clear of
 * that reach (`lib/reel-progress-view-model.ts`).
 */
const CREATOR_ROW_HEIGHT = REEL_CREATOR_ROW_HEIGHT;

/**
 * The shade behind the caption and the rail, as React Native's own gradient,
 * which on iOS is a CAGradientLayer that the render server draws.
 * expo-linear-gradient painted each shade into a bitmap on the main thread
 * whenever its view appeared or changed size, and a reel opening does both:
 * the slide and its neighbours mount their shades, each grows to its caption
 * once that is measured, and the top shade and any letterbox bands come too.
 * On the iPhone 16e that was 16–27 ms of painting at every open and every
 * swipe, more than a 60 Hz frame. On Android both draw through a shader, with
 * the same pixels.
 */
const CAPTION_SCRIM = 'linear-gradient(to bottom, rgba(0,0,0,0) 0%, rgba(0,0,0,0.42) 42%, rgba(0,0,0,0.84) 100%)';

/**
 * The size of every glyph that stands bare in the rail, so the column reads as
 * one set. Save and Comment were 30 beside the 28 of Share and the ••• until
 * 2026-12-09, and Details and an owner's Visibility and Recipe 26 inside a
 * dark disc.
 */
const RAIL_GLYPH_SIZE = 28;

/**
 * The shadow of a word or a count under a rail glyph: close and dense, so it
 * reads as the glyph's own halo does and holds on a pale picture. It was a
 * wider, fainter one (radius 6 at 0.6, a point low) until 2026-12-09.
 */
const RAIL_LABEL_SHADOW = {
  textShadowColor: 'rgba(0,0,0,0.9)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 3,
} as const;

/**
 * iOS draws a text's shadow inside the text's own frame and cuts it off at the
 * edge: with no room around the letters a rail label stood in a faint grey box
 * on a pale picture. This much padding lets the shadow fade out first.
 */
const RAIL_LABEL_SHADOW_ROOM = 5;

export const REEL_TEXT_SHADOW = {
  textShadowColor: 'rgba(0,0,0,0.55)',
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 5,
} as const;

export interface ReelSlideChromeProps {
  item: ImmersivePreviewItem;
  /**
   * The slide's size. A phone's places the chrome as it always has; a wider
   * window places it by the media's frame (`lib/reel-chrome-layout.ts`).
   */
  width: number;
  height: number;
  /** The system text size, which grows the rail's labels (`useWindowDimensions().fontScale`). */
  fontScale?: number;
  /**
   * Whether the post's details are a page a swipe left reaches (and the
   * rail's Details turns to): false beside the details panel of an expanded
   * window (lib/reel-panel-layout.ts), where they stand beside the media.
   */
  detailsPage?: boolean;
  topInset: number;
  bottomInset: number;
  /** The media page under the finger, for the counter. */
  pageIndex: number;
  /** The creator's Follow pill, when it shows at all. */
  follow: { following: boolean; pending: boolean; onPress: () => void } | null;
  captionExpanded: boolean;
  onToggleCaption: () => void;
  saveLoading: boolean;
  /** Bumped by a double-tap save, so the rail's heart pops with it. */
  saveHeartPopTrigger?: number;
  remixLoading: boolean;
  ownerActionPending?: string | null;
  onSave: (item: ImmersivePreviewItem) => void;
  /** Absent where the post takes no comments: the rail then draws no bubble. */
  onComments?: () => void;
  onShare: (item: ImmersivePreviewItem) => void;
  onOpenDetails: () => void;
  onUnlockRemix: (item: ImmersivePreviewItem) => void;
  /** `media` is the picture the button was drawn for, which a swipe can be ahead of the reel on. */
  onRecreate: (item: ImmersivePreviewItem, media: ShowcaseMediaItem | null) => void;
  onOwnerAction?: (action: string) => void;
  onActionsOpen: () => void;
  /**
   * Whether the ••• mounts its native menu (`components/viewer-actions-menu.tsx`):
   * the slide on screen only. A neighbour draws the plain button.
   */
  actionsMenuEnabled?: boolean;
  onCreatorOpen: (item: ImmersivePreviewItem) => void;
}

export function ReelSlideChrome({
  item,
  width,
  height,
  fontScale = 1,
  detailsPage = true,
  topInset,
  bottomInset,
  pageIndex,
  follow,
  captionExpanded,
  onToggleCaption,
  saveLoading,
  saveHeartPopTrigger,
  remixLoading,
  ownerActionPending,
  onSave,
  onComments,
  onShare,
  onOpenDetails,
  onUnlockRemix,
  onRecreate,
  onOwnerAction,
  onActionsOpen,
  actionsMenuEnabled = false,
  onCreatorOpen,
}: ReelSlideChromeProps) {
  const theme = useAppTheme();
  // Built in the lower-priority render after a swipe lands, like the details
  // page, rather than in the frame the slide arrives in.
  const deferredActionsMenuEnabled = useDeferredValue(actionsMenuEnabled);
  // The bottom scrim is sized to the text it protects, so it is measured.
  const [captionBlockHeight, setCaptionBlockHeight] = useState(0);
  const reelCaption = useMemo(() => buildReelCaption(item), [item]);
  const railSlots = useMemo(() => getViewerActionSlots(item), [item]);
  const stateChip = useMemo(() => getViewerStateChip(item), [item]);
  const mediaCount = item.mediaItems?.length ?? 0;
  // On a post of several creations: the creation on the page in view, which the badge names and
  // Remix starts from (`lib/post-creations.ts`). The details page after the media keeps the last.
  const mediaInView = mediaCount > 0 ? item.mediaItems[Math.min(Math.max(pageIndex, 0), mediaCount - 1)] ?? null : null;
  const creationShown = mediaInView?.creation ?? null;
  const remixLinkRunning = useRemixLinkRunning(item.id);
  const isTextPost = item.previewKind === 'text';
  const canOpenCreator = Boolean(item.creatorUsername);
  // Where the rail, caption and counter go: a phone's places, or the media's
  // frame on a wider window, with the rail in columns in a short one.
  // Kept clear of the window's side insets the pane has (W8).
  const sides = useReelStageSides();
  const layout = useMemo(
    () => reelChromeLayoutFor(item, { width, height, topInset, bottomInset, fontScale, sides }, { detailsPage }),
    [bottomInset, detailsPage, fontScale, height, item, sides, topInset, width],
  );

  // Just above the inset; lifted on a phone with none, so the reel's progress
  // bar fits under the caption's touch areas (`reelCaptionBottom`).
  const captionBottom = reelCaptionBottom(bottomInset);
  // Only the text needs a scrim. It runs from just above the caption block
  // to the bottom edge and no further — the picture above it is the point.
  const scrimHeight = Math.max(220, captionBlockHeight + captionBottom + 96);

  // The rail's buttons in order, the ••• last: only what the post offers,
  // so an absent slot closes the rail up.
  const railButtons = railSlots.map((slot) => {
    if (slot.id === 'save') {
      const saveCountLabel = getRailCountLabel(item.saveCount, formatCompactCount);
      return (
        <RailActionButton
          key={slot.id}
          accessibilityLabel={item.isSaved
            ? 'Saved'
            : saveCountLabel
              ? `Save, ${item.saveCount} ${item.saveCount === 1 ? 'save' : 'saves'}`
              : 'Save'}
          disabled={!item.canSave}
          icon={<Heart size={RAIL_GLYPH_SIZE} {...getSaveHeartIconProps({ isSaved: item.isSaved, enabled: item.canSave })} />}
          label={saveCountLabel}
          keepsCountLine
          loading={saveLoading}
          onPress={() => onSave(item)}
          preserveIconWhileLoading
          showDisabledAsActive={item.isSaved && !item.canSave}
          tapAnimationSpec={getSaveHeartTapAnimationSpec({ willSave: !item.isSaved, enabled: item.canSave })}
          externalPopTrigger={saveHeartPopTrigger}
        />
      );
    }
    if (slot.id === 'comment') {
      return onComments ? (
        <RailActionButton
          key={slot.id}
          accessibilityLabel={item.commentCount > 0
            ? `${item.commentCount} ${item.commentCount === 1 ? 'comment' : 'comments'}`
            : 'Comment'}
          icon={<MessageCircle size={RAIL_GLYPH_SIZE} color="#ffffff" fill="transparent" />}
          label={getRailCountLabel(item.commentCount, formatCompactCount)}
          keepsCountLine
          onPress={onComments}
        />
      ) : null;
    }
    if (slot.id === 'share') {
      return (
        <RailActionButton
          key={slot.id}
          accessibilityLabel="Share"
          icon={<ShareGlyph size={RAIL_GLYPH_SIZE} color="#ffffff" />}
          label={null}
          onPress={() => void onShare(item)}
        />
      );
    }
    if (slot.id === 'details') {
      return detailsPage && hasImmersiveDetailsPage(item) ? (
        <RailActionButton
          key={slot.id}
          icon={<FileText size={RAIL_GLYPH_SIZE} color="#ffffff" />}
          label={slot.label}
          onPress={onOpenDetails}
        />
      ) : null;
    }
    if (slot.action === 'view-shots') {
      // The one button to the details page of a project, which its shots lead.
      return detailsPage && hasImmersiveDetailsPage(item) ? (
        <RailActionButton
          key={slot.id}
          primary
          accessibilityLabel={slot.a11yLabel ?? slot.label}
          icon={<Layers size={appTheme.icon.feature} color="#050505" />}
          label={slot.label}
          onPress={onOpenDetails}
        />
      ) : null;
    }
    if (slot.id === 'create') {
      // Behind a paid recipe the lock and the price, as the Home card's
      // pill draws them (B-F15): the tap opens the unlock, not the editor.
      const locked = slot.action === 'unlock-remix' ? getLockedRemixRailLabel(item) : null;
      // Media made on another platform: its recipe's link back there (owner, 2026-12-24). The press
      // names the site and asks before it leaves (`lib/use-platform-remix-press.ts`).
      const remixLink = slot.action === 'platform-remix' ? getPlatformRemixRailButton(item, mediaInView) : null;
      const CreateIcon = locked || remixLink?.locked ? Lock : Repeat2;
      return (
        <RailActionButton
          key={slot.id}
          primary
          // Never back to undefined: Android keeps a label that is (hig-accessibility-label-states).
          accessibilityLabel={(locked ?? remixLink)?.accessibilityLabel ?? slot.label}
          icon={<CreateIcon size={26} color="#050505" />}
          label={(locked ?? remixLink)?.label ?? slot.label}
          loading={remixLink ? remixLinkRunning : slot.action === 'unlock-remix' ? false : remixLoading}
          // A place whose creation was deleted has nothing to start from, as on the Home card:
          // a press there started another creation of the post than the page showed.
          disabled={remixLink?.disabled ?? (slot.action !== 'unlock-remix' && holdsCreations(item.mediaItems) && !creationShown)}
          onPress={slot.action === 'unlock-remix'
            ? () => onUnlockRemix(item)
            : () => void onRecreate(immersiveItemForCreation(item, mediaInView), mediaInView)}
        />
      );
    }

    // Ownership slots — publish, visibility, unlock — all delegate to the
    // same action ids the More sheet uses, so there is one code path per action.
    // Shared by link is neither locked nor on show: it gets the link's own mark.
    // The marks are white like the rest of the column, and the shape and the
    // word under it say the state. They were amber and green on a dark disc;
    // bare on a pale picture those stood at 2.7:1 against their halo, under
    // the 4.5:1 the white glyphs hold (reel-glyph-contrast.test.ts).
    const ownerVisibility = item.visibility ?? item.linkedPostVisibility;
    const NotPublicMark = ownerVisibility === 'unlisted' ? Link2 : LockKeyhole;
    const ownerIcon = slot.id === 'publish'
      ? <Globe size={26} color="#050505" />
      : slot.id === 'unlock'
        ? <Wand2 size={RAIL_GLYPH_SIZE} color="#ffffff" />
        : ownerVisibility === 'private' || ownerVisibility === 'unlisted'
          ? <NotPublicMark size={RAIL_GLYPH_SIZE} color="#ffffff" />
          : <Globe size={RAIL_GLYPH_SIZE} color="#ffffff" />;

    return (
      <RailActionButton
        key={slot.id}
        accessibilityLabel={slot.a11yLabel ?? slot.label}
        icon={ownerIcon}
        label={slot.label}
        loading={ownerActionPending === slot.action}
        // The glyph stays, whole, while the change is saved, as Save's heart
        // does. A white spinner in its place, the button at 42%, all but
        // vanished bare over a pale picture (max review of PR 1057, finding 5).
        preserveIconWhileLoading
        primary={slot.tone === 'primary'}
        onPress={() => slot.action && onOwnerAction?.(slot.action)}
      />
    );
  }).filter((button): button is ReactElement => button !== null);
  railButtons.push(
    <ViewerActionsMenu
      key="more"
      item={item}
      enabled={deferredActionsMenuEnabled}
      accessibilityLabel="More options"
      trigger={{
        width: 64,
        height: 48,
        iconSize: 28,
        iconColor: mediaColors.onMedia,
        shadowColor: mediaColors.mediaScrimStrong,
      }}
      onFallbackPress={onActionsOpen}
      renderButton={(onPress) => (
        <RailActionButton
          accessibilityLabel="More options"
          icon={<MoreHorizontal size={RAIL_GLYPH_SIZE} color="#ffffff" />}
          label={null}
          onPress={onPress}
        />
      )}
    />
  );

  return (
    <>
      <View
        pointerEvents="none"
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: scrimHeight, experimental_backgroundImage: CAPTION_SCRIM }}
      />

      {/* Media count indicator. The trailing half of the viewer's badge row —
          the leading half is the reel's refresh spinner, and both are placed
          from the safe-area inset by `lib/viewer-chrome` so they cannot be
          drawn over each other again. */}
      {!isTextPost && mediaCount > 1 ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            // 18pt in from the right edge of the media's frame: the slide's, on a phone.
            right: layout.counterRight,
            top: viewerTopBadgeTop(topInset),
          }}
        >
          {creationShown ? (
            // A post of several creations names the one in view where a gallery counts its place.
            <CreationChip
              creation={creationShown}
              index={Math.min(Math.max(pageIndex, 0), mediaCount - 1)}
              total={mediaCount}
              maxWidth={220}
            />
          ) : (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                borderRadius: appTheme.radii.pill,
                borderWidth: 1,
                borderColor: 'rgba(255,255,255,0.14)',
                backgroundColor: 'rgba(3,3,6,0.68)',
                paddingHorizontal: 10,
                // `caption` carries a 17pt line box against the 11pt raw size this
                // chip used to set, so the padding comes down to keep the pill the
                // height it was — same trade S5 made on the feed's counter.
                paddingVertical: 3,
              }}
            >
              <Images size={appTheme.icon.xs} color="#ffffff" />
              <Text style={{ color: '#ffffff', ...appTheme.type.caption, fontWeight: '800' }}>
                {Math.min(pageIndex + 1, mediaCount)} / {mediaCount}
              </Text>
            </View>
          )}
        </View>
      ) : null}

      {/* Right rail. Every action is a bare glyph on the picture, with a count
          or a word under it, the way every reel app draws them; only the
          primary action (Remix or Recreate, and Publish on an owner's unposted
          creation) is a button, on coral. Details and the owner's Visibility
          and Recipe stood on dark discs with a ring until 2026-12-09: the
          owner found the eye going to the disc instead of the post, and a rail
          whose one filled control is the main action says so better than a
          rail with three.
          On a phone one column 14pt in from the right edge, 96pt over the
          inset, 12pt apart (12 rather than 14: with the views gone to the
          details page the rail is short enough that the extra air no longer
          earns its place); beside the picture on a wider window, and in
          columns in a short one (`lib/reel-chrome-layout.ts`). */}
      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          ...(layout.rail.left !== null ? { left: layout.rail.left } : { right: layout.rail.right ?? 0 }),
          bottom: layout.rail.bottom,
          ...(layout.rail.columns > 1
            ? {
              // The first column nearest the picture: its right edge inside
              // the frame, its left edge outside it.
              flexDirection: layout.rail.placement === 'outside' ? 'row' : 'row-reverse',
              alignItems: 'flex-end',
              gap: REEL_RAIL_COLUMN_GAP,
            }
            : { alignItems: 'center', gap: layout.rail.gap }),
        }}
      >
        {layout.rail.columns > 1
          ? splitReelRail(railButtons, layout.rail.columns).map((column, index) => (
            // A column is its place in the rail, so its index is its key.
            <View key={index} pointerEvents="box-none" style={{ alignItems: 'center', gap: layout.rail.gap }}>
              {column}
            </View>
          ))
          : railButtons}
      </View>

      {/* Bottom text: who, then what — identity beside the caption, the way a
          reader expects to find it, with the whole block one tap from its
          full length. */}
      <View
        pointerEvents="box-none"
        onLayout={(event) => setCaptionBlockHeight(event.nativeEvent.layout.height)}
        style={{
          position: 'absolute',
          left: layout.caption.left,
          right: layout.caption.right,
          bottom: captionBottom,
          gap: 8,
        }}
      >
        {/* A text slide already prints its own badge, title and body, so the
            overlay would say all three a second time. Who wrote it is not on
            the slide, so the creator row stays: a note in the reel named no one. */}
        {isTextPost ? null : (
        <View pointerEvents="none" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <View style={{ borderRadius: appTheme.radii.pill, backgroundColor: 'rgba(255,255,255,0.16)', paddingHorizontal: 10, paddingVertical: 6 }}>
            <Text numberOfLines={1} style={{ color: '#fff', fontSize: 11, lineHeight: 13, fontWeight: '800' }}>
              {item.badge}
            </Text>
          </View>
          {/* Owned media leads with its publish state — for a creation that is the
              single most important fact on the slide. */}
          {stateChip ? (
            <View
              style={{
                borderRadius: appTheme.radii.pill,
                borderWidth: 1,
                borderColor: viewerStateChipStyle(stateChip.tone, theme.semantic).border,
                backgroundColor: viewerStateChipStyle(stateChip.tone, theme.semantic).background,
                paddingHorizontal: 10,
                paddingVertical: 6,
              }}
            >
              <Text numberOfLines={1} style={{ color: viewerStateChipStyle(stateChip.tone, theme.semantic).foreground, fontSize: 11, lineHeight: 13, fontWeight: '800' }}>
                {stateChip.label}
              </Text>
            </View>
          ) : null}
        </View>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open ${item.creatorLabel} profile`}
            disabled={!canOpenCreator}
            // Their page is read once the finger has rested here, before the
            // press opens it, and never for a swipe (`creatorProfilePress`).
            {...creatorProfilePress(item.creatorUsername, () => onCreatorOpen(item))}
            hitSlop={verticalHitSlop(CREATOR_ROW_HEIGHT)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 9,
              flexShrink: 1,
              minHeight: CREATOR_ROW_HEIGHT,
              opacity: pressed ? appTheme.opacity.pressed : canOpenCreator ? 1 : 0.86,
            })}
          >
            <ViewerCreatorAvatar item={item} size={34} />
            <Text numberOfLines={1} style={{ flexShrink: 1, color: '#fff', fontSize: 15, lineHeight: 19, fontWeight: '700', ...REEL_TEXT_SHADOW }}>
              {item.creatorLabel}
            </Text>
          </Pressable>
          {follow ? (
            <FollowPill
              following={follow.following}
              pending={follow.pending}
              onPress={follow.onPress}
            />
          ) : null}
        </View>
        {isTextPost ? null : (
        <>
        {/* A remix names what it remixed (owner, 2026-11-05), from the card itself. */}
        <RemixCreditLine
          remixCredit={item.details?.remixCredit}
          tone="media"
          // Two lines, so "Original by" is never the part cut off.
          numberOfLines={2}
          textStyle={REEL_TEXT_SHADOW}
          onOpenPost={(postId) => router.push(`/post/${encodeURIComponent(postId)}` as never)}
          onOpenCreator={(username) => router.push(`/creators/${encodeURIComponent(username)}` as never)}
        />
        {reelCaption.title || reelCaption.caption ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={captionExpanded ? 'Collapse story' : 'Expand story'}
            onPress={onToggleCaption}
            style={({ pressed }) => ({ gap: 3, opacity: pressed ? appTheme.opacity.pressed : 1 })}
          >
            {reelCaption.title ? (
              <Text numberOfLines={captionExpanded ? 4 : 1} style={{ color: '#fff', fontSize: 16, lineHeight: 21, fontWeight: '700', ...REEL_TEXT_SHADOW }}>
                {reelCaption.title}
              </Text>
            ) : null}
            {reelCaption.caption ? (
              <Text numberOfLines={captionExpanded ? 8 : 1} style={{ color: 'rgba(255,255,255,0.88)', fontSize: 14, lineHeight: 19, fontWeight: '400', ...REEL_TEXT_SHADOW }}>
                {reelCaption.caption}
              </Text>
            ) : null}
          </Pressable>
        ) : null}
        </>
        )}
      </View>
    </>
  );
}

function viewerStateChipStyle(tone: ViewerStateTone, tones: AppTheme['semantic']) {
  const semantic = tone === 'neutral' ? tones.neutral : tones[tone];
  return {
    foreground: semantic.foreground,
    // The semantic tints are tuned for app surfaces and wash out over media, so the
    // chip keeps a dark fill and lets the semantic border carry the signal.
    background: 'rgba(8,8,10,0.62)',
    border: semantic.border,
  };
}

function ViewerCreatorAvatar({
  item,
  onPress,
  size = 40,
}: {
  item: ImmersivePreviewItem;
  onPress?: () => void;
  size?: number;
}) {
  const initial = item.creatorLabel.replace(/^@/, '').trim()[0]?.toUpperCase() || 'C';
  const innerSize = size - 3;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${item.creatorLabel} profile`}
      disabled={!onPress}
      onPress={onPress}
      hitSlop={Math.max(0, (appTheme.touch.compact - size) / 2)}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: size / 2,
        padding: 1.5,
        backgroundColor: 'rgba(255,255,255,0.9)',
        opacity: pressed ? appTheme.opacity.pressed : onPress ? 1 : 0.9,
      })}
    >
      <View style={{ flex: 1, overflow: 'hidden', borderRadius: innerSize / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: '#27272a' }}>
        {item.creatorAvatar ? (
          <Image source={{ uri: item.creatorAvatar }} contentFit="cover" style={{ position: 'absolute', inset: 0 }} />
        ) : (
          <Text style={{ color: '#fff', fontSize: size > 44 ? 20 : 15, fontWeight: '800' }}>{initial}</Text>
        )}
      </View>
    </Pressable>
  );
}

type ShadowableIconProps = { color?: string; fill?: string; size?: number; strokeWidth?: number };

/**
 * A bare icon over a photograph needs an edge. Native shadows cannot follow a
 * glyph on Android, so the icon is drawn twice: a darker, thicker copy
 * *centred* on it, then the icon itself — a halo that reads over both a pale
 * sky and a black dress.
 *
 * How much wider that copy is, so it shows (4.6 − 2.2) / 2 = 1.2 pt of dark on
 * every side. Kept in step with `scripts/generate-reel-icons.mjs`, which bakes
 * the same halo into the rasters the rail actually draws;
 * `reel-glyph-contrast.test.ts` fails if the two drift.
 *
 * It was offset a point below the glyph until 2026-11-29, which left the top of
 * every stroke bare — on a pale picture the rail's icons lost their top edge
 * entirely. That test carries the measurements.
 *
 * The SVG path is the fallback for a glyph with no raster, and nothing the
 * reel draws on a picture takes it since 2026-12-09: the rail's glyphs, Back
 * and the sound control all have rasters (`lib/reel-icon-assets.ts`). It has
 * no padding of its own, where the generator pads each raster by 3, so on a
 * glyph whose ink reaches the edge of lucide's 24-unit box (the sound
 * control's at x=2 and x=22) the outermost 0.3 of the halo falls outside the
 * viewBox and is clipped. A glyph that is to stand bare on a picture gets a
 * raster, in the generator's list.
 */
export const GLYPH_HALO_WIDTH = 2.4;

export function IconShadow({ children }: { children: ReactElement<ShadowableIconProps> }) {
  const raster = renderReelIcon(children, true);
  if (raster) return raster;
  const hasFill = Boolean(children.props.fill) && children.props.fill !== 'none' && children.props.fill !== 'transparent';
  const shadow = cloneElement(children, {
    color: '#000000',
    fill: hasFill ? '#000000' : children.props.fill,
    // Lucide scales a stroke with its glyph: divided by that scale, the halo
    // stands the same 1.2 pt out at every size, as the rasters' does.
    strokeWidth: (children.props.strokeWidth ?? appTheme.icon.stroke) + GLYPH_HALO_WIDTH / ((children.props.size ?? 24) / 24),
  });

  // Centred, not dropped: the same halo `scripts/generate-reel-icons.mjs` bakes
  // into the rasters, for the glyphs that have none. Offsetting it left the top
  // of every stroke bare, which is where a white glyph over a pale picture
  // disappeared.
  // The halo's 0.55 is the layer's, as the rasters' is the group's: on each
  // stroke, two crossing were dark twice over (max review of PR 1057, finding
  // 17). Android composites a view's alpha per draw unless told to as a whole.
  return (
    <View>
      <View
        pointerEvents="none"
        needsOffscreenAlphaCompositing
        style={{ position: 'absolute', top: 0, left: 0, opacity: 0.55 }}
      >
        {shadow}
      </View>
      {children}
    </View>
  );
}

function FollowPill({ following, pending, onPress }: { following: boolean; pending: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={following ? 'Following' : 'Follow'}
      accessibilityState={{ selected: following, busy: pending }}
      disabled={pending}
      hitSlop={REEL_FOLLOW_PILL_HIT_SLOP}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 30,
        justifyContent: 'center',
        borderRadius: appTheme.radii.pill,
        borderWidth: 1.5,
        borderColor: following ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.92)',
        backgroundColor: 'rgba(0,0,0,0.18)',
        paddingHorizontal: 12,
        opacity: pending ? 0.6 : pressed ? appTheme.opacity.pressed : 1,
      })}
    >
      <Text style={{ color: following ? 'rgba(255,255,255,0.8)' : '#fff', fontSize: 13, lineHeight: 16, fontWeight: '700' }}>
        {following ? 'Following' : 'Follow'}
      </Text>
    </Pressable>
  );
}

function RailActionButton({
  accessibilityLabel: providedAccessibilityLabel,
  disabled,
  externalPopTrigger,
  icon,
  keepsCountLine,
  label,
  loading,
  onPress,
  primary,
  preserveIconWhileLoading,
  showDisabledAsActive,
  tapAnimationSpec,
}: {
  accessibilityLabel?: string;
  disabled?: boolean;
  externalPopTrigger?: number;
  icon: ReactElement<ShadowableIconProps>;
  /** Under the icon: a word for app-specific actions, a count for the rest, or nothing. */
  label: string | null;
  /**
   * A count's line is kept, empty, while there is no count: the rail stands on
   * its bottom, so a first save or comment drew its "1" by lifting the glyph,
   * and every glyph above it, 18pt, and an unsave dropped them back (max review
   * of PR 1057, finding 15).
   */
  keepsCountLine?: boolean;
  loading?: boolean;
  onPress: () => void;
  /**
   * The rail's filled control: the glyph on a coral disc. Every other button
   * draws its glyph straight on the picture, in its halo.
   */
  primary?: boolean;
  preserveIconWhileLoading?: boolean;
  showDisabledAsActive?: boolean;
  tapAnimationSpec?: SaveHeartTapAnimationSpec;
}) {
  const theme = useAppTheme();
  const [tapProgress] = useState(() => new Animated.Value(0));
  const [externalPopProgress] = useState(() => new Animated.Value(0));
  const previousExternalPopTriggerRef = useRef(externalPopTrigger);
  const reducedMotion = useReducedMotion();
  const [activeTapAnimationSpec, setActiveTapAnimationSpec] = useState(tapAnimationSpec);
  const animationSpec = activeTapAnimationSpec ?? tapAnimationSpec;
  const bare = !primary;
  const accessibilityLabel = providedAccessibilityLabel ?? label ?? 'Action';
  const iconScale = tapProgress.interpolate({
    inputRange: [0, 0.32, 0.66, 1],
    outputRange: [
      1,
      animationSpec?.pressInScale ?? 1,
      animationSpec?.peakScale ?? 1,
      1,
    ],
  });
  const haloOpacity = tapProgress.interpolate({
    inputRange: [0, 0.36, 1],
    outputRange: [0, animationSpec?.haloPeakOpacity ?? 0, 0],
  });
  const haloScale = tapProgress.interpolate({
    inputRange: [0, 0.44, 1],
    outputRange: [0.92, animationSpec?.haloPeakScale ?? 1, (animationSpec?.haloPeakScale ?? 1) + 0.04],
  });
  const externalIconScale = externalPopProgress.interpolate({
    inputRange: [0, 0.42, 1],
    outputRange: [1, 1.13, 1],
  });

  const runTapAnimation = useCallback(() => {
    if (!tapAnimationSpec || reducedMotion) {
      return;
    }

    setActiveTapAnimationSpec(tapAnimationSpec);
    tapProgress.stopAnimation();
    tapProgress.setValue(0);
    Animated.sequence([
      Animated.timing(tapProgress, {
        toValue: 0.32,
        duration: tapAnimationSpec.pressInDurationMs,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(tapProgress, {
        toValue: 1,
        duration: tapAnimationSpec.settleDurationMs,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [reducedMotion, tapAnimationSpec, tapProgress]);

  useEffect(() => {
    if (
      externalPopTrigger === undefined
      || externalPopTrigger === previousExternalPopTriggerRef.current
    ) {
      return;
    }

    previousExternalPopTriggerRef.current = externalPopTrigger;
    externalPopProgress.stopAnimation();
    externalPopProgress.setValue(0);
    if (reducedMotion) return;

    Animated.sequence([
      Animated.timing(externalPopProgress, {
        toValue: 0.42,
        duration: 80,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(externalPopProgress, {
        toValue: 1,
        duration: 150,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [externalPopProgress, externalPopTrigger, reducedMotion]);

  useEffect(() => () => {
    externalPopProgress.stopAnimation();
  }, [externalPopProgress]);

  const handlePress = useCallback(() => {
    runTapAnimation();
    onPress();
  }, [onPress, runTapAnimation]);

  // Only a button that pops gets a scale wrapper: Save, for its tap and for a
  // double-tap on the picture, with both pops in one transform. A transform
  // keeps a view out of Fabric's flattening, and two idle wrappers on every
  // button were 11 of a slide rail's ~51 views, built with each slide.
  const animatesIcon = Boolean(tapAnimationSpec) || externalPopTrigger !== undefined;
  // On the picture a glyph carries its own halo; on the disc, coral is its ground.
  const glyph = bare ? <IconShadow>{icon}</IconShadow> : (renderReelIcon(icon, false) ?? icon);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: Boolean(disabled || loading), busy: Boolean(loading) }}
      disabled={disabled || loading}
      onPress={handlePress}
      style={({ pressed }) => ({
        alignItems: 'center',
        gap: 5,
        opacity: getRailActionOpacity({
          disabled: disabled || loading,
          pressed,
          showAsActive: showDisabledAsActive || (Boolean(loading) && Boolean(preserveIconWhileLoading)),
        }),
        minWidth: 64,
        // Without a ceiling a long label widens the button and drags the whole rail
        // out of its column, so labels truncate inside a fixed-width lane instead.
        maxWidth: 76,
      })}
    >
      <View
        style={{
          // A 48pt target for a bare glyph; the primary's disc is the
          // button itself, a little larger.
          width: bare ? 48 : 54,
          height: bare ? 48 : 54,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: appTheme.radii.pill,
          backgroundColor: bare ? 'transparent' : theme.colors.primaryFill,
        }}
      >
        {tapAnimationSpec && animationSpec ? (
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute',
              width: 54,
              height: 54,
              borderRadius: appTheme.radii.pill,
              backgroundColor: animationSpec.haloColor,
              opacity: haloOpacity,
              transform: [{ scale: haloScale }],
            }}
          />
        ) : null}
        {loading && !preserveIconWhileLoading ? (
          <ActivityIndicator color={primary ? '#050505' : '#fff'} />
        ) : animatesIcon ? (
          <Animated.View style={{ transform: [{ scale: Animated.multiply(iconScale, externalIconScale) }] }}>
            {glyph}
          </Animated.View>
        ) : glyph}
      </View>
      {label ? (
        <Text
          numberOfLines={1}
          style={{
            color: '#fff',
            fontSize: 12,
            lineHeight: 15,
            fontWeight: bare ? '700' : '800',
            // The padding is room for the shadow, taken back by the margin so
            // the word stands where it did.
            padding: RAIL_LABEL_SHADOW_ROOM,
            margin: -RAIL_LABEL_SHADOW_ROOM,
            marginTop: (bare ? -2 : 0) - RAIL_LABEL_SHADOW_ROOM,
            ...RAIL_LABEL_SHADOW,
            fontVariant: ['tabular-nums'],
          }}
        >
          {label}
        </Text>
      ) : keepsCountLine ? (
        // The line's own height and the word's pull-up, with nothing in it for a
        // screen reader.
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ height: 15, marginTop: bare ? -2 : 0 }}
        />
      ) : null}
    </Pressable>
  );
}
