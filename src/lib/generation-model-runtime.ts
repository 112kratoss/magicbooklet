import {
  GEMINI_OMNI_1_2_FRAME_PAIR_MAX_DURATION_SECONDS,
  IMAGE_MODELS,
  MOTION_MODELS,
  VEO_REFERENCE_MODES,
  VIDEO_MODELS,
  getImageResolutionOptions,
  isGptImage25ModelId,
  type ImageModelId,
  type MotionModelId,
  type VideoModelId,
} from '@/lib/models';
import { catalogConditionMatches } from '../../ugc-mobile/lib/model-catalog/protocol';

import type {
  CatalogCondition,
  CatalogPrimitive,
  GenerationModelKind,
} from '@/lib/generation-model-catalog';

export const GENERATION_MODEL_ADAPTER_KEYS = [
  'image-v1',
  'video-v1',
  'motion-v1',
  'kie-task-v1',
] as const;

export const GENERATION_MODEL_PRICING_STRATEGIES = [
  'flat',
  'lookup',
  'per-second',
  'conditional',
  'reference-adjustment',
  // Accepted while schema-v1 releases are transitioned to declarative pricing.
  'image-v1',
  'video-v1',
  'motion-v1',
] as const;

export const GENERATION_MODEL_VALIDATION_STRATEGIES = [
  'descriptor-rules-v1',
  // Accepted while schema-v1 releases are transitioned to descriptor rules.
  'image-v1',
  'video-v1',
  'motion-v1',
] as const;

/**
 * Combined reference-video duration ceiling, in seconds, mirroring
 * `referenceAssetCapSeconds` in generation-model-catalog. Kie enforces these totals
 * regardless of how many reference files the model accepts.
 */
const REFERENCE_VIDEO_SECONDS_CAPS: Record<string, number> = {
  'seedance-2': 15,
  'seedance-2-fast': 15,
  'seedance-2-mini': 15,
  'seedance-2-5': 30,
  // bytedance/seedance-2-6: "Total duration of reference videos must not exceed 30 seconds", as
  // 2.5's. seedance-2-5-flash is sent no clip (generation-model-catalog.ts).
  'seedance-2-6': 30,
  // bytedance/seedance-2-6-flash says it in 2.6's words; magi-2/reference-to-video: "all reference
  // videos together can last at most 30 seconds".
  'seedance-2-6-flash': 30,
  'magi-2': 30,
  'minimax-h3': 15,
  // wan/3-0-video: "up to 5 clips ... with a total duration ≤ 15 seconds".
  'wan-3.0': 15,
  'wan-3.0-prime': 15,
  // happywan/video: "The total duration of the reference videos must not exceed 45 seconds".
  // Prime takes no clip.
  'happywan': 45,
  // gemini-omni-video and google/gemini-omni-flash-1-1 (re-read 2026-10-20): the one
  // `video_list` clip "must not exceed 30s".
  'gemini-omni-video': 30,
  'gemini-omni-1.1-flash': 30,
};

/**
 * Combined reference-audio duration ceiling, in seconds. Seedance 2, Fast and Mini say
 * "total duration of all audios not exceeding 15 s"; minimax-h3/reference-to-video says
 * "the total duration of all reference audios cannot exceed 15 seconds"; Seedance 2.5
 * now says "total duration of reference audio must not exceed 30 seconds" (re-read
 * 2026-10-20), and wan/2-7-r2v takes one `reference_voice` of "1 to 10 seconds". Enforced
 * as a runtime rule, not a descriptor constraint: audio slots keep optional duration
 * metadata (mobile cannot measure a picked audio file), so the rule sums what a client
 * reports and stays silent for a client that reports nothing, rather than refusing every
 * mobile run; the server measures every track before it starts a run.
 */
const REFERENCE_AUDIO_SECONDS_CAPS: Record<string, number> = {
  'seedance-2': 15,
  'seedance-2-fast': 15,
  'seedance-2-mini': 15,
  'seedance-2-5': 30,
  // bytedance/seedance-2-6 and -2-5-flash: "total duration of reference audio must not exceed 30
  // seconds".
  'seedance-2-6': 30,
  'seedance-2-5-flash': 30,
  // bytedance/seedance-2-6-flash the same; magi-2/reference-to-video: "all reference audio clips
  // together at most 30 seconds".
  'seedance-2-6-flash': 30,
  'magi-2': 30,
  'minimax-h3': 15,
  // wan/3-0-video: "up to 5 clips ... with a total duration ≤ 15 seconds" for audio too.
  'wan-3.0': 15,
  'wan-3.0-prime': 15,
  // happywan/video and -prime: "The total duration of the reference audio must not exceed 45
  // seconds".
  'happywan': 45,
  'happywan-prime': 45,
  'wan-2.7': 10,
};

/**
 * Video models whose provider reads frames positionally and refuses a last frame on its
 * own — Seedance 2.5 spells it out ("last_frame_url cannot be passed alone; first_frame_url
 * must be provided together with it"), and Wan, Kling and Veo take `[first, last]` arrays
 * or paired fields with the same contract. minimax-h3/image-to-video is the exception
 * ("Either first_frame_url or last_frame_url must be provided"), so it is absent here and
 * a last-only run travels as `last_frame_url`. Mirrors `VIDEO_INPUT_LIMITS.endFrame` in
 * generation-model-catalog; a test pins the two in agreement.
 */
const END_FRAME_NEEDS_START_FRAME: readonly string[] = [
  'seedance-1.5-pro',
  'seedance-2',
  'seedance-2-fast',
  'seedance-2-mini',
  'seedance-2-5',
  // seedance-2-6, -2-5-flash and -2-6-flash say it in 2.5's words.
  'seedance-2-6',
  'seedance-2-5-flash',
  'seedance-2-6-flash',
  'wan-2.7',
  'kling-3.0-video',
  'veo-3.1',
  // google/gemini-omni-flash-1-1: "The last-frame image cannot be used alone".
  'gemini-omni-1.1-flash',
  // wan/3-0-video: `last_frame_url` is "Use together with first_frame_url".
  'wan-3.0',
  'wan-3.0-prime',
  // happywan/video takes a last frame alone, but the catalog's frame pair never sends one, and
  // the `wan-3` branch shares Wan 3.0's contract.
  'happywan',
  'happywan-prime',
  // pixverse-v6/transition requires both frame fields; a lone end frame has no endpoint.
  'pixverse-v6',
  // grok-imagine-video-1-5-preview: Kie's own form clears the end frame when the first goes.
  'grok-imagine-video-1.5',
  // kling-4.0/keyframe-to-video names no rule for a lone last frame; it is held to the pair
  // contract of Kling 3.0 rather than sent to find out after the hold.
  'kling-4.0',
  // google/gemini-omni-flash-1-2: `last_frame_url` "Must be sent together with
  // `first_frame_url`; cannot be used alone".
  'gemini-omni-1.2-flash',
  // kling-4.5-preview/image-to-video: `last_frame_url` "can only be used together with
  // `first_frame_url`; an end frame alone is not supported".
  'kling-4.5-preview',
  // magi-2/image-to-video requires `first_frame_url`; `last_frame_url` is optional beside it.
  'magi-2',
];

/**
 * Video models whose provider takes a first frame beside its reference pictures, so a
 * references run keeps the start frame apart from the reference cap. Mirrors
 * `VIDEO_INPUT_LIMITS.startFrameWithReferences` in generation-model-catalog; a test pins
 * the two in agreement.
 */
const START_FRAME_WITH_REFERENCES: readonly string[] = ['wan-2.7', 'grok-imagine-video-1.5'];

/** wan/2-7-r2v declares `duration: min 2, max 10`; text and image-to-video allow 15. */
export const WAN_REFERENCE_MAX_DURATION_SECONDS = 10;

/**
 * wan/3-0-video: "With reference videos: input video duration + output duration ≤ 30",
 * and the clips may total 15 seconds, so a reference run keeps its output to 15 seconds
 * where a text or frame run reaches 30.
 */
export const WAN_3_REFERENCE_MAX_DURATION_SECONDS = 15;

/**
 * The longest clip each motion model takes under `character_orientation: image`, where the
 * video orientation allows 30. kling-2.6/motion-control's spec says "(max 10s video)".
 * kling-3.0/motion-control's spec names no cap, but its market page's form says the same, and
 * so do fal.ai's and Vercel's hosts of the model (re-read 2026-11-01,
 * docs/model-api-references/kling-3.0/kling-3.0/kling-3.0-motion-control.md).
 */
export const MOTION_IMAGE_ORIENTATION_MAX_DURATION_SECONDS: Record<string, number> = {
  'kling-2.6': 10,
  'kling-3.0': 10,
};

/** The quote's and the start's words for a Gemini Omni 1.2 Flash frame pair over its cap. */
export function geminiOmni12FramePairRefusal(): string {
  return `Gemini Omni 1.2 Flash keeps a start and end frame run to ${GEMINI_OMNI_1_2_FRAME_PAIR_MAX_DURATION_SECONDS} seconds; drop the end frame for a longer clip.`;
}

/** The quote's and the start's words for an image-oriented clip over its model's cap. */
export function motionImageOrientationRefusal(modelId: MotionModelId): string {
  return `${MOTION_MODELS[modelId].displayName} keeps image orientation to ${MOTION_IMAGE_ORIENTATION_MAX_DURATION_SECONDS[modelId]} seconds; use video orientation for longer clips.`;
}

/**
 * Reference-image capacity per video model, mirroring `VIDEO_INPUT_LIMITS.images` in
 * generation-model-catalog. The two tables cannot share a constant — catalog imports
 * this module, so the dependency only runs one way — so a test pins them in agreement.
 * A model missing here has its reference mode capped at 0 and cannot attach an image.
 */
const VIDEO_REFERENCE_IMAGE_CAPS: Record<string, number> = {
  'seedance-1.5-pro': 2,
  'seedance-2': 5,
  'seedance-2-fast': 5,
  'seedance-2-mini': 5,
  'seedance-2-5': 30,
  'seedance-2-6': 30,
  'seedance-2-5-flash': 10,
  'wan-2.7': 5,
  'happyhorse-1.1': 9,
  'gemini-omni-video': 7,
  'veo-3.1': 3,
  'grok-imagine-video': 7,
  'kling-o3': 7,
  // Kie takes 9 but bills each image past the fifth; the app caps references at five.
  'minimax-h3': 5,
  'gemini-omni-1.1-flash': 7,
  'wan-3.0': 10,
  'wan-3.0-prime': 10,
  'grok-imagine-video-1.5': 7,
  'pixverse-v6': 7,
  'kling-4.0': 10,
  'vidu-q4': 15,
  'kling-4.0-flash': 10,
  // google/gemini-omni-flash-1-2: image_urls "max **6**".
  'gemini-omni-1.2-flash': 6,
  // happywan/video: `reference_image_urls` takes 50; the app offers Wan 3.0's 10.
  'happywan': 10,
  'happywan-prime': 10,
  // pixverse-v7/reference-to-video: `image_references` takes 30; muse/video-2-0:
  // `reference_images` takes 20. The app offers ten of each.
  'pixverse-v7': 10,
  'muse-video-2.0': 10,
  // kling-4.5-preview/reference-to-video: `image_urls` takes 1 to 9.
  'kling-4.5-preview': 9,
  // bytedance/seedance-2-6-flash and magi-2/reference-to-video: `reference_image_urls` takes 10.
  'seedance-2-6-flash': 10,
  'magi-2': 10,
};

export const GENERATION_MODEL_VALIDATION_RULE_TYPES = [
  'control-options',
  'control-range',
  'max-slot-count',
  'min-slot-count',
  'combined-duration',
  'mutually-exclusive-slots',
  'weighted-slot-count',
  'forbidden-combination',
] as const;

export type GenerationModelAdapterKey = typeof GENERATION_MODEL_ADAPTER_KEYS[number];
export type GenerationModelPricingStrategy = typeof GENERATION_MODEL_PRICING_STRATEGIES[number];
export type GenerationModelValidationStrategy = typeof GENERATION_MODEL_VALIDATION_STRATEGIES[number];
export type GenerationModelValidationRuleType = typeof GENERATION_MODEL_VALIDATION_RULE_TYPES[number];

export type GenerationModelOperationalConfig = {
  modelId: string;
  kind: GenerationModelKind;
  adapterKey: GenerationModelAdapterKey;
  adapterConfig: Record<string, unknown>;
  providerModelMap: Record<string, string>;
  pricingStrategy: GenerationModelPricingStrategy;
  pricingConfig: Record<string, unknown>;
  validationStrategy: GenerationModelValidationStrategy;
  validationConfig: Record<string, unknown>;
  verificationConfig: Record<string, unknown>;
};

export type GenerationModelRuntimeInputs = {
  counts: {
    images: number;
    videos: number;
    audios: number;
    preparedAudios: number;
    characters: number;
  };
  slotCounts: Record<string, number>;
  slotDurationsSeconds: Record<string, number[]>;
  referenceVideoDurationsSeconds: number[];
};

type PricingSelector = {
  source: 'setting' | 'inputCount';
  key: string;
  defaultValue?: CatalogPrimitive;
  presence?: boolean;
};

type PricingExpression = {
  strategy: Exclude<GenerationModelPricingStrategy, 'image-v1' | 'video-v1' | 'motion-v1'>;
  config: Record<string, unknown>;
};

const IMAGE_PROVIDER_MODELS: Record<ImageModelId, Record<string, string>> = {
  'nano-banana-2-lite': { default: 'nano-banana-2-lite' },
  'nano-banana-2': { default: 'nano-banana-2' },
  'nano-banana-pro': { default: 'nano-banana-pro' },
  'gpt-image-2': {
    text: 'gpt-image-2-text-to-image',
    reference: 'gpt-image-2-image-to-image',
  },
  'seedream-5-pro': {
    text: 'seedream/5-pro-text-to-image',
    reference: 'seedream/5-pro-image-to-image',
  },
  'seedream-5-lite': {
    text: 'seedream/5-lite-text-to-image',
    reference: 'seedream/5-lite-image-to-image',
  },
  // Wan publishes its image models under a slashed, dash-separated id. Sending
  // the dotted app id here is what Kie rejects with "The model name you
  // specified is not supported" (422) — the same correction the 2026-07-25
  // release applied to the database catalog and to the fallback in
  // generation-services.ts, which this table shadows whenever a catalog entry
  // exists (i.e. always). VIDEO_PROVIDER_MODELS['wan-2.7'] already carries the
  // slashed form.
  'wan-2.7-image': { default: 'wan/2-7-image' },
  'wan-2.7-image-pro': { default: 'wan/2-7-image-pro' },
  'imagen-4-fast': { default: 'google/imagen4-fast' },
  'imagen-4': { default: 'google/imagen4' },
  'imagen-4-ultra': { default: 'google/imagen4-ultra' },
  'ideogram-v3': {
    text: 'ideogram/v3-text-to-image',
    reference: 'ideogram/v3-remix',
  },
  // docs/model-api-references/ideogram-4-6-dev.md (2026-12-19): text, or an edit of the first
  // picture with up to four more as references.
  'ideogram-4.6-dev': {
    text: 'ideogram/v4-6-dev-text-to-image',
    reference: 'ideogram/v4-6-dev-edit',
  },
  // docs/model-api-references/muse-image-2-0.md (2026-12-26): one id for text and pictures.
  'muse-image-2.0': { default: 'muse/image-2-0' },
  'flux-2-pro': {
    text: 'flux-2/pro-text-to-image',
    reference: 'flux-2/pro-image-to-image',
  },
  'z-image': { default: 'z-image' },
  'grok-imagine-image': {
    text: 'grok-imagine/text-to-image',
    reference: 'grok-imagine/image-to-image',
  },
  // Grok Imagine 2.0 exposes an image-edit endpoint too, but it edits a prior Kie task by id
  // rather than an uploaded image, so only the text variant is reachable from our flow.
  'grok-imagine-image-2': {
    default: 'grok-imagine-image-2-0/text-to-image',
    text: 'grok-imagine-image-2-0/text-to-image',
  },
  'qwen3': {
    text: 'qwen3/text-to-image',
    reference: 'qwen3/image-to-image',
  },
  // The docs path is market/qwen3-pro/*, but the provider ids nest Pro under the qwen3 vendor.
  'qwen3-pro': {
    text: 'qwen3/pro-text-to-image',
    reference: 'qwen3/pro-image-to-image',
  },
  // Character references are mandatory, so both admission modes resolve to the same endpoint.
  'ideogram-character': {
    default: 'ideogram/character',
    text: 'ideogram/character',
    reference: 'ideogram/character',
  },
  // The tier is part of the provider id, and the version is dashed: gpt-image-2-5-*.
  'gpt-image-2.5-flare': {
    text: 'gpt-image-2-5-flare-text-to-image',
    reference: 'gpt-image-2-5-flare-image-to-image',
  },
  'gpt-image-2.5-sunburst': {
    text: 'gpt-image-2-5-sunburst-text-to-image',
    reference: 'gpt-image-2-5-sunburst-image-to-image',
  },
  // Verified 2026-10-08 against docs.kie.ai/market/seedream/5-flash-*.md: the Flash tier
  // keeps the Seedream vendor prefix of Pro and Lite.
  'seedream-5-flash': {
    text: 'seedream/5-flash-text-to-image',
    reference: 'seedream/5-flash-image-to-image',
  },
  // Verified 2026-10-08 against docs.kie.ai/market/qwen2-1/*.md: the vendor segment is
  // `qwen2-1`, dashed, where Qwen Image 3.0 lives under `qwen3/`; the dotted app id never
  // reaches Kie.
  'qwen-image-2.1': {
    text: 'qwen2-1/text-to-image',
    reference: 'qwen2-1/image-to-image',
  },
  // Verified 2026-11-05 against docs.kie.ai/market/google/nanobanana-2-1.md: one id for text
  // and references, dashed where the app id has a dot.
  'nano-banana-2.1': { default: 'nano-banana-2-1' },
  // Verified 2026-11-05 against docs.kie.ai/market/flux3/klein-*.md: the docs path says
  // `flux3/`, the ids say `flux-3/`.
  'flux-3-klein': {
    text: 'flux-3/klein-text-to-image',
    reference: 'flux-3/klein-edit-image',
  },
  // Verified 2026-11-14 against docs.kie.ai/market/seedream/5-5-*.md: Flash's vendor prefix.
  'seedream-5.5': {
    text: 'seedream/5-5-text-to-image',
    reference: 'seedream/5-5-image-to-image',
  },
  // Verified 2026-11-14 against docs.kie.ai/market/gpt/gpt-image-2-6-economy-*.md: from 2.6 the
  // tier follows a slash (`gpt-image-2-6/economy-…`), where 2.5 dashed it on.
  'gpt-image-2.6': {
    text: 'gpt-image-2-6/economy-text-to-image',
    reference: 'gpt-image-2-6/economy-image-to-image',
  },
  // Verified 2026-11-14 against docs.kie.ai/market/minimax-h3/{text-to-image,image-edit}.md: the
  // H3 video model's vendor segment.
  'minimax-h3-image': {
    text: 'minimax-h3/text-to-image',
    reference: 'minimax-h3/image-edit',
  },
  // Verified 2026-12-12 against docs.kie.ai/market/google/nano-banana-3.md and a zero-cost probe.
  'nano-banana-3': { default: 'nano-banana-3' },
  // Verified 2026-12-12 against docs.kie.ai/market/kling-4-0/image.md: one id for text and
  // references.
  'kling-4.0-image': { default: 'kling-4-0/image' },
};

/**
 * Shared by both Nano Banana tiers — they take the same provider fields, so keeping one
 * definition stops a provider change from landing on one tier and missing the other.
 * Neither spec lists `google_search` any more (re-read 2026-10-20), so a `googleSearch`
 * setting an installed app or a saved draft still sends is never bound to it.
 */
const NANO_BANANA_ADAPTER_CONFIG: Record<string, unknown> = {
  settings: {
    aspectRatio: { field: 'aspect_ratio' },
    resolution: { field: 'resolution' },
    outputFormat: { field: 'output_format' },
  },
  slots: { imageReferences: { field: 'image_input', cardinality: 'many', source: 'url' } },
};

/**
 * Shared by GPT Image 2 and both GPT Image 2.5 tiers, for the same reason: all three take
 * `aspect_ratio`, `resolution` and `input_urls`. GPT Image 2.5 also accepts `background`,
 * which stays at Kie's `auto` until the create pages expose a control for it.
 */
const GPT_IMAGE_ADAPTER_CONFIG: Record<string, unknown> = {
  settings: {
    aspectRatio: { field: 'aspect_ratio' },
    resolution: { field: 'resolution' },
  },
  slots: { imageReferences: { field: 'input_urls', cardinality: 'many', source: 'url' } },
  variantSelector: { type: 'slot-presence', slot: 'imageReferences', present: 'reference', absent: 'text' },
};

/** Shared by both Qwen tiers, for the same reason. */
const QWEN_IMAGE_ADAPTER_CONFIG: Record<string, unknown> = {
  settings: {
    resolution: { field: 'resolution' },
    aspectRatio: { field: 'image_size' },
    outputFormat: { field: 'output_format', transform: 'jpg-to-jpeg' },
  },
  constants: { prompt_extend: true, nsfw_checker: true },
  slots: { imageReferences: { field: 'image_urls', cardinality: 'many', source: 'url' } },
  variantSelector: { type: 'slot-presence', slot: 'imageReferences', present: 'reference', absent: 'text' },
};

/**
 * Declarative kie-task-v1 adapter configs for image models whose provider payloads
 * are exactly expressible as bindings (no conditional field logic). Models listed
 * here run through `buildGenerationProviderRequest` instead of the hand-coded
 * payload ladder in generation-services; the ladder branches stay only as the
 * deployment-window fallback until the catalog release flips production, and the
 * golden tests in kie-task-image-adapter-parity.test.ts pin the two paths equal.
 *
 * Deliberately NOT migratable with the current transform set: seedream-5-pro/lite
 * (resolution→quality ternary), ideogram-v3/-character (aspect→image_size value
 * map), wan-2.7-image/-pro (per-image bbox_list), grok-imagine-image (fields
 * conditional on reference presence). Video models need per-variant field sets
 * the adapter cannot yet express.
 */
const KIE_TASK_IMAGE_ADAPTER_CONFIGS: Partial<Record<ImageModelId, Record<string, unknown>>> = {
  'imagen-4-fast': { settings: { aspectRatio: { field: 'aspect_ratio' } } },
  'imagen-4': { settings: { aspectRatio: { field: 'aspect_ratio' } } },
  'imagen-4-ultra': { settings: { aspectRatio: { field: 'aspect_ratio' } } },
  'z-image': {
    settings: { aspectRatio: { field: 'aspect_ratio' } },
    constants: { nsfw_checker: true },
  },
  'grok-imagine-image-2': { settings: { aspectRatio: { field: 'aspect_ratio' } } },
  'nano-banana-2-lite': {
    settings: { aspectRatio: { field: 'aspect_ratio' } },
    slots: { imageReferences: { field: 'image_urls', cardinality: 'many', source: 'url' } },
  },
  'nano-banana-2': NANO_BANANA_ADAPTER_CONFIG,
  'nano-banana-pro': NANO_BANANA_ADAPTER_CONFIG,
  'qwen3': QWEN_IMAGE_ADAPTER_CONFIG,
  'qwen3-pro': QWEN_IMAGE_ADAPTER_CONFIG,
  'flux-2-pro': {
    settings: {
      aspectRatio: { field: 'aspect_ratio' },
      resolution: { field: 'resolution' },
    },
    constants: { nsfw_checker: true },
    slots: { imageReferences: { field: 'input_urls', cardinality: 'many', source: 'url' } },
    variantSelector: { type: 'slot-presence', slot: 'imageReferences', present: 'reference', absent: 'text' },
  },
  'gpt-image-2': GPT_IMAGE_ADAPTER_CONFIG,
  'gpt-image-2.5-flare': GPT_IMAGE_ADAPTER_CONFIG,
  'gpt-image-2.5-sunburst': GPT_IMAGE_ADAPTER_CONFIG,
  // Seedream 5 Flash takes its resolution as `size`, with Pro and Lite's values, and has no
  // quality ternary, so unlike them it fits the bindings (docs/model-api-references/seedream-5-flash.md).
  'seedream-5-flash': {
    settings: {
      aspectRatio: { field: 'aspect_ratio' },
      resolution: { field: 'size' },
      outputFormat: { field: 'output_format', transform: 'jpg-to-jpeg' },
    },
    constants: { nsfw_checker: true },
    slots: { imageReferences: { field: 'image_urls', cardinality: 'many', source: 'url' } },
    variantSelector: { type: 'slot-presence', slot: 'imageReferences', present: 'reference', absent: 'text' },
  },
  // Qwen Image 2.1 names the ratio `aspect_ratio` where Qwen 3 says `image_size`, and calls
  // Kie's prompt rewrite `enhance_prompt` (docs/model-api-references/qwen-image-2-1.md).
  'qwen-image-2.1': {
    settings: {
      aspectRatio: { field: 'aspect_ratio' },
      resolution: { field: 'resolution' },
      outputFormat: { field: 'output_format', transform: 'jpg-to-jpeg' },
    },
    constants: { enhance_prompt: true, nsfw_checker: true },
    slots: { imageReferences: { field: 'image_urls', cardinality: 'many', source: 'url' } },
    variantSelector: { type: 'slot-presence', slot: 'imageReferences', present: 'reference', absent: 'text' },
  },
  // docs/model-api-references/nano-banana-2-1.md: Nano Banana 2's body under its own id.
  'nano-banana-2.1': NANO_BANANA_ADAPTER_CONFIG,
  // docs/model-api-references/flux-3-klein.md: `output_format` defaults to png, so jpeg is
  // sent to match the jpg the app records; `enhance_prompt` is Kie's default, sent so the
  // request says what runs; `nsfw_checker` as FLUX.2 Pro's. One picture a run (`num_images`
  // left at its default of 1, the priced figure).
  'flux-3-klein': {
    settings: {
      aspectRatio: { field: 'aspect_ratio' },
      resolution: { field: 'resolution' },
    },
    constants: { output_format: 'jpeg', enhance_prompt: true, nsfw_checker: true },
    slots: { imageReferences: { field: 'image_urls', cardinality: 'many', source: 'url' } },
    variantSelector: { type: 'slot-presence', slot: 'imageReferences', present: 'reference', absent: 'text' },
  },
  // docs/model-api-references/seedream-5-5.md: Seedream 5 Flash's body under the 5.5 ids.
  // `background` is not sent, so Kie applies its `auto`.
  'seedream-5.5': {
    settings: {
      aspectRatio: { field: 'aspect_ratio' },
      resolution: { field: 'size' },
      outputFormat: { field: 'output_format', transform: 'jpg-to-jpeg' },
    },
    constants: { nsfw_checker: true },
    slots: { imageReferences: { field: 'image_urls', cardinality: 'many', source: 'url' } },
    variantSelector: { type: 'slot-presence', slot: 'imageReferences', present: 'reference', absent: 'text' },
  },
  // docs/model-api-references/gpt-image-2-6.md: the Economy endpoints render 1K only and take no
  // `resolution` field, and their schema refuses any field it does not name, so GPT Image 2's
  // shared config (which sends `resolution`) does not fit.
  'gpt-image-2.6': {
    settings: { aspectRatio: { field: 'aspect_ratio' } },
    slots: { imageReferences: { field: 'input_urls', cardinality: 'many', source: 'url' } },
    variantSelector: { type: 'slot-presence', slot: 'imageReferences', present: 'reference', absent: 'text' },
  },
  // docs/model-api-references/minimax-h3-image.md: `output_format` defaults to png, so the
  // app's jpg goes as jpeg; `expand_prompt` is Kie's recommended default, sent so the request
  // says what runs. `seed`, `width` and `height` are not sent.
  'minimax-h3-image': {
    settings: {
      aspectRatio: { field: 'aspect_ratio' },
      resolution: { field: 'resolution' },
      outputFormat: { field: 'output_format', transform: 'jpg-to-jpeg' },
    },
    constants: { expand_prompt: true },
    slots: { imageReferences: { field: 'image_urls', cardinality: 'many', source: 'url' } },
    variantSelector: { type: 'slot-presence', slot: 'imageReferences', present: 'reference', absent: 'text' },
  },
  // docs/model-api-references/nano-banana-3.md: Nano Banana 2.1's fields under its own id;
  // `background`, `video_url` and `mask_url` are not sent.
  'nano-banana-3': NANO_BANANA_ADAPTER_CONFIG,
  // docs/model-api-references/muse-image-2-0.md: `output_format` defaults to webp, so the app's jpg
  // goes as jpeg; the body refuses a field it does not name, so no `nsfw_checker` is sent. Its one
  // id takes text and pictures alike. The prompt arrives with each picture's @name as @ImageN.
  'muse-image-2.0': {
    settings: {
      aspectRatio: { field: 'aspect_ratio' },
      resolution: { field: 'resolution' },
      outputFormat: { field: 'output_format', transform: 'jpg-to-jpeg' },
    },
    slots: { imageReferences: { field: 'images', cardinality: 'many', source: 'url' } },
  },
};

const VIDEO_PROVIDER_MODELS: Record<VideoModelId, Record<string, string>> = {
  'kling-3.0-video': { default: 'kling-3.0/video' },
  'kling-3.0-turbo': {
    default: 'kling/v3-turbo-text-to-video',
    text: 'kling/v3-turbo-text-to-video',
    image: 'kling/v3-turbo-image-to-video',
  },
  'seedance-1.5-pro': { default: 'bytedance/seedance-1.5-pro' },
  'seedance-2': { default: 'bytedance/seedance-2' },
  'seedance-2-fast': { default: 'bytedance/seedance-2-fast' },
  'seedance-2-mini': { default: 'bytedance/seedance-2-mini' },
  'wan-2.7': {
    default: 'wan/2-7-text-to-video',
    text: 'wan/2-7-text-to-video',
    image: 'wan/2-7-image-to-video',
    reference: 'wan/2-7-r2v',
  },
  'happyhorse-1.1': {
    default: 'happyhorse-1-1/text-to-video',
    text: 'happyhorse-1-1/text-to-video',
    image: 'happyhorse-1-1/image-to-video',
    reference: 'happyhorse-1-1/reference-to-video',
  },
  'gemini-omni-video': { default: 'gemini-omni-video' },
  'hailuo-2.3': {
    default: 'hailuo/2-3-image-to-video-standard',
    standard: 'hailuo/2-3-image-to-video-standard',
    pro: 'hailuo/2-3-image-to-video-pro',
  },
  'veo-3.1': {
    default: 'veo3_lite',
    veo3_lite: 'veo3_lite',
  },
  'grok-imagine-video': {
    default: 'grok-imagine/text-to-video',
    text: 'grok-imagine/text-to-video',
    image: 'grok-imagine/image-to-video',
  },
  // `finish` renders a preview (Kie's draft, sent `draft: true` on the default) again at 1080p or
  // 4k from its task id (docs/model-api-references/seedance-2-5-draft-2026-12-16.md). Read
  // strictly: a map without it must not send a finish to the default id.
  'seedance-2-5': { default: 'bytedance/seedance-2-5', finish: 'bytedance/seedance-2-5-draft' },
  // One id each for text, frames and references (docs/model-api-references/seedance-2-6.md).
  'seedance-2-6': { default: 'bytedance/seedance-2-6' },
  'seedance-2-5-flash': { default: 'bytedance/seedance-2-5-flash' },
  // Kling markets 3.0 Omni as "Kling O3"; the provider ids keep the versioned vendor prefix.
  'kling-o3': {
    default: 'kling-3.0-omni/text-to-video',
    text: 'kling-3.0-omni/text-to-video',
    image: 'kling-3.0-omni/image-to-video',
    reference: 'kling-3.0-omni/reference-to-video',
  },
  'minimax-h3': {
    default: 'minimax-h3/text-to-video',
    text: 'minimax-h3/text-to-video',
    image: 'minimax-h3/image-to-video',
    reference: 'minimax-h3/reference-to-video',
  },
  // One id each for text, frames and references (docs/model-api-references/*, 2026-10-08).
  'gemini-omni-1.1-flash': { default: 'google/gemini-omni-flash-1-1' },
  'wan-3.0': { default: 'wan/3-0-video' },
  'wan-3.0-prime': { default: 'wan/3-0-video-prime' },
  'grok-imagine-video-1.5': {
    default: 'grok-imagine-video-1-5-preview',
    text: 'grok-imagine-video-1-5-preview',
    image: 'grok-imagine-video-1-5-preview',
  },
  'pixverse-v6': {
    default: 'pixverse-v6/text-to-video',
    text: 'pixverse-v6/text-to-video',
    image: 'pixverse-v6/image-to-video',
    transition: 'pixverse-v6/transition',
    reference: 'pixverse-v6/reference-to-video',
  },
  // docs/model-api-references/pixverse-v6-max.md (2026-11-05): text and a start frame only.
  'pixverse-v6-max': {
    default: 'pixverse-v6-max/text-to-video',
    text: 'pixverse-v6-max/text-to-video',
    image: 'pixverse-v6-max/image-to-video',
  },
  // docs/model-api-references/kling-4-0.md (2026-11-05): no text-to-video id; the reference
  // endpoint "behaves as plain text-to-video" with no materials, and the keyframe endpoint
  // takes the frame pair.
  'kling-4.0': {
    default: 'kling-4.0/reference-to-video',
    text: 'kling-4.0/reference-to-video',
    image: 'kling-4.0/keyframe-to-video',
    reference: 'kling-4.0/reference-to-video',
  },
  // docs/model-api-references/vidu-q4.md (2026-11-05): no text-only run.
  'vidu-q4': {
    default: 'vidu-q4/image-to-video',
    image: 'vidu-q4/image-to-video',
    reference: 'vidu-q4/reference-to-video',
  },
  // docs/model-api-references/kling-4-0-flash.md (2026-11-14): Kling 4.0's routing under the
  // Flash ids; the keyframe endpoint takes a first frame only.
  'kling-4.0-flash': {
    default: 'kling-4.0/flash-reference-to-video',
    text: 'kling-4.0/flash-reference-to-video',
    image: 'kling-4.0/flash-keyframe-to-video',
    reference: 'kling-4.0/flash-reference-to-video',
  },
  // docs/model-api-references/gemini-omni-1-2-flash.md (2026-11-14): one id for every shape.
  'gemini-omni-1.2-flash': { default: 'google/gemini-omni-flash-1-2' },
  // docs/model-api-references/happywan.md (2026-12-12): one id each for text, frames and
  // references, as Wan 3.0.
  'happywan': { default: 'happywan/video' },
  'happywan-prime': { default: 'happywan/video-prime' },
  // docs/model-api-references/ltx-2-5.md (2026-12-12): text, or a start frame on image-to-video.
  'ltx-2.5-fast': {
    default: 'ltx/2-5-fast-text-to-video',
    text: 'ltx/2-5-fast-text-to-video',
    image: 'ltx/2-5-fast-image-to-video',
  },
  'ltx-2.5-pro': {
    default: 'ltx/2-5-pro-text-to-video',
    text: 'ltx/2-5-pro-text-to-video',
    image: 'ltx/2-5-pro-image-to-video',
  },
  // docs/model-api-references/kling-4-5-preview.md (2026-12-16): text, a start frame (and
  // optionally an end frame) on image-to-video, or reference pictures (2026-12-26). `finish`
  // renders a preview again at 1080p from its task id, read strictly as Seedance 2.5's is.
  'kling-4.5-preview': {
    default: 'kling-4.5-preview/text-to-video',
    text: 'kling-4.5-preview/text-to-video',
    image: 'kling-4.5-preview/image-to-video',
    reference: 'kling-4.5-preview/reference-to-video',
    finish: 'kling-4.5-preview/draft-to-video',
  },
  // docs/model-api-references/pixverse-v7.md (2026-12-19): text, one start frame, or named
  // pictures, each on its own id; V7 has no transition endpoint.
  'pixverse-v7': {
    default: 'pixverse-v7/text-to-video',
    text: 'pixverse-v7/text-to-video',
    image: 'pixverse-v7/image-to-video',
    reference: 'pixverse-v7/reference-to-video',
  },
  // docs/model-api-references/muse-video-2-0.md (2026-12-19): one id for text and pictures.
  'muse-video-2.0': { default: 'muse/video-2-0' },
  // One id for text, frames and references (docs/model-api-references/seedance-2-6-flash.md).
  'seedance-2-6-flash': { default: 'bytedance/seedance-2-6-flash' },
  // docs/model-api-references/magi-2.md (2026-12-24): text, a start frame (and optionally an end
  // frame), or reference pictures, clips and tracks, each on its own id.
  'magi-2': {
    default: 'magi-2/text-to-video',
    text: 'magi-2/text-to-video',
    image: 'magi-2/image-to-video',
    reference: 'magi-2/reference-to-video',
  },
};

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function selector(
  source: PricingSelector['source'],
  key: string,
  options: Pick<PricingSelector, 'defaultValue' | 'presence'> = {},
): PricingSelector {
  return { source, key, ...options };
}

function lookup(
  dimensions: PricingSelector[],
  table: unknown,
  fallbackCredits?: number,
): PricingExpression {
  return {
    strategy: 'lookup',
    config: {
      dimensions,
      table: cloneJson(table),
      ...(fallbackCredits === undefined ? {} : { fallbackCredits }),
    },
  };
}

function perSecond(rate: PricingExpression | number, durationSettingKey = 'duration'): PricingExpression {
  return {
    strategy: 'per-second',
    config: {
      durationSettingKey,
      rate,
      rounding: 'ceil',
    },
  };
}

function conditional(
  branches: Array<{ conditions: CatalogCondition[]; pricing: PricingExpression }>,
  fallback: PricingExpression,
): PricingExpression {
  return {
    strategy: 'conditional',
    config: { branches, fallback },
  };
}

function countTable(max: number, valueForCount: (count: number) => number): Record<string, number> {
  return Object.fromEntries(
    Array.from({ length: max + 1 }, (_, count) => [String(count), valueForCount(count)]),
  );
}

function imagePricingExpression(model: (typeof IMAGE_MODELS)[ImageModelId]): PricingExpression {
  if ('qualityPricing' in model && model.id === 'grok-imagine-image') {
    return conditional(
      [{
        conditions: [{
          source: 'inputCount',
          key: 'images',
          operator: 'greaterThan',
          value: 0,
        }],
        pricing: { strategy: 'flat', config: { credits: model.qualityPricing.imageToImage } },
      }],
      lookup(
        [selector('setting', 'qualityMode', { defaultValue: 'standard' })],
        {
          standard: model.qualityPricing.standard,
          quality: model.qualityPricing.quality,
        },
      ),
    );
  }
  if ('qualityPricing' in model && (model.id === 'ideogram-v3' || model.id === 'ideogram-character')) {
    return lookup(
      [selector('setting', 'qualityMode', { defaultValue: 'turbo' })],
      model.qualityPricing,
    );
  }
  if ('additionalReferenceCredit' in model) {
    // Seedream bundles the first reference into the base price; Qwen bills every one.
    const freeReferences = 'referenceCreditIncludesFirst' in model && model.referenceCreditIncludesFirst ? 0 : 1;
    const byResolutionAndCount = Object.fromEntries(
      Object.entries(model.pricing).map(([resolution, credits]) => [
        resolution,
        countTable(model.maxImages, (count) => (
          Math.ceil(Number(credits) + Math.max(0, count - freeReferences) * model.additionalReferenceCredit)
        )),
      ]),
    );
    return lookup(
      [
        selector('setting', 'resolution', { defaultValue: model.resolutions[0] }),
        selector('inputCount', 'images', { defaultValue: 0 }),
      ],
      byResolutionAndCount,
    );
  }
  return lookup(
    [selector('setting', 'resolution', { defaultValue: model.resolutions[0] })],
    model.pricing,
  );
}

function seedanceReferencePricing(
  model: (typeof VIDEO_MODELS)[
    | 'seedance-2' | 'seedance-2-fast' | 'seedance-2-mini' | 'seedance-2-5' | 'seedance-2-6' | 'seedance-2-5-flash'
    | 'seedance-2-6-flash'
  ],
): PricingExpression {
  return {
    strategy: 'reference-adjustment',
    config: {
      unit: 'second',
      settingKey: 'resolution',
      durationSettingKey: 'duration',
      referenceDurationSlots: ['videoReferences'],
      rounding: 'ceil',
      rates: {
        noReference: Object.fromEntries(
          Object.entries(model.pricing).map(([resolution, rates]) => [resolution, rates.noVideo]),
        ),
        withReference: Object.fromEntries(
          Object.entries(model.pricing).map(([resolution, rates]) => [resolution, rates.withVideo]),
        ),
      },
    },
  };
}

/**
 * Kie bills minimax-h3 as "Unit Price × (Generated Video Duration + Input Video
 * Duration)" at one rate per resolution, so both reference-adjustment tables carry the
 * same figures. Release `minimax-reference-duration-20260904` moved production to this
 * shape by hand while the code build stayed per-second on output alone; a release emitted
 * from that code would have put production back on the under-billing path. A manifest
 * test now pins the September release to this expression.
 */
function inputSecondsPricing(
  model: (typeof VIDEO_MODELS)['minimax-h3' | 'wan-3.0' | 'wan-3.0-prime' | 'happywan'],
): PricingExpression {
  return {
    strategy: 'reference-adjustment',
    config: {
      unit: 'second',
      settingKey: 'resolution',
      durationSettingKey: 'duration',
      referenceDurationSlots: ['videoReferences'],
      rounding: 'ceil',
      rates: {
        noReference: cloneJson(model.pricing),
        withReference: cloneJson(model.pricing),
      },
    },
  };
}

function videoPricingExpression(model: (typeof VIDEO_MODELS)[VideoModelId]): PricingExpression {
  switch (model.id) {
    case 'kling-3.0-video':
      return perSecond(lookup(
        [
          selector('setting', 'mode', { defaultValue: 'std' }),
          selector('setting', 'sound', { defaultValue: false }),
        ],
        {
          std: { false: model.pricing.std.noSound, true: model.pricing.std.withSound },
          pro: { false: model.pricing.pro.noSound, true: model.pricing.pro.withSound },
          '4K': { false: model.pricing['4K'].noSound, true: model.pricing['4K'].withSound },
        },
      ));
    case 'seedance-1.5-pro':
      return lookup(
        [
          selector('setting', 'resolution', { defaultValue: '480p' }),
          selector('setting', 'sound', { defaultValue: false }),
          selector('setting', 'duration', { defaultValue: 4 }),
        ],
        Object.fromEntries(Object.entries(model.pricing).map(([resolution, prices]) => [
          resolution,
          {
            false: prices.noSound,
            true: prices.withSound,
          },
        ])),
      );
    case 'seedance-2':
    case 'seedance-2-fast':
    case 'seedance-2-mini':
    case 'seedance-2-5':
    // Kie bills 2.6 and 2.5 Flash as 2.5: with a clip, the lower rate × (clip seconds + output
    // seconds); without, the higher rate × output seconds (seedance-2-6.md). Flash is sent no
    // clip yet, so only its no-clip rate is reached. 2.6 Flash takes clips and bills them the same
    // way (seedance-2-6-flash.md).
    case 'seedance-2-6':
    case 'seedance-2-5-flash':
    case 'seedance-2-6-flash':
      return seedanceReferencePricing(model);
    case 'kling-o3':
      return perSecond(lookup(
        [
          selector('setting', 'resolution', { defaultValue: '720p' }),
          selector('setting', 'sound', { defaultValue: false }),
        ],
        Object.fromEntries(Object.entries(model.pricing).map(([resolution, rates]) => [
          resolution,
          { false: rates.noSound, true: rates.withSound },
        ])),
      ));
    case 'minimax-h3':
      return inputSecondsPricing(model);
    // wan/3-0-video: "Billed seconds = output duration + total duration of reference
    // videos", one rate per resolution, so both tables carry the same figures.
    case 'wan-3.0':
    case 'wan-3.0-prime':
    // happywan/video: "input video seconds are billed at the same rate as output seconds"
    // (docs/model-api-references/happywan.md).
    case 'happywan':
      return inputSecondsPricing(model);
    case 'kling-3.0-turbo':
    case 'wan-2.7':
    case 'happyhorse-1.1':
    case 'grok-imagine-video':
    case 'grok-imagine-video-1.5':
    // kling-4.0 sends no clip, so its no-video rate bills the output seconds on both endpoints
    // (docs/model-api-references/kling-4-0.md); vidu-q4 bills one rate per resolution, audio or not.
    case 'kling-4.0':
    case 'vidu-q4':
    // kling-4.0-flash bills its no-video rate the same way (720p only), and gemini-omni-1.2-flash
    // one rate per second of output by resolution; neither is sent a clip.
    case 'kling-4.0-flash':
    case 'gemini-omni-1.2-flash':
    // happywan-prime is sent no clip, so it bills its output seconds; ltx-2.5-fast and
    // ltx-2.5-pro one rate per second of output by resolution, text and start frame alike.
    case 'happywan-prime':
    case 'ltx-2.5-fast':
    case 'ltx-2.5-pro':
    // kling-4.5-preview: one rate per second of output by resolution, text, frames and reference
    // pictures alike.
    case 'kling-4.5-preview':
    // pixverse-v7: one rate per second of output by resolution, every shape, generated audio
    // included; no clip is sent, so no reference seconds are billed (pixverse-v7.md).
    case 'pixverse-v7':
    // muse-video-2.0: one rate per second of output at 720p (muse-video-2-0.md).
    case 'muse-video-2.0':
    // magi-2: one rate per second of output at 1080p, sound or not; "reference images, videos and
    // audio do not add to the price", so its clips' seconds are not billed (magi-2.md).
    case 'magi-2':
      return perSecond(lookup(
        [selector('setting', 'resolution', { defaultValue: model.resolutions[0] })],
        model.pricing,
      ));
    case 'pixverse-v6':
    // One table for every shape: Kie dropped the 12.5 % reference-to-video surcharge
    // (re-read 2026-10-20), so a references run no longer has a branch of its own. V6 Max
    // prices its text and start-frame runs alike (docs/model-api-references/pixverse-v6-max.md).
    case 'pixverse-v6-max':
      return perSecond(lookup(
        [
          selector('setting', 'resolution', { defaultValue: model.resolutions[0] }),
          selector('setting', 'sound', { defaultValue: false }),
        ],
        Object.fromEntries(Object.entries(model.pricing).map(([resolution, rates]) => [
          resolution,
          { false: rates.noSound, true: rates.withSound },
        ])),
      ));
    case 'gemini-omni-1.1-flash':
      return conditional(
        [{
          conditions: [{
            source: 'inputCount',
            key: 'videos',
            operator: 'greaterThan',
            value: 0,
          }],
          pricing: lookup(
            [selector('setting', 'resolution', { defaultValue: '360p' })],
            {
              '360p': model.pricing.withVideo.standard,
              '720p': model.pricing.withVideo.standard,
              '1080p': model.pricing.withVideo.standard,
              '4k': model.pricing.withVideo['4k'],
            },
          ),
        }],
        lookup(
          [
            selector('setting', 'resolution', { defaultValue: '360p' }),
            selector('setting', 'duration', { defaultValue: 4 }),
          ],
          {
            '360p': model.pricing['360p'],
            '720p': model.pricing['720p'],
            '1080p': model.pricing['1080p'],
            '4k': model.pricing['4k'],
          },
        ),
      );
    case 'gemini-omni-video':
      return conditional(
        [{
          conditions: [{
            source: 'inputCount',
            key: 'videos',
            operator: 'greaterThan',
            value: 0,
          }],
          pricing: lookup(
            [selector('setting', 'resolution', { defaultValue: '720p' })],
            {
              '720p': model.pricing.withVideo.standard,
              '1080p': model.pricing.withVideo.standard,
              '4k': model.pricing.withVideo['4k'],
            },
          ),
        }],
        lookup(
          [
            selector('setting', 'resolution', { defaultValue: '720p' }),
            selector('setting', 'duration', { defaultValue: 4 }),
          ],
          {
            '720p': model.pricing['720p'],
            '1080p': model.pricing['1080p'],
            '4k': model.pricing['4k'],
          },
        ),
      );
    case 'hailuo-2.3':
      return lookup(
        [
          selector('setting', 'mode', { defaultValue: 'standard' }),
          selector('setting', 'resolution', { defaultValue: '768P' }),
          selector('setting', 'duration', { defaultValue: 6 }),
        ],
        model.pricing,
      );
    case 'veo-3.1':
      // Keyed on the mode although Lite is the one tier left, so a retired tier a saved
      // draft still names has no price here and the quote refuses it.
      return lookup(
        [
          selector('setting', 'mode', { defaultValue: 'veo3_lite' }),
          selector('setting', 'resolution', { defaultValue: '720p' }),
        ],
        {
          veo3_lite: model.pricing.veo3_lite,
        },
      );
  }
}

function formatList(items: readonly string[]): string {
  return items.length <= 1
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * Quote rules for an image model whose renderable resolutions depend on the aspect ratio,
 * derived from getImageResolutionOptions so the quote refuses exactly what the create pages
 * and the start-path check refuse. Aspect ratios that share a cap collapse into one rule.
 */
function aspectRatioResolutionRules(modelId: ImageModelId): Array<Record<string, unknown>> {
  const model = IMAGE_MODELS[modelId];
  const groups = new Map<string, { options: readonly string[]; aspectRatios: string[] }>();
  for (const aspectRatio of model.aspectRatios) {
    const options = getImageResolutionOptions(modelId, aspectRatio);
    if (options.length === 0) {
      throw new Error(`${modelId} offers aspect ratio ${aspectRatio} but no resolution renders it.`);
    }
    if (options.length === model.resolutions.length) continue;
    const key = options.join('|');
    const group = groups.get(key) ?? { options, aspectRatios: [] };
    group.aspectRatios.push(aspectRatio);
    groups.set(key, group);
  }
  return [...groups.values()].map(({ options, aspectRatios }) => ({
    type: 'control-options',
    key: 'resolution',
    options: [...options],
    conditions: [aspectRatios.length === 1
      ? { source: 'setting', key: 'aspectRatio', operator: 'equals', value: aspectRatios[0] }
      : { source: 'setting', key: 'aspectRatio', operator: 'in', value: aspectRatios }],
    message: `${model.displayName} renders ${formatList(aspectRatios.map((ratio) => (
      ratio === 'auto' ? 'the automatic aspect ratio' : ratio
    )))} at ${options.join(' or ')} only.`,
  }));
}

function validationConfigForModel(
  kind: GenerationModelKind,
  modelId: string,
): Record<string, unknown> {
  const rules: Array<Record<string, unknown>> = [];
  // GPT Image 2 and 2.5 render some sizes at some shapes only, and Muse Image 2.0 takes its size
  // from a named shape only (getImageResolutionOptions).
  if (kind === 'image' && (modelId === 'gpt-image-2' || modelId === 'muse-image-2.0' || isGptImage25ModelId(modelId))) {
    rules.push(...aspectRatioResolutionRules(modelId));
  }
  if (kind === 'image' && modelId === 'ideogram-character') {
    // `reference_image_urls` is required by the provider — there is no text-only
    // mode — so catch the empty case here rather than as a 422 from Kie.
    rules.push({
      type: 'min-slot-count',
      slotKey: 'imageReferences',
      min: 1,
      message: 'Add at least one character reference image.',
    });
  }
  const imageOrientationMax = kind === 'motion' ? MOTION_IMAGE_ORIENTATION_MAX_DURATION_SECONDS[modelId] : undefined;
  if (imageOrientationMax !== undefined) {
    rules.push({
      type: 'forbidden-combination',
      conditions: [
        { source: 'setting', key: 'characterOrientation', operator: 'equals', value: 'image' },
        { source: 'setting', key: 'duration', operator: 'greaterThan', value: imageOrientationMax },
      ],
      field: 'duration',
      message: motionImageOrientationRefusal(modelId as MotionModelId),
    });
  }
  if (kind === 'image' && modelId === 'wan-2.7-image-pro') {
    rules.push({
      type: 'forbidden-combination',
      conditions: [
        { source: 'setting', key: 'resolution', operator: 'equals', value: '4K' },
        { source: 'inputCount', key: 'images', operator: 'greaterThan', value: 0 },
      ],
      field: 'resolution',
      message: 'Wan 2.7 Image Pro supports 4K for text-to-image only.',
    });
  }
  if (kind === 'video') {
    rules.push(
      {
        type: 'max-slot-count',
        slotKey: 'images',
        max: 2,
        conditions: [{ source: 'setting', key: 'referenceMode', operator: 'equals', value: 'frames' }],
      },
    );
    // Every model that publishes reference-image capacity must appear here, or its
    // reference mode is capped at 0 by the else branch below and the quote rejects any
    // run that attaches one — which is exactly how seedance-2-5, kling-o3, and
    // minimax-h3 shipped with their reference support unreachable.
    const max = VIDEO_REFERENCE_IMAGE_CAPS[modelId];
    if (max !== undefined && START_FRAME_WITH_REFERENCES.includes(modelId)) {
      // wan/2-7-r2v takes a `first_frame` and grok-imagine-video-1-5-preview a
      // `first_frame_url` beside their reference pictures, so the cap counts the reference
      // slot rather than every picture the run sends. No other model's reference mode
      // carries a frame, so for them the two counts are the same.
      rules.push({
        type: 'max-slot-count',
        slotKey: 'imageReferences',
        max,
        conditions: [{ source: 'setting', key: 'referenceMode', operator: 'equals', value: 'elements' }],
        field: 'images',
        message: `${VIDEO_MODELS[modelId as VideoModelId].displayName} supports up to ${max} reference images.`,
      });
    } else if (max !== undefined) {
      rules.push({
        type: 'max-slot-count',
        slotKey: 'images',
        max,
        conditions: [{ source: 'setting', key: 'referenceMode', operator: 'equals', value: 'elements' }],
      });
    } else {
      rules.push({
        type: 'max-slot-count',
        slotKey: 'images',
        max: 0,
        conditions: [{ source: 'setting', key: 'referenceMode', operator: 'equals', value: 'elements' }],
        message: modelId === 'kling-3.0-video'
          ? 'Reusable image references are not available for Kling yet.'
          : 'Reusable references are not available for this model yet.',
      });
    }
    if (modelId === 'kling-o3') {
      // Named multi-image subjects: 3 subjects × 4 images. Per-subject grouping
      // (2–4 images each) is enforced in generation-services.
      rules.push({
        type: 'max-slot-count',
        slotKey: 'images',
        max: 12,
        conditions: [{ source: 'setting', key: 'referenceMode', operator: 'equals', value: 'subjects' }],
      });
    }
    if (modelId === 'veo-3.1') {
      rules.push(
        {
          type: 'max-slot-count',
          slotKey: 'images',
          max: 0,
          conditions: [
            { source: 'setting', key: 'referenceMode', operator: 'equals', value: 'elements' },
            { source: 'setting', key: 'mode', operator: 'notIn', value: [...VEO_REFERENCE_MODES] },
          ],
          message: 'Reusable references require Veo Lite.',
        },
        {
          // REFERENCE_2_VIDEO "supports 16:9 & 9:16" (veo3 spec, re-read 2026-10-20), and the
          // start sends that generation type whenever a reference picture is attached. Auto
          // stays for text and frame runs and is refused on a run with references.
          type: 'control-options',
          key: 'aspectRatio',
          options: ['16:9', '9:16'],
          conditions: [
            { source: 'setting', key: 'referenceMode', operator: 'equals', value: 'elements' },
            { source: 'inputCount', key: 'imageReferences', operator: 'greaterThan', value: 0 },
          ],
          field: 'aspectRatio',
          message: 'Veo 3.1 renders reference runs at 16:9 or 9:16 only.',
        },
      );
    }
    if (modelId === 'wan-2.7') {
      rules.push(
        {
          // The reference slots, as the descriptor's total-count constraint reads them: the
          // start frame travels apart as `first_frame`.
          type: 'weighted-slot-count',
          weights: { imageReferences: 1, videoReferences: 1, audioReferences: 1 },
          max: 5,
          conditions: [{ source: 'setting', key: 'referenceMode', operator: 'equals', value: 'elements' }],
          field: 'references',
          message: 'Wan 2.7 supports up to 5 reusable references in total.',
        },
        {
          // The r2v endpoint stops at 10 s where text and image-to-video reach 15; the
          // shared duration control spans 15, so the ceiling lives here per mode.
          type: 'control-range',
          key: 'duration',
          min: 2,
          max: WAN_REFERENCE_MAX_DURATION_SECONDS,
          conditions: [{ source: 'setting', key: 'referenceMode', operator: 'equals', value: 'elements' }],
          field: 'duration',
          message: `Wan 2.7 reference-to-video runs may be at most ${WAN_REFERENCE_MAX_DURATION_SECONDS} seconds.`,
        },
      );
    }
    if (modelId === 'wan-3.0' || modelId === 'wan-3.0-prime') {
      rules.push({
        // Reference clips may total 15 s and "input video duration + output duration" may
        // not pass 30, so a reference run keeps its output to 15 s; text and frame runs
        // reach 30. The start path applies the same ceiling from the resolved URLs.
        type: 'control-range',
        key: 'duration',
        min: 2,
        max: WAN_3_REFERENCE_MAX_DURATION_SECONDS,
        conditions: [{ source: 'setting', key: 'referenceMode', operator: 'equals', value: 'elements' }],
        field: 'duration',
        message: `${VIDEO_MODELS[modelId].displayName} reference runs may be at most ${WAN_3_REFERENCE_MAX_DURATION_SECONDS} seconds, so the clip and its references fit in 30.`,
      });
    }
    if (END_FRAME_NEEDS_START_FRAME.includes(modelId)) {
      // Only clients that report per-slot counts can trip this (the legacy count-only
      // quote cannot tell an end frame from a start frame); the start service applies
      // the same rule from the resolved URLs for everything else.
      rules.push({
        type: 'min-slot-count',
        slotKey: 'startFrame',
        min: 1,
        conditions: [{ source: 'inputCount', key: 'endFrame', operator: 'greaterThan', value: 0 }],
        field: 'startFrame',
        message: 'Add a start frame to use an end frame with this model.',
      });
    }
    if (modelId === 'gemini-omni-1.1-flash') {
      // google/gemini-omni-flash-1-1: image_urls "Maximum of 7 images", video_list
      // "Maximum of 1 item, occupying two image slots"; no audio or character ids.
      rules.push({
        type: 'weighted-slot-count',
        weights: { images: 1, videos: 2 },
        max: 7,
        field: 'references',
        message: 'Gemini Omni 1.1 Flash supports seven reference slots; a video uses two.',
      });
    }
    if (modelId === 'gemini-omni-1.2-flash') {
      // google/gemini-omni-flash-1-2: "First and last frame: required, 3–10", where a first
      // frame alone or text reaches 15. Only a client that reports per-slot counts can trip
      // this; the start applies the same ceiling from the resolved frames.
      rules.push({
        type: 'forbidden-combination',
        conditions: [
          { source: 'inputCount', key: 'endFrame', operator: 'greaterThan', value: 0 },
          { source: 'setting', key: 'duration', operator: 'greaterThan', value: GEMINI_OMNI_1_2_FRAME_PAIR_MAX_DURATION_SECONDS },
        ],
        field: 'duration',
        message: geminiOmni12FramePairRefusal(),
      });
    }
    if (modelId === 'gemini-omni-video') {
      rules.push(
        {
          type: 'max-slot-count',
          slotKey: 'characters',
          max: 3,
          message: 'Gemini Omni supports up to 3 prepared character references.',
        },
        {
          type: 'max-slot-count',
          slotKey: 'preparedAudios',
          max: 3,
          message: 'Gemini Omni supports up to 3 prepared voice references.',
        },
        {
          type: 'weighted-slot-count',
          weights: { images: 1, videos: 2, characters: 1 },
          max: 7,
          field: 'references',
          message: 'Gemini Omni supports seven reference slots; videos use two and characters use one.',
        },
      );
    }
    if (modelId === 'hailuo-2.3') {
      rules.push(
        {
          type: 'min-slot-count',
          slotKey: 'images',
          min: 1,
          conditions: [{ source: 'setting', key: 'referenceMode', operator: 'equals', value: 'frames' }],
          message: 'Hailuo 2.3 requires a start image.',
        },
        {
          type: 'forbidden-combination',
          conditions: [
            { source: 'setting', key: 'resolution', operator: 'equals', value: '1080P' },
            { source: 'setting', key: 'duration', operator: 'equals', value: 10 },
          ],
          field: 'duration',
          message: 'Hailuo 2.3 supports 1080P output at 6 seconds only.',
        },
      );
    }
    if (modelId === 'vidu-q4') {
      // vidu-q4 has no text-only endpoint: image-to-video requires `image_url` and
      // reference-to-video `reference_image_urls` (minItems 1). The descriptor's slots say so
      // for a client that reports them; this holds a count-only quote to the same.
      rules.push({
        type: 'min-slot-count',
        slotKey: 'images',
        min: 1,
        message: 'Vidu Q4 needs a start frame or at least one reference picture.',
      });
    }
    // Kie caps the combined duration of reference videos separately from the file
    // count, so the extra slots seedance-2-5 and minimax-h3 accept buy more clips, not
    // more footage. 2.5 reaches 30s; the rest of the Seedance 2 family and minimax-h3
    // stop at 15.
    const referenceSeconds = REFERENCE_VIDEO_SECONDS_CAPS[modelId];
    if (referenceSeconds !== undefined) {
      rules.push({
        type: 'combined-duration',
        slotKeys: ['videoReferences'],
        max: referenceSeconds,
        field: 'videos',
        message: `Reference videos may be at most ${referenceSeconds} seconds in total.`,
      });
    }
    const referenceAudioSeconds = REFERENCE_AUDIO_SECONDS_CAPS[modelId];
    if (referenceAudioSeconds !== undefined) {
      rules.push({
        type: 'combined-duration',
        slotKeys: ['audioReferences'],
        max: referenceAudioSeconds,
        field: 'audios',
        message: `Reference audio may be at most ${referenceAudioSeconds} seconds in total.`,
      });
    }
    if (modelId === 'minimax-h3') {
      // minimax-h3/reference-to-video declares `anyOf: [reference_image_urls,
      // reference_video_urls]` and spells it out in prose: "reference_audio cannot be
      // used alone, it must be accompanied by reference_image or reference_video".
      // Audio alone still routes to the reference endpoint (see the minimax branch in
      // generation-services), so without this the provider 422s after we have already
      // quoted the run. Deliberately unconditional on referenceMode: the routing keys
      // off attached audio, not the mode.
      rules.push({
        type: 'forbidden-combination',
        conditions: [
          { source: 'inputCount', key: 'audioReferences', operator: 'greaterThan', value: 0 },
          { source: 'inputCount', key: 'imageReferences', operator: 'equals', value: 0 },
          { source: 'inputCount', key: 'videoReferences', operator: 'equals', value: 0 },
        ],
        field: 'audios',
        message: 'MiniMax H3 needs a reference image or video alongside reference audio.',
      });
    }
    if (modelId === 'wan-2.7') {
      // wan/2-7-r2v: "At least one of `reference_image` or `reference_video` must be
      // provided". Attached audio routes a run to r2v as `reference_voice` (see the wan
      // branch in generation-services), with a start frame or without one, so a voice
      // with no picture or clip beside it is the same refused shape as MiniMax's above.
      rules.push({
        type: 'forbidden-combination',
        conditions: [
          { source: 'inputCount', key: 'audioReferences', operator: 'greaterThan', value: 0 },
          { source: 'inputCount', key: 'imageReferences', operator: 'equals', value: 0 },
          { source: 'inputCount', key: 'videoReferences', operator: 'equals', value: 0 },
        ],
        field: 'audios',
        message: 'Wan 2.7 needs a reference image or video alongside a reference voice.',
      });
    }
  }
  // `googleSearch: false` binds to nothing since the Nano Banana adapters stopped sending
  // `google_search` (2026-10-20). It stays so every image entry, and every run an older
  // app or a saved draft sends with the key, normalizes as it did; dropping it would
  // rewrite every image model's published entry for no change in behaviour.
  const normalizedDefaults = kind === 'image'
    ? { outputFormat: 'jpg', googleSearch: false }
    : kind === 'video'
      ? {
          mode: '',
          resolution: '',
          sound: false,
          fixedLens: false,
          referenceMode: 'frames',
        }
      : {};
  return {
    passthroughSettingKeys: kind === 'video' ? ['referenceMode'] : [],
    normalizedDefaults,
    rules,
  };
}

export function buildCodeGenerationModelOperations(): GenerationModelOperationalConfig[] {
  const imageEntries = Object.values(IMAGE_MODELS).map((model) => {
    const pricing = imagePricingExpression(model);
    const kieTaskAdapterConfig = KIE_TASK_IMAGE_ADAPTER_CONFIGS[model.id];
    return {
      modelId: model.id,
      kind: 'image' as const,
      adapterKey: kieTaskAdapterConfig ? ('kie-task-v1' as const) : ('image-v1' as const),
      adapterConfig: kieTaskAdapterConfig ?? {},
      providerModelMap: IMAGE_PROVIDER_MODELS[model.id],
      pricingStrategy: pricing.strategy,
      pricingConfig: pricing.config,
      validationStrategy: 'descriptor-rules-v1' as const,
      validationConfig: validationConfigForModel('image', model.id),
      verificationConfig: { mode: 'manual', provider: 'kie' },
    };
  });
  const videoEntries = Object.values(VIDEO_MODELS).map((model) => {
    const pricing = videoPricingExpression(model);
    return {
      modelId: model.id,
      kind: 'video' as const,
      adapterKey: 'video-v1' as const,
      adapterConfig: {},
      providerModelMap: VIDEO_PROVIDER_MODELS[model.id],
      pricingStrategy: pricing.strategy,
      pricingConfig: pricing.config,
      validationStrategy: 'descriptor-rules-v1' as const,
      validationConfig: validationConfigForModel('video', model.id),
      verificationConfig: { mode: 'manual', provider: 'kie' },
    };
  });
  const motionEntries = Object.values(MOTION_MODELS).map((model) => ({
    modelId: model.id,
    kind: 'motion' as const,
    adapterKey: 'motion-v1' as const,
    adapterConfig: {},
    providerModelMap: { default: model.apiModelId },
    pricingStrategy: 'per-second' as const,
    pricingConfig: perSecond(
      lookup(
        [selector('setting', 'resolution', { defaultValue: model.resolutions[0] })],
        model.pricing,
      ),
    ).config,
    validationStrategy: 'descriptor-rules-v1' as const,
    validationConfig: validationConfigForModel('motion', model.id),
    verificationConfig: { mode: 'manual', provider: 'kie' },
  }));

  return [...imageEntries, ...videoEntries, ...motionEntries];
}

export function resolveProviderModelId(
  config: GenerationModelOperationalConfig | null | undefined,
  variant: string,
  fallback: string,
): string {
  if (!config) return fallback;
  const configured = config?.providerModelMap[variant] ?? config?.providerModelMap.default;
  if (typeof configured === 'string' && configured.trim()) return configured;
  throw new Error(
    `The published provider model mapping for ${config.modelId} variant ${variant} is unavailable.`,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function normalizedRuntimeInputs(
  value: GenerationModelRuntimeInputs | GenerationModelRuntimeInputs['counts'],
): GenerationModelRuntimeInputs {
  if ('counts' in value) return value;
  return {
    counts: value,
    slotCounts: {},
    slotDurationsSeconds: {},
    referenceVideoDurationsSeconds: [],
  };
}

function inputCount(inputs: GenerationModelRuntimeInputs, key: string): number {
  if (key in inputs.slotCounts) return inputs.slotCounts[key] ?? 0;
  return inputs.counts[key as keyof GenerationModelRuntimeInputs['counts']] ?? 0;
}

function conditionActualValue(
  condition: CatalogCondition,
  settings: Record<string, CatalogPrimitive>,
  inputs: GenerationModelRuntimeInputs,
): CatalogPrimitive {
  return condition.source === 'setting'
    ? settings[condition.key] ?? ''
    : inputCount(inputs, condition.key);
}

export function generationModelConditionMatches(
  condition: CatalogCondition,
  settings: Record<string, CatalogPrimitive>,
  inputValue: GenerationModelRuntimeInputs | GenerationModelRuntimeInputs['counts'],
): boolean {
  const inputs = normalizedRuntimeInputs(inputValue);
  // The operator table is shared with both clients so the control the server
  // applies is the control the pickers show.
  return catalogConditionMatches(
    condition.operator,
    conditionActualValue(condition, settings, inputs),
    condition.value,
  );
}

function allConditionsMatch(
  value: unknown,
  settings: Record<string, CatalogPrimitive>,
  inputs: GenerationModelRuntimeInputs,
): boolean {
  return Array.isArray(value)
    && value.every((condition) => (
      isRecord(condition)
      && generationModelConditionMatches(condition as unknown as CatalogCondition, settings, inputs)
    ));
}

function selectorValue(
  rawSelector: unknown,
  settings: Record<string, CatalogPrimitive>,
  inputs: GenerationModelRuntimeInputs,
): string {
  if (!isRecord(rawSelector) || (rawSelector.source !== 'setting' && rawSelector.source !== 'inputCount') || typeof rawSelector.key !== 'string') {
    throw new Error('Invalid pricing lookup selector.');
  }
  const actual = rawSelector.source === 'setting'
    ? settings[rawSelector.key] ?? rawSelector.defaultValue
    : inputCount(inputs, rawSelector.key);
  if (rawSelector.presence === true) return String(Number(actual ?? 0) > 0);
  if (typeof actual !== 'string' && typeof actual !== 'number' && typeof actual !== 'boolean') {
    throw new Error(`Pricing selector ${rawSelector.key} is unavailable.`);
  }
  return String(actual);
}

function lookupCost(
  config: Record<string, unknown>,
  settings: Record<string, CatalogPrimitive>,
  inputs: GenerationModelRuntimeInputs,
): number {
  if (!Array.isArray(config.dimensions) || !isRecord(config.table)) {
    throw new Error('Invalid lookup pricing configuration.');
  }
  let value: unknown = config.table;
  for (const dimension of config.dimensions) {
    const key = selectorValue(dimension, settings, inputs);
    value = isRecord(value) ? value[key] : undefined;
  }
  const selected = finiteNumber(value);
  if (selected !== null) return selected;
  const fallback = finiteNumber(config.fallbackCredits);
  if (fallback !== null) return fallback;
  throw new Error('The selected settings have no configured price.');
}

function pricingExpression(value: unknown): PricingExpression {
  if (!isRecord(value) || typeof value.strategy !== 'string' || !isRecord(value.config)) {
    throw new Error('Invalid nested pricing expression.');
  }
  if (!GENERATION_MODEL_PRICING_STRATEGIES.includes(value.strategy as GenerationModelPricingStrategy)) {
    throw new Error(`Unsupported pricing strategy ${value.strategy}.`);
  }
  return value as unknown as PricingExpression;
}

function roundCost(value: number, rounding: unknown): number {
  if (rounding === 'none') return value;
  // Floating point lands some whole products a hair over (25 × 8.8 = 220.00000000000003), which
  // rounding up would bill a credit more: snap to a millionth first. models.ts's creditsUp agrees.
  value = Math.round(value * 1e6) / 1e6;
  if (rounding === 'round') return Math.round(value);
  if (rounding === 'floor') return Math.floor(value);
  return Math.ceil(value);
}

function evaluateReferenceAdjustment(
  config: Record<string, unknown>,
  settings: Record<string, CatalogPrimitive>,
  inputs: GenerationModelRuntimeInputs,
): number {
  if (config.unit !== 'second'
    || typeof config.settingKey !== 'string'
    || typeof config.durationSettingKey !== 'string'
    || !Array.isArray(config.referenceDurationSlots)
    || !isRecord(config.rates)
    || !isRecord(config.rates.noReference)
    || !isRecord(config.rates.withReference)) {
    throw new Error('Invalid reference-adjustment pricing configuration.');
  }
  const resolution = settings[config.settingKey];
  const outputDuration = finiteNumber(settings[config.durationSettingKey]);
  if (typeof resolution !== 'string' || outputDuration === null || outputDuration < 0) {
    throw new Error('Reference-adjustment pricing inputs are unavailable.');
  }
  const slotKeys = config.referenceDurationSlots.filter((slot): slot is string => typeof slot === 'string');
  const durations = slotKeys.flatMap((slotKey) => (
    inputs.slotDurationsSeconds[slotKey]
      ?? (slotKey === 'videoReferences' ? inputs.referenceVideoDurationsSeconds : [])
  ));
  const referenceCount = slotKeys.reduce((total, slotKey) => total + inputCount(inputs, slotKey), 0);
  const hasReferences = referenceCount > 0
    || durations.length > 0
    || (slotKeys.includes('videoReferences') && inputs.counts.videos > 0);
  if (hasReferences && durations.length < referenceCount) {
    throw new Error('Reference duration metadata is required for authoritative pricing.');
  }
  const rateTable = hasReferences ? config.rates.withReference : config.rates.noReference;
  const rate = finiteNumber(rateTable[resolution]);
  if (rate === null || rate < 0) {
    throw new Error(`No reference-adjustment rate is configured for ${resolution}.`);
  }
  const referenceDuration = hasReferences
    ? durations.reduce((total, duration) => total + duration, 0)
    : 0;
  return roundCost((outputDuration + referenceDuration) * rate, config.rounding);
}

function evaluatePricing(
  strategy: GenerationModelPricingStrategy,
  config: Record<string, unknown>,
  settings: Record<string, CatalogPrimitive>,
  inputs: GenerationModelRuntimeInputs,
  depth = 0,
): number {
  if (depth > 4) throw new Error('Pricing configuration is nested too deeply.');
  if (strategy === 'flat') {
    const cost = finiteNumber(config.credits);
    if (cost === null) throw new Error('Invalid flat pricing configuration.');
    return cost;
  }
  if (strategy === 'lookup') return lookupCost(config, settings, inputs);
  if (strategy === 'per-second') {
    if (typeof config.durationSettingKey !== 'string') {
      throw new Error('Invalid per-second pricing configuration.');
    }
    const duration = finiteNumber(settings[config.durationSettingKey]);
    if (duration === null || duration < 0) throw new Error('Pricing duration is unavailable.');
    const rate = finiteNumber(config.rate)
      ?? (() => {
        const nested = pricingExpression(config.rate);
        return evaluatePricing(nested.strategy, nested.config, settings, inputs, depth + 1);
      })();
    return roundCost(duration * rate, config.rounding);
  }
  if (strategy === 'conditional') {
    if (!Array.isArray(config.branches)) throw new Error('Invalid conditional pricing configuration.');
    for (const branch of config.branches) {
      if (!isRecord(branch)) throw new Error('Invalid conditional pricing branch.');
      if (allConditionsMatch(branch.conditions, settings, inputs)) {
        const nested = pricingExpression(branch.pricing);
        return evaluatePricing(nested.strategy, nested.config, settings, inputs, depth + 1);
      }
    }
    const fallback = pricingExpression(config.fallback);
    return evaluatePricing(fallback.strategy, fallback.config, settings, inputs, depth + 1);
  }
  if (strategy === 'reference-adjustment') {
    return evaluateReferenceAdjustment(config, settings, inputs);
  }
  return evaluateLegacyPricing(strategy, config, settings, inputs);
}

function evaluateLegacyPricing(
  strategy: 'image-v1' | 'video-v1' | 'motion-v1',
  config: Record<string, unknown>,
  settings: Record<string, CatalogPrimitive>,
  inputs: GenerationModelRuntimeInputs,
): number {
  const modelId = typeof config.id === 'string' ? config.id : '';
  const codeConfig = buildCodeGenerationModelOperations().find((entry) => (
    entry.modelId === modelId && entry.pricingStrategy !== strategy
  ));
  if (!codeConfig) {
    throw new Error(`Legacy pricing configuration for ${modelId || 'unknown model'} cannot be migrated.`);
  }

  // The compatibility release's database values remain authoritative. Rebuild
  // the declarative expression with those values instead of using code prices.
  let expression: PricingExpression;
  if (strategy === 'image-v1' && modelId in IMAGE_MODELS) {
    expression = imagePricingExpression(config as unknown as (typeof IMAGE_MODELS)[ImageModelId]);
  } else if (strategy === 'video-v1' && modelId in VIDEO_MODELS) {
    expression = videoPricingExpression(config as unknown as (typeof VIDEO_MODELS)[VideoModelId]);
  } else if (strategy === 'motion-v1') {
    const resolutions = Array.isArray(config.resolutions) ? config.resolutions : [];
    const defaultResolution = typeof resolutions[0] === 'string' ? resolutions[0] : '720p';
    expression = perSecond(lookup(
      [selector('setting', 'resolution', { defaultValue: defaultResolution })],
      config.pricing,
    ));
  } else {
    throw new Error(`Legacy pricing strategy ${strategy} does not match ${modelId}.`);
  }
  return evaluatePricing(expression.strategy, expression.config, settings, inputs, 1);
}

export function calculateGenerationModelRuntimeCost(
  config: GenerationModelOperationalConfig,
  settings: Record<string, CatalogPrimitive>,
  inputValue: GenerationModelRuntimeInputs | GenerationModelRuntimeInputs['counts'],
): number {
  const cost = evaluatePricing(
    config.pricingStrategy,
    config.pricingConfig,
    settings,
    normalizedRuntimeInputs(inputValue),
  );
  if (!Number.isFinite(cost) || cost < 0) {
    throw new Error(`Invalid pricing configuration for ${config.modelId}.`);
  }
  const billableCredits = Math.ceil(cost);
  if (!Number.isSafeInteger(billableCredits)) {
    throw new Error(`Invalid pricing configuration for ${config.modelId}.`);
  }
  return billableCredits;
}
