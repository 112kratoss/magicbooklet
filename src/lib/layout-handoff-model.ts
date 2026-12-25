/**
 * What the handoff asks of a model, read off the catalog's own description of it, so a slot, a length
 * or a shape is said here as the release says it. Two things a description does not hold come from
 * where the app already keeps them: how long a prompt works best and whether the model always makes
 * sound (the prompt enhancer's playbooks), and the words that tell it what a layout clip is.
 */

import type { CatalogInputSlot, GenerationModelDescriptor } from './generation-model-catalog';
import type { LayoutHandoffModel } from './layout-handoff';
import { getEnhancerPlaybookById } from './prompt-enhancer-playbooks';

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

/** The model as the handoff reads it, or null for one that makes no video from a prompt. */
export function layoutHandoffModel(descriptor: GenerationModelDescriptor): LayoutHandoffModel | null {
  if (descriptor.kind !== 'video') return null;
  const slots = (descriptor.inputModes ?? []).flatMap((mode) => mode.slots);
  const reference = (key: string): CatalogInputSlot | undefined => slots.find((slot) => slot.key === key && slot.role === 'reference' && slot.max > 0);
  const clip = reference('videoReferences');
  const pictures = reference('imageReferences');
  const grammar = layoutGrammarForModel(descriptor.id);
  const aspects = descriptor.controls.find((control) => control.key === 'aspectRatio');
  const playbook = getEnhancerPlaybookById(descriptor.id);
  const { targetWords, wordsBySeconds = [] } = playbook?.budget ?? { targetWords: USUAL_WORDS };
  return {
    id: descriptor.id,
    name: descriptor.displayName,
    lengths: lengthsOf(descriptor),
    aspects: aspects?.type === 'choice' ? aspects.options.map((option) => option.value).filter((value) => value !== 'auto') : [],
    clip: clip && grammar ? { slot: clip.key, minSeconds: clip.minDurationSeconds ?? null, maxSeconds: clip.maxDurationSeconds ?? null, opening: layoutRoleLines(grammar) } : null,
    pictures: pictures ? { slot: pictures.key, max: Math.min(pictures.max, pictures.maxNamed ?? pictures.max) } : null,
    sound: descriptor.capabilities.sound ? 'switch' : playbook?.audioBehavior === 'always' ? 'always' : playbook?.audioBehavior === 'none' ? 'none' : 'unknown',
    wordsFor(seconds) {
      const row = wordsBySeconds.find(([longest]) => seconds <= longest);
      const [fewest, most] = row ? [row[1], row[2]] : targetWords;
      return { fewest, most };
    },
    mostCharacters: promptLimitFor(descriptor.id, { hasReferenceImages: false, kind: 'video' }).maxLength,
  };
}
