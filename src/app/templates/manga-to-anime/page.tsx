import type { Metadata } from 'next';

import { OptionalAuth } from '@/components/RouteAuthBoundary';
import MangaToAnimeClient from '@/components/templates/MangaToAnimeClient';
import { createMetadata } from '@/lib/seo';
import {
  MANGA_TO_ANIME_NAME,
  MANGA_TO_ANIME_TAGLINE,
} from '../../../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';

export const metadata: Metadata = createMetadata({
  title: MANGA_TO_ANIME_NAME,
  description: MANGA_TO_ANIME_TAGLINE,
  path: '/templates/manga-to-anime',
  keywords: ['manga to anime', 'AI manga animation', 'turn manga into anime', 'comic to video'],
});

export default function MangaToAnimePage() {
  return (
    <OptionalAuth>
      <MangaToAnimeClient />
    </OptionalAuth>
  );
}
