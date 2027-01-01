import type { AppCreatorOpening } from '@/lib/app-creator-opening/app-creator-opening';
import { motionSettingsSummary, videoRunShortSummary, videoSettingsSummary } from '@/lib/creator-settings-summary/creator-settings-summary';
import type { GenerationModelDescriptor } from '@/lib/generation-model-catalog';
import { multiShotTotalDuration } from '@/lib/generation-model-draft';
import { getMotionDuration, type CreationDraft, type MotionCreationDraft, type VideoCreationDraft } from '@/lib/media-creation-view-model';

type SummaryModel = Pick<GenerationModelDescriptor, 'controls'>;

/** The label the model gives the draft's mode, which may name a resolution, else the mode's own value. */
function videoModeLabel(draft: VideoCreationDraft, model: SummaryModel | null): string {
  const modeControl = model?.controls.find((control) => control.key === 'mode' && control.type === 'choice');
  return modeControl?.type === 'choice'
    ? modeControl.options.find((option) => option.value === draft.mode)?.label ?? draft.mode
    : draft.mode;
}

function videoRunSeconds(draft: VideoCreationDraft): number {
  return draft.isMultiShot ? multiShotTotalDuration(draft.multiPrompts) : draft.duration;
}

/**
 * The video and motion bars' summary; the image bar builds its own from the image draft's fields.
 * The words are the web creators' as well (`creator-settings-summary/`): this only reads the draft
 * and its model into them. Until the model's descriptor is in, `opening` is the app's opening for a
 * draft on its model, whose published settings say what the descriptor would.
 */
export function creatorParameterSummary(
  draft: VideoCreationDraft | MotionCreationDraft,
  model: SummaryModel | null,
  opening: Pick<AppCreatorOpening, 'settings'> | null = null,
): string {
  if (draft.tool === 'video') {
    const switchesSound = model
      ? model.controls.some((control) => control.key === 'sound' && control.type === 'boolean')
      : typeof opening?.settings.sound === 'boolean';
    return videoSettingsSummary({
      modeLabel: videoModeLabel(draft, model),
      resolution: draft.resolution,
      aspectRatio: draft.aspectRatio,
      durationSeconds: videoRunSeconds(draft),
      // Said only where the model has sound to switch, as the web chip says it.
      sound: switchesSound ? draft.sound : null,
    });
  }
  return motionSettingsSummary({
    quality: draft.mode,
    referenceSeconds: draft.referenceVideo ? getMotionDuration(draft) : null,
  });
}

/**
 * The settings a model row's price is for: a video's resolution and length ("480P · 5s"), a
 * picture's resolution, a motion run's quality and length.
 */
export function creatorRunShortSummary(draft: CreationDraft, model: SummaryModel): string {
  if (draft.tool === 'image') return draft.resolution.toUpperCase();
  if (draft.tool === 'motion') return creatorParameterSummary(draft, model);
  return videoRunShortSummary({
    modeLabel: videoModeLabel(draft, model),
    resolution: draft.resolution,
    durationSeconds: videoRunSeconds(draft),
  });
}
