import type { Metadata } from 'next';

import { OptionalAuth } from '@/components/RouteAuthBoundary';
import AnimeStudioClient from '@/components/templates/AnimeStudioClient';
import { createMetadata } from '@/lib/seo';
import {
  ANIME_STUDIO_NAME,
  ANIME_STUDIO_TAGLINE,
} from '../../../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

export const metadata: Metadata = createMetadata({
  title: ANIME_STUDIO_NAME,
  description: ANIME_STUDIO_TAGLINE,
  path: '/templates/anime-studio',
  keywords: ['AI anime video', 'anime fight scene generator', 'AI anime clip'],
});

export default function AnimeStudioPage() {
  return (
    <OptionalAuth>
      <AnimeStudioClient />
    </OptionalAuth>
  );
}
