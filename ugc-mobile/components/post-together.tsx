import { Layers } from 'lucide-react-native';
import { Pressable, Text, View } from 'react-native';

import { hexWithAlpha } from '@/lib/eased-fade';
import {
  MULTI_CREATION_MAX_ITEMS,
  MULTI_CREATION_WORDS,
  multiCreationSelectionState,
} from '@/lib/multi-creation-post-policy/multi-creation-post-policy';
import type { PostTogetherSelection } from '@/lib/post-together-selection';
import { appTheme, mediaColors } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

/**
 * The library's "Post together" (owner, 2026-12-22), in three parts: the switch beside the
 * creations' filter, the mark on each tile while selecting, and the bar along the bottom that
 * says how many are chosen and opens the composer on them.
 */

/** The switch: "Post together", or Cancel while selecting. */
export function PostTogetherSwitch({ selection }: { selection: PostTogetherSelection }) {
  const theme = useAppTheme();
  const label = selection.active ? MULTI_CREATION_WORDS.cancel : MULTI_CREATION_WORDS.postTogether;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={selection.active ? 'Cancel choosing creations' : MULTI_CREATION_WORDS.postTogether}
      accessibilityHint={selection.active ? undefined : MULTI_CREATION_WORDS.selectHint}
      accessibilityState={{ selected: selection.active }}
      testID="post-together-switch"
      onPress={selection.active ? selection.cancel : selection.start}
      style={({ pressed }) => ({
        minHeight: appTheme.touch.compact,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 14,
        borderRadius: appTheme.radii.pill,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.panel,
        opacity: pressed ? appTheme.opacity.pressed : 1,
      })}
    >
      {selection.active ? null : <Layers size={appTheme.icon.xs} color={theme.colors.text} />}
      <Text numberOfLines={1} style={{ color: theme.colors.text, fontSize: 12, fontWeight: '800' }}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * The mark in a tile's corner while selecting: an empty ring, or the creation's number in the
 * post on coral. A creation that cannot go in such a post, and any other once five are chosen, is
 * veiled. Drawn over the picture, so its colours are the media's own; the tile is what is pressed.
 */
export function PostTogetherTileMark({ position, blocked }: { position: number | null; blocked: boolean }) {
  const theme = useAppTheme();
  const chosen = position !== null;
  return (
    <View pointerEvents="none" testID="post-together-tile-mark" style={{ position: 'absolute', inset: 0 }}>
      {blocked ? (
        <View style={{ position: 'absolute', inset: 0, backgroundColor: hexWithAlpha(mediaColors.mediaGround, 0.6) }} />
      ) : null}
      <View
        style={{
          position: 'absolute',
          top: 8,
          right: 8,
          width: 28,
          height: 28,
          borderRadius: appTheme.radii.pill,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: chosen ? 0 : 2,
          borderColor: hexWithAlpha(mediaColors.onMedia, blocked ? 0.3 : 1),
          backgroundColor: chosen ? theme.colors.primaryFill : hexWithAlpha(mediaColors.mediaGround, 0.5),
        }}
      >
        {chosen ? (
          <Text style={{ color: theme.colors.onPrimary, fontSize: 14, fontWeight: '800', fontVariant: ['tabular-nums'] }}>
            {position}
          </Text>
        ) : null}
      </View>
      {chosen ? (
        <View
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: appTheme.radii.sm,
            borderCurve: 'continuous',
            borderWidth: 2,
            borderColor: theme.colors.primaryFill,
          }}
        />
      ) : null}
    </View>
  );
}

/** What a screen reader hears for a tile while selecting. */
export function postTogetherTileLabel({
  title,
  position,
  refusal,
  full,
}: {
  title: string;
  position: number | null;
  refusal: string | null;
  full: boolean;
}): string {
  if (position !== null) return `${title}, number ${position} in the post. Double tap to take it out.`;
  if (refusal) return `${title}. ${refusal}.`;
  if (full) return `${title}. A post holds up to ${MULTI_CREATION_MAX_ITEMS} creations.`;
  return `Choose ${title}`;
}

/**
 * The bar along the bottom while selecting: how many are chosen, Cancel, and Post together,
 * which opens the composer once two are. It floats over the grid, above the tab bar.
 */
export function PostTogetherBar({
  count,
  bottom,
  onCancel,
  onPost,
}: {
  count: number;
  /** The room the tab bar takes at the bottom of the screen. */
  bottom: number;
  onCancel: () => void;
  onPost: () => void;
}) {
  const theme = useAppTheme();
  const state = multiCreationSelectionState(count);
  return (
    <View
      pointerEvents="box-none"
      style={{ position: 'absolute', left: 12, right: 12, bottom: bottom + 8, alignItems: 'center' }}
    >
      <View
        accessibilityRole="toolbar"
        accessibilityLabel={MULTI_CREATION_WORDS.postTogether}
        testID="post-together-bar"
        style={{
          width: '100%',
          maxWidth: 520,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingLeft: 18,
          paddingRight: 6,
          paddingVertical: 6,
          borderRadius: appTheme.radii.pill,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.panelSoft,
          ...theme.shadow.panel,
        }}
      >
        <Text
          accessibilityLiveRegion="polite"
          numberOfLines={1}
          style={{ flex: 1, minWidth: 0, color: theme.colors.text, ...appTheme.type.bodySm, fontWeight: '700', fontVariant: ['tabular-nums'] }}
        >
          {state.hint}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancel choosing creations"
          onPress={onCancel}
          style={({ pressed }) => ({
            minHeight: appTheme.touch.compact,
            justifyContent: 'center',
            paddingHorizontal: 12,
            opacity: pressed ? appTheme.opacity.pressed : 1,
          })}
        >
          <Text style={{ color: theme.colors.muted, ...appTheme.type.bodySm, fontWeight: '700' }}>
            {MULTI_CREATION_WORDS.cancel}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={MULTI_CREATION_WORDS.postTogether}
          accessibilityState={{ disabled: !state.canPost }}
          disabled={!state.canPost}
          testID="post-together-continue"
          onPress={onPost}
          style={({ pressed }) => ({
            minHeight: appTheme.touch.compact,
            justifyContent: 'center',
            paddingHorizontal: 18,
            borderRadius: appTheme.radii.pill,
            backgroundColor: state.canPost ? theme.colors.primaryFill : theme.colors.panel,
            opacity: pressed ? appTheme.opacity.pressed : 1,
          })}
        >
          <Text
            style={{
              color: state.canPost ? theme.colors.onPrimary : theme.colors.faint,
              ...appTheme.type.bodySm,
              fontWeight: '800',
            }}
          >
            {MULTI_CREATION_WORDS.postTogether}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
