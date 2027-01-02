import { describe, expect, it } from 'vitest';

import {
  fightLookTold,
  fightMomentsToLookAt,
  fightMomentsToLookAtAgain,
  isFightSettled,
  MANGA_FIGHT_LOOK_PROMPT,
  MANGA_FIGHT_LOOK_SCHEMA,
  MOST_FIGHT_PANELS,
  settleFightLooks,
  type FightLook,
} from '@/lib/manga-fight-looks';
import type { MangaMoment } from '@/lib/manga-page-reading';

const CAST = [{ screenName: 'THE HERON' }, { screenName: 'THE ANVIL' }];
const moment = (extra: Partial<MangaMoment> = {}): MangaMoment => ({
  page: 1, box: { top: 0, left: 0, bottom: 500, right: 1000 }, moment: 'A clash.', camera: 'wide', lines: [], sounds: [], weight: 3, leaveOut: false, seconds: 2,
  who: ['THE HERON', 'THE ANVIL'], ...extra,
});
const look = (at: number, gStriker: string, hTarget: string, eResult: string, fMoment: string): FightLook => ({ moment: at, answer: { gStriker, hTarget, eResult, fMoment } });

describe('which fight panels are looked at alone', () => {
  it('is every filmed panel with somebody in it and a place on its page, one person alone too, in the order they are filmed', () => {
    const moments = [
      moment(),
      moment({ who: ['THE HERON'] }),
      moment({ box: null }),
      moment({ leaveOut: true }),
      moment({ who: undefined }),
      moment({ who: [] }),
    ];
    expect(fightMomentsToLookAt(moments)).toEqual([0, 1, 4]);
  });

  it('keeps the panels with the most of the clip when there are more than Kie takes at once', () => {
    const moments = Array.from({ length: 12 }, (_, index) => moment({ seconds: index === 3 || index === 9 ? 0.5 : 1 + (index % 3) / 10 }));
    const asked = fightMomentsToLookAt(moments);
    expect(asked).toHaveLength(MOST_FIGHT_PANELS);
    expect(asked).not.toContain(3);
    expect(asked).not.toContain(9);
    expect(asked).toEqual([...asked].sort((one, other) => one - other));
    expect(fightMomentsToLookAt(moments, 2)).toHaveLength(2);
  });
});

describe('the look at a fight panel', () => {
  it('is the panel look, with who acts on whom named last, once every limb is followed home', () => {
    const properties = Object.keys(MANGA_FIGHT_LOOK_SCHEMA.properties as Record<string, unknown>);
    expect(properties.slice(-2)).toEqual(['gStriker', 'hTarget']);
    expect([...properties].sort()).toEqual(properties);
    expect(MANGA_FIGHT_LOOK_SCHEMA.required).toEqual(properties);
    expect(MANGA_FIGHT_LOOK_PROMPT).toMatch(/aLimbs: [\s\S]*gStriker: [\s\S]*hTarget: [\s\S]*\nAnswer with JSON in the given schema\.$/);
    expect(MANGA_FIGHT_LOOK_PROMPT.match(/Answer with JSON/g)).toHaveLength(1);
  });
});

describe('what the looks at a panel come to', () => {
  it('is what most of them saw, by screen name however they spelled it, with what the rest saw beside it', () => {
    const [reading] = settleFightLooks([
      look(4, 'the heron', 'THE ANVIL', 'blocked or caught', 'Her kick meets his glove.'),
      look(4, 'THE ANVIL', 'THE HERON', 'lands', 'His glove hits her leg.'),
      look(4, 'THE HERON', 'the anvil', 'blocked or caught', 'She kicks; he catches it.'),
    ], CAST);
    expect(reading).toEqual({
      moment: 4, agree: 2, of: 3, striker: 'THE HERON', target: 'THE ANVIL', result: 'blocked or caught',
      seen: 'Her kick meets his glove.', otherwise: ['His glove hits her leg.'],
    });
    expect(isFightSettled(reading)).toBe(true);
  });

  it('is settled only by two looks or more that mostly agree, and a third is asked of the rest', () => {
    const readings = settleFightLooks([
      look(0, 'THE HERON', 'THE ANVIL', 'lands', 'She hits him.'),
      look(0, 'THE HERON', 'THE ANVIL', 'lands', 'Her fist lands on his jaw.'),
      look(1, 'THE HERON', 'THE ANVIL', 'lands', 'She hits him.'),
      look(1, 'THE ANVIL', 'THE HERON', 'lands', 'He hits her.'),
      look(2, 'THE HERON', 'THE ANVIL', 'misses', 'She swings at air.'),
      look(5, 'THE HERON', 'THE ANVIL', 'lands', ''),
    ], CAST);
    expect(readings.map(({ moment: at, agree, of }) => [at, agree, of])).toEqual([[0, 2, 2], [1, 1, 2], [2, 1, 1]]);
    expect(readings.map(isFightSettled)).toEqual([true, false, false]);
    // A panel nobody answered for gets no third look: there is nothing to settle.
    expect(fightMomentsToLookAtAgain(readings, [0, 1, 2, 5])).toEqual([1, 2]);
  });

  it('names nobody it cannot find in the cast, and reads an unknown result as no strike', () => {
    const [reading] = settleFightLooks([look(0, 'A FERRYMAN', '', 'explodes', 'Someone runs past.')], CAST);
    expect(reading).toMatchObject({ striker: '', target: '', result: 'no strike' });
  });
});

describe('what the script\'s writer is told of a panel', () => {
  it('is where the two bodies meet as well, so that a tackle is not told as a strike of the hand', () => {
    // Three looks at one splash page called it a punch, a tackle and a fall (2026-12-31).
    const meets = 'The heron\'s shoulder is in THE ANVIL\'s belly, her arms round his waist.';
    const tackle = { moment: 3, answer: { aLimbs: [], bNearest: meets, eResult: 'lands', fMoment: 'She drives him back with her whole body.', gStriker: 'THE HERON', hTarget: 'THE ANVIL' } };
    const [reading] = settleFightLooks([tackle, tackle], CAST);
    expect(fightLookTold(reading)).toBe('Looked at alone by 2 others, who all saw: She drives him back with her whole body. THE HERON acts on THE ANVIL, and it lands. Where they meet, as one of them saw it: "THE HERON\'s shoulder is in THE ANVIL\'s belly, her arms round his waist".');
    expect(MANGA_FIGHT_LOOK_PROMPT).toContain('whoever drives the other along with the whole body tackles them, and strikes with no hand');
    expect(MANGA_FIGHT_LOOK_PROMPT).toContain('whose hand, foot or power is on it: when nobody\'s is, nobody struck it');
  });

  it('is what was seen, as how it is, when the looks agree', () => {
    expect(fightLookTold({ moment: 0, agree: 2, of: 2, striker: 'THE HERON', target: 'THE ANVIL', result: 'lands', seen: 'Her fist lands on his jaw', otherwise: [] }))
      .toBe('Looked at alone by 2 others, who all saw: Her fist lands on his jaw. THE HERON acts on THE ANVIL, and it lands.');
    expect(fightLookTold({ moment: 0, agree: 2, of: 3, striker: 'THE HERON', target: 'THE ANVIL', result: 'no strike', seen: 'They circle.', otherwise: ['He waits.'] }))
      .toBe('Looked at alone by 3 others, 2 of whom saw: They circle. THE HERON acts on THE ANVIL.');
  });

  it('is every account of a panel nobody strikes in: that nobody does is all the looks agree on', () => {
    // One of two looks had the fighters turned round, and it was told as what both saw (2026-12-31).
    const [reading] = settleFightLooks([
      look(2, '', '', 'no strike', 'THE ANVIL crouches beside THE HERON, who lies on the floor.'),
      look(2, '', '', 'no strike', 'THE HERON lands beside THE ANVIL, who lies on the floor.'),
      look(2, 'THE HERON', 'THE ANVIL', 'lands', 'She stamps on him.'),
    ], CAST);
    expect(reading).toMatchObject({ agree: 2, of: 3, also: ['THE HERON lands beside THE ANVIL, who lies on the floor.'], otherwise: ['She stamps on him.'] });
    expect(fightLookTold(reading)).toBe('Looked at alone by 3 others, 2 of whom saw nobody strike. One saw: "THE ANVIL crouches beside THE HERON, who lies on the floor"; another: "THE HERON lands beside THE ANVIL, who lies on the floor"; another: "She stamps on him". Where they take one for the other, see for yourself whose body each is, by what is on its torso.');
    // With one account there is nothing to choose between.
    expect(fightLookTold({ moment: 2, agree: 2, of: 2, striker: '', target: '', result: 'no strike', seen: 'They wait.', otherwise: [] }))
      .toBe('Looked at alone by 2 others, who all saw nobody strike. One saw: "They wait". Where they take one for the other, see for yourself whose body each is, by what is on its torso.');
  });

  it('is every account, to be checked against the drawing, when they do not agree or only one looked', () => {
    const told = fightLookTold({ moment: 1, agree: 1, of: 2, striker: 'THE HERON', target: 'THE ANVIL', result: 'lands', seen: 'She hits him.', otherwise: ['He hits her.'] });
    expect(told).toBe('Looked at alone by 2 others, who do not agree. One saw: "She hits him"; another: "He hits her". See for yourself which the drawing shows, following each limb from the hand or the foot to its body.');
    expect(fightLookTold({ moment: 1, agree: 1, of: 1, striker: '', target: '', result: 'misses', seen: 'A swing.', otherwise: [] }))
      .toMatch(/^Looked at alone by one other, not checked\. One saw: "A swing"\. See for yourself/);
    expect(fightLookTold(undefined)).toBe('');
  });
});
