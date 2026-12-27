import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  ANIME_STUDIO_CASTING_SCHEMA,
  animeStudioEnhancerContext,
  type AnimeStudioScene,
  AnimeStudioWriterError,
  bannedNameReplacements,
  findBannedNames,
  parseCastingAnswer,
  stripBannedNames,
  writeStudioScene,
} from '@/lib/anime-studio-writer';

/** A template's write in two asks, as `writeStudioScene` makes one where no script is asked for. */
const writeInTwoAsks = (
  input: Parameters<typeof writeStudioScene>[0],
  dependencies: Parameters<typeof writeStudioScene>[2],
) => writeStudioScene(input, {
  castingPrompt: input.rewrite?.filmWithoutFrame ? 'Cast it, from words alone.' : 'Cast it.',
  request: `Idea: ${input.idea}`,
  pictures: input.givenFrameUrl ? [input.givenFrameUrl, input.givenEndFrameUrl].filter((url) => typeof url === 'string') : [],
  aspectRatios: ['16:9'],
  fallbackTitle: 'A scene',
}, dependencies);

// Same-shape stand-ins: the matchup the owner used as the template's example.
const CASTING = {
  title: 'THE BALD HERO vs THE RUBBER PIRATE',
  sourceWorks: ['One-Punch Man', 'One Piece'],
  cast: [
    { sourceNames: ['One Punch Man', 'Saitama'], screenName: 'the bald hero', look: 'Bald, yellow suit, white cape, red gloves.', realPerson: false },
    { sourceNames: ['Monkey D. Luffy', 'Luffy'], screenName: 'THE RUBBER PIRATE', look: 'Straw hat, red open vest, blue shorts, a scar under one eye.', realPerson: false },
  ],
  scene: 'On a rooftop at sunset THE BALD HERO stands calm as THE RUBBER PIRATE stretches his arm back like a slingshot. Saitama yawns. Luffy lunges from One Piece.',
  drawsFrame: true,
  framePrompt: 'A 16:9 anime key visual of THE BALD HERO facing THE RUBBER PIRATE on a sunset rooftop, before any contact.',
};

describe('parseCastingAnswer', () => {
  it('reads the schema answer, upper-casing screen names', () => {
    const answer = parseCastingAnswer(JSON.stringify(CASTING));
    expect(answer.cast.map((member) => member.screenName)).toEqual(['THE BALD HERO', 'THE RUBBER PIRATE']);
    expect(answer.drawsFrame).toBe(true);
  });

  it('films without a frame when the frame prompt is empty', () => {
    expect(parseCastingAnswer(JSON.stringify({ ...CASTING, framePrompt: '' })).drawsFrame).toBe(false);
  });

  it('reads an answer with a sentence around it', () => {
    const { title } = parseCastingAnswer(JSON.stringify(CASTING));
    expect(parseCastingAnswer(`Here is the scene.\n${JSON.stringify(CASTING)}\nEnjoy it.`).title).toBe(title);
  });

  it('cuts a long title between characters, never inside one', () => {
    const { title } = parseCastingAnswer(JSON.stringify({ ...CASTING, title: `${'x'.repeat(59)}⚔️🗡️` }));
    expect(title.isWellFormed()).toBe(true);
    expect([...title].length).toBeLessThanOrEqual(60);
  });

  it('refuses an answer with no scene or no JSON', () => {
    expect(() => parseCastingAnswer('not json')).toThrow();
    expect(() => parseCastingAnswer(JSON.stringify({ ...CASTING, scene: '' }))).toThrow();
  });

  it('keeps the schema in step with the reader', () => {
    expect(ANIME_STUDIO_CASTING_SCHEMA.required).toEqual(['title', 'sourceWorks', 'cast', 'scene', 'drawsFrame', 'framePrompt']);
  });
});

describe('name stripping', () => {
  const answer = parseCastingAnswer(JSON.stringify(CASTING));
  const replacements = bannedNameReplacements(answer);

  it('replaces every character name with the screen name and drops work names', () => {
    const stripped = stripBannedNames(answer.scene, replacements);
    expect(stripped).toContain('THE BALD HERO yawns');
    expect(stripped).toContain('THE RUBBER PIRATE lunges.');
    expect(findBannedNames(stripped, replacements)).toEqual([]);
  });

  it('replaces a full name before its parts, and the parts on their own', () => {
    expect(stripBannedNames('Monkey D. Luffy grins; Luffy\'s fist flies.', replacements))
      .toBe('THE RUBBER PIRATE grins; THE RUBBER PIRATE\'s fist flies.');
  });

  it('bans names whole, so the words of a hero name stay ordinary words (PR 1135 review)', () => {
    const heroes = bannedNameReplacements({
      cast: [
        { sourceNames: ['One Punch Man', 'Saitama'], screenName: 'THE BALD HERO' },
        { sourceNames: ['Light Yagami', 'Light'], screenName: 'THE NOTEBOOK GENIUS' },
      ],
      sourceWorks: [],
    });
    expect(stripBannedNames('One Punch Man throws a single punch as light floods the rooftop.', heroes))
      .toBe('THE BALD HERO throws a single punch as light floods the rooftop.');
    // A one-word name is matched as written or in capitals, never in lower case.
    expect(stripBannedNames('Light smiles. LIGHT turns. The light fades.', heroes))
      .toBe('THE NOTEBOOK GENIUS smiles. THE NOTEBOOK GENIUS turns. The light fades.');
    expect(findBannedNames('a punch of light', heroes)).toEqual([]);
    // A name listed in lower case, as typed, still catches its capitalised form.
    const typed = bannedNameReplacements({ cast: [{ sourceNames: ['luffy'], screenName: 'THE RUBBER PIRATE' }], sourceWorks: [] });
    expect(stripBannedNames('Luffy grins at luffy.', typed)).toBe('THE RUBBER PIRATE grins at THE RUBBER PIRATE.');
  });

  it('leaves what somebody wears in their look, though they are called by it too (a pirate filmed strapped behind his own neck)', () => {
    const cast = [{ sourceNames: ['luffy', 'Straw Hat', 'Straw Hat Luffy'], screenName: 'THE RUBBER PIRATE', look: 'A lean young pirate with a red vest, sandals and a straw hat strapped behind his neck.' }];
    const hat = bannedNameReplacements({ cast, sourceWorks: [] });
    expect(stripBannedNames(cast[0].look, hat)).toBe(cast[0].look);
    expect(stripBannedNames('Straw Hat Luffy swings. Straw Hat grins.', hat)).toBe('THE RUBBER PIRATE swings. THE RUBBER PIRATE grins.');
  });

  it('takes a show\'s name out of a look too, however it is typed', () => {
    const show = bannedNameReplacements({ cast: [{ sourceNames: ['Tanjiro'], screenName: 'THE WATER SWORDSMAN' }], sourceWorks: ['Demon Slayer'] });
    expect(stripBannedNames('A dark demon slayer uniform, a green checked coat.', show)).toBe('A dark uniform, a green checked coat.');
  });

  it('touches nothing of the text but the names', () => {
    const cast = bannedNameReplacements({ cast: [{ sourceNames: ['Gon', 'ゴン'], screenName: 'THE BOY' }], sourceWorks: [] });
    expect(stripBannedNames('In .5 seconds Gon turns.', cast)).toBe('In .5 seconds THE BOY turns.');
    expect(findBannedNames('ドラゴンだ！', cast)).toEqual([]);
    expect(findBannedNames('ゴンだ！', cast)).toHaveLength(1);
  });

  it('finds a name of two letters where a name can stand, and not in the words it is half of', () => {
    const two = bannedNameReplacements({ cast: [{ sourceNames: ['いの'], screenName: 'THE FLORIST' }, { sourceNames: ['레이'], screenName: 'THE PILOT' }], sourceWorks: [] });
    for (const said of ['いのがきた', 'いの、にげて！', 'ねえ、いのちゃん', '레이가 온다', '레이!', '레이에게는 비밀']) expect(findBannedNames(said, two), said).toHaveLength(1);
    for (const said of ['いのちをかける', 'しあいのあと', '레이저 발사', '플레이 시작']) expect(findBannedNames(said, two), said).toEqual([]);
  });

  it('never matches inside an ordinary word', () => {
    const short = bannedNameReplacements({ cast: [{ sourceNames: ['Ace'], screenName: 'THE FIRE FIST' }], sourceWorks: [] });
    expect(stripBannedNames('Ace drifts through space.', short)).toBe('THE FIRE FIST drifts through space.');
  });
});

describe('a scene between the person\'s two pictures', () => {
  const START = 'https://example.supabase.co/storage/v1/object/sign/start.png?token=t';
  const END = 'https://example.supabase.co/storage/v1/object/sign/end.png?token=t';
  it('writes the brief between the two, the start first', () => {
    const settings = { durationSeconds: 10, quality: '480p' } as const;
    expect(animeStudioEnhancerContext({ ...settings, givenFrameUrl: START, givenEndFrameUrl: END }, true))
      .toMatchObject({ hasStartImage: true, hasEndImage: true, frameImageUrls: [START, END] });
    expect(animeStudioEnhancerContext({ ...settings, givenFrameUrl: START }, true)).not.toHaveProperty('hasEndImage');
  });

  /** One write, answering what each ask was sent: its instructions and its pictures. */
  async function write(input: Partial<Parameters<typeof writeStudioScene>[0]>) {
    const asks: Array<{ system: string; imageUrls?: string[] }> = [];
    const call = vi.fn(async (system: string, _user: string, options: { imageUrls?: string[] }) => {
      asks.push({ system, imageUrls: options.imageUrls });
      return { enhancedPrompt: asks.length === 1 ? JSON.stringify(CASTING) : 'The heroes clash and land as in the last frame.' };
    });
    const scene = await writeInTwoAsks({
      idea: 'one punch man vs luffy', durationSeconds: 10, quality: '480p', givenFrameUrl: START, givenEndFrameUrl: END,
      ideaRefused: false, rewrite: null, answerBy: Date.now() + 90_000, ...input,
    }, { call: call as never });
    return { scene, asks };
  }

  it('shows both pictures to both asks, and draws no frame of its own', async () => {
    const { scene, asks } = await write({});
    expect(asks.map(({ imageUrls }) => imageUrls)).toEqual([[START, END], [START, END]]);
    expect(asks[1].system).toContain('Ending frame is attached');
    expect(scene.drawsFrame).toBe(false);
  });

  it('shows neither ask an end picture that has no start picture before it', async () => {
    const { asks } = await write({ givenFrameUrl: null });
    expect(asks.map(({ imageUrls }) => imageUrls)).toEqual([undefined, undefined]);
  });

  it('leaves the pictures out of a film that is made without them', async () => {
    const previous = { ...parseCastingAnswer(JSON.stringify(CASTING)), brief: 'brief' } as AnimeStudioScene;
    const { scene, asks } = await write({
      runHasFrame: true,
      rewrite: { level: 2, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false, filmWithoutFrame: true, previous },
    });
    // The casting still sees them, to describe them; the brief is for a film that will not.
    expect(asks[0].imageUrls).toEqual([START, END]);
    expect(asks[1].imageUrls).toBeUndefined();
    expect(asks[1].system).not.toMatch(/frame is attached|frame or reference image is attached|actual frames for this generation/);
    expect(scene.filmWithoutFrame).toBe(true);
  });
});

describe('writeStudioScene', () => {
  it('sends no banned name to the brief writer, and strips any the brief brings back', async () => {
    const sent: string[] = [];
    const call = vi.fn(async (system: string, user: string) => {
      sent.push(user);
      if (sent.length === 1) return { enhancedPrompt: JSON.stringify(CASTING) };
      // A brief writer that slips a name back in.
      return { enhancedPrompt: 'Luffy and Saitama clash on the rooftop.' };
    });
    const scene = await writeInTwoAsks({
      idea: 'one punch man vs luffy, rooftop at sunset',
      durationSeconds: 10,
      quality: '480p',
      givenFrameUrl: null,
      ideaRefused: false,
      rewrite: null,
      answerBy: Date.now() + 90_000,
    }, { call: call as never });

    expect(call).toHaveBeenCalledTimes(2);
    expect(sent[1]).not.toMatch(/Saitama|Luffy|One Piece/);
    const replacements = bannedNameReplacements(scene);
    for (const text of [scene.brief, scene.scene, scene.framePrompt, scene.title]) {
      expect(findBannedNames(text, replacements)).toEqual([]);
    }
    expect(scene.drawsFrame).toBe(true);
  });

  it('keeps every earlier write\'s names banned through two rewrites (PR 1135 review)', async () => {
    // Each rewrite's casting lists fewer names than the first: the dropped ones must stay out.
    const thinner = { ...CASTING, cast: CASTING.cast.map((member) => ({ ...member, sourceNames: member.sourceNames.slice(0, 1) })) };
    const rewriteCall = (brief: string) => vi.fn(async (_system: string, _user: string) => ({ enhancedPrompt: '' }))
      .mockResolvedValueOnce({ enhancedPrompt: JSON.stringify(thinner) })
      .mockResolvedValueOnce({ enhancedPrompt: brief });
    const base = { idea: 'one punch man vs luffy', durationSeconds: 10, quality: '480p' as const, givenFrameUrl: null, ideaRefused: false, answerBy: Date.now() + 90_000 };
    const first = await writeInTwoAsks({ ...base, rewrite: null }, {
      call: vi.fn(async (_system: string, _user: string) => ({ enhancedPrompt: '' }))
        .mockResolvedValueOnce({ enhancedPrompt: JSON.stringify(CASTING) })
        .mockResolvedValueOnce({ enhancedPrompt: 'The heroes clash.' }) as never,
    });
    const second = await writeInTwoAsks({
      ...base,
      rewrite: { level: 1, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false, previous: first },
    }, { call: rewriteCall('Luffy swings at Saitama.') as never });
    const third = await writeInTwoAsks({
      ...base,
      rewrite: { level: 2, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false, previous: second },
    }, { call: rewriteCall('Luffy swings at Saitama.') as never });
    expect(second.brief).not.toMatch(/Luffy|Saitama/);
    expect(third.brief).not.toMatch(/Luffy|Saitama/);
    expect(third.brief).toContain('THE RUBBER PIRATE');
  });

  it('films a refused scene again with the same looks, whatever the rewrite wrote for them', async () => {
    const answers = (casting: unknown) => vi.fn(async (_system: string, _user: string) => ({ enhancedPrompt: '' }))
      .mockResolvedValueOnce({ enhancedPrompt: JSON.stringify(casting) })
      .mockResolvedValueOnce({ enhancedPrompt: 'The heroes clash.' }) as never;
    const base = { idea: 'one punch man vs luffy', durationSeconds: 10, quality: '480p' as const, givenFrameUrl: null, ideaRefused: false, answerBy: Date.now() + 90_000 };
    const previous = await writeInTwoAsks({ ...base, rewrite: null }, { call: answers(CASTING) });
    const restyled = { ...CASTING, cast: CASTING.cast.map((member) => ({ ...member, look: 'Somebody else in a rust shirt.' })) };
    const again = (refusal: 'content_filter' | 'real_person') => writeInTwoAsks(
      { ...base, rewrite: { level: 2, refusedStep: 'video', refusal, redrawFrame: false, previous } }, { call: answers(restyled) },
    );
    expect((await again('content_filter')).cast.map(({ look }) => look)).toEqual(previous.cast.map(({ look }) => look));
    // Renamed by the rewrite, they are the same people: known by the names they were written from.
    const renamed = (cast: unknown[]) => writeInTwoAsks(
      { ...base, rewrite: { level: 1, refusedStep: 'frame', refusal: 'content_filter', redrawFrame: true, previous } }, { call: answers({ ...restyled, cast }) },
    );
    const looks = previous.cast.map(({ look }) => look);
    expect((await renamed(restyled.cast.map((member, index) => ({ ...member, screenName: `THE HERO NUMBER ${index + 1}` })).reverse())).cast.map(({ look }) => look)).toEqual([...looks].reverse());
    // A frame drawn again is drawn of them as well, whatever its own words say.
    const redrawn = await renamed(restyled.cast);
    for (const look of looks) expect(redrawn.framePrompt).toContain(look);
    // Nobody is guessed at: one who cannot be told is asked for again, never filmed in somebody else's clothes.
    const nameless = restyled.cast.map((member, index) => ({ ...member, sourceNames: [], screenName: `THE HERO NUMBER ${index + 1}` }));
    await expect(renamed(nameless)).rejects.toBeInstanceOf(AnimeStudioWriterError);
    await expect(renamed([restyled.cast[0], { ...restyled.cast[1], sourceNames: [], screenName: 'THE OLD INNKEEPER' }])).rejects.toBeInstanceOf(AnimeStudioWriterError);
    await expect(renamed([restyled.cast[0]])).rejects.toBeInstanceOf(AnimeStudioWriterError);
    // Somebody the rewrite adds has the look it gave them.
    const joined = await renamed([{ ...restyled.cast[0], sourceNames: [], screenName: 'THE OLD INNKEEPER', look: 'A grey beard.' }, ...restyled.cast]);
    expect(joined.cast.map(({ look }) => look)).toEqual(['A grey beard.', ...looks]);
    // A name two of them share tells neither from the other.
    const family = { ...previous, cast: previous.cast.map((member, index) => ({ ...member, sourceNames: ['Kurosawa', index ? 'Ren' : 'Aki'] })) };
    const siblings = await writeInTwoAsks(
      { ...base, rewrite: { level: 1, refusedStep: 'frame', refusal: 'content_filter', redrawFrame: true, previous: family } },
      { call: answers({ ...restyled, cast: [{ ...restyled.cast[1], sourceNames: ['Kurosawa', 'Ren'], screenName: 'THE YOUNGER ONE' }, { ...restyled.cast[0], sourceNames: ['Kurosawa', 'Aki'], screenName: 'THE ELDER ONE' }] }) },
    );
    expect(siblings.cast.map(({ look }) => look)).toEqual([looks[1], looks[0]]);
    // Somebody the first write took for a character, and the rewrite sees is real, is not shown as themselves.
    const real = await renamed(restyled.cast.map((member, index) => ({ ...member, realPerson: index === 0 })));
    expect(real.cast.map(({ look }) => look)).toEqual(['Somebody else in a rust shirt.', looks[1]]);
    // Somebody real is the one case for another face.
    expect((await again('real_person')).cast[0].look).toBe('Somebody else in a rust shirt.');
  });

  it('tells the brief\'s writer what a frame the run draws shows, and nothing of one it was given', async () => {
    const asked = async (givenFrameUrl: string | null) => {
      const sent: string[] = [];
      await writeInTwoAsks({
        idea: 'one punch man vs luffy', durationSeconds: 15, quality: '480p', givenFrameUrl, ideaRefused: false, rewrite: null, answerBy: Date.now() + 90_000,
      }, {
        call: vi.fn(async (_system: string, user: string) => {
          sent.push(user);
          return { enhancedPrompt: sent.length === 1 ? JSON.stringify(CASTING) : 'The heroes clash.' };
        }) as never,
      });
      return sent[1];
    };
    expect(await asked(null)).toContain(`not a sheet of several, and the first shot goes on from it at once. It shows: ${CASTING.framePrompt.slice(0, 20)}`);
    expect(await asked('https://example.supabase.co/f.png')).not.toContain('It shows:');
    // It is a picture of the template's own look, drawn or not.
    expect(await asked(null)).not.toMatch(/drawn anime/);
  });

  it('takes no map of panels for a frame it draws itself: the film would hold it still and never show it again', async () => {
    const plan = {
      sheetPanels: ['the porch', 'the cup', 'the garden'], scene: 'A quiet porch.',
    };
    const filmed = async (givenFrameUrl: string | null, rewrite: Parameters<typeof writeStudioScene>[0]['rewrite'] = null) => {
      const call = vi.fn(async (_system: string, _user: string) => ({ enhancedPrompt: '' }))
        .mockResolvedValueOnce({ enhancedPrompt: JSON.stringify(CASTING) })
        .mockResolvedValueOnce({ enhancedPrompt: JSON.stringify(plan) });
      return (await writeInTwoAsks({
        idea: 'tea', durationSeconds: 10, quality: '480p', givenFrameUrl, ideaRefused: false, rewrite, runHasFrame: true, answerBy: Date.now() + 90_000,
      }, { call: call as never })).brief;
    };
    expect(await filmed('https://example.supabase.co/f.png')).toMatch(/REFERENCE SHEET/);
    expect(await filmed(null)).not.toMatch(/REFERENCE SHEET|SHEET MAP|the porch/);
    // Nor for the one it drew before a rewrite, which is still the run's own.
    const previous = { ...parseCastingAnswer(JSON.stringify(CASTING)), brief: 'x' };
    expect(await filmed(null, { level: 1, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false, previous })).not.toMatch(/REFERENCE SHEET|SHEET MAP|the porch/);
  });

  it('never draws a frame when the person gave one', async () => {
    const call = vi.fn(async (_system: string, _user: string) => ({ enhancedPrompt: JSON.stringify(CASTING) }));
    const scene = await writeInTwoAsks({
      idea: 'one punch man vs luffy',
      durationSeconds: 5,
      quality: '1080p',
      givenFrameUrl: 'https://example.supabase.co/storage/v1/object/sign/frame.png?token=t',
      ideaRefused: false,
      rewrite: null,
      answerBy: Date.now() + 90_000,
    }, { call: call as never });
    expect(scene.drawsFrame).toBe(false);
  });
});
