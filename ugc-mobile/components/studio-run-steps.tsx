import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { MediaPreview } from '@/components/media-preview';
import { AppText } from '@/components/ui';
import {
  studioCreditsLine,
  studioRunClock,
  studioSceneShape,
  studioStepPrice,
  type AnimeStudioRunView,
  type StudioUpdate,
} from '@/lib/anime-studio-policy/anime-studio-policy';
import { MIN_HIT_TARGET_PT } from '@/lib/hit-target';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

/** The width of a step's time, which what is under its words starts after. */
const TIME_WIDTH = 40;

/** How tall a scene is drawn: a wide one as a strip, a tall one high enough to be watched where it is. */
export function studioSceneHeight(aspectRatio: string): number {
  return studioSceneShape(aspectRatio).tall ? 420 : 200;
}

/**
 * What a scene's making tells the person, step by step (owner, 2026-12-27): when, what was done, the
 * picture or clip it made, what it charged, and more about it for whoever opens it. A finished scene
 * has its clip to look at, so its steps wait behind one row.
 */
export function StudioRunSteps({ run, sceneHeight, tall }: { run: AnimeStudioRunView; sceneHeight: number; tall: boolean }) {
  const finished = run.status === 'succeeded';
  const [open, setOpen] = useState(false);
  const used = studioCreditsLine(run);
  if (!run.updates.length) return null;
  return (
    <View style={{ gap: appTheme.spacing.compact }}>
      {finished ? (
        <FoldRow open={open} label={['How it was made', used].filter(Boolean).join(', ')} onPress={() => setOpen((shown) => !shown)}>
          <AppText variant="bodySm" selectable={false}>How it was made</AppText>
          {used ? <AppText variant="caption" color="muted" selectable={false}>{used}</AppText> : null}
        </FoldRow>
      ) : null}
      {!finished || open ? run.updates.map((update, index) => (
        <Step
          key={`${update.at}-${index}`}
          update={update}
          time={studioRunClock(run.createdAt, update.at)}
          latest={!finished && index === run.updates.length - 1}
          // The finished clip is already on the card, above its steps.
          media={finished && update.media?.generationId === run.video?.generationId ? undefined : update.media}
          sceneHeight={sceneHeight}
          tall={tall}
        />
      )) : null}
      {!finished && used ? <AppText variant="caption" color="muted">{used}</AppText> : null}
    </View>
  );
}

function Step({ update, time, latest, media, sceneHeight, tall }: {
  update: StudioUpdate;
  time: string;
  latest: boolean;
  media: StudioUpdate['media'];
  sceneHeight: number;
  tall: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { text, details } = update;
  const cost = update.credits ? studioStepPrice(update.credits) : null;
  const words = (
    <>
      <AppText variant="bodySm" color={latest ? 'text' : 'muted'} selectable={!details} accessibilityLiveRegion={latest ? 'polite' : 'none'}>{text}</AppText>
      {cost ? <AppText variant="caption" color="muted" selectable={!details}>{cost}</AppText> : null}
    </>
  );
  return (
    <View style={{ gap: appTheme.spacing.compact }}>
      <View style={{ flexDirection: 'row', gap: appTheme.spacing.gap }}>
        <AppText variant="bodySm" color="muted" style={{ minWidth: TIME_WIDTH, fontVariant: ['tabular-nums'] }}>{time}</AppText>
        <View style={{ flex: 1 }}>
          {details
            ? <FoldRow open={open} label={[text, cost].filter(Boolean).join(' ')} onPress={() => setOpen((shown) => !shown)}>{words}</FoldRow>
            : words}
        </View>
      </View>
      {open && details ? (
        <View style={{ marginLeft: TIME_WIDTH + appTheme.spacing.gap, gap: appTheme.spacing.compact }}>
          {details.map(({ label, text: told }) => (
            <View key={label}>
              <AppText variant="caption" color="muted">{label}</AppText>
              <AppText variant="bodySm">{told}</AppText>
            </View>
          ))}
        </View>
      ) : null}
      {media?.url ? (
        media.kind === 'video'
          ? <MediaPreview url={media.url} kind="video" height={sceneHeight} />
          // A tall picture cut to fill the card would lose its head and feet: it is drawn whole, as its clip is.
          // One with a shape of its own, a character's sheet, has somebody at each end of it: whole as well.
          : <MediaPreview url={media.url} kind="image" height={media.aspectRatio ? studioSceneHeight(media.aspectRatio) : sceneHeight} nativeControls={false} letterbox={tall || media.aspectRatio !== undefined} />
      ) : null}
    </View>
  );
}

/** A row that opens what is under it: as tall as its words, with room around them for a finger. */
function FoldRow({ open, label, onPress, children }: { open: boolean; label: string; onPress: () => void; children: React.ReactNode }) {
  const theme = useAppTheme();
  // Two glyphs, not one turned: a transform on an icon turns it about its corner on Android, out of sight.
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: MIN_HIT_TARGET_PT, flexDirection: 'row', alignItems: 'flex-start', gap: appTheme.spacing.compact, opacity: pressed ? appTheme.opacity.pressed : 1 })}
    >
      <View style={{ flex: 1 }}>{children}</View>
      <Chevron color={theme.colors.textSecondary} size={appTheme.icon.default} />
    </Pressable>
  );
}
