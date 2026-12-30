/**
 * Rewriting provider failure text for the people who see it.
 *
 * Provider failure strings are written for the provider's own operators. The
 * same Seedance input-moderation rejection arrives as an English sentence on
 * `bytedance/seedance-2`:
 *
 *   "The request failed because the input image 'content[0]' may contain real
 *    person."
 *
 * and as a bare dotted code on `bytedance/seedance-2-5`:
 *
 *   "InputImageSensitiveContentDetected.PolicyViolation"
 *
 * Neither is something to put in front of a creator, and because the two shapes
 * share no common substring a rule matches on several patterns rather than one.
 * Expect further shapes as models are added: anything unrecognised passes
 * through verbatim so a new provider message is surfaced rather than swallowed.
 */

export const UNKNOWN_PROVIDER_FAILURE = 'Unknown error';

/**
 * What a known refusal is about: a real person's likeness, a work someone else owns, or
 * anything else the model's own content filter stops.
 */
export type ProviderRefusalKind = 'real_person' | 'copyright' | 'content_filter';

type ProviderFailureRule = {
  readonly kind: ProviderRefusalKind;
  readonly patterns: readonly RegExp[];
  readonly message: string;
  /** False where the same run, sent again, meets the same refusal. */
  readonly retryable: boolean;
};

const PROVIDER_FAILURE_RULES: readonly ProviderFailureRule[] = [
  {
    // Seedance 2 and 2.5 both refuse a reference image their classifier reads
    // as a real person. This is a provider likeness policy, so no retry and no
    // change of resolution, duration or aspect ratio gets past it -- only a
    // different reference image or a different model.
    kind: 'real_person',
    patterns: [
      /may contain (?:a )?real person/i,
      /inputimagesensitivecontentdetected/i,
    ],
    message:
      'This model would not accept the reference image because it looks like a photo of a real person. Try a reference image without a recognisable face, or generate this with a different video model.',
    retryable: false,
  },
  {
    // The model took the result, or an input, for a character or work someone else owns.
    // Seedance 2 Mini says the output "may be related to copyright restrictions", Kling 4.5
    // Preview "the input or output", HappyWan that they "may involve intellectual property
    // infringement". Mini judges the finished clip, so the same run sent again can pass, but
    // only after the whole wait once more, and models differ far more than tries do. So another
    // model is offered, not the same run.
    kind: 'copyright',
    patterns: [
      /copyright/i,
      /intellectual property/i,
    ],
    message:
      'This model would not make this because it looks like a copyrighted character or work. Try a different model, or change your prompt.',
    retryable: false,
  },
  {
    // A model's own safety filter turned down the prompt, an input or what it made.
    // GPT Image 2 says the picture "may violate OpenAI's content policies", Flux 2 Pro
    // that the prompt "was flagged by website as violating content policies", Nano
    // Banana 2 and Seedream that "the input or output was flagged as sensitive", and
    // OpenAI's image API documents "rejected as a result of our safety system". Kling 4.5
    // Preview, Seedream 5.5 and Seedance 2 Mini also speak of "sensitive information",
    // Kling 2.6 of "our guidelines", and Nano Banana 2 of what "Google declined". Shown
    // as is, they named the provider and spoke as its maker. The same run meets the
    // same filter, so it is not offered again. The credits are left to the creator
    // pages, which already say they are back.
    kind: 'content_filter',
    patterns: [
      /content[ _-]?polic(?:y|ies)/i,
      /flagged as sensitive/i,
      /sensitive information/i,
      /safety system/i,
      /violates our guidelines/i,
      /declined to generate/i,
    ],
    message: 'This model’s safety check blocked this creation. Change your prompt or picture and try again.',
    retryable: false,
  },
];

/**
 * Maps a provider failure string to something worth showing a creator, leaving
 * anything unrecognised untouched. Blank input becomes the generic fallback, a
 * display message only: to decide what to persist, use
 * `readProviderFailureReason`, which returns null instead.
 */
export function describeProviderFailure(raw: string | null | undefined): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) {
    return UNKNOWN_PROVIDER_FAILURE;
  }

  return describeKnownProviderRefusal(trimmed) ?? trimmed;
}

/**
 * The creator's words for a provider refusal a rule knows, or null for any other text.
 * A start its provider refuses at submission reads it too (`getPublicGenerationStartFailure`),
 * so the same refusal says the same thing whether it is met then or later. A rule's own
 * words are known as well: a refusal is stored in them, and a template or workflow step
 * reads its failed generation's stored words again.
 */
export function describeKnownProviderRefusal(raw: string | null | undefined): string | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return null;

  const rule = PROVIDER_FAILURE_RULES.find(
    (candidate) => candidate.message === trimmed
      || candidate.patterns.some((pattern) => pattern.test(trimmed)),
  );
  return rule ? rule.message : null;
}

/**
 * The kind of provider refusal a failure is, read off the provider's words or the rewrite stored
 * for them, or null for any other failure. Anime Studio rewrites its scene on a real person or
 * the content filter and films again (docs/plans/anime-studio-plan-2026-12-21.md): Kling 4.5
 * Preview says little more than "The input or output was flagged as sensitive" whatever it
 * refused, so the kind says which rule matched, never why the provider refused. The cost
 * report counts a refusal of any kind apart from a failure (backend-cost-report.ts).
 */
export function providerRefusalKind(message: string | null | undefined): ProviderRefusalKind | null {
  const trimmed = typeof message === 'string' ? message.trim() : '';
  if (!trimmed) return null;
  const rule = PROVIDER_FAILURE_RULES.find(
    (candidate) => candidate.message === trimmed
      || candidate.patterns.some((pattern) => pattern.test(trimmed)),
  );
  return rule ? rule.kind : null;
}

/**
 * Whether the same run, sent again, can get past its failure: not where a rule knows it
 * cannot. Read off the provider's words or the rewrite stored for them, which is what a
 * creator page is told.
 */
export function isRetryableProviderFailure(message: string | null | undefined): boolean {
  const trimmed = typeof message === 'string' ? message.trim() : '';
  return !PROVIDER_FAILURE_RULES.some((rule) => !rule.retryable
    && (rule.message === trimmed || rule.patterns.some((pattern) => pattern.test(trimmed))));
}

/**
 * The failure reason to store for a provider task, rewritten for the person who
 * will read it, or null when the task carries none.
 *
 * Pass the task object (`data.data` on a Kie response), never the whole body. A
 * code-200 body's top-level `msg` is "success", so falling back to it records
 * "success" as the reason a generation failed. The two shapes polled here
 * disagree on the field name: the market endpoint reports `failMsg`, the Veo
 * endpoint `errorMessage`. Both are accepted, and the first non-blank one wins.
 *
 * No placeholder is invented for a task with no reason. `settle_generation_failed`
 * keeps a stored reason only against a blank one, so a stored "Unknown error"
 * could erase a real reason from an earlier settlement. It would also replace
 * the client's own wording on every later poll.
 */
export function readProviderFailureReason(task: unknown): string | null {
  if (!task || typeof task !== 'object' || Array.isArray(task)) {
    return null;
  }

  const record = task as Record<string, unknown>;
  for (const key of ['failMsg', 'errorMessage'] as const) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) {
      return describeProviderFailure(value);
    }
  }

  return null;
}
