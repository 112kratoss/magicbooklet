import { ANIME_STUDIO_NAME } from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';
import { IN_THE_HOOD_NAME, IN_THE_HOOD_TEMPLATE_ID } from '../../ugc-mobile/lib/in-the-hood-policy/in-the-hood-policy';

/**
 * The pages of the templates the studio's engine makes (`studio-recipes.ts`), in the order Templates
 * draws their cards: what the sitemap and that page's own list, for search engines, name. No stored
 * row lists them, since they are part of the site. A new template is a line here, and
 * `studio-templates-policy.test.ts` fails without it. Kept apart from the recipes, so neither page
 * loads the writers.
 */
export const STUDIO_TEMPLATE_PAGES: ReadonlyArray<Readonly<{ slug: string; name: string }>> = [
  { slug: 'anime-studio', name: ANIME_STUDIO_NAME },
  { slug: IN_THE_HOOD_TEMPLATE_ID, name: IN_THE_HOOD_NAME },
];
