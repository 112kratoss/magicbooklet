import { MoreVertical } from 'lucide-react-native';
import type { ReactNode, Ref } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import type { NativeMenuTrigger } from '@/components/native-menu';
import { SourceToolLogo } from '@/components/source-tool-logo';
import { CreatorAvatar } from '@/components/ui';
import type { CreatorProfilePress } from '@/lib/creator-profile-opening';
import { FEED_CARD_MEDIA_INSET } from '@/lib/feed-card-geometry';
import { MotionView, usePressMotion } from '@/lib/motion';
import type { MadeWithBadge } from '@/lib/source-tool-brand/source-tool-brand';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

/** The creator byline reads as a single line of text; its reach is widened rather than its height. */
const CREATOR_ROW_HEIGHT = 32;
/** The made-with tile, the creator avatar's size on the other side of the row. */
const MADE_WITH_LOGO_SIZE = 22;
/** Two caption lines at this height stay inside the creator row (2 × 15 ≤ 32), so a badge of two lines grows nothing. */
const MADE_WITH_LINE_HEIGHT = 15;

/**
 * How long a finger must rest on the card before it presses down. A feed is
 * mostly scrolled, and a swipe that starts on the media would otherwise spring
 * the whole card down and back at the start of every scroll. Native lists wait
 * the same way: Android holds the pressed state inside a scrolling container for
 * its 100ms tap timeout, and UIScrollView delays content touches until it can
 * tell a scroll from a tap. A quicker tap still presses and opens.
 */
const CARD_PRESS_DELAY_MS = 100;
import { verticalHitSlop } from '@/lib/hit-target';

/**
 * The card chrome shared by the Home feed and the Profile media feed: a thin
 * attribution line, title, rounded media, caption, and quiet actions. Posts
 * sit on the page itself and are separated by a hairline, without an outer
 * card or clipping layer. A text post keeps its body below the title.
 *
 * Both surfaces compose this rather than owning their own copy — the Profile
 * tabs previously rendered a separately-authored card that drifted into a
 * different visual language, which is exactly what this prevents.
 */
export function FeedCardShell({
  actions,
  body,
  creditLine,
  categoryLabel,
  modelLabel,
  madeWith,
  creatorAvatar,
  creatorLabel,
  creatorName,
  creatorPress,
  onMorePress,
  moreAccessibilityLabel,
  renderMoreMenu,
  media,
  mediaOverlay,
  player,
  readMore,
  onOpen,
  onOpenTouchStart,
  nativeZoom = false,
  openAccessibilityLabel,
  statusChip,
  timeLabel,
  title,
}: {
  actions: ReactNode;
  body?: ReactNode;
  /**
   * A remix's credit (`RemixCreditLine`), under the title: a target of its own,
   * so never inside the card's open button, where VoiceOver would not reach it.
   */
  creditLine?: ReactNode | null;
  /** The media kind ("Image", "Video"): Profile's header. Home draws `madeWith` instead. */
  categoryLabel?: string;
  /**
   * The model the post was made with, drawn after the category ("Video ·
   * Kling 2.5") where the web card's metadata line names it too. Absent when
   * the post names no model the catalog knows.
   */
  modelLabel?: string | null;
  /**
   * Home's header (owner, 2026-12-17): the platform's tile and name, with the
   * model, in place of the media kind. Given, it replaces `categoryLabel`;
   * null draws nothing there.
   */
  madeWith?: MadeWithBadge | null;
  creatorAvatar: string | null;
  creatorLabel: string;
  creatorName: string;
  /**
   * What the byline does: open the creator's page, read once the finger has
   * rested on it (`creatorProfilePress`). Without it, the byline is text.
   */
  creatorPress?: CreatorProfilePress | null;
  onMorePress: () => void;
  moreAccessibilityLabel: string;
  /**
   * Wraps the ⋮ in a native menu (`lib/native-menu.ts`): given the shell's own
   * button, as a function of its press handler, and the iOS trigger drawn to
   * match it, returns what to draw. The menu then runs `onMorePress` only where
   * native menus are missing. Without it, the ⋮ runs `onMorePress`.
   */
  renderMoreMenu?: (more: { trigger: NativeMenuTrigger; renderButton: (onPress: () => void) => ReactNode }) => ReactNode;
  media?: ReactNode;
  /**
   * Controls drawn over the media that own their taps, such as Home's speaker
   * (`FeedSoundButton`): above the card's open button rather than inside it,
   * where VoiceOver would read the card as one button and never reach them.
   * Positions itself over the media; it is laid over the open button's frame.
   */
  mediaOverlay?: ReactNode;
  /**
   * Controls that own their taps, such as an audio creation's player. Drawn
   * outside the card's open target: nested inside it, VoiceOver would read the
   * card as one button and never reach the play button.
   */
  player?: ReactNode;
  /** Its own tap target, beside the preview's ordinary post-open target. */
  readMore?: ReactNode;
  onOpen?: () => void;
  /**
   * The finger has gone down on the media: a chance to get its opening ready.
   * Raw touch start, not press-in — the press delay below holds press-in back
   * until most taps have already been released.
   */
  onOpenTouchStart?: () => void;
  /** Keep the measured source still while UIKit takes over its opening. */
  nativeZoom?: boolean;
  openAccessibilityLabel: string;
  /** Publish/visibility state for owned media. Home passes nothing. */
  statusChip?: ReactNode;
  timeLabel: string;
  title: string;
}) {
  const theme = useAppTheme();
  const moreButton = (onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={moreAccessibilityLabel}
      hitSlop={10}
      onPress={onPress}
      style={({ pressed }) => ({ width: 28, height: 32, alignItems: 'flex-end', justifyContent: 'center', opacity: pressed ? appTheme.opacity.pressed : 1 })}
    >
      <MoreVertical size={appTheme.icon.compact} color={theme.colors.faint} />
    </Pressable>
  );

  // The whole card presses down, not just the tapped region: the header and
  // action rows are separate targets, but the object under the thumb is the
  // card, and that is what should move. Native zoom needs that source to stay
  // at its measured size; UIKit supplies the motion for those media opens.
  const openMotion = usePressMotion(!onOpen || nativeZoom, { scale: appTheme.motion.scale.pressedCard });
  // No haptic: the press and the open's own motion answer the tap (owner,
  // 2026-11-27, `hig-vocabulary.test.ts`).
  const open = onOpen ? () => onOpen() : undefined;
  const headline = (
    <Text
      numberOfLines={media ? 2 : 3}
      style={{ color: theme.colors.text, ...appTheme.type.body, fontWeight: '700' }}
    >
      {title}
    </Text>
  );
  const heading = (
    <View
      style={{
        paddingTop: appTheme.spacing.compact,
        paddingBottom: appTheme.spacing.gap,
        gap: media ? 0 : appTheme.spacing.compact,
      }}
    >
      {headline}
      {/* Inside the media card's heading, which is no accessibility element of its own. */}
      {media ? creditLine : null}
      {media ? null : body}
    </View>
  );

  return (
    <MotionView
      style={[
        {
          position: 'relative',
          paddingHorizontal: FEED_CARD_MEDIA_INSET,
          paddingBottom: appTheme.spacing.gap,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
          // Only media has rounded corners; the scrolling post has no clip or shadow.
        },
        openMotion.animatedStyle,
      ]}
    >
      {/* Empty space between the card's controls shares the ordinary open
          action. This sits behind the controls so their own taps still win. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={openAccessibilityLabel}
        disabled={!onOpen}
        onPress={open}
        style={StyleSheet.absoluteFill}
      />
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: appTheme.spacing.compact,
          paddingTop: appTheme.spacing.gap,
        }}
      >
        {/* Labelled in both states: Android never clears a label that goes
            back to undefined, so "Open …" would outlive the link. */}
        <Pressable
          accessibilityRole={creatorPress ? 'button' : undefined}
          accessibilityLabel={creatorPress ? `Open ${creatorLabel}` : `${creatorLabel} · ${timeLabel}`}
          disabled={!creatorPress}
          {...creatorPress}
          hitSlop={verticalHitSlop(CREATOR_ROW_HEIGHT)}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 7,
            flex: 1,
            minHeight: CREATOR_ROW_HEIGHT,
            opacity: pressed && creatorPress ? appTheme.opacity.pressed : 1,
          })}
        >
          <CreatorAvatar uri={creatorAvatar} name={creatorName} size={22} />
          <Text numberOfLines={1} style={{ color: theme.colors.textSecondary, ...appTheme.type.caption, fontWeight: '800', flexShrink: 1 }}>
            {creatorLabel}
          </Text>
          <Text style={{ color: theme.colors.faint, ...appTheme.type.caption }}>
            {`· ${timeLabel}`}
          </Text>
        </Pressable>
        {statusChip}
        {/* The byline's mirror: the platform's tile, then its name over the
            model, two short lines inside the row's own height. "Magic Booklet
            · Kling 4.5 Preview" on one line is wider than the half of the row
            the badge may take on a phone; stacked, each line ends on its own,
            so a long model never takes the platform's name with it, nor a long
            platform the model. */}
        {madeWith !== undefined ? (
          madeWith ? (
            <View
              accessible
              accessibilityLabel={madeWith.accessibilityLabel}
              style={{ flexShrink: 1, maxWidth: '50%', flexDirection: 'row', alignItems: 'center', gap: 6 }}
            >
              <SourceToolLogo slug={madeWith.tool.slug} label={madeWith.tool.label} size={MADE_WITH_LOGO_SIZE} />
              <View style={{ flexShrink: 1 }}>
                <Text numberOfLines={1} style={{ color: theme.colors.textSecondary, ...appTheme.type.caption, fontWeight: '700', lineHeight: MADE_WITH_LINE_HEIGHT }}>
                  {madeWith.platform}
                </Text>
                {madeWith.model ? (
                  <Text numberOfLines={1} style={{ color: theme.colors.faint, ...appTheme.type.caption, lineHeight: MADE_WITH_LINE_HEIGHT }}>
                    {madeWith.model}
                  </Text>
                ) : null}
              </View>
            </View>
          ) : null
        ) : categoryLabel ? (
          <View style={{ flexShrink: 1, maxWidth: '50%' }}>
            <Text numberOfLines={1} style={{ color: theme.colors.faint, ...appTheme.type.caption }}>
              {modelLabel ? `${categoryLabel} · ${modelLabel}` : categoryLabel}
            </Text>
          </View>
        ) : null}
        {renderMoreMenu ? renderMoreMenu({
          trigger: {
            width: 28,
            height: 32,
            iconSize: appTheme.icon.compact,
            iconColor: theme.colors.faint,
            vertical: true,
            alignment: 'trailing',
            hitSlop: 10,
          },
          renderButton: moreButton,
        }) : moreButton(onMorePress)}
      </View>

      {media ? (
        <Pressable accessible={false} disabled={!onOpen} onPress={open}>
          {heading}
        </Pressable>
      ) : null}

      {/* One shape whether or not an overlay is drawn: the overlay comes and
          goes after the open button, so the media inside it never remounts. */}
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={openAccessibilityLabel}
          disabled={!onOpen}
          onPress={open}
          onPressIn={openMotion.onPressIn}
          onPressOut={openMotion.onPressOut}
          onTouchStart={onOpenTouchStart}
          unstable_pressDelay={CARD_PRESS_DELAY_MS}
        >
          {media ?? heading}
        </Pressable>
        {media ? mediaOverlay : null}
      </View>

      {media && body ? (
        <Pressable
          accessible={false}
          disabled={!onOpen}
          onPress={open}
          style={{ paddingTop: appTheme.spacing.compact }}
        >
          {body}
        </Pressable>
      ) : null}

      {readMore}

      {/* A written post's heading is the card's open button and holds its text, so its credit
          follows the text and its Read more. */}
      {!media && creditLine ? (
        <View style={{ paddingTop: appTheme.spacing.compact }}>{creditLine}</View>
      ) : null}

      {player}

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 6,
          paddingTop: appTheme.spacing.compact,
        }}
      >
        {actions}
      </View>

    </MotionView>
  );
}

export function FeedCardAction({
  accessibilityLabel,
  controlRef,
  disabled,
  icon,
  label,
  loading,
  onPress,
  selected,
  tone,
}: {
  accessibilityLabel: string;
  /** The control itself, for a host that moves focus back to it (Home's thread beside the feed). */
  controlRef?: Ref<View>;
  disabled?: boolean;
  icon: ReactNode;
  label?: string;
  /** Swaps the glyph for a spinner and blocks repeat taps while a request is in flight. */
  loading?: boolean;
  onPress: () => void;
  /**
   * Set where the action is a toggle: true while what it opens is open beside
   * the card (the comments beside Home's feed), drawn coral on the selected
   * tint and said as selected. Left out, the action is the button it always was.
   */
  selected?: boolean;
  tone?: 'default' | 'primary' | 'success' | 'warning' | 'commerce';
}) {
  const theme = useAppTheme();
  const labelColor = selected ? theme.colors.primary : tone === 'primary'
    ? theme.colors.primary
    : tone === 'success'
      ? theme.colors.success
      : tone === 'warning'
        ? theme.colors.warning
        : tone === 'commerce'
          ? theme.colors.commerce
          : theme.colors.faint;
  const motion = usePressMotion(Boolean(disabled || loading), { scale: appTheme.motion.scale.pressedControl });

  return (
    <MotionView style={motion.animatedStyle}>
      <Pressable
        ref={controlRef}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={selected === undefined
          ? { disabled: Boolean(disabled || loading), busy: Boolean(loading) }
          : { disabled: Boolean(disabled || loading), busy: Boolean(loading), selected }}
        disabled={disabled || loading}
        onPress={onPress}
        onPressIn={motion.onPressIn}
        onPressOut={motion.onPressOut}
        style={{
          minHeight: 44,
          minWidth: label ? 56 : 44,
          borderRadius: appTheme.radii.pill,
          borderWidth: 1,
          borderColor: selected ? theme.colors.primary : theme.colors.border,
          ...(selected ? { backgroundColor: theme.colors.selected } : null),
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          paddingHorizontal: appTheme.spacing.compact,
          opacity: disabled || loading ? appTheme.opacity.pressed : 1,
        }}
      >
        {loading ? <ActivityIndicator color={labelColor} size="small" /> : icon}
        {label ? (
          <Text style={{ color: labelColor, ...appTheme.type.caption, fontWeight: '800' }}>
            {label}
          </Text>
        ) : null}
      </Pressable>
    </MotionView>
  );
}
