import { describe, expect, it } from 'vitest';

import { withEveryKnownName } from '@/lib/manga-known-names';
import { mangaNameGuard } from '@/lib/manga-to-anime-writer';

const person = (name: string) => ({ name, series: '', look: '', sure: true }) as unknown as Parameters<typeof withEveryKnownName>[1][number];
const member = (screenName: string, ...sourceNames: string[]) => ({ screenName, sourceNames, look: '' });
const filmed = (cast: ReturnType<typeof member>[], people: string[], text: string) => mangaNameGuard({ ...withEveryKnownName({ cast, sourceWorks: [] }, people.map(person), []), otherNames: [] }).text(text);
const MIKA = 'THE GIRL IN WHITE';
const REN = 'THE SWORDSMAN';

describe('the names of two who share a family name', () => {
  it('give each their own act, whoever is known first and however they are listed', () => {
    for (const people of [['Mika Kurosawa', 'Ren Kurosawa'], ['Ren Kurosawa', 'Mika Kurosawa']]) {
      for (const cast of [
        [member(MIKA, 'Mika'), member(REN, 'Ren')],
        [member(MIKA, 'Mika Kurosawa'), member(REN, 'Ren')],
        [member(MIKA, 'Kurosawa'), member(REN, 'Ren')],
      ]) {
        expect(filmed(cast, people, 'Ren Kurosawa cuts the gate in two.')).toBe(`${REN} cuts the gate in two.`);
        expect(filmed(cast, people, 'Mika Kurosawa cuts the gate in two.')).toBe(`${MIKA} cuts the gate in two.`);
      }
    }
  });

  it('are nobody\'s where only a relative of the one who is named is on the pages', () => {
    const cast = [member(MIKA, 'Mika Kurosawa'), member('THE WAITER', 'Yu')];
    expect(filmed(cast, ['Ren Kurosawa'], 'Ren Kurosawa cuts the gate in two.')).not.toMatch(/Kurosawa|Ren|GIRL|WAITER/);
    expect(filmed(cast, ['Ren Kurosawa'], 'Kurosawa waits.')).not.toMatch(/Kurosawa|GIRL|WAITER/);
    expect(filmed(cast, ['Ren Kurosawa'], 'Mika waits.')).toBe(`${MIKA} waits.`);
  });

  it('are taken for the one listed by either name alone, where nobody else has it', () => {
    for (const listed of ['Ren', 'Kurosawa']) expect(filmed([member(REN, listed), member(MIKA, 'Mika')], ['Ren Kurosawa'], 'Ren Kurosawa waits, and Kurosawa turns.')).toBe(`${REN} waits, and ${REN} turns.`);
  });
});

describe('one person whose name is spelled two ways', () => {
  const guard = member('THE OLD GUARD');

  it('is one person, and never somebody without a name', () => {
    for (const [listed, known] of [['Ren Kurosawa', 'Ren Kurosava'], ['Shoji Tanigawa', 'Shōji Tanigawa'], ['Shouji Tanigawa', 'Shoji Tanigawa'], ['Jean-Luc Moreau', 'Jean Luc Moreau']]) {
      const cast = [member(REN, listed), guard];
      for (const name of [listed, known]) expect([name, filmed(cast, [known], `${name} cuts the gate in two.`)]).toEqual([name, `${REN} cuts the gate in two.`]);
    }
    expect(filmed([member(REN, 'Ren Kurosawa'), guard], ['Ren Kurosava'], 'Ren cuts the gate in two, and Kurosava turns.')).toBe(`${REN} cuts the gate in two, and ${REN} turns.`);
  });

  it('is two people where their first names are short and only alike, as those of two sisters are', () => {
    for (const [listed, known] of [['Mika', 'Mina'], ['Kenta', 'Kento']]) {
      expect(filmed([member(MIKA, `${listed} Kurosawa`), guard], [`${known} Kurosawa`], `${known} Kurosawa cuts the gate in two.`)).not.toMatch(/Mina|Kento|Kurosawa|GIRL|GUARD/);
    }
  });

  it('goes to whoever has the first of its words, where two of the cast each have one', () => {
    for (const cast of [[member('THE FATHER', 'Kurosawa'), member(REN, 'Ren')], [member(REN, 'Ren'), member('THE FATHER', 'Kurosawa')]]) {
      expect(filmed(cast, ['Ren Kurosawa'], 'Ren Kurosawa cuts the gate in two.')).toBe(`${REN} cuts the gate in two.`);
    }
  });
});

describe('a name only who-is-who knows', () => {
  it('is whole and in each of its words that of the one who has none', () => {
    const cast = [member(REN, 'Ren'), member('THE OLD GUARD')];
    for (const name of ['Goro Ishida', 'Goro', 'Ishida']) expect(filmed(cast, ['Ren Kurosawa', 'Goro Ishida'], `${name} lifts the shield.`)).toBe('THE OLD GUARD lifts the shield.');
  });

  it('is never an ordinary word a sentence begins with, nor what somebody is', () => {
    for (const word of ['All', 'Flash', 'Metal', 'Smoke', 'Dust', 'Ash', 'Back', 'Top', 'Hat', 'Spark', 'Shock', 'Debris']) {
      const text = `${word} over the street bursts at once.`;
      expect(filmed([member(REN, `${word} Kurosawa`)], [], text)).toBe(text);
      expect(filmed([member(REN, `${word} Kurosawa`)], [], `${word} Kurosawa turns.`)).toBe(`${REN} turns.`);
    }
    for (const described of ['the boy', 'The Old Man', 'a guard', 'boy with a scar']) {
      expect(filmed([member(REN, 'Ren')], [described], 'He throws the boy with a scar over the old man and a guard.')).toBe('He throws the boy with a scar over the old man and a guard.');
    }
  });
});

describe('two people who-is-who knows by names that are nearly alike', () => {
  const other = 'THE OLD GUARD';

  it('are two, each with their own act, though only one of them is listed', () => {
    for (const [listed, known] of [['Takeshi', 'Takashi'], ['Haruka', 'Haruki'], ['Makoto', 'Mikoto'], ['Hiroshi', 'Hitoshi'], ['Yamamoto', 'Yamamori']]) {
      for (const people of [[listed, known], [known, listed]]) {
        const cast = [member(other, listed), member(REN)];
        expect(filmed(cast, people, `${known} cuts the gate in two.`)).toBe(`${REN} cuts the gate in two.`);
        expect(filmed(cast, people, `${listed} cuts the gate in two.`)).toBe(`${other} cuts the gate in two.`);
      }
    }
  });

  it('are two where one is the other\'s relative and has no name on the pages', () => {
    const cast = [member(MIKA, 'Mika Kurosawa'), member(REN)];
    for (const name of ['Ren Kurosawa', 'Ren']) expect(filmed(cast, ['Mika Kurosawa', 'Ren Kurosawa'], `${name} cuts the gate in two.`)).toBe(`${REN} cuts the gate in two.`);
    expect(filmed(cast, ['Mika Kurosawa', 'Ren Kurosawa'], 'Mika turns, and Kurosawa waits.')).toBe(`${MIKA} turns, and waits.`);
  });
});

describe('a name that is an ordinary word as well', () => {
  it('is somebody\'s where it is written large inside a sentence, and a word wherever it may be one', () => {
    const cast = [member(MIKA, 'Violet Mori')];
    expect(filmed(cast, [], 'The glass falls and Violet cuts the gate; then Violet\'s blade drops.')).toBe(`The glass falls and ${MIKA} cuts the gate; then ${MIKA}'s blade drops.`);
    for (const kept of ['Violet light floods the yard. Violet over the street bursts.', 'A violet light floods the yard.', 'THE GATE IN VIOLET opens.']) expect(filmed(cast, [], kept)).toBe(kept);
    // Of a name that is nothing but such words, no single one is anybody's.
    expect(filmed([member(REN, 'Iron Man')], [], 'He runs for the Iron Gate, and Iron Man falls.')).toBe(`He runs for the Iron Gate, and ${REN} falls.`);
  });

  it('is that of the one who has none, where only who-is-who knows it', () => {
    expect(filmed([member(MIKA, 'Mika'), member(REN)], ['Mika', 'Ash'], 'Ash over the street bursts, and Ash cuts the gate.')).toBe(`Ash over the street bursts, and ${REN} cuts the gate.`);
  });
});
