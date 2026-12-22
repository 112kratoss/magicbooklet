import 'server-only';

import { MANGA_CLIP_SHAPES } from '@/lib/manga-page-reading';
import { MANGA_WRITE_BUDGET_MS, writeMangaToAnimeScene } from '@/lib/manga-to-anime-writer';
import type { StudioRecipe } from '@/lib/studio-recipe';
import {
  ANIME_STUDIO_FRAME_MODEL_ID,
  ANIME_STUDIO_FRAME_RESOLUTION,
  ANIME_STUDIO_VIDEO_MODEL_ID,
} from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';
import {
  MANGA_FAILURES,
  MANGA_FRAME_DROPPED,
  MANGA_MAX_PAGES,
  MANGA_NOTHING_GIVEN,
  MANGA_PAGE_REFUSALS,
  MANGA_STAGES,
  MANGA_TO_ANIME_NAME,
  MANGA_TO_ANIME_TEMPLATE_ID,
} from '../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';

/**
 * Manga to anime (owner, 2026-12-22): one to four comic pages in, in story order, and an anime clip
 * out. The writer reads the panels and picks the moments (`manga-to-anime-writer.ts`); the first
 * panel is coloured from the pages, all of them its references, and filmed in the panels' own shape.
 */
export const MANGA_TO_ANIME_RECIPE: StudioRecipe = {
  id: MANGA_TO_ANIME_TEMPLATE_ID,
  name: MANGA_TO_ANIME_NAME,
  takes: { idea: 'optional', frames: false, pictures: { min: 1, max: MANGA_MAX_PAGES } },
  frame: { modelId: ANIME_STUDIO_FRAME_MODEL_ID, resolution: ANIME_STUDIO_FRAME_RESOLUTION },
  // A panel the image model will not colour twice is filmed from the story, rather than not at all.
  filmsWithoutRefusedFrame: true,
  film: { modelId: ANIME_STUDIO_VIDEO_MODEL_ID },
  aspectRatios: MANGA_CLIP_SHAPES,
  // Reading pages of pictures takes a model longer than a typed idea.
  writeBudgetMs: MANGA_WRITE_BUDGET_MS,
  // Read when called, so a test's stand-in for the writer is the one that runs.
  write: (input) => writeMangaToAnimeScene(input),
  words: {
    nothingGiven: MANGA_NOTHING_GIVEN,
    stages: MANGA_STAGES,
    frameDropped: MANGA_FRAME_DROPPED,
    failures: MANGA_FAILURES,
    pictureRefusals: MANGA_PAGE_REFUSALS,
  },
};
