/**
 * The prompt PixVerse V7 is sent when it is given named pictures.
 *
 * pixverse-v7/reference-to-video matches a picture by `@` + its `ref_name` "followed by a space"
 * (docs/model-api-references/pixverse-v7.md), so a handle typed straight into punctuation, as in
 * "@chef lifts @dish.", or ending the prompt would not reach its picture. Each @name the run sends
 * as a `ref_name` gets a space after it there; every other character of the prompt is kept.
 *
 * `refNames`: the `ref_name`s of the pictures sent, without their `@`.
 */
export function pixverseV7ProviderPrompt(prompt: string, refNames: readonly string[]): string {
  if (refNames.length === 0) return prompt;
  const names = new Set(refNames);
  // A handle ends where a word character stops it (as image-elements.ts reads one); only a
  // handle followed by punctuation or by the end of the prompt, not by a space, is changed.
  return prompt.replace(/(^|[^\w])@([a-z0-9_]+)(?=$|[^\s\w])/g, (match, prefix: string, name: string) => (
    names.has(name) ? `${prefix}@${name} ` : match
  ));
}
