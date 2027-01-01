// Which models Deliver offers and what each asks of a clip, read off the catalog's descriptors:
// the lengths a run can have, the shapes, and the clip slot with its longest and shortest clip. No
// descriptor says that a run with a clip may stop short of the model's own lengths, so where one
// does comes from video-run-duration-caps.ts. layout-handoff-models.test.ts starts what is offered.
// A model is offered when the catalog lists it as a video model with a plain reference-clip slot
// and the layout lines have words for it (layout-reference.ts), so a model the catalog adds,
// changes or withdraws is added, changed or withdrawn here by the release alone. Fetched with
// Deliver's panel: the studio's own chunk never reads the catalog.
import { catalogVideoEntryFields } from './catalog-video-entry';
import { videoLengthOptions, type VideoModelId } from './client-generation-models';
import { getVideoInputAffordances } from './generation-model-affordances';
import type { GenerationModelDescriptor } from './generation-model-catalog';
import { layoutClipModels, type LayoutClipModel, type LayoutClipModelFacts } from './layout-deliver-models';
import { VIDEO_RUN_DURATION_CAPS } from './video-run-duration-caps';

/** What one video model's descriptor publishes of the clip a layout would be. */
export function layoutClipModelFacts(descriptor: GenerationModelDescriptor): LayoutClipModelFacts {
  const entry = catalogVideoEntryFields(descriptor);
  // Clips are counted for the mode that holds references, as the video creator counts them.
  const affordances = getVideoInputAffordances(descriptor, descriptor.id as VideoModelId, { referenceMode: 'elements' });
  const longestWithClip = VIDEO_RUN_DURATION_CAPS[descriptor.id as VideoModelId]?.references ?? Infinity;
  return {
    id: descriptor.id,
    name: descriptor.displayName,
    runLengths: videoLengthOptions(entry.singleShotDurationRange ?? null, entry.durations).filter((seconds) => seconds <= longestWithClip),
    aspects: entry.aspectRatios,
    maxClips: affordances.referenceVideos.max,
    maxClipSeconds: affordances.referenceVideos.maxDurationSeconds,
    minClipSeconds: affordances.minimumLengths.get('videoReferences')?.minDurationSeconds ?? null,
  };
}

/** The models to offer out of the catalog's descriptors, the documented one first. */
export function layoutClipModelsFromCatalog(descriptors: readonly GenerationModelDescriptor[]): LayoutClipModel[] {
  return layoutClipModels(descriptors.filter((descriptor) => descriptor.kind === 'video').map(layoutClipModelFacts));
}
