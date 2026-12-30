'use client';

/**
 * Anime Studio on the web (docs/plans/anime-studio-plan-2026-12-21.md): an idea, an optional
 * start frame, an end frame beside it, and one price. The server writes the scene, draws the
 * frame when it needs one, films it, and rewrites and films again after a refusal; this page only
 * starts the run and follows it (`useStudioRun.ts`).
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
import {
  ANIME_STUDIO_IDEA_PLACEHOLDER,
  ANIME_STUDIO_NAME,
  ANIME_STUDIO_TAGLINE,
  ANIME_STUDIO_TEMPLATE_ID,
  normalizeAnimeStudioIdea,
} from '../../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

export default function AnimeStudioClient({ off = false }: { off?: boolean }) {
  return <AnimeStudioPage key={useStudioPageKey()} off={off} />;
}

function AnimeStudioPage({ off }: { off: boolean }) {
  const [idea, setIdea] = useState('');
  const [startPicture, chooseStartPicture] = useChosenPicture();
  // Offered, and sent, only while there is a start frame: the model takes no end frame alone.
  const [endPicture, chooseEndPicture] = useChosenPicture();
  const studio = useStudioRun({
    template: ANIME_STUDIO_TEMPLATE_ID,
    returnUrl: '/templates/anime-studio',
    quote: { hasStartFrame: startPicture !== null },
    words: idea,
    ready: normalizeAnimeStudioIdea(idea).length > 0,
    pictures: startPicture ? [startPicture.file, ...(endPicture ? [endPicture.file] : [])] : [],
    given: ([startFrame, endFrame]) => ({ idea, startFrame, endFrame }),
    onStarted: () => {
      setIdea('');
      chooseStartPicture(null);
      chooseEndPicture(null);
    },
  });

  return (
    <StudioTemplatePage name={ANIME_STUDIO_NAME} tagline={ANIME_STUDIO_TAGLINE} studio={studio} off={off}>
      <StudioIdeaField id="anime-studio-idea" label="Your idea" placeholder={ANIME_STUDIO_IDEA_PLACEHOLDER} value={idea} onChange={setIdea} />
      <div>
        <Text variant="bodySm" className="font-bold text-white">Start frame (optional)</Text>
        {/* Three lines of one length, so a picture chosen or taken out moves nothing below. */}
        <Text variant="bodySm" className="mt-1">
          {!startPicture
            ? 'Leave it empty and the studio draws one when the scene needs it.'
            : endPicture
              ? 'Your clip opens on the first picture and ends on the second.'
              : 'Your clip opens on this picture. Add another for it to end on.'}
        </Text>
        {startPicture ? (
          <div className="mt-3 grid max-w-md grid-cols-2 items-start gap-3">
            <ChosenPicture name="start frame" caption="Start" src={startPicture.preview} onRemove={() => chooseStartPicture(null)} />
            {endPicture ? (
              <ChosenPicture name="end frame" caption="End" src={endPicture.preview} onRemove={() => chooseEndPicture(null)} />
            ) : (
              <AddPicture
                label="Add an end frame"
                onPick={chooseEndPicture}
                className="flex aspect-video flex-col justify-center rounded-ui-xl border-dashed border-[var(--ui-border-default)] bg-[var(--ui-surface-inset)] px-3 text-center text-xs text-[var(--ui-text-muted)] hover:text-[var(--ui-text-secondary)]"
              />
            )}
          </div>
        ) : (
          <AddPicture
            label="Add a picture"
            onPick={chooseStartPicture}
            className="mt-3 inline-flex rounded-full border-white/15 px-4 py-2 text-sm text-white"
          />
        )}
      </div>
    </StudioTemplatePage>
  );
}
