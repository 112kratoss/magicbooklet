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

export type RememberedCharacter = Readonly<{ screenName: string; sourceNames: readonly string[]; look?: string; marks?: string }>;

/** How far back a refusal counts: what the model turns down changes within days. */
export const FILM_TRIES_COUNT_FOR_MS = 4 * 24 * 60 * 60_000;
/** Refusals before a face is kept out of a film from its start: one may be chance. */
const LEAST_REFUSALS = 2;
/** A face that passes more often than this is worth showing. */
const MOST_PASSES = 0.25;

/** A name with nothing in it but its letters, however it was spaced, accented or capitalized. */
function plainName(name: string): string {
  return name.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
}

function sameCharacter(one: readonly string[], other: readonly string[]): boolean {
  const known = new Set(one.map(plainName).filter(Boolean));
  return other.some((name) => known.has(plainName(name)));
}

/** What the tries say of one character's face: how often it passed, and how often it is what was refused. */
function recordOf(character: RememberedCharacter, tries: readonly FilmTry[]): { passed: number; refused: number } {
  const passes = (names: readonly string[]) => tries.filter((film) => !film.refused && film.characters.some((other) => other.face && sameCharacter(other.names, names))).length;
  const own = passes(character.sourceNames);
  const refused = tries.filter((film) => {
    if (!film.refused) return false;
    const shown = film.characters.filter(({ face }) => face);
    if (!shown.some(({ names }) => sameCharacter(names, character.sourceNames))) return false;
    // Of two faces in a refused film, the one that has passed more often is not the one it was refused for.
    return own <= Math.min(...shown.map(({ names }) => passes(names)));
  }).length;
  return { passed: own, refused };
}

/** The look of a face that is told apart by what is drawn on it: the likeliest to be recognised. */
const DRAWN_ON = /\b(?:marks?|marking[s]?|lines?|stripes?|tattoos?|scars?|paint(?:ed)?|patterns?)\b/i;
const ON_THE_FACE = /\b(?:face|facial|forehead|cheeks?|nose|brows?|chin|under-eye|eyes?)\b/i;

function faceIsMarked({ look = '', marks = '' }: RememberedCharacter): boolean {
  return `${look}; ${marks}`.split(/[.;]/).some((part) => DRAWN_ON.test(part) && ON_THE_FACE.test(part) && !/\bno\b[^.;]*\b(?:marks?|markings?|scars?|tattoos?)\b/i.test(part));
}

/** The cast from the likeliest to have been refused to the least. */
function bySuspicion<Member extends RememberedCharacter>(cast: readonly Member[], tries: readonly FilmTry[]): Array<Member & { passed: number; refused: number }> {
  return cast.map((member) => ({ ...member, ...recordOf(member, tries) }))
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
export function facesRefusedLately(cast: readonly RememberedCharacter[], tries: readonly FilmTry[]): string[] {
  const refused = bySuspicion(cast, tries).filter(({ refused: times, passed }) => times >= LEAST_REFUSALS && passed / (times + passed) <= MOST_PASSES);
  const names = refused.slice(0, Math.max(0, cast.length - 1)).map(({ screenName }) => screenName);
  return cast.map(({ screenName }) => screenName).filter((name) => names.includes(name));
}

/** Whose face is turned away first once a film was refused: the likeliest, or null for a film of nobody. */
export function faceToTurnAwayFirst(cast: readonly RememberedCharacter[], tries: readonly FilmTry[]): string | null {
  return bySuspicion(cast, tries)[0]?.screenName ?? null;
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
