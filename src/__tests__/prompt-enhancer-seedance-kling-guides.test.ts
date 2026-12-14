import { describe, expect, it } from 'vitest';

import {
  applyPromptEnhancementSafeguardsWithMetadata,
  buildEnhancerSystemPrompt,
  buildPromptEnhancementArtifacts,
  getPlannerResponseSchema,
  type EnhancerContext,
} from '@/lib/prompt-enhancer';
import { getEnhancerPlaybookById } from '@/lib/prompt-enhancer-playbooks';
import { countedPromptLength, providerPromptRule } from '../../ugc-mobile/lib/model-catalog/provider-prompt-limits';

/**
 * Seedance 2 Fast and Mini (Mini is the app's default video model) and Kling 3.0 Video, held to
 * their vendors' own guides and to Kie's limits. Each plan below has the shape the planner
 * returned in a live run on main on 2026-12-14, and each test names what that run's prompt got
 * wrong: a stray "Shot 1:" label, a start frame described back to the model, the creator's
 * exclusions dropped, the planned sound dropped, and a shot three hundred characters over the
 * 500 Kie takes.
 */

function compile(
  model: string,
  plan: Record<string, unknown>,
  context: EnhancerContext = { duration: 5, sound: true },
  userPrompt = 'a barista hands over a coffee',
): string {
  const compiled = buildPromptEnhancementArtifacts('video', model, JSON.stringify(plan), context, userPrompt)
    .compiledPrompt;
  return applyPromptEnhancementSafeguardsWithMetadata(userPrompt, compiled, context).enhancedPrompt;
}

const SEEDANCE_PLAN = {
  sceneGoal: 'Capture a warm, friendly interaction as a barista serves a fresh cup of coffee over a cafe counter.',
  subjectAction: 'A friendly barista leans across the wooden counter and places a hot cup of coffee toward the viewer.',
  environment: 'A modern, sunlit coffee shop interior with warm wooden accents.',
  cameraMovement: 'The camera performs a smooth, gentle push-in towards the coffee cup.',
  continuityAnchors: ['wooden counter', 'ceramic coffee cup'],
  ambience: 'Warm natural morning light.',
  audioCue: 'Gentle espresso machine hum and soft cafe murmur in the background.',
  pacing: 'Smooth and natural motion.',
  dialogue: 'Barista: "Here you go, enjoy."',
  durationBudget: '5s',
  shots: [{
    index: 1,
    title: 'The Coffee Hand-off',
    startState: 'Shot 1: The barista stands behind the counter holding a steaming mug with both hands.',
    actionBeat: 'The barista extends their arms across the counter with a warm smile.',
    endState: 'The coffee mug rests near the front edge of the counter.',
    camera: 'Shot 1: Close-up with a slow, smooth push-in along the counter level.',
    transition: '',
  }],
};

describe.each(['seedance-2-mini', 'seedance-2-fast', 'seedance-2'])('a single %s clip', (model) => {
  it('carries no "Shot 1:" label the planner wrote into a field', () => {
    const prompt = compile(model, SEEDANCE_PLAN);

    expect(prompt).not.toMatch(/Shot 1/);
    expect(prompt).toContain('The barista stands behind the counter holding a steaming mug with both hands.');
    expect(prompt).toContain('Close-up with a slow, smooth push-in along the counter level.');
  });

  it('closes on the two exclusions of ByteDance\'s guide, once each', () => {
    const prompt = compile(model, SEEDANCE_PLAN, { duration: 5, sound: true }, 'a barista hands over a coffee and says "Here you go, enjoy."');

    expect(prompt.endsWith('No subtitles, no watermark.')).toBe(true);
    expect(prompt.match(/subtitles/gi)).toHaveLength(1);
  });

  it.each([
    'a barista hands over a coffee, with the caption "FRESH TODAY" at the bottom',
    'a barista hands over a coffee under a neon sign',
    'a barista hands over a coffee, big bold words fly in',
    'a barista hands over a cup that reads "Hello"',
  ])('adds no subtitle rule of its own where the creator may want words on the picture: %s', (userPrompt) => {
    const prompt = compile(model, { ...SEEDANCE_PLAN, dialogue: '' }, { duration: 5, sound: false }, userPrompt);

    expect(prompt).not.toMatch(/no subtitles/i);
    expect(prompt).toContain('No watermark.');
  });

  it('writes the creator\'s own exclusions, and not the planner\'s', () => {
    const prompt = compile(
      model,
      { ...SEEDANCE_PLAN, dialogue: '', exclusions: ['no people in the background', 'no motion blur', 'No watermark'] },
      { duration: 5, sound: false },
      'a barista hands over a coffee, no people in the background',
    );

    expect(prompt).toMatch(/No people in the background, no subtitles, no watermark\.$/);
    expect(prompt).not.toMatch(/motion blur/);
  });

  it('keeps no exclusion at all where the creator ruled nothing out', () => {
    const prompt = compile(
      model,
      { ...SEEDANCE_PLAN, exclusions: ['no logos', 'no extra people'] },
      { duration: 5, sound: true },
      'a barista hands over a coffee',
    );

    expect(prompt).not.toMatch(/logos|extra people/);
  });
});

describe('what the Seedance 2 Fast and Mini planner is told', () => {
  const system = buildEnhancerSystemPrompt('video', 'seedance-2-mini', { duration: 5, sound: true }, 'a dog catches a frisbee');

  it('has none of the limits no source gives', () => {
    expect(system).not.toMatch(/at most three shots|one or two characters|pore-level|Skip heavy VFX/i);
  });

  it('has ByteDance\'s own rules for every Seedance 2 tier', () => {
    expect(system).toContain('One camera movement');
    expect(system).toContain('slow, small, continuous movements');
    expect(system).toContain('Image 1');
    expect(system).toContain('Do not rely on time stamps');
  });

  it('is told to write no shot label, and where the creator\'s exclusions go', () => {
    expect(system).toContain('no "Shot 1:" labels');
    expect(system).toContain('"exclusions":[]');
    expect(system).toContain('never add one of your own');
    expect((getPlannerResponseSchema('seedance-2-mini')?.required as string[])).toContain('exclusions');
  });
});

describe('a start frame', () => {
  it.each(['seedance-2-mini', 'kling-3.0-video', 'veo-3.1', 'kling-3.0-turbo'])('%s: the planner is told the frame is the start and the place', (model) => {
    const withFrame = buildEnhancerSystemPrompt('video', model, { duration: 5, hasStartImage: true }, 'make it move');
    const withoutFrame = buildEnhancerSystemPrompt('video', model, { duration: 5 }, 'a dog runs');

    expect(withFrame).toContain('leave startState and environment empty');
    expect(withoutFrame).not.toContain('leave startState and environment empty');
  });
});

describe('a model whose vendor gives no inline exclusions', () => {
  it.each(['veo-3.1', 'pixverse-v6', 'minimax-h3', 'kling-3.0-turbo'])('%s has no exclusions list and writes none', (model) => {
    const system = buildEnhancerSystemPrompt('video', model, { duration: 5 }, 'a dog runs, no people');

    expect(system).not.toContain('"exclusions"');
    expect((getPlannerResponseSchema(model)?.required as string[])).not.toContain('exclusions');
    expect(compile(model, { ...SEEDANCE_PLAN, exclusions: ['no people'] }, { duration: 5 }, 'a dog runs, no people'))
      .not.toMatch(/No people\./);
  });
});

const KLING_PLAN = {
  sceneGoal: 'Capture a precise cinematic moment of a skilled barista steaming milk at an espresso machine.',
  subjectAction: 'A barista carefully holds a stainless steel milk pitcher under the steam wand.',
  environment: 'A warm, dimly lit modern specialty coffee shop with exposed brick walls, warm wooden counters, and brass fixtures.',
  cameraMovement: 'A slow tracking push-in focuses tight on the barista.',
  continuityAnchors: ['stainless steel milk pitcher', 'polished espresso machine', "barista's apron"],
  ambience: 'Soft ambient morning sunlight filtering through high windows with subtle dust motes floating in the steam.',
  audioCue: 'Hissing sound of high-pressure steam frothing milk followed by soft background cafe murmur.',
  pacing: 'Steady, deliberate cinematic pacing across five seconds.',
  dialogue: 'Barista (warm and friendly): "Almost ready."',
  durationBudget: '5s',
  exclusions: ['no on-screen text', 'no logos'],
  shots: [{
    index: 1,
    title: 'Steaming Milk',
    startState: 'The barista holds the stainless steel pitcher under the active steam wand with intense concentration.',
    actionBeat: 'Steam billows upward as the barista slightly tilts the pitcher, then turns off the valve and looks up toward the counter.',
    endState: 'The barista smiles gently at the customer off-camera with steam slowly dissipating around the machine.',
    camera: 'Slow push-in shot framing from a medium close-up of the hands and machine to a close-up of the barista\'s face.',
    transition: 'Cut to shot 2.',
  }, {
    index: 2,
    title: 'The pour',
    startState: 'The barista lifts the pitcher above a white ceramic cup on the wooden counter.',
    actionBeat: 'The barista pours the steamed milk in a slow steady stream, drawing a leaf pattern on the surface.',
    endState: 'The finished latte sits on the counter with the pattern intact.',
    camera: 'Overhead close-up, locked off.',
    transition: 'Cut to shot 3.',
  }],
};

const KLING_REQUEST = 'a barista in a cafe steams milk and says "Almost ready.", no text on screen, no logos';

describe('a Kling 3.0 Video prompt', () => {
  it('ends on what the creator ruled out', () => {
    const prompt = compile('kling-3.0-video', KLING_PLAN, { duration: 5, sound: true }, KLING_REQUEST);

    expect(prompt.endsWith('No on-screen text, no logos.')).toBe(true);
  });

  it('with sound on, writes the ambient sound the planner scripted, once', () => {
    const prompt = compile('kling-3.0-video', KLING_PLAN, { duration: 5, sound: true }, KLING_REQUEST);

    expect(prompt.match(/Hissing sound of high-pressure steam/g)).toHaveLength(1);
    expect(prompt.match(/Almost ready/g)).toHaveLength(1);
  });

  it.each([
    ['off', { duration: 5, sound: false }],
    ['left unsaid', { duration: 5 }],
  ] as Array<[string, EnhancerContext]>)('with sound %s, writes no ambient sound', (_state, context) => {
    expect(compile('kling-3.0-video', KLING_PLAN, context, KLING_REQUEST)).not.toMatch(/Hissing sound/);
  });

  it('holds one shot of a multi-shot run to the 500 characters Kie takes for a shot', () => {
    const context: EnhancerContext = { duration: 5, sound: true, isMultiShot: true, shotCount: 3, shotIndex: 0 };
    const prompt = compile('kling-3.0-video', KLING_PLAN, context, KLING_REQUEST);

    expect(providerPromptRule('kling-3.0-video')?.shotMaxLength).toBe(500);
    expect(prompt.length).toBeLessThanOrEqual(500);
    // What goes is the dressing. The action, the creator's line and their exclusions stay.
    expect(prompt).toContain('Steam billows upward as the barista slightly tilts the pitcher');
    expect(prompt).toContain('Barista (warm and friendly): "Almost ready."');
    expect(prompt).toContain('No on-screen text, no logos.');
    expect(prompt).not.toMatch(/dust motes|Steady, deliberate cinematic pacing/);
  });

  it('counts each named element in a shot as Kie does', () => {
    const context: EnhancerContext = {
      duration: 5,
      sound: false,
      isMultiShot: true,
      shotCount: 2,
      shotIndex: 0,
      elementReferences: [{ handle: '@b', displayName: 'Barista' }, { handle: '@cup', displayName: 'Cup' }],
    };
    const plan = {
      ...KLING_PLAN,
      dialogue: '',
      exclusions: [],
      shots: [{
        ...KLING_PLAN.shots[0],
        startState: '@b holds @cup under the active steam wand with intense concentration.',
        actionBeat: 'Steam billows upward as @b slightly tilts @cup, then turns off the valve and looks up toward the counter.',
        endState: '@b smiles gently at the customer off-camera while @cup steams.',
      }],
    };
    const prompt = compile('kling-3.0-video', plan, context, '@b steams milk in @cup');

    expect(countedPromptLength(prompt, 37, ['@b', '@cup'])).toBeLessThanOrEqual(500);
    expect(prompt).toContain('@b');
  });

  it('does not tell a shot that is sent on its own to cut to the next one', () => {
    const context: EnhancerContext = { duration: 5, sound: false, isMultiShot: true, shotCount: 3, shotIndex: 1 };
    const short = {
      ...KLING_PLAN,
      environment: '',
      ambience: '',
      pacing: '',
      continuityAnchors: [],
      dialogue: '',
      exclusions: [],
    };

    expect(compile('kling-3.0-video', short, context, 'the barista pours the milk')).not.toMatch(/Cut to shot/);
    // A single clip, and a whole sequence written as one prompt, keep their transitions.
    expect(compile('kling-3.0-video', short, { duration: 10, isMultiShot: true, shotCount: 2 }, 'two shots of a barista'))
      .toContain('Cut to shot 2.');
  });

  it('holds a single clip to Kie\'s 2,500 characters', () => {
    expect(getEnhancerPlaybookById('kling-3.0-video')?.budget.maxChars).toBe(2500);
    expect(providerPromptRule('kling-3.0-video')?.maxLength).toBe(2500);
    const long = { ...KLING_PLAN, environment: `${'A very long description of the place. '.repeat(90)}` };

    expect(compile('kling-3.0-video', long, { duration: 5, sound: true }, KLING_REQUEST).length).toBeLessThanOrEqual(2500);
  });
});

describe('what the Kling 3.0 Video planner is told', () => {
  const single = buildEnhancerSystemPrompt('video', 'kling-3.0-video', { duration: 5, sound: true }, KLING_REQUEST);
  const shot = buildEnhancerSystemPrompt(
    'video',
    'kling-3.0-video',
    { duration: 5, sound: true, isMultiShot: true, shotCount: 3, shotIndex: 1 },
    'the barista pours the milk',
  );

  it('opens on the subject, as Kling\'s own pages do, and calls no order official', () => {
    expect(single).toContain('opens on the subject');
    expect(single).not.toMatch(/official order/i);
  });

  it('has Kie\'s multi-shot limits and none of the unsourced ones', () => {
    expect(single).toContain('at most 500 characters and 1 to 12 seconds long, five shots at most');
    expect(single).not.toMatch(/2–4 seconds|"Immediately"/);
  });

  it('names the speaker as Kling\'s guide does', () => {
    expect(single).toContain('Barista (warmly): "line"');
    expect(single).not.toContain('[Role, tone] says');
  });

  it('gives a shot of a multi-shot run the shot\'s own budget', () => {
    expect(shot).toContain('at most 500 characters');
    expect(shot).not.toContain('Target length: 60–200 words');
    expect(single).toContain('Target length: 60–200 words');
    expect(single).toContain('Hard cap: 2500 characters');
  });
});

describe('the other Kling models that share the shot compiler', () => {
  it('Kling 4.0, whose clips always have audio, is written the sound its planner scripted', () => {
    expect(getEnhancerPlaybookById('kling-4.0')?.audioBehavior).toBe('always');

    expect(compile('kling-4.0', { ...KLING_PLAN, exclusions: [] }, { duration: 5 }, 'a barista steams milk'))
      .toContain('Hissing sound of high-pressure steam');
  });

  it.each(['kling-4.0', 'kling-o3'])('%s is asked for no exclusions list yet', (model) => {
    expect(buildEnhancerSystemPrompt('video', model, { duration: 5 }, 'a barista, no logos')).not.toContain('"exclusions"');
  });
});
