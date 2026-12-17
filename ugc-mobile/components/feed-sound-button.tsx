import { Volume2, VolumeX } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { haptic } from '@/lib/haptics';
import { MIN_HIT_TARGET_PT } from '@/lib/hit-target';
import { toggleFeedSoundMuted } from '@/lib/feed-sound';
import { appTheme, mediaColors } from '@/lib/theme';

/** The glass disc the speaker sits on: smaller than the 44pt place it answers in. */
const DISC_SIZE = 32;

/**
 * Home's speaker (owner, 2026-12-17): turns the feed's sound on or off from
 * the card, for this clip and every one after it (lib/feed-sound.ts). Drawn
 * over the bottom corner of a playing clip that has sound to give, outside the
 * card's open button, so VoiceOver and TalkBack reach it as its own control.
 */
export function FeedSoundButton({ muted }: { muted: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={muted ? 'Turn sound on' : 'Turn sound off'}
      onPress={() => {
        haptic.select();
        toggleFeedSoundMuted();
      }}
      style={({ pressed }) => ({
        width: MIN_HIT_TARGET_PT,
        height: MIN_HIT_TARGET_PT,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? appTheme.opacity.pressed : 1,
      })}
    >
      <View
        style={{
          width: DISC_SIZE,
          height: DISC_SIZE,
          borderRadius: DISC_SIZE / 2,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: mediaColors.mediaChip,
        }}
      >
        {muted
          ? <VolumeX size={appTheme.icon.sm} color={mediaColors.onMedia} />
          : <Volume2 size={appTheme.icon.sm} color={mediaColors.onMedia} />}
      </View>
    </Pressable>
  );
}
