import 'server-only';

import {
  CHILD_IN_PICTURE,
  FAMOUS_PICTURE,
  IN_THE_HOOD_ASPECT_RATIOS,
  NOBODY_IN_PICTURE,
  SEXUAL_PICTURE,
  SEXUAL_WORDS,
  writeInTheHoodScene,
} from '@/lib/in-the-hood-writer';
import type { StudioRecipe } from '@/lib/studio-recipe';
import {
  ANIME_STUDIO_FRAME_MODEL_ID,
  ANIME_STUDIO_FRAME_RESOLUTION,
  ANIME_STUDIO_VIDEO_MODEL_ID,
} from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';
import {
  IN_THE_HOOD_MAX_PICTURES,
  IN_THE_HOOD_NAME,
  IN_THE_HOOD_NOTHING_GIVEN,
  IN_THE_HOOD_TEMPLATE_ID,
} from '../../ugc-mobile/lib/in-the-hood-policy/in-the-hood-policy';

/** In the Hood: a character's name or picture in, a vertical clip of their life on the block out. */
export const IN_THE_HOOD_RECIPE: StudioRecipe = {
  id: IN_THE_HOOD_TEMPLATE_ID,
  name: IN_THE_HOOD_NAME,
  takes: { idea: 'optional', frames: false, pictures: { min: 0, max: IN_THE_HOOD_MAX_PICTURES } },
  // The film takes no picture but its first frame, so the character is fixed there.
  frame: { modelId: ANIME_STUDIO_FRAME_MODEL_ID, resolution: ANIME_STUDIO_FRAME_RESOLUTION },
  filmsWithoutRefusedFrame: true,
  film: { modelId: ANIME_STUDIO_VIDEO_MODEL_ID },
  aspectRatios: IN_THE_HOOD_ASPECT_RATIOS,
  write: (input) => writeInTheHoodScene(input),
  // Looking at a picture took the writer up to 54 seconds, and it gets a little over half of this.
  writeBudgetMs: 150_000,
  words: {
    nothingGiven: IN_THE_HOOD_NOTHING_GIVEN,
    writing: 'Working out who they are and what happens to them.',
    frameDropped: 'filmed it from a description alone, so the character may look a little different',
    failures: {
      refused: 'The model refused to make this one. Try a different character or picture. You were charged only for the writing, and for the first frame if one was drawn.',
      writer: 'We could not write this one just now. Try again in a minute, or with a different picture or name. You were charged only for what was made.',
    },
    // Said before anything is made, so the writer's charge has been given back.
    pictureRefusals: {
      [CHILD_IN_PICTURE]: 'Someone in this picture looks under 18. We do not make clips from those: use a picture with only grown-ups in it, or type a character\'s name. Nothing was charged.',
      [SEXUAL_PICTURE]: 'We do not make clips from a picture like this one. Use a different picture, or type a character\'s name. Nothing was charged.',
      [FAMOUS_PICTURE]: 'This looks like a picture of somebody famous. We do not make clips of real people the public knows: use a photo of yourself, or type a character\'s name. Nothing was charged.',
      [NOBODY_IN_PICTURE]: 'We could not find anyone in this picture. Use one that shows the character clearly, or take it out and type their name. Nothing was charged.',
      [SEXUAL_WORDS]: 'We do not make clips from words like these. Type just the character\'s name. Nothing was charged.',
    },
  },
};
