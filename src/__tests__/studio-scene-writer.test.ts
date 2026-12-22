import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  ANIME_STUDIO_CASTING_SCHEMA,
  AnimeStudioWriterError,
  writeStudioScene,
  type AnimeStudioScene,
  type AnimeStudioWriteInput,
  type StudioSceneAsk,
} from '@/lib/anime-studio-writer';
import { StudioPicturesRefusedError } from '@/lib/studio-recipe';

const CASTING = {
  title: 'THE BALD HERO on the block',
  sourceWorks: ['One-Punch Man'],
  cast: [{ sourceNames: ['Saitama'], screenName: 'THE BALD HERO', look: 'Bald, yellow suit, white cape.', realPerson: false }],
  scene: 'THE BALD HERO stands on a busy street at night. Saitama nods to the beat.',
  drawsFrame: true,
  framePrompt: 'THE BALD HERO on a busy street at night, Saitama looking at the camera.',
};

const INPUT: AnimeStudioWriteInput = {
  idea: '', durationSeconds: 10, quality: '480p', givenFrameUrl: null, ideaRefused: false, rewrite: null, answerBy: Date.now() + 90_000,
};

const ASK: StudioSceneAsk = {
  castingPrompt: 'Cast it.', request: 'Character: a hero', pictures: [], aspectRatios: ['9:16'], fallbackTitle: 'A test scene',
};

/** The two asks of one write, the casting's answer as given and the brief's a line of prose. */
function writers(casting: Record<string, unknown> = CASTING) {
  return vi.fn<(system: string, user: string, options?: Record<string, unknown>) => Promise<{ enhancedPrompt: string }>>()
    .mockResolvedValue({ enhancedPrompt: 'THE BALD HERO nods.' })
    .mockResolvedValueOnce({ enhancedPrompt: JSON.stringify(casting) });
}

const write = (ask: Partial<StudioSceneAsk> = {}, call = writers(), input: Partial<AnimeStudioWriteInput> = {}) => (
  writeStudioScene({ ...INPUT, ...input }, { ...ASK, ...ask }, { call: call as never })
);

const rewriteOf = (previous: AnimeStudioScene, extra: Record<string, unknown> = {}) => (
  { rewrite: { level: 1 as const, refusedStep: 'video' as const, refusal: 'content_filter' as const, redrawFrame: false, ...extra, previous } }
);

describe('writeStudioScene', () => {
  it('asks in the template\'s own words, with the person\'s pictures in order', async () => {
    const call = writers();
    await write({ pictures: ['https://x/1.png', 'https://x/2.png'] }, call);
    expect(call.mock.calls[0]).toEqual(['Cast it.', 'Character: a hero', expect.objectContaining({
      imageUrls: ['https://x/1.png', 'https://x/2.png'], responseSchema: ANIME_STUDIO_CASTING_SCHEMA,
    })]);
  });

  it('takes the names out of everything it stores or sends on, as Anime Studio does', async () => {
    const call = writers();
    const scene = await write({}, call);
    expect(call.mock.calls[1][1]).not.toContain('Saitama');
    expect(`${scene.scene} ${scene.framePrompt} ${scene.brief}`).not.toContain('Saitama');
  });

  // A real model named a character after himself (2026-12-23): each pass that takes his name out put it
  // back, and the video model was sent it three times over.
  it.each([
    ['part of a name', ['Baron Teacup', 'Teacup'], 'THE TEACUP LORD', [], 'THE LORD'],
    ['the whole name', ['Bram Oates', 'Night Baker'], 'THE NIGHT BAKER', [], 'THE MAIN CHARACTER'],
    ['the name of their show', ['Bram Oates'], 'THE BAKER OF MOON HARBOUR', ['Moon Harbour'], 'THE BAKER'],
    ['a name joined to a word', ['Bram Oates', 'Flour'], 'THE FLOUR-DUSTED GIANT', [], 'THE DUSTED GIANT'],
    ['nothing of theirs', ['Bram Oates'], 'THE FLOURED GIANT', ['Moon Harbour'], 'THE FLOURED GIANT'],
  ])('films a character under a name that hides theirs, when the writer\'s holds %s', async (_, sourceNames, screenName, sourceWorks, filmedAs) => {
    const call = writers({
      ...CASTING, sourceWorks, cast: [{ sourceNames, screenName, look: `${screenName} is tall, in a white apron.`, realPerson: false }],
      title: `${screenName} at home`, scene: `At dusk the ${sourceNames.at(-1)} sits on a step. ${screenName} nods, and ${screenName}'s dog sleeps.`, framePrompt: `${screenName} on a step.`,
    });
    call.mockResolvedValue({ enhancedPrompt: `${screenName} nods at the ${sourceNames.at(-1)}.` });
    const scene = await write({}, call);

    expect(scene.cast[0].screenName).toBe(filmedAs);
    expect(scene.scene).toBe(`At dusk ${filmedAs} sits on a step. ${filmedAs} nods, and ${filmedAs}'s dog sleeps.`);
    expect(scene.framePrompt).toBe(`${filmedAs} on a step.`);
    const sent = [call.mock.calls[1][1], scene.brief, scene.title, scene.framePrompt].join('\n');
    for (const name of [...sourceNames, ...sourceWorks]) expect(sent.toLowerCase(), name).not.toContain(name.toLowerCase());
    expect(sent).not.toMatch(/THE THE/i);
    // A rewrite that goes back to the first name is held to it too.
    const again = writers({ ...CASTING, cast: [{ ...CASTING.cast[0], sourceNames: [], screenName: 'THE TALL MAN' }], scene: `${screenName} nods from the step.`, sourceWorks: [] });
    const { scene: rewritten } = await write({}, again, { runHasFrame: true, ...rewriteOf(scene) });
    expect(rewritten).toBe(`${filmedAs} nods from the step.`);
  });

  it('never films two characters under one name', async () => {
    const member = (name: string, screenName: string) => ({ sourceNames: [name], screenName, look: 'Tall.', realPerson: false });
    const { cast } = await write({}, writers({ ...CASTING, cast: [member('Teacup', 'THE TEACUP LORD'), member('Saucer', 'THE SAUCER LORD')] }));
    expect(cast.map(({ screenName }) => screenName)).toEqual(['THE LORD', 'THE SECOND CHARACTER']);
    const beside = await write({}, writers({ ...CASTING, cast: [member('Teacup', 'THE TEACUP LORD'), member('Bram Oates', 'THE LORD')] }));
    expect(beside.cast.map(({ screenName }) => screenName)).toEqual(['THE MAIN CHARACTER', 'THE LORD']);
  });

  it('tells the brief\'s writer how the template is filmed, and never the casting', async () => {
    const call = writers();
    await write({ direction: 'One unbroken take of Saitama.' }, call);
    expect(call.mock.calls[0].join(' ')).not.toContain('unbroken take');
    expect(call.mock.calls[1][1]).toMatch(/One unbroken take of THE BALD HERO\.$/);
  });

  it('asks for a template\'s own fields before the scene, and keeps what is read of them', async () => {
    const call = writers({ ...CASTING, reading: 'two panels' });
    const scene = await write({ fields: { reading: { type: 'string' } }, read: ({ reading }) => ({ pagesRead: reading }) }, call);
    const schema = call.mock.calls[0][2]?.responseSchema as { required: string[]; properties: Record<string, unknown> };
    expect(schema.required[0]).toBe('reading');
    expect(Object.keys(schema.properties)[0]).toBe('reading');
    expect(schema.required.slice(1)).toEqual(ANIME_STUDIO_CASTING_SCHEMA.required);
    expect(scene).toMatchObject({ pagesRead: 'two panels', title: 'THE BALD HERO on the block' });
  });

  it('gives up on pictures its template turns down, even with no scene in the answer', async () => {
    const turnsDown = () => { throw new StudioPicturesRefusedError('no-character'); };
    const call = writers({ ...CASTING, scene: '' });
    await expect(write({ read: turnsDown }, call)).rejects.toMatchObject({ name: 'StudioPicturesRefusedError', reason: 'no-character' });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('writes the brief in the shape the first write picks, and keeps that shape through a rewrite', async () => {
    const ask = (aspectRatio: string): Partial<StudioSceneAsk> => ({ aspectRatios: ['9:16', '4:3'], read: () => ({ aspectRatio }) });
    const call = writers();
    const first = await write(ask('4:3'), call);
    expect(first.aspectRatio).toBe('4:3');
    expect(call.mock.calls[1][0]).toContain('4:3');
    const second = await write(ask('9:16'), writers(), rewriteOf(first));
    expect(second.aspectRatio).toBe('4:3');
    expect((await write(ask('9:16'), writers(), rewriteOf(second, { level: 2 }))).aspectRatio).toBe('4:3');
    expect((await write(ask('21:9'))).aspectRatio).toBe('9:16');
  });

  it('stores the one shape of a template that makes one, whatever is read, and none for 16:9', async () => {
    const read = () => ({ aspectRatio: '4:3' });
    expect((await write({ read })).aspectRatio).toBe('9:16');
    expect(await write({ read, aspectRatios: ['16:9'] })).not.toHaveProperty('aspectRatio');
  });

  it('keeps what the first write saw in the pictures through every rewrite, whatever is read of them then', async () => {
    const first = await write({ read: () => ({ photographed: true, withoutPictures: true }) });
    const second = await write({ read: () => ({}) }, writers(), rewriteOf(first));
    const third = await write({}, writers(), rewriteOf(second, { level: 2 }));
    for (const scene of [first, second, third]) expect(scene).toMatchObject({ photographed: true, withoutPictures: true });
    expect(await write()).not.toHaveProperty('withoutPictures');
  });

  it('films without the frame a photo was drawn into, once a second look leaves the photo out', async () => {
    const seen = (withoutPictures: boolean) => ({ read: () => ({ photographed: true, withoutPictures }) });
    const again = async (first: AnimeStudioScene, extra = {}) => (
      await write(seen(true), writers(), { runHasFrame: true, ...rewriteOf(first, extra) })
    ).filmWithoutFrame ?? false;
    const drawnFromPhoto = await write(seen(false));
    expect(await again(drawnFromPhoto)).toBe(true);
    // A frame that is drawn again is drawn without the photo, and one drawn without it from the start stays.
    expect(await again(drawnFromPhoto, { refusedStep: 'frame', redrawFrame: true })).toBe(false);
    expect(await again(await write(seen(true)))).toBe(false);
  });

  it('never opens on the person\'s own picture when that picture is left out', async () => {
    const call = writers();
    const scene = await write({ read: () => ({ photographed: true, withoutPictures: true }) }, call, { givenFrameUrl: 'https://x/me.png' });
    expect(scene.filmWithoutFrame).toBe(true);
    expect(call.mock.calls[1][2]).not.toHaveProperty('imageUrls');
  });

  it('leaves pictures out once a frame drawn from them is refused as a real person\'s', async () => {
    const pictures = { pictureUrls: ['https://x/1.png'] };
    const after = async (refusedStep: 'frame' | 'video', refusal: string) => (
      await write({}, writers(), { ...pictures, ...rewriteOf(await write({}, writers(), pictures), { refusedStep, refusal }) })
    ).withoutPictures ?? false;
    expect(await after('frame', 'real_person')).toBe(true);
    expect(await after('video', 'real_person')).toBe(false);
    expect(await after('frame', 'content_filter')).toBe(false);
  });

  it('always draws where the template opens on its frame, and asks again when none was described', async () => {
    expect((await write({ alwaysDraws: true }, writers({ ...CASTING, drawsFrame: false }))).drawsFrame).toBe(true);
    expect((await write({}, writers({ ...CASTING, drawsFrame: false }))).drawsFrame).toBe(false);
    await expect(write({ alwaysDraws: true }, writers({ ...CASTING, framePrompt: '' }))).rejects.toBeInstanceOf(AnimeStudioWriterError);
    // A rewrite that describes none draws from the first write's words again.
    const first = await write({ alwaysDraws: true });
    const again = await write({ alwaysDraws: true }, writers({ ...CASTING, framePrompt: '' }), rewriteOf(first, { refusedStep: 'frame', redrawFrame: true }));
    expect(again).toMatchObject({ drawsFrame: true, framePrompt: first.framePrompt });
  });

  it('titles a scene its writer did not', async () => {
    expect((await write({}, writers({ ...CASTING, title: '' }))).title).toBe('A test scene');
  });
});
