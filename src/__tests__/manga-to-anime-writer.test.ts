import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { AnimeStudioWriterError, type AnimeStudioWriteInput } from '@/lib/anime-studio-writer';
import { getGenerationPromptSafetyViolation } from '@/lib/generation-prompt-safety';
import { StudioPicturesRefusedError } from '@/lib/studio-recipe';
import {
  applyMangaRewrite,
  buildMangaFramePrompt,
  buildMangaReadingPrompt,
  buildMangaRewritePrompt,
  composeMangaStory,
  MANGA_READING_SCHEMA,
  MANGA_WRITE_BUDGET_MS,
  mangaEnhancerContext,
  mangaNameGuard,
  mangaReadingBudgetMs,
  mangaReadingRequest,
  parseMangaReading,
  writeMangaScene,
  writeMangaToAnimeScene,
  type MangaOpening,
  type MangaScene,
  type MangaWriteInput,
} from '@/lib/manga-to-anime-writer';

// An invented page: two on a top row, one across the middle, a big last panel. It is listed left to
// right, as a model that misreads a manga page would list it.
const box = (top: number, left: number, bottom: number, right: number) => ({ top, left, bottom, right });
const line = (speaker: string, words: string, spoken = words, kind = 'speech') => ({ kind, speaker, lettering: words, spoken });
const PAGE = {
  blockingProblem: 'none',
  direction: 'right-to-left',
  language: 'English',
  pages: [{ shape: 'portrait', layout: 'rows', panelCount: 4 }],
  cast: [
    { sourceNames: ['Ren Kurosawa', 'Ren', '黒澤'], screenName: 'the rain swordswoman', look: 'A tall woman of thirty in a straw hat and an indigo coat, a long sword at her hip.', realPerson: false },
    { sourceNames: [], screenName: 'THE STORM DRAGON', look: 'A huge dragon of dark cloud with gold eyes.', realPerson: false },
  ],
  sourceWorks: ['Ink and Thunder'],
  otherNames: ['Heaven Splitter'],
  panels: [
    { page: 1, box: box(0, 0, 300, 480), moment: 'Under the brim, one eye of THE RAIN SWORDSWOMAN narrows as a raindrop falls.', camera: 'extreme close-up of an eye.', lines: [line('THE RAIN SWORDSWOMAN', 'YOU ARE LATE, KUROSAWA!', 'You are late, Ren!')], sounds: [], weight: 3, leaveOut: false },
    { page: 1, box: box(0, 520, 300, 1000), moment: 'Ren stands small on a wooden bridge while THE STORM DRAGON uncoils from the clouds.', camera: 'low wide shot', lines: [], sounds: ['rolling thunder'], weight: 5, leaveOut: false },
    { page: 1, box: box(330, 0, 560, 1000), moment: 'A thumb pushes the sword a finger\'s width out of its sheath.', camera: 'close-up', lines: [], sounds: ['a blade clicking free'], weight: 2, leaveOut: false },
    { page: 1, box: box(590, 0, 1000, 1000), moment: 'She leaps, and one slash of light, the Heaven Splitter, opens the storm to a gold sky.', camera: 'wide shot from below', lines: [line('', 'And then the rain stopped.', 'And then the rain stopped.', 'narration')], sounds: [], weight: 5, leaveOut: false },
  ],
  place: 'An old wooden bridge over a grey river, in heavy rain.',
  light: 'Cold storm light from behind the clouds',
  colours: 'Slate blue and ink black, then gold.',
  title: 'Ren against the storm',
};
/** Words the prompt check refuses wherever they are written. */
const NAKED = 'She stands naked in the river.';
const NAMES = /Ren\b|Kurosawa|黒澤|Ink and Thunder|Heaven Splitter/i;
const answer = (change: Record<string, unknown> = {}) => JSON.stringify({ ...PAGE, ...change });

/** The brief's writer slips a name into a shot and into a line, as the owner's runs of 2026-12-17 did. */
const PLAN = JSON.stringify({
  sceneGoal: 'A duel with a storm.', pacing: 'Slow, then sudden.', style: 'Hand-drawn TV anime.', lighting: 'Storm light.',
  characters: [{ name: 'THE RAIN SWORDSWOMAN', look: 'A tall woman in a straw hat.' }],
  shots: [
    { index: 1, title: '', seconds: 5, startState: '', actionBeat: 'Ren stands on the bridge.', endState: '', camera: 'A low wide shot.', transition: '', dialogue: '' },
    { index: 2, title: '', seconds: 5, startState: '', actionBeat: 'THE RAIN SWORDSWOMAN leaps.', endState: '', camera: 'A close-up.', transition: 'hard cut', dialogue: 'THE RAIN SWORDSWOMAN (calm, in English): "You are late, Ren!"' },
  ],
});

type Ask = { system: string; user: string; imageUrls?: string[]; deadlineMs: number };

async function write(input: Partial<MangaWriteInput> = {}, first = answer()) {
  const asks: Ask[] = [];
  const call = vi.fn(async (system: string, user: string, options: { imageUrls?: string[]; deadlineMs: number }) => {
    asks.push({ system, user, imageUrls: options.imageUrls, deadlineMs: options.deadlineMs });
    return { enhancedPrompt: asks.length === 1 ? first : PLAN };
  });
  const scene = await writeMangaScene({
    pageUrls: ['https://s/1.png'], durationSeconds: 10, quality: '480p', opening: 'panel', rewrite: null, answerBy: Date.now() + 100_000, ...input,
  }, { call: call as never });
  return { scene, asks };
}

describe('reading the pages', () => {
  it('puts the panels in the order the comic reads, whatever order they were listed in', () => {
    const { panels } = parseMangaReading(answer(), 1);
    expect(panels.map(({ camera }) => camera)).toEqual(['low wide shot', 'extreme close-up of an eye.', 'close-up', 'wide shot from below']);
    expect(parseMangaReading(answer({ direction: 'left-to-right' }), 1).panels[0].camera).toBe('extreme close-up of an eye.');
  });

  it('reads a page whose heights were measured past 1000 as the page it is', () => {
    // A reader once measured a tall page as if it were 1000 wide and 1600 tall (2026-12-23). Cut off at
    // 1000, its last row lost most of its height, and its middle row read as the bottom of the page.
    const tall = [box(0, 0, 480, 480), box(0, 520, 480, 1000), box(528, 0, 896, 1000), box(944, 0, 1600, 1000)];
    const measured = parseMangaReading(answer({ panels: PAGE.panels.map((panel, index) => ({ ...panel, box: tall[index] })) }), 1);
    const drawn = parseMangaReading(answer(), 1);
    expect(measured.panels.map(({ moment, box: place }) => [moment, place])).toEqual(drawn.panels.map(({ moment, box: place }) => [moment, place]));
  });

  it('never films pages that are sexual, or that are not drawn', () => {
    const refusal = (text: string) => {
      try {
        parseMangaReading(text, 1);
      } catch (error) {
        return error instanceof StudioPicturesRefusedError ? error.reason : 'another error';
      }
      return 'read';
    };
    expect(refusal(answer({ blockingProblem: 'sexual', panels: [] }))).toBe('sexual-pages');
    expect(refusal(answer({ blockingProblem: 'not_a_comic', panels: [] }))).toBe('not-a-comic');
    // The model saw nothing wrong, but what it read off the page fails the check every prompt passes.
    const [panel] = PAGE.panels;
    expect(refusal(answer({ panels: [panel, { ...panel, moment: 'THE RAIN SWORDSWOMAN stands naked in the river.' }] }))).toBe('sexual-pages');
    expect(refusal(answer({ panels: [{ ...panel, leaveOut: true }] }))).toBe('sexual-pages');
  });

  it('refuses for nothing pages whose lettering, sounds, looks or setting fail the prompt check', () => {
    // From the review of 2026-12-23: only the moments were checked, so pages whose other words failed
    // went on to a first panel that was coloured and charged before the clip was refused.
    expect(getGenerationPromptSafetyViolation([NAKED])).not.toBeNull();
    const [panel, ...panels] = PAGE.panels;
    const [member, ...cast] = PAGE.cast;
    const changes: Record<string, Record<string, unknown>> = {
      lettering: { panels: [{ ...panel, lines: [line('THE RAIN SWORDSWOMAN', NAKED, 'Wait.')] }, ...panels] },
      spoken: { panels: [{ ...panel, lines: [line('THE RAIN SWORDSWOMAN', 'Wait.', NAKED)] }, ...panels] },
      sounds: { panels: [{ ...panel, sounds: [NAKED] }, ...panels] },
      camera: { panels: [{ ...panel, camera: NAKED }, ...panels] },
      look: { cast: [{ ...member, look: NAKED }, ...cast] },
      place: { place: NAKED },
      light: { light: NAKED },
      colours: { colours: NAKED },
      title: { title: NAKED },
    };
    for (const [field, change] of Object.entries(changes)) {
      let reason = 'read';
      try {
        parseMangaReading(answer(change), 1);
      } catch (error) {
        reason = error instanceof StudioPicturesRefusedError ? error.reason : 'another error';
      }
      expect([field, reason]).toEqual([field, 'sexual-pages']);
    }
  });

  it('ends a paid run on pages read again only for what must never be made', () => {
    const reread = (text: string) => () => parseMangaReading(text, 1, { reread: true });
    expect(reread(answer({ blockingProblem: 'not_a_comic', panels: [] }))).toThrow(AnimeStudioWriterError);
    expect(reread(answer({ blockingProblem: 'sexual', panels: [] }))).toThrow(StudioPicturesRefusedError);
    // Pages read again passed the check once: words the reading wrote this time are asked for again.
    const [panel, ...panels] = PAGE.panels;
    const spoken = answer({ panels: [{ ...panel, lines: [line('THE RAIN SWORDSWOMAN', 'Wait.', NAKED)] }, ...panels] });
    expect(reread(spoken)).toThrow(AnimeStudioWriterError);
  });

  it('asks again, and does not refuse the pages, when the answer is unusable', () => {
    for (const text of ['not json', '[]', answer({ panels: [] })]) {
      expect(() => parseMangaReading(text, 1)).toThrow(AnimeStudioWriterError);
    }
  });

  it('holds loose answers to the pages there are', () => {
    const [panel] = PAGE.panels;
    const reading = parseMangaReading(answer({ pages: [], panels: [{ ...panel, page: 9, weight: 40, box: null, lines: 'none' }] }), 2);
    expect(reading.pages).toEqual([{ shape: 'portrait', layout: 'rows' }, { shape: 'portrait', layout: 'rows' }]);
    expect(reading.panels[0]).toMatchObject({ page: 2, weight: 5, box: null, lines: [] });
  });

  it('explains every field it asks for', () => {
    const prompt = buildMangaReadingPrompt(3);
    expect(prompt).toContain('3 pictures of comic pages, in story order');
    for (const field of MANGA_READING_SCHEMA.required as string[]) expect(prompt).toMatch(new RegExp(`^${field}:`, 'm'));
  });

  it('names a field that decides others to sort before them, the order the models fill an answer in', () => {
    // Every raw answer kept from the writing models (2026-12-23) had its fields sorted by name.
    type Shape = { properties: Record<string, Shape>; items: Shape };
    const sorted = (shape: Shape) => Object.keys(shape.properties).sort();
    const reading = MANGA_READING_SCHEMA as unknown as Shape;
    expect(sorted(reading)[0]).toBe('blockingProblem');
    const line = sorted(reading.properties.panels.items.properties.lines.items);
    expect(line.indexOf('lettering')).toBeLessThan(line.indexOf('spoken'));
  });
});

describe('names', () => {
  const guard = mangaNameGuard(parseMangaReading(answer(), 1));

  it('describes a character by the name they are filmed under, in either script', () => {
    expect(guard.text('Ren turns. 黒澤 draws the Heaven Splitter.')).toBe('THE RAIN SWORDSWOMAN turns. THE RAIN SWORDSWOMAN draws the.');
  });

  it('takes a name that is called out from a line without putting anything in its place', () => {
    expect(guard.speech('Run, Ren!')).toBe('Run!');
    expect(guard.speech('REN! BEHIND YOU!')).toBe('BEHIND YOU!');
    expect(guard.speech('Wait. Ren-san! Run!')).toBe('Wait. Run!');
    expect(guard.speech('黒澤さん、走れ！')).toBe('走れ！');
    expect(guard.speech('行け、黒澤！')).toBe('行け！');
  });

  it('drops a line that means nothing without the name, and leaves every other line alone', () => {
    expect(guard.speech('I will find Ren.')).toBe('');
    expect(guard.speech('Ren!')).toBe('');
    expect(guard.speech('黒澤が来た')).toBe('');
    expect(guard.speech('What?! The rain... it stopped.')).toBe('What?! The rain... it stopped.');
  });

  it('reads the quotes of a brief as speech and the rest as description', () => {
    expect(guard.brief('Ren leaps. THE STORM DRAGON (roaring): "Ren, you dare?"\nTHE STORM DRAGON: "Ren!"'))
      .toBe('THE RAIN SWORDSWOMAN leaps. THE STORM DRAGON (roaring): "You dare?"\nTHE STORM DRAGON: a wordless cry');
  });
});

describe('the story the film is written from', () => {
  const reading = parseMangaReading(answer(), 1);
  const moments = reading.panels.map((panel) => ({ ...panel, seconds: 2.5 }));
  const story = (opening: MangaOpening) => composeMangaStory({ reading, moments, opening, durationSeconds: 10 });

  it('never speaks of a page unless the film opens on one: the model draws what it is told about', () => {
    const told = story('panel').replace(/^Leave out:.*$/m, '');
    expect(told).not.toMatch(/\b(?:page|panel|comic|manga|balloon|lettering|border)s?\b/i);
    expect(story('words').replace(/^Leave out:.*$/m, '')).toBe(told);
    expect(story('page')).toContain('colour floods out of the panel at the top right');
  });

  it('gives each moment its seconds, its framing, its voices and its sounds, in order', () => {
    const told = story('panel');
    expect(told).toContain('Moment 2, about 2.5 seconds. Under the brim, one eye of THE RAIN SWORDSWOMAN narrows as a raindrop falls. Seen as: extreme close-up of an eye. THE RAIN SWORDSWOMAN says, in English: "You are late, Ren!"');
    expect(told).toContain('Heard: rolling thunder.');
    expect(told).toContain('A NARRATOR says from off screen, in English: "And then the rain stopped."');
    expect(told.indexOf('Moment 1')).toBeLessThan(told.indexOf('Moment 2'));
  });

  it('says that nobody speaks when no balloon is filmed', () => {
    const silent = composeMangaStory({ reading, moments: [{ ...moments[0], lines: [] }], opening: 'panel', durationSeconds: 5 });
    expect(silent).toContain('Nobody speaks.');
    expect(silent).toContain('A 5-second film of one moment.');
  });
});

describe('the first frame', () => {
  const reading = parseMangaReading(answer(), 1);
  const moment = { ...reading.panels[1], seconds: 3 };

  it('points at the panel, keeps its drawing and leaves out its lettering, in a short prompt', () => {
    const prompt = buildMangaFramePrompt({ reading, moment, pageCount: 1, shape: '16:9' });
    expect(prompt).toContain('Redraw one panel, the one at the top left, as a single 16:9 frame');
    expect(prompt).toContain('No speech balloons');
    // Only who is in the panel: a cast list of everyone is drawn into the picture.
    expect(prompt).not.toContain('THE STORM DRAGON');
    expect(prompt.length).toBeLessThan(2_200);
  });

  it('says which of several pictures the panel is on', () => {
    expect(buildMangaFramePrompt({ reading, moment: { ...moment, page: 2 }, pageCount: 3, shape: '9:16' }))
      .toContain('The attached pictures are 3 pages of one comic. Redraw one panel of image 2');
  });
});

describe('writing the film', () => {
  it('shows the pages to the reading alone, and sends no name on', async () => {
    const pageUrls = ['https://s/1.png', 'https://s/2.png'];
    const { scene, asks } = await write({ pageUrls });
    expect(asks.map(({ imageUrls }) => imageUrls)).toEqual([pageUrls, undefined]);
    for (const text of [asks[1].user, asks[1].system, scene.scene, scene.framePrompt, scene.brief, scene.title]) expect(text).not.toMatch(NAMES);
    expect(scene.brief).toContain('"You are late!"');
    // The names stay with the run, so a later rewrite can still keep them out.
    expect(scene.reading.cast[0].sourceNames).toContain('Ren');
  });

  it('hides in a screen name a name only an earlier version of the run had', () => {
    const former = { cast: [{ sourceNames: ['Ren Kurosawa', 'Ren'], screenName: 'THE RAIN SWORDSWOMAN' }], sourceWorks: ['Ink and Thunder'] };
    const cast = [{ sourceNames: [], screenName: 'REN', look: 'A tall woman in a straw hat.', realPerson: false }];
    const reading = parseMangaReading(answer({ cast, sourceWorks: [], otherNames: [] }), 1, { reread: true, former });
    expect(reading.cast.map(({ screenName, droppedScreenName }) => [screenName, droppedScreenName])).toEqual([['THE MAIN CHARACTER', 'REN']]);
  });

  it('leaves a plain word the page uses as a name in every text', () => {
    const stray = { sourceNames: ['cat'], screenName: 'THE STRAY', look: 'A thin black cat with one white paw.', realPerson: false };
    const reading = parseMangaReading(answer({ cast: [...PAGE.cast, stray] }), 1);
    expect(reading.cast[2].sourceNames).toEqual([]);
    expect(mangaNameGuard(reading).text('A black cat watches from the roof.')).toBe('A black cat watches from the roof.');
  });

  it('gives the reading of a dense page about a minute and a half of its write', () => {
    // Pages of seven and eight panels ran past the 58 s a 110 s write left the reading (2026-12-23).
    expect(mangaReadingBudgetMs(MANGA_WRITE_BUDGET_MS - 5_000)).toBeGreaterThanOrEqual(85_000);
    expect(mangaReadingBudgetMs(1_000)).toBe(15_000);
  });

  it('never films a character under their own name or their show\'s, when the reading named them so', async () => {
    // As a real model did with Anime Studio's cast on 2026-12-23: the name replaced by itself.
    const cast = [{ ...PAGE.cast[0], screenName: 'REN' }, { ...PAGE.cast[1], screenName: 'THE INK AND THUNDER DRAGON' }];
    const { scene, asks } = await write({}, answer({ cast }));
    for (const text of [asks[1].user, asks[1].system, scene.scene, scene.framePrompt, scene.brief, scene.title]) expect(text).not.toMatch(NAMES);
    expect(scene.reading.cast.map(({ screenName }) => screenName)).toEqual(['THE MAIN CHARACTER', 'THE DRAGON']);
  });

  it('films the panels the story turns on, for the whole clip, and opens on the first of them', async () => {
    const { scene } = await write();
    expect(scene.moments.map(({ camera }) => camera)).toEqual(['low wide shot', 'extreme close-up of an eye.', 'wide shot from below']);
    expect(scene.moments.reduce((all, { seconds }) => all + seconds, 0)).toBe(10);
    // Two squarish panels and a wide one.
    expect(scene).toMatchObject({ drawsFrame: true, opening: 'panel', aspectRatio: '4:3' });
    expect(scene.framePrompt).toContain('at the top right');
    expect((await write({ durationSeconds: 15 })).scene.moments).toHaveLength(4);
  });

  it('draws nothing when the film opens on the page, and writes its look out in full', async () => {
    const { scene, asks } = await write({ opening: 'page' });
    expect(scene).toMatchObject({ drawsFrame: false, framePrompt: '', aspectRatio: '3:4' });
    expect(asks[1].system).not.toMatch(/A start frame is attached/);
    expect((await write()).asks[1].system).toMatch(/A start frame is attached/);
  });

  it('lets the refusal of the pages through as it is, so the run can end on it', async () => {
    await expect(write({}, answer({ blockingProblem: 'sexual' }))).rejects.toBeInstanceOf(StudioPicturesRefusedError);
    await expect(write({}, 'not json')).rejects.toBeInstanceOf(AnimeStudioWriterError);
  });

  it('keeps time for the brief after a slow reading', async () => {
    const { asks } = await write({ answerBy: Date.now() + 100_000 });
    expect(asks[0].deadlineMs).toBeGreaterThan(50_000);
    expect(asks[0].deadlineMs).toBeLessThanOrEqual(55_000);
  });
});

describe('writing it again after a refusal', () => {
  const REWRITE = JSON.stringify({
    cast: [{ screenName: 'THE RAIN SWORDSWOMAN', look: 'A tall woman in a wide reed hat and a grey coat.' }],
    moments: [
      { moment: 'THE RAIN SWORDSWOMAN, once called Ren, waits on the bridge.', spoken: [], sounds: ['wind'] },
      { moment: 'Her eye narrows.', spoken: ['Late again.'], sounds: [] },
      { moment: 'Light opens the sky.', spoken: [], sounds: [] },
    ],
    place: 'A bridge.', light: '', colours: '', title: 'The bridge',
  });
  const refusal = { level: 1, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false } as const;
  const again = async (previous: MangaScene, change: Record<string, unknown> = {}) => write({ rewrite: { ...refusal, ...change, previous } as MangaWriteInput['rewrite'] }, REWRITE);

  it('changes the words and never reads the pages again', async () => {
    const { scene: previous } = await write();
    const { scene, asks } = await again(previous);
    expect(asks[0].imageUrls).toBeUndefined();
    expect(asks[0].system).not.toMatch(NAMES);
    expect(scene.moments.map(({ seconds, page }) => [seconds, page])).toEqual(previous.moments.map(({ seconds, page }) => [seconds, page]));
    expect(scene.scene).toContain('says, in English: "Late again."');
    expect(scene.scene).toContain('Heard: wind.');
    expect(scene.cast[0].look).toContain('reed hat');
    // The light was left empty, so it stays; and the name the rewrite brought back is gone again.
    expect(scene.reading.light).toBe(previous.reading.light);
    expect(scene.scene).not.toMatch(NAMES);
    expect(scene.aspectRatio).toBe(previous.aspectRatio);
  });

  it('draws the frame again only when the frame was what was refused', async () => {
    const { scene: previous } = await write();
    expect((await again(previous)).scene.drawsFrame).toBe(false);
    expect((await again(previous, { refusedStep: 'frame', redrawFrame: true })).scene.drawsFrame).toBe(true);
  });

  it('films from words alone at the last try, and never goes back to the picture', async () => {
    const { scene: previous } = await write();
    const { scene, asks } = await again(previous, { level: 2, filmWithoutFrame: true });
    expect(scene).toMatchObject({ opening: 'words', filmWithoutFrame: true, drawsFrame: false, framePrompt: '' });
    expect(asks[0].system).toContain('made from words alone');
    expect(asks[0].system).toContain('second rewrite');
    expect(asks[1].system).not.toMatch(/A start frame is attached/);
    expect((await again(scene)).scene.opening).toBe('words');
  });

  it('asks again for a rewrite whose words fail the prompt check, so they are never filmed', async () => {
    const { scene: previous } = await write();
    for (const change of [
      { moments: [{ moment: NAKED }] },
      { moments: previous.moments.map(() => ({ spoken: [NAKED] })) },
      { moments: [{ moment: 'Her eye narrows.' }], cast: [{ screenName: 'THE RAIN SWORDSWOMAN', look: NAKED }] },
      { moments: [{ moment: 'Her eye narrows.' }], place: NAKED },
    ]) {
      expect(() => applyMangaRewrite(previous, JSON.stringify(change))).toThrow(AnimeStudioWriterError);
    }
  });

  it('keeps what an answer left out, and refuses one with no moments', async () => {
    const { scene: previous } = await write();
    const { moments } = applyMangaRewrite(previous, JSON.stringify({ moments: [{ moment: 'Only the first.' }] }));
    expect(moments.map(({ moment }) => moment)).toEqual(['Only the first.', ...previous.moments.slice(1).map(({ moment }) => moment)]);
    expect(() => applyMangaRewrite(previous, '{"moments":[]}')).toThrow(AnimeStudioWriterError);
  });

  it('asks for original faces after a real person was seen, and for nothing suggestive after the prompt check', async () => {
    const { scene: previous } = await write();
    expect(buildMangaRewritePrompt({ ...refusal, refusal: 'real_person', previous })).toContain('original face');
    expect(buildMangaRewritePrompt({ ...refusal, refusal: 'prompt_gate', previous })).toContain('remove anything sexual');
  });
});

describe('the brief\'s settings', () => {
  it('counts a start frame only for a film that starts from a drawn one', () => {
    const at = (opening: MangaOpening) => mangaEnhancerContext({ durationSeconds: 10, quality: '1080p', aspectRatio: '9:16', opening });
    expect(at('panel')).toMatchObject({ hasStartImage: true, aspectRatio: '9:16', resolution: '1080p', duration: 10, sound: true });
    expect([at('page').hasStartImage, at('words').hasStartImage]).toEqual([false, false]);
  });
});

describe('the person\'s note', () => {
  it('goes to the reading beside the pages, and nowhere when there is none', async () => {
    expect(mangaReadingRequest(1, '  ')).toBe('The page is attached.');
    expect(mangaReadingRequest(3, 'The girl with the sword is the hero.'))
      .toBe('The 3 pages are attached, page 1 first.\n\nThe person\'s note: The girl with the sword is the hero.');
    const { asks } = await write({ note: 'End on the slash.' });
    expect(asks[0].user).toContain('The person\'s note: End on the slash.');
    expect(asks[1].user).not.toContain('End on the slash.');
  });
});

describe('the recipe\'s write', () => {
  const run = (change: Partial<AnimeStudioWriteInput> = {}, first = answer()) => {
    const asks: Ask[] = [];
    const call = vi.fn(async (system: string, user: string, options: { imageUrls?: string[]; deadlineMs: number }) => {
      asks.push({ system, user, imageUrls: options.imageUrls, deadlineMs: options.deadlineMs });
      return { enhancedPrompt: asks.length === 1 ? first : PLAN };
    });
    const written = writeMangaToAnimeScene({
      idea: 'Ren wins.', durationSeconds: 10, quality: '480p', givenFrameUrl: null, pictureUrls: ['https://s/1.png', 'https://s/2.png'],
      ideaRefused: false, rewrite: null, answerBy: Date.now() + 100_000, ...change,
    }, { call: call as never });
    return { written, asks };
  };

  it('reads the run\'s pictures as the pages, with the note, and opens on the coloured first panel', async () => {
    const { written, asks } = run();
    expect(await written).toMatchObject({ opening: 'panel', drawsFrame: true });
    expect(asks[0].imageUrls).toEqual(['https://s/1.png', 'https://s/2.png']);
    expect(asks[0].user).toContain('The person\'s note: Ren wins.');
  });

  it('leaves out a note the prompt check refused', async () => {
    const { written, asks } = run({ idea: 'something the check refused', ideaRefused: true });
    await written;
    expect(asks[0].user).toBe('The 2 pages are attached, page 1 first.');
  });

  it('rewrites from the reading the first write kept, and asks again of a scene without one', async () => {
    const first = await run().written;
    const refusal = { level: 1, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false } as const;
    const { written, asks } = run({ rewrite: { ...refusal, previous: first }, runHasFrame: true }, JSON.stringify({ moments: [{ moment: 'She leaps.', spoken: [], sounds: [] }] }));
    expect(await written).toMatchObject({ opening: 'panel', drawsFrame: false });
    expect(asks[0].imageUrls).toBeUndefined();
    // A scene without its reading, as only another build's row could be, has the pages read again.
    const { title, cast, sourceWorks, scene, drawsFrame, framePrompt, brief } = first;
    const reread = run({ rewrite: { ...refusal, previous: { title, cast, sourceWorks, scene, drawsFrame, framePrompt, brief } }, runHasFrame: true });
    expect(await reread.written).toMatchObject({ opening: 'panel', drawsFrame: false });
    expect(reread.asks[0].imageUrls).toEqual(['https://s/1.png', 'https://s/2.png']);
    expect(reread.asks[0].system).toContain('The video service refused the last version of this scene');
  });
});
