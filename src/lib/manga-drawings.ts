/**
 * What a Manga to anime film is drawn before it is filmed (owner, 2026-12-30: "when a manga is given the first thing
 * is to create the character sheets, so that in every shot we take the character remains the same", and "we only need
 * to create additional images of the scenery, no need to create action scenes"): a sheet of each main character, an
 * empty picture of each place, and, seldom, a thing that carries the scene. The acts come from the pages and the
 * script. Since 2027-01-02, where the pages need it, also somebody as badly hurt as they come to be, and a face in a
 * strong feeling: both drawn from that person's own sheet, which is clean and calm.
 * Nothing in this file calls a model or spends a credit.
 *
 * Why not pictures of the acts: given a finished picture of a pose, the film model went back to that very pose in the
 * middle of other shots (clip 21, 2026-12-28). A sheet and an empty place show it nothing to copy but who and where
 * (clip 32: nine pages and 22 shots in 25 seconds with both fighters the same to the end).
 */

import type { StudioDrawing } from '@/lib/anime-studio-writer';
import { findUnknownPromptHandles, replacePromptHandles } from '@/lib/image-elements';
import { asSentence } from '@/lib/manga-film-direction';
import { MANGA_LOOK_WORDS } from '@/lib/manga-looks';
import type { MangaMotionScript, MotionFilm } from '@/lib/manga-motion-script';
import type { MangaLookId } from '../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';

export type MangaDrawingKind = 'sheet' | 'place' | 'thing' | 'hurt' | 'face';

/** At most this many people get a sheet: the ones the film is about. */
export const MOST_MANGA_SHEETS = 3;
export const MOST_MANGA_PLACES = 2;
export const MOST_MANGA_HURT = 2;
export const MOST_MANGA_FACES = 2;
/**
 * What the person is shown the price of before anything is written. People and places are never more than it holds; of
 * the rest the last are left out where it is used up (`drawingsOf`), and what is not drawn is not charged.
 */
export const MANGA_MOST_DRAWINGS: readonly MangaDrawingKind[] = ['sheet', 'sheet', 'sheet', 'place', 'place', 'hurt', 'face', 'face'];
/** Somebody seen for less of the film than this is told in words alone, as whoever passes behind a fight is. */
const LEAST_SHARE_FOR_A_SHEET = 0.12;

export function mangaDrawingHandle(kind: MangaDrawingKind, place: number): string {
  return `@${kind}_${place}`;
}

/** Whom a sheet is drawn of: whoever is in most of the film, the most seen first, and always at least one. */
export function mangaSheetCast<Member extends Readonly<{ screenName: string }>>(cast: readonly Member[], { moments }: Pick<MotionFilm, 'moments'>): Member[] {
  const whole = moments.reduce((all, { seconds }) => all + seconds, 0);
  const seen = cast.map((member) => ({
    member,
    // A moment stored before who is in it was read counts for everybody.
    share: moments.reduce((all, { who, seconds }) => (!who || who.some((name) => name.trim().toLowerCase() === member.screenName.toLowerCase()) ? all + seconds : all), 0) / (whole || 1),
  })).toSorted((one, other) => other.share - one.share);
  return seen.filter(({ share }, index) => index === 0 || share >= LEAST_SHARE_FOR_A_SHEET).slice(0, MOST_MANGA_SHEETS).map(({ member }) => member);
}

/**
 * A prompt with no @name in it but those of the pictures that go with it: the start refuses any other, once every
 * picture is drawn and paid for. A balloon or an artist's mark may have one ("Follow @somebody_07!"), and is said without.
 */
export function withoutStrangeHandles(prompt: string, own: readonly string[]): string {
  return replacePromptHandles(prompt, new Map(findUnknownPromptHandles(prompt, [...own]).map((handle) => [handle, handle.slice(1)])));
}

type OwnPictures = Readonly<{
  hurt: ReadonlyArray<NonNullable<MangaMotionScript['hurt']>[number] & { handle: string; drawnFrom: readonly string[] }>;
  faces: ReadonlyArray<NonNullable<MangaMotionScript['faces']>[number] & { handle: string; drawnFrom: readonly string[] }>;
}>;

/**
 * Who is drawn hurt and whose face is drawn, each from what was drawn of them before. Nobody without a sheet is: there is
 * nobody to be the same as. Nor is somebody real: both are looked for on the pages, where they have their own face.
 */
export function mangaOwnPictures({ cast, hurt = [], faces = [] }: Pick<MangaMotionScript, 'cast' | 'hurt' | 'faces'>, film: Pick<MotionFilm, 'moments' | 'cast'>): OwnPictures {
  const sheets = new Map(mangaSheetCast(cast, film).map(({ screenName }, index) => [screenName, mangaDrawingHandle('sheet', index + 1)] as const)
    .filter(([screenName]) => !isReal(screenName, film)));
  const drawnHurt = hurt.filter(({ screenName }) => sheets.has(screenName)).slice(0, MOST_MANGA_HURT)
    .map((one, index) => ({ ...one, handle: mangaDrawingHandle('hurt', index + 1), drawnFrom: [sheets.get(one.screenName)!] }));
  return {
    hurt: drawnHurt,
    faces: faces.filter(({ screenName }) => sheets.has(screenName)).slice(0, MOST_MANGA_FACES).map((one, index) => ({
      ...one,
      handle: mangaDrawingHandle('face', index + 1),
      // Whoever is hurt by then screams with the same wounds.
      drawnFrom: [...drawnHurt.filter((state) => state.screenName === one.screenName && isHurtAt(state, one.moment)).map(({ handle }) => handle), sheets.get(one.screenName)!],
    })),
  };
}

function isReal(screenName: string, { cast }: Pick<MotionFilm, 'cast'>): boolean {
  return cast.find((member) => member.screenName === screenName)?.real === true;
}

/** Whether somebody looks hurt in this moment of the film. */
export function isHurtAt({ from, until }: Pick<NonNullable<MangaMotionScript['hurt']>[number], 'from' | 'until'>, moment: number): boolean {
  return moment >= from && (until === undefined || moment < until);
}

/** Every picture drawn for this script, in the order they are drawn: who, where, who is hurt, the thing if there is one, and the faces. */
export function planMangaDrawings(film: Pick<MotionFilm, 'moments' | 'pageCount' | 'cast'>, script: Pick<MangaMotionScript, 'cast' | 'places' | 'thing' | 'hurt' | 'faces'>, look: MangaLookId): Array<StudioDrawing & { kind: MangaDrawingKind }> {
  const own = mangaOwnPictures(script, film);
  const sheets = mangaSheetCast(script.cast, film).map((member, index) => ({
    kind: 'sheet' as const,
    handle: mangaDrawingHandle('sheet', index + 1),
    label: `Character sheet, ${member.screenName}`,
    told: `the character sheet of ${member.screenName}`,
    prompt: sheetPrompt(member, { ...film, person: film.cast.find(({ screenName }) => screenName === member.screenName)?.person !== false, real: isReal(member.screenName, film) }, look),
    ...(index === 0 ? { isLead: true as const } : {}),
    isNeeded: true as const,
    ...(isReal(member.screenName, film) ? { alone: true as const } : {}),
  }));
  const places = script.places.slice(0, MOST_MANGA_PLACES).map(({ name, view }, index) => ({
    kind: 'place' as const,
    handle: mangaDrawingHandle('place', index + 1),
    label: `Place, ${name}`,
    told: `the empty place: ${name}`,
    prompt: placePrompt(name, view, film, look),
  }));
  const thing = script.thing ? [{
    kind: 'thing' as const,
    handle: mangaDrawingHandle('thing', 1),
    label: script.thing.name,
    told: `${script.thing.name}, by itself`,
    prompt: thingPrompt(script.thing.view, film, look),
  }] : [];
  const hurt = own.hurt.map(({ screenName, state, handle, drawnFrom }) => ({
    kind: 'hurt' as const,
    handle,
    label: `${screenName}, hurt`,
    told: `the hurt look of ${screenName}`,
    prompt: hurtPrompt(screenName, state, film, look),
    from: drawnFrom,
  }));
  const faces = own.faces.map(({ screenName, face, handle, drawnFrom }) => ({
    kind: 'face' as const,
    handle,
    label: `Face, ${screenName}`,
    told: `a close face of ${screenName}`,
    prompt: facePrompt(screenName, face, film, look),
    from: drawnFrom,
  }));
  return [...sheets, ...places, ...hurt, ...thing, ...faces].map((drawing) => ({ ...drawing, prompt: withoutStrangeHandles(drawing.prompt, []) }));
}

/** What a refused film is made without on its last try: the wounds, and every face drawn with them on it. */
export function withoutHurt<Drawing extends Pick<StudioDrawing, 'kind' | 'from'>>(drawings: readonly Drawing[]): Drawing[] {
  const wounds = mangaDrawingHandle('hurt', 1).slice(0, -1);
  return drawings.filter(({ kind, from = [] }) => kind !== 'hurt' && !from.some((handle) => handle.startsWith(wounds)));
}

/** How the pages are spoken of beside a picture drawn from them. */
function attached(pageCount: number): string {
  return pageCount === 1 ? 'The attached picture is a comic page' : `The attached pictures are ${pageCount} pages of one comic`;
}

const NOTHING_LETTERED = 'No writing, no letters, no numbers, no arrows, no speech balloons, no panel borders.';

function sheetPrompt({ screenName, look: seen }: Readonly<{ screenName: string; look: string }>, { pageCount, person, real }: Readonly<{ pageCount: number; person: boolean; real: boolean }>, look: MangaLookId): string {
  const { film, person: finish } = MANGA_LOOK_WORDS[look];
  return [
    `A character sheet from a ${film} film, on one plain, even mid-grey studio ground. One character, ${screenName}, shown four times in a row with clear space between the views, all in the same light and at the same scale except the last: the whole body from the front; the whole body exactly from the side; the whole body from the back; and at the right, large, the head and shoulders from the front.`,
    person
      ? 'In the three whole views the character stands upright and relaxed, arms hanging loose, both feet flat on the ground, head to feet inside the picture. In the close view the character looks straight into the lens, calm, mouth closed.'
      : 'In the three whole views the character stands at rest, all of it inside the picture. In the close view its face is turned straight to the lens.',
    '',
    real ? `${screenName} looks like this: ${asSentence(seen)} Somebody who never was, and like nobody known. No wound, blood, dirt, torn cloth, glow or effect.` : `${attached(pageCount)}, in black ink. ${screenName} is the one of them who looks like this: ${asSentence(seen)} Take the face, the hair, every mark, the build and each garment exactly as the ${pageCount === 1 ? 'page draws' : 'pages draw'} them, wherever ${screenName} is seen best, and the colours from here. Leave out everybody else, and any wound, blood, dirt, torn cloth, glow or effect.`,
    '',
    `${finish} The same character with the same face, hair, marks and clothes in all four views. No props, no background, no frame lines. ${NOTHING_LETTERED}`,
  ].join('\n');
}

/** How the pages are spoken of after a picture of somebody that was drawn from them. */
function afterTheSheet(pageCount: number): string {
  return pageCount === 1 ? 'The picture after it is a comic page' : `The ${pageCount} pictures after it are pages of one comic`;
}

/**
 * Somebody as the worst panel leaves them. The film model keeps a wound it is shown: told of one in words alone, it
 * drew it on the other arm, or healed it by the next shot.
 */
function hurtPrompt(screenName: string, state: string, { pageCount }: Readonly<{ pageCount: number }>, look: MangaLookId): string {
  const { film, person: finish } = MANGA_LOOK_WORDS[look];
  return [
    `A character sheet from a ${film} film, on one plain, even mid-grey studio ground: the very character of the first attached picture, ${screenName}, later in the story and hurt. Shown three times in a row with clear space between the views, all in the same light: the whole body from the front; the whole body from the back; and at the right, large, the head and shoulders from the front.`,
    'The character stands, arms hanging, head to feet inside the picture, the face tired and the mouth closed.',
    '',
    `As it is now: ${asSentence(state)} ${afterTheSheet(pageCount)}, in black ink. Find ${screenName} there where it is at its worst, and take each wound, stain and tear from there: on that side of the body, of that size, and no other. What is not told of and not drawn there is whole and clean. Left and right are the character's own.`,
    'Everything else is exactly the first attached picture: the same face, hair, marks, build, garments and colours.',
    '',
    `${finish} The same character in the same state in all three views. No props, no background, no frame lines. ${NOTHING_LETTERED}`,
  ].join('\n');
}

/** One face as its panel draws it. A sheet's is calm, and the film model goes back to a calm face wherever it may. */
function facePrompt(screenName: string, face: string, { pageCount }: Readonly<{ pageCount: number }>, look: MangaLookId): string {
  const { film, person: finish } = MANGA_LOOK_WORDS[look];
  return [
    `One face from a ${film} film, on one plain, even mid-grey studio ground: the head and shoulders of the very character of the first attached picture, ${screenName}, filling the picture.`,
    '',
    `The face now: ${asSentence(face)} ${afterTheSheet(pageCount)}, in black ink. Find this face there and take from it how the brows, the lids, the pupils and the mouth stand, as strongly as it is drawn and no stronger, and none of its ink lines.`,
    'Everything else is exactly the first attached picture: the same face, hair, marks, wounds if it has any, clothes and colours.',
    '',
    `${finish} One head, once. No hands, no background. ${NOTHING_LETTERED}`,
  ].join('\n');
}

function placePrompt(name: string, view: string, { pageCount }: Readonly<{ pageCount: number }>, look: MangaLookId): string {
  const { film, place: finish } = MANGA_LOOK_WORDS[look];
  return [
    `An empty establishing frame from a ${film} film: ${name}, with nobody in it. ${attached(pageCount)}, in black ink, whose story happens here. Build the place ${pageCount === 1 ? 'it shows' : 'they show'} as it stood before anything happened: leave out every person, every burst, every crack, all flying pieces and all the lettering, and take nothing of how it is drawn. Everything is whole and undamaged.`,
    '',
    `The view: ${asSentence(view)}`,
    `${finish} No people, no animals, no signs. ${NOTHING_LETTERED}`,
  ].join('\n');
}

function thingPrompt(view: string, { pageCount }: Readonly<{ pageCount: number }>, look: MangaLookId): string {
  const { film, thing: finish } = MANGA_LOOK_WORDS[look];
  return [
    `One thing by itself from a ${film} film, on one plain, even mid-grey studio ground, all of it inside the picture, seen from a little above and to one side: ${asSentence(view)}`,
    `${attached(pageCount)}, in black ink, that show it. Take its shape from ${pageCount === 1 ? 'it' : 'them'}, and leave out every person, all flying pieces and all the lettering.`,
    `${finish} No people, no background. ${NOTHING_LETTERED}`,
  ].join('\n');
}
