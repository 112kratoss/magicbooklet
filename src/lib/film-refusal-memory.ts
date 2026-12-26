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
  /** Who was in it, by the names they are known by, and whether their face was to be seen. */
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

/** The words of a full name, in any order ("Aoi Sagi", "Sagi Aoi"); null for a name of one word. */
function fullName(name: string): string | null {
  const words = name.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return words.length > 1 ? words.sort().join(' ') : null;
}

/**
 * Whether two lists of names are one character's: by a full name in any order, or by any other name both
 * bear. Not by a name that is only part of a different full name on each side: that is a family's.
 */
function sameCharacter(one: readonly string[], other: readonly string[]): boolean {
  const fullNames = [one, other].map((names) => new Set(names.map(fullName).filter((name) => name !== null)));
  if ([...fullNames[0]].some((name) => fullNames[1].has(name))) return true;
  const isOnlyAPart = (name: string) => fullNames.every((full) => [...full].some((whole) => whole.split(' ').includes(name)));
  const known = new Set(one.map(plainName).filter(Boolean));
  return other.map(plainName).some((name) => known.has(name) && !isOnlyAPart(name));
}

/**
 * A cast with only the names that are a character's own. A reader that does not know who somebody is may
 * list their series as their name (a run of 2026-12-26 did, for both of its two), and by that name
 * everybody in the series would be one person here. The same goes for a name two of the cast bear.
 */
export function withOwnNames<Member extends Pick<RememberedCharacter, 'sourceNames'>>(cast: readonly Member[], notPeople: readonly string[]): Member[] {
  const taken = new Set(notPeople.map(plainName));
  const names = cast.map(({ sourceNames }) => new Set(sourceNames.map(plainName)));
  const isOwn = (name: string) => !taken.has(name) && names.filter((borne) => borne.has(name)).length === 1;
  return cast.map((member) => ({ ...member, sourceNames: member.sourceNames.filter((name) => isOwn(plainName(name))) }));
}

type Shown = ReadonlyArray<readonly string[]>;

/** Whose faces a try showed, by their names. */
function shownIn(film: FilmTry): Shown {
  return film.characters.filter(({ face }) => face).map(({ names }) => names);
}

const holds = (faces: Shown, names: readonly string[]) => faces.some((other) => sameCharacter(other, names));

/**
 * The faces one film may have been refused for. Whoever passed in it with their face shown is cleared,
 * and so is whoever was already hidden when it was refused again: the faces still in it were enough.
 * A film refused with no face in it that we know of was refused for something else, and blames nobody.
 */
function blameIn(film: RememberedFilm): Shown {
  const cleared = film.filter(({ refused }) => !refused).flatMap(shownIn);
  const refused = film.filter((one) => one.refused).map((one) => shownIn(one).filter((names) => !holds(cleared, names)));
  if (refused.length === 0 || refused.some((faces) => faces.length === 0)) return [];
  return refused.reduce((least, one) => (one.length < least.length && one.every((names) => holds(least, names)) ? one : least));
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
