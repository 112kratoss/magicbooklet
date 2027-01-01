import { Layers } from 'lucide-react-native';
import { Pressable, Text, View } from 'react-native';

import { hexWithAlpha } from '@/lib/eased-fade';
import {
  MULTI_CREATION_WORDS,
  multiCreationSelectionState,
} from '@/lib/multi-creation-post-policy/multi-creation-post-policy';
import { PROJECT_WORDS, projectSelectionState } from '@/lib/post-project-policy/post-project-policy';
import type { PostTogetherSelection } from '@/lib/post-together-selection';
import { appTheme, mediaColors } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

/**
 * The library's choosing of several creations (owner, 2026-12-22 and 2026-12-23), in three parts:
 * the switch beside the creations' filter, the mark on each tile while selecting, and the bar along
 * the bottom that says how many are chosen and opens a post of them or a project.
 */

/** The switch: Select, or Cancel while selecting. */
export function PostTogetherSwitch({ selection }: { selection: PostTogetherSelection }) {
  const theme = useAppTheme();
  const label = selection.active ? MULTI_CREATION_WORDS.cancel : PROJECT_WORDS.select;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={selection.active ? 'Cancel choosing creations' : 'Select creations'}
      accessibilityHint={selection.active ? undefined : 'For one post, or a project'}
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
 * The mark in a tile's corner while selecting: an empty ring, or the creation's number on coral. A
 * creation that cannot be chosen has no ring, only a veil over its reason; any other is veiled once a
 * project is full. Drawn over the picture, so its colours are the media's own; the tile is what is
 * pressed.
 */
export function PostTogetherTileMark({ position, blocked, refusal = null }: { position: number | null; blocked: boolean; refusal?: string | null }) {
  const theme = useAppTheme();
  const chosen = position !== null;
  return (
    <View pointerEvents="none" testID="post-together-tile-mark" style={{ position: 'absolute', inset: 0 }}>
      {blocked ? (
        <View style={{ position: 'absolute', inset: 0, justifyContent: 'flex-end', padding: 6, backgroundColor: hexWithAlpha(mediaColors.mediaGround, 0.6) }}>
          {refusal ? <Text numberOfLines={3} style={{ color: mediaColors.onMedia, ...appTheme.type.caption, fontWeight: '600' }}>{refusal}</Text> : null}
        </View>
      ) : null}
      {refusal && !chosen ? null : (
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
      )}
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
  if (position !== null) return `${title}, number ${position}. Double tap to take it out.`;
  if (refusal) return `${title}. ${refusal}.`;
  if (full) return `${title}. ${PROJECT_WORDS.selectFull}.`;
  return `Choose ${title}`;
}

/** The room the bar takes over the grid while something is chosen, for the rows behind it. */
export const POST_TOGETHER_BAR_ROOM = 124;

/**
 * The bar along the bottom while selecting: how many are chosen, Cancel, and the two ways on, each
 * to its composer with them in this order. Post together is there for as many as one post holds, a
 * project for any number; past five only the project is left. It floats over the grid, above the
 * tab bar.
 */
export function PostTogetherBar({
  count,
  bottom,
  onCancel,
  onPost,
  onProject,
}: {
  count: number;
  /** The room the tab bar takes at the bottom of the screen. */
  bottom: number;
  onCancel: () => void;
  onPost: () => void;
  onProject: () => void;
}) {
  const theme = useAppTheme();
  const { canPost } = multiCreationSelectionState(count);
  const { canMake, hint } = projectSelectionState(count);
  return (
    <View
      pointerEvents="box-none"
      style={{ position: 'absolute', left: 12, right: 12, bottom: bottom + 8, alignItems: 'center' }}
    >
      <View
        accessibilityRole="toolbar"
        accessibilityLabel={PROJECT_WORDS.selected}
        testID="post-together-bar"
        style={{
          width: '100%',
          maxWidth: 520,
          gap: 4,
          padding: 6,
          borderRadius: appTheme.radii.xl,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.panelSoft,
          ...theme.shadow.panel,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 12 }}>
          <Text
            accessibilityLiveRegion="polite"
            numberOfLines={1}
            style={{ flex: 1, minWidth: 0, color: theme.colors.text, ...appTheme.type.bodySm, fontWeight: '700', fontVariant: ['tabular-nums'] }}
          >
            {hint}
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
        </View>
        {canMake ? (
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {canPost ? <WayOn label={MULTI_CREATION_WORDS.postTogether} primary testID="post-together-continue" onPress={onPost} /> : null}
            <WayOn label={PROJECT_WORDS.makeProject} primary={!canPost} testID="make-project" onPress={onProject} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

function WayOn({ label, primary, testID, onPress }: { label: string; primary: boolean; testID: string; onPress: () => void }) {
  const theme = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: appTheme.touch.compact,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 12,
        borderRadius: appTheme.radii.pill,
        backgroundColor: primary ? theme.colors.primaryFill : theme.colors.panel,
        opacity: pressed ? appTheme.opacity.pressed : 1,
      })}
    >
      <Text numberOfLines={1} style={{ color: primary ? theme.colors.onPrimary : theme.colors.text, ...appTheme.type.bodySm, fontWeight: '800' }}>
        {label}
      </Text>
    </Pressable>
  );
}
