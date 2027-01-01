'use client';

import { readJsonResponse } from '@/lib/read-json-response';
import { readVideoDurationSeconds } from '@/lib/video-metadata-probe';

import RecoverableMediaAudio from '@/components/RecoverableMediaAudio';

import { useAuth } from '@/components/AuthProvider';
import EnhancePromptButton from '@/components/EnhancePromptButton';
import PromptLengthCounter from '@/components/PromptLengthCounter';
import Image from 'next/image';
import { AlertCircle, Image as ImageIcon, Loader2, Sparkles, Trash2, Upload, Video, Volume2, X } from 'lucide-react';
import { useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { supabase } from '@/lib/supabase';
import { useUnmountSignal } from '@/lib/use-unmount-signal';
import {
  PromptEnhancementError,
  requestPromptEnhancement,
} from '@/components/enhancePromptClient';
import {
  getMentionQueryAtCaret,
  insertHandleIntoPrompt,
  isValidElementHandle,
} from '@/lib/image-elements';
import { WorkflowModelCatalogContext } from '@/lib/generation-model-client';
import { PROMPT_ENHANCEMENT_COST_CREDITS } from '../../../ugc-mobile/lib/model-catalog/protocol';
import CatalogAdditionalControls from '@/components/CatalogAdditionalControls';
import RecoverableMediaVideo from '@/components/RecoverableMediaVideo';
import { getDisplayMediaUrl } from '@/lib/media-urls';
import { IMAGE_MODELS, MOTION_MODELS, VIDEO_MODELS, getImageResolutionOptions, getVideoDurationRange, getVideoElementSupport, getVideoReferenceSupport, supportsImageResolutionControl } from '@/lib/client-generation-models';
import { modelSelectOptions } from '@/lib/model-select-options';
import type { EnhancerContext } from '@/lib/prompt-enhancer';
import type {
  ApprovalGateNodeData,
  AudioInputNodeData,
  DialogueTurn,
  ImageGenerateNodeData,
  ImageInputNodeData,
  MotionGenerateNodeData,
  MusicGenerateNodeData,
  NoteNodeData,
  SoundEffectsGenerateNodeData,
  TextInputNodeData,
  VideoAudioNodeData,
  VideoFrameNodeData,
  VideoGenerateNodeData,
  VideoInputNodeData,
  VideoJoinNodeData,
  VideoSplitNodeData,
  VideoTrimNodeData,
  VoiceoverGenerateNodeData,
  WorkflowCanvasEdge,
  WorkflowCanvasGraph,
  WorkflowCanvasNode,
  WorkflowHandleType,
  WorkflowMultiPrompt,
  WorkflowNodeData,
  WorkflowNodeKind,
  WorkflowPromptMentionCandidate,
  WorkflowPromptEnhancementTarget,
  WorkflowReferenceElement,
  WorkflowResolvedImageReference,
  WorkflowTemplateInputConfig,
  SeedanceAssetMetadata,
  SeedanceAssetStatus,
} from '@/lib/workflow-canvas';
import {
  countIncomingEdgesForTargetHandle,
  getResolvedWorkflowSubjects,
  WORKFLOW_SUBJECT_IMAGES_MAX,
  WORKFLOW_SUBJECT_IMAGES_MIN,
  WORKFLOW_SUBJECTS_MAX,
  WORKFLOW_JOIN_MAX_CLIPS,
  WORKFLOW_JOIN_MIN_CLIPS,
  WORKFLOW_SUBJECTS_VIDEO_MODEL,
  WORKFLOW_UTILITY_MAX_INPUT_SECONDS,
  isWorkflowUtilityNodeKind,
  WORKFLOW_SPLIT_MIN_PART_SECONDS,
  workflowSourceMedia,
  type WorkflowResolvedSubject,
  getResolvedWorkflowImageReferences,
  getIncomingEdges,
  getNodeById,
  getPromptEnhancementTargets,
  getWorkflowPromptMentionCandidates,
  getWorkflowReferenceElementSourceUrl,
  getWorkflowNodeInputHandles,
  getWorkflowNodeOutputHandles,
  inspectWorkflowNodeCapabilities,
  inspectWorkflowNodeDependencies,
  getResolvedWorkflowVideoReferences,
  describeWorkflowVideoStepSides,
  getWorkflowVideoStepInputSides,
  isSeedance2VideoModel,
  normalizeNodeData,
  resolveNodeInputs,
} from '@/lib/workflow-canvas';
import {
  createSeedanceAssetMetadata,
  getSeedanceAssetSourceName,
  getSeedanceAssetStatusLabel,
  type SeedanceAssetKind,
} from '@/lib/seedance-assets';
import type {
  CanvasAnchoredPopupPosition,
  CanvasSelectionState,
  PreviewMediaState,
  WorkflowInspectorPanel,
  WorkflowInspectorTab,
  WorkflowRunAffordance,
} from './workflowCanvasUiTypes';
import { formatHandleLabel, getNodeLabel, getNodePreviewKind } from './workflowCanvasUiUtils';
import {
  tightestWorkflowPromptLimit,
  workflowGeneratorPromptLimits,
  workflowPromptNodeLimits,
  type WorkflowPromptLimitState,
} from './workflowPromptLimits';
import type { PromptLengthMeter } from '../../../ugc-mobile/lib/model-catalog/provider-prompt-limits';
import { SEEDANCE_PREVIEW_RESOLUTION } from '../../../ugc-mobile/lib/seedance-preview/seedance-preview';

const VOICEOVER_MODEL_OPTIONS = [
  'text-to-speech-turbo-2-5',
  'text-to-speech-multilingual-v2',
  'text-to-dialogue-v3',
] as const;

const AUDIO_MODEL_LABELS: Record<string, string> = {
  'text-to-speech-turbo-2-5': 'ElevenLabs TTS Turbo 2.5',
  'text-to-speech-multilingual-v2': 'ElevenLabs TTS Multilingual V2',
  'text-to-dialogue-v3': 'ElevenLabs Text-to-Dialogue V3',
  'sound-effect-v2': 'ElevenLabs Sound Effect V2',
};

type SelectOption = string | { value: string; label: string; group?: string };

interface WorkflowCanvasInspectorProps {
  activePanel: WorkflowInspectorPanel | null;
  graph: WorkflowCanvasGraph;
  nodePopupPosition: CanvasAnchoredPopupPosition | null;
  nodes: WorkflowCanvasNode[];
  onCreditsUpdate?: (remainingCredits: number | null) => void;
  selectedEdge: WorkflowCanvasEdge | null;
  selectedNode: WorkflowCanvasNode | null;
  runAffordance: WorkflowRunAffordance | null;
  selection: CanvasSelectionState;
  onClearSelection: () => void;
  onDeleteEdge: (edgeId?: string) => void;
  onDeleteNode: () => void;
  onDeleteSelection: () => void;
  onOpenPreview: (preview: PreviewMediaState) => void;
  onRunBranch: () => void;
  onRunNode: () => void;
  onSetError: (message: string | null) => void;
  onPanelChange: (panel: WorkflowInspectorPanel | null) => void;
  onUpdateNode: (nodeId: string, updates: Partial<WorkflowNodeData>) => void;
  onUploadAsset: (
    file: File,
    bucket: 'generated_images' | 'generated_videos' | 'generated_audio'
  ) => Promise<{ signedUrl: string; storagePath: string }>;
}

interface NodeEditorContentProps {
  graph: WorkflowCanvasGraph;
  node: WorkflowCanvasNode;
  onCreditsUpdate?: (remainingCredits: number | null) => void;
  onDeleteEdge: (edgeId: string) => void;
  onDeleteNode: () => void;
  onOpenPreview: (preview: PreviewMediaState) => void;
  onSetError: (message: string | null) => void;
  onUpdateNode: (nodeId: string, updates: Partial<WorkflowNodeData>) => void;
  onUploadAsset: (
    file: File,
    bucket: 'generated_images' | 'generated_videos' | 'generated_audio'
  ) => Promise<{ signedUrl: string; storagePath: string }>;
  /** A prompt node's words as the canvas holds them now, for an Enhance that answers after its panel closed. */
  readNodeText: (nodeId: string) => string | undefined;
}

function TextField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div>
      <label className="mb-2 block text-xs uppercase tracking-[0.18em] text-zinc-500">{label}</label>
      <input
        type="text"
        aria-label={label}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm outline-none focus:border-emerald-500/40"
      />
    </div>
  );
}

function TextAreaField({
  label,
  value,
  onChange,
  placeholder,
  rows = 3,
  footer,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
  /** Drawn under the box, such as its length against a model's limit. */
  footer?: ReactNode;
}) {
  return (
    <div>
      <label className="mb-2 block text-xs uppercase tracking-[0.18em] text-zinc-500">{label}</label>
      <textarea
        aria-label={label}
        value={value}
        rows={rows}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm outline-none focus:border-emerald-500/40"
      />
      {footer}
    </div>
  );
}

/**
 * A prompt's length against the limit of the model it is sent to, and the start's own
 * words once it is past it (or short of a provider's minimum). The text is kept as it
 * is; the step is refused before anything is held.
 */
function PromptLimitFooter({
  meter,
  modelName,
  message,
}: {
  meter: PromptLengthMeter;
  /** Named beside the numbers where the box feeds a generator it does not belong to. */
  modelName?: string;
  message: string | null;
}) {
  return (
    <div className="mt-2 space-y-1 text-xs">
      <div className="flex items-center justify-end gap-2">
        {modelName ? <span className="text-zinc-500">{modelName}</span> : null}
        <PromptLengthCounter meter={meter} />
      </div>
      {message ? <p role="status" className="text-sm text-rose-300">{message}</p> : null}
    </div>
  );
}

function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
}) {
  const normalized = options.map((option) => (typeof option === 'string' ? { value: option, label: option, group: undefined } : option));
  const groups = [...new Set(normalized.map((option) => option.group ?? ''))];
  return (
    <div>
      <label className="mb-2 block text-xs uppercase tracking-[0.18em] text-zinc-500">{label}</label>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm outline-none focus:border-emerald-500/40"
      >
        {groups.map((group) => {
          const members = normalized.filter((option) => (option.group ?? '') === group).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ));
          return group ? <optgroup key={group} label={group}>{members}</optgroup> : members;
        })}
      </select>
    </div>
  );
}

function CheckboxField({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-zinc-200">
      <span>{label}</span>
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 rounded border-white/20 bg-transparent"
      />
    </label>
  );
}

function NumberField({
  label,
  value,
  min = 1,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  return (
    <div>
      <label className="mb-2 block text-xs uppercase tracking-[0.18em] text-zinc-500">{label}</label>
      <input
        type="number"
        aria-label={label}
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-full rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm outline-none focus:border-emerald-500/40"
      />
    </div>
  );
}

/** What a utility step costs and takes, under its settings, and what would stop its run now. */
function UtilityStepNote({
  issue,
  caps = `Works on clips of up to ${WORKFLOW_UTILITY_MAX_INPUT_SECONDS} s.`,
}: {
  issue: string | null;
  caps?: string;
}) {
  return (
    <>
      {issue ? (
        <p role="status" className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs leading-5 text-rose-100">
          {issue}
        </p>
      ) : null}
      <p className="rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.06] px-4 py-3 text-xs leading-5 text-emerald-100">
        Free. {caps} The result stays on the canvas, where you can download it or connect it to the next step.
      </p>
    </>
  );
}

function StaticField({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div>
      <label className="mb-2 block text-xs uppercase tracking-[0.18em] text-zinc-500">{label}</label>
      {/* An asset ID or a provider error can be one unbreakable run, so the value may
          break anywhere instead of scrolling the inspector sideways. */}
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-zinc-300 [overflow-wrap:anywhere]">
        {value}
      </div>
    </div>
  );
}

function UploadTile({
  inputId,
  inputLabel,
  accept,
  title,
  description,
  icon,
  accentClassName,
  onSelect,
}: {
  inputId: string;
  inputLabel: string;
  accept: string;
  title: string;
  description: string;
  icon: ReactNode;
  accentClassName: string;
  onSelect: (event: React.ChangeEvent<HTMLInputElement>) => void | Promise<void>;
}) {
  return (
    <div className="space-y-2">
      <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">{inputLabel}</div>
      <input
        id={inputId}
        type="file"
        accept={accept}
        aria-label={`${inputLabel} file`}
        onChange={onSelect}
        className="sr-only"
      />
      <label
        htmlFor={inputId}
        className="group flex cursor-pointer items-center gap-4 rounded-3xl border border-dashed border-white/10 bg-black/20 px-4 py-4 transition hover:border-white/20 hover:bg-white/[0.04]"
      >
        <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] transition group-hover:bg-white/[0.08] ${accentClassName}`}>
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-zinc-100">{title}</div>
          <div className="mt-1 text-xs leading-relaxed text-zinc-500">{description}</div>
        </div>
        <div className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-300 transition group-hover:border-white/20 group-hover:bg-white/[0.08] group-hover:text-white">
          Browse
        </div>
      </label>
    </div>
  );
}

function getElementPreviewUrl(element: Pick<WorkflowReferenceElement, 'storagePath' | 'url'>): string | null {
  const sourceUrl = getWorkflowReferenceElementSourceUrl(element as WorkflowReferenceElement);
  return sourceUrl ? getDisplayMediaUrl(sourceUrl) : null;
}

function sanitizeWorkflowReferenceHandle(nextValue: string) {
  const normalized = nextValue
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const candidate = normalized ? `@${normalized}` : '';

  if (!candidate) {
    return null;
  }

  if (isValidElementHandle(candidate)) {
    return candidate;
  }

  return null;
}

function ImageReferencesCard({
  title = 'Image references',
  references,
  maxReferences,
  helperText,
  onDeleteEdge,
}: {
  title?: string;
  references: WorkflowResolvedImageReference[];
  maxReferences: number;
  helperText: string;
  onDeleteEdge: (edgeId: string) => void;
}) {
  const hasLegacyBindingHandles = references.some((reference) => reference.handleSource === 'legacy-binding');

  return (
    <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">{title}</div>
          <p className="mt-2 text-sm leading-relaxed text-zinc-400">{helperText}</p>
        </div>
        <div className="rounded-full border border-white/10 bg-black/20 px-2.5 py-1 text-[11px] uppercase tracking-[0.16em] text-zinc-300">
          {references.length}/{maxReferences}
        </div>
      </div>

      {hasLegacyBindingHandles && (
        <div className="mt-4 rounded-2xl border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-sm text-amber-50/90">
          Some connected refs still use legacy target-owned handles. Move those handles onto the source image nodes to fully switch to source-owned references.
        </div>
      )}

      <div className="mt-4 space-y-3">
        {references.length > 0 ? references.map((element) => {
          const previewUrl = getElementPreviewUrl(element);
          return (
            <div key={element.id} className="rounded-2xl border border-white/10 bg-black/20 p-3">
              <div className="flex gap-3">
                <div className="h-16 w-16 shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03]">
                  {previewUrl ? (
                    <Image
                      unoptimized
                      src={previewUrl}
                      alt=""
                      width={64}
                      height={64}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-[10px] uppercase tracking-[0.16em] text-zinc-500">
                      Missing
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-3">
                  <div className="text-xs text-zinc-400">
                    Source: <span className="text-zinc-200">{element.sourceTitle}</span>
                    {!element.url && <span className="ml-2 text-amber-300">Output pending</span>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {element.handle ? (
                      <>
                        <span className="rounded-full border border-sky-500/20 bg-sky-500/10 px-2 py-1 text-[11px] font-medium text-sky-100">
                          {element.handle}
                        </span>
                        <span className="rounded-full border border-white/10 bg-white/[0.03] px-2 py-1 text-[11px] text-zinc-400">
                          {element.handleSource === 'legacy-binding' ? 'Legacy target handle' : 'Source handle'}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                              void navigator.clipboard.writeText(element.handle!);
                            }
                          }}
                          className="rounded-full border border-white/10 bg-white/[0.03] px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.08]"
                        >
                          Copy handle
                        </button>
                      </>
                    ) : (
                      <span className="rounded-full border border-white/10 bg-white/[0.03] px-2 py-1 text-[11px] text-zinc-400">
                        Anonymous reference
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteEdge(element.edgeId)}
                      className="rounded-full border border-rose-500/20 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-100 hover:bg-rose-500/20"
                    >
                      Disconnect
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        }) : (
          <div className="rounded-2xl border border-dashed border-white/10 bg-black/20 px-3 py-3 text-sm text-zinc-500">
            Connect an image output to the node’s <span className="font-medium text-white">Image reference</span> handle to use it here.
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Kling O3's named subjects on a video step (getResolvedWorkflowSubjects): each @handle its
 * pictures' sources share is one subject, which the prompt names as @handle.
 */
function NamedSubjectsCard({ subjects }: { subjects: WorkflowResolvedSubject[] }) {
  return (
    <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
      <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">Named subjects</div>
      <p className="mt-2 text-sm leading-relaxed text-zinc-400">
        {`Connect ${WORKFLOW_SUBJECT_IMAGES_MIN} to ${WORKFLOW_SUBJECT_IMAGES_MAX} pictures of one subject to Subjects, each with the same @handle on its source, for up to ${WORKFLOW_SUBJECTS_MAX} subjects. Name a subject in the prompt by its @handle. Subjects replace frames and reference pictures, and stay through every shot.`}
      </p>
      {subjects.length > 0 ? (
        <div className="mt-4 grid gap-2">
          {subjects.map((subject) => (
            <div key={subject.handle ?? 'no-handle'} className="rounded-2xl border border-white/10 bg-black/20 p-3">
              <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">
                {subject.handle ?? 'No @handle yet'}
              </div>
              <div className="mt-2 text-sm text-zinc-100">
                {`${subject.images.length} ${subject.images.length === 1 ? 'picture' : 'pictures'}`}
              </div>
              <div className="mt-1 text-xs text-zinc-500">{subject.images.map((image) => image.sourceTitle).join(', ')}</div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function VideoFramesCard({
  startFrameLabel,
  endFrameLabel,
  isMultiShot,
  takesEndFrame,
  keepsStartBesideReferences = false,
  takesReferences = false,
}: {
  startFrameLabel: string | null;
  endFrameLabel: string | null;
  isMultiShot: boolean;
  /** Whether the model has an end-frame slot (getWorkflowVideoStepInputSides). */
  takesEndFrame: boolean;
  keepsStartBesideReferences?: boolean;
  /** The model also takes references, which a run sends instead of frames. */
  takesReferences?: boolean;
}) {
  const guidance = isMultiShot
    ? 'Connect one image to Start frame when you want the first shot anchored. End frame stays disabled in multi-shot.'
    : takesEndFrame
      ? 'Connect one image to Start frame, then connect another image to End frame when you want the video to transition toward a second target frame.'
      : 'Connect one image to Start frame. This model takes no end frame.';
  const sideNote = isMultiShot || !takesReferences
    ? null
    : keepsStartBesideReferences
      ? 'A start frame can stay beside references; an end frame runs only without them.'
      : 'Frames and references do not run together: a run uses one or the other.';

  return (
    <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
      <div>
        <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">Frames</div>
        <p className="mt-2 text-sm leading-relaxed text-zinc-400">{guidance}</p>
        {sideNote ? <p className="mt-2 text-xs leading-relaxed text-zinc-500">{sideNote}</p> : null}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
          <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Start frame</div>
          <div className="mt-2 text-sm text-zinc-100">{startFrameLabel || 'Not connected'}</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
          <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">End frame</div>
          <div className="mt-2 text-sm text-zinc-100">
            {isMultiShot
              ? 'Unavailable in multi-shot'
              : takesEndFrame
                ? (endFrameLabel || 'Optional')
                : (endFrameLabel ? `${endFrameLabel} (not taken by this model)` : 'Not taken by this model')}
          </div>
        </div>
      </div>
    </div>
  );
}

function SeedanceAssetStatusCard({
  title,
  asset,
  sourceUrl,
  onError,
  onChange,
}: {
  title: string;
  asset: SeedanceAssetMetadata;
  sourceUrl: string | null;
  onError: (message: string) => void;
  onChange: (asset: SeedanceAssetMetadata) => void;
}) {
  const [isLoading, setIsLoading] = useState(false);

  const requestSeedanceAsset = async (assetType: SeedanceAssetKind, assetId?: string | null) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      throw new Error('Please log in to prepare Seedance assets.');
    }

    const response = assetId
      ? await fetch(`/api/seedance-assets?assetId=${encodeURIComponent(assetId)}`, {
          headers: {
            Authorization: `Bearer ${session.access_token}`,
          },
        })
      : await fetch('/api/seedance-assets', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            url: sourceUrl,
            assetType,
          }),
        });
    const data = await readJsonResponse(response);

    if (!response.ok || !data.success) {
      throw new Error(data.error || 'Seedance asset request failed');
    }

    return createSeedanceAssetMetadata({
      assetId: typeof data.assetId === 'string' ? data.assetId : null,
      assetType,
      status: data.status,
      sourceUrl: typeof data.sourceUrl === 'string' ? data.sourceUrl : sourceUrl,
      error: typeof data.error === 'string' ? data.error : null,
      lastCheckedAt: typeof data.lastCheckedAt === 'string' ? data.lastCheckedAt : new Date().toISOString(),
    });
  };

  const handlePrepare = async () => {
    if (!asset.assetType) {
      onError('Upload media first so Seedance knows which asset type to prepare.');
      return;
    }

    if (!sourceUrl) {
      onError('Upload media first so Seedance has a source URL to prepare.');
      return;
    }

    setIsLoading(true);
    try {
      onChange(await requestSeedanceAsset(asset.assetType));
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Failed to prepare Seedance asset');
    } finally {
      setIsLoading(false);
    }
  };

  const handleRefresh = async () => {
    if (!asset.assetType || !asset.assetId) {
      return;
    }

    setIsLoading(true);
    try {
      onChange(await requestSeedanceAsset(asset.assetType, asset.assetId));
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Failed to refresh Seedance asset');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">{title}</div>
          <p className="mt-2 text-sm leading-relaxed text-zinc-400">
            Track whether this uploaded source has already been prepared for Seedance 2 references.
          </p>
        </div>
        <span className="rounded-full border border-white/10 bg-black/20 px-2.5 py-1 text-[11px] uppercase tracking-[0.16em] text-zinc-300">
          {getSeedanceAssetStatusLabel(asset.status)}
        </span>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void handlePrepare()}
          disabled={isLoading || !sourceUrl}
          className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-100 transition hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          {asset.assetId ? 'Retry prep' : 'Prepare asset'}
        </button>
        {asset.assetId ? (
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={isLoading}
            className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-100 transition hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-60"
          >
            Refresh status
          </button>
        ) : null}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <StaticField
          label="Asset status"
          value={getSeedanceAssetStatusLabel(asset.status)}
        />
        <StaticField
          label="Asset ID"
          value={asset.assetId || 'Not prepared yet'}
        />
        <StaticField
          label="Asset type"
          value={asset.assetType || 'Unassigned'}
        />
        <StaticField
          label="Source"
          value={getSeedanceAssetSourceName(sourceUrl || asset.sourceUrl) || 'Not captured yet'}
        />
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <StaticField
          label="Error"
          value={asset.error || 'No provider error'}
        />
        <StaticField
          label="Last checked"
          value={asset.lastCheckedAt || 'Never'}
        />
      </div>
    </div>
  );
}

function SourceReferenceHandleField({
  value,
  helperText,
  onChange,
}: {
  value: string | null | undefined;
  helperText: string;
  onChange: (value: string | null) => void;
}) {
  return (
    <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">Reference handle</div>
          <p className="mt-2 text-sm leading-relaxed text-zinc-400">{helperText}</p>
        </div>
        {value ? (
          <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1 text-[11px] uppercase tracking-[0.16em] text-emerald-100">
            Active
          </span>
        ) : null}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <input
          aria-label="Reference handle"
          value={value || ''}
          placeholder="Optional @handle"
          onChange={(event) => onChange(sanitizeWorkflowReferenceHandle(event.target.value))}
          className="min-w-0 flex-1 rounded-2xl border border-white/10 bg-black/20 px-3 py-2 text-sm outline-none focus:border-emerald-500/40"
        />
        {value ? (
          <button
            type="button"
            onClick={() => {
              if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                void navigator.clipboard.writeText(value);
              }
            }}
            className="rounded-full border border-white/10 bg-white/[0.03] px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.08]"
          >
            Copy handle
          </button>
        ) : null}
      </div>
    </div>
  );
}

function TemplateInputSettings({
  kind,
  value,
  onChange,
}: {
  kind: 'image' | 'video';
  value: WorkflowTemplateInputConfig;
  onChange: (value: WorkflowTemplateInputConfig) => void;
}) {
  return (
    <div className="rounded-3xl border border-emerald-500/20 bg-emerald-500/[0.045] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs uppercase tracking-[0.18em] text-emerald-300">Template input</div>
          <p className="mt-2 text-sm leading-relaxed text-zinc-400">
            Choose whether consumers replace this {kind} or every run reuses your uploaded asset.
          </p>
        </div>
        <span className="shrink-0 rounded-full border border-white/10 bg-black/20 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-300">
          Required
        </span>
      </div>

      <div className="mt-4 space-y-3">
        <SelectField
          label="Used by"
          value={value.mode}
          options={[
            { value: 'consumer', label: 'Consumer upload' },
            { value: 'fixed', label: 'Fixed template asset' },
          ]}
          onChange={(mode) => onChange({
            ...value,
            mode: mode === 'consumer' ? 'consumer' : 'fixed',
            required: true,
          })}
        />

        {value.mode === 'consumer' ? (
          <>
            <TextField
              label="Stable input key"
              value={value.key}
              placeholder={kind === 'image' ? 'person_photo' : 'reference_video'}
              onChange={(key) => onChange({ ...value, key, required: true })}
            />
            <TextField
              label="Public label"
              value={value.label}
              placeholder={kind === 'image' ? 'Your photo' : 'Your video'}
              onChange={(label) => onChange({ ...value, label, required: true })}
            />
            <TextAreaField
              label="Upload guidance"
              value={value.guidance}
              placeholder="Explain which angle, framing, and quality will work best."
              rows={3}
              onChange={(guidance) => onChange({ ...value, guidance, required: true })}
            />
          </>
        ) : (
          <div className="rounded-2xl border border-white/10 bg-black/20 px-3 py-3 text-sm leading-relaxed text-zinc-400">
            Upload the durable asset below. It stays private and is copied into each published template version.
          </div>
        )}
      </div>
    </div>
  );
}

function WorkflowPromptField({
  value,
  onChange,
  candidates,
  limit,
}: {
  value: string;
  onChange: (value: string) => void;
  candidates: WorkflowPromptMentionCandidate[];
  /** The generator this text is sent to with the least room under its model's limit, or null when it feeds none. */
  limit: WorkflowPromptLimitState | null;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [activeMentionQuery, setActiveMentionQuery] = useState<{
    query: string;
    replaceStart: number;
    replaceEnd: number;
  } | null>(null);

  const updateMentionState = (nextValue: string, caretIndex?: number) => {
    const fallbackCaret = typeof caretIndex === 'number'
      ? caretIndex
      : (textareaRef.current?.selectionStart ?? nextValue.length);
    setActiveMentionQuery(getMentionQueryAtCaret(nextValue, fallbackCaret));
  };

  const handlePromptChange = (nextValue: string, caretIndex?: number) => {
    onChange(nextValue);
    updateMentionState(nextValue, caretIndex);
  };

  const syncPromptCaretState = () => {
    updateMentionState(value);
  };

  const mentionSuggestions = activeMentionQuery
    ? candidates.filter((candidate) => {
        const normalizedQuery = activeMentionQuery.query.toLowerCase();
        if (!normalizedQuery) {
          return true;
        }

        return (
          candidate.handle.toLowerCase().includes(`@${normalizedQuery}`)
          || candidate.displayName.toLowerCase().includes(normalizedQuery)
          || candidate.branchLabels.some((branchLabel) => branchLabel.toLowerCase().includes(normalizedQuery))
        );
      })
    : [];
  const showMentionSuggestions = Boolean(activeMentionQuery && candidates.length > 0);

  const handleInsertMention = (handle: string) => {
    const textarea = textareaRef.current;
    const selectionStart = textarea?.selectionStart ?? value.length;
    const selectionEnd = textarea?.selectionEnd ?? value.length;
    const nextValue = insertHandleIntoPrompt(
      value,
      handle,
      selectionStart,
      selectionEnd,
      activeMentionQuery
    );

    onChange(nextValue.prompt);
    setActiveMentionQuery(null);

    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(nextValue.caretIndex, nextValue.caretIndex);
    });
  };

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <label className="text-xs uppercase tracking-[0.18em] text-zinc-500">Prompt</label>
        <p className="max-w-xs text-right text-[11px] leading-relaxed text-zinc-500">
          Type <span className="font-semibold text-zinc-300">@</span> to insert handled image references from connected generator branches.
        </p>
      </div>
      <textarea
        ref={textareaRef}
        aria-label="Prompt"
        rows={8}
        value={value}
        onChange={(event) => handlePromptChange(event.target.value, event.target.selectionStart ?? event.target.value.length)}
        onClick={syncPromptCaretState}
        onKeyUp={syncPromptCaretState}
        className="mt-2 w-full rounded-3xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm outline-none focus:border-emerald-500/40"
      />
      {limit ? <PromptLimitFooter meter={limit.meter} modelName={limit.modelName} message={limit.violation} /> : null}
      {showMentionSuggestions ? (
        <div className="mt-4 rounded-3xl border border-white/10 bg-black/20 p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">Insert reference</div>
              <p className="mt-1 text-sm text-zinc-400">
                {mentionSuggestions.length > 0
                  ? 'Pick a handled reference to insert its @mention.'
                  : 'No matching handled references yet.'}
              </p>
            </div>
            {activeMentionQuery?.query ? (
              <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-[11px] font-semibold text-zinc-300">
                @{activeMentionQuery.query}
              </span>
            ) : null}
          </div>
          {mentionSuggestions.length > 0 ? (
            <div className="mt-3 flex flex-col gap-2">
              {mentionSuggestions.map((candidate) => (
                <button
                  key={candidate.handle}
                  type="button"
                  aria-label={`Insert ${candidate.handle}`}
                  onClick={() => handleInsertMention(candidate.handle)}
                  className="rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-3 text-left transition hover:bg-white/[0.08]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-emerald-200">{candidate.handle}</span>
                        <span className="text-xs text-zinc-500">{candidate.displayName}</span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                        {candidate.branchLabels.join(' • ')}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full border border-white/10 bg-black/20 px-2 py-1 text-[10px] uppercase tracking-[0.16em] text-zinc-400">
                      {candidate.sourceCount} branch{candidate.sourceCount === 1 ? '' : 'es'}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function LegacyHandledReferencesCard({
  elements,
}: {
  elements: WorkflowReferenceElement[];
}) {
  if (elements.length === 0) {
    return null;
  }

  return (
    <div className="rounded-3xl border border-amber-500/20 bg-amber-500/10 p-4">
      <div className="text-xs uppercase tracking-[0.18em] text-amber-200">Legacy handled references</div>
      <p className="mt-2 text-sm leading-relaxed text-amber-50/90">
        This workflow still has older node-local handled references. They remain runnable for compatibility, but new workflow editing should use connected image references from the graph instead.
      </p>
      <div className="mt-4 space-y-3">
        {elements.map((element) => {
          const previewUrl = getElementPreviewUrl(element);
          return (
            <div key={element.id} className="rounded-2xl border border-amber-400/20 bg-black/20 p-3">
              <div className="flex gap-3">
                <div className="h-16 w-16 shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03]">
                  {previewUrl ? (
                    <Image
                      unoptimized
                      src={previewUrl}
                      alt=""
                      width={64}
                      height={64}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-[10px] uppercase tracking-[0.16em] text-zinc-500">
                      Missing
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-white">{element.displayName}</div>
                  <div className="mt-1 text-xs text-amber-100">{element.handle}</div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MultiShotEditor({
  shots,
  onChange,
  onCreditsUpdate,
  selectedModel,
  modelId,
  mode,
  aspectRatio,
  sound,
  fixedLens,
  hasStartImage,
  hasEndImage,
  limits,
}: {
  shots: WorkflowMultiPrompt[];
  onChange: (nextShots: WorkflowMultiPrompt[]) => void;
  onCreditsUpdate?: (remainingCredits: number | null) => void;
  selectedModel: string;
  modelId: string;
  mode: string;
  aspectRatio: string;
  sound: boolean;
  fixedLens: boolean;
  hasStartImage: boolean;
  hasEndImage: boolean;
  /** The node's model's limits on each shot (Kling 3.0 takes 500 characters, Kling O3 512). */
  limits: WorkflowPromptLimitState | null;
}) {
  return (
    <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">Shot prompts</div>
          <p className="mt-2 text-sm leading-relaxed text-zinc-400">
            Multi-shot owns its prompts locally. Each shot can be enhanced on its own before the full run.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onChange([...shots, { id: `shot-${crypto.randomUUID()}`, prompt: '', duration: 5 }])}
          className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.08]"
        >
          Add shot
        </button>
      </div>

      <div className="mt-4 space-y-3">
        {shots.map((shot, index) => (
          <div key={shot.id} className="rounded-2xl border border-emerald-500/20 bg-black/20 p-3">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="text-xs uppercase tracking-[0.18em] text-emerald-300">Shot {index + 1}</div>
              {shots.length > 1 && (
                <button
                  type="button"
                  onClick={() => onChange(shots.filter((candidate) => candidate.id !== shot.id))}
                  className="rounded-full border border-rose-500/20 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-100 hover:bg-rose-500/20"
                >
                  Remove
                </button>
              )}
            </div>
            <EnhancePromptButton
              prompt={shot.prompt}
              onEnhanced={(enhancedPrompt) => onChange(
                shots.map((candidate) => (
                  candidate.id === shot.id
                    ? { ...candidate, prompt: enhancedPrompt }
                    : candidate
                ))
              )}
              onCreditsUpdate={(remainingCredits) => onCreditsUpdate?.(remainingCredits)}
              medium="video"
              selectedModel={selectedModel}
              context={{
                modelId,
                mode,
                aspectRatio,
                duration: shot.duration,
                sound,
                fixedLens,
                shotIndex: index,
                shotCount: shots.length,
                isMultiShot: true,
                hasStartImage,
                hasEndImage,
              }}
              helperText="Polishes this shot only."
              disabled={false}
            />
            <TextAreaField
              label="Shot prompt"
              value={shot.prompt}
              onChange={(value) => onChange(
                shots.map((candidate) => (
                  candidate.id === shot.id
                    ? { ...candidate, prompt: value }
                    : candidate
                ))
              )}
              rows={4}
              footer={limits?.shotMeters[index] ? (
                <PromptLimitFooter
                  meter={limits.shotMeters[index]}
                  // The refusal names its shot, so it stands under that one.
                  message={limits.violation?.startsWith(`Shot ${index + 1}:`) ? limits.violation : null}
                />
              ) : null}
            />
            <NumberField
              label="Duration"
              value={shot.duration}
              min={1}
              max={12}
              step={1}
              onChange={(value) => onChange(
                shots.map((candidate) => (
                  candidate.id === shot.id
                    ? { ...candidate, duration: Math.max(1, Math.min(12, Math.round(value))) }
                    : candidate
                ))
              )}
            />
          </div>
        ))}
      </div>
      {/* A refusal of the prompt the step keeps behind its shots (Kling O3 sends it). */}
      {limits?.violation && !/^Shot \d+:/.test(limits.violation) ? (
        <p role="status" className="mt-3 text-sm text-rose-300">{limits.violation}</p>
      ) : null}
    </div>
  );
}

interface PromptEnhancementTargetOption {
  target: WorkflowPromptEnhancementTarget;
  title: string;
  mediumLabel: 'Image' | 'Video' | 'Motion' | 'Voiceover' | 'Sound FX';
  modelLabel: string;
  accentClassName: string;
}

function countIncomingHandleConnections(
  graph: WorkflowCanvasGraph,
  nodeId: string,
  targetHandle: WorkflowHandleType
) {
  return getIncomingEdges(graph, nodeId).filter((edge) => edge.targetHandle === targetHandle).length;
}

type SeedanceReferenceSummaryItem = {
  edgeId: string;
  mediaType: 'Image' | 'Video' | 'Audio';
  sourceTitle: string;
  status: SeedanceAssetStatus;
  assetId: string | null;
  sourceUrl: string | null;
  prepared: boolean;
};

function getSeedanceAssetSummaryItems(
  graph: WorkflowCanvasGraph,
  nodeId: string
): SeedanceReferenceSummaryItem[] {
  return getIncomingEdges(graph, nodeId)
    .filter((edge) => edge.sourceHandle === 'image' || workflowSourceMedia(edge.sourceHandle) === 'video' || edge.sourceHandle === 'audio')
    // A frame pair goes as frames (first_frame_url, last_frame_url), never as a reference or
    // a prepared asset, so it is not one of the step's Seedance references.
    .filter((edge) => edge.targetHandle !== 'start-frame' && edge.targetHandle !== 'end-frame')
    .map((edge) => {
      const source = getNodeById(graph, edge.source);
      if (!source) {
        return null;
      }

      const sourceData = source.data as Partial<WorkflowNodeData> & {
        seedanceAsset?: SeedanceAssetMetadata;
        runState?: { status?: string; outputUrl?: string | null };
      };
      const asset = sourceData.seedanceAsset ?? null;
      const outputUrl = getDisplayMediaUrl(
        source.type === 'image-input'
          ? (source.data as ImageInputNodeData).storagePath || (source.data as ImageInputNodeData).imageUrl || ''
          : source.type === 'video-input'
            ? (source.data as VideoInputNodeData).storagePath || (source.data as VideoInputNodeData).videoUrl || ''
            : source.type === 'audio-input'
              ? (source.data as AudioInputNodeData).storagePath || (source.data as AudioInputNodeData).audioUrl || ''
              : sourceData.runState?.outputUrl || ''
      ) || null;

      const sourceTitle = source.data.title || source.id;
      const mediaType = source.type === 'image-input'
        ? 'Image'
        : source.type === 'video-input'
          ? 'Video'
          : source.type === 'audio-input'
            ? 'Audio'
            : workflowSourceMedia(edge.sourceHandle) === 'video'
              ? 'Video'
              : edge.sourceHandle === 'audio'
                ? 'Audio'
                : 'Image';

      const status = asset?.status ?? (sourceData.runState?.status === 'succeeded' ? 'active' : 'idle');
      const assetId = asset?.assetId ?? null;

      return {
        edgeId: edge.id,
        mediaType,
        sourceTitle,
        status,
        assetId,
        sourceUrl: asset?.sourceUrl ?? outputUrl,
        prepared: status === 'active' && Boolean(assetId),
      } satisfies SeedanceReferenceSummaryItem;
    })
    .filter((item): item is SeedanceReferenceSummaryItem => Boolean(item));
}

function getPromptEnhancementTargetOption(
  graph: WorkflowCanvasGraph,
  target: WorkflowPromptEnhancementTarget
): PromptEnhancementTargetOption | null {
  const node = getNodeById(graph, target.nodeId);
  if (!node) {
    return null;
  }

  if (target.nodeType === 'image-generate') {
    const data = normalizeNodeData('image-generate', node.data as Partial<WorkflowNodeData>) as ImageGenerateNodeData;
    return {
      target,
      title: data.title,
      mediumLabel: 'Image',
      modelLabel: IMAGE_MODELS[data.model]?.displayName ?? data.model,
      accentClassName: 'border-blue-500/20 bg-blue-500/10 text-blue-100',
    };
  }

  if (target.nodeType === 'video-generate') {
    const data = normalizeNodeData('video-generate', node.data as Partial<WorkflowNodeData>) as VideoGenerateNodeData;
    return {
      target,
      title: data.title,
      mediumLabel: 'Video',
      modelLabel: VIDEO_MODELS[data.model]?.displayName ?? data.model,
      accentClassName: 'border-rose-500/20 bg-rose-500/10 text-rose-100',
    };
  }

  if (target.nodeType === 'voiceover-generate') {
    const data = normalizeNodeData('voiceover-generate', node.data as Partial<WorkflowNodeData>) as VoiceoverGenerateNodeData;
    return {
      target,
      title: data.title,
      mediumLabel: 'Voiceover',
      modelLabel: AUDIO_MODEL_LABELS[data.model] ?? data.model,
      accentClassName: 'border-cyan-500/20 bg-cyan-500/10 text-cyan-100',
    };
  }

  if (target.nodeType === 'sound-effects-generate') {
    const data = normalizeNodeData('sound-effects-generate', node.data as Partial<WorkflowNodeData>) as SoundEffectsGenerateNodeData;
    return {
      target,
      title: data.title,
      mediumLabel: 'Sound FX',
      modelLabel: AUDIO_MODEL_LABELS[data.model] ?? data.model,
      accentClassName: 'border-cyan-500/20 bg-cyan-500/10 text-cyan-100',
    };
  }

  const data = normalizeNodeData('motion-generate', node.data as Partial<WorkflowNodeData>) as MotionGenerateNodeData;
  return {
    target,
    title: data.title,
    mediumLabel: 'Motion',
    modelLabel: MOTION_MODELS[data.model]?.displayName ?? data.model,
    accentClassName: 'border-amber-500/20 bg-amber-500/10 text-amber-100',
  };
}

function buildPromptEnhancementRequest(
  graph: WorkflowCanvasGraph,
  target: WorkflowPromptEnhancementTarget
): { medium: 'image' | 'video' | 'motion' | 'audio'; selectedModel: string; context: EnhancerContext } | null {
  const node = getNodeById(graph, target.nodeId);
  if (!node) {
    return null;
  }

  const resolvedInputs = resolveNodeInputs(graph, node.id);
  const referenceImageCount = resolvedInputs.imageReferences.length;
  // Counted as the step reads its edges: a legacy `reference-image` edge is a start frame on a
  // video step, but a reference picture on a Seedance 2 or image step.
  const startFrameConnectionCount = countIncomingEdgesForTargetHandle(graph, node.id, 'start-frame');
  const endFrameConnectionCount = countIncomingHandleConnections(graph, node.id, 'end-frame');
  const hasStartImage = startFrameConnectionCount > 0 || Boolean(resolvedInputs.startFrameUrl);
  const hasEndImage = endFrameConnectionCount > 0 || Boolean(resolvedInputs.endFrameUrl);
  const hasReferenceVideo = countIncomingHandleConnections(graph, node.id, 'reference-video') > 0
    || resolvedInputs.videoUrls.length > 0;
  const resolvedImageReferences = getResolvedWorkflowImageReferences(graph, node.id);
  const handledImageReferences = resolvedImageReferences.filter((reference) => Boolean(reference.handle));
  const elementReferences = handledImageReferences.map((element) => ({
    handle: element.handle!,
    displayName: element.displayName,
  }));

  if (target.nodeType === 'image-generate') {
    const data = normalizeNodeData('image-generate', node.data as Partial<WorkflowNodeData>) as ImageGenerateNodeData;
    return {
      medium: 'image',
      selectedModel: data.model,
      context: {
        modelId: data.model,
        aspectRatio: data.aspectRatio,
        resolution: data.resolution,
        googleSearch: data.googleSearch,
        referenceImageCount: referenceImageCount + data.elements.length,
        elementEnhancementMode: handledImageReferences.length > 0 ? 'append-only' : undefined,
        elementReferences: handledImageReferences.length > 0 ? elementReferences : undefined,
      },
    };
  }

  if (target.nodeType === 'video-generate') {
    const data = normalizeNodeData('video-generate', node.data as Partial<WorkflowNodeData>) as VideoGenerateNodeData;
    return {
      medium: 'video',
      selectedModel: data.model,
      context: {
        modelId: data.model,
        aspectRatio: data.aspectRatio,
        duration: data.duration,
        mode: data.mode || undefined,
        sound: data.sound,
        fixedLens: data.fixedLens,
        resolution: data.resolution || undefined,
        isMultiShot: data.isMultiShot,
        shotCount: data.isMultiShot ? data.multiPrompts.length : undefined,
        hasStartImage,
        hasEndImage,
        referenceImageCount: referenceImageCount > 0
          ? referenceImageCount + data.elements.length
          : startFrameConnectionCount + endFrameConnectionCount,
        elementEnhancementMode: handledImageReferences.length > 0 ? 'append-only' : undefined,
        elementReferences: handledImageReferences.length > 0 ? elementReferences : undefined,
      },
    };
  }

  if (target.nodeType === 'voiceover-generate') {
    const data = normalizeNodeData('voiceover-generate', node.data as Partial<WorkflowNodeData>) as VoiceoverGenerateNodeData;
    return {
      medium: 'audio',
      selectedModel: data.model,
      context: { modelId: data.model },
    };
  }

  if (target.nodeType === 'sound-effects-generate') {
    const data = normalizeNodeData('sound-effects-generate', node.data as Partial<WorkflowNodeData>) as SoundEffectsGenerateNodeData;
    return {
      medium: 'audio',
      selectedModel: data.model,
      context: { modelId: data.model, duration: data.duration },
    };
  }

  const data = normalizeNodeData('motion-generate', node.data as Partial<WorkflowNodeData>) as MotionGenerateNodeData;
  return {
    medium: 'motion',
    selectedModel: data.model,
    context: {
      modelId: data.model,
      mode: data.mode,
      characterOrientation: data.characterOrientation,
      referenceImageCount,
      hasReferenceVideo,
    },
  };
}

function getPromptEnhancementHelperText(
  prompt: string,
  targets: PromptEnhancementTargetOption[]
) {
  if (!prompt.trim()) {
    return 'Add prompt text first, then enhance it for a connected image, video, motion, or audio branch.';
  }

  if (targets.length === 0) {
    return 'Prompt enhancement works when this prompt feeds an image, video, motion, voiceover, or sound-effect generator.';
  }

  if (targets.length === 1) {
    return `Optimizes this prompt for ${targets[0].mediumLabel.toLowerCase()} generation using ${targets[0].modelLabel}.`;
  }

  return 'Choose which connected media branch to optimize for before rewriting this shared prompt.';
}

function PromptNodeEnhancer({
  graph,
  node,
  onCreditsUpdate,
  onSetError,
  onUpdateNode,
  readNodeText,
}: {
  graph: WorkflowCanvasGraph;
  node: WorkflowCanvasNode;
  onCreditsUpdate?: (remainingCredits: number | null) => void;
  onSetError: (message: string | null) => void;
  onUpdateNode: (nodeId: string, updates: Partial<WorkflowNodeData>) => void;
  readNodeText: (nodeId: string) => string | undefined;
}) {
  const [error, setError] = useState<string | null>(null);
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [isTargetPickerOpen, setIsTargetPickerOpen] = useState(false);
  // A press goes out only under the account the page has signed in: one signed in from another
  // tab meanwhile would pay for it (src/components/enhancePromptClient.ts).
  const { session } = useAuth();
  // An answer that came back after the prompt was typed over, kept beside the words it found there.
  const [offer, setOffer] = useState<{ enhanced: string; kept: string } | null>(null);
  const prompt = (node.data as TextInputNodeData).text ?? '';
  // The prompt as it is now. The field stays open while the enhancer works, so an
  // answer goes in only over the words it was asked about.
  const latestPrompt = useRef(prompt);
  useLayoutEffect(() => {
    latestPrompt.current = prompt;
  });
  // The panel is drawn for one node (keyed by its id where it is used), so a press never lands on
  // another node's panel (max review of PR 1133). Once another node is selected its press goes on,
  // and its answer goes to its own node, weighed against the words the canvas holds for it then
  // (re-review of PR 1133: stopping it dropped a paid prompt).
  const unmountSignal = useUnmountSignal();
  const targetOptions = getPromptEnhancementTargets(graph, node.id)
    .map((target) => getPromptEnhancementTargetOption(graph, target))
    .filter((target): target is PromptEnhancementTargetOption => Boolean(target));
  const canEnhance = prompt.trim().length > 0 && targetOptions.length > 0 && !isEnhancing;
  // The offer stands while the words it found stand.
  const canUseOffer = offer !== null && offer.kept === prompt && !isEnhancing;

  // The balance read again (a plain event, as `EnhancePromptButton` sends), which asks nothing of the
  // enhancer.
  const readBalanceAgain = () => {
    window.dispatchEvent(new Event('credits_updated'));
  };
  // A press given up on while the server may still be writing it is charged or refunded later, by
  // the time the error says: the balance is read once more then.
  const readBalanceWhenSettled = (enhanceError: unknown) => {
    if (enhanceError instanceof PromptEnhancementError && enhanceError.settlesBy !== undefined) {
      window.setTimeout(readBalanceAgain, Math.max(0, enhanceError.settlesBy - Date.now()));
    }
  };

  const handleEnhance = async (target: PromptEnhancementTargetOption) => {
    if (isEnhancing) {
      return;
    }

    const request = buildPromptEnhancementRequest(graph, target.target);
    if (!request) {
      setError('That branch is no longer available. Try selecting the node again.');
      return;
    }

    const sentPrompt = prompt;
    const gone = unmountSignal.current;
    setIsEnhancing(true);
    setError(null);
    setOffer(null);
    setIsTargetPickerOpen(false);

    try {
      const result = await requestPromptEnhancement({
        medium: request.medium,
        selectedModel: request.selectedModel,
        prompt: sentPrompt,
        context: request.context,
      }, {
        account: session?.user?.id ?? null,
        // The balance after the hold, shown while the prompt is written. The balance is the page's,
        // so it is set whether or not this panel is still open.
        onBalance: (remainingCredits) => onCreditsUpdate?.(remainingCredits),
      });

      if (gone.aborted) {
        if (result.remainingCredits !== undefined) {
          onCreditsUpdate?.(result.remainingCredits);
        }
        // Its own node takes the answer while it still holds the words sent. Words written there since
        // are kept, and the answer is said not used; a node removed meanwhile takes nothing.
        const current = readNodeText(node.id);
        if (current === sentPrompt) {
          onUpdateNode(node.id, { text: result.enhancedPrompt } as Partial<WorkflowNodeData>);
        } else if (current !== undefined) {
          onSetError(`Enhance finished for “${node.data.title}”, but its prompt had changed, so the enhanced prompt was not used.`);
        }
        return;
      }
      // Only the text goes in: the rest of the node may have changed during the wait,
      // and the update is merged into the node as it is then.
      const current = latestPrompt.current;
      if (current === sentPrompt) {
        onUpdateNode(node.id, { text: result.enhancedPrompt } as Partial<WorkflowNodeData>);
      } else {
        setOffer({ enhanced: result.enhancedPrompt, kept: current });
      }

      if (result.remainingCredits !== undefined) {
        onCreditsUpdate?.(result.remainingCredits);
      }
    } catch (enhanceError) {
      if (gone.aborted) {
        // No panel to say it on: the balance it brings is still the page's.
        if (enhanceError instanceof PromptEnhancementError && enhanceError.remainingCredits !== undefined) {
          onCreditsUpdate?.(enhanceError.remainingCredits);
        }
        readBalanceWhenSettled(enhanceError);
        return;
      }
      console.error('Workflow prompt enhancement error:', enhanceError);
      if (enhanceError instanceof PromptEnhancementError) {
        if (enhanceError.remainingCredits !== undefined) {
          onCreditsUpdate?.(enhanceError.remainingCredits);
        }
        readBalanceWhenSettled(enhanceError);
        setError(enhanceError.message);
      } else {
        setError('Something went wrong. Please try again.');
      }
    } finally {
      setIsEnhancing(false);
    }
  };

  const handlePrimaryAction = () => {
    if (!canEnhance) {
      return;
    }

    if (targetOptions.length === 1) {
      void handleEnhance(targetOptions[0]);
      return;
    }

    setIsTargetPickerOpen((current) => !current);
  };

  return (
    <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">Prompt enhancement</div>
          <p className="mt-2 text-sm leading-relaxed text-zinc-400">
            {getPromptEnhancementHelperText(prompt, targetOptions)}
          </p>
        </div>
        <button
          type="button"
          aria-label="Enhance prompt"
          onClick={handlePrimaryAction}
          disabled={!canEnhance}
          className={`group inline-flex items-center gap-2 rounded-2xl border px-3.5 py-2 text-xs font-semibold transition ${
            canEnhance
              ? 'border-[rgba(255,122,89,0.35)] bg-[var(--ui-primary)] text-[var(--ui-primary-on)] hover:bg-[var(--ui-primary-strong)]'
              : 'cursor-not-allowed border-white/5 bg-zinc-900/30 text-zinc-600'
          }`}
        >
          {isEnhancing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className={`h-3.5 w-3.5 transition ${canEnhance ? 'group-hover:scale-110' : ''}`} />
          )}
          <span>{isEnhancing ? 'Enhancing...' : 'Enhance'}</span>
          <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${
            canEnhance ? 'bg-black/20 text-[var(--ui-primary-on)]' : 'bg-zinc-800 text-zinc-600'
          }`}>
            {PROMPT_ENHANCEMENT_COST_CREDITS} {PROMPT_ENHANCEMENT_COST_CREDITS === 1 ? 'credit' : 'credits'}
          </span>
        </button>
      </div>

      {isTargetPickerOpen && targetOptions.length > 1 && (
        <div className="mt-4 space-y-2">
          <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Choose target branch</div>
          {targetOptions.map((target) => (
            <button
              key={target.target.nodeId}
              type="button"
              aria-label={`Enhance prompt for ${target.title}`}
              onClick={() => {
                void handleEnhance(target);
              }}
              disabled={isEnhancing}
              className="flex w-full items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-left transition hover:border-white/20 hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <div className="min-w-0">
                <div className="text-sm font-medium text-white">{target.title}</div>
                <div className="mt-1 text-xs text-zinc-400">{target.modelLabel}</div>
              </div>
              <span className={`shrink-0 rounded-full border px-2 py-1 text-[10px] uppercase tracking-[0.16em] ${target.accentClassName}`}>
                {target.mediumLabel}
              </span>
            </button>
          ))}
        </div>
      )}

      {error && (
        <div className="mt-3 flex items-center gap-2 rounded-2xl border border-rose-500/20 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {canUseOffer && offer && (
        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              onUpdateNode(node.id, { text: offer.enhanced } as Partial<WorkflowNodeData>);
              setOffer(null);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-brand-coral/30 bg-brand-coral/10 px-2 py-1 text-[11px] font-medium text-[#ffb09c] transition-colors hover:border-brand-coral/50 hover:bg-brand-coral/15"
          >
            <Sparkles className="h-3 w-3" />
            <span>Use enhanced</span>
          </button>
          <span className="text-xs text-zinc-500" role="status">Your edits were kept.</span>
        </div>
      )}
    </div>
  );
}

function getInspectorNodeTypeLabel(nodeType: WorkflowNodeKind): string {
  if (nodeType === 'text-input') {
    return 'Prompt node';
  }

  if (nodeType === 'note') {
    return 'Canvas note';
  }

  if (nodeType === 'approval-gate') {
    return 'Approval checkpoint';
  }

  return nodeType.replace(/-/g, ' ');
}

function InspectorHeader({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="border-b border-white/10 px-5 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-[0.18em] text-zinc-500">{eyebrow}</div>
          <div className="mt-2 text-base font-semibold text-white">{title}</div>
          <div className="mt-1 text-sm text-zinc-400">{description}</div>
        </div>
        {action}
      </div>
    </div>
  );
}

function EdgeSummaryPanel({
  edge,
  nodes,
  onClearSelection,
  onDeleteEdge,
}: {
  edge: WorkflowCanvasEdge;
  nodes: WorkflowCanvasNode[];
  onClearSelection: () => void;
  onDeleteEdge: (edgeId?: string) => void;
}) {
  return (
    <>
      <InspectorHeader
        eyebrow="Connection"
        title={`${getNodeLabel(nodes, edge.source)} -> ${getNodeLabel(nodes, edge.target)}`}
        description="Connection routing stays docked here so the graph can stay visually calm while you inspect or remove links."
        action={(
          <button
            type="button"
            aria-label="Clear selection"
            onClick={onClearSelection}
            className="rounded-full border border-white/10 bg-white/[0.03] p-2 text-zinc-300 transition hover:bg-white/[0.06] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      />
      <div className="flex-1 overflow-y-auto px-5 py-5">
        <div className="space-y-4 rounded-3xl border border-white/10 bg-white/[0.03] p-4">
          <div className="space-y-2 text-sm text-zinc-300">
            <div>From: {getNodeLabel(nodes, edge.source)} ({formatHandleLabel(edge.sourceHandle)})</div>
            <div>To: {getNodeLabel(nodes, edge.target)} ({formatHandleLabel(edge.targetHandle)})</div>
          </div>
          <button
            type="button"
            onClick={() => onDeleteEdge(edge.id)}
            className="inline-flex items-center gap-2 rounded-full border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-sm text-rose-100 transition hover:bg-rose-500/20"
          >
            <Trash2 className="h-4 w-4" /> Delete connection
          </button>
        </div>
      </div>
    </>
  );
}


function formatSecondsLabel(value: number) {
  const rounded = Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1);
  return `${rounded}s`;
}

function CapabilityLimitsCard({
  graph,
  node,
}: {
  graph: WorkflowCanvasGraph;
  node: WorkflowCanvasNode;
}) {
  if (
    node.type !== 'image-generate' &&
    node.type !== 'video-generate' &&
    node.type !== 'motion-generate'
  ) {
    return null;
  }

  const capabilityValidation = inspectWorkflowNodeCapabilities(graph, node);
  const rows: Array<{ label: string; value: string }> = [];

  if (node.type === 'image-generate' && capabilityValidation.referenceImageLimit !== null) {
    rows.push({
      label: 'Image refs',
      value: `${capabilityValidation.referenceImageCount}/${capabilityValidation.referenceImageLimit}`,
    });
    rows.push({
      label: 'Handled refs',
      value: `${capabilityValidation.connectedElementCount}/${capabilityValidation.referenceImageCount || 0}`,
    });
    if (capabilityValidation.legacyElementCount > 0) {
      rows.push({
        label: 'Legacy handled refs',
        value: `${capabilityValidation.legacyElementCount}`,
      });
    }
    rows.push({
      label: 'Shared image budget',
      value: `${capabilityValidation.totalReferenceImageCount}/${capabilityValidation.referenceImageLimit}`,
    });
  }

  if (node.type === 'video-generate') {
    const videoData = normalizeNodeData('video-generate', node.data as Partial<WorkflowNodeData>) as VideoGenerateNodeData;
    const seedanceFamily = isSeedance2VideoModel(videoData.model);
    const klingVideo = videoData.model === 'kling-3.0-video';
    // Rows for the sides the model takes (getWorkflowVideoStepInputSides), and for any kind a
    // step still holds from another model, counted against what this one takes.
    const { frames } = getWorkflowVideoStepInputSides(videoData);
    const {
      startFrameCount,
      endFrameCount,
      referenceImageCount,
      referenceImageLimit,
      referenceVideoCount,
      referenceVideoLimit,
      referenceAudioCount,
    } = capabilityValidation;
    const audioLimit = getVideoReferenceSupport(videoData.model).audios;

    if (frames || startFrameCount + endFrameCount > 0) {
      rows.push({ label: 'Start frame', value: `${startFrameCount}/${frames?.start ? 1 : 0}` });
      rows.push({ label: 'End frame', value: `${endFrameCount}/${frames?.end ? 1 : 0}` });
    }
    if ((referenceImageLimit ?? 0) > 0 || referenceImageCount > 0) {
      rows.push({ label: 'Image refs', value: `${referenceImageCount}/${referenceImageLimit ?? 0}` });
    }
    // Kling 3.0's clips are named elements, counted on their own row below.
    if (!klingVideo && ((referenceVideoLimit ?? 0) > 0 || referenceVideoCount > 0)) {
      rows.push({ label: 'Video refs', value: `${referenceVideoCount}/${referenceVideoLimit ?? 0}` });
    }
    if (audioLimit > 0 || referenceAudioCount > 0) {
      rows.push({ label: 'Audio refs', value: `${referenceAudioCount}/${audioLimit}` });
    }
    // Kling O3's named subjects, which stand in for its frames and reference pictures.
    // A subject picture left from Kling O3 counts against 0 on a model that takes none.
    const takesSubjects = videoData.model === WORKFLOW_SUBJECTS_VIDEO_MODEL;
    if (takesSubjects || (capabilityValidation.subjectPictureCount ?? 0) > 0) {
      rows.push({ label: 'Subjects', value: `${capabilityValidation.subjectCount ?? 0}/${takesSubjects ? WORKFLOW_SUBJECTS_MAX : 0}` });
      rows.push({
        label: 'Subject pictures',
        value: `${capabilityValidation.subjectPictureCount ?? 0}/${takesSubjects ? WORKFLOW_SUBJECTS_MAX * WORKFLOW_SUBJECT_IMAGES_MAX : 0}`,
      });
    }
    rows.push({
      label: 'Inputs',
      value: capabilityValidation.activeReferenceMode === 'references'
        ? 'References'
        : capabilityValidation.activeReferenceMode === 'frames'
          ? 'Frames'
          : capabilityValidation.activeReferenceMode === 'subjects'
            ? 'Named subjects'
            : 'None connected',
    });
    if (capabilityValidation.connectedElementCount > 0) {
      rows.push({ label: 'Handled refs', value: `${capabilityValidation.connectedElementCount}/${referenceImageCount}` });
    }
    if (capabilityValidation.legacyElementCount > 0) {
      rows.push({
        label: 'Legacy handled refs',
        value: `${capabilityValidation.legacyElementCount}`,
      });
    }
    if (seedanceFamily) {
      rows.push({ label: 'Prepared assets', value: `${getSeedanceAssetSummaryItems(graph, node.id).filter((item) => item.prepared).length} ready` });
    } else if (klingVideo) {
      rows.push({ label: 'Kling refs', value: `${referenceVideoCount}/${referenceVideoLimit ?? 0}` });
    } else if (capabilityValidation.isMultiShot) {
      rows.push({ label: 'Shot prompts', value: `${capabilityValidation.multiPromptCount} active` });
    }
  }

  if (node.type === 'motion-generate') {
    if (capabilityValidation.referenceImageLimit !== null) {
      rows.push({
        label: 'Reference images',
        value: `${capabilityValidation.referenceImageCount}/${capabilityValidation.referenceImageLimit}`,
      });
    }

    if (capabilityValidation.referenceVideoLimit !== null) {
      rows.push({
        label: 'Reference videos',
        value: `${capabilityValidation.referenceVideoCount}/${capabilityValidation.referenceVideoLimit}`,
      });
    }

    if (capabilityValidation.referenceVideoDurationLimitSeconds !== null) {
      rows.push({
        label: 'Reference video limit',
        value: formatSecondsLabel(capabilityValidation.referenceVideoDurationLimitSeconds),
      });
    }
  }

  const toneClasses = capabilityValidation.isValid
    ? node.type === 'image-generate'
      ? 'border-blue-500/20 bg-blue-500/10'
      : node.type === 'video-generate'
        ? 'border-rose-500/20 bg-rose-500/10'
        : 'border-amber-500/20 bg-amber-500/10'
    : 'border-rose-500/30 bg-rose-500/10';

  return (
    <div className={`rounded-3xl border p-4 ${toneClasses}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
            <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">Capabilities & Limits</div>
          <p className="mt-2 text-sm leading-relaxed text-zinc-300">
            {node.type === 'image-generate'
              ? 'All connected image references share one model budget. Only refs whose source image nodes have @handles are compiled into the prompt.'
              : node.type === 'video-generate'
                ? (() => {
                    const videoData = normalizeNodeData('video-generate', node.data as Partial<WorkflowNodeData>) as VideoGenerateNodeData;
                    if (videoData.model === 'kling-3.0-video' && capabilityValidation.referenceVideoCount > 0) {
                      return 'Kling 3.0 Video uses connected video references as named @handles while keeping Start and End frames available.';
                    }
                    if (capabilityValidation.isMultiShot) {
                      return 'Multi-shot video keeps prompts locally, allows an optional start frame, and does not use end frames.';
                    }
                    // What the model takes, frames or references, as the video creator offers them.
                    return describeWorkflowVideoStepSides(
                      VIDEO_MODELS[videoData.model]?.displayName ?? videoData.model,
                      getWorkflowVideoStepInputSides(videoData),
                    );
                  })()
                : 'Motion control needs one image reference, one video reference, and a reference clip that stays within the model limit.'}
          </p>
        </div>
      </div>

      {rows.length > 0 && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {rows.map((row) => (
            <div key={row.label} className="rounded-2xl border border-white/10 bg-black/20 p-3">
              <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">{row.label}</div>
              <div className="mt-2 text-sm text-zinc-100">{row.value}</div>
            </div>
          ))}
        </div>
      )}

      {capabilityValidation.unsupportedFeatureNotes.length > 0 && (
        <div className="mt-4 space-y-2">
          {capabilityValidation.unsupportedFeatureNotes.map((note) => (
            <div
              key={note}
              className="rounded-2xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-zinc-300"
            >
              {note}
            </div>
          ))}
        </div>
      )}

      {!capabilityValidation.isValid && (
        <div className="mt-4 space-y-2">
          {capabilityValidation.issues.map((issue) => (
            <div
              key={issue.code}
              className="flex items-start gap-2 rounded-2xl border border-rose-500/20 bg-black/20 px-3 py-2 text-sm text-rose-100"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{issue.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function NodeEditorContent({
  graph,
  node,
  onCreditsUpdate,
  onDeleteEdge,
  onDeleteNode,
  onOpenPreview,
  onSetError,
  onUpdateNode,
  onUploadAsset,
  readNodeText,
}: NodeEditorContentProps) {
  const modelCatalog = useContext(WorkflowModelCatalogContext);
  const descriptor = modelCatalog?.catalog?.models.find(model => model.id === node.data.model);
  const getModelOptions = (kind: 'image' | 'video' | 'motion') => modelSelectOptions(
    (modelCatalog?.summaries ?? []).filter(model => model.kind === kind),
  );
  const catalogSettings = Object.fromEntries((descriptor?.controls ?? []).map(control => [control.key,
    node.data.catalogSettings?.[control.key] ?? node.data[control.key === 'resolution' && node.type === 'motion-generate' ? 'mode' : control.key] ?? control.defaultValue,
  ])) as Record<string, string | number | boolean>;
  const selectedKind = node.type as WorkflowNodeKind;
  const imageGenerateNode = selectedKind === 'image-generate' ? node.data as ImageGenerateNodeData : null;
  const imageModel = imageGenerateNode ? IMAGE_MODELS[imageGenerateNode.model] : null;
  const videoGenerateNode = selectedKind === 'video-generate' ? node.data as VideoGenerateNodeData : null;
  const videoModel = videoGenerateNode ? VIDEO_MODELS[videoGenerateNode.model] : null;
  const isSeedance2Family = Boolean(videoGenerateNode && isSeedance2VideoModel(videoGenerateNode.model));
  const isKlingVideoModel = Boolean(videoGenerateNode && videoGenerateNode.model === 'kling-3.0-video');
  const motionGenerateNode = selectedKind === 'motion-generate' ? node.data as MotionGenerateNodeData : null;
  const motionModel = motionGenerateNode ? MOTION_MODELS[motionGenerateNode.model] : null;
  const videoDurationRange = videoGenerateNode ? getVideoDurationRange(videoGenerateNode.model) : null;
  const hasFixedVideoDuration = Boolean(videoModel && !videoDurationRange && videoModel.durations.length === 1);
  const videoElementSupport = videoGenerateNode
    ? getVideoElementSupport(videoGenerateNode.model, {
        mode: videoGenerateNode.mode,
        isMultiShot: videoGenerateNode.isMultiShot,
      })
    : null;
  const resolvedInputs = resolveNodeInputs(graph, node.id);
  const capabilityValidation = inspectWorkflowNodeCapabilities(graph, node);
  const resolvedImageReferences = getResolvedWorkflowImageReferences(graph, node.id);
  const resolvedVideoReferences = isKlingVideoModel
    ? getResolvedWorkflowVideoReferences(graph, node.id)
    : [];
  const promptMentionCandidates = selectedKind === 'text-input'
    ? getWorkflowPromptMentionCandidates(graph, node.id)
    : [];
  // The model limits the prompts here are held to: a prompt node's by the generators its
  // text is sent to, a generator's by its own model (its shots, in multi-shot).
  const promptNodeLimit = selectedKind === 'text-input'
    ? tightestWorkflowPromptLimit(workflowPromptNodeLimits(graph, node.id))
    : null;
  const generatorPromptLimits = workflowGeneratorPromptLimits(graph, node);
  const connectedImageReferences = resolvedImageReferences.filter((reference) => !reference.legacy);
  // The step's frames and references, as the video creator offers them.
  const videoSides = videoGenerateNode ? getWorkflowVideoStepInputSides(videoGenerateNode) : null;
  const showsVideoImageReferences = selectedKind === 'video-generate' && (
    (videoSides?.references?.pictures ?? 0) > 0 || connectedImageReferences.length > 0
  );
  const seedanceReferenceSummary = selectedKind === 'video-generate' && isSeedance2Family
    ? getSeedanceAssetSummaryItems(graph, node.id)
    : [];
  const startFrameSourceTitle = selectedKind === 'video-generate'
    ? (() => {
        const edge = getIncomingEdges(graph, node.id).find((candidate) => {
          const source = getNodeById(graph, candidate.source);
          // `reference-image` is the start frame to every model but the Seedance 2 family,
          // which reads it as an image reference (getNormalizedIncomingTargetHandle).
          return candidate.sourceHandle === 'image'
            && source
            && (candidate.targetHandle === 'start-frame'
              || (candidate.targetHandle === 'reference-image' && !isSeedance2Family));
        });
        const source = edge ? getNodeById(graph, edge.source) : null;
        return source?.data?.title || null;
      })()
    : null;
  const endFrameSourceTitle = selectedKind === 'video-generate'
    ? (() => {
        const edge = getIncomingEdges(graph, node.id).find((candidate) => {
          const source = getNodeById(graph, candidate.source);
          return candidate.sourceHandle === 'image' && source && candidate.targetHandle === 'end-frame';
        });
        const source = edge ? getNodeById(graph, edge.source) : null;
        return source?.data?.title || null;
      })()
    : null;

  return (
    <div className="space-y-4 px-5 py-5">
      <div>
        <label className="mb-2 block text-xs uppercase tracking-[0.18em] text-zinc-500">Title</label>
        <input
          value={node.data.title}
          onChange={(event) => onUpdateNode(node.id, { ...node.data, title: event.target.value })}
          className="w-full rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm outline-none focus:border-emerald-500/40"
        />
      </div>

      {selectedKind === 'text-input' && (
        <>
          <PromptNodeEnhancer
            key={node.id}
            graph={graph}
            node={node}
            onCreditsUpdate={onCreditsUpdate}
            onSetError={onSetError}
            onUpdateNode={onUpdateNode}
            readNodeText={readNodeText}
          />
          <WorkflowPromptField
            value={(node.data as TextInputNodeData).text ?? ''}
            candidates={promptMentionCandidates}
            limit={promptNodeLimit}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, text: value } as Partial<WorkflowNodeData>)}
          />
        </>
      )}

      {selectedKind === 'note' && (
        <div>
          <label className="mb-2 block text-xs uppercase tracking-[0.18em] text-zinc-500">Content</label>
          <textarea
            rows={8}
            value={(node.data as NoteNodeData).text ?? ''}
            onChange={(event) => onUpdateNode(node.id, { ...node.data, text: event.target.value } as Partial<WorkflowNodeData>)}
            className="w-full rounded-3xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm outline-none focus:border-emerald-500/40"
          />
        </div>
      )}

      {selectedKind === 'approval-gate' && (() => {
        const approval = node.data as ApprovalGateNodeData;
        return (
          <div className="space-y-4">
            <div className="rounded-3xl border border-violet-500/20 bg-violet-500/[0.05] p-4">
              <div className="text-xs uppercase tracking-[0.18em] text-violet-200">Consumer checkpoint</div>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                Execution pauses here and shows the generated media to the consumer. Approval passes the same media to downstream nodes.
              </p>
            </div>
            <SelectField
              label="Media type"
              value={approval.mediaKind}
              options={[
                { value: 'image', label: 'Image' },
                { value: 'video', label: 'Video' },
              ]}
              onChange={(mediaKind) => onUpdateNode(node.id, {
                ...node.data,
                mediaKind: mediaKind === 'video' ? 'video' : 'image',
              } as Partial<WorkflowNodeData>)}
            />
            <TextField
              label="Consumer review label"
              value={approval.label}
              placeholder={`Review generated ${approval.mediaKind}`}
              onChange={(label) => onUpdateNode(node.id, { ...node.data, label } as Partial<WorkflowNodeData>)}
            />
            <CheckboxField
              label="Allow retry from this review"
              checked={approval.allowRetry}
              onChange={(allowRetry) => onUpdateNode(node.id, { ...node.data, allowRetry } as Partial<WorkflowNodeData>)}
            />
            <div className="rounded-2xl border border-amber-500/15 bg-amber-500/[0.05] px-3 py-3 text-xs leading-relaxed text-amber-100/80">
              Disconnect the current media edge before switching this checkpoint between image and video.
            </div>
          </div>
        );
      })()}

      {selectedKind === 'image-input' && (
        <div className="space-y-3">
          {(() => {
            const imageInput = node.data as ImageInputNodeData;
            return (
              <>
                <TemplateInputSettings
                  kind="image"
                  value={imageInput.templateInput}
                  onChange={(templateInput) => onUpdateNode(node.id, {
                    ...node.data,
                    subtitle: templateInput.mode === 'consumer' ? 'Consumer upload · required' : 'Fixed template asset',
                    templateInput,
                  } as Partial<WorkflowNodeData>)}
                />
                <SourceReferenceHandleField
                  value={imageInput.referenceHandle}
                  helperText="Optional global @handle for this image source. Any downstream generator connected through Image reference can mention it in the prompt."
                  onChange={(referenceHandle) => onUpdateNode(node.id, { ...node.data, referenceHandle } as Partial<WorkflowNodeData>)}
                />
                <UploadTile
                  inputId={`workflow-image-input-${node.id}`}
                  inputLabel="Upload image"
                  accept="image/*"
                  title="Click to upload image"
                  description="PNG, JPG, WEBP and other supported image files."
                  icon={
                    <div className="relative">
                      <ImageIcon className="h-5 w-5" />
                      <Upload className="absolute -bottom-1 -right-1 h-3.5 w-3.5 rounded-full bg-[#050505] p-0.5" />
                    </div>
                  }
                  accentClassName="text-sky-300"
                  onSelect={async (event) => {
                    const input = event.currentTarget;
                    const file = event.target.files?.[0];
                    if (!file) return;
                    try {
                      const uploaded = await onUploadAsset(file, 'generated_images');
                      onUpdateNode(node.id, {
                        ...node.data,
                        imageUrl: uploaded.signedUrl,
                        storagePath: uploaded.storagePath,
                        // A new file has no asset until it is prepared: the old one ran the file before it.
                        seedanceAsset: createSeedanceAssetMetadata({ assetType: 'Image', sourceUrl: uploaded.signedUrl }),
                      } as Partial<WorkflowNodeData>);
                    } catch (uploadError) {
                      onSetError(uploadError instanceof Error ? uploadError.message : 'Image upload failed');
                    } finally {
                      input.value = '';
                    }
                  }}
                />
                {imageInput.imageUrl && (
                  <Image
                    unoptimized
                    src={getDisplayMediaUrl(imageInput.storagePath || imageInput.imageUrl || '')}
                    alt=""
                    width={1200}
                    height={800}
                    className="h-auto w-full rounded-2xl border border-white/10"
                  />
                )}
                <SeedanceAssetStatusCard
                  title="Seedance asset"
                  asset={imageInput.seedanceAsset}
                  sourceUrl={imageInput.storagePath || imageInput.imageUrl || imageInput.seedanceAsset.sourceUrl}
                  onError={onSetError}
                  onChange={(asset) => onUpdateNode(node.id, { ...node.data, seedanceAsset: asset } as Partial<WorkflowNodeData>)}
                />
              </>
            );
          })()}
        </div>
      )}

      {selectedKind === 'video-input' && (
        <div className="space-y-3">
          {(() => {
            const videoInput = node.data as VideoInputNodeData;
            return (
              <>
                <TemplateInputSettings
                  kind="video"
                  value={videoInput.templateInput}
                  onChange={(templateInput) => onUpdateNode(node.id, {
                    ...node.data,
                    subtitle: templateInput.mode === 'consumer' ? 'Consumer upload · required' : 'Fixed template asset',
                    templateInput,
                  } as Partial<WorkflowNodeData>)}
                />
                <UploadTile
                  inputId={`workflow-video-input-${node.id}`}
                  inputLabel="Upload video"
                  accept="video/*"
                  title="Click to upload video"
                  description="MP4, MOV and other supported video files."
                  icon={
                    <div className="relative">
                      <Video className="h-5 w-5" />
                      <Upload className="absolute -bottom-1 -right-1 h-3.5 w-3.5 rounded-full bg-[#050505] p-0.5" />
                    </div>
                  }
                  accentClassName="text-emerald-300"
                  onSelect={async (event) => {
                    const input = event.currentTarget;
                    const file = event.target.files?.[0];
                    if (!file) return;
                    try {
                      const durationSeconds = await readVideoDurationSeconds(file);
                      const uploaded = await onUploadAsset(file, 'generated_videos');
                      onUpdateNode(node.id, {
                        ...node.data,
                        videoUrl: uploaded.signedUrl,
                        storagePath: uploaded.storagePath,
                        durationSeconds,
                        // A new file has no asset until it is prepared: the old one ran the file before it.
                        seedanceAsset: createSeedanceAssetMetadata({ assetType: 'Video', sourceUrl: uploaded.signedUrl }),
                      } as Partial<WorkflowNodeData>);
                    } catch (uploadError) {
                      onSetError(uploadError instanceof Error ? uploadError.message : 'Video upload failed');
                    } finally {
                      input.value = '';
                    }
                  }}
                />
                {typeof videoInput.durationSeconds === 'number' && (
                  <div className="rounded-2xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-zinc-300">
                    Detected duration: {formatSecondsLabel(videoInput.durationSeconds!)}
                  </div>
                )}
                {(videoInput.storagePath || videoInput.videoUrl) && (
                  <div className="h-64 overflow-hidden rounded-2xl border border-white/10">
                    <RecoverableMediaVideo
                      url={getDisplayMediaUrl(videoInput.storagePath || videoInput.videoUrl || '')}
                      label="Video input preview"
                      muted
                    />
                  </div>
                )}
                <SeedanceAssetStatusCard
                  title="Seedance asset"
                  asset={videoInput.seedanceAsset}
                  sourceUrl={videoInput.storagePath || videoInput.videoUrl || videoInput.seedanceAsset.sourceUrl}
                  onError={onSetError}
                  onChange={(asset) => onUpdateNode(node.id, { ...node.data, seedanceAsset: asset } as Partial<WorkflowNodeData>)}
                />
              </>
            );
          })()}
        </div>
      )}

      {selectedKind === 'audio-input' && (
        <div className="space-y-3">
          {(() => {
            const audioInput = node.data as AudioInputNodeData;
            return (
              <>
                <UploadTile
                  inputId={`workflow-audio-input-${node.id}`}
                  inputLabel="Upload audio"
                  accept="audio/*"
                  title="Click to upload audio"
                  description="MP3, WAV and other supported audio files."
                  icon={
                    <div className="relative">
                      <Volume2 className="h-5 w-5" />
                      <Upload className="absolute -bottom-1 -right-1 h-3.5 w-3.5 rounded-full bg-[#050505] p-0.5" />
                    </div>
                  }
                  accentClassName="text-amber-300"
                  onSelect={async (event) => {
                    const input = event.currentTarget;
                    const file = event.target.files?.[0];
                    if (!file) return;
                    try {
                      const uploaded = await onUploadAsset(file, 'generated_audio');
                      onUpdateNode(node.id, {
                        ...node.data,
                        audioUrl: uploaded.signedUrl,
                        storagePath: uploaded.storagePath,
                        // A new file has no asset until it is prepared: the old one ran the file before it.
                        seedanceAsset: createSeedanceAssetMetadata({ assetType: 'Audio', sourceUrl: uploaded.signedUrl }),
                      } as Partial<WorkflowNodeData>);
                    } catch (uploadError) {
                      onSetError(uploadError instanceof Error ? uploadError.message : 'Audio upload failed');
                    } finally {
                      input.value = '';
                    }
                  }}
                />
                {audioInput.audioUrl && (
                  <RecoverableMediaAudio
                    src={getDisplayMediaUrl(audioInput.storagePath || audioInput.audioUrl || '')}
                    className="w-full rounded-2xl border border-white/10"
                  />
                )}
                <SeedanceAssetStatusCard
                  title="Seedance asset"
                  asset={audioInput.seedanceAsset}
                  sourceUrl={audioInput.storagePath || audioInput.audioUrl || audioInput.seedanceAsset.sourceUrl}
                  onError={onSetError}
                  onChange={(asset) => onUpdateNode(node.id, { ...node.data, seedanceAsset: asset } as Partial<WorkflowNodeData>)}
                />
              </>
            );
          })()}
        </div>
      )}

      {descriptor && <CatalogAdditionalControls descriptor={descriptor}
        handledKeys={node.type === 'image-generate' ? ['aspectRatio', 'resolution', 'outputFormat', 'googleSearch'] : node.type === 'video-generate' ? ['aspectRatio', 'duration', 'mode', 'sound', 'resolution', 'fixedLens', 'isMultiShot', 'referenceMode'] : ['resolution', 'characterOrientation']}
        settings={catalogSettings}
        inputCounts={{ images: resolvedInputs.imageReferences.length, videos: resolvedInputs.videoUrls.length, audios: resolvedInputs.audioUrls.length }}
        onChange={(key, value) => onUpdateNode(node.id, { ...node.data, catalogSettings: { ...node.data.catalogSettings, [key]: value } })} />}
      {modelCatalog?.error && <button type="button" onClick={modelCatalog.refetch}>Retry model settings</button>}
      {/* The connected prompt as this model counts it, once it nears the model's limit
          (after a model switch, say). A multi-shot video's own shots say theirs below. */}
      {generatorPromptLimits && generatorPromptLimits.shotMeters.length === 0 && !videoGenerateNode?.isMultiShot
        && (generatorPromptLimits.meter.state !== 'within' || generatorPromptLimits.violation) ? (
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="uppercase tracking-[0.18em] text-zinc-500">Connected prompt</span>
            <PromptLengthCounter meter={generatorPromptLimits.meter} />
          </div>
          {generatorPromptLimits.violation ? (
            <p role="status" className="mt-2 text-sm text-rose-300">{generatorPromptLimits.violation}</p>
          ) : null}
        </div>
      ) : null}
      {selectedKind === 'image-generate' && (
        <>
          <CapabilityLimitsCard graph={graph} node={node} />
          <SelectField
            label="Model"
            value={imageGenerateNode?.model || ''}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, model: value, catalogSettings: {} } as Partial<WorkflowNodeData>)}
            options={getModelOptions('image')}
          />
          <SelectField
            label="Aspect ratio"
            value={imageGenerateNode?.aspectRatio || ''}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, aspectRatio: value } as Partial<WorkflowNodeData>)}
            options={imageModel ? [...imageModel.aspectRatios] : []}
          />
          {imageGenerateNode && supportsImageResolutionControl(imageGenerateNode.model) && (
            <SelectField
              label="Resolution"
              value={imageGenerateNode?.resolution || ''}
              onChange={(value) => onUpdateNode(node.id, { ...node.data, resolution: value } as Partial<WorkflowNodeData>)}
              options={[...getImageResolutionOptions(imageGenerateNode.model, imageGenerateNode.aspectRatio)]}
            />
          )}
          {imageModel?.supportsOutputFormat && (
            <SelectField
              label="Output format"
              value={imageGenerateNode?.outputFormat || ''}
              onChange={(value) => onUpdateNode(node.id, { ...node.data, outputFormat: value } as Partial<WorkflowNodeData>)}
              options={imageModel.outputFormats.map((format) => ({ value: format, label: format.toUpperCase() }))}
            />
          )}
          {imageModel?.supportsGoogleSearch && (
            <CheckboxField
              label="Google Search grounding"
              checked={Boolean(imageGenerateNode?.googleSearch)}
              onChange={(checked) => onUpdateNode(node.id, { ...node.data, googleSearch: checked } as Partial<WorkflowNodeData>)}
            />
          )}
          <SourceReferenceHandleField
            value={imageGenerateNode?.referenceHandle}
            helperText="Optional global @handle for this node’s generated image output. Downstream generators can mention it whenever they connect this output as an Image reference."
            onChange={(referenceHandle) => onUpdateNode(node.id, { ...node.data, referenceHandle } as Partial<WorkflowNodeData>)}
          />
          {imageGenerateNode && imageModel && imageModel.maxImages > 0 && (
            <ImageReferencesCard
              title="Image references"
              references={connectedImageReferences}
              maxReferences={imageModel.maxImages}
              helperText="Connect image inputs or upstream image outputs into the Image reference handle. Handles are now owned by the source image nodes and appear here automatically."
              onDeleteEdge={onDeleteEdge}
            />
          )}
          {imageGenerateNode && imageGenerateNode.elements.length > 0 && (
            <LegacyHandledReferencesCard elements={imageGenerateNode.elements} />
          )}
        </>
      )}

      {selectedKind === 'video-generate' && videoGenerateNode && !videoModel && (
        // The registry has no entry for this model yet (its descriptor is still
        // loading, or the catalog no longer publishes it). The Model select must
        // stay reachable so an unavailable model can be replaced.
        <>
          <SelectField
            label="Model"
            value={videoGenerateNode.model}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, model: value, catalogSettings: {} } as Partial<WorkflowNodeData>)}
            options={getModelOptions('video')}
          />
          <p className="text-sm leading-relaxed text-zinc-400">
            This model’s settings are not loaded. Wait for model settings, retry them above, or choose another model.
          </p>
        </>
      )}

      {selectedKind === 'video-generate' && videoGenerateNode && videoModel && (
        <>
          <CapabilityLimitsCard graph={graph} node={node} />
          <SelectField
            label="Model"
            value={videoGenerateNode.model}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, model: value, catalogSettings: {} } as Partial<WorkflowNodeData>)}
            options={getModelOptions('video')}
          />
          {(videoModel.supportsMultiShot || videoGenerateNode.isMultiShot) && (
            <CheckboxField
              label="Multi-shot"
              checked={videoGenerateNode.isMultiShot}
              onChange={(checked) => onUpdateNode(node.id, { ...node.data, isMultiShot: checked } as Partial<WorkflowNodeData>)}
            />
          )}
          <SelectField
            label="Aspect ratio"
            value={videoGenerateNode.aspectRatio}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, aspectRatio: value } as Partial<WorkflowNodeData>)}
            options={[...videoModel.aspectRatios]}
          />
          {!videoGenerateNode.isMultiShot && (
            videoDurationRange ? (
              <NumberField
                label="Duration"
                value={videoGenerateNode.duration}
                min={videoDurationRange.min}
                max={videoDurationRange.max}
                step={1}
                onChange={(value) => onUpdateNode(node.id, { ...node.data, duration: value } as Partial<WorkflowNodeData>)}
              />
            ) : hasFixedVideoDuration ? (
              <StaticField
                label="Duration"
                value={`${videoModel.durations[0]} sec fixed`}
              />
            ) : (
              <SelectField
                label="Duration"
                value={String(videoGenerateNode.duration)}
                onChange={(value) => onUpdateNode(node.id, { ...node.data, duration: Number(value) } as Partial<WorkflowNodeData>)}
                options={videoModel.durations.map((durationOption) => ({
                  value: String(durationOption),
                  label: `${durationOption} sec`,
                }))}
              />
            )
          )}
          {videoModel.modeOptions.length > 0 && (
            <SelectField
              // The catalog labels this control per model, so a new model with modes no
              // longer falls through to a heading that names a different vendor.
              label={
                (videoModel as { catalogDescriptor?: { controls: Array<{ key: string; label: string }> } })
                  .catalogDescriptor?.controls.find((control) => control.key === 'mode')?.label
                ?? (videoGenerateNode.model === 'veo-3.1'
                  ? 'Model variant'
                  : videoGenerateNode.model === 'grok-imagine-video' ? 'Grok mode' : 'Quality mode')
              }
              value={videoGenerateNode.mode}
              onChange={(value) => onUpdateNode(node.id, { ...node.data, mode: value } as Partial<WorkflowNodeData>)}
              options={videoModel.modeOptions.map((option) => ({
                value: option.value,
                label: option.label,
              }))}
            />
          )}
          {videoModel.resolutions.length > 0 && (
            <SelectField
              label="Resolution"
              value={videoGenerateNode.resolution}
              onChange={(value) => onUpdateNode(node.id, { ...node.data, resolution: value } as Partial<WorkflowNodeData>)}
              // A Preview (Seedance 2.5, Kling 4.5) is finished from Studio or the app (ugc-mobile/lib/seedance-preview),
              // which a workflow step's result has no place in, so the builder keeps to final resolutions.
              options={videoModel.resolutions.filter((value) => value !== SEEDANCE_PREVIEW_RESOLUTION)}
            />
          )}
          {videoModel.supportsSound && (
            <CheckboxField
              label="Native audio"
              checked={videoGenerateNode.sound}
              onChange={(checked) => onUpdateNode(node.id, { ...node.data, sound: checked } as Partial<WorkflowNodeData>)}
            />
          )}
          {videoModel.supportsFixedLens && (
            <CheckboxField
              label="Fixed lens"
              checked={videoGenerateNode.fixedLens}
              onChange={(checked) => onUpdateNode(node.id, { ...node.data, fixedLens: checked } as Partial<WorkflowNodeData>)}
            />
          )}
          {isKlingVideoModel && (
            <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">Kling video elements</div>
                  <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                    Connected video refs become named Kling elements. Mention their @handles in the prompt or shot prompts.
                  </p>
                </div>
                <span className="rounded-full border border-white/10 bg-black/20 px-3 py-1 text-[11px] uppercase tracking-[0.16em] text-zinc-300">
                  {capabilityValidation.referenceVideoCount}/3
                </span>
              </div>
              {resolvedVideoReferences.length > 0 ? (
                <div className="mt-4 space-y-3">
                  {resolvedVideoReferences.map((reference) => (
                    <div key={reference.edgeId} className="rounded-2xl border border-white/10 bg-black/20 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-medium text-zinc-100">{reference.displayName}</span>
                        <span className="text-xs text-zinc-500">{reference.url ? '1 connected' : 'Waiting for video'}</span>
                      </div>
                      <div className="mt-3 inline-flex rounded-full border border-sky-500/20 bg-sky-500/10 px-2.5 py-1 text-xs font-semibold text-sky-100">
                        {reference.handle}
                      </div>
                      <label className="mt-3 block text-[11px] uppercase tracking-[0.16em] text-zinc-500">
                        Handle
                        <input
                          value={reference.handle}
                          onChange={(event) => {
                            const nextBindings = [
                              ...videoGenerateNode.referenceBindings.filter((binding) => binding.edgeId !== reference.edgeId),
                              { edgeId: reference.edgeId, handle: event.target.value },
                            ];
                            onUpdateNode(node.id, {
                              ...node.data,
                              referenceBindings: nextBindings,
                            } as Partial<WorkflowNodeData>);
                          }}
                          className="mt-2 w-full rounded-2xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-sky-200 outline-none focus:border-sky-500/40"
                        />
                      </label>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-4 rounded-2xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-zinc-400">
                  Connect a video input or upstream video output to Video refs.
                </p>
              )}
            </div>
          )}
          {isSeedance2Family ? (
            <>
              {videoSides?.frames && (
                <VideoFramesCard
                  startFrameLabel={startFrameSourceTitle}
                  endFrameLabel={endFrameSourceTitle}
                  isMultiShot={false}
                  takesEndFrame={videoSides.frames.end}
                  takesReferences={Boolean(videoSides.references)}
                />
              )}
              <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
                <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">Seedance references</div>
                <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                  Seedance 2 runs on a start and end frame, or on connected image, video, and audio references. Prepared assets are preferred automatically when the source nodes have an active Seedance asset id.
                </p>
                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                    <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Image refs</div>
                    <div className="mt-2 text-sm text-zinc-100">{capabilityValidation.referenceImageCount} connected</div>
                  </div>
                  <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                    <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Video refs</div>
                    <div className="mt-2 text-sm text-zinc-100">{capabilityValidation.referenceVideoCount} connected</div>
                  </div>
                  <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                    <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Audio refs</div>
                    <div className="mt-2 text-sm text-zinc-100">{capabilityValidation.referenceAudioCount} connected</div>
                  </div>
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                    <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Prepared assets</div>
                    <div className="mt-2 text-sm text-zinc-100">
                      {seedanceReferenceSummary.filter((item) => item.prepared).length}/{seedanceReferenceSummary.length || 0} ready
                    </div>
                  </div>
                  <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                    <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Inputs</div>
                    <div className="mt-2 text-sm text-zinc-100">
                      {capabilityValidation.activeReferenceMode === 'references'
                        ? 'References'
                        : capabilityValidation.activeReferenceMode === 'frames'
                          ? 'Frames'
                          : 'None connected'}
                    </div>
                  </div>
                </div>
                {seedanceReferenceSummary.length > 0 && (
                  <div className="mt-4 space-y-2">
                    {seedanceReferenceSummary.map((item) => (
                      <div key={item.edgeId} className="rounded-2xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-zinc-300">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-zinc-100">{item.sourceTitle}</span>
                          <span className="rounded-full border border-white/10 bg-white/[0.03] px-2 py-1 text-[11px] uppercase tracking-[0.16em] text-zinc-300">
                            {item.mediaType}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-2 text-xs text-zinc-400">
                          <span>Status: {getSeedanceAssetStatusLabel(item.status)}</span>
                          <span>Asset ID: {item.assetId || 'none'}</span>
                          <span>{item.prepared ? 'Prepared asset ready' : 'URL reference only'}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : videoGenerateNode.isMultiShot ? (
            <>
              {resolvedInputs.prompt && (
                <div className="rounded-2xl border border-cyan-500/20 bg-cyan-500/10 p-3 text-sm text-cyan-100">
                  Connected prompt text stays visible in the graph, but this node ignores it while multi-shot is active.
                </div>
              )}
              <VideoFramesCard
                startFrameLabel={startFrameSourceTitle}
                endFrameLabel={endFrameSourceTitle}
                isMultiShot
                takesEndFrame={false}
              />
              {videoGenerateNode.model === WORKFLOW_SUBJECTS_VIDEO_MODEL && (
                <NamedSubjectsCard subjects={getResolvedWorkflowSubjects(graph, node.id)} />
              )}
              <MultiShotEditor
                shots={videoGenerateNode.multiPrompts}
                onChange={(multiPrompts) => onUpdateNode(node.id, { ...node.data, multiPrompts } as Partial<WorkflowNodeData>)}
                onCreditsUpdate={onCreditsUpdate}
                selectedModel={videoGenerateNode.model}
                modelId={videoGenerateNode.model}
                mode={videoGenerateNode.mode}
                aspectRatio={videoGenerateNode.aspectRatio}
                sound={videoGenerateNode.sound}
                fixedLens={videoGenerateNode.fixedLens}
                hasStartImage={Boolean(resolvedInputs.startFrameUrl)}
                hasEndImage={Boolean(resolvedInputs.endFrameUrl)}
                limits={generatorPromptLimits}
              />
            </>
          ) : (
            <>
              {videoSides?.frames && (
                <VideoFramesCard
                  startFrameLabel={startFrameSourceTitle}
                  endFrameLabel={endFrameSourceTitle}
                  isMultiShot={false}
                  takesEndFrame={videoSides.frames.end}
                  keepsStartBesideReferences={Boolean(videoSides.references?.keepsStart)}
                  takesReferences={Boolean(videoSides.references)}
                />
              )}
              {showsVideoImageReferences && (
                <ImageReferencesCard
                  title="Image references"
                  references={connectedImageReferences}
                  maxReferences={videoElementSupport?.enabled ? videoElementSupport.maxElements : 0}
                  helperText={videoElementSupport?.enabled
                    ? 'Connect pictures to Images. A picture whose source node has an @handle can be named in the prompt.'
                    : 'This model takes no reference pictures. Remove these connections before running.'}
                  onDeleteEdge={onDeleteEdge}
                />
              )}
              {videoGenerateNode.model === WORKFLOW_SUBJECTS_VIDEO_MODEL && (
                <NamedSubjectsCard subjects={getResolvedWorkflowSubjects(graph, node.id)} />
              )}
              {videoGenerateNode.elements.length > 0 && (
                <LegacyHandledReferencesCard elements={videoGenerateNode.elements} />
              )}
            </>
          )}
        </>
      )}

      {selectedKind === 'motion-generate' && (
        <>
          <CapabilityLimitsCard graph={graph} node={node} />
          <SelectField
            label="Model"
            value={motionGenerateNode?.model || ''}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, model: value, catalogSettings: {} } as Partial<WorkflowNodeData>)}
            options={getModelOptions('motion')}
          />
          <SelectField
            label="Resolution"
            value={motionGenerateNode?.mode || ''}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, mode: value } as Partial<WorkflowNodeData>)}
            options={motionModel ? [...motionModel.resolutions] : []}
          />
          <SelectField
            label="Character orientation"
            value={motionGenerateNode?.characterOrientation || ''}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, characterOrientation: value } as Partial<WorkflowNodeData>)}
            options={motionModel ? [...motionModel.characterOrientations] : []}
          />
        </>
      )}

      {selectedKind === 'voiceover-generate' && (
        <>
          <SelectField
            label="Model"
            value={(node.data as VoiceoverGenerateNodeData).model}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, model: value, catalogSettings: {} } as Partial<WorkflowNodeData>)}
            options={[...VOICEOVER_MODEL_OPTIONS]}
          />
          <TextField
            label="Language code"
            value={(node.data as VoiceoverGenerateNodeData).languageCode}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, languageCode: value } as Partial<WorkflowNodeData>)}
          />
          <NumberField
            label="Stability"
            value={(node.data as VoiceoverGenerateNodeData).stability}
            min={0}
            max={1}
            step={0.1}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, stability: value } as Partial<WorkflowNodeData>)}
          />

          {(node.data as VoiceoverGenerateNodeData).model === 'text-to-dialogue-v3' ? (
            <>
              <div className="rounded-2xl border border-cyan-500/20 bg-cyan-500/10 p-3 text-sm text-cyan-100">
                Dialogue mode owns its own turns here. Connected prompt text stays visible in the graph but is ignored when this model runs.
              </div>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="block text-xs uppercase tracking-[0.18em] text-zinc-500">Dialogue turns</label>
                  <button
                    type="button"
                    onClick={() => {
                      const current = (node.data as VoiceoverGenerateNodeData).dialogueTurns;
                      const nextTurn: DialogueTurn = {
                        id: `turn-${crypto.randomUUID()}`,
                        voice: `Speaker ${current.length + 1}`,
                        text: '',
                      };
                      onUpdateNode(node.id, {
                        ...node.data,
                        dialogueTurns: [...current, nextTurn],
                      } as Partial<WorkflowNodeData>);
                    }}
                    className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-xs text-zinc-200 hover:bg-white/[0.08]"
                  >
                    Add turn
                  </button>
                </div>
                {(node.data as VoiceoverGenerateNodeData).dialogueTurns.map((turn, index) => (
                  <div key={turn.id} className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
                    <div className="flex items-center justify-between">
                      <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">Turn {index + 1}</div>
                      {(node.data as VoiceoverGenerateNodeData).dialogueTurns.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onUpdateNode(node.id, {
                            ...node.data,
                            dialogueTurns: (node.data as VoiceoverGenerateNodeData).dialogueTurns.filter((candidate) => candidate.id !== turn.id),
                          } as Partial<WorkflowNodeData>)}
                          className="text-xs text-rose-300 hover:text-rose-200"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    <TextField
                      label="Voice name"
                      value={turn.voice}
                      onChange={(value) => onUpdateNode(node.id, {
                        ...node.data,
                        dialogueTurns: (node.data as VoiceoverGenerateNodeData).dialogueTurns.map((candidate) =>
                          candidate.id === turn.id ? { ...candidate, voice: value } : candidate
                        ),
                      } as Partial<WorkflowNodeData>)}
                    />
                    <TextAreaField
                      label="Dialogue text"
                      value={turn.text}
                      onChange={(value) => onUpdateNode(node.id, {
                        ...node.data,
                        dialogueTurns: (node.data as VoiceoverGenerateNodeData).dialogueTurns.map((candidate) =>
                          candidate.id === turn.id ? { ...candidate, text: value } : candidate
                        ),
                      } as Partial<WorkflowNodeData>)}
                    />
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              <TextField
                label="Voice name"
                value={(node.data as VoiceoverGenerateNodeData).voice}
                onChange={(value) => onUpdateNode(node.id, { ...node.data, voice: value } as Partial<WorkflowNodeData>)}
              />
              <NumberField
                label="Similarity boost"
                value={(node.data as VoiceoverGenerateNodeData).similarityBoost}
                min={0}
                max={1}
                step={0.1}
                onChange={(value) => onUpdateNode(node.id, { ...node.data, similarityBoost: value } as Partial<WorkflowNodeData>)}
              />
              <NumberField
                label="Style"
                value={(node.data as VoiceoverGenerateNodeData).style}
                min={0}
                max={1}
                step={0.1}
                onChange={(value) => onUpdateNode(node.id, { ...node.data, style: value } as Partial<WorkflowNodeData>)}
              />
              <NumberField
                label="Speed"
                value={(node.data as VoiceoverGenerateNodeData).speed}
                min={0.5}
                max={2}
                step={0.1}
                onChange={(value) => onUpdateNode(node.id, { ...node.data, speed: value } as Partial<WorkflowNodeData>)}
              />
              <CheckboxField
                label="Return timestamps"
                checked={(node.data as VoiceoverGenerateNodeData).timestamps}
                onChange={(checked) => onUpdateNode(node.id, { ...node.data, timestamps: checked } as Partial<WorkflowNodeData>)}
              />
            </>
          )}
        </>
      )}

      {selectedKind === 'music-generate' && (
        <>
          <NumberField
            label="Duration"
            value={(node.data as MusicGenerateNodeData).duration}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, duration: value } as Partial<WorkflowNodeData>)}
          />
          <TextField
            label="Mood"
            value={(node.data as MusicGenerateNodeData).mood}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, mood: value } as Partial<WorkflowNodeData>)}
          />
          <div className="rounded-2xl border border-amber-500/20 bg-amber-500/10 p-3 text-sm text-amber-100">
            Music node routing is ready in the canvas. Actual music generation still needs a backend provider.
          </div>
        </>
      )}

      {selectedKind === 'sound-effects-generate' && (
        <>
          <SelectField
            label="Model"
            value={(node.data as SoundEffectsGenerateNodeData).model}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, model: value, catalogSettings: {} } as Partial<WorkflowNodeData>)}
            options={['sound-effect-v2']}
          />
          <NumberField
            label="Duration"
            value={(node.data as SoundEffectsGenerateNodeData).duration}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, duration: value } as Partial<WorkflowNodeData>)}
          />
          <CheckboxField
            label="Loop"
            checked={(node.data as SoundEffectsGenerateNodeData).loop}
            onChange={(checked) => onUpdateNode(node.id, { ...node.data, loop: checked } as Partial<WorkflowNodeData>)}
          />
          <NumberField
            label="Prompt influence"
            value={(node.data as SoundEffectsGenerateNodeData).promptInfluence}
            min={0}
            max={1}
            step={0.1}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, promptInfluence: value } as Partial<WorkflowNodeData>)}
          />
          <SelectField
            label="Output format"
            value={(node.data as SoundEffectsGenerateNodeData).outputFormat}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, outputFormat: value } as Partial<WorkflowNodeData>)}
            options={['mp3', 'wav']}
          />
        </>
      )}

      {selectedKind === 'video-frame' && (
        <>
          <SelectField
            label="Frame"
            value={(node.data as VideoFrameNodeData).position}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, position: value } as Partial<WorkflowNodeData>)}
            options={[
              { value: 'last', label: 'Last frame' },
              { value: 'first', label: 'First frame' },
              { value: 'at', label: 'At a time' },
            ]}
          />
          {(node.data as VideoFrameNodeData).position === 'at' && (
            <NumberField
              label="Time into the clip (seconds)"
              value={(node.data as VideoFrameNodeData).atSeconds}
              min={0}
              max={WORKFLOW_UTILITY_MAX_INPUT_SECONDS}
              step={0.1}
              onChange={(value) => onUpdateNode(node.id, { ...node.data, atSeconds: value } as Partial<WorkflowNodeData>)}
            />
          )}
          <UtilityStepNote issue={capabilityValidation.issues[0]?.message ?? null} />
        </>
      )}

      {selectedKind === 'video-trim' && (
        <>
          <NumberField
            label="Start (seconds)"
            value={(node.data as VideoTrimNodeData).startSeconds}
            min={0}
            max={WORKFLOW_UTILITY_MAX_INPUT_SECONDS}
            step={0.1}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, startSeconds: value } as Partial<WorkflowNodeData>)}
          />
          <CheckboxField
            label="Keep to the end of the clip"
            checked={(node.data as VideoTrimNodeData).endSeconds === null}
            onChange={(checked) => {
              const data = node.data as VideoTrimNodeData;
              onUpdateNode(node.id, {
                ...node.data,
                endSeconds: checked ? null : Math.round((data.startSeconds + 5) * 10) / 10,
              } as Partial<WorkflowNodeData>);
            }}
          />
          {(node.data as VideoTrimNodeData).endSeconds !== null && (
            <NumberField
              label="End (seconds)"
              value={(node.data as VideoTrimNodeData).endSeconds ?? 0}
              min={0.1}
              max={WORKFLOW_UTILITY_MAX_INPUT_SECONDS}
              step={0.1}
              onChange={(value) => onUpdateNode(node.id, { ...node.data, endSeconds: value } as Partial<WorkflowNodeData>)}
            />
          )}
          <UtilityStepNote issue={capabilityValidation.issues[0]?.message ?? null} />
        </>
      )}

      {selectedKind === 'video-join' && (
        <>
          <SelectField
            label="Clips of another shape"
            value={(node.data as VideoJoinNodeData).fit}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, fit: value } as Partial<WorkflowNodeData>)}
            options={[
              { value: 'fit', label: 'Show whole, with black bars' },
              { value: 'fill', label: 'Crop to fill the frame' },
            ]}
          />
          <p className="text-xs leading-5 text-zinc-400">
            Clips play in the order of the CLIP points they come into, at the first clip’s size and frame rate.
          </p>
          <UtilityStepNote
            issue={capabilityValidation.issues[0]?.message ?? null}
            caps={`Joins ${WORKFLOW_JOIN_MIN_CLIPS} to ${WORKFLOW_JOIN_MAX_CLIPS} clips of up to ${WORKFLOW_UTILITY_MAX_INPUT_SECONDS} s each.`}
          />
        </>
      )}

      {selectedKind === 'video-split' && (
        <>
          <SelectField
            label="Cut at"
            value={(node.data as VideoSplitNodeData).cutAt}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, cutAt: value } as Partial<WorkflowNodeData>)}
            options={[
              { value: 'scene', label: 'The scene change' },
              { value: 'time', label: 'A time' },
            ]}
          />
          <NumberField
            label={(node.data as VideoSplitNodeData).cutAt === 'time'
              ? 'Split at (seconds)'
              : 'If no scene change is found, split at (seconds, 0 for none)'}
            value={(node.data as VideoSplitNodeData).atSeconds ?? 0}
            min={0}
            max={WORKFLOW_UTILITY_MAX_INPUT_SECONDS}
            step={0.1}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, atSeconds: value > 0 ? value : null } as Partial<WorkflowNodeData>)}
          />
          <p className="text-xs leading-5 text-zinc-400">
            The part before the cut comes out on BEFORE and the rest on AFTER, each at least {WORKFLOW_SPLIT_MIN_PART_SECONDS} s long.
          </p>
          <UtilityStepNote issue={capabilityValidation.issues[0]?.message ?? null} />
        </>
      )}

      {selectedKind === 'video-audio' && (
        <>
          <SelectField
            label="Track"
            value={(node.data as VideoAudioNodeData).mode}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, mode: value } as Partial<WorkflowNodeData>)}
            options={[
              { value: 'replace', label: 'Replace the clip’s sound' },
              { value: 'mix', label: 'Play over the clip’s sound' },
            ]}
          />
          <CheckboxField
            label="Repeat a shorter track to the end of the clip"
            checked={(node.data as VideoAudioNodeData).loop}
            onChange={(checked) => onUpdateNode(node.id, { ...node.data, loop: checked } as Partial<WorkflowNodeData>)}
          />
          <NumberField
            label="Track volume (%)"
            value={Math.round((node.data as VideoAudioNodeData).trackVolume * 100)}
            min={0}
            max={200}
            step={5}
            onChange={(value) => onUpdateNode(node.id, { ...node.data, trackVolume: value / 100 } as Partial<WorkflowNodeData>)}
          />
          <UtilityStepNote
            issue={capabilityValidation.issues[0]?.message ?? null}
            caps={`Works on clips of up to ${WORKFLOW_UTILITY_MAX_INPUT_SECONDS} s; the track is cut to the clip’s length.`}
          />
        </>
      )}

      <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
        <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">Latest run</div>
        <div className="mt-3 space-y-2 text-sm text-zinc-300">
          <div>Status: {node.data.runState.status}</div>
          {isWorkflowUtilityNodeKind(selectedKind) ? (
            <div>Cost: Free</div>
          ) : (
            <>
              <div>Generation ID: {node.data.runState.generationId || 'None yet'}</div>
              <div>Cost: {node.data.runState.cost ?? 'N/A'}</div>
            </>
          )}
          {node.data.runState.error && <div className="text-rose-300">{node.data.runState.error}</div>}
        </div>
        {node.data.runState.outputUrl && (
          <button
            type="button"
            onClick={() => onOpenPreview({
              kind: getNodePreviewKind(node.type as WorkflowNodeKind),
              url: getDisplayMediaUrl(node.data.runState.outputUrl || ''),
              title: node.data.title,
            })}
            className="mt-4 inline-flex items-center justify-center rounded-full border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-sm text-sky-100 transition hover:bg-sky-500/20"
          >
            Open output
          </button>
        )}
      </div>

      <button
        onClick={onDeleteNode}
        className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-100 hover:bg-rose-500/20"
      >
        <Trash2 className="h-4 w-4" /> Delete selected node
      </button>
    </div>
  );
}

function NodeDataPanel({
  graph,
  node,
  onOpenPreview,
}: {
  graph: WorkflowCanvasGraph;
  node: WorkflowCanvasNode;
  onOpenPreview: (preview: PreviewMediaState) => void;
}) {
  const dependencies = inspectWorkflowNodeDependencies(graph, node);
  const resolvedInputs = resolveNodeInputs(graph, node.id);
  const inputHandles = getWorkflowNodeInputHandles(node.type as WorkflowNodeKind);
  const outputHandles = getWorkflowNodeOutputHandles(node.type as WorkflowNodeKind);
  const outputUrl = node.data.runState.outputUrl ? getDisplayMediaUrl(node.data.runState.outputUrl) : null;
  const videoNode = node.type === 'video-generate'
    ? normalizeNodeData('video-generate', node.data as Partial<WorkflowNodeData>) as VideoGenerateNodeData
    : null;
  const seedanceReadiness = videoNode && isSeedance2VideoModel(videoNode.model)
    ? getSeedanceAssetSummaryItems(graph, node.id)
    : [];

  return (
    <div className="space-y-4 px-5 py-5">
      <div className={`rounded-3xl border p-4 text-sm ${
        dependencies.kind === 'blocked'
          ? 'border-rose-500/30 bg-rose-500/10 text-rose-100'
          : dependencies.kind === 'queued'
            ? 'border-amber-500/30 bg-amber-500/10 text-amber-100'
            : 'border-emerald-500/20 bg-emerald-500/10 text-emerald-50'
      }`}>
        <div className="text-xs uppercase tracking-[0.18em] text-current/80">Dependency state</div>
        <div className="mt-2">{dependencies.message || 'Inputs are ready for the next run.'}</div>
      </div>

      <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
        <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">Inputs</div>
          <div className="mt-4 grid gap-3 text-sm text-zinc-300">
            <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
              <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Prompt</div>
              <div className="mt-2 whitespace-pre-wrap text-zinc-200">
                {resolvedInputs.prompt || 'No connected prompt text yet.'}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              {(() => {
                const handledReferenceCount = getResolvedWorkflowImageReferences(graph, node.id)
                  .filter((reference) => !reference.legacy && Boolean(reference.handle))
                  .length;
                const seedanceActiveCount = seedanceReadiness.filter((item) => item.prepared).length;

                return [
                  { label: 'Image refs', value: resolvedInputs.imageReferences.length ? `${resolvedInputs.imageReferences.length} connected` : 'None' },
                  { label: 'Handled refs', value: handledReferenceCount ? `${handledReferenceCount} with @handles` : 'None' },
                  { label: 'Start frame', value: resolvedInputs.startFrameUrl ? 'Connected' : 'None' },
                  { label: 'End frame', value: resolvedInputs.endFrameUrl ? 'Connected' : 'None' },
                  { label: 'Videos', value: resolvedInputs.videoUrls.length ? `${resolvedInputs.videoUrls.length} connected` : 'None' },
                  { label: 'Audio', value: resolvedInputs.audioUrls.length ? `${resolvedInputs.audioUrls.length} connected` : 'None' },
                  ...(seedanceReadiness.length > 0 ? [
                    { label: 'Prepared assets', value: `${seedanceActiveCount}/${seedanceReadiness.length} active` },
                    { label: 'Reference mode', value: 'Seedance references' },
                  ] : []),
                ];
              })().map((item) => (
                <div key={item.label} className="rounded-2xl border border-white/10 bg-black/20 p-3">
                  <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">{item.label}</div>
                  <div className="mt-2 text-sm text-zinc-200">{item.value}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

      <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
        <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">Ports</div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-white/10 bg-black/20 p-3 text-sm text-zinc-300">
            <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Accepts</div>
            <div className="mt-2">{inputHandles.length > 0 ? inputHandles.join(' • ') : 'No incoming connections'}</div>
          </div>
          <div className="rounded-2xl border border-white/10 bg-black/20 p-3 text-sm text-zinc-300">
            <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Produces</div>
            <div className="mt-2">{outputHandles.length > 0 ? outputHandles.join(' • ') : 'No outgoing connections'}</div>
          </div>
        </div>
      </div>

      <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
        <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">Latest output</div>
        {outputUrl ? (
          <button
            type="button"
            onClick={() => onOpenPreview({
              kind: getNodePreviewKind(node.type as WorkflowNodeKind),
              url: outputUrl,
              title: node.data.title,
            })}
            className="mt-3 inline-flex items-center gap-2 rounded-full border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-sm text-sky-100 transition hover:bg-sky-500/20"
          >
            Open latest output
          </button>
        ) : (
          <div className="mt-3 rounded-2xl border border-dashed border-white/10 bg-black/20 p-3 text-sm text-zinc-500">
            Run this node to inspect the latest output here.
          </div>
        )}
      </div>
    </div>
  );
}

function NodeRunsPanel({
  node,
  onRunBranch,
  onRunNode,
  runAffordance,
}: {
  node: WorkflowCanvasNode;
  onRunBranch: () => void;
  onRunNode: () => void;
  runAffordance: WorkflowRunAffordance | null;
}) {
  return (
    <div className="space-y-4 px-5 py-5">
      {runAffordance && (
        <div className={`rounded-3xl border p-4 text-sm ${
          runAffordance.tone === 'blocked'
            ? 'border-rose-500/30 bg-rose-500/10 text-rose-100'
            : runAffordance.tone === 'queued'
              ? 'border-amber-500/30 bg-amber-500/10 text-amber-100'
              : runAffordance.tone === 'static'
                ? 'border-sky-500/30 bg-sky-500/10 text-sky-100'
                : 'border-emerald-500/20 bg-emerald-500/10 text-emerald-50'
        }`}>
          <div className="text-xs uppercase tracking-[0.18em] text-current/80">Run readiness</div>
          <div className="mt-2">{runAffordance.message}</div>
          {runAffordance.creditLabel && (
            <div className="mt-2 text-[11px] uppercase tracking-[0.18em] text-current/80">{runAffordance.creditLabel}</div>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onRunNode}
          disabled={runAffordance?.runNodeDisabled}
          className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-sm text-emerald-100 transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-60"
        >
          Run node
        </button>
        <button
          type="button"
          onClick={onRunBranch}
          disabled={runAffordance?.runBranchDisabled}
          className="inline-flex items-center gap-2 rounded-full border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-sm text-sky-100 transition hover:bg-sky-500/20 disabled:cursor-not-allowed disabled:opacity-60"
        >
          Run from here
        </button>
      </div>

      <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
        <div className="text-xs uppercase tracking-[0.18em] text-zinc-500">Latest run</div>
        <div className="mt-3 space-y-2 text-sm text-zinc-300">
          <div>Status: {node.data.runState.status}</div>
          <div>Generation ID: {node.data.runState.generationId || 'None yet'}</div>
          <div>Cost: {node.data.runState.cost ?? 'N/A'}</div>
          <div>Updated: {node.data.runState.updatedAt || 'Never'}</div>
          {node.data.runState.error && <div className="text-rose-300">{node.data.runState.error}</div>}
        </div>
      </div>
    </div>
  );
}

function getNodeGuidance(nodeType: WorkflowNodeKind): string[] {
  if (nodeType === 'approval-gate') {
    return [
      'Approval checkpoints pause template execution and show one generated image or video to the consumer.',
      'The incoming and outgoing media types must match so the approved media passes through unchanged.',
      'Enable retry when consumers should be able to regenerate the upstream branch before continuing.',
    ];
  }

  if (nodeType === 'motion-generate') {
    return [
      'Motion control works best with either a reference image or a reference video before you run it.',
      'Workflow motion nodes use one image reference and one video reference only, with a 30-second reference clip limit.',
      'Character orientation controls whether the motion inherits framing from the video or the image branch.',
      'Use this after a reference asset exists, not as the first media-generation step in a branch.',
    ];
  }

  if (nodeType === 'video-generate') {
    return [
      'Single-shot video keeps using the shared upstream prompt and now connects through Start frame plus optional End frame unless you switch to Seedance 2 references.',
      'Seedance 2 and Seedance 2 Fast accept connected image, video, and audio references, and they prefer prepared assets when the source nodes have an active Seedance asset id.',
      'If the node is blocked, check that a prompt node contains actual text and any connected reference image has an output.',
      'Connect one image to Start frame, then another to End frame when you want the video to transition toward a target final frame.',
      'Older workflows with general image references still run in compatibility mode, but new editing should stay frame-based.',
      'Multi-shot owns its shot prompts locally, keeps start-frame support, and disables end-frame usage for that run.',
      'Native audio only applies to supported models and can increase generation cost.',
    ];
  }

  if (nodeType === 'voiceover-generate') {
    return [
      'Voiceover nodes consume prompt text. Dialogue mode ignores upstream prompt content when dialogue turns are configured locally.',
      'Use dialogue mode for multi-speaker scripts and the standard modes for a single narrator voice.',
      'Audio outputs can be inspected here, but downstream audio routing is still limited in the current canvas engine.',
    ];
  }

  if (nodeType === 'image-generate') {
    return [
      'Image generators use one unified image-reference input. Add an optional @handle only when the prompt needs to address a specific reference directly.',
      'Handled refs and anonymous refs share the same per-model image budget: Nano Banana 2 allows up to 14 total, Nano Banana Pro allows up to 8.',
      'Use image output as a reusable first-frame source for video or motion branches.',
      'Higher resolutions increase cost and generation time, so keep test iterations at 1K until the branch is stable.',
    ];
  }

  return [
    'Use Parameters to configure this node and Data to inspect what is flowing into it.',
    'If the node is blocked, check connected inputs first before changing model settings.',
    'Right-click the node or use the quick insert affordances on handles to grow the graph from the canvas itself.',
  ];
}

function NodeNotesPanel({ node }: { node: WorkflowCanvasNode }) {
  return (
    <div className="space-y-3 px-5 py-5">
      {getNodeGuidance(node.type as WorkflowNodeKind).map((note, index) => (
        <div
          key={`${node.id}-note-${index}`}
          className="rounded-3xl border border-white/10 bg-white/[0.03] p-4 text-sm leading-relaxed text-zinc-300"
        >
          {note}
        </div>
      ))}
    </div>
  );
}

function NodeWorkspacePanel({
  activeTab,
  graph,
  node,
  onCreditsUpdate,
  onClearSelection,
  onDeleteEdge,
  onDeleteNode,
  onOpenPreview,
  onRunBranch,
  onRunNode,
  onSetError,
  onUpdateNode,
  onUploadAsset,
  readNodeText,
  runAffordance,
}: {
  activeTab: WorkflowInspectorTab;
  graph: WorkflowCanvasGraph;
  node: WorkflowCanvasNode;
  onCreditsUpdate?: (remainingCredits: number | null) => void;
  onClearSelection: () => void;
  onDeleteEdge: (edgeId: string) => void;
  onDeleteNode: () => void;
  onOpenPreview: (preview: PreviewMediaState) => void;
  onRunBranch: () => void;
  onRunNode: () => void;
  onSetError: (message: string | null) => void;
  onUpdateNode: (nodeId: string, updates: Partial<WorkflowNodeData>) => void;
  onUploadAsset: NodeEditorContentProps['onUploadAsset'];
  readNodeText: NodeEditorContentProps['readNodeText'];
  runAffordance: WorkflowRunAffordance | null;
}) {
  return (
    <>
      <InspectorHeader
        eyebrow="Node"
        title={node.data.title}
        description={`${getInspectorNodeTypeLabel(node.type as WorkflowNodeKind)} selected. Single click stays selection-first; Enter or double click moves you straight into Parameters.`}
        action={(
          <button
            type="button"
            aria-label="Clear selection"
            onClick={onClearSelection}
            className="rounded-full border border-white/10 bg-white/[0.03] p-2 text-zinc-300 transition hover:bg-white/[0.06] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {activeTab === 'parameters' ? (
          <div data-testid="dock-node-editor">
            <NodeEditorContent
              graph={graph}
              node={node}
              onCreditsUpdate={onCreditsUpdate}
              onDeleteEdge={onDeleteEdge}
              onDeleteNode={onDeleteNode}
              onOpenPreview={onOpenPreview}
              onSetError={onSetError}
              onUpdateNode={onUpdateNode}
              onUploadAsset={onUploadAsset}
              readNodeText={readNodeText}
            />
          </div>
        ) : activeTab === 'data' ? (
          <NodeDataPanel
            graph={graph}
            node={node}
            onOpenPreview={onOpenPreview}
          />
        ) : activeTab === 'runs' ? (
          <NodeRunsPanel
            node={node}
            onRunBranch={onRunBranch}
            onRunNode={onRunNode}
            runAffordance={runAffordance}
          />
        ) : (
          <NodeNotesPanel node={node} />
        )}
      </div>
    </>
  );
}

export function WorkflowCanvasInspector({
  activePanel,
  graph,
  nodePopupPosition,
  nodes,
  onCreditsUpdate,
  selectedEdge,
  selectedNode,
  runAffordance,
  onClearSelection,
  onDeleteEdge,
  onDeleteNode,
  onOpenPreview,
  onRunBranch,
  onRunNode,
  onSetError,
  onPanelChange,
  onUpdateNode,
  onUploadAsset,
}: WorkflowCanvasInspectorProps) {
  // The canvas as it is now, for a node's Enhance that answers after its panel closed. The inspector
  // stays mounted while the canvas is open, so the answer is weighed against the node's words as they
  // are then (re-review of PR 1133).
  const latestGraph = useRef(graph);
  useLayoutEffect(() => {
    latestGraph.current = graph;
  });
  const readNodeText = useCallback((nodeId: string) => {
    const found = latestGraph.current.nodes.find((candidate) => candidate.id === nodeId);
    return found ? (found.data as TextInputNodeData).text ?? '' : undefined;
  }, []);
  const hasNodeSelection = Boolean(selectedNode);
  const hasEdgeSelection = Boolean(selectedEdge);
  const nodePopup = hasNodeSelection && selectedNode && activePanel === 'parameters'
    ? (
      <NodeWorkspacePanel
        activeTab="parameters"
        graph={graph}
        node={selectedNode}
        onCreditsUpdate={onCreditsUpdate}
        onClearSelection={onClearSelection}
        onDeleteEdge={onDeleteEdge}
        onDeleteNode={onDeleteNode}
        onOpenPreview={onOpenPreview}
        onRunBranch={onRunBranch}
        onRunNode={onRunNode}
        onSetError={onSetError}
        onUpdateNode={onUpdateNode}
        onUploadAsset={onUploadAsset}
        readNodeText={readNodeText}
        runAffordance={runAffordance}
      />
    )
    : null;
  const edgePopup = hasEdgeSelection && selectedEdge && activePanel === 'connection'
      ? (
        <EdgeSummaryPanel
          edge={selectedEdge}
          nodes={nodes}
          onClearSelection={onClearSelection}
          onDeleteEdge={onDeleteEdge}
        />
      )
      : null;
  const positionedNodePopup = nodePopup && nodePopupPosition ? nodePopup : null;
  const shouldRenderEdgeMenu = hasEdgeSelection;

  if (!positionedNodePopup && !edgePopup && !shouldRenderEdgeMenu) {
    return null;
  }

  return (
    <div data-testid="workflow-canvas-inspector" className="pointer-events-none absolute inset-0 z-30">
      {(positionedNodePopup || edgePopup) && (
        <button
          type="button"
          aria-label="Close inspector popup"
          data-testid="workflow-inspector-backdrop"
          onClick={() => onPanelChange(null)}
          className="absolute inset-0 pointer-events-auto cursor-default bg-transparent"
        />
      )}

      {positionedNodePopup && nodePopupPosition && (
        <div
          data-testid="workflow-inspector-popup"
          className="pointer-events-auto absolute flex min-h-0 flex-col overflow-hidden rounded-3xl border border-white/10 bg-[#050505] shadow-[0_28px_120px_rgba(0,0,0,0.55)]"
          style={{
            left: nodePopupPosition.left,
            top: nodePopupPosition.top,
            width: nodePopupPosition.width,
            maxHeight: `calc(100% - ${Math.max(16, nodePopupPosition.top) + 16}px)`,
          }}
        >
          <div
            data-testid="workflow-inspector-caret"
            className="absolute bottom-[-10px] h-5 w-5 rotate-45 border-b border-r border-white/10 bg-[#050505]"
            style={{ left: nodePopupPosition.caretLeft - 10 }}
          />
          {positionedNodePopup}
        </div>
      )}

      {shouldRenderEdgeMenu && (
        <div className="absolute inset-y-4 right-4 flex items-start justify-end gap-3">
          {edgePopup && (
            <div
              data-testid="workflow-inspector-popup"
              className="pointer-events-auto flex max-h-full w-[420px] min-h-0 flex-col overflow-hidden rounded-3xl border border-white/10 bg-[#050505] shadow-[0_28px_120px_rgba(0,0,0,0.55)]"
            >
              {edgePopup}
            </div>
          )}

          <div
            data-testid="workflow-inspector-menu"
            className="pointer-events-auto flex min-w-[128px] flex-col gap-2 rounded-3xl border border-white/10 bg-black/88 p-2 shadow-[0_24px_80px_rgba(0,0,0,0.45)] backdrop-blur"
          >
            <button
              type="button"
              onClick={() => onPanelChange(activePanel === 'connection' ? null : 'connection')}
              className={`rounded-2xl border px-3 py-2 text-left text-sm transition ${
                activePanel === 'connection'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-100'
                  : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.06]'
              }`}
            >
              Connection
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
