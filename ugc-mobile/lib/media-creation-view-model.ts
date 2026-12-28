import { enhanceSeesReferencePictures, isAdvancedEnhanceWriter, type EnhanceWriterId } from './enhance-writers/enhance-writers';
import type {
  CreatorToolId,
  GenerationElementDescriptor,
  ImageGenerationRequest,
  MotionGenerationRequest,
  PromptEnhancementRequest,
  PromptEnhancementWarning,
  RemixMediaAssetDescriptor,
  RemixResolvedAsset,
  RemixResolvedImageElement,
  RemixResolvedSubject,
  RemixSourceBundle,
  VideoGenerationRequest,
  VideoMultiPromptInput,
} from './types';
import { nameSaysNothing } from './media-file-names';
import { heldLengthNote, lengthHeldUnderMinimum, lengthReading } from './model-catalog/protocol';
import { readSeedanceAssetCollections, type SeedanceAssetMetadata } from './model-catalog/seedance-assets';
import {
  openRemixInputSlots,
  parseRemixInputSlotsForTool,
  readRemixSlotMentions,
  REMIX_INPUT_SLOT_TOOL_ROLES,
  remixInputSlotsByPlace,
  remixInputSlotsNotice,
  remixSlotAnsweringHandles,
  remixSlotFillNaming,
  unfilledRemixSlotsMessage,
  unplacedRemixSlotsMessage,
  WITHHELD_INPUTS_RESTORE_ISSUE,
  withRemixSlotEnhancerReferences,
  type RemixInputSlot,
  type RemixInputSlotRole,
  type RemixSlotPlaceOptions,
} from './remix-input-slots/remix-input-slots';

export const IMAGE_MODELS = {
  'nano-banana-2-lite': {
    id: 'nano-banana-2-lite',
    displayName: 'Nano Banana 2 Lite',
    description: 'Fast 1K generation and edits for high-volume creative iteration.',
    badge: 'Fast',
    maxImages: 10,
    supportsGoogleSearch: false,
    supportsOutputFormat: false,
    aspectRatios: ['auto', '1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9'],
    resolutions: ['1K'],
    outputFormats: ['jpg'],
  },
  'nano-banana-2': {
    id: 'nano-banana-2',
    displayName: 'Nano Banana 2.0',
    description: 'Versatile image generation with Google Search grounding.',
    badge: 'Recommended',
    maxImages: 14,
    supportsGoogleSearch: true,
    supportsOutputFormat: true,
    aspectRatios: ['auto', '1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9'],
    resolutions: ['1K', '2K', '4K'],
    outputFormats: ['jpg', 'png'],
  },
  'nano-banana-pro': {
    id: 'nano-banana-pro',
    displayName: 'Nano Banana Pro',
    description: 'High-fidelity generation with multi-image references.',
    badge: 'Pro',
    maxImages: 8,
    supportsGoogleSearch: false,
    supportsOutputFormat: true,
    aspectRatios: ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', 'auto'],
    resolutions: ['1K', '2K', '4K'],
    outputFormats: ['jpg', 'png'],
  },
  'gpt-image-2': {
    id: 'gpt-image-2',
    displayName: 'GPT Image 2',
    description: 'ChatGPT image generation with fast high-quality edits.',
    badge: 'New',
    maxImages: 16,
    supportsGoogleSearch: false,
    supportsOutputFormat: false,
    aspectRatios: ['auto', '1:1', '5:4', '9:16', '21:9', '16:9', '4:3', '3:2', '4:5', '3:4', '2:3'],
    resolutions: ['1K', '2K', '4K'],
    outputFormats: ['jpg'],
  },
  'seedream-5-pro': {
    id: 'seedream-5-pro',
    displayName: 'Seedream 5 Pro',
    description: 'Production-ready portraits, products, typography, and precise edits.',
    badge: 'Creator',
    maxImages: 10,
    supportsGoogleSearch: false,
    supportsOutputFormat: true,
    aspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16', '2:3', '3:2', '21:9'],
    resolutions: ['1K', '2K'],
    outputFormats: ['jpg', 'png'],
  },
  'seedream-5-lite': { id: 'seedream-5-lite', displayName: 'Seedream 5 Lite', description: 'Fast, low-cost generation and editing up to 3K.', badge: 'Value', maxImages: 14, supportsGoogleSearch: false, supportsOutputFormat: true, aspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16', '2:3', '3:2', '21:9'], resolutions: ['2K', '3K'], outputFormats: ['jpg', 'png'] },
  'wan-2.7-image': { id: 'wan-2.7-image', displayName: 'Wan 2.7 Image', description: 'Affordable generation and editing with up to nine references.', badge: 'Value', maxImages: 9, supportsGoogleSearch: false, supportsOutputFormat: false, aspectRatios: ['auto'], resolutions: ['1K', '2K'], outputFormats: ['jpg'] },
  'wan-2.7-image-pro': { id: 'wan-2.7-image-pro', displayName: 'Wan 2.7 Image Pro', description: 'High-fidelity Wan generation and editing with optional 4K output.', badge: 'Pro', maxImages: 9, supportsGoogleSearch: false, supportsOutputFormat: false, aspectRatios: ['auto'], resolutions: ['1K', '2K', '4K'], outputFormats: ['jpg'] },
  'imagen-4-fast': { id: 'imagen-4-fast', displayName: 'Imagen 4 Fast', description: 'Fast Google image generation.', badge: 'Fast', maxImages: 0, supportsGoogleSearch: false, supportsOutputFormat: false, aspectRatios: ['auto', '1:1', '16:9', '9:16', '3:4', '4:3'], resolutions: ['1K'], outputFormats: ['jpg'] },
  'imagen-4': { id: 'imagen-4', displayName: 'Imagen 4', description: 'Balanced Google image generation.', badge: 'Quality', maxImages: 0, supportsGoogleSearch: false, supportsOutputFormat: false, aspectRatios: ['auto', '1:1', '16:9', '9:16', '3:4', '4:3'], resolutions: ['1K'], outputFormats: ['jpg'] },
  'imagen-4-ultra': { id: 'imagen-4-ultra', displayName: 'Imagen 4 Ultra', description: 'Highest-quality Imagen 4 output.', badge: 'Ultra', maxImages: 0, supportsGoogleSearch: false, supportsOutputFormat: false, aspectRatios: ['auto', '1:1', '16:9', '9:16', '3:4', '4:3'], resolutions: ['1K'], outputFormats: ['jpg'] },
  'ideogram-v3': { id: 'ideogram-v3', displayName: 'Ideogram V3', description: 'Typography, logos, posters, and image remixing.', badge: 'Design', maxImages: 1, supportsGoogleSearch: false, supportsOutputFormat: false, aspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16'], resolutions: ['1K'], outputFormats: ['jpg'] },
  'flux-2-pro': {
    id: 'flux-2-pro',
    displayName: 'FLUX.2 Pro',
    description: 'Photoreal product work with strong multi-reference consistency.',
    badge: 'Studio',
    maxImages: 8,
    supportsGoogleSearch: false,
    supportsOutputFormat: false,
    aspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3'],
    resolutions: ['1K', '2K'],
    outputFormats: ['jpg'],
  },
  'z-image': {
    id: 'z-image',
    displayName: 'Z-Image',
    description: 'Low-cost photoreal generation for drafts and rapid exploration.',
    badge: 'Economy',
    maxImages: 0,
    supportsGoogleSearch: false,
    supportsOutputFormat: false,
    aspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16'],
    resolutions: ['1K'],
    outputFormats: ['jpg'],
  },
  'grok-imagine-image': {
    id: 'grok-imagine-image',
    displayName: 'Grok Imagine',
    description: 'xAI image generation and edits with multi-output results.',
    badge: 'New',
    maxImages: 1,
    supportsGoogleSearch: false,
    supportsOutputFormat: false,
    aspectRatios: ['3:2', '2:3', '1:1', '9:16', '16:9'],
    resolutions: ['1K'],
    outputFormats: ['jpg'],
  },
} as const;

export const VIDEO_MODELS = {
  'kling-3.0-video': {
    id: 'kling-3.0-video',
    displayName: 'Kling 3.0 Cinematic',
    description: 'Single-shot and multi-shot cinematic generation.',
    supportsMultiShot: true,
    supportsSound: true,
    supportsFixedLens: false,
    aspectRatios: ['16:9', '9:16', '1:1'],
    durations: [5, 10],
    singleShotDurationRange: { min: 3, max: 15, default: 5 },
    resolutions: [],
    modeOptions: [
      { value: 'std', label: 'Standard (720p)' },
      { value: 'pro', label: 'Pro (1080p)' },
      { value: '4K', label: '4K' },
    ],
  },
  'kling-3.0-turbo': {
    id: 'kling-3.0-turbo',
    displayName: 'Kling 3 Turbo',
    description: 'Fast text-to-video or single-frame animation.',
    supportsMultiShot: false,
    supportsSound: false,
    supportsFixedLens: false,
    aspectRatios: ['16:9', '9:16', '1:1'],
    durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    singleShotDurationRange: { min: 3, max: 15, default: 5 },
    resolutions: ['720p', '1080p'],
    modeOptions: [],
  },
  'seedance-1.5-pro': {
    id: 'seedance-1.5-pro',
    displayName: 'Seedance 1.5 Pro',
    description: 'Resolution, duration, image reference, and audio controls.',
    supportsMultiShot: false,
    supportsSound: true,
    supportsFixedLens: true,
    aspectRatios: ['1:1', '21:9', '4:3', '3:4', '16:9', '9:16'],
    durations: [4, 8, 12],
    resolutions: ['480p', '720p', '1080p'],
    modeOptions: [],
  },
  'seedance-2': {
    id: 'seedance-2',
    displayName: 'Seedance 2',
    description: 'Multimodal references, generated audio, and output up to 4K.',
    supportsMultiShot: false,
    supportsSound: true,
    supportsFixedLens: false,
    aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    singleShotDurationRange: { min: 4, max: 15, default: 15 },
    resolutions: ['480p', '720p', '1080p', '4k'],
    modeOptions: [],
  },
  'seedance-2-fast': {
    id: 'seedance-2-fast',
    displayName: 'Seedance 2 Fast',
    description: 'Faster Seedance with image, video, and audio references.',
    supportsMultiShot: false,
    supportsSound: true,
    supportsFixedLens: false,
    aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    singleShotDurationRange: { min: 4, max: 15, default: 15 },
    resolutions: ['480p', '720p'],
    modeOptions: [],
  },
  'seedance-2-mini': {
    id: 'seedance-2-mini',
    displayName: 'Seedance 2 Mini',
    description: 'Lower-cost Seedance with multimodal references and generated audio.',
    supportsMultiShot: false,
    supportsSound: true,
    supportsFixedLens: false,
    aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    singleShotDurationRange: { min: 4, max: 15, default: 5 },
    resolutions: ['480p', '720p'],
    modeOptions: [],
  },
  'wan-2.7': {
    id: 'wan-2.7',
    displayName: 'Wan 2.7',
    description: 'Text, frame, and multimodal reference-to-video generation.',
    supportsMultiShot: false,
    supportsSound: false,
    supportsFixedLens: false,
    aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    durations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    singleShotDurationRange: { min: 2, max: 15, default: 5 },
    resolutions: ['720p', '1080p'],
    modeOptions: [],
  },
  'happyhorse-1.1': { id: 'happyhorse-1.1', displayName: 'HappyHorse 1.1', description: 'Text, image, and multi-reference video generation.', supportsMultiShot: false, supportsSound: false, supportsFixedLens: false, aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '4:5', '5:4', '21:9', '9:21'], durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], singleShotDurationRange: { min: 3, max: 15, default: 5 }, resolutions: ['720p', '1080p'], modeOptions: [] },
  'gemini-omni-video': { id: 'gemini-omni-video', displayName: 'Gemini Omni Video', description: 'Video creation from text, images, or one reference clip.', supportsMultiShot: false, supportsSound: false, supportsFixedLens: false, aspectRatios: ['16:9', '9:16'], durations: [4, 6, 8, 10], resolutions: ['720p', '1080p', '4k'], modeOptions: [] },
  'hailuo-2.3': {
    id: 'hailuo-2.3',
    displayName: 'Hailuo 2.3',
    description: 'Image-to-video generation in Standard and Pro modes.',
    supportsMultiShot: false,
    supportsSound: false,
    supportsFixedLens: false,
    aspectRatios: ['Auto'],
    durations: [6, 10],
    resolutions: ['768P', '1080P'],
    modeOptions: [
      { value: 'standard', label: 'Standard' },
      { value: 'pro', label: 'Pro' },
    ],
  },
  'veo-3.1': {
    id: 'veo-3.1',
    displayName: 'Veo 3.1',
    description: 'Google-class video generation with native audio.',
    supportsMultiShot: false,
    supportsSound: false,
    supportsFixedLens: false,
    aspectRatios: ['16:9', '9:16', 'Auto'],
    durations: [8],
    resolutions: ['720p', '1080p', '4k'],
    // Lite alone, as the web's code catalog (src/lib/models.ts) and the published catalog since
    // veo-lite-only-20261214: Kie ended veo3_fast and veo3 on 2026-12-09, and the start refuses
    // them. This table answers only until the catalog's descriptor arrives, and a draft that kept
    // a retired tier opens here on Lite (applyModelDefaults), never on a tier the start refuses.
    modeOptions: [
      { value: 'veo3_lite', label: 'Lite' },
    ],
  },
  'grok-imagine-video': {
    id: 'grok-imagine-video',
    displayName: 'Grok Imagine Video',
    description: 'xAI video generation with normal and fun modes.',
    supportsMultiShot: false,
    supportsSound: false,
    supportsFixedLens: false,
    aspectRatios: ['2:3', '3:2', '1:1', '9:16', '16:9'],
    durations: [6, 10, 15, 30],
    singleShotDurationRange: { min: 6, max: 30, default: 6 },
    resolutions: ['480p', '720p'],
    modeOptions: [
      { value: 'normal', label: 'Normal' },
      { value: 'fun', label: 'Fun' },
    ],
  },
} as const;

export const MOTION_MODELS = {
  'kling-2.6': {
    id: 'kling-2.6',
    displayName: 'Kling 2.6',
    description: 'Reliable motion transfer with smooth animation.',
    badge: 'Stable',
    maxDuration: 30,
    characterOrientations: ['video', 'image'],
    resolutions: ['720p', '1080p'],
  },
  'kling-3.0': {
    id: 'kling-3.0',
    displayName: 'Kling 3.0',
    description: 'Enhanced fidelity and motion accuracy.',
    badge: 'New',
    maxDuration: 30,
    characterOrientations: ['video', 'image'],
    resolutions: ['720p', '1080p'],
  },
} as const;

/**
 * Model ids are supplied by the published generation catalog. Keep the
 * bundled registries below only as a compatibility fallback for creation
 * surfaces that have not moved to catalog descriptors yet.
 */
export type ImageModelId = string;
export type VideoModelId = string;
export type MotionModelId = string;
export type ImageResolution = '1K' | '2K' | '3K' | '4K';
export type ImageOutputFormat = 'jpg' | 'png';
export type ImageQualityMode = 'standard' | 'turbo' | 'balanced' | 'quality';
export type MotionResolution = '720p' | '1080p';
/**
 * The shape of a video run's visual inputs: frames, reusable references, or named
 * subjects. Read off what is attached (`videoDraftReferenceMode`), never chosen.
 */
export type ReferenceMode = 'frames' | 'elements' | 'subjects';
export type MediaKind = 'image' | 'video' | 'audio';
export type CatalogDraftPrimitive = string | number | boolean;

export interface CatalogDraftInputAsset {
  id: string;
  kind: MediaKind | 'character' | 'prepared-voice';
  url?: string | null;
  storagePath?: string | null;
  fileName?: string | null;
  displayName?: string | null;
  handle?: string | null;
  durationSeconds?: number | null;
  sourceGenerationId?: string | null;
  /** The reference's prepared Seedance asset, when it has one; a run sends the id beside the link. */
  seedanceAsset?: SeedanceAssetMetadata | null;
}

export type CatalogDraftInputSlots = Record<string, CatalogDraftInputAsset[]>;

export interface CatalogBackedDraftFields {
  catalogRevision?: string | null;
  catalogSettings?: Record<string, CatalogDraftPrimitive>;
  catalogInputSlots?: CatalogDraftInputSlots;
}

export interface RemixSlotDraftFields {
  /**
   * A remix's empty slots: what it holds in place of the inputs its creator kept to themselves
   * (owner, 2026-11-03; `lib/remix-input-slots`). They are not media: never sent, quoted or
   * counted as an input, and each is drawn as an empty box until the remixer fills it with their
   * own (`fillRemixInputSlot`). Saved with a remix session, as the box's progress is the
   * remixer's. Absent from every other draft, and from remix sessions saved before slots existed.
   */
  inputSlots?: RemixInputSlot[];
  /**
   * The remixer put the slots' notice away (2026-11-03): it stays away for the rest of the remix
   * session, a resume included, though a box stays empty (`remixDraftSlotsNotice`). The boxes, and a
   * mention of one, are as they were. Only `true` is kept; never sent, quoted or described in a run.
   */
  inputSlotsNoticeDismissed?: boolean;
  /**
   * The remix source could not read the inputs it keeps back (`WITHHELD_INPUTS_RESTORE_ISSUE`, 2026-11-03
   * re-review): it named no slot, and the session is a failed restore, read again on every later visit
   * (`needsRemixReferenceRecovery`) until a read names its slots and brings back its copies. Saved with a
   * remix session; only `true` is kept, and nothing of it is sent, quoted or described in a run.
   */
  inputSlotsUnread?: boolean;
}

export interface UploadedMediaInput {
  signedUrl: string;
  storagePath: string;
  mimeType: string;
  fileName: string;
  kind?: MediaKind;
  durationSeconds?: number | null;
  sizeBytes?: number | null;
}

export interface MediaDraft {
  id: string;
  kind: MediaKind;
  url: string;
  storagePath?: string | null;
  mimeType?: string | null;
  fileName: string;
  displayName: string;
  handle?: string;
  /**
   * The handle was made up by the app (`withClipHandles`, `withTrackHandles`), not given by the creator
   * or kept by a source: a remix's recovery may still give the clip or the track its source's handle in
   * its place. Saved with the draft, so a later visit can tell it apart too; cleared once the creator
   * renames it or a recovery settles it against the source.
   */
  handleStandIn?: boolean;
  durationSeconds?: number | null;
  sizeBytes?: number | null;
  sourceGenerationId?: string | null;
  /**
   * What the Seedance 2 family had prepared for this file with the provider
   * (an asset id a run sends in place of the link). Absent or null on a
   * reference never prepared, and on drafts saved by builds without it.
   */
  seedanceAsset?: SeedanceAssetMetadata | null;
}

export interface ImageCreationDraft extends CatalogBackedDraftFields, RemixSlotDraftFields {
  tool: 'image';
  model: ImageModelId;
  prompt: string;
  aspectRatio: string;
  resolution: ImageResolution;
  qualityMode: ImageQualityMode;
  outputFormat: ImageOutputFormat;
  googleSearch: boolean;
  references: MediaDraft[];
  sourceGenerationId?: string | null;
}

export interface VideoShotDraft {
  id: string;
  prompt: string;
  duration: number;
}

/**
 * A named subject: several pictures of one person or thing that the provider fuses
 * into one identity, mentioned in the prompt as @handle. Its pictures travel in the
 * catalog's `subjectImages` slot, each carrying the subject's handle and name, which
 * is how the server groups them back into a subject.
 */
export interface SubjectDraft {
  id: string;
  displayName: string;
  handle: string;
  images: MediaDraft[];
}

export interface VideoCreationDraft extends CatalogBackedDraftFields, RemixSlotDraftFields {
  tool: 'video';
  model: VideoModelId;
  prompt: string;
  isMultiShot: boolean;
  multiPrompts: VideoShotDraft[];
  references: MediaDraft[];
  referenceVideos: MediaDraft[];
  referenceAudios: MediaDraft[];
  /** Absent on drafts saved by builds that had no subjects; read through `videoSubjects`. */
  subjects?: SubjectDraft[];
  preparedAudioIds: string[];
  characterIds: string[];
  startFrame: MediaDraft | null;
  endFrame: MediaDraft | null;
  mode: string;
  aspectRatio: string;
  sound: boolean;
  duration: number;
  resolution: string;
  fixedLens: boolean;
  referenceMode: ReferenceMode;
  sourceGenerationId?: string | null;
}

export interface MotionCreationDraft extends CatalogBackedDraftFields, RemixSlotDraftFields {
  tool: 'motion';
  model: MotionModelId;
  prompt: string;
  characterImage: MediaDraft | null;
  referenceVideo: MediaDraft | null;
  characterOrientation: 'video' | 'image';
  mode: MotionResolution;
  duration: number;
  sourceGenerationId?: string | null;
}

export type CreationDraft = ImageCreationDraft | VideoCreationDraft | MotionCreationDraft;

export interface CreationValidationResult {
  errors: string[];
  warnings: PromptEnhancementWarning[];
  cost: number;
  canGenerate: boolean;
}

export type CreationReadinessState = 'ready' | 'warning' | 'neutral';

export interface CreationReadinessItem {
  id: 'prompt' | 'media' | 'settings' | 'cost';
  label: string;
  body: string;
  state: CreationReadinessState;
}

export type CreationReadinessCostStatus = 'ready' | 'pending' | 'unavailable';

export interface CreationSectionSummary {
  essentials: string;
  references: string;
  advanced: string;
}

export type CreationSectionId = 'prompt' | 'essentials' | 'references' | 'advanced' | 'generate';

export interface VisibleGenerationCheckMessages {
  message: string | null;
  errors: string[];
  warnings: PromptEnhancementWarning[];
}

export const REMIX_RESTORE_WARNING_MESSAGE = 'Some source media could not be restored automatically, so you may need to re-add a few references.';

// The pattern the server reads a prompt's mentions with (src/lib/image-elements.ts).
// The workspaces cannot import from each other, so this is a copy, and a test in
// __tests__/media-creation-view-model.test.ts holds the two to the same pattern.
const HANDLE_PATTERN = /(^|[^\w])(@[a-z0-9_]+)(?=$|[^\w])/g;

function createDraftId(prefix: string, seed: string) {
  const normalized = seed.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
  return `${prefix}-${normalized || Math.random().toString(36).slice(2, 8)}-${Date.now().toString(36)}`;
}

function toHandleBase(value: string) {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return normalized.length > 0 ? normalized : 'element';
}

function normalizeDisplayName(value: string | undefined, fallback: string) {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : fallback;
}

function buildElementHandle(displayName: string, usedHandles: Set<string>, fallbackIndex: number) {
  const base = toHandleBase(displayName);
  let handle = `@${base}`;
  if (!usedHandles.has(handle)) {
    usedHandles.add(handle);
    return handle;
  }

  let suffix = Math.max(2, fallbackIndex);
  while (usedHandles.has(`@${base}_${suffix}`)) {
    suffix += 1;
  }
  handle = `@${base}_${suffix}`;
  usedHandles.add(handle);
  return handle;
}

/** A handle a prompt can mention, by the rule the server keeps and hands one by (`isValidElementHandle`), or null. */
function mentionableHandle(value: string | null | undefined): string | null {
  const handle = value?.trim();
  return handle && /^@[a-z0-9_]+$/.test(handle) ? handle : null;
}

function normalizeExistingHandle(value: string | undefined, usedHandles: Set<string>) {
  const handle = mentionableHandle(value);
  if (!handle || usedHandles.has(handle)) {
    return null;
  }
  usedHandles.add(handle);
  return handle;
}

/**
 * The handles a prompt mentions: each one once, in the order they come. A handle
 * is lower case and stands apart from the words around it, so "@Nike" and the
 * "@example" of an address are text. Whatever checks a prompt's mentions reads
 * them with this, so that it agrees with the server.
 */
export function extractPromptHandles(prompt: string): string[] {
  const handles = new Set<string>();
  prompt.replace(HANDLE_PATTERN, (_match, _prefix, handle: string) => {
    handles.add(handle);
    return _match;
  });
  return Array.from(handles);
}

function unknownPromptHandles(prompt: string, validHandles: string[]) {
  const valid = new Set(validHandles);
  return extractPromptHandles(prompt).filter((handle) => !valid.has(handle));
}

function formatList(values: readonly string[]) {
  return values.join(', ');
}

function asStringList(values: readonly unknown[]) {
  return values as readonly string[];
}

function asNumberList(values: readonly unknown[]) {
  return values as readonly number[];
}

function isImageModelId(value: string): value is ImageModelId {
  return value in IMAGE_MODELS;
}

function isVideoModelId(value: string): value is VideoModelId {
  return value in VIDEO_MODELS;
}

function isMotionModelId(value: string): value is MotionModelId {
  return value in MOTION_MODELS;
}

type BundledImageModel = (typeof IMAGE_MODELS)[keyof typeof IMAGE_MODELS];
type BundledVideoModel = (typeof VIDEO_MODELS)[keyof typeof VIDEO_MODELS];
type BundledMotionModel = (typeof MOTION_MODELS)[keyof typeof MOTION_MODELS];

function bundledImageModel(model: string): BundledImageModel {
  return IMAGE_MODELS[model as keyof typeof IMAGE_MODELS] ?? IMAGE_MODELS['nano-banana-2'];
}

function bundledVideoModel(model: string): BundledVideoModel {
  return VIDEO_MODELS[model as keyof typeof VIDEO_MODELS] ?? VIDEO_MODELS['kling-3.0-video'];
}

function bundledMotionModel(model: string): BundledMotionModel {
  return MOTION_MODELS[model as keyof typeof MOTION_MODELS] ?? MOTION_MODELS['kling-3.0'];
}

export function isSeedance2Family(model: VideoModelId) {
  return model === 'seedance-2' || model === 'seedance-2-fast' || model === 'seedance-2-mini';
}

export function supportsMultimodalVideoReferences(model: VideoModelId) {
  return isSeedance2Family(model) || model === 'wan-2.7' || model === 'gemini-omni-video';
}

export function defaultVideoMode(model: VideoModelId) {
  const modes = bundledVideoModel(model).modeOptions;
  return modes[0]?.value ?? (model === 'seedance-1.5-pro' ? 'standard' : 'std');
}

function getVideoDurationRange(model: VideoModelId) {
  const config = bundledVideoModel(model);
  return 'singleShotDurationRange' in config ? config.singleShotDurationRange : null;
}

export function getDefaultVideoDuration(model: VideoModelId) {
  return getVideoDurationRange(model)?.default ?? bundledVideoModel(model).durations[0];
}

export function isValidVideoDuration(model: VideoModelId, duration: number) {
  const range = getVideoDurationRange(model);
  if (range) {
    return duration >= range.min && duration <= range.max;
  }
  return asNumberList(bundledVideoModel(model).durations).includes(duration);
}

export function getImageResolutionOptions(model: ImageModelId, aspectRatio: string): readonly ImageResolution[] {
  if (model === 'grok-imagine-image') return ['1K'];
  if (model !== 'gpt-image-2') return bundledImageModel(model).resolutions;
  // Kie renders 5:4 and 4:5 at 1K only, like `auto`; mirrors the web helper.
  if (aspectRatio === 'auto' || aspectRatio === '5:4' || aspectRatio === '4:5') return ['1K'];
  if (aspectRatio === '1:1') return ['1K', '2K'];
  return bundledImageModel(model).resolutions;
}

function namedReferences(references: MediaDraft[]): MediaDraft[] {
  const used = new Set<string>();
  return references.map((reference, index) => {
    const displayName = normalizeDisplayName(reference.displayName, `Element ${index + 1}`);
    const existingHandle = normalizeExistingHandle(reference.handle, used);
    return {
      ...reference,
      displayName,
      handle: existingHandle ?? buildElementHandle(displayName, used, index + 1),
    };
  });
}

function preparedVideoAudioIds(draft: VideoCreationDraft): string[] {
  return Array.isArray(draft.preparedAudioIds) ? draft.preparedAudioIds : [];
}

function preparedVideoCharacterIds(draft: VideoCreationDraft): string[] {
  return Array.isArray(draft.characterIds) ? draft.characterIds : [];
}

function mediaAssetDescriptor(media: MediaDraft | null): RemixMediaAssetDescriptor | null {
  if (!media) return null;
  return {
    url: media.url,
    kind: media.kind,
    label: media.displayName,
    storagePath: media.storagePath ?? null,
    sourceGenerationId: media.sourceGenerationId ?? null,
    mediaType: media.kind,
    fileName: media.fileName,
  };
}

function elementDescriptors(references: MediaDraft[]): GenerationElementDescriptor[] {
  return namedReferences(references).map((reference) => ({
    id: reference.id,
    displayName: reference.displayName,
    handle: reference.handle ?? buildElementHandle(reference.displayName, new Set(), 1),
    storagePath: reference.storagePath ?? null,
    sourceGenerationId: reference.sourceGenerationId ?? null,
  }));
}

export function createMediaDraftFromUpload(
  upload: UploadedMediaInput,
  options: {
    displayName?: string;
    kind?: MediaKind;
    sourceGenerationId?: string | null;
  } = {}
): MediaDraft {
  const kind = options.kind ?? upload.kind ?? (upload.mimeType.startsWith('video/') ? 'video' : upload.mimeType.startsWith('audio/') ? 'audio' : 'image');
  const displayName = normalizeDisplayName(
    options.displayName,
    upload.fileName.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ') || `${kind} reference`
  );

  return {
    id: createDraftId(kind, upload.storagePath || upload.fileName),
    kind,
    url: upload.signedUrl,
    storagePath: upload.storagePath,
    mimeType: upload.mimeType,
    fileName: upload.fileName,
    displayName,
    handle: kind === 'image' ? `@${toHandleBase(displayName)}` : undefined,
    durationSeconds: upload.durationSeconds ?? null,
    sizeBytes: upload.sizeBytes ?? null,
    sourceGenerationId: options.sourceGenerationId ?? null,
  };
}

type Mentionable = Pick<MediaDraft, 'displayName' | 'handle'>;

/**
 * A name by place ("Subject 3"): the first place from `from` on that nothing in `held` answers to, by
 * its name or by its @mention, so the name on a tile and the mention it inserts stay one. A remix can
 * bring a picture back as "@reference_2" under another name.
 */
export function placeName(word: string, from: number, held: ReadonlyArray<Mentionable>): string {
  const taken = new Set(held.flatMap((media) => [toHandleBase(media.displayName), ...(media.handle ? [media.handle.slice(1)] : [])]));
  let place = from;
  while (taken.has(toHandleBase(`${word} ${place}`))) place += 1;
  return `${word} ${place}`;
}

/**
 * Picked pictures, named for the draft they join. A picture keeps the name its file gives it; one whose
 * file name says nothing (`nameSaysNothing`: a media id, a UUID, the time a pick with no name is uploaded
 * under) is named by its place among the draft's references ("Reference 3" for the
 * third), the number the server's legend gives it ("attached reference image 3"), and passes over a
 * place that another reference, `others` (a video's clips and subjects) or a picture picked with it
 * already answers to.
 */
export function nameUnnamedReferences(
  added: MediaDraft[],
  references: ReadonlyArray<Mentionable>,
  others: ReadonlyArray<Mentionable> = [],
): MediaDraft[] {
  const named = added.filter((media) => !nameSaysNothing(media.displayName));
  return added.reduce<MediaDraft[]>((result, media, index) => [
    ...result,
    named.includes(media)
      ? media
      : renameMediaDraft(media, placeName('Reference', references.length + index + 1, [...references, ...others, ...named, ...result])),
  ], []);
}

function stringSetting(settings: Record<string, unknown>, key: string) {
  const value = settings[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function booleanSetting(settings: Record<string, unknown>, key: string) {
  const value = settings[key];
  return typeof value === 'boolean' ? value : null;
}

function numberSetting(settings: Record<string, unknown>, key: string) {
  const value = settings[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function isImageResolution(value: string | null): value is ImageResolution {
  return value === '1K' || value === '2K' || value === '3K' || value === '4K';
}

function isImageOutputFormat(value: string | null): value is ImageOutputFormat {
  return value === 'jpg' || value === 'png';
}

function isImageQualityMode(value: string | null): value is ImageQualityMode {
  return value === 'standard' || value === 'turbo' || value === 'balanced' || value === 'quality';
}

function isReferenceMode(value: string | null): value is ReferenceMode {
  return value === 'frames' || value === 'elements' || value === 'subjects';
}

/** The named subjects a video draft holds; a draft saved before subjects existed holds none. */
export function videoSubjects(draft: VideoCreationDraft): SubjectDraft[] {
  return Array.isArray(draft.subjects) ? draft.subjects : [];
}

/** The @handles a draft's subjects answer to, for mention suggestions and the unknown-mention check. */
export function subjectHandles(draft: VideoCreationDraft): string[] {
  return videoSubjects(draft).map((subject) => subject.handle);
}

function isMotionResolution(value: string | null): value is MotionResolution {
  return value === '720p' || value === '1080p';
}

function isMotionCharacterOrientation(value: string | null): value is MotionCreationDraft['characterOrientation'] {
  return value === 'video' || value === 'image';
}

function extensionForKind(kind: MediaKind) {
  if (kind === 'video') return 'mp4';
  if (kind === 'audio') return 'mp3';
  return 'png';
}

function mimeTypeForKind(kind: MediaKind) {
  if (kind === 'video') return 'video/mp4';
  if (kind === 'audio') return 'audio/mpeg';
  return 'image/png';
}

function fileNameFromPath(storagePath?: string | null) {
  const fileName = storagePath?.split('/').filter(Boolean).at(-1);
  return fileName && fileName.length > 0 ? fileName : null;
}

function fileNameFromLabel(label: string, kind: MediaKind) {
  const base = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || `${kind}-reference`;
  return `${base}.${extensionForKind(kind)}`;
}

function remixAssetFileName(
  asset: Pick<RemixResolvedAsset, 'storagePath' | 'label' | 'kind'>,
  fallbackDisplayName: string
) {
  return fileNameFromPath(asset.storagePath) ?? fileNameFromLabel(asset.label ?? fallbackDisplayName, asset.kind);
}

function remixImageElementFileName(element: RemixResolvedImageElement, fallbackDisplayName: string) {
  return fileNameFromPath(element.storagePath) ?? fileNameFromLabel(fallbackDisplayName, 'image');
}

function createMediaDraftFromRemixAsset(
  asset: RemixResolvedAsset | null | undefined,
  fallbackDisplayName: string
): MediaDraft | null {
  return asset?.url ? mediaDraftFromRemixAsset({ ...asset, url: asset.url }, fallbackDisplayName) : null;
}

/** A remix source's asset, which has a link, as a draft's media, under the name the run kept or else `fallbackDisplayName`. */
export function mediaDraftFromRemixAsset(
  asset: RemixResolvedAsset & { url: string },
  fallbackDisplayName: string
): MediaDraft {
  const displayName = normalizeDisplayName(asset.label ?? undefined, fallbackDisplayName);
  const draft = createMediaDraftFromUpload(
    {
      signedUrl: asset.url,
      storagePath: asset.storagePath ?? '',
      mimeType: mimeTypeForKind(asset.kind),
      fileName: remixAssetFileName(asset, displayName),
      kind: asset.kind,
      // A model that prices by reference seconds refuses a clip of unknown length.
      durationSeconds: asset.durationSeconds ?? null,
    },
    {
      displayName,
      kind: asset.kind,
      sourceGenerationId: asset.sourceGenerationId ?? null,
    }
  );
  // A clip or a track comes back under the handle the run's prompt mentions it by, where the run kept
  // one: its name cannot give it back, since the app names every clip alike and a run whose first clip
  // was taken away mentions @reference_video_2 and @reference_video_3.
  const keptHandle = asset.kind === 'image' ? null : mentionableHandle(asset.handle);

  return {
    ...draft,
    handle: keptHandle ?? draft.handle,
    storagePath: asset.storagePath ?? null,
    sourceGenerationId: asset.sourceGenerationId ?? null,
  };
}

function createMediaDraftFromRemixImageElement(
  element: RemixResolvedImageElement,
  index: number
): MediaDraft | null {
  if (!element.url) return null;
  const displayName = normalizeDisplayName(element.displayName, `Image reference ${index + 1}`);
  const draft = createMediaDraftFromUpload(
    {
      signedUrl: element.url,
      storagePath: element.storagePath ?? '',
      mimeType: 'image/png',
      fileName: remixImageElementFileName(element, displayName),
      kind: 'image',
    },
    {
      displayName,
      kind: 'image',
      sourceGenerationId: element.sourceGenerationId ?? null,
    }
  );

  return {
    ...draft,
    id: element.id || draft.id,
    displayName,
    handle: element.handle || draft.handle,
    storagePath: element.storagePath ?? null,
    sourceGenerationId: element.sourceGenerationId ?? null,
  };
}

/**
 * `prepared`: what the run had registered with the provider for each item, by the
 * same index (`workflowSettings.seedanceAssets`). Paired before an item without a
 * link is skipped, so a gap in the restored list never shifts an asset onto the
 * wrong reference.
 */
function hydrateRemixImageElements(
  elements: RemixResolvedImageElement[] | undefined,
  prepared?: Array<SeedanceAssetMetadata | null>,
) {
  let skipped = 0;
  const drafts = (elements ?? []).flatMap((element, index) => {
    const draft = createMediaDraftFromRemixImageElement(element, index);
    if (!draft) skipped += 1;
    return draft ? [withPreparedSeedanceAsset(draft, prepared?.[index])] : [];
  });
  return { drafts, skipped };
}

function hydrateRemixAssets(
  assets: RemixResolvedAsset[] | undefined,
  labelPrefix: string,
  prepared?: Array<SeedanceAssetMetadata | null>,
) {
  let skipped = 0;
  const drafts = (assets ?? []).flatMap((asset, index) => {
    const draft = createMediaDraftFromRemixAsset(asset, `${labelPrefix} ${index + 1}`);
    if (!draft) skipped += 1;
    return draft ? [withPreparedSeedanceAsset(draft, prepared?.[index])] : [];
  });
  return { drafts, skipped };
}

function withPreparedSeedanceAsset(draft: MediaDraft, asset: SeedanceAssetMetadata | null | undefined): MediaDraft {
  return asset ? { ...draft, seedanceAsset: asset } : draft;
}

/**
 * A run's named subjects, each with the pictures that came back. A picture without a
 * link is skipped and counted, as a plain reference's is; a subject left with none is
 * dropped whole, since a handle with nothing behind it has nothing to restore.
 */
function hydrateRemixSubjects(subjects: RemixResolvedSubject[] | undefined) {
  let skipped = 0;
  const drafts = (subjects ?? []).flatMap((subject, subjectIndex): SubjectDraft[] => {
    if (typeof subject.handle !== 'string' || !subject.handle.startsWith('@')) return [];
    const images = (subject.images ?? []).flatMap((asset, index) => {
      const draft = createMediaDraftFromRemixAsset(asset, `${subject.displayName || subject.handle.slice(1)} ${index + 1}`);
      if (!draft) skipped += 1;
      return draft ? [{ ...draft, handle: subject.handle }] : [];
    });
    if (images.length === 0) return [];
    return [{
      id: `subject-${subjectIndex + 1}-${subject.handle.slice(1)}`,
      displayName: subject.displayName || subject.handle.slice(1),
      handle: subject.handle,
      images,
    }];
  });
  return { drafts, skipped };
}

function hydrateOptionalRemixAsset(
  asset: RemixResolvedAsset | null | undefined,
  fallbackDisplayName: string
) {
  if (!asset) return { draft: null, skipped: 0 };
  const draft = createMediaDraftFromRemixAsset(asset, fallbackDisplayName);
  return { draft, skipped: draft ? 0 : 1 };
}

function hydrateVideoMultiPrompts(value: unknown): VideoShotDraft[] | null {
  if (!Array.isArray(value)) return null;
  const shots = value.flatMap((item, index) => {
    if (!item || typeof item !== 'object') return [];
    const shot = item as Partial<VideoShotDraft>;
    if (typeof shot.prompt !== 'string') return [];
    return [{
      id: typeof shot.id === 'string' && shot.id.trim() ? shot.id : `shot-${index + 1}`,
      prompt: shot.prompt,
      duration: typeof shot.duration === 'number' && Number.isFinite(shot.duration) ? shot.duration : 5,
    }];
  });
  return shots.length > 0 ? shots : null;
}

/**
 * A reference under a new name, with the @handle made from it. A picture always has one; a clip or a
 * track has one while it holds one, or where `takesHandle` says the model takes it by one. Rename runs at
 * every keystroke, and a name is most often emptied on the way to a new one, so an empty name leaves the
 * handle as it was: gone with the name, it took the words' mentions of it along for good.
 */
export function renameMediaDraft(media: MediaDraft, displayName: string, takesHandle = false): MediaDraft {
  const nextDisplayName = displayName.trim();
  if (!nextDisplayName) return { ...media, displayName: '' };
  const named = media.kind === 'image' || takesHandle || Boolean(media.handle);
  const renamed: MediaDraft = {
    ...media,
    displayName: nextDisplayName,
    handle: named ? `@${toHandleBase(nextDisplayName)}` : undefined,
  };
  // A handle made from the name the creator gives is theirs, and no recovery replaces it.
  delete renamed.handleStandIn;
  return renamed;
}

/**
 * Swaps a reference's media in place while keeping its identity: the draft id
 * (list keys and the open details sheet stay on the same entry), the display
 * name, and the handle — an @mention already written into the prompt keeps
 * pointing at the same slot, now backed by the new file.
 */
/** A handle made from a name that no reference or subject in the draft holds yet. */
function uniqueHandle(displayName: string, takenHandles: readonly string[]) {
  const base = toHandleBase(displayName) || 'subject';
  const taken = new Set(takenHandles);
  let handle = `@${base}`;
  let suffix = 2;
  while (taken.has(handle)) {
    handle = `@${base}_${suffix}`;
    suffix += 1;
  }
  return handle;
}

/** The @handles a list of media holds. */
function mediaHandles(media: readonly MediaDraft[]): string[] {
  return media.flatMap((item) => (item.handle ? [item.handle] : []));
}

/** Every @handle a video draft's pictures, clips, tracks and subjects answer to. */
export function videoDraftHandles(draft: VideoCreationDraft): string[] {
  return [
    ...mediaHandles([...draft.references, ...draft.referenceVideos, ...draft.referenceAudios]),
    ...subjectHandles(draft),
  ];
}

/** The handles a video draft's words mention: its prompt's and its shots', whichever is on screen. */
export function videoDraftMentionedHandles(draft: VideoCreationDraft): Set<string> {
  return new Set([draft.prompt, ...draft.multiPrompts.map((shot) => shot.prompt)].flatMap(extractPromptHandles));
}

/**
 * `media`, a video draft's clips or its tracks, each under an @handle. One keeps a valid handle that
 * nothing in `held` nor an item before it answers to; the rest, those that reached the draft without one
 * of their own (carried over from a model that takes none, restored from a run that kept none), get one
 * made from their name ("@reference_video", "@reference_video_2"), past every handle the draft answers
 * to and every one its words mention, and marked as made up (`handleStandIn`). A handle made here is one
 * no words mention yet, so they stay as they are, and a mention nothing answers to (a remix's, whose clip
 * has not been given its handle back) is not taken over by a clip it may never have meant. The same
 * list comes back when each already has a handle of its own.
 */
function withHandlesOfTheirOwn(draft: VideoCreationDraft, media: MediaDraft[], held: readonly string[]): MediaDraft[] {
  const kept = new Set(held);
  const keeps = media.map((item) => normalizeExistingHandle(item.handle, kept) !== null);
  if (keeps.every(Boolean)) return media;
  const taken = new Set([...videoDraftHandles(draft), ...videoDraftMentionedHandles(draft)]);
  return media.map((item, index) => (keeps[index]
    ? item
    : { ...item, handle: buildElementHandle(item.displayName, taken, 2), handleStandIn: true }));
}

/**
 * A video draft's clips, each under an @handle (`withHandlesOfTheirOwn`), for a model that takes them by
 * one: Kling 3.0's video elements, which its run leaves out without one, and any model whose catalog slot
 * names clips. Where two answer to one handle, a picture or a subject keeps it. A clip the creator adds
 * or renames is named by `withCreatorMediaHandle`.
 */
export function withClipHandles(draft: VideoCreationDraft): MediaDraft[] {
  return withHandlesOfTheirOwn(draft, draft.referenceVideos, [...mediaHandles(draft.references), ...subjectHandles(draft)]);
}

/**
 * A video draft's tracks, each under an @handle, as its clips are (`withClipHandles`), for a model whose
 * catalog slot names tracks. Where a track and a clip answer to one handle, the clip keeps it, as the
 * server reads the run.
 */
export function withTrackHandles(draft: VideoCreationDraft): MediaDraft[] {
  return withHandlesOfTheirOwn(draft, draft.referenceAudios, [
    ...mediaHandles([...draft.references, ...draft.referenceVideos]),
    ...subjectHandles(draft),
  ]);
}

/** The words a run on this draft reads: a story's shots, or its one prompt. */
function runWords(draft: VideoCreationDraft): string {
  return draft.isMultiShot ? JSON.stringify(draft.multiPrompts.map((shot) => shot.prompt)) : draft.prompt;
}

/**
 * A remix's draft as merged with what the creator changed while its source was read, with one reference
 * under each handle. A field they changed (`changed`) is theirs whole and the rest are the source's, so its
 * pictures, clips, tracks and subjects can be of either side, while one prompt names them all from one set.
 * The side whose words the run reads keeps a handle both sides hold, whatever kind its reference is, and
 * the other side's takes one made from its name, past every handle held or mentioned. Told by kind alone,
 * the source's picture kept "@dance" from the clip the creator's own words meant (2026-12-28 review). The
 * same draft comes back when nothing is shared, and for a tool with one kind of reference.
 */
export function withRemixSidesNamed<T extends CreationDraft>(merged: T, source: CreationDraft, changed: ReadonlySet<string>): T {
  const draft: CreationDraft = merged;
  if (draft.tool !== 'video' || source.tool !== 'video') return merged;
  const creatorsWordsStay = runWords(draft) !== runWords(source);
  const keeps = (field: string) => changed.has(field) === creatorsWordsStay;
  const lists: Array<[field: string, items: ReadonlyArray<MediaDraft | SubjectDraft>]> = [
    ['references', draft.references],
    ['referenceVideos', draft.referenceVideos],
    ['referenceAudios', draft.referenceAudios],
    ['subjects', videoSubjects(draft)],
  ];
  const held = new Set(lists.flatMap(([field, items]) => (keeps(field) ? items.map((item) => item.handle) : [])));
  const taken = new Set([...videoDraftHandles(draft), ...videoDraftMentionedHandles(draft)]);
  const givesWay = (item: MediaDraft | SubjectDraft) => Boolean(item.handle) && held.has(item.handle);
  const named = lists.flatMap(([field, items]) => (keeps(field) || !items.some(givesWay) ? [] : [[field, items.map((item) => {
    if (!givesWay(item)) return item;
    const handle = buildElementHandle(item.displayName, taken, 2);
    return 'images' in item ? { ...item, handle, images: item.images.map((image) => ({ ...image, handle })) } : { ...item, handle };
  })]]));
  return named.length > 0 ? { ...merged, ...Object.fromEntries(named) } : merged;
}

/**
 * A clip or a track the creator adds or renames, under the handle made from its name past every handle
 * the draft's pictures, clips, tracks and subjects answer to (its own aside). A handle the words mention
 * that nothing answers to is free for it, as it is for a picture: what the creator adds is most likely
 * the one they mean (re-added after a restore left one out, or mentioned before it was picked). Not while
 * a clip or a track waits for its handle back (a stand-in a remix's recovery may still replace): those
 * mentions may be its. The handle is the creator's, so it carries no stand-in mark.
 */
export function withCreatorMediaHandle(draft: VideoCreationDraft, media: MediaDraft): MediaDraft {
  const others = (held: readonly MediaDraft[]) => held.filter((item) => item.id !== media.id);
  const besideIt = { ...draft, referenceVideos: others(draft.referenceVideos), referenceAudios: others(draft.referenceAudios) };
  const own = [...draft.referenceVideos, ...draft.referenceAudios].find((held) => held.id === media.id)?.handle;
  const waiting = [...besideIt.referenceVideos, ...besideIt.referenceAudios].some((held) => held.handleStandIn);
  const taken = new Set([
    ...videoDraftHandles(besideIt),
    ...(waiting ? [...videoDraftMentionedHandles(draft)].filter((handle) => handle !== own) : []),
  ]);
  const named: MediaDraft = { ...media, handle: buildElementHandle(media.displayName, taken, 2) };
  delete named.handleStandIn;
  return named;
}

/**
 * A named subject from the pictures just picked. Its pictures take the subject's
 * handle, which is how the catalog slot carries them, and the subject's own id so a
 * tile can open it.
 */
export function createSubjectDraft(
  images: MediaDraft[],
  displayName: string,
  takenHandles: readonly string[],
): SubjectDraft {
  const name = displayName.trim() || 'Subject';
  const handle = uniqueHandle(name, takenHandles);
  return {
    id: createDraftId('subject', `${handle}:${images.map((image) => image.id).join(',')}`),
    displayName: name,
    handle,
    images: images.map((image) => ({ ...image, handle })),
  };
}

/** Renames a subject; its handle follows the name, as a reference's does, and stays unique. */
export function renameSubjectDraft(
  subject: SubjectDraft,
  displayName: string,
  takenHandles: readonly string[],
): SubjectDraft {
  const name = displayName.trim();
  if (!name) return subject;
  const handle = uniqueHandle(name, takenHandles.filter((handle) => handle !== subject.handle));
  return {
    ...subject,
    displayName: name,
    handle,
    images: subject.images.map((image) => ({ ...image, handle })),
  };
}

/**
 * A subject as a reference tile sees it: its first picture, under the subject's own
 * id, name and handle. The details sheet and the mention suggestions take references;
 * a subject wearing this shape goes through them unchanged.
 */
export function subjectAsReference(subject: SubjectDraft): MediaDraft {
  const [first] = subject.images;
  return {
    ...(first ?? { kind: 'image' as const, url: '', fileName: subject.displayName }),
    id: subject.id,
    displayName: subject.displayName,
    handle: subject.handle,
  };
}

export function replaceMediaDraftMedia(media: MediaDraft, upload: UploadedMediaInput): MediaDraft {
  return {
    ...media,
    url: upload.signedUrl,
    storagePath: upload.storagePath,
    mimeType: upload.mimeType,
    fileName: upload.fileName,
    durationSeconds: upload.durationSeconds ?? null,
    sizeBytes: upload.sizeBytes ?? null,
    // The swapped-in file is a fresh upload, not a copy of a generation.
    sourceGenerationId: null,
    // And a file the provider has not seen: an asset prepared from the old one would send the old picture.
    seedanceAsset: null,
  };
}

/** One empty list for every draft without slots, so a composer handed it sees no change from render to render. */
const NO_REMIX_INPUT_SLOTS: readonly RemixInputSlot[] = Object.freeze([]);

/** Every slot a draft holds, waited on or not (`unfilledRemixInputSlots`); none on a draft that never had any. */
export function remixDraftInputSlots(draft: CreationDraft): readonly RemixInputSlot[] {
  return Array.isArray(draft.inputSlots) ? draft.inputSlots : NO_REMIX_INPUT_SLOTS;
}

/**
 * What a draft holds that can answer a box's handle, by kind, as the shared rule reads it
 * (`remixSlotAnsweringHandles`, the web's too): its pictures, subjects, clips and tracks. A frame's or a
 * motion input's handle is none a prompt names; their slots are filled by their place (`remixSlotPlaceTaken`).
 */
function heldDraftHandles(draft: CreationDraft) {
  if (draft.tool === 'motion') return {};
  const handlesOf = (media: readonly MediaDraft[]) => media.map((item) => item.handle);
  return draft.tool === 'image'
    ? { pictures: handlesOf(draft.references) }
    : {
        pictures: handlesOf(draft.references),
        subjects: subjectHandles(draft),
        clips: handlesOf(draft.referenceVideos),
        tracks: handlesOf(draft.referenceAudios),
      };
}

/** Whether the one place a slot stands for holds something: a frame, or a motion run's character or clip. */
function remixSlotPlaceTaken(draft: CreationDraft, role: RemixInputSlotRole): boolean {
  if (draft.tool === 'video' && (role === 'start_frame' || role === 'end_frame')) {
    return Boolean(role === 'start_frame' ? draft.startFrame : draft.endFrame);
  }
  if (draft.tool === 'motion' && (role === 'character_image' || role === 'motion_reference_video')) {
    return Boolean(role === 'character_image' ? draft.characterImage : draft.referenceVideo);
  }
  return false;
}

/**
 * The slots a draft still waits on, each drawn as an empty box where its input goes, in the run's
 * order. A slot leaves when it is filled through its box (`fillRemixInputSlot`), and is not waited
 * on while something the draft holds answers to its handle (a picture added and named so; a clip or a
 * track only on a model that takes it under a handle, `options`: the web's rule too,
 * `remixSlotAnsweringHandles` and `openRemixInputSlots`) or its one place holds something put there
 * another way (the source's own result, as the motion clip).
 */
export function unfilledRemixInputSlots(draft: CreationDraft, options: RemixSlotPlaceOptions = {}): readonly RemixInputSlot[] {
  const slots = remixDraftInputSlots(draft);
  if (slots.length === 0) return slots;
  return openRemixInputSlots(slots, remixSlotAnsweringHandles(heldDraftHandles(draft), options))
    .filter((slot) => !remixSlotPlaceTaken(draft, slot.role));
}

/**
 * Where a draft's model has a place for a remix's empty slots: the roles its creator draws a box for
 * (`catalogRemixSlotRoles` in lib/generation-model-draft), whether its clips answer to a handle (a clip
 * the prompt names has no place where they do not), and the model's name for the words that say a box
 * has none (`catalogRemixSlotPlacement`).
 */
export interface RemixSlotPlacement extends RemixSlotPlaceOptions {
  roles: ReadonlySet<RemixInputSlotRole>;
  modelName: string;
}

/**
 * The slots a draft waits on that its model has a place for (`roles` and `options`, as
 * `remixInputSlotPlaced` reads them), each drawn as an empty box. One without a place is drawn nowhere
 * until a switch back to a model that has one, where it is drawn as it was left; null roles, before the
 * model is in, draw every one.
 */
export function placedRemixInputSlots(
  draft: CreationDraft,
  roles: ReadonlySet<RemixInputSlotRole> | null,
  options: RemixSlotPlaceOptions = {},
): RemixInputSlot[] {
  return remixInputSlotsByPlace(unfilledRemixInputSlots(draft, options), roles, options).placed;
}

/**
 * What a prompt's unknown mentions hold a run with. A mention of an empty slot's handle asks for the
 * remixer's own input in its box (`unfilledRemixSlotsMessage`), or, where the chosen model has no place
 * for the slot (`placement`), says so (`unplacedRemixSlotsMessage`): the run cannot start with either.
 * Any other keeps the unknown-mention line, which is the server's own refusal. Without a placement
 * every slot has its box, as on a draft whose model is not known.
 */
export function promptMentionErrors(unknown: readonly string[], draft: CreationDraft, placement?: RemixSlotPlacement): string[] {
  const slots = remixInputSlotsByPlace(unfilledRemixInputSlots(draft, placement ?? {}), placement?.roles ?? null, placement ?? {});
  const mentions = readRemixSlotMentions(unknown, slots);
  const slotMessage = unfilledRemixSlotsMessage(mentions.waiting);
  const unplacedMessage = unplacedRemixSlotsMessage(mentions.unplaced, placement?.modelName);
  return [
    ...(mentions.other.length > 0 ? [`Unknown element mention${mentions.other.length === 1 ? '' : 's'}: ${mentions.other.join(', ')}`] : []),
    ...(slotMessage ? [slotMessage] : []),
    ...(unplacedMessage ? [unplacedMessage] : []),
  ];
}

/**
 * The line over a remix whose creator kept inputs to themselves: how many boxes its model draws
 * (`placedRemixInputSlots`), until the remixer puts it away for the rest of the remix
 * (`dismissRemixSlotsNotice`), which a box nobody mentions may never need. Null with no box to fill.
 */
export function remixDraftSlotsNotice(
  draft: CreationDraft,
  roles: ReadonlySet<RemixInputSlotRole> | null,
  options: RemixSlotPlaceOptions = {},
): string | null {
  if (draft.inputSlotsNoticeDismissed === true) return null;
  return remixInputSlotsNotice(placedRemixInputSlots(draft, roles, options).length);
}

/** The draft with its slots' notice put away for the rest of the remix session; its boxes are as they were. */
export function dismissRemixSlotsNotice<T extends CreationDraft>(draft: T): T {
  return draft.inputSlotsNoticeDismissed === true ? draft : { ...draft, inputSlotsNoticeDismissed: true };
}

/** The slot's handle while nothing else answers to it, or else one made from `name` past every handle taken. */
function remixSlotFillHandle(slot: RemixInputSlot, name: string, taken: readonly string[]): string {
  return slot.handle && !taken.includes(slot.handle) ? slot.handle : uniqueHandle(name, taken);
}

/**
 * The draft with the remixer's own media in a slot's place, and without the slot, so its box
 * leaves. The media is named for the slot as both creators name a fill (`remixSlotFillNaming`): for
 * the handle the prompt mentions the slot by, which it takes and the mention then finds, or else for
 * the slot ("Start frame", "Reference image 2"). A subject is made of every picture that arrived;
 * any other slot takes the first. `namesClips` and `namesTracks` say the draft's model takes that kind
 * under a handle, where one whose slot has none is named as one the creator adds is. The same draft
 * when the slot has gone already, nothing arrived, or the creator has no place for the slot.
 */
export function fillRemixInputSlot<T extends CreationDraft>(
  current: T,
  slotId: string,
  arrived: readonly MediaDraft[],
  options: { namesClips?: boolean; namesTracks?: boolean } = {},
): T {
  const draft: CreationDraft = current;
  const slots = remixDraftInputSlots(draft);
  const slot = slots.find((candidate) => candidate.id === slotId);
  const [first] = arrived;
  if (!slot || !first || !REMIX_INPUT_SLOT_TOOL_ROLES[draft.tool].includes(slot.role)) return current;
  const inputSlots = slots.filter((candidate) => candidate.id !== slotId);
  const name = remixSlotFillNaming(slot).displayName;
  const filled = (next: CreationDraft) => next as T;
  // Named as a rename names it: a picture takes the handle made from the name, a clip or a track one it held.
  const renamed = renameMediaDraft(first, name);
  const withSlotHandle: MediaDraft = slot.handle ? { ...renamed, handle: slot.handle } : renamed;

  if (draft.tool === 'image') {
    const taken = draft.references.flatMap((media) => (media.handle ? [media.handle] : []));
    return filled({ ...draft, references: [...draft.references, { ...renamed, handle: remixSlotFillHandle(slot, name, taken) }], inputSlots });
  }
  if (draft.tool === 'motion') {
    return filled(slot.role === 'character_image'
      ? { ...draft, characterImage: withSlotHandle, inputSlots }
      // The run's length follows its clip, as a clip picked in the slot's box sets it.
      : { ...draft, referenceVideo: withSlotHandle, duration: Math.ceil(first.durationSeconds ?? draft.duration), inputSlots });
  }
  const taken = videoDraftHandles(draft);
  switch (slot.role) {
    case 'start_frame':
      // Wan 2.7 takes a start frame beside its references; anywhere else a frame makes a frames run.
      return filled({ ...draft, startFrame: withSlotHandle, referenceMode: draft.model === 'wan-2.7' && draft.referenceMode === 'elements' ? 'elements' : 'frames', inputSlots });
    case 'end_frame':
      return filled({ ...draft, endFrame: withSlotHandle, referenceMode: 'frames', inputSlots });
    case 'reference_image':
      return filled({ ...draft, references: [...draft.references, { ...renamed, handle: remixSlotFillHandle(slot, name, taken) }], referenceMode: 'elements', inputSlots });
    case 'reference_video':
    case 'reference_audio': {
      const isClip = slot.role === 'reference_video';
      const media = slot.handle && !taken.includes(slot.handle)
        ? withSlotHandle
        : (isClip ? options.namesClips : options.namesTracks) ? withCreatorMediaHandle(draft, renamed) : renamed;
      return filled(isClip
        ? { ...draft, referenceVideos: [...draft.referenceVideos, media], inputSlots }
        : { ...draft, referenceAudios: [...draft.referenceAudios, media], inputSlots });
    }
    default: {
      const subject = createSubjectDraft([...arrived], name, taken);
      const handle = remixSlotFillHandle(slot, name, taken);
      return filled({
        ...draft,
        subjects: [...videoSubjects(draft), { ...subject, handle, images: subject.images.map((image) => ({ ...image, handle })) }],
        inputSlots,
      });
    }
  }
}

/**
 * The draft with a remix source's empty slots for its creator, and none it held before; and where the
 * source could not read the inputs it keeps back, none, and the session marked so (`inputSlotsUnread`),
 * so a later visit reads it again.
 */
function withRemixSourceSlots<T extends CreationDraft>(draft: T, bundle: RemixSourceBundle): T {
  const slots = parseRemixInputSlotsForTool(draft.tool, bundle.inputSlots);
  const unread = (bundle.restoreIssues ?? []).includes(WITHHELD_INPUTS_RESTORE_ISSUE);
  const next = { ...draft };
  delete next.inputSlots;
  delete next.inputSlotsUnread;
  if (slots.length > 0) next.inputSlots = slots;
  if (unread) next.inputSlotsUnread = true;
  return next;
}

/**
 * A blank draft on the bundled stand-in (Kling 3.0 for video and motion, whatever the catalog's
 * default): the base a remix restores its source into, and the skeleton of the opening. A creator
 * opens on `createOpeningCreationDraft` (lib/generation-model-draft), the catalog default, instead.
 */
export function createDefaultCreationDraft(tool: 'image'): ImageCreationDraft;
export function createDefaultCreationDraft(tool: 'video'): VideoCreationDraft;
export function createDefaultCreationDraft(tool: 'motion'): MotionCreationDraft;
export function createDefaultCreationDraft(tool: CreatorToolId): CreationDraft;
export function createDefaultCreationDraft(tool: CreatorToolId): CreationDraft {
  if (tool === 'image') {
    return {
      tool,
      model: 'nano-banana-2',
      prompt: '',
      aspectRatio: '4:5',
      resolution: '1K',
      qualityMode: 'standard',
      outputFormat: 'jpg',
      googleSearch: false,
      references: [],
      sourceGenerationId: null,
      catalogRevision: null,
      catalogSettings: {},
    };
  }

  if (tool === 'video') {
    return {
      tool,
      model: 'kling-3.0-video',
      prompt: '',
      isMultiShot: false,
      multiPrompts: [
        { id: 'shot-1', prompt: '', duration: 5 },
        { id: 'shot-2', prompt: '', duration: 5 },
      ],
      references: [],
      referenceVideos: [],
      referenceAudios: [],
      subjects: [],
      preparedAudioIds: [],
      characterIds: [],
      startFrame: null,
      endFrame: null,
      mode: 'std',
      aspectRatio: '9:16',
      sound: false,
      duration: 5,
      resolution: '720p',
      fixedLens: false,
      referenceMode: 'frames',
      sourceGenerationId: null,
      catalogRevision: null,
      catalogSettings: {},
    };
  }

  return {
    tool,
    model: 'kling-3.0',
    prompt: '',
    characterImage: null,
    referenceVideo: null,
    characterOrientation: 'video',
    mode: '720p',
    duration: 10,
    sourceGenerationId: null,
    catalogRevision: null,
    catalogSettings: {},
  };
}

type RemixHydrationResult<T extends CreationDraft> = {
  draft: T;
  warning: string | null;
};

export type RemixHydrationOptions = {
  /**
   * Hold restored media and settings to the bundled registry's entry for the draft's model
   * (default true). The catalog path passes false: it restores into a placeholder model and
   * then applies the published descriptor's own limits. The default video placeholder,
   * kling-3.0-video, accepts no reusable references, so capping first emptied every one.
   */
  capToBundledModel?: boolean;
};

function remixRestoreWarning(restoreIssues: readonly string[] | undefined, skippedCount: number) {
  return (restoreIssues?.length ?? 0) > 0 || skippedCount > 0 ? REMIX_RESTORE_WARNING_MESSAGE : null;
}

function hydrateImageDraftFromRemixSource(
  baseDraft: ImageCreationDraft,
  bundle: RemixSourceBundle,
  { capToBundledModel = true }: RemixHydrationOptions = {},
): RemixHydrationResult<ImageCreationDraft> {
  const settings = bundle.workflowSettings ?? {};
  const modelSetting = stringSetting(settings, 'model');
  const model = modelSetting && isImageModelId(modelSetting) ? modelSetting : baseDraft.model;
  const config = bundledImageModel(model);
  const restoredReferences = hydrateRemixImageElements(bundle.inputs.image?.elements);

  // Beside the references it restores, an empty slot for each one its creator kept to themselves.
  let nextDraft: ImageCreationDraft = withRemixSourceSlots({
    ...baseDraft,
    model,
    prompt: bundle.generation.prompt,
    references: restoredReferences.drafts,
    sourceGenerationId: bundle.generation.id,
  }, bundle);

  const aspectRatio = stringSetting(settings, 'aspectRatio');
  if (aspectRatio && asStringList(config.aspectRatios).includes(aspectRatio)) {
    nextDraft = { ...nextDraft, aspectRatio };
  }

  const resolution = stringSetting(settings, 'resolution');
  if (isImageResolution(resolution) && getImageResolutionOptions(model, nextDraft.aspectRatio).includes(resolution)) {
    nextDraft = { ...nextDraft, resolution };
  }

  const qualityMode = stringSetting(settings, 'qualityMode');
  if (isImageQualityMode(qualityMode)) {
    nextDraft = { ...nextDraft, qualityMode };
  }

  const outputFormat = stringSetting(settings, 'outputFormat');
  if (isImageOutputFormat(outputFormat) && config.supportsOutputFormat && asStringList(config.outputFormats).includes(outputFormat)) {
    nextDraft = { ...nextDraft, outputFormat };
  }

  const googleSearch = booleanSetting(settings, 'googleSearch');
  if (typeof googleSearch === 'boolean' && config.supportsGoogleSearch) {
    nextDraft = { ...nextDraft, googleSearch };
  }

  if (!capToBundledModel) {
    return { draft: nextDraft, warning: remixRestoreWarning(bundle.restoreIssues, restoredReferences.skipped) };
  }

  const normalizedDraft = applyModelDefaults(nextDraft) as ImageCreationDraft;
  const droppedReferences = Math.max(0, nextDraft.references.length - normalizedDraft.references.length);

  return {
    draft: normalizedDraft,
    warning: remixRestoreWarning(bundle.restoreIssues, restoredReferences.skipped + droppedReferences),
  };
}

function hydrateVideoDraftFromRemixSource(
  baseDraft: VideoCreationDraft,
  bundle: RemixSourceBundle,
  { capToBundledModel = true }: RemixHydrationOptions = {},
): RemixHydrationResult<VideoCreationDraft> {
  const settings = bundle.workflowSettings ?? {};
  const modelSetting = stringSetting(settings, 'model');
  const model = modelSetting && isVideoModelId(modelSetting) ? modelSetting : baseDraft.model;
  const config = bundledVideoModel(model);
  const videoInputs = bundle.inputs.video;
  // The assets the run prepared with Seedance, restored beside the references they
  // were made from so the remix sends the same ids instead of registering the files again.
  const preparedAssets = readSeedanceAssetCollections(settings.seedanceAssets);
  const restoredElements = hydrateRemixImageElements(videoInputs?.elements, preparedAssets?.images);
  const restoredStartFrame = hydrateOptionalRemixAsset(videoInputs?.startFrame, 'Start Frame');
  const restoredEndFrame = hydrateOptionalRemixAsset(videoInputs?.endFrame, 'End Frame');
  const restoredReferenceVideos = hydrateRemixAssets(videoInputs?.referenceVideos, 'Video reference', preparedAssets?.videos);
  const restoredReferenceAudios = hydrateRemixAssets(videoInputs?.referenceAudios, 'Audio reference', preparedAssets?.audios);
  const restoredSubjects = hydrateRemixSubjects(videoInputs?.subjects);
  const mode = stringSetting(settings, 'mode');
  const isMultiShot = booleanSetting(settings, 'isMultiShot');
  const multiPrompts = hydrateVideoMultiPrompts(settings.multiPrompts);
  const referenceModeSetting = isReferenceMode(stringSetting(settings, 'referenceMode'))
    ? stringSetting(settings, 'referenceMode') as ReferenceMode
    : null;
  // A run that kept subjects is a subjects run, whatever its settings recorded: the
  // bundle's own mode never names subjects, as the server reads them off the slot.
  const referenceMode: ReferenceMode = restoredSubjects.drafts.length > 0
    ? 'subjects'
    : videoInputs?.referenceMode ?? referenceModeSetting ?? (
      restoredElements.drafts.length > 0 ? 'elements' : baseDraft.referenceMode
    );

  let nextDraft: VideoCreationDraft = withRemixSourceSlots({
    ...baseDraft,
    model,
    prompt: bundle.generation.prompt,
    references: restoredElements.drafts,
    referenceVideos: restoredReferenceVideos.drafts,
    referenceAudios: restoredReferenceAudios.drafts,
    subjects: restoredSubjects.drafts,
    preparedAudioIds: Array.isArray(settings.preparedAudioIds) ? settings.preparedAudioIds.filter((value): value is string => typeof value === 'string' && Boolean(value.trim())).slice(0, 3) : [],
    characterIds: Array.isArray(settings.characterIds) ? settings.characterIds.filter((value): value is string => typeof value === 'string' && Boolean(value.trim())).slice(0, 3) : [],
    startFrame: restoredStartFrame.draft,
    endFrame: restoredEndFrame.draft,
    referenceMode,
    sourceGenerationId: bundle.generation.id,
  }, bundle);

  if (typeof isMultiShot === 'boolean') {
    nextDraft = { ...nextDraft, isMultiShot };
  }
  if (multiPrompts) {
    nextDraft = { ...nextDraft, isMultiShot: true, multiPrompts };
  }

  if (mode) {
    nextDraft = {
      ...nextDraft,
      mode: config.modeOptions.length === 0 || config.modeOptions.some((option) => option.value === mode)
        ? mode
        : nextDraft.mode,
    };
  }

  const aspectRatio = stringSetting(settings, 'aspectRatio');
  if (aspectRatio && asStringList(config.aspectRatios).includes(aspectRatio)) {
    nextDraft = { ...nextDraft, aspectRatio };
  }

  const duration = numberSetting(settings, 'duration');
  if (typeof duration === 'number' && (model === 'veo-3.1' || isValidVideoDuration(model, duration))) {
    nextDraft = { ...nextDraft, duration };
  }

  const resolution = stringSetting(settings, 'resolution');
  if (resolution && (config.resolutions.length === 0 || asStringList(config.resolutions).includes(resolution))) {
    nextDraft = { ...nextDraft, resolution };
  }

  const sound = booleanSetting(settings, 'sound');
  if (typeof sound === 'boolean' && config.supportsSound) {
    nextDraft = { ...nextDraft, sound };
  }

  const fixedLens = booleanSetting(settings, 'fixedLens');
  if (typeof fixedLens === 'boolean' && config.supportsFixedLens) {
    nextDraft = { ...nextDraft, fixedLens };
  }

  const unresolved = restoredElements.skipped
    + restoredStartFrame.skipped
    + restoredEndFrame.skipped
    + restoredReferenceVideos.skipped
    + restoredReferenceAudios.skipped;
  if (!capToBundledModel) {
    return { draft: nextDraft, warning: remixRestoreWarning(bundle.restoreIssues, unresolved) };
  }

  const normalizedDraft = applyModelDefaults(nextDraft) as VideoCreationDraft;
  const droppedReferences = Math.max(0, nextDraft.references.length - normalizedDraft.references.length)
    + Math.max(0, nextDraft.referenceVideos.length - normalizedDraft.referenceVideos.length)
    + Math.max(0, nextDraft.referenceAudios.length - normalizedDraft.referenceAudios.length);
  const skipped = unresolved + droppedReferences;

  return {
    draft: normalizedDraft,
    warning: remixRestoreWarning(bundle.restoreIssues, skipped),
  };
}

function hydrateMotionDraftFromRemixSource(
  baseDraft: MotionCreationDraft,
  bundle: RemixSourceBundle,
  { capToBundledModel = true }: RemixHydrationOptions = {},
): RemixHydrationResult<MotionCreationDraft> {
  const settings = bundle.workflowSettings ?? {};
  const modelSetting = stringSetting(settings, 'model');
  const model = modelSetting && isMotionModelId(modelSetting) ? modelSetting : baseDraft.model;
  const motionInputs = bundle.inputs.motion;
  const restoredCharacterImage = hydrateOptionalRemixAsset(motionInputs?.characterImage, 'Character Image');
  const restoredReferenceVideo = hydrateOptionalRemixAsset(motionInputs?.referenceVideo, 'Reference Motion');

  let nextDraft: MotionCreationDraft = withRemixSourceSlots({
    ...baseDraft,
    model,
    prompt: bundle.generation.prompt,
    characterImage: restoredCharacterImage.draft,
    referenceVideo: restoredReferenceVideo.draft,
    sourceGenerationId: bundle.generation.id,
  }, bundle);

  const mode = stringSetting(settings, 'mode');
  if (isMotionResolution(mode)) {
    nextDraft = { ...nextDraft, mode };
  }

  const characterOrientation = stringSetting(settings, 'characterOrientation');
  if (isMotionCharacterOrientation(characterOrientation)) {
    nextDraft = { ...nextDraft, characterOrientation };
  }

  // The catalog path holds the duration and the settings to the published descriptor
  // afterwards, which the bundled ladder for the placeholder model knows nothing about.
  const duration = numberSetting(settings, 'duration');
  if (
    typeof duration === 'number'
    && duration > 0
    && (!capToBundledModel || duration <= bundledMotionModel(model).maxDuration)
  ) {
    nextDraft = { ...nextDraft, duration: Math.ceil(duration) };
  }

  const normalizedDraft = capToBundledModel ? applyModelDefaults(nextDraft) as MotionCreationDraft : nextDraft;
  const skipped = restoredCharacterImage.skipped + restoredReferenceVideo.skipped;

  return {
    draft: normalizedDraft,
    warning: remixRestoreWarning(bundle.restoreIssues, skipped),
  };
}

export function hydrateCreationDraftFromRemixSource(
  baseDraft: ImageCreationDraft,
  bundle: RemixSourceBundle,
  options?: RemixHydrationOptions
): RemixHydrationResult<ImageCreationDraft>;
export function hydrateCreationDraftFromRemixSource(
  baseDraft: VideoCreationDraft,
  bundle: RemixSourceBundle,
  options?: RemixHydrationOptions
): RemixHydrationResult<VideoCreationDraft>;
export function hydrateCreationDraftFromRemixSource(
  baseDraft: MotionCreationDraft,
  bundle: RemixSourceBundle,
  options?: RemixHydrationOptions
): RemixHydrationResult<MotionCreationDraft>;
export function hydrateCreationDraftFromRemixSource(
  baseDraft: CreationDraft,
  bundle: RemixSourceBundle,
  options: RemixHydrationOptions = {}
): RemixHydrationResult<CreationDraft> {
  if (baseDraft.tool === 'image') return hydrateImageDraftFromRemixSource(baseDraft, bundle, options);
  if (baseDraft.tool === 'video') return hydrateVideoDraftFromRemixSource(baseDraft, bundle, options);
  return hydrateMotionDraftFromRemixSource(baseDraft, bundle, options);
}

/**
 * Which reference shape a run uses, read off what is attached rather than a stored mode.
 *
 * The create screen shows every slot a model declares at once, so nothing selects a mode
 * any more. Deriving it here keeps the answer from drifting away from the attachments the
 * way a separately persisted `draft.referenceMode` could — and Gemini Omni has no frame
 * slots at all, so it is always in the reference shape.
 */
export function videoDraftReferenceMode(draft: VideoCreationDraft): ReferenceMode {
  // Subjects replace frames and references for the run, as the server's quote reads
  // them: only the subjects mode's slot is active while one is attached.
  if (videoSubjects(draft).length > 0) return 'subjects';
  // A multi-shot run sends its shots and no reference picture, as the web creator's does:
  // pictures attached for a single shot stayed in the run while their rail was hidden,
  // and turned off the frames a story starts from.
  if (draft.isMultiShot) return 'frames';
  if (draft.model === 'gemini-omni-video') return 'elements';
  const hasReferences = draft.references.length > 0
    || draft.referenceVideos.length > 0
    || draft.referenceAudios.length > 0
    || draft.preparedAudioIds.length > 0
    || draft.characterIds.length > 0;
  return hasReferences ? 'elements' : 'frames';
}

export function getVideoElementSupport(model: VideoModelId, options: { mode?: string; isMultiShot?: boolean } = {}) {
  if (options.isMultiShot) {
    return { enabled: false, maxElements: 0, reason: 'Reusable references are available in single-shot only.' };
  }
  if (model === 'seedance-1.5-pro') return { enabled: true, maxElements: 2, reason: null };
  if (model === 'seedance-2' || model === 'seedance-2-fast' || model === 'seedance-2-mini' || model === 'wan-2.7') return { enabled: true, maxElements: 5, reason: null };
  // seedance-2-5, kling-o3 and minimax-h3 shipped publishing reference capacity with no
  // branch here, so validateVideoDraft rejected every reference they advertised. The web
  // catalog is the source of these numbers; kling-o3's 7 covers 3 named subjects plus
  // plain references.
  if (model === 'seedance-2-5') return { enabled: true, maxElements: 30, reason: null };
  if (model === 'minimax-h3') return { enabled: true, maxElements: 9, reason: null };
  if (model === 'kling-o3') return { enabled: true, maxElements: 7, reason: null };
  if (model === 'happyhorse-1.1') return { enabled: true, maxElements: 9, reason: null };
  if (model === 'gemini-omni-video') return { enabled: true, maxElements: 7, reason: null };
  // Lite, the one tier left, takes up to three pictures, as the web's and the server's
  // VEO_REFERENCE_MODES say. A draft still holding a retired tier is moved to Lite by
  // applyModelDefaults first, so its pictures are kept for the tier it will run on.
  if (model === 'veo-3.1') {
    return options.mode === 'veo3_lite'
      ? { enabled: true, maxElements: 3, reason: null }
      : { enabled: false, maxElements: 0, reason: 'Reusable references require Veo Lite.' };
  }
  if (model === 'grok-imagine-video') return { enabled: true, maxElements: 1, reason: null };
  if (model === 'kling-3.0-video') return { enabled: false, maxElements: 0, reason: 'Reusable image references are not available for Kling yet.' };
  return { enabled: false, maxElements: 0, reason: 'Reusable references are not available for this model yet.' };
}

export function getMotionDuration(draft: MotionCreationDraft) {
  const sourceDuration = draft.referenceVideo?.durationSeconds ?? draft.duration;
  return Math.max(0, Math.ceil(sourceDuration || 0));
}

/**
 * A motion clip's length as the composer shows it, or null with no clip: the clip's own, read as
 * both creators read a length (`lengthReading`: to the tenth, down under its slot's shortest as the
 * start's refusal gives it, up over its longest), and, where its run is held for being short, the
 * note that says so (`heldLengthNote`: "2.1s, under the 3s minimum"). A clip whose length the phone
 * could not read shows the run's seconds, as before. A run is priced on whole seconds
 * (`getMotionDuration`), which the chip and the quote keep; shown here, they read a 2.16 s clip as
 * "3s" beside the held line's "… runs 2.1 seconds".
 */
export function motionClipLengthReading(
  draft: MotionCreationDraft,
  slot: { minDurationSeconds?: number; maxDurationSeconds?: number } | null | undefined,
  defaultMaxSeconds: number,
): { reading: string; heldNote: string | null } | null {
  if (!draft.referenceVideo) return null;
  const seconds = draft.referenceVideo.durationSeconds;
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    const runSeconds = getMotionDuration(draft);
    return runSeconds > 0 ? { reading: `${runSeconds}s`, heldNote: null } : null;
  }
  const minimum = slot?.minDurationSeconds;
  const limits = { minDurationSeconds: minimum, maxDurationSeconds: slot?.maxDurationSeconds ?? defaultMaxSeconds };
  return {
    reading: `${lengthReading(seconds, limits)}s`,
    heldNote: minimum !== undefined && lengthHeldUnderMinimum(seconds, minimum) ? heldLengthNote(seconds, minimum) : null,
  };
}

function inspectVideoPromptQuality(draft: VideoCreationDraft): PromptEnhancementWarning[] {
  if (draft.model === 'kling-3.0-video' && draft.isMultiShot && draft.multiPrompts.length > 6) {
    return [{
      code: 'kling_too_many_shots',
      severity: 'blocking',
      message: 'Kling multi-shot should stay at 6 shots or fewer.',
      fixHint: 'Merge adjacent beats or split the concept into separate generations.',
    }];
  }
  return [];
}

function buildLocalValidationResult(
  errors: string[],
  warnings: PromptEnhancementWarning[] = []
): CreationValidationResult {
  return { errors, warnings, cost: 0, canGenerate: false };
}

function validateImageDraft(draft: ImageCreationDraft): CreationValidationResult {
  const errors: string[] = [];
  if (!draft.prompt.trim()) errors.push('Prompt is required.');
  if (!isImageModelId(draft.model)) errors.push(`Unsupported image model: ${draft.model}`);

  const model = bundledImageModel(draft.model);
  const aspectRatios = asStringList(model.aspectRatios);
  if (!aspectRatios.includes(draft.aspectRatio)) {
    errors.push(`${model.displayName} does not support aspect ratio ${draft.aspectRatio}.`);
  }

  const resolutionOptions = getImageResolutionOptions(draft.model, draft.aspectRatio);
  if (!resolutionOptions.includes(draft.resolution)) {
    errors.push(`${model.displayName} supports ${formatList(resolutionOptions)} at aspect ratio ${draft.aspectRatio}.`);
  }

  if (draft.references.length > model.maxImages) {
    errors.push(`${model.displayName} supports up to ${model.maxImages} total reference image${model.maxImages === 1 ? '' : 's'}.`);
  }
  if (draft.model === 'wan-2.7-image-pro' && draft.resolution === '4K' && draft.references.length > 0) {
    errors.push('Wan 2.7 Image Pro supports 4K for text-to-image only.');
  }

  const handles = namedReferences(draft.references).map((reference) => reference.handle).filter((handle): handle is string => Boolean(handle));
  errors.push(...promptMentionErrors(unknownPromptHandles(draft.prompt, handles), draft));

  return buildLocalValidationResult(errors);
}

function validateVideoDraft(draft: VideoCreationDraft): CreationValidationResult {
  const errors: string[] = [];
  const model = bundledVideoModel(draft.model);
  const usesReusableReferences = videoDraftReferenceMode(draft) === 'elements';
  const activeReferences = usesReusableReferences ? draft.references : [];
  const activeReferenceVideos = usesReusableReferences ? draft.referenceVideos : [];
  const activeReferenceAudios = usesReusableReferences ? draft.referenceAudios : [];
  const activeStartFrame = usesReusableReferences ? null : draft.startFrame;
  const activeEndFrame = usesReusableReferences ? null : draft.endFrame;

  if (!isVideoModelId(draft.model)) {
    errors.push(`Unsupported video model: ${draft.model}`);
  }

  if (draft.isMultiShot) {
    if (!model.supportsMultiShot) {
      errors.push(`${model.displayName} does not support multi-shot video generation.`);
    }
    if (draft.multiPrompts.length === 0) {
      errors.push('At least one shot is required for multi-shot mode.');
    }
    if (!draft.multiPrompts.every((shot) => shot.prompt.trim().length > 0)) {
      errors.push('All multi-shot entries need a text prompt.');
    }
  } else if (!draft.prompt.trim()) {
    errors.push('Prompt is required.');
  }

  const elementSupport = getVideoElementSupport(draft.model, { mode: draft.mode, isMultiShot: draft.isMultiShot });
  if (activeReferences.length > 0 && !elementSupport.enabled) {
    errors.push(elementSupport.reason ?? 'Image references are not available in this video mode.');
  }
  if (activeReferences.length > elementSupport.maxElements) {
    errors.push(`This video mode supports up to ${elementSupport.maxElements} image reference${elementSupport.maxElements === 1 ? '' : 's'}.`);
  }

  const handles = namedReferences(activeReferences).map((reference) => reference.handle).filter((handle): handle is string => Boolean(handle));
  const mentioned = extractPromptHandles(draft.prompt);
  const knownMentions = mentioned.filter((handle) => handles.includes(handle));
  errors.push(...promptMentionErrors(draft.isMultiShot ? [] : unknownPromptHandles(draft.prompt, handles), draft));
  if (knownMentions.length > 0 && !usesReusableReferences) {
    errors.push('Attach the reference images your @handles name before generating.');
  }

  if (draft.isMultiShot && activeEndFrame) {
    errors.push('End frames are not available in multi-shot mode.');
  }
  if (draft.model === 'grok-imagine-video' && activeReferences.length + (activeStartFrame ? 1 : 0) + (activeEndFrame ? 1 : 0) > 1) {
    errors.push('Grok Imagine Video supports up to 1 image reference per run.');
  }

  if (!supportsMultimodalVideoReferences(draft.model) && activeReferenceVideos.length > 0) {
    errors.push('Reference videos are not available for this model.');
  }
  if (!supportsMultimodalVideoReferences(draft.model) && activeReferenceAudios.length > 0) {
    errors.push('Reference audio is not available for this model.');
  }
  if (isSeedance2Family(draft.model) && activeReferenceVideos.length > 3) {
    errors.push('Seedance 2 supports up to 3 reference videos per run.');
  }
  if (isSeedance2Family(draft.model) && activeReferenceAudios.length > 3) {
    errors.push('Seedance 2 supports up to 3 reference audio files per run.');
  }
  if (draft.model === 'wan-2.7' && activeReferenceAudios.length > 1) {
    errors.push('Wan 2.7 supports one reference voice per run.');
  }
  if (draft.model === 'wan-2.7' && activeReferences.length + activeReferenceVideos.length + activeReferenceAudios.length > 5) {
    errors.push('Wan 2.7 supports up to 5 reusable references in total.');
  }
  if (draft.model === 'gemini-omni-video' && activeReferenceVideos.length > 1) {
    errors.push('Gemini Omni supports one reference video per run.');
  }
  if (draft.model === 'gemini-omni-video' && activeReferenceAudios.length > 0) {
    errors.push('Gemini Omni audio IDs are not supported by this upload flow.');
  }
  if (draft.model === 'gemini-omni-video' && activeReferences.length + (activeReferenceVideos.length * 2) > 7) {
    errors.push('Gemini Omni supports seven reference slots; a video uses two slots.');
  }
  if (draft.model === 'gemini-omni-video' && preparedVideoAudioIds(draft).length > 3) {
    errors.push('Gemini Omni supports up to 3 prepared voice references.');
  }
  if (draft.model === 'gemini-omni-video' && preparedVideoCharacterIds(draft).length > 3) {
    errors.push('Gemini Omni supports up to 3 prepared character references.');
  }
  if (draft.model === 'gemini-omni-video' && activeReferences.length + (activeReferenceVideos.length * 2) + preparedVideoCharacterIds(draft).length > 7) {
    errors.push('Gemini Omni supports seven reference slots; videos use two and characters use one.');
  }
  const knownReferenceDuration = activeReferenceVideos.reduce((total, media) => total + (media.durationSeconds ?? 0), 0);
  if (isSeedance2Family(draft.model) && knownReferenceDuration > 15) {
    errors.push('Seedance 2 reference videos must be 15 seconds or less combined.');
  }
  if (draft.model === 'hailuo-2.3' && !activeStartFrame) {
    errors.push('Hailuo 2.3 requires a start image.');
  }
  if ((draft.model === 'kling-3.0-turbo' || draft.model === 'hailuo-2.3' || draft.model === 'happyhorse-1.1' || draft.model === 'gemini-omni-video') && activeEndFrame) {
    errors.push(`${model.displayName} supports a start frame only.`);
  }

  const aspectRatios = asStringList(model.aspectRatios);
  if (!aspectRatios.includes(draft.aspectRatio)) {
    errors.push(`Unsupported aspect ratio for ${model.displayName}.`);
  }
  if (model.modeOptions.length > 0 && !model.modeOptions.some((option) => option.value === draft.mode)) {
    errors.push(`Unsupported mode for ${model.displayName}.`);
  }
  const resolutions = asStringList(model.resolutions);
  if (resolutions.length > 0 && !resolutions.includes(draft.resolution)) {
    errors.push(`Unsupported resolution for ${model.displayName}.`);
  }
  if (draft.model === 'hailuo-2.3' && draft.resolution === '1080P' && draft.duration === 10) {
    errors.push('Hailuo 2.3 supports 1080P output at 6 seconds only.');
  }
  if (!draft.isMultiShot && draft.model !== 'veo-3.1' && !isValidVideoDuration(draft.model, draft.duration)) {
    errors.push(`Unsupported duration for ${model.displayName}.`);
  }

  const warnings = inspectVideoPromptQuality(draft);
  warnings.filter((warning) => warning.severity === 'blocking').forEach((warning) => errors.push(warning.message));

  return buildLocalValidationResult(errors, warnings);
}

function validateMotionDraft(draft: MotionCreationDraft): CreationValidationResult {
  const errors: string[] = [];
  if (!isMotionModelId(draft.model)) errors.push(`Unsupported motion model: ${draft.model}`);
  if (!draft.characterImage) errors.push('Character image is required.');
  if (!draft.referenceVideo) errors.push('Reference video is required.');

  const duration = getMotionDuration(draft);
  const maxDuration = bundledMotionModel(draft.model).maxDuration;
  if (draft.referenceVideo && (duration < 1 || duration > maxDuration)) {
    errors.push(`Reference video must be between 1 and ${maxDuration} seconds.`);
  }
  if (!asStringList(bundledMotionModel(draft.model).resolutions).includes(draft.mode)) {
    errors.push(`Unsupported motion resolution: ${draft.mode}.`);
  }
  if (!asStringList(bundledMotionModel(draft.model).characterOrientations).includes(draft.characterOrientation)) {
    errors.push(`Unsupported character orientation: ${draft.characterOrientation}.`);
  }

  return buildLocalValidationResult(errors);
}

export function validateCreationDraft(draft: CreationDraft, options: { credits?: number | null } = {}): CreationValidationResult {
  void options;
  if (draft.tool === 'image') return validateImageDraft(draft);
  if (draft.tool === 'video') return validateVideoDraft(draft);
  return validateMotionDraft(draft);
}

export function getCreationSectionOrder(draft: CreationDraft): CreationSectionId[] {
  if (draft.tool === 'motion') {
    return ['essentials', 'references', 'prompt', 'advanced', 'generate'];
  }
  return ['prompt', 'references', 'essentials', 'advanced', 'generate'];
}

function isReadinessCoveredError(error: string) {
  return (
    error === 'Prompt is required.' ||
    error === 'All multi-shot entries need a text prompt.' ||
    error === 'Character image is required.' ||
    error === 'Reference video is required.' ||
    error.startsWith('Insufficient credits.')
  );
}

export function getVisibleGenerationCheckMessages(
  validation: CreationValidationResult,
  message: string | null
): VisibleGenerationCheckMessages {
  return {
    message,
    errors: validation.errors.filter((error) => !isReadinessCoveredError(error)),
    warnings: validation.warnings,
  };
}

export function getCreationSectionSummary(draft: CreationDraft): CreationSectionSummary {
  if (draft.tool === 'image') {
    return {
      essentials: `${bundledImageModel(draft.model).displayName} · ${draft.aspectRatio} · ${draft.resolution}`,
      references: imageReferenceSummary(draft.references.length),
      advanced: `${draft.outputFormat.toUpperCase()} · Search ${draft.googleSearch ? 'on' : 'off'}`,
    };
  }

  if (draft.tool === 'video') {
    const model = bundledVideoModel(draft.model);
    const duration = draft.isMultiShot
      ? draft.multiPrompts.reduce((total, shot) => total + Math.max(1, Math.round(shot.duration || 0)), 0)
      : draft.duration;

    return {
      essentials: `${model.displayName} · ${draft.aspectRatio} · ${duration}s`,
      references: videoReferenceSummary(draft),
      advanced: videoAdvancedSummary(draft),
    };
  }

  return {
    essentials: `${bundledMotionModel(draft.model).displayName} · ${draft.mode} · ${getMotionDuration(draft)}s`,
    references: `${draft.characterImage ? 'Character ready' : 'Character missing'} · ${draft.referenceVideo ? 'motion ready' : 'motion missing'}`,
    advanced: `${draft.characterOrientation === 'video' ? 'Video' : 'Image'} orientation`,
  };
}

export function getCreationReadiness(
  draft: CreationDraft,
  validation: CreationValidationResult,
  summaryOverride?: CreationSectionSummary,
  options: {
    costStatus?: CreationReadinessCostStatus;
    costUnavailableMessage?: string;
  } = {}
): CreationReadinessItem[] {
  const summary = summaryOverride ?? getCreationSectionSummary(draft);
  const insufficientCreditsError = validation.errors.find((error) => error.startsWith('Insufficient credits.'));
  const costStatus = options.costStatus ?? (validation.canGenerate ? 'ready' : 'unavailable');
  const costReadiness: CreationReadinessItem = insufficientCreditsError
    ? {
        id: 'cost',
        label: 'Credits needed',
        body: insufficientCreditsError,
        state: 'warning',
      }
    : costStatus === 'pending'
      ? {
          id: 'cost',
          label: 'Cost pending',
          body: 'Calculating the server quote before generation.',
          state: 'neutral',
        }
      : costStatus === 'unavailable'
        ? {
            id: 'cost',
            label: 'Model settings unavailable',
            body: options.costUnavailableMessage ?? 'Retry model settings before generating.',
            state: 'warning',
          }
        : {
            id: 'cost',
            label: 'Cost ready',
            body: `${validation.cost} credits available for this generation.`,
            state: 'ready',
          };

  return [
    promptReadiness(draft),
    mediaReadiness(draft),
    {
      id: 'settings',
      label: settingsHasBlockingError(draft, validation) ? 'Settings need review' : 'Settings ready',
      body: settingsHasBlockingError(draft, validation)
        ? 'Fix the highlighted issue before generating.'
        : summary.essentials,
      state: settingsHasBlockingError(draft, validation) ? 'warning' : 'ready',
    },
    costReadiness,
  ];
}

function imageReferenceSummary(count: number) {
  if (count === 0) return 'No references';
  return `${count} reference image${count === 1 ? '' : 's'}`;
}

function videoReferenceSummary(draft: VideoCreationDraft) {
  if (videoDraftReferenceMode(draft) === 'elements') {
    return `Reusable refs · ${draft.references.length === 0 ? 'no image references' : `${draft.references.length} image reference${draft.references.length === 1 ? '' : 's'}`}`;
  }

  const frameCount = [draft.startFrame, draft.endFrame].filter(Boolean).length;
  return `Frames mode · ${frameCount === 0 ? 'no frames' : `${frameCount} frame${frameCount === 1 ? '' : 's'}`}`;
}

function videoAdvancedSummary(draft: VideoCreationDraft) {
  const model = bundledVideoModel(draft.model);
  const modeLabel = model.modeOptions.find((option) => option.value === draft.mode)?.label;
  const parts = [
    modeLabel,
    model.resolutions.length > 0 ? draft.resolution : null,
    model.supportsSound ? `sound ${draft.sound ? 'on' : 'off'}` : null,
    model.supportsFixedLens ? `fixed lens ${draft.fixedLens ? 'on' : 'off'}` : null,
  ].filter((part): part is string => Boolean(part));
  return parts.join(' · ') || 'Default model settings';
}

function promptReadiness(draft: CreationDraft): CreationReadinessItem {
  if (draft.tool === 'motion') {
    return {
      id: 'prompt',
      label: draft.prompt.trim() ? 'Prompt ready' : 'Prompt optional',
      body: draft.prompt.trim()
        ? 'Motion direction will be sent with the required media.'
        : 'Motion transfer can run from the character image and reference video.',
      state: draft.prompt.trim() ? 'ready' : 'neutral',
    };
  }

  if (draft.tool === 'video' && draft.isMultiShot) {
    const ready = draft.multiPrompts.length > 0 && draft.multiPrompts.every((shot) => shot.prompt.trim());
    return {
      id: 'prompt',
      label: ready ? 'Shots ready' : 'Shot prompts needed',
      body: ready ? `${draft.multiPrompts.length} shot prompt${draft.multiPrompts.length === 1 ? '' : 's'} ready.` : 'Add text to every shot before generating.',
      state: ready ? 'ready' : 'warning',
    };
  }

  return {
    id: 'prompt',
    label: draft.prompt.trim() ? 'Prompt ready' : 'Prompt needed',
    body: draft.prompt.trim() ? 'The main generation prompt is ready.' : 'Add a prompt before generating.',
    state: draft.prompt.trim() ? 'ready' : 'warning',
  };
}

function mediaReadiness(draft: CreationDraft): CreationReadinessItem {
  if (draft.tool === 'motion') {
    const hasCharacter = Boolean(draft.characterImage);
    const hasReference = Boolean(draft.referenceVideo);
    return {
      id: 'media',
      label: hasCharacter && hasReference ? 'Motion media ready' : 'Motion media needed',
      body: hasCharacter && hasReference
        ? 'Character image and reference motion video are attached.'
        : 'Add a character image and reference motion video.',
      state: hasCharacter && hasReference ? 'ready' : 'warning',
    };
  }

  if (draft.tool === 'video') {
    const attachedCount = videoDraftReferenceMode(draft) === 'elements'
      ? draft.references.length
      : [draft.startFrame, draft.endFrame].filter(Boolean).length;
    return {
      id: 'media',
      label: 'References optional',
      body: attachedCount > 0 ? `${attachedCount} video reference item${attachedCount === 1 ? '' : 's'} attached.` : 'Generate from text, or attach frames/elements for more control.',
      state: attachedCount > 0 ? 'ready' : 'neutral',
    };
  }

  const imageModel = bundledImageModel(draft.model);
  if (imageModel?.maxImages === 0) {
    return {
      id: 'media',
      label: 'Prompt-only model',
      body: `${imageModel.displayName} generates without reference images.`,
      state: 'neutral',
    };
  }

  return {
    id: 'media',
    label: 'References optional',
    body: draft.references.length > 0 ? `${draft.references.length} reference image${draft.references.length === 1 ? '' : 's'} attached.` : 'Generate from text, or add reference images for more control.',
    state: draft.references.length > 0 ? 'ready' : 'neutral',
  };
}

function settingsHasBlockingError(draft: CreationDraft, validation: CreationValidationResult) {
  return validation.errors.some((error) => isSettingsError(draft, error));
}

function isSettingsError(draft: CreationDraft, error: string) {
  if (error.startsWith('Insufficient credits.')) return false;
  if (error === 'Prompt is required.' || error === 'All multi-shot entries need a text prompt.') return false;
  if (draft.tool === 'motion' && (error === 'Character image is required.' || error === 'Reference video is required.')) return false;
  return true;
}

function sanitizeVideoMultiPrompts(draft: VideoCreationDraft): VideoMultiPromptInput[] {
  return draft.multiPrompts.map((shot, index) => ({
    id: shot.id || `shot-${index + 1}`,
    prompt: shot.prompt.trim(),
    duration: Math.max(1, Math.round(shot.duration || 5)),
  }));
}

export function buildGenerationPayload(draft: ImageCreationDraft): ImageGenerationRequest;
export function buildGenerationPayload(draft: VideoCreationDraft): VideoGenerationRequest;
export function buildGenerationPayload(draft: MotionCreationDraft): MotionGenerationRequest;
export function buildGenerationPayload(draft: CreationDraft): ImageGenerationRequest | VideoGenerationRequest | MotionGenerationRequest {
  if (draft.tool === 'image') {
    const config = bundledImageModel(draft.model);
    const references = namedReferences(draft.references);
    return {
      model: draft.model,
      prompt: draft.prompt.trim(),
      imageUrls: references.map((reference) => reference.url),
      elements: elementDescriptors(references),
      aspectRatio: draft.aspectRatio,
      resolution: draft.resolution,
      outputFormat: config.supportsOutputFormat && asStringList(config.outputFormats).includes(draft.outputFormat) ? draft.outputFormat : 'jpg',
      googleSearch: config.supportsGoogleSearch ? draft.googleSearch : false,
      qualityMode: draft.model === 'ideogram-v3'
        ? (draft.qualityMode === 'turbo' || draft.qualityMode === 'balanced' || draft.qualityMode === 'quality' ? draft.qualityMode : 'turbo')
        : draft.model === 'grok-imagine-image'
          ? (draft.qualityMode === 'quality' ? 'quality' : 'standard')
          : 'standard',
      sourceGenerationId: draft.sourceGenerationId ?? null,
    };
  }

  if (draft.tool === 'video') {
    const usesReusableReferences = videoDraftReferenceMode(draft) === 'elements';
    const references = namedReferences(usesReusableReferences ? draft.references : []);
    const imageUrls = references.map((reference) => reference.url);
    return {
      model: draft.model,
      isMultiShot: draft.isMultiShot,
      prompt: draft.prompt.trim(),
      multiPrompts: draft.isMultiShot ? sanitizeVideoMultiPrompts(draft) : undefined,
      elements: elementDescriptors(references),
      elementImageUrls: imageUrls,
      imageUrls,
      referenceVideoUrls: usesReusableReferences ? draft.referenceVideos.map((media) => media.url) : [],
      referenceAudioUrls: usesReusableReferences ? draft.referenceAudios.map((media) => media.url) : [],
      preparedAudioIds: usesReusableReferences ? preparedVideoAudioIds(draft) : [],
      characterIds: usesReusableReferences ? preparedVideoCharacterIds(draft) : [],
      startImageUrl: usesReusableReferences && draft.model !== 'wan-2.7' ? null : draft.startFrame?.url ?? null,
      endImageUrl: usesReusableReferences ? null : draft.endFrame?.url ?? null,
      startFrame: usesReusableReferences && draft.model !== 'wan-2.7' ? null : mediaAssetDescriptor(draft.startFrame),
      endFrame: usesReusableReferences ? null : mediaAssetDescriptor(draft.endFrame),
      mode: draft.mode,
      aspectRatio: draft.aspectRatio,
      sound: bundledVideoModel(draft.model).supportsSound ? draft.sound : false,
      duration: draft.duration,
      resolution: draft.resolution,
      fixedLens: bundledVideoModel(draft.model).supportsFixedLens ? draft.fixedLens : false,
      referenceMode: videoDraftReferenceMode(draft),
      seedanceAssets: null,
      sourceGenerationId: draft.sourceGenerationId ?? null,
    };
  }

  return {
    model: draft.model,
    prompt: draft.prompt.trim(),
    characterImageUrl: draft.characterImage?.url ?? '',
    referenceVideoUrl: draft.referenceVideo?.url ?? '',
    characterOrientation: draft.characterOrientation,
    duration: getMotionDuration(draft),
    mode: draft.mode,
    characterImage: mediaAssetDescriptor(draft.characterImage),
    referenceVideo: mediaAssetDescriptor(draft.referenceVideo),
    sourceGenerationId: draft.sourceGenerationId ?? null,
  };
}

/**
 * What a video run sends that its Enhance request describes, read off the run on its model
 * (catalogRunEnhancementInputs in generation-model-draft.ts): its frames, its reference pictures
 * and clips, and the named references its prompt may mention, a track among them.
 */
export interface VideoRunEnhancementInputs {
  startFrame: { url: string | null } | null;
  endFrame: { url: string | null } | null;
  referenceImageCount: number;
  hasReferenceVideo: boolean;
  /**
   * `imageUrl`: the picture a reference is, where it is one and is uploaded. `kind`: that it is a clip or
   * a track its model reads by number, so the enhancer writes its @handle where it would write "Video 1".
   */
  elementReferences: Array<{ handle: string; displayName: string; imageUrl?: string; kind?: 'video' | 'audio' }>;
}

export interface PromptEnhancementRequestOptions {
  level?: 'faithful' | 'cinematic';
  /** Who writes it (`lib/enhance-writers/`): an Advanced model goes in the request, Fast is the server's default. */
  writer?: EnhanceWriterId;
  /** A video run's inputs, as its model sends them. Without them, the attachments are read alone. */
  videoRun?: VideoRunEnhancementInputs;
  /**
   * Whether the chosen model's clips and tracks take a handle, which decides whether one the draft holds
   * answers a remix's box (`unfilledRemixInputSlots`, `catalogRemixSlotPlacement`). Without it every held
   * clip and track answers its handle's box, as on a draft whose model is not known.
   */
  remixSlots?: RemixSlotPlaceOptions;
}

/** A video run's inputs read off the draft's attachments alone, for a draft whose model is not known. */
function attachedVideoRunInputs(draft: VideoCreationDraft): VideoRunEnhancementInputs {
  const usesReusableReferences = videoDraftReferenceMode(draft) === 'elements';
  const references = namedReferences(usesReusableReferences ? draft.references : []);
  return {
    startFrame: usesReusableReferences ? null : draft.startFrame,
    endFrame: usesReusableReferences ? null : draft.endFrame,
    referenceImageCount: references.length,
    hasReferenceVideo: usesReusableReferences && draft.referenceVideos.length > 0,
    elementReferences: references.map((reference) => ({
      handle: reference.handle ?? '',
      displayName: reference.displayName,
      ...(reference.url ? { imageUrl: reference.url } : {}),
    })),
  };
}

/**
 * The named references an Enhance request tells the enhancer to keep: those the run sends, then a
 * remix's empty boxes its prompt mentions (`withRemixSlotEnhancerReferences`), as the web creators
 * tell it. Told of neither, the enhancer could rewrite "@product" out of a remix's prompt and leave
 * its box with nothing to answer (2026-11-03). A box is open as the chosen model answers it
 * (`remixSlots`): a plain clip held under its handle answers no mention on Seedance 2 (2026-11-04).
 */
function enhancerReferences(
  draft: CreationDraft,
  sent: VideoRunEnhancementInputs['elementReferences'],
  remixSlots: RemixSlotPlaceOptions = {},
) {
  return withRemixSlotEnhancerReferences(sent, unfilledRemixInputSlots(draft, remixSlots), draft.prompt, {
    // Not Kling 3.0's clips, which it reads by their own @names (`catalogRunEnhancementInputs`).
    clips: remixSlots.clipsTakeHandles !== false && draft.model !== 'kling-3.0-video',
    tracks: remixSlots.tracksTakeHandles !== false,
  });
}

export function buildPromptEnhancementRequest(
  draft: CreationDraft,
  options: PromptEnhancementRequestOptions = {},
): PromptEnhancementRequest {
  const request = toolPromptEnhancementRequest(draft, options);
  return isAdvancedEnhanceWriter(options.writer) ? { ...request, writer: options.writer } : request;
}

function toolPromptEnhancementRequest(
  draft: CreationDraft,
  options: PromptEnhancementRequestOptions,
): PromptEnhancementRequest {
  const level = options.level && options.level !== 'cinematic' ? options.level : undefined;
  if (draft.tool === 'image') {
    const references = namedReferences(draft.references);
    return {
      medium: 'image',
      selectedModel: draft.model,
      prompt: draft.prompt,
      context: {
        referenceImageCount: references.length,
        elementReferences: enhancerReferences(draft, references.map((reference) => ({
          handle: reference.handle ?? '',
          displayName: reference.displayName,
        })), options.remixSlots),
        ...(level ? { enhancementLevel: level } : {}),
      },
    };
  }

  if (draft.tool === 'video') {
    const run = options.videoRun ?? attachedVideoRunInputs(draft);
    // Uploaded https frames the enhancer may be pointed at as vision input.
    const frameImageUrls = [run.startFrame?.url, run.endFrame?.url]
      .filter((url): url is string => typeof url === 'string' && url.startsWith('https://'));
    // The reference pictures too, for a model whose Enhance looks at them.
    const seesReferences = enhanceSeesReferencePictures(draft.model);
    const seenReferences = run.elementReferences.map(({ handle, displayName, imageUrl, kind }) => ({
      handle,
      displayName,
      ...(kind ? { kind } : {}),
      ...(seesReferences && imageUrl?.startsWith('https://') ? { imageUrl } : {}),
    }));
    return {
      medium: 'video',
      selectedModel: draft.model,
      prompt: draft.prompt,
      context: {
        duration: draft.duration,
        sound: draft.sound,
        hasStartImage: Boolean(run.startFrame),
        hasEndImage: Boolean(run.endFrame),
        hasReferenceVideo: run.hasReferenceVideo,
        referenceImageCount: run.referenceImageCount,
        isMultiShot: draft.isMultiShot,
        shotCount: draft.multiPrompts.length,
        elementReferences: enhancerReferences(draft, seenReferences, options.remixSlots),
        ...(frameImageUrls.length > 0 ? { frameImageUrls } : {}),
        ...(level ? { enhancementLevel: level } : {}),
      },
    };
  }

  return {
    medium: 'motion',
    selectedModel: draft.model,
    prompt: draft.prompt,
    context: {
      duration: getMotionDuration(draft),
      hasReferenceVideo: Boolean(draft.referenceVideo),
      referenceImageCount: draft.characterImage ? 1 : 0,
      ...(level ? { enhancementLevel: level } : {}),
    },
  };
}

/**
 * Whether a request's prompt names a handle its Enhance is told to keep: a reference the run sends,
 * or a remix's empty box. An image's Enhance then polishes around the sentence that names it
 * ("Polish", append-only) instead of rewriting it, as the web creator's does, a box's as a reference's.
 */
export function promptNamesKeptReference(request: PromptEnhancementRequest): boolean {
  const named = new Set(extractPromptHandles(request.prompt));
  return (request.context?.elementReferences ?? []).some((reference) => named.has(reference.handle));
}

/** A shot's request names its shot, which the app's request type does not carry yet. */
export type ShotPromptEnhancementRequest = PromptEnhancementRequest & {
  context: NonNullable<PromptEnhancementRequest['context']> & { shotIndex: number };
};

/**
 * What the enhancer is asked for one shot of a multi-shot run, as the web's per-shot Enhance
 * asks (buildShotPromptQualityContext in CreateVideoClient): the shot's own text and length,
 * its place among the shots, and the run's inputs. Without `shotIndex` the enhancer answers a
 * multi-shot request with the whole sequence ("Shot 1: … Shot 2: …"), which is no shot's
 * prompt. The run's frames open the story, so a shot is not shown them, as on the web. Null
 * when the draft has no such shot.
 */
export function buildShotPromptEnhancementRequest(
  draft: VideoCreationDraft,
  shotId: string,
  options: PromptEnhancementRequestOptions = {},
): ShotPromptEnhancementRequest | null {
  const shotIndex = draft.multiPrompts.findIndex((shot) => shot.id === shotId);
  if (shotIndex < 0) return null;
  const shot = draft.multiPrompts[shotIndex];
  const request = buildPromptEnhancementRequest({ ...draft, prompt: shot.prompt, isMultiShot: true }, options);
  const context = { ...request.context };
  delete context.frameImageUrls;
  return { ...request, context: { ...context, duration: shot.duration, isMultiShot: true, shotIndex } };
}

/** The draft with one shot's prompt replaced, every other shot and the run's own prompt as they were. */
export function replaceShotPrompt(draft: VideoCreationDraft, shotId: string, prompt: string): VideoCreationDraft {
  if (!draft.multiPrompts.some((shot) => shot.id === shotId)) return draft;
  return {
    ...draft,
    multiPrompts: draft.multiPrompts.map((shot) => (shot.id === shotId ? { ...shot, prompt } : shot)),
  };
}

export function applyModelDefaults(draft: CreationDraft): CreationDraft {
  if (draft.tool === 'image') {
    const config = bundledImageModel(draft.model);
    const aspectRatio = asStringList(config.aspectRatios).includes(draft.aspectRatio) ? draft.aspectRatio : config.aspectRatios[0];
    const resolutions = getImageResolutionOptions(draft.model, aspectRatio);
    return {
      ...draft,
      aspectRatio,
      resolution: resolutions.includes(draft.resolution) ? draft.resolution : resolutions[0],
      outputFormat: config.supportsOutputFormat && asStringList(config.outputFormats).includes(draft.outputFormat) ? draft.outputFormat : 'jpg',
      googleSearch: config.supportsGoogleSearch ? draft.googleSearch : false,
      qualityMode: draft.model === 'ideogram-v3'
        ? (draft.qualityMode === 'turbo' || draft.qualityMode === 'balanced' || draft.qualityMode === 'quality' ? draft.qualityMode : 'turbo')
        : draft.model === 'grok-imagine-image'
          ? (draft.qualityMode === 'quality' ? 'quality' : 'standard')
          : draft.qualityMode,
      references: draft.references.slice(0, config.maxImages),
    };
  }

  if (draft.tool === 'video') {
    const config = bundledVideoModel(draft.model);
    const duration = isValidVideoDuration(draft.model, draft.duration) ? draft.duration : getDefaultVideoDuration(draft.model);
    const mode = config.modeOptions.length === 0 || config.modeOptions.some((option) => option.value === draft.mode) ? draft.mode : defaultVideoMode(draft.model);
    return {
      ...draft,
      aspectRatio: asStringList(config.aspectRatios).includes(draft.aspectRatio) ? draft.aspectRatio : config.aspectRatios[0],
      mode,
      duration,
      resolution: config.resolutions.length === 0 || asStringList(config.resolutions).includes(draft.resolution) ? draft.resolution : config.resolutions[0],
      sound: config.supportsSound ? draft.sound : false,
      fixedLens: config.supportsFixedLens ? draft.fixedLens : false,
      isMultiShot: config.supportsMultiShot ? draft.isMultiShot : false,
      referenceAudios: supportsMultimodalVideoReferences(draft.model) && draft.model !== 'gemini-omni-video' ? draft.referenceAudios.slice(0, draft.model === 'wan-2.7' ? 1 : 3) : [],
      referenceVideos: supportsMultimodalVideoReferences(draft.model) ? draft.referenceVideos.slice(0, draft.model === 'gemini-omni-video' ? 1 : draft.model === 'wan-2.7' ? 5 : 3) : [],
      preparedAudioIds: draft.model === 'gemini-omni-video' ? preparedVideoAudioIds(draft).slice(0, 3) : [],
      characterIds: draft.model === 'gemini-omni-video' ? preparedVideoCharacterIds(draft).slice(0, 3) : [],
      referenceMode: videoDraftReferenceMode(draft),
      // Counted for the tier the draft opens on: one moved off a retired Veo tier keeps the
      // pictures Lite takes.
      references: draft.references.slice(0, getVideoElementSupport(draft.model, { mode, isMultiShot: draft.isMultiShot }).maxElements),
    };
  }

  const config = bundledMotionModel(draft.model);
  return {
    ...draft,
    mode: asStringList(config.resolutions).includes(draft.mode) ? draft.mode : '720p',
    characterOrientation: asStringList(config.characterOrientations).includes(draft.characterOrientation) ? draft.characterOrientation : 'video',
  };
}
