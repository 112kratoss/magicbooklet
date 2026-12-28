import type { GenerationModelDescriptor } from '@/lib/generation-model-catalog';

/**
 * The code build as it stood before release 2026-12-28-reference-handles
 * (reference-handles-manifest.test.ts), which lets a prompt mention a reference clip or track by its
 * @handle as it mentions a picture: `supportsNaming` on the `videoReferences` and `audioReferences`
 * slots of the sixteen models that take either, and nothing else. A release test written before it
 * holds its entries to the code build of its day, so it reads today's build through these and
 * compares like with like.
 *
 * It fails where such a slot does not carry the flag, or a model outside the list names one, so a
 * later change to a slot's naming is caught here instead of being folded into this release's undo.
 */
export const REFERENCE_HANDLE_SLOTS: Readonly<Record<string, readonly ('videoReferences' | 'audioReferences')[]>> = {
  'seedance-2': ['videoReferences', 'audioReferences'],
  'seedance-2-fast': ['videoReferences', 'audioReferences'],
  'seedance-2-mini': ['videoReferences', 'audioReferences'],
  'seedance-2-5': ['videoReferences', 'audioReferences'],
  'seedance-2-6': ['videoReferences', 'audioReferences'],
  'seedance-2-5-flash': ['audioReferences'],
  'seedance-2-6-flash': ['videoReferences', 'audioReferences'],
  'minimax-h3': ['videoReferences', 'audioReferences'],
  'wan-2.7': ['videoReferences', 'audioReferences'],
  'gemini-omni-video': ['videoReferences'],
  'gemini-omni-1.1-flash': ['videoReferences'],
  'wan-3.0': ['videoReferences', 'audioReferences'],
  'wan-3.0-prime': ['videoReferences', 'audioReferences'],
  'happywan': ['videoReferences', 'audioReferences'],
  'happywan-prime': ['audioReferences'],
  'magi-2': ['videoReferences', 'audioReferences'],
};

export function descriptorBeforeReferenceHandles<T extends GenerationModelDescriptor>(current: T): T {
  const descriptor = JSON.parse(JSON.stringify(current)) as T;
  const slots = (descriptor.inputModes ?? []).flatMap((mode) => mode.slots)
    .filter(({ key }) => key === 'videoReferences' || key === 'audioReferences');
  const named = slots.filter((slot) => slot.supportsNaming === true).map(({ key }) => key);
  const released = REFERENCE_HANDLE_SLOTS[descriptor.id] ?? [];
  if (named.length !== released.length || slots.length !== released.length || released.some((key) => !(named as string[]).includes(key))) {
    throw new Error(`${descriptor.id} is not the build release reference-handles-20261228 made: it names ${named.join(', ') || 'neither its clips nor its tracks'}`);
  }
  for (const slot of slots) delete slot.supportsNaming;
  return descriptor;
}

/** A whole code catalog read through descriptorBeforeReferenceHandles. */
export function catalogBeforeReferenceHandles<T extends { models: GenerationModelDescriptor[] }>(current: T): T {
  return { ...current, models: current.models.map((model) => descriptorBeforeReferenceHandles(model)) };
}
