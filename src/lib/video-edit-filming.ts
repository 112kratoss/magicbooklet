/**
 * What an edit asks a video model for: a shot again, what comes after the last one, or the part
 * between two. Pure: the page takes the pictures, uploads them and sends what this makes.
 *
 * Every one of them starts on a picture of the film as it is seen, so the cut to it holds. Which
 * models can do that is read from the site's own list, so a model added there is here the same day.
 */
import { isSeedance2VideoModelId } from '../../ugc-mobile/lib/model-catalog/seedance-assets';
import type { CatalogGenerationRequestPayload } from './generation-model-adapters';
import type { CatalogPrimitive, GenerationModelDescriptor } from './generation-model-catalog';
import { lean } from './video-edit-change';
import { VIDEO_EDIT_ASPECTS, VIDEO_EDIT_CUT, forwards, type VideoEditAspect, type VideoEditDoc, type VideoEditShot } from './video-edit-doc';
import { nearestAspect } from './video-edit-frame';
import { FILM_LAST_PICTURE, filmNamesMissing, filmReferenceRoom, filmReferencesSent, filmWordsTold, type FilmReference, type FilmReferenceRoom, type FilmStored } from './video-edit-film-references';
import { makeShot, type FilmSkip } from './video-edit-ops';

/** `take`: a shot again, from its first picture. `next`: what comes after one, from its last. `gap`: from one shot's last to the next one's first. */
export type FilmKind = 'take' | 'next' | 'gap';

export interface FilmModel {
  id: string;
  name: string;
  /** Whole seconds it films, shortest first. */
  lengths: number[];
  qualities: Array<{ value: string; label: string }>;
  quality: string;
  takesEnd: boolean;
  /** It films from words alone as well. */
  needsNoPicture: boolean;
  descriptor: GenerationModelDescriptor;
}

/** What an edit starts on: the model the drawings of it were approved with. */
export const FILM_MODEL_FIRST = 'kling-4.5-preview';

type Control = GenerationModelDescriptor['controls'][number];
const controlOf = (descriptor: GenerationModelDescriptor, key: string): Control | undefined => descriptor.controls.find((control) => control.key === key);

function lengthsOf(control: Control | undefined): number[] {
  if (!control) return [];
  if (control.type === 'choice') return control.options.map(({ value }) => Number(value)).filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  if (control.type !== 'integer') return [];
  const lengths: number[] = [];
  for (let at = control.min; at <= control.max; at += Math.max(1, control.step)) lengths.push(at);
  return lengths;
}

/** The models that can film this, in the order the site lists them. */
export function filmModels(models: readonly GenerationModelDescriptor[], kind: FilmKind): FilmModel[] {
  return models.flatMap((descriptor) => {
    if (descriptor.kind !== 'video' || !descriptor.inputs.startFrame || (kind === 'gap' && !descriptor.inputs.endFrame)) return [];
    const lengths = lengthsOf(controlOf(descriptor, 'duration'));
    if (lengths.length === 0) return [];
    const quality = controlOf(descriptor, 'resolution') ?? controlOf(descriptor, 'mode');
    // A preview is a draft to be finished elsewhere: in a film it would stay one.
    const qualities = quality?.type === 'choice' ? quality.options.filter(({ value }) => value !== 'preview').map(({ value, label }) => ({ value, label })) : [];
    return [{
      id: descriptor.id,
      name: descriptor.displayName,
      lengths,
      qualities,
      quality: quality?.type === 'choice' && qualities.some(({ value }) => value === quality.defaultValue) ? String(quality.defaultValue) : qualities[0]?.value ?? '',
      takesEnd: Boolean(descriptor.inputs.endFrame),
      needsNoPicture: !(descriptor.inputModes ?? []).some((mode) => mode.slots.some((slot) => slot.role === 'startFrame' && slot.min > 0)),
      descriptor,
    }];
  });
}

export const nearestLength = (model: FilmModel, seconds: number): number => (
  model.lengths.reduce((best, length) => (Math.abs(length - seconds) < Math.abs(best - seconds) ? length : best))
);

/** A take is a whole number of seconds and a clip is not: this much less is the same length. */
const SAME_LENGTH_S = 0.5;
/** A clip with no more than this trimmed off it is as good as used whole. */
const TRIMMED_S = 1;

/**
 * What has to be said of a take of this length beside its price. `shorter`: it ends before the part of the
 * clip that the shot uses does, and that part is what `chooseTake` keeps. `whole`: all of the clip is filmed
 * again, since its words and its first picture are the clip's, where the shot uses only some of it.
 */
export function takeNote({ in: from, out, long }: Pick<VideoEditShot, 'in' | 'out' | 'long'>, takeSeconds: number): 'shorter' | 'whole' | null {
  if (out - takeSeconds > SAME_LENGTH_S) return 'shorter';
  return long - (out - from) > TRIMMED_S && long - takeSeconds <= SAME_LENGTH_S ? 'whole' : null;
}

/** A choice by its name, however it is spelled: one model's 1080p is another's 1080P. */
const choiceOf = <T extends { value: unknown }>(choices: readonly T[], value: unknown): T | undefined => (
  choices.find((choice) => choice.value === value) ?? choices.find((choice) => String(choice.value).toLowerCase() === String(value).toLowerCase())
);

/** A setting a clip was filmed with, as its model takes it now, or null where it takes that no more. */
function settingNow(control: Control | undefined, value: string | number | boolean | undefined): string | number | boolean | null {
  if (!control || value === undefined) return null;
  if (control.type === 'choice') return choiceOf(control.options, value)?.value ?? null;
  if (control.type === 'boolean') return typeof value === 'boolean' ? value : null;
  return control.type === 'integer' && typeof value === 'number' && Number.isInteger(value) && value >= control.min && value <= control.max ? value : null;
}

/** The quality asked for, by this model's own name for it, or undefined where it films in none like that. */
export const qualityOf = (model: FilmModel, wanted: unknown): string | undefined => choiceOf(model.qualities, wanted)?.value;

/** The quality a clip has, where the model still films it. Some keep a resolution beside the mode it came from. */
export const qualityKept = (model: FilmModel, settings: FilmAsk['settings']): string => qualityOf(model, settings?.resolution) ?? qualityOf(model, settings?.mode) ?? model.quality;

const SIDES = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/u;
/** The shape of the film that is nearest to one written as its two sides, or null for anything else. */
export function aspectOfSides(written: unknown): VideoEditAspect | null {
  const sides = typeof written === 'string' ? SIDES.exec(written) : null;
  return sides ? nearestAspect({ width: Number(sides[1]), height: Number(sides[2]) }) : null;
}

/** The shape a model films in that is nearest to the film's. */
function shapeOf(descriptor: GenerationModelDescriptor, aspect: VideoEditAspect): string | null {
  const control = controlOf(descriptor, 'aspectRatio');
  if (control?.type !== 'choice') return null;
  if (control.options.some(({ value }) => value === aspect)) return aspect;
  const wanted = Math.log(VIDEO_EDIT_ASPECTS[aspect]);
  let best: { value: string; away: number } | null = null;
  for (const { value } of control.options) {
    const parts = SIDES.exec(value);
    if (!parts) continue;
    const away = Math.abs(Math.log(Number(parts[1]) / Number(parts[2])) - wanted);
    if (!best || away < best.away) best = { value, away };
  }
  return best?.value ?? String(control.defaultValue);
}

export interface FilmAsk {
  kind: FilmKind;
  model: FilmModel;
  revision: string;
  words: string;
  seconds: number;
  quality: string;
  aspect: VideoEditAspect;
  /** False for a take filmed from its words alone, or from what the clip was filmed with. */
  fromPicture: boolean;
  /** The pictures the clip was filmed with, where they go along. Never for a gap, which goes from one picture to another. */
  references?: readonly FilmReference[];
  /** The picture the clip began on beside them, for a take by a model that keeps one there. */
  start?: FilmStored | null;
  /** How the clip was filmed, for a take by the same model: what the form does not ask is as it was. */
  settings?: Readonly<Record<string, string | number | boolean>>;
  /** The creation this is made from, as Recreate names it: a remix stays one, with its credit and its terms. */
  from?: string | null;
}

/** An uploaded picture. Before it is uploaded a run is priced with none of this: a price counts inputs by their kind. */
export interface FilmPicture {
  url: string;
  storagePath: string;
}

/** All that is set for a run, but for what it goes by. */
function filmSettings({ model, settings: kept = {}, seconds, quality, aspect }: Pick<FilmAsk, 'model' | 'settings' | 'seconds' | 'quality' | 'aspect'>): Record<string, CatalogPrimitive> {
  const { descriptor } = model;
  const settings: Record<string, CatalogPrimitive> = Object.fromEntries(descriptor.controls.map((control) => [control.key, control.defaultValue]));
  const put = (key: string, value: CatalogPrimitive | null) => {
    if (value !== null && value !== '' && controlOf(descriptor, key)) settings[key] = value;
  };
  for (const [key, value] of Object.entries(kept)) put(key, settingNow(controlOf(descriptor, key), value));
  const length = controlOf(descriptor, 'duration');
  put('duration', length?.type === 'choice' ? String(nearestLength(model, seconds)) : nearestLength(model, seconds));
  // A clip that began on a picture has the picture's shape, whatever was asked: what was asked stands only where the clip is so.
  if (aspectOfSides(settingNow(controlOf(descriptor, 'aspectRatio'), kept.aspectRatio)) !== aspect) put('aspectRatio', shapeOf(descriptor, aspect));
  put(controlOf(descriptor, 'resolution') ? 'resolution' : 'mode', quality);
  put('isMultiShot', false);
  return settings;
}

type FilmGoesBy = Pick<FilmAsk, 'kind' | 'model' | 'references' | 'settings' | 'seconds' | 'quality' | 'aspect'>;

/** What the model does with pictures as it is asked here. Null where it takes none. */
export const filmRoom = (ask: FilmGoesBy): FilmReferenceRoom | null => (ask.kind === 'gap' ? null : filmReferenceRoom(ask.model.descriptor, filmSettings(ask)));

/** The pictures of it that go along with an ask: none for a gap, or by a model that takes none. */
export function filmReferencesOf(ask: FilmGoesBy): FilmReference[] {
  const room = ask.references?.length ? filmRoom(ask) : null;
  return room && ask.kind !== 'gap' ? filmReferencesSent(room, ask.kind, ask.references ?? []) : [];
}

/** Whether the shot's last picture goes as one of the references, since the model takes no first picture beside them. */
export const filmNamesLast = (ask: FilmGoesBy): boolean => (
  ask.kind === 'next' && filmReferencesOf(ask).length > 0 && !filmRoom(ask)?.keepsStart
);

/** The words of a run as they are sent. Words that are only to be priced are none, and stay so. */
export function filmPrompt(ask: FilmGoesBy & Pick<FilmAsk, 'words'>): string {
  const words = ask.words.trim();
  // A shot that was gone on from another is filmed again on the same last picture.
  const toldLast = filmNamesLast(ask) || filmReferencesOf(ask).some(({ handle }) => handle === FILM_LAST_PICTURE);
  return toldLast && words ? filmWordsTold(words) : words;
}

/** The names in the words of a run that nothing it sends goes by. */
export const filmNamesUnsent = (ask: FilmGoesBy & Pick<FilmAsk, 'words'>): string[] => filmNamesMissing(ask.words, filmReferencesOf(ask));

export function filmRun(ask: FilmAsk, start: FilmPicture | null, end: FilmPicture | null): CatalogGenerationRequestPayload {
  const { descriptor } = ask.model;
  const settings = filmSettings(ask);
  const goesBy = (mode: 'elements' | 'frames') => {
    if (controlOf(descriptor, 'referenceMode')) settings.referenceMode = mode;
  };
  const picture = (slot: 'startFrame' | 'endFrame', label: string, given: FilmPicture | FilmStored | null) => ({ slot, kind: 'image' as const, label, ...given });
  const base = { kind: 'video' as const, modelId: ask.model.id, catalogRevision: ask.revision, shots: [], settings, prompt: filmPrompt(ask), ...(ask.from ? { sourceGenerationId: ask.from } : {}) };
  const references = filmReferencesOf(ask);
  if (references.length > 0) {
    goesBy('elements');
    const began = ask.kind === 'take' && filmRoom(ask)?.keepsStart ? ask.start ?? null : null;
    const prepared = isSeedance2VideoModelId(ask.model.id);
    return {
      ...base,
      inputs: [
        ...(filmNamesLast(ask) ? [{ ...picture('startFrame', 'Last picture', start), slot: 'imageReferences', handle: FILM_LAST_PICTURE }] : []),
        ...(ask.kind === 'next' && !filmNamesLast(ask) ? [picture('startFrame', 'Start frame', start)] : []),
        ...(began ? [picture('startFrame', 'Start frame', began)] : []),
        ...references.map(({ id, name, handle, url, storagePath, sourceGenerationId, assetId }) => ({
          slot: 'imageReferences', kind: 'image' as const, label: name, handle, elementId: id, url, storagePath, sourceGenerationId, ...(prepared && assetId ? { assetId } : {}),
        })),
      ],
    };
  }
  goesBy('frames');
  return {
    ...base,
    inputs: [...(ask.fromPicture ? [picture('startFrame', 'Start frame', start)] : []), ...(ask.kind === 'gap' ? [picture('endFrame', 'End frame', end)] : [])],
  };
}

/** A picture's worth of a clip, at the slowest rate a model films in. */
const FILM_REPEAT_S = 0.042;

/** What is left out of a new shot: the picture it begins or ends on is the one beside it, and would be seen twice. */
export const filmSkip = (kind: FilmKind): FilmSkip => ({ start: FILM_REPEAT_S, ...(kind === 'gap' ? { end: FILM_REPEAT_S } : {}) });

/**
 * The edit to take a new shot's picture from. For what comes next or between it is the shot as it is
 * seen, cropped and coloured, so the new shot goes on from that. A take goes into the same shot, where
 * all that was done to it is done again: it starts on the clip's own first picture, in the clip's own
 * shape, the way round it was filmed. The look of the whole film is over the new shot too, so it is in
 * neither: grain and bars would be there twice. Nor are the lines or the dust drawn over it, which
 * would be in what is filmed for good, or a shake, which would begin it off its place.
 */
export function filmPictureDoc(doc: VideoEditDoc, shotId: string, kind: FilmKind, own: { width: number; height: number }): VideoEditDoc {
  const film = { ...doc };
  delete film.finish;
  const shots = doc.shots.filter((shot) => shot.id === shotId).map((shot) => (kind === 'take'
    ? { ...makeShot({ media: shot.media, source: forwards(shot.source), seconds: shot.media === 'picture' ? shot.out : shot.long }), id: shot.id, takes: shot.takes }
    : lean({ ...shot, air: undefined, frame: lean({ ...shot.frame, shake: undefined }), join: { ...VIDEO_EDIT_CUT } })));
  return { ...film, aspect: kind === 'take' ? nearestAspect(own) : doc.aspect, shots, layers: [], texts: [], sounds: [] };
}
