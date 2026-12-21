import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  ANIME_STUDIO_CASTING_SCHEMA,
  bannedNameReplacements,
  buildCastingSystemPrompt,
  findBannedNames,
  parseCastingAnswer,
  stripBannedNames,
  writeAnimeStudioScene,
  type AnimeStudioScene,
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

  it('asks a second rewrite to change costume details, and a real-person refusal for original faces', () => {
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
