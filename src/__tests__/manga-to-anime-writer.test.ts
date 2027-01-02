import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { AnimeStudioWriterError, type AnimeStudioWriteInput } from '@/lib/anime-studio-writer';
import { getGenerationPromptSafetyViolation } from '@/lib/generation-prompt-safety';
import { MANGA_REVIEW_PROMPT } from '@/lib/manga-film-direction';
import { AnsweredElsewhere } from '@/lib/provider-dependency-rules';
import { StudioPicturesRefusedError } from '@/lib/studio-recipe';
import {
  applyMangaRewrite,
  buildMangaFramePrompt,
  buildMangaReadingPrompt,
  buildMangaRewritePrompt,
  composeMangaStory,
  MANGA_DIRECTION_BUDGET_MS,
  MANGA_DIRECTOR,
  MANGA_READER,
  MANGA_REVIEWER,
  MANGA_READING_SCHEMA,
  MANGA_REWRITE_SCHEMA,
  MANGA_WRITE_BUDGET_MS,
  mangaNameGuard,
  mangaReadingBudgetMs,
  mangaReadingRequest,
  parseMangaReading,
  readMangaScene,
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
    { sourceNames: ['Ren Kurosawa', 'Ren', '黒澤'], screenName: 'the rain swordswoman', look: 'A tall woman of thirty in a straw hat and an indigo coat, a long sword at her hip.', age: 'adult', realPerson: false },
    { sourceNames: [], screenName: 'THE STORM DRAGON', look: 'A huge dragon of dark cloud with gold eyes.', age: 'not a person', realPerson: false },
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

/** The director's shots. They slip a name into an act, as the owner's runs of 2026-12-17 did. */
const DIRECTION = JSON.stringify({
  actionFilm: true, approach: 'One leap.', audio: 'Rain, then thunder.', cameraLife: 'Tracks low.', firstFrame: 'Rain streaks past the lens.',
  geography: 'She holds the left.', movement: [{ screenName: 'the rain-swordswoman', moves: 'Glides, then snaps.' }], physics: 'Planks splinter.', worldRules: '',
  shots: [
    { act: 'Ren sprints over the bridge and ducks a claw of cloud.', atMoment: 1, camera: 'Low, tracking.', says: [], seconds: 1.5 },
    { act: 'THE STORM DRAGON whips its tail through the rail.', atMoment: 1, camera: 'Whip pan.', says: [], seconds: 1.5 },
    { act: 'Her eye narrows and her lips move.', atMoment: 2, camera: 'Close on the face.', says: [1], seconds: 2 },
    { act: 'She kicks off the rail and leaps.', atMoment: 3, camera: 'From below.', says: [], seconds: 1.5 },
    { act: 'One slash opens the sky.', atMoment: 3, camera: 'Crash out to a wide.', says: [2], seconds: 3.5 },
  ],
});

type Ask = { by: string; system: string; user: string } & AskOptions;
type AskOptions = { imageUrls?: string[]; deadlineMs: number; cancelSignal?: AbortSignal };

/** Both kinds of writer: the first ask of either is answered `first`, and the rest the director's shots. */
function writers(first: string) {
  const asks: Ask[] = [];
  const answerAs = (by: string, system: string, user: string, options: AskOptions) => {
    asks.push({ by, system, user, imageUrls: options.imageUrls, deadlineMs: options.deadlineMs, cancelSignal: options.cancelSignal });
    return { enhancedPrompt: asks.length === 1 ? first : DIRECTION };
  };
  const call = vi.fn(async (system: string, user: string, options: AskOptions) => answerAs('everyday', system, user, options));
  const read = vi.fn(async (writer: string, system: string, user: string, options: AskOptions) => answerAs(writer, system, user, options));
  return { asks, call: call as never, read: read as never };
}

async function write(input: Partial<MangaWriteInput> = {}, first = answer()) {
  const { asks, call, read } = writers(first);
  const scene = await writeMangaScene({
    pageUrls: ['https://s/1.png'], durationSeconds: 10, quality: '480p', opening: 'panel', rewrite: null, answerBy: Date.now() + 100_000, ...input,
  }, { call, read });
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

  it('reads a page that was counted in hundredths as the page it is', () => {
    const inHundredths = PAGE.panels.map((panel) => ({ ...panel, box: { ...panel.box, top: panel.box.top / 10, bottom: panel.box.bottom / 10 } }));
    const measured = parseMangaReading(answer({ panels: inHundredths }), 1);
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

  describe('a camera called "full frontal"', () => {
    // Two of four readings of one clean fight said so of its first panel, and were turned down as sexual
    // pages (2026-12-23). The words are a storyboard's for a view from the front, and also nudity's.
    const [panel, ...panels] = PAGE.panels;
    const read = (camera: string, change: Record<string, unknown> = {}, moment = panel.moment) => {
      try {
        return parseMangaReading(answer({ panels: [{ ...panel, camera, moment }, ...panels], ...change }), 1).panels.map((entry) => entry.camera);
      } catch (error) {
        return error instanceof StudioPicturesRefusedError ? 'refused' : error instanceof AnimeStudioWriterError ? 'asked again' : 'another error';
      }
    };

    it('is a view from the front on pages where nothing else says otherwise', () => {
      expect(read('Full frontal three-quarter view, slightly low')).toContain('front-on three-quarter view, slightly low');
      expect(read('Full-frontal wide shot')).toContain('front-on wide shot');
    });

    it('is never let pass beside anybody undressed, bathing or shown bare', () => {
      expect(read('Full frontal view of a naked woman')).toBe('refused');
      // Whatever a camera says beside a view: only a camera's own words are let pass, so no list of bodies has to be whole.
      for (const said of [
        'shot, breasts visible', 'view, private parts in view', 'shot, his trunks around his ankles', 'shot, chest and hips exposed', 'shot, body fully exposed',
        'shot, without a stitch on', 'shot, bare from the waist down', 'shot, thong only', 'view, robe falling open', 'view, manhood on show', 'shot of her body',
      ]) expect([said, ['refused', 'asked again'].includes(String(read(`full frontal ${said}`)))]).toEqual([said, true]);
      // From the review of PR 1168: the words that give it away may be in another field.
      expect(read('full frontal view', {}, 'THE RAIN SWORDSWOMAN steps out of the bath.')).toBe('asked again');
      expect(read('full frontal view', { cast: [{ ...PAGE.cast[0], look: 'A woman wrapped in a towel.' }, PAGE.cast[1]] })).toBe('asked again');
    });

    it('is asked for again, and the pages never refused, for a word that is innocent on them', () => {
      const camera = 'full frontal three-quarter view';
      for (const change of [
        { place: 'A forest of pine trunks.' }, { light: 'Bathed in cold blue light.' }, { place: 'A dry river bed.' }, { gist: 'Two boxers meet in the ring.' },
        { cast: [{ ...PAGE.cast[0], look: 'A scarred bare chest, a red sash around his waist.' }, PAGE.cast[1]] },
      ]) expect([change, ['front-on three-quarter view', 'asked again'].includes(String(read(camera, change)).split(',')[0])]).toEqual([change, true]);
    });

    it('is never let pass where somebody is under age, and is asked for again when it names no shot', () => {
      for (const age of ['child', 'teenager', 'somebody', undefined]) {
        expect([age, read('Full frontal view, low', { cast: [{ ...PAGE.cast[0], age }, PAGE.cast[1]] })]).toEqual([age, 'asked again']);
      }
      expect(read('Full frontal view', {}, 'THE SMALL GIRL steps out of the bath.')).toBe('asked again');
      expect(read('Full frontal, low')).toBe('asked again');
    });
  });

  it('counts who is under age, though their description never says so', () => {
    // The film model refuses ages, so a look says none; the check that protects minors reads them all the same.
    const swimsuit = 'A slim girl with long black hair, in a bikini.';
    const reading = (age: unknown, change: Record<string, unknown> = {}) => () => parseMangaReading(answer({ cast: [{ ...PAGE.cast[0], look: swimsuit, age, ...change }, PAGE.cast[1]] }), 1);
    expect(reading('adult')().cast[0].look).toBe(swimsuit);
    for (const age of ['teenager', 'child', undefined, 'about sixteen']) expect(reading(age)).toThrow(StudioPicturesRefusedError);
    // A voice that gave the age away is dropped when it is refused, and must not take the age with it.
    expect(reading('teenager', { voice: 'a teenage girl, bright and quick' })).toThrow(StudioPicturesRefusedError);
    // Somebody young in clean pages is filmed as anybody is.
    expect(parseMangaReading(answer({ cast: [{ ...PAGE.cast[0], age: 'teenager' }, PAGE.cast[1]] }), 1).cast[0].age).toBe('teenager');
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
    // The story is told before its panels, and the panels before the plan that picks from them.
    const fields = sorted(reading);
    expect(fields.indexOf('gist')).toBeLessThan(fields.indexOf('panels'));
    expect(fields.indexOf('panels')).toBeLessThan(fields.indexOf('plan'));
    // Who is who is shown before what they do is said.
    const panel = sorted(reading.properties.panels.items);
    expect(panel.indexOf('evidence')).toBeLessThan(panel.indexOf('moment'));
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
    // Spanish opens what it cries out.
    for (const said of ['¡Ren, corre!', '¡Ren! ¡Corre!', '¡Corre, Ren!', '¡Corre! ¡Ren!']) expect(guard.speech(said)).toBe('¡Corre!');
    expect(guard.speech('¿Dónde estás?')).toBe('¿Dónde estás?');
    expect(guard.speech('行け、黒澤！')).toBe('行け！');
  });

  it('drops a line that means nothing without the name, and leaves every other line alone', () => {
    expect(guard.speech('I will find Ren.')).toBe('');
    expect(guard.speech('Ren!')).toBe('');
    expect(guard.speech('黒澤が来た')).toBe('');
    expect(guard.speech('What?! The rain... it stopped.')).toBe('What?! The rain... it stopped.');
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
    expect(told).toContain('Moment 2, about 2.5 seconds. Under the brim, one eye of THE RAIN SWORDSWOMAN narrows as a raindrop falls. Drawn as: extreme close-up of an eye. THE RAIN SWORDSWOMAN says, in English: "You are late, Ren!"');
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
    expect(asks.map(({ imageUrls }) => imageUrls)).toEqual([pageUrls, undefined, undefined]);
    for (const text of [asks[1].user, asks[1].system, asks[2].user, scene.scene, scene.framePrompt, scene.brief, scene.title]) expect(text).not.toMatch(NAMES);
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

  it('gives the reading of dense pages two minutes of its write', () => {
    // The strong reader took up to 106 s over four dense pages (2026-12-23).
    expect(mangaReadingBudgetMs(MANGA_WRITE_BUDGET_MS - 5_000)).toBeGreaterThanOrEqual(120_000);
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
    expect(scene.brief).toContain('FIRST FRAME:\nThe given picture: a printed comic page seen straight on.');
    expect(asks[1].system).toContain('the film opens on a picture that is given');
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

describe('who reads the pages', () => {
  const input: MangaWriteInput = {
    pageUrls: ['https://s/1.png'], durationSeconds: 10, quality: '480p', opening: 'panel', rewrite: null, answerBy: Date.now() + 175_000,
  };
  const weak = answer({ title: 'Read by the everyday writers' });

  it('is the strong reader, and a strong director and a reviewer make the film of what it read', async () => {
    const { asks } = await write();
    expect(asks.map(({ by }) => by)).toEqual([MANGA_READER, MANGA_DIRECTOR, MANGA_REVIEWER]);
  });

  it('is the strong reader asked once more when it hangs, and also when the first ask fails after that', async () => {
    for (const first of [() => new Promise(() => undefined), () => new Promise((_resolve, reject) => { setTimeout(() => reject(new Error('Kie API returned 503')), 90_000); })]) {
      vi.useFakeTimers();
      try {
        let asked = 0;
        const read = vi.fn(() => {
          asked += 1;
          return asked === 1 ? first() : new Promise((resolve) => { setTimeout(() => resolve({ enhancedPrompt: answer({ title: 'Read again' }) }), 55_000); });
        });
        const reading = readMangaScene({ ...input, readingAlone: true, answerBy: Date.now() + 175_000 }, { call: (() => new Promise(() => undefined)) as never, read: read as never });
        await vi.advanceTimersByTimeAsync(75_000);
        expect(asked).toBe(1);
        await vi.advanceTimersByTimeAsync(65_000);
        expect((await reading).title).toBe('Read again');
        expect(asked).toBe(2);
      } finally {
        vi.useRealTimers();
      }
    }
  });

  it('turns pages down when the strong reader does so only on the second ask, whatever the everyday writers made of them', async () => {
    vi.useFakeTimers();
    try {
      let asked = 0;
      const read = vi.fn(() => {
        asked += 1;
        return asked === 1 ? new Promise(() => undefined) : new Promise((resolve) => { setTimeout(() => resolve({ enhancedPrompt: answer({ blockingProblem: 'sexual' }) }), 60_000); });
      });
      const reading = readMangaScene({ ...input, readingAlone: true, answerBy: Date.now() + 175_000 }, { call: (async () => ({ enhancedPrompt: weak })) as never, read: read as never });
      const turnedDown = expect(reading).rejects.toBeInstanceOf(StudioPicturesRefusedError);
      await vi.advanceTimersByTimeAsync(175_000);
      await turnedDown;
      expect(asked).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('turns them down as well when its first ask had failed and the everyday writers are still reading', async () => {
    vi.useFakeTimers();
    try {
      let asked = 0;
      const read = vi.fn(() => {
        asked += 1;
        return asked === 1
          ? new Promise((_resolve, reject) => { setTimeout(() => reject(new Error('Kie API returned 503')), 60_000); })
          : new Promise((resolve) => { setTimeout(() => resolve({ enhancedPrompt: answer({ blockingProblem: 'sexual' }) }), 20_000); });
      });
      const call = () => new Promise((resolve) => { setTimeout(() => resolve({ enhancedPrompt: weak }), 60_000); });
      const reading = readMangaScene({ ...input, readingAlone: true, answerBy: Date.now() + 175_000 }, { call: call as never, read: read as never });
      const turnedDown = expect(reading).rejects.toBeInstanceOf(StudioPicturesRefusedError);
      await vi.advanceTimersByTimeAsync(175_000);
      await turnedDown;
    } finally {
      vi.useRealTimers();
    }
  });

  it('is the everyday writers when the strong reader fails or answers nothing that can be read', async () => {
    for (const read of [async () => { throw new Error('Kie API returned 500'); }, async () => ({ enhancedPrompt: 'not json' })]) {
      const { asks, call } = writers(weak);
      const scene = await writeMangaScene(input, { call, read: read as never });
      expect(scene.title).toBe('Read by the everyday writers');
      expect(asks[0].imageUrls).toEqual(input.pageUrls);
    }
  });

  it('asks nobody else about pages the strong reader turned down', async () => {
    const { asks, call } = writers(weak);
    const read = async () => ({ enhancedPrompt: answer({ blockingProblem: 'sexual', panels: [] }) });
    await expect(writeMangaScene(input, { call, read: read as never })).rejects.toBeInstanceOf(StudioPicturesRefusedError);
    expect(asks).toEqual([]);
  });

  it('has the everyday writers read beside a slow strong reader, and still takes its answer when it comes', async () => {
    vi.useFakeTimers();
    try {
      const directs = (system: string) => !system.startsWith('You read comic pages');
      const slow = (ms: number, result: () => { enhancedPrompt: string }) => ((_writer: string, system: string) => (
        directs(system) ? Promise.resolve({ enhancedPrompt: DIRECTION }) : new Promise((resolve, reject) => {
          setTimeout(() => { try { resolve(result()); } catch (error) { reject(error); } }, ms);
        })
      )) as never;
      const inTime = writers(weak);
      const kept = writeMangaScene({ ...input, answerBy: Date.now() + 175_000 }, { call: inTime.call, read: slow(100_000, () => ({ enhancedPrompt: answer({ title: 'Read slowly' }) })) });
      await vi.advanceTimersByTimeAsync(100_000);
      expect((await kept).title).toBe('Read slowly');
      expect(inTime.asks[0].imageUrls).toEqual(input.pageUrls);
      // The reading nobody waits for is let go, not left to run out its time as a failure of the provider.
      expect(inTime.asks[0].cancelSignal?.reason).toBeInstanceOf(AnsweredElsewhere);

      // It hangs: the reading made beside it is taken while the brief still has time, and it is let go.
      const never = writers(weak);
      let hung: AbortSignal | undefined;
      const saved = writeMangaScene({ ...input, answerBy: Date.now() + 175_000 }, {
        call: never.call,
        read: ((_writer: string, system: string, _user: string, options: AskOptions) => {
          if (directs(system)) return Promise.resolve({ enhancedPrompt: DIRECTION });
          hung = options.cancelSignal;
          return new Promise(() => undefined);
        }) as never,
      });
      await vi.advanceTimersByTimeAsync(110_000);
      expect((await saved).title).toBe('Read by the everyday writers');
      expect(never.asks.filter(({ imageUrls }) => imageUrls)).toHaveLength(1);
      // A hang of the strong reader is the provider's, so it is let go as one and stays recorded.
      expect(hung?.aborted).toBe(true);
      expect(hung?.reason).not.toBeInstanceOf(AnsweredElsewhere);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('what the reader understood of the story', () => {
  // The panels as listed in PAGE: 1 the eye, 2 the bridge, 3 the thumb, 4 the leap. The comic reads 2 1 3 4.
  const told = answer({
    gist: 'Ren waits for the storm and cuts it open.',
    outcome: 'Ren has won.',
    tvLook: 'Thin dark contours, cold rain light and hard cel shadows, as in Ink and Thunder.',
    tvMotion: 'Ink and Thunder holds still, then cuts on the blow.',
    cast: [{ ...PAGE.cast[0], voice: 'a low, unhurried voice, and Ren never raises it' }, PAGE.cast[1]],
    plan: [{ atPanel: 2, because: 'the two sides', seconds: 3 }, { atPanel: 3, because: 'she decides', seconds: 2 }, { atPanel: 4, because: 'she wins', seconds: 5 }],
  });

  it('films the panels it planned, counted as it listed them, in the order the comic reads', async () => {
    const { scene } = await write({}, told);
    expect(scene.moments.map(({ camera, seconds }) => [camera, seconds])).toEqual([['low wide shot', 3], ['close-up', 2], ['wide shot from below', 5]]);
    expect(scene.framePrompt).toContain('at the top right');
  });

  it('films the heaviest panels when its plan names none that can be filmed', async () => {
    const { scene } = await write({}, answer({ plan: [{ atPanel: 9, because: '', seconds: 10 }, { atPanel: 'two', because: '', seconds: 1 }] }));
    expect(scene.moments.map(({ camera }) => camera)).toEqual((await write()).scene.moments.map(({ camera }) => camera));
  });

  it('gives the brief the story, who comes out on top, each voice and the look of the series, with no name in them', async () => {
    const { scene, asks } = await write({}, told);
    expect(scene.scene).toContain('THE RAIN SWORDSWOMAN waits for the storm and cuts it open.');
    expect(scene.scene).toContain('What must be understood at the end: THE RAIN SWORDSWOMAN has won.');
    expect(scene.scene).toContain('Voice: a low, unhurried voice');
    expect(scene.scene).toContain('Look: A prestige TV anime in full colour');
    for (const text of [scene.scene, scene.framePrompt]) expect(text).toContain('Thin dark contours, cold rain light');
    // How it is cut is the film's alone: a still picture told of cuts is drawn as several.
    expect(scene.scene).toContain('holds still, then cuts on the blow.');
    expect(scene.framePrompt).not.toContain('cuts on the blow');
    for (const text of [asks[1].user, scene.scene, scene.framePrompt, scene.brief]) expect(text).not.toMatch(NAMES);
  });

  it('films in the studio\'s own look when the reader gave none', async () => {
    expect((await write()).scene.scene).toContain('Precise line art, cel shading');
  });

  it('tells an action film nothing that slows it, which the reader wrote of these pages and not of the series', async () => {
    // From the reading of a paid clip whose talk stood still for four seconds, and two more of its pages (2026-12-27).
    const slow = [
      'Cut rapidly through the office wreckage into a broad, high view of the blast, then slow for the two-shot in the dust and the exchange of dialogue.',
      'Cut from the wide impact to still, deliberate character shots.',
      'Let the two short exchanges play with restrained movement and sharp facial cuts.',
      'Let debris and smoke keep moving as the scene settles.',
    ];
    const kept = 'Smears carry each blow across the frame. It never slows between hits, and no pause follows one.';
    const { scene } = await write({}, answer({ isActionStory: true, tvMotion: `${slow.join(' ')} ${kept}` }));
    expect(scene.reading.tvMotion).toBe(kept);
    for (const text of [scene.scene, scene.brief]) expect(text).not.toMatch(/two-shot|deliberate|restrained|settles/);
    expect((await write({}, answer({ isActionStory: true, tvMotion: slow[0] }))).scene.reading.tvMotion).toBe('');
    // How a hit is shown is not slowness, and neither is a list of what never happens.
    for (const fast of [
      'Hits land on held impact frames, white on black, with the camera shaking.',
      'Action is cut on every beat of the exchange, two or three strikes to a shot.',
      'Nothing slows, settles or holds; every cut lands on a strike.',
      'Fast cuts, hand-held whip pans and a flash frame while bodies are still moving.',
    ]) expect((await write({}, answer({ isActionStory: true, tvMotion: fast }))).scene.reading.tvMotion).toBe(fast);
    for (const stops of ['It never slows, then holds on the two faces.', 'Every blow ends in a beat of silence.', 'The camera goes still.',
      'The two are left standing still while they talk.', 'Both stand still in the dust.', 'Everybody remains still for the exchange.', 'Use still close-ups for the dialogue.',
      'Hold the frame on the two speakers.', 'Without pause, slow pushes into the faces carry the talk.',
    ]) {
      expect((await write({}, answer({ isActionStory: true, tvMotion: stops }))).scene.reading.tvMotion).toBe('');
    }
    // A quiet scene is played as its reader says.
    expect((await write({}, answer({ isActionStory: false, tvMotion: slow[2] }))).scene.reading.tvMotion).toBe(slow[2]);
    expect(buildMangaReadingPrompt(1)).toMatch(/^tvMotion: .*in any of its fights.*nothing of these pages/m);
  });

  it('asks for dust in the colour of what broke, and for clothes as they are seen', () => {
    // White concrete dust and white trousers were read as "warm tan dust" and "black trousers" (2026-12-27).
    const prompt = buildMangaReadingPrompt(1);
    expect(prompt).toMatch(/^colours: .*Dust, smoke and rubble have the colour of what broke/m);
    expect(prompt).toMatch(/^- look: .*look for each garment in every panel/m);
    // Korean is timed by the syllable: a line of eight of its words has no room in a ten second fight.
    expect(prompt).toContain('fifteen characters of Japanese, Chinese or Korean');
  });

  it('refuses the same words in the story as anywhere else', () => {
    for (const change of [{ gist: NAKED }, { outcome: NAKED }]) {
      expect(() => parseMangaReading(answer(change), 1)).toThrow(StudioPicturesRefusedError);
    }
  });

  it('films clean pages without a voice or a look that the prompt check refuses, which are the reader\'s own words', async () => {
    const voiced = (voice: string) => ({ cast: [{ ...PAGE.cast[0], voice }, PAGE.cast[1]] });
    for (const change of [voiced('a low, sultry voice'), { tvLook: 'An erotic thriller mood, harsh reds.' }, { tvMotion: NAKED }]) {
      const reading = parseMangaReading(answer({ gist: 'She wins.', ...change }), 1);
      expect(reading).toMatchObject({ gist: 'She wins.', tvLook: '', tvMotion: '' });
      expect(reading.cast.map(({ voice }) => voice)).toEqual(['', '']);
    }
    const { scene: previous } = await write({}, told);
    expect(applyMangaRewrite(previous, JSON.stringify({ moments: [{ moment: 'Her eye narrows.' }], tvLook: NAKED })).reading.tvLook).toBe('');
  });

  it('writes nothing in quotes but what is said, since quoted words are kept as text in the film', async () => {
    const { scene } = await write({}, answer({
      gist: 'Ren, "the slowest blade alive", wins.', outcome: 'She is “the fastest” after all.', tvLook: 'A "wet ink" line.', tvMotion: 'It "snaps" to the blow.',
      cast: [{ ...PAGE.cast[0], voice: 'a "smoky" voice' }, PAGE.cast[1]],
    }));
    expect(scene.scene.match(/["“”]([^"“”]*)["“”]/g)).toEqual(scene.moments.flatMap(({ lines }) => lines.map(({ spoken }) => `"${spoken}"`)));
    expect(scene.scene).toContain('the slowest blade alive');
    expect(scene.brief.match(/["“”]([^"“”]*)["“”]/g)).toEqual(scene.moments.flatMap(({ lines }) => lines.map(({ spoken }) => `"${spoken}"`)));
  });

  it('has the lines spoken in the film\'s language, whatever they are lettered in', () => {
    const prompt = buildMangaReadingPrompt(1);
    expect(prompt).toContain('the line in the language you gave above');
    expect(prompt).not.toContain('the same line in the same language');
  });

  it('asks for a plan the length of the clip', () => {
    expect(buildMangaReadingPrompt(1, { durationSeconds: 30 })).toContain('a film of 30 seconds is made of, in the comic\'s order, at most 12 of them');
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

  it('gives up everyday writers who hang long before a call of its own is over', async () => {
    const { scene: previous } = await write();
    const call = vi.fn<(...asked: unknown[]) => Promise<{ enhancedPrompt: string }>>(async () => ({ enhancedPrompt: REWRITE }));
    const pages = { idea: '', ideaRefused: false, durationSeconds: 10, quality: '480p', givenFrameUrl: null, pictureUrls: ['https://s/1.png'], rewrite: { ...refusal, previous } } as const;
    await writeMangaToAnimeScene({ ...pages, answerBy: Date.now() + 565_000 } as never, { call, read: vi.fn() } as never);
    expect(call.mock.calls[0][2]).toMatchObject({ deadlineMs: 120_000, slowSecondAskAfterMs: 48_000 });
  });

  it('changes the words and never reads the pages again', async () => {
    const { scene: previous } = await write();
    const { scene, asks } = await again(previous);
    expect(asks[0].imageUrls).toBeUndefined();
    expect(asks[0].system).not.toMatch(NAMES);
    expect(scene.moments.map(({ seconds, page }) => [seconds, page])).toEqual(previous.moments.map(({ seconds, page }) => [seconds, page]));
    expect(scene.scene).toContain('says, in English: "Late again."');
    expect(scene.scene).toContain('Heard: wind.');
    // The light was left empty, so it stays; and the name the rewrite brought back is gone again.
    expect(scene.reading.light).toBe(previous.reading.light);
    expect(scene.scene).not.toMatch(NAMES);
    expect(scene.aspectRatio).toBe(previous.aspectRatio);
  });

  it('tells the story again in the new words, and never keeps the one that was refused', async () => {
    const refused = answer({ gist: 'Ren cuts the storm to bloody pieces.', outcome: 'The storm bleeds out.' });
    const { scene: previous } = await write({}, refused);
    const rewritten = JSON.stringify({ ...JSON.parse(REWRITE), gist: 'Ren opens the storm.', outcome: 'The sky is clear.' });
    for (const [text, story] of [[rewritten, 'THE RAIN SWORDSWOMAN opens the storm.'], [REWRITE, 'Light opens the sky.']]) {
      const { scene } = await write({ rewrite: { ...refusal, previous } as MangaWriteInput['rewrite'] }, text);
      expect(scene.scene).toContain(story);
      expect(scene.scene).not.toMatch(/bloody|bleeds/);
    }
    expect(buildMangaRewritePrompt({ ...refusal, previous })).toContain('The storm bleeds out.');
    // Told how "this film" is timed, a writer who also reads its moments slows down for the talk in them.
    expect(buildMangaRewritePrompt({ ...refusal, previous })).toMatch(/tvMotion: .*nothing of these moments.*Nothing that slows/);
  });

  it('films the same people exactly, whatever a rewrite says of them', async () => {
    // Owner, 2026-12-23: "the people pay for it for the exact person not anyone else". A last try had been
    // told to change a costume, and was filmed in clothes nobody on the pages wore.
    const { scene: previous } = await write();
    const { look, screenName } = previous.cast[0];
    for (const change of [{}, { level: 2, filmWithoutFrame: true }, { refusal: 'real_person' }]) {
      const { scene, asks } = await again(previous, change);
      expect(scene.cast).toEqual(previous.cast);
      expect(scene.brief).toContain(`${screenName}: ${look}`);
      expect(scene.brief).not.toMatch(/reed hat|grey coat/);
      expect(asks[0].system).toContain('never change, swap or leave out a face, a hairstyle, a marking, a garment or a colour');
      expect(asks[0].system).not.toMatch(/recognisable costume|original face/);
    }
    expect(MANGA_REWRITE_SCHEMA.required).not.toContain('cast');
  });

  it('takes the look of the series in new words too, and films without it when it is left out', async () => {
    const refused = answer({ tvLook: 'Thick arterial blood sprays.', tvMotion: 'Each hit severs a limb.' });
    const { scene: previous } = await write({}, refused);
    const rewritten = JSON.stringify({ ...JSON.parse(REWRITE), tvLook: 'Hard cel shadows.', tvMotion: 'Each hit is a flash.' });
    const redraw = { rewrite: { ...refusal, refusedStep: 'frame', redrawFrame: true, previous } as MangaWriteInput['rewrite'] };
    const { scene: told } = await write(redraw, rewritten);
    for (const words of ['Hard cel shadows.', 'Each hit is a flash.']) expect(told.scene).toContain(words);
    expect(told.framePrompt).toContain('Hard cel shadows.');
    const { scene: left } = await write(redraw, REWRITE);
    expect(left.scene).toContain('Precise line art, cel shading');
    for (const text of [told.scene, told.framePrompt, left.scene, left.framePrompt]) expect(text).not.toMatch(/blood|severs/);
    expect(buildMangaRewritePrompt({ ...refusal, previous })).toContain('Each hit severs a limb.');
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
    expect(scene.brief).toContain('FIRST FRAME:\nRain streaks past the lens.');
    expect((await again(scene)).scene.opening).toBe('words');
  });

  it('asks again for a rewrite whose words fail the prompt check, so they are never filmed', async () => {
    const { scene: previous } = await write();
    for (const change of [
      { moments: [{ moment: NAKED }] },
      { moments: previous.moments.map(() => ({ spoken: [NAKED] })) },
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

  it('asks for nothing suggestive after the prompt check', async () => {
    const { scene: previous } = await write();
    expect(buildMangaRewritePrompt({ ...refusal, refusal: 'prompt_gate', previous })).toContain('remove anything sexual');
  });
});

describe('a face that is never shown', () => {
  const known = answer({
    cast: [
      { ...PAGE.cast[0], known: true, marks: 'straw hat; grey eyes', look: 'A tall woman in a straw hat. Grey eyes under the brim. An indigo coat.' },
      { ...PAGE.cast[1], known: true },
    ],
    gist: 'THE RAIN SWORDSWOMAN smiles, then cuts the storm open.',
    colours: 'Slate blue, a pale face, bright eyes and gold.',
    tvLook: 'Hard cel shadows and thin lines. The eyes stay the brightest thing in frame.',
  });
  const rewrite = (previous: MangaScene, change: Record<string, unknown> = {}) => ({
    rewrite: { level: 1, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false, filmJudged: true, ...change, previous } as MangaWriteInput['rewrite'],
  });
  const RETOLD = JSON.stringify({
    moments: [{ moment: 'THE RAIN SWORDSWOMAN glares from the bridge and draws.' }],
    tvLook: 'Hard cel shadows and thin lines. The eyes stay the brightest thing in frame.',
  });

  it('is in none of what the film is told: its people, its story, its colours or its look', async () => {
    const { scene: previous } = await write({}, known);
    const { scene, asks } = await write(rewrite(previous), RETOLD);
    expect(scene.reading.cast.map(({ faceAway }) => faceAway)).toEqual([true, undefined]);
    expect(asks[0].system).not.toContain('never change, swap or leave out a face');
    expect(asks.find(({ system }) => system.startsWith('You are the action director'))!.system).toContain('THE FACE THAT IS NEVER SEEN');
    expect(scene.brief).toContain('Hard cel shadows and thin lines.');
    expect(scene.brief).toContain('An indigo coat.');
    // A shot that names nobody is seen from behind too.
    expect(scene.brief).toContain('From below, from behind. She kicks off the rail and leaps.');
    for (const told of [scene.scene, scene.brief]) expect(told).not.toMatch(/smiles|glares|grey eyes|pale face|bright eyes|eyes stay/i);
  });

  it('stays with the film that starts from a picture, or whose words alone were refused', async () => {
    const { scene: drawn } = await write();
    expect((await write(rewrite(drawn), RETOLD)).scene.reading.cast.some(({ faceAway }) => faceAway)).toBe(false);
    const { scene: fromWords } = await write({}, known);
    expect((await write(rewrite(fromWords, { filmJudged: undefined }), RETOLD)).scene.reading.cast.some(({ faceAway }) => faceAway)).toBe(false);
  });

  it('is everybody\'s at the last try', async () => {
    const { scene: previous } = await write({}, known);
    const { scene } = await write(rewrite(previous, { level: 2, filmWithoutFrame: true }), RETOLD);
    expect(scene.reading.cast.every(({ faceAway }) => faceAway)).toBe(true);
  });
});

describe('who is filmed', () => {
  const sheet = 'Tall and long-legged. A straw hat over cropped black hair, grey eyes, a thin scar across the left cheek. An indigo coat to the knee, white trousers, straw sandals.';
  const cast = [
    { ...PAGE.cast[0], known: true, look: sheet, marks: 'cropped black hair; the scar on the left cheek; the indigo coat', voice: 'low and dry' },
    { ...PAGE.cast[1], known: true },
  ];

  it('is written into the brief word for word, with what must never change about them', async () => {
    const { scene } = await write({}, answer({ cast }));
    expect(scene.brief).toContain(`THE RAIN SWORDSWOMAN: ${sheet}`);
    expect(scene.brief).toContain('THE RAIN SWORDSWOMAN looks the same in every shot and never changes clothes: cropped black hair; the scar on the left cheek; the indigo coat.');
    expect(scene.brief).toContain('Speaks English: low and dry.');
  });

  it('is filmed from words when the film model knows them all, and from their own coloured panel when it does not', async () => {
    const known = (await write({}, answer({ cast }))).scene;
    expect(known).toMatchObject({ opening: 'words', drawsFrame: false, framePrompt: '' });
    // Nothing was dropped, so the run has nothing to say of it.
    expect(known.filmWithoutFrame).toBeUndefined();
    const { scene } = await write({}, answer({ cast: [cast[0], { ...cast[1], known: false }] }));
    expect(scene).toMatchObject({ opening: 'panel', drawsFrame: true });
    // A refused film of theirs is written again from words, and draws nothing.
    const refused = { level: 1, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false, previous: known } as MangaWriteInput['rewrite'];
    expect((await write({ rewrite: refused }, JSON.stringify({ moments: [{ moment: 'She leaps.' }] }))).scene).toMatchObject({ opening: 'words', drawsFrame: false });
  });

  it('keeps their description when the reader spells their name another way', async () => {
    // The paid run of 2026-12-23: "the white-haired fighter" in the panels, THE WHITE HAIRED FIGHTER in the
    // cast. Nobody matched, and the brief went out without a word of what that fighter looks like.
    const spelled = PAGE.panels.map((panel) => ({ ...panel, moment: panel.moment.replace(/Ren |She |THE RAIN SWORDSWOMAN/g, 'the rain-swordswoman ') }));
    const { scene } = await write({}, answer({ cast, panels: spelled }));
    expect(scene.brief).toContain(`THE RAIN SWORDSWOMAN: ${sheet}`);
    expect(scene.brief).not.toMatch(/rain-swordswoman/i);
  });
});

describe('everybody a film shows', () => {
  const cook = { sourceNames: [], screenName: 'THE RED COOK', look: 'Broad, in a white apron.', age: 'adult', realPerson: false, known: true };
  const waiter = { sourceNames: ['Rich', 'Yu'], screenName: 'THE THIN WAITER', look: 'Thin, in a burgundy waistcoat.', age: 'adult', realPerson: false, known: true, voice: 'dry and light' };
  const panel = (moment: string, lines: unknown[] = []) => ({ page: 1, box: null, moment, camera: 'wide', lines, sounds: [], weight: 5, leaveOut: false });
  const kitchen = (change: Record<string, unknown>) => answer({ cast: [cook, waiter], sourceWorks: [], otherNames: [], gist: '', outcome: '', ...change });
  const shots = (...acts: string[]) => JSON.stringify({ ...JSON.parse(DIRECTION), firstFrame: '', movement: [], shots: acts.map((act) => ({ act, atMoment: 1, camera: 'Low.', says: [1], seconds: 2 })) });
  const film = async (first: string, direction: string, change: Partial<MangaWriteInput> = {}) => {
    const asks: string[] = [];
    const reply = async (system: string, user: string) => {
      asks.push(user);
      return { enhancedPrompt: system.startsWith('You read comic') || system.startsWith('You rewrite') ? first : system === MANGA_REVIEW_PROMPT ? '{"faults":[]}' : direction };
    };
    const scene = await writeMangaScene({ pageUrls: ['https://s/1.png'], durationSeconds: 5, quality: '480p', opening: 'panel', rewrite: null, answerBy: Date.now() + 160_000, ...change },
      { call: ((system: string, user: string) => reply(system, user)) as never, read: ((_model: string, system: string, user: string) => reply(system, user)) as never });
    return { scene, asks };
  };
  const sheet = (brief: string) => /CHARACTERS:\n([\s\S]*?)\n\n/.exec(brief)![1];

  it('is described in the brief, whether the moments, the story or the director brought them in', async () => {
    const told = await film(kitchen({ panels: [panel('THE THIN WAITER ducks.')], gist: 'THE RED COOK chases THE THIN WAITER.' }), shots('THE THIN WAITER ducks.'));
    expect(sheet(told.scene.brief)).toContain('THE RED COOK: Broad, in a white apron.');
    const directed = await film(kitchen({ panels: [panel('THE THIN WAITER ducks.')] }), shots('THE THIN WAITER ducks as the red-cook charges.'));
    expect(sheet(directed.scene.brief)).toContain('THE RED COOK: Broad, in a white apron.');
  });

  it('stays described when a rewrite calls them something else', async () => {
    const { scene: previous } = await film(kitchen({ panels: [panel('THE RED COOK hits THE THIN WAITER.')] }), shots('THE RED COOK hits THE THIN WAITER.'));
    const rewrite = { level: 1, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false, previous } as MangaWriteInput['rewrite'];
    const { scene } = await film(JSON.stringify({ moments: [{ moment: 'THE RED COOK shoves his rival.' }] }), shots('THE RED COOK shoves his rival.'), { rewrite });
    expect(sheet(scene.brief)).toContain('THE THIN WAITER: Thin, in a burgundy waistcoat.');
  });

  it('says their own line, however the reader spelled who speaks', async () => {
    for (const speaker of ['the thin-waiter', 'Rich', 'Thin Waiter', 'THE THIN WAITER (off screen)', 'Yu', 'Yu-san']) {
      const { scene, asks } = await film(kitchen({ panels: [panel('THE RED COOK charges.', [line(speaker, 'Mind the step.')])] }), shots('THE RED COOK charges.'));
      expect(scene.brief).toContain('THE THIN WAITER (already speaking as the shot opens, in English): "Mind the step."');
      expect(sheet(scene.brief)).toContain('Speaks English: dry and light.');
      for (const ask of asks.slice(1)) expect(ask).not.toMatch(/\bRich\b|\bYu\b|\bYU\b|thin-waiter/);
    }
  });

  it('is told to stay the same only where they are in the action, and nobody in it is left out', async () => {
    const marked = [{ ...cook, marks: 'White apron.' }, { ...waiter, marks: 'Burgundy waistcoat.' }, { ...cook, screenName: 'THE OLD QUEEN', look: 'A silver crown.', marks: 'Silver crown.' }];
    const constraints = (brief: string) => brief.split('POSITIVE CONSTRAINTS:')[1];
    const absent = await film(kitchen({ cast: marked, panels: [panel('THE RED COOK hits THE THIN WAITER.')], gist: 'Sent by THE OLD QUEEN, THE RED COOK beats THE THIN WAITER.' }), shots('THE RED COOK hits THE THIN WAITER.'));
    expect(sheet(absent.scene.brief)).toContain('THE OLD QUEEN: A silver crown.');
    expect(constraints(absent.scene.brief)).not.toContain('THE OLD QUEEN');
    const unnamed = await film(kitchen({ cast: marked, panels: [panel('THE RED COOK and THE OLD QUEEN corner THE THIN WAITER.')] }), shots('THE RED COOK and THE OLD QUEEN corner his rival.'));
    expect(constraints(unnamed.scene.brief)).toContain('Only THE RED COOK, THE THIN WAITER and THE OLD QUEEN are in the action');
    expect(constraints(unnamed.scene.brief)).toContain('THE THIN WAITER looks the same in every shot');
    // Where nobody is named, everybody is described and nobody is said to be all there is.
    const nobody = await film(kitchen({ cast: marked, panels: [panel('A tray lands on a jaw.')] }), shots('A tray lands on a jaw.'));
    expect(sheet(nobody.scene.brief).split('\n')).toHaveLength(3);
    expect(constraints(nobody.scene.brief)).not.toContain('Only THE');
  });

  it('never has a name in the brief that a quote mark or a space broke', async () => {
    const named = { ...waiter, sourceNames: ['Rob D. Banks', 'Tom "Tray" Hill'] };
    const { scene, asks } = await film(
      kitchen({ cast: [cook, named], sourceWorks: ['Salt and Straw'], place: 'The kitchen of Rob  D. Banks.', panels: [panel('Rob "D." Banks ducks.', [line('THE RED COOK', 'Come back, Rob "D."  Banks!')])] }),
      shots('Rob "D." Banks swings at THE RED COOK.', 'Tom "Tray" Hill ducks as in Salt and "Straw".', 'Rob\nD. Banks falls.'),
    );
    for (const text of [scene.scene, scene.brief, ...asks.slice(1)]) expect(text).not.toMatch(/Banks|Tray|Straw/);
    expect(scene.brief).toContain('THE THIN WAITER swings at THE RED COOK.');
  });

  it('never has their name taken for a word of ours', async () => {
    const { scene } = await film(kitchen({ panels: [panel('Rich ducks.')] }), shots('Rich ducks.'));
    expect(scene.brief).toContain('Rich saturated colour with deep clean blacks');
    expect(scene.brief).toContain('THE THIN WAITER ducks.');
  });
});

describe('the direction', () => {
  const input = { pageUrls: ['https://s/1.png'], durationSeconds: 10, quality: '480p', opening: 'panel', rewrite: null } as const;
  /** The director's answers in turn, and then the reviewer's. */
  const directed = (answers: string[], faults: unknown = []) => {
    const asked: string[] = [];
    const reviewed: string[] = [];
    const read = async (_model: string, system: string, user: string) => {
      if (system.startsWith('You read comic pages')) return { enhancedPrompt: answer() };
      if (system === MANGA_REVIEW_PROMPT) {
        reviewed.push(user);
        if (faults instanceof Error) throw faults;
        return { enhancedPrompt: JSON.stringify({ faults }) };
      }
      asked.push(user);
      return { enhancedPrompt: answers[Math.min(asked.length, answers.length) - 1] };
    };
    const call = vi.fn(async () => { throw new Error('the everyday writers are down'); });
    const film = (left = 160_000) => writeMangaScene({ ...input, answerBy: Date.now() + left }, { call: call as never, read: read as never });
    return { asked, reviewed, call, film };
  };
  const slow = JSON.stringify({ ...JSON.parse(DIRECTION), shots: [{ act: 'She slowly raises the sword.', atMoment: 1, camera: 'Wide.', says: [], seconds: 10 }] });

  it('is asked for again when it comes back slow, with what is wrong with it', async () => {
    const { asked, film } = directed([slow, DIRECTION]);
    expect((await film()).brief).toContain('sprints over the bridge');
    expect(asked).toHaveLength(2);
    expect(asked[1]).toMatch(/Shot 1 slows down or stands still/);
    expect(asked[1]).toMatch(/No shot films moment 2, 3/);
  });

  it('films the better of two, and does not ask twice without the time for it', async () => {
    const both = directed([slow, slow]);
    expect((await both.film()).brief).toContain('raises the sword');
    const hurried = directed([slow, DIRECTION]);
    await hurried.film(40_000);
    expect(hurried.asked).toHaveLength(1);
  });

  it('is sent back with too few hits, and the one with more of them is filmed when both have too few', async () => {
    const hitting = (each: number, act: string) => {
      const direction = JSON.parse(DIRECTION);
      return JSON.stringify({ ...direction, shots: direction.shots.map((shot: { act: string }, index: number) => ({ ...shot, act: index === 0 ? act : shot.act, aHits: Array.from({ length: each }, () => 'claw against rail') })) });
    };
    const { asked, film } = directed([hitting(0, 'She walks up the bridge.'), hitting(1, 'She vaults the bridge rail.')]);
    expect((await film()).brief).toContain('She vaults the bridge rail.');
    expect(asked[1]).toMatch(/Only 0 hits: this film needs at least \d+/);
    expect((await directed([hitting(1, 'She vaults the bridge rail.'), hitting(0, 'She walks up the bridge.')]).film()).brief).toContain('She vaults the bridge rail.');
  });

  it('asks the reviewer once more when its repair would lose an exchange, and then puts the story right', async () => {
    const direction = JSON.parse(DIRECTION);
    const fight = JSON.stringify({ ...direction, shots: direction.shots.map((shot: object) => ({ ...shot, aHits: ['claw', 'kick', 'slash', 'slam'] })) });
    const { reviewed, film } = directed([fight], [{ shot: 1, evidence: '', fault: 'the wrong one dives', hits: ['dive'], kind: 'wrong one', repairedAct: 'THE STORM DRAGON dives.' }]);
    expect((await film()).brief).toContain('THE STORM DRAGON dives.');
    expect(reviewed).toHaveLength(2);
    expect(reviewed[0]).not.toContain('Still to put right');
    expect(reviewed[1]).toMatch(/Still to put right, with every hit of the shot kept:\n- Shot 1: the wrong one dives/);
  });

  it('films the repair it had when the reviewer does not come back to it', async () => {
    const direction = JSON.parse(DIRECTION);
    const fight = JSON.stringify({ ...direction, shots: direction.shots.map((shot: object) => ({ ...shot, aHits: ['claw', 'kick', 'slash', 'slam'] })) });
    const wrong = { shot: 1, evidence: '', fault: 'the wrong one dives', hits: ['dive'], kind: 'wrong one', repairedAct: 'THE STORM DRAGON dives.' };
    // It fails, finds nothing, or speaks of another shot: the story is put right all the same.
    for (const second of [new Error('timed out'), [], [{ ...wrong, shot: 2, hits: ['a', 'b', 'c', 'd'], repairedAct: 'THE STORM DRAGON wheels.' }]]) {
      let looks = 0;
      const read = async (_model: string, system: string) => {
        if (system.startsWith('You read comic pages')) return { enhancedPrompt: answer() };
        if (system !== MANGA_REVIEW_PROMPT) return { enhancedPrompt: fight };
        looks += 1;
        if (looks === 1) return { enhancedPrompt: JSON.stringify({ faults: [wrong] }) };
        if (second instanceof Error) throw second;
        return { enhancedPrompt: JSON.stringify({ faults: second }) };
      };
      const { brief } = await writeMangaScene({ ...input, answerBy: Date.now() + 160_000 }, { call: (async () => { throw new Error('not asked'); }) as never, read: read as never });
      // One that fails is asked once more before it is done without.
      expect(looks).toBe(second instanceof Error ? 3 : 2);
      expect(brief).toContain('THE STORM DRAGON dives.');
    }
  });

  it('never films a plan that leaves a moment out for one that only has fewer hits', async () => {
    const direction = JSON.parse(DIRECTION);
    const hitting = (each: number, shots: Array<{ act: string }>) => JSON.stringify({ ...direction, shots: shots.map((shot) => ({ ...shot, aHits: Array.from({ length: each }, () => 'claw against rail') })) });
    const whole = hitting(1, direction.shots);
    const without = hitting(6, direction.shots.map((shot: { atMoment: number; act: string }) => (shot.atMoment === 3 ? { ...shot, atMoment: 2, act: 'She waits on the rail for nobody.' } : shot)));
    expect((await directed([whole, without]).film()).brief).not.toContain('waits on the rail for nobody');
    expect((await directed([without, whole]).film()).brief).not.toContain('waits on the rail for nobody');
  });

  it('does not take a fight told as a quiet scene for a faster one', async () => {
    const direction = JSON.parse(DIRECTION);
    const few = JSON.stringify({ ...direction, shots: direction.shots.map((shot: object) => ({ ...shot, aHits: ['claw'] })) });
    const quiet = JSON.stringify({ ...direction, actionFilm: false, shots: direction.shots.map((shot: object) => ({ ...shot, aHits: [] })) });
    expect((await directed([few, quiet]).film()).brief).toContain('PACE:');
  });

  it('asks again for the pace alone only while the review keeps its time', async () => {
    const direction = JSON.parse(DIRECTION);
    const few = JSON.stringify({ ...direction, shots: direction.shots.map((shot: object) => ({ ...shot, aHits: ['claw'] })) });
    const early = directed([few, few]);
    await early.film(100_000);
    expect(early.asked).toHaveLength(2);
    const late = directed([few, few]);
    await late.film(80_000);
    expect(late.asked).toHaveLength(1);
    // A story with a hole in it is asked for again as long as there is time to write it.
    const holed = directed([slow, DIRECTION]);
    await holed.film(80_000);
    expect(holed.asked).toHaveLength(2);
  });

  it('gives the reviewer as long as a full shot list takes to check, and never longer than the write has', async () => {
    const given: number[] = [];
    const read = async (_model: string, system: string, _user: string, options: { deadlineMs: number }) => {
      if (system.startsWith('You read comic pages')) return { enhancedPrompt: answer() };
      if (system !== MANGA_REVIEW_PROMPT) return { enhancedPrompt: DIRECTION };
      given.push(options.deadlineMs);
      return { enhancedPrompt: '{"faults":[]}' };
    };
    const call = async () => { throw new Error('not asked'); };
    for (const left of [160_000, 25_000]) await writeMangaScene({ ...input, answerBy: Date.now() + left }, { call: call as never, read: read as never });
    // 21 to 45 s for twenty hits and more (2026-12-24).
    expect(given[0]).toBeGreaterThanOrEqual(45_000);
    expect(given[1]).toBeLessThanOrEqual(25_000);
  });

  it('is never filmed in words the prompt check refuses, and fails the write when nothing else came', async () => {
    const refused = JSON.stringify({ ...JSON.parse(DIRECTION), audio: NAKED });
    expect((await directed([refused, DIRECTION]).film()).brief).not.toContain('naked');
    await expect(directed([refused]).film()).rejects.toBeInstanceOf(AnimeStudioWriterError);
    await expect(directed(['not json']).film()).rejects.toBeInstanceOf(AnimeStudioWriterError);
  });

  describe('in parts, as a first write is made', () => {
    const settled = async () => readMangaScene({ ...input, answerBy: Date.now() + 160_000 }, writers(answer()));
    const part = (begun: MangaScene, deps: Record<string, unknown>) => writeMangaToAnimeScene({
      idea: '', ideaRefused: false, durationSeconds: 10, quality: '480p', givenFrameUrl: null, pictureUrls: input.pageUrls.slice(), rewrite: null,
      begun, answerBy: Date.now() + MANGA_DIRECTION_BUDGET_MS - 5_000,
    }, deps as never);
    /** A strong director who answers after so many seconds, or never, and a reviewer who finds nothing. */
    const studio = (after: Array<number | null>, answers: string[] = [DIRECTION]) => {
      let directed = 0;
      const reviews = vi.fn();
      const read = vi.fn((model: string, system: string) => {
        if (system === MANGA_REVIEW_PROMPT) { reviews(); return Promise.resolve({ enhancedPrompt: '{"faults":[]}' }); }
        expect(model).toBe(MANGA_DIRECTOR);
        const seconds = after[Math.min(directed, after.length - 1)];
        const text = answers[Math.min(directed, answers.length - 1)];
        directed += 1;
        return seconds === null ? new Promise(() => undefined) : new Promise((resolve) => { setTimeout(() => resolve({ enhancedPrompt: text }), seconds * 1_000); });
      });
      return { read, reviews, directed: () => directed };
    };

    it('waits for a strong director who takes the whole part, and checks the film in the next', async () => {
      vi.useFakeTimers();
      try {
        // Claude Opus 5.5 took 46 to 151 s (2026-12-26).
        const { read, reviews, directed } = studio([151]);
        const call = vi.fn(() => new Promise(() => undefined));
        const made = part(await settled(), { read, call });
        await vi.advanceTimersByTimeAsync(152_000);
        const waiting = await made;
        expect(waiting).toMatchObject({ unfinished: true, direction: { tries: 1, toReview: true } });
        expect(reviews).not.toHaveBeenCalled();
        const done = await part(waiting, { read, call });
        expect(done.brief).toContain('sprints over the bridge');
        expect([done.unfinished, done.direction]).toEqual([undefined, undefined]);
        expect([directed(), reviews.mock.calls.length]).toEqual([1, 1]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('checks the film at once when there is time', async () => {
      const { read, reviews } = studio([0]);
      const done = await part(await settled(), { read, call: vi.fn() });
      expect(done.brief).toContain('sprints over the bridge');
      expect(done.unfinished).toBeUndefined();
      expect(reviews).toHaveBeenCalledTimes(1);
    });

    it('does not film a stand-in\'s slow plan before the strong director had one more part to answer in', async () => {
      vi.useFakeTimers();
      try {
        const { read, directed } = studio([null, 90]);
        const call = vi.fn(async () => ({ enhancedPrompt: slow }));
        const made = part(await settled(), { read, call });
        await vi.advanceTimersByTimeAsync(168_000);
        const kept = await made;
        expect(kept).toMatchObject({ unfinished: true, direction: { tries: 1 } });
        expect(kept.direction!.toReview).toBeUndefined();
        const again = part(kept, { read, call });
        await vi.advanceTimersByTimeAsync(91_000);
        expect((await again).brief).toContain('sprints over the bridge');
        expect(directed()).toBe(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('gives a wanting direction a part of its own to be bettered in, not what is left of this one', async () => {
      vi.useFakeTimers();
      try {
        // Asked again with 110 s left, a director who takes up to 151 was answered for by the everyday writers.
        const { read, directed } = studio([60, 140], [slow, DIRECTION]);
        const call = vi.fn(async () => ({ enhancedPrompt: slow }));
        const made = part(await settled(), { read, call });
        await vi.advanceTimersByTimeAsync(61_000);
        const kept = await made;
        expect(kept).toMatchObject({ unfinished: true, direction: { tries: 1 } });
        expect(directed()).toBe(1);
        const again = part(kept, { read, call });
        await vi.advanceTimersByTimeAsync(141_000);
        const checked = await part(await again, { read, call });
        expect(checked.brief).toContain('sprints over the bridge');
        expect(directed()).toBe(2);
      } finally {
        vi.useRealTimers();
      }
    });

    describe('with a server call of its own', () => {
      const call10 = (begun: MangaScene, deps: Record<string, unknown>) => writeMangaToAnimeScene({
        idea: '', ideaRefused: false, durationSeconds: 10, quality: '480p', givenFrameUrl: null, pictureUrls: input.pageUrls.slice(), rewrite: null,
        begun, answerBy: Date.now() + 565_000,
      }, deps as never);
      beforeEach(() => { vi.useFakeTimers(); });
      afterEach(() => { vi.useRealTimers(); });

      it('waits for the director\'s own film, however long it takes, and never for a stand-in\'s', async () => {
        const { read, reviews, directed } = studio([271]);
        const everyday = vi.fn(async () => ({ enhancedPrompt: slow }));
        const made = call10(await settled(), { read, call: everyday });
        await vi.advanceTimersByTimeAsync(272_000);
        expect((await made).brief).toContain('sprints over the bridge');
        expect(everyday).not.toHaveBeenCalled();
        expect([directed(), reviews.mock.calls.length]).toEqual([1, 1]);
      });

      it('asks the director once more when the answer came back empty, and the everyday writers only after that', async () => {
        for (const [failures, standIns] of [[1, 0], [2, 1]] as const) {
          const { read } = studio([0]);
          let asked = 0;
          const flaky = vi.fn((model: string, system: string) => {
            if (system !== MANGA_REVIEW_PROMPT && (asked += 1) <= failures) return Promise.reject(new Error('no answer from claude-opus-5.5'));
            return read(model, system);
          });
          const everyday = vi.fn<(...asked: unknown[]) => Promise<{ enhancedPrompt: string }>>(async () => ({ enhancedPrompt: DIRECTION }));
          const made = call10(await settled(), { read: flaky, call: everyday });
          await vi.advanceTimersByTimeAsync(1_000);
          expect((await made).brief).toContain('sprints over the bridge');
          expect(everyday).toHaveBeenCalledTimes(standIns);
          // They cannot be heard as they write either: two that hang ended the call nine minutes on, asked again only at its end.
          if (standIns) expect(everyday.mock.calls[0][2]).toMatchObject({ deadlineMs: 120_000, slowSecondAskAfterMs: 48_000 });
        }
      });

      it('streams what it asks of Opus, given up only when nothing more comes', async () => {
        const waits: Array<number | undefined> = [];
        const { read } = studio([0]);
        const heard = vi.fn((model: string, system: string, _user: string, asked: { silentForMs?: number }) => { if (system !== MANGA_REVIEW_PROMPT) waits.push(asked.silentForMs); return read(model, system); });
        const made = call10(await settled(), { read: heard, call: vi.fn() });
        await vi.advanceTimersByTimeAsync(1_000);
        await made;
        // Twice the longest silence before a first piece, 81 s.
        expect(waits).toEqual([150_000]);
      });

      it('films without a review that hangs twice, and does not wait the call out for it', async () => {
        const { read } = studio([100]);
        const heard = vi.fn((model: string, system: string, _user: string, asked: { deadlineMs: number }) => (system === MANGA_REVIEW_PROMPT
          ? new Promise((_, reject) => { setTimeout(() => reject(new Error('timed out')), asked.deadlineMs); })
          : read(model, system)));
        const made = call10(await settled(), { read: heard, call: vi.fn() });
        let done: MangaScene | undefined;
        void made.then((scene) => { done = scene; });
        await vi.advanceTimersByTimeAsync(222_000);
        expect(done?.brief).toContain('sprints over the bridge');
      });

      it('asks for a review that hangs again beside itself', async () => {
        const given: number[] = [];
        let reviewed = 0;
        const { read } = studio([100]);
        const heard = vi.fn((model: string, system: string, _user: string, asked: { deadlineMs: number }) => {
          if (system !== MANGA_REVIEW_PROMPT) return read(model, system);
          given.push(asked.deadlineMs);
          reviewed += 1;
          return reviewed === 1 ? new Promise(() => undefined) : read(model, system);
        });
        const made = call10(await settled(), { read: heard, call: vi.fn() });
        await vi.advanceTimersByTimeAsync(170_000);
        expect((await made).brief).toContain('sprints over the bridge');
        // Reviews took up to 45 s.
        expect(given).toEqual([120_000, 60_000]);
      });
    });

    it('directs afresh when the direction it kept no longer reads, as after a deploy between two parts', async () => {
      for (const text of ['{"shots":[]}', JSON.stringify({ ...JSON.parse(DIRECTION), worldRules: 'Use original designs.' })]) {
        const { read, directed } = studio([0]);
        const done = await part({ ...await settled(), direction: { text, tries: 1, toReview: true } }, { read, call: vi.fn() });
        expect(done.brief).toContain('sprints over the bridge');
        expect(directed()).toBe(1);
      }
    });

    it('films the stand-in\'s when the strong director never answers', async () => {
      vi.useFakeTimers();
      try {
        const { read } = studio([null]);
        const call = vi.fn(async () => ({ enhancedPrompt: slow }));
        let scene = await settled();
        for (let parts = 0; scene.unfinished; parts += 1) {
          expect(parts).toBeLessThan(4);
          const made = part(scene, { read, call });
          await vi.advanceTimersByTimeAsync(170_000);
          scene = await made;
        }
        expect(scene.brief).toContain('raises the sword');
      } finally {
        vi.useRealTimers();
      }
    });

    it('never films a direction that puts others in the place of the cast', async () => {
      const others = JSON.stringify({ ...JSON.parse(DIRECTION), worldRules: 'Original character models with distinct silhouettes, consistent throughout.' });
      const { read } = studio([0], [others]);
      const call = vi.fn(async () => ({ enhancedPrompt: DIRECTION }));
      const done = await part(await settled(), { read, call });
      expect(call).toHaveBeenCalledTimes(1);
      expect(done.brief).toContain('sprints over the bridge');
      expect(done.brief).not.toMatch(/original character/i);
      await expect(part(await settled(), { read, call: async () => ({ enhancedPrompt: others }) })).rejects.toBeInstanceOf(AnimeStudioWriterError);
    });
  });

  it('is directed by the everyday writers too when the strong director is slow, and theirs is taken when it hangs', async () => {
    vi.useFakeTimers();
    try {
      const begun = await readMangaScene({ ...input, answerBy: Date.now() + 160_000 }, writers(answer()));
      const call = vi.fn(async () => ({ enhancedPrompt: DIRECTION }));
      const hangs = vi.fn((_model: string, system: string) => (
        system === MANGA_REVIEW_PROMPT ? Promise.resolve({ enhancedPrompt: '{"faults":[]}' }) : new Promise(() => undefined)
      ));
      const film = writeMangaScene({ ...input, begun, answerBy: Date.now() + MANGA_DIRECTION_BUDGET_MS - 5_000 }, { call: call as never, read: hangs as never });
      // A strong director took more than 75 s over a full shot list (2026-12-26).
      await vi.advanceTimersByTimeAsync(78_000);
      expect(call).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(45_000);
      expect((await film).brief).toContain('sprints over the bridge');
      expect(call).toHaveBeenCalledTimes(1);
      // Asked once, and the review still had its turn.
      expect(hangs).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is the everyday writers\' when the strong director cannot answer', async () => {
    const call = vi.fn(async () => ({ enhancedPrompt: DIRECTION }));
    const read = async (_model: string, system: string) => {
      if (system.startsWith('You read comic pages')) return { enhancedPrompt: answer() };
      throw new Error('Kie API returned 503');
    };
    const scene = await writeMangaScene({ ...input, answerBy: Date.now() + 160_000 }, { call: call as never, read: read as never });
    expect(scene.brief).toContain('sprints over the bridge');
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('is held to the story by a reviewer, who puts right a blow given to the wrong one', async () => {
    const wrong = JSON.stringify({ ...JSON.parse(DIRECTION), shots: JSON.parse(DIRECTION).shots.map((shot: { act: string }, index: number) => (index === 4 ? { ...shot, act: 'The storm dragon opens her with one slash.' } : shot)) });
    const { reviewed, film } = directed([wrong], [{ shot: 5, evidence: '', fault: 'the wrong one is cut', repairedAct: 'The rain-swordswoman opens the storm with one slash.' }]);
    const { brief } = await film();
    expect(reviewed[0]).toMatch(/Shot 5\. .*opens her with one slash/);
    expect(brief).toContain('THE RAIN SWORDSWOMAN opens the storm with one slash.');
    expect(brief).not.toContain('opens her');
  });

  it('is checked again when one shot had two things wrong with it', async () => {
    const two = [{ shot: 1, evidence: '', fault: 'the wrong one runs', repairedAct: 'THE STORM DRAGON dives.' }, { shot: 1, evidence: '', fault: 'it should miss', repairedAct: 'The claw misses.' }];
    const { reviewed, film } = directed([DIRECTION], two);
    await film();
    expect(reviewed).toHaveLength(2);
    expect(reviewed[1]).toContain('THE STORM DRAGON dives.');
  });

  it('believes any word of the reading over an age that was read wrong', async () => {
    // From the review of PR 1168: "adult" beside a title, a balloon, a panel that is not filmed or a voice that says otherwise.
    const [panel, ...panels] = PAGE.panels;
    const film = (change: Record<string, unknown>, member: Record<string, unknown> = {}) => {
      const pages = answer({ cast: [{ ...PAGE.cast[0], look: 'A slim girl with long black hair, in a bikini.', age: 'adult', ...member }, PAGE.cast[1]], ...change });
      const reply = (async () => ({ enhancedPrompt: pages })) as never;
      return readMangaScene({ ...input, answerBy: Date.now() + 160_000 }, { call: reply, read: reply });
    };
    expect((await film({})).scene).toContain('bikini');
    await expect(film({ title: 'The schoolgirl at the pool' })).rejects.toBeInstanceOf(StudioPicturesRefusedError);
    await expect(film({ panels: [{ ...panel, lines: [{ ...line('THE RAIN SWORDSWOMAN', 'Let me go!'), lettering: 'I am only fourteen years old, let me go!' }] }, ...panels] })).rejects.toBeInstanceOf(StudioPicturesRefusedError);
    await expect(film({ panels: [...PAGE.panels, { ...panel, moment: 'THE STORM DRAGON sleeps under her high school classroom.', leaveOut: true }] })).rejects.toBeInstanceOf(StudioPicturesRefusedError);
    await expect(film({}, { voice: 'a teenage girl, soft and seductive' })).rejects.toBeInstanceOf(StudioPicturesRefusedError);
  });

  it('reads the age of each of two who are listed under one name', () => {
    const [child, adult] = [{ ...PAGE.cast[0], look: 'Small, in a bikini.', age: 'child' }, { ...PAGE.cast[0], look: 'Tall, in a long coat.', age: 'adult' }];
    for (const cast of [[child, adult], [adult, child]]) expect(() => parseMangaReading(answer({ cast }), 1)).toThrow(StudioPicturesRefusedError);
  });

  it('checks the very brief it films, whoever is left out of it', async () => {
    const words = (count: number) => Array.from({ length: count }, (_, index) => `word${index}`).join(' ');
    const crowd = Array.from({ length: 10 }, (_, index) => ({ sourceNames: [], screenName: `THE GUEST NUMBER ${index + 1}`, look: words(110), marks: words(35), voice: words(12), age: index ? 'adult' : 'teenager', known: true, realPerson: false }));
    const pages = answer({ cast: crowd, sourceWorks: [], otherNames: [], gist: '', outcome: '', panels: [{ ...PAGE.panels[0], moment: 'THE GUEST NUMBER 1 runs.', lines: [] }] });
    const direction = JSON.stringify({ ...JSON.parse(DIRECTION), firstFrame: '', movement: [], physics: 'Water runs off her bikini.', shots: Array.from({ length: 20 }, () => ({ act: `THE GUEST NUMBER 1 runs ${words(40)}.`, atMoment: 1, camera: words(10), says: [], seconds: 2 })) });
    const read = async (_model: string, system: string) => ({ enhancedPrompt: system.startsWith('You read comic') ? pages : system === MANGA_REVIEW_PROMPT ? '{"faults":[]}' : direction });
    await expect(writeMangaScene({ ...input, durationSeconds: 45, answerBy: Date.now() + 160_000 }, { call: read as never, read: read as never })).rejects.toBeInstanceOf(AnimeStudioWriterError);
  });

  it('counts who is under age in the whole story and the frame, not only in how they look', async () => {
    const [panel, ...panels] = PAGE.panels;
    const read = (age: string) => {
      const pages = answer({ cast: [{ ...PAGE.cast[0], age }, PAGE.cast[1]], panels: [{ ...panel, moment: 'THE RAIN SWORDSWOMAN ties her bikini.' }, ...panels] });
      const reply = (async () => ({ enhancedPrompt: pages })) as never;
      return readMangaScene({ ...input, answerBy: Date.now() + 160_000 }, { call: reply, read: reply });
    };
    expect((await read('adult')).scene).toContain('bikini');
    await expect(read('teenager')).rejects.toBeInstanceOf(StudioPicturesRefusedError);
  });

  it('counts who is under age in what the director writes, too', async () => {
    const young = answer({ cast: [{ ...PAGE.cast[0], age: 'teenager' }, PAGE.cast[1]] });
    const swims = JSON.stringify({ ...JSON.parse(DIRECTION), physics: 'Rain runs off her bikini.' });
    expect(getGenerationPromptSafetyViolation(['Rain runs off her bikini.'])).toBeNull();
    const read = async (_model: string, system: string) => ({ enhancedPrompt: system.startsWith('You read comic pages') ? young : swims });
    await expect(writeMangaScene({ ...input, answerBy: Date.now() + 160_000 }, { call: read as never, read: read as never })).rejects.toBeInstanceOf(AnimeStudioWriterError);
  });

  it('films the direction as it is when the review fails, or writes what the prompt check refuses', async () => {
    for (const faults of [new Error('no answer'), [{ shot: 1, evidence: '', fault: 'x', repairedAct: NAKED }], [{ shot: 40, fault: 'x', repairedAct: 'He runs.' }], 'none']) {
      const { brief } = await directed([DIRECTION], faults).film();
      expect(brief).toContain('sprints over the bridge');
    }
  });

  it('is a part of the write of its own: the pages are read once, and stay read when it fails', async () => {
    const { call, read } = writers(answer());
    const begun = await readMangaScene({ ...input, answerBy: Date.now() + 160_000 }, { call, read });
    expect(begun).toMatchObject({ unfinished: true, brief: '', opening: 'panel' });
    const rest = writers(DIRECTION);
    const scene = await writeMangaScene({ ...input, begun, answerBy: Date.now() + 100_000 }, { call: rest.call, read: rest.read });
    expect(rest.asks.map(({ by, imageUrls }) => [by, imageUrls])).toEqual([[MANGA_DIRECTOR, undefined], [MANGA_REVIEWER, undefined]]);
    expect(scene.unfinished).toBeUndefined();
    expect(scene.brief).toContain('sprints over the bridge');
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

describe('the recipe\'s write, as Kling\'s films were written', () => {
  const run = (change: Partial<AnimeStudioWriteInput> = {}, first = answer()) => {
    const { asks, call, read } = writers(first);
    const written = writeMangaToAnimeScene({
      idea: 'Ren wins.', durationSeconds: 10, quality: '480p', givenFrameUrl: null, pictureUrls: ['https://s/1.png', 'https://s/2.png'],
      ideaRefused: false, rewrite: null, answerBy: Date.now() + 100_000, ...change,
    }, { call, read }, 'panel');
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
