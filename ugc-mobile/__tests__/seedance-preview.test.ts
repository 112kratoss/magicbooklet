import { describe, expect, it } from 'vitest';

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import { buildImmersiveGenerationItems } from '../lib/immersive-preview-view-model';
import {
  parseSeedancePreviewFinishOffer,
  previewActionHint,
  previewFinishBody,
  previewFinishResolutions,
  previewOptionHint,
  SEEDANCE_PREVIEW_WORDS,
  seedanceFinishOptionLabel,
  seedancePreviewClosesInLabel,
  seedancePreviewFinishClosesAt,
  seedancePreviewFinishState,
} from '../lib/seedance-preview/seedance-preview';
import type { GenerationListItem } from '../lib/types';
import { getViewerActionLabel } from '../lib/viewer-actions';

/**
 * Preview and its finish, Seedance 2.5's (owner, 2026-12-16) and Kling 4.5 Preview's (owner,
 * 2026-12-26), read the same way by the server, the web's Studio and the app
 * (lib/seedance-preview/).
 */

const DAY = 24 * 60 * 60 * 1000;
const STARTED = Date.parse('2026-12-15T12:00:00.000Z');
const preview = { model: 'seedance-2-5', resolution: 'preview', status: 'succeeded', createdAt: STARTED };

describe('when a preview can be finished', () => {
  it("is open from the preview's success until 30 minutes before Kie's 7 days end", () => {
    const closesAt = seedancePreviewFinishClosesAt('seedance-2-5', STARTED)!;
    expect(closesAt).toBe(STARTED + 7 * DAY - 30 * 60 * 1000);
    expect(seedancePreviewFinishState(preview, STARTED + DAY)).toBe('open');
    expect(seedancePreviewFinishState(preview, closesAt - 1)).toBe('open');
    expect(seedancePreviewFinishState(preview, closesAt)).toBe('closed');
  });

  it("is open a Kling 4.5 preview's 14 days, less the same 30 minutes", () => {
    const kling = { ...preview, model: 'kling-4.5-preview' };
    const closesAt = seedancePreviewFinishClosesAt('kling-4.5-preview', STARTED)!;
    expect(closesAt).toBe(STARTED + 14 * DAY - 30 * 60 * 1000);
    expect(seedancePreviewFinishState(kling, STARTED + 8 * DAY)).toBe('open');
    expect(seedancePreviewFinishState(kling, closesAt)).toBe('closed');
    // Kie: "A regular 480p video cannot" be converted.
    expect(seedancePreviewFinishState({ ...kling, resolution: '480p' }, STARTED + DAY)).toBe('not-a-preview');
  });

  it('has no window for a model with no preview', () => {
    expect(seedancePreviewFinishClosesAt('seedance-2', STARTED)).toBeNull();
    expect(previewFinishResolutions('seedance-2')).toEqual([]);
  });

  it('is not offered before the preview succeeded, or for anything that is no preview', () => {
    expect(seedancePreviewFinishState({ ...preview, status: 'processing' }, STARTED)).toBe('not-ready');
    expect(seedancePreviewFinishState({ ...preview, resolution: '480p' }, STARTED)).toBe('not-a-preview');
    expect(seedancePreviewFinishState({ ...preview, model: 'seedance-2' }, STARTED)).toBe('not-a-preview');
  });

  it('says how long is left in whole days, then hours, then minutes', () => {
    const closesAt = seedancePreviewFinishClosesAt('seedance-2-5', STARTED)!;
    expect(seedancePreviewClosesInLabel(closesAt, STARTED)).toBe('Finish within 6 days');
    expect(seedancePreviewClosesInLabel(closesAt, closesAt - 25 * 60 * 60 * 1000)).toBe('Finish within 1 day');
    expect(seedancePreviewClosesInLabel(closesAt, closesAt - 5 * 60 * 60 * 1000)).toBe('Finish within 5 hours');
    expect(seedancePreviewClosesInLabel(closesAt, closesAt - 20 * 60 * 1000)).toBe('Finish within 20 minutes');
    expect(seedancePreviewClosesInLabel(closesAt, closesAt - 10 * 1000)).toBe('Finish within 1 minute');
    expect(seedancePreviewClosesInLabel(closesAt, closesAt)).toBeNull();
  });
});

describe("each model's words", () => {
  it("name the finishes and the days Kie gives that model's preview", () => {
    expect(previewFinishResolutions('seedance-2-5')).toEqual(['1080p', '4k']);
    expect(previewOptionHint('seedance-2-5')).toBe('A quick 480p take you can finish in 1080p or 4K within 7 days.');
    expect(previewActionHint('seedance-2-5')).toBe('Render this preview again in 1080p or 4K.');
    expect(previewFinishBody('seedance-2-5'))
      .toBe('Render this preview again in full quality. It keeps the shot, the motion and the sound.');

    expect(previewFinishResolutions('kling-4.5-preview')).toEqual(['1080p']);
    expect(previewOptionHint('kling-4.5-preview')).toBe('A quick 480p take you can finish in 1080p within 14 days.');
    expect(previewActionHint('kling-4.5-preview')).toBe('Render this preview again in 1080p.');
    // Kie says what a final keeps, and does not promise the motion or the sound.
    expect(previewFinishBody('kling-4.5-preview'))
      .toBe('Render this preview again in full quality. It keeps the prompt, the pictures, the length and the shape.');
  });

  it('promise nothing of a model they do not know', () => {
    expect(previewOptionHint(null)).toBeUndefined();
    expect(previewActionHint(undefined)).toBe('Render this preview again in full quality.');
    expect(previewFinishBody('toString')).toBe('Render this preview again in full quality.');
  });
});

describe('the offer as both clients read it', () => {
  const endpoint = mobileApiContract.endpoints.getSeedancePreviewFinish;

  it('reads the answer pinned in the contract, and each option in the words of its button', () => {
    const offer = parseSeedancePreviewFinishOffer(endpoint.response);
    expect(offer).toEqual(endpoint.response);
    expect(offer!.options.map(seedanceFinishOptionLabel)).toEqual(['1080p · 790 credits', '4K · 1,255 credits']);
  });

  it("reads a Kling 4.5 preview's offer of 1080p alone", () => {
    expect(parseSeedancePreviewFinishOffer(endpoint.responseVariants.kling)).toEqual(endpoint.responseVariants.kling);
  });

  it('reads a closed or unready offer as offering nothing', () => {
    expect(parseSeedancePreviewFinishOffer(endpoint.responseVariants.closed)).toMatchObject({ state: 'closed', options: [] });
    expect(parseSeedancePreviewFinishOffer(endpoint.responseVariants.notReady)).toMatchObject({ state: 'not-ready', options: [] });
  });

  it('drops an option it cannot price, and reads an answer it does not know as none', () => {
    const offer = parseSeedancePreviewFinishOffer({
      ...endpoint.response,
      options: [
        { resolution: '720p', label: '720p', costCredits: 300 },
        { resolution: '4k', label: '4K', costCredits: '1255' },
        { resolution: '1080p', label: '', costCredits: 790 },
      ],
    });
    expect(offer?.options).toEqual([{ resolution: '1080p', label: '1080p', costCredits: 790 }]);
    expect(parseSeedancePreviewFinishOffer({ state: 'open' })).toBeNull();
    expect(parseSeedancePreviewFinishOffer(null)).toBeNull();
  });
});

describe("the app's Make final", () => {
  function item(overrides: Partial<GenerationListItem> = {}): GenerationListItem {
    return {
      id: 'preview-1',
      output_url: 'https://cdn.example.com/preview.mp4',
      status: 'succeeded',
      created_at: new Date(Date.now() - DAY).toISOString(),
      model: 'seedance-2-5',
      category: 'video',
      prompt: 'A lighthouse in a storm.',
      seedance_preview: true,
      ...overrides,
    };
  }
  const actionsOf = (generation: GenerationListItem) => buildImmersiveGenerationItems(
    'profile-creations',
    [generation],
    { creatorLabel: 'You' },
    [],
  )[0].availableActions;

  it('is the first media action on a finished preview, named as the web names it', () => {
    const actions = actionsOf(item());
    expect(actions).toContain('make-final');
    expect(actions.indexOf('make-final')).toBeLessThan(actions.indexOf('recreate'));
    expect(getViewerActionLabel('make-final')).toBe(SEEDANCE_PREVIEW_WORDS.finishHeading);
  });

  it("is offered on a Kling 4.5 preview for its own 14 days", () => {
    const daysOld = (days: number) => new Date(Date.now() - days * DAY).toISOString();
    expect(actionsOf(item({ model: 'kling-4.5-preview', created_at: daysOld(9) }))).toContain('make-final');
    expect(actionsOf(item({ model: 'kling-4.5-preview', created_at: daysOld(15) }))).not.toContain('make-final');
  });

  it('is not offered on any other creation, or on a preview that cannot be finished now', () => {
    expect(actionsOf(item({ seedance_preview: undefined }))).not.toContain('make-final');
    expect(actionsOf(item({ status: 'processing', output_url: null }))).not.toContain('make-final');
    expect(actionsOf(item({ created_at: new Date(Date.now() - 8 * DAY).toISOString() }))).not.toContain('make-final');
    expect(actionsOf(item({ archived_at: new Date().toISOString() }))).not.toContain('make-final');
  });
});
