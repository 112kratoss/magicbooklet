import 'server-only';

import { MANGA_MOST_DRAWINGS } from '@/lib/manga-drawings';
import { checkMangaFilm } from '@/lib/manga-film-check';
import { mangaPageHandle } from '@/lib/manga-motion-script';
import { MANGA_CLIP_SHAPES } from '@/lib/manga-page-reading';
import { MANGA_DIRECTION_BUDGET_MS, MANGA_WRITE_BUDGET_MS, mangaFilmBrief, mangaTold, writeMangaToAnimeScene } from '@/lib/manga-to-anime-writer';
import { STUDIO_FRAME_DELETED, type StudioRecipe } from '@/lib/studio-recipe';
import {
  ANIME_STUDIO_FRAME_MODEL_ID,
  ANIME_STUDIO_FRAME_RESOLUTION,
  ANIME_STUDIO_VIDEO_MODEL_ID,
} from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';
import {
  MANGA_DRAWING_DELETED,
  MANGA_FAILURES,
  MANGA_LANGUAGES,
  MANGA_LOOK_UNSAID,
  MANGA_LOOKS,
  MANGA_MAX_PAGES,
  MANGA_NOTHING_GIVEN,
  MANGA_PAGE_REFUSALS,
  MANGA_STAGES,
  MANGA_TO_ANIME_NAME,
  MANGA_TO_ANIME_TEMPLATE_ID,
  MANGA_VIDEO_MODEL_ID,
} from '../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';

/**
 * Manga to anime (owner, 2026-12-22): one to four comic pages in, in story order, and an anime clip
 * out. The writer reads the panels, picks the moments and says how each moves (`manga-to-anime-writer.ts`),
 * and the film model is given the pages beside that.
 *
 * Filmed on HappyWan (owner, 2026-12-27: "change the model from kling to happy wan"). Kling 4.5 refused
 * published pages as pictures within a minute, and told of them in words it filmed what was not on them.
 * Before the film, a sheet of each main character and an empty picture of each place are drawn from the pages and
 * sent ahead of them (owner, 2026-12-30), in the look the person chose: given the black and white pages alone,
 * HappyWan filmed a moving black and white comic (clip 16, 2026-12-28), and given pictures of the acts it went back
 * to their poses (clip 21). Nano Banana 2 drew both fighters' sheets and both places of clip 32 right first time.
 */
const SHEET_MODEL_ID = 'nano-banana-2';

/**
 * The template as it was filmed until then: on Kling 4.5, from a first panel coloured from the pages, or from words
 * where the model knows the characters. A run begun so has its price, its script and its frame made for Kling, and is
 * finished so, however late it goes on (PR 1254's review). Nothing new is begun this way.
 */
const ON_KLING: StudioRecipe = {
  id: MANGA_TO_ANIME_TEMPLATE_ID,
  name: MANGA_TO_ANIME_NAME,
  takes: { idea: 'optional', frames: false, pictures: { min: 1, max: MANGA_MAX_PAGES } },
  frame: { modelId: ANIME_STUDIO_FRAME_MODEL_ID, resolution: ANIME_STUDIO_FRAME_RESOLUTION },
  // A panel the image model will not colour twice is filmed from the story, rather than not at all.
  filmsWithoutRefusedFrame: true,
  film: { modelId: ANIME_STUDIO_VIDEO_MODEL_ID },
  keepsRefusedFacesAway: true,
  aspectRatios: MANGA_CLIP_SHAPES,
  writeBudgetMs: MANGA_WRITE_BUDGET_MS,
  finishBudgetMs: MANGA_DIRECTION_BUDGET_MS,
  writesInCallsOfItsOwn: true,
  write: (input) => writeMangaToAnimeScene(input, {}, 'panel'),
  tells: mangaTold,
  words: {
    nothingGiven: MANGA_NOTHING_GIVEN,
    writing: null,
    stages: { ...MANGA_STAGES, drawing: 'Colouring the first panel' },
    // The coloured panel is ours, not something the person gave: whether a film starts from it is not said.
    frameDropped: null,
    failures: MANGA_FAILURES,
    pictureRefusals: MANGA_PAGE_REFUSALS,
  },
};

export const MANGA_TO_ANIME_RECIPE: StudioRecipe = {
  id: MANGA_TO_ANIME_TEMPLATE_ID,
  name: MANGA_TO_ANIME_NAME,
  takes: { idea: 'optional', frames: false, pictures: { min: 1, max: MANGA_MAX_PAGES } },
  frame: null,
  drawings: {
    kinds: {
      // Four figures side by side need the wider picture and the finer size; a place has the film's own shape.
      sheet: { modelId: SHEET_MODEL_ID, resolution: '2K', aspectRatio: '16:9' },
      place: { modelId: SHEET_MODEL_ID, resolution: '1K' },
      thing: { modelId: SHEET_MODEL_ID, resolution: '1K', aspectRatio: '16:9' },
      hurt: { modelId: SHEET_MODEL_ID, resolution: '2K', aspectRatio: '16:9' },
      face: { modelId: SHEET_MODEL_ID, resolution: '1K', aspectRatio: '1:1' },
    },
    most: MANGA_MOST_DRAWINGS,
  },
  looks: [MANGA_LOOK_UNSAID, ...MANGA_LOOKS.map(({ id }) => id).filter((id) => id !== MANGA_LOOK_UNSAID)],
  languages: MANGA_LANGUAGES.map(({ id }) => id),
  film: {
    modelId: MANGA_VIDEO_MODEL_ID,
    settings: { sound: true, referenceMode: 'elements' },
    fromPictures: {
      handle: mangaPageHandle,
      label: (place) => `Page ${place}`,
      // docs/model-api-references/happywan.md: a page out of these is refused once the pictures are paid for.
      limits: { leastSide: 240, mostSide: 8000, mostRatio: 8 },
    },
    brief: mangaFilmBrief,
  },
  aspectRatios: MANGA_CLIP_SHAPES,
  // One agent reads the pages, and another writes how they move, each part in time of its own.
  writeBudgetMs: MANGA_WRITE_BUDGET_MS,
  finishBudgetMs: MANGA_DIRECTION_BUDGET_MS,
  writesInCallsOfItsOwn: true,
  // Read when called, so a test's stand-in for the writer is the one that runs.
  write: (input) => writeMangaToAnimeScene(input),
  tells: mangaTold,
  checksFilm: (input) => checkMangaFilm(input),
  before: ON_KLING,
  words: {
    nothingGiven: MANGA_NOTHING_GIVEN,
    writing: null,
    stages: MANGA_STAGES,
    failures: MANGA_FAILURES,
    pictureRefusals: { ...MANGA_PAGE_REFUSALS, [STUDIO_FRAME_DELETED.slice('input:'.length)]: MANGA_DRAWING_DELETED },
  },
};
