import { describe, expect, it } from 'vitest';

import { modelAbout } from '@/lib/model-about';
import { buildListedGenerationModelCatalog } from '@/lib/model-list-order';

const listed = buildListedGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models;

describe('what a model is, away from the model list', () => {
  it('says each one in its own sentence, never the list\'s short line', () => {
    for (const model of listed) {
      expect(modelAbout(model), model.id).not.toBe(model.description);
      expect(modelAbout(model), model.id).not.toMatch(/^Newer version/);
      expect(modelAbout(model).length, model.id).toBeGreaterThan(20);
    }
  });

  it('calls no model the newest or latest of a family a newer one has joined', () => {
    expect(modelAbout({ id: 'seedance-2-5', description: '' })).not.toMatch(/latest|newest/i);
    expect(modelAbout({ id: 'nano-banana-2.1', description: '' })).not.toMatch(/latest|newest/i);
  });

  it('falls back to the published words for a model the code does not know', () => {
    expect(modelAbout({ id: 'published-after-this-deploy', description: 'As it was published' })).toBe('As it was published');
  });
});
