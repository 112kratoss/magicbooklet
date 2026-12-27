import { ImagePlus, Plus } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';

import { STUDIO_PICTURE_SIZE, StudioBox, StudioPicture, StudioTemplateScreen } from '@/components/studio-template-screen';
import { AppText, SecondaryButton } from '@/components/ui';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import { pickPicture, useStudioRun, type PickedPicture } from '@/lib/use-studio-run';
import {
  ANIME_STUDIO_IDEA_PLACEHOLDER,
  ANIME_STUDIO_NAME,
  ANIME_STUDIO_TAGLINE,
  ANIME_STUDIO_TEMPLATE_ID,
  isAnimeStudioIdeaTooLong,
  normalizeAnimeStudioIdea,
} from '@/lib/anime-studio-policy/anime-studio-policy';

type FrameSlot = 'start' | 'end';
type PickedFrames = Readonly<Record<FrameSlot, PickedPicture | null>>;
const NO_FRAMES: PickedFrames = { start: null, end: null };

/**
 * Anime Studio in the app (docs/plans/anime-studio-plan-2026-12-21.md): an idea, an optional start
 * frame, an end frame beside it, and one price. The server writes, draws, films and refilms after a
 * refusal on its own; the screen starts the run and follows it (`lib/use-studio-run.ts`). The web's
 * page is `src/components/templates/AnimeStudioClient.tsx`.
 */
export function AnimeStudioScreen() {
  const [idea, setIdea] = useState('');
  // The end frame is offered, and sent, only while there is a start frame: the model takes none alone.
  const [frames, setFrames] = useState<PickedFrames>(NO_FRAMES);
  const clearBox = useCallback(() => {
    setIdea('');
    setFrames(NO_FRAMES);
  }, []);
  const studio = useStudioRun({
    template: ANIME_STUDIO_TEMPLATE_ID,
    name: ANIME_STUDIO_NAME,
    quote: { hasStartFrame: frames.start !== null },
    ready: normalizeAnimeStudioIdea(idea).length > 0 && !isAnimeStudioIdeaTooLong(idea),
    pictures: frames.start ? [frames.start, ...(frames.end ? [frames.end] : [])] : [],
    given: ([startFrame, endFrame]) => ({ idea, startFrame, endFrame }),
    clearBox,
  });
  const { locked } = studio;

  const setFrame = (slot: FrameSlot, picked: PickedPicture | null) => setFrames((current) => ({ ...current, [slot]: picked }));
  const chooseFrame = async (slot: FrameSlot) => {
    const picked = await pickPicture();
    if (picked) setFrame(slot, picked);
  };

  return (
    <StudioTemplateScreen name={ANIME_STUDIO_NAME} tagline={ANIME_STUDIO_TAGLINE} returnTo="/templates/anime-studio" studio={studio}>
      <StudioBox label="Your idea" placeholder={ANIME_STUDIO_IDEA_PLACEHOLDER} words={idea} onChangeWords={setIdea} studio={studio}>
        {frames.start ? (
          <View style={{ flexDirection: 'row', gap: appTheme.spacing.compact }}>
            <StudioPicture uri={frames.start.uri} removeLabel="Remove the start frame" locked={locked} onRemove={() => setFrame('start', null)} />
            {frames.end ? (
              <StudioPicture uri={frames.end.uri} removeLabel="Remove the end frame" locked={locked} onRemove={() => setFrame('end', null)} />
            ) : (
              <EndFramePlace locked={locked} onPress={() => void chooseFrame('end')} />
            )}
          </View>
        ) : (
          <SecondaryButton label="Start frame" accessibilityLabel="Add a start frame" icon={ImagePlus} disabled={locked} onPress={() => void chooseFrame('start')} />
        )}
      </StudioBox>
    </StudioTemplateScreen>
  );
}

/** Where the end frame goes, beside the start frame: the size of its picture, so picking one moves nothing. */
function EndFramePlace({ locked, onPress }: { locked: boolean; onPress: () => void }) {
  const theme = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Add an end frame"
      accessibilityHint="The clip finishes on this picture"
      accessibilityState={{ disabled: locked }}
      disabled={locked}
      onPress={onPress}
      style={({ pressed }) => ({
        ...STUDIO_PICTURE_SIZE,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: theme.colors.borderStrong,
        borderRadius: appTheme.radii.sm,
        borderCurve: 'continuous',
        opacity: locked ? appTheme.opacity.disabled : pressed ? appTheme.opacity.pressed : 1,
      })}
    >
      <Plus color={theme.colors.muted} size={appTheme.icon.xs} />
      <AppText variant="caption" color="muted" numberOfLines={1} maxFontSizeMultiplier={appTheme.typeScale.title}>End</AppText>
    </Pressable>
  );
}
