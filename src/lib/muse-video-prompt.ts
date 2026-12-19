import { replacePromptHandles } from '@/lib/image-elements';

/**
 * The prompt Muse Video 2.0 is sent.
 *
 * muse/video-2-0 reads its reference pictures by place: `@Image1`, `@Image2` … in the order of
 * `reference_images`, case-sensitively (docs/model-api-references/muse-video-2-0.md; Meta's guide
 * says the same). The app names a picture by the creator's @handle, so each handle is rewritten to
 * the name of its place, as Kling 4.0's are to `@image_N` (kling-4-prompt.ts). Unlike Kling's, Kie's
 * page names no refusal for an `@` that names nothing, so nothing else in the prompt changes: a
 * lowercase @name that is no picture of the run is refused before this, by the start's own check.
 *
 * `pictureHandles`: the reference pictures the provider is sent, in order, each with the @handle it
 * was named by, if any; empty for a run of text.
 */
export function museVideoProviderPrompt(
  prompt: string,
  pictureHandles: readonly (string | null | undefined)[],
): string {
  const replacements = new Map<string, string>();
  pictureHandles.forEach((handle, index) => {
    if (handle) replacements.set(handle, `@Image${index + 1}`);
  });
  return replacePromptHandles(prompt, replacements);
}
