import { describe, expect, it } from 'vitest';

import {
  applyPromptEnhancementSafeguardsWithMetadata,
  buildEnhancerSystemPrompt,
  buildPromptEnhancementArtifacts,
  enhancerVisionUrls,
  getPlannerResponseSchema,
  type EnhancerContext,
} from '@/lib/prompt-enhancer';
import { ENHANCER_PLAYBOOKS, getEnhancerPlaybookById } from '@/lib/prompt-enhancer-playbooks';
import { briefShotCounts } from '@/lib/sectioned-brief-planner';
import { enhanceSeesReferencePictures } from '../../ugc-mobile/lib/enhance-writers/enhance-writers';

/**
 * Kling 4.5 Preview's playbook (docs/model-api-references/kling-4-5-preview.md, "Prompting"): a
 * director's brief in headed sections, with shots that each run their own seconds, in the shape
 * of the long prompts the owner judged to have made good films (2026-12-17) and of our own clips
 * that kept to their shots (2026-12-26). The scene here is written for this file.
 */

const USER_PROMPT = 'a 15 second 2D anime chase: a courier girl sprints across rooftops at dusk, leaps a gap and lands as she says "special delivery", no background music';

function plan(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    sceneGoal: 'A 2D anime chase, bright and breathless.',
    environment: 'Flat tar rooftops of a dense city at dusk, water tanks and antennas.',
    cameraMovement: 'Mostly handheld at shoulder height, with one wide locked-off shot.',
    audioCue: 'Wind, her footsteps on tar and the city far below, with no background music.',
    pacing: 'Fast cuts that slow for the leap.',
    exclusions: ['no background music'],
    style: 'Clean 2D cel animation with bold outlines and a warm orange palette.',
    lighting: 'Low sun from screen left, long shadows that turn violet toward the end.',
    characters: [{ name: 'MIRA', look: 'A wiry adult courier in a red scarf, cargo trousers and worn sneakers, a parcel under one arm.' }],
    worldRules: ['The gap between the two roofs is the only one she must jump.'],
    geography: 'MIRA runs from screen left to screen right the whole way.',
    sheetPanels: [],
    references: [],
    oneTake: false,
    timed: false,
    constraints: ['MIRA keeps her red scarf in every shot.'],
    shots: [
      { index: 1, seconds: 1.5, actionBeat: 'MIRA bursts into a sprint.', camera: 'Low wide shot from behind.', transition: '', dialogue: '' },
      { index: 2, seconds: 2, actionBeat: 'Her sneakers slap across the tar.', camera: 'Tracking close-up on her feet.', transition: 'hard cut', dialogue: '' },
      { index: 3, seconds: 4.5, actionBeat: 'She leaps the gap, scarf streaming.', camera: 'Wide locked-off profile.', transition: 'match cut on her stride', dialogue: '' },
      { index: 4, seconds: 7, actionBeat: 'She lands in a roll, rises and grins at the lens.', camera: 'Handheld push in to her face.', transition: 'hard cut', dialogue: 'MIRA (breathless): "special delivery"' },
    ],
    ...overrides,
  });
}

function compiled(raw: string, context: EnhancerContext = { duration: 15 }, model = 'kling-4.5-preview', userPrompt = USER_PROMPT) {
  return buildPromptEnhancementArtifacts('video', model, raw, context, userPrompt).compiledPrompt;
}

function shotsWith(seconds: Array<number | null>) {
  return JSON.parse(plan()).shots.map((shot: Record<string, unknown>, index: number) => ({ ...shot, seconds: seconds[index] }));
}

const windowsOf = (prompt: string) => [...prompt.matchAll(/^(\d+(?:\.\d)?)-(\d+(?:\.\d)?)s: /gm)].map((match) => `${match[1]}-${match[2]}`);

describe('Kling 4.5 Preview enhancer playbook', () => {
  it('is its own playbook on the sectioned-brief compiler, taking the creator\'s exclusions', () => {
    const playbook = getEnhancerPlaybookById('kling-4.5-preview');
    expect(playbook?.modelId).toBe('kling-4.5-preview');
    expect(playbook?.compilerProfile).toBe('sectioned-brief');
    expect(playbook?.audioBehavior).toBe('always');
    expect(playbook?.inlineExclusions).toBe(true);
    expect(playbook?.budget.maxChars).toBe(19000);
    expect(buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 15 }, USER_PROMPT)).toContain('350–750 words for a 15-second clip, never more than 750');
    expect(buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 35 }, USER_PROMPT)).toContain('650–1000 words for a 35-second clip, never more than 1000');
  });

  it('writes the brief under its headings, in order, a blank line between sections', () => {
    const prompt = compiled(plan());
    const headings = prompt.split('\n\n').map((section) => section.split('\n')[0]);
    expect(headings).toEqual([
      'SCENE:', 'STYLE:', 'LIGHTING:', 'CHARACTERS:', 'LOCATION:', 'GEOGRAPHY:', 'WORLD RULES:', 'CAMERA:',
      'SHOTS:', 'AUDIO:', 'CONSTRAINTS:',
    ]);
    expect(prompt).toContain('CHARACTERS:\nMIRA: A wiry adult courier');
    expect(prompt).toContain('SCENE:\nA 2D anime chase, bright and breathless. Fast cuts that slow for the leap.');
  });

  it('leaves out a section the plan has nothing for', () => {
    const prompt = compiled(plan({ lighting: '', worldRules: [], geography: '' }));
    expect(prompt).not.toMatch(/^(?:LIGHTING|WORLD RULES|GEOGRAPHY|REFERENCES|SHEET MAP):/m);
  });

  it('gives each shot the window of its own seconds', () => {
    expect(windowsOf(compiled(plan()))).toEqual(['0-1.5', '1.5-3.5', '3.5-8', '8-15']);
  });

  it('scales the planned seconds to the clip, and fills a shot given none', () => {
    // 2 + 2 + 2 + 2 seconds for a 12-second clip: each shot a quarter of it.
    expect(windowsOf(compiled(plan({ shots: shotsWith([2, 2, 2, 2]) }), { duration: 12 }))).toEqual(['0-3', '3-6', '6-9', '9-12']);
    // A shot with no seconds gets the others' average.
    expect(windowsOf(compiled(plan({ shots: shotsWith([2, null, 2, 4]) }), { duration: 10 }))).toEqual(['0-1.9', '1.9-4.4', '4.4-6.3', '6.3-10']);
  });

  it('cuts to a tenth of a second, and keeps every shot a fifth at least', () => {
    // An impact drawing of 0.3 seconds was rounded up to half a second until 2026-12-26.
    expect(windowsOf(compiled(plan({ shots: shotsWith([1.3, 0.3, 2.4, 6]) }), { duration: 10 }))).toEqual(['0-1.3', '1.3-1.6', '1.6-4', '4-10']);
    expect(windowsOf(compiled(plan({ shots: shotsWith([0.1, 0.1, 0.1, 9.7]) }), { duration: 10 }))).toEqual(['0-0.2', '0.2-0.4', '0.4-0.6', '0.6-10']);
  });

  it('holds an impact drawing to under half a second, and gives its time to the others', () => {
    // Live, 2026-12-26: "Black impact frame; a white slash …" came back at 2.6 seconds.
    const shots = shotsWith([3, 3, 3, 3]);
    shots[1] = { ...shots[1], actionBeat: 'Black impact frame; a white slash cuts through cloth.' };
    const [, impact] = windowsOf(compiled(plan({ shots }), { duration: 12 }));
    const [start, end] = impact.split('-').map(Number);
    expect(end - start).toBeLessThanOrEqual(0.6);
  });

  it('gives a shot the seconds its line needs, out of the shots with none', () => {
    // Eleven words in one second would be cut off; the voice starts late and says 2 to 3 a second.
    const shots = shotsWith([5, 5, 1, 4]);
    shots[2] = { ...shots[2], dialogue: 'MIRA: "I told you I would be here before the rain did"' };
    shots[3] = { ...shots[3], dialogue: '' };
    const spoken = (userPrompt: string) => {
      const window = windowsOf(compiled(plan({ shots }), { duration: 15 }, 'kling-4.5-preview', userPrompt))[2];
      const [start, end] = window.split('-').map(Number);
      return end - start;
    };
    expect(spoken('a courier runs and says "I told you I would be here before the rain did"')).toBeGreaterThan(4.5);
    // A decade beside the clip's own length is no timing.
    expect(spoken('a 15 second 1980s kitchen film, she says "I told you I would be here before the rain did"')).toBeGreaterThan(4.5);
    // Timings the creator wrote are kept.
    expect(spoken('0-5s: a courier runs. 5-10s: she jumps. 10-11s: "I told you I would be here before the rain did"')).toBeCloseTo(1);
  });

  it('counts the words of a script whose vowel signs are marks, and of one with no spaces', () => {
    // Split at each vowel sign, seven Malayalam words were counted as more than twenty: a line of
    // 3.4 seconds took 8.6 of the 10 (review of #1215).
    const secondsOf = (line: string) => {
      const shots = shotsWith([1, 4, 5]).slice(0, 3);
      shots[0] = { ...shots[0], dialogue: `MIRA: "${line}"` };
      shots[2] = { ...shots[2], dialogue: '' };
      const [start, end] = windowsOf(compiled(plan({ shots }), { duration: 10 }, 'kling-4.5-preview', 'she speaks'))[0].split('-').map(Number);
      return end - start;
    };
    expect(secondsOf('ഞാൻ ഇന്ന് രാവിലെ നിന്നെ കാണാൻ ഇവിടെ വന്നു')).toBeCloseTo(3.4, 1);
    expect(secondsOf('मैं आज सुबह तुमसे मिलने यहाँ आया')).toBeCloseTo(3.4, 1);
    // Thai has no spaces: read as one word, its line would be cut off.
    const thai = secondsOf('ฉันมาที่นี่เพื่อพบคุณเมื่อเช้านี้');
    expect(thai).toBeGreaterThan(2);
    expect(thai).toBeLessThan(6);
  });

  it('keeps the timings a creator wrote, in each way of writing one', () => {
    const shots = shotsWith([1, 3, 6]).slice(0, 3);
    shots[0] = { ...shots[0], actionBeat: 'Impact frame, a white slash on black.' };
    shots[2] = { ...shots[2], dialogue: '' };
    const windows = (userPrompt: string) => windowsOf(compiled(plan({ shots }), { duration: 10 }, 'kling-4.5-preview', userPrompt));
    for (const timed of [
      '[0-1] impact frame, [1-4] she runs, [4-10] she jumps',
      '(0–1) impact frame, (1–4) she runs, (4–10) she jumps',
      '0-1: impact frame\n1-4: she runs\n4-10: she jumps',
      '0:00 to 0:01 impact frame, 0:01 to 0:04 she runs, then she jumps',
      'open on an impact frame held for 1 second, then she runs and jumps',
      '[0:00] impact frame [0:01] she runs [0:04] she jumps',
      '0:00 impact frame, 0:01 she runs, 0:04 she jumps',
      '0s: impact frame, 1s: she runs, 4s: she jumps',
      '0-1 impact frame\n1-4 she runs\n4-10 she jumps',
      'Shot 1, 0-1, impact frame. Shot 2, 1-4, she runs. Shot 3, 4-10, she jumps',
      'an impact frame for one second, she runs for three seconds, then she jumps',
      'an impact frame held for a second, then she runs and jumps',
    ]) {
      expect(windows(timed), timed).toEqual(['0-1', '1-4', '4-10']);
    }
    // The clip's own length, however often, a shape and a decade are no shot's timing.
    for (const untimed of ['a 10 second 9:16 chase, 10s, with an impact frame', 'a 1980s chase with an impact frame', 'two people (16-9) chase, impact frame']) {
      expect(windows(untimed)[0], untimed).toBe('0-0.4');
    }
  });

  it('numbers the shots without seconds where the clip\'s length is unknown and a shot has none', () => {
    const prompt = compiled(plan({ shots: shotsWith([1.5, null, 4.5, 7]) }), {});
    expect(windowsOf(prompt)).toEqual([]);
    expect(prompt).toMatch(/^Shot 1: /m);
    expect(prompt).toMatch(/^Shot 4: /m);
    // Where every shot has its seconds, they are the clip.
    expect(windowsOf(compiled(plan(), {}))).toEqual(['0-1.5', '1.5-3.5', '3.5-8', '8-15']);
  });

  it('opens each shot on its camera and names only a cut that is not a plain hard cut', () => {
    const prompt = compiled(plan());
    expect(prompt).toMatch(/^0-1\.5s: Low wide shot from behind\. MIRA bursts into a sprint\.$/m);
    expect(prompt).toMatch(/^1\.5-3\.5s: Tracking close-up on her feet\. /m);
    expect(prompt).toMatch(/^3\.5-8s: Match cut on her stride\. Wide locked-off profile\. /m);
    expect(prompt).toContain('Each time stamp starts a new shot, on a hard cut unless the shot names another transition.');
    expect(prompt).not.toMatch(/\bHard cut\./);
  });

  it('keeps one length the creator gave to the shot that has it, and still gives another shot\'s line its time', () => {
    const shots = shotsWith([2, 1, 7]).slice(0, 3);
    shots[1] = { ...shots[1], dialogue: 'MIRA: "I told you I would be here before the rain did"' };
    shots[2] = { ...shots[2], dialogue: '' };
    const windows = windowsOf(compiled(plan({ shots }), { duration: 10 }, 'kling-4.5-preview', 'she waits for 2 seconds, then says "I told you I would be here before the rain did"'));
    const [start, end] = windows[1].split('-').map(Number);
    expect(windows[0]).toBe('0-2');
    expect(end - start).toBeGreaterThan(4.5);
  });

  it('reads no timing in words that time no shot of the plan', () => {
    // Each of these took the time away from the line of the first shot (second review of #1215).
    const line = 'MIRA: "This serum dries in seconds and leaves nothing on your skin at all"';
    const first = (userPrompt: string) => {
      const shots = shotsWith([2, 4, 4]).slice(0, 3).map((shot: Record<string, unknown>, index: number) => ({ ...shot, dialogue: index === 0 ? line : '' }));
      const [start, end] = windowsOf(compiled(plan({ shots }), { duration: 10 }, 'kling-4.5-preview', userPrompt))[0].split('-').map(Number);
      return end - start;
    };
    for (const untimed of [
      'a woman holds a serum and says it',
      'a woman (25-35) holds a serum and says it',
      'ages 25-30: a woman talks',
      'Shots 1-3: locked camera, she talks',
      'she says "it dries in 5 to 10 seconds flat"',
      'she says "it dries in 2 seconds"',
      'an 80s/90s look, she talks',
      'a woman in her 20s talks for a 10 second ad',
      '2-6 kids run past while she talks',
      'chapter 2-6: she talks',
    ]) {
      expect(first(untimed), untimed).toBeGreaterThan(4.5);
    }
    expect(first('0-2s: she talks. 2-6s: the bottle. 6-10s: her smile')).toBe(2);
  });

  it('holds each cut a creator timed, however many shots stand between two of them', () => {
    // Held shot by shot, a stretch the writer split in two was no shot's own, and a line took its
    // time from across the cut (third review of #1215).
    const line = 'MIRA: "I told you I would be here well before the rain did"';
    const cutsOf = (seconds: number[], speaks: number, userPrompt: string, context: EnhancerContext) => {
      const shots = seconds.map((length, index) => ({ index: index + 1, seconds: length, actionBeat: 'She moves.', camera: 'Wide.', transition: '', dialogue: index === speaks ? line : '' }));
      return windowsOf(compiled(plan({ shots, sheetPanels: context.hasStartImage ? ['MIRA', 'the roof'] : [] }), context, 'kling-4.5-preview', userPrompt)).map((window) => Number(window.split('-')[1]));
    };
    const sheet = { duration: 15, hasStartImage: true, frameImageUrls: ['https://cdn.example/sheet.png'] };
    expect(cutsOf([1.5, 1.5, 2, 1, 1.5, 2.5], 3, '0-5s: they clash. 5-10s: she wins and says it', { duration: 10 })[2]).toBe(5);
    const three = cutsOf([1.5, 1.5, 4, 1.5, 1.5], 0, '0-3s she talks, 3-7s the bottle, 7-10s her smile', { duration: 10 });
    expect([three[1], three[2]]).toEqual([3, 7]);
    expect(cutsOf([2, 4, 4], 0, 'she talks. 2-6s: the bottle. her smile', { duration: 10 })).toEqual([2, 6, 10]);
    expect(cutsOf([3, 3, 3], 0, '0-3s, 3-6s, 6-9s', { duration: 10 })).toEqual([3, 6, 10]);
    expect(cutsOf([2, 3, 5], 1, '[0:00] she looks [0:05] she runs', { duration: 10 })[1]).toBe(5);
    // Behind a picture sheet's second too, in each way of timing, and where the writer took it out itself.
    expect(cutsOf([5, 5, 5], 1, '5s run, 5s jump, 5s land', sheet)).toEqual([5, 10, 15]);
    expect(cutsOf([3, 7, 5], 0, 'she runs for 3 seconds, jumps for 7 seconds, lands for 5 seconds', sheet)).toEqual([3, 10, 15]);
    expect(cutsOf([6, 9], 0, '0s: she runs. 6s: she lands', sheet)).toEqual([6, 15]);
    expect(cutsOf([4, 5, 5], 1, '0-5s she runs, 5-10s she jumps, 10-15s she lands', sheet)).toEqual([5, 10, 15]);
    expect(cutsOf([5, 5, 5], 1, 'three shots, 5 seconds each', sheet)).toEqual([5, 10, 15]);
    // A list of starts in seconds, whatever stands after each time, with a line and behind a sheet.
    for (const list of ['0s - wide\n4s - she talks\n7s - her smile', '0s wide, 4s she talks, 7s her smile', 'after 4 seconds she talks, 7 seconds in she smiles', '0s - wide\n4s - she talks for 2 seconds\n7s - her smile']) {
      expect(cutsOf([4, 3, 3], 1, list, { duration: 10 }), list).toEqual([4, 7, 10]);
    }
    expect(cutsOf([3, 6, 6], -1, '0s - run\n3s - jump\n9s - land', sheet)).toEqual([3, 9, 15]);
    const split = cutsOf([1.5, 2.5, 3, 3], 2, '0s - wide\n4s - she talks\n7s - her smile', { duration: 10 });
    expect([split[1], split[2]]).toEqual([4, 7]);
    // Lengths that fill the clip time its cuts too, where the writer made two shots of one.
    expect(cutsOf([1.5, 1.5, 2, 1, 1.5, 2.5], 3, 'they clash for 5 seconds, then for 5 seconds she wins and says it', { duration: 10 })[2]).toBe(5);
    // Two lengths alike are no list of starts, though the first is also where a cut is: each shot runs its own.
    expect(cutsOf([3, 3, 9], -1, 'her face for 3 seconds, then 3 seconds of running, then she lands', sheet)).toEqual([4, 7, 15]);
    // Lengths that do not fill it are scaled to it, and a range the plan did not keep holds nothing.
    expect(cutsOf([2, 2, 2, 2], -1, 'four shots, 2 seconds each', { duration: 12 })).toEqual([3, 6, 9, 12]);
    expect(cutsOf([2, 4, 4], 0, 'she talks. 2-5s: the bottle. her smile', { duration: 10 })[0]).toBeGreaterThan(4.5);
    // A cut with no room for the shots before it is let go, and the later ones still hold.
    const crowded = cutsOf([1, 4, 10], -1, '0-1s flash, 1-5s she runs, 5-15s she lands', sheet);
    expect(crowded[0]).toBeGreaterThan(1.1);
    expect(crowded.slice(1)).toEqual([5, 15]);
  });

  it('holds a creator\'s cuts however the list of shots is written', () => {
    // Three reviews of #1215 each found one more way of writing a list that lost its cuts. A cut held
    // that nobody asked for is what the brief did before; one lost is a step back.
    const starts = (a: number, b: number): string[] => [
      `0s - wide\n${a}s - she talks\n${b}s - her smile`, `0s → wide, ${a}s → she talks, ${b}s → her smile`, `0s | wide | ${a}s | she talks | ${b}s | her smile`,
      `**0s** wide **${a}s** she talks **${b}s** her smile`, `starts wide, from ${a}s she talks, until ${b}s, then her smile`, `cuts at ${a} and ${b} seconds`,
      `the ${a} second mark: she talks, the ${b} second mark: her smile`, `wide from second 0 to second ${a}, she talks to second ${b}, her smile to the end`,
      `T+0 wide, T+${a} she talks, T+${b} her smile, in seconds; hold 1 second of black after`, `after ${a} seconds she talks for 2 seconds, after ${b} seconds she smiles`,
    ];
    const lengths = (a: number, b: number, c: number): string[] => [
      `Shot 1 - ${a}s - wide\nShot 2 - ${b}s - she talks\nShot 3 - ${c}s - her smile`, `Scene 1 — ${a} sec — wide. Scene 2 — ${b} sec — she talks. Scene 3 — ${c} sec — smile`,
      `1 - ${a}s wide\n2 - ${b}s she talks\n3 - ${c}s her smile`, `1. wide (${a}s)\n2. she talks (${b}s)\n3. her smile (${c}s)`, `Shot 1 (${a}s): wide. Shot 2 (${b}s): she talks. Shot 3 (${c}s): her smile`,
      `Shot 1 – ${a} seconds, wide; Shot 2 – ${b} seconds, she talks; Shot 3 – ${c} seconds, her smile`, `S1 ${a}s wide / S2 ${b}s she talks / S3 ${c}s smile`,
      `wide for ${a}, she talks for ${b}, her smile for ${c} seconds`, `shot lengths: ${a}, ${b}, ${c} seconds`, `[Shot 1: ${a}s] wide [Shot 2: ${b}s] she talks [Shot 3: ${c}s] smile`,
    ];
    const line = 'MIRA: "I told you I would be here well before the rain did"';
    const cuts = (seconds: number[], userPrompt: string, context: EnhancerContext) => {
      const shots = seconds.map((length, index) => ({ index: index + 1, seconds: length, actionBeat: 'She moves.', camera: 'Wide.', transition: '', dialogue: index === 1 && !context.hasStartImage ? line : '' }));
      return windowsOf(compiled(plan({ shots, sheetPanels: context.hasStartImage ? ['MIRA', 'the roof'] : [] }), context, 'kling-4.5-preview', userPrompt)).map((window) => Number(window.split('-')[1]));
    };
    for (const list of [...starts(4, 7), ...lengths(4, 3, 3)]) expect(cuts([4, 3, 3], list, { duration: 10 }), list).toEqual([4, 7, 10]);
    const sheet = { duration: 15, hasStartImage: true, frameImageUrls: ['https://cdn.example/sheet.png'] };
    for (const list of [...starts(3, 9), ...lengths(3, 6, 6)]) expect(cuts([3, 6, 6], list, sheet), list).toEqual([3, 9, 15]);
    // Numbers alone time nothing: the line still gets the time it needs.
    expect(cuts([4, 3, 3], '4 friends, 3 dogs and 3 cats; she talks', { duration: 10 })[1]).toBeGreaterThan(7.5);
  });

  it('leaves the timings alone where the writer says the creator timed the shots, in any language or format', () => {
    // A list in JSON or in another language lost its cuts to a rule that looked for an English word for
    // seconds (sixth review of #1215). The writer reads them all, so its plan says so.
    const shots = shotsWith([1, 3, 6]).slice(0, 3);
    shots[0] = { ...shots[0], actionBeat: 'Impact frame, a white slash on black.' };
    shots[1] = { ...shots[1], dialogue: 'MIRA: "I told you I would be here well before the rain did"' };
    shots[2] = { ...shots[2], dialogue: '' };
    const windows = (timed: unknown, context: EnhancerContext = { duration: 10 }, extra: Record<string, unknown> = {}) => (
      windowsOf(compiled(plan({ shots, timed, ...extra }), context, 'kling-4.5-preview', 'Toma uno, cuatro segundos'))
    );
    expect(windows(true)).toEqual(['0-1', '1-4', '4-10']);
    expect(windows(false)[0]).toBe('0-0.3');
    expect(windows(undefined)[0]).toBe('0-0.3');
    // Behind a sheet its second comes out of the first shot, and timings that do not fill the clip are scaled as they are.
    const sheet = { duration: 15, hasStartImage: true, frameImageUrls: ['https://cdn.example/sheet.png'] };
    expect(windows(true, sheet, { sheetPanels: ['MIRA', 'the roof'], shots: shotsWith([3, 6, 6]).slice(0, 3) })).toEqual(['1-3', '3-9', '9-15']);
    expect(windows(true, { duration: 20 })).toEqual(['0-2', '2-8', '8-20']);
    const short = [3, 1, 1].map((seconds, index) => ({ ...shots[index], seconds, actionBeat: 'She moves.' }));
    expect(windows(true, { duration: 10 }, { shots: short })).toEqual(['0-6', '6-8', '8-10']);
    expect(windows(false, { duration: 10 }, { shots: short })).not.toEqual(['0-6', '6-8', '8-10']);
    expect(getPlannerResponseSchema('kling-4.5-preview')).toMatchObject({ required: expect.arrayContaining(['timed']), properties: { timed: { type: 'boolean' } } });
    expect(buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 15 }, 'a fight')).toContain('- timed is true only when the creator gave the shots their own times or lengths');
  });

  it('reads a time in quotes, which is no line', () => {
    const shots = [4, 3, 3].map((seconds, index) => ({ index: index + 1, seconds, actionBeat: 'She moves.', camera: 'Wide.', transition: '', dialogue: index === 1 ? 'MIRA: "I told you I would be here well before the rain did"' : '' }));
    const json = '{"shots":[{"duration":"4s","action":"wide of the street"},{"duration":"3 seconds","action":"she talks"},{"duration":"3s","action":"her smile"}]}';
    expect(windowsOf(compiled(plan({ shots }), { duration: 10 }, 'kling-4.5-preview', json))).toEqual(['0-4', '4-7', '7-10']);
  });

  it('reads half a second', () => {
    const shots = shotsWith([0.5, 3.5, 6]).slice(0, 3);
    shots[0] = { ...shots[0], actionBeat: 'Impact frame, a white slash on black.' };
    shots[2] = { ...shots[2], dialogue: '' };
    expect(windowsOf(compiled(plan({ shots }), { duration: 10 }, 'kling-4.5-preview', 'an impact frame for half a second, then she runs'))[0]).toBe('0-0.5');
  });

  it('gives one stated length to the shot it can be, not to the one whose line needs more', () => {
    const shots = shotsWith([3, 3, 4]).slice(0, 3).map((shot: Record<string, unknown>, index: number) => (
      { ...shot, dialogue: index === 1 ? 'MIRA: "I told you I would be here well before the rain did"' : '' }
    ));
    const windows = windowsOf(compiled(plan({ shots }), { duration: 10 }, 'kling-4.5-preview', 'hold on her face for 3 seconds, then she says it'));
    const [start, end] = windows[1].split('-').map(Number);
    expect(windows[0]).toBe('0-3');
    expect(end - start).toBeGreaterThan(4.5);
    // Every shot that long, where the creator says so.
    expect(windowsOf(compiled(plan({ shots: shots.map((shot: Record<string, unknown>) => ({ ...shot, seconds: 3 })) }), { duration: 9 }, 'kling-4.5-preview', 'three shots, 3 seconds each'))).toEqual(['0-3', '3-6', '6-9']);
  });

  it('reads a long prompt in one pass', () => {
    // A digit and 100,000 spaces held the server for over ten seconds.
    for (const long of [`1${' '.repeat(100_000)}x`, '1'.repeat(40_000), '1 '.repeat(20_000), `(${'\n'.repeat(100_000)}1`, '1-'.repeat(20_000), '0:01 '.repeat(8_000), '3-4 '.repeat(25_000), '3.17s '.repeat(20_000)]) {
      const started = performance.now();
      compiled(plan(), { duration: 15 }, 'kling-4.5-preview', long);
      expect(performance.now() - started, long.slice(0, 6)).toBeLessThan(2000);
    }
  });

  it('keeps what a hard cut lands on, unless its shots already say it', () => {
    const cutOn = (transition: string) => {
      const shots = shotsWith([1.5, 2, 4.5, 7]);
      shots[1] = { ...shots[1], transition };
      return compiled(plan({ shots }));
    };
    expect(cutOn('hard cut on the gunshot')).toMatch(/^1\.5-3\.5s: Hard cut on the gunshot\. Tracking close-up/m);
    expect(cutOn('hard cut on the sprint')).toMatch(/^1\.5-3\.5s: Tracking close-up/m);
    expect(cutOn('straight cut')).toMatch(/^1\.5-3\.5s: Tracking close-up/m);
    // Words of it found apart tell something else: "slap … tar" and "Low wide shot".
    expect(cutOn('hard cut on the low slap')).toMatch(/^1\.5-3\.5s: Hard cut on the low slap\./m);
  });

  it('speaks the creator\'s line once, in its shot, and closes on what to leave out', () => {
    const prompt = compiled(plan());
    expect(prompt.match(/special delivery/gi)).toHaveLength(1);
    expect(prompt).toMatch(/^8-15s: .*MIRA \(breathless\): "special delivery"/m);
    // The sound already says "with no background music" (review of #1104, finding 3).
    expect(prompt.match(/no background music/gi)).toHaveLength(1);
    expect(prompt.split('\n').at(-1)).toBe('No subtitles, no watermark.');
  });

  it('writes a line no shot holds under the sound', () => {
    const shots = JSON.parse(plan()).shots.map((shot: Record<string, unknown>) => ({ ...shot, dialogue: '' }));
    const prompt = compiled(plan({ shots, dialogue: 'MIRA (breathless): "special delivery"' }));
    expect(prompt.match(/special delivery/gi)).toHaveLength(1);
    expect(prompt).toMatch(/^AUDIO:\nMIRA \(breathless\): "special delivery"/m);
  });

  it('writes each of the planner\'s constraints once', () => {
    const prompt = compiled(plan({ constraints: ['MIRA keeps her red scarf in every shot.', 'mira keeps her red scarf in every shot'] }));
    expect(prompt.match(/MIRA keeps her red scarf in every shot\./g)).toHaveLength(1);
  });

  it('says a line right after its shot\'s camera, before what happens in it', () => {
    // The model speaks first in a shot whatever the text says; a line written last was cut off.
    expect(compiled(plan())).toMatch(/^8-15s: Handheld push in to her face\. MIRA \(breathless\): "special delivery"\. She lands in a roll/m);
  });

  it('calls a character by one name in every shot', () => {
    // Live, 2026-12-26: a fighter named THE RONIN was "the ronin" in the shots.
    const shots = shotsWith([1.5, 2, 4.5, 7]);
    shots[0] = { ...shots[0], actionBeat: 'the ronin turns; the ronin\'s cleaver drags.' };
    const prompt = compiled(plan({ shots, characters: [{ name: 'THE RONIN', look: 'An old swordsman.' }] }));
    expect(prompt).toContain('THE RONIN turns; THE RONIN\'s cleaver drags.');
    // A name with no article may be a plain word: "She lands in a roll, rises" is no ROSE.
    expect(compiled(plan({ characters: [{ name: 'ROLL', look: 'A courier.' }] }))).toContain('lands in a roll');
  });

  it('leaves the words inside quotes as they were written', () => {
    const shots = shotsWith([1.5, 2, 4.5, 7]);
    shots[0] = { ...shots[0], actionBeat: 'The courier runs past a sign that reads "The courier is late" and the courier\'s bag swings.' };
    shots[1] = { ...shots[1], dialogue: 'THE COURIER: "Nobody stops the courier"' };
    const prompt = compiled(plan({ shots, characters: [{ name: 'THE COURIER', look: 'A wiry adult in a red scarf.' }] }));
    expect(prompt).toContain('THE COURIER runs past a sign that reads "The courier is late" and THE COURIER\'s bag swings.');
    expect(prompt).toContain('THE COURIER: "Nobody stops the courier"');
  });

  it('writes one take as one continuous shot', () => {
    const shots = [{ index: 1, seconds: 5, actionBeat: 'MIRA walks to the roof edge and looks down.', camera: 'Slow orbit at waist height.', transition: '', dialogue: '' }];
    const prompt = compiled(plan({ shots }), { duration: 5 }, 'kling-4.5-preview', 'a courier girl walks to a roof edge at dusk');
    expect(windowsOf(prompt)).toEqual(['0-5']);
    expect(prompt).toContain('One continuous shot, no cuts.');
  });

  it('times the beats of one unbroken take, with no cuts among them', () => {
    const prompt = compiled(plan({ oneTake: true }));
    expect(prompt).toContain('SHOTS:\nOne continuous shot, no cuts: the times below are beats of the same move.\n0-1.5s: ');
    expect(windowsOf(prompt)).toEqual(['0-1.5', '1.5-3.5', '3.5-8', '8-15']);
    expect(prompt).not.toMatch(/hard cut|match cut/i);
  });

  it('drops a heading the planner copied from the creator\'s brief, and a name its look repeats', () => {
    const prompt = compiled(plan({
      style: 'STYLE: Clean 2D cel animation.',
      characters: [{ name: 'MIRA', look: 'MIRA: a wiry courier in a red scarf.' }],
    }));
    expect(prompt).toContain('STYLE:\nClean 2D cel animation.');
    expect(prompt).toContain('CHARACTERS:\nMIRA: A wiry courier in a red scarf.');
  });

  it('passes the safeguards unchanged, every section and line break kept', () => {
    // Review of #1107, finding 10: comparing the first section alone let a flattened brief pass.
    const raw = compiled(plan());
    const { enhancedPrompt } = applyPromptEnhancementSafeguardsWithMetadata(USER_PROMPT, raw, { duration: 15 }, 'kling-4.5-preview');
    expect(enhancedPrompt).toBe(raw);
  });

  // Review of #1107: findings 1 to 7, each first reproduced here.
  const withTransitions = (transitions: string[]) => JSON.parse(plan()).shots
    .map((shot: Record<string, unknown>, index: number) => ({ ...shot, transition: transitions[index] }));

  it('writes no cut after the last shot', () => {
    const prompt = compiled(plan({ shots: withTransitions(['hard cut', 'hard cut', 'hard cut', 'hard cut']) }));
    expect(prompt).not.toMatch(/\bHard cut\b/);
    expect(prompt).toMatch(/^8-15s: .*grins at the lens\.$/m);
  });

  it('writes a named cut on the shot it cuts into, as the planner is told', () => {
    const prompt = compiled(plan({ shots: withTransitions(['', 'match cut on her stride', 'hard cut', '']) }));
    expect(prompt).toMatch(/^1\.5-3\.5s: Match cut on her stride\. Tracking close-up/m);
    expect(prompt.match(/Match cut/g)).toHaveLength(1);
  });

  it('still ends on a fade the last shot names', () => {
    const prompt = compiled(plan({ shots: withTransitions(['', '', 'match cut on her stride', 'fade to black']) }));
    expect(prompt).toMatch(/^8-15s: .*Fade to black\.$/m);
    expect(prompt).toMatch(/^3\.5-8s: Match cut on her stride\./m);
  });

  it('speaks every shot\'s line once, even where the sound repeats a second one', () => {
    const shots = JSON.parse(plan()).shots.map((shot: Record<string, unknown>, index: number) => (
      index === 2 ? { ...shot, dialogue: 'KAI (calling): "right behind you"' } : shot
    ));
    const prompt = compiled(plan({
      shots,
      audioCue: 'Wind and footsteps on tar. KAI shouts "right behind you" across the roofs. No background music.',
    }), { duration: 15 }, 'kling-4.5-preview', `${USER_PROMPT}, her friend Kai calls "right behind you"`);
    expect(prompt.match(/right behind you/gi)).toHaveLength(1);
    expect(prompt.match(/special delivery/gi)).toHaveLength(1);
    expect(prompt).toContain('AUDIO:\nWind and footsteps on tar.');
  });

  it('holds a brief over the cap to it without losing its layout, its shots\' lines, its sound or its rules', () => {
    // Review of #1107, finding 4: the trim flattened the brief and cut AUDIO and CONSTRAINTS.
    const long = (words: string) => Array.from({ length: 90 }, (_, index) => `${words} beat ${index + 1} of the scene unfolds in detail.`).join(' ');
    const shots = JSON.parse(plan()).shots.map((shot: Record<string, unknown>) => ({ ...shot, actionBeat: `${shot.actionBeat} ${long('The action continues as')}` }));
    const prompt = compiled(plan({
      shots,
      cameraMovement: `Mostly handheld at shoulder height. ${long('Camera note')}`,
      style: `Clean 2D cel animation. ${long('Style note')}`,
    }));
    expect(prompt.length).toBeLessThanOrEqual(19000);
    const headings = prompt.split('\n\n').map((section) => section.split('\n')[0]);
    expect(headings).toEqual(expect.arrayContaining(['STYLE:', 'SHOTS:', 'CAMERA:', 'AUDIO:', 'CONSTRAINTS:']));
    expect(windowsOf(prompt)).toEqual(['0-1.5', '1.5-3.5', '3.5-8', '8-15']);
    expect(prompt.match(/special delivery/gi)).toHaveLength(1);
    expect(prompt).toContain('AUDIO:\nWind, her footsteps on tar and the city far below, with no background music.');
    expect(prompt.split('\n').at(-1)).toBe('No subtitles, no watermark.');
  });

  it('keeps the music the creator asked for when the plan\'s sound says none', () => {
    const prompt = compiled(plan({ audioCue: '' }), { duration: 15 }, 'kling-4.5-preview', 'a courier girl sprints across rooftops at dusk, gentle piano score');
    expect(prompt).toMatch(/^AUDIO:\n.*gentle piano score/im);
    expect(prompt).not.toMatch(/no music/i);
  });

  it('opens a section on a capital where a copied heading was dropped', () => {
    expect(compiled(plan({ lighting: 'Light: low sun from screen left.' }))).toContain('LIGHTING:\nLow sun from screen left.');
  });

  it('asks the planner for every section and each shot\'s seconds, in a strict schema', () => {
    const system = buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 15 }, USER_PROMPT);
    expect(system).toContain('"characters":[{"name":"","look":""}]');
    expect(system).toContain('"shots":[{"index":1,"seconds":0,');
    expect(system).toContain('together they fill the 15 seconds');

    // Terra's strict schema: every object closes its properties and requires each of them.
    const strict = (schema: Record<string, unknown>): void => {
      if (schema.type === 'object') {
        expect(schema.additionalProperties).toBe(false);
        expect([...(schema.required as string[])].sort()).toEqual(Object.keys(schema.properties as object).sort());
        Object.values(schema.properties as Record<string, Record<string, unknown>>).forEach(strict);
      }
      if (schema.type === 'array') strict(schema.items as Record<string, unknown>);
    };
    const schema = getPlannerResponseSchema('kling-4.5-preview') as Record<string, unknown>;
    strict(schema);
    expect(schema.required).toEqual(expect.arrayContaining(['style', 'characters', 'references', 'sheetPanels', 'oneTake', 'exclusions']));
    expect((schema.properties as { shots: { items: { required: string[] } } }).shots.items.required).toEqual(expect.arrayContaining(['seconds', 'dialogue']));
  });

  it('asks no other model for the brief\'s fields', () => {
    for (const model of ['kling-4.0', 'veo-3.1', 'minimax-h3']) {
      expect(buildEnhancerSystemPrompt('video', model, { duration: 10 }, 'a dog runs')).not.toContain('"sheetPanels"');
      expect((getPlannerResponseSchema(model) as { required: string[] }).required).not.toContain('style');
    }
  });

  it('leaves MiniMax H3\'s runs from a frame on the timeline, with no leave-out line', () => {
    const prompt = compiled(plan(), { duration: 15, sound: true, hasStartImage: true }, 'minimax-h3');
    expect(prompt).toMatch(/^0-4s: /m);
    expect(prompt).not.toMatch(/no watermark/i);
    expect(prompt).not.toMatch(/^SHOTS:/m);
  });
});

// What the writer of a brief is told, since 2026-12-26 in an ask of its own.
describe('Kling 4.5 Preview planner ask', () => {
  const DUEL = 'a 45 second anime duel between a ronin and a kunoichi, both call their attacks in Japanese';
  const system = (context: EnhancerContext) => buildEnhancerSystemPrompt('video', 'kling-4.5-preview', context, DUEL);

  it('leaves out the shared video rules that ask for the opposite of a brief', () => {
    // With them, a fight came back at 3 shots for each 10 seconds; without, at 6 to 7 (live, 2026-12-26).
    const rules = system({ duration: 15 });
    for (const shared of ['Avoid shot-list phrasing', 'one clear scene', 'grounded in one scene', 'instead of inventing it', 'coffee frother']) {
      expect(rules).not.toContain(shared);
    }
  });

  it('asks for about twice the shots in action, and never more than the clip has seconds for', () => {
    expect(system({ duration: 15 })).toContain('a fight, chase, sport or fast comedy has 8 to 11 shots; a drama, product, portrait or mood piece 3 to 5 shots');
    for (let duration = 3; duration <= 45; duration += 1) {
      const { action, calm } = briefShotCounts(duration);
      expect(action[0]).toBeGreaterThanOrEqual(1);
      expect(action[1]).toBeGreaterThanOrEqual(action[0]);
      // The densest cut still leaves a shot 1.25 seconds on average.
      expect(duration / action[1]).toBeGreaterThanOrEqual(1.25);
      expect(calm[1]).toBeLessThanOrEqual(action[1]);
    }
  });

  it('teaches a picture in every shot, blows that are answered, and light with a job', () => {
    const rules = system({ duration: 15 });
    expect(rules).toContain('write every shot as a picture someone could draw');
    expect(rules).toContain('Jump the scale at every cut');
    expect(rules).toContain('Every blow is answered');
    expect(rules).toContain('In a fight both bodies move at once');
    expect(rules).toContain('never ask for every face to be lit');
    expect(rules).toContain('A product shot or a mood piece needs no turn');
  });

  it('gives a picture depth and a slant, and a fight a camera that takes part', () => {
    // Nine writers in ten locked every shot of a fight when asked to lock "about half" (2026-12-26).
    const rules = system({ duration: 15 });
    expect(rules).toContain('blurred close to the lens at one edge');
    expect(rules).toContain('In a fight or a chase no more than half of the shots are locked');
    expect(rules).toContain('late-2000s TV anime');
  });

  it('keeps the floor-level ultra-wide view to action, and a line on the face that says it', () => {
    // Asked of every film, it put the punchline of a talk at a tea stall on the floor (2026-12-27).
    const rules = system({ duration: 15 });
    expect(rules).toContain('An action film of five shots or more has');
    expect(rules).toContain("a line is spoken with the speaker's face in view");
  });

  it('names places only where the story has more than one', () => {
    expect(system({ duration: 15 })).toContain('with one place no shot names it');
  });

  it('keeps out what the model refuses: franchise names, minors in action, gore', () => {
    const rules = system({ duration: 15 });
    expect(rules).toContain('gets a descriptive name (THE SWORDSMAN');
    expect(rules).toContain('Everyone in action is an adult');
    expect(rules).toContain('hiragana or katakana');
  });

  it('gives a clip of 30 seconds or more a hard length budget that its shot limits fit in', () => {
    expect(system({ duration: 45 })).toContain('the whole plan stays under 800 words');
    expect(system({ duration: 45 })).toContain('in at most 10 words');
    // 20 shots took the first Fast writer past the 53 seconds a waiting caller has (2026-12-27).
    expect(briefShotCounts(45).action).toEqual([16, 18]);
    expect(system({ duration: 15 })).not.toContain('the whole plan stays under 800 words');
  });

  it('keeps the light touch and the creator\'s intent an Enhance is asked for', () => {
    expect(system({ duration: 10, enhancementLevel: 'faithful' })).toContain('Light-touch mode');
    expect(system({ duration: 10, creativeIntent: 'ugc-ad' })).toContain('creator-led commercial realism');
  });
});

describe('Kling 4.5 Preview start frames and picture sheets', () => {
  const framed: EnhancerContext = { duration: 15, hasStartImage: true, frameImageUrls: ['https://cdn.example/sheet.png'] };
  const PANELS = ['MIRA, whole body', '2: the empty station hall', 'Panel 3: both on the roof, from above'];

  it('asks whether an attached frame is one picture or a sheet of several', () => {
    const system = buildEnhancerSystemPrompt('video', 'kling-4.5-preview', framed, 'they fight');
    expect(system).toContain('1 is the start frame');
    expect(system).toContain('fill sheetPanels');
    expect(system).toContain('If it is one picture, sheetPanels stays empty');
    expect(buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 15 }, 'they fight')).toContain('No start frame opens this clip');
  });

  it('has a writer that cannot see the frame guess nothing about it', () => {
    const system = buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 15, hasStartImage: true }, 'they fight');
    expect(system).toContain('you cannot see it: never guess what it shows');
    expect(system).not.toContain('fill sheetPanels');
    // Live, 2026-12-26: asked for a recipe of the look, it wrote "Live action" for a drawn frame.
    expect(system).toContain('not even whether the film is drawn or live action');
    expect(system).not.toContain('a recipe in 40 to 70 words');
    expect(buildEnhancerSystemPrompt('video', 'kling-4.5-preview', framed, 'they fight')).toContain('a recipe in 40 to 70 words');
  });

  it('holds a sheet for a second, cuts away from it, and maps its panels', () => {
    const prompt = compiled(plan({ sheetPanels: PANELS }), framed);
    expect(prompt.startsWith('THE FIRST FRAME IS A REFERENCE SHEET, NOT A SHOT OF THE FILM. Hold it completely still for 1 second')).toBe(true);
    expect(prompt).toContain('SHEET MAP:\n1 = MIRA, whole body; 2 = the empty station hall; 3 = both on the roof, from above.\n');
    // The film's own shots share out what is left of the clip.
    const windows = windowsOf(prompt);
    expect(windows[0].startsWith('1-')).toBe(true);
    expect(windows.at(-1)?.endsWith('-15')).toBe(true);
  });

  it('takes the sheet\'s second out of the first shot where the creator timed the shots', () => {
    const windows = (seconds: number[], userPrompt: string) => (
      windowsOf(compiled(plan({ sheetPanels: PANELS, shots: shotsWith([...seconds, null]).slice(0, seconds.length) }), framed, 'kling-4.5-preview', userPrompt))
    );
    const timed = '0-5s she runs, 5-10s she jumps, 10-15s she lands';
    expect(windows([5, 5, 5], timed)).toEqual(['1-5', '5-10', '10-15']);
    // A planner that left the second out itself is not charged it twice.
    expect(windows([4, 5, 5], timed)).toEqual(['1-5', '5-10', '10-15']);
    expect(windows([5, 5, 5], 'she runs, jumps and lands')).toEqual(['1-5.7', '5.7-10.3', '10.3-15']);
  });

  it('does not call the one frame it was sent the start frame where the run has two', () => {
    // A client leaves out a frame that is not uploaded, and says nothing of which.
    const system = buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 15, hasStartImage: true, hasEndImage: true, frameImageUrls: ['https://cdn.example/end.png'] }, 'they fight');
    expect(system).not.toMatch(/1 is the start frame[.;]/);
    expect(system).toContain('1 is the start frame or the end frame, which of the two is not known');
    expect(system).toContain('you cannot see it: never guess what it shows');
    const both = buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 15, hasStartImage: true, hasEndImage: true, frameImageUrls: ['https://cdn.example/start.png', 'https://cdn.example/end.png'] }, 'they fight');
    expect(both).toContain('1 is the start frame; 2 is the end frame');
    const end = buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 15, hasStartImage: false, hasEndImage: true, frameImageUrls: ['https://cdn.example/end.png'] }, 'they fight');
    expect(end).toContain('1 is the end frame');
    const unsaid = buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 15, hasEndImage: true, frameImageUrls: ['https://cdn.example/end.png'] }, 'they fight');
    expect(unsaid).not.toMatch(/1 is the start frame[.;]/);
  });

  it('writes no sheet for one picture, for a run with no frame, or for a later shot of a run', () => {
    expect(compiled(plan({ sheetPanels: ['MIRA on a roof'] }), framed)).not.toContain('REFERENCE SHEET');
    expect(compiled(plan({ sheetPanels: PANELS }), { duration: 15 })).not.toContain('REFERENCE SHEET');
    expect(compiled(plan({ sheetPanels: PANELS }), { ...framed, isMultiShot: true, shotIndex: 1 })).not.toContain('REFERENCE SHEET');
    expect(compiled(plan({ sheetPanels: PANELS }), { ...framed, isMultiShot: true, shotIndex: 0 })).toContain('REFERENCE SHEET');
  });
});

describe('Kling 4.5 Preview reference pictures', () => {
  const references: EnhancerContext = {
    duration: 15,
    referenceImageCount: 2,
    elementReferences: [
      { handle: '@mira', displayName: 'Mira', imageUrl: 'https://cdn.example/mira.png' },
      { handle: '@roof', displayName: 'Roof' },
    ],
  };

  it('shows the writer the pictures, and tells it which is which and which it cannot see', () => {
    // Unseen, three drawn anime pictures came back as "Live-action martial-arts cinema" (live, 2026-12-26).
    expect(enhancerVisionUrls('kling-4.5-preview', references)).toEqual(['https://cdn.example/mira.png']);
    const system = buildEnhancerSystemPrompt('video', 'kling-4.5-preview', references, '@mira runs across @roof');
    expect(system).toContain('1 is @mira');
    expect(system).toContain('You cannot see @roof');
    expect(system).toContain('one entry for each of @mira, @roof');
  });

  it('puts the frames of a run before its references, and shows other models their frames alone', () => {
    const both = { ...references, hasStartImage: true, frameImageUrls: ['https://cdn.example/start.png'] };
    expect(enhancerVisionUrls('kling-4.5-preview', both)).toEqual(['https://cdn.example/start.png', 'https://cdn.example/mira.png']);
    expect(enhancerVisionUrls('kling-3.0-video', both)).toEqual(['https://cdn.example/start.png']);
    expect(enhancerVisionUrls('kling-3.0-video')).toEqual([]);
  });

  it('is seen for the models both clients send the pictures of, and no other', () => {
    const seen = Object.values(ENHANCER_PLAYBOOKS).filter((playbook) => playbook.seesReferencePictures).map((playbook) => playbook.modelId);
    expect(seen.length).toBeGreaterThan(0);
    for (const modelId of Object.keys(ENHANCER_PLAYBOOKS)) {
      expect(enhanceSeesReferencePictures(modelId), modelId).toBe(seen.includes(modelId));
    }
  });

  it('gives every picture of the run a line with one job, and none to a name the run does not have', () => {
    const prompt = compiled(plan({
      references: [{ name: '@Mira', use: '@mira: her face and red scarf; not her pose' }, { name: '@ghost', use: 'a third person' }],
    }), references, 'kling-4.5-preview', '@mira runs across @roof');
    expect(prompt).toContain('REFERENCES:\n@mira: her face and red scarf; not her pose.\n@roof: keep what it shows.\nThe film opens on shot 1');
    expect(prompt).not.toContain('@ghost');
  });

  it('asks for a picture of something happening to be one shot of the film', () => {
    const system = buildEnhancerSystemPrompt('video', 'kling-4.5-preview', references, '@mira runs across @roof');
    expect(system).toContain('a moment is one shot of the film');
    expect(system).toContain('Every moment is the picture of exactly one shot');
    expect(system).toContain("the main character's picture decides the medium of the whole film");
    // A run with no named pictures is told none of it.
    expect(buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 15 }, 'a fight')).not.toContain('As in @jump');
    expect(buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 15 }, 'a fight')).toContain('picture stays empty');
  });

  it('tells the model to move through a picture a shot names, and only then', () => {
    const throughIt = 'One named in a shot is a moment inside running movement: arrive in it, pass through it, never stop on it.';
    const shots = shotsWith([1.5, 2, 4.5, 7]);
    // Two of four writers gave the picture its job and left it out of every shot (2026-12-27), so the
    // shot names it in a field of its own and the brief is what opens the shot on it.
    shots[2] = { ...shots[2], picture: 'Roof', camera: 'Falling back with her.' };
    const prompt = compiled(plan({ shots }), references);
    expect(prompt).toContain(throughIt);
    expect(prompt).toMatch(/^3\.5-8s: .*As in @roof\. Falling back with her\./m);
    // A shot that says it itself still says it once, and a picture the run does not have is dropped.
    shots[2] = { ...shots[2], camera: 'As in @roof, falling back with her.', actionBeat: 'As in @roof. She leaps the gap.' };
    const once = compiled(plan({ shots }), references);
    expect(once).toMatch(/^3\.5-8s: .*As in @roof\. Falling back with her\. She leaps the gap\./m);
    expect(once.match(/As in @roof/g)).toHaveLength(1);
    // A portrait is never a moment: the shot would copy its pose.
    const portrait = plan({ shots: shots.map((shot: Record<string, unknown>) => ({ ...shot, picture: '@mira', camera: 'Close on her eyes.', actionBeat: 'She blinks.' })), characters: [{ name: 'MIRA', look: 'From @mira: limps.' }] });
    expect(compiled(portrait, references)).not.toContain('As in @mira');
    shots[2] = { ...shots[2], picture: '@ghost', camera: 'Falling back with her.', actionBeat: 'She leaps the gap.' };
    expect(compiled(plan({ shots }), references)).not.toMatch(/ghost|As in/);
    expect(compiled(plan(), references)).not.toContain(throughIt);
    // Another picture's longer name is not this one.
    shots[2] = { ...shots[2], picture: '', camera: 'As in @rooftop, falling back with her.' };
    expect(compiled(plan({ shots }), references)).not.toContain(throughIt);
  });

  it('takes the @ off a name a planner wrote in capitals', () => {
    const shots = shotsWith([1.5, 2, 4.5, 7]);
    shots[0] = { ...shots[0], actionBeat: '@MIRA bursts into a sprint.' };
    const prompt = compiled(plan({ shots, characters: [{ name: '@MIRA', look: 'From @mira: limps after the fall.' }] }), references);
    expect(prompt).not.toContain('@MIRA');
    expect(prompt).toContain('MIRA: From @mira: limps after the fall.');
  });
});

describe('Kling 4.5 Preview spoken lines and looks', () => {
  it('writes a look that opens on "NAME is" once', () => {
    const prompt = compiled(plan({ characters: [{ name: 'THE OLD RONIN', look: 'THE OLD RONIN is a broad, heavy-built swordsman with one scarred eye.' }] }));
    expect(prompt).toContain('THE OLD RONIN: A broad, heavy-built swordsman with one scarred eye.');
  });

  it('speaks a Japanese technique call once, in its shot, in quotes', () => {
    const shots = JSON.parse(plan()).shots.map((shot: Record<string, unknown>, index: number) => (
      index === 2 ? { ...shot, dialogue: 'MIRA (shouting, in Japanese): "しっぷう・いっせん"' } : shot
    ));
    const prompt = compiled(plan({ shots }));
    expect(prompt).toMatch(/^3\.5-8s: .*MIRA \(shouting, in Japanese\): "しっぷう・いっせん"/m);
    expect(prompt.match(/しっぷう/g)).toHaveLength(1);
  });
});
