// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { readTypedPrompt, rewordTypedPrompt, sceneAsTyped, typedPromptOf } from '@/lib/anime-studio-as-typed';
import { writeAnimeStudioScene, type AnimeStudioScene, type AnimeStudioWriteInput } from '@/lib/anime-studio-writer';

/**
 * A prompt that is already a whole film goes to the film model as it was typed, and only what it
 * turned down is changed (owner, 2026-12-27). The answers below are what the everyday writer gave to
 * the owner's own two prompts and to creators' ideas that day.
 */
const WHOLE = { aShots: 10, bEndsAtSecond: 15, cTellsCamera: true, dTellsWhoAndWhere: true, eLeavesOpen: false, fRealPerson: false, gTitle: 'The Classroom Fight' };
const PROMPT = `15-second Bleach fight, night, ruined Leaf Village.
0-3s: low wide shot. Ichigo Kurosaki lands on a roof. Naruto cracks his neck across from him, the camera sliding left past the chimney.
3-7s: tracking side shot. Naruto rushes in with a Rasengan, blue light on the tiles; Ichigo blocks it with the flat of the blade.
7-15s: close on Ichigo. He shouts "Getsuga Tensho!" and swings; Naruto's headband spins on the tiles. Dust.`;
const base: AnimeStudioWriteInput = {
  idea: PROMPT, durationSeconds: 15, quality: '480p', givenFrameUrl: null, ideaRefused: false, rewrite: null, answerBy: Date.now() + 500_000,
};
const answering = (...answers: unknown[]) => {
  const call = vi.fn();
  for (const answer of answers) call.mockResolvedValueOnce({ enhancedPrompt: JSON.stringify(answer) });
  return call;
};

describe('what was typed', () => {
  it('is a whole prompt when it lays out its shots, its camera and who is in them, for a clip of this length', () => {
    expect(typedPromptOf(WHOLE, 15)).toEqual({ kind: 'whole', title: 'The Classroom Fight' });
    // One take, with no times: what fills the clip is up to its length.
    expect(typedPromptOf({ ...WHOLE, aShots: 1, bEndsAtSecond: 0 }, 10)).toMatchObject({ kind: 'whole' });
    expect(typedPromptOf({ ...WHOLE, bEndsAtSecond: 35 }, 45)).toMatchObject({ kind: 'whole' });
  });

  it('is for another length when its own times say so, which the person is told', () => {
    expect(typedPromptOf(WHOLE, 10)).toEqual({ kind: 'otherLength', seconds: 15 });
    expect(typedPromptOf(WHOLE, 45)).toEqual({ kind: 'otherLength', seconds: 15 });
  });

  it('is an idea when anything of the film is left to somebody, or it shows somebody real', () => {
    for (const change of [{ aShots: 0 }, { cTellsCamera: false }, { dTellsWhoAndWhere: false }, { eLeavesOpen: true }, { fRealPerson: true }, { aShots: 37 }, { eLeavesOpen: undefined }]) {
      expect(typedPromptOf({ ...WHOLE, ...change }, 15), JSON.stringify(change)).toEqual({ kind: 'idea' });
    }
    expect(typedPromptOf({}, 15)).toEqual({ kind: 'idea' });
    // Cut inside an emoji, a title could not be stored.
    const { title } = typedPromptOf({ ...WHOLE, gTitle: `${'x'.repeat(59)}⚔️🗡️` }, 15) as { title: string };
    expect(title.isWellFormed()).toBe(true);
  });

  it('is asked of nobody when it is short, or was refused by the prompt check, and is an idea when nobody can say', async () => {
    const call = answering(WHOLE);
    const deps = { call: call as never, now: Date.now };
    expect(await readTypedPrompt({ ...base, idea: 'naruto vs ichigo' }, deps)).toEqual({ kind: 'idea' });
    expect(await readTypedPrompt({ ...base, ideaRefused: true }, deps)).toEqual({ kind: 'idea' });
    // It speaks of a picture this film does not have, and its start would be refused every time.
    expect(await readTypedPrompt({ ...base, idea: `${PROMPT} The face of @image1.` }, deps)).toEqual({ kind: 'idea' });
    expect(call).not.toHaveBeenCalled();
    expect(await readTypedPrompt(base, { call: vi.fn().mockRejectedValue(new Error('down')), now: Date.now })).toEqual({ kind: 'idea' });
  });
});

describe('Anime Studio with a whole prompt', () => {
  it('films every word of it as it stands: nobody writes, and no frame is drawn', async () => {
    const direct = vi.fn();
    const scene = await writeAnimeStudioScene(base, { call: answering(WHOLE) as never, direct });
    expect(scene).toEqual({
      title: 'The Classroom Fight', cast: [], sourceWorks: [], scene: PROMPT, brief: PROMPT, drawsFrame: false, framePrompt: '', asTyped: { changes: [] },
    });
    expect(direct).not.toHaveBeenCalled();
  });

  it('has one for another length written to fit, and says so', async () => {
    const tell = vi.fn();
    const direct = vi.fn().mockRejectedValue(new Error('asked'));
    await expect(writeAnimeStudioScene({ ...base, durationSeconds: 10, tell }, { call: answering(WHOLE) as never, direct })).rejects.toThrow();
    expect(direct).toHaveBeenCalled();
    expect(tell.mock.calls.map(([words]) => words)).toEqual([
      'Reading your prompt.', 'Your prompt is a film of 15 seconds and this clip is 10. We are fitting it.', 'Writing the story, the shots and the lines. This takes a few minutes.',
    ]);
  });

  it('has a writer tell it another way when it reads as sexual or shows somebody real', async () => {
    for (const refusal of ['prompt_gate', 'real_person'] as const) {
      const call = vi.fn().mockRejectedValue(new Error('asked'));
      const rewrite = { level: 1 as const, refusal, refusedStep: 'video' as const, redrawFrame: false, previous: sceneAsTyped(PROMPT, 'x') };
      await expect(writeAnimeStudioScene({ ...base, rewrite }, { call })).rejects.toThrow();
      expect(call.mock.calls[0][0]).toContain('STEP 1, THE STORY');
    }
  });
});

describe('a whole prompt the film model turned down', () => {
  const naruto = { sourceNames: ['Naruto', 'Naruto Uzumaki'], screenName: 'THE BLONDE NINJA', look: 'Spiky blonde hair, orange jacket.', realPerson: false };
  const ichigo = { sourceNames: ['Ichigo Kurosaki', 'Ichigo'], screenName: 'THE BLACK SWORDSMAN', look: '', realPerson: false };
  const ANSWER = {
    aCast: [naruto, ichigo, { sourceNames: ['THE ROOF KEEPER'], screenName: 'THE ROOF KEEPER', look: 'Nobody.', realPerson: false }],
    bSourceWorks: ['Bleach'],
    cChanges: [
      { from: 'Rasengan', to: 'a swirling blue sphere' }, { from: 'Getsuga Tensho!', to: 'くらえ！' }, { from: 'Leaf Village', to: 'hidden village' },
      { from: 'Naruto', to: 'a ninja' }, { from: 'words that are not there', to: 'x' }, { from: 'Dust', to: 'Dust' },
    ],
  };
  const reword = (previous: AnimeStudioScene, answer: unknown, change: object = {}) => {
    const call = answering(answer);
    const rewrite = { level: 1 as const, refusal: 'content_filter' as const, refusedStep: 'video' as const, redrawFrame: false, previous, ...change };
    return { call, scene: rewordTypedPrompt({ ...base, rewrite }, { call: call as never, now: Date.now }).then((scene) => scene!) };
  };

  it('keeps every shot, time and camera, and changes only the names and the words that had to go', async () => {
    const scene = await reword(sceneAsTyped(PROMPT, 'Roof'), ANSWER).scene;
    expect(scene.brief).toBe(`THE BLONDE NINJA: Spiky blonde hair, orange jacket.

15-second fight, night, ruined hidden village.
0-3s: low wide shot. THE BLACK SWORDSMAN lands on a roof. THE BLONDE NINJA cracks his neck across from him, the camera sliding left past the chimney.
3-7s: tracking side shot. THE BLONDE NINJA rushes in with a swirling blue sphere, blue light on the tiles; THE BLACK SWORDSMAN blocks it with the flat of the blade.
7-15s: close on THE BLACK SWORDSMAN. He shouts "くらえ！" and swings; THE BLONDE NINJA's headband spins on the tiles. Dust.`);
    expect(scene).toMatchObject({ title: 'Roof', scene: PROMPT, drawsFrame: false });
    expect(scene.asTyped?.changes).toEqual([
      { from: 'Naruto', to: 'THE BLONDE NINJA' }, { from: 'Ichigo Kurosaki', to: 'THE BLACK SWORDSMAN' }, { from: 'Bleach', to: '' },
      { from: 'Rasengan', to: 'a swirling blue sphere' }, { from: 'Getsuga Tensho!', to: 'くらえ！' }, { from: 'Leaf Village', to: 'hidden village' },
    ]);
  });

  it('goes a step further the second time, from the person\'s own words again and with the same people', async () => {
    const first = await reword(sceneAsTyped(PROMPT, 'Roof'), ANSWER).scene;
    const { call, scene } = reword(first, {
      aCast: [{ ...naruto, screenName: 'SOMEBODY ELSE', look: 'Blue hair.' }], bSourceWorks: [], cChanges: [{ from: 'headband', to: 'scarf' }],
    }, { level: 2, filmWithoutFrame: true });
    const second = await scene;
    expect(call.mock.calls[0][0]).toContain('turned down again');
    expect(call.mock.calls[0][1]).toContain(PROMPT);
    expect(second.cast).toEqual(first.cast);
    expect(second.filmWithoutFrame).toBe(true);
    expect(second.brief).toBe(first.brief.replace('headband', 'scarf'));
    expect(second.asTyped?.changes.map(({ from }) => from)).toEqual(['Naruto', 'Ichigo Kurosaki', 'Bleach', 'Rasengan', 'Getsuga Tensho!', 'Leaf Village', 'headband']);
  });

  /** What one prompt becomes, and what its person is told of it. */
  const swapped = async (idea: string, answer: object, previous = sceneAsTyped(idea, 'x')) => {
    const call = answering({ aCast: [], bSourceWorks: [], cChanges: [], ...answer });
    const rewrite = { level: 1 as const, refusal: 'content_filter' as const, refusedStep: 'video' as const, redrawFrame: false, previous };
    const scene = (await rewordTypedPrompt({ ...base, idea, rewrite }, { call: call as never, now: Date.now }))!;
    return { brief: scene?.brief, told: scene?.asTyped?.changes.map(({ from, to }) => `${from}>${to}`), scene };
  };
  const member = (sourceNames: string[], screenName: string, typedAs: string[] = [], look = '') => ({ sourceNames, typedAs, screenName, look, realPerson: false });

  it('changes whole words only, and nothing a change has put there', async () => {
    expect(await swapped('A skilled swordsman, white foam. They kill the hit.', { cChanges: [{ from: 'kill', to: 'stop the hit of' }, { from: 'hit', to: 'flash' }] }))
      .toMatchObject({ brief: 'A skilled swordsman, white foam. They stop the hit of the flash.', told: ['kill>stop the hit of', 'hit>flash'] });
    // The longer of two that meet is made, and the one it holds is not told as if it were.
    expect(await swapped('He bleeds from the cut.', { cChanges: [{ from: 'cut', to: 'mark' }, { from: 'bleeds from the cut', to: 'staggers' }] }))
      .toMatchObject({ brief: 'He staggers.', told: ['bleeds from the cut>staggers'] });
  });

  it('takes a name out however the prompt writes it, in any script', async () => {
    const naruto = [member(['Naruto', 'Naruto Uzumaki'], 'THE BLONDE NINJA', ['naruto', 'ナルト', '나루토', '鸣人'])];
    for (const [typed, filmed] of [
      ['naruto runs. Naruto jumps on naruto\'s frog.', 'THE BLONDE NINJA runs. THE BLONDE NINJA jumps on THE BLONDE NINJA\'s frog.'],
      ['ナルトが走る。ナルトー！', 'THE BLONDE NINJAが走る。THE BLONDE NINJAー！'],
      ['나루토가 달린다', 'THE BLONDE NINJA가 달린다'],
      ['鸣人跑', 'THE BLONDE NINJA跑'],
    ]) expect((await swapped(typed, { aCast: naruto })).brief).toBe(filmed);
    // Nobody spelled it for us, and it is typed in small letters alone.
    expect((await swapped('ichigo swings.', { aCast: [member(['Ichigo'], 'THE SWORDSMAN')] })).brief).toBe('THE SWORDSMAN swings.');
  });

  it('describes nobody who is not in the prompt, and finds no name inside a word', async () => {
    const answer = { aCast: [member(['Ace'], 'THE FIRE FIGHTER', [], 'Freckles, an orange hat.')] };
    expect(await swapped('A close shot of her face.', answer)).toMatchObject({ brief: 'A close shot of her face.', told: [] });
    expect((await swapped('ドラゴンだ', { aCast: [member(['ゴン'], 'THE BOY')] })).brief).toBe('ドラゴンだ');
  });

  it('says what it left out, tidies only there, and leaves every other word as it was typed', async () => {
    expect(await swapped('A duel in the style of Demon Slayer. In .5 seconds  he turns , fast.', { bSourceWorks: ['Demon Slayer'] }))
      .toMatchObject({ brief: 'A duel. In .5 seconds  he turns , fast.', told: ['Demon Slayer>'] });
    expect((await swapped('A hero from "One Piece" on a roof.', { bSourceWorks: ['One Piece'] })).brief).not.toMatch(/"/);
    expect((await swapped('A bleach x one piece fight (by Toei).', { bSourceWorks: ['Bleach', 'One Piece', 'Toei'] })).brief).toBe('A fight.');
  });

  it('takes out the second time whoever was missed the first', async () => {
    const first = (await swapped('Ichigo hits Sasuke.', { aCast: [member(['Ichigo'], 'THE SWORDSMAN')] })).scene!;
    expect(first.brief).toBe('THE SWORDSMAN hits Sasuke.');
    const second = await swapped('Ichigo hits Sasuke.', { aCast: [member(['Ichigo'], 'SOMEBODY ELSE'), member(['Sasuke'], 'THE DARK NINJA')] }, first);
    expect(second).toMatchObject({ brief: 'THE SWORDSMAN hits THE DARK NINJA.', told: ['Ichigo>THE SWORDSMAN', 'Sasuke>THE DARK NINJA'] });
    // Of somebody it did find, a spelling it missed.
    const typed = 'Naruto runs. Then naruto jumps.';
    const once = (await swapped(typed, { aCast: [member(['Naruto'], 'THE BLONDE NINJA')] })).scene!;
    expect(once.brief).toBe('THE BLONDE NINJA runs. Then naruto jumps.');
    expect((await swapped(typed, { aCast: [member(['Naruto'], 'ANYBODY', ['naruto'])] }, once)).brief).toBe('THE BLONDE NINJA runs. Then THE BLONDE NINJA jumps.');
  });

  it('changes an ordinary word where it opens a sentence too, and one with a capital only as it is written', async () => {
    expect((await swapped('Blood falls. He wipes the blood off.', { cChanges: [{ from: 'blood', to: 'dust' }] })).brief).toBe('Dust falls. He wipes the dust off.');
    expect((await swapped('The Leaf Village, a leaf on the wind.', { cChanges: [{ from: 'Leaf', to: 'Hidden' }] })).brief).toBe('The Hidden Village, a leaf on the wind.');
  });

  it('has a name that is an ordinary word changed only where it is the name', async () => {
    const light = { aCast: [member(['Light Yagami', 'Light'], 'THE STUDENT', ['light yagami'])], cChanges: [{ from: 'light looks up', to: 'THE STUDENT looks up' }] };
    expect((await swapped('light yagami sits, light falls on the desk. light looks up.', light)).brief)
      .toBe('THE STUDENT sits, light falls on the desk. THE STUDENT looks up.');
    const call = answering({ aCast: [], bSourceWorks: [], cChanges: [] });
    const rewrite = { level: 1 as const, refusal: 'content_filter' as const, refusedStep: 'video' as const, redrawFrame: false, previous: sceneAsTyped(PROMPT, 'x') };
    await rewordTypedPrompt({ ...base, rewrite }, { call: call as never, now: Date.now });
    expect(call.mock.calls[0][0]).toContain('never a name in small letters that is an ordinary word too');
  });

  it('is left to a writer when its new words no longer fit the film model', async () => {
    const long = 'Goku hits. '.repeat(1_700).trim();
    expect((await swapped(long, { aCast: [member(['Goku'], 'THE ORANGE MARTIAL ARTIST')] })).scene).toBeNull();
    const call = answering({ aCast: [member(['Goku'], 'THE ORANGE MARTIAL ARTIST')], bSourceWorks: [], cChanges: [] });
    const rewrite = { level: 1 as const, refusal: 'content_filter' as const, refusedStep: 'video' as const, redrawFrame: false, previous: sceneAsTyped(long, 'x') };
    await expect(writeAnimeStudioScene({ ...base, idea: long, rewrite }, { call })).rejects.toThrow();
    expect(call.mock.calls[1][0]).toContain('STEP 1, THE STORY');
  });

  it('is sent as it was when there is nothing to change', async () => {
    const scene = await reword(sceneAsTyped(PROMPT, 'Roof'), { aCast: [], bSourceWorks: [], cChanges: [] }).scene;
    expect(scene.brief).toBe(PROMPT);
    expect(scene.asTyped).toEqual({ changes: [] });
  });
});
