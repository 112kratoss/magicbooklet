/**
 * How the enhancer's scorecard (`enhancer-scorecard.ts`) turns a writer's answer into what it
 * scores, with the app's own functions, so a run scores what a creator would get. Kept apart
 * from the runner, which runs on import, so the tests can hold both steps.
 */

import {
  applyPromptEnhancementSafeguardsWithMetadata,
  buildPromptEnhancementArtifacts,
  judgeFallbackAnswer,
} from '../../src/lib/prompt-enhancer';
import type { ScorecardCase } from './enhancer-scorecard-checks';

/**
 * A plan's prompt as the service makes it (`prompt-enhancement-service.ts`): compiled, then the
 * safeguards, which also hold it to the model's cap once more. Without the model, a safeguard's
 * sentence could carry a Kling shot past the 500 characters Kie takes, and the scorecard would
 * score a prompt the creator never gets. `compiledPrompt` is what the writer kept, read before
 * the safeguards put back what it lost.
 */
export function promptsFromPlan(evalCase: ScorecardCase, plan: string): { compiledPrompt: string; prompt: string } {
  const { compiledPrompt } = buildPromptEnhancementArtifacts(evalCase.medium, evalCase.model, plan, evalCase.context, evalCase.prompt);
  const prompt = applyPromptEnhancementSafeguardsWithMetadata(evalCase.prompt, compiledPrompt, evalCase.context, evalCase.model).enhancedPrompt;
  return { compiledPrompt, prompt };
}

/**
 * The second writer's answer as the app reads it (`judgeFallbackAnswer`): its text, and "ok"
 * only where the app would take it. A transport failure (`status` other than "ok") stands.
 */
export function readSecondWriterAnswer(status: string, data: unknown): { status: string; text: string } {
  if (status !== 'ok') return { status, text: '' };
  const { text, failure } = judgeFallbackAnswer(data);
  return { status: failure ?? 'ok', text };
}
