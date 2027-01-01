import type { VideoModelId } from '@/lib/client-generation-models';

/**
 * The output lengths the quote and the start hold one kind of run to, below the model's own
 * duration range: Wan 2.7's reference endpoint stops at 10 s, Wan 3.0 keeps a reference run to
 * 15 s so the clip and its references fit in 30, and Gemini Omni 1.2 Flash a start and end
 * frame run to 10 s. Mirrors `WAN_REFERENCE_MAX_DURATION_SECONDS` and
 * `WAN_3_REFERENCE_MAX_DURATION_SECONDS` (generation-model-runtime.ts) and
 * `GEMINI_OMNI_1_2_FRAME_PAIR_MAX_DURATION_SECONDS` (models.ts), server modules that neither the
 * workflow canvas nor the layout studio (its prompt and Deliver's clip panel) can import, and no
 * model's published description holds; workflow-canvas.test.ts holds them equal to the quote's own rules.
 */
export const VIDEO_RUN_DURATION_CAPS: Readonly<Partial<Record<VideoModelId, { references?: number; framePair?: number }>>> = {
  'wan-2.7': { references: 10 },
  'wan-3.0': { references: 15 },
  'wan-3.0-prime': { references: 15 },
  'gemini-omni-1.2-flash': { framePair: 10 },
};
