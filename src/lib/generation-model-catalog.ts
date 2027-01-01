import { createHash } from 'node:crypto';

import { modeGatedSettingValues } from '../../ugc-mobile/lib/model-catalog/protocol';

import {
  IMAGE_MODELS,
  MOTION_MODELS,
  VEO_REFERENCE_MODES,
  VIDEO_MODELS,
  getImageQualityModes,
  getVideoDurationRange,
  type VideoModelId,
} from '@/lib/models';
import {
  buildCodeGenerationModelOperations,
  calculateGenerationModelRuntimeCost,
  generationModelConditionMatches,
  type GenerationModelOperationalConfig,
  type GenerationModelRuntimeInputs,
  type GenerationModelValidationRuleType,
} from '@/lib/generation-model-runtime';
import { referenceMediaSlotMinSeconds } from '@/lib/provider-input-limits';
import { referenceMediaName } from '@/lib/reference-media-names';
import { SEEDANCE_PREVIEW_RESOLUTION, SEEDANCE_PREVIEW_WORDS } from '../../ugc-mobile/lib/seedance-preview/seedance-preview';

export const GENERATION_MODEL_CATALOG_SCHEMA_VERSION = 3;
// Stored releases still use schema-v2 descriptors. Schema v3 is a compact
// wire projection, so changing transport shape must not churn release hashes.
export const GENERATION_MODEL_CATALOG_DESCRIPTOR_SCHEMA_VERSION = 2;
export const GENERATION_MODEL_CATALOG_V1_SCHEMA_VERSION = 1;

export type GenerationModelKind = 'image' | 'video' | 'motion';
export type CatalogPlatform = 'web' | 'mobile';
export type CatalogPrimitive = string | number | boolean;

export interface CatalogCondition {
  source: 'setting' | 'inputCount';
  key: string;
  operator: 'equals' | 'notEquals' | 'in' | 'notIn' | 'greaterThan' | 'greaterThanOrEqual';
  value: CatalogPrimitive | CatalogPrimitive[];
}

interface CatalogControlCompatibility {
  minClientSchemaVersion?: number;
  conditions?: CatalogCondition[];
}

export interface CatalogChoiceOption {
  value: string;
  label: string;
}

export interface CatalogChoiceControl extends CatalogControlCompatibility {
  key: string;
  label: string;
  type: 'choice';
  presentation: 'chips' | 'select';
  defaultValue: string;
  options: CatalogChoiceOption[];
  normalizedValueType?: 'string' | 'number';
}

export interface CatalogBooleanControl extends CatalogControlCompatibility {
  key: string;
  label: string;
  type: 'boolean';
  presentation: 'toggle';
  defaultValue: boolean;
}

export interface CatalogIntegerControl extends CatalogControlCompatibility {
  key: string;
  label: string;
  type: 'integer';
  presentation: 'stepper';
  defaultValue: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
}

export type CatalogControl = CatalogChoiceControl | CatalogBooleanControl | CatalogIntegerControl;

export type CatalogInputSlot = {
  key: string;
  kind: 'image' | 'video' | 'audio' | 'character' | 'preparedVoice';
  role: 'reference' | 'startFrame' | 'endFrame';
  label: string;
  min: number;
  max: number;
  supportsNaming?: boolean;
  /**
   * Upper bound on how many assets in this slot may carry a name, when that is lower
   * than `max`. Kling O3 takes 7 reference images but names at most 3 as subjects.
   * Absent means every asset may be named. Optional by design: mobile's slot parser
   * rebuilds from known keys, so unknown extras are ignored and no release is needed.
   */
  maxNamed?: number;
  durationMetadata?: 'optional' | 'required';
  maxDurationSeconds?: number;
  /**
   * The shortest clip or track the provider takes in this slot, in seconds: Kie refuses a Kling
   * 3.0 video element or a motion-control clip under 3, a Seedance 2 clip or track under 2. The
   * start refuses a shorter one before any hold (`referenceMediaLengthViolation`, whose table
   * this is read from: `slotMinDurationSeconds`), and the creators hold the run to it before
   * Generate, in words built from the slot's label, which the release CLI holds to the start's. Optional like `maxNamed`: the apps' parsers have always rebuilt a slot from the
   * keys they know, so installed builds read the descriptor without it.
   */
  minDurationSeconds?: number;
  conditions?: CatalogCondition[];
};

export type CatalogInputMode = {
  key: string;
  label: string;
  default: boolean;
  conditions?: CatalogCondition[];
  slots: CatalogInputSlot[];
};

export type CatalogInputConstraint = {
  type: 'total-count' | 'weighted-count' | 'combined-duration';
  slotKeys: string[];
  max: number;
  weights?: Record<string, number>;
  conditions?: CatalogCondition[];
  message: string;
};

export interface GenerationModelDescriptor {
  id: string;
  kind: GenerationModelKind;
  displayName: string;
  description: string;
  badge: string | null;
  recommended: boolean;
  sortOrder: number;
  minClientSchemaVersion: number;
  controls: CatalogControl[];
  capabilities: {
    multiShot: boolean;
    sound: boolean;
    fixedLens: boolean;
    googleSearch: boolean;
    outputFormat: boolean;
  };
  // Kept for the schema-v1 projection and installed clients.
  inputs: {
    imageReferences: { max: number; supportsNaming: boolean } | null;
    videoReferences: { max: number } | null;
    audioReferences: { max: number } | null;
    preparedAudioReferences?: { max: number } | null;
    characterReferences?: { max: number } | null;
    startFrame: boolean;
    endFrame: boolean;
    combineFramesWithReferences?: boolean;
  };
  // Schema-v2-only public fields. Provider routing and pricing never appear here.
  availability?: Record<CatalogPlatform, boolean>;
  inputModes?: CatalogInputMode[];
  inputConstraints?: CatalogInputConstraint[];
}

export interface GenerationModelCatalog {
  schemaVersion: number;
  revision: string;
  defaults: Record<GenerationModelKind, string | null>;
  models: GenerationModelDescriptor[];
}

export type GenerationModelInputSlotMetadata = {
  count?: number;
  durationsSeconds?: number[];
};

export type GenerationModelQuoteInputMetadata = {
  slots?: Record<string, GenerationModelInputSlotMetadata>;
  referenceVideoDurationsSeconds?: number[];
};

export interface GenerationModelQuoteInput {
  kind: GenerationModelKind;
  modelId: string;
  schemaVersion?: number;
  settings?: Record<string, unknown>;
  inputCounts?: {
    images?: number;
    videos?: number;
    audios?: number;
    preparedAudios?: number;
    characters?: number;
  };
  inputMetadata?: GenerationModelQuoteInputMetadata;
  catalogRevision?: string | null;
}

export interface GenerationModelQuote {
  modelId: string;
  catalogRevision: string;
  normalizedSettings: Record<string, CatalogPrimitive>;
  costCredits: number;
}

type ModelStatus = 'active' | 'retired';

/**
 * Models kept for their old runs, recipes and prices but offered on no platform, because the
 * provider no longer runs them. Kie retired Seedance 1.5 Pro upstream: its pages were gone by
 * 2026-10-20, and on 2026-10-29 every createTask answered code 410 "has been retired upstream"
 * (docs/model-api-references/kie-catalog-inputs-2026-10-29.md). The Imagen 4 family stopped
 * when Google sunset the upstream Imagen API on 2026-08-17: Kie still takes the ids, but their
 * tasks failed with provider 500s on 2026-08-24, and release imagen-family-disable-20260824
 * published all three with both platforms off. A retired model's descriptor publishes both
 * platforms off the same way, so its price and routing stay ready for a provider that brings
 * it back; no catalog build lists it unless a release is being emitted, and no start holds
 * credits for it.
 */
const RETIRED_MODEL_IDS: ReadonlySet<string> = new Set([
  'seedance-1.5-pro',
  'imagen-4-fast',
  'imagen-4',
  'imagen-4-ultra',
]);

const MODEL_STATUS: Record<string, ModelStatus> = Object.fromEntries([
  ...Object.keys(IMAGE_MODELS),
  ...Object.keys(VIDEO_MODELS),
  ...Object.keys(MOTION_MODELS),
].map((id) => [id, RETIRED_MODEL_IDS.has(id) ? 'retired' : 'active'])) as Record<string, ModelStatus>;

/** A model the provider no longer runs: offered nowhere, and refused before a start holds credits. */
export function isRetiredGenerationModel(modelId: string): boolean {
  return MODEL_STATUS[modelId] === 'retired';
}

// Video opens on Gemini Omni 1.2 Flash at 360p for 5 s with sound, 20 credits, so a new account's
// 25 welcome credits cover one run and an Enhance or two before it. It took the place of Seedance 2 Mini, the default
// from 2026-10-28, on 2026-12-30: the owner asked for a model with fewer restrictions under 25
// credits (2026-12-25).
const DEFAULT_MODEL_IDS: Record<GenerationModelKind, string> = {
  image: 'nano-banana-2',
  video: 'gemini-omni-1.2-flash',
  motion: 'kling-2.6',
};

export class CatalogError extends Error {
  constructor(
    message: string,
    public readonly code: 'INVALID_MODEL_SETTINGS' | 'MODEL_UNAVAILABLE' | 'CATALOG_CHANGED',
    public readonly status: 409 | 422,
    public readonly fieldErrors: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'CatalogError';
  }
}

// A choice whose value is not its own best name. The 'preview' resolution of Seedance 2.5 and
// Kling 4.5 is Kie's 480p draft, which both creators call Preview (ugc-mobile/lib/seedance-preview).
const CHOICE_OPTION_LABELS: Readonly<Record<string, string>> = {
  [SEEDANCE_PREVIEW_RESOLUTION]: SEEDANCE_PREVIEW_WORDS.optionLabel,
};

function labelForValue(value: string | number): string {
  return CHOICE_OPTION_LABELS[String(value)] ?? String(value);
}

function choiceControl(
  key: string,
  label: string,
  values: readonly (string | number)[],
  defaultValue: string | number = values[0],
  presentation: CatalogChoiceControl['presentation'] = values.length > 8 ? 'select' : 'chips',
  options: Pick<CatalogChoiceControl, 'normalizedValueType' | 'minClientSchemaVersion'> = {},
): CatalogChoiceControl {
  return {
    key,
    label,
    type: 'choice',
    presentation,
    defaultValue: String(defaultValue),
    options: values.map((value) => ({ value: String(value), label: labelForValue(value) })),
    ...options,
  };
}

function booleanControl(key: string, label: string, defaultValue = false): CatalogBooleanControl {
  return { key, label, type: 'boolean', presentation: 'toggle', defaultValue };
}

function imageInputModes(maxImages: number): CatalogInputMode[] {
  if (maxImages <= 0) {
    return [{
      key: 'prompt-only',
      label: 'Prompt only',
      default: true,
      slots: [],
    }];
  }
  return [{
    key: 'references',
    label: 'Reference images',
    default: true,
    slots: [{
      key: 'imageReferences',
      kind: 'image',
      role: 'reference',
      label: 'Reference images',
      min: 0,
      max: maxImages,
      supportsNaming: true,
    }],
  }];
}

function imageDescriptors(): GenerationModelDescriptor[] {
  return Object.values(IMAGE_MODELS).map((model, index) => {
    const controls: CatalogControl[] = [
      choiceControl('aspectRatio', 'Aspect ratio', model.aspectRatios),
      choiceControl('resolution', 'Resolution', model.resolutions),
    ];
    if (model.supportsOutputFormat) {
      controls.push(choiceControl('outputFormat', 'Output format', model.outputFormats));
    }
    if (model.supportsGoogleSearch) controls.push(booleanControl('googleSearch', 'Google Search'));
    const qualityModes = getImageQualityModes(model.id);
    if (qualityModes.length > 0) {
      controls.push(choiceControl(
        'qualityMode',
        model.id === 'ideogram-v3' || model.id === 'ideogram-character' ? 'Speed' : 'Quality',
        qualityModes,
      ));
    }
    return {
      id: model.id,
      kind: 'image',
      displayName: model.displayName,
      description: model.description,
      badge: model.badge,
      recommended: model.id === DEFAULT_MODEL_IDS.image,
      sortOrder: index * 10,
      minClientSchemaVersion: 1,
      controls,
      capabilities: {
        multiShot: false,
        sound: false,
        fixedLens: false,
        googleSearch: model.supportsGoogleSearch,
        outputFormat: model.supportsOutputFormat,
      },
      inputs: {
        imageReferences: model.maxImages > 0
          ? { max: model.maxImages, supportsNaming: true }
          : null,
        videoReferences: null,
        audioReferences: null,
        preparedAudioReferences: null,
        characterReferences: null,
        startFrame: false,
        endFrame: false,
        combineFramesWithReferences: false,
      },
      availability: { web: true, mobile: true },
      inputModes: imageInputModes(model.maxImages),
      inputConstraints: [],
    };
  });
}

interface VideoInputLimits {
  images: number;
  videos: number;
  audios: number;
  startFrame: boolean;
  endFrame: boolean;
  /**
   * The provider takes a first frame beside its reference pictures in one run, so the
   * references side keeps the start frame (the descriptor's `combineFramesWithReferences`).
   * Every other model takes frames or references, not both.
   */
  startFrameWithReferences?: true;
}

/**
 * Total record on purpose: TypeScript forces an explicit entry for every video
 * model. This used to end in a silent `{images: 3, startFrame: true, endFrame:
 * true}` default that granted new models slots they never declared.
 */
const VIDEO_INPUT_LIMITS: Record<VideoModelId, VideoInputLimits> = {
  'seedance-2': { images: 5, videos: 3, audios: 3, startFrame: true, endFrame: true },
  'seedance-2-fast': { images: 5, videos: 3, audios: 3, startFrame: true, endFrame: true },
  'seedance-2-mini': { images: 5, videos: 3, audios: 3, startFrame: true, endFrame: true },
  // Kie's seedance-2-5 spec caps the reference arrays far above the rest of the family:
  // 30 images, 10 videos, 10 audios. The 30s combined-duration ceiling on reference
  // videos is unchanged, so the extra video slots buy more clips, not more footage.
  'seedance-2-5': { images: 30, videos: 10, audios: 10, startFrame: true, endFrame: true },
  // seedance-2-6 keeps 2.5's arrays. seedance-2-5-flash takes 10 images and 5 tracks; its clips
  // must be 480p or 720p (409,600–927,408 pixels), mp4 or mov, 24–60 fps, which nothing measures
  // before the hold, so a phone's 1080p clip would fail at Kie: no clip slot until something
  // checks or scales them (docs/model-api-references/seedance-2-6.md).
  'seedance-2-6': { images: 30, videos: 10, audios: 10, startFrame: true, endFrame: true },
  'seedance-2-5-flash': { images: 10, videos: 0, audios: 5, startFrame: true, endFrame: true },
  // seedance-2-6-flash (2026-12-24): 2.6's fields with 10 images, 5 clips and 5 tracks. Its clips
  // have no resolution or pixel rule, unlike 2.5 Flash's (docs/model-api-references/seedance-2-6-flash.md).
  'seedance-2-6-flash': { images: 10, videos: 5, audios: 5, startFrame: true, endFrame: true },
  // Kling O3 has no discrete frame slots — image-to-video and reference-to-video both
  // take `image_urls`, so the start frame stands in for the single-image variant.
  'kling-o3': { images: 7, videos: 0, audios: 0, startFrame: true, endFrame: false },
  // minimax-h3/reference-to-video takes 9 images, 3 videos (15s combined) and 3 audios, but
  // Kie bills 4 credits for each image past the fifth (re-read 2026-10-20), so we cap
  // references at the five it includes rather than price the rest.
  'minimax-h3': { images: 5, videos: 3, audios: 3, startFrame: true, endFrame: true },
  'seedance-1.5-pro': { images: 2, videos: 0, audios: 0, startFrame: true, endFrame: true },
  // grok-imagine/image-to-video (re-read 2026-10-29): one image_urls list of up to 7, no frame
  // field. One picture is its "single-image mode", the video taking the picture's shape, so
  // it is the start frame; several are references (Kie refuses an eighth).
  'grok-imagine-video': { images: 7, videos: 0, audios: 0, startFrame: true, endFrame: false },
  'kling-3.0-video': { images: 0, videos: 3, audios: 0, startFrame: true, endFrame: true },
  'kling-3.0-turbo': { images: 0, videos: 0, audios: 0, startFrame: true, endFrame: false },
  // wan/2-7-r2v takes a `first_frame` beside its references; the end frame is image-to-video's.
  'wan-2.7': { images: 5, videos: 5, audios: 1, startFrame: true, endFrame: true, startFrameWithReferences: true },
  'happyhorse-1.1': { images: 9, videos: 0, audios: 0, startFrame: true, endFrame: false },
  'gemini-omni-video': { images: 7, videos: 1, audios: 0, startFrame: false, endFrame: false },
  'hailuo-2.3': { images: 0, videos: 0, audios: 0, startFrame: true, endFrame: false },
  // Veo previously received the silent default; these are its live effective values.
  'veo-3.1': { images: 3, videos: 0, audios: 0, startFrame: true, endFrame: true },
  // google/gemini-omni-flash-1-1 (2026-10-08): 7 image_urls or one video_list item (two
  // slots), exclusive with first_frame_url; last_frame_url needs the first.
  'gemini-omni-1.1-flash': { images: 7, videos: 1, audios: 0, startFrame: true, endFrame: true },
  // wan/3-0-video and -prime (2026-10-08): 10 reference images, 5 clips (15 s total),
  // 5 audio files (15 s total), exclusive with the frame pair.
  'wan-3.0': { images: 10, videos: 5, audios: 5, startFrame: true, endFrame: true },
  'wan-3.0-prime': { images: 10, videos: 5, audios: 5, startFrame: true, endFrame: true },
  // grok-imagine-video-1-5-preview (re-read 2026-10-29): image_urls up to 7, and first_frame_url
  // and last_frame_url, the first "together with image_urls, or sent on its own"; two paid
  // runs that day kept both frames and a start frame beside two pictures.
  'grok-imagine-video-1.5': { images: 7, videos: 0, audios: 0, startFrame: true, endFrame: true, startFrameWithReferences: true },
  // pixverse-v6 (2026-10-08): image-to-video takes one start frame, transition a frame
  // pair, reference-to-video up to 7 named image_references.
  'pixverse-v6': { images: 7, videos: 0, audios: 0, startFrame: true, endFrame: true },
  // pixverse-v6-max (2026-11-05): text-to-video, and image-to-video's one start frame; no
  // transition or reference endpoint.
  'pixverse-v6-max': { images: 0, videos: 0, audios: 0, startFrame: true, endFrame: false },
  // kling-4.0 (2026-11-05): keyframe-to-video's first and last frame, or reference-to-video's
  // 10 image_urls. Its clips, elements, voices and middle keyframes are not offered
  // (docs/model-api-references/kling-4-0.md).
  'kling-4.0': { images: 10, videos: 0, audios: 0, startFrame: true, endFrame: true },
  // vidu-q4 (2026-11-05): image-to-video's start frame (required: there is no text-only run)
  // or reference-to-video's 1–15 pictures. Its MP3-only reference audio is not offered.
  'vidu-q4': { images: 15, videos: 0, audios: 0, startFrame: true, endFrame: false },
  // kling-4.0-flash (2026-11-14): flash-keyframe-to-video's first frame (no last frame), or
  // flash-reference-to-video's 10 image_urls; clips and elements are not offered
  // (docs/model-api-references/kling-4-0-flash.md).
  'kling-4.0-flash': { images: 10, videos: 0, audios: 0, startFrame: true, endFrame: false },
  // google/gemini-omni-flash-1-2 (2026-11-14): 6 image_urls, exclusive with the frame pair;
  // last_frame_url needs the first. Its video edit is not offered.
  'gemini-omni-1.2-flash': { images: 6, videos: 0, audios: 0, startFrame: true, endFrame: true },
  // happywan/video (2026-12-12): Wan 3.0's fields with 50 reference_image_urls, 10 clips and 10
  // tracks (each 2–45 s, 45 s in total per kind), exclusive with the frame pair. All of them are
  // offered since 2026-12-28 (Wan 3.0's 10 / 5 / 5 until then). Prime takes no clip: its clip
  // seconds bill at a rate the catalog cannot express (docs/model-api-references/happywan.md).
  'happywan': { images: 50, videos: 10, audios: 10, startFrame: true, endFrame: true },
  'happywan-prime': { images: 50, videos: 0, audios: 10, startFrame: true, endFrame: true },
  // ltx/2-5-{fast,pro}-{text,image}-to-video (2026-12-12): text, or image-to-video's one
  // `image_url` as the start frame (docs/model-api-references/ltx-2-5.md).
  'ltx-2.5-fast': { images: 0, videos: 0, audios: 0, startFrame: true, endFrame: false },
  'ltx-2.5-pro': { images: 0, videos: 0, audios: 0, startFrame: true, endFrame: false },
  // kling-4.5-preview/image-to-video (2026-12-16): `first_frame_url`, and `last_frame_url` only
  // with it. reference-to-video (2026-12-26): 1 to 9 `image_urls`, an endpoint of its own with no
  // frame field. No clips or tracks (docs/model-api-references/kling-4-5-preview.md).
  'kling-4.5-preview': { images: 9, videos: 0, audios: 0, startFrame: true, endFrame: true },
  // pixverse-v7 (2026-12-19): image-to-video takes one start frame, reference-to-video up to 30
  // named pictures (the app offers ten); no transition endpoint, so no end frame. Its clips and
  // tracks are not sent yet (docs/model-api-references/pixverse-v7.md).
  'pixverse-v7': { images: 10, videos: 0, audios: 0, startFrame: true, endFrame: false },
  // muse/video-2-0 (2026-12-19): up to 20 `reference_images` read as @Image1 … (the app offers
  // ten), and no frame fields: a picture opens the clip only when the prompt says so. Clips,
  // tracks and `previous_video` are not sent yet (docs/model-api-references/muse-video-2-0.md).
  'muse-video-2.0': { images: 10, videos: 0, audios: 0, startFrame: false, endFrame: false },
  // magi-2 (2026-12-24): image-to-video's first and last frame, or reference-to-video's 10
  // pictures, 5 clips and 5 tracks, on endpoints of their own (docs/model-api-references/magi-2.md).
  'magi-2': { images: 10, videos: 5, audios: 5, startFrame: true, endFrame: true },
};

/**
 * Video models with no run from text alone: Hailuo 2.3 animates a start image, and Vidu Q4
 * needs a start frame or, on its references side, at least one picture. Their slots publish
 * a minimum of one, which the quote enforces and both creators read as "required".
 */
const VIDEO_MODELS_NEEDING_AN_IMAGE: ReadonlySet<VideoModelId> = new Set(['hailuo-2.3', 'vidu-q4']);

/**
 * Video models offered on the web only: the installed apps' AI-data question
 * (ugc-mobile/lib/ai-data-consent.ts) does not yet name their maker, so the published release
 * keeps them off mobile until an app update that names it is in people's hands on both
 * platforms, as PixVerse V6 was kept in October 2026. Vidu Q4 (ShengShu) and LTX 2.5
 * (Lightricks) were kept here from 2026-11-05 and 2026-12-12 until the apps named both makers
 * (consent version 3, 2026-12-13); release ltx-vidu-mobile-20261213 turned mobile on for them.
 * Muse Video 2.0 (Meta, 2026-12-19) and MAGI-2 (Sand AI, 2026-12-24) went the same way: the apps
 * name both from consent version 5 (2026-12-25), and release muse-magi-mobile-20261225 turns
 * mobile on for them. None is kept here today.
 */
const WEB_ONLY_VIDEO_MODEL_IDS: ReadonlySet<VideoModelId> = new Set<VideoModelId>([]);

/**
 * Exported so the start service reads the same clip/audio caps the descriptor
 * publishes. A hand-written "3" in generation-services is how Seedance 2.5 shipped
 * advertising ten clip slots its own start path refused.
 */
export function getVideoInputLimits(modelId: VideoModelId): VideoInputLimits {
  return VIDEO_INPUT_LIMITS[modelId];
}

/** Longest reference clip a Seedance model accepts, which tracks its own output ceiling. */
/**
 * Per-asset ceiling for reference video and audio, in seconds. Every model here caps a
 * single asset at the same figure Kie caps the combined total at, so one number serves
 * both the slot's `maxDurationSeconds` and its `combined-duration` constraint.
 * Seedance 2.5 reaches 30s where the rest of the Seedance 2 family stops at 15, and
 * minimax-h3 caps both its reference arrays at 15s total. The Gemini models take one clip
 * of at most 30s (re-read 2026-10-20), so the per-clip cap is the total; their constraint
 * is the weighted slot count, which `videoInputConstraints` returns first.
 */
function referenceAssetCapSeconds(modelId: VideoModelId): number | undefined {
  // seedance-2-6 and -2-6-flash: each clip and track 2–30 s, 30 s of each kind in total.
  // seedance-2-5-flash takes tracks only (referenceAudioCapSeconds).
  if (modelId === 'seedance-2-5' || modelId === 'seedance-2-6' || modelId === 'seedance-2-6-flash') return 30;
  if (modelId === 'seedance-2-5-flash') return undefined;
  if (modelId.startsWith('seedance-2')) return 15;
  if (modelId === 'minimax-h3') return 15;
  // wan/3-0-video: each reference clip and audio file 1–15 s, each kind 15 s in total.
  if (modelId === 'wan-3.0' || modelId === 'wan-3.0-prime') return 15;
  // happywan/video: each reference clip and track 2–45 s, each kind 45 s in total. Prime takes
  // tracks only (referenceAudioCapSeconds).
  if (modelId === 'happywan') return 45;
  if (modelId === 'gemini-omni-video' || modelId === 'gemini-omni-1.1-flash') return 30;
  // magi-2/reference-to-video: each clip and track 2–30 s, each kind 30 s in total.
  if (modelId === 'magi-2') return 30;
  return undefined;
}

/**
 * Per-track ceiling for reference audio, in seconds: the shared reference cap, except where
 * a model caps its audio apart from its clips. wan/2-7-r2v takes one `reference_voice` of
 * "1 to 10 seconds" (re-read 2026-10-20) and states no length for `reference_video`.
 */
function referenceAudioCapSeconds(modelId: VideoModelId): number | undefined {
  if (modelId === 'wan-2.7') return 10;
  // happywan/video-prime: tracks of 2–45 s, 45 s in total, and no clip.
  if (modelId === 'happywan-prime') return 45;
  // bytedance/seedance-2-5-flash: tracks of 2–30 s, 30 s in total; no clip is sent yet.
  if (modelId === 'seedance-2-5-flash') return 30;
  return referenceAssetCapSeconds(modelId);
}

/**
 * The slot's shortest clip or track, as the start holds the file it carries
 * (`referenceMediaSlotMinSeconds`), spread into the slot only where the start holds one, so a slot
 * whose provider states no minimum stays as it was published.
 */
function slotMinDurationSeconds(
  modelId: string,
  runKind: GenerationModelKind,
  slotKey: string,
  mediaKind: 'video' | 'audio',
): Pick<CatalogInputSlot, 'minDurationSeconds'> {
  const minDurationSeconds = referenceMediaSlotMinSeconds(modelId, runKind, slotKey, mediaKind);
  return minDurationSeconds === undefined ? {} : { minDurationSeconds };
}

function videoInputModes(
  modelId: VideoModelId,
  limits: ReturnType<typeof getVideoInputLimits>,
): CatalogInputMode[] {
  const videoCapSeconds = referenceAssetCapSeconds(modelId);
  const audioCapSeconds = referenceAudioCapSeconds(modelId);
  const modes: CatalogInputMode[] = [];
  const frameSlots: CatalogInputSlot[] = [];
  if (limits.startFrame) {
    frameSlots.push({
      key: 'startFrame',
      kind: 'image',
      role: 'startFrame',
      label: 'Start frame',
      min: VIDEO_MODELS_NEEDING_AN_IMAGE.has(modelId) ? 1 : 0,
      max: 1,
    });
  }
  if (limits.endFrame) {
    frameSlots.push({
      key: 'endFrame',
      kind: 'image',
      role: 'endFrame',
      label: 'End frame',
      min: 0,
      max: 1,
    });
  }
  if (frameSlots.length > 0) {
    modes.push({
      key: 'frames',
      label: 'Frames',
      default: true,
      conditions: [{ source: 'setting', key: 'referenceMode', operator: 'equals', value: 'frames' }],
      slots: frameSlots,
    });
  }
  const referenceSlots: CatalogInputSlot[] = [];
  // Kling's video elements are named subjects the provider combines WITH start frames
  // (see the kling branch in generation-services), so they cannot live in the
  // frames-vs-references either/or. They get their own always-active mode below;
  // keeping them inside the elements-conditioned mode made every run that attached one
  // unquotable, because this model never enters elements mode.
  const videoElementSlots: CatalogInputSlot[] = [];
  if (limits.images > 0) {
    referenceSlots.push({
      key: 'imageReferences',
      kind: 'image',
      role: 'reference',
      label: 'Reference images',
      // A references run with no picture has no endpoint where the model takes no text alone.
      min: VIDEO_MODELS_NEEDING_AN_IMAGE.has(modelId) ? 1 : 0,
      max: limits.images,
      supportsNaming: true,
      // Kling O3 accepts 7 reference images but names at most 3 of them as subjects.
      ...(modelId === 'kling-o3' ? { maxNamed: 3 } : {}),
    });
  }
  if (limits.videos > 0) {
    const isNamedVideoElementSlot = modelId === 'kling-3.0-video';
    const videoSlotKey = isNamedVideoElementSlot ? 'videoElements' : 'videoReferences';
    const videoSlot: CatalogInputSlot = {
      key: videoSlotKey,
      kind: 'video',
      role: 'reference',
      label: isNamedVideoElementSlot ? 'Video elements' : 'Reference videos',
      min: 0,
      max: limits.videos,
      // A named element is read by its own @name; any other clip by the model's word for it, which
      // the start writes in the handle's place (reference-media-names.ts).
      ...(isNamedVideoElementSlot || referenceMediaName(modelId, 'video', 1) ? { supportsNaming: true } : {}),
      // A combined-duration ceiling is only enforceable when every asset reports its
      // length — a client that stays silent would otherwise sum to zero and sail past
      // it. So the models that carry one demand the metadata, and the manifest
      // validator refuses to ship the constraint without it. Seedance additionally
      // prices on reference-video seconds and could not quote without them.
      durationMetadata: videoCapSeconds !== undefined ? 'required' : 'optional',
      ...(videoCapSeconds !== undefined ? { maxDurationSeconds: videoCapSeconds } : {}),
      ...slotMinDurationSeconds(modelId, 'video', videoSlotKey, 'video'),
    };
    if (isNamedVideoElementSlot) {
      videoElementSlots.push(videoSlot);
    } else {
      referenceSlots.push(videoSlot);
    }
  }
  if (limits.audios > 0) {
    referenceSlots.push({
      key: 'audioReferences',
      kind: 'audio',
      role: 'reference',
      label: 'Reference audio',
      min: 0,
      max: limits.audios,
      ...(referenceMediaName(modelId, 'audio', 1) ? { supportsNaming: true } : {}),
      durationMetadata: 'optional',
      ...(audioCapSeconds !== undefined ? { maxDurationSeconds: audioCapSeconds } : {}),
      ...slotMinDurationSeconds(modelId, 'video', 'audioReferences', 'audio'),
    });
  }
  if (limits.startFrameWithReferences) {
    referenceSlots.push({
      key: 'startFrame',
      kind: 'image',
      role: 'startFrame',
      label: 'Start frame',
      min: 0,
      max: 1,
    });
  }
  if (referenceSlots.length > 0) {
    const conditions: CatalogCondition[] = frameSlots.length > 0
      ? [{ source: 'setting', key: 'referenceMode', operator: 'equals', value: 'elements' }]
      : [];
    // Veo 3.1 takes reference pictures on the variants its quote names (Lite, the one left
    // since 2026-12-09). Opened on every variant, the mode once offered Quality a run the
    // quote refused; the gate stays so a retired variant a draft still names opens none.
    if (modelId === 'veo-3.1') {
      conditions.push({ source: 'setting', key: 'mode', operator: 'in', value: [...VEO_REFERENCE_MODES] });
    }
    modes.push({
      key: 'references',
      label: 'Reusable references',
      default: frameSlots.length === 0,
      conditions: conditions.length > 0 ? conditions : undefined,
      slots: referenceSlots,
    });
  }
  if (videoElementSlots.length > 0) {
    // Unconditioned on purpose: named video elements coexist with either reference mode.
    modes.push({
      key: 'video-elements',
      label: 'Video elements',
      default: frameSlots.length === 0 && referenceSlots.length === 0,
      slots: videoElementSlots,
    });
  }
  if (modelId === 'kling-o3') {
    // Multi-image named subjects: 2–4 images per @subject, up to 3 subjects,
    // grouped by a shared handle (grouping cardinality is enforced in
    // generation-services, like the video-element semantics above). Gated on
    // its own referenceMode value so catalog-driven UIs that cannot group
    // images never surface the slot.
    modes.push({
      key: 'subjects',
      label: 'Named subjects',
      default: false,
      conditions: [{ source: 'setting', key: 'referenceMode', operator: 'equals', value: 'subjects' }],
      slots: [{
        key: 'subjectImages',
        kind: 'image',
        role: 'reference',
        label: 'Subject images',
        min: 0,
        max: 12,
        supportsNaming: true,
        maxNamed: 3,
      }],
    });
  }
  if (modelId === 'gemini-omni-video') {
    modes.push({
      key: 'prepared-assets',
      label: 'Prepared assets',
      default: false,
      slots: [
        {
          key: 'preparedVoices',
          kind: 'preparedVoice',
          role: 'reference',
          label: 'Prepared voices',
          min: 0,
          max: 3,
        },
        {
          key: 'characters',
          kind: 'character',
          role: 'reference',
          label: 'Characters',
          min: 0,
          max: 3,
        },
      ],
    });
  }
  return modes;
}

function videoInputConstraints(modelId: VideoModelId): CatalogInputConstraint[] {
  // Grok at 1080p (docs/model-api-references/kie-resolution-rules-2026-12-16.md). The older id
  // takes one picture ("Only one is supported when the resolution is 1080p"; a paid run took one on
  // 2026-12-18). Video 1.5 takes text or a start frame alone: Kie refused a picture beside a start
  // frame and a start and end frame with "1080p is only supported for text-to-video or a single
  // image used as the first frame" (paid runs, 2026-12-18). Each cap names the mode its slot lives
  // in, as Wan 2.7's does: a quote that counts by kind reads a frames run's frames as pictures.
  const atTenEighty: CatalogCondition = { source: 'setting', key: 'resolution', operator: 'equals', value: '1080p' };
  const references: CatalogCondition = { source: 'setting', key: 'referenceMode', operator: 'equals', value: 'elements' };
  if (modelId === 'grok-imagine-video') {
    return [{
      type: 'total-count',
      slotKeys: ['imageReferences'],
      max: 1,
      conditions: [references, atTenEighty],
      message: `${VIDEO_MODELS[modelId].displayName} takes one picture at 1080p.`,
    }];
  }
  if (modelId === 'grok-imagine-video-1.5') {
    const message = `${VIDEO_MODELS[modelId].displayName} takes text or a start frame alone at 1080p.`;
    return [
      { type: 'total-count', slotKeys: ['imageReferences'], max: 0, conditions: [references, atTenEighty], message },
      // The end frame lives in frames mode only, and a quote by kind reads none in references mode.
      { type: 'total-count', slotKeys: ['endFrame'], max: 0, conditions: [atTenEighty], message },
    ];
  }
  if (modelId === 'wan-2.7') {
    return [{
      type: 'total-count',
      slotKeys: ['imageReferences', 'videoReferences', 'audioReferences'],
      max: 5,
      conditions: [{ source: 'setting', key: 'referenceMode', operator: 'equals', value: 'elements' }],
      message: 'Wan 2.7 supports up to 5 reusable references in total.',
    }];
  }
  if (modelId === 'gemini-omni-video') {
    return [{
      type: 'weighted-count',
      slotKeys: ['imageReferences', 'videoReferences', 'characters'],
      weights: { imageReferences: 1, videoReferences: 2, characters: 1 },
      max: 7,
      message: 'Gemini Omni supports seven reference slots; videos use two and characters use one.',
    }];
  }
  if (modelId === 'gemini-omni-1.1-flash') {
    return [{
      type: 'weighted-count',
      slotKeys: ['imageReferences', 'videoReferences'],
      weights: { imageReferences: 1, videoReferences: 2 },
      max: 7,
      message: 'Gemini Omni 1.1 Flash supports seven reference slots; a video uses two.',
    }];
  }
  // Kie caps the *combined* duration of reference videos independently of how many
  // files it accepts, so raising a file cap never buys more usable footage.
  const max = referenceAssetCapSeconds(modelId);
  if (max !== undefined) {
    return [
      {
        type: 'combined-duration',
        slotKeys: ['videoReferences'],
        max,
        message: `Reference videos may be at most ${max} seconds in total.`,
      },
    ];
  }
  return [];
}

function videoDescriptors(): GenerationModelDescriptor[] {
  return Object.values(VIDEO_MODELS).map((model, index) => {
    const durationRange = getVideoDurationRange(model.id);
    const controls: CatalogControl[] = [choiceControl('aspectRatio', 'Aspect ratio', model.aspectRatios)];
    if (model.modeOptions.length > 0) {
      // The label travels with the model so surfaces don't each keep their own
      // per-id ternary deciding what to call this control.
      const modeLabel = model.id === 'veo-3.1'
        ? 'Model variant'
        : model.id === 'grok-imagine-video'
          ? 'Grok mode'
          : 'Quality mode';
      controls.push({
        ...choiceControl('mode', modeLabel, model.modeOptions.map((option) => option.value)),
        options: model.modeOptions.map((option) => ({ value: option.value, label: option.label })),
      });
    }
    if (model.resolutions.length > 0) controls.push(choiceControl('resolution', 'Resolution', model.resolutions));
    if (durationRange) {
      controls.push({
        key: 'duration',
        label: 'Duration',
        type: 'integer',
        presentation: 'stepper',
        defaultValue: durationRange.default,
        min: durationRange.min,
        max: durationRange.max,
        step: 1,
        unit: 'seconds',
      });
    } else {
      controls.push(choiceControl(
        'duration',
        'Duration',
        model.durations,
        model.durations[0],
        'chips',
        { normalizedValueType: 'number' },
      ));
    }
    if (model.supportsSound) controls.push(booleanControl('sound', 'Sound'));
    if (model.supportsFixedLens) controls.push(booleanControl('fixedLens', 'Fixed lens'));
    if (model.supportsMultiShot) controls.push(booleanControl('isMultiShot', 'Multi-shot'));
    const limits = getVideoInputLimits(model.id);
    if (limits.images > 0 && (limits.startFrame || limits.endFrame)) {
      controls.push({
        ...choiceControl(
          'referenceMode',
          'Input mode',
          ['frames', 'elements'],
          'frames',
          'chips',
          { minClientSchemaVersion: 2 },
        ),
        options: [
          { value: 'frames', label: 'Frames' },
          { value: 'elements', label: 'References' },
        ],
      });
    }
    return {
      id: model.id,
      kind: 'video',
      displayName: model.displayName,
      description: model.description,
      // What the older releases published, kept because their tests hold this build to them. The
      // word and line people see, and a new model's, are in src/lib/model-list-order.ts.
      badge: [
        'grok-imagine-video', 'kling-3.0-turbo', 'seedance-2-mini', 'wan-2.7', 'hailuo-2.3',
        'gemini-omni-1.1-flash', 'wan-3.0', 'wan-3.0-prime', 'grok-imagine-video-1.5', 'pixverse-v6',
        'pixverse-v6-max', 'kling-4.0', 'vidu-q4', 'kling-4.0-flash', 'gemini-omni-1.2-flash',
        'happywan', 'happywan-prime', 'ltx-2.5-fast', 'ltx-2.5-pro', 'kling-4.5-preview',
        'pixverse-v7', 'muse-video-2.0', 'seedance-2-6', 'seedance-2-5-flash', 'seedance-2-6-flash', 'magi-2',
      ].includes(model.id) ? 'New' : null,
      recommended: model.id === DEFAULT_MODEL_IDS.video,
      sortOrder: index * 10,
      minClientSchemaVersion: 1,
      controls,
      capabilities: {
        multiShot: model.supportsMultiShot,
        sound: model.supportsSound,
        fixedLens: model.supportsFixedLens,
        googleSearch: false,
        outputFormat: false,
      },
      inputs: {
        imageReferences: limits.images > 0 ? { max: limits.images, supportsNaming: true } : null,
        videoReferences: limits.videos > 0 ? { max: limits.videos } : null,
        audioReferences: limits.audios > 0 ? { max: limits.audios } : null,
        preparedAudioReferences: model.id === 'gemini-omni-video' ? { max: 3 } : null,
        characterReferences: model.id === 'gemini-omni-video' ? { max: 3 } : null,
        startFrame: limits.startFrame,
        endFrame: limits.endFrame,
        combineFramesWithReferences: limits.startFrameWithReferences === true,
      },
      // A model whose maker the installed apps do not yet name in the AI-data question
      // (ugc-mobile/lib/ai-data-consent.ts) stays off mobile in the published release until
      // an app update that names it is in users' hands on both platforms
      // (WEB_ONLY_VIDEO_MODEL_IDS, empty today). PixVerse V6 went that way in October 2026.
      availability: { web: true, mobile: !WEB_ONLY_VIDEO_MODEL_IDS.has(model.id) },
      inputModes: videoInputModes(model.id, limits),
      inputConstraints: videoInputConstraints(model.id),
    };
  });
}

function motionDescriptors(): GenerationModelDescriptor[] {
  return Object.values(MOTION_MODELS).map((model, index) => ({
    id: model.id,
    kind: 'motion',
    displayName: model.displayName,
    description: model.description,
    badge: model.badge,
    recommended: model.id === DEFAULT_MODEL_IDS.motion,
    sortOrder: index * 10,
    minClientSchemaVersion: 1,
    controls: [
      choiceControl('resolution', 'Resolution', model.resolutions),
      choiceControl('characterOrientation', 'Character orientation', model.characterOrientations),
      {
        key: 'duration',
        label: 'Duration',
        type: 'integer',
        presentation: 'stepper',
        defaultValue: 10,
        min: 1,
        max: model.maxDuration,
        step: 1,
        unit: 'seconds',
      },
    ],
    capabilities: {
      multiShot: false,
      sound: false,
      fixedLens: false,
      googleSearch: false,
      outputFormat: false,
    },
    inputs: {
      imageReferences: { max: 1, supportsNaming: false },
      videoReferences: { max: 1 },
      audioReferences: null,
      preparedAudioReferences: null,
      characterReferences: null,
      startFrame: false,
      endFrame: false,
      combineFramesWithReferences: false,
    },
    availability: { web: true, mobile: true },
    inputModes: [{
      key: 'motion-inputs',
      label: 'Motion inputs',
      default: true,
      slots: [
        {
          key: 'characterImage',
          kind: 'image',
          role: 'reference',
          label: 'Character image',
          min: 1,
          max: 1,
        },
        {
          key: 'referenceVideo',
          kind: 'video',
          role: 'reference',
          label: 'Reference video',
          min: 1,
          max: 1,
          durationMetadata: 'optional',
          maxDurationSeconds: model.maxDuration,
          ...slotMinDurationSeconds(model.id, 'motion', 'referenceVideo', 'video'),
        },
      ],
    }],
    inputConstraints: [],
  }));
}

const ALL_PUBLIC_MODELS: GenerationModelDescriptor[] = [
  ...imageDescriptors(),
  ...videoDescriptors(),
  ...motionDescriptors(),
  // A retired model is offered on no platform, of whatever kind (RETIRED_MODEL_IDS).
].map((model) => (MODEL_STATUS[model.id] === 'retired'
  ? { ...model, availability: { web: false, mobile: false } }
  : model));

function buildRevision(models: GenerationModelDescriptor[]): string {
  return createHash('sha256')
    .update(JSON.stringify({
      schemaVersion: GENERATION_MODEL_CATALOG_DESCRIPTOR_SCHEMA_VERSION,
      models,
      status: MODEL_STATUS,
      operations: buildCodeGenerationModelOperations(),
    }))
    .digest('hex')
    .slice(0, 16);
}

function projectControl(control: CatalogControl, schemaVersion: number): CatalogControl | null {
  if ((control.minClientSchemaVersion ?? 1) > schemaVersion) return null;
  if (schemaVersion >= 2) return control;
  const projected = { ...control };
  delete projected.minClientSchemaVersion;
  delete projected.conditions;
  return projected;
}

export function projectGenerationModelDescriptor(
  descriptor: GenerationModelDescriptor,
  schemaVersion: number,
): GenerationModelDescriptor {
  const controls = descriptor.controls
    .map((control) => projectControl(control, schemaVersion))
    .filter((control): control is CatalogControl => Boolean(control));
  if (schemaVersion >= 2) return { ...descriptor, controls };
  const v1 = { ...descriptor };
  delete v1.availability;
  delete v1.inputModes;
  delete v1.inputConstraints;
  return { ...v1, controls };
}

export function buildGenerationModelCatalog({
  platform,
  schemaVersion,
  includeUnavailable = false,
}: {
  platform: CatalogPlatform;
  schemaVersion: number;
  /**
   * Also list the models offered on no platform, as a release carries them (the emitter):
   * a release turns a model off by publishing it with its platforms off. Defaults stay
   * among the models the platform is offered.
   */
  includeUnavailable?: boolean;
}): GenerationModelCatalog {
  const projectedSchemaVersion = schemaVersion >= 3 ? 3 : schemaVersion >= 2 ? 2 : 1;
  // Read before projecting: a v1 projection drops `availability`. A retired model is offered
  // nowhere (RETIRED_MODEL_IDS), so this leaves it out too.
  const offered = (model: GenerationModelDescriptor) => model.availability?.[platform] ?? true;
  const listed = ALL_PUBLIC_MODELS.filter((model) => (
    model.minClientSchemaVersion <= schemaVersion
    && (includeUnavailable || offered(model))
  ));
  const offeredIds = new Set(listed.filter(offered).map((model) => model.id));
  const models = listed
    .map((model) => projectGenerationModelDescriptor(model, projectedSchemaVersion))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.displayName.localeCompare(b.displayName));
  const defaultFor = (kind: GenerationModelKind) => (offeredIds.has(DEFAULT_MODEL_IDS[kind])
    ? DEFAULT_MODEL_IDS[kind]
    : models.find((model) => model.kind === kind && offeredIds.has(model.id))?.id ?? null);
  return {
    schemaVersion: projectedSchemaVersion,
    revision: buildRevision(ALL_PUBLIC_MODELS),
    defaults: { image: defaultFor('image'), video: defaultFor('video'), motion: defaultFor('motion') },
    models,
  };
}

function normalizedCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : 0;
}

function normalizedDurations(value: unknown): number[] {
  return Array.isArray(value)
    ? value.filter((item): item is number => typeof item === 'number' && Number.isFinite(item) && item >= 0)
    : [];
}

/**
 * Whether a quote names the slots its inputs fill: every run's own quote does
 * (`catalogRunQuoteInput`), and so does the web creator's. The workflow runner, the
 * template compiler and the schema-1 starts send kind totals alone.
 */
function quoteNamesItsSlots(input: Pick<GenerationModelQuoteInput, 'inputMetadata'>): boolean {
  return isRecord(input.inputMetadata?.slots);
}

export function normalizeGenerationModelInputFacts(
  input: Pick<GenerationModelQuoteInput, 'inputCounts' | 'inputMetadata'>,
): GenerationModelRuntimeInputs {
  const counts = {
    images: normalizedCount(input.inputCounts?.images),
    videos: normalizedCount(input.inputCounts?.videos),
    audios: normalizedCount(input.inputCounts?.audios),
    preparedAudios: normalizedCount(input.inputCounts?.preparedAudios),
    characters: normalizedCount(input.inputCounts?.characters),
  };
  // A quote that names its slots is counted by what it names: a Wan 2.7 start frame is
  // its `startFrame`, not one of the reference pictures the image total would stand in
  // for. Kind totals stand in for the reference slots only when a quote names none.
  const namesSlots = quoteNamesItsSlots(input);
  const slotCounts: Record<string, number> = namesSlots ? {} : {
    imageReferences: counts.images,
    videoReferences: counts.videos,
    audioReferences: counts.audios,
    preparedVoices: counts.preparedAudios,
    characters: counts.characters,
  };
  const slotDurationsSeconds: Record<string, number[]> = {};
  for (const [slotKey, metadata] of Object.entries(input.inputMetadata?.slots ?? {})) {
    if (metadata && typeof metadata === 'object') {
      if (metadata.durationsSeconds !== undefined) {
        slotDurationsSeconds[slotKey] = normalizedDurations(metadata.durationsSeconds);
      }
      if (metadata.count !== undefined) {
        slotCounts[slotKey] = normalizedCount(metadata.count);
      } else if (namesSlots) {
        // Named with its lengths alone, a slot holds as many inputs as it lists.
        slotCounts[slotKey] = slotDurationsSeconds[slotKey]?.length ?? 0;
      }
    }
  }
  const explicitReferenceDurations = normalizedDurations(
    input.inputMetadata?.referenceVideoDurationsSeconds,
  );
  const referenceVideoDurationsSeconds = explicitReferenceDurations.length > 0
    ? explicitReferenceDurations
    : slotDurationsSeconds.videoReferences ?? [];
  return {
    counts,
    slotCounts,
    slotDurationsSeconds,
    referenceVideoDurationsSeconds,
  };
}

function conditionsMatch(
  conditions: CatalogCondition[] | undefined,
  settings: Record<string, CatalogPrimitive>,
  inputs: GenerationModelRuntimeInputs,
): boolean {
  return !conditions || conditions.every((condition) => (
    generationModelConditionMatches(condition, settings, inputs)
  ));
}

function normalizeControlCandidate(
  control: CatalogControl,
  rawSettings: Record<string, unknown>,
): CatalogPrimitive {
  const rawValue = rawSettings[control.key];
  if (control.type === 'boolean') {
    return typeof rawValue === 'boolean' ? rawValue : control.defaultValue;
  }
  if (control.type === 'integer') {
    return typeof rawValue === 'number' && Number.isFinite(rawValue)
      ? rawValue
      : control.defaultValue;
  }
  const value = rawValue === undefined ? control.defaultValue : rawValue;
  const stringValue = typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : control.defaultValue;
  return control.normalizedValueType === 'number'
    ? Number(stringValue)
    : stringValue;
}

/**
 * A video model with reference slots and no frame slot. Its references mode is gated on no
 * setting and it publishes no `referenceMode` control, there being one way it takes a
 * picture, so a run that follows its description states no mode. Its inputs are references
 * all the same (`getVideoInputAffordances` answers both creators so): left at the default,
 * "frames", such a run was held to the two pictures a start and an end frame make, and
 * Muse Video 2.0 could not be priced or started with a third (2026-12-24).
 */
function takesReferencesAndNoFrame(descriptor: GenerationModelDescriptor): boolean {
  if (descriptor.kind !== 'video') return false;
  const slots = (descriptor.inputModes ?? []).flatMap((mode) => mode.slots);
  return !slots.some((slot) => slot.role === 'startFrame' || slot.role === 'endFrame')
    && slots.some((slot) => (
      slot.key === 'imageReferences' || slot.key === 'videoReferences' || slot.key === 'audioReferences'
    ));
}

function normalizeDescriptorSettings(
  descriptor: GenerationModelDescriptor,
  rawSettings: Record<string, unknown>,
  runtimeConfig: GenerationModelOperationalConfig,
  inputs: GenerationModelRuntimeInputs,
): {
  normalizedSettings: Record<string, CatalogPrimitive>;
  fieldErrors: Record<string, string>;
} {
  const normalizedSettings: Record<string, CatalogPrimitive> = {};
  const fieldErrors: Record<string, string> = {};
  const conditionSettings = Object.fromEntries(
    descriptor.controls.map((control) => [
      control.key,
      normalizeControlCandidate(control, rawSettings),
    ]),
  );
  // A value an input mode is gated on is a shape the model takes, whether or not the
  // control lists it; the native draft reads the modes the same way.
  const modeGatedValues = modeGatedSettingValues(descriptor.inputModes);
  for (const control of descriptor.controls) {
    if (!conditionsMatch(control.conditions, conditionSettings, inputs)) continue;
    const rawValue = rawSettings[control.key];
    if (control.type === 'boolean') {
      if (rawValue !== undefined && typeof rawValue !== 'boolean') {
        fieldErrors[control.key] = `${control.label} must be on or off.`;
      }
      normalizedSettings[control.key] = typeof rawValue === 'boolean' ? rawValue : control.defaultValue;
      continue;
    }
    if (control.type === 'integer') {
      const value = rawValue === undefined ? control.defaultValue : rawValue;
      if (typeof value !== 'number'
        || !Number.isFinite(value)
        || value < control.min
        || value > control.max
        || Math.abs((value - control.min) / control.step - Math.round((value - control.min) / control.step)) > 1e-9) {
        fieldErrors[control.key] = `${control.label} must be between ${control.min} and ${control.max}.`;
      } else {
        normalizedSettings[control.key] = value;
      }
      continue;
    }
    const value = rawValue === undefined ? control.defaultValue : rawValue;
    const stringValue = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
    if (!control.options.some((option) => option.value === stringValue)) {
      if (modeGatedValues.get(control.key)?.has(stringValue)) {
        normalizedSettings[control.key] = stringValue;
      } else {
        fieldErrors[control.key] = `${descriptor.displayName} does not support ${control.key} ${String(value)}.`;
      }
    } else {
      normalizedSettings[control.key] = control.normalizedValueType === 'number'
        ? Number(stringValue)
        : stringValue;
    }
  }
  const validationConfig = runtimeConfig.validationConfig;
  const hasReusableReferenceInputs = (
    inputs.counts.videos > 0
    || inputs.counts.audios > 0
    || inputs.counts.preparedAudios > 0
    || inputs.counts.characters > 0
    || Object.entries(inputs.slotCounts).some(([slotKey, count]) => (
      count > 0
      && !['startFrame', 'endFrame', 'characterImage', 'referenceVideo'].includes(slotKey)
    ))
  );
  if (
    rawSettings.referenceMode === undefined
    && hasReusableReferenceInputs
    && (
      (descriptor.inputModes ?? []).some((mode) => (
        mode.conditions?.some((condition) => (
          condition.source === 'setting'
          && condition.key === 'referenceMode'
          && condition.operator === 'equals'
          && condition.value === 'elements'
        ))
      ))
      || takesReferencesAndNoFrame(descriptor)
    )
  ) {
    // V1 clients predate the generic input-mode control. Preserve their
    // reference uploads by selecting the reusable-reference mode from the
    // supplied input facts instead of silently treating them as frame inputs.
    normalizedSettings.referenceMode = 'elements';
  }
  const defaults = validationConfig.normalizedDefaults;
  if (defaults && typeof defaults === 'object' && !Array.isArray(defaults)) {
    for (const [key, value] of Object.entries(defaults)) {
      if (!(key in normalizedSettings)
        && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')) {
        normalizedSettings[key] = value;
      }
    }
  }
  const passthrough = Array.isArray(validationConfig.passthroughSettingKeys)
    ? validationConfig.passthroughSettingKeys
    : [];
  const descriptorControlKeys = new Set(descriptor.controls.map((control) => control.key));
  for (const key of passthrough) {
    if (typeof key !== 'string' || descriptorControlKeys.has(key)) continue;
    const value = rawSettings[key];
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      normalizedSettings[key] = value;
    } else if (!(key in normalizedSettings) && key === 'referenceMode') {
      normalizedSettings[key] = 'frames';
    }
  }
  return { normalizedSettings, fieldErrors };
}

function slotCount(inputs: GenerationModelRuntimeInputs, key: string): number {
  if (key in inputs.slotCounts) return inputs.slotCounts[key] ?? 0;
  return inputs.counts[key as keyof GenerationModelRuntimeInputs['counts']] ?? 0;
}

function descriptorSlotCount(
  inputs: GenerationModelRuntimeInputs,
  key: string,
  settings: Record<string, CatalogPrimitive>,
  namesSlots: boolean,
): number {
  if (key in inputs.slotCounts) return inputs.slotCounts[key] ?? 0;
  // A slot a quote leaves out of the slots it names is empty; only a quote of kind
  // totals has its frames and motion inputs read off them.
  if (namesSlots) return 0;
  if (key === 'startFrame' && settings.referenceMode !== 'elements') {
    return Math.min(1, inputs.counts.images);
  }
  if (key === 'endFrame' && settings.referenceMode !== 'elements') {
    return Math.min(1, Math.max(0, inputs.counts.images - 1));
  }
  if (key === 'characterImage') return inputs.counts.images;
  if (key === 'referenceVideo') return inputs.counts.videos;
  return slotCount(inputs, key);
}

function validateInputMetadata(
  input: GenerationModelQuoteInput,
  fieldErrors: Record<string, string>,
): void {
  for (const [slotKey, metadata] of Object.entries(input.inputMetadata?.slots ?? {})) {
    if (metadata.count !== undefined
      && (typeof metadata.count !== 'number' || !Number.isInteger(metadata.count) || metadata.count < 0)) {
      fieldErrors[slotKey] = `${slotKey} count must be a non-negative integer.`;
    }
    if (metadata.durationsSeconds !== undefined
      && (!Array.isArray(metadata.durationsSeconds)
        || metadata.durationsSeconds.some((duration) => (
          typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0
        )))) {
      fieldErrors[slotKey] = `${slotKey} durations must be non-negative seconds.`;
    }
  }
  const referenceDurations = input.inputMetadata?.referenceVideoDurationsSeconds;
  if (referenceDurations !== undefined
    && (!Array.isArray(referenceDurations)
      || referenceDurations.some((duration) => (
        typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0
      )))) {
    fieldErrors.videos = 'Reference video durations must be non-negative seconds.';
  }
}

function validateDescriptorInputs(
  descriptor: GenerationModelDescriptor,
  settings: Record<string, CatalogPrimitive>,
  inputs: GenerationModelRuntimeInputs,
  input: GenerationModelQuoteInput,
  fieldErrors: Record<string, string>,
): void {
  const namesSlots = quoteNamesItsSlots(input);
  if (descriptor.kind === 'image') {
    const maxImages = descriptor.inputs.imageReferences?.max ?? 0;
    if (inputs.counts.images > maxImages) {
      fieldErrors.references = maxImages > 0
        ? `${descriptor.displayName} supports up to ${maxImages} image references.`
        : `${descriptor.displayName} does not support image references.`;
    }
  }
  const maxVideos = descriptor.inputs.videoReferences?.max ?? 0;
  if (inputs.counts.videos > maxVideos) {
    fieldErrors.videos = maxVideos > 0
      ? `${descriptor.displayName} supports up to ${maxVideos} video references.`
      : `${descriptor.displayName} does not support video references.`;
  }
  const maxAudios = descriptor.inputs.audioReferences?.max ?? 0;
  if (inputs.counts.audios > maxAudios) {
    fieldErrors.audios = maxAudios > 0
      ? `${descriptor.displayName} supports up to ${maxAudios} audio references.`
      : `${descriptor.displayName} does not support audio references.`;
  }
  const maxPreparedAudios = descriptor.inputs.preparedAudioReferences?.max ?? 0;
  if (inputs.counts.preparedAudios > maxPreparedAudios) {
    fieldErrors.preparedAudios = maxPreparedAudios > 0
      ? `${descriptor.displayName} supports up to ${maxPreparedAudios} prepared voice references.`
      : `${descriptor.displayName} does not support prepared voice references.`;
  }
  const maxCharacters = descriptor.inputs.characterReferences?.max ?? 0;
  if (inputs.counts.characters > maxCharacters) {
    fieldErrors.characters = maxCharacters > 0
      ? `${descriptor.displayName} supports up to ${maxCharacters} character references.`
      : `${descriptor.displayName} does not support character references.`;
  }

  const declaredSlots = new Map<string, CatalogInputSlot>();
  const activeSlotKeys = new Set<string>();
  for (const mode of descriptor.inputModes ?? []) {
    for (const slot of mode.slots) declaredSlots.set(slot.key, slot);
    if (!conditionsMatch(mode.conditions, settings, inputs)) continue;
    for (const slot of mode.slots) {
      if (!conditionsMatch(slot.conditions, settings, inputs)) continue;
      activeSlotKeys.add(slot.key);
      const count = descriptorSlotCount(inputs, slot.key, settings, namesSlots);
      if (count < slot.min) fieldErrors[slot.key] = `${slot.label} requires at least ${slot.min}.`;
      if (count > slot.max) fieldErrors[slot.key] = `${slot.label} supports up to ${slot.max}.`;
      const durations = inputs.slotDurationsSeconds[slot.key]
        ?? (slot.key === 'videoReferences' ? inputs.referenceVideoDurationsSeconds : []);
      if (slot.durationMetadata === 'required' && count > 0 && durations.length !== count) {
        fieldErrors[slot.key] = `${slot.label} requires duration metadata for every asset.`;
      }
      if (slot.maxDurationSeconds !== undefined
        && durations.some((duration) => duration > slot.maxDurationSeconds!)) {
        fieldErrors[slot.key] = `${slot.label} assets must be at most ${slot.maxDurationSeconds} seconds each.`;
      }
    }
  }

  for (const [slotKey, metadata] of Object.entries(input.inputMetadata?.slots ?? {})) {
    const suppliedCount = Math.max(
      normalizedCount(metadata.count),
      normalizedDurations(metadata.durationsSeconds).length,
    );
    if (suppliedCount === 0) continue;
    const declaredSlot = declaredSlots.get(slotKey);
    if (!declaredSlot) {
      fieldErrors[slotKey] = `${descriptor.displayName} does not support the ${slotKey} input.`;
    } else if (!activeSlotKeys.has(slotKey)) {
      fieldErrors[slotKey] = `${declaredSlot.label} is unavailable with the selected settings.`;
    }
  }

  for (const constraint of descriptor.inputConstraints ?? []) {
    if (!conditionsMatch(constraint.conditions, settings, inputs)) continue;
    const field = constraint.slotKeys[0] ?? 'inputs';
    if (constraint.type === 'combined-duration') {
      let totalDuration = 0;
      let missingDurationMetadata = false;
      for (const slotKey of constraint.slotKeys) {
        const count = descriptorSlotCount(inputs, slotKey, settings, namesSlots);
        const durations = inputs.slotDurationsSeconds[slotKey]
          ?? (slotKey === 'videoReferences' ? inputs.referenceVideoDurationsSeconds : []);
        if (count > durations.length) missingDurationMetadata = true;
        totalDuration += durations.reduce((sum, duration) => sum + duration, 0);
      }
      if (missingDurationMetadata) {
        fieldErrors[field] = `${declaredSlots.get(field)?.label ?? field} requires duration metadata for every asset.`;
      } else if (totalDuration > constraint.max) {
        fieldErrors[field] = constraint.message;
      }
      continue;
    }
    const total = constraint.type === 'weighted-count'
      ? constraint.slotKeys.reduce((sum, slotKey) => (
          sum + descriptorSlotCount(inputs, slotKey, settings, namesSlots) * (constraint.weights?.[slotKey] ?? 0)
        ), 0)
      : constraint.slotKeys.reduce((sum, slotKey) => (
          sum + descriptorSlotCount(inputs, slotKey, settings, namesSlots)
        ), 0);
    if (total > constraint.max) fieldErrors[field] = constraint.message;
  }
}

function ruleConditions(value: unknown): CatalogCondition[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error('Invalid validation rule conditions.');
  return value as CatalogCondition[];
}

function validationMessage(
  rule: Record<string, unknown>,
  fallback: string,
): string {
  return typeof rule.message === 'string' && rule.message ? rule.message : fallback;
}

function applyValidationRule(
  rule: Record<string, unknown>,
  descriptor: GenerationModelDescriptor,
  settings: Record<string, CatalogPrimitive>,
  inputs: GenerationModelRuntimeInputs,
  fieldErrors: Record<string, string>,
): void {
  if (typeof rule.type !== 'string') throw new Error(`Invalid validation rule for ${descriptor.id}.`);
  const allowed: GenerationModelValidationRuleType[] = [
    'control-options',
    'control-range',
    'max-slot-count',
    'min-slot-count',
    'combined-duration',
    'mutually-exclusive-slots',
    'weighted-slot-count',
    'forbidden-combination',
  ];
  if (!allowed.includes(rule.type as GenerationModelValidationRuleType)) {
    throw new Error(`Unsupported validation rule ${rule.type} for ${descriptor.id}.`);
  }
  const conditions = ruleConditions(rule.conditions);
  if (!conditionsMatch(conditions, settings, inputs)) return;
  const field = typeof rule.field === 'string' ? rule.field : null;
  if (rule.type === 'forbidden-combination') {
    fieldErrors[field ?? 'settings'] = validationMessage(rule, 'This combination of settings is unavailable.');
    return;
  }
  if (rule.type === 'control-options') {
    if (typeof rule.key !== 'string' || !Array.isArray(rule.options)) throw new Error('Invalid control-options rule.');
    if (!rule.options.includes(settings[rule.key])) {
      fieldErrors[field ?? rule.key] = validationMessage(rule, `${rule.key} is unavailable.`);
    }
    return;
  }
  if (rule.type === 'control-range') {
    if (typeof rule.key !== 'string' || typeof rule.min !== 'number' || typeof rule.max !== 'number') {
      throw new Error('Invalid control-range rule.');
    }
    const value = settings[rule.key];
    if (typeof value !== 'number' || value < rule.min || value > rule.max) {
      fieldErrors[field ?? rule.key] = validationMessage(rule, `${rule.key} is outside the supported range.`);
    }
    return;
  }
  if (rule.type === 'max-slot-count' || rule.type === 'min-slot-count') {
    if (typeof rule.slotKey !== 'string') throw new Error(`Invalid ${rule.type} rule.`);
    const limitKey = rule.type === 'max-slot-count' ? 'max' : 'min';
    const limit = rule[limitKey];
    if (typeof limit !== 'number') throw new Error(`Invalid ${rule.type} rule.`);
    const count = slotCount(inputs, rule.slotKey);
    const invalid = rule.type === 'max-slot-count' ? count > limit : count < limit;
    if (invalid) {
      fieldErrors[field ?? rule.slotKey] = validationMessage(
        rule,
        `${descriptor.displayName} requires ${rule.type === 'max-slot-count' ? 'at most' : 'at least'} ${limit} ${rule.slotKey}.`,
      );
    }
    return;
  }
  if (rule.type === 'combined-duration') {
    if (!Array.isArray(rule.slotKeys) || typeof rule.max !== 'number') throw new Error('Invalid combined-duration rule.');
    const slotKeys = rule.slotKeys.filter((key): key is string => typeof key === 'string');
    const total = slotKeys.reduce((sum, key) => (
      sum + (inputs.slotDurationsSeconds[key]
        ?? (key === 'videoReferences' ? inputs.referenceVideoDurationsSeconds : []))
        .reduce((slotSum, duration) => slotSum + duration, 0)
    ), 0);
    if (total > rule.max) {
      fieldErrors[field ?? slotKeys[0] ?? 'inputs'] = validationMessage(rule, `Combined duration may be at most ${rule.max} seconds.`);
    }
    return;
  }
  if (rule.type === 'mutually-exclusive-slots') {
    if (!Array.isArray(rule.slotKeys)) throw new Error('Invalid mutually-exclusive-slots rule.');
    const used = rule.slotKeys.filter((key) => typeof key === 'string' && slotCount(inputs, key) > 0);
    if (used.length > 1) {
      fieldErrors[field ?? 'inputs'] = validationMessage(rule, 'These inputs cannot be combined.');
    }
    return;
  }
  if (rule.type === 'weighted-slot-count') {
    if (!isRecord(rule.weights) || typeof rule.max !== 'number') throw new Error('Invalid weighted-slot-count rule.');
    const total = Object.entries(rule.weights).reduce((sum, [key, weight]) => (
      sum + (typeof weight === 'number' ? slotCount(inputs, key) * weight : 0)
    ), 0);
    if (total > rule.max) {
      fieldErrors[field ?? 'references'] = validationMessage(rule, `Combined inputs may use at most ${rule.max} slots.`);
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function assertValid(fieldErrors: Record<string, string>): void {
  if (Object.keys(fieldErrors).length > 0) {
    throw new CatalogError(
      'Some model settings are no longer available.',
      'INVALID_MODEL_SETTINGS',
      422,
      fieldErrors,
    );
  }
}

export function quoteGenerationModel(
  input: GenerationModelQuoteInput,
  options: {
    catalog?: GenerationModelCatalog;
    operations?: Map<string, GenerationModelOperationalConfig>;
  } = {},
): GenerationModelQuote {
  // The quote engine is an internal server boundary and should validate
  // against the richest descriptor the backend understands. Public v1
  // projection remains a response concern handled by the catalog store.
  const catalog = options.catalog ?? buildGenerationModelCatalog({
    platform: 'web',
    schemaVersion: GENERATION_MODEL_CATALOG_SCHEMA_VERSION,
  });
  if (input.catalogRevision && input.catalogRevision !== catalog.revision) {
    throw new CatalogError(
      'The model catalog has changed. Refresh settings before generating.',
      'CATALOG_CHANGED',
      409,
    );
  }
  const descriptor = catalog.models.find((model) => model.id === input.modelId && model.kind === input.kind);
  if (!descriptor) {
    throw new CatalogError('This model is no longer available.', 'MODEL_UNAVAILABLE', 409);
  }
  const operations = options.operations
    ?? new Map(buildCodeGenerationModelOperations().map((entry) => [entry.modelId, entry]));
  const runtimeConfig = operations.get(input.modelId);
  if (!runtimeConfig || runtimeConfig.kind !== input.kind) {
    throw new Error(`The published operational configuration for ${input.modelId} is unavailable.`);
  }
  const inputs = normalizeGenerationModelInputFacts(input);
  const {
    normalizedSettings,
    fieldErrors,
  } = normalizeDescriptorSettings(descriptor, input.settings ?? {}, runtimeConfig, inputs);
  validateInputMetadata(input, fieldErrors);
  validateDescriptorInputs(descriptor, normalizedSettings, inputs, input, fieldErrors);
  const rules = runtimeConfig.validationConfig.rules;
  if (rules !== undefined && !Array.isArray(rules)) {
    throw new Error(`Invalid validation rules for ${input.modelId}.`);
  }
  for (const rule of rules ?? []) {
    if (!isRecord(rule)) throw new Error(`Invalid validation rule for ${input.modelId}.`);
    applyValidationRule(rule, descriptor, normalizedSettings, inputs, fieldErrors);
  }
  assertValid(fieldErrors);
  return {
    modelId: input.modelId,
    catalogRevision: catalog.revision,
    normalizedSettings,
    costCredits: calculateGenerationModelRuntimeCost(runtimeConfig, normalizedSettings, inputs),
  };
}
