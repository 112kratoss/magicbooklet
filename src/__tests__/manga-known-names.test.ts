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
