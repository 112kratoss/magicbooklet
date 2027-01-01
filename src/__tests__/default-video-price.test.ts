import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import {
  buildCodeGenerationModelOperations,
  calculateGenerationModelRuntimeCost,
  type GenerationModelRuntimeInputs,
} from '@/lib/generation-model-runtime';
import { PROMPT_ENHANCEMENT_COST_CREDITS } from '../../ugc-mobile/lib/model-catalog/protocol';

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
  it('opens within the welcome credits at the code catalog price, with an Enhance before it', () => {
    // Every creator with no draft opens on it (Gemini Omni 1.2 Flash at 360p for 5 s, 2026-12-30; Seedance 2
    // Mini, 19, before it), and so does a new person's guided first video, which has nothing but those credits
    // to spend (2026-12-25). Many press Enhance first, and at 6 s, 24, that left them short of the run.
    const catalog = buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 2 });
    const model = catalog.models.find((candidate) => candidate.id === catalog.defaults.video)!;
    const settings = Object.fromEntries(model.controls.map((control) => [control.key, control.defaultValue]));
    const config = buildCodeGenerationModelOperations().find((entry) => entry.modelId === model.id)!;

    const cost = calculateGenerationModelRuntimeCost(config, settings, noInputs);
    expect({ modelId: model.id, cost }).toEqual({ modelId: 'gemini-omni-1.2-flash', cost: 20 });
    expect(cost + PROMPT_ENHANCEMENT_COST_CREDITS).toBeLessThanOrEqual(WELCOME_CREDITS);
  });
});
