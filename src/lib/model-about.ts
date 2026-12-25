import { IMAGE_MODELS, MOTION_MODELS, VIDEO_MODELS } from '@/lib/models';

/**
 * Sentences the code catalog's own entry no longer says rightly ("Latest ByteDance model", with
 * two newer ones out). They are corrected here because the older releases' tests hold the code
 * catalog to the words those releases published.
 */
const CORRECTED: Readonly<Record<string, string>> = {
  'seedance-2-5': 'ByteDance video with 30-second output and picture, clip and audio references',
  'nano-banana-2.1': 'Nano Banana generation and multi-image edits up to 4K at a lower price',
};

const ABOUT: ReadonlyMap<string, string> = new Map(
  [IMAGE_MODELS, VIDEO_MODELS, MOTION_MODELS]
    .flatMap((models) => Object.values(models) as Array<{ id: string; description: string }>)
    .map(({ id, description }) => [id, CORRECTED[id] ?? description]),
);

/**
 * What a model is, in a sentence, for a reader who sees it away from the model list: its own page,
 * the cost table and an agent choosing between models. The published description is the list's
 * short line, read beside a name and a price ("Newer version: PixVerse V7",
 * `src/lib/model-list-order.ts`), so it stands in only for a model the code does not know.
 */
export function modelAbout(model: { id: string; description: string }): string {
  return ABOUT.get(model.id) ?? model.description;
}
