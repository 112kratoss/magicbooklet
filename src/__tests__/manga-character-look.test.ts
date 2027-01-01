import { describe, expect, it } from 'vitest';

import {
  armsTold,
  armsToLookAtAgain,
  MANGA_ARMS_PROMPT,
  MANGA_ARMS_SCHEMA,
  mangaArmsRequest,
  MOST_LOOK_PICTURES,
  panelsToKnowThemBy,
  settleArms,
} from '@/lib/manga-character-look';
import type { MangaPanel } from '@/lib/manga-page-reading';

const panel = (extra: Partial<MangaPanel> = {}): MangaPanel => ({
  page: 1, box: { top: 0, left: 0, bottom: 500, right: 1000 }, moment: 'She turns.', camera: 'medium view', lines: [], sounds: [], weight: 3, leaveOut: false, who: ['THE HERON'], ...extra,
});
const look = (screenName: string, bSleevesEnd: string, cOnTheArms = 'nothing', dTop = 'Dark shirt, round neck.') => ({ screenName, answer: { aPictures: [], bSleevesEnd, cOnTheArms, dTop } });

describe('the panels somebody\'s arms are looked at in', () => {
  it('are those where they are drawn large, before the wide ones where they are tiny', () => {
    const panels = [
      panel({ camera: 'Wide view down a passage' }),
      panel({ box: { top: 0, left: 0, bottom: 200, right: 400 } }),
      panel({ who: ['THE ANVIL'] }),
      panel({ who: ['the heron', 'THE ANVIL'], camera: 'close-up' }),
      panel({ box: null }),
      panel({ leaveOut: true }),
      panel(),
    ];
    expect(panelsToKnowThemBy(panels, 'THE HERON')).toEqual([6, 3, 1, 0]);
    expect(panelsToKnowThemBy(Array.from({ length: 9 }, () => panel()), 'THE HERON')).toHaveLength(MOST_LOOK_PICTURES);
  });
});

describe('the look at somebody\'s arms', () => {
  it('goes through the pictures one by one before it says where the sleeves end', () => {
    expect(Object.keys(MANGA_ARMS_SCHEMA.properties as object)).toEqual(['aPictures', 'bSleevesEnd', 'cOnTheArms', 'dTop']);
    expect(MANGA_ARMS_PROMPT).toContain('never from one where it is too small');
    expect(mangaArmsRequest('white spiky hair; blue eyes; black shirt', 2)).toBe('The character is the one with white spiky hair, blue eyes.\n\n2 pictures are attached.');
  });

  it('is told as how it is once two agree, and asked a third time when they do not', () => {
    const [heron, anvil] = settleArms([
      look('THE HERON', 'above the elbow', 'nothing.'), look('THE HERON', 'above the elbow'),
      look('THE ANVIL', 'at the wrist'), look('THE ANVIL', 'at the shoulder', 'two bands on each wrist, on the skin'),
    ]);
    expect(armsTold(heron)).toBe('The arms, looked at alone by 2 others: the sleeves end above the elbow, and below them is bare skin. On the arms: nothing. The top: Dark shirt, round neck.');
    expect(armsTold(anvil)).toBe('');
    expect(armsToLookAtAgain([heron, anvil], ['THE HERON', 'THE ANVIL'])).toEqual(['THE ANVIL']);
    const [settled] = settleArms([look('THE ANVIL', 'at the wrist'), look('THE ANVIL', 'at the shoulder', 'two bands on each wrist, on the skin'), look('THE ANVIL', 'at the shoulder')]);
    expect(armsTold(settled)).toContain('looked at alone by 3 others, 2 of whom saw the same: there are no sleeves, and the arms are bare. On the arms: two bands on each wrist, on the skin.');
    expect(armsToLookAtAgain([settled], ['THE ANVIL'])).toEqual([]);
    expect(armsTold(settleArms([look('THE ANVIL', 'at the wrist'), look('THE ANVIL', 'at the wrist')])[0])).toContain('the sleeves end at the wrist. On');
  });

  it('counts nothing of a look that could not see the arms', () => {
    const [reading] = settleArms([look('THE HERON', 'not seen'), look('THE HERON', 'above the elbow')]);
    expect(armsTold(reading)).toBe('');
    expect(armsToLookAtAgain([reading], ['THE HERON'])).toEqual(['THE HERON']);
    expect(armsTold(undefined)).toBe('');
    expect(settleArms([look('THE HERON', 'on the moon')])).toEqual([]);
  });
});
