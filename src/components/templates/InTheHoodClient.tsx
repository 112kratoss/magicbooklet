'use client';

/**
 * In the Hood on the web: a character's name, a picture of them, or both, and one price. The server
 * works out who they are, draws them on the block and films it (`src/lib/in-the-hood-writer.ts`);
 * this page only starts the run and follows it (`useStudioRun.ts`).
 */

import { useState } from 'react';

import { Text } from '@/components/DesignSystem';
import {
  AddPicture,
  ChosenPicture,
  StudioIdeaField,
  StudioTemplatePage,
  useChosenPicture,
  useStudioPageKey,
} from '@/components/templates/StudioTemplatePage';
import { useStudioRun } from '@/components/templates/useStudioRun';
import { normalizeAnimeStudioIdea } from '../../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';
import {
  IN_THE_HOOD_NAME,
  IN_THE_HOOD_PLACEHOLDER,
  IN_THE_HOOD_TAGLINE,
  IN_THE_HOOD_TEMPLATE_ID,
} from '../../../ugc-mobile/lib/in-the-hood-policy/in-the-hood-policy';
import { PRESET_CONSENT_LINE } from '../../../ugc-mobile/lib/preset-policy/preset-policy';

export default function InTheHoodClient({ off = false }: { off?: boolean }) {
  return <InTheHoodPage key={useStudioPageKey()} off={off} />;
}

function InTheHoodPage({ off }: { off: boolean }) {
  const [character, setCharacter] = useState('');
  const [picture, choosePicture] = useChosenPicture();
  const studio = useStudioRun({
    template: IN_THE_HOOD_TEMPLATE_ID,
    returnUrl: '/templates/in-the-hood',
    quote: { pictureCount: picture ? 1 : 0 },
    words: character,
    ready: picture !== null || normalizeAnimeStudioIdea(character).length > 0,
    pictures: picture ? [picture.file] : [],
    given: (pictures) => ({ idea: character, pictures }),
    onStarted: () => {
      setCharacter('');
      choosePicture(null);
    },
  });

  return (
    <StudioTemplatePage name={IN_THE_HOOD_NAME} tagline={IN_THE_HOOD_TAGLINE} studio={studio} off={off}>
      <StudioIdeaField id="in-the-hood-character" label="Character" placeholder={IN_THE_HOOD_PLACEHOLDER} value={character} onChange={setCharacter} />
      <div>
        <Text variant="bodySm" className="font-bold text-white">Picture</Text>
        <Text variant="bodySm" className="mt-1">
          {picture ? PRESET_CONSENT_LINE : 'A name or a picture is enough. Both is fine too.'}
        </Text>
        {picture ? (
          <div className="mt-3 w-36">
            <ChosenPicture name="picture" src={picture.preview} aspectRatio="3 / 4" onRemove={() => choosePicture(null)} />
          </div>
        ) : (
          <AddPicture
            label="Add a picture"
            onPick={choosePicture}
            className="mt-3 inline-flex rounded-full border-white/15 px-4 py-2 text-sm text-white"
          />
        )}
      </div>
    </StudioTemplatePage>
  );
}
