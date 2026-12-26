/**
 * What the handoff asks of a model, read off the catalog's own description of it, so a slot, a length
 * or a shape is said here as the release says it. What a clip and pictures leave each other is read
 * by the reader the video creator uses (generation-model-affordances.ts). Three things a description
 * does not hold come from where the app already keeps them: how long a prompt works best and whether
 * the model always makes sound (the prompt enhancer's playbooks), the words that tell it what a
 * layout clip is, and how long a run with references may be (video-run-duration-caps.ts).
 *
 * layout-handoff-models.test.ts starts what this says fits on every video model of the catalog.
 */

import type { VideoModelId } from './client-generation-models';
import { getVideoInputAffordances } from './generation-model-affordances';
import type { GenerationModelDescriptor } from './generation-model-catalog';
import { compilePromptWithElements, normalizeElementDisplayName } from './image-elements';
import { kling45ReferencePrompt, kling4ProviderPrompt } from './kling-4-prompt';
import type { LayoutHandoffModel } from './layout-handoff';
import { museProviderPrompt } from './muse-prompt';
import { pixverseV7ProviderPrompt } from './pixverse-v7-prompt';
import { getEnhancerPlaybookById } from './prompt-enhancer-playbooks';
import { VIDEO_RUN_DURATION_CAPS } from './video-run-duration-caps';

import { layoutGrammarForModel, layoutRoleLines } from '../../ugc-mobile/lib/layout-reference/layout-reference';
import { promptLimitFor } from '../../ugc-mobile/lib/model-catalog/provider-prompt-limits';

/** For a model no playbook speaks of. */
const USUAL_WORDS: readonly [number, number] = [60, 220];

function lengthsOf(descriptor: GenerationModelDescriptor): LayoutHandoffModel['lengths'] {
  const control = descriptor.controls.find((candidate) => candidate.key === 'duration');
  if (control?.type === 'integer') {
    const count = Math.floor((control.max - control.min) / control.step) + 1;
    return Array.from({ length: count }, (_, index) => control.min + index * control.step).map((seconds) => ({ seconds, value: seconds }));
  }
  if (control?.type !== 'choice') return [];
  return control.options.map(({ value }) => ({ seconds: Number(value), value })).filter(({ seconds }) => Number.isFinite(seconds) && seconds > 0);
}

/** As the start writes the names of the pictures in for each model (startVideoGeneration). */
function promptAsSent(modelId: string): LayoutHandoffModel['asSent'] {
  return (prompt, pictures) => {
    const handles = pictures.map(({ handle }) => handle);
    if (modelId === 'kling-4.0' || modelId === 'kling-4.0-flash') return kling4ProviderPrompt(prompt, handles).prompt;
    if (modelId === 'kling-4.5-preview' && handles.length > 0) return kling45ReferencePrompt(prompt, handles, { draft: false });
    if (modelId === 'muse-video-2.0') return museProviderPrompt(prompt, handles);
    const named = compilePromptWithElements(prompt, pictures.map(({ generationId, handle, label }, index) => ({ id: generationId, displayName: normalizeElementDisplayName(label, index + 1), handle })), 'video');
    return modelId === 'pixverse-v7' ? pixverseV7ProviderPrompt(named, handles.map((handle) => handle.slice(1, 31))) : named;
  };
}

/** The model as the handoff reads it, or null for one that makes no video from a prompt. */
export function layoutHandoffModel(descriptor: GenerationModelDescriptor): LayoutHandoffModel | null {
  if (descriptor.kind !== 'video') return null;
  const modelId = descriptor.id as VideoModelId;
  const { elements, frames, referenceVideos, minimumLengths, inputChoice } = getVideoInputAffordances(descriptor, modelId, { referenceMode: 'elements' });
  const grammar = layoutGrammarForModel(modelId);
  const takesClip = referenceVideos.max > 0 && grammar !== null;
  // What the clip leaves of the places the two share: Wan 2.7's five, Gemini Omni's seven, a clip taking two.
  const { max, weights } = inputChoice.referencesBudget ?? { max: Infinity, weights: { pictures: 1, clips: 0 } };
  const most = Math.min(elements.maxNamed, Math.floor((max - (takesClip ? weights.clips : 0)) / Math.max(1, weights.pictures)));
  const aspects = descriptor.controls.find((control) => control.key === 'aspectRatio');
  const playbook = getEnhancerPlaybookById(modelId);
  const { targetWords, wordsBySeconds = [] } = playbook?.budget ?? { targetWords: USUAL_WORDS };
  return {
    id: modelId,
    name: descriptor.displayName,
    lengths: lengthsOf(descriptor),
    mostSecondsWithReferences: VIDEO_RUN_DURATION_CAPS[modelId]?.references ?? null,
    aspects: aspects?.type === 'choice' ? aspects.options.map((option) => option.value).filter((value) => value.toLowerCase() !== 'auto') : [],
    clip: takesClip
      ? { slot: 'videoReferences', minSeconds: minimumLengths.get('videoReferences')?.minDurationSeconds ?? null, maxSeconds: referenceVideos.maxDurationSeconds, opening: layoutRoleLines(grammar) }
      : null,
    pictures: most > 0 ? { slot: 'imageReferences', max: most } : null,
    needs: !frames.startRequired ? null : most > 0 ? 'start frame or picture' : 'start frame',
    sound: descriptor.capabilities.sound ? 'switch' : playbook?.audioBehavior === 'always' ? 'always' : playbook?.audioBehavior === 'none' ? 'none' : 'unknown',
    wordsFor(seconds) {
      const row = wordsBySeconds.find(([longest]) => seconds <= longest);
      const [fewest, longest] = row ? [row[1], row[2]] : targetWords;
      return { fewest, most: longest };
    },
    mostCharacters: promptLimitFor(modelId, { hasReferenceImages: most > 0, kind: 'video' }).maxLength,
    asSent: promptAsSent(modelId),
  };
}
