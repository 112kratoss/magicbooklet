import { ImagePlus } from 'lucide-react-native';
import { useCallback, useState } from 'react';

import { StudioBox, StudioPicture, StudioTemplateScreen } from '@/components/studio-template-screen';
import { AppText, SecondaryButton } from '@/components/ui';
import { isAnimeStudioIdeaTooLong, normalizeAnimeStudioIdea } from '@/lib/anime-studio-policy/anime-studio-policy';
import {
  IN_THE_HOOD_NAME,
  IN_THE_HOOD_PLACEHOLDER,
  IN_THE_HOOD_TAGLINE,
  IN_THE_HOOD_TEMPLATE_ID,
} from '@/lib/in-the-hood-policy/in-the-hood-policy';
import { PRESET_CONSENT_LINE } from '@/lib/preset-policy/preset-policy';
import { pickPicture, useStudioRun, type PickedPicture } from '@/lib/use-studio-run';

/**
 * In the Hood in the app: a character's name, a picture of them, or both, and one price. The server
 * works out who they are, draws them on the block and films it; the screen starts the run and
 * follows it (`lib/use-studio-run.ts`). The web's page is `src/components/templates/InTheHoodClient.tsx`.
 */
export function InTheHoodScreen() {
  const [character, setCharacter] = useState('');
  const [picture, setPicture] = useState<PickedPicture | null>(null);
  const clearBox = useCallback(() => {
    setCharacter('');
    setPicture(null);
  }, []);
  const studio = useStudioRun({
    template: IN_THE_HOOD_TEMPLATE_ID,
    name: IN_THE_HOOD_NAME,
    quote: { pictureCount: picture ? 1 : 0 },
    ready: (picture !== null || normalizeAnimeStudioIdea(character).length > 0) && !isAnimeStudioIdeaTooLong(character),
    pictures: picture ? [picture] : [],
    given: (pictures) => ({ idea: character, pictures }),
    clearBox,
  });
  const { locked } = studio;

  const choosePicture = async () => {
    const picked = await pickPicture();
    if (picked) setPicture(picked);
  };

  return (
    <StudioTemplateScreen name={IN_THE_HOOD_NAME} tagline={IN_THE_HOOD_TAGLINE} returnTo="/templates/in-the-hood" studio={studio}>
      <StudioBox label="Character" placeholder={IN_THE_HOOD_PLACEHOLDER} words={character} onChangeWords={setCharacter} studio={studio}>
        {picture ? (
          <StudioPicture uri={picture.uri} removeLabel="Remove the picture" locked={locked} onRemove={() => setPicture(null)} />
        ) : (
          <SecondaryButton label="Picture" accessibilityLabel="Add a picture of the character" icon={ImagePlus} disabled={locked} onPress={() => void choosePicture()} />
        )}
      </StudioBox>
      {picture ? <AppText variant="caption" color="muted">{PRESET_CONSENT_LINE}</AppText> : null}
    </StudioTemplateScreen>
  );
}
