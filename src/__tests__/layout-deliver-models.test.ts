// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  chosenLayoutClipModel,
  LAYOUT_CLIP_MODEL_IDS,
  layoutClipModels,
  runLengthsInWords,
  type LayoutClipModelFacts,
} from '@/lib/layout-deliver-models';

const facts = (id: string, more: Partial<LayoutClipModelFacts> = {}): LayoutClipModelFacts => ({
  id,
  name: id.toUpperCase(),
  runLengths: [5, 10],
  aspects: ['16:9', '9:16'],
  maxClips: 3,
  maxClipSeconds: 15,
  minClipSeconds: null,
  ...more,
});

describe('the models a layout clip can be made for', () => {
  it('are the ones the layout lines are written for', () => {
    expect(LAYOUT_CLIP_MODEL_IDS).toContain('seedance-2-5');
    expect(LAYOUT_CLIP_MODEL_IDS).toContain('wan-2.7');
    // Kling's clips are named video elements, a slot of their own, so it has no layout lines.
    expect(LAYOUT_CLIP_MODEL_IDS).not.toContain('kling-3.0-video');
  });

  it('lists the documented model first and leaves out what takes no clip', () => {
    const models = layoutClipModels([
      facts('wan-2.7'),
      facts('seedance-2-5', { runLengths: [15, 4, 8] }),
      facts('minimax-h3', { maxClips: 0 }),
      facts('happywan', { runLengths: [] }),
      facts('kling-3.0-video'),
    ]);
    expect(models.map((model) => model.id)).toEqual(['seedance-2-5', 'wan-2.7']);
    expect(models[0]).toMatchObject({ documented: true, runLengths: [4, 8, 15] });
    expect(models[1].documented).toBe(false);
  });

  it('opens on the model chosen before while it is offered, else on the first', () => {
    const models = layoutClipModels([facts('wan-2.7'), facts('seedance-2-5')]);
    expect(chosenLayoutClipModel(models, 'wan-2.7')?.id).toBe('wan-2.7');
    expect(chosenLayoutClipModel(models, 'gone')?.id).toBe('seedance-2-5');
    expect(chosenLayoutClipModel(models, null)?.id).toBe('seedance-2-5');
    expect(chosenLayoutClipModel([], 'wan-2.7')).toBeNull();
  });

  it('says run lengths in a few words', () => {
    expect(runLengthsInWords([4, 5, 6, 7, 8])).toBe('4 to 8 s');
    expect(runLengthsInWords([10, 5])).toBe('5, 10 s');
    expect(runLengthsInWords([8])).toBe('8 s');
    expect(runLengthsInWords([4, 8, 12])).toBe('4, 8, 12 s');
    expect(runLengthsInWords([])).toBe('');
  });
});
