/**
 * What an edit asks a video model for: a shot again, what comes after the last one, or the part
 * between two. Pure: the page takes the pictures, uploads them and sends what this makes.
 *
 * Every one of them starts on a picture of the film as it is seen, so the cut to it holds. Which
 * models can do that is read from the site's own list, so a model added there is here the same day.
 */
import type { CatalogGenerationRequestPayload } from './generation-model-adapters';
import type { GenerationModelDescriptor } from './generation-model-catalog';
import { lean } from './video-edit-change';
import { VIDEO_EDIT_ASPECTS, VIDEO_EDIT_CUT, forwards, type VideoEditAspect, type VideoEditDoc, type VideoEditShot } from './video-edit-doc';
import { nearestAspect } from './video-edit-frame';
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

/** The shape a model films in that is nearest to the film's. */
function shapeOf(descriptor: GenerationModelDescriptor, aspect: VideoEditAspect): string | null {
  const control = controlOf(descriptor, 'aspectRatio');
  if (control?.type !== 'choice') return null;
  if (control.options.some(({ value }) => value === aspect)) return aspect;
  const wanted = Math.log(VIDEO_EDIT_ASPECTS[aspect]);
  let best: { value: string; away: number } | null = null;
  for (const { value } of control.options) {
    const parts = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/u.exec(value);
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
  /** False for a take filmed from its words alone. */
  fromPicture: boolean;
}

/** An uploaded picture. Before it is uploaded a run is priced with none of this: a price counts inputs by their kind. */
export interface FilmPicture {
  url: string;
  storagePath: string;
}

export function filmRun(ask: FilmAsk, start: FilmPicture | null, end: FilmPicture | null): CatalogGenerationRequestPayload {
  const { descriptor } = ask.model;
  const settings: Record<string, string | number | boolean> = Object.fromEntries(descriptor.controls.map((control) => [control.key, control.defaultValue]));
  const put = (key: string, value: string | number | boolean | null) => {
    if (value !== null && value !== '' && controlOf(descriptor, key)) settings[key] = value;
  };
  const length = controlOf(descriptor, 'duration');
  put('duration', length?.type === 'choice' ? String(nearestLength(ask.model, ask.seconds)) : nearestLength(ask.model, ask.seconds));
  put('aspectRatio', shapeOf(descriptor, ask.aspect));
  put(controlOf(descriptor, 'resolution') ? 'resolution' : 'mode', ask.quality);
  put('referenceMode', 'frames');
  put('isMultiShot', false);
  const picture = (slot: 'startFrame' | 'endFrame', label: string, given: FilmPicture | null) => (
    { slot, kind: 'image' as const, label, ...(given ? { url: given.url, storagePath: given.storagePath } : {}) }
  );
  return {
    kind: 'video',
    modelId: ask.model.id,
    catalogRevision: ask.revision,
    prompt: ask.words.trim(),
    shots: [],
    settings,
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
