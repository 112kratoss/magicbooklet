/**
 * Every name a Manga to anime run has come across, for the guard that keeps them out of what is drawn and filmed
 * (`mangaNameGuard`). The pages' reader lists those it used. Whoever said who is on the pages knew some it did not list,
 * and a model that is shown a fight it knows writes "Ren" where "Ren Kurosawa" was listed (review of PR 1254).
 *
 * Nothing in this file calls a model or spends a credit.
 */

import type { MangaKnownPerson } from '@/lib/manga-who-is-who';

/**
 * Words that are a name only as a part of one, and that a script begins a sentence with or writes large: with "Light"
 * taken for somebody, "Light floods the yard" would be filmed as that person flooding it.
 */
const ORDINARY = new Set(`light dark power king queen prince princess lord lady sir master mister miss captain doctor major general soldier knight
  warrior hunter killer hero champion ace angel demon devil god ghost spirit shadow death blood bone beast monster dragon wolf tiger lion bear hawk
  eagle crow raven fox cat dog bat spider snake bull horse bird fish giant kid boy girl man woman men women child children baby father mother brother
  sister son daughter uncle aunt old young big little small great grand super mega ultra iron steel stone rock sand snow ice fire flame storm thunder
  lightning wind rain cloud sky star sun moon earth sea ocean river lake mountain hill forest tree leaf flower rose lily night day dawn dusk morning
  evening spring summer autumn fall winter north south east west red black white blue green yellow silver gold golden grey gray brown pink purple orange
  sword blade knife spear arrow bow gun shield hammer axe fist hand foot arm leg head face eye eyes hair heart soul mind one two three four five six
  seven eight nine ten first second third last half the and for from with will may june march april august hope faith joy grace punch kick strike break
  crash blast beam bomb wave might rage fury wild free bright swift silent broken lost fallen hidden secret ancient eternal holy evil pure true real
  air water world house tower bridge gate wall street road city town school park ring crown mask chain cross circle square`.split(/\s+/));

const LATIN_NAME = /^\p{Lu}[\p{Script=Latin}'’-]{2,}$/u;
const wordsOf = (name: string) => name.split(/[\s.,·・]+/).filter(Boolean);
const isName = (word: string) => [...word].length >= 2 && !ORDINARY.has(word.toLowerCase());
/** The words of a name that can be somebody's, in small letters. */
const ownWords = (name: string) => wordsOf(name).filter(isName).map((word) => word.toLowerCase());
/** Whether two names are two people's: each has a word that the other has not, as those of a brother and a sister have. */
const areTwo = (one: readonly string[], other: readonly string[]) => one.some((word) => !other.includes(word)) && other.some((word) => !one.includes(word));
/** One plain word is nobody's name to take out of a script, whoever said it is one. */
export const isNameToHide = (name: string) => wordsOf(name).length > 1 || isName(name);

type Named = Readonly<{ sourceNames: readonly string[]; screenName: string }>;

/**
 * The cast and the works with every name `people` are known by, and each word of a name that is theirs alone. Somebody
 * none of the cast shares a name with stands among the works: taken out, and replaced by nobody. `told` is what the
 * reader wrote of the pages: a word it writes in small letters is no name.
 */
export function withEveryKnownName<Member extends Named>(
  { cast, sourceWorks }: Readonly<{ cast: readonly Member[]; sourceWorks: readonly string[] }>,
  people: readonly MangaKnownPerson[],
  told: readonly string[],
): { cast: Member[]; sourceWorks: string[] } {
  const names = cast.map(({ sourceNames }) => [...sourceNames]);
  const works = [...sourceWorks, ...people.map(({ series }) => series).filter((series) => series && isNameToHide(series))];
  const isListed = (name: string) => [...names.flat(), ...works].some((one) => one.toLowerCase() === name.toLowerCase());

  const listed = names.map((list) => list.map(ownWords));
  /** Each of these names with the one it is listed as part of a name of; what is left is somebody else's. */
  const giveOut = (unclaimed: readonly string[]): string[] => {
    const all = [...listed.flat(), ...unclaimed.map(ownWords)];
    const isShared = (word: string) => all.some((one) => one.includes(word) && all.some((other) => other.includes(word) && areTwo(one, other)));
    return unclaimed.filter((name) => {
      const words = ownWords(name);
      const own = listed.findIndex((list) => list.some((one) => !areTwo(one, words) && one.some((word) => words.includes(word) && !isShared(word))));
      if (own >= 0) names[own].push(name);
      return own < 0;
    });
  };
  // A first name before a family name: once "Ren Kurosawa" is Ren's, the other Kurosawa is whoever is left with it.
  const strangers = giveOut(giveOut([...new Set(people.map(({ name }) => name))].filter((name) => name && isNameToHide(name) && !isListed(name))));
  const nameless = names.flatMap((list, index) => (list.length === 0 ? [index] : []));
  if (strangers.length === 1 && nameless.length === 1) names[nameless[0]].push(strangers[0]);
  else works.push(...strangers);

  const used = new Set(told.join('\n').match(/(?<![\p{L}\p{N}])\p{Ll}[\p{L}'’-]*/gu) ?? []);
  const partsOf = (list: readonly string[]) => [...new Set(list.filter((name) => wordsOf(name).length > 1).flatMap(wordsOf)
    .filter((word) => LATIN_NAME.test(word) && isName(word) && !used.has(word.toLowerCase())))];
  const parts = names.map(partsOf);
  const others = strangers.map((name) => partsOf([name]));
  const owners = (word: string) => [...parts, ...others].filter((list) => list.includes(word)).length;
  return {
    cast: cast.map((member, index) => ({
      ...member,
      sourceNames: [...new Set([...names[index], ...parts[index].filter((word) => owners(word) === 1 && !isListed(word))])],
    })),
    // A family name that two of them share is nobody's to be called by.
    sourceWorks: [...new Set([...works, ...parts.flat().filter((word) => owners(word) > 1 && !isListed(word)), ...partsOf(strangers).filter((word) => !isListed(word) && !parts.flat().includes(word))])],
  };
}
