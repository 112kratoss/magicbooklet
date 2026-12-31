/**
 * The pictures a clip was filmed with, and sending them along when it is filmed again or gone on from, so
 * that people, clothes and places stay the same. Pure: the page reads what was kept (the reader Recreate
 * uses) and hands it here.
 *
 * Most models take references or a first picture, never both. For those the last picture of the shot goes
 * as one more reference with a name, and the words say that the clip begins on it.
 */
import type { CatalogPrimitive, GenerationModelDescriptor } from './generation-model-catalog';
import type { RemixSourceBundle } from './remix-source';

/** One picture a clip was filmed with. `handle` is what its words call it by. */
export interface FilmReference {
  id: string;
  name: string;
  handle: string;
  url: string;
  storagePath: string | null;
  sourceGenerationId: string | null;
}

/** What is known of how a clip was filmed. */
export interface FilmKept {
  model: string;
  references: FilmReference[];
  /** Clips, tracks and named people it was filmed with as well: they are not sent from here, and that is said. */
  others: number;
  /** Pictures that are not there any more. */
  lost: number;
  settings: Record<string, CatalogPrimitive>;
}

/** What a model does with pictures to go by. */
export interface FilmReferenceRoom {
  most: number;
  /** It takes the picture a clip begins on beside them. */
  keepsStart: boolean;
}

/** The name the last picture of the shot before goes by, where it cannot go as the first one. */
export const FILM_LAST_PICTURE = '@last_picture';
export const FILM_BEGINS_ON = `The clip begins exactly on ${FILM_LAST_PICTURE}: the same framing, the same people where they stand, the same light. It goes on from there without a cut.`;

export function filmKept({ generation, inputs: { video }, workflowSettings }: RemixSourceBundle): FilmKept {
  const kept = video?.referenceMode === 'elements' ? video.elements : [];
  const references = kept.flatMap(({ id, displayName, handle, url, storagePath, sourceGenerationId }) => (
    url ? [{ id, name: displayName, handle, url, storagePath: storagePath ?? null, sourceGenerationId: sourceGenerationId ?? null }] : []
  ));
  return {
    model: generation.model,
    references,
    others: (video?.referenceVideos?.length ?? 0) + (video?.referenceAudios?.length ?? 0) + (video?.subjects?.length ?? 0),
    lost: kept.length - references.length,
    settings: Object.fromEntries(Object.entries(workflowSettings).filter((entry): entry is [string, CatalogPrimitive] => ['string', 'number', 'boolean'].includes(typeof entry[1]))),
  };
}

export function filmReferenceRoom({ inputModes }: GenerationModelDescriptor): FilmReferenceRoom | null {
  const mode = (inputModes ?? []).find(({ conditions, slots }) => (
    slots.some(({ key }) => key === 'imageReferences') && (conditions ?? []).every((condition) => condition.source === 'setting' && condition.key === 'referenceMode' && condition.value === 'elements')
  ));
  const most = mode?.slots.find(({ key }) => key === 'imageReferences')?.max ?? 0;
  return most > 0 ? { most, keepsStart: Boolean(mode?.slots.some(({ role }) => role === 'startFrame')) } : null;
}

/** Those of the pictures that go: as many as the model takes, one place being the last picture's where it must go among them. */
export function filmReferencesSent(room: FilmReferenceRoom, kind: 'take' | 'next', references: readonly FilmReference[]): FilmReference[] {
  if (kind === 'take') return references.slice(0, room.most);
  // A shot that was itself gone on from one before has that one's last picture among its own.
  return references.filter(({ handle }) => handle !== FILM_LAST_PICTURE).slice(0, room.keepsStart ? room.most : room.most - 1);
}
