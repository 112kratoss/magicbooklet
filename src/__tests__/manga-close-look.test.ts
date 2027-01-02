import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { crc32 } from 'node:zlib';

import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  blowsToLookAtAgain,
  buildMangaStoryPrompt,
  MANGA_CAST_PROMPT,
  MANGA_CAST_SCHEMA,
  MANGA_PANEL_LOOK_PROMPT,
  MANGA_PANEL_LOOK_SCHEMA,
  MANGA_SHEET_PROMPT,
  MANGA_SHEET_SCHEMA,
  MANGA_STORY_SCHEMA,
  mangaCastRequest,
  mangaPanelLookRequest,
  mangaSheetRequest,
  mangaStoryRequest,
  panelsToLookAt,
  settledReading,
  sheetsToDraw,
} from '@/lib/manga-close-look';
import { mangaAnsweringLineRules } from '@/lib/manga-page-reading';
import { StudioPicturesRefusedError } from '@/lib/studio-recipe';
import { cutMangaPanels, mangaCutArea, mangaPageSize } from '@/lib/manga-panel-cuts';
import {
  buildMangaReadingPrompt,
  lookCloser,
  MANGA_BLOW_LOOKER,
  MANGA_DESIGNER,
  MANGA_DIRECTION_BUDGET_MS,
  MANGA_PANEL_LOOKER,
  MANGA_SHEET_DRAWERS,
  MANGA_STORY_EDITOR,
  writeMangaToAnimeScene,
  type MangaScene,
} from '@/lib/manga-to-anime-writer';

// An invented page of a duel. Read whole, it was taken for one in which the punch lands.
const box = (top: number, left: number, bottom: number, right: number) => ({ top, left, bottom, right });
const DUEL = {
  blockingProblem: 'none', direction: 'left-to-right', language: 'English', isActionStory: true,
  pages: [{ shape: 'portrait', layout: 'rows', panelCount: 5 }],
  cast: [
    { sourceNames: ['Ida Voss'], screenName: 'THE COURIER', look: 'A lean woman in a sleeved grey robe with black eyes.', marks: 'cropped white hair; grey robe', known: true, age: 'adult', realPerson: false },
    { sourceNames: ['Bram'], screenName: 'THE GUARD', look: 'A broad man in a blue coat.', marks: 'shaved head; blue coat', known: true, age: 'adult', realPerson: false },
  ],
  sourceWorks: ['Night Mail'], otherNames: [], gist: 'THE COURIER punches THE GUARD in the stomach.', outcome: 'THE COURIER wins.',
  panels: [
    { page: 1, box: box(0, 0, 200, 1000), moment: 'THE COURIER stands and grins.', camera: 'front-on', lines: [{ kind: 'speech', speaker: 'THE COURIER', lettering: 'Let us see how you stand.', spoken: 'Let us see how you stand.' }], sounds: [], weight: 3, leaveOut: false },
    { page: 1, box: box(210, 0, 400, 1000), moment: 'THE COURIER punches THE GUARD in the stomach.', camera: 'from the side', lines: [], sounds: ['a thud'], weight: 5, leaveOut: false },
    { page: 1, box: box(410, 0, 600, 1000), moment: 'THE GUARD swings at THE COURIER.', camera: 'low', lines: [], sounds: [], weight: 4, leaveOut: false },
    { page: 1, box: box(610, 0, 800, 1000), moment: 'THE COURIER flies into a wall.', camera: 'wide', lines: [], sounds: [], weight: 5, leaveOut: false },
    { page: 1, box: box(810, 0, 1000, 1000), moment: 'THE COURIER sits in the rubble.', camera: 'close', lines: [{ kind: 'speech', speaker: 'THE GUARD', lettering: 'Oh, wow.', spoken: 'Oh, wow.' }], sounds: [], weight: 4, leaveOut: false },
  ],
  plan: [{ atPanel: 1, because: 'x', seconds: 5 }, { atPanel: 2, because: 'x', seconds: 5 }, { atPanel: 3, because: 'x', seconds: 5 }],
  place: 'A mail yard at night.', light: 'A lamp from the left.', colours: 'Blue and amber.', title: 'The late delivery',
};
const PANEL_LOOK = { aLimbs: [], bNearest: 'her fist on his raised forearm', cBalloons: '', cSound: '', dReadings: '', eResult: 'blocked or caught', fMoment: 'THE GUARD stops the punch of THE COURIER on his forearm.' };
const SHEET = { ...Object.fromEntries((MANGA_SHEET_SCHEMA.required as string[]).map((field) => [field, 'none'])), aArms: 'The cloth ends at the shoulder. Bare skin with two black bands.' };
const LOOK = `Lean and long-limbed. Cropped white hair. Narrow red eyes. A black line across each cheek. Two black bands around each bare upper arm, a ring on the bare left shoulder. A sleeveless white wrapped top, both arms bare from the shoulder down. Wide black trousers. Strapped sandals.`;
const STORY = {
  aDisputes: ['The punch is stopped.'],
  bPanels: [
    { aPanel: 2, bMoment: 'Ida Voss, the courier, punches; THE GUARD stops it on his raised forearm.', cResult: 'blocked or caught', dSpeakers: [] },
    { aPanel: 3, bMoment: 'THE GUARD swings through empty air above THE COURIER, who lies flat', cResult: 'misses', dSpeakers: [] },
    { aPanel: 5, bMoment: 'THE COURIER sits up in the rubble with wide eyes.', cResult: 'no strike', dSpeakers: ['THE COURIER'] },
  ],
  cActionStory: true, dGist: 'THE GUARD stops the punch and hurls THE COURIER into a wall.', eOutcome: 'THE GUARD has the upper hand.',
  fPlan: [2, 3, 4, 5].map((atPanel) => ({ atPanel, because: 'x', seconds: 2.5 })),
};
const DESIGN = { aDisputes: [], bCast: [{ aScreenName: 'the courier', bLook: LOOK, cMarks: 'cropped white hair; red eyes; black arm bands' }, { aScreenName: 'THE GUARD', bLook: 'A man.', cMarks: 'x' }] };

type Ask = { by: string; system: string; user: string; imageUrls?: string[] };
/** The models: the reader, the lookers, the editor. One told to fail does. */
function studio(change: { story?: unknown; design?: unknown; panel?: unknown; blow?: unknown; sheet?: unknown; reading?: Record<string, unknown> } = {}) {
  const asks: Ask[] = [];
  const cuts: Array<{ page: number }> = [];
  const told = (value: unknown) => {
    if (value instanceof Error) throw value;
    return { enhancedPrompt: typeof value === 'string' ? value : JSON.stringify(value) };
  };
  const answerAs = async (by: string, system: string, user: string, { imageUrls }: { imageUrls?: string[] }) => {
    asks.push({ by, system, user, imageUrls });
    if (system.startsWith('You read comic pages')) return told({ ...DUEL, ...change.reading });
    if (system === MANGA_PANEL_LOOK_PROMPT) return told((by === MANGA_BLOW_LOOKER ? change.blow : change.panel) ?? PANEL_LOOK);
    if (system === MANGA_SHEET_PROMPT) return told(change.sheet ?? SHEET);
    if (system.startsWith('You are the story editor')) return told(change.story ?? STORY);
    if (system === MANGA_CAST_PROMPT) return told(change.design ?? DESIGN);
    throw new Error('not asked here');
  };
  const deps = {
    read: vi.fn(answerAs) as never,
    call: vi.fn((system: string, user: string, options: { imageUrls?: string[] }) => answerAs('everyday', system, user, options)) as never,
    cut: vi.fn(async (_pages: readonly string[], wanted: ReadonlyArray<{ page: number }>) => { cuts.push(...wanted); return wanted.map((_, index) => `data:image/jpeg;base64,cut${index}`); }) as never,
  };
  const input = { idea: 'End on her face.', durationSeconds: 15, quality: '480p', givenFrameUrl: null, pictureUrls: ['https://s/1.png'], ideaRefused: false, rewrite: null } as const;
  const read = () => writeMangaToAnimeScene({ ...input, answerBy: Date.now() + 160_000 }, deps, 'panel');
  const part = (begun: MangaScene) => writeMangaToAnimeScene({ ...input, begun, answerBy: Date.now() + MANGA_DIRECTION_BUDGET_MS - 5_000 }, deps, 'panel');
  /** The close look to its end, in as many parts as it takes. */
  const look = async (begun?: MangaScene) => {
    let scene = begun ?? await read();
    for (let parts = 0; scene.toLookCloser || scene.toSettle; parts += 1) {
      if (parts > 3) throw new Error('The close look never ends.');
      scene = await part(scene);
    }
    return scene;
  };
  return { asks, cuts, read, part, look, deps };
}

afterEach(() => vi.useRealTimers());

describe('what is looked at', () => {
  it('reads the small words without a balloon too, and leaves out what the magazine says', () => {
    // "do we have all the dialogues here ?" (2027-01-02): a line lettered by hand beside the speaker was lost, and with it why they were startled.
    const ask = buildMangaReadingPrompt(2, { durationSeconds: 15 });
    expect(ask).toContain('lettered small or by hand beside somebody, with no balloon');
    expect(ask).toContain('The magazine\'s own words');
  });

  const panel = (moment: string, change = {}) => ({ page: 1, box: box(0, 0, 500, 500), moment, camera: '', lines: [], sounds: [], weight: 3, leaveOut: false, ...change });
  const cast = [{ screenName: 'THE COURIER', sourceNames: [], look: 'x' }, { screenName: 'THE GUARD', sourceNames: [], look: 'x' }];

  it('is the film\'s own panels and what the story turns on, never one left out or without a place', () => {
    const panels = [panel('a', { weight: 1 }), panel('b', { leaveOut: true, weight: 5 }), panel('c', { box: null, weight: 5 }), panel('d', { weight: 5 }), ...Array.from({ length: 6 }, () => panel('e'))];
    const looked = panelsToLookAt({ panels, plan: [{ panel: 1, seconds: 2 }, { panel: 2, seconds: 2 }] }, 15);
    expect(looked).toHaveLength(8);
    expect(looked.slice(0, 2)).toEqual([0, 3]);
    // A five-second clip films two of them, and is charged a third as much.
    expect(panelsToLookAt({ panels, plan: [{ panel: 1, seconds: 2 }] }, 5)).toEqual([0, 3, 4, 5]);
  });

  it('is looked at by a second model where a blow was seen to land, the heaviest first', () => {
    const panels = [1, 5, 3, 4, 2].map((weight) => panel('a', { weight }));
    const saw = (index: number, eResult: string) => ({ panel: index, answer: { eResult } });
    expect(blowsToLookAtAgain({ panels }, [saw(0, 'lands'), saw(1, 'misses'), saw(2, 'lands'), saw(3, 'lands'), saw(4, 'lands')])).toEqual([3, 2, 4]);
    expect(blowsToLookAtAgain({ panels }, [saw(0, 'blocked or caught')])).toEqual([]);
  });

  it('is each character in the panels that show the most of them, alone where they can be', () => {
    const panels = [panel('THE COURIER kicks THE GUARD.', { box: box(0, 0, 600, 600) }), panel('THE COURIER runs.'), panel('THE GUARD falls.', { box: box(0, 0, 100, 100) })];
    expect(sheetsToDraw({ panels, cast }).map(({ member, panels: own }) => [member.screenName, own])).toEqual([['THE COURIER', [1, 0]], ['THE GUARD', [0, 2]]]);
  });
});

describe('the asks', () => {
  it('follow each limb and each garment before the act or the look is told', () => {
    // The models fill an answer in the order of its fields' names.
    for (const schema of [MANGA_PANEL_LOOK_SCHEMA, MANGA_SHEET_SCHEMA, MANGA_CAST_SCHEMA, MANGA_STORY_SCHEMA]) {
      expect([...schema.required as string[]].sort()).toEqual(schema.required);
    }
    expect((MANGA_PANEL_LOOK_SCHEMA.required as string[]).at(-1)).toBe('fMoment');
    for (const field of MANGA_PANEL_LOOK_SCHEMA.required as string[]) expect(MANGA_PANEL_LOOK_PROMPT).toContain(field);
    for (const field of MANGA_SHEET_SCHEMA.required as string[]) expect(MANGA_SHEET_PROMPT).toContain(field);
    for (const field of MANGA_CAST_SCHEMA.required as string[]) expect(MANGA_CAST_PROMPT).toContain(field);
    // The balloon of a fight's last line lay across two panels, and the cut one gave it to the wrong fighter.
    expect(buildMangaStoryPrompt(15)).toMatch(/dSpeakers: .*saw the whole page.*outside the panel/);
    for (const field of MANGA_STORY_SCHEMA.required as string[]) expect(buildMangaStoryPrompt(15)).toContain(field);
    // Both who plan the film, or the one that stands in when the other fails drops the comic's last word.
    for (const prompt of [buildMangaStoryPrompt(15), buildMangaReadingPrompt(2, { durationSeconds: 15 })]) for (const rule of mangaAnsweringLineRules(15)) expect(prompt).toContain(rule);
  });

  it('take no colour for a garment nobody saw: a guess beat the reader who had the page', () => {
    // Read as "loose pale trousers", and filmed black: both sheets were drawn from panels that cut them off,
    // and said "mostly cropped" and "mostly out of frame" beside the dark they gave them (2026-12-27).
    expect(MANGA_SHEET_PROMPT).toMatch(/lLegs: .*light where they are paper with lines on it whatever is worn above.*"not shown", with no colour, where every picture cuts them off/);
    expect(MANGA_CAST_PROMPT).toMatch(/not shown, cropped, cut off.*mostly out of frame did not see it: the colour it gives is a guess and counts for nothing, also when both sheets guess the same/);
    expect(MANGA_CAST_PROMPT).toMatch(/or none is left, and you know the character, it is what they wear in the part of their story/);
  });

  it('name a character only to somebody who knows them, and never repeat the clothes being checked', () => {
    const member = { screenName: 'THE COURIER', sourceNames: ['Ida Voss'], look: 'x', marks: 'cropped white hair; cheek lines; grey sleeved robe', known: true };
    expect(mangaSheetRequest(member, ['Night Mail'], 2)).toContain('Ida Voss of Night Mail, the one with cropped white hair, cheek lines.');
    expect(mangaSheetRequest(member, ['Night Mail'], 2)).not.toContain('robe');
    expect(mangaSheetRequest({ ...member, known: false }, ['Night Mail'], 1)).not.toContain('Ida');
  });

  it('tell who is who in a panel by the sheets, and by the first reader only where there is none', () => {
    const told = mangaPanelLookRequest(DUEL.cast, [{ screenName: 'THE COURIER', answer: { ...SHEET, dHair: 'Cropped, white.', hTop: 'A sleeveless wrap.', lLegs: 'Black trousers.' } }]);
    expect(told).toContain('THE COURIER: Cropped, white. A sleeveless wrap. The cloth ends at the shoulder. Bare skin with two black bands. Black trousers. Carries: none.');
    expect(told).toContain('THE GUARD: shaved head; blue coat');
    // Whose kick it is in a panel with no face hangs on the trousers: what the sheet could not see is told as first read.
    const withLegs = (lLegs: string) => mangaPanelLookRequest([{ ...DUEL.cast[0], look: 'A lean runner in loose pale trousers.' }], [{ screenName: 'THE COURIER', answer: { ...SHEET, dHair: 'Cropped, white.', lLegs } }]);
    for (const cropped of ['Not shown.', 'Legs are not shown.'].map(withLegs)) {
      expect(cropped).toMatch(/THE COURIER: Cropped, white\..*As first read: A lean runner in loose pale trousers\./);
    }
    // One arm out of sight takes nothing from the other.
    expect(withLegs('Right leg not shown; left leg bare with two black bands.')).toContain('left leg bare with two black bands. As first read');
    expect(withLegs('Light loose trousers; hems not shown.')).not.toContain('As first read');
  });

  it('send who settles them every account, each under its panel or its character', () => {
    const { panels, cast, sourceWorks } = { ...DUEL, panels: DUEL.panels.map((panel) => ({ ...panel, lines: panel.lines.map((line) => ({ ...line, words: line.lettering })) })) };
    const story = mangaStoryRequest({ panels, cast, sourceWorks } as never, [{ panel: 1, answer: PANEL_LOOK }], 'End on her face.');
    expect(story).toMatch(/^The person's note: End on her face\./);
    expect(story).toMatch(/Panel 2, weight 5\. First reader: THE COURIER punches THE GUARD in the stomach\. Heard: a thud\.\n {2}Close look 1: \[blocked or caught\] THE GUARD stops the punch/);
    const design = mangaCastRequest({ cast, sourceWorks }, [{ screenName: 'THE COURIER', answer: SHEET }]);
    expect(design).toMatch(/^THE COURIER \(Ida Voss of Night Mail\)\. First reader: A lean woman.*\n {2}Sheet 1: Arms: The cloth ends at the shoulder/);
    expect(design).not.toContain('THE GUARD');
  });
});

describe('the reading once it is settled', () => {
  const reading = {
    panels: DUEL.panels.map(({ lines, ...panel }) => ({ ...panel, lines: lines.map((line) => ({ kind: 'speech' as const, speaker: line.speaker, words: line.lettering, spoken: line.spoken })) })),
    cast: DUEL.cast, plan: [{ panel: 1, seconds: 5 }], gist: DUEL.gist, outcome: DUEL.outcome, sourceWorks: DUEL.sourceWorks,
  };
  type Settled = Parameters<typeof settledReading>[1];
  const settle = (change: Partial<Settled> = {}, looked = { panels: [1, 2, 4], sheets: ['THE COURIER', 'THE GUARD'] }) => (
    settledReading<(typeof DUEL.cast)[number], typeof reading & { action?: boolean }>(reading, { story: STORY, cast: DESIGN, ...change }, looked)
  );

  it('stays the fight its first reader saw, whatever an editor without the pictures calls it', () => {
    // A fight and a blast that end on two lines were called a talk, and directed as one (2026-12-27).
    const called = (cActionStory: boolean, action?: boolean) => settledReading({ ...reading, ...(action === undefined ? {} : { action }) }, { story: { ...STORY, cActionStory }, cast: DESIGN }, { panels: [1], sheets: [] }).action;
    expect(called(false, true)).toBe(true);
    expect(called(true, false)).toBe(true);
    expect(called(false, false)).toBe(false);
    for (const prompt of [buildMangaStoryPrompt(15), buildMangaReadingPrompt(2, { durationSeconds: 15 })]) expect(prompt).toMatch(/Room for them is made of other talk and of looks, never of an act/);
  });

  it('tells each act as it was seen close up, and says plainly when a blow does not land', () => {
    const { panels, gist, outcome, plan, action } = settle();
    expect(panels[1].moment).toMatch(/THE GUARD stops it on his raised forearm\. The strike is stopped: it does not land\.$/);
    expect(panels[2].moment).toMatch(/who lies flat\. The strike hits nothing but air\.$/);
    expect(panels[4].lines[0].speaker).toBe('THE COURIER');
    expect({ gist, outcome, action }).toEqual({ gist: STORY.dGist, outcome: STORY.eOutcome, action: true });
    expect(plan.map(({ panel }) => panel)).toEqual([2, 3, 4, 5]);
  });

  it('gives nobody real their likeness back, and mixes up nobody who shares a screen name', () => {
    // Somebody real is filmed as somebody made up, whose look the first reader wrote.
    const real = { ...reading, cast: [{ ...DUEL.cast[0], realPerson: true }, DUEL.cast[1]] };
    expect(sheetsToDraw(real).map(({ member }) => member.screenName)).toEqual(['THE GUARD']);
    const sheets = ['THE COURIER', 'THE GUARD'].map((screenName) => ({ screenName, answer: SHEET }));
    expect(mangaCastRequest(real, sheets)).not.toMatch(/THE COURIER|Ida Voss/);
    expect(mangaStoryRequest(real, [], '')).not.toContain('Ida Voss');
    // Nor is anybody looked for by a look that is not how they are drawn.
    expect(mangaPanelLookRequest(real.cast, [])).toMatch(/THE COURIER: whoever is none of the others\nTHE GUARD: /);
    const looked = { panels: [], sheets: ['THE COURIER', 'THE GUARD'] };
    expect(settledReading(real, { story: null, cast: DESIGN }, looked).cast[0].look).toBe(DUEL.cast[0].look);
    // Two of them cannot be told apart by it, so a panel either is in stays as the reader read it.
    const looks = (cast: readonly { realPerson?: boolean }[]) => panelsToLookAt({ ...reading, cast: cast as typeof reading.cast }, 15);
    const inNone = reading.panels.flatMap(({ moment, lines }, index) => (/THE (COURIER|GUARD)/i.test(`${moment} ${lines.map(({ speaker }) => speaker).join(' ')}`) ? [] : [index]));
    expect(looks(real.cast)).toEqual(looks(reading.cast));
    expect(looks(reading.cast).length).toBeGreaterThan(inNone.length);
    expect(looks(DUEL.cast.map((member) => ({ ...member, realPerson: true }))).every((index) => inNone.includes(index))).toBe(true);
    // A child and the same one grown up: one sheet would dress both.
    const twice = { ...reading, cast: [DUEL.cast[0], { ...DUEL.cast[0], look: 'A small girl in a school coat.' }, DUEL.cast[1]] };
    expect(sheetsToDraw(twice).map(({ member }) => member.screenName)).toEqual(['THE GUARD']);
    expect(settledReading(twice, { story: null, cast: DESIGN }, looked).cast.slice(0, 2).map(({ look }) => look)).toEqual([DUEL.cast[0].look, 'A small girl in a school coat.']);
  });

  it('leaves what is said out of what is done: the lines are kept apart, and an act that speaks is voiced twice', () => {
    const act = (bMoment: string) => settle({ story: { ...STORY, bPanels: [{ aPanel: 5, bMoment, cResult: 'no strike', dSpeakers: [] }] } }).panels[4].moment;
    expect(act('THE GUARD flies over the rail. THE COURIER says OH.')).toBe('THE GUARD flies over the rail.');
    expect(act('THE GUARD looks startled and says, “OH. OH, WOW.” He reaches for the rail.')).toBe('THE GUARD looks startled. He reaches for the rail.');
    expect(act('She holds a hand beside her cheek. She says.')).toBe('She holds a hand beside her cheek.');
    expect(act('THE COURIER grins, saying nothing.')).toBe('THE COURIER grins.');
    // What is done after the words is still done.
    expect(act('THE GUARD says nothing and drives a knee into her ribs.')).toBe('THE GUARD drives a knee into her ribs.');
    expect(act('THE GUARD grins, says OH and swings.')).toBe('THE GUARD grins and swings.');
    expect(act('THE COURIER bows and says his father and his brothers are dead.')).toBe('THE COURIER bows.');
    expect(act('THE GUARD says nothing as his fist lands on her jaw.')).toBe('His fist lands on her jaw.');
    expect(act('THE GUARD grins, saying nothing, as his fist lands on her jaw.')).toBe('THE GUARD grins as his fist lands on her jaw.');
    // What follows may have a doer of its own.
    expect(act('THE GUARD says nothing and THE COURIER falls.')).toBe('THE COURIER falls.');
    expect(act('THE GUARD says nothing and his fist lands on her jaw.')).toBe('His fist lands on her jaw.');
    expect(act('THE GUARD grins, says OH and THE COURIER falls.')).toBe('THE GUARD grins and THE COURIER falls.');
    expect(act('THE GUARD grins, says OH and WOW.')).toBe('THE GUARD grins.');
    // Nothing else in it: the act is the first reader's.
    expect(act('THE COURIER says OH.')).toBe(reading.panels[4].moment);
  });

  it('knows a character by any of their names: a designer once answered under the real ones', () => {
    const named = (aScreenName: string) => settle({ cast: { bCast: [{ ...DESIGN.bCast[0], aScreenName }] } }).cast[0].look;
    for (const name of ['Ida Voss', 'ida voss', 'THE COURIER (Ida Voss of Night Mail)', 'The courier']) expect(named(name), name).toBe(LOOK);
    expect(named('Somebody else')).toBe(DUEL.cast[0].look);
    const speaks = settle({ story: { ...STORY, bPanels: [{ aPanel: 5, bMoment: 'She sits up.', cResult: 'no strike', dSpeakers: ['Ida Voss'] }] } });
    expect(speaks.panels[4].lines[0].speaker).toBe('THE COURIER');
  });

  it('changes nobody who has no sheet, no panel nobody looked at, and no look for a scrap of one', () => {
    const { cast, panels } = settle();
    expect(cast[0]).toMatchObject({ look: LOOK, marks: 'cropped white hair; red eyes; black arm bands', sourceNames: ['Ida Voss'], age: 'adult' });
    expect(cast[1]).toEqual(DUEL.cast[1]);
    expect(panels[0]).toEqual(reading.panels[0]);
    const unseen = settle({}, { panels: [], sheets: [] });
    expect([unseen.cast, unseen.panels]).toEqual([reading.cast, reading.panels]);
    const empty = settle({ story: { bPanels: 'none', fPlan: [{ atPanel: 40, seconds: 2 }], dGist: '', eOutcome: 3 }, cast: { bCast: null } });
    expect(empty).toMatchObject({ gist: DUEL.gist, outcome: DUEL.outcome, plan: reading.plan, panels: reading.panels, cast: reading.cast });
    expect(settle({ story: { ...STORY, dGist: 'THE GUARD stops the punch in panel 2, and THE COURIER is thrown in panels 3 and 4.' } }).gist).toBe('THE GUARD stops the punch, and THE COURIER is thrown.');
    // Either half does without the other.
    expect(settle({ story: null })).toMatchObject({ gist: DUEL.gist, panels: reading.panels, cast: [{ look: LOOK }, DUEL.cast[1]] });
    expect(settle({ cast: null })).toMatchObject({ gist: STORY.dGist, cast: reading.cast });
  });
});

describe('looking closer, as a part of the write of its own', () => {
  it('comes between the reading and the direction, once', async () => {
    const { asks, cuts, read, look } = studio();
    const begun = await read();
    expect(begun).toMatchObject({ unfinished: true, toLookCloser: true });
    expect(asks).toHaveLength(1);
    const scene = await look(begun);
    expect(scene).toMatchObject({ unfinished: true, brief: '' });
    expect([scene.toLookCloser, scene.toSettle]).toEqual([undefined, undefined]);
    const by = (who: string, system: string) => asks.filter((ask) => ask.by === who && ask.system === system);
    // Two sheets by two models each, before any panel. No blow was seen to land, so nothing is looked at again.
    expect(asks.slice(1, 5).every(({ system }) => system === MANGA_SHEET_PROMPT)).toBe(true);
    expect(asks.slice(1, 5).map(({ by: who }) => who)).toEqual([...MANGA_SHEET_DRAWERS, ...MANGA_SHEET_DRAWERS]);
    expect(by(MANGA_PANEL_LOOKER, MANGA_PANEL_LOOK_PROMPT)).toHaveLength(5);
    expect(by(MANGA_BLOW_LOOKER, MANGA_PANEL_LOOK_PROMPT)).toHaveLength(0);
    for (const { user, imageUrls } of asks.filter(({ system }) => system === MANGA_PANEL_LOOK_PROMPT)) {
      expect(user).toContain('Bare skin with two black bands.');
      expect(user).not.toContain('robe');
      expect(imageUrls).toHaveLength(1);
    }
    expect(by(MANGA_DESIGNER, MANGA_CAST_PROMPT)).toMatchObject([{ imageUrls: undefined }]);
    const told = asks.filter(({ system }) => system.startsWith('You are the story editor'));
    expect(told).toMatchObject([{ by: MANGA_STORY_EDITOR, imageUrls: undefined }]);
    expect(told[0].user).toContain('The person\'s note: End on her face.');
    expect(cuts).toHaveLength(5);
  });

  it('gives that second look the time it needs: one cut off after 50 s left a stopped punch landing in the film', async () => {
    const { read, deps } = studio({ panel: { ...PANEL_LOOK, eResult: 'lands' }, blow: PANEL_LOOK });
    const given: number[] = [];
    const answers = deps.read as unknown as (...ask: unknown[]) => Promise<{ enhancedPrompt: string }>;
    const timed = (async (...ask: unknown[]) => {
      if (ask[0] === MANGA_BLOW_LOOKER && ask[1] === MANGA_PANEL_LOOK_PROMPT) given.push((ask[3] as { deadlineMs: number }).deadlineMs);
      return answers(...ask);
    }) as never;
    const pages = { pageUrls: ['https://s/1.png'], durationSeconds: 15, quality: '480p', opening: 'panel', rewrite: null } as const;
    await lookCloser(await read(), { ...pages, answerBy: Date.now() + 170_000 }, { ...deps, read: timed });
    expect(given).toHaveLength(3);
    for (const deadlineMs of given) expect(deadlineMs).toBeGreaterThanOrEqual(85_000);
  });

  it('has a blow that was seen to land looked at by another model, and tells the editor both', async () => {
    const { asks, look } = studio({ panel: { ...PANEL_LOOK, eResult: 'lands' }, blow: PANEL_LOOK });
    await look();
    expect(MANGA_BLOW_LOOKER).not.toBe(MANGA_PANEL_LOOKER);
    expect(asks.filter(({ by, system }) => by === MANGA_BLOW_LOOKER && system === MANGA_PANEL_LOOK_PROMPT)).toHaveLength(3);
    expect(asks.find(({ system }) => system.startsWith('You are the story editor'))!.user).toMatch(/Close look 1: \[lands\].*\n {2}Close look 2: \[blocked or caught\]/);
  });

  it('films what was seen, by nobody\'s real name, and leaves the fight little time for talk', async () => {
    const scene = await studio().look();
    expect(scene.scene).toContain('stops it on his raised forearm. The strike is stopped');
    expect(scene.scene).not.toContain('stomach');
    expect(scene.scene).not.toMatch(/Ida|Voss|Night Mail/);
    expect(scene.reading.cast[0].look).toBe(LOOK);
    expect(scene.moments.flatMap(({ lines }) => lines.map(({ speaker, spoken }) => `${speaker}: ${spoken}`))).toEqual(['THE COURIER: Oh, wow.']);
  });

  it('uses what came back when some of the looks fail', async () => {
    const undressed = await studio({ sheet: new Error('Kie API returned 503') }).look();
    expect(undressed.scene).toContain('stops it on his raised forearm');
    expect(undressed.reading.cast[0].look).toBe(DUEL.cast[0].look);
    for (const change of [{ panel: 'not json' }, { story: new Error('Kie API returned 503') }]) {
      const untold = await studio(change).look();
      expect(untold.reading.cast[0].look).toBe(LOOK);
      expect(untold.reading.gist).toBe(DUEL.gist);
    }
  });

  it.each([
    ['no look came back', { panel: new Error('503'), sheet: 'not json' }],
    ['the looks could not be settled', { story: new Error('503'), design: new Error('503') }],
    ['what was written is refused by the prompt check', { story: { ...STORY, dGist: 'She stands naked in the river.' } }],
  ])('films the pages as they were first read when %s', async (_, change) => {
    const { read, look } = studio(change);
    const begun = await read();
    const { toLookCloser, ...asRead } = begun;
    expect(toLookCloser).toBe(true);
    expect(await look(begun)).toEqual(asRead);
  });

  it('does the same when the pages cannot be cut, or there is no time left to look', async () => {
    const { read, deps, asks } = studio();
    const begun = await read();
    const pages = { pageUrls: ['https://s/1.png'], durationSeconds: 15, quality: '480p', opening: 'panel', rewrite: null } as const;
    const uncut = await lookCloser(begun, { ...pages, answerBy: Date.now() + 100_000 }, { ...deps, cut: (async () => { throw new Error('no page'); }) as never });
    const late = await lookCloser(begun, { ...pages, answerBy: Date.now() + 10_000 }, deps);
    expect([uncut.scene, late.scene]).toEqual([begun.scene, begun.scene]);
    expect(asks).toHaveLength(1);
  });

  it('keeps what it saw when it is not settled, and asks for that alone in a part of its own', async () => {
    let down = true;
    const { asks, read, part, deps } = studio();
    const answers = deps.read as unknown as (...ask: unknown[]) => Promise<{ enhancedPrompt: string }>;
    const editorDown = { ...deps, read: (async (...ask: unknown[]) => {
      if (down && String(ask[1]).startsWith('You are the story editor')) throw new Error('Kie API returned 503');
      return answers(...ask);
    }) as never, call: (async () => { throw new Error('Kie API returned 503'); }) as never };
    const input = { idea: '', durationSeconds: 15, quality: '480p', givenFrameUrl: null, pictureUrls: ['https://s/1.png'], ideaRefused: false, rewrite: null } as const;
    const looked = await writeMangaToAnimeScene({ ...input, begun: await read(), answerBy: Date.now() + 170_000 }, editorDown, 'panel');
    // Not directed from the first reading: the punch landed there.
    expect(looked).toMatchObject({ unfinished: true, toSettle: { tries: 1, story: null, cast: DESIGN } });
    expect(looked.toLookCloser).toBeUndefined();
    const before = asks.length;
    down = false;
    const settled = await part(looked);
    expect(asks.slice(before).map(({ system }) => system.slice(0, 24))).toEqual(['You are the story editor']);
    expect(settled.scene).toContain('stops it on his raised forearm');
    expect(settled.reading.cast[0].look).toBe(LOOK);
    expect(settled.toSettle).toBeUndefined();
  });

  describe('with a server call of its own', () => {
    const CALL = 565_000;
    const pages = { pageUrls: ['https://s/1.png'], durationSeconds: 15, quality: '480p', opening: 'panel', rewrite: null } as const;
    type Reply = { enhancedPrompt: string };
    /** The studio, with each ask of Opus answered after so many seconds, in the order they are made; the last for all that follow. */
    const slowOpus = (change: Parameters<typeof studio>[0], seconds: number[]) => {
      const made = studio(change);
      const answers = made.deps.read as unknown as (...ask: unknown[]) => Promise<Reply>;
      let asked = 0;
      const read = ((...ask: unknown[]) => {
        if (ask[0] !== 'claude-opus-5.5') return answers(...ask);
        const after = seconds[Math.min(asked, seconds.length - 1)];
        asked += 1;
        return new Promise<Reply>((resolve, reject) => { setTimeout(() => answers(...ask).then(resolve, reject), after * 1_000); });
      }) as never;
      return { ...made, deps: { ...made.deps, read } };
    };
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('waits for the sheets and for the settling of them, which took up to 271 s, and asks nobody twice', async () => {
      const { deps, read, asks } = slowOpus({}, [100, 100, 271]);
      const begun = await read();
      const looked = lookCloser(begun, { ...pages, answerBy: Date.now() + CALL }, deps);
      await vi.advanceTimersByTimeAsync(375_000);
      const settled = await looked;
      expect(settled.reading.cast[0].look).toBe(LOOK);
      expect(settled.toSettle).toBeUndefined();
      expect(asks.filter(({ by }) => by === 'claude-opus-5.5')).toHaveLength(3);
      expect(asks.filter(({ by }) => by === 'everyday')).toHaveLength(0);
    });

    it('goes on in a call of its own once the sheets took most of this one, and draws none of them again', async () => {
      const { deps, read, asks } = slowOpus({ panel: { ...PANEL_LOOK, eResult: 'lands' }, blow: PANEL_LOOK }, [400, 400, 60]);
      const looked = lookCloser(await read(), { ...pages, answerBy: Date.now() + CALL }, deps);
      await vi.advanceTimersByTimeAsync(460_000);
      const waiting = await looked;
      expect(waiting.toLookCloser).toMatchObject({ sheets: [{}, {}, {}, {}], panels: [{}, {}, {}, {}, {}] });
      expect(waiting).toMatchObject({ unfinished: true });
      const seen = asks.length;
      const again = lookCloser(waiting, { ...pages, answerBy: Date.now() + CALL }, deps);
      await vi.advanceTimersByTimeAsync(200_000);
      const done = await again;
      expect(done.toLookCloser).toBeUndefined();
      expect(done.scene).toContain('stops it on his raised forearm');
      const later = asks.slice(seen).map(({ system }) => system);
      expect(later.some((system) => system === MANGA_SHEET_PROMPT)).toBe(false);
      expect(later.filter((system) => system === MANGA_PANEL_LOOK_PROMPT)).toHaveLength(3);
    });

    it('holds the film to the age a sheet wrote down, whatever becomes of the next call', async () => {
      const { deps, read } = slowOpus({ sheet: { ...SHEET, aArms: 'The bare arms of a schoolboy.' } }, [440]);
      const looked = lookCloser(await read(), { ...pages, answerBy: Date.now() + CALL }, deps);
      await vi.advanceTimersByTimeAsync(441_000);
      const waiting = await looked;
      expect(waiting.toLookCloser).toMatchObject({ sheets: [{}, {}, {}, {}], panels: null });
      expect(waiting.reading.underAge).toBe(true);
      const failed = await lookCloser(waiting, { ...pages, answerBy: Date.now() + CALL }, { ...deps, cut: (async () => { throw new Error('no page'); }) as never });
      expect(failed.reading.underAge).toBe(true);
    });

    it('gives up an ask of GPT-6.3 Astra that hangs twice, which nothing tells from one still thinking, long before the call is over', async () => {
      // Without a stream there is no silence to hear: two hung asks about one panel held a write up for the rest of its call.
      const hangingAt = (made: ReturnType<typeof studio>, hangs: (system: string, user: string) => boolean) => {
        const answers = made.deps.read as unknown as (...ask: unknown[]) => Promise<Reply>;
        return ((...ask: unknown[]) => (ask[0] === 'gpt-6.3-astra' && hangs(String(ask[1]), String(ask[2]))
          ? new Promise<Reply>((_, reject) => { setTimeout(() => reject(new Error('timed out')), (ask[3] as { deadlineMs: number }).deadlineMs); })
          : answers(...ask))) as never;
      };
      for (const hangs of [(system: string) => system === MANGA_PANEL_LOOK_PROMPT, (system: string) => system === MANGA_SHEET_PROMPT, (system: string) => system.startsWith('You are the story editor')]) {
        const made = studio();
        const begun = await made.read();
        let looked: MangaScene | undefined;
        void lookCloser(begun, { ...pages, answerBy: Date.now() + CALL }, { ...made.deps, read: hangingAt(made, hangs) }).then((scene) => { looked = scene; });
        await vi.advanceTimersByTimeAsync(100_000);
        expect(looked).toBeUndefined();
        await vi.advanceTimersByTimeAsync(55_000);
        expect(looked).toBeDefined();
      }

      // The reader too: pages took it up to 127 s, and it is asked again beside itself after 80.
      const made = studio();
      let read: MangaScene | undefined;
      const readingIn = (deps: typeof made.deps) => writeMangaToAnimeScene({
        idea: '', durationSeconds: 15, quality: '480p', givenFrameUrl: null, pictureUrls: ['https://s/1.png'], ideaRefused: false, rewrite: null, answerBy: Date.now() + CALL,
      }, deps, 'panel').then((scene) => { read = scene; });
      void readingIn({ ...made.deps, read: hangingAt(made, (system) => system.startsWith('You read comic pages')) });
      await vi.advanceTimersByTimeAsync(210_000);
      expect(read).toBeUndefined();
      await vi.advanceTimersByTimeAsync(91_000);
      expect(read).toBeDefined();
    });

    it('asks Opus once more for a sheet that came back empty, and does without it only after that', async () => {
      for (const [failures, drawn] of [[1, 4], [2, 3]] as const) {
        const { deps, read } = studio();
        const answers = deps.read as unknown as (...ask: unknown[]) => Promise<Reply>;
        let failed = 0;
        let whose: unknown;
        const flaky = (async (...ask: unknown[]) => {
          if (ask[0] === 'claude-opus-5.5' && ask[1] === MANGA_SHEET_PROMPT && (whose ??= ask[2]) === ask[2] && (failed += 1) <= failures) throw new Error('no answer from claude-opus-5.5');
          return answers(...ask);
        }) as never;
        const designer: string[] = [];
        const heard = (async (...ask: unknown[]) => {
          if (ask[1] === MANGA_CAST_PROMPT) designer.push(String(ask[2]));
          return (flaky as unknown as typeof answers)(...ask);
        }) as never;
        const looked = lookCloser(await read(), { ...pages, answerBy: Date.now() + CALL }, { ...deps, read: heard });
        await vi.advanceTimersByTimeAsync(1_000);
        await looked;
        expect(designer[0].match(/ Sheet \d: /g)).toHaveLength(drawn);
      }
    });
  });

  it('leaves the settling to the next part when the looks took the time of this one', async () => {
    const { asks, read, deps } = studio();
    const pages = { pageUrls: ['https://s/1.png'], durationSeconds: 15, quality: '480p', opening: 'panel', rewrite: null } as const;
    const looked = await lookCloser(await read(), { ...pages, answerBy: Date.now() + 60_000 }, deps);
    expect(looked.toSettle).toMatchObject({ tries: 0, story: null, cast: null });
    expect(looked.toSettle!.panels).toHaveLength(5);
    expect(asks.some(({ system }) => system.startsWith('You are the'))).toBe(false);
  });

  it('asks about a panel again when nobody has answered, or the answer failed', async () => {
    vi.useFakeTimers();
    try {
      const { read, deps } = studio();
      const begun = await read();
      let looks = 0;
      const answers = deps.read as unknown as (...ask: unknown[]) => Promise<{ enhancedPrompt: string }>;
      const hangs = vi.fn((...ask: unknown[]) => {
        if (ask[1] !== MANGA_PANEL_LOOK_PROMPT) return answers(...ask);
        looks += 1;
        if (looks === 1) return new Promise(() => undefined);
        return looks === 2 ? Promise.reject(new Error('Kie API returned 503')) : answers(...ask);
      });
      const pages = { pageUrls: ['https://s/1.png'], durationSeconds: 15, quality: '480p', opening: 'panel', rewrite: null } as const;
      const looked = lookCloser(begun, { ...pages, answerBy: Date.now() + 170_000 }, { ...deps, read: hangs as never });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(looks).toBe(6);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(looks).toBe(7);
      expect((await looked).scene).toContain('stops it on his raised forearm');
    } finally {
      vi.useRealTimers();
    }
  });

  it('holds the film to the age anybody wrote down on the way', async () => {
    expect((await studio().look()).reading.underAge).toBe(false);
    const young = { ...PANEL_LOOK, fMoment: 'THE GUARD, a schoolboy, stops the punch.' };
    expect((await studio({ panel: young }).look()).reading.underAge).toBe(true);
    // Also when nobody could settle what was seen, and when what was settled is not used.
    const down = new Error('Kie API returned 503');
    expect((await studio({ panel: young, story: down, design: down }).look()).reading.underAge).toBe(true);
    expect((await studio({ panel: young, story: { ...STORY, dGist: 'THE COURIER is naked.' } }).look()).reading.underAge).toBe(true);
  });

  it('turns pages down that may be filmed of an adult only, once a look has seen somebody younger', async () => {
    const reading = { cast: [{ ...DUEL.cast[0], look: 'A lean woman in a red bikini.' }, DUEL.cast[1]] };
    const young = { ...PANEL_LOOK, fMoment: 'THE COURIER, a schoolgirl, punches.' };
    expect((await studio({ reading }).look()).scene).toBeTruthy();
    const down = new Error('Kie API returned 503');
    for (const change of [{}, { story: down, design: down }]) {
      await expect(studio({ reading, panel: young, ...change }).look()).rejects.toBeInstanceOf(StudioPicturesRefusedError);
    }
  });
});

describe('cutting a panel out', () => {
  it('leaves a margin, and stays on the page', () => {
    expect(mangaCutArea(box(100, 200, 300, 600), 1000, 2000)).toEqual({ left: 140, top: 80, width: 520, height: 640 });
    expect(mangaCutArea(box(0, 0, 1000, 1000), 800, 1200)).toEqual({ left: 0, top: 0, width: 800, height: 1200 });
    expect(mangaCutArea(box(990, 990, 1000, 1000), 10, 10)).toEqual({ left: 9, top: 9, width: 1, height: 1 });
  });

  it('shrinks a page of many pixels before it is held, and turns down one that says it has far more', async () => {
    const half = (background: string) => sharp({ create: { width: 2500, height: 4000, channels: 3, background } }).png().toBuffer();
    const large = await sharp({ create: { width: 5000, height: 4000, channels: 3, background: '#000' } })
      .composite([{ input: await half('#ff0000'), left: 0, top: 0 }, { input: await half('#0000ff'), left: 2500, top: 0 }]).png().toBuffer();
    // A few hundred bytes that open as a picture of 144 million pixels.
    const bomb = Buffer.from(await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).png().toBuffer());
    bomb.writeUInt32BE(12_000, 16);
    bomb.writeUInt32BE(12_000, 20);
    bomb.writeUInt32BE(crc32(bomb.subarray(12, 29)), 29);
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const server = http.createServer((request, response) => { response.end(request.url === '/large' ? large : bomb); });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    try {
      const at = (path: string) => `http://127.0.0.1:${(server.address() as AddressInfo).port}/${path}`;
      const [right, none] = await cutMangaPanels([at('large'), at('bomb')], [{ page: 1, box: box(0, 600, 1000, 1000) }, { page: 2, box: box(0, 0, 500, 500) }], 10_000);
      const { dominant } = await sharp(Buffer.from(right!.replace(/^data:image\/jpeg;base64,/, ''), 'base64')).stats();
      expect(dominant.b).toBeGreaterThan(dominant.r);
      expect(none).toBeNull();
      expect(JSON.stringify(warned.mock.calls)).toMatch(/pixel limit/);
      expect(mangaPageSize(5000, 4000)).toBeLessThan(5000);
      expect(mangaPageSize(1100, 1600)).toBe(1600);
    } finally {
      warned.mockRestore();
      server.close();
    }
  });

  it('answers each panel as a picture, reads a page once, and leaves out what cannot be cut', async () => {
    // Red on the left, blue on the right.
    const half = (background: string) => sharp({ create: { width: 200, height: 300, channels: 3, background } }).png().toBuffer();
    const page = await sharp({ create: { width: 400, height: 300, channels: 4, background: '#0000' } })
      .composite([{ input: await half('#ff0000'), left: 0, top: 0 }, { input: await half('#0000ff'), left: 200, top: 0 }]).png().toBuffer();
    let asked = 0;
    const server = http.createServer((request, response) => {
      asked += 1;
      if (request.url === '/page') response.end(page);
      else response.writeHead(request.url === '/gone' ? 404 : 200).end('<svg/>');
    });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    try {
      const at = (path: string) => `http://127.0.0.1:${(server.address() as AddressInfo).port}/${path}`;
      const cuts = await cutMangaPanels([at('page'), at('gone'), at('drawing')], [
        { page: 1, box: box(0, 0, 1000, 400) }, { page: 1, box: box(0, 600, 1000, 1000) }, { page: 2, box: box(0, 0, 500, 500) }, { page: 3, box: box(0, 0, 500, 500) }, { page: 4, box: box(0, 0, 500, 500) },
      ], 5_000);
      expect(cuts.slice(2)).toEqual([null, null, null]);
      expect(asked).toBe(3);
      const seen = await Promise.all(cuts.slice(0, 2).map(async (cut) => {
        const bytes = Buffer.from(cut!.replace(/^data:image\/jpeg;base64,/, ''), 'base64');
        const { width, height } = await sharp(bytes).metadata();
        const { dominant } = await sharp(bytes).stats();
        return { longest: Math.max(width!, height!), red: dominant.r > dominant.b };
      }));
      expect(seen).toEqual([{ longest: 1024, red: true }, { longest: 1024, red: false }]);
    } finally {
      server.close();
    }
  });
});
