/**
 * What of an edit's film can only be made on its creator's own computer, by name. The server draws with
 * the page's own painter, so all else comes out the same; but it has none of a computer's fonts, no
 * graphics card for colour looks, no browser mixer for voice effects, and never the files that were kept
 * out of it. Portable: whoever asks is told before anything is begun.
 */
import type { VideoEditDoc, VideoEditSource } from './video-edit-doc';
import { filmToWrite, planEditExport, type EditExportSettings } from './video-edit-export-plan';
import { lookIsPlain } from './video-edit-frame';
import { planVideoEdit } from './video-edit-time';

export const FILM_REFUSALS = ['nothing', 'words', 'captions', 'colour', 'voice_effect', 'backwards', 'own_file', 'too_long'] as const;
export type FilmRefusal = (typeof FILM_REFUSALS)[number];

/**
 * The most a film can be here, in pictures times their size: 9,000 pictures of 1920x1080, which is five
 * minutes at 30 a second and over six at 24. A wider shape has more to draw for the same shorter side, and
 * comes to it sooner: 21:9 at 1080 in under four. At 720p and 30 a second an edit's own limit comes first. One
 * run after another makes it, so this bounds what a film may cost and not whether there is time for it: a
 * 1080p picture took 60 ms of one processor on the computer this was written on (2026-12-31).
 */
export const FILM_MOST_POINTS = 9_000 * 1920 * 1080;

/** Everything that keeps this film from being made here, each once. None: it can be. */
export function filmRefusals(doc: VideoEditDoc, settings: EditExportSettings): FilmRefusal[] {
  const { shots, layers, sounds, texts, aspect } = filmToWrite(doc, settings.captions !== false);
  if (shots.length === 0) return ['nothing'];
  const sources: VideoEditSource[] = [...shots, ...layers, ...sounds].map(({ source }) => source);
  const { width, height, frames } = planEditExport(aspect, planVideoEdit(doc).length, settings);
  const has: Record<Exclude<FilmRefusal, 'nothing'>, boolean> = {
    words: texts.some((text) => !text.caption),
    captions: texts.some((text) => text.caption),
    colour: shots.some(({ look }) => !lookIsPlain(look)),
    voice_effect: [...shots, ...sounds].some(({ effect }) => effect !== undefined),
    backwards: sources.some(({ back }) => back === true),
    own_file: sources.some(({ kind }) => kind === 'file'),
    too_long: width * height * frames > FILM_MOST_POINTS,
  };
  return FILM_REFUSALS.filter((why) => why !== 'nothing' && has[why]);
}

/** What an agent is told of each. */
export const FILM_REFUSAL_WORDS: Record<FilmRefusal, string> = {
  nothing: 'There is no shot in this edit yet.',
  words: 'Words and titles are drawn in the fonts of the person\'s own computer.',
  captions: 'Captions are drawn in the fonts of the person\'s own computer. With captions false the film is made without them.',
  colour: 'Colour looks (light, contrast, colour, warmth and colour swaps) are made by the graphics card.',
  voice_effect: 'Voice effects (radio, room and the like) are made by the browser.',
  backwards: 'A clip or a sound that plays backwards is turned round in the browser.',
  own_file: 'A file of the edit is only on the person\'s own computer.',
  too_long: 'The film is longer than is made here at this size. A smaller size may do.',
};
