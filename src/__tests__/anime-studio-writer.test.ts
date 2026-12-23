import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  ANIME_STUDIO_CASTING_SCHEMA,
  animeStudioEnhancerContext,
  type AnimeStudioScene,
  AnimeStudioWriterError,
  bannedNameReplacements,
  buildCastingSystemPrompt,
  findBannedNames,
  parseCastingAnswer,
  stripBannedNames,
  writeAnimeStudioScene,
} from '@/lib/anime-studio-writer';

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

  it('never matches inside an ordinary word', () => {
    const short = bannedNameReplacements({ cast: [{ sourceNames: ['Ace'], screenName: 'THE FIRE FIST' }], sourceWorks: [] });
    expect(stripBannedNames('Ace drifts through space.', short)).toBe('THE FIRE FIST drifts through space.');
  });
});

describe('buildCastingSystemPrompt', () => {
  it('asks for a non-sexual version when the prompt check refused the idea', () => {
    expect(buildCastingSystemPrompt({ durationSeconds: 10, givenFrameUrl: null, ideaRefused: true, rewrite: null }))
      .toContain('without any');
  });

  it('never asks a refused scene for other people, on either rewrite', () => {
    // Owner, 2026-12-23: "the people pay for it for the exact person not anyone else".
    const previous = { ...parseCastingAnswer(JSON.stringify(CASTING)), brief: 'brief' } as AnimeStudioScene;
    for (const level of [1, 2] as const) {
      const prompt = buildCastingSystemPrompt({
        durationSeconds: 10, givenFrameUrl: null, ideaRefused: false,
        rewrite: { level, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false, previous },
      });
      expect(prompt).toContain('never change, swap or leave out a face, a hairstyle, a marking, a garment or a colour');
      expect(prompt).not.toMatch(/costume detail|original face, hair and outfit\.$/m);
    }
  });

  it('asks a second rewrite for another staging, and a real-person refusal for original faces', () => {
    const previous = { ...parseCastingAnswer(JSON.stringify(CASTING)), brief: 'brief' } as AnimeStudioScene;
    const prompt = buildCastingSystemPrompt({
      durationSeconds: 10,
      givenFrameUrl: null,
      ideaRefused: false,
      rewrite: { level: 2, refusedStep: 'video', refusal: 'real_person', redrawFrame: true, previous },
    });
    expect(prompt).toContain('second rewrite');
    expect(prompt).toContain('original face');
    // The refused version is sent by screen name and look, without the names it was written from.
    const refusedVersion = prompt.slice(prompt.indexOf('The refused version, as JSON:'));
    expect(refusedVersion).not.toContain('sourceNames');
    expect(refusedVersion).not.toContain('One-Punch Man');
  });
});

describe('a scene between the person\'s two pictures', () => {
  const START = 'https://example.supabase.co/storage/v1/object/sign/start.png?token=t';
  const END = 'https://example.supabase.co/storage/v1/object/sign/end.png?token=t';
  const ask = { durationSeconds: 10, ideaRefused: false, rewrite: null } as const;

  it('tells the casting which picture opens the scene and which one closes it', () => {
    const both = buildCastingSystemPrompt({ ...ask, givenFrameUrl: START, givenEndFrameUrl: END });
    expect(both).toContain('The first is the start frame');
    expect(both).toContain('The second is the end frame');
    expect(both).toContain('drawsFrame to false');
    expect(buildCastingSystemPrompt({ ...ask, givenFrameUrl: START })).not.toContain('end frame');
    // The model takes no end frame alone, so without a start frame there is no picture to speak of.
    expect(buildCastingSystemPrompt({ ...ask, givenFrameUrl: null, givenEndFrameUrl: END })).toBe(buildCastingSystemPrompt({ ...ask, givenFrameUrl: null }));
  });

  it('writes the brief between the two, the start first', () => {
    const settings = { durationSeconds: 10, quality: '480p' } as const;
    expect(animeStudioEnhancerContext({ ...settings, givenFrameUrl: START, givenEndFrameUrl: END }, true))
      .toMatchObject({ hasStartImage: true, hasEndImage: true, frameImageUrls: [START, END] });
    expect(animeStudioEnhancerContext({ ...settings, givenFrameUrl: START }, true)).not.toHaveProperty('hasEndImage');
  });

  /** One write, answering what each ask was sent: its instructions and its pictures. */
  async function write(input: Partial<Parameters<typeof writeAnimeStudioScene>[0]>) {
    const asks: Array<{ system: string; imageUrls?: string[] }> = [];
    const call = vi.fn(async (system: string, _user: string, options: { imageUrls?: string[] }) => {
      asks.push({ system, imageUrls: options.imageUrls });
      return { enhancedPrompt: asks.length === 1 ? JSON.stringify(CASTING) : 'The heroes clash and land as in the last frame.' };
    });
    const scene = await writeAnimeStudioScene({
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

  it('puts what the pictures show into words when the film is made without them', async () => {
    const previous = { ...parseCastingAnswer(JSON.stringify(CASTING)), brief: 'brief' } as AnimeStudioScene;
    const { scene, asks } = await write({
      runHasFrame: true,
      rewrite: { level: 2, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false, filmWithoutFrame: true, previous },
    });
    // The casting still sees them, to describe them; the brief is for a film that will not.
    expect(asks[0].imageUrls).toEqual([START, END]);
    expect(asks[0].system).toContain('made from words alone');
    expect(asks[0].system).toContain('the ending the second one shows');
    expect(asks[1].imageUrls).toBeUndefined();
    expect(asks[1].system).not.toMatch(/frame is attached|frame or reference image is attached|actual frames for this generation/);
    expect(scene.filmWithoutFrame).toBe(true);
  });
});

describe('the scene\'s length', () => {
  it('asks for more of a longer clip, so 45 seconds are not filled by one exchange', () => {
    const prompts = [5, 10, 15, 30, 45].map((durationSeconds) => (
      buildCastingSystemPrompt({ durationSeconds, givenFrameUrl: null, ideaRefused: false, rewrite: null })
    ));
    expect(prompts.map((prompt) => /scene: ([a-z ]+) sentences/.exec(prompt)?.[1])).toEqual([
      'four to seven', 'four to seven', 'four to seven', 'eight to twelve', 'twelve to sixteen',
    ]);
    // And for a story to carry them, which a short clip has no room for.
    expect(prompts.map((prompt) => prompt.includes('tells a small story'))).toEqual([false, false, false, true, true]);
  });
});

describe('writeAnimeStudioScene', () => {
  it('sends no banned name to the brief writer, and strips any the brief brings back', async () => {
    const sent: string[] = [];
    const call = vi.fn(async (system: string, user: string) => {
      sent.push(user);
      if (sent.length === 1) return { enhancedPrompt: JSON.stringify(CASTING) };
      // A brief writer that slips a name back in.
      return { enhancedPrompt: 'Luffy and Saitama clash on the rooftop.' };
    });
    const scene = await writeAnimeStudioScene({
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
    const first = await writeAnimeStudioScene({ ...base, rewrite: null }, {
      call: vi.fn(async (_system: string, _user: string) => ({ enhancedPrompt: '' }))
        .mockResolvedValueOnce({ enhancedPrompt: JSON.stringify(CASTING) })
        .mockResolvedValueOnce({ enhancedPrompt: 'The heroes clash.' }) as never,
    });
    const second = await writeAnimeStudioScene({
      ...base,
      rewrite: { level: 1, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false, previous: first },
    }, { call: rewriteCall('Luffy swings at Saitama.') as never });
    const third = await writeAnimeStudioScene({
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
    const previous = await writeAnimeStudioScene({ ...base, rewrite: null }, { call: answers(CASTING) });
    const restyled = { ...CASTING, cast: CASTING.cast.map((member) => ({ ...member, look: 'Somebody else in a rust shirt.' })) };
    const again = (refusal: 'content_filter' | 'real_person') => writeAnimeStudioScene(
      { ...base, rewrite: { level: 2, refusedStep: 'video', refusal, redrawFrame: false, previous } }, { call: answers(restyled) },
    );
    expect((await again('content_filter')).cast.map(({ look }) => look)).toEqual(previous.cast.map(({ look }) => look));
    // Renamed by the rewrite, they are the same people: known by the names they were written from.
    const renamed = (cast: unknown[]) => writeAnimeStudioScene(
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
    const siblings = await writeAnimeStudioScene(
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

  it('never draws a frame when the person gave one', async () => {
    const call = vi.fn(async (_system: string, _user: string) => ({ enhancedPrompt: JSON.stringify(CASTING) }));
    const scene = await writeAnimeStudioScene({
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
