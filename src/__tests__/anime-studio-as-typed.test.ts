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
  });

  it('is asked of nobody when it is short, or was refused by the prompt check, and is an idea when nobody can say', async () => {
    const call = answering(WHOLE);
    const deps = { call: call as never, now: Date.now };
    expect(await readTypedPrompt({ ...base, idea: 'naruto vs ichigo' }, deps)).toEqual({ kind: 'idea' });
    expect(await readTypedPrompt({ ...base, ideaRefused: true }, deps)).toEqual({ kind: 'idea' });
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
    expect(direct).toHaveBeenCalledTimes(1);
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
    return { call, scene: rewordTypedPrompt({ ...base, rewrite }, { call: call as never, now: Date.now }) };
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
      { from: 'Naruto', to: 'THE BLONDE NINJA' }, { from: 'Ichigo Kurosaki', to: 'THE BLACK SWORDSMAN' },
      { from: 'Getsuga Tensho!', to: 'くらえ！' }, { from: 'Leaf Village', to: 'hidden village' }, { from: 'Rasengan', to: 'a swirling blue sphere' },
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
    expect(second.asTyped?.changes.map(({ from }) => from)).toEqual(['Naruto', 'Ichigo Kurosaki', 'Getsuga Tensho!', 'Leaf Village', 'Rasengan', 'headband']);
  });

  it('is sent as it was when there is nothing to change', async () => {
    const scene = await reword(sceneAsTyped(PROMPT, 'Roof'), { aCast: [], bSourceWorks: [], cChanges: [] }).scene;
    expect(scene.brief).toBe(PROMPT);
    expect(scene.asTyped).toEqual({ changes: [] });
  });
});
