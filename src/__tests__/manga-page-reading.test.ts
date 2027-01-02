import { describe, expect, it } from 'vitest';

import {
  chooseMangaMoments,
  mangaMostSpeechSeconds,
  mangaMomentCount,
  mangaAnsweringLineRules,
  mangaMostMoments,
  mangaPanelPlace,
  mangaShapeOfMoments,
  mangaShapeOfPage,
  mangaSpeechSeconds,
  orderMangaPanels,
  planMangaMoments,
  readMangaBox,
  type MangaBox,
  type MangaPage,
  type MangaPanel,
  mangaLinesLeftOut,
  mangaShapeOfPageFilm,
} from '@/lib/manga-page-reading';

const ROWS: MangaPage = { shape: 'portrait', layout: 'rows' };

function panel(name: string, box: [number, number, number, number] | null, more: Partial<MangaPanel> = {}): MangaPanel {
  const place: MangaBox | null = box ? { top: box[0], left: box[1], bottom: box[2], right: box[3] } : null;
  return { page: 1, box: place, moment: name, camera: '', lines: [], sounds: [], weight: 3, leaveOut: false, ...more };
}

const names = (panels: readonly MangaPanel[]) => panels.map(({ moment }) => moment).join(' ');
const says = (spoken: string) => ({ kind: 'speech' as const, speaker: 'THE COURIER', words: spoken, spoken });

describe('the reading order', () => {
  // A 2-1-2 page, listed the way a model that reads left to right would list it.
  const page = [
    panel('b', [0, 0, 300, 480]), panel('a', [0, 520, 300, 1000]),
    panel('c', [330, 0, 640, 1000]),
    panel('e', [670, 0, 1000, 560]), panel('d', [670, 600, 1000, 1000]),
  ];

  it('reads a manga page from the right, and a western one from the left', () => {
    expect(names(orderMangaPanels(page, 'right-to-left', [ROWS]))).toBe('a b c d e');
    expect(names(orderMangaPanels(page, 'left-to-right', [ROWS]))).toBe('b a c e d');
  });

  it('reads a tall panel before the two stacked beside it only when it stands on the first side', () => {
    const tallRight = [panel('b', [0, 0, 490, 450]), panel('c', [510, 0, 1000, 450]), panel('a', [0, 500, 1000, 1000])];
    expect(names(orderMangaPanels(tallRight, 'right-to-left', [ROWS]))).toBe('a b c');
    expect(names(orderMangaPanels(tallRight, 'left-to-right', [ROWS]))).toBe('b c a');
  });

  it('keeps rows apart when their borders slant into each other', () => {
    const slanted = [panel('a', [0, 480, 330, 1000]), panel('b', [0, 0, 290, 510]), panel('c', [295, 0, 700, 1000]), panel('d', [680, 0, 1000, 1000])];
    expect(names(orderMangaPanels([...slanted].reverse(), 'right-to-left', [ROWS]))).toBe('a b c d');
  });

  it('reads a four-panel strip down each column, though its rows line up', () => {
    const strip = [0, 1, 2, 3].flatMap((row) => [
      panel(`left${row + 1}`, [row * 250, 0, row * 250 + 240, 480]),
      panel(`right${row + 1}`, [row * 250, 520, row * 250 + 240, 1000]),
    ]);
    expect(names(orderMangaPanels(strip, 'right-to-left', [{ shape: 'portrait', layout: 'columns' }])))
      .toBe('right1 right2 right3 right4 left1 left2 left3 left4');
  });

  it('reads the right page of a spread whole before the left one, and a panel across both first', () => {
    const spread: MangaPage = { shape: 'landscape', layout: 'spread' };
    const pages = [
      panel('d', [350, 0, 650, 480]), panel('b', [350, 520, 650, 1000]),
      panel('e', [680, 0, 1000, 480]), panel('c', [680, 520, 1000, 1000]),
    ];
    expect(names(orderMangaPanels(pages, 'right-to-left', [spread]))).toBe('b c d e');
    expect(names(orderMangaPanels([...pages, panel('a', [0, 0, 320, 1000])], 'right-to-left', [spread]))).toBe('a b c d e');
  });

  it('reads a webtoon straight down', () => {
    const strip = [panel('c', [700, 0, 1000, 600]), panel('a', [0, 300, 200, 1000]), panel('b', [260, 0, 600, 1000])];
    expect(names(orderMangaPanels(strip, 'top-to-bottom', [{ shape: 'strip', layout: 'rows' }]))).toBe('a b c');
  });

  it('takes the pictures in the order the person gave them, whatever order the panels came in', () => {
    const two = [panel('b', [0, 0, 1000, 1000], { page: 2 }), panel('a', [0, 0, 1000, 1000], { page: 1 })];
    expect(names(orderMangaPanels(two, 'right-to-left', [ROWS, ROWS]))).toBe('a b');
  });

  it('keeps the model\'s own order on a page whose places cannot be read', () => {
    const missing = [panel('first', [0, 0, 400, 1000]), panel('second', null), panel('third', [500, 500, 1000, 1000])];
    expect(names(orderMangaPanels(missing, 'right-to-left', [ROWS]))).toBe('first second third');
    const same = [panel('first', [0, 0, 500, 500]), panel('second', [10, 10, 500, 500]), panel('third', [0, 510, 500, 1000])];
    expect(names(orderMangaPanels(same, 'right-to-left', [ROWS]))).toBe('first second third');
  });

  it('places every panel exactly once, however they are locked together', () => {
    const pinwheel = [
      panel('a', [0, 400, 300, 1000]), panel('b', [0, 0, 700, 360]), panel('c', [340, 640, 1000, 1000]),
      panel('d', [740, 0, 1000, 600]), panel('e', [340, 400, 700, 600]),
    ];
    for (const direction of ['right-to-left', 'left-to-right', 'top-to-bottom'] as const) {
      expect(names(orderMangaPanels(pinwheel, direction, [ROWS])).split(' ').sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    }
  });
});

describe('a panel\'s place', () => {
  it('refuses one with no area, and holds the rest to the page', () => {
    expect(readMangaBox({ top: 100, left: 100, bottom: 100, right: 500 })).toBeNull();
    expect(readMangaBox({ top: 0, left: 0, bottom: 500 })).toBeNull();
    expect(readMangaBox({ top: -20, left: 0, bottom: 1200, right: 500 })).toEqual({ top: 0, left: 0, bottom: 1000, right: 500 });
  });

  it('is said the way a person would point at it', () => {
    const at = (top: number, left: number, bottom: number, right: number) => mangaPanelPlace({ top, left, bottom, right });
    expect(at(0, 520, 300, 1000)).toBe('at the top right');
    expect(at(330, 0, 640, 1000)).toBe('running across the page in the middle');
    expect(at(350, 0, 650, 450)).toBe('in the middle of the page, on the left');
    expect(at(0, 0, 1000, 1000)).toBe('filling the whole page');
    expect(at(0, 600, 1000, 1000)).toBe('down the whole right side');
    expect(mangaPanelPlace(null)).toBe('');
  });
});

describe('the moments a clip films', () => {
  it('has room for one about every three to four seconds', () => {
    expect([5, 10, 15, 30, 45].map(mangaMomentCount)).toEqual([2, 3, 4, 8, 12]);
  });

  it('keeps the panels the story turns on, in reading order, and never one left out', () => {
    const story = [
      panel('a', null, { weight: 2 }), panel('b', null, { weight: 5 }), panel('c', null, { weight: 5, leaveOut: true }),
      panel('d', null, { weight: 4 }), panel('e', null, { weight: 1 }), panel('f', null, { weight: 5 }),
    ];
    expect(names(chooseMangaMoments(story, 10))).toBe('b d f');
  });

  it('spreads equally heavy panels over the pages instead of filming the first ones', () => {
    const flat = Array.from({ length: 12 }, (_, index) => panel(String(index), null));
    const told = chooseMangaMoments(flat, 10).map(({ moment }) => Number(moment));
    expect(told[0]).toBe(0);
    expect(told[2]).toBe(11);
    expect(told[1]).toBeGreaterThan(3);
    expect(told[1]).toBeLessThan(8);
  });

  it('films every panel of a short page, and the seconds always add up to the clip', () => {
    for (const duration of [5, 10, 15, 30, 45]) {
      for (const size of [1, 2, 5, 24]) {
        const moments = chooseMangaMoments(Array.from({ length: size }, (_, index) => panel(String(index), null, { weight: 1 + (index % 5) })), duration);
        expect(moments).toHaveLength(Math.min(size, mangaMomentCount(duration)));
        expect(moments.reduce((all, { seconds }) => all + seconds, 0)).toBe(duration);
        expect(Math.min(...moments.map(({ seconds }) => seconds))).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('gives a panel with a line to say longer than a silent one of the same weight', () => {
    const [talking, silent] = chooseMangaMoments([panel('a', null, { lines: [says('You are late, and the storm is not.')] }), panel('b', null)], 10);
    expect(talking.seconds).toBeGreaterThan(silent.seconds);
  });

  it('keeps a fight to a line or two, and leaves the shortest one a last word', () => {
    const panels = [
      panel('a', null, { lines: [says('Let us see how well you stand.')], weight: 3 }),
      panel('b', null, { lines: [says('I can go all out against you.')], weight: 4 }),
      panel('c', null, { lines: [says('Oh, wow.')], weight: 5 }),
    ];
    const heard = (seconds: number, action: boolean) => chooseMangaMoments(panels, seconds, action).flatMap(({ lines }) => lines.map(({ spoken }) => spoken));
    expect(heard(15, false)).toHaveLength(3);
    expect(heard(15, true)).toEqual(['Oh, wow.']);
    expect(heard(5, true)).toEqual(['Oh, wow.']);
    expect(mangaMostSpeechSeconds(15, true)).toBe(4.5);
    // The line a reader is told to write, about eight words, is said in a fight of the default length too.
    expect(heard(10, true)).toEqual(['Oh, wow.']);
    const one = (seconds: number, line: string) => chooseMangaMoments([panel('a', null, { lines: [says(line)] }), panel('b', null)], seconds, true).flatMap(({ lines }) => lines);
    expect(one(10, 'You should never have come back here alone.')).toHaveLength(1);
    expect(one(10, 'お前はここへ戻るべきではなかった')).toHaveLength(1);
    expect(one(5, 'You should never have come back here alone.')).toHaveLength(0);
    expect(mangaMostSpeechSeconds(10, true)).toBeLessThan(4.3);
    expect(mangaMostSpeechSeconds(5, true)).toBeCloseTo(2.1);
  });

  it('ends a fight on a line and the answer to it, when its pages do', () => {
    // The pages of a paid clip end on a line of seven words and the other one's reply of six, which was left out (2026-12-27).
    const by = (speaker: string, spoken: string, kind: 'speech' | 'narration' = 'speech') => ({ kind, speaker, words: spoken, spoken });
    const [line, reply, aside] = [by('THE COURIER', 'You\'re going to pay for this bridge.'), by('THE GUARD', 'Who asked you to cross it?'), by('', 'The city will never survive these two.', 'narration')];
    const fight = [panel('kick', null, { weight: 4 }), panel('throw', null, { weight: 2 }), panel('blast', null, { weight: 5 })];
    const heard = (panels: MangaPanel[], seconds = 15, action = true) => planMangaMoments(panels, panels.map((_, index) => ({ panel: index + 1, seconds: seconds / panels.length })), seconds, action)!
      .flatMap(({ lines }) => lines.map(({ spoken }) => spoken));
    expect(heard([...fight, panel('talk', null, { weight: 5, lines: [line] }), panel('grin', null, { weight: 4, lines: [reply, aside] })])).toEqual([line.spoken, reply.spoken]);
    // Both in one panel, and whatever was said before them goes first.
    expect(heard([panel('boast', null, { weight: 5, lines: [by('THE GUARD', 'Let us see how well you stand.')] }), ...fight, panel('talk', null, { weight: 3, lines: [line, reply] })])).toEqual([line.spoken, reply.spoken]);
    // Speeches a fight opens on hold it up, one person's two lines are no answer, and a short clip has no time for both.
    expect(heard([panel('talk', null, { weight: 4, lines: [line] }), panel('grin', null, { weight: 5, lines: [reply] }), ...fight])).toEqual([reply.spoken]);
    expect(heard([...fight, panel('talk', null, { weight: 4, lines: [line] }), panel('grin', null, { weight: 5, lines: [by('THE COURIER', reply.spoken)] })])).toEqual([reply.spoken]);
    expect(heard([...fight.slice(1), panel('talk', null, { weight: 4, lines: [line] }), panel('grin', null, { weight: 5, lines: [reply] })], 10)).toEqual([reply.spoken]);
    // What there is room for as it is stays: nobody loses a word to it.
    const short = [panel('cry', null, { weight: 5, lines: [by('THE GUARD', 'Oh!')] }), ...fight, panel('grin', null, { lines: [by('THE COURIER', 'Again?'), by('THE GUARD', 'Again.')] })];
    expect(heard(short)).toEqual(['Oh!', 'Again?', 'Again.']);

    // Two lines of the eight words a reader is told to write fit the default length.
    const [long, answer] = [by('THE COURIER', 'You are going to pay for this bridge.'), by('THE GUARD', 'Then come and take it from me, courier.')];
    for (const [first, second] of [[2, 5], [4, 3], [3, 3]]) {
      expect(heard([...fight, panel('talk', null, { weight: first, lines: [long] }), panel('grin', null, { weight: second, lines: [answer] })])).toEqual([long.spoken, answer.spoken]);
    }
    // The last panel's own line and answer are the ending, whoever speaks in the one before it.
    expect(heard([...fight, panel('taunt', null, { weight: 5, lines: [by('THE COURIER', 'Is that all you have left?')] }), panel('talk', null, { weight: 3, lines: [line, reply] })])).toEqual([line.spoken, reply.spoken]);
    // A panel too many never costs the line that is answered.
    const crowded = [...fight, ...fight.slice(0, 2), panel('talk', null, { weight: 1, lines: [line] }), panel('grin', null, { weight: 3, lines: [reply] })];
    expect(heard(crowded)).toEqual([line.spoken, reply.spoken]);
    // Two lines with no time for both cost no act either: the lightest panel goes, as in any plan.
    const wordy = [...fight, ...fight.slice(0, 2), panel('talk', null, { weight: 1, lines: [by('THE COURIER', 'One day you are going to pay me for every stone of this bridge.')] }), panel('grin', null, { weight: 3, lines: [by('THE GUARD', 'Then you had better start counting them all now, my friend.')] })];
    expect(planMangaMoments(wordy, wordy.map((_, index) => ({ panel: index + 1, seconds: 2 })), 15, true)!.map(({ moment }) => moment)).toEqual(['kick', 'throw', 'blast', 'kick', 'throw', 'grin']);
    // An answer lettered in two balloons is an answer too, whoever spoke in the panel before.
    const split = panel('talk', null, { weight: 3, lines: [line, reply, by('THE GUARD', 'Nobody ever has.')] });
    expect(heard([...fight, split])).toEqual([line.spoken, reply.spoken]);
    expect(heard([...fight, panel('taunt', null, { weight: 5, lines: [by('THE GUARD', 'Is that all you have left?')] }), split])).toEqual([line.spoken, reply.spoken]);
    // A caption beside them takes the place of neither, and of three things said last, the last two are the ending.
    expect(heard([...fight, panel('talk', null, { weight: 3, lines: [aside, line, reply] })])).toEqual([line.spoken, reply.spoken]);
    expect(heard([...fight, panel('talk', null, { weight: 3, lines: [by('THE GUARD', 'Well?'), line, reply] })])).toEqual([line.spoken, reply.spoken]);
  });

  it('keeps what else a long fight has time to say beside its ending', () => {
    const by = (speaker: string, spoken: string) => ({ kind: 'speech' as const, speaker, words: spoken, spoken });
    const early = ['You came back to this bridge alone.', 'Nobody walks out of here twice, courier.', 'Then I will only need the once.'];
    const story = [
      ...early.map((spoken, index) => panel(`early ${index}`, null, { weight: 5 - index, lines: [by('THE GUARD', spoken)] })),
      panel('kick', null), panel('throw', null), panel('blast', null), panel('fall', null),
      panel('talk', null, { weight: 2, lines: [by('THE COURIER', 'You\'re going to pay for this bridge.')] }),
      panel('grin', null, { weight: 2, lines: [by('THE GUARD', 'Who asked you to cross it?')] }),
    ];
    const heard = planMangaMoments(story, story.map((_, index) => ({ panel: index + 1, seconds: 5 })), 45, true)!.flatMap(({ lines }) => lines.map(({ spoken }) => spoken));
    expect(heard).toEqual([early[0], early[1], 'You\'re going to pay for this bridge.', 'Who asked you to cross it?']);
    expect(mangaAnsweringLineRules(15).join('\n')).toContain('nobody else speaks in the film');
    expect(mangaAnsweringLineRules(45).join('\n')).not.toContain('nobody else speaks');
  });

  it('gives a line in another script the time it takes to say', () => {
    // Twenty-two syllables in eight words: timed by the word, its shot would end before it does.
    expect(mangaSpeechSeconds('네가 여기까지 살아서 돌아올 줄은 정말 꿈에도 몰랐다')).toBeCloseTo(22 / 6.5 + 0.3);
    expect(mangaSpeechSeconds('Ты вернулся сюда совсем один')).toBeGreaterThan(mangaSpeechSeconds('You came back here alone'));
  });

  it('asks whoever plans a fight for that last exchange, where a clip has the time', () => {
    expect(mangaAnsweringLineRules(15).join('\n')).toMatch(/ends on a line and somebody else's answer.*last two/);
    expect(mangaAnsweringLineRules(10)).toHaveLength(1);
  });

  it('cuts speech from the lightest panel first until the clip has room for the drawing', () => {
    const long = 'I have waited for this moment every single day since the village burned to the ground';
    const moments = chooseMangaMoments([
      panel('light', null, { weight: 1, lines: [says(long)] }),
      panel('heavy', null, { weight: 5, lines: [says('You came back.')] }),
      panel('last', null, { weight: 3, lines: [says('')] }),
    ], 10);
    expect(moments.map(({ lines }) => lines.length)).toEqual([0, 1, 0]);
  });

  it('answers nothing when there is nothing it may film', () => {
    expect(chooseMangaMoments([panel('a', null, { leaveOut: true })], 10)).toEqual([]);
  });
});

describe('the moments of a plan', () => {
  const comic = ['a', 'b', 'c', 'd', 'e', 'f'].map((name, index) => panel(name, null, { weight: 1 + (index % 5), leaveOut: name === 'c' }));
  const plan = (...entries: Array<[number, number]>) => entries.map(([number, seconds]) => ({ panel: number, seconds }));

  it('are its panels, once each and in reading order, never one left out or one that is not there', () => {
    const moments = planMangaMoments(comic, plan([4, 3], [1, 2], [4, 9], [3, 2], [40, 2], [6, 5]), 10)!;
    expect(names(moments)).toBe('a d f');
    expect(moments.map(({ seconds }) => seconds)).toEqual([2, 3, 5]);
  });

  it('add up to the clip, with time for each line, whatever seconds were asked for', () => {
    const talking = [panel('a', null, { lines: [says('You are late, and the storm is not.')] }), panel('b', null)];
    for (const seconds of [0, -4, Number.NaN, 1, 90]) {
      const [line, look] = planMangaMoments(talking, plan([1, seconds], [2, 1]), 10)!;
      expect(line.seconds + look.seconds).toBe(10);
      expect(line.seconds).toBeGreaterThan(mangaSpeechSeconds('You are late, and the storm is not.'));
    }
  });

  it('are never shorter than what is said in them, whatever the plan asked for', () => {
    const line = 'You are late, and the storm is not.';
    const crowded = [panel('a', null, { lines: [says(line)] }), panel('b', null), panel('c', null), panel('d', null)];
    const twoLines = [panel('a', null, { lines: [says('You are late, and so am I.'), says('Then we had better begin right now.')] }), panel('b', null), panel('c', null), panel('d', null)];
    for (const [panels, seconds] of [[crowded, 4], [twoLines, 2.5]] as const) {
      for (const moments of [planMangaMoments(panels, panels.map((_, index) => ({ panel: index + 1, seconds })), 10)!, chooseMangaMoments(panels, 10)]) {
        expect(moments.reduce((all, moment) => all + moment.seconds, 0)).toBe(10);
        for (const moment of moments) {
          expect(moment.seconds).toBeGreaterThanOrEqual(moment.lines.reduce((all, { spoken }) => all + mangaSpeechSeconds(spoken), 0));
        }
        expect(moments[0].lines.length).toBeGreaterThan(0);
      }
    }
  });

  it('are never more than there is time for, and the last one is how the story ends', () => {
    expect([5, 10, 15, 30, 45].map((seconds) => mangaMostMoments(seconds))).toEqual([2, 4, 6, 12, 18]);
    const long = Array.from({ length: 9 }, (_, index) => panel(String(index + 1), null, { weight: index === 8 ? 1 : 3 }));
    const moments = planMangaMoments(long, long.map((_, index) => ({ panel: index + 1, seconds: 2 })), 10)!;
    expect(moments).toHaveLength(4);
    expect(moments.at(-1)?.moment).toBe('9');
  });

  it('give a page with nothing in the film a place, but never the place of how the story ends', () => {
    // Filmed from its pages, a plan that took all its panels from one of them: the last one is the lightest of all.
    const first = Array.from({ length: 9 }, (_, index) => panel(`a${index + 1}`, null, { weight: index === 8 ? 1 : 3 }));
    const pages = [...first, panel('b', null, { page: 2, weight: 5 }), panel('c', null, { page: 3, weight: 5 })];
    const moments = planMangaMoments(pages, first.map((_, index) => ({ panel: index + 1, seconds: 2 })), 10, false, true)!;
    expect(new Set(moments.map(({ page }) => page))).toEqual(new Set([1, 2, 3]));
    expect(names(moments)).toContain('a9');
  });

  it('are none when too little of the plan can be filmed, so the weights choose instead', () => {
    expect(planMangaMoments(comic, [], 10)).toBeNull();
    expect(planMangaMoments(comic, plan([2, 10]), 10)).toBeNull();
    expect(planMangaMoments([comic[0]], plan([1, 10]), 10)).toHaveLength(1);
    // Two acts stretched over half a minute are two held pictures.
    const long = Array.from({ length: 12 }, (_, index) => panel(String(index), null));
    expect(planMangaMoments(long, plan([1, 2], [5, 3]), 30)).toBeNull();
    expect(planMangaMoments(long, plan([1, 6], [4, 8], [5, 8], [9, 8]), 30)).toHaveLength(4);
  });
});

describe('how long a line takes', () => {
  it('counts words where a script has them and characters where it does not', () => {
    expect(mangaSpeechSeconds('')).toBe(0);
    expect(mangaSpeechSeconds('...!?')).toBe(0);
    expect(mangaSpeechSeconds('You came back to us alive')).toBeCloseTo(6 / 3 + 0.3);
    // As long as the lines of the paid clips took: six words 2.4 s, seven 1.6 and eight 2.4 (2026-12-27).
    expect(mangaSpeechSeconds('You\'re going to pay for this bridge.')).toBeLessThan(3.1);
    expect(mangaSpeechSeconds('遅かったな')).toBeCloseTo(6 / 6.5 + 0.3);
  });
});

describe('the clip\'s shape', () => {
  it('follows the panels it films, not the page they are on', () => {
    const wide = [panel('a', [0, 0, 300, 1000]), panel('b', [330, 0, 640, 1000])];
    const tall = [panel('a', [0, 0, 900, 330]), panel('b', [0, 340, 900, 660])];
    expect(mangaShapeOfMoments(wide, [ROWS])).toBe('16:9');
    expect(mangaShapeOfMoments(tall, [ROWS])).toBe('9:16');
  });

  it('reads the same place as wider on a spread than on a page', () => {
    const half = [panel('a', [0, 0, 500, 500])];
    expect(mangaShapeOfMoments(half, [ROWS])).toBe('3:4');
    expect(mangaShapeOfMoments(half, [{ shape: 'landscape', layout: 'spread' }])).toBe('4:3');
  });

  it('falls back to the page\'s own shape', () => {
    expect(mangaShapeOfMoments([panel('a', null)], [ROWS])).toBe('3:4');
    expect(mangaShapeOfPage({ shape: 'strip', layout: 'rows' })).toBe('9:16');
    expect(mangaShapeOfPage(undefined)).toBe('3:4');
  });
});

describe('a film made from the pages themselves', () => {
  const by = (speaker: string, spoken: string, kind: 'speech' | 'narration' = 'speech') => ({ kind, speaker, words: spoken, spoken });
  const on = (page: number, moment: string, lines: ReturnType<typeof by>[] = [], weight = 3) => ({
    page, box: { top: 0, left: 0, bottom: 500, right: 1000 }, moment, who: [], camera: '', lines, sounds: [], weight, leaveOut: false,
  });

  it('lets a fight speak for up to half of it, so that the line its last answer answers is heard', () => {
    // Pages 136 to 139, of 2026-12-31: the threat was dropped for an exclamation, and nobody was told.
    const panels = [
      on(1, 'He falls.'), on(2, 'The door.'), on(2, 'The crouch.'), on(3, 'The tower breaks.', [], 5), on(3, 'The dust.'), on(4, 'They stand.', [], 2),
      on(4, 'He threatens.', [by('THE WARDEN', 'I am going to pin this on you.')], 5),
      on(4, 'He grins.', [by('THE COURIER', 'Who are you to say anything?'), by('', 'The whole city is watching this, and it cannot survive two monsters like them!', 'narration'), by('THE CROWD', 'Oh, no!')], 5),
    ];
    const heard = (fromPages: boolean) => chooseMangaMoments(panels, 15, true, fromPages).flatMap(({ lines }) => lines.map(({ spoken }) => spoken));
    expect(heard(true)).toEqual(['I am going to pin this on you.', 'Who are you to say anything?', 'Oh, no!']);
    // Told in words to another film model, a fight still talks less.
    expect(heard(false)).not.toContain('I am going to pin this on you.');
  });

  it('names every line there is no time for, in the order of the pages, and none of a panel that is never filmed', () => {
    const panels = [
      on(1, 'One.', [by('THE COURIER', 'Run.')]), on(1, 'Two.', [by('THE WARDEN', 'Stop right there.'), by('THE WARDEN', '...')]),
      { ...on(1, 'Three.', [by('THE WARDEN', 'Look at me.')]), leaveOut: true },
    ];
    expect(mangaLinesLeftOut(panels, [{ ...panels[0], seconds: 2 }]).map(({ spoken }) => spoken)).toEqual(['Stop right there.']);
    expect(mangaLinesLeftOut(panels, panels.map((panel) => ({ ...panel, seconds: 2 })))).toEqual([]);
  });

  it('is wide like an anime, tall for a webtoon, and as a single drawing is for that drawing alone', () => {
    const tall = { top: 0, left: 0, bottom: 1000, right: 500 };
    const portrait = { shape: 'portrait', layout: 'rows' } as const;
    // Six wide and tall panels came out 4:3, which is no anime's shape (2026-12-31).
    expect(mangaShapeOfPageFilm({ direction: 'right-to-left', pages: [portrait, portrait], panels: [{ box: tall }, { box: null }, { box: tall }] })).toBe('16:9');
    expect(mangaShapeOfPageFilm({ direction: 'top-to-bottom', pages: [{ shape: 'strip', layout: 'rows' }], panels: [{ box: tall }, { box: tall }] })).toBe('9:16');
    expect(mangaShapeOfPageFilm({ direction: 'right-to-left', pages: [portrait], panels: [{ box: { top: 0, left: 0, bottom: 1000, right: 1000 } }] })).toBe('3:4');
  });
});
