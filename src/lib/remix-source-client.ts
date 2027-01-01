import { createElementId, type ImageElementDescriptor } from '@/lib/image-elements';
import type {
  RemixMediaAssetDescriptor,
  RemixResolvedAsset,
  RemixResolvedImageElement,
  RemixSourceBundle,
} from '@/lib/remix-source';
import {
  parseRemixInputSlots,
  type RemixInputSlot,
} from '../../ugc-mobile/lib/remix-input-slots/remix-input-slots';

export interface RemixElementSeed extends ImageElementDescriptor {
  previewUrl: string;
  providerUrl: string | null;
  source: 'remix';
}

export interface RestoredRemixAssetState {
  url: string;
  descriptor: RemixMediaAssetDescriptor;
}

/**
 * The run's references a remix can bring back, the first `limit` of those with a link: one
 * whose media could not be restored leaves its place to the next.
 */
export function createRemixElementSeeds(
  elements: RemixResolvedImageElement[],
  limit = elements.length
): RemixElementSeed[] {
  return elements
    .filter((element): element is RemixResolvedImageElement & { url: string } => typeof element.url === 'string' && element.url.length > 0)
    .slice(0, limit)
    .map((element) => ({
      id: element.id,
      displayName: element.displayName,
      handle: element.handle,
      previewUrl: element.url,
      providerUrl: element.url,
      storagePath: element.storagePath ?? null,
      sourceGenerationId: element.sourceGenerationId ?? null,
      source: 'remix',
    }));
}

/**
 * What a remix says when the model has room for fewer of the run's references of a kind than the
 * run used (`usable`), so only `restored` came back: the model's cap fell since the run, or what
 * the creator `added` while the remix loaded takes some of the room. Null when nothing was left out.
 */
export function getRemixRoomWarning({ modelName, limit, noun, usable, restored, added = 0 }: {
  modelName: string;
  limit: number;
  /** One reference of the kind: "reference image". */
  noun: string;
  usable: number;
  restored: number;
  added?: number;
}): string | null {
  if (usable <= restored) return null;
  const takes = `${modelName} takes up to ${limit} ${noun}${limit === 1 ? '' : 's'}`;
  return added > 0
    ? `${takes}, so with the ${added} you added, ${restored} of this run's ${usable} came back.`
    : `${takes}, so ${restored} of this run's ${usable} came back.`;
}

/**
 * What a remix says when its model now takes fewer reference images than the run used, as
 * Nano Banana 2 (14 to 10) and MiniMax H3 (9 to 5) did on 2026-10-20, or when the pictures the
 * creator `added` while it loaded leave less room. The first that fit come back
 * (`createRemixElementSeeds`); the rest were dropped without a word before. Null when nothing
 * was left out.
 */
export function getRemixReferenceCapWarning(
  elements: RemixResolvedImageElement[],
  limit: number,
  modelName: string,
  added = 0,
): string | null {
  const usable = elements.filter((element) => typeof element.url === 'string' && element.url.length > 0).length;
  const restored = createRemixElementSeeds(elements, Math.max(0, limit - added)).length;
  return getRemixRoomWarning({ modelName, limit, noun: 'reference image', usable, restored, added });
}

/**
 * Two remix notices, one after the other (a restore problem and a model cap, in the order
 * they were found), each said once.
 */
export function joinRemixRestoreWarnings(current: string | null, next: string | null): string | null {
  if (!next || current?.includes(next)) return current;
  return current ? `${current} ${next}` : next;
}

export function createRestoredRemixAssetState(
  asset: RemixResolvedAsset | null
): RestoredRemixAssetState | null {
  if (!asset?.url) {
    return null;
  }

  return {
    url: asset.url,
    descriptor: {
      kind: asset.kind,
      label: asset.label ?? null,
      storagePath: asset.storagePath ?? null,
      sourceGenerationId: asset.sourceGenerationId ?? null,
    },
  };
}

/**
 * Which entry of a remix's list of prepared Seedance clips (`seedanceAssets.videos` of its settings)
 * is the one of the clip at `index` of its answer, or -1 where none is known to be. The owner's
 * settings hold the run's own list, an entry for each clip it was sent, so the clip's place in the
 * run finds it: the answer leaves out a clip that was never kept, and by its place in the answer the
 * next clip went out as the lost one's asset (PR 1142's review). A clip of theirs whose place the run
 * does not say (`referenceVideoRunPlaces`) goes out by its own link instead: the provider may refuse
 * it, which is better than another file in a paid run. Anyone else's list was cut to the clips they
 * are handed, in the answer's order (`preparedSeedanceAssetIdsFor`).
 */
export function remixClipAssetIndex(
  bundle: Pick<RemixSourceBundle, 'inputMedia'>,
  clip: Pick<RemixResolvedAsset, 'runPlace'>,
  index: number,
): number {
  // The kept rows go to the run's owner alone.
  const isOwners = bundle.inputMedia !== undefined;
  return isOwners ? clip.runPlace ?? -1 : index;
}

export function getRemixResultReferenceLabel(title: string): string {
  const trimmedTitle = title.trim();
  return `Original result${trimmedTitle ? ` · ${trimmedTitle}` : ''}`;
}

/**
 * Whether a reference is the remix's original result as "Use as reference" adds it, in any of
 * the creators: kept by its link under the creation it came from, never a file of the creator's
 * own (a Replace puts their upload in its place). Not by its name, which the image creator's
 * tiles rename in place, nor by its link, which is signed anew.
 */
export function isRemixResultReference(
  reference: { sourceGenerationId?: string | null; storagePath?: string | null } | null | undefined,
  generationId: string | null | undefined,
): boolean {
  return Boolean(generationId && reference?.sourceGenerationId === generationId && !reference.storagePath);
}

/**
 * The original's result as a reference picture, drawn and sent by `resultUrl`: the bundle's own
 * link, or one renewed for it once that link's hour is up (`useRemixLinkRenewal`).
 */
export function createRemixResultReferenceElement(
  bundle: RemixSourceBundle,
  resultUrl: string | null = bundle.result?.url ?? null,
): RemixElementSeed | null {
  if (bundle.result?.mediaType !== 'image' || !resultUrl) {
    return null;
  }

  return {
    id: createElementId(),
    displayName: getRemixResultReferenceLabel(bundle.generation.title),
    handle: '@original_result',
    previewUrl: resultUrl,
    providerUrl: resultUrl,
    storagePath: null,
    sourceGenerationId: bundle.generation.id,
    source: 'remix',
  };
}

/**
 * What a remix says when some of the run's media could not be brought back, and when its read failed
 * (`useRemixSourceRead`), where the notice offers Try again.
 */
export const REMIX_RESTORE_WARNING =
  'Some source media could not be restored automatically, so you may need to re-add a few references.';

/**
 * The remix's original as `/api/remix-source` answers its reader, the account `accessToken` is a
 * session of: the run's prompt, settings and media (the owner's own inputs, or the post's shared
 * ones). Throws on a refusal (a revoked session, a 429, a 5xx) and on a failed network. Only
 * `readRemixSource` calls it, which picks the session a remix page reads with, for the form's one
 * read and the renewal of its links (`remix-source-read-guard.test.ts`). `signal`, where given, aborts
 * the request.
 */
export async function fetchRemixSource(
  remix: { id: string; postId: string | null },
  accessToken: string,
  signal?: AbortSignal,
): Promise<RemixSourceBundle> {
  const params = new URLSearchParams({ id: remix.id });
  if (remix.postId) params.set('postId', remix.postId);
  const response = await fetch(`/api/remix-source?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    ...(signal ? { signal } : {}),
  });
  const data = await response.json().catch(() => null) as RemixSourceBundle & { error?: string; code?: unknown } | null;
  if (!response.ok || !data) {
    // With its status, which tells a refusal of the remix from one a later read can get past, and
    // the server's code where it sent one (`REMIX_UNLOCK_REQUIRED`: the remix is behind a recipe).
    throw Object.assign(new Error(data?.error || 'Failed to load remix data'), {
      status: response.status,
      code: typeof data?.code === 'string' ? data.code : null,
    });
  }
  return data;
}

/**
 * The post a remix's run start names (`sourcePostId`): the post the creator page was opened from,
 * its URL's `remixPost`, sent beside the creation (`sourceGenerationId`) and never without one.
 * A creation shared by link is a source only to a start that names the post it is shared by now
 * (`source-generation.ts`), so the link is the key at Generate as it is at Remix. A remix of the
 * caller's own creation, opened from Studio, has no post to name and needs none.
 */
export function remixSourcePostField(
  remixId: string | null | undefined,
  remixPostId: string | null | undefined,
): { sourcePostId?: string } {
  return remixId && remixPostId ? { sourcePostId: remixPostId } : {};
}

export function getRemixRestoreWarning(issues: string[]): string | null {
  if (issues.length === 0) {
    return null;
  }

  return REMIX_RESTORE_WARNING;
}

/**
 * The remix notice's words: where the settings came from, then what could not be restored. The
 * inputs the creator kept to themselves are no restore failure: their empty boxes have a notice of
 * their own (`StudioRemixSlotsNotice`, `remixInputSlotsNotice`), which the remixer can put away for
 * the rest of the remix while this one, with the original and Use as reference, stays.
 */
export function getRemixNoticeDescription(title: string | null, restoreWarning: string | null): string {
  return [
    `Settings pre-filled from ${title ? `"${title}"` : 'the original creation'}.`,
    restoreWarning,
  ].filter(Boolean).join(' ');
}

/**
 * The inputs a remix is not given, as empty slots for the remixer's own (owner, 2026-11-03):
 * what the bundle names, anything malformed left out. A creator keeps them beside its form
 * and never persists, prices or sends them; a slot leaves the list once its box is filled.
 */
export function readRemixInputSlots(bundle: Pick<RemixSourceBundle, 'inputSlots'>): RemixInputSlot[] {
  return parseRemixInputSlots(bundle.inputSlots);
}

/** The slots once `slotId`'s box is filled. */
export function withoutRemixInputSlot(slots: readonly RemixInputSlot[], slotId: string): RemixInputSlot[] {
  return slots.filter((slot) => slot.id !== slotId);
}

/**
 * The side the video creator's inputs open on for a remix's slots: References where a picture,
 * clip or track waits there (which, on a model that keeps its start image beside its references,
 * shows a start frame's box too), Frames where only a frame's box does, else null, for the
 * bundle's own side. Kling 3.0's clips are named video elements beside either side, so they
 * choose none (`clipsBesideSides`), and a clip the prompt names by its handle has no place on a model
 * whose clips take none (`clipsTakeHandles`, as `remixInputSlotPlaced` reads it), so it chooses none there.
 */
export function remixSlotsInputSide(
  slots: readonly Pick<RemixInputSlot, 'role' | 'handle'>[],
  { clipsBesideSides, clipsTakeHandles }: { clipsBesideSides: boolean; clipsTakeHandles: boolean },
): 'frames' | 'references' | null {
  const onReferences = slots.some((slot) => (
    slot.role === 'reference_image'
    || slot.role === 'reference_audio'
    || (slot.role === 'reference_video' && !clipsBesideSides && (clipsTakeHandles || !slot.handle))
  ));
  if (onReferences) return 'references';
  return slots.some((slot) => slot.role === 'start_frame' || slot.role === 'end_frame') ? 'frames' : null;
}
