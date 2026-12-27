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
  // One agent writes the whole film (`anime-studio-director.ts`): a script of 15 seconds took it 149 to 271 seconds (2026-12-27).
  writeBudgetMs: 150_000,
  writesInCallsOfItsOwn: true,
  // Read when called, so a test's stand-in for the writer is the one that runs.
  write: (input) => writeAnimeStudioScene(input),
  words: {
    nothingGiven: 'Type an idea for the scene.',
    // Said by its writer, once it knows whether there is anything to write.
    writing: null,
    stages: { writing: 'Writing your story' },
  },
};
