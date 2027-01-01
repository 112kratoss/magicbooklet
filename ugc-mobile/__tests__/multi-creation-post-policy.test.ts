import { describe, expect, it } from 'vitest';

import {
  creationChipLabel,
  creationCostLabel,
  creationItemLabel,
  creationSelectionRefusal,
  isMultiCreationMedia,
  MULTI_CREATION_CODES,
  MULTI_CREATION_MAX_ITEMS,
  MULTI_CREATION_MIN_ITEMS,
  MULTI_CREATION_REFUSALS,
  MULTI_CREATION_WORDS,
  multiCreationSelectionState,
  readPostMediaCreation,
  remixWithModelLabel,
  suggestMultiCreationTitle,
} from '../lib/multi-creation-post-policy/multi-creation-post-policy';

/**
 * A post of several creations (owner, 2026-12-15 and 2026-12-22): the rules the web and the app
 * both read, so each creation is labelled the same way and a selection takes the same creations.
 */
const KLING = {
  generationId: 'gen-1',
  model: 'kling-4.0',
  modelLabel: 'Kling 4.0',
  setup: [
    { label: 'Aspect ratio', value: '16:9' },
    { label: 'Resolution', value: '1080P' },
  ],
  costCredits: 143,
};

describe('a creation’s label', () => {
  it('reads as the owner wrote it out: model, settings, credits', () => {
    expect(creationItemLabel(KLING)).toEqual({
      name: 'Kling 4.0',
      detail: '16:9 · 1080P · 143 credits',
      text: 'Kling 4.0 · 16:9 · 1080P · 143 credits',
      spoken: 'Kling 4.0, Aspect ratio 16:9, Resolution 1080P, 143 credits',
    });
  });

  it('says only what is known', () => {
    expect(creationItemLabel({ generationId: 'gen-2', model: 'seedance-2', modelLabel: 'Seedance 2' })).toEqual({
      name: 'Seedance 2',
      detail: '',
      text: 'Seedance 2',
      spoken: 'Seedance 2',
    });
    expect(creationItemLabel({ ...KLING, setup: [] }).detail).toBe('143 credits');
  });

  it('counts one credit as one', () => {
    expect(creationCostLabel(1)).toBe('1 credit');
    expect(creationCostLabel(1430)).toBe('1,430 credits');
  });

  it('gives a feed card its chip: the model and where the item sits', () => {
    expect(creationChipLabel(KLING, 0, 3)).toEqual({
      name: 'Kling 4.0',
      position: '1/3',
      spoken: 'Kling 4.0, creation 1 of 3',
    });
  });

  it('names the model a Remix opens', () => {
    expect(remixWithModelLabel('Kling 4.0')).toBe('Remix with Kling 4.0');
    expect(remixWithModelLabel('Kling 4.0', { own: true })).toBe('Recreate with Kling 4.0');
  });
});

describe('reading a media item’s creation', () => {
  it('reads what the server sends', () => {
    expect(readPostMediaCreation(KLING)).toEqual(KLING);
  });

  it('reads an uploaded item, a deleted creation and an older server as none', () => {
    expect(readPostMediaCreation(undefined)).toBeNull();
    expect(readPostMediaCreation(null)).toBeNull();
    expect(readPostMediaCreation({ model: 'kling-4.0' })).toBeNull();
    expect(readPostMediaCreation({ generationId: 'gen-1' })).toBeNull();
  });

  it('keeps a motion creation’s mode, which says the creator its Remix opens in', () => {
    expect(readPostMediaCreation({ ...KLING, creationMode: 'motion' })).toEqual({ ...KLING, creationMode: 'motion' });
    expect(readPostMediaCreation({ ...KLING, creationMode: 'video' })).toEqual(KLING);
    expect(readPostMediaCreation({ ...KLING, creationMode: null })).toEqual(KLING);
  });

  it('falls back to the model’s id for a missing name, and drops what is malformed', () => {
    expect(readPostMediaCreation({
      generationId: 'gen-1',
      model: 'kling-4.0',
      modelLabel: ' ',
      setup: [{ label: 'Aspect ratio', value: '16:9' }, { label: '', value: 'x' }, 'nope'],
      costCredits: -4,
    })).toEqual({
      generationId: 'gen-1',
      model: 'kling-4.0',
      modelLabel: 'kling-4.0',
      setup: [{ label: 'Aspect ratio', value: '16:9' }],
    });
  });

  it('tells a multi-creation post by any item that names its creation', () => {
    expect(isMultiCreationMedia([{}, { creation: KLING }])).toBe(true);
    expect(isMultiCreationMedia([{}, {}])).toBe(false);
    expect(isMultiCreationMedia(undefined)).toBe(false);
  });
});

describe('choosing creations to post together', () => {
  it('takes two to five', () => {
    expect([MULTI_CREATION_MIN_ITEMS, MULTI_CREATION_MAX_ITEMS]).toEqual([2, 5]);
    expect(multiCreationSelectionState(0)).toEqual({ canPost: false, canAdd: true, hint: 'Select 2 to 5 creations' });
    expect(multiCreationSelectionState(1).canPost).toBe(false);
    expect(multiCreationSelectionState(2)).toEqual({ canPost: true, canAdd: true, hint: '2 selected · up to 5' });
    expect(multiCreationSelectionState(5)).toEqual({ canPost: true, canAdd: false, hint: '5 selected · up to 5' });
  });

  it('says why a creation cannot be chosen', () => {
    expect(creationSelectionRefusal({ status: 'succeeded' })).toBeNull();
    expect(creationSelectionRefusal({ status: 'processing' })).toBe(MULTI_CREATION_WORDS.refusedRunning);
    expect(creationSelectionRefusal({ status: 'failed' })).toBe(MULTI_CREATION_WORDS.refusedFailed);
    expect(creationSelectionRefusal({ status: 'succeeded', isTemplateResult: true })).toBe(MULTI_CREATION_WORDS.refusedTemplate);
    expect(creationSelectionRefusal({ status: 'succeeded', model: 'magicbooklet-edit' })).toBe(MULTI_CREATION_WORDS.refusedFilm);
    expect(creationSelectionRefusal({ status: 'succeeded', model: 'kling-4.5-preview' })).toBeNull();
    expect(creationSelectionRefusal({ status: 'succeeded', outputUnavailable: true })).toBe(MULTI_CREATION_WORDS.refusedUnavailable);
  });

  it('suggests a title from the models, each once', () => {
    expect(suggestMultiCreationTitle(['Kling 4.0', 'Seedance 2', 'Kling 4.0', 'Nano Banana 2.0']))
      .toBe('Kling 4.0, Seedance 2 and Nano Banana 2.0');
    expect(suggestMultiCreationTitle(['Kling 4.0', 'Seedance 2'])).toBe('Kling 4.0 and Seedance 2');
    expect(suggestMultiCreationTitle(['Kling 4.0', 'Kling 4.0'])).toBe('Kling 4.0');
    expect(suggestMultiCreationTitle([])).toBe('');
  });

  it('has words for every refusal the server sends', () => {
    for (const code of Object.values(MULTI_CREATION_CODES)) {
      expect(MULTI_CREATION_REFUSALS[code].length).toBeGreaterThan(10);
    }
  });
});
