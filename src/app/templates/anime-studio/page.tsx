import type { Metadata } from 'next';

import { OptionalAuth } from '@/components/RouteAuthBoundary';
import AnimeStudioClient from '@/components/templates/AnimeStudioClient';
import { createMetadata } from '@/lib/seo';
import { loadShownStudioTemplates } from '@/lib/studio-template-switches';
import {
  ANIME_STUDIO_NAME,
  ANIME_STUDIO_TAGLINE,
} from '../../../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

// Kept ready-made for everyone; the console's switch has it drawn again (`invalidateStudioTemplatePages`).
export const revalidate = 3600;

const isOff = async () => !(await loadShownStudioTemplates()).includes('anime-studio');

export async function generateMetadata(): Promise<Metadata> {
  return createMetadata({
    title: ANIME_STUDIO_NAME,
    description: ANIME_STUDIO_TAGLINE,
    path: '/templates/anime-studio',
    keywords: ['AI anime video', 'anime fight scene generator', 'AI anime clip'],
    noIndex: await isOff(),
  });
}

export default async function AnimeStudioPage() {
  return (
    <OptionalAuth>
      <AnimeStudioClient off={await isOff()} />
    </OptionalAuth>
  );
}
