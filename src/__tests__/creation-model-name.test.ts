import { describe, expect, it } from 'vitest';

import { getCreationModelName } from '@/lib/creation-model-name';
import { IMAGE_MODELS, MOTION_MODELS, SOUND_EFFECT_MODELS, VIDEO_MODELS, VOICEOVER_MODELS } from '@/lib/models';

const named = (models: object) => Object.values(models) as Array<{ id: string; displayName: string; apiModelId: string }>;

describe('getCreationModelName', () => {
  it('names every model the server runs by its catalog name', () => {
    for (const model of [IMAGE_MODELS, VIDEO_MODELS, MOTION_MODELS, VOICEOVER_MODELS, SOUND_EFFECT_MODELS].flatMap(named)) {
      expect(getCreationModelName(model.id), model.id).toBe(model.displayName);
    }
  });

  // An audio run is stored under its provider's id, which is all Studio has to name it by.
  it('names an audio model by its provider’s id too', () => {
    for (const model of [VOICEOVER_MODELS, SOUND_EFFECT_MODELS].flatMap(named)) {
      expect(model.apiModelId).toMatch(/^(?:elevenlabs|ai-music-api)\//);
      expect(getCreationModelName(model.apiModelId), model.apiModelId).toBe(model.displayName);
    }
  });

  it('names the provider ids video and motion runs were once stored under', () => {
    expect(getCreationModelName('kling-2.6/motion-control')).toBe(MOTION_MODELS['kling-2.6'].displayName);
    expect(getCreationModelName('kling-3.0/video')).toBe(VIDEO_MODELS['kling-3.0-video'].displayName);
    expect(getCreationModelName('bytedance/seedance-2')).toBe(VIDEO_MODELS['seedance-2'].displayName);
  });

  it('names a film cut in Edit by where it was cut', () => {
    expect(getCreationModelName('magicbooklet-edit')).toBe('Edit');
  });

  it('has no name for a template’s result, an unknown id or none', () => {
    for (const model of ['template-workflow', 'unknown', '', null, undefined]) {
      expect(getCreationModelName(model)).toBeNull();
    }
  });
});
