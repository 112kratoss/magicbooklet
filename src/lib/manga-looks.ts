/**
 * The two looks a Manga to anime film may have (owner, 2026-12-30: "we can give two preview with a photo also"), in
 * the words the image model and the film model are told them in. A look is said the same way in the sheets, in the
 * places and in the film, which is what holds them together: a place drawn in other words than the people in it came
 * back as another film (clips 28 to 32, 2026-12-30).
 */

import type { MangaLookId } from '../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';

type MangaLookWords = Readonly<{
  /** What kind of film it is, before "film" or "action film". */
  film: string;
  /** How every frame of it is finished. */
  frame: string;
  /** What the ink and the paper of the pages become. */
  ink: string;
  /** How a sheet, a place and a thing are finished, each by itself. */
  person: string;
  place: string;
  thing: string;
  /** How speed is seen between two freezes. */
  speed: string;
  /** What must not be seen in it, said last. */
  never: string;
}>;

export const MANGA_LOOK_WORDS: Readonly<Record<MangaLookId, MangaLookWords>> = {
  'film-3d': {
    film: 'big-budget, photoreal 3D CGI',
    frame: 'photoreal 3D CGI in full colour, the people solid and real, the places as real as they are. Real skin with pores, heavy cloth with real creases, natural light, deep clean blacks, dust and drops lit at different depths.',
    ink: 'Their ink becomes real skin, cloth, stone and glass in full colour',
    person: 'Real skin with pores, real cloth with creases, hair in real strands, eyes of natural size, soft even light with a little warmth from one side, everything sharp. No outlines.',
    place: 'Real stone, wood, metal, glass and water, natural light, deep blacks, everything sharp from near to far.',
    thing: 'Real materials with their true surface and weight, soft even light, everything sharp. No outlines.',
    speed: 'real motion blur',
    never: 'No outlines and no drawn look.',
  },
  anime: {
    film: 'finished, big-budget anime',
    // The pages are ink on paper, and a script that asked for a "hand-drawn 2D anime scene" got them back as a moving
    // black and white comic, sound letters and all. The same scene with this wording came out painted (2026-12-28).
    frame: 'the final cinema master, fully painted, lit and composited, modern studio quality, in full colour. Very thin, clean, even outlines; smooth cel shading with soft gradient shadows; strong rim light on hair, arms and cloth; glossy, detailed eyes; lit dust and particles drifting at different depths; shallow depth of field; richly detailed painted backgrounds; deep clean blacks and rich, graded colour. Hands well drawn in every frame.',
    ink: 'Ink hatching becomes smooth painted shadow, and white paper becomes painted sky, ground, cloth and skin',
    person: 'Fully painted, modern studio quality: very thin, clean, even outlines; smooth cel shading with soft gradient shadows; rim light on hair, skin and cloth; glossy, detailed eyes; everything sharp. No pencil, no hatching, no paper.',
    place: 'A richly detailed painted background in depth, modern studio quality: clean shapes, painted light, deep clean blacks and rich, graded colour. No pencil, no hatching, no paper, no empty white areas.',
    thing: 'Fully painted, modern studio quality: very thin, clean, even outlines, smooth shading, everything sharp. No pencil, no hatching, no paper.',
    speed: 'speed drawn as smears and blurred backgrounds',
    never: 'Nothing looks like a sketch: no pencil, no hatching, no empty white areas.',
  },
};
