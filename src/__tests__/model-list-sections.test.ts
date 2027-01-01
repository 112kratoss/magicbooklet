import { describe, expect, it } from 'vitest';

import {
  MORE_MODELS_FROM,
  OLDER_MODELS_FROM,
  modelListPart,
  modelListSections,
  olderVersionsLabel,
  olderVersionsOpenFor,
} from '../../ugc-mobile/lib/model-list-sections/model-list-sections';

/** The split both model lists draw (ugc-mobile/lib/model-list-sections/), read from the published place. */

const model = (id: string, sortOrder: number, recommended = false) => ({ id, sortOrder, recommended });
const pick = model('pick', 0, true);
const current = model('current', MORE_MODELS_FROM);
const older = model('older', OLDER_MODELS_FROM);

describe('the parts of a model list', () => {
  it('are the recommended models, the rest and the older versions, each in the order given', () => {
    const second = model('second', MORE_MODELS_FROM + 10);
    expect(modelListSections([pick, current, second, older])).toEqual([
      { part: 'recommended', title: 'Recommended', models: [pick] },
      { part: 'more', title: 'More models, newest first', models: [current, second] },
      { part: 'older', title: 'Older versions', models: [older] },
    ]);
  });

  it('leave out a part with no models', () => {
    expect(modelListSections([current, older]).map(({ part }) => part)).toEqual(['more', 'older']);
    expect(modelListSections([])).toEqual([]);
  });

  it('are one with no heading in a list no release has arranged, whatever it marks recommended', () => {
    const published = [model('oldest', 0), model('default', 40, true), model('newest', 340)];
    expect(modelListSections(published)).toEqual([{ part: 'all', title: null, models: published }]);
  });

  it('read a model published without a place as a current one, never as recommended', () => {
    const unplaced = model('launched-since', 350);
    expect(modelListPart(unplaced)).toBe('more');
    expect(modelListSections([pick, unplaced, current]).map(({ part, models }) => [part, models.length]))
      .toEqual([['recommended', 1], ['more', 2]]);
    expect(modelListPart(model('marked', MORE_MODELS_FROM, true))).toBe('more');
  });

  it('leave the list they were given as it was', () => {
    const models = [older, pick, current];
    modelListSections(models);
    expect(models).toEqual([older, pick, current]);
    const [only] = modelListSections([pick]);
    only.models.push(current);
    expect(modelListSections([pick])[0].models).toEqual([pick]);
  });
});

describe('the older versions', () => {
  it('open unfolded only when the model in use is one of them', () => {
    const models = [pick, current, older];
    expect(olderVersionsOpenFor(models, 'older')).toBe(true);
    expect(olderVersionsOpenFor(models, 'pick')).toBe(false);
    expect(olderVersionsOpenFor(models, 'gone')).toBe(false);
    expect(olderVersionsOpenFor(models, null)).toBe(false);
  });

  it('say how many they are', () => {
    expect(olderVersionsLabel(10)).toBe('Older versions (10)');
  });
});
