import { describe, expect, it } from 'vitest';

import {
  applyPromptEnhancementSafeguardsWithMetadata,
  buildEnhancerSystemPrompt,
  buildPromptEnhancementArtifacts,
  getPlannerResponseSchema,
  type EnhancerContext,
} from '@/lib/prompt-enhancer';
import { getEnhancerPlaybookById } from '@/lib/prompt-enhancer-playbooks';

/**
 * Kling 4.5 Preview's playbook (docs/model-api-references/kling-4-5-preview.md, "Prompting"): a
 * director's brief in headed sections, with shots that each run their own seconds, in the shape
 * of the long prompts the owner judged to have made good films (2026-12-17). The scene here is
 * written for this file.
 */

const USER_PROMPT = 'a 15 second 2D anime chase: a courier girl sprints across rooftops at dusk, leaps a gap and lands as she says "special delivery", no background music';

function plan(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    sceneGoal: 'A 2D anime chase, bright and breathless.',
    subjectAction: 'MIRA sprints across the rooftops, leaps a gap and lands.',
    environment: 'Flat tar rooftops of a dense city at dusk, water tanks and antennas.',
    cameraMovement: 'Mostly handheld at shoulder height, with one wide locked-off shot.',
    continuityAnchors: ['her red scarf', 'the parcel under her arm'],
    ambience: 'Warm haze over the skyline.',
    audioCue: 'Wind, her footsteps on tar and the city far below, with no background music.',
    pacing: 'Fast cuts that slow for the leap.',
    dialogue: 'MIRA (breathless): "special delivery"',
    durationBudget: '15 seconds',
    exclusions: ['no background music'],
    style: 'Clean 2D cel animation with bold outlines and a warm orange palette.',
    lighting: 'Low sun from screen left, long shadows that turn violet toward the end.',
    characters: [{ name: 'MIRA', look: 'A wiry courier of about sixteen in a red scarf, cargo shorts and worn sneakers, a parcel under one arm.' }],
    worldRules: ['The gap between the two roofs is the only one she must jump.'],
    geography: 'MIRA runs from screen left to screen right the whole way.',
    firstFrame: 'MIRA crouched on a roof edge, the skyline behind her.',
    physics: 'Her scarf trails a beat behind every turn; tar dust kicks up at each step.',
    constraints: ['MIRA keeps her red scarf in every shot.'],
    shots: [
      { index: 1, title: '', seconds: 1.5, startState: '', actionBeat: 'MIRA bursts into a sprint.', endState: '', camera: 'Low wide shot from behind.', transition: '', dialogue: '' },
      { index: 2, title: '', seconds: 2, startState: '', actionBeat: 'Her sneakers slap across the tar.', endState: '', camera: 'Tracking close-up on her feet.', transition: 'hard cut', dialogue: '' },
      { index: 3, title: '', seconds: 4.5, startState: '', actionBeat: 'She leaps the gap, scarf streaming.', endState: 'She is in mid-air over the gap.', camera: 'Wide locked-off profile.', transition: 'match cut on her stride', dialogue: '' },
      { index: 4, title: '', seconds: 7, startState: '', actionBeat: 'She lands in a roll and rises.', endState: 'She grins at the lens.', camera: 'Handheld push in to her face.', transition: 'hard cut', dialogue: 'MIRA (breathless): "special delivery"' },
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
    // The two long briefs ran about 630 words for 15 seconds and 1,350 for 35.
    expect(buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 15 }, USER_PROMPT)).toContain('250–650 words for a 15-second clip, never more than 650');
    expect(buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 35 }, USER_PROMPT)).toContain('600–1000 words for a 35-second clip, never more than 1000');
  });

  it('writes the brief under its headings, in order, a blank line between sections', () => {
    const prompt = compiled(plan());
    const headings = prompt.split('\n\n').map((section) => section.split('\n')[0]);
    expect(headings).toEqual([
      'SCENE:', 'STYLE:', 'LIGHTING:', 'CHARACTERS:', 'LOCATION:', 'GEOGRAPHY:', 'WORLD RULES:', 'CAMERA:',
      'FIRST FRAME:', 'SHOTS:', 'PHYSICS:', 'AUDIO:', 'CONSTRAINTS:',
    ]);
    expect(prompt).toContain('CHARACTERS:\nMIRA: A wiry courier of about sixteen');
    expect(prompt).toContain('SCENE:\nA 2D anime chase, bright and breathless. Fast cuts that slow for the leap.');
  });

  it('leaves out a section the plan has nothing for', () => {
    const prompt = compiled(plan({ physics: '', worldRules: [], geography: '' }));
    expect(prompt).not.toMatch(/^(?:PHYSICS|WORLD RULES|GEOGRAPHY):/m);
  });

  it('gives each shot the window of its own seconds', () => {
    expect(windowsOf(compiled(plan()))).toEqual(['0-1.5', '1.5-3.5', '3.5-8', '8-15']);
  });

  it('scales the planned seconds to the clip, and fills a shot given none', () => {
    // 2 + 2 + 2 + 2 seconds for a 12-second clip: each shot a quarter of it.
    expect(windowsOf(compiled(plan({ shots: shotsWith([2, 2, 2, 2]) }), { duration: 12 }))).toEqual(['0-3', '3-6', '6-9', '9-12']);
    // A shot with no seconds gets the others' average.
    expect(windowsOf(compiled(plan({ shots: shotsWith([2, null, 2, 4]) }), { duration: 10 }))).toEqual(['0-2', '2-4.5', '4.5-6.5', '6.5-10']);
  });

  it('keeps every shot half a second at least', () => {
    expect(windowsOf(compiled(plan({ shots: shotsWith([0.1, 0.1, 0.1, 9.7]) }), { duration: 10 }))).toEqual(['0-0.5', '0.5-1', '1-1.5', '1.5-10']);
  });

  it('numbers the shots without seconds where the clip\'s length is unknown and a shot has none', () => {
    const prompt = compiled(plan({ durationBudget: '', shots: shotsWith([1.5, null, 4.5, 7]) }), {});
    expect(windowsOf(prompt)).toEqual([]);
    expect(prompt).toMatch(/^Shot 1: /m);
    expect(prompt).toMatch(/^Shot 4: /m);
    // Where every shot has its seconds, they are the clip.
    expect(windowsOf(compiled(plan({ durationBudget: '' }), {}))).toEqual(['0-1.5', '1.5-3.5', '3.5-8', '8-15']);
  });

  it('opens each shot on its camera and names only a cut that is not a plain hard cut', () => {
    const prompt = compiled(plan());
    expect(prompt).toMatch(/^0-1\.5s: Low wide shot from behind\. MIRA bursts into a sprint\.$/m);
    expect(prompt).toMatch(/^1\.5-3\.5s: Tracking close-up on her feet\. /m);
    expect(prompt).toMatch(/^3\.5-8s: Match cut on her stride\. Wide locked-off profile\. /m);
    expect(prompt).toContain('Each time stamp starts a new shot, on a hard cut unless the shot names another transition.');
    expect(prompt).not.toMatch(/\bHard cut\./);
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
    const prompt = compiled(plan({ shots }));
    expect(prompt.match(/special delivery/gi)).toHaveLength(1);
    expect(prompt).toMatch(/^AUDIO:\nMIRA \(breathless\): "special delivery"/m);
  });

  it('keeps the continuity and the planner\'s constraints, each once', () => {
    const prompt = compiled(plan({ constraints: ['MIRA keeps her red scarf in every shot.', 'mira keeps her red scarf in every shot'] }));
    expect(prompt.match(/MIRA keeps her red scarf in every shot\./g)).toHaveLength(1);
    // The scarf is the planner's own constraint already; the parcel is not.
    expect(prompt).toContain('Keep the parcel under her arm the same in every shot.');
    expect(prompt).not.toMatch(/Keep her red scarf/);
  });

  it('writes a character\'s name in its continuity in capitals, as every shot does', () => {
    // Live eval, 2026-12-17: a lowercase name in "Keep … the same in every shot.", repeating a constraint.
    const prompt = compiled(plan({
      constraints: ['MIRA keeps her red scarf in every shot.'],
      continuityAnchors: ['mira red scarf', 'mira scuffed sneakers', 'the parcel'],
    }));
    expect(prompt).toContain('Keep MIRA scuffed sneakers and the parcel the same in every shot.');
    expect(prompt).not.toMatch(/\bmira\b/);
  });

  it('keeps an anchor whose words are spread across different constraints', () => {
    // Review of #1110: "the ronin left eye scar" was dropped because one constraint said "left"
    // and another, about someone else, said "scar" and "eye".
    const prompt = compiled(plan({
      characters: [{ name: 'THE RONIN', look: 'An old swordsman with a scar over his left eye.' }, { name: 'MIRA', look: 'A wiry courier in a red scarf.' }],
      constraints: ['THE RONIN holds screen left.', 'MIRA keeps the scar over her eye.'],
      continuityAnchors: ['the ronin left eye scar'],
    }));
    expect(prompt).toContain('Keep THE RONIN left eye scar the same in every shot.');
  });

  it('writes one take as one continuous shot', () => {
    const shots = [{ index: 1, title: '', seconds: 5, startState: '', actionBeat: 'MIRA walks to the roof edge and looks down.', endState: '', camera: 'Slow orbit at waist height.', transition: '', dialogue: '' }];
    const prompt = compiled(plan({ shots, dialogue: '' }), { duration: 5 }, 'kling-4.5-preview', 'a courier girl walks to a roof edge at dusk');
    expect(windowsOf(prompt)).toEqual(['0-5']);
    expect(prompt).toContain('One continuous shot, no cuts.');
  });

  it('leaves the opening picture to a start frame', () => {
    expect(compiled(plan(), { duration: 15, hasStartImage: true })).not.toMatch(/^FIRST FRAME:/m);
    expect(compiled(plan())).toContain('FIRST FRAME:\nMIRA crouched on a roof edge');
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
    expect(prompt).toMatch(/^8-15s: .*"special delivery"\.$/m);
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
      physics: `Her scarf trails a beat behind every turn. ${long('Physics note')}`,
      style: `Clean 2D cel animation. ${long('Style note')}`,
    }));
    expect(prompt.length).toBeLessThanOrEqual(19000);
    const headings = prompt.split('\n\n').map((section) => section.split('\n')[0]);
    expect(headings).toEqual(expect.arrayContaining(['STYLE:', 'SHOTS:', 'PHYSICS:', 'AUDIO:', 'CONSTRAINTS:']));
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

  it('keeps the first frame of a later shot in a multi-shot run, where the start frame is the first shot\'s', () => {
    expect(compiled(plan(), { duration: 15, hasStartImage: true, isMultiShot: true, shotIndex: 1 })).toMatch(/^FIRST FRAME:/m);
    expect(compiled(plan(), { duration: 15, hasStartImage: true, isMultiShot: true, shotIndex: 0 })).not.toMatch(/^FIRST FRAME:/m);
  });

  it('asks the planner for every section and each shot\'s seconds, in a strict schema', () => {
    const system = buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 15 }, USER_PROMPT);
    expect(system).toContain('"style":"","lighting":"","characters":[{"name":"","look":""}]');
    expect(system).toContain('"seconds":0,');
    expect(system).toContain('the seconds add up to the clip\'s length (15 seconds)');
    expect(system).not.toContain('about one beat for every 3 to 5 seconds');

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
    expect(schema.required).toEqual(expect.arrayContaining(['style', 'characters', 'constraints', 'exclusions']));
    expect((schema.properties as { shots: { items: { required: string[] } } }).shots.items.required).toEqual(expect.arrayContaining(['seconds', 'dialogue']));
  });

  it('tells the planner what a start frame leaves to it', () => {
    const system = buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 10, hasStartImage: true }, 'she turns and runs');
    expect(system).toContain('leave firstFrame, style, lighting, environment, ambience and the first shot\'s startState empty');
  });

  it('asks no other model for the brief\'s fields', () => {
    for (const model of ['kling-4.0', 'veo-3.1', 'minimax-h3']) {
      expect(buildEnhancerSystemPrompt('video', model, { duration: 10 }, 'a dog runs')).not.toContain('"worldRules"');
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

// The craft of the anime fights the owner pointed at (2026-12-17, archive/kling-4-5-action-craft-
// 2026-12-17): before it, the planner wrote a 45-second duel as 6 shots of 5 to 12 seconds, nobody
// hit, no close-up or view from above, and no line of the Japanese technique calls it was asked for.
describe('Kling 4.5 Preview action craft', () => {
  const DUEL = 'a 45 second anime duel between a ronin and a kunoichi, both call their attacks in Japanese';

  it('tells the planner how many shots an action clip of its length cuts into', () => {
    expect(buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 45 }, DUEL)).toContain('11 to 15 shots for this one, at least 5 fast shots of 1.5 to 2 seconds among them');
    expect(buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 15 }, DUEL)).toContain('4 to 5 shots for this one');
    expect(buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 10 }, DUEL)).toContain('about 3 shots for this one, at least 1 fast shot of');
    expect(buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 5 }, DUEL)).not.toContain('shots for this one');
  });

  it('teaches the planner a story with a turn, the view changing, hits that land and an aftermath', () => {
    const system = buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 45 }, DUEL);
    expect(system).toContain('tells a small story with a turn');
    expect(system).toContain('a view from straight above');
    expect(system).toContain('the wind-up, the strike, a flash or sparks on contact, the reaction');
    expect(system).toContain('Give each fighter a way of moving of their own');
    expect(system).toContain('end on an aftermath');
  });

  it('has the planner write called techniques in the language asked for, and only for the brief', () => {
    expect(buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 45 }, DUEL)).toContain('Japanese in kana and kanji, never in romaji');
    expect(buildEnhancerSystemPrompt('video', 'kling-4.0', { duration: 10 }, DUEL)).not.toContain('never in romaji');
  });

  it('gives a franchise character a descriptive name', () => {
    expect(buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration: 15 }, DUEL)).toContain('gets a descriptive name instead (THE SWORDSMAN)');
  });

  it('writes a look that opens on "NAME is" once', () => {
    const prompt = compiled(plan({ characters: [{ name: 'THE OLD RONIN', look: 'THE OLD RONIN is a broad, heavy-built swordsman with one scarred eye.' }] }));
    expect(prompt).toContain('THE OLD RONIN: A broad, heavy-built swordsman with one scarred eye.');
  });

  it('speaks a Japanese technique call once, in its shot, in quotes', () => {
    const shots = JSON.parse(plan()).shots.map((shot: Record<string, unknown>, index: number) => (
      index === 2 ? { ...shot, dialogue: 'MIRA (shouting, in Japanese): "疾風・一閃"' } : shot
    ));
    const prompt = compiled(plan({ shots }));
    expect(prompt).toMatch(/^3\.5-8s: .*MIRA \(shouting, in Japanese\): "疾風・一閃"/m);
    expect(prompt.match(/疾風・一閃/g)).toHaveLength(1);
  });
});

// From the model's community showcase (ten briefs read, two films stepped through frame by frame,
// 2026-12-17): the same sections as ours, with more in five of them; and from timing the second
// writer, which wrote 2,000 words or more for a long brief, past the 45 s an Enhance has.
describe('Kling 4.5 Preview showcase craft and the long-brief budget', () => {
  const DUEL = 'a 45 second anime duel between a ronin and a kunoichi, both call their attacks in Japanese';
  const system = (duration: number) => buildEnhancerSystemPrompt('video', 'kling-4.5-preview', { duration }, DUEL);

  it('fills geography, style, lighting, camera and first frame the way the showcase briefs do', () => {
    const rules = system(45);
    expect(rules).toContain('geography locks the screen direction');
    expect(rules).toContain('the line between them the camera never crosses');
    expect(rules).toContain('never a word of praise');
    expect(rules).toContain('on twos with bursts on ones');
    expect(rules).toContain('sources in the scene that move');
    expect(rules).toContain('jolts on every impact');
    expect(rules).toContain('what sits on which third');
    expect(rules).toContain('sounds go in audioCue');
  });

  it('teaches composition, impact frames, a stated cast and stylised blood', () => {
    const rules = system(45);
    expect(rules).toContain('the subject on a third, the action on a diagonal');
    expect(rules).toContain('an impact frame');
    expect(rules).toContain('Exactly two characters');
    expect(rules).toContain('glossy ink-black');
  });

  it('gives a clip of 30 seconds or more a hard length budget, as the last thing the planner reads', () => {
    for (const duration of [30, 45]) {
      const rules = system(duration);
      expect(rules).toContain('the whole plan stays under 1,000 words');
      expect(rules.trimEnd().endsWith('Cut description, never shots.')).toBe(true);
    }
    expect(system(15)).not.toContain('hard length budget');
    expect(buildEnhancerSystemPrompt('video', 'kling-4.0', { duration: 30 }, DUEL)).not.toContain('hard length budget');
  });

  it('asks for no more shot time than the clip has', () => {
    // Review of #1110: at 10 s the planner was told "3 to 3 shots", two fast shots and a 5 to 7 s
    // take, 8 to 11 s of a 10 s clip before any other shot.
    for (let duration = 10; duration <= 45; duration += 1) {
      const line = system(duration).match(/An action clip cuts often, [^\n]*?(?:about (\d+)|(\d+) to (\d+)) shots for this one, at least (\d+) fast shots? of 1\.5 to 2 seconds among them \([^)]*\)( and its densest exchanges as continuous takes of 5 to 7 seconds)?\./);
      expect(line, `${duration} s`).not.toBeNull();
      const [, about, fewest, most, fast, takes] = line!;
      expect(Number(about ?? fewest)).toBeGreaterThanOrEqual(1);
      if (most) expect(Number(most)).toBeGreaterThan(Number(fewest));
      expect(Number(fast) * 2 + (takes ? 7 : 0)).toBeLessThanOrEqual(duration);
    }
  });

  it('gives a shot one length limit, which the long-brief budget repeats and its total outranks', () => {
    const rules = system(45);
    const actionCaps = [...rules.matchAll(/actionBeat[^.;]*?at most (\d+)/g)].map((match) => match[1]);
    const cameraCaps = [...rules.matchAll(/camera is one sentence of at most (\d+) words/g)].map((match) => match[1]);
    expect(actionCaps.length).toBeGreaterThanOrEqual(2);
    expect(new Set(actionCaps).size).toBe(1);
    expect(cameraCaps.length).toBeGreaterThanOrEqual(2);
    expect(new Set(cameraCaps).size).toBe(1);
    expect(rules).toContain('The 1,000 words win over every other length in these instructions');
  });

  it('keeps the fight story to action and story clips, and a vertical frame centred', () => {
    const rules = system(15);
    expect(rules).toContain('A product shot, a turntable or a mood piece needs no turn');
    expect(rules).toContain('in a vertical one keep the subject centred and close');
  });
});
