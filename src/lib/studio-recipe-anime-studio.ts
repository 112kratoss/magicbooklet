import 'server-only';

import { writeAnimeStudioScene } from '@/lib/anime-studio-writer';
import type { StudioRecipe } from '@/lib/studio-recipe';
import {
  ANIME_STUDIO_ASPECT_RATIO,
  ANIME_STUDIO_FRAME_MODEL_ID,
  ANIME_STUDIO_FRAME_RESOLUTION,
  ANIME_STUDIO_NAME,
  ANIME_STUDIO_TEMPLATE_ID,
  ANIME_STUDIO_VIDEO_MODEL_ID,
} from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

/** Anime Studio (docs/plans/anime-studio-plan-2026-12-21.md): an idea in, an anime clip out. */
export const ANIME_STUDIO_RECIPE: StudioRecipe = {
  id: ANIME_STUDIO_TEMPLATE_ID,
  name: ANIME_STUDIO_NAME,
  takes: { idea: 'required', frames: true, pictures: { min: 0, max: 0 } },
  frame: { modelId: ANIME_STUDIO_FRAME_MODEL_ID, resolution: ANIME_STUDIO_FRAME_RESOLUTION },
  film: { modelId: ANIME_STUDIO_VIDEO_MODEL_ID },
  aspectRatios: [ANIME_STUDIO_ASPECT_RATIO],
  // Read when called, so a test's stand-in for the writer is the one that runs.
  write: (input) => writeAnimeStudioScene(input),
  words: { nothingGiven: 'Type an idea for the scene.' },
};
