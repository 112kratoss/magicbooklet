/**
 * Every name a Manga to anime run has come across, for the guard that keeps them out of what is drawn and filmed
 * (`mangaNameGuard`). The pages' reader lists those it used. Whoever said who is on the pages knew some it did not list,
 * and a model that is shown a fight it knows writes "Ren" where "Ren Kurosawa" was listed (review of PR 1254).
 *
 * Nothing in this file calls a model or spends a credit.
 */

import type { MangaKnownPerson } from '@/lib/manga-who-is-who';
import { STORYBOARD_WORDS } from '@/lib/storyboard-words';

/** Words in a name that say nothing of whose it is: two kings are not one person. */
const TITLES = new Set(`the an of de von van king queen prince princess lord lady sir master mister miss mr mrs ms dr captain general major commander
  professor old young big little san kun chan sama sensei senpai`.split(/\s+/));

const LATIN_NAME = /^\p{Lu}[\p{Script=Latin}'’-]{2,}$/u;
const ARTICLE = /^(?:the|an?)\s/i;
const wordsOf = (name: string) => name.split(/[\s.,·・]+/).filter(Boolean);
const isOrdinary = (word: string) => /^[aio]$/i.test(word) || STORYBOARD_WORDS.has(word.toLowerCase());

/**
 * Whether this is a name to take out of a script, whoever said it is one. One plain word is nobody's ("Boss"), and what
 * somebody is no name ("the boy", "The Old Man"), or "He throws the boy over the wall" would lose the boy.
 */
export function isNameToHide(name: string): boolean {
  const words = wordsOf(name);
  if (words.length === 1) return [...name].length >= 2 && !isOrdinary(name);
  const isSmall = (word: string) => /^\p{Ll}\p{Script=Latin}*$/u.test(word);
  return words.some((word) => !isOrdinary(word) && !isSmall(word)) || (words.length > 1 && !ARTICLE.test(name) && !isSmall(words[0]));
}

/** The words two names are held against each other by: without titles, and without the marks, the hyphens and the long vowels ("Shouji") that one writer sets and another does not. */
const ownWords = (name: string) => wordsOf(name.normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC').replace(/-/g, ' '))
  .map((word) => word.toLowerCase().replace(/ou|oo/g, 'o').replace(/uu/g, 'u')).filter((word) => [...word].length > 1 && !TITLES.has(word));

/** How many letters are to be changed, added or left out to make one word of the other. */
function lettersApart(one: string, other: string): number {
  let row = Array.from({ length: other.length + 1 }, (_, index) => index);
  for (let at = 1; at <= one.length; at += 1) {
    const next = [at];
    for (let to = 1; to <= other.length; to += 1) next[to] = Math.min(row[to] + 1, next[to - 1] + 1, row[to - 1] + (one[at - 1] === other[to - 1] ? 0 : 1));
    row = next;
  }
  return row[other.length];
}

type Same = (one: string, other: string) => boolean;
const isSame: Same = (one, other) => one === other;
/** The same word as two models may spell it, "Kurosawa" and "Kurosava". Of a short one each letter counts: Kenta and Kento are two. */
const isAlike: Same = (one, other) => {
  const shorter = Math.min(one.length, other.length);
  return one === other || (shorter >= 6 && lettersApart(one, other) <= (shorter >= 8 ? 2 : 1));
};

/** Whether two names are two people's: each has a word that the other has not, as those of a brother and a sister have. */
function areTwo(one: readonly string[], other: readonly string[], same: Same): boolean {
  const lacks = (words: readonly string[], from: readonly string[]) => words.some((word) => !from.some((own) => same(own, word)));
  return lacks(one, other) && lacks(other, one);
}

type Named = Readonly<{ sourceNames: readonly string[]; screenName: string; namesInside?: readonly string[] }>;

/**
 * The cast and the works with every name `people` are known by, and each word of a name that is theirs alone. Somebody
 * none of the cast shares a name with stands among the works: taken out, and replaced by nobody. `told` is what the
 * reader wrote of the pages: a word it writes in small letters is no name. A name that is an ordinary word as well
 * ("Violet" of "Violet Mori") is kept apart (`namesInside`), for the guard to take only inside a sentence.
 */
export function withEveryKnownName<Member extends Named>(
  { cast, sourceWorks }: Readonly<{ cast: readonly Member[]; sourceWorks: readonly string[] }>,
  people: readonly MangaKnownPerson[],
  told: readonly string[],
): { cast: Member[]; sourceWorks: string[] } {
  const names = cast.map(({ sourceNames }) => [...sourceNames]);
  const works = [...sourceWorks, ...people.map(({ series }) => series).filter((series) => wordsOf(series).length > 1 || isNameToHide(series))];
  const isListed = (name: string) => [...names.flat(), ...works].some((one) => one.toLowerCase() === name.toLowerCase());

  const listed = names.map((list) => list.map(ownWords));
  /** Each of these names with the one it is listed as part of a name of; what is left is somebody else's. */
  const giveOut = (unclaimed: readonly string[], same: Same, isOpen: (index: number) => boolean = () => true): string[] => {
    const all = [...listed.flat(), ...unclaimed.map(ownWords)];
    const has = (words: readonly string[], word: string) => words.some((own) => same(own, word));
    const isShared = (word: string) => all.some((one) => has(one, word) && all.some((other) => has(other, word) && areTwo(one, other, same)));
    return unclaimed.filter((name) => {
      const words = ownWords(name);
      // Where two of the cast each have a word of it, it is theirs who have the first: a family name comes after that.
      const own = words.filter((word) => !isShared(word)).map((word) => listed.findIndex((list, index) => isOpen(index) && list.some((one) => !areTwo(one, words, same) && has(one, word)))).find((index) => index >= 0);
      if (own !== undefined) names[own].push(name);
      return own === undefined;
    });
  };
  // By the words as they are first, each name once more when the others have theirs: once "Ren Kurosawa" is Ren's, the
  // other Kurosawa is whoever is left with it. Only then by words that are spelled nearly so.
  const known = [...new Set(people.map(({ name }) => name))].filter((name) => name && isNameToHide(name) && !isListed(name));
  const exact = giveOut(giveOut(known, isSame), isSame);
  // Somebody these people are known by as they are listed is settled: a name that is nearly theirs is somebody else's.
  const isSettled = cast.map(({ sourceNames }, index) => names[index].length > sourceNames.length || sourceNames.some((name) => people.some((one) => one.name.toLowerCase() === name.toLowerCase())));
  const left = giveOut(exact, isAlike, (index) => !isSettled[index]);
  const nameless = names.flatMap((list, index) => (list.length === 0 ? [index] : []));
  // The one nobody could place is the one who has no name, unless it may be another spelling of somebody who has.
  const isMaybeListed = (name: string) => ownWords(name).some((word) => listed.some((list, index) => !isSettled[index] && list.some((one) => one.some((own) => isAlike(own, word)))));
  const isTheirs = left.length === 1 && nameless.length === 1 && !isMaybeListed(left[0]);
  if (isTheirs) names[nameless[0]].push(left[0]);
  const strangers = isTheirs ? [] : left;
  const isWord = (name: string) => LATIN_NAME.test(name) && isOrdinary(name) && !TITLES.has(name.toLowerCase());
  const words = [...new Set(people.map(({ name }) => name))].filter((name) => isWord(name) && !isListed(name));
  /** The words that are names too: of a name with others that are no words, and the only one left for the one who has none. */
  const insideOf = (index: number) => [
    ...names[index].filter((name) => wordsOf(name).some((word) => LATIN_NAME.test(word) && !isOrdinary(word))).flatMap(wordsOf).filter((word) => isWord(word) && !isListed(word)),
    ...(names[index].length === 0 && nameless.length === 1 && left.length === 0 && words.length === 1 ? words : []),
  ];
  works.push(...strangers);

  const used = new Set(told.join('\n').match(/(?<![\p{L}\p{N}])\p{Ll}[\p{L}'’-]*/gu) ?? []);
  const partsOf = (list: readonly string[]) => [...new Set(list.filter((name) => wordsOf(name).length > 1).flatMap(wordsOf)
    .filter((word) => LATIN_NAME.test(word) && !isOrdinary(word) && !used.has(word.toLowerCase())))];
  const parts = names.map(partsOf);
  const others = strangers.map((name) => partsOf([name]));
  const owners = (word: string) => [...parts, ...others].filter((list) => list.includes(word)).length;
  return {
    cast: cast.map((member, index) => ({
      ...member,
      sourceNames: [...new Set([...names[index], ...parts[index].filter((word) => owners(word) === 1 && !isListed(word))])],
      ...(insideOf(index).length ? { namesInside: [...new Set(insideOf(index))] } : {}),
    })),
    // A family name that two of them share is nobody's to be called by.
    sourceWorks: [...new Set([...works, ...parts.flat().filter((word) => owners(word) > 1 && !isListed(word)), ...partsOf(strangers).filter((word) => !isListed(word) && !parts.flat().includes(word))])],
  };
}
