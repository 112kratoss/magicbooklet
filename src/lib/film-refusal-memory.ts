/**
 * Which characters' faces the film model has refused lately, from what became of the films that
 * showed them. Kling 4.5 judges the finished film and says only that something was flagged, never
 * what. By our own runs it goes by the character: one was refused ten times on a day another passed,
 * and one that had passed for a week was refused from one evening on (2026-12-26). So every try
 * keeps who was in it and whether their face was seen, and the next film reads the last few days.
 *
 * Nothing here reads the database, calls a model or spends a credit.
 */

/** One try at a film that the model finished or refused. */
export type FilmTry = Readonly<{
  at: string;
  refused: boolean;
  /** Who was in it, by the names they are known by (none where no name is their own), and whether their face was to be seen. */
  characters: ReadonlyArray<Readonly<{ names: readonly string[]; face: boolean }>>;
}>;

/** One film's tries, in the order they were made: as it was, sent again, and written again. */
export type RememberedFilm = readonly FilmTry[];

export type RememberedCharacter = Readonly<{ screenName: string; sourceNames: readonly string[]; look?: string; marks?: string }>;

/** How far back a refusal counts: what the model turns down changes within days. */
export const FILM_TRIES_COUNT_FOR_MS = 4 * 24 * 60 * 60_000;
/**
 * Films refused for a face before it is kept out of others from their start. One film sent twice is one:
 * a single person's run, with whatever else was in it, must not decide for everybody's. Not even one that
 * passed as soon as the face was gone: of seven films sent again unchanged, four passed.
 */
const LEAST_FILMS_REFUSED = 2;
/** A face that passes more often than this is worth showing. */
const MOST_PASSES = 0.25;

/** A name with nothing in it but its letters, however it was spaced, accented or capitalized. */
function plainName(name: string): string {
  return name.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
}

/** A word of a name as it sounds, whether its long vowels and doubled letters are written ("Satou", "Sato"); a number is as it stands. */
function soundOf(word: string): string {
  if (/\p{N}|^[ivx]+$/u.test(word)) return word;
  return word.replace(/ou/g, 'o').replace(/([aeiou])h(?![aeiou])/g, '$1').replace(/(.)\1+/gu, '$1');
}

/** The names of more than one word, each as its words in one order ("Aoi Sagi", "Sagi Aoi"). */
function fullNames(names: readonly string[]): string[][] {
  return names.map((name) => name.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(soundOf).sort())
    .filter((words) => words.length > 1);
}

/**
 * Whether two lists of names are one character's: by a full name, or by any other name both bear. A name
 * that is only part of a full name on each side is a family's, unless one of those full names is the
 * other with a title or a middle name to it.
 */
function sameCharacter(one: readonly string[], other: readonly string[]): boolean {
  const full = [fullNames(one), fullNames(other)] as const;
  const someFullNames = (are: (a: string[], b: string[]) => boolean) => full[0].some((a) => full[1].some((b) => are(a, b)));
  if (someFullNames((a, b) => a.join(' ') === b.join(' '))) return true;
  const known = new Set(one.map(plainName).filter(Boolean));
  const shared = other.map(plainName).filter((name) => known.has(name));
  const isOnlyAPart = (name: string) => full.every((names) => names.some((words) => words.includes(soundOf(name))));
  const isWithin = (a: string[], b: string[]) => a.every((word) => b.includes(word));
  return shared.some((name) => !isOnlyAPart(name)) || (shared.length > 0 && someFullNames((a, b) => isWithin(a, b) || isWithin(b, a)));
}

type Named = Pick<RememberedCharacter, 'sourceNames'>;

function keepingNames<Member extends Named>(cast: readonly Member[], isKept: (name: string) => boolean): Member[] {
  return cast.map((member) => ({ ...member, sourceNames: member.sourceNames.filter((name) => isKept(plainName(name))) }));
}

/**
 * A cast to be looked up: without the names of anything but people. A reader that does not know who
 * somebody is may list their series as their name (a run of 2026-12-26 did, for both of its two), and by
 * that name everybody in the series would be one person here.
 */
export function withPeoplesNames<Member extends Named>(cast: readonly Member[], notPeople: readonly string[]): Member[] {
  const taken = new Set(['', ...notPeople.map(plainName)]);
  return keepingNames(cast, (name) => !taken.has(name));
}

/**
 * A cast to be remembered: with only the names that are each one's own, so without a name two of them
 * bear, even where it is all either has. One person in two forms and two strangers of one series look alike.
 */
export function withOwnNames<Member extends Named>(cast: readonly Member[], notPeople: readonly string[]): Member[] {
  const people = withPeoplesNames(cast, notPeople);
  const names = people.map(({ sourceNames }) => new Set(sourceNames.map(plainName)));
  return keepingNames(people, (name) => names.filter((borne) => borne.has(name)).length === 1);
}

type Shown = ReadonlyArray<readonly string[]>;

/** Whose faces a try showed, by their names. */
function shownIn(film: FilmTry): Shown {
  return film.characters.filter(({ face }) => face).map(({ names }) => names);
}

const holds = (faces: Shown, names: readonly string[]) => faces.some((other) => sameCharacter(other, names));
const namelessIn = (faces: Shown) => faces.filter((names) => names.length === 0).length;

/**
 * The faces one film may have been refused for. Whoever passed in it with their face shown is cleared,
 * and so is whoever was already hidden when it was refused again: the faces still in it were enough.
 * A film refused with no face in it that we know of was refused for something else, and blames nobody.
 * Neither does one that showed somebody we have no name for, unless as many of them passed in it: it may
 * have been them.
 */
function blameIn(film: RememberedFilm): Shown {
  const passed = film.filter(({ refused }) => !refused).map(shownIn);
  const namelessPassed = Math.max(0, ...passed.map(namelessIn));
  const refused = film.filter((one) => one.refused).map(shownIn).map((faces) => faces.filter((names) => (
    names.length === 0 ? namelessIn(faces) > namelessPassed : !holds(passed.flat(), names)
  )));
  if (refused.length === 0 || refused.some((faces) => faces.length === 0)) return [];
  const fewest = refused.reduce((least, one) => (one.length < least.length && one.every((names) => holds(least, names)) ? one : least));
  return namelessIn(fewest) > 0 ? [] : fewest;
}

type FaceRecord = Readonly<{ passed: number; refused: number }>;

/** What the films say of one character's face: in how many it passed, and how many were refused for it. */
function recordOf(character: RememberedCharacter, films: readonly RememberedFilm[]): FaceRecord {
  const passes = (names: readonly string[]) => films.filter((film) => film.some((one) => !one.refused && holds(shownIn(one), names))).length;
  const own = passes(character.sourceNames);
  const blamed = films.map(blameIn).filter((faces) => (
    // Of two faces in a refused film, the one that has passed more often is not the one it was refused for.
    holds(faces, character.sourceNames) && own <= Math.min(...faces.map(passes))
  ));
  return { passed: own, refused: blamed.length };
}

/** The look of a face that is told apart by what is drawn on it: the likeliest to be recognised. */
const DRAWN_ON = /\b(?:marks?|marking[s]?|lines?|stripes?|tattoos?|scars?|paint(?:ed)?|patterns?)\b/i;
const ON_THE_FACE = /\b(?:face|facial|forehead|cheeks?|nose|brows?|chin|under-eye|eyes?)\b/i;

function faceIsMarked({ look = '', marks = '' }: RememberedCharacter): boolean {
  return `${look}; ${marks}`.split(/[.;]/).some((part) => DRAWN_ON.test(part) && ON_THE_FACE.test(part) && !/\bno\b[^.;]*\b(?:marks?|markings?|scars?|tattoos?)\b/i.test(part));
}

/** The cast from the likeliest to have been refused to the least. */
function bySuspicion<Member extends RememberedCharacter>(cast: readonly Member[], films: readonly RememberedFilm[]): Array<Member & FaceRecord> {
  return cast.map((member) => ({ ...member, ...recordOf(member, films) }))
    .sort((a, b) => (
      (b.refused / (b.refused + b.passed || 1)) - (a.refused / (a.refused + a.passed || 1))
      || b.refused - a.refused
      || a.passed - b.passed
      || Number(faceIsMarked(b)) - Number(faceIsMarked(a))
    ));
}

/**
 * The screen names of those whose face is kept out of a film from its start. Never everybody's: a
 * film with no face in it is the last thing tried, not the first.
 */
export function facesRefusedLately(cast: readonly RememberedCharacter[], films: readonly RememberedFilm[]): string[] {
  const refused = bySuspicion(cast, films).filter(({ refused: times, passed }) => (
    times >= LEAST_FILMS_REFUSED && passed / (times + passed) <= MOST_PASSES
  ));
  const names = refused.slice(0, Math.max(0, cast.length - 1)).map(({ screenName }) => screenName);
  return cast.map(({ screenName }) => screenName).filter((name) => names.includes(name));
}

/** Whose face is turned away first once a film was refused: the likeliest, or null for a film of nobody. */
export function faceToTurnAwayFirst(cast: readonly RememberedCharacter[], films: readonly RememberedFilm[]): string | null {
  return bySuspicion(cast, films)[0]?.screenName ?? null;
}

/** The tries stored with a run, as far as they can be read. */
export function readFilmTries(value: unknown): FilmTry[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): FilmTry[] => {
    if (!entry || typeof entry !== 'object') return [];
    const { at, refused, characters } = entry as Record<string, unknown>;
    if (typeof at !== 'string' || typeof refused !== 'boolean' || !Array.isArray(characters)) return [];
    return [{
      at,
      refused,
      characters: characters.flatMap((character) => {
        const { names, face } = (character && typeof character === 'object' ? character : {}) as Record<string, unknown>;
        return Array.isArray(names) && typeof face === 'boolean'
          ? [{ names: names.filter((name): name is string => typeof name === 'string'), face }]
          : [];
      }),
    }];
  });
}
