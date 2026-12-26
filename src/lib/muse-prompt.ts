import { replacePromptHandles } from '@/lib/image-elements';

/**
 * The prompt Meta's Muse models are sent, Muse Video 2.0 and Muse Image 2.0.
 *
 * muse/video-2-0 reads its reference pictures by place: `@Image1`, `@Image2` … in the order of
 * `reference_images`, case-sensitively (docs/model-api-references/muse-video-2-0.md; Meta's guide
 * says the same), and muse/image-2-0 reads its `images` alike (muse-image-2-0.md).
 * The app names a picture by the creator's @handle, so each handle is rewritten to
 * the name of its place, as Kling 4.0's are to `@image_N` (kling-4-prompt.ts). Unlike Kling's, Kie's
 * page names no refusal for an `@` that names nothing, so nothing else in the prompt changes: a
 * lowercase @name that is no picture of the run is refused before this, by the start's own check.
 *
 * `pictureHandles`: the reference pictures the provider is sent, in order, each with the @handle it
 * was named by, if any; empty for a run of text.
 */
export function museProviderPrompt(
  prompt: string,
  pictureHandles: readonly (string | null | undefined)[],
): string {
  const replacements = new Map<string, string>();
  pictureHandles.forEach((handle, index) => {
    if (handle) replacements.set(handle, `@Image${index + 1}`);
  });
  return replacePromptHandles(prompt, replacements);
}

/** The most pictures one Muse Image 2.0 request may count, repeated names included. */
const MUSE_IMAGE_MAX_COUNTED = 10;

export type MuseImagePrompt = {
  /** The prompt with each picture's @handle as its `@ImageN`. */
  prompt: string;
  /** Each `@ImageN` that names no picture of the run, as written, once each. */
  undeclaredMentions: string[];
};

/**
 * The prompt Muse Image 2.0 is sent, and what in it would be refused.
 *
 * Its pictures are named as Muse Video's are, with two rules of its own
 * (docs/model-api-references/muse-image-2-0.md):
 * - "They must match the `images` you send": an `@Image3` with two pictures fails, so one is
 *   reported here for the start to refuse before it holds anything.
 * - The model counts every occurrence of a name toward its ten pictures, and one for each picture
 *   the prompt never names. Ten pictures with one of them named twice is refused. A prompt over the
 *   count keeps the first name of each picture and writes the later ones without the `@`
 *   (`Image1`), which reads the same and is no longer counted.
 */
export function museImageProviderPrompt(
  prompt: string,
  pictureHandles: readonly (string | null | undefined)[],
): MuseImagePrompt {
  const named = museProviderPrompt(prompt, pictureHandles);
  const mention = /@Image(\d+)(?![A-Za-z0-9_])/g;
  const undeclared = new Set<string>();
  const seen = new Set<number>();
  let repeats = 0;
  for (const [written, digits] of named.matchAll(mention)) {
    const place = Number(digits);
    if (place < 1 || place > pictureHandles.length) undeclared.add(written);
    else if (seen.has(place)) repeats += 1;
    else seen.add(place);
  }
  if (pictureHandles.length + repeats <= MUSE_IMAGE_MAX_COUNTED) {
    return { prompt: named, undeclaredMentions: [...undeclared] };
  }
  const kept = new Set<string>();
  return {
    prompt: named.replace(mention, (written, digits: string) => {
      if (kept.has(digits)) return `Image${digits}`;
      kept.add(digits);
      return written;
    }),
    undeclaredMentions: [...undeclared],
  };
}

/** The start's words for a Muse Image prompt that names a picture the run does not carry. */
export function museImageMentionRefusal(mentions: readonly string[], pictureCount: number): string {
  const has = pictureCount === 0 ? 'none' : pictureCount === 1 ? 'one' : String(pictureCount);
  return `Muse Image 2.0 reads ${mentions.join(', ')} as an attached picture, and this run has ${has}. Mention a picture by its @name, or attach it.`;
}
