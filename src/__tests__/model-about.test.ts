import { describe, expect, it } from 'vitest';

import { modelAbout } from '@/lib/model-about';
import { buildListedGenerationModelCatalog } from '@/lib/model-list-order';
import { modelListPart } from '../../ugc-mobile/lib/model-list-sections/model-list-sections';

const listed = buildListedGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models;

describe('what a model is, away from the model list', () => {
  it('says each one in its own sentence, never the list\'s short line', () => {
    for (const model of listed) {
      expect(modelAbout(model), model.id).not.toBe(model.description);
      expect(modelAbout(model), model.id).not.toMatch(/^Newer version/);
      expect(modelAbout(model).length, model.id).toBeGreaterThan(20);
    }
  });

  it('calls no model the newest, latest or top of a family a newer one has joined', () => {
    const replaced = listed.filter((model) => modelListPart(model) === 'older').map(({ id }) => id);
    expect(replaced.length).toBeGreaterThan(10);
    for (const id of [...replaced, 'seedance-2-5', 'nano-banana-2.1']) {
      expect(modelAbout({ id, description: '' }), id).not.toMatch(/\b(latest|newest|top)\b/i);
    }
  });

  it('falls back to the published words for a model the code does not know', () => {
    expect(modelAbout({ id: 'published-after-this-deploy', description: 'As it was published' })).toBe('As it was published');
  });
});
