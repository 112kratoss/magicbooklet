/**
 * The pictures a clip was filmed with, and sending them along when it is filmed again or gone on from, so
 * that people, clothes and places stay the same. Pure: the page reads what was kept (the reader Recreate
 * uses) and hands it here.
 *
 * Most models take references or a first picture, never both. For those the last picture of the shot goes
 * as one more reference with a name, and the words say that the clip begins on it.
 */
import { catalogConditionsMatch } from '../../ugc-mobile/lib/model-catalog/protocol';
import type { CatalogPrimitive, GenerationModelDescriptor } from './generation-model-catalog';
import { extractPromptHandles } from './image-elements';
import type { RemixSourceBundle } from './remix-source';

/** A picture that is stored already. The server signs it anew from where it is stored, so the link may be an old one. */
export interface FilmStored {
  url: string;
  storagePath: string | null;
  sourceGenerationId: string | null;
}

/** One picture a clip was filmed with. `handle` is what its words call it by. */
export interface FilmReference extends FilmStored {
  id: string;
  name: string;
  handle: string;
  /** What Seedance calls it, where it was prepared for that: a person's picture is not taken otherwise. */
  assetId?: string;
}

/** What is known of how a clip was filmed. */
export interface FilmKept {
  model: string;
  references: FilmReference[];
  /** It went by pictures, whether or not they are still there. */
  byPictures: boolean;
  /** The picture it began on, also beside them for the models that take one there. */
  start: FilmStored | null;
  /** It began on a picture that cannot be had any more, or may have. Its shape is that picture's, whatever its settings say. */
  startLost: false | 'maybe' | 'surely';
  /** Clips, tracks and named people it was filmed with as well: they are not sent from here, and that is said. */
  others: number;
  /** Pictures that are not there any more, or were never kept. */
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
/** After what somebody wrote, never before it: a clip is named by its first words. */
const TOLD_LAST = `\n\n${FILM_BEGINS_ON}`;

export const filmWordsTold = (words: string): string => `${words}${TOLD_LAST}`;

/** What somebody wrote of a prompt that was sent from here. `toldLast`: the rest was said for them. */
export const filmWordsOf = (prompt: string): { words: string; toldLast: boolean } => (
  prompt.endsWith(TOLD_LAST) ? { words: prompt.slice(0, -TOLD_LAST.length), toldLast: true } : { words: prompt, toldLast: false }
);

/** The names in some words that nothing goes by: the site refuses a run that has one. */
export function filmNamesMissing(words: string, going: readonly Pick<FilmReference, 'handle'>[]): string[] {
  const named = new Set(going.map(({ handle }) => handle));
  return extractPromptHandles(words).filter((handle) => !named.has(handle));
}

/**
 * What each of its pictures was prepared as, by its place among them, or nothing where none was. With one
 * of them missing the places do not match any more, and one person's picture would go as another's.
 */
function preparedOf(settings: Record<string, unknown>, pictures: number): Array<string | undefined> {
  const images = (settings.seedanceAssets as { images?: unknown } | null | undefined)?.images;
  return (Array.isArray(images) && images.length === pictures ? images : []).map((image: { assetId?: unknown; status?: unknown } | null) => (
    typeof image?.assetId === 'string' && image.assetId.trim() !== '' && image.status === 'active' ? image.assetId.trim() : undefined
  ));
}

export function filmKept({ generation, inputs: { video }, workflowSettings, restoreIssues }: RemixSourceBundle): FilmKept {
  // The mode is no guide to them: a run with a clip or a sound beside its pictures reads as one from frames.
  const kept = video?.elements ?? [];
  const notKept = restoreIssues.includes('input-media-not-kept:image');
  const prepared = notKept ? [] : preparedOf(workflowSettings, kept.length);
  const references = kept.flatMap(({ id, displayName, handle, url, storagePath, sourceGenerationId }, at) => (
    url ? [{ id, name: displayName, handle, url, storagePath: storagePath ?? null, sourceGenerationId: sourceGenerationId ?? null, ...(prepared[at] ? { assetId: prepared[at] } : {}) }] : []
  ));
  const { url, storagePath = null, sourceGenerationId = null } = video?.startFrame ?? { url: null };
  const mode = workflowSettings.referenceMode;
  const byPictures = kept.length > 0 || (mode !== undefined && mode !== 'frames');
  return {
    model: generation.model,
    references,
    byPictures,
    start: url ? { url, storagePath, sourceGenerationId } : null,
    startLost: url ? false : restoreIssues.includes('video-start-frame') ? 'surely' : notKept && 'maybe',
    others: (video?.referenceVideos?.length ?? 0) + (video?.referenceAudios?.length ?? 0) + (video?.subjects?.length ?? 0),
    lost: kept.length - references.length + (byPictures && notKept ? 1 : 0),
    settings: Object.fromEntries(Object.entries(workflowSettings).filter((entry): entry is [string, CatalogPrimitive] => ['string', 'number', 'boolean'].includes(typeof entry[1]))),
  };
}

/** What a model does with pictures when it is asked with these settings, or null where it takes none then. */
export function filmReferenceRoom({ inputModes }: GenerationModelDescriptor, settings: Readonly<Record<string, CatalogPrimitive>>): FilmReferenceRoom | null {
  const mode = (inputModes ?? []).find(({ conditions, slots }) => (
    slots.some(({ key }) => key === 'imageReferences') && catalogConditionsMatch(conditions, { ...settings, referenceMode: 'elements' })
  ));
  const most = mode?.slots.find(({ key }) => key === 'imageReferences')?.max ?? 0;
  return most > 0 ? { most, keepsStart: Boolean(mode?.slots.some(({ role }) => role === 'startFrame')) } : null;
}

/** Those a new shot could go by. One that was itself gone on from another has that one's last picture among its own. */
export const filmReferencesFor = (kind: 'take' | 'next', references: readonly FilmReference[]): FilmReference[] => (
  references.filter(({ handle }) => kind === 'take' || handle !== FILM_LAST_PICTURE)
);

/** Those of the pictures that go: as many as the model takes, one place being the last picture's where it must go among them. */
export const filmReferencesSent = (room: FilmReferenceRoom, kind: 'take' | 'next', references: readonly FilmReference[]): FilmReference[] => (
  filmReferencesFor(kind, references).slice(0, kind === 'take' || room.keepsStart ? room.most : room.most - 1)
);
