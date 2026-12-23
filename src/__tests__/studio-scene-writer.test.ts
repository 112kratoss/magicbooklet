import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  ANIME_STUDIO_CASTING_SCHEMA,
  AnimeStudioWriterError,
  bannedNameReplacements,
  hideNames,
  readCast,
  stripBannedNames,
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
    ['their name before what is theirs', ['Bram Oates', 'Teacup'], 'THE TEACUP\'S BUTLER', [], 'THE BUTLER'],
    ['their name before a place', ['Teacup'], 'THE TEACUP OF THE NORTH', [], 'THE MAIN CHARACTER'],
    ['two names and nothing else', ['Teacup', 'Saucer'], 'TEACUP AND SAUCER', [], 'THE MAIN CHARACTER'],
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
    const plain = await write({}, writers({ ...CASTING, cast: [member('Teacup', 'THE TEACUP'), member('Bram Oates', 'THE MAIN CHARACTER')] }));
    expect(plain.cast.map(({ screenName }) => screenName)).toEqual(['THE SECOND CHARACTER', 'THE MAIN CHARACTER']);
  });

  it('can be asked to by a template that reads its cast from an answer of its own', () => {
    const cast = readCast([
      { sourceNames: ['Teacup'], screenName: 'Teacup', look: 'A porcelain head.', realPerson: false },
      { sourceNames: ['cat'], screenName: 'the ink and tea cat', look: 'A black cat.' }, { screenName: ' ' }, null, 'nobody',
    ]);
    const filmed = hideNames(cast, { cast, sourceWorks: ['Ink and Tea'] });
    expect(filmed.map(({ screenName, sourceNames }) => [screenName, sourceNames])).toEqual([['THE MAIN CHARACTER', ['Teacup']], ['THE CAT', []]]);
    expect(stripBannedNames('TEACUP bows. THE INK AND TEA CAT purrs, as a cat does.', bannedNameReplacements({ cast: filmed, sourceWorks: ['Ink and Tea'] })))
      .toBe('THE MAIN CHARACTER bows. THE CAT purrs, as a cat does.');
    for (const none of [undefined, null, 'a cast', {}]) expect(readCast(none)).toEqual([]);
  });

  it('takes a screen name it dropped out as it stood, in capitals, and leaves the same words alone', async () => {
    const ember = { sourceNames: ['Ember'], screenName: 'THE EMBER', look: 'Red hair, a grey coat.', realPerson: false };
    const { scene } = await write({}, writers({ ...CASTING, cast: [ember], scene: 'The ember glows in the grate. THE EMBER lifts one hand, and Ember smiles.' }));
    expect(scene).toBe('The ember glows in the grate. THE MAIN CHARACTER lifts one hand, and THE MAIN CHARACTER smiles.');
  });

  // Asked for "the name as typed", a writer lists "cat" for a cat. Taking that word out would leave
  // a picture and a film that never say what the character is (the review of 2026-12-23).
  it('leaves in a plain word for what a character is, though it was listed as a name', async () => {
    const animals = {
      ...CASTING, sourceWorks: [], title: 'THE ORANGE CAT vs THE GIANT CRAB',
      cast: [
        { sourceNames: ['cat'], screenName: 'THE ORANGE CAT', look: 'An orange tabby cat with a torn ear.', realPerson: false },
        { sourceNames: ['giant crab', 'crab'], screenName: 'THE GIANT CRAB', look: 'A giant crab with a mossy shell.', realPerson: false },
      ],
      scene: 'THE ORANGE CAT circles THE GIANT CRAB on a pier, one cat against a giant crab.',
      framePrompt: 'THE ORANGE CAT, a tabby cat, faces THE GIANT CRAB on a pier at dawn.',
    };
    const call = writers(animals);
    const { title, scene, framePrompt, cast } = await write({}, call);
    expect({ title, scene, framePrompt }).toEqual({ title: animals.title, scene: animals.scene, framePrompt: animals.framePrompt });
    expect(cast.map(({ screenName, look }) => `${screenName}: ${look}`)).toEqual(animals.cast.map(({ screenName, look }) => `${screenName}: ${look}`));
    expect(call.mock.calls[1][1]).toContain('Cast: THE ORANGE CAT: An orange tabby cat with a torn ear. THE GIANT CRAB: A giant crab');
  });

  it.each([
    // A phone spells the first word typed with a capital.
    ['with a capital', ['Cat'], 'An orange tabby cat.'], ['both ways', ['cat', 'Cat'], 'An orange tabby cat.'],
    ['with an article', ['cat', 'The Cat'], 'An orange tabby cat.'], ['with what kind it is', ['Orange Cat', 'cat'], 'A big orange cat, one ear torn.'],
    ['beside a name', ['Bram Oates', 'cat'], 'An orange tabby cat.'], ['both ways beside a name', ['cat', 'Cat', 'Bram Oates'], 'An orange tabby cat.'],
  ])('leaves in a plain word listed %s', async (_, sourceNames, look) => {
    const { scene, cast } = await write({}, writers({ ...CASTING, sourceWorks: [], cast: [{ sourceNames, screenName: 'THE ORANGE CAT', look, realPerson: false }], scene: 'THE ORANGE CAT naps in a box, as a cat will.' }));
    expect([scene, cast[0].screenName, cast[0].look]).toEqual(['THE ORANGE CAT naps in a box, as a cat will.', 'THE ORANGE CAT', look]);
    expect(cast[0].sourceNames).toEqual(sourceNames.filter((name) => name === 'Bram Oates'));
  });

  it('leaves in the word when what was typed is listed too, and the look says it with a word between', async () => {
    const { scene, cast } = await write({}, writers({ ...CASTING, sourceWorks: [], cast: [{ sourceNames: ['Orange cat', 'cat'], screenName: 'THE ORANGE CAT', look: 'An orange tabby cat with a torn ear.', realPerson: false }], scene: 'THE ORANGE CAT naps in a box, as a cat will.' }));
    expect([scene, cast[0].look]).toEqual(['THE MAIN CHARACTER naps in a box, as a cat will.', 'An orange tabby cat with a torn ear.']);
  });

  // Many names are ordinary words, and a look may say the word of somebody it does not name.
  it('still renames whoever a plain word is spelled as the name of, through every rewrite', async () => {
    const lord = (sourceNames: string[], look: string) => ({ sourceNames, screenName: 'THE RED LORD', look, realPerson: false });
    const scene = 'The ember glows. Ember bows to the night baker, and the Night Baker laughs.';
    const renamed = 'The ember glows. THE RED LORD bows to the night baker, and THE RED LORD laughs.';
    const first = await write({}, writers({ ...CASTING, sourceWorks: [], cast: [lord(['ember', 'the night baker', 'Bram Oates'], 'Red hair, an ember in one hand, dressed as a night baker.')], scene }));
    expect(first.scene).toBe(renamed);
    const plain = { ...CASTING, sourceWorks: [], cast: [lord([], 'Red hair, a grey coat.')], scene };
    const second = await write({}, writers(plain), { runHasFrame: true, ...rewriteOf(first) });
    const third = await write({}, writers(plain), { runHasFrame: true, ...rewriteOf(second) });
    expect([second.scene, third.scene]).toEqual([renamed, renamed]);
  });

  // A real writer listed an actor's films among his names, "A Woman" and "The Kid" (2026-12-23).
  it('takes a name of an article and one word for one word: only where it is spelled as a name', async () => {
    const sourceNames = ['The Lamp', 'A Baker', 'the owl', 'Bram Oates'];
    const cast = [{ sourceNames, screenName: 'THE RED LORD', look: 'Red hair, a grey coat.', realPerson: false }];
    const scene = async (text: string) => (await write({}, writers({ ...CASTING, sourceWorks: [], cast, scene: text }))).scene;
    const kept = 'Beside the lamp a baker folds towels. A baker sings to an owl.';
    expect(await scene(kept)).toBe(kept);
    expect(await scene('The Lamp bows, the Lamp nods, THE LAMP waves.')).toBe('THE RED LORD bows, THE RED LORD nods, THE RED LORD waves.');
    // Typed small, it is a name wherever it stands; and a longer name is one in any case.
    expect(await scene('Then the owl bows, and bram oates laughs.')).toBe('Then THE RED LORD bows, and THE RED LORD laughs.');

    // Listed in capitals alone, and used as the screen name too, it goes however it is spelled.
    const typed = { ...CASTING, sourceWorks: [], cast: [{ ...cast[0], sourceNames: ['THE LAMP', 'Bram Oates'], screenName: 'THE LAMP' }], scene: 'The Lamp bows beside the lamp.' };
    const first = await write({}, writers(typed));
    const second = await write({}, writers({ ...typed, cast: [{ ...typed.cast[0], sourceNames: [] }] }), { runHasFrame: true, ...rewriteOf(first) });
    expect([first.scene, second.scene]).toEqual(Array(2).fill('THE MAIN CHARACTER bows beside the lamp.'));
  });

  it('keeps the plain words it found when a later look explains another', async () => {
    const lord = (sourceNames: string[], look: string) => ({ sourceNames, screenName: 'THE RED LORD', look, realPerson: false });
    const first = await write({}, writers({ ...CASTING, sourceWorks: [], cast: [lord(['ember', 'night baker'], 'Red hair, an ember in one hand.')] }));
    const { scene } = await write({}, writers({
      ...CASTING, sourceWorks: [], cast: [lord([], 'Red hair, dressed as a night baker.')], scene: 'Ember bows. Night Baker laughs, as a night baker does.',
    }), { runHasFrame: true, ...rewriteOf(first) });
    expect(scene).toBe('THE RED LORD bows. THE RED LORD laughs, as a night baker does.');
  });

  it('holds a name of plain words to be a name where there is another beside it', async () => {
    const baker = { sourceNames: ['Night Baker', 'Bram Oates'], screenName: 'THE NIGHT BAKER', look: 'Dressed as a night baker, white with flour.', realPerson: false };
    expect((await write({}, writers({ ...CASTING, sourceWorks: [], cast: [baker] }))).cast[0].screenName).toBe('THE MAIN CHARACTER');
  });

  it('leaves in a word that only one look of the run explains: another character\'s, or an earlier write\'s', async () => {
    const knight = (screenName: string, look: string) => ({ sourceNames: ['knight'], screenName, look, realPerson: false });
    const cast = [knight('THE BLACK KNIGHT', 'A knight in black armour.'), knight('THE SILVER KNIGHT', 'Silver plate, a long shield.')];
    const scene = 'THE BLACK KNIGHT charges. THE SILVER KNIGHT raises a shield, one knight against another.';
    const first = await write({}, writers({ ...CASTING, sourceWorks: [], cast, scene }));
    expect([first.scene, ...first.cast.map(({ screenName }) => screenName)]).toEqual([scene, 'THE BLACK KNIGHT', 'THE SILVER KNIGHT']);
    // Neither rewrite's looks say it, and the second is handed only what the first one stored.
    const bare = { ...CASTING, sourceWorks: [], cast: [knight('THE BLACK KNIGHT', 'Black armour.'), knight('THE SILVER KNIGHT', 'Silver plate.')], scene };
    const second = await write({}, writers(bare), { runHasFrame: true, ...rewriteOf(first) });
    const third = await write({}, writers(bare), { runHasFrame: true, ...rewriteOf(second) });
    expect([second.scene, third.scene]).toEqual([scene, scene]);
  });

  it.each([
    ['at the head of its look, in small letters', ['teacup'], 'teacup: a white porcelain head.'],
    ['in small letters, and said only of a colour', ['teacup'], 'A head of teacup-white porcelain.'],
    ['with a capital, beside another name', ['Teacup', 'Bram Oates'], 'A head like a teacup, white and chipped.'],
    ['in small letters, where the look does not say it', ['teacup'], 'A white porcelain head.'],
    ['in small letters, where it is listed as it is spelled too', ['teacup', 'Baron Teacup'], 'A head like a teacup, white and chipped.'],
    ['in letters that have no capitals', ['茶碗男爵'], 'A lord, 茶碗男爵, with a white porcelain head.'],
  ])('still takes a name out that was typed %s', async (_, sourceNames, look) => {
    const spelled = `${sourceNames[0].charAt(0).toUpperCase()}${sourceNames[0].slice(1)}`;
    const call = writers({
      ...CASTING, sourceWorks: [], title: `${spelled} pours`, cast: [{ sourceNames, screenName: 'THE PORCELAIN LORD', look, realPerson: false }],
      scene: `${spelled} pours for everybody, and ${sourceNames[0]} waits.`, framePrompt: `${spelled} with a pot.`,
    });
    const { title, scene, framePrompt, cast } = await write({}, call);
    expect(cast[0].sourceNames).toEqual(sourceNames);
    expect([title, scene, framePrompt]).toEqual(['THE PORCELAIN LORD pours', 'THE PORCELAIN LORD pours for everybody, and THE PORCELAIN LORD waits.', 'THE PORCELAIN LORD with a pot.']);
  });

  it.each([
    ['names them the same way again', ['Baron Teacup', 'Teacup'], 'THE TEACUP LORD', 'THE LORD'],
    ['lists none of their names', [], 'THE TEACUP LORD', 'THE LORD'],
    ['finds them a good name', [], 'THE PORCELAIN MAN', 'THE PORCELAIN MAN'],
  ])('holds a rewrite to every name its run has had, from before this rule too, when it %s', async (_, sourceNames, screenName, filmedAs) => {
    const first = await write();
    const stored: AnimeStudioScene = { ...first, cast: [{ sourceNames: ['Baron Teacup', 'Teacup'], screenName: 'THE TEACUP LORD', look: 'A porcelain head.', realPerson: false }] };
    const call = writers({ ...CASTING, sourceWorks: [], title: `${screenName} waits`, cast: [{ sourceNames, screenName, look: 'A white porcelain head.', realPerson: false }], scene: `${screenName} waits on the step. Baron Teacup nods.` });
    const again = await write({}, call, { runHasFrame: true, ...rewriteOf(stored) });
    expect(again.cast[0].screenName).toBe(filmedAs);
    expect(again.scene).toBe(`${filmedAs} waits on the step. THE LORD nods.`);
    // The same person whatever they are called, so with the look they were first given.
    expect(call.mock.calls[1][1]).toContain(`Cast: ${filmedAs}: A porcelain head.`);
    expect([again.title, again.scene, again.brief, call.mock.calls[1][1]].join('\n')).not.toMatch(/teacup/i);
    // And the rewrite after that one, which is handed what this one stored.
    const third = writers({ ...CASTING, sourceWorks: [], cast: [{ sourceNames: [], screenName: 'THE TEACUP LORD', look: 'A porcelain head.', realPerson: false }], scene: 'THE TEACUP LORD waits. Teacup nods.' });
    expect((await write({}, third, { runHasFrame: true, ...rewriteOf(again) })).scene).toBe('THE LORD waits. THE LORD nods.');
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
