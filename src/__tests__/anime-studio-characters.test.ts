import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  asItIsCalled, CHARACTER_INSTRUCTIONS, CHARACTER_READER, CHARACTERS_SCHEMA, fileRules, heldToFiles, lookUpCharacters, readCharacterFiles, type CharacterFile,
} from '@/lib/anime-studio-characters';
import { ANIME_STUDIO_DIRECTOR } from '@/lib/anime-studio-director';
import { writeAnimeStudioFilm, type AnimeStudioWriteInput } from '@/lib/anime-studio-writer';

const move = (words: string) => ({ words, english: 'A move', looks: 'Three arcs cross.', from: 'all three swords' });
const FOUND = {
  characters: [{
    aSourceNames: ['Roronoa Zoro', 'Zoro', 'Pirate Hunter', 'King of Hell'], bSourceWork: 'One Piece', cAge: 21, cVersion: 'After the two years: the one most fans see in a fight.',
    dLook: 'Tall tanned man, short green hair, his left eye scarred shut, long green coat open over a bare chest, black trousers, black boots',
    eHands: 'Black-hilted sword in the right hand, red-hilted in the left, white-hilted between the teeth.',
    fForms: [{ name: 'King of Hell', look: 'Black flame-like haze around the swords, skin and clothes unchanged' }],
    gMoves: [move('さんぜんせかい'), move('おにぎり')], hFights: 'Walks through strikes.', iTemper: 'Never backs off.', jVoice: 'Low and rough.',
    kNever: ['never a shirt under the coat'], lUnsure: ['which hand holds the red-hilted sword'],
  }, {
    aSourceNames: ['Uchiha Sasuke', 'Sasuke'], bSourceWork: 'Naruto', cAge: 33, cVersion: 'The last fight.',
    dLook: 'Lean pale man, spiky black hair, grey high-collared shirt, purple rope belt, dark trousers, dark sandals.', eHands: 'Straight sword in the right hand, left hand empty.',
    fForms: [], gMoves: [move('ちどり'), move('きりん')], hFights: 'Slips inside.', iTemper: 'Cold.', jVoice: 'Low.', kNever: [], lUnsure: [],
  }],
};
const FILES: CharacterFile[] = readCharacterFiles(JSON.stringify(FOUND));

const shot = (over: Record<string, unknown> = {}) => ({
  aBodies: 'Both on stone.', bHits: ['blade on blade'], camera: 'Close side view', event: 'THE GREEN SWORDSMAN cuts at THE STORM RIVAL.', line: null, result: 'Dust', seconds: 1, ...over,
});
const says = (speaker: string, words: string, callsMove = true) => ({ speaker, words, meaning: 'A move', delivery: 'a roar', callsMove });
const SCRIPT = {
  step1Story: { question: 'Who falls?', beats: ['One leads.'], turn: 'The eye shuts.', ending: 'One stands.' },
  step2Cast: [
    { sourceNames: ['Zoro'], screenName: 'THE GREEN SWORDSMAN', look: 'Green hair, a white shirt.', form: 'king of hell', fights: 'Three blades.', voice: 'Rough.', realPerson: false },
    { sourceNames: ['Sasuke'], screenName: 'THE STORM RIVAL', look: 'Black hair, boots.', form: '', fights: 'Fast.', voice: 'Flat.', realPerson: false },
  ],
  step2SourceWorks: [],
  step3Look: { style: 'Ink', palette: 'Green', place: 'A quarry', light: 'Dusk' },
  step4Language: 'Japanese',
  step4Script: [
    shot({ line: says('THE STORM RIVAL', 'ちどり！') }),
    shot({ event: 'Pirate Hunter turns.' }),
    shot({ line: says('THE GREEN SWORDSMAN', 'せんせんせかい！') }),
    shot({ bHits: [], event: 'THE GREEN SWORDSMAN opens his eye.' }),
  ],
  step5Sound: 'Dry cracks.', step6FramePrompt: 'Both mid-swing in the quarry.', step7Notes: 'Fine.', step7Title: 'Dusk',
};

const INPUT: AnimeStudioWriteInput = {
  idea: 'Sasuke vs zoro', durationSeconds: 15, quality: '480p', givenFrameUrl: null, ideaRefused: false, rewrite: null, answerBy: Date.now() + 560_000,
};
/** The strong models: one looks up, the other writes. */
const models = (found: unknown = FOUND) => {
  const direct = vi.fn(async (writer: string, ...ask: unknown[]) => { void ask; return { enhancedPrompt: JSON.stringify(writer === CHARACTER_READER ? found : SCRIPT) }; });
  return { direct, call: vi.fn(async () => { throw new Error('nobody asks the everyday writers'); }) };
};
const asDeps = (asks: ReturnType<typeof models>) => asks as unknown as Parameters<typeof writeAnimeStudioFilm>[1];
async function bothParts(input: Partial<AnimeStudioWriteInput> = {}, asks = models()) {
  const begun = await writeAnimeStudioFilm({ ...INPUT, ...input }, asDeps(asks));
  return { begun, scene: await writeAnimeStudioFilm({ ...INPUT, ...input, begun }, asDeps(asks)), ...asks };
}

describe('the characters of an idea', () => {
  it('are looked up on the web before anything is written', async () => {
    const asks = models();
    const tell = vi.fn();
    const begun = await writeAnimeStudioFilm({ ...INPUT, tell }, asDeps(asks));
    expect(asks.direct).toHaveBeenCalledTimes(1);
    const [writer, system, user, options] = asks.direct.mock.calls[0] as unknown as [string, string, string, Record<string, unknown>];
    expect([writer, system]).toEqual([CHARACTER_READER, CHARACTER_INSTRUCTIONS]);
    expect(user).toContain('Sasuke vs zoro');
    expect(options).toMatchObject({ responseSchema: CHARACTERS_SCHEMA, webSearch: true });
    // Nothing is filmed from it yet, and the second part goes on from it.
    expect(begun).toMatchObject({ unfinished: true, brief: '', characters: [{ sourceWork: 'One Piece' }, { sourceWork: 'Naruto' }] });
    expect(tell.mock.calls.flat().join(' ')).toMatch(/^Looking up the characters/);
    expect(tell.mock.calls.flat().join(' ')).not.toMatch(/sasuke|zoro/i);
  });

  it('are what the script is written from, with all of its own time', async () => {
    const { direct } = await bothParts();
    expect(direct).toHaveBeenCalledTimes(2);
    const [writer, system, user, options] = direct.mock.calls[1] as unknown as [string, string, string, Record<string, number>];
    expect(writer).toBe(ANIME_STUDIO_DIRECTOR);
    expect(system).toContain('THE CHARACTER FILES');
    expect(user).toContain('never a shirt under the coat');
    expect(options.deadlineMs).toBeGreaterThan(500_000);
    // Only what a story is made of: with all of it to weigh and to copy, no script came in nine minutes.
    expect(system).toContain('look, fights and voice: ""');
    expect(user).not.toMatch(/which hand holds the red-hilted sword|the one most fans see|jVoice|Low and rough|A move/);
  });

  it('look in the film as their file says, whatever the script made of them', async () => {
    const { scene } = await bothParts();
    expect(scene.brief).toContain('long green coat open over a bare chest, black trousers, black boots. Black-hilted sword in the right hand, red-hilted in the left, white-hilted between the teeth. Changed: Black flame-like haze');
    expect(scene.brief).toContain('dark sandals. Straight sword in the right hand, left hand empty.');
    expect(scene.brief).not.toMatch(/white shirt|Black hair, boots/);
    expect(scene.brief).toContain('Walks through strikes. Voice, speaking Japanese: Low and rough.');
    // Every name of the file is kept out, not only the ones that were typed.
    expect(`${scene.brief}${scene.framePrompt}${scene.title}`).not.toMatch(/Pirate Hunter|Zoro|Sasuke|One Piece|Naruto/);
    expect(scene.characters).toHaveLength(2);
    expect(scene.unfinished).toBeUndefined();
  });

  it('are found by whoever is left where the script wrote their names another way', () => {
    const cast = SCRIPT.step2Cast.map((member) => ({ ...member, look: '', sourceNames: member.sourceNames[0] === 'Zoro' ? ['The swordsman'] : member.sourceNames }));
    const held = heldToFiles({ ...SCRIPT, step2Cast: cast }, FILES, false).step2Cast as Array<{ look: string }>;
    expect(held.map(({ look }) => look.slice(0, 9))).toEqual(['Tall tann', 'Lean pale']);
  });

  it('are drawn in the first picture as in the film, before anything has changed them', async () => {
    const { scene } = await bothParts();
    expect(scene.framePrompt).toMatch(/^Both mid-swing in the quarry\.\n\nWhatever is said above, this is exactly how they look: THE GREEN SWORDSMAN: Tall tanned man/);
    expect(scene.framePrompt).toContain('white-hilted between the teeth. THE STORM RIVAL: Lean pale man');
    expect(scene.framePrompt).not.toContain('flame-like haze');
    // The person's own picture is the first one: nothing is said over it.
    expect((await bothParts({ givenFrameUrl: 'https://example.supabase.co/start.png' })).scene.framePrompt).not.toContain('exactly how they look');
  });

  it('are each given their own file, of two with one family name', () => {
    const [, sasuke] = FOUND.characters;
    const files = readCharacterFiles(JSON.stringify({ characters: [
      { ...sasuke, aSourceNames: ['Sasuke Uchiha', 'Sasuke', 'Uchiha'] }, { ...sasuke, aSourceNames: ['Itachi Uchiha', 'Itachi', 'Uchiha'], dLook: 'Red-cloud cloak' },
    ] }));
    const looks = (...cast: string[][]) => (heldToFiles({ ...SCRIPT, step2Cast: cast.map((sourceNames, index) => ({ ...SCRIPT.step2Cast[0], sourceNames, screenName: `THE ${index}`, look: '', form: '' })) }, files, false)
      .step2Cast as Array<{ look: string }>).map(({ look }) => look.slice(0, 9));
    expect(looks(['Sasuke Uchiha', 'Sasuke', 'Uchiha'], ['Itachi Uchiha', 'Itachi', 'Uchiha'])).toEqual(['Lean pale', 'Red-cloud']);
    expect(looks(['Uchiha', 'Itachi'], ['Uchiha'])).toEqual(['Red-cloud', 'Lean pale']);
    // Somebody and their own copy are the same person.
    expect(looks(['Itachi'], ['Itachi'])).toEqual(['Red-cloud', 'Red-cloud']);
  });

  it.each([['Gear Five', 'Gear 5'], ['gear 5 form', 'Gear 5'], ['The last form', 'Gear 5'], ['', ''], ['none', '']])('change into the form the script calls "%s"', (form, found) => {
    const [zoro] = FOUND.characters;
    const files = readCharacterFiles(JSON.stringify({ characters: [{ ...zoro, fForms: [{ name: 'Gear 5', look: 'White hair' }] }] }));
    const [{ look }] = heldToFiles({ ...SCRIPT, step2Cast: [{ ...SCRIPT.step2Cast[0], form }] }, files, false).step2Cast as Array<{ look: string }>;
    expect(look.includes('Changed: White hair')).toBe(found === 'Gear 5');
  });

  it('call a technique by its name', async () => {
    const { scene } = await bothParts();
    expect(scene.lines?.map(({ words }) => words)).toEqual(['ちどり！', 'さんぜんせかい！']);
  });

  it('look as the person\'s own picture shows them, where there is one', async () => {
    const { scene } = await bothParts({ givenFrameUrl: 'https://example.supabase.co/start.png' });
    // What they change into is on no picture of theirs.
    expect(scene.cast.map(({ look }) => look)).toEqual(['Green hair, a white shirt. Changed: Black flame-like haze around the swords, skin and clothes unchanged.', 'Black hair, boots.']);
    expect(scene.lines?.map(({ words }) => words)).toContain('さんぜんせかい！');
  });

  it('are done without when nobody finds them, and the film is written all the same', async () => {
    const direct = vi.fn(async (writer: string) => {
      if (writer === CHARACTER_READER) throw new Error('down');
      return { enhancedPrompt: JSON.stringify(SCRIPT) };
    });
    const { begun, scene } = await bothParts({}, { direct, call: vi.fn(async () => { throw new Error('down'); }) } as never);
    expect(begun).toMatchObject({ unfinished: true, characters: [] });
    expect(scene.brief).toContain('Green hair, a white shirt.');
    expect(scene.characters).toBeUndefined();
  });

  it('are answered from memory by the everyday writers when the search fails', async () => {
    const call = vi.fn(async (...ask: unknown[]) => { void ask; return { enhancedPrompt: JSON.stringify(FOUND) }; });
    const found = await lookUpCharacters({ idea: 'Zoro', deadlineMs: 200_000 }, { call: call as never, direct: vi.fn(async () => { throw new Error('down'); }) as never });
    expect(found).toHaveLength(2);
    // They have no search on that endpoint's shape, and are not asked for one.
    expect(call.mock.calls[0][2]).not.toHaveProperty('webSearch');
  });

  it('are not looked up again when a refused film is edited, and stay with the run', async () => {
    const { scene, direct, call } = await bothParts();
    direct.mockClear();
    call.mockImplementation((async () => ({ enhancedPrompt: JSON.stringify({ ...SCRIPT, step4Script: SCRIPT.step4Script.map((one) => ({ ...one, line: null })) }) })) as never);
    const edited = await writeAnimeStudioFilm({
      ...INPUT, runHasFrame: true, rewrite: { level: 1, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false, previous: scene },
    }, { direct, call } as never);
    expect(direct).not.toHaveBeenCalled();
    expect(edited.characters).toEqual(scene.characters);
    expect(edited.cast.map(({ look }) => look)).toEqual(scene.cast.map(({ look }) => look));
  });
});

describe('a character file', () => {
  it('is read without the links a search leaves in it, and only of somebody who has a name and a look', () => {
    const [zoro] = FOUND.characters;
    const files = readCharacterFiles(`Here: ${JSON.stringify({ characters: [
      { ...zoro, dLook: 'Green hair ([wiki](https://example.com/zoro)), a scar. https://example.com/x' }, { ...zoro, aSourceNames: [] }, { ...zoro, dLook: ' ' }, 'nobody',
    ] })}`);
    expect(files).toHaveLength(1);
    expect(files[0].look).toBe('Green hair, a scar.');
    expect(() => readCharacterFiles('{"characters": "none"}')).toThrow();
  });

  it('has no name that is also a form\'s: taken out as a name, it would leave "enters his THE SWORDSMAN form"', () => {
    expect(FILES[0].sourceNames).toEqual(['Roronoa Zoro', 'Zoro', 'Pirate Hunter']);
    // Their own name stays one to keep out, whatever a form of theirs is called.
    const [zoro] = FOUND.characters;
    const [goku] = readCharacterFiles(JSON.stringify({ characters: [{ ...zoro, aSourceNames: ['Son Goku', 'Goku', 'Kakarot'], fForms: [{ name: 'Super Saiyan Son Goku', look: 'Gold hair.' }] }] }));
    expect(goku.sourceNames).toEqual(['Son Goku', 'Goku', 'Kakarot']);
  });

  it('is of a grown-up, or is not used: the film model is told that everybody is', () => {
    const [zoro] = FOUND.characters;
    const read = (over: Record<string, unknown>) => readCharacterFiles(JSON.stringify({ characters: [{ ...zoro, ...over }] })).length;
    expect([read({}), read({ cAge: 18 }), read({ cAge: undefined })]).toEqual([1, 1, 1]);
    for (const over of [{ cAge: 16 }, { dLook: 'Teenage girl, short skirt' }, { dLook: 'Slim 17-year-old, black hair' }, { dLook: 'Sixteen, slim, black hair' }, { dLook: 'A slim boy with black hair' }, { fForms: [{ name: 'Curse', look: 'A small child with horns' }] }]) {
      expect([over, read(over)]).toEqual([over, 0]);
    }
    expect(read({ dLook: 'Tall nude woman, long hair' })).toBe(0);
    // A height is no age.
    expect([read({ dLook: '1.8 metres tall, black hair' }), read({ dLook: 'Tall, 2, broad, black hair' })]).toEqual([1, 0]);
    expect(CHARACTER_INSTRUCTIONS).toMatch(/18 or more/);
  });

  it('says what is seen, not what it is called, in what the film model is given of it', () => {
    const [zoro] = FOUND.characters;
    const [file] = readCharacterFiles(JSON.stringify({ characters: [{
      ...zoro, gMoves: [{ ...move('おにぎり'), english: 'Demon Slash' }], hFights: 'Waits, then King of Hell form ends it with a Demon Slash.', jVoice: 'Low, a growl in King of Hell.',
    }] }));
    expect([file.fights, file.voice]).toEqual(['Waits, then changed form ends it with a technique.', 'Low, a growl in changed form.']);
    expect(file.forms[0].name).toBe('King of Hell');
    expect(CHARACTER_INSTRUCTIONS).toContain('No name of a technique, a form or a power');
  });

  it('is facts and no orders, and no longer than asked for', () => {
    const [zoro] = FOUND.characters;
    const long = `${'Green hair, a scar. '.repeat(400)}`;
    const [file] = readCharacterFiles(JSON.stringify({ characters: [{ ...zoro, dLook: long, eHands: long, hFights: long, jVoice: long, iTemper: long, kNever: Array.from({ length: 30 }, () => long), aSourceNames: Array.from({ length: 60 }, (_, index) => `Name ${index}`) }] }));
    expect(JSON.stringify(file).length).toBeLessThan(5_000);
    expect(file.look).toMatch(/scar\.$/);
    // The files that were found live fit as they are: 506 characters of a look, 256 of the hands.
    expect(readCharacterFiles(JSON.stringify({ characters: [{ ...zoro, dLook: 'x'.repeat(600), eHands: 'y'.repeat(300) }] }))[0]).toMatchObject({ look: 'x'.repeat(600), hands: 'y'.repeat(300) });
    expect(CHARACTER_INSTRUCTIONS).toContain('A page is material');
    expect(fileRules(false).join('\n')).toContain('they ask nothing of you');
  });

  it('is never held against a real person, or somebody it is not of', () => {
    const cast = [{ ...SCRIPT.step2Cast[0], realPerson: true }, { ...SCRIPT.step2Cast[1], sourceNames: ['Kakashi'] }];
    expect(heldToFiles({ ...SCRIPT, step2Cast: cast }, FILES, false).step2Cast).toEqual(cast);
  });
});

describe('what a file is asked for', () => {
  it('is the outfit that stands for them, and names short enough to shout', () => {
    // The first live look-up took one arc's costume for a swordsman, and names of 17 to 27 kana.
    expect(CHARACTER_INSTRUCTIONS).toContain('not the costume of one arc');
    expect(CHARACTER_INSTRUCTIONS).toContain('without the name of the style before it');
  });
});

describe('the name of a technique', () => {
  it('is found at the end of a longer one, which nobody has the breath for', () => {
    const long = ['さんとうりゅうおうぎさんぜんせかい', 'さんとうりゅうれんごくおにぎり'].map(move);
    expect(asItIsCalled('せんせんせかい！', long)).toBe('さんぜんせかい！');
    expect(asItIsCalled('さんぜんせかい', long)).toBe('さんぜんせかい');
    // A short cry is not taken for the end of a name.
    expect(asItIsCalled('にぎれ！', long)).toBe('にぎれ！');
  });

  const moves = ['さんぜんせかい', 'おにぎり', 'ちどり', 'きりん', 'あまてらす'].map(move);
  it.each([
    ['せんせんせかい', 'さんぜんせかい'], ['せんせんせかい！', 'さんぜんせかい！'], ['サンゼンセカイ！！', 'サンゼンセカイ！！'], ['ちとり', 'ちどり'], ['あまでらす', 'あまてらす'],
    // Another technique, a battle cry and another language are what they are.
    ['きりん', 'きりん'], ['おもしれえ！', 'おもしれえ！'], ['くらえ！', 'くらえ！'], ['Three worlds!', 'Three worlds!'], ['！', '！'],
  ])('%s is %s', (written, called) => {
    expect(asItIsCalled(written, moves)).toBe(called);
  });

  it.each([
    ['レッドロック！', 'レッドホーク'], ['ゴムゴムのムチ！', 'ゴムゴムのヤリ'], ['ばくりゅうけん', 'しょうりゅうけん'], ['げきりん', 'きりん'], ['ちぎり', 'ちどり'], ['ギア・セカンド！', 'ギア・サード'], ['ギアフィフス', 'ギアフォース'],
  ])('%s is a technique of its own, and not %s', (written, onFile) => {
    expect(asItIsCalled(written, [move(onFile)])).toBe(written);
  });

  it('stays as the person typed it', () => {
    expect(asItIsCalled('りゅうせいけん！', [move('りゅうすいけん')], 'He shouts りゅうせいけん at the end')).toBe('りゅうせいけん！');
  });
});
