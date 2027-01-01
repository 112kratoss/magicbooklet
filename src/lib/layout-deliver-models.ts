// The models a layout clip can be made for: those whose video creator takes a plain reference clip
// and has words for calling one the layout (layout-reference.ts), each with what it asks of a clip.
// Pure. The Deliver panel reads the catalog and hands each model's published facts in.
import { LAYOUT_GRAMMAR_BY_MODEL, modelFollowsLayout } from '../../ugc-mobile/lib/layout-reference/layout-reference';

import type { LayoutClipLimits } from './layout-export-plan';

export interface LayoutClipModel extends LayoutClipLimits {
  id: string;
  name: string;
  /** True where the model's own documentation says a run follows a layout clip. */
  documented: boolean;
}

/** What the catalog publishes of one model, as the Deliver panel reads it. */
export interface LayoutClipModelFacts {
  id: string;
  name: string;
  /** The lengths of a run with a clip, which may stop short of the model's own. */
  runLengths: readonly number[];
  aspects: readonly string[];
  /** How many reference clips a run takes: none means the model is not offered. */
  maxClips: number;
  maxClipSeconds: number | null;
  minClipSeconds: number | null;
}

/** The ids the Deliver panel asks the catalog about, in the order the layout lines list them. */
export const LAYOUT_CLIP_MODEL_IDS: readonly string[] = Object.keys(LAYOUT_GRAMMAR_BY_MODEL);

/**
 * The models to offer, the ones documented to follow a layout first and the rest in the order
 * given. A model the catalog gives no clip slot, or no run length, is left out.
 */
export function layoutClipModels(facts: readonly LayoutClipModelFacts[]): LayoutClipModel[] {
  const models = facts
    .filter((model) => LAYOUT_CLIP_MODEL_IDS.includes(model.id) && model.maxClips > 0 && model.runLengths.length > 0)
    .map((model) => ({
      id: model.id,
      name: model.name,
      documented: modelFollowsLayout(model.id),
      runLengths: [...model.runLengths].sort((a, b) => a - b),
      aspects: model.aspects,
      maxClipSeconds: model.maxClipSeconds,
      minClipSeconds: model.minClipSeconds,
    }));
  return [...models.filter((model) => model.documented), ...models.filter((model) => !model.documented)];
}

/** The model Deliver opens on: the one chosen before if it is still offered, else the first. */
export function chosenLayoutClipModel(models: readonly LayoutClipModel[], chosenId: string | null): LayoutClipModel | null {
  return models.find((model) => model.id === chosenId) ?? models[0] ?? null;
}

/** A model's run lengths in a few words: "4 to 15 s" for a run of whole seconds, else "5, 10 s". */
export function runLengthsInWords(lengths: readonly number[]): string {
  if (lengths.length === 0) return '';
  const sorted = [...lengths].sort((a, b) => a - b);
  const unbroken = sorted.every((length, index) => index === 0 || length === sorted[index - 1] + 1);
  if (sorted.length > 2 && unbroken) return `${sorted[0]} to ${sorted[sorted.length - 1]} s`;
  return `${sorted.join(', ')} s`;
}
