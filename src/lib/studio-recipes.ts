import 'server-only';

import type { StudioRecipe } from '@/lib/studio-recipe';
import { ANIME_STUDIO_RECIPE } from '@/lib/studio-recipe-anime-studio';
import { IN_THE_HOOD_RECIPE } from '@/lib/studio-recipe-in-the-hood';
import { MANGA_TO_ANIME_RECIPE } from '@/lib/studio-recipe-manga-to-anime';

/** Every template the studio's engine makes. A new one is a line here (`studio-recipe.ts`). */
export const STUDIO_RECIPES: readonly StudioRecipe[] = [
  ANIME_STUDIO_RECIPE,
  IN_THE_HOOD_RECIPE,
  MANGA_TO_ANIME_RECIPE,
];

/** The recipe of a template, or null for one this build does not make. */
export function findStudioRecipe(template: string | null | undefined): StudioRecipe | null {
  return STUDIO_RECIPES.find((recipe) => recipe.id === template) ?? null;
}

/** The templates this build makes: a pass leaves the runs of any other to the build that does. */
export function studioTemplateIds(): string[] {
  return STUDIO_RECIPES.map((recipe) => recipe.id);
}
