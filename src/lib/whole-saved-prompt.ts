/**
 * What `start_generation` kept of a prompt until migration
 * `save_whole_generation_prompt` (2026-12-28): its first 5,000 characters, as
 * Postgres counts them.
 */
const CUT_PROMPT_CHARACTERS = 5000;

/**
 * The image models whose saved `compiledPrompt` has each picture's @handle rewritten to the name of
 * its place (`kling4ProviderPrompt`, `museImageProviderPrompt`), where every other model's has the
 * creator's words as typed below a legend. (A video run that names a clip or a track has the model's
 * own word there too, `reference-media-names.ts`, but no such run was saved while the column was cut.)
 */
const PLACE_NAMING_MODELS: ReadonlySet<string> = new Set(['kling-4.0-image', 'muse-image-2.0']);
const PLACE_NAME = /@image_?\d/i;
/** What the cut left of a name it fell inside: "@", "@he". */
const NAME_BEGUN = /@\w*$/;

/** The legend `compilePromptWithElements` writes above a prompt, which image runs before 2026-10-13 saved with it. */
const LEGEND = /^Reference elements:\n[\s\S]*?\n\nPrompt:\n/;

/**
 * A creation's prompt as its creator wrote it, for a row saved while the column was cut: the rest is
 * read from the prompt the run was sent, where the row kept that (`workflow_settings.compiledPrompt`),
 * without the "Reference elements" legend written above it. The saved prompt otherwise. A video run
 * of the hand-written starts kept the sent prompt only when it had named pictures, whatever its
 * model, so one without them stays cut.
 *
 * Only for the creator, to make the creation again: nobody else is given more of a prompt than the
 * column holds. And beside the column rather than in its place, since a recipe's exact-prompt item is
 * matched against the column (`holdsCreationPrompt`).
 */
export function wholeSavedPrompt(generation: {
  prompt?: string | null;
  model?: string | null;
  workflowSettings: Record<string, unknown> | null;
}): string {
  const saved = generation.prompt ?? '';
  const sent = generation.workflowSettings?.compiledPrompt;
  if (typeof sent !== 'string' || saved.length < CUT_PROMPT_CHARACTERS || [...saved].length !== CUT_PROMPT_CHARACTERS) {
    return saved;
  }
  // The legend goes above the prompt and nothing below it, so from where the saved words start, the
  // sent prompt is the creator's to its end.
  const start = sent.indexOf(saved);
  if (start === -1) return saved;
  const whole = sent.slice(start);
  // A picture named only past the cut, or across it, would come back under its place's name, which
  // no picture has.
  const pastTheCut = whole.slice(saved.length - (NAME_BEGUN.exec(saved)?.[0].length ?? 0));
  if (generation.model && PLACE_NAMING_MODELS.has(generation.model) && PLACE_NAME.test(pastTheCut)) {
    return saved;
  }
  return whole.replace(LEGEND, '');
}
