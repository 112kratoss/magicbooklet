import { describe, expect, it } from 'vitest';
import { getVideoInputLimits } from '@/lib/generation-model-catalog';
import { replacePromptHandles } from '@/lib/image-elements';
import { VIDEO_MODELS, type VideoModelId } from '@/lib/models';
import { referenceMediaName, referenceMediaPromptNames } from '@/lib/reference-media-names';

const VIDEO_MODEL_IDS = Object.keys(VIDEO_MODELS) as VideoModelId[];

describe('referenceMediaName', () => {
  // Kling 3.0's clips are elements it reads by their own @names, so they are never renamed.
  it('names a clip on every model that is sent one, and a track on every model that is sent one', () => {
    const unnamed = VIDEO_MODEL_IDS.filter((id) => id !== 'kling-3.0-video').flatMap((id) => {
      const limits = getVideoInputLimits(id);
      return [
        ...(limits.videos > 0 && !referenceMediaName(id, 'video', 1) ? [`${id} clip`] : []),
        ...(limits.audios > 0 && !referenceMediaName(id, 'audio', 1) ? [`${id} track`] : []),
      ];
    });
    expect(unnamed).toEqual([]);
    expect(referenceMediaName('kling-3.0-video', 'video', 1)).toBeNull();
    expect(referenceMediaName('hailuo-2.3', 'video', 1)).toBeNull();
  });

  it.each([
    ['happywan', 'Video2', 'Audio2'],
    ['wan-3.0', 'Video2', 'Audio2'],
    ['wan-3.0-prime', 'Video2', 'Audio2'],
    ['seedance-2', 'Video 2', 'Audio 2'],
    ['seedance-2-5', 'Video 2', 'Audio 2'],
    ['seedance-2-6', 'Video 2', 'Audio 2'],
    ['magi-2', 'Video 2', 'Audio 2'],
    ['minimax-h3', 'Video 2', 'Audio 2'],
    ['wan-2.7', 'video 2', 'the reference voice'],
  ])('writes %s in its own words', (modelId, clip, track) => {
    expect(referenceMediaName(modelId, 'video', 2)).toBe(clip);
    expect(referenceMediaName(modelId, 'audio', 2)).toBe(track);
  });

  it('calls a Gemini Omni clip by its role, since it takes one', () => {
    expect(referenceMediaName('gemini-omni-video', 'video', 1)).toBe('the reference video');
    expect(referenceMediaName('gemini-omni-1.1-flash', 'video', 1)).toBe('the reference video');
  });

  it('names the tracks of the models that take tracks and no clip', () => {
    expect(referenceMediaName('happywan-prime', 'audio', 1)).toBe('Audio1');
    expect(referenceMediaName('seedance-2-5-flash', 'audio', 3)).toBe('Audio 3');
  });
});

describe('referenceMediaPromptNames', () => {
  it('counts each kind on its own, and a file without a handle keeps its place', () => {
    const names = referenceMediaPromptNames('happywan', {
      clips: ['@dance', null, '@street'],
      tracks: [undefined, '@song'],
    });
    expect([...names]).toEqual([['@dance', 'Video1'], ['@street', 'Video3'], ['@song', 'Audio2']]);
    expect(replacePromptHandles('Put the dancer of @dance on @street, to @song.', names))
      .toBe('Put the dancer of Video1 on Video3, to Audio2.');
  });

  it('leaves a handle to the picture that has it, and a shared one to the first file', () => {
    const names = referenceMediaPromptNames('seedance-2-5', {
      clips: ['@lead', '@walk', '@walk'],
      tracks: ['@walk', '@voice'],
      taken: ['@lead'],
    });
    expect([...names]).toEqual([['@walk', 'Video 2'], ['@voice', 'Audio 2']]);
  });

  it('names nothing by a handle no prompt can mention, or on a model that is sent no clip', () => {
    expect(referenceMediaPromptNames('happywan', { clips: ['Dance', '@Dance'], tracks: [] }).size).toBe(0);
    expect(referenceMediaPromptNames('kling-3.0-video', { clips: ['@dance'], tracks: [] }).size).toBe(0);
  });
});
