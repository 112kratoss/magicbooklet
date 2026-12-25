import type { CatalogPrimitive } from '@/lib/generation-model-catalog';
import { isModelCatalogId } from '../../ugc-mobile/lib/model-catalog/protocol';
import type { Edge, Node, Viewport } from '@xyflow/react';
import {
  buildElementHandle,
  findUnknownPromptHandles,
  isValidElementHandle,
  normalizeElementDisplayName,
  type ImageElementDescriptor,
} from '@/lib/image-elements';
import {
  IMAGE_MODELS,
  MOTION_MODELS,
  VIDEO_MODELS,
  clampVideoDuration,
  getDefaultVideoDuration,
  getImageResolutionOptions,
  getVideoElementSupport,
  getVideoReferenceSupport,
  type ImageOutputFormat,
  type ImageModelId,
  type ImageResolution,
  type MotionModelId,
  type VideoModelId,
} from '@/lib/client-generation-models';
import { isSeedance2VideoModelId } from '@/lib/seedance-assets';
import { getVideoInputAffordances } from '@/lib/generation-model-affordances';
import { videoInputSides, type VideoInputSides } from '@/lib/creator-video-inputs';
import { VIDEO_RUN_DURATION_CAPS } from '@/lib/video-run-duration-caps';

type VoiceoverModelId = 'text-to-speech-turbo-2-5' | 'text-to-speech-multilingual-v2' | 'text-to-dialogue-v3';
type SoundEffectModelId = 'sound-effect-v2';

const WORKFLOW_GRAPH_VERSION = 2;

export type WorkflowNodeKind =
  | 'text-input'
  | 'image-input'
  | 'video-input'
  | 'audio-input'
  | 'image-generate'
  | 'video-generate'
  | 'motion-generate'
  | 'voiceover-generate'
  | 'music-generate'
  | 'sound-effects-generate'
  | 'approval-gate'
  | 'note'
  | 'group'
  // Utility steps (plan §3.5): cut media on the server with ffmpeg, free.
  | 'video-frame'
  | 'video-trim'
  | 'video-join'
  | 'video-audio'
  | 'video-split';

export type WorkflowHandleType =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'prompt'
  | 'image-reference'
  | 'start-frame'
  | 'end-frame'
  | 'element-image'
  | 'reference-image'
  | 'reference-video'
  | 'reference-audio'
  // A picture of a Kling O3 named subject: pictures sharing an @handle are one subject.
  | 'subject-image'
  // A join's clips, in the order they play.
  | 'clip-1'
  | 'clip-2'
  | 'clip-3'
  | 'clip-4'
  // A split's second part: a clip, from its AFTER point (its first part is its `video` point).
  | 'video-after';

export type WorkflowRunStatus = 'idle' | 'queued' | 'processing' | 'awaiting_approval' | 'succeeded' | 'failed' | 'blocked';

export interface WorkflowNodeRunState {
  status: WorkflowRunStatus;
  generationId: string | null;
  outputUrl: string | null;
  /** Outputs on points other than a node's first: a split's AFTER part, on `video-after`. */
  outputs?: Partial<Record<'video-after', string>>;
  error: string | null;
  cost: number | null;
  updatedAt: string | null;
}

interface BaseWorkflowNodeData extends Record<string, unknown> {
  catalogSettings?: Record<string, CatalogPrimitive>;
  title: string;
  subtitle?: string;
  managed?: boolean;
  regionId?: string | null;
  roleKey?: string | null;
  slotKey?: string | null;
  runState: WorkflowNodeRunState;
}

type SeedanceAssetKind = 'Image' | 'Video' | 'Audio';
export type SeedanceAssetStatus = 'idle' | 'processing' | 'active' | 'failed';

export interface SeedanceAssetMetadata {
  assetId: string | null;
  assetType: SeedanceAssetKind | null;
  status: SeedanceAssetStatus;
  sourceUrl: string | null;
  error: string | null;
  lastCheckedAt: string | null;
}

function createSeedanceAssetMetadata(overrides?: Partial<SeedanceAssetMetadata>): SeedanceAssetMetadata {
  return {
    assetId: null,
    assetType: null,
    status: 'idle',
    sourceUrl: null,
    error: null,
    lastCheckedAt: null,
    ...overrides,
  };
}

export function isSeedance2VideoModel(modelId: VideoModelId): boolean {
  // Delegates to the single family predicate so the canvas can never disagree
  // with the server about which models are Seedance 2 (it previously excluded
  // seedance-2-mini, silently dropping its multimodal reference UI).
  return isSeedance2VideoModelId(modelId);
}

/**
 * A video step's two sides, frames or references, as the video creator reads them before its
 * catalog arrives (`getVideoInputAffordances` with no descriptor, which
 * generation-model-affordances.test.ts holds to every model's published slots, themselves
 * `VIDEO_INPUT_LIMITS`). `frames` says which of Start and End the model takes (none for
 * Gemini Omni Video; Start alone for Hailuo 2.3, Kling O3, Vidu Q4 and the other start-only
 * models; no End in multi-shot); `references.keepsStart` marks the two models whose reference
 * run keeps a start frame beside its references (Wan 2.7, Grok Imagine Video 1.5).
 *
 * The canvas used to decide frames by a list of its own (Start for every model but the
 * Seedance 2 family, End also not for Grok Imagine Video): an end frame was accepted on seven
 * start-only models whose start then refused the step, and the Seedance 2 family's frame pair,
 * which its start sends, could not be drawn.
 */
export function getWorkflowVideoStepInputSides(
  data: Pick<VideoGenerateNodeData, 'model' | 'mode' | 'isMultiShot'>,
): VideoInputSides {
  return videoInputSides(getWorkflowVideoStepAffordances(data), { isMultiShot: data.isMultiShot });
}

/**
 * What a video step's model takes, from the tables the video creator reads before its catalog
 * arrives (`getVideoInputAffordances` with no descriptor, which
 * generation-model-affordances.test.ts holds to every model's published slots and constraints).
 */
function getWorkflowVideoStepAffordances(data: Pick<VideoGenerateNodeData, 'model' | 'mode' | 'isMultiShot'>) {
  return getVideoInputAffordances(null, data.model, { mode: data.mode, isMultiShot: data.isMultiShot });
}

/** A video step's sides in words, as its inspector heads its limits with them. */
export function describeWorkflowVideoStepSides(modelName: string, sides: VideoInputSides): string {
  const { frames, references } = sides;
  const framesWords = frames?.end ? 'a Start frame, and an End frame to land on' : 'a Start frame';
  if (!frames && !references) return `${modelName} runs from its prompt alone here.`;
  if (!frames) return `${modelName} takes no frames: connect references instead.`;
  if (!references) {
    return frames.end
      ? 'Connect a Start frame, and an End frame when the video should land on a second picture.'
      : `${modelName} takes a start frame only.`;
  }
  return references.keepsStart
    ? `A run uses ${framesWords}, or references. ${modelName} keeps its start frame beside references.`
    : `A run uses ${framesWords}, or references, not both.`;
}

export interface TextInputNodeData extends BaseWorkflowNodeData {
  text: string;
}

export interface NoteNodeData extends BaseWorkflowNodeData {
  text: string;
}

export interface ImageInputNodeData extends BaseWorkflowNodeData {
  imageUrl: string | null;
  storagePath: string | null;
  referenceHandle: string | null;
  templateInput: WorkflowTemplateInputConfig;
  seedanceAsset: SeedanceAssetMetadata;
}

export interface VideoInputNodeData extends BaseWorkflowNodeData {
  videoUrl: string | null;
  storagePath: string | null;
  durationSeconds: number | null;
  templateInput: WorkflowTemplateInputConfig;
  seedanceAsset: SeedanceAssetMetadata;
}

export type WorkflowTemplateInputMode = 'consumer' | 'fixed';

export interface WorkflowTemplateInputConfig {
  mode: WorkflowTemplateInputMode;
  key: string;
  label: string;
  guidance: string;
  required: true;
}

export type WorkflowApprovalMediaKind = 'image' | 'video';

export interface ApprovalGateNodeData extends BaseWorkflowNodeData {
  mediaKind: WorkflowApprovalMediaKind;
  label: string;
  allowRetry: boolean;
}

export interface AudioInputNodeData extends BaseWorkflowNodeData {
  audioUrl: string | null;
  storagePath: string | null;
  seedanceAsset: SeedanceAssetMetadata;
}

export interface WorkflowReferenceElement extends ImageElementDescriptor {
  url: string | null;
}

interface WorkflowReferenceBinding {
  edgeId: string;
  handle: string | null;
}

type WorkflowElementBinding = WorkflowReferenceBinding;

export interface WorkflowMultiPrompt {
  id: string;
  prompt: string;
  duration: number;
}

export interface ImageGenerateNodeData extends BaseWorkflowNodeData {
  model: ImageModelId;
  aspectRatio: string;
  resolution: ImageResolution;
  outputFormat: ImageOutputFormat;
  googleSearch: boolean;
  referenceHandle: string | null;
  referenceBindings: WorkflowReferenceBinding[];
  elements: WorkflowReferenceElement[];
}

export interface VideoGenerateNodeData extends BaseWorkflowNodeData {
  model: VideoModelId;
  aspectRatio: string;
  duration: number;
  mode: string;
  sound: boolean;
  resolution: string;
  fixedLens: boolean;
  referenceMode: 'frames' | 'elements';
  referenceBindings: WorkflowReferenceBinding[];
  elements: WorkflowReferenceElement[];
  isMultiShot: boolean;
  multiPrompts: WorkflowMultiPrompt[];
}

export interface MotionGenerateNodeData extends BaseWorkflowNodeData {
  model: MotionModelId;
  mode: '720p' | '1080p';
  characterOrientation: 'video' | 'image';
}

export interface DialogueTurn {
  id: string;
  voice: string;
  text: string;
}

export interface VoiceoverGenerateNodeData extends BaseWorkflowNodeData {
  model: VoiceoverModelId;
  voice: string;
  languageCode: string;
  stability: number;
  similarityBoost: number;
  style: number;
  speed: number;
  timestamps: boolean;
  dialogueTurns: DialogueTurn[];
}

export interface MusicGenerateNodeData extends BaseWorkflowNodeData {
  model: 'music-v1';
  duration: number;
  mood: string;
}

export interface SoundEffectsGenerateNodeData extends BaseWorkflowNodeData {
  model: SoundEffectModelId;
  duration: number;
  loop: boolean;
  promptInfluence: number;
  outputFormat: 'mp3' | 'wav';
}

export interface GroupNodeData extends BaseWorkflowNodeData {
  color: string;
}

/**
 * Where a frame step takes its picture: the clip's first frame, its last (the last frame of one
 * clip as the next clip's start frame chains them), or the one shown `atSeconds` into it.
 */
export type WorkflowFramePosition = 'first' | 'last' | 'at';

/** A utility step: one picture of a clip, made on the server with ffmpeg (media-edit.ts). */
export interface VideoFrameNodeData extends BaseWorkflowNodeData {
  position: WorkflowFramePosition;
  atSeconds: number;
}

/** A utility step: the part of a clip from `startSeconds` to `endSeconds`, or to its end when null. */
export interface VideoTrimNodeData extends BaseWorkflowNodeData {
  startSeconds: number;
  endSeconds: number | null;
}

/** How a join fits a clip of another shape to its first clip's frame: whole with black bars, or cropped to fill. */
export type WorkflowJoinFit = 'fit' | 'fill';

/**
 * A utility step: two to four clips one after another, in the order of the points they come into
 * (CLIP 1 to CLIP 4), each fitted to the first clip's size and frame rate.
 */
export interface VideoJoinNodeData extends BaseWorkflowNodeData {
  fit: WorkflowJoinFit;
}

/** Whether an Add audio step's track takes the clip's sound's place or plays over it. */
export type WorkflowAudioTrackMode = 'replace' | 'mix';

/** A utility step: a track as a clip's sound, or over it, cut (or repeated, `loop`) to the clip's length. */
export interface VideoAudioNodeData extends BaseWorkflowNodeData {
  mode: WorkflowAudioTrackMode;
  loop: boolean;
  /** 0 to 2, 1 as the track is. */
  trackVolume: number;
}

/** Where a split cuts its clip: at its strongest change of picture, or at a time the creator sets. */
export type WorkflowSplitCutAt = 'scene' | 'time';

/**
 * A utility step: a clip in two at one cut, the part before it on the step's `video` point and
 * the part after it on `video-after` (AFTER). `atSeconds` is the cut in time mode, and where it
 * cuts in scene mode when the clip has no change of picture strong enough to be one.
 */
export interface VideoSplitNodeData extends BaseWorkflowNodeData {
  cutAt: WorkflowSplitCutAt;
  atSeconds: number | null;
}

/** What a source point puts out: a split's AFTER point is a clip like any `video` point. */
export function workflowSourceMedia(handle: string | null | undefined): string | null | undefined {
  return handle === 'video-after' ? 'video' : handle;
}

/** Neither part of a split is shorter than this; `MEDIA_EDIT_SPLIT_MIN_PART_SECONDS` is held equal. */
export const WORKFLOW_SPLIT_MIN_PART_SECONDS = 0.5;

/** A join's points, in the order its clips play. */
export const WORKFLOW_JOIN_CLIP_HANDLES = ['clip-1', 'clip-2', 'clip-3', 'clip-4'] as const;
/** A join takes 2 to 4 clips (owner, 2026-12-01); `MEDIA_EDIT_JOIN_MAX_CLIPS` (media-edit.ts) is held equal. */
export const WORKFLOW_JOIN_MIN_CLIPS = 2;
export const WORKFLOW_JOIN_MAX_CLIPS = WORKFLOW_JOIN_CLIP_HANDLES.length;

export function isWorkflowJoinClipHandle(value: unknown): value is typeof WORKFLOW_JOIN_CLIP_HANDLES[number] {
  return (WORKFLOW_JOIN_CLIP_HANDLES as readonly string[]).includes(String(value));
}

/**
 * The utility steps. They run inside the run worker, on the server, with no provider and no
 * credits (owner, 2026-12-01: free, with caps), and published canvas templates refuse them.
 */
export const WORKFLOW_UTILITY_NODE_KINDS = ['video-frame', 'video-trim', 'video-join', 'video-audio', 'video-split'] as const;
export type WorkflowUtilityNodeKind = typeof WORKFLOW_UTILITY_NODE_KINDS[number];

/**
 * The longest clip a utility step takes (owner, 2026-12-01). `MEDIA_EDIT_MAX_INPUT_SECONDS`
 * (media-edit.ts) is what the server holds a run to; this is what the canvas says before one,
 * and workflow-utility-steps.test.ts holds the two equal.
 */
export const WORKFLOW_UTILITY_MAX_INPUT_SECONDS = 60;

export function isWorkflowUtilityNodeKind(value: unknown): value is WorkflowUtilityNodeKind {
  return (WORKFLOW_UTILITY_NODE_KINDS as readonly string[]).includes(String(value));
}

export function isWorkflowUtilityNode(node: Pick<WorkflowCanvasNode, 'type'>): boolean {
  return isWorkflowUtilityNodeKind(node.type);
}

export type WorkflowNodeData =
  | TextInputNodeData
  | NoteNodeData
  | ImageInputNodeData
  | VideoInputNodeData
  | AudioInputNodeData
  | ImageGenerateNodeData
  | VideoGenerateNodeData
  | MotionGenerateNodeData
  | VoiceoverGenerateNodeData
  | MusicGenerateNodeData
  | SoundEffectsGenerateNodeData
  | ApprovalGateNodeData
  | GroupNodeData
  | VideoFrameNodeData
  | VideoTrimNodeData
  | VideoJoinNodeData
  | VideoAudioNodeData
  | VideoSplitNodeData;

export type WorkflowCanvasNode = Node<WorkflowNodeData, WorkflowNodeKind>;
export type WorkflowCanvasEdge = Edge;

export interface WorkflowCanvasGraph {
  version: number;
  nodes: WorkflowCanvasNode[];
  edges: WorkflowCanvasEdge[];
  viewport: Viewport;
}

export interface WorkflowCanvasListItem {
  id: string;
  title: string;
  updated_at: string;
  revision: number;
  status: WorkflowCanvasStatus;
  published_at: string | null;
  preview: WorkflowCanvasPreview;
  node_count: number;
  connection_count: number;
  output_kinds: WorkflowCanvasOutputKind[];
}

export type WorkflowCanvasOutputKind = 'image' | 'video' | 'audio';

export interface WorkflowCanvasPreviewNode {
  id: string;
  type: WorkflowNodeKind;
  position: { x: number; y: number };
}

export interface WorkflowCanvasPreviewEdge {
  source: string;
  target: string;
}

export interface WorkflowCanvasPreview {
  nodes: WorkflowCanvasPreviewNode[];
  edges: WorkflowCanvasPreviewEdge[];
  truncated: boolean;
}

export type WorkflowGraphSerializationMode = 'storage' | 'client-save' | 'share-export' | 'template-compile';

interface SerializedWorkflowCanvasNode {
  id: string;
  type: WorkflowNodeKind;
  position: { x: number; y: number };
  data: Record<string, unknown>;
  draggable: boolean;
}

interface SerializedWorkflowCanvasEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
}

export interface SerializedWorkflowCanvasGraph {
  version: number;
  nodes: SerializedWorkflowCanvasNode[];
  edges: SerializedWorkflowCanvasEdge[];
  viewport: Viewport;
}

export interface SerializeWorkflowGraphOptions {
  mode?: WorkflowGraphSerializationMode;
  /**
   * For a share (`share-export`): whether an input's prepared Seedance asset goes into it, read on the
   * input's own record, its link included, before the share drops the link. Its id runs the file it was
   * prepared from for anyone who imports the share, so one left out leaves the input empty to fill.
   * Every asset goes where this is not given.
   */
  sharesSeedanceAsset?: (asset: SeedanceAssetMetadata) => boolean;
}

export interface WorkflowCanvasRecord {
  id: string;
  title: string;
  graph: WorkflowCanvasGraph;
  created_at: string;
  updated_at: string;
  revision: number;
  status: WorkflowCanvasStatus;
  published_at: string | null;
}

export type WorkflowCanvasStatus = 'draft' | 'published';

interface WorkflowNodeHandleSchema {
  inputs: WorkflowHandleType[];
  outputs: WorkflowHandleType[];
}

export interface WorkflowCanvasRunStepRecord {
  id: string;
  node_id: string;
  status: WorkflowRunStatus | 'queued';
  generation_id: string | null;
  input_snapshot: Record<string, unknown> | null;
  output_snapshot: Record<string, unknown> | null;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
}

export interface WorkflowCanvasRunRecord {
  id: string;
  canvas_id: string;
  start_node_id: string;
  mode: 'node' | 'branch';
  status: 'processing' | 'awaiting_approval' | 'succeeded' | 'failed';
  created_at: string;
  finished_at: string | null;
  steps?: WorkflowCanvasRunStepRecord[];
}

export const DEFAULT_VIEWPORT: Viewport = { x: 0, y: 0, zoom: 0.85 };

const WORKFLOW_NODE_HANDLE_SCHEMAS: Record<WorkflowNodeKind, WorkflowNodeHandleSchema> = {
  'text-input': {
    inputs: ['prompt'],
    outputs: ['text'],
  },
  note: {
    inputs: [],
    outputs: [],
  },
  group: {
    inputs: [],
    outputs: [],
  },
  'image-input': {
    inputs: [],
    outputs: ['image'],
  },
  'video-input': {
    inputs: [],
    outputs: ['video'],
  },
  'audio-input': {
    inputs: [],
    outputs: ['audio'],
  },
  'image-generate': {
    inputs: ['prompt', 'image-reference'],
    outputs: ['image'],
  },
  'video-generate': {
    inputs: ['prompt', 'start-frame', 'end-frame', 'reference-image', 'reference-video', 'reference-audio', 'subject-image'],
    outputs: ['video'],
  },
  'motion-generate': {
    inputs: ['reference-image', 'reference-video', 'prompt'],
    outputs: ['video'],
  },
  'voiceover-generate': {
    inputs: ['prompt'],
    outputs: ['audio'],
  },
  'music-generate': {
    inputs: ['prompt'],
    outputs: ['audio'],
  },
  'sound-effects-generate': {
    inputs: ['prompt'],
    outputs: ['audio'],
  },
  'approval-gate': {
    inputs: ['image', 'video'],
    outputs: ['image', 'video'],
  },
  'video-frame': {
    inputs: ['video'],
    outputs: ['image'],
  },
  'video-trim': {
    inputs: ['video'],
    outputs: ['video'],
  },
  'video-join': {
    inputs: [...WORKFLOW_JOIN_CLIP_HANDLES],
    outputs: ['video'],
  },
  'video-audio': {
    inputs: ['video', 'audio'],
    outputs: ['video'],
  },
  'video-split': {
    inputs: ['video'],
    outputs: ['video', 'video-after'],
  },
};

const EMPTY_RUN_STATE: WorkflowNodeRunState = {
  status: 'idle',
  generationId: null,
  outputUrl: null,
  error: null,
  cost: null,
  updatedAt: null,
};

const DEFAULT_IMAGE_GENERATE_MODEL: ImageModelId = 'nano-banana-2';
const DEFAULT_IMAGE_ASPECT_RATIO = '9:16';
const DEFAULT_IMAGE_RESOLUTION: ImageGenerateNodeData['resolution'] = '1K';
const DEFAULT_IMAGE_OUTPUT_FORMAT: ImageGenerateNodeData['outputFormat'] = 'jpg';
const DEFAULT_VIDEO_GENERATE_MODEL: VideoModelId = 'kling-3.0-video';
const DEFAULT_VIDEO_ASPECT_RATIO = '9:16';
const DEFAULT_VIDEO_MODE = 'std';

export function createNodeRunState(overrides?: Partial<WorkflowNodeRunState>): WorkflowNodeRunState {
  return { ...EMPTY_RUN_STATE, ...overrides };
}

function createNodeData(type: WorkflowNodeKind): WorkflowNodeData {
  switch (type) {
    case 'text-input':
      return { title: 'Prompt', subtitle: 'Text input', text: 'Describe the scene, offer, or instruction here.', runState: createNodeRunState() };
    case 'image-input':
      return {
        title: 'Image input',
        subtitle: 'Upload or connect image',
        imageUrl: null,
        storagePath: null,
        referenceHandle: null,
        templateInput: {
          mode: 'fixed',
          key: '',
          label: 'Your image',
          guidance: 'Upload a clear, well-lit image.',
          required: true,
        },
        seedanceAsset: createSeedanceAssetMetadata({ assetType: 'Image' }),
        runState: createNodeRunState(),
      };
    case 'video-input':
      return {
        title: 'Video input',
        subtitle: 'Upload or connect video',
        videoUrl: null,
        storagePath: null,
        durationSeconds: null,
        templateInput: {
          mode: 'fixed',
          key: '',
          label: 'Your video',
          guidance: 'Upload a clear reference video.',
          required: true,
        },
        seedanceAsset: createSeedanceAssetMetadata({ assetType: 'Video' }),
        runState: createNodeRunState(),
      };
    case 'audio-input':
      return {
        title: 'Audio input',
        subtitle: 'Upload or connect audio',
        audioUrl: null,
        storagePath: null,
        seedanceAsset: createSeedanceAssetMetadata({ assetType: 'Audio' }),
        runState: createNodeRunState(),
      };
    case 'image-generate':
      return {
        title: 'Image generator',
        subtitle: 'Nano Banana',
        model: DEFAULT_IMAGE_GENERATE_MODEL,
        aspectRatio: DEFAULT_IMAGE_ASPECT_RATIO,
        resolution: DEFAULT_IMAGE_RESOLUTION,
        outputFormat: DEFAULT_IMAGE_OUTPUT_FORMAT,
        googleSearch: false,
        referenceHandle: null,
        referenceBindings: [],
        elements: [],
        runState: createNodeRunState(),
      };
    case 'video-generate':
      return {
        title: 'Video generator',
        subtitle: 'Kling / Seedance / Veo',
        model: DEFAULT_VIDEO_GENERATE_MODEL,
        aspectRatio: DEFAULT_VIDEO_ASPECT_RATIO,
        duration: getDefaultVideoDuration(DEFAULT_VIDEO_GENERATE_MODEL),
        mode: DEFAULT_VIDEO_MODE,
        sound: false,
        resolution: '',
        fixedLens: false,
        referenceMode: 'frames',
        referenceBindings: [],
        elements: [],
        isMultiShot: false,
        multiPrompts: [
          { id: 'shot-1', prompt: '', duration: 5 },
        ],
        runState: createNodeRunState(),
      };
    case 'motion-generate':
      return {
        title: 'Motion control',
        subtitle: 'Character motion transfer',
        model: 'kling-3.0',
        mode: '720p',
        characterOrientation: 'video',
        runState: createNodeRunState(),
      };
    case 'voiceover-generate':
      return {
        title: 'Voiceover',
        subtitle: 'ElevenLabs speech',
        model: 'text-to-speech-turbo-2-5',
        voice: 'Rachel',
        languageCode: 'en',
        stability: 0.4,
        similarityBoost: 0.8,
        style: 0,
        speed: 1,
        timestamps: false,
        dialogueTurns: [
          { id: 'turn-1', voice: 'Rachel', text: 'Hey, I finally found a workflow that makes voiceover drafts feel instant.' },
          { id: 'turn-2', voice: 'Adam', text: 'Perfect, let us turn that into a clean back-and-forth demo.' },
        ],
        runState: createNodeRunState(),
      };
    case 'music-generate':
      return {
        title: 'Music',
        subtitle: 'Background score',
        model: 'music-v1',
        duration: 30,
        mood: 'uplifting electronic',
        runState: createNodeRunState(),
      };
    case 'sound-effects-generate':
      return {
        title: 'Sound effects',
        subtitle: 'ElevenLabs SFX',
        model: 'sound-effect-v2',
        duration: 5,
        loop: false,
        promptInfluence: 0.3,
        outputFormat: 'mp3',
        runState: createNodeRunState(),
      };
    case 'approval-gate':
      return {
        title: 'Approval',
        subtitle: 'Pause for consumer review',
        mediaKind: 'image',
        label: 'Review generated image',
        allowRetry: true,
        runState: createNodeRunState(),
      };
    case 'note':
      return { title: 'Note', subtitle: 'Canvas note', text: 'Use this space for instructions, references, or team context.', runState: createNodeRunState() };
    case 'group':
      return { title: 'Group', subtitle: 'Visual grouping', color: 'amber', runState: createNodeRunState() };
    case 'video-frame':
      // The last frame by default: the one that starts the next clip of a chain.
      return { title: 'Take a frame', subtitle: 'From a clip', position: 'last', atSeconds: 0, runState: createNodeRunState() };
    case 'video-trim':
      return { title: 'Trim', subtitle: 'Part of a clip', startSeconds: 0, endSeconds: null, runState: createNodeRunState() };
    case 'video-join':
      return { title: 'Join clips', subtitle: 'One after another', fit: 'fit', runState: createNodeRunState() };
    case 'video-audio':
      return { title: 'Add audio', subtitle: 'A track on a clip', mode: 'replace', loop: false, trackVolume: 1, runState: createNodeRunState() };
    case 'video-split':
      return { title: 'Split at the cut', subtitle: 'Before and after', cutAt: 'scene', atSeconds: null, runState: createNodeRunState() };
  }
}

export function createWorkflowNode(type: WorkflowNodeKind, position: { x: number; y: number }): WorkflowCanvasNode {
  return {
    id: `${type}-${crypto.randomUUID()}`,
    type,
    position,
    data: createNodeData(type),
    draggable: true,
  };
}

export function createStarterGraph(): WorkflowCanvasGraph {
  const prompt = createWorkflowNode('text-input', { x: 120, y: 60 });
  const imageInput = createWorkflowNode('image-input', { x: 120, y: 280 });
  const imageGen = createWorkflowNode('image-generate', { x: 460, y: 40 });
  const videoGen = createWorkflowNode('video-generate', { x: 460, y: 240 });
  const motionGen = createWorkflowNode('motion-generate', { x: 840, y: 240 });
  const note = createWorkflowNode('note', { x: 120, y: 500 });

  return normalizeWorkflowGraph({
    version: WORKFLOW_GRAPH_VERSION,
    viewport: DEFAULT_VIEWPORT,
    nodes: [
      { ...prompt, data: { ...(prompt.data as TextInputNodeData), text: 'UGC creator in a warmly lit room introducing the product and landing a strong CTA.' } },
      imageInput,
      videoGen,
      imageGen,
      motionGen,
      { ...note, data: { ...(note.data as NoteNodeData), text: 'Starter template: prompt can branch into image and video generation. Image output can feed the video generator for first-frame setups.' } },
    ],
    edges: [
      createCanvasEdge(prompt.id, 'text', imageGen.id, 'prompt'),
      createCanvasEdge(prompt.id, 'text', videoGen.id, 'prompt'),
      createCanvasEdge(imageInput.id, 'image', videoGen.id, 'start-frame'),
      createCanvasEdge(videoGen.id, 'video', motionGen.id, 'reference-video'),
      createCanvasEdge(imageInput.id, 'image', motionGen.id, 'reference-image'),
    ],
  });
}

/**
 * A focused starting point for reusable transformation templates. The creator
 * can keep, replace, or reconnect every node; consumers only see the two
 * classified upload slots and approval checkpoints derived from this graph.
 */
export function createTemplateReadyStarterGraph(): WorkflowCanvasGraph {
  const personInput = createWorkflowNode('image-input', { x: 60, y: 120 });
  const vehicleInput = createWorkflowNode('image-input', { x: 60, y: 420 });
  const openingPrompt = createWorkflowNode('text-input', { x: 380, y: 40 });
  const finalPrompt = createWorkflowNode('text-input', { x: 380, y: 500 });
  const videoPrompt = createWorkflowNode('text-input', { x: 1080, y: 650 });
  const openingImage = createWorkflowNode('image-generate', { x: 720, y: 80 });
  const finalImage = createWorkflowNode('image-generate', { x: 720, y: 440 });
  const openingApproval = createWorkflowNode('approval-gate', { x: 1060, y: 100 });
  const finalApproval = createWorkflowNode('approval-gate', { x: 1060, y: 460 });
  const video = createWorkflowNode('video-generate', { x: 1420, y: 280 });

  return normalizeWorkflowGraph({
    version: WORKFLOW_GRAPH_VERSION,
    viewport: { x: 28, y: 74, zoom: 0.67 },
    nodes: [
      {
        ...personInput,
        data: normalizeNodeData('image-input', {
          ...personInput.data,
          title: 'Person photo',
          subtitle: 'Consumer upload · required',
          referenceHandle: '@person',
          templateInput: {
            mode: 'consumer',
            key: 'person',
            label: 'Your photo',
            guidance: 'Use a clear photo with your face and body visible.',
            required: true,
          },
        }),
      },
      {
        ...vehicleInput,
        data: normalizeNodeData('image-input', {
          ...vehicleInput.data,
          title: 'Vehicle photo',
          subtitle: 'Consumer upload · required',
          referenceHandle: '@vehicle',
          templateInput: {
            mode: 'consumer',
            key: 'vehicle',
            label: 'Your vehicle',
            guidance: 'Use a full side or three-quarter view of the vehicle.',
            required: true,
          },
        }),
      },
      {
        ...openingPrompt,
        data: normalizeNodeData('text-input', {
          ...openingPrompt.data,
          title: 'Opening frame prompt',
          text: 'Create a cinematic opening frame that preserves @person and @vehicle before the transformation begins.',
        }),
      },
      {
        ...finalPrompt,
        data: normalizeNodeData('text-input', {
          ...finalPrompt.data,
          title: 'Final frame prompt',
          text: 'Transform @person and @vehicle into a dramatic supernatural rider and blazing infernal vehicle while preserving identity and composition.',
        }),
      },
      {
        ...videoPrompt,
        data: normalizeNodeData('text-input', {
          ...videoPrompt.data,
          title: 'Transition prompt',
          text: 'A fast cinematic transformation builds from the opening frame into the final supernatural rider, with coherent motion and a strong final hold.',
        }),
      },
      { ...openingImage, data: normalizeNodeData('image-generate', { ...openingImage.data, title: 'Opening image' }) },
      { ...finalImage, data: normalizeNodeData('image-generate', { ...finalImage.data, title: 'Final image' }) },
      {
        ...openingApproval,
        data: normalizeNodeData('approval-gate', {
          ...openingApproval.data,
          mediaKind: 'image',
          label: 'Review opening image',
        }),
      },
      {
        ...finalApproval,
        data: normalizeNodeData('approval-gate', {
          ...finalApproval.data,
          mediaKind: 'image',
          label: 'Review final image',
        }),
      },
      { ...video, data: normalizeNodeData('video-generate', { ...video.data, title: 'Final video' }) },
    ],
    edges: [
      createCanvasEdge(openingPrompt.id, 'text', openingImage.id, 'prompt'),
      createCanvasEdge(personInput.id, 'image', openingImage.id, 'image-reference'),
      createCanvasEdge(vehicleInput.id, 'image', openingImage.id, 'image-reference'),
      createCanvasEdge(finalPrompt.id, 'text', finalImage.id, 'prompt'),
      createCanvasEdge(personInput.id, 'image', finalImage.id, 'image-reference'),
      createCanvasEdge(vehicleInput.id, 'image', finalImage.id, 'image-reference'),
      createCanvasEdge(openingImage.id, 'image', openingApproval.id, 'image'),
      createCanvasEdge(finalImage.id, 'image', finalApproval.id, 'image'),
      createCanvasEdge(openingApproval.id, 'image', video.id, 'start-frame'),
      createCanvasEdge(finalApproval.id, 'image', video.id, 'end-frame'),
      createCanvasEdge(videoPrompt.id, 'text', video.id, 'prompt'),
    ],
  });
}

export function createCanvasEdge(source: string, sourceHandle: WorkflowHandleType, target: string, targetHandle: WorkflowHandleType): WorkflowCanvasEdge {
  return {
    id: `${source}:${sourceHandle}->${target}:${targetHandle}`,
    source,
    target,
    sourceHandle,
    targetHandle,
  };
}

function serializeWorkflowNodeData(
  type: WorkflowNodeKind,
  data: Partial<WorkflowNodeData> | undefined,
  mode: WorkflowGraphSerializationMode,
  sharesSeedanceAsset?: SerializeWorkflowGraphOptions['sharesSeedanceAsset']
): Record<string, unknown> {
  const normalizedData = normalizeNodeData(type, data);
  const normalized = normalizedData as Record<string, unknown>;

  if (mode === 'client-save') {
    const editableData = { ...normalized };
    delete editableData.runState;
    return editableData;
  }

  if (mode === 'share-export') {
    return sanitizeWorkflowNodeDataForShare(type, normalizedData, sharesSeedanceAsset);
  }

  if (mode === 'template-compile') {
    return sanitizeWorkflowNodeDataForTemplateCompile(type, normalizedData);
  }

  return {
    ...normalized,
    runState: createNodeRunState((normalized.runState as Partial<WorkflowNodeRunState> | undefined) ?? undefined),
  };
}

function sanitizeWorkflowNodeDataForTemplateCompile(
  type: WorkflowNodeKind,
  data: WorkflowNodeData
): Record<string, unknown> {
  const editableData = {
    ...(data as Record<string, unknown>),
  };
  delete editableData.runState;

  if (type === 'image-input') {
    const typed = data as ImageInputNodeData;
    const isConsumerInput = typed.templateInput.mode === 'consumer';
    return {
      ...editableData,
      imageUrl: null,
      storagePath: isConsumerInput ? null : typed.storagePath,
      seedanceAsset: isConsumerInput
        ? createSeedanceAssetMetadata({ assetType: 'Image' })
        : sanitizeSeedanceAssetMetadataForTemplate(typed.seedanceAsset),
    };
  }

  if (type === 'video-input') {
    const typed = data as VideoInputNodeData;
    const isConsumerInput = typed.templateInput.mode === 'consumer';
    return {
      ...editableData,
      videoUrl: null,
      storagePath: isConsumerInput ? null : typed.storagePath,
      durationSeconds: isConsumerInput ? null : typed.durationSeconds,
      seedanceAsset: isConsumerInput
        ? createSeedanceAssetMetadata({ assetType: 'Video' })
        : sanitizeSeedanceAssetMetadataForTemplate(typed.seedanceAsset),
    };
  }

  if (type === 'audio-input') {
    return sanitizeWorkflowNodeDataForShare(type, data);
  }

  return editableData;
}

function sanitizeWorkflowReferenceElementsForShare(elements: WorkflowReferenceElement[]) {
  return elements.map((element) => ({
    id: element.id,
    displayName: element.displayName,
    handle: element.handle,
  }));
}

/**
 * A template's fixed input's asset as the server compiler keeps it, without the link it was prepared
 * from. The compiled graph stays private, and its hash pins the version a test run proved, so it keeps
 * what it always has; the publish clears the asset itself (`copyFixedAssets`).
 */
function sanitizeSeedanceAssetMetadataForTemplate(metadata: SeedanceAssetMetadata) {
  return createSeedanceAssetMetadata({
    assetId: metadata.assetId,
    assetType: metadata.assetType,
    status: metadata.status,
    sourceUrl: null,
    error: metadata.error,
    lastCheckedAt: metadata.lastCheckedAt,
  });
}

function sanitizeSeedanceAssetMetadataForShare(
  metadata: SeedanceAssetMetadata,
  shares: SerializeWorkflowGraphOptions['sharesSeedanceAsset'] = () => true
) {
  // Left out whole: an input with no asset, which its importer fills and prepares as their own.
  if (!shares(metadata)) {
    return createSeedanceAssetMetadata({ assetType: metadata.assetType });
  }
  // The provider's error can name the file it could not read, the sharer's upload, path and all
  // (2026-11-04 re-review): it stays out with the link the asset was prepared from.
  return { ...sanitizeSeedanceAssetMetadataForTemplate(metadata), error: null };
}

function sanitizeWorkflowNodeDataForShare(
  type: WorkflowNodeKind,
  data: WorkflowNodeData,
  sharesSeedanceAsset?: SerializeWorkflowGraphOptions['sharesSeedanceAsset']
): Record<string, unknown> {
  const editableData = {
    ...(data as Record<string, unknown>),
  };
  delete editableData.runState;

  switch (type) {
    case 'image-input':
      return {
        ...editableData,
        imageUrl: null,
        storagePath: null,
        seedanceAsset: sanitizeSeedanceAssetMetadataForShare((data as ImageInputNodeData).seedanceAsset, sharesSeedanceAsset),
      };
    case 'video-input':
      return {
        ...editableData,
        videoUrl: null,
        storagePath: null,
        durationSeconds: null,
        seedanceAsset: sanitizeSeedanceAssetMetadataForShare((data as VideoInputNodeData).seedanceAsset, sharesSeedanceAsset),
      };
    case 'audio-input':
      return {
        ...editableData,
        audioUrl: null,
        storagePath: null,
        seedanceAsset: sanitizeSeedanceAssetMetadataForShare((data as AudioInputNodeData).seedanceAsset, sharesSeedanceAsset),
      };
    case 'image-generate':
      return {
        ...editableData,
        elements: sanitizeWorkflowReferenceElementsForShare((data as ImageGenerateNodeData).elements),
      };
    case 'video-generate':
      return {
        ...editableData,
        elements: sanitizeWorkflowReferenceElementsForShare((data as VideoGenerateNodeData).elements),
      };
    default:
      return editableData;
  }
}

export function serializeWorkflowGraph(
  value: Partial<WorkflowCanvasGraph> | null | undefined,
  options?: SerializeWorkflowGraphOptions
): SerializedWorkflowCanvasGraph {
  const mode = options?.mode ?? 'storage';
  const graph = normalizeWorkflowGraph(value);

  return {
    version: graph.version,
    viewport: normalizeViewport(graph.viewport),
    nodes: graph.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      position: {
        x: node.position.x,
        y: node.position.y,
      },
      data: serializeWorkflowNodeData(node.type, node.data, mode, options?.sharesSeedanceAsset),
      draggable: node.draggable ?? true,
    })),
    edges: graph.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle ?? null,
      targetHandle: edge.targetHandle ?? null,
    })),
  };
}

export function createWorkflowShareSnapshotGraph(
  value: Partial<WorkflowCanvasGraph> | null | undefined,
  options: Pick<SerializeWorkflowGraphOptions, 'sharesSeedanceAsset'> = {}
): SerializedWorkflowCanvasGraph {
  return serializeWorkflowGraph(value, { mode: 'share-export', sharesSeedanceAsset: options.sharesSeedanceAsset });
}

/**
 * Produces the private, server-compiler snapshot used for an immutable
 * template version. Consumer uploads and every run result are removed; fixed
 * inputs retain only their durable storage paths so the server can copy them
 * into versioned template storage.
 */
export function createTemplateVersionSnapshotGraph(
  value: Partial<WorkflowCanvasGraph> | null | undefined,
  outputNodeId?: string | null
): SerializedWorkflowCanvasGraph {
  const graph = normalizeWorkflowGraph(value);
  if (!outputNodeId) {
    return serializeWorkflowGraph(graph, { mode: 'template-compile' });
  }

  const path = getWorkflowAncestorPath(graph, outputNodeId);
  const nodeIds = new Set(path.nodeIds);
  const edgeIds = new Set(path.edgeIds);
  return serializeWorkflowGraph({
    ...graph,
    nodes: graph.nodes.filter((node) => nodeIds.has(node.id)),
    edges: graph.edges.filter((edge) => edgeIds.has(edge.id)),
  }, { mode: 'template-compile' });
}

export function createWorkflowGraphHash(
  graph: Partial<WorkflowCanvasGraph> | null | undefined,
  options?: SerializeWorkflowGraphOptions
): string {
  const serialized = JSON.stringify(serializeWorkflowGraph(graph, options));
  let hash = 5381;

  for (let index = 0; index < serialized.length; index += 1) {
    hash = ((hash << 5) + hash) + serialized.charCodeAt(index);
  }

  return (hash >>> 0).toString(16);
}

export function normalizeWorkflowGraph(value: Partial<WorkflowCanvasGraph> | null | undefined): WorkflowCanvasGraph {
  const rawNodes = Array.isArray(value?.nodes) ? value.nodes : [];
  const rawEdges = Array.isArray(value?.edges) ? value.edges : [];

  const nodes = rawNodes.map((node) => normalizeNode(node)).filter(Boolean) as WorkflowCanvasNode[];
  return syncWorkflowGraphElementBindings({
    version: typeof value?.version === 'number'
      ? Math.max(WORKFLOW_GRAPH_VERSION, value.version)
      : WORKFLOW_GRAPH_VERSION,
    viewport: normalizeViewport(value?.viewport),
    nodes,
    edges: rawEdges.filter((edge): edge is WorkflowCanvasEdge => Boolean(edge?.id && edge.source && edge.target)),
  });
}

export function mergeWorkflowCanvasGraph(
  existingValue: Partial<WorkflowCanvasGraph> | null | undefined,
  incomingValue: Partial<WorkflowCanvasGraph> | null | undefined
): SerializedWorkflowCanvasGraph {
  const existingGraph = normalizeWorkflowGraph(existingValue);
  const incomingGraph = normalizeWorkflowGraph(incomingValue);
  const existingNodeMap = new Map(existingGraph.nodes.map((node) => [node.id, node]));

  return serializeWorkflowGraph({
    ...incomingGraph,
    nodes: incomingGraph.nodes.map((node) => {
      const existingNode = existingNodeMap.get(node.id);
      const nextRunState = existingNode && existingNode.type === node.type
        ? existingNode.data.runState
        : createNodeRunState();

      return {
        ...node,
        data: normalizeNodeData(node.type, {
          ...node.data,
          runState: nextRunState,
        }),
      };
    }),
  });
}

function normalizeViewport(value: Partial<Viewport> | undefined): Viewport {
  return {
    x: typeof value?.x === 'number' ? value.x : DEFAULT_VIEWPORT.x,
    y: typeof value?.y === 'number' ? value.y : DEFAULT_VIEWPORT.y,
    zoom: typeof value?.zoom === 'number' ? value.zoom : DEFAULT_VIEWPORT.zoom,
  };
}

function normalizeNode(node: Partial<WorkflowCanvasNode> | null | undefined): WorkflowCanvasNode | null {
  if (!node?.id || !node.type || !isWorkflowNodeKind(node.type)) {
    return null;
  }

  const data = normalizeNodeData(node.type, node.data as Partial<WorkflowNodeData> | undefined);
  return {
    id: node.id,
    type: node.type,
    position: {
      x: typeof node.position?.x === 'number' ? node.position.x : 0,
      y: typeof node.position?.y === 'number' ? node.position.y : 0,
    },
    data,
    width: node.width,
    height: node.height,
    selected: node.selected,
    draggable: node.draggable ?? true,
  };
}

export function normalizeNodeData(type: WorkflowNodeKind, data?: Partial<WorkflowNodeData>): WorkflowNodeData {
  const base = createNodeData(type);
  const metadata = data as Partial<BaseWorkflowNodeData> | undefined;
  const runState = createNodeRunState((data as Partial<BaseWorkflowNodeData> | undefined)?.runState);
  const title = typeof metadata?.title === 'string' && metadata.title.trim() ? metadata.title : base.title;
  const subtitle = typeof metadata?.subtitle === 'string' && metadata.subtitle.trim()
    ? metadata.subtitle
    : base.subtitle;
  const assistantMetadata = normalizeAssistantNodeMetadata(metadata);

  switch (type) {
    case 'text-input':
      return { ...(base as TextInputNodeData), ...assistantMetadata, title, subtitle, text: typeof (data as TextInputNodeData | undefined)?.text === 'string' ? (data as TextInputNodeData).text : (base as TextInputNodeData).text, runState };
    case 'note':
      return { ...(base as NoteNodeData), ...assistantMetadata, title, subtitle, text: typeof (data as NoteNodeData | undefined)?.text === 'string' ? (data as NoteNodeData).text : (base as NoteNodeData).text, runState };
    case 'image-input':
      return {
        ...(base as ImageInputNodeData),
        ...assistantMetadata,
        title,
        subtitle,
        imageUrl: typeof (data as ImageInputNodeData | undefined)?.imageUrl === 'string' ? (data as ImageInputNodeData).imageUrl : null,
        storagePath: typeof (data as ImageInputNodeData | undefined)?.storagePath === 'string' ? (data as ImageInputNodeData).storagePath : null,
        referenceHandle: normalizeWorkflowReferenceHandle((data as ImageInputNodeData | undefined)?.referenceHandle),
        templateInput: normalizeWorkflowTemplateInputConfig(
          (data as ImageInputNodeData | undefined)?.templateInput,
          (base as ImageInputNodeData).templateInput
        ),
        seedanceAsset: normalizeSeedanceAssetMetadata(
          (data as ImageInputNodeData | undefined)?.seedanceAsset,
          'Image',
          typeof (data as ImageInputNodeData | undefined)?.imageUrl === 'string'
            ? (data as ImageInputNodeData).imageUrl
            : null
        ),
        runState,
      };
    case 'video-input':
      return {
        ...(base as VideoInputNodeData),
        ...assistantMetadata,
        title,
        subtitle,
        videoUrl: typeof (data as VideoInputNodeData | undefined)?.videoUrl === 'string' ? (data as VideoInputNodeData).videoUrl : null,
        storagePath: typeof (data as VideoInputNodeData | undefined)?.storagePath === 'string' ? (data as VideoInputNodeData).storagePath : null,
        durationSeconds: typeof (data as VideoInputNodeData | undefined)?.durationSeconds === 'number'
          ? (data as VideoInputNodeData).durationSeconds
          : null,
        templateInput: normalizeWorkflowTemplateInputConfig(
          (data as VideoInputNodeData | undefined)?.templateInput,
          (base as VideoInputNodeData).templateInput
        ),
        seedanceAsset: normalizeSeedanceAssetMetadata(
          (data as VideoInputNodeData | undefined)?.seedanceAsset,
          'Video',
          typeof (data as VideoInputNodeData | undefined)?.videoUrl === 'string'
            ? (data as VideoInputNodeData).videoUrl
            : null
        ),
        runState,
      };
    case 'audio-input':
      return {
        ...(base as AudioInputNodeData),
        ...assistantMetadata,
        title,
        subtitle,
        audioUrl: typeof (data as AudioInputNodeData | undefined)?.audioUrl === 'string' ? (data as AudioInputNodeData).audioUrl : null,
        storagePath: typeof (data as AudioInputNodeData | undefined)?.storagePath === 'string' ? (data as AudioInputNodeData).storagePath : null,
        seedanceAsset: normalizeSeedanceAssetMetadata(
          (data as AudioInputNodeData | undefined)?.seedanceAsset,
          'Audio',
          typeof (data as AudioInputNodeData | undefined)?.audioUrl === 'string'
            ? (data as AudioInputNodeData).audioUrl
            : null
        ),
        runState,
      };
    case 'image-generate':
      return normalizeImageGenerateNodeData({
        base: base as ImageGenerateNodeData,
        data: data as ImageGenerateNodeData | undefined,
        assistantMetadata,
        title,
        subtitle,
        runState,
      });
    case 'video-generate':
      return normalizeVideoGenerateNodeData({
        base: base as VideoGenerateNodeData,
        data: data as VideoGenerateNodeData | undefined,
        assistantMetadata,
        title,
        subtitle,
        runState,
      });
    case 'motion-generate':
      return {
        ...(base as MotionGenerateNodeData),
        ...assistantMetadata,
        title,
        subtitle,
        ...((data as MotionGenerateNodeData | undefined)?.model && !MOTION_MODELS[(data as MotionGenerateNodeData).model] ? { catalogSettings: data?.catalogSettings ?? {} } : {}),
        model: isMotionModel((data as MotionGenerateNodeData | undefined)?.model)
          ? (data as MotionGenerateNodeData).model
          : (base as MotionGenerateNodeData).model,
        mode: (data as MotionGenerateNodeData | undefined)?.mode === '1080p' ? '1080p' : '720p',
        characterOrientation: (data as MotionGenerateNodeData | undefined)?.characterOrientation === 'image' ? 'image' : 'video',
        runState,
      };
    case 'voiceover-generate':
      return {
        ...(base as VoiceoverGenerateNodeData),
        ...assistantMetadata,
        title,
        subtitle,
        model: normalizeVoiceoverModel((data as VoiceoverGenerateNodeData | undefined)?.model),
        voice: typeof (data as VoiceoverGenerateNodeData | undefined)?.voice === 'string' ? (data as VoiceoverGenerateNodeData).voice : (base as VoiceoverGenerateNodeData).voice,
        languageCode: getLegacyLanguageCode(data as VoiceoverGenerateNodeData | undefined) ?? (base as VoiceoverGenerateNodeData).languageCode,
        stability: normalizeNumericValue((data as VoiceoverGenerateNodeData | undefined)?.stability, (base as VoiceoverGenerateNodeData).stability),
        similarityBoost: normalizeNumericValue((data as VoiceoverGenerateNodeData | undefined)?.similarityBoost, (base as VoiceoverGenerateNodeData).similarityBoost),
        style: normalizeNumericValue((data as VoiceoverGenerateNodeData | undefined)?.style, (base as VoiceoverGenerateNodeData).style),
        speed: normalizeNumericValue((data as VoiceoverGenerateNodeData | undefined)?.speed, (base as VoiceoverGenerateNodeData).speed),
        timestamps: typeof (data as VoiceoverGenerateNodeData | undefined)?.timestamps === 'boolean' ? (data as VoiceoverGenerateNodeData).timestamps : (base as VoiceoverGenerateNodeData).timestamps,
        dialogueTurns: normalizeDialogueTurns((data as VoiceoverGenerateNodeData | undefined)?.dialogueTurns, (base as VoiceoverGenerateNodeData).dialogueTurns),
        runState,
      };
    case 'music-generate':
      return {
        ...(base as MusicGenerateNodeData),
        ...assistantMetadata,
        title,
        subtitle,
        model: 'music-v1',
        duration: typeof (data as MusicGenerateNodeData | undefined)?.duration === 'number' ? (data as MusicGenerateNodeData).duration : (base as MusicGenerateNodeData).duration,
        mood: typeof (data as MusicGenerateNodeData | undefined)?.mood === 'string' ? (data as MusicGenerateNodeData).mood : (base as MusicGenerateNodeData).mood,
        runState,
      };
    case 'sound-effects-generate':
      return {
        ...(base as SoundEffectsGenerateNodeData),
        ...assistantMetadata,
        title,
        subtitle,
        model: normalizeSoundEffectModel((data as SoundEffectsGenerateNodeData | undefined)?.model),
        duration: typeof (data as SoundEffectsGenerateNodeData | undefined)?.duration === 'number' ? (data as SoundEffectsGenerateNodeData).duration : (base as SoundEffectsGenerateNodeData).duration,
        loop: Boolean((data as SoundEffectsGenerateNodeData | undefined)?.loop),
        promptInfluence: normalizeNumericValue((data as SoundEffectsGenerateNodeData | undefined)?.promptInfluence, (base as SoundEffectsGenerateNodeData).promptInfluence),
        outputFormat: (data as SoundEffectsGenerateNodeData | undefined)?.outputFormat === 'wav' ? 'wav' : 'mp3',
        runState,
      };
    case 'approval-gate':
      return {
        ...(base as ApprovalGateNodeData),
        ...assistantMetadata,
        title,
        subtitle,
        mediaKind: (data as ApprovalGateNodeData | undefined)?.mediaKind === 'video' ? 'video' : 'image',
        label: typeof (data as ApprovalGateNodeData | undefined)?.label === 'string'
          ? (data as ApprovalGateNodeData).label
          : (base as ApprovalGateNodeData).label,
        allowRetry: (data as ApprovalGateNodeData | undefined)?.allowRetry !== false,
        runState,
      };
    case 'group':
      return { ...(base as GroupNodeData), ...assistantMetadata, title, subtitle, color: typeof (data as GroupNodeData | undefined)?.color === 'string' ? (data as GroupNodeData).color : (base as GroupNodeData).color, runState };
    case 'video-frame': {
      const frame = data as Partial<VideoFrameNodeData> | undefined;
      return {
        ...(base as VideoFrameNodeData),
        ...assistantMetadata,
        title,
        subtitle,
        position: frame?.position === 'first' || frame?.position === 'at' ? frame.position : 'last',
        atSeconds: normalizeUtilitySeconds(frame?.atSeconds) ?? 0,
        runState,
      };
    }
    case 'video-trim': {
      const trim = data as Partial<VideoTrimNodeData> | undefined;
      const endSeconds = normalizeUtilitySeconds(trim?.endSeconds);
      return {
        ...(base as VideoTrimNodeData),
        ...assistantMetadata,
        title,
        subtitle,
        startSeconds: normalizeUtilitySeconds(trim?.startSeconds) ?? 0,
        endSeconds: endSeconds !== null && endSeconds > 0 ? endSeconds : null,
        runState,
      };
    }
    case 'video-join': {
      const join = data as Partial<VideoJoinNodeData> | undefined;
      return {
        ...(base as VideoJoinNodeData),
        ...assistantMetadata,
        title,
        subtitle,
        fit: join?.fit === 'fill' ? 'fill' : 'fit',
        runState,
      };
    }
    case 'video-audio': {
      const audio = data as Partial<VideoAudioNodeData> | undefined;
      const volume = typeof audio?.trackVolume === 'number' && Number.isFinite(audio.trackVolume)
        ? Math.min(2, Math.max(0, Math.round(audio.trackVolume * 100) / 100))
        : 1;
      return {
        ...(base as VideoAudioNodeData),
        ...assistantMetadata,
        title,
        subtitle,
        mode: audio?.mode === 'mix' ? 'mix' : 'replace',
        loop: audio?.loop === true,
        trackVolume: volume,
        runState,
      };
    }
    case 'video-split': {
      const split = data as Partial<VideoSplitNodeData> | undefined;
      const atSeconds = normalizeUtilitySeconds(split?.atSeconds);
      return {
        ...(base as VideoSplitNodeData),
        ...assistantMetadata,
        title,
        subtitle,
        cutAt: split?.cutAt === 'time' ? 'time' : 'scene',
        atSeconds: atSeconds !== null && atSeconds > 0 ? atSeconds : null,
        runState,
      };
    }
  }
}

/** A time into a clip as a utility step keeps it: whole milliseconds, never negative; null for anything else. */
function normalizeUtilitySeconds(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 1000) / 1000;
}

function normalizeWorkflowTemplateInputConfig(
  value: unknown,
  fallback: WorkflowTemplateInputConfig
): WorkflowTemplateInputConfig {
  if (!value || typeof value !== 'object') {
    return { ...fallback };
  }

  const typedValue = value as Partial<WorkflowTemplateInputConfig>;
  const key = typeof typedValue.key === 'string'
    ? typedValue.key
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_')
        .replace(/^_+|_+$/g, '')
    : fallback.key;

  return {
    mode: typedValue.mode === 'consumer' ? 'consumer' : 'fixed',
    key,
    label: typeof typedValue.label === 'string' ? typedValue.label.slice(0, 80) : fallback.label,
    guidance: typeof typedValue.guidance === 'string' ? typedValue.guidance.slice(0, 240) : fallback.guidance,
    required: true,
  };
}

function normalizeImageGenerateNodeData(params: {
  base: ImageGenerateNodeData;
  data: ImageGenerateNodeData | undefined;
  assistantMetadata: ReturnType<typeof normalizeAssistantNodeMetadata>;
  title: string;
  subtitle?: string;
  runState: WorkflowNodeRunState;
}): ImageGenerateNodeData {
  const { base, data, assistantMetadata, title, subtitle, runState } = params;
  const model = isImageModel(data?.model) ? data.model : DEFAULT_IMAGE_GENERATE_MODEL;
  const modelConfig = IMAGE_MODELS[model];
  if (!modelConfig) return { ...base, ...data, ...assistantMetadata, catalogSettings: data?.catalogSettings ?? {}, title, subtitle, model, referenceHandle: normalizeWorkflowReferenceHandle(data?.referenceHandle), referenceBindings: normalizeWorkflowReferenceBindings(data?.referenceBindings), elements: normalizeWorkflowReferenceElements(data?.elements), runState };
  const aspectRatio = normalizeStringOption(
    data?.aspectRatio,
    modelConfig.aspectRatios,
    getPreferredOption(modelConfig.aspectRatios, base.aspectRatio, DEFAULT_IMAGE_ASPECT_RATIO)
  );
  const resolutionOptions = getImageResolutionOptions(model, aspectRatio);
  const resolution = normalizeStringOption(
    data?.resolution,
    resolutionOptions,
    getPreferredOption(resolutionOptions, base.resolution, DEFAULT_IMAGE_RESOLUTION)
  ) as ImageGenerateNodeData['resolution'];
  const outputFormat = normalizeStringOption(
    data?.outputFormat,
    modelConfig.outputFormats,
    getPreferredOption(modelConfig.outputFormats, base.outputFormat, DEFAULT_IMAGE_OUTPUT_FORMAT)
  ) as ImageGenerateNodeData['outputFormat'];

  return {
    ...base,
    ...assistantMetadata,
    title,
    subtitle,
    model,
    aspectRatio,
    resolution,
    outputFormat,
    googleSearch: modelConfig.supportsGoogleSearch ? Boolean(data?.googleSearch) : false,
    referenceHandle: normalizeWorkflowReferenceHandle(data?.referenceHandle),
    referenceBindings: normalizeWorkflowReferenceBindings(
      data?.referenceBindings ?? (data as Partial<ImageGenerateNodeData> & { elementBindings?: unknown } | undefined)?.elementBindings
    ),
    elements: normalizeWorkflowReferenceElements(data?.elements),
    runState,
  };
}

function normalizeVideoGenerateNodeData(params: {
  base: VideoGenerateNodeData;
  data: VideoGenerateNodeData | undefined;
  assistantMetadata: ReturnType<typeof normalizeAssistantNodeMetadata>;
  title: string;
  subtitle?: string;
  runState: WorkflowNodeRunState;
}): VideoGenerateNodeData {
  const { base, data, assistantMetadata, title, subtitle, runState } = params;
  const model = isVideoModel(data?.model) ? data.model : DEFAULT_VIDEO_GENERATE_MODEL;
  const modelConfig = VIDEO_MODELS[model];
  if (!modelConfig) return { ...base, ...data, ...assistantMetadata, catalogSettings: data?.catalogSettings ?? {}, title, subtitle, model, multiPrompts: normalizeWorkflowMultiPrompts(data?.multiPrompts), referenceBindings: normalizeWorkflowReferenceBindings(data?.referenceBindings), elements: normalizeWorkflowReferenceElements(data?.elements), runState };

  return {
    ...base,
    ...assistantMetadata,
    title,
    subtitle,
    model,
    aspectRatio: normalizeStringOption(
      data?.aspectRatio,
      modelConfig.aspectRatios,
      getPreferredOption(modelConfig.aspectRatios, base.aspectRatio, DEFAULT_VIDEO_ASPECT_RATIO)
    ),
    duration: normalizeVideoDuration(model, data?.duration, base.duration),
    mode: modelConfig.modeOptions.length > 0
      ? normalizeStringOption(
          data?.mode,
          modelConfig.modeOptions.map((option) => option.value),
          getPreferredOption(
            modelConfig.modeOptions.map((option) => option.value),
            base.mode,
            DEFAULT_VIDEO_MODE
          )
        )
      : '',
    sound: modelConfig.supportsSound ? Boolean(data?.sound) : false,
    resolution: modelConfig.resolutions.length > 0
      ? normalizeStringOption(
          data?.resolution,
          modelConfig.resolutions,
          getPreferredOption(modelConfig.resolutions, base.resolution)
        )
      : '',
    fixedLens: modelConfig.supportsFixedLens ? Boolean(data?.fixedLens) : false,
    referenceMode: data?.referenceMode === 'elements' ? 'elements' : 'frames',
    referenceBindings: normalizeWorkflowReferenceBindings(
      data?.referenceBindings ?? (data as Partial<VideoGenerateNodeData> & { elementBindings?: unknown } | undefined)?.elementBindings
    ),
    elements: normalizeWorkflowReferenceElements(data?.elements),
    isMultiShot: Boolean(data?.isMultiShot),
    multiPrompts: normalizeWorkflowMultiPrompts(data?.multiPrompts),
    runState,
  };
}

function normalizeAssistantNodeMetadata(
  data: Partial<BaseWorkflowNodeData> | undefined
) {
  return {
    ...(data?.catalogSettings && typeof data.catalogSettings === 'object' ? { catalogSettings: Object.fromEntries(Object.entries(data.catalogSettings).filter(([, value]) => ['string', 'boolean'].includes(typeof value) || (typeof value === 'number' && Number.isFinite(value)))) } : {}),
    managed: data?.managed === true,
    regionId: typeof data?.regionId === 'string' && data.regionId.trim() ? data.regionId.trim() : null,
    roleKey: typeof data?.roleKey === 'string' && data.roleKey.trim() ? data.roleKey.trim() : null,
    slotKey: typeof data?.slotKey === 'string' && data.slotKey.trim() ? data.slotKey.trim() : null,
  };
}

function normalizeWorkflowReferenceHandle(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (!normalized) {
    return null;
  }

  const handle = `@${normalized}`;
  return isValidElementHandle(handle) ? handle : null;
}

function normalizeSeedanceAssetMetadata(
  value: unknown,
  assetType: SeedanceAssetKind,
  fallbackSourceUrl: string | null
): SeedanceAssetMetadata {
  if (!value || typeof value !== 'object') {
    return createSeedanceAssetMetadata({
      assetType,
      sourceUrl: fallbackSourceUrl,
    });
  }

  const typedValue = value as Partial<SeedanceAssetMetadata>;
  const status = typedValue.status === 'processing' || typedValue.status === 'active' || typedValue.status === 'failed'
    ? typedValue.status
    : 'idle';

  return createSeedanceAssetMetadata({
    assetId: typeof typedValue.assetId === 'string' && typedValue.assetId.trim() ? typedValue.assetId : null,
    assetType: typedValue.assetType === 'Image' || typedValue.assetType === 'Video' || typedValue.assetType === 'Audio'
      ? typedValue.assetType
      : assetType,
    status,
    sourceUrl: typeof typedValue.sourceUrl === 'string' && typedValue.sourceUrl.trim()
      ? typedValue.sourceUrl
      : fallbackSourceUrl,
    error: typeof typedValue.error === 'string' && typedValue.error.trim() ? typedValue.error : null,
    lastCheckedAt: typeof typedValue.lastCheckedAt === 'string' && typedValue.lastCheckedAt.trim()
      ? typedValue.lastCheckedAt
      : null,
  });
}

function normalizeWorkflowReferenceBindings(value: unknown): WorkflowReferenceBinding[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const seenEdgeIds = new Set<string>();

  return value
    .map((binding) => {
      if (!binding || typeof binding !== 'object') {
        return null;
      }

      const typedBinding = binding as Partial<WorkflowElementBinding>;
      if (typeof typedBinding.edgeId !== 'string' || !typedBinding.edgeId.trim() || seenEdgeIds.has(typedBinding.edgeId)) {
        return null;
      }
      seenEdgeIds.add(typedBinding.edgeId);

      return {
        edgeId: typedBinding.edgeId,
        handle: normalizeWorkflowReferenceHandle(typedBinding.handle),
      } satisfies WorkflowReferenceBinding;
    })
    .filter((binding): binding is WorkflowReferenceBinding => Boolean(binding));
}

function normalizeWorkflowReferenceElements(value: unknown): WorkflowReferenceElement[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const usedHandles = new Set<string>();

  return value
    .map((element, index): WorkflowReferenceElement | null => {
      if (!element || typeof element !== 'object') {
        return null;
      }

      const typedElement = element as Partial<WorkflowReferenceElement>;
      if (typeof typedElement.id !== 'string' || !typedElement.id.trim()) {
        return null;
      }

      const displayName = normalizeElementDisplayName(typedElement.displayName, index + 1);
      let handle = typeof typedElement.handle === 'string' ? typedElement.handle : '';

      if (!isValidElementHandle(handle) || usedHandles.has(handle)) {
        handle = buildElementHandle(displayName, usedHandles, index + 1);
      } else {
        usedHandles.add(handle);
      }

      return {
        id: typedElement.id,
        displayName,
        handle,
        storagePath: typeof typedElement.storagePath === 'string' ? typedElement.storagePath : null,
        sourceGenerationId:
          typeof typedElement.sourceGenerationId === 'string'
            ? typedElement.sourceGenerationId
            : null,
        url: typeof typedElement.url === 'string' ? typedElement.url : null,
      } satisfies WorkflowReferenceElement;
    })
    .filter((element): element is WorkflowReferenceElement => element !== null);
}

function normalizeWorkflowMultiPrompts(value: unknown): WorkflowMultiPrompt[] {
  if (!Array.isArray(value) || value.length === 0) {
    return [{ id: 'shot-1', prompt: '', duration: 5 }];
  }

  const prompts = value
    .map((shot, index) => {
      if (!shot || typeof shot !== 'object') {
        return null;
      }

      const typedShot = shot as Partial<WorkflowMultiPrompt>;
      return {
        id:
          typeof typedShot.id === 'string' && typedShot.id.trim()
            ? typedShot.id
            : `shot-${index + 1}`,
        prompt: typeof typedShot.prompt === 'string' ? typedShot.prompt : '',
        duration:
          typeof typedShot.duration === 'number' && Number.isFinite(typedShot.duration)
            ? Math.max(1, Math.min(12, Math.round(typedShot.duration)))
            : 5,
      } satisfies WorkflowMultiPrompt;
    })
    .filter((shot): shot is WorkflowMultiPrompt => Boolean(shot));

  return prompts.length > 0 ? prompts : [{ id: 'shot-1', prompt: '', duration: 5 }];
}

// Catalog-published models need no bundled registry entry, so a model id is
// accepted by shape (the same shape the catalog routes accept) and resolved
// against the published catalog at render and run time.
function isVideoModel(value: unknown): value is VideoGenerateNodeData['model'] {
  return isModelCatalogId(value);
}

function isImageModel(value: unknown): value is ImageGenerateNodeData['model'] {
  return isModelCatalogId(value);
}

function isMotionModel(value: unknown): value is MotionGenerateNodeData['model'] {
  return isModelCatalogId(value);
}

function getPreferredOption(options: readonly string[], ...preferredValues: Array<string | undefined>): string {
  for (const preferredValue of preferredValues) {
    if (preferredValue && options.includes(preferredValue)) {
      return preferredValue;
    }
  }

  return options[0] || '';
}

function normalizeStringOption(
  value: unknown,
  options: readonly string[],
  fallback: string
): string {
  return typeof value === 'string' && options.includes(value) ? value : fallback;
}

function normalizeVideoDuration(
  model: VideoModelId,
  duration: unknown,
  fallbackDuration: number
): number {
  if (typeof duration === 'number' && Number.isFinite(duration)) {
    return clampVideoDuration(model, duration);
  }

  if (Number.isFinite(fallbackDuration)) {
    return clampVideoDuration(model, fallbackDuration);
  }

  return getDefaultVideoDuration(model);
}

function normalizeVoiceoverModel(value: unknown): VoiceoverGenerateNodeData['model'] {
  if (value === 'text-to-speech-multilingual-v2' || value === 'text-to-dialogue-v3') {
    return value;
  }

  return 'text-to-speech-turbo-2-5';
}

function normalizeSoundEffectModel(value: unknown): SoundEffectsGenerateNodeData['model'] {
  return value === 'sound-effect-v2' || value === 'sfx-v1' ? 'sound-effect-v2' : 'sound-effect-v2';
}

function normalizeDialogueTurns(value: unknown, fallback: DialogueTurn[]): DialogueTurn[] {
  if (!Array.isArray(value)) {
    return fallback;
  }

  const turns = value
    .map((turn, index) => {
      if (!turn || typeof turn !== 'object') {
        return null;
      }

      const candidate = turn as Partial<DialogueTurn>;
      const text = typeof candidate.text === 'string' ? candidate.text : '';
      const voice = typeof candidate.voice === 'string' && candidate.voice.trim() ? candidate.voice : `Speaker ${index + 1}`;
      if (!text.trim()) {
        return null;
      }

      return {
        id: typeof candidate.id === 'string' && candidate.id.trim() ? candidate.id : `turn-${index + 1}`,
        voice,
        text,
      };
    })
    .filter(Boolean) as DialogueTurn[];

  return turns.length > 0 ? turns : fallback;
}

function normalizeNumericValue(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function getLegacyLanguageCode(data: VoiceoverGenerateNodeData | undefined): string | null {
  if (!data) return null;
  if (typeof data.languageCode === 'string') {
    return data.languageCode;
  }

  const legacy = data as VoiceoverGenerateNodeData & { language?: string };
  return typeof legacy.language === 'string' ? legacy.language : null;
}

function isWorkflowNodeKind(value: unknown): value is WorkflowNodeKind {
  return ['text-input', 'image-input', 'video-input', 'audio-input', 'image-generate', 'video-generate', 'motion-generate', 'voiceover-generate', 'music-generate', 'sound-effects-generate', 'approval-gate', 'note', 'group'].includes(String(value))
    || isWorkflowUtilityNodeKind(value);
}

/** A step that makes something when it runs: a generator, or a utility step that cuts media. */
export function isRunnableNode(node: WorkflowCanvasNode): boolean {
  return node.type === 'image-generate' || node.type === 'video-generate' || node.type === 'motion-generate' || node.type === 'voiceover-generate' || node.type === 'music-generate' || node.type === 'sound-effects-generate'
    || isWorkflowUtilityNode(node);
}

export function isApprovalGateNode(node: WorkflowCanvasNode): node is WorkflowCanvasNode & { data: ApprovalGateNodeData } {
  return node.type === 'approval-gate';
}

export function validateWorkflowConnection(sourceHandle: WorkflowHandleType | null | undefined, targetType: WorkflowHandleType | null | undefined): boolean {
  const sourceType = workflowSourceMedia(sourceHandle);
  if (!sourceType || !targetType) return false;
  if (sourceType === 'text' && targetType === 'prompt') return true;
  if (sourceType === 'image' && (targetType === 'image-reference' || targetType === 'reference-image' || targetType === 'element-image' || targetType === 'start-frame' || targetType === 'end-frame' || targetType === 'subject-image' || targetType === 'image')) return true;
  if (sourceType === 'video' && targetType === 'reference-video') return true;
  if (sourceType === 'video' && targetType === 'video') return true;
  if (sourceType === 'audio' && targetType === 'reference-audio') return true;
  // A utility step's inputs: a join's numbered clip points, and Add audio's track.
  if (sourceType === 'video' && isWorkflowJoinClipHandle(targetType)) return true;
  if (sourceType === 'audio' && targetType === 'audio') return true;
  return false;
}

function wouldWorkflowConnectionCreateCycle(
  graph: WorkflowCanvasGraph,
  sourceNodeId: string,
  targetNodeId: string
): boolean {
  const queue = [targetNodeId];
  const visited = new Set<string>();

  for (let index = 0; index < queue.length; index += 1) {
    const nodeId = queue[index];
    if (!nodeId || visited.has(nodeId)) {
      continue;
    }
    if (nodeId === sourceNodeId) {
      return true;
    }
    visited.add(nodeId);
    getOutgoingEdges(graph, nodeId).forEach((edge) => queue.push(edge.target));
  }

  return false;
}

export function getWorkflowNodeInputHandles(nodeKind: WorkflowNodeKind): WorkflowHandleType[] {
  return WORKFLOW_NODE_HANDLE_SCHEMAS[nodeKind]?.inputs ?? [];
}

export function getWorkflowNodeOutputHandles(nodeKind: WorkflowNodeKind): WorkflowHandleType[] {
  return WORKFLOW_NODE_HANDLE_SCHEMAS[nodeKind]?.outputs ?? [];
}

export function getNodeById(graph: WorkflowCanvasGraph, nodeId: string): WorkflowCanvasNode | undefined {
  return graph.nodes.find((node) => node.id === nodeId);
}

export function getIncomingEdges(graph: WorkflowCanvasGraph, nodeId: string): WorkflowCanvasEdge[] {
  return graph.edges.filter((edge) => edge.target === nodeId);
}

export function getOutgoingEdges(graph: WorkflowCanvasGraph, nodeId: string): WorkflowCanvasEdge[] {
  return graph.edges.filter((edge) => edge.source === nodeId);
}

export type WorkflowTemplateOutputKind = 'image' | 'video';

export interface WorkflowTemplatePath {
  nodeIds: string[];
  edgeIds: string[];
}

export interface WorkflowTemplateAuthoringIssue {
  code:
    | 'output-required'
    | 'invalid-output'
    | 'cycle'
    | 'unsupported-node'
    | 'invalid-connection'
    | 'input-key-required'
    | 'input-key-duplicate'
    | 'input-label-required'
    | 'input-guidance-required'
    | 'fixed-asset-required'
    | 'consumer-input-required'
    | 'prompt-required'
    | 'approval-input-required';
  message: string;
  nodeId?: string;
  edgeId?: string;
}

export interface WorkflowTemplateAuthoringInputSlot {
  nodeId: string;
  key: string;
  kind: WorkflowTemplateOutputKind;
  label: string;
  description: string;
  required: true;
}

export interface WorkflowTemplateAuthoringValidation {
  valid: boolean;
  issues: WorkflowTemplateAuthoringIssue[];
  path: WorkflowTemplatePath;
  outputKind: WorkflowTemplateOutputKind | null;
  inputSlots: WorkflowTemplateAuthoringInputSlot[];
}

export function getWorkflowNodeMediaOutputKind(
  node: WorkflowCanvasNode | null | undefined
): WorkflowTemplateOutputKind | null {
  if (!node) {
    return null;
  }
  if (node.type === 'image-input' || node.type === 'image-generate') {
    return 'image';
  }
  if (node.type === 'video-input' || node.type === 'video-generate') {
    return 'video';
  }
  if (node.type === 'approval-gate') {
    return (normalizeNodeData('approval-gate', node.data) as ApprovalGateNodeData).mediaKind;
  }
  return null;
}

export function getWorkflowAncestorPath(
  graphValue: Partial<WorkflowCanvasGraph> | null | undefined,
  outputNodeId: string | null | undefined
): WorkflowTemplatePath {
  const graph = normalizeWorkflowGraph(graphValue);
  if (!outputNodeId || !getNodeById(graph, outputNodeId)) {
    return { nodeIds: [], edgeIds: [] };
  }

  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  const queue = [outputNodeId];

  for (let index = 0; index < queue.length; index += 1) {
    const nodeId = queue[index];
    if (!nodeId || nodeIds.has(nodeId)) {
      continue;
    }
    nodeIds.add(nodeId);
    getIncomingEdges(graph, nodeId).forEach((edge) => {
      edgeIds.add(edge.id);
      queue.push(edge.source);
    });
  }

  return {
    nodeIds: graph.nodes.filter((node) => nodeIds.has(node.id)).map((node) => node.id),
    edgeIds: graph.edges.filter((edge) => edgeIds.has(edge.id)).map((edge) => edge.id),
  };
}

function findWorkflowCycleNodeId(graph: WorkflowCanvasGraph, pathNodeIds: Set<string>): string | null {
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const visit = (nodeId: string): string | null => {
    if (visiting.has(nodeId)) {
      return nodeId;
    }
    if (visited.has(nodeId)) {
      return null;
    }
    visiting.add(nodeId);
    for (const edge of getOutgoingEdges(graph, nodeId)) {
      if (!pathNodeIds.has(edge.target)) {
        continue;
      }
      const cycleNodeId = visit(edge.target);
      if (cycleNodeId) {
        return cycleNodeId;
      }
    }
    visiting.delete(nodeId);
    visited.add(nodeId);
    return null;
  };

  for (const nodeId of pathNodeIds) {
    const cycleNodeId = visit(nodeId);
    if (cycleNodeId) {
      return cycleNodeId;
    }
  }
  return null;
}

export function validateWorkflowTemplateAuthoringGraph(params: {
  graph: Partial<WorkflowCanvasGraph> | null | undefined;
  outputNodeId: string | null | undefined;
}): WorkflowTemplateAuthoringValidation {
  const graph = normalizeWorkflowGraph(params.graph);
  const outputNode = params.outputNodeId ? getNodeById(graph, params.outputNodeId) : undefined;
  const path = getWorkflowAncestorPath(graph, params.outputNodeId);
  const pathNodeIds = new Set(path.nodeIds);
  const pathEdgeIds = new Set(path.edgeIds);
  const issues: WorkflowTemplateAuthoringIssue[] = [];
  const outputKind = getWorkflowNodeMediaOutputKind(outputNode);

  if (!params.outputNodeId || !outputNode) {
    issues.push({ code: 'output-required', message: 'Choose the image or video node consumers should receive.' });
  } else if (!outputKind || outputNode.type === 'image-input' || outputNode.type === 'video-input') {
    issues.push({
      code: 'invalid-output',
      nodeId: outputNode.id,
      message: 'The final output must be a generated image, generated video, or matching approval checkpoint.',
    });
  }

  const cycleNodeId = findWorkflowCycleNodeId(graph, pathNodeIds);
  if (cycleNodeId) {
    issues.push({
      code: 'cycle',
      nodeId: cycleNodeId,
      message: 'The selected template path contains a loop. Remove the cycle before publishing.',
    });
  }

  const supportedKinds = new Set<WorkflowNodeKind>([
    'text-input',
    'image-input',
    'video-input',
    'image-generate',
    'video-generate',
    'approval-gate',
  ]);
  const inputSlots: WorkflowTemplateAuthoringInputSlot[] = [];
  const seenInputKeys = new Set<string>();

  for (const node of graph.nodes) {
    if (!pathNodeIds.has(node.id)) {
      continue;
    }

    if (!supportedKinds.has(node.type)) {
      issues.push({
        code: 'unsupported-node',
        nodeId: node.id,
        message: `${node.data.title || 'This node'} is not supported in published templates yet.`,
      });
      continue;
    }

    if (node.type === 'image-input' || node.type === 'video-input') {
      const data = node.data as ImageInputNodeData | VideoInputNodeData;
      const kind = node.type === 'image-input' ? 'image' : 'video';
      const input = data.templateInput;
      if (input.mode === 'consumer') {
        if (!/^[a-z][a-z0-9_]*$/.test(input.key)) {
          issues.push({
            code: 'input-key-required',
            nodeId: node.id,
            message: `${node.data.title} needs a stable key that starts with a letter and uses letters, numbers, or underscores.`,
          });
        } else if (seenInputKeys.has(input.key)) {
          issues.push({
            code: 'input-key-duplicate',
            nodeId: node.id,
            message: `Consumer input key “${input.key}” is used more than once.`,
          });
        } else {
          seenInputKeys.add(input.key);
        }
        if (!input.label.trim()) {
          issues.push({ code: 'input-label-required', nodeId: node.id, message: `${node.data.title} needs a public upload label.` });
        }
        if (!input.guidance.trim()) {
          issues.push({ code: 'input-guidance-required', nodeId: node.id, message: `${node.data.title} needs upload guidance.` });
        }
        inputSlots.push({
          nodeId: node.id,
          key: input.key,
          kind,
          label: input.label,
          description: input.guidance,
          required: true,
        });
      } else {
        const hasAsset = node.type === 'image-input'
          ? Boolean((data as ImageInputNodeData).storagePath || (data as ImageInputNodeData).imageUrl)
          : Boolean((data as VideoInputNodeData).storagePath || (data as VideoInputNodeData).videoUrl);
        if (!hasAsset) {
          issues.push({
            code: 'fixed-asset-required',
            nodeId: node.id,
            message: `${node.data.title} is a fixed template asset but has no uploaded media.`,
          });
        }
      }
    }

    if (node.type === 'image-generate' || node.type === 'video-generate') {
      const videoData = node.type === 'video-generate' ? node.data as VideoGenerateNodeData : null;
      const hasPrompt = videoData?.isMultiShot
        ? videoData.multiPrompts.every((prompt) => prompt.prompt.trim())
        : getIncomingEdges(graph, node.id).some((edge) => {
            if (edge.sourceHandle !== 'text' || edge.targetHandle !== 'prompt') {
              return false;
            }
            const source = getNodeById(graph, edge.source);
            return Boolean(source && 'text' in source.data && typeof source.data.text === 'string' && source.data.text.trim());
          });
      if (!hasPrompt) {
        issues.push({ code: 'prompt-required', nodeId: node.id, message: `${node.data.title} needs a connected prompt.` });
      }
    }

    if (node.type === 'approval-gate') {
      const approval = node.data as ApprovalGateNodeData;
      const incoming = getIncomingEdges(graph, node.id).filter((edge) => pathEdgeIds.has(edge.id));
      if (
        incoming.length !== 1
        || incoming[0]?.sourceHandle !== approval.mediaKind
        || incoming[0]?.targetHandle !== approval.mediaKind
      ) {
        issues.push({
          code: 'approval-input-required',
          nodeId: node.id,
          message: `${node.data.title} needs exactly one ${approval.mediaKind} input.`,
        });
      }
    }
  }

  for (const edge of graph.edges) {
    if (!pathEdgeIds.has(edge.id)) {
      continue;
    }
    if (!validateWorkflowConnection(
      edge.sourceHandle as WorkflowHandleType | null | undefined,
      edge.targetHandle as WorkflowHandleType | null | undefined
    )) {
      issues.push({
        code: 'invalid-connection',
        edgeId: edge.id,
        message: 'The selected template path contains an incompatible connection.',
      });
    }
  }

  if (path.nodeIds.length > 0 && inputSlots.length === 0) {
    issues.push({
      code: 'consumer-input-required',
      message: 'Classify at least one image or video input as a consumer upload.',
    });
  }

  return {
    valid: issues.length === 0,
    issues,
    path,
    outputKind,
    inputSlots,
  };
}

type WorkflowCapabilityIssueCode =
  | 'too-many-reference-images'
  | 'too-many-reference-videos'
  | 'too-many-reference-audios'
  | 'reference-video-too-long'
  | 'too-many-start-frames'
  | 'too-many-end-frames'
  | 'too-many-elements'
  | 'duplicate-element-handles'
  | 'missing-element-sources'
  | 'frame-element-conflict'
  | 'unsupported-elements-mode'
  | 'unsupported-multi-shot'
  | 'end-frame-not-supported'
  | 'end-frame-needs-start'
  | 'start-frame-required'
  | 'subjects-not-supported'
  | 'subject-needs-a-handle'
  | 'too-many-subjects'
  | 'subject-image-count'
  | 'subjects-replace-frames'
  | 'reference-image-required'
  | 'too-many-references'
  | 'duration-too-long-for-run'
  | 'unknown-element-handles'
  | 'missing-shot-prompts'
  // A utility step's: its clip, and its settings against the clip's length when the canvas knows it.
  | 'clip-required'
  | 'too-many-clips'
  | 'clip-too-long'
  | 'frame-past-clip-end'
  | 'trim-ends-before-start'
  | 'trim-past-clip-end'
  | 'track-required'
  | 'split-time-required'
  | 'split-outside-clip';

interface WorkflowCapabilityIssue {
  code: WorkflowCapabilityIssueCode;
  message: string;
}

export interface WorkflowNodeCapabilityValidation {
  isValid: boolean;
  issues: WorkflowCapabilityIssue[];
  referenceImageCount: number;
  referenceImageLimit: number | null;
  totalReferenceImageCount: number;
  referenceVideoCount: number;
  referenceAudioCount: number;
  referenceVideoLimit: number | null;
  referenceVideoDurationLimitSeconds: number | null;
  /** Kling O3's named subjects on a video step, and their pictures. */
  subjectCount?: number;
  subjectPictureCount?: number;
  connectedElementCount: number;
  legacyElementCount: number;
  namedElementCount: number;
  namedElementLimit: number | null;
  startFrameCount: number;
  endFrameCount: number;
  activeReferenceMode: 'frames' | 'references' | 'subjects' | null;
  isMultiShot: boolean;
  multiPromptCount: number;
  unsupportedFeatureNotes: string[];
}

export interface WorkflowConnectionValidationResult {
  valid: boolean;
  message: string | null;
}

const WORKFLOW_MOTION_OUTPUT_DURATION_SECONDS = 10;

type WorkflowPromptEnhancementMedium = 'image' | 'video' | 'motion' | 'audio';

type WorkflowPromptEnhancementNodeType =
  | 'image-generate'
  | 'video-generate'
  | 'motion-generate'
  | 'voiceover-generate'
  | 'sound-effects-generate';

export interface WorkflowPromptEnhancementTarget {
  nodeId: string;
  nodeType: WorkflowPromptEnhancementNodeType;
  medium: WorkflowPromptEnhancementMedium;
  depth: number;
}

export interface WorkflowPromptMentionCandidate {
  handle: string;
  displayName: string;
  branchLabels: string[];
  sourceCount: number;
}

const WORKFLOW_PROMPT_ENHANCEMENT_MEDIA: Record<
  WorkflowPromptEnhancementNodeType,
  WorkflowPromptEnhancementMedium
> = {
  'image-generate': 'image',
  'video-generate': 'video',
  'motion-generate': 'motion',
  'voiceover-generate': 'audio',
  'sound-effects-generate': 'audio',
};

function isWorkflowPromptEnhancementNodeType(
  value: WorkflowNodeKind
): value is WorkflowPromptEnhancementNodeType {
  return value === 'image-generate'
    || value === 'video-generate'
    || value === 'motion-generate'
    || value === 'voiceover-generate'
    || value === 'sound-effects-generate';
}

function isWorkflowPromptMentionNodeType(
  value: WorkflowNodeKind
): value is 'image-generate' | 'video-generate' {
  return value === 'image-generate' || value === 'video-generate';
}

export interface ResolvedWorkflowInputs extends Record<string, unknown> {
  prompt: string | null;
  imageReferences: ResolvedWorkflowImageReferenceInput[];
  videoUrls: string[];
  audioUrls: string[];
  startFrameUrl: string | null;
  endFrameUrl: string | null;
}

interface ResolvedWorkflowImageReferenceInput {
  edgeId: string;
  sourceNodeId: string;
  sourceTitle: string;
  url: string | null;
  storagePath: string | null;
  sourceGenerationId: string | null;
}

export interface WorkflowResolvedImageReference {
  id: string;
  edgeId: string;
  handle: string | null;
  handleSource: 'source' | 'legacy-binding' | 'legacy-element' | null;
  displayName: string;
  url: string | null;
  storagePath: string | null;
  sourceGenerationId: string | null;
  sourceNodeId: string | null;
  sourceTitle: string;
  legacy: boolean;
}

export interface WorkflowResolvedVideoReference {
  id: string;
  edgeId: string;
  handle: string;
  displayName: string;
  url: string | null;
  storagePath: string | null;
  sourceGenerationId: string | null;
  sourceNodeId: string | null;
  sourceTitle: string | null;
}

export interface WorkflowNodeDependencyState {
  kind: 'ready' | 'queued' | 'blocked';
  message: string | null;
}

/**
 * How many of a node's incoming edges land on the handle, each read as the node reads
 * it: a `reference-image` edge is a video step's start frame unless the model is in the
 * Seedance 2 family, which takes it as a reference picture.
 */
export function countIncomingEdgesForTargetHandle(
  graph: WorkflowCanvasGraph,
  nodeId: string,
  targetHandle: WorkflowHandleType
) {
  const targetNode = getNodeById(graph, nodeId);
  return getIncomingEdges(graph, nodeId)
    .filter((edge) => getNormalizedIncomingTargetHandle(edge, targetNode) === targetHandle)
    .length;
}

function getNormalizedIncomingTargetHandle(
  edge: WorkflowCanvasEdge,
  targetNode?: WorkflowCanvasNode
): WorkflowHandleType | null {
  if (!edge.targetHandle) {
    return null;
  }

  if (targetNode?.type === 'image-generate') {
    if (edge.targetHandle === 'reference-image' || edge.targetHandle === 'element-image') {
      return 'image-reference';
    }
  }

  if (targetNode?.type === 'video-generate') {
    const data = normalizeNodeData('video-generate', targetNode.data as Partial<WorkflowNodeData>) as VideoGenerateNodeData;

    if (isSeedance2VideoModel(data.model)) {
      if (edge.targetHandle === 'reference-image') {
        return 'image-reference';
      }

      if (edge.targetHandle === 'reference-video') {
        return 'reference-video';
      }

      if (edge.targetHandle === 'reference-audio') {
        return 'reference-audio';
      }
    } else if (edge.targetHandle === 'reference-image') {
      return 'start-frame';
    }

    if (edge.targetHandle === 'element-image') {
      return 'image-reference';
    }
  }

  return edge.targetHandle as WorkflowHandleType;
}

function getWorkflowElementSourceDisplayName(
  sourceNode: WorkflowCanvasNode | undefined,
  fallbackIndex: number
): string {
  const sourceTitle = sourceNode?.data?.title;
  return normalizeElementDisplayName(
    typeof sourceTitle === 'string' && sourceTitle.trim() ? sourceTitle : undefined,
    fallbackIndex
  );
}

function getWorkflowSourceReferenceHandle(
  sourceNode: WorkflowCanvasNode | undefined
): string | null {
  if (!sourceNode) {
    return null;
  }

  if (sourceNode.type === 'image-input') {
    const data = normalizeNodeData('image-input', sourceNode.data as Partial<WorkflowNodeData>) as ImageInputNodeData;
    return normalizeWorkflowReferenceHandle(data.referenceHandle);
  }

  if (sourceNode.type === 'image-generate') {
    const data = normalizeNodeData('image-generate', sourceNode.data as Partial<WorkflowNodeData>) as ImageGenerateNodeData;
    return normalizeWorkflowReferenceHandle(data.referenceHandle);
  }

  return null;
}

function getWorkflowVideoReferenceStoragePath(sourceNode: WorkflowCanvasNode | undefined, sourceHandle?: string | null): string | null {
  if (!sourceNode) {
    return null;
  }

  if (sourceHandle === 'video-after') {
    return getNodeOutputUrlForHandle(sourceNode, sourceHandle);
  }

  if (sourceNode.type === 'video-input') {
    const data = normalizeNodeData('video-input', sourceNode.data as Partial<WorkflowNodeData>) as VideoInputNodeData;
    return data.storagePath || data.videoUrl;
  }

  return sourceNode.data.runState.outputUrl;
}

function getWorkflowVideoReferenceSourceGenerationId(sourceNode: WorkflowCanvasNode | undefined): string | null {
  if (!sourceNode || sourceNode.type === 'video-input') {
    return null;
  }

  return sourceNode.data.runState.generationId;
}

function areReferenceBindingsEqual(
  left: WorkflowReferenceBinding[],
  right: WorkflowReferenceBinding[]
): boolean {
  if (left.length !== right.length) {
    return false;
  }

  for (let index = 0; index < left.length; index += 1) {
    if (left[index]?.edgeId !== right[index]?.edgeId || left[index]?.handle !== right[index]?.handle) {
      return false;
    }
  }

  return true;
}

function syncNodeReferenceBindings(
  graph: WorkflowCanvasGraph,
  node: WorkflowCanvasNode
): WorkflowCanvasNode {
  if (node.type !== 'image-generate' && node.type !== 'video-generate') {
    return node;
  }

  const data = normalizeNodeData(node.type, node.data as Partial<WorkflowNodeData>) as ImageGenerateNodeData | VideoGenerateNodeData;
  const existingBindings = new Map(data.referenceBindings.map((binding) => [binding.edgeId, binding]));
  const reservedHandles = new Set(
    data.referenceBindings
      .map((binding) => normalizeWorkflowReferenceHandle(binding.handle))
      .filter((handle): handle is string => Boolean(handle))
  );
  const referenceEdges = getIncomingEdges(graph, node.id)
    .filter((edge) => {
      const normalizedHandle = getNormalizedIncomingTargetHandle(edge, node);
      return normalizedHandle === 'image-reference'
        || (node.type === 'video-generate' && (data as VideoGenerateNodeData).model === 'kling-3.0-video' && normalizedHandle === 'reference-video');
    });

  const nextBindings = referenceEdges.map((edge, index) => {
    const existingBinding = existingBindings.get(edge.id);
    const normalizedExistingHandle = normalizeWorkflowReferenceHandle(existingBinding?.handle);
    const isLegacyNamedReference = edge.targetHandle === 'element-image';
    const isKlingVideoReference = node.type === 'video-generate'
      && (data as VideoGenerateNodeData).model === 'kling-3.0-video'
      && getNormalizedIncomingTargetHandle(edge, node) === 'reference-video';
    const handle = normalizedExistingHandle ?? (
      isLegacyNamedReference || isKlingVideoReference
        ? buildElementHandle(
            getWorkflowElementSourceDisplayName(getNodeById(graph, edge.source), index + 1),
            reservedHandles,
            index + 1
          )
        : null
    );

    return {
      edgeId: edge.id,
      handle,
    } satisfies WorkflowReferenceBinding;
  });

  if (areReferenceBindingsEqual(data.referenceBindings, nextBindings)) {
    return node;
  }

  return {
    ...node,
    data: normalizeNodeData(node.type, {
      ...data,
      referenceBindings: nextBindings,
    }),
  };
}

function syncWorkflowGraphReferenceBindings(
  graph: WorkflowCanvasGraph
): WorkflowCanvasGraph {
  const nextNodes = graph.nodes.map((node) => syncNodeReferenceBindings(graph, node));
  const changed = nextNodes.some((node, index) => node !== graph.nodes[index]);

  return changed
    ? {
        ...graph,
        nodes: nextNodes,
      }
    : graph;
}

export function syncWorkflowGraphElementBindings(
  graph: WorkflowCanvasGraph
): WorkflowCanvasGraph {
  return syncWorkflowGraphReferenceBindings(graph);
}

export function getWorkflowReferenceElementSourceUrl(
  element: WorkflowReferenceElement
): string | null {
  return element.storagePath || element.url || null;
}

/** The model whose video steps take named multi-image subjects. */
export const WORKFLOW_SUBJECTS_VIDEO_MODEL = 'kling-o3';
/** Kling O3's named subjects, as its start holds them (generation-services.ts). */
export const WORKFLOW_SUBJECT_IMAGES_MIN = 2;
export const WORKFLOW_SUBJECT_IMAGES_MAX = 4;
export const WORKFLOW_SUBJECTS_MAX = 3;

export interface WorkflowResolvedSubjectImage {
  edgeId: string;
  sourceNodeId: string;
  sourceTitle: string;
  url: string | null;
  storagePath: string | null;
}

/**
 * A Kling O3 named subject on the canvas: the pictures connected to a video step's SUBJECTS
 * point whose sources share an @handle, fused by the provider into one identity the prompt
 * names as @handle. A picture whose source has no @handle is gathered under `handle: null`,
 * which the run check names, since its start could not tell which subject it belongs to.
 */
export interface WorkflowResolvedSubject {
  handle: string | null;
  images: WorkflowResolvedSubjectImage[];
}

/**
 * The @handle a subject picture's source carries: a picture input's or a picture step's own,
 * or, through an approval gate (which has none of its own), the handle of the picture it gates.
 */
function getWorkflowSubjectSourceHandle(graph: WorkflowCanvasGraph, source: WorkflowCanvasNode, depth = 0): string | null {
  if (source.type === 'approval-gate') {
    if (depth >= 4) return null;
    const gated = getIncomingEdges(graph, source.id).find((edge) => edge.sourceHandle === 'image');
    const gatedSource = gated ? getNodeById(graph, gated.source) : undefined;
    return gatedSource ? getWorkflowSubjectSourceHandle(graph, gatedSource, depth + 1) : null;
  }
  return getWorkflowSourceReferenceHandle(source);
}

/** A video step's named subjects, in the order their pictures were connected. */
export function getResolvedWorkflowSubjects(graph: WorkflowCanvasGraph, nodeId: string): WorkflowResolvedSubject[] {
  const subjects: WorkflowResolvedSubject[] = [];
  getIncomingEdges(graph, nodeId)
    .filter((edge) => edge.sourceHandle === 'image' && edge.targetHandle === 'subject-image')
    .forEach((edge, index) => {
      const source = getNodeById(graph, edge.source);
      if (!source) return;
      const handle = getWorkflowSubjectSourceHandle(graph, source);
      const sourceData = source.data as Partial<ImageInputNodeData>;
      const image: WorkflowResolvedSubjectImage = {
        edgeId: edge.id,
        sourceNodeId: source.id,
        sourceTitle: getWorkflowElementSourceDisplayName(source, index + 1),
        url: getNodeOutputUrl(source),
        storagePath: source.type === 'image-input' && typeof sourceData.storagePath === 'string' ? sourceData.storagePath : null,
      };
      const subject = subjects.find((candidate) => candidate.handle === handle);
      if (subject) subject.images.push(image);
      else subjects.push({ handle, images: [image] });
    });
  return subjects;
}

export function getResolvedWorkflowImageReferences(
  graph: WorkflowCanvasGraph,
  nodeId: string
): WorkflowResolvedImageReference[] {
  const node = getNodeById(graph, nodeId);
  if (!node || (node.type !== 'image-generate' && node.type !== 'video-generate')) {
    return [];
  }

  const data = normalizeNodeData(node.type, node.data as Partial<WorkflowNodeData>) as ImageGenerateNodeData | VideoGenerateNodeData;
  const resolvedInputs = resolveNodeInputs(graph, nodeId);
  const bindingByEdgeId = new Map(data.referenceBindings.map((binding) => [binding.edgeId, binding]));

  const connectedReferences = resolvedInputs.imageReferences.map((reference, index) => {
    const sourceNode = getNodeById(graph, reference.sourceNodeId);
    const binding = bindingByEdgeId.get(reference.edgeId);
    const displayName = getWorkflowElementSourceDisplayName(sourceNode, index + 1);
    const sourceHandle = getWorkflowSourceReferenceHandle(sourceNode);
    const legacyBindingHandle = normalizeWorkflowReferenceHandle(binding?.handle);
    const handle = sourceHandle ?? legacyBindingHandle;
    const handleSource = sourceHandle
      ? 'source'
      : legacyBindingHandle
        ? 'legacy-binding'
        : null;

    return {
      id: reference.edgeId,
      edgeId: reference.edgeId,
      handle,
      handleSource,
      displayName,
      url: reference.url,
      storagePath: reference.storagePath,
      sourceGenerationId: reference.sourceGenerationId,
      sourceNodeId: reference.sourceNodeId,
      sourceTitle: reference.sourceTitle,
      legacy: false,
    } satisfies WorkflowResolvedImageReference;
  });

  const legacyElements = data.elements.map((element) => ({
    id: element.id,
    edgeId: `legacy:${element.id}`,
    handle: element.handle,
    handleSource: 'legacy-element' as const,
    displayName: element.displayName,
    url: getWorkflowReferenceElementSourceUrl(element),
    storagePath: element.storagePath ?? null,
    sourceGenerationId: element.sourceGenerationId ?? null,
    sourceNodeId: null,
    sourceTitle: element.displayName,
    legacy: true,
  }) satisfies WorkflowResolvedImageReference);

  return [...connectedReferences, ...legacyElements];
}

export function getResolvedWorkflowVideoReferences(
  graph: WorkflowCanvasGraph,
  nodeId: string
): WorkflowResolvedVideoReference[] {
  const node = getNodeById(graph, nodeId);
  if (!node || node.type !== 'video-generate') {
    return [];
  }

  const data = normalizeNodeData('video-generate', node.data as Partial<WorkflowNodeData>) as VideoGenerateNodeData;
  const bindingByEdgeId = new Map(data.referenceBindings.map((binding) => [binding.edgeId, binding]));
  const usedHandles = new Set<string>();

  return getIncomingEdges(graph, nodeId)
    .filter((edge) => getNormalizedIncomingTargetHandle(edge, node) === 'reference-video')
    .map((edge, index) => {
      const sourceNode = getNodeById(graph, edge.source);
      const displayName = getWorkflowElementSourceDisplayName(sourceNode, index + 1);
      const bindingHandle = normalizeWorkflowReferenceHandle(bindingByEdgeId.get(edge.id)?.handle);
      const handle = bindingHandle && !usedHandles.has(bindingHandle)
        ? bindingHandle
        : buildElementHandle(displayName, usedHandles, index + 1);
      if (bindingHandle && handle === bindingHandle) {
        usedHandles.add(handle);
      }

      return {
        id: edge.id,
        edgeId: edge.id,
        handle,
        displayName,
        url: sourceNode ? getNodeOutputUrlForHandle(sourceNode, edge.sourceHandle) : null,
        storagePath: getWorkflowVideoReferenceStoragePath(sourceNode, edge.sourceHandle),
        sourceGenerationId: getWorkflowVideoReferenceSourceGenerationId(sourceNode),
        sourceNodeId: sourceNode?.id ?? null,
        sourceTitle: typeof sourceNode?.data.title === 'string' ? sourceNode.data.title : null,
      } satisfies WorkflowResolvedVideoReference;
    });
}

/** How far back through trims and checkpoints a clip's length is followed. */
const KNOWN_CLIP_LENGTH_MAX_DEPTH = 8;

/**
 * A trim's output length when the canvas can tell it: its range (cut short by a clip of known
 * length), or the rest of a clip of known length when it keeps the clip to its end.
 */
export function getWorkflowTrimOutputSeconds(
  data: Pick<VideoTrimNodeData, 'startSeconds' | 'endSeconds'>,
  clipSeconds: number | null,
): number | null {
  const end = data.endSeconds === null
    ? clipSeconds
    : clipSeconds === null ? data.endSeconds : Math.min(data.endSeconds, clipSeconds);
  return end !== null && end > data.startSeconds ? Math.round((end - data.startSeconds) * 1000) / 1000 : null;
}

/**
 * The clips a utility step takes, by their edges: a join's in the order of its points (CLIP 1 to
 * CLIP 4), any other step's one clip on its `video` point.
 */
export function getWorkflowUtilityClipEdges(graph: WorkflowCanvasGraph, nodeId: string): WorkflowCanvasEdge[] {
  const incoming = getIncomingEdges(graph, nodeId);
  if (getNodeById(graph, nodeId)?.type === 'video-join') {
    // One clip per point, the first: a saved graph is not held to the connection rules, and a
    // join is never more than its four points (review, 2026-12-02).
    const byPoint = new Map<string, WorkflowCanvasEdge>();
    for (const edge of incoming) {
      if (isWorkflowJoinClipHandle(edge.targetHandle) && !byPoint.has(edge.targetHandle)) byPoint.set(edge.targetHandle, edge);
    }
    return [...byPoint.values()].sort((left, right) => String(left.targetHandle).localeCompare(String(right.targetHandle)));
  }
  return incoming.filter((edge) => edge.targetHandle === 'video');
}

/** The track an Add audio step takes, by its edge into the step's `audio` point. */
export function getWorkflowUtilityTrackEdges(graph: WorkflowCanvasGraph, nodeId: string): WorkflowCanvasEdge[] {
  return getIncomingEdges(graph, nodeId).filter((edge) => edge.targetHandle === 'audio');
}

/** What a utility step takes on the point it was offered something else on. */
function utilityStepPointMessage(node: Pick<WorkflowCanvasNode, 'type' | 'data'>, targetHandle: string | null | undefined): string {
  const title = utilityStepTitle(node);
  if (node.type === 'video-audio' && targetHandle === 'audio') {
    return `${title} takes a track on its AUDIO point. Connect an audio output to it.`;
  }
  if (node.type === 'video-join') {
    return `${title} joins clips. Connect a video output to one of its CLIP points.`;
  }
  return `${title} works on a clip. Connect a video output to it.`;
}

/** A utility step's name when its card has none of its own. */
function utilityStepTitle(node: Pick<WorkflowCanvasNode, 'type' | 'data'>): string {
  if (node.data.title) return node.data.title;
  switch (node.type) {
    case 'video-frame': return 'Take a frame';
    case 'video-join': return 'Join clips';
    case 'video-audio': return 'Add audio';
    case 'video-split': return 'Split at the cut';
    default: return 'Trim';
  }
}

/**
 * The length of the clip a node puts out, when the canvas knows it before a run. With the graph
 * in hand a trim's is followed back to its clip; a checkpoint's only when `throughCheckpoints`
 * says so, as a utility step reads its clip: the generators' clip checks have always read a
 * clip through a checkpoint as one of unknown length, and published templates are held to that.
 */
type KnownClipLengthOptions = {
  throughCheckpoints?: boolean;
  /** The point the length is asked of: a split's AFTER part on `video-after`. */
  sourceHandle?: string | null;
  /** Each node's length once per walk, by the depth it is met at. */
  memo?: Map<string, number | null>;
};

function getKnownWorkflowSourceVideoDurationSeconds(
  node: WorkflowCanvasNode | undefined,
  graph?: WorkflowCanvasGraph,
  depth = 0,
  options: KnownClipLengthOptions = {},
): number | null {
  if (!node) {
    return null;
  }
  // Each node is followed once: a saved graph can lead one clip into many points of a chain of
  // joins, which would otherwise be walked again for every path to it (review, 2026-12-02).
  const memo = options.memo ?? new Map<string, number | null>();
  const key = `${node.id}|${options.sourceHandle ?? ''}|${depth}|${options.throughCheckpoints ? 1 : 0}`;
  if (memo.has(key)) return memo.get(key) ?? null;
  const seconds = readKnownWorkflowSourceVideoDurationSeconds(node, graph, depth, { ...options, memo });
  memo.set(key, seconds);
  return seconds;
}

function readKnownWorkflowSourceVideoDurationSeconds(
  node: WorkflowCanvasNode,
  graph: WorkflowCanvasGraph | undefined,
  depth: number,
  options: KnownClipLengthOptions,
): number | null {
  if (graph && depth < KNOWN_CLIP_LENGTH_MAX_DEPTH) {
    if (node.type === 'video-trim') {
      const data = normalizeNodeData('video-trim', node.data as Partial<WorkflowNodeData>) as VideoTrimNodeData;
      const [clipEdge] = getWorkflowUtilityClipEdges(graph, node.id);
      // A trim's length is its clip's, through a checkpoint too: no published template has one.
      const clipSeconds = clipEdge
        ? getKnownWorkflowSourceVideoDurationSeconds(getNodeById(graph, clipEdge.source), graph, depth + 1, { throughCheckpoints: true, sourceHandle: clipEdge.sourceHandle, memo: options.memo })
        : null;
      return getWorkflowTrimOutputSeconds(data, clipSeconds);
    }
    if (node.type === 'video-join') {
      // The clips one after another: known when every clip's length is.
      const clipSeconds = getWorkflowUtilityClipEdges(graph, node.id).map((edge) => getKnownWorkflowSourceVideoDurationSeconds(
        getNodeById(graph, edge.source), graph, depth + 1, { throughCheckpoints: true, sourceHandle: edge.sourceHandle, memo: options.memo },
      ));
      return clipSeconds.length >= WORKFLOW_JOIN_MIN_CLIPS && clipSeconds.every((seconds): seconds is number => seconds !== null)
        ? Math.round(clipSeconds.reduce((total, seconds) => total + Math.min(seconds, WORKFLOW_UTILITY_MAX_INPUT_SECONDS), 0) * 1000) / 1000
        : null;
    }
    if (node.type === 'video-audio') {
      // As long as its clip: the track is cut or repeated to it.
      const [clipEdge] = getWorkflowUtilityClipEdges(graph, node.id);
      return clipEdge
        ? getKnownWorkflowSourceVideoDurationSeconds(getNodeById(graph, clipEdge.source), graph, depth + 1, { throughCheckpoints: true, sourceHandle: clipEdge.sourceHandle, memo: options.memo })
        : null;
    }
    if (node.type === 'video-split') {
      // Known only where the creator set the cut: the part before it, or the clip's rest after it.
      const data = normalizeNodeData('video-split', node.data as Partial<WorkflowNodeData>) as VideoSplitNodeData;
      if (data.cutAt !== 'time' || data.atSeconds === null) return null;
      if (options.sourceHandle !== 'video-after') return data.atSeconds;
      const [clipEdge] = getWorkflowUtilityClipEdges(graph, node.id);
      const clipSeconds = clipEdge
        ? getKnownWorkflowSourceVideoDurationSeconds(getNodeById(graph, clipEdge.source), graph, depth + 1, { throughCheckpoints: true, sourceHandle: clipEdge.sourceHandle, memo: options.memo })
        : null;
      const end = clipSeconds === null ? null : Math.min(clipSeconds, WORKFLOW_UTILITY_MAX_INPUT_SECONDS);
      return end !== null && end > data.atSeconds ? Math.round((end - data.atSeconds) * 1000) / 1000 : null;
    }
    if (node.type === 'approval-gate' && options.throughCheckpoints) {
      const passed = getIncomingEdges(graph, node.id).find((edge) => edge.targetHandle === 'video');
      return passed
        ? getKnownWorkflowSourceVideoDurationSeconds(getNodeById(graph, passed.source), graph, depth + 1, { ...options, sourceHandle: passed.sourceHandle })
        : null;
    }
  }

  if (node.type === 'video-generate') {
    const data = normalizeNodeData('video-generate', node.data as Partial<WorkflowNodeData>) as VideoGenerateNodeData;
    return data.isMultiShot
      ? data.multiPrompts.reduce((total, shot) => total + (shot.duration || 0), 0)
      : data.duration;
  }

  if (node.type === 'motion-generate') {
    return WORKFLOW_MOTION_OUTPUT_DURATION_SECONDS;
  }

  if (node.type === 'video-input') {
    const data = normalizeNodeData('video-input', node.data as Partial<WorkflowNodeData>) as VideoInputNodeData;
    return data.durationSeconds;
  }

  return null;
}

function getConnectedPromptText(graph: WorkflowCanvasGraph, nodeId: string): string | null {
  const promptParts: string[] = [];

  for (const edge of getIncomingEdges(graph, nodeId)) {
    if (edge.sourceHandle !== 'text') {
      continue;
    }

    const source = getNodeById(graph, edge.source);
    if (!source || !('text' in source.data) || typeof source.data.text !== 'string') {
      continue;
    }

    const nextPrompt = source.data.text.trim();
    if (nextPrompt) {
      promptParts.push(nextPrompt);
    }
  }

  return promptParts.filter(Boolean).join('\n\n') || null;
}

function buildUnknownHandleIssueMessage(params: {
  handles: string[];
  validHandles: string[];
  mediumLabel: 'image' | 'video';
  referenceMode?: 'frames' | 'references';
  isMultiShot?: boolean;
  multiShotReferencesEnabled?: boolean;
}): string {
  const { handles, validHandles, mediumLabel, referenceMode, isMultiShot, multiShotReferencesEnabled } = params;
  const handleLabel = handles.join(', ');

  if (isMultiShot && !multiShotReferencesEnabled) {
    return `Shot prompts mention ${handleLabel}, but multi-shot runs do not use named elements. Remove the @handles from the shot prompts.`;
  }

  if (referenceMode === 'frames') {
    return `This ${mediumLabel} prompt mentions ${handleLabel}, but the node is currently using Frames mode. Remove the frame connections or remove the @handles.`;
  }

  if (validHandles.length === 0) {
    return `This ${mediumLabel} prompt mentions ${handleLabel}, but no handled image references are attached to this node yet. Add @handles on the matching source image nodes or remove the @handles.`;
  }

  return `This ${mediumLabel} prompt mentions ${handleLabel}, but this node only has ${validHandles.join(', ')} available. Add @handles on the matching source image nodes or remove the @handles.`;
}

function findDuplicateHandles(handles: string[]): string[] {
  const counts = new Map<string, number>();

  handles.forEach((handle) => {
    counts.set(handle, (counts.get(handle) || 0) + 1);
  });

  return Array.from(counts.entries())
    .filter(([, count]) => count > 1)
    .map(([handle]) => handle);
}

function formatClipSeconds(seconds: number): string {
  return `${Math.round(seconds * 10) / 10} s`;
}

/**
 * What a utility step's run would refuse, said before it runs: a clip to work on, and one only
 * (a join two to four, an Add audio a track as well); a clip longer than the cap; a time or a
 * range outside a clip whose length the canvas knows. The server holds the run to the same rules
 * with the clips' measured lengths (workflow-utility-steps.ts), so a length the canvas does not
 * know is checked there.
 */
function inspectWorkflowUtilityStep(graph: WorkflowCanvasGraph, node: WorkflowCanvasNode): WorkflowCapabilityIssue[] {
  const title = utilityStepTitle(node);
  const clipEdges = getWorkflowUtilityClipEdges(graph, node.id);
  if (node.type === 'video-join') {
    if (clipEdges.length < WORKFLOW_JOIN_MIN_CLIPS) {
      return [{
        code: 'clip-required',
        message: `${title} needs at least ${WORKFLOW_JOIN_MIN_CLIPS} clips. Connect them to its CLIP points in the order they play.`,
      }];
    }
    // Each clip is held to the cap, as one clip in is (owner, 2026-12-01).
    for (const edge of clipEdges) {
      const source = getNodeById(graph, edge.source);
      const seconds = getKnownWorkflowSourceVideoDurationSeconds(source, graph, 0, { throughCheckpoints: true, sourceHandle: edge.sourceHandle });
      if (seconds !== null && seconds > WORKFLOW_UTILITY_MAX_INPUT_SECONDS) {
        return [{
          code: 'clip-too-long',
          message: `Clips of up to ${WORKFLOW_UTILITY_MAX_INPUT_SECONDS} s can be joined; ${source?.data.title || 'one clip'} is ${formatClipSeconds(seconds)}.`,
        }];
      }
    }
    return [];
  }
  if (node.type === 'video-audio' && getWorkflowUtilityTrackEdges(graph, node.id).length === 0) {
    return [{ code: 'track-required', message: `${title} needs a track. Connect an audio output to its AUDIO point.` }];
  }
  if (clipEdges.length === 0) {
    return [{ code: 'clip-required', message: `${title} needs a clip. Connect a video to it.` }];
  }
  if (clipEdges.length > 1) {
    return [{ code: 'too-many-clips', message: `${title} takes one clip. Remove the extra connections.` }];
  }

  const source = getNodeById(graph, clipEdges[0]!.source);
  const clipSeconds = getKnownWorkflowSourceVideoDurationSeconds(source, graph, 0, { throughCheckpoints: true, sourceHandle: clipEdges[0]!.sourceHandle });
  const issues: WorkflowCapabilityIssue[] = [];
  if (clipSeconds !== null && clipSeconds > WORKFLOW_UTILITY_MAX_INPUT_SECONDS) {
    issues.push({
      code: 'clip-too-long',
      message: `Clips of up to ${WORKFLOW_UTILITY_MAX_INPUT_SECONDS} s can be edited; ${source?.data.title || 'this clip'} is ${formatClipSeconds(clipSeconds)}.`,
    });
  }

  if (node.type === 'video-audio') {
    return issues;
  }

  if (node.type === 'video-split') {
    const split = normalizeNodeData('video-split', node.data as Partial<WorkflowNodeData>) as VideoSplitNodeData;
    if (split.cutAt === 'time' && split.atSeconds === null) {
      issues.push({ code: 'split-time-required', message: 'Set the time to split the clip at.' });
    } else if (
      split.atSeconds !== null
      && clipSeconds !== null
      && (split.atSeconds < WORKFLOW_SPLIT_MIN_PART_SECONDS || split.atSeconds > clipSeconds - WORKFLOW_SPLIT_MIN_PART_SECONDS)
    ) {
      issues.push({
        code: 'split-outside-clip',
        message: `The clip is ${formatClipSeconds(clipSeconds)} long. Split it at least ${WORKFLOW_SPLIT_MIN_PART_SECONDS} s from either end.`,
      });
    }
    return issues;
  }

  if (node.type === 'video-frame') {
    const data = normalizeNodeData('video-frame', node.data as Partial<WorkflowNodeData>) as VideoFrameNodeData;
    if (data.position === 'at' && clipSeconds !== null && data.atSeconds >= clipSeconds) {
      issues.push({
        code: 'frame-past-clip-end',
        message: `The clip is ${formatClipSeconds(clipSeconds)} long. Pick a time inside it.`,
      });
    }
    return issues;
  }

  const data = normalizeNodeData('video-trim', node.data as Partial<WorkflowNodeData>) as VideoTrimNodeData;
  if (data.endSeconds !== null && data.endSeconds <= data.startSeconds) {
    issues.push({ code: 'trim-ends-before-start', message: 'The trim has to end after it starts.' });
  } else if (clipSeconds !== null && data.startSeconds >= clipSeconds) {
    issues.push({
      code: 'trim-past-clip-end',
      message: `The clip is ${formatClipSeconds(clipSeconds)} long. Start the trim inside it.`,
    });
  } else if (clipSeconds !== null && data.endSeconds !== null && data.endSeconds > clipSeconds) {
    issues.push({
      code: 'trim-past-clip-end',
      message: `The clip is ${formatClipSeconds(clipSeconds)} long. End the trim inside it, or leave the end empty to keep the rest.`,
    });
  }
  return issues;
}

export function inspectWorkflowNodeCapabilities(
  graph: WorkflowCanvasGraph,
  node: WorkflowCanvasNode
): WorkflowNodeCapabilityValidation {
  let referenceImageCount = countIncomingEdgesForTargetHandle(graph, node.id, 'image-reference');
  let connectedElementCount = 0;
  const referenceVideoCount = countIncomingEdgesForTargetHandle(graph, node.id, 'reference-video');
  const referenceAudioCount = countIncomingEdgesForTargetHandle(graph, node.id, 'reference-audio');
  const startFrameCount = countIncomingEdgesForTargetHandle(graph, node.id, 'start-frame');
  const endFrameCount = countIncomingEdgesForTargetHandle(graph, node.id, 'end-frame');
  const issues: WorkflowCapabilityIssue[] = [];
  let referenceImageLimit: number | null = null;
  let referenceVideoLimit: number | null = null;
  let referenceVideoDurationLimitSeconds: number | null = null;
  let totalReferenceImageCount = referenceImageCount;
  let legacyElementCount = 0;
  let namedElementCount = 0;
  let namedElementLimit: number | null = null;
  let activeReferenceMode: 'frames' | 'references' | 'subjects' | null = null;
  let subjectCountOut = 0;
  let subjectPictureCountOut = 0;
  let isMultiShot = false;
  let multiPromptCount = 0;
  let unsupportedFeatureNotes: string[] = [];
  const connectedPrompt = getConnectedPromptText(graph, node.id);
  const resolvedImageReferences = getResolvedWorkflowImageReferences(graph, node.id);
  const connectedImageReferences = resolvedImageReferences.filter((reference) => !reference.legacy);
  const handledReferences = resolvedImageReferences.filter((reference) => Boolean(reference.handle));
  const connectedHandledReferences = connectedImageReferences.filter((reference) => Boolean(reference.handle));
  let handledReferenceHandles = handledReferences
    .map((reference) => reference.handle)
    .filter((handle): handle is string => Boolean(handle));

  if (node.type === 'image-generate' && IMAGE_MODELS[(node.data as ImageGenerateNodeData).model]) {
    const data = normalizeNodeData('image-generate', node.data as Partial<WorkflowNodeData>) as ImageGenerateNodeData;
    const model = IMAGE_MODELS[data.model];
    legacyElementCount = data.elements.length;
    referenceImageCount = countIncomingEdgesForTargetHandle(graph, node.id, 'image-reference');
    connectedElementCount = connectedHandledReferences.length;
    namedElementCount = connectedHandledReferences.length + legacyElementCount;
    referenceImageLimit = model.maxImages;
    totalReferenceImageCount = referenceImageCount + legacyElementCount;
    namedElementLimit = model.maxImages;
    activeReferenceMode = totalReferenceImageCount > 0 ? 'references' : null;
    unsupportedFeatureNotes = [
      `All connected image references share the ${model.maxImages}-image budget for ${model.displayName}.`,
      handledReferenceHandles.length > 0
        ? 'Only references whose source image nodes have handles are compiled into the prompt. Leave the source handle blank when you only want visual guidance.'
        : 'Add an optional @handle on any connected image source when you want the prompt to address it directly.',
    ];

    // Ideogram Character has no text-only run; its quote asks for a character picture first.
    if ('requiresReference' in model && model.requiresReference && totalReferenceImageCount === 0) {
      issues.push({
        code: 'reference-image-required',
        message: `${model.displayName} needs at least one character reference image. Connect a picture to its references.`,
      });
    }

    if (totalReferenceImageCount > model.maxImages) {
      issues.push({
        code: 'too-many-reference-images',
        message: `${model.displayName} supports up to ${model.maxImages} total image references in workflows. Remove extra references to run this node.`,
      });
    }

    if (connectedImageReferences.some((reference) => !reference.url)) {
      issues.push({
        code: 'missing-element-sources',
        message: 'A connected image reference does not have an image output yet. Run or upload the upstream image source before continuing.',
      });
    }

    const duplicateHandles = findDuplicateHandles(handledReferenceHandles);
    if (duplicateHandles.length > 0) {
      issues.push({
        code: 'duplicate-element-handles',
        message: `Reference handles must be unique per node. Update ${duplicateHandles.join(', ')} to continue.`,
      });
    }

    const unknownHandles = connectedPrompt
      ? findUnknownPromptHandles(connectedPrompt, handledReferenceHandles)
      : [];
    if (unknownHandles.length > 0) {
      issues.push({
        code: 'unknown-element-handles',
        message: buildUnknownHandleIssueMessage({
          handles: unknownHandles,
          validHandles: handledReferenceHandles,
          mediumLabel: 'image',
        }),
      });
    }
  }

  if (node.type === 'video-generate' && VIDEO_MODELS[(node.data as VideoGenerateNodeData).model]) {
    const data = normalizeNodeData('video-generate', node.data as Partial<WorkflowNodeData>) as VideoGenerateNodeData;
    const model = VIDEO_MODELS[data.model];
    const isSeedance2Family = isSeedance2VideoModel(data.model);
    const isKlingVideoModel = data.model === 'kling-3.0-video';
    const connectedVideoReferences = isKlingVideoModel
      ? getResolvedWorkflowVideoReferences(graph, node.id)
      : [];
    const handledVideoReferenceHandles = connectedVideoReferences.map((reference) => reference.handle);
    // Kling O3's named subjects (getResolvedWorkflowSubjects): pictures sharing an @handle,
    // which replace its frames and reference pictures, in single-shot and across shots.
    const subjects = getResolvedWorkflowSubjects(graph, node.id);
    const subjectPictureCount = subjects.reduce((total, subject) => total + subject.images.length, 0);
    const takesSubjects = data.model === WORKFLOW_SUBJECTS_VIDEO_MODEL;
    const subjectHandles = takesSubjects
      ? subjects.flatMap((subject) => (subject.handle ? [subject.handle] : []))
      : [];
    handledReferenceHandles = [...handledReferenceHandles, ...handledVideoReferenceHandles, ...subjectHandles];
    subjectCountOut = subjectHandles.length;
    subjectPictureCountOut = subjectPictureCount;
    const videoElementSupport = getVideoElementSupport(data.model, {
      mode: data.mode,
      isMultiShot: data.isMultiShot,
    });
    const singleShotPrompt = connectedPrompt || '';
    const multiShotPrompt = data.multiPrompts.map((shot) => shot.prompt.trim()).filter(Boolean).join('\n\n');
    const promptToInspect = data.isMultiShot ? multiShotPrompt : singleShotPrompt;
    legacyElementCount = data.elements.length;
    referenceImageCount = countIncomingEdgesForTargetHandle(graph, node.id, 'image-reference');
    connectedElementCount = connectedHandledReferences.length;
    totalReferenceImageCount = referenceImageCount + legacyElementCount;
    const handledReferenceCount = connectedElementCount + legacyElementCount;
    namedElementCount = handledReferenceCount + handledVideoReferenceHandles.length;
    namedElementLimit = isKlingVideoModel ? 3 : videoElementSupport.maxElements;
    // Clips and tracks make a references run as the runner sends and prices the step
    // (workflowVideoStepSendsReferenceMedia, workflowVideoStepQuoteFacts): every one connected,
    // once the model takes either kind, so a track left on a model that takes clips alone is
    // sent, and refused. Kling 3.0's clips are named elements, which ride beside its frames.
    const referenceMediaSupport = getVideoReferenceSupport(data.model);
    const sendsReferenceMedia = !isKlingVideoModel && referenceMediaSupport.videos + referenceMediaSupport.audios > 0;
    const sendsClipsOrTracks = sendsReferenceMedia && referenceVideoCount + referenceAudioCount > 0;
    // Frames or references, as the video creator offers them (getWorkflowVideoStepInputSides).
    const affordances = getWorkflowVideoStepAffordances(data);
    const sides = videoInputSides(affordances, { isMultiShot: data.isMultiShot });
    const keepsStartBesideReferences = Boolean(sides.references?.keepsStart);
    // What the start sends as references, which it will not send beside frames.
    const sendsReferences = totalReferenceImageCount > 0 || sendsClipsOrTracks;
    // The side the run takes, as its quote reads it (workflowVideoStepQuoteFacts). Multi-shot
    // runs (Kling 3.0 and Kling O3) send no references, and Kling 3.0's clips are named
    // elements on a frames run, with frames or without.
    activeReferenceMode = takesSubjects && subjectPictureCount > 0
      ? 'subjects'
      : data.isMultiShot
      ? 'frames'
      : sendsReferences
        ? 'references'
        : (startFrameCount > 0 || endFrameCount > 0 || (isKlingVideoModel && referenceVideoCount > 0) ? 'frames' : null);
    isMultiShot = data.isMultiShot;
    multiPromptCount = data.multiPrompts.length;
    referenceImageLimit = data.isMultiShot ? 0 : videoElementSupport.maxElements;
    // Per model, as the connection rules count them: Seedance 2.5 takes ten clips, Wan five.
    referenceVideoLimit = referenceMediaSupport.videos > 0 ? referenceMediaSupport.videos : referenceVideoLimit;
    referenceVideoDurationLimitSeconds = affordances.referenceVideos.maxDurationSeconds ?? referenceVideoDurationLimitSeconds;
    unsupportedFeatureNotes = [
      // Every other model's sides head its inspector (describeWorkflowVideoStepSides).
      isKlingVideoModel
        ? 'Kling 3.0 Video can use Start and End frames plus named video references connected through Video refs.'
        : null,
      data.isMultiShot
        ? 'Multi-shot owns its shot prompts locally and ignores any connected upstream prompt text.'
        : 'Single-shot video uses the shared upstream prompt text unless you switch into multi-shot.',
      isSeedance2Family
        ? 'Prepared image, video, and audio assets are preferred when available, but URL-based references still work.'
        : isKlingVideoModel && referenceVideoCount > 0
          ? 'Mention connected video references in prompts with their generated @handles.'
        : data.isMultiShot
          ? 'Multi-shot allows an optional start frame only. End frames stay disabled in this mode.'
          : null,
      // Gemini Omni Video's request has no frame field, so its start has always run without a
      // start frame drawn on it before the frames followed each model. Said, not refused, so a
      // canvas or published template that runs today keeps running.
      startFrameCount > 0 && !sides.frames?.start
        ? `${model.displayName} takes no frames, so the connected start frame is left out of the run. Connect the picture to Images as a reference instead.`
        : null,
    ].filter((note): note is string => Boolean(note));

    if (startFrameCount > 1) {
      issues.push({
        code: 'too-many-start-frames',
        message: 'Workflow video nodes support only 1 start frame. Remove extra start-frame image connections to continue.',
      });
    }

    if (endFrameCount > 1) {
      issues.push({
        code: 'too-many-end-frames',
        message: 'Workflow video nodes support only 1 end frame. Remove extra end-frame image connections to continue.',
      });
    }

    // Multi-shot's own check below says why a multi-shot step takes no end frame.
    if (!data.isMultiShot && endFrameCount > 0 && !sides.frames?.end) {
      issues.push({
        code: 'end-frame-not-supported',
        message: sides.frames?.start
          ? `${model.displayName} takes a start frame only. Remove the end-frame connection.`
          : `${model.displayName} takes no frames. Remove the end-frame connection.`,
      });
    }

    // The start reads frames by place and refuses an end frame alone (MiniMax H3 aside), rather
    // than start the video on the picture it was meant to end on.
    if (!data.isMultiShot && sides.frames?.end && endFrameCount > 0 && startFrameCount === 0 && data.model !== 'minimax-h3') {
      issues.push({
        code: 'end-frame-needs-start',
        message: 'Add a start frame to use an end frame with this model.',
      });
    }

    if (data.isMultiShot && !model.supportsMultiShot) {
      issues.push({
        code: 'unsupported-multi-shot',
        message: `${model.displayName} does not support multi-shot video generation. Switch back to single-shot or choose a multi-shot-capable model.`,
      });
    }

    if (data.isMultiShot && endFrameCount > 0) {
      issues.push({
        code: 'end-frame-not-supported',
        message: 'End frames are not available in workflow multi-shot mode. Remove the end-frame connection or switch back to single-shot.',
      });
    }

    if (data.isMultiShot && data.multiPrompts.some((shot) => !shot.prompt.trim())) {
      issues.push({
        code: 'missing-shot-prompts',
        message: 'Every multi-shot entry needs its own prompt before this video node can run.',
      });
    }

    if (data.isMultiShot && totalReferenceImageCount > 0) {
      issues.push({
        code: 'unsupported-elements-mode',
        message: 'Image references are not available while this video node is in multi-shot mode. Remove them or switch back to single-shot.',
      });
    }

    if (!data.isMultiShot && totalReferenceImageCount > 0 && !videoElementSupport.enabled) {
      issues.push({
        code: 'unsupported-elements-mode',
        message: videoElementSupport.reason || 'Image references are not available in this video mode.',
      });
    }

    if (!data.isMultiShot && totalReferenceImageCount > videoElementSupport.maxElements) {
      issues.push({
        code: 'too-many-reference-images',
        message: `This video mode supports up to ${videoElementSupport.maxElements} image reference${videoElementSupport.maxElements === 1 ? '' : 's'}. Remove extra references to run this node.`,
      });
    }

    // Per model, not a literal: Seedance 2.5 takes ten clips where the rest of the
    // family and Kling's video elements stop at three. A step sends every clip and track it
    // holds once its model takes either kind (sendsReferenceMedia), so one past the model's
    // count, a track on Gemini Omni 1.1 Flash say, is named here rather than refused once the
    // step has started.
    const referenceVideoCap = referenceMediaSupport.videos;
    if ((sendsReferenceMedia || isKlingVideoModel) && referenceVideoCount > referenceVideoCap) {
      issues.push({
        code: 'too-many-reference-videos',
        message: referenceVideoCap === 0
          ? `${model.displayName} takes no reference videos. Remove the video connection to run this step.`
          : `${model.displayName} supports at most ${referenceVideoCap} reference video${referenceVideoCap === 1 ? '' : 's'} in a workflow node.`,
      });
    }

    if (sendsReferenceMedia && referenceAudioCount > referenceMediaSupport.audios) {
      issues.push({
        code: 'too-many-reference-audios',
        message: referenceMediaSupport.audios === 0
          ? `${model.displayName} takes no reference audio. Remove the audio connection to run this step.`
          : `${model.displayName} supports at most ${referenceMediaSupport.audios} reference audio clip${referenceMediaSupport.audios === 1 ? '' : 's'} in a workflow node.`,
      });
    }

    if (isKlingVideoModel && referenceAudioCount > 0) {
      issues.push({
        code: 'unsupported-elements-mode',
        message: 'Kling 3.0 Video supports named video references, but audio references are only available on Seedance 2 models.',
      });
    }

    // Named subjects, as Kling O3's start holds them: only on Kling O3, each a handle shared by
    // 2 to 4 pictures, at most 3, and never beside frames or reference pictures.
    if (subjectPictureCount > 0 && !takesSubjects) {
      issues.push({
        code: 'subjects-not-supported',
        message: `${model.displayName} takes no named subjects. Remove the subject pictures, or switch the step to Kling O3.`,
      });
    }
    if (subjectPictureCount > 0 && takesSubjects) {
      if (subjects.some((subject) => subject.handle === null)) {
        issues.push({
          code: 'subject-needs-a-handle',
          message: 'Give each subject picture an @handle on its source: pictures that share a handle make one subject.',
        });
      }
      const namedSubjects = subjects.filter((subject) => subject.handle);
      if (namedSubjects.length > WORKFLOW_SUBJECTS_MAX) {
        issues.push({
          code: 'too-many-subjects',
          message: `Kling O3 takes up to ${WORKFLOW_SUBJECTS_MAX} named subjects per run; this step has ${namedSubjects.length}.`,
        });
      }
      for (const subject of namedSubjects) {
        if (subject.images.length < WORKFLOW_SUBJECT_IMAGES_MIN || subject.images.length > WORKFLOW_SUBJECT_IMAGES_MAX) {
          issues.push({
            code: 'subject-image-count',
            message: `Each named subject needs ${WORKFLOW_SUBJECT_IMAGES_MIN} to ${WORKFLOW_SUBJECT_IMAGES_MAX} pictures: ${subject.handle} has ${subject.images.length}.`,
          });
        }
      }
      if (startFrameCount + endFrameCount + totalReferenceImageCount > 0) {
        issues.push({
          code: 'subjects-replace-frames',
          message: 'Named subjects replace frames and reference pictures in a run. Remove the frames and pictures, or the subjects.',
        });
      }
      // A subject picture with no image yet is left to the dependency check, which waits for a
      // step still making it and blocks an upload that has none (inspectWorkflowNodeDependencies).
    }

    // Kie caps the combined length of the reference clips it is sent, per model: 30 s on
    // Seedance 2.5 and the Gemini Omni models' one clip, 15 s on the rest of the Seedance 2
    // family, MiniMax H3 and Wan 3.0 (the creator's table, held to referenceAssetCapSeconds).
    // Until 2026-12-01 the canvas said so for the Seedance 2 family alone, at 15 s for 2.5 too.
    const referenceVideoSecondsCap = affordances.referenceVideos.maxDurationSeconds;
    if (sendsReferenceMedia && referenceVideoSecondsCap !== null) {
      const referenceVideoSeconds = getIncomingEdges(graph, node.id)
        .filter((edge) => edge.targetHandle === 'reference-video')
        .map((edge) => ({ source: getNodeById(graph, edge.source), sourceHandle: edge.sourceHandle }))
        // A motion step's clip is as long as its own reference clip, which only its run
        // measures, so it is left out here rather than guessed; the quote measures every file.
        .filter(({ source }) => source?.type !== 'motion-generate')
        .map(({ source, sourceHandle }) => getKnownWorkflowSourceVideoDurationSeconds(source, graph, 0, { sourceHandle }))
        .filter((duration): duration is number => typeof duration === 'number' && duration > 0)
        .reduce((total, duration) => total + duration, 0);
      if (referenceVideoSeconds > referenceVideoSecondsCap) {
        issues.push({
          code: 'reference-video-too-long',
          message: `${model.displayName} reference videos must stay within the ${referenceVideoSecondsCap}-second combined limit.`,
        });
      }
    }

    // Hailuo 2.3 animates a start image, and Vidu Q4 has no run from text alone: a start frame,
    // or on Vidu's references side a picture (VIDEO_MODELS_NEEDING_AN_IMAGE, as the start says).
    const picturesStandInForStart = (sides.references?.pictures ?? 0) > 0;
    if (
      !data.isMultiShot
      && sides.frames?.startRequired
      && startFrameCount === 0
      && !(picturesStandInForStart && totalReferenceImageCount > 0)
    ) {
      issues.push({
        code: 'start-frame-required',
        message: picturesStandInForStart
          ? `${model.displayName} needs a start frame or a reference picture.`
          : `${model.displayName} needs a start image to animate.`,
      });
    }

    // The count a model's references share (Wan 2.7's five in all, the Gemini Omni models'
    // seven slots with a clip taking two), as the quote counts what the run sends. Wan 2.7's
    // start frame travels apart, as `first_frame`, and is not one of them.
    const referencesBudget = sides.references?.budget;
    if (!data.isMultiShot && referencesBudget && sendsReferences) {
      const slotsUsed = totalReferenceImageCount * referencesBudget.weights.pictures
        + (sendsReferenceMedia
          ? referenceVideoCount * referencesBudget.weights.clips + referenceAudioCount * referencesBudget.weights.tracks
          : 0);
      if (slotsUsed > referencesBudget.max) {
        issues.push({
          code: 'too-many-references',
          message: referencesBudget.weights.clips > 1
            ? `${model.displayName} takes ${referencesBudget.max} reference slots, a video taking ${referencesBudget.weights.clips}; this step fills ${slotsUsed}. Remove a reference to run it.`
            : `${model.displayName} takes up to ${referencesBudget.max} references in all; this step has ${slotsUsed}. Remove a reference to run it.`,
        });
      }
    }

    // Output lengths the quote holds one kind of run to, below the model's own range.
    const runDurationCaps = VIDEO_RUN_DURATION_CAPS[data.model];
    if (!data.isMultiShot && runDurationCaps?.references !== undefined && sendsReferences && data.duration > runDurationCaps.references) {
      issues.push({
        code: 'duration-too-long-for-run',
        message: `${model.displayName} reference runs may be at most ${runDurationCaps.references} seconds. Shorten the step, or remove its references to run it from frames.`,
      });
    }
    if (!data.isMultiShot && runDurationCaps?.framePair !== undefined && endFrameCount > 0 && data.duration > runDurationCaps.framePair) {
      issues.push({
        code: 'duration-too-long-for-run',
        message: `${model.displayName} keeps a start and end frame run to ${runDurationCaps.framePair} seconds; drop the end frame for a longer clip.`,
      });
    }

    if (connectedImageReferences.some((reference) => !reference.url)) {
      issues.push({
        code: 'missing-element-sources',
        message: 'A connected image reference does not have an image output yet. Run or upload the upstream image source before continuing.',
      });
    }

    if (isKlingVideoModel && connectedVideoReferences.some((reference) => !reference.url)) {
      issues.push({
        code: 'missing-element-sources',
        message: 'A connected video reference does not have a video output yet. Run or upload the upstream video source before continuing.',
      });
    }

    const duplicateHandles = findDuplicateHandles(handledReferenceHandles);
    if (duplicateHandles.length > 0) {
      issues.push({
        code: 'duplicate-element-handles',
        message: `Reference handles must be unique per node. Update ${duplicateHandles.join(', ')} to continue.`,
      });
    }

    // One side per run, as the start sends it: references win and frames beside them are left
    // out, or refused (pictures), so a step holding both is said to before it runs. Wan 2.7 and
    // Grok Imagine Video 1.5 keep a start frame beside their references, never an end frame.
    if (sendsReferences && (endFrameCount > 0 || (startFrameCount > 0 && !keepsStartBesideReferences))) {
      issues.push({
        code: 'frame-element-conflict',
        message: keepsStartBesideReferences
          ? `${model.displayName} keeps only a start frame beside references. Remove the end frame, or the references.`
          : 'Frames cannot run together with reference pictures, clips or audio in the same video step. Keep the frames or the references.',
      });
    }

    const unknownHandles = promptToInspect
      ? findUnknownPromptHandles(promptToInspect, handledReferenceHandles)
      : [];
    if (unknownHandles.length > 0) {
      issues.push({
        code: 'unknown-element-handles',
        message: buildUnknownHandleIssueMessage({
          handles: unknownHandles,
          validHandles: handledReferenceHandles,
          mediumLabel: 'video',
          // Kling 3.0's named clips answer @handles beside its frames, so its frames are never
          // what stands in a handle's way.
          referenceMode: isKlingVideoModel || activeReferenceMode === 'subjects' ? undefined : activeReferenceMode ?? undefined,
          isMultiShot: data.isMultiShot,
          multiShotReferencesEnabled: (isKlingVideoModel && referenceVideoCount > 0) || subjectHandles.length > 0,
        }),
      });
    }
  }

  if (node.type === 'motion-generate' && MOTION_MODELS[(node.data as MotionGenerateNodeData).model]) {
    const data = normalizeNodeData('motion-generate', node.data as Partial<WorkflowNodeData>) as MotionGenerateNodeData;
    const model = MOTION_MODELS[data.model];
    referenceImageCount = countIncomingEdgesForTargetHandle(graph, node.id, 'reference-image');
    referenceImageLimit = 1;
    referenceVideoLimit = 1;
    referenceVideoDurationLimitSeconds = model.maxDuration;

    if (referenceImageCount > referenceImageLimit) {
      issues.push({
        code: 'too-many-reference-images',
        message: 'Motion control supports exactly 1 reference image in workflows. Remove extra image connections to run this node.',
      });
    }

    if (referenceVideoCount > referenceVideoLimit) {
      issues.push({
        code: 'too-many-reference-videos',
        message: 'Motion control supports exactly 1 reference video in workflows. Remove extra video connections to run this node.',
      });
    }

    for (const edge of getIncomingEdges(graph, node.id)) {
      if (edge.targetHandle !== 'reference-video') {
        continue;
      }

      const sourceNode = getNodeById(graph, edge.source);
      const durationSeconds = getKnownWorkflowSourceVideoDurationSeconds(sourceNode, graph, 0, { sourceHandle: edge.sourceHandle });
      if (typeof durationSeconds !== 'number' || durationSeconds <= model.maxDuration) {
        continue;
      }

      issues.push({
        code: 'reference-video-too-long',
        message: `${sourceNode?.data.title || 'Reference video'} exceeds the ${model.maxDuration}s motion-control limit for ${model.displayName}. Use a shorter clip or a different reference branch.`,
      });
      break;
    }
  }

  if (isWorkflowUtilityNode(node)) {
    issues.push(...inspectWorkflowUtilityStep(graph, node));
  }

  return {
    isValid: issues.length === 0,
    issues,
    referenceImageCount,
    referenceImageLimit,
    totalReferenceImageCount,
    referenceVideoCount,
    referenceAudioCount,
    referenceVideoLimit,
    referenceVideoDurationLimitSeconds,
    subjectCount: subjectCountOut,
    subjectPictureCount: subjectPictureCountOut,
    connectedElementCount,
    legacyElementCount,
    namedElementCount,
    namedElementLimit,
    startFrameCount,
    endFrameCount,
    activeReferenceMode,
    isMultiShot,
    multiPromptCount,
    unsupportedFeatureNotes,
  };
}

export function validateWorkflowConnectionForGraph(params: {
  graph: WorkflowCanvasGraph;
  sourceNodeId: string | null | undefined;
  sourceHandle: WorkflowHandleType | null | undefined;
  targetNodeId: string | null | undefined;
  targetHandle: WorkflowHandleType | null | undefined;
}): WorkflowConnectionValidationResult {
  const {
    graph,
    sourceNodeId,
    sourceHandle,
    targetNodeId,
    targetHandle,
  } = params;

  if (!sourceNodeId || !targetNodeId || !validateWorkflowConnection(sourceHandle, targetHandle)) {
    // A utility step says what it takes on the point it was offered something else on.
    const utilityTarget = targetNodeId ? getNodeById(graph, targetNodeId) : undefined;
    return {
      valid: false,
      message: utilityTarget && isWorkflowUtilityNode(utilityTarget)
        ? utilityStepPointMessage(utilityTarget, targetHandle)
        : 'That connection is not supported. Try matching prompt, image, or video handles.',
    };
  }

  if (sourceNodeId === targetNodeId) {
    return {
      valid: false,
      message: 'Connect this node to a different node.',
    };
  }

  const targetNode = getNodeById(graph, targetNodeId);
  const sourceNode = getNodeById(graph, sourceNodeId);
  if (!targetNode) {
    return {
      valid: false,
      message: 'That target node is no longer available.',
    };
  }

  if (!sourceNode) {
    return {
      valid: false,
      message: 'That source node is no longer available.',
    };
  }

  if (wouldWorkflowConnectionCreateCycle(graph, sourceNodeId, targetNodeId)) {
    return {
      valid: false,
      message: 'That connection would create a cycle. Template workflows must move forward without loops.',
    };
  }

  if (targetNode.type === 'approval-gate') {
    const approval = normalizeNodeData('approval-gate', targetNode.data) as ApprovalGateNodeData;
    if (workflowSourceMedia(sourceHandle) !== approval.mediaKind || targetHandle !== approval.mediaKind) {
      return {
        valid: false,
        message: `This approval checkpoint reviews ${approval.mediaKind} output. Connect a matching ${approval.mediaKind} handle.`,
      };
    }

    const matchingInputs = getIncomingEdges(graph, targetNode.id)
      .filter((edge) => edge.targetHandle === approval.mediaKind);
    if (matchingInputs.length >= 1) {
      return {
        valid: false,
        message: 'Approval checkpoints accept exactly one media input.',
      };
    }
  }

  if (sourceNode.type === 'approval-gate') {
    const approval = normalizeNodeData('approval-gate', sourceNode.data) as ApprovalGateNodeData;
    if (sourceHandle !== approval.mediaKind) {
      return {
        valid: false,
        message: `This approval checkpoint passes through ${approval.mediaKind} output only.`,
      };
    }
  }

  // A utility step takes a clip on each clip point, one each, and Add audio a track on its own.
  if (isWorkflowUtilityNode(targetNode)) {
    const title = utilityStepTitle(targetNode);
    const taken = (handle: string) => getIncomingEdges(graph, targetNode.id).some((edge) => edge.targetHandle === handle);
    if (targetNode.type === 'video-audio' && targetHandle === 'audio') {
      if (sourceHandle !== 'audio') {
        return { valid: false, message: utilityStepPointMessage(targetNode, targetHandle) };
      }
      if (taken('audio')) {
        return { valid: false, message: `${title} takes one track. Remove the one it has to connect another.` };
      }
    } else if (targetNode.type === 'video-join') {
      if (workflowSourceMedia(sourceHandle) !== 'video' || !isWorkflowJoinClipHandle(targetHandle)) {
        return { valid: false, message: utilityStepPointMessage(targetNode, targetHandle) };
      }
      if (taken(targetHandle)) {
        return { valid: false, message: `That point of ${title} has a clip. Connect this one to an empty point.` };
      }
    } else {
      if (workflowSourceMedia(sourceHandle) !== 'video' || targetHandle !== 'video') {
        return { valid: false, message: utilityStepPointMessage(targetNode, targetHandle) };
      }
      if (taken('video')) {
        return { valid: false, message: `${title} takes one clip. Remove the one it has to connect another.` };
      }
    }
  }

  const existingExactMatch = graph.edges.some((edge) =>
    edge.source === sourceNodeId &&
    edge.target === targetNodeId &&
    edge.sourceHandle === sourceHandle &&
    edge.targetHandle === targetHandle
  );

  if (existingExactMatch) {
    return {
      valid: false,
      message: 'That connection already exists.',
    };
  }

  const normalizedTargetHandle = getNormalizedIncomingTargetHandle(
    {
      id: '',
      source: sourceNodeId,
      target: targetNodeId,
      sourceHandle,
      targetHandle,
    },
    targetNode
  );

  if (normalizedTargetHandle === 'image-reference') {
    if (targetNode.type === 'image-generate') {
      const data = normalizeNodeData('image-generate', targetNode.data as Partial<WorkflowNodeData>) as ImageGenerateNodeData;
      const totalImageBudget = countIncomingEdgesForTargetHandle(graph, targetNodeId, 'image-reference') + data.elements.length;
      const maxImages = IMAGE_MODELS[data.model].maxImages;

      if (totalImageBudget >= maxImages) {
        return {
          valid: false,
          message: `${IMAGE_MODELS[data.model].displayName} supports up to ${maxImages} total image references in workflows.`,
        };
      }
    }

    if (targetNode.type === 'video-generate') {
      const data = normalizeNodeData('video-generate', targetNode.data as Partial<WorkflowNodeData>) as VideoGenerateNodeData;

      // A canvas run refuses image references in multi-shot on every model
      // (inspectWorkflowNodeCapabilities, `unsupported-elements-mode`), Kling O3 included,
      // though the create page carries O3's named subjects across shots. A drop there is
      // refused here rather than accepted and then blocked at the run.
      if (data.isMultiShot) {
        return {
          valid: false,
          message: 'Image references are not available while this video node is in multi-shot mode. Switch back to single-shot to add them.',
        };
      }

      // Whether a video node takes reusable image references is the model's own
      // capability, not a Seedance-family privilege — the old family gate rejected
      // connections on wan-2.7, gemini-omni-video, kling-o3 and minimax-h3 even though
      // every one of them publishes image-reference capacity.
      const modelElementSupport = getVideoElementSupport(data.model, {
        mode: data.mode,
        isMultiShot: data.isMultiShot,
      });
      if (!modelElementSupport.enabled) {
        return {
          valid: false,
          message: modelElementSupport.reason
            ?? 'Workflow video nodes now use Start frame and optional End frame instead of general image references.',
        };
      }

      const currentCount = countIncomingEdgesForTargetHandle(graph, targetNodeId, 'image-reference');
      const maxElements = modelElementSupport.maxElements;

      if (currentCount >= maxElements) {
        return {
          valid: false,
          message: `${VIDEO_MODELS[data.model].displayName} supports up to ${maxElements} total image references in workflows.`,
        };
      }
    }
  }

  if (normalizedTargetHandle === 'reference-image') {
    const currentCount = countIncomingEdgesForTargetHandle(graph, targetNodeId, 'reference-image');

    if (targetNode.type === 'motion-generate' && currentCount >= 1) {
      return {
        valid: false,
        message: 'Motion control supports exactly 1 reference image in workflows.',
      };
    }
  }

  if (targetNode.type === 'video-generate') {
    const data = normalizeNodeData('video-generate', targetNode.data as Partial<WorkflowNodeData>) as VideoGenerateNodeData;
    // Frames or references, as the video creator offers them (getWorkflowVideoStepInputSides).
    const sides = getWorkflowVideoStepInputSides(data);
    const displayName = (VIDEO_MODELS[data.model] as { displayName?: string } | undefined)?.displayName ?? data.model;
    const incomingCount = (handle: WorkflowHandleType) => countIncomingEdgesForTargetHandle(graph, targetNodeId, handle);
    // What the step already sends as references, as the runner sends them: its pictures, and
    // its clips and tracks once the model takes either kind (workflowVideoStepSendsReferenceMedia).
    // Kling 3.0's clips are named elements, which ride beside its frames.
    const mediaSupport = getVideoReferenceSupport(data.model);
    const sendsClipsAndTracks = data.model !== 'kling-3.0-video' && mediaSupport.videos + mediaSupport.audios > 0;
    const holdsReferences = incomingCount('image-reference') + data.elements.length > 0
      || (sendsClipsAndTracks && incomingCount('reference-video') + incomingCount('reference-audio') > 0);

    // Kling O3's named subjects replace its frames and reference pictures in a run, as its
    // start holds them (getResolvedWorkflowSubjects).
    const subjectPictureCount = incomingCount('subject-image');
    if (normalizedTargetHandle === 'subject-image') {
      if (data.model !== WORKFLOW_SUBJECTS_VIDEO_MODEL) {
        return { valid: false, message: `${displayName} takes no named subjects. Only Kling O3 does.` };
      }
      if (incomingCount('start-frame') + incomingCount('end-frame') + incomingCount('image-reference') + data.elements.length > 0) {
        return {
          valid: false,
          message: 'Named subjects replace frames and reference pictures. Remove them before adding a subject picture.',
        };
      }
      const maxSubjectPictures = WORKFLOW_SUBJECTS_MAX * WORKFLOW_SUBJECT_IMAGES_MAX;
      if (subjectPictureCount >= maxSubjectPictures) {
        return {
          valid: false,
          message: `Kling O3 takes up to ${WORKFLOW_SUBJECTS_MAX} subjects of ${WORKFLOW_SUBJECT_IMAGES_MAX} pictures, ${maxSubjectPictures} in all.`,
        };
      }
    }
    if (
      subjectPictureCount > 0
      && data.model === WORKFLOW_SUBJECTS_VIDEO_MODEL
      && (normalizedTargetHandle === 'start-frame' || normalizedTargetHandle === 'end-frame' || normalizedTargetHandle === 'image-reference')
    ) {
      return {
        valid: false,
        message: 'This step uses named subjects, which replace frames and reference pictures. Remove the subjects first.',
      };
    }

    if (normalizedTargetHandle === 'start-frame') {
      if (!sides.frames?.start) {
        return {
          valid: false,
          message: `${displayName} takes no frames. Connect the picture to Images as a reference.`,
        };
      }

      if (holdsReferences && !sides.references?.keepsStart) {
        return {
          valid: false,
          message: 'This video step already has references. Remove them before adding a start frame.',
        };
      }

      const currentCount = incomingCount('start-frame');
      if (currentCount >= 1) {
        return {
          valid: false,
          message: 'Workflow video nodes support only 1 start frame.',
        };
      }
    }

    if (normalizedTargetHandle === 'end-frame') {
      if (!sides.frames?.end) {
        return {
          valid: false,
          message: data.isMultiShot
            ? 'End frames are not available while this video node is in multi-shot mode.'
            : sides.frames?.start
              ? `${displayName} takes a start frame only.`
              : `${displayName} takes no frames.`,
        };
      }

      if (holdsReferences) {
        return {
          valid: false,
          message: sides.references?.keepsStart
            ? `${displayName} keeps only a start frame beside references. Remove the references before adding an end frame.`
            : 'This video step already has references. Remove them before adding an end frame.',
        };
      }

      const currentCount = incomingCount('end-frame');
      if (currentCount >= 1) {
        return {
          valid: false,
          message: 'Workflow video nodes support only 1 end frame.',
        };
      }
    }

    // Capacity comes from the model's own limits rather than a hardcoded family list,
    // which previously rejected reference clips and audio on wan-2.7, gemini-omni-video
    // and minimax-h3 even though their descriptors publish them and the create-video
    // surface accepts them.
    const referenceSupport = getVideoReferenceSupport(data.model);

    if (normalizedTargetHandle === 'reference-video' && referenceSupport.videos === 0) {
      return {
        valid: false,
        message: `${VIDEO_MODELS[data.model].displayName} does not support reference videos.`,
      };
    }

    if (normalizedTargetHandle === 'reference-audio' && referenceSupport.audios === 0) {
      return {
        valid: false,
        message: `${VIDEO_MODELS[data.model].displayName} does not support reference audio.`,
      };
    }

    if (normalizedTargetHandle === 'reference-video' && referenceSupport.videos > 0) {
      const currentCount = countIncomingEdgesForTargetHandle(graph, targetNodeId, 'reference-video');
      if (currentCount >= referenceSupport.videos) {
        return {
          valid: false,
          message: `${VIDEO_MODELS[data.model].displayName} supports up to ${referenceSupport.videos} reference videos per node.`,
        };
      }
    }

    if (normalizedTargetHandle === 'reference-audio' && referenceSupport.audios > 0) {
      const currentCount = countIncomingEdgesForTargetHandle(graph, targetNodeId, 'reference-audio');
      if (currentCount >= referenceSupport.audios) {
        return {
          valid: false,
          message: `${VIDEO_MODELS[data.model].displayName} supports up to ${referenceSupport.audios} reference audio tracks per node.`,
        };
      }
    }

    // A reference dropped on a step with frames: the start would send the references and leave
    // the frames out, or refuse the pair. Only Wan 2.7 and Grok 1.5 keep a start frame beside them.
    const dropsReference = normalizedTargetHandle === 'image-reference'
      || (sendsClipsAndTracks && (normalizedTargetHandle === 'reference-video' || normalizedTargetHandle === 'reference-audio'));
    if (dropsReference) {
      const keepsStart = Boolean(sides.references?.keepsStart);
      if (incomingCount('end-frame') > 0 || (incomingCount('start-frame') > 0 && !keepsStart)) {
        return {
          valid: false,
          message: keepsStart
            ? `${displayName} keeps only a start frame beside references. Remove the end frame before adding references.`
            : 'This video step has a start or end frame. Remove it before adding references.',
        };
      }
    }
  }

  if (targetHandle === 'reference-video' && targetNode.type === 'motion-generate') {
    const currentCount = countIncomingEdgesForTargetHandle(graph, targetNodeId, 'reference-video');
    if (currentCount >= 1) {
      return {
        valid: false,
        message: 'Motion control supports exactly 1 reference video in workflows.',
      };
    }
  }

  return { valid: true, message: null };
}

export function getPromptEnhancementTargets(
  graph: WorkflowCanvasGraph,
  promptNodeId: string
): WorkflowPromptEnhancementTarget[] {
  const startNode = getNodeById(graph, promptNodeId);
  if (!startNode || startNode.type !== 'text-input') {
    return [];
  }

  const queue: Array<{ nodeId: string; depth: number }> = [{ nodeId: promptNodeId, depth: 0 }];
  const visitedNodeIds = new Set<string>();
  const seenTargetNodeIds = new Set<string>();
  const targets: WorkflowPromptEnhancementTarget[] = [];

  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    if (!current || visitedNodeIds.has(current.nodeId)) {
      continue;
    }

    visitedNodeIds.add(current.nodeId);

    for (const edge of getOutgoingEdges(graph, current.nodeId)) {
      const nextNode = getNodeById(graph, edge.target);
      if (!nextNode) {
        continue;
      }

      queue.push({ nodeId: nextNode.id, depth: current.depth + 1 });

      if (!isWorkflowPromptEnhancementNodeType(nextNode.type) || seenTargetNodeIds.has(nextNode.id)) {
        continue;
      }

      if (nextNode.type === 'video-generate') {
        const videoData = normalizeNodeData(
          'video-generate',
          nextNode.data as Partial<WorkflowNodeData>
        ) as VideoGenerateNodeData;
        if (videoData.isMultiShot) {
          continue;
        }
      }

      if (nextNode.type === 'voiceover-generate') {
        const voiceoverData = normalizeNodeData(
          'voiceover-generate',
          nextNode.data as Partial<WorkflowNodeData>
        ) as VoiceoverGenerateNodeData;
        // Dialogue mode owns its turns locally and ignores connected prompt
        // text at run time, so enhancing for it would be misleading.
        if (voiceoverData.model === 'text-to-dialogue-v3') {
          continue;
        }
      }

      seenTargetNodeIds.add(nextNode.id);
      targets.push({
        nodeId: nextNode.id,
        nodeType: nextNode.type,
        medium: WORKFLOW_PROMPT_ENHANCEMENT_MEDIA[nextNode.type],
        depth: current.depth + 1,
      });
    }
  }

  return targets;
}

function getPromptMentionBranchLabel(node: WorkflowCanvasNode): string {
  if (node.type === 'image-generate') {
    const data = normalizeNodeData('image-generate', node.data as Partial<WorkflowNodeData>) as ImageGenerateNodeData;
    return `${data.title} (${IMAGE_MODELS[data.model].displayName})`;
  }

  const data = normalizeNodeData('video-generate', node.data as Partial<WorkflowNodeData>) as VideoGenerateNodeData;
  return `${data.title} (${VIDEO_MODELS[data.model].displayName})`;
}

/** Whether a video step is a Kling O3 step holding a named subject. */
function hasWorkflowNamedSubjects(graph: WorkflowCanvasGraph, node: WorkflowCanvasNode): boolean {
  if (node.type !== 'video-generate') return false;
  const data = normalizeNodeData('video-generate', node.data as Partial<WorkflowNodeData>) as VideoGenerateNodeData;
  return data.model === WORKFLOW_SUBJECTS_VIDEO_MODEL
    && getResolvedWorkflowSubjects(graph, node.id).some((subject) => subject.handle);
}

function getPromptMentionableReferencesForNode(
  graph: WorkflowCanvasGraph,
  node: WorkflowCanvasNode
): WorkflowResolvedImageReference[] {
  if (!isWorkflowPromptMentionNodeType(node.type)) {
    return [];
  }

  if (node.type === 'video-generate') {
    const data = normalizeNodeData('video-generate', node.data as Partial<WorkflowNodeData>) as VideoGenerateNodeData;
    const capabilityValidation = inspectWorkflowNodeCapabilities(graph, node);

    if (
      data.isMultiShot
      || capabilityValidation.startFrameCount > 0
      || capabilityValidation.endFrameCount > 0
      || capabilityValidation.issues.some((issue) =>
        issue.code === 'unsupported-elements-mode' || issue.code === 'frame-element-conflict')
    ) {
      return [];
    }
  }

  // Kling O3's named subjects, each named in the prompt by its @handle; they replace its
  // reference pictures, so a step with them offers them alone.
  if (node.type === 'video-generate') {
    const data = normalizeNodeData('video-generate', node.data as Partial<WorkflowNodeData>) as VideoGenerateNodeData;
    const subjects = data.model === WORKFLOW_SUBJECTS_VIDEO_MODEL
      ? getResolvedWorkflowSubjects(graph, node.id).filter((subject) => subject.handle)
      : [];
    if (subjects.length > 0) {
      return subjects.map((subject) => ({
        id: `subject:${subject.handle}`,
        edgeId: subject.images[0]!.edgeId,
        handle: subject.handle,
        handleSource: 'source' as const,
        displayName: `${subject.handle!.replace(/^@/, '')} (subject)`,
        url: subject.images[0]!.url,
        storagePath: subject.images[0]!.storagePath,
        sourceGenerationId: null,
        sourceNodeId: subject.images[0]!.sourceNodeId,
        sourceTitle: subject.images[0]!.sourceTitle,
        legacy: false,
      }) satisfies WorkflowResolvedImageReference);
    }
  }

  const resolvedReferences = getResolvedWorkflowImageReferences(graph, node.id)
    .filter((reference) => !reference.legacy && Boolean(reference.handle) && Boolean(reference.url));
  const handleCounts = new Map<string, number>();

  resolvedReferences.forEach((reference) => {
    if (!reference.handle) {
      return;
    }

    handleCounts.set(reference.handle, (handleCounts.get(reference.handle) || 0) + 1);
  });

  return resolvedReferences.filter((reference) => {
    if (!reference.handle) {
      return false;
    }

    return handleCounts.get(reference.handle) === 1;
  });
}

export function getWorkflowPromptMentionCandidates(
  graph: WorkflowCanvasGraph,
  promptNodeId: string
): WorkflowPromptMentionCandidate[] {
  const startNode = getNodeById(graph, promptNodeId);
  if (!startNode || startNode.type !== 'text-input') {
    return [];
  }

  const queue: string[] = [promptNodeId];
  const visitedNodeIds = new Set<string>();
  const mentionByHandle = new Map<string, {
    handle: string;
    displayName: string;
    branchLabels: Set<string>;
  }>();

  for (let index = 0; index < queue.length; index += 1) {
    const currentNodeId = queue[index];
    if (!currentNodeId || visitedNodeIds.has(currentNodeId)) {
      continue;
    }

    visitedNodeIds.add(currentNodeId);

    for (const edge of getOutgoingEdges(graph, currentNodeId)) {
      const nextNode = getNodeById(graph, edge.target);
      if (!nextNode) {
        continue;
      }

      queue.push(nextNode.id);

      if (!isWorkflowPromptMentionNodeType(nextNode.type)) {
        continue;
      }

      // A video step's prompt offers no mentions, but for Kling O3's named subjects.
      if (nextNode.type === 'video-generate' && !hasWorkflowNamedSubjects(graph, nextNode)) {
        continue;
      }

      const branchLabel = getPromptMentionBranchLabel(nextNode);
      const references = getPromptMentionableReferencesForNode(graph, nextNode);

      references.forEach((reference) => {
        if (!reference.handle) {
          return;
        }

        const existing = mentionByHandle.get(reference.handle);
        if (existing) {
          existing.branchLabels.add(branchLabel);
          return;
        }

        mentionByHandle.set(reference.handle, {
          handle: reference.handle,
          displayName: reference.displayName,
          branchLabels: new Set([branchLabel]),
        });
      });
    }
  }

  return Array.from(mentionByHandle.values())
    .map((candidate) => ({
      handle: candidate.handle,
      displayName: candidate.displayName,
      branchLabels: Array.from(candidate.branchLabels).sort((left, right) => left.localeCompare(right)),
      sourceCount: candidate.branchLabels.size,
    }))
    .sort((left, right) => left.handle.localeCompare(right.handle));
}

export function resolveNodeInputs(graph: WorkflowCanvasGraph, nodeId: string): ResolvedWorkflowInputs {
  const incoming = getIncomingEdges(graph, nodeId);
  const targetNode = getNodeById(graph, nodeId);
  const promptParts: string[] = [];
  const imageReferences: ResolvedWorkflowImageReferenceInput[] = [];
  const videoUrls: string[] = [];
  const audioUrls: string[] = [];
  let startFrameUrl: string | null = null;
  let endFrameUrl: string | null = null;

  for (const edge of incoming) {
    const source = getNodeById(graph, edge.source);
    if (!source) continue;
    const sourceData = source.data;
    const normalizedTargetHandle = getNormalizedIncomingTargetHandle(edge, targetNode);

    if (edge.sourceHandle === 'text' && 'text' in sourceData && typeof sourceData.text === 'string') {
      promptParts.push(sourceData.text.trim());
    }

    if (edge.sourceHandle === 'image') {
      const url = getNodeOutputUrl(source);
      if (normalizedTargetHandle === 'image-reference' || normalizedTargetHandle === 'reference-image') {
        const sourceData = source.data as Partial<ImageInputNodeData> & { runState?: Partial<WorkflowNodeRunState> };
        imageReferences.push({
          edgeId: edge.id,
          sourceNodeId: source.id,
          sourceTitle: getWorkflowElementSourceDisplayName(source, imageReferences.length + 1),
          url,
          storagePath: source.type === 'image-input' && typeof sourceData.storagePath === 'string'
            ? sourceData.storagePath
            : null,
          sourceGenerationId: typeof sourceData.runState?.generationId === 'string'
            ? sourceData.runState.generationId
            : null,
        });
      } else if (url) {
        if (normalizedTargetHandle === 'start-frame') {
          startFrameUrl ||= url;
        } else if (normalizedTargetHandle === 'end-frame') {
          endFrameUrl ||= url;
        }
      }
    }

    if (workflowSourceMedia(edge.sourceHandle) === 'video') {
      const url = getNodeOutputUrlForHandle(source, edge.sourceHandle);
      if (url) videoUrls.push(url);
    }

    if (edge.sourceHandle === 'audio') {
      const url = getNodeOutputUrl(source);
      if (url) audioUrls.push(url);
    }
  }

  return {
    prompt: promptParts.filter(Boolean).join('\n\n') || null,
    imageReferences,
    videoUrls,
    audioUrls,
    startFrameUrl,
    endFrameUrl,
  };
}

/** What a node puts out on `sourceHandle`: a split's AFTER part on `video-after`, its first output otherwise. */
export function getNodeOutputUrlForHandle(node: WorkflowCanvasNode, sourceHandle: string | null | undefined): string | null {
  if (sourceHandle === 'video-after') {
    return node.type === 'video-split' ? node.data.runState.outputs?.['video-after'] ?? null : null;
  }
  return getNodeOutputUrl(node);
}

export function getNodeOutputUrl(node: WorkflowCanvasNode): string | null {
  const data = node.data;
  if (node.type === 'image-input') {
    return (data as ImageInputNodeData).imageUrl;
  }
  if (node.type === 'video-input') {
    return (data as VideoInputNodeData).videoUrl;
  }
  if (node.type === 'audio-input') {
    return (data as AudioInputNodeData).audioUrl;
  }
  if (node.type === 'approval-gate') {
    return (data as ApprovalGateNodeData).runState.outputUrl;
  }
  return data.runState.outputUrl;
}

export function inspectWorkflowNodeDependencies(
  graph: WorkflowCanvasGraph,
  node: WorkflowCanvasNode
): WorkflowNodeDependencyState {
  if (node.type === 'approval-gate') {
    const approval = normalizeNodeData('approval-gate', node.data) as ApprovalGateNodeData;
    const incoming = getIncomingEdges(graph, node.id);
    const matchingInputs = incoming.filter((edge) => (
      workflowSourceMedia(edge.sourceHandle) === approval.mediaKind && edge.targetHandle === approval.mediaKind
    ));

    if (incoming.length !== 1 || matchingInputs.length !== 1) {
      return {
        kind: 'blocked',
        message: `Approval checkpoints need exactly one ${approval.mediaKind} input.`,
      };
    }

    const source = getNodeById(graph, matchingInputs[0]!.source);
    if (!source) {
      return { kind: 'blocked', message: 'The approval checkpoint source is missing.' };
    }
    if (getNodeOutputUrlForHandle(source, matchingInputs[0]!.sourceHandle)) {
      return { kind: 'ready', message: null };
    }
    if (
      source.data.runState.status === 'processing'
      || source.data.runState.status === 'queued'
      || source.data.runState.status === 'awaiting_approval'
    ) {
      return { kind: 'queued', message: `${source.data.title || 'Upstream media'} is still generating.` };
    }
    return {
      kind: 'blocked',
      message: `${source.data.title || 'Upstream media'} has no ${approval.mediaKind} output to review yet.`,
    };
  }

  const capabilityValidation = inspectWorkflowNodeCapabilities(graph, node);
  const resolvedInputs = resolveNodeInputs(graph, node.id);
  // A reference with no file yet is read below, edge by edge, as a frame is: a step still making it is waited for.
  const refusal = capabilityValidation.issues.find(({ code }) => code !== 'missing-element-sources');
  if (refusal) {
    return { kind: 'blocked', message: refusal.message };
  }

  if (node.type === 'image-generate' && !resolvedInputs.prompt?.trim()) {
    return {
      kind: 'blocked',
      message: 'Image generator is missing a prompt input.',
    };
  }

  if (node.type === 'video-generate' && !capabilityValidation.isMultiShot && !resolvedInputs.prompt?.trim()) {
    return {
      kind: 'blocked',
      message: 'Video generator is missing a prompt input.',
    };
  }

  const waitingMessages: string[] = [];
  const blockingMessages: string[] = [];

  for (const edge of getIncomingEdges(graph, node.id)) {
    const source = getNodeById(graph, edge.source);
    if (!source) continue;

    const sourceTitle = source.data.title || source.id;

    if (edge.sourceHandle === 'text') {
      if (node.type === 'video-generate' && capabilityValidation.isMultiShot) {
        continue;
      }

      if ('text' in source.data && typeof source.data.text === 'string' && source.data.text.trim()) {
        continue;
      }

      blockingMessages.push(`${sourceTitle} is connected but has no prompt text yet.`);
      continue;
    }

    const outputUrl = getNodeOutputUrlForHandle(source, edge.sourceHandle);
    if (outputUrl) {
      continue;
    }

    if (isRunnableNode(source) || isApprovalGateNode(source)) {
      if (
        source.data.runState.status === 'processing'
        || source.data.runState.status === 'queued'
        || source.data.runState.status === 'awaiting_approval'
      ) {
        waitingMessages.push(`${sourceTitle} is still generating.`);
        continue;
      }

      if (source.data.runState.status === 'failed' || source.data.runState.status === 'blocked') {
        blockingMessages.push(`${sourceTitle} did not finish successfully.`);
        continue;
      }
    }

    const handleLabel = edge.sourceHandle === 'image'
      ? 'image'
      : workflowSourceMedia(edge.sourceHandle) === 'video'
        ? 'video'
        : edge.sourceHandle === 'audio'
          ? 'audio'
          : 'input';
    blockingMessages.push(`${sourceTitle} has no ${handleLabel} output yet.`);
  }

  if (blockingMessages.length > 0) {
    return { kind: 'blocked', message: capabilityValidation.issues[0]?.message ?? blockingMessages[0] };
  }

  if (waitingMessages.length > 0) {
    return { kind: 'queued', message: waitingMessages[0] };
  }

  return { kind: 'ready', message: null };
}

export function getExecutionOrder(graph: WorkflowCanvasGraph, startNodeId: string, mode: 'node' | 'branch'): string[] {
  if (mode === 'node') return [startNodeId];

  const reachable = new Set<string>();
  const queue = [startNodeId];

  for (let queueIndex = 0; queueIndex < queue.length; queueIndex += 1) {
    const current = queue[queueIndex];
    if (!current || reachable.has(current)) continue;
    reachable.add(current);

    for (const edge of getOutgoingEdges(graph, current)) {
      if (!reachable.has(edge.target)) {
        queue.push(edge.target);
      }
    }
  }

  const inDegree = new Map<string, number>();
  const outgoingMap = new Map<string, string[]>();

  for (const nodeId of reachable) {
    inDegree.set(nodeId, 0);
    outgoingMap.set(nodeId, []);
  }

  for (const edge of graph.edges) {
    if (!reachable.has(edge.source) || !reachable.has(edge.target)) continue;
    outgoingMap.get(edge.source)?.push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) || 0) + 1);
  }

  const ready: string[] = Array.from(reachable).filter((nodeId) => (inDegree.get(nodeId) || 0) === 0);
  ready.sort((left, right) => {
    if (left === startNodeId) return -1;
    if (right === startNodeId) return 1;
    return left.localeCompare(right);
  });

  const ordered: string[] = [];
  const orderedNodeIds = new Set<string>();
  while (ready.length > 0) {
    const nodeId = ready.shift()!;
    ordered.push(nodeId);
    orderedNodeIds.add(nodeId);

    for (const target of outgoingMap.get(nodeId) || []) {
      const nextDegree = (inDegree.get(target) || 0) - 1;
      inDegree.set(target, nextDegree);
      if (nextDegree === 0) {
        ready.push(target);
        ready.sort((left, right) => left.localeCompare(right));
      }
    }
  }

  for (const nodeId of reachable) {
    if (!orderedNodeIds.has(nodeId)) {
      ordered.push(nodeId);
    }
  }

  return ordered;
}

export function updateNodeRunState(
  graph: WorkflowCanvasGraph,
  nodeId: string,
  nextRunState: Partial<WorkflowNodeRunState>
): WorkflowCanvasGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) =>
      node.id === nodeId
        ? {
            ...node,
            data: normalizeNodeData(node.type, {
              ...node.data,
              runState: createNodeRunState({
                ...node.data.runState,
                ...nextRunState,
              }),
            }),
          }
        : node
    ),
  };
}

export interface DuplicateWorkflowSelectionResult {
  duplicatedNodes: WorkflowCanvasNode[];
  duplicatedEdges: WorkflowCanvasEdge[];
  nodeIdMap: Record<string, string>;
}

export function duplicateWorkflowSelection(
  graph: Pick<WorkflowCanvasGraph, 'nodes' | 'edges'>,
  selectedNodeIds: string[],
  positionOffset: { x: number; y: number } = { x: 80, y: 80 }
): DuplicateWorkflowSelectionResult {
  const nodeIdSet = new Set(selectedNodeIds);
  const sourceNodes = graph.nodes.filter((node) => nodeIdSet.has(node.id));
  const nodeIdMap = Object.fromEntries(
    sourceNodes.map((node) => [node.id, `${node.type}-${crypto.randomUUID()}`])
  );

  const edgeIdMap: Record<string, string> = {};
  const duplicatedEdges = graph.edges
    .filter((edge) => nodeIdSet.has(edge.source) && nodeIdSet.has(edge.target))
    .map((edge) => {
      const nextEdgeId = `edge-${crypto.randomUUID()}`;
      edgeIdMap[edge.id] = nextEdgeId;
      return {
        ...edge,
        id: nextEdgeId,
        source: nodeIdMap[edge.source],
        target: nodeIdMap[edge.target],
        selected: false,
      };
    });

  const duplicatedNodes = sourceNodes.map((node) => {
    const normalizedData = normalizeNodeData(node.type, {
      ...node.data,
      runState: createNodeRunState(),
    });

    if (node.type === 'image-generate' || node.type === 'video-generate') {
      const typedData = normalizedData as ImageGenerateNodeData | VideoGenerateNodeData;
      return {
        ...node,
        id: nodeIdMap[node.id],
        position: {
          x: node.position.x + positionOffset.x,
          y: node.position.y + positionOffset.y,
        },
        selected: false,
        data: normalizeNodeData(node.type, {
          ...typedData,
          referenceBindings: typedData.referenceBindings
            .filter((binding) => edgeIdMap[binding.edgeId])
            .map((binding) => ({
              ...binding,
              edgeId: edgeIdMap[binding.edgeId],
            })),
        }),
      };
    }

    return {
      ...node,
      id: nodeIdMap[node.id],
      position: {
        x: node.position.x + positionOffset.x,
        y: node.position.y + positionOffset.y,
      },
      selected: false,
      data: normalizedData,
    };
  });

  return {
    duplicatedNodes,
    duplicatedEdges,
    nodeIdMap,
  };
}
