import type { Metadata } from 'next';

import { OptionalAuth } from '@/components/RouteAuthBoundary';
import MangaToAnimeClient from '@/components/templates/MangaToAnimeClient';
import { createMetadata } from '@/lib/seo';
import { loadShownStudioTemplates } from '@/lib/studio-template-switches';
import {
  MANGA_TO_ANIME_NAME,
  MANGA_TO_ANIME_TAGLINE,
} from '../../../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';

// Kept ready-made for everyone; the console's switch has it drawn again (`invalidateStudioTemplatePages`).
export const revalidate = 3600;

const isOff = async () => !(await loadShownStudioTemplates()).includes('manga-to-anime');

export async function generateMetadata(): Promise<Metadata> {
  return createMetadata({
    title: MANGA_TO_ANIME_NAME,
    description: MANGA_TO_ANIME_TAGLINE,
    path: '/templates/manga-to-anime',
    keywords: ['manga to anime', 'AI manga animation', 'turn manga into anime', 'comic to video'],
    noIndex: await isOff(),
  });
}

export default async function MangaToAnimePage() {
  return (
    <OptionalAuth>
      <MangaToAnimeClient off={await isOff()} />
    </OptionalAuth>
  );
}
