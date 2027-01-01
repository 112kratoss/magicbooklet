import { getVideoReferenceSupport } from '@/lib/client-generation-models';
import { VIDEO_RUN_DURATION_CAPS } from '@/lib/video-run-duration-caps';
import { getWorkflowVideoStepInputSides, isSeedance2VideoModel, type VideoGenerateNodeData } from '@/lib/workflow-canvas';

/** The asset slots a shot names: its two frames, and what it refers to. */
export type AssistantShotSlots = {
  startSlotKey: string | null;
  endSlotKey: string | null;
  referenceImageSlotKeys: readonly string[];
  referenceVideoSlotKeys: readonly string[];
  referenceAudioSlotKeys: readonly string[];
};

export type AssistantVideoInput = {
  /** The slot connected; null is the shot's own still. */
  slotKey: string | null;
  targetHandle: 'start-frame' | 'end-frame' | 'image-reference' | 'reference-video' | 'reference-audio';
};

/** Models that refuse a reference track with no picture or clip beside it, as their quote does. */
const TRACK_NEEDS_A_PICTURE: ReadonlySet<string> = new Set(['minimax-h3', 'wan-2.7']);

/**
 * What the assistant connects to a shot's video step. A run is made from frames or from
 * references (`getWorkflowVideoStepInputSides`), so the step takes one side and as much of the
 * shot as the model has room for there, the start frame before any other picture:
 *
 * - a start and an end frame stay a pair on a model that takes one, whatever else the shot names;
 * - otherwise references, once the shot has one the model takes, its frames among its pictures;
 * - otherwise frames. The shot's still, made from its pictures, starts a clip whose own pictures
 *   have no place on the step, or on a model that never runs from text alone.
 *
 * The Seedance 2 family gets everything as references, as it did before the canvas drew its frames.
 */
export function assistantVideoInputs(
  step: Pick<VideoGenerateNodeData, 'model' | 'mode'>,
  shot: AssistantShotSlots,
): { inputs: AssistantVideoInput[]; mostSeconds: number | null } {
  const { frames, references } = getWorkflowVideoStepInputSides({ ...step, isMultiShot: false });
  const { startSlotKey: start, endSlotKey: end } = shot;
  const pictures = [...new Set([start, ...shot.referenceImageSlotKeys, end])].filter((key): key is string => Boolean(key));
  // The tracks and clips have their places first: there are few, and a picture more or less changes the run least.
  const media = references ? getVideoReferenceSupport(step.model) : { videos: 0, audios: 0 };
  let room = references?.budget?.max ?? Infinity;
  /** The first of these the model has a place for, each once. */
  const placed = (keys: readonly string[], most: number, weight = 0) => {
    const kept = [...new Set(keys)].slice(0, weight > 0 ? Math.min(most, Math.floor(room / weight)) : most);
    room -= kept.length * weight;
    return kept;
  };
  const tracks = placed(shot.referenceAudioSlotKeys, media.audios, references?.budget?.weights.tracks);
  const clips = placed(shot.referenceVideoSlotKeys, media.videos, references?.budget?.weights.clips);
  const caps = VIDEO_RUN_DURATION_CAPS[step.model];

  const keepsPair = Boolean(start && end && frames?.end) && !isSeedance2VideoModel(step.model);
  const refersTo = shot.referenceImageSlotKeys.length + clips.length + tracks.length > 0;
  const needsReferences = !frames || isSeedance2VideoModel(step.model) || refersTo || Boolean(end && !frames.end);
  if (references && !keepsPair && needsReferences && pictures.length + clips.length + tracks.length > 0) {
    const ownStart = references.keepsStart ? start : null;
    const referred: Array<string | null> = placed(pictures.filter((key) => key !== ownStart), references.pictures, references.budget?.weights.pictures);
    if (referred.length + clips.length === 0 && TRACK_NEEDS_A_PICTURE.has(step.model)) referred.push(null);
    return {
      inputs: [
        ...(ownStart ? [{ slotKey: ownStart, targetHandle: 'start-frame' as const }] : []),
        ...referred.map((slotKey) => ({ slotKey, targetHandle: 'image-reference' as const })),
        ...clips.map((slotKey) => ({ slotKey, targetHandle: 'reference-video' as const })),
        ...tracks.map((slotKey) => ({ slotKey, targetHandle: 'reference-audio' as const })),
      ],
      mostSeconds: caps?.references ?? null,
    };
  }

  if (!frames) return { inputs: [], mostSeconds: null };
  const opening = start ?? shot.referenceImageSlotKeys[0] ?? null;
  const closing = frames.end ? end : null;
  const inputs: AssistantVideoInput[] = [];
  if (opening || pictures.length > 0 || frames.startRequired) inputs.push({ slotKey: opening, targetHandle: 'start-frame' });
  if (closing) inputs.push({ slotKey: closing, targetHandle: 'end-frame' });
  return { inputs, mostSeconds: closing ? caps?.framePair ?? null : null };
}
