import { Text, View } from 'react-native';

import { SourceToolLogo } from '@/components/source-tool-logo';
import { hexWithAlpha } from '@/lib/eased-fade';
import {
  creationChipLabel,
  type PostMediaCreation,
} from '@/lib/multi-creation-post-policy/multi-creation-post-policy';
import { appTheme, mediaColors } from '@/lib/theme';

/**
 * Over the media of a post of several creations (owner, 2026-12-22): the creation in view, named
 * by its model, and its place in the post ("Kling 4.0 2/3"), where a gallery shows its count
 * alone. It is drawn over pictures, so its colours are the media's own in both schemes. A screen
 * reader hears it once, as "Kling 4.0, creation 2 of 3"; it is never a control.
 */
export function CreationChip({
  creation,
  index,
  total,
  maxWidth,
}: {
  creation: PostMediaCreation;
  index: number;
  total: number;
  /** The most the chip may take of the media's width: a long model name is cut, the place never. */
  maxWidth?: number;
}) {
  const label = creationChipLabel(creation, index, total);
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={label.spoken}
      testID="creation-chip"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        maxWidth,
        borderRadius: appTheme.radii.pill,
        borderWidth: 1,
        borderColor: hexWithAlpha(mediaColors.onMedia, 0.1),
        backgroundColor: hexWithAlpha(mediaColors.mediaGround, 0.68),
        paddingLeft: 4,
        paddingRight: 10,
        paddingVertical: 3,
      }}
    >
      <SourceToolLogo label={label.name} size={18} />
      <Text
        numberOfLines={1}
        style={{ flexShrink: 1, color: mediaColors.onMedia, ...appTheme.type.caption, fontWeight: '800' }}
      >
        {label.name}
      </Text>
      <Text
        style={{
          color: hexWithAlpha(mediaColors.onMedia, 0.72),
          ...appTheme.type.caption,
          fontWeight: '700',
          fontVariant: ['tabular-nums'],
        }}
      >
        {label.position}
      </Text>
    </View>
  );
}
