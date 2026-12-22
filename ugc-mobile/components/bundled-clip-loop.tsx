import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { useWindowInView } from '@/lib/app-foreground';
import { useAutoplayPreviewsEnabled } from '@/lib/autoplay-preference';
import { FEED_VIDEO_VIEW_PROPS } from '@/lib/feed-video-view-props';
import { useReducedMotionAnswer } from '@/lib/motion';
import { useIsFocused } from '@/lib/navigation-hooks';

/**
 * A short silent clip shipped with the app, playing by itself, over and over,
 * on top of its own first frame. The frame is what shows until the clip has
 * drawn, if it cannot be drawn, and in its place under Reduce Motion or with
 * Autoplay previews at Never, for which no player is made. Wi-Fi only changes
 * nothing: the clip is on the phone. It plays only while its screen is in front
 * and the app can be seen. Decoration: what it sits in says what it is.
 */
export function BundledClipLoop({ clip, firstFrame }: { clip: number; firstFrame: number }) {
  // An answer, not a stand-in: a clip started before the phone has said so
  // would move for someone who asked for none.
  const reducedMotion = useReducedMotionAnswer();
  const previewsEnabled = useAutoplayPreviewsEnabled();
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
      <Image source={firstFrame} contentFit="cover" style={StyleSheet.absoluteFill} accessibilityIgnoresInvertColors />
      {previewsEnabled && reducedMotion === false ? <ClipLayer clip={clip} /> : null}
    </View>
  );
}

function ClipLayer({ clip }: { clip: number }) {
  const focused = useIsFocused();
  const inView = useWindowInView();
  const playing = focused && inView;
  const player = useVideoPlayer(clip, (instance) => {
    instance.loop = true;
    instance.muted = true;
    instance.volume = 0;
    instance.showNowPlayingNotification = false;
    instance.staysActiveInBackground = false;
    // A player keeps the screen on while it plays, and this one never ends.
    instance.keepScreenOnWhilePlaying = false;
    // Silent by construction, so it stays out of the audio session and music
    // already playing carries on (as the feed's previews do).
    instance.audioMixingMode = 'auto';
  });
  useEffect(() => {
    if (playing) player.play();
    else player.pause();
  }, [player, playing]);
  return (
    <VideoView
      {...FEED_VIDEO_VIEW_PROPS}
      player={player}
      contentFit="cover"
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.clip]}
    />
  );
}

const styles = StyleSheet.create({
  // Nothing of its own behind the clip, so the first frame shows until it draws.
  clip: { backgroundColor: 'transparent' },
});
