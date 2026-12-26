/**
 * Who writes an Enhance (owner, 2026-12-20: "next to the enhance button we can give a select option
 * to select the model for prompt enhancing", and "if one model fails it falls back to the faster
 * model and finishes it ... if there is anything to refund then refund those").
 *
 * - Fast: the writers every Enhance has used (GPT-6.1 Terra, and Gemini when Terra cannot answer),
 *   at `PROMPT_ENHANCEMENT_COST_CREDITS`.
 * - Advanced: one of the major labs' top models, chosen beside Enhance, at
 *   `ADVANCED_ENHANCE_COST_CREDITS` (owner: 15 credits). When it cannot answer in its time, Fast
 *   writes the Enhance instead, and only Fast's price is kept: the rest is refunded with the answer.
 *
 * Full and Light are another choice, of how much an Enhance rewrites, and stay as they were.
 *
 * The server charges by this list and sends each Advanced id to its model; both clients draw the
 * picker from it. The ids are Magic Booklet's own, not a provider's, so the client never learns how
 * a model is reached (`prompt-enhancer.ts` holds that), and the companies that make them are named
 * where the app asks to share data with them (`lib/ai-data-consent.ts`), not here: the app's
 * provider-name guard (`__tests__/backend-boundary.test.ts`) holds every other file to that.
 * Shared with the web by relative import: keep it free of React Native, Expo and Node imports.
 */
import { PROMPT_ENHANCEMENT_COST_CREDITS } from '../model-catalog/protocol';

/** The writer an Enhance has when none is chosen, and the one every request without `writer` gets. */
export const FAST_ENHANCE_WRITER = 'fast';

/** What one Advanced Enhance costs, whichever Advanced model writes it (owner, 2026-12-20). */
export const ADVANCED_ENHANCE_COST_CREDITS = 15;

export const ADVANCED_ENHANCE_WRITER_IDS = ['gpt-6.3-astra', 'gemini-4-argon', 'claude-opus-5.5'] as const;

export type AdvancedEnhanceWriterId = (typeof ADVANCED_ENHANCE_WRITER_IDS)[number];
export type EnhanceWriterId = typeof FAST_ENHANCE_WRITER | AdvancedEnhanceWriterId;

export interface EnhanceWriterOption {
  id: EnhanceWriterId;
  /** The name on the picker and in the note when it could not answer. */
  label: string;
  /** One short line under the name. */
  detail: string;
  advanced: boolean;
}

/** The picker's rows, Fast first. */
export const ENHANCE_WRITER_OPTIONS: readonly EnhanceWriterOption[] = [
  { id: FAST_ENHANCE_WRITER, label: 'Fast', detail: 'Our everyday writers. Seconds.', advanced: false },
  { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', detail: 'GPT’s top model. Up to two minutes.', advanced: true },
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon', detail: 'Gemini’s top model. Up to two minutes.', advanced: true },
  { id: 'claude-opus-5.5', label: 'Claude Opus 5.5', detail: 'Claude’s top model. Up to two minutes.', advanced: true },
];

/**
 * Models whose Enhance looks at the run's reference pictures, as it looks at the frames of a run
 * that opens on one: both clients then send each picture's address beside its @name. The server
 * reads it for these models alone (`seesReferencePictures` in its playbooks, held to this list by
 * `src/__tests__/prompt-enhancer-kling-4-5-preview.test.ts`).
 */
const MODELS_WHOSE_ENHANCE_SEES_REFERENCES: readonly string[] = ['kling-4.5-preview'];

export function enhanceSeesReferencePictures(modelId: string): boolean {
  return MODELS_WHOSE_ENHANCE_SEES_REFERENCES.includes(modelId);
}

export function isEnhanceWriterId(value: unknown): value is EnhanceWriterId {
  return ENHANCE_WRITER_OPTIONS.some((option) => option.id === value);
}

export function isAdvancedEnhanceWriter(value: unknown): value is AdvancedEnhanceWriterId {
  return (ADVANCED_ENHANCE_WRITER_IDS as readonly unknown[]).includes(value);
}

/** A stored or sent choice as a writer: anything this list does not hold is Fast. */
export function readEnhanceWriterChoice(value: unknown): EnhanceWriterId {
  return isEnhanceWriterId(value) ? value : FAST_ENHANCE_WRITER;
}

/** What an Enhance by this writer costs. */
export function enhanceWriterCostCredits(writer: EnhanceWriterId): number {
  return isAdvancedEnhanceWriter(writer) ? ADVANCED_ENHANCE_COST_CREDITS : PROMPT_ENHANCEMENT_COST_CREDITS;
}

export function enhanceWriterLabel(writer: EnhanceWriterId): string {
  return ENHANCE_WRITER_OPTIONS.find((option) => option.id === writer)?.label ?? 'Fast';
}

/**
 * The Enhance button's words with who writes the press, "Enhance · Fast", so the writer chip beside
 * it reads as the writer (owner, 2026-12-20: "in the text here say, enhance, fast 2 credits"). Each
 * client adds the price its own way.
 */
export function enhanceButtonWords(verb: string, writer: EnhanceWriterId): string {
  return `${verb} · ${enhanceWriterLabel(writer)}`;
}

/** "2 credits", "15 credits": a writer's price as the picker and the Enhance button show it. */
export function enhanceWriterPriceLabel(writer: EnhanceWriterId): string {
  const cost = enhanceWriterCostCredits(writer);
  return `${cost} ${cost === 1 ? 'credit' : 'credits'}`;
}

/**
 * The note an Advanced Enhance comes back with when Fast wrote it: which model could not answer,
 * and the credits given back. Fast's own price is the one kept.
 */
export function enhanceFellBackNote(requested: AdvancedEnhanceWriterId, refundedCredits: number): string {
  const refunded = `${refundedCredits} ${refundedCredits === 1 ? 'credit' : 'credits'} refunded`;
  return `${enhanceWriterLabel(requested)} couldn’t answer, so Fast wrote it. ${refunded}.`;
}

/**
 * How an Enhance's answer says who wrote it (`writer`), and, for an Advanced one Fast finished,
 * the model asked and the credits given back. Fields of another shape are read as Fast's own.
 */
export interface EnhanceWriterOutcome {
  writer: EnhanceWriterId;
  requestedWriter: EnhanceWriterId;
  fellBack: boolean;
  refundedCredits: number;
}

export function readEnhanceWriterOutcome(answer: unknown): EnhanceWriterOutcome {
  const record = answer !== null && typeof answer === 'object' ? answer as Record<string, unknown> : {};
  const writer = readEnhanceWriterChoice(record.writer);
  const requestedWriter = isEnhanceWriterId(record.requestedWriter) ? record.requestedWriter : writer;
  const refunded = typeof record.refundedCredits === 'number' && Number.isFinite(record.refundedCredits) && record.refundedCredits > 0
    ? record.refundedCredits
    : 0;
  return { writer, requestedWriter, fellBack: record.fellBack === true, refundedCredits: refunded };
}

/** The fell-back note for an answer, or null where the writer asked is the one that wrote it. */
export function enhanceFellBackNoteFor(answer: unknown): string | null {
  const outcome = readEnhanceWriterOutcome(answer);
  if (!outcome.fellBack || !isAdvancedEnhanceWriter(outcome.requestedWriter)) return null;
  return enhanceFellBackNote(outcome.requestedWriter, outcome.refundedCredits);
}
