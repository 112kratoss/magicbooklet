import 'server-only';

/**
 * A finished Manga to anime film held against its pages with nobody looking (owner, 2027-01-02): every panel there, in
 * order, by the right person, turned the right way, in the same place and light and with the same wounds, and every
 * line said. It writes down what is wrong and makes nothing again: who pays for a second take is the owner's to say.
 *
 * Panel by panel, since a strong reader with one narrow question reads a comic right where it misreads the same page
 * asked about whole (2026-12-26). Each is given with the stills of the film around the time its script gave it. What
 * it finds wrong is looked at once more, and only what both looks saw counts; a panel that was not found is looked
 * for in the whole film. What is said is written down by a model that hears the film and is not told the script, or it
 * would hear the script.
 */

import { takeTurns } from '@/lib/ask-turns';
import { FILM_FRAMES_PER_SECOND, readFilmFrames, type FilmFrame } from '@/lib/film-frames';
import { mangaPanelLookRequest } from '@/lib/manga-close-look';
import { mangaDrawingHandle, mangaSheetCast } from '@/lib/manga-drawings';
import { clock, filmLines } from '@/lib/manga-film-direction';
import { mangaLineSpeakers } from '@/lib/manga-motion-script';
import type { MangaMoment } from '@/lib/manga-page-reading';
import { filmedFromPages, lookOnce, MANGA_WRITER_DEPENDENCIES, type MangaWriterDependencies } from '@/lib/manga-to-anime-writer';
import type { StudioFilmCheck, StudioFilmCheckInput, StudioFilmFault } from '@/lib/studio-film-check';
import { everydayRoom } from '@/lib/strong-writer';
import type { AdvancedEnhanceWriterId } from '../../ugc-mobile/lib/enhance-writers/enhance-writers';

/** It told who is who right six times in six where the other strong reader was right once (2026-12-31). */
export const MANGA_FILM_LOOKER: AdvancedEnhanceWriterId = 'claude-opus-5.5';
/** The one strong model that is given a film itself, with its sound, as it is given a picture. */
export const MANGA_FILM_LISTENER: AdvancedEnhanceWriterId = 'gemini-4-argon';

/** The film model keeps to its script's times within about this much. */
const WINDOW_SECONDS = 1.5;
/** Stills in one ask: a shot of five seconds with what is around it, at two a second. */
const MOST_STILLS = 16;
/** And where the panel is looked for in all of the film. */
const MOST_STILLS_OF_ALL = 30;
/** Two panels of one instant may be seen the other way round. */
const SAME_INSTANT_SECONDS = 0.5;
/** What of the time there is the first looks may take: the second need as long. */
const FIRST_LOOKS_SHARE = 0.5;
const STILLS_MS = 60_000;

const TEXT = { type: 'string' } as const;
const NUMBER = { type: 'number' } as const;
const SAME = { type: 'string', enum: ['same', 'different', 'cannot tell'] } as const;
const record = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });

/** Its fields are filled in the order of their names: what is seen comes before any word of whether it is right. */
export const MANGA_FILM_LOOK_SCHEMA = record({
  aPanel: TEXT,
  bFilm: TEXT,
  cShown: { type: 'string', enum: ['yes', 'no'] },
  cFrom: NUMBER,
  dPerson: SAME,
  dAct: SAME,
  dTurned: SAME,
  dPlace: SAME,
  dWounds: SAME,
  eWrong: TEXT,
}) as Record<string, unknown>;

export const MANGA_FILM_LOOK_PROMPT = [
  'You are given one panel of a comic, and stills of a film that was made from it, with the second each is at. You say whether the film shows what the panel shows. Answer with JSON in the given schema, its fields in their order.',
  'The comic is black ink and the film is in colour, in a look of its own: the style, the colours and the finish are never wrong. Nor is a movement before or after the panel\'s instant, a closer or a wider picture, or a camera that moves.',
  '- aPanel, at most 60 words: the panel alone. Who is in it, by what is on the torso, the hair and the marks; what each of them does, with which limb, and where it meets the other; which way each face and body is turned, as it is seen in the picture: to its left, to its right, towards us or away; what is behind them; any wound, blood or torn cloth, and on whom.',
  '- bFilm, at most 80 words: the stills alone, in their order, with their seconds: who does what, turned which way, where, and how they look.',
  '- cShown: "yes" when what happens in the panel happens in these stills, even if something about it is wrong. "no" when it does not happen in them.',
  '- cFrom: the second of the first still that shows it. 0 when none does.',
  'Then each of these of the stills that show it. "cannot tell" when the panel or the stills do not show enough, or nothing shows it:',
  '- dPerson: is it the same person who does it, and the same one it is done to?',
  '- dAct: is it the same act, with the same limb, and does it end in the same way?',
  '- dTurned: is each of them turned the same way in the picture, and on the same side of it, at the panel\'s own instant?',
  '- dPlace: is it the same kind of place, in the same kind of light, day or night?',
  '- dWounds: has each of them the same wounds, blood and torn clothes, on the same side of the body?',
  '- eWrong, at most 40 words: what is different, in plain words: what the panel has, and what the film has in its place. "" when nothing is.',
].join('\n');

export const MANGA_FILM_HEARD_SCHEMA = record({
  aHeard: TEXT,
  bLines: { type: 'array', items: record({ aAt: NUMBER, bWords: TEXT, cWho: TEXT }) },
}) as Record<string, unknown>;

export const MANGA_FILM_HEARD_PROMPT = [
  'You are given a short film with its sound. Write down what is spoken in it. Answer with JSON in the given schema, its fields in their order.',
  '- aHeard, at most 30 words: everything that is heard, in order: voices, in which language, sounds, music.',
  '- bLines: every time somebody speaks words, in order. aAt: the second it begins. bWords: the words exactly as they are spoken, in their own language and its own script. Never translate, never put right what is said wrong, and write nothing you do not hear. A scream, a breath or a grunt is no line.',
  '- cWho: whose mouth moves with it, by the name you are given. "" when nobody\'s does, or you cannot tell.',
].join('\n');

export const MANGA_FILM_SAID_SCHEMA = record({
  aLines: { type: 'array', items: record({ aLine: NUMBER, bHeard: NUMBER, cSaid: { type: 'string', enum: ['whole', 'partly', 'no'] } }) },
}) as Record<string, unknown>;

export const MANGA_FILM_SAID_PROMPT = [
  'You are given the numbered lines of a film\'s script, and the numbered lines somebody heard in the finished film, who did not know the script. Answer with JSON in the given schema.',
  'aLines: one entry for every line of the script. aLine: its number. bHeard: the number of the heard line that is this one, 0 when there is none. cSaid: "whole" when all of its words were heard, "partly" when some are missing or are other words, "no" when it was not heard.',
  'Judge by the sound: the same words written in other letters, with other marks, or with a small slip of the ear are the same words.',
].join('\n');

/** What of a look says that the film is not as the panel is, by the kind of fault it is. */
const ASKED_OF_A_PANEL = { dPerson: 'person', dAct: 'act', dTurned: 'turned', dPlace: 'place', dWounds: 'wounds' } as const satisfies Record<string, StudioFilmFault['kind']>;

type Look = Readonly<{ shown: boolean; from: number; wrong: ReadonlySet<StudioFilmFault['kind']>; told: string }>;

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function numbered(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object') : [];
}

export function readFilmLook(answer: Readonly<Record<string, unknown>>): Look {
  const shown = answer.cShown === 'yes';
  return {
    shown,
    from: Math.max(0, Number(answer.cFrom) || 0),
    wrong: new Set(shown ? Object.entries(ASKED_OF_A_PANEL).flatMap(([field, kind]) => (answer[field] === 'different' ? [kind] : [])) : ['missing']),
    told: textOf(answer.eWrong),
  };
}

/** At most this many of them, evenly, the first and the last among them. */
export function evenly<Item>(items: readonly Item[], most: number): Item[] {
  if (items.length <= most) return [...items];
  return Array.from({ length: most }, (_, index) => items[Math.round((index * (items.length - 1)) / (most - 1))]);
}

/**
 * What two looks at each panel found: a fault counts when both saw it. `null` for a look nobody could give, which
 * leaves its panel unjudged. Out of order is a panel first seen clearly before one that comes earlier in the pages.
 */
export function filmFaults(looks: ReadonlyArray<Readonly<{ first: Look | null; second: Look | null }>>): { seen: number; faults: StudioFilmFault[] } {
  const faults: StudioFilmFault[] = [];
  const found: FoundPanel[] = [];
  let seen = 0;
  looks.forEach(({ first, second }, index) => {
    const moment = index + 1;
    if (!first || (first.wrong.size > 0 && !second)) return;
    seen += 1;
    // Not where it was looked for, and found in the rest of the film: that is where it is.
    const look = first.shown ? first : second;
    if (!look?.shown) {
      faults.push({ kind: 'missing', moment, told: second?.told || first.told });
      return;
    }
    found.push({ moment, from: look.from, isAstray: !first.shown });
    for (const kind of first.wrong) if (second?.wrong.has(kind) && kind !== 'missing') faults.push({ kind, moment, at: look.from, told: second.told || first.told });
  });
  const inOrder = longestInOrder(found);
  for (const { moment, from } of found) {
    if (!inOrder.has(moment)) faults.push({ kind: 'order', moment, at: from, told: `It is seen at ${clock(from)} s, out of the pages' order.` });
  }
  return { seen, faults };
}

type FoundPanel = Readonly<{ moment: number; from: number; /** Found only when it was looked for in all of the film. */ isAstray: boolean }>;

/**
 * The most panels that come one after another as the pages have them: one that is out of place does not put the rest
 * out. Of two that stand against each other, the one seen where its script gave it is in its place.
 */
function longestInOrder(found: readonly FoundPanel[]): Set<number> {
  const weightOf = (row: readonly FoundPanel[]) => row.reduce((all, { isAstray }) => all + (isAstray ? 0.5 : 1), 0);
  const heaviest = (rows: readonly FoundPanel[][]) => rows.reduce<FoundPanel[]>((most, row) => (weightOf(row) > weightOf(most) ? row : most), []);
  const rows: FoundPanel[][] = [];
  for (const panel of found) rows.push([...heaviest(rows.filter((row) => row.at(-1)!.from <= panel.from + SAME_INSTANT_SECONDS)), panel]);
  return new Set(heaviest(rows).map(({ moment }) => moment));
}

/** What of the script was not said, or by somebody else, from what was heard and which line each of it is. */
export function lineFaults(
  lines: ReadonlyArray<Readonly<{ spoken: string; speaker: string; moment: number }>>,
  heard: ReadonlyArray<Readonly<{ at: number; words: string; who: string }>>,
  matched: Readonly<Record<string, unknown>>,
): StudioFilmFault[] {
  const entries = numbered(matched.aLines);
  return lines.flatMap(({ spoken, speaker, moment }, index): StudioFilmFault[] => {
    const entry = entries.find(({ aLine }) => Math.round(Number(aLine)) === index + 1);
    if (!entry) return [];
    const as = heard[Math.round(Number(entry.bHeard)) - 1];
    const at = as ? { at: as.at } : {};
    if (entry.cSaid === 'no' || !as) return [{ kind: 'line', moment: moment + 1, told: `Not said: “${spoken}”` }];
    return [
      ...(entry.cSaid === 'partly' ? [{ kind: 'line' as const, moment: moment + 1, ...at, told: `Said as “${as.words}”, for “${spoken}”` }] : []),
      ...(as.who && speaker && as.who.toLowerCase() !== speaker.toLowerCase() ? [{ kind: 'speaker' as const, moment: moment + 1, ...at, told: `${as.who} says “${spoken}”, which is ${speaker}'s` }] : []),
    ];
  });
}

type CheckDependencies = MangaWriterDependencies & Readonly<{ frames: typeof readFilmFrames }>;

/** What is wrong with the film of this scene. Null when nobody could look at any of it. */
export async function checkMangaFilm({ scene, filmUrl, pageUrls, drawings, answerBy }: StudioFilmCheckInput, dependencies: Partial<CheckDependencies> = {}): Promise<StudioFilmCheck | null> {
  const deps: CheckDependencies = { ...MANGA_WRITER_DEPENDENCIES, frames: (...args) => readFilmFrames(...args), turn: takeTurns(), ...dependencies };
  const made = filmedFromPages(scene);
  if (!made) return null;
  const { film, script } = made;
  const stills = await deps.frames(filmUrl, STILLS_MS);
  if (stills.length === 0) return null;
  const boxed = film.moments.flatMap(({ page, box }, index) => (box ? [{ index, page, box }] : []));
  const cuts = new Map((await deps.cut(pageUrls, boxed, STILLS_MS)).flatMap((cut, at) => (cut ? [[boxed[at].index, cut] as const] : [])));
  const spans = momentSpans(script.shots);
  const sheets = mangaSheetCast(script.cast, film).flatMap(({ screenName }, index) => {
    const sheet = drawings.find(({ handle }) => handle === mangaDrawingHandle('sheet', index + 1));
    return sheet ? [{ screenName, url: sheet.url }] : [];
  });
  const whoIsWho = mangaPanelLookRequest(script.cast.map(({ screenName, look }) => ({ screenName, look, marks: '', realPerson: false })), []);

  const lookAt = async (index: number, isEverywhere: boolean, by: number): Promise<Look | null> => {
    const panel = cuts.get(index);
    const span = spans.get(index);
    if (!panel || !span) return null;
    const around = stills.filter(({ at }) => at >= span.from - WINDOW_SECONDS && at <= span.to + WINDOW_SECONDS);
    const shown = isEverywhere || around.length === 0 ? evenly(stills, MOST_STILLS_OF_ALL) : evenly(around, MOST_STILLS);
    const known = sheets.filter(({ screenName }) => isIn(film.moments[index], screenName));
    const answer = await lookOnce({ answerBy: by }, deps, MANGA_FILM_LOOKER, MANGA_FILM_LOOK_PROMPT,
      filmLookRequest(known.map(({ screenName }) => screenName), shown, whoIsWho), MANGA_FILM_LOOK_SCHEMA,
      [panel, ...known.map(({ url }) => url), ...shown.map(({ url }) => url)], 'bFilm');
    return answer && readFilmLook(answer);
  };

  const indexes = film.moments.map((_, index) => index);
  const firstBy = deps.now() + (answerBy - deps.now()) * FIRST_LOOKS_SHARE;
  const speakers = mangaLineSpeakers(film, script);
  const lines = filmLines(film.moments).map((line, index) => ({ spoken: line.spoken, speaker: speakers[index] ?? '', moment: line.moment }));
  const [first, heard] = await Promise.all([
    Promise.all(indexes.map((index) => lookAt(index, false, firstBy))),
    lines.length
      ? lookOnce({ answerBy: firstBy }, deps, MANGA_FILM_LISTENER, MANGA_FILM_HEARD_PROMPT, whoIsWho, MANGA_FILM_HEARD_SCHEMA, [filmUrl], 'aHeard')
      : null,
  ]);
  const words = numbered(heard?.bLines).map((line) => ({ at: Math.max(0, Number(line.aAt) || 0), words: textOf(line.bWords), who: textOf(line.cWho) })).filter((line) => line.words);
  const [second, unsaid] = await Promise.all([
    Promise.all(indexes.map((index) => (first[index]?.wrong.size ? lookAt(index, !first[index].shown, answerBy) : null))),
    heard ? matchLines(lines, words, answerBy, deps) : null,
  ]);
  const looked = filmFaults(indexes.map((index) => ({ first: first[index], second: second[index] })));
  if (looked.seen === 0 && !unsaid) return null;
  return {
    moments: indexes.length,
    seen: looked.seen,
    heard: lines.length ? Boolean(unsaid) : null,
    faults: [...looked.faults, ...(unsaid ?? [])].toSorted((one, other) => one.moment - other.moment),
  };
}

function isIn({ who }: MangaMoment, screenName: string): boolean {
  return !who || who.some((name) => name.trim().toLowerCase() === screenName.toLowerCase());
}

/** From the first shot of each moment to the end of its last, by the script's own seconds. */
function momentSpans(shots: ReadonlyArray<Readonly<{ moment: number; seconds: number }>>): Map<number, { from: number; to: number }> {
  const spans = new Map<number, { from: number; to: number }>();
  let at = 0;
  for (const { moment, seconds } of shots) {
    spans.set(moment, { from: spans.get(moment)?.from ?? at, to: at + seconds });
    at += seconds;
  }
  return spans;
}

function filmLookRequest(known: readonly string[], stills: readonly FilmFrame[], whoIsWho: string): string {
  const before = 1 + known.length;
  return [
    'Picture 1 is the panel.',
    ...known.map((screenName, index) => `Picture ${index + 2} is a sheet of ${screenName}, as the film was to show them, clean and calm.`),
    `The other ${stills.length} are the film, ${stills.length > 1 && stills[1].at - stills[0].at < 1.5 / FILM_FRAMES_PER_SECOND ? 'still by still' : 'a still now and then'}: ${stills.map(({ at }, index) => `picture ${before + index + 1} at ${clock(at)} s`).join(', ')}.`,
    '',
    whoIsWho,
  ].join('\n');
}

/** Which line of the script each heard one is. With nothing heard no model is needed to say that none was said. */
async function matchLines(
  lines: Parameters<typeof lineFaults>[0],
  heard: Parameters<typeof lineFaults>[1],
  answerBy: number,
  deps: CheckDependencies,
): Promise<StudioFilmFault[] | null> {
  if (heard.length === 0) return lineFaults(lines, heard, { aLines: lines.map((_, index) => ({ aLine: index + 1, bHeard: 0, cSaid: 'no' })) });
  try {
    const { enhancedPrompt } = await deps.call(MANGA_FILM_SAID_PROMPT, [
      'The script:', ...lines.map(({ spoken }, index) => `${index + 1}. ${spoken}`), '', 'Heard:', ...heard.map(({ words }, index) => `${index + 1}. ${words}`),
    ].join('\n'), { responseSchema: MANGA_FILM_SAID_SCHEMA, ...everydayRoom(answerBy - deps.now()) });
    return lineFaults(lines, heard, JSON.parse(enhancedPrompt) as Record<string, unknown>);
  } catch {
    return null;
  }
}
