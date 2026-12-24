import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import {
  buildCodeGenerationModelOperations,
  calculateGenerationModelRuntimeCost,
  type GenerationModelRuntimeInputs,
} from '@/lib/generation-model-runtime';

// The welcome_credits_v1 grant a new account receives
// (supabase/migrations/20260713142640_onboarding_and_welcome_credits_foundation.sql).
const WELCOME_CREDITS = 25;

const noInputs: GenerationModelRuntimeInputs = {
  counts: { images: 0, videos: 0, audios: 0, preparedAudios: 0, characters: 0 },
  slotCounts: {},
  slotDurationsSeconds: {},
  referenceVideoDurationsSeconds: [],
};

describe('the default video', () => {
  it('opens within the welcome credits at the code catalog price', () => {
    // Every creator with no draft opens on it (owner, 2026-10-28: Seedance 2 Mini at 480p for 5 s, 19), and so
    // does a new person's guided first video, which has nothing but those credits to spend (2026-12-25).
    const catalog = buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 2 });
    const model = catalog.models.find((candidate) => candidate.id === catalog.defaults.video)!;
    const settings = Object.fromEntries(model.controls.map((control) => [control.key, control.defaultValue]));
    const config = buildCodeGenerationModelOperations().find((entry) => entry.modelId === model.id)!;

    const cost = calculateGenerationModelRuntimeCost(config, settings, noInputs);
    expect({ modelId: model.id, cost }).toEqual({ modelId: 'seedance-2-mini', cost: 19 });
    expect(cost).toBeLessThanOrEqual(WELCOME_CREDITS);
  });
});
