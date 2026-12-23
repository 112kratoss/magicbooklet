import type { ComponentType } from 'react';

import { InTheHoodCard } from './InTheHoodCard';
import { AnimeStudioCard } from './TemplatePrimitives';

/**
 * The templates Anime Studio's engine makes, as Templates shows them ahead of the catalog's own: a
 * new one is its card and a line here. The app's list is `ugc-mobile/components/studio-template-cards.tsx`.
 */
export const STUDIO_TEMPLATE_CARDS: ReadonlyArray<Readonly<{ template: string; Card: ComponentType }>> = [
  { template: 'anime-studio', Card: AnimeStudioCard },
  { template: 'in-the-hood', Card: InTheHoodCard },
];
