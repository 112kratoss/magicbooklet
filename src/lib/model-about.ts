import { IMAGE_MODELS, MOTION_MODELS, VIDEO_MODELS } from '@/lib/models';

/**
 * Sentences the code catalog's own entry no longer says rightly ("Latest ByteDance model", with
 * two newer ones out). They are corrected here because the older releases' tests hold the code
 * catalog to the words those releases published.
 */
const CORRECTED: Readonly<Record<string, string>> = {
  'seedance-2-5': 'ByteDance video with 30-second output and picture, clip and audio references',
  'nano-banana-2.1': 'Nano Banana generation and multi-image edits up to 4K at a lower price',
  'kling-4.5-preview': 'Kling 4.5 Preview with native audio from text, a start and end frame, or up to nine reference pictures, clips up to 45 seconds',
  'happywan-prime': 'Higher-quality HappyWan up to 45 seconds and 4K from text, frames, reference pictures or audio, with sound',
  'pixverse-v6-max': 'Higher-quality PixVerse V6 from text or a start frame, up to 1080p, with optional audio',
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

/** A model list's row with that sentence beside its short line, for the list's search (`modelSearchText`). */
export function withModelAbout<T extends { id: string; description: string }>(row: T): T & { about: string } {
  return { ...row, about: modelAbout(row) };
}
