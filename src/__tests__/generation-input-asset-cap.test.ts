import { describe, expect, it } from 'vitest';

import {
  AGENT_UPLOAD_INPUT_RATE_LIMIT,
  TEMPORARY_MEDIA_UPLOAD_READ_URL_RATE_LIMIT,
  TEMPORARY_MEDIA_UPLOAD_SIGN_RATE_LIMIT,
  UPLOAD_FINALIZE_RATE_LIMIT,
  WORKFLOW_ASSET_UPLOAD_READ_URL_RATE_LIMIT,
  WORKFLOW_ASSET_UPLOAD_SIGN_RATE_LIMIT,
} from '@/lib/backend-rate-limit';
import { MAX_MODERATED_IMAGES } from '@/lib/generation-content-moderation';
import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { MAX_INPUT_ASSETS, parseUnifiedGenerationRequest } from '@/lib/unified-generation-start-service';

/**
 * A model's own caps are one table; what a start may carry, what the safety check reads and what
 * an account may upload are others. Each was once below what HappyWan takes (2026-12-28: 64 files,
 * 32 pictures and 60 uploads against 70 files, 50 of them pictures), and a run the creator let
 * through was refused after its files had gone up.
 */

const inputs = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2, includeUnavailable: true })
  .models.map((model) => {
    const modes = (model.inputModes ?? []).map((mode) => mode.slots);
    const most = (slots: (typeof modes)[number]) => slots.reduce((total, slot) => total + slot.max, 0);
    return {
      id: model.id,
      files: Math.max(0, ...modes.map(most)),
      pictures: Math.max(0, ...modes.map((slots) => most(slots.filter((slot) => slot.kind === 'image')))),
    };
  });

describe('the most files a run may carry', () => {
  it('is reached by HappyWan: 50 pictures, 10 clips and 10 tracks', () => {
    expect(inputs.find(({ id }) => id === 'happywan')).toEqual({ id: 'happywan', files: 70, pictures: 50 });
    expect(Math.max(...inputs.map(({ files }) => files))).toBe(70);
  });

  it.each(inputs)('$id fits in one start, and every picture is checked', ({ files, pictures }) => {
    expect(files).toBeLessThanOrEqual(MAX_INPUT_ASSETS);
    expect(pictures).toBeLessThanOrEqual(MAX_MODERATED_IMAGES);
  });

  it('is taken by the start, and one past its cap is not', () => {
    const request = (count: number) => ({
      idempotencyKey: 'run-1',
      catalogRevision: 'revision-1',
      kind: 'video',
      modelId: 'happywan',
      prompt: 'A walk along the harbour.',
      settings: {},
      expectedCostCredits: 150,
      inputs: Array.from({ length: count }, (_, index) => ({
        slot: 'imageReferences', kind: 'image', url: `https://cdn.example.com/${index}.png`,
      })),
    });
    expect(parseUnifiedGenerationRequest(request(70)).inputs).toHaveLength(70);
    expect(() => parseUnifiedGenerationRequest(request(MAX_INPUT_ASSETS + 1))).toThrow('Invalid generation request.');
  });

  it('can be uploaded twice over in one window, each file finalized and linked', () => {
    const most = Math.max(...inputs.map(({ files }) => files));
    expect(TEMPORARY_MEDIA_UPLOAD_SIGN_RATE_LIMIT.limit).toBeGreaterThanOrEqual(most * 2);
    expect(UPLOAD_FINALIZE_RATE_LIMIT.limit).toBeGreaterThanOrEqual(TEMPORARY_MEDIA_UPLOAD_SIGN_RATE_LIMIT.limit);
    // Each press of Generate asks for a fresh link to every file already staged.
    expect(TEMPORARY_MEDIA_UPLOAD_READ_URL_RATE_LIMIT.limit).toBeGreaterThanOrEqual(TEMPORARY_MEDIA_UPLOAD_SIGN_RATE_LIMIT.limit + most * 4);
  });

  it('can be uploaded on the canvas as in the creator', () => {
    expect(WORKFLOW_ASSET_UPLOAD_SIGN_RATE_LIMIT.limit).toBe(TEMPORARY_MEDIA_UPLOAD_SIGN_RATE_LIMIT.limit);
    expect(WORKFLOW_ASSET_UPLOAD_READ_URL_RATE_LIMIT.limit).toBe(TEMPORARY_MEDIA_UPLOAD_READ_URL_RATE_LIMIT.limit);
  });

  it('can be staged by an agent from its own machine, two calls a file', () => {
    const most = Math.max(...inputs.map(({ files }) => files));
    expect(AGENT_UPLOAD_INPUT_RATE_LIMIT.limit).toBeGreaterThanOrEqual(most * 2);
  });
});
