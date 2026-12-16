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
  // As the service does: the safeguards, then the model's cap once more.
  return applyPromptEnhancementSafeguardsWithMetadata(userPrompt, compiled, context, model).enhancedPrompt;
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

    // Nobody speaks, so the subtitle ban of the guide, which is for a talking clip, is not added.
    expect(prompt).toMatch(/No people in the background, no watermark\.$/);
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
    expect(system).toContain('no "Shot 1:" label at the head of a field');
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

describe('the other Kling models', () => {
  it('Kling 4.0, whose clips always have audio, is written the sound its planner scripted', () => {
    expect(getEnhancerPlaybookById('kling-4.0')?.audioBehavior).toBe('always');

    expect(compile('kling-4.0', { ...KLING_PLAN, exclusions: [] }, { duration: 5 }, 'a barista steams milk'))
      .toContain('Hissing sound of high-pressure steam');
  });

  // Kling 4.0 is asked for one since its shot script closes on the creator's exclusions
  // (prompt-enhancer-kling-seedance-shot-scripts.test.ts).
  it('Kling O3 is asked for no exclusions list yet', () => {
    expect(buildEnhancerSystemPrompt('video', 'kling-o3', { duration: 5 }, 'a barista, no logos')).not.toContain('"exclusions"');
  });
});

/**
 * From the review of this change (2026-12-14, one reviewer, hand-made plans beside main's copy).
 * Each block is one of its findings, with the inputs it was shown on.
 */
describe('review: a creator who rules out subtitles or a watermark gets that ban, whatever the planner listed', () => {
  const silent = { ...SEEDANCE_PLAN, dialogue: '' };

  it.each([
    ['A barista greets the viewer, no subtitles, no watermark', [], /No subtitles, no watermark\.$/],
    ['A barista greets the viewer, no captions', ['no on-screen text'], /No captions, no watermark\.$/],
    ['A barista waves, no watermark please', [], /No watermark\.$/],
    ['A barista waves, no subtitles and no people behind her', ['no people behind her'], /No people behind her, no subtitles, no watermark\.$/],
    ['A barista waves, without any text on screen', [], /No on-screen text, no watermark\.$/],
  ] as Array<[string, string[], RegExp]>)('%s', (userPrompt, exclusions, closing) => {
    expect(compile('seedance-2-mini', { ...silent, exclusions }, { duration: 5, sound: false }, userPrompt)).toMatch(closing);
  });

  it('writes a ban once where the creator and the planner both state it', () => {
    const prompt = compile('seedance-2-mini', { ...silent, exclusions: ['no subtitles', 'no watermark'] }, { duration: 5, sound: false }, 'A barista waves, no subtitles, no watermark');

    expect(prompt.match(/subtitles/gi)).toHaveLength(1);
    expect(prompt.match(/watermark/gi)).toHaveLength(1);
  });
});

describe('review: "No subtitles" is the app\'s own only for a talking clip whose creator wants no words on the picture', () => {
  const closingOf = (userPrompt: string, plan: Record<string, unknown> = SEEDANCE_PLAN) => (
    compile('seedance-2-mini', plan, { duration: 5, sound: true }, userPrompt).split('. ').slice(-1)[0]
  );

  it('is added to a clip with a spoken line and nothing else', () => {
    expect(closingOf('a barista hands over a coffee and says "Here you go, enjoy."')).toBe('No subtitles, no watermark.');
  });

  it('is not added to a clip in which nobody speaks', () => {
    expect(closingOf('a barista hands over a coffee', { ...SEEDANCE_PLAN, dialogue: '' })).toBe('No watermark.');
  });

  it.each([
    'a barista says "Here you go, enjoy." with English subs',
    'una barista dice "Here you go, enjoy." con subtítulos en español',
    'a barista says "Here you go, enjoy." with burned-in subs at the bottom',
    'a barista says "Here you go, enjoy." and "Here you go, enjoy." appears on screen',
    'a barista says "Here you go, enjoy." then write SALE across the screen in big letters',
    'a barista says "Here you go, enjoy." and the price $4.50 pops up on screen',
    'a barista says "Here you go, enjoy." and her name appears next to her',
    'a barista says "Here you go, enjoy.", add a CTA: Shop now',
    'a barista says "Here you go, enjoy." as the hashtag #MorningBrew floats up',
    'a barista says "Here you go, enjoy." with animated type flying in',
    'a barista says "Here you go, enjoy." before the end credits roll',
    'a barista says "Here you go, enjoy." in a speech bubble',
    "a barista says \"Here you go, enjoy.\" beside a poster reading 'Grand Opening'",
    'a barista says "Here you go, enjoy." by a chalkboard menu of specials',
    'a barista says "Here you go, enjoy." under a neon sign',
  ])('is held back where the creator may want words on the picture: %s', (userPrompt) => {
    expect(closingOf(userPrompt)).not.toMatch(/no subtitles/i);
  });

  it('is decided by the creator\'s prompt, not by what the planner happened to write', () => {
    const planned = {
      ...SEEDANCE_PLAN,
      environment: 'A cafe with a chalkboard sign behind the counter, the cup\'s label facing the camera.',
      continuityAnchors: ['the brand logo'],
    };

    expect(closingOf('a barista hands over a coffee and says "Here you go, enjoy."', planned)).toBe('No subtitles, no watermark.');
  });

  it('is not doubled where the planner already wrote the ban into a field', () => {
    const prompt = compile('seedance-2-mini', { ...SEEDANCE_PLAN, pacing: 'Smooth motion, no subtitles.' }, { duration: 5, sound: true }, 'a barista hands over a coffee and says "Here you go, enjoy."');

    expect(prompt.match(/subtitles/gi)).toHaveLength(1);
  });
});

describe('review: an exclusion is the creator\'s only where every thing it names follows one of their negations', () => {
  const written = (userPrompt: string, exclusions: string[]) => (
    compile('kling-3.0-video', { ...KLING_PLAN, dialogue: '', exclusions }, { duration: 5, sound: false }, userPrompt)
  );

  it.each([
    ['A woman without makeup talks to the camera', ['no camera shake', 'no extra women'], /camera shake|extra women/],
    ['She does not notice the camera behind her', ['no camera movement', 'no looking at the camera'], /No camera movement|No looking/i],
    ['She says "don\'t forget your coffee" with a smile', ['no coffee', 'no smile'], /No coffee|no smile/],
    ['A barista says "No worries, it is on the house"', ['no extra people in the house', 'no worries'], /No extra people|no worries\./],
    ['A man in a red jacket, no hat', ['no red tint', 'no second man'], /red tint|second man/],
    ['Not a wide shot, show her face', ['no face'], /No face/],
    ['No more than three people in the cafe', ['no people'], /No people\./],
  ] as Array<[string, string[], RegExp]>)('%s: the planner\'s own are not written', (userPrompt, exclusions, planners) => {
    expect(written(userPrompt, exclusions)).not.toMatch(planners);
  });

  it.each([
    ['A man in a red jacket, no hat', ['no hat'], 'No hat.'],
    ['A woman without makeup talks to the camera', ['no makeup'], 'No makeup.'],
    ['Not a wide shot, show her face', ['no wide shot'], 'No wide shot.'],
    ['a runner at sunrise, no text or logos on screen', ['no text', 'no logos'], 'No text, no logos.'],
    ['a runner at sunrise, please don\'t show any logos', ['no logos'], 'No logos.'],
  ] as Array<[string, string[], string]>)('%s: the creator\'s own is', (userPrompt, exclusions, closing) => {
    expect(written(userPrompt, exclusions).endsWith(closing)).toBe(true);
  });

  it('writes a shouted list in lower case, a repeat once, and "exclude" as "no"', () => {
    const prompt = written('a runner at sunrise, NO SUBTITLES, NO LOGOS, exclude people', ['NO SUBTITLES', 'NO LOGOS', 'no logo', 'exclude people']);

    expect(prompt.endsWith('No subtitles, no logos, no people.')).toBe(true);
  });
});

describe('review: one shot of a Kling multi-shot run stays inside 500 counted characters after the safeguards', () => {
  const shotContext: EnhancerContext = {
    duration: 5,
    sound: true,
    isMultiShot: true,
    shotCount: 2,
    shotIndex: 0,
    elementReferences: [{ handle: '@b', displayName: 'Barista' }, { handle: '@cup', displayName: 'Cup' }],
  };

  const LONG_ACTION = 'Steam billows upward in thick white curls as the barista slightly tilts the stainless steel pitcher, swirls the milk in a slow clockwise whirlpool, taps the pitcher twice on the wooden counter to settle the foam, wipes the steam wand with a folded grey cloth, then turns off the brass valve and looks up toward the customer waiting at the counter with a small, tired but genuine smile';
  const withShot = (shot: Record<string, unknown>, more: Record<string, unknown> = {}) => ({
    ...KLING_PLAN,
    ...more,
    shots: [{ ...KLING_PLAN.shots[0], ...shot }],
  });

  it('keeps the sentence that names the creator\'s handles, so the safeguard has none to write back', () => {
    const plan = withShot({
      startState: '@b holds @cup under the active steam wand with intense concentration.',
      actionBeat: 'Steam billows upward as the barista slightly tilts the pitcher, swirls the milk in a slow whirlpool, taps it twice on the counter, wipes the steam wand, then turns off the valve and looks up toward the counter with a small smile.',
      endState: 'The barista smiles at the customer off-camera with steam slowly dissipating around the polished machine.',
      camera: 'Slow push-in from a medium close-up of the hands and machine to a close-up of the face, shallow depth of field.',
    }, { dialogue: '' });
    const prompt = compile('kling-3.0-video', plan, { ...shotContext, sound: false }, '@b steams milk in @cup, no text on screen, no logos');

    expect(countedPromptLength(prompt, 37, ['@b', '@cup'])).toBeLessThanOrEqual(500);
    expect(prompt).toContain('@b holds @cup');
    expect(prompt).not.toContain('Preserve the named reference elements');
    expect(prompt).toContain('No on-screen text, no logos.');
  });

  it('cuts the action\'s later sentences before the creator\'s line or exclusions', () => {
    const line = 'Your oat flat white is almost ready, one more minute.';
    const plan = withShot({
      startState: '',
      endState: '',
      camera: 'Slow push-in from a medium close-up to a close-up of the face.',
      actionBeat: 'Steam billows upward in thick white curls as the barista slightly tilts the stainless steel pitcher, swirls the milk in a slow clockwise whirlpool and taps the pitcher twice on the wooden counter to settle the foam. She wipes the steam wand with a folded grey cloth, turns off the brass valve and looks up toward the customer waiting at the counter with a small, tired but genuine smile on her face.',
    }, { dialogue: `Barista (warmly): "${line}"` });
    const prompt = compile('kling-3.0-video', plan, { ...shotContext, elementReferences: [] }, `a barista steams milk and says "${line}", no text on screen, no logos`);

    expect(prompt.length).toBeLessThanOrEqual(500);
    expect(prompt).toContain('Steam billows upward in thick white curls');
    expect(prompt).toContain(`Barista (warmly): "${line}"`);
    expect(prompt).toContain('No on-screen text, no logos.');
    expect(prompt).not.toContain('Include the exact text');
  });

  it('keeps a line that the action speaks in its last sentence, and never as words to draw', () => {
    const plan = withShot({
      actionBeat: `${LONG_ACTION}. She sets the pitcher down beside the grinder and dries her hands on her apron while the machine ticks as it cools. Then she leans over the counter and says "Almost ready." to the customer.`,
    }, { exclusions: [] });
    const prompt = compile('kling-3.0-video', plan, { ...shotContext, elementReferences: [] }, 'a barista steams milk and says "Almost ready."');

    expect(prompt.length).toBeLessThanOrEqual(500);
    expect(prompt.match(/Almost ready/g)).toHaveLength(1);
    expect(prompt).not.toContain('Include the exact text');
  });

  it('makes room for what a safeguard still has to add', () => {
    // No field names the handle the creator wrote: the safeguard writes it back, inside the cap.
    const prompt = compile('kling-3.0-video', { ...KLING_PLAN, dialogue: '', exclusions: [] }, shotContext, '@b steams milk');

    expect(prompt).toContain('Preserve the named reference elements @b exactly as referenced.');
    expect(countedPromptLength(prompt, 37, ['@b', '@cup'])).toBeLessThanOrEqual(500);
  });

  it('makes that room out of the planner\'s sentences, not the creator\'s line or exclusions', () => {
    // The request names @b and no field of the plan does.
    const prompt = compile('kling-3.0-video', KLING_PLAN, shotContext, `@b, ${KLING_REQUEST}`);

    expect(countedPromptLength(prompt, 37, ['@b', '@cup'])).toBeLessThanOrEqual(500);
    expect(prompt).toContain('Barista (warm and friendly): "Almost ready."');
    expect(prompt).toContain('No on-screen text, no logos.');
    expect(prompt.endsWith('Preserve the named reference elements @b exactly as referenced.')).toBe(true);
  });

  it('an action that is one sentence longer than the cap is cut inside, and still closes', () => {
    const plan = withShot({ startState: '', endState: '', actionBeat: `${LONG_ACTION}, while behind her ${LONG_ACTION.toLowerCase()}.` }, { dialogue: '', exclusions: [], audioCue: '' });
    const prompt = compile('kling-3.0-video', plan, { ...shotContext, sound: false, elementReferences: [] }, 'a barista steams milk');

    expect(prompt.length).toBeLessThanOrEqual(500);
    expect(prompt.length).toBeGreaterThan(300);
    expect(prompt).toMatch(/^Steam billows upward/);
    expect(prompt).toMatch(/[.!?]$/);
  });

  it('the whole sequence, sent as one prompt, closes on the exclusions and stays inside 2,500', () => {
    const sequence: EnhancerContext = { duration: 10, sound: true, isMultiShot: true, shotCount: 2 };
    const short = compile('kling-3.0-video', { ...KLING_PLAN, dialogue: '' }, sequence, 'a barista steams milk, then pours, no text on screen, no logos');

    expect(short).toMatch(/^Shot 1: /);
    expect(short).toContain('\nShot 2: ');
    expect(short.endsWith('No on-screen text, no logos.')).toBe(true);

    const long = {
      ...KLING_PLAN,
      shots: KLING_PLAN.shots.map((shot) => ({ ...shot, actionBeat: `${LONG_ACTION}. `.repeat(4) })),
    };
    const held = compile('kling-3.0-video', long, sequence, KLING_REQUEST);

    expect(held.length).toBeLessThanOrEqual(2500);
  });

  it('Kling O3 holds a shot to the 512 characters Kie takes for one', () => {
    const prompt = compile('kling-o3', { ...KLING_PLAN, exclusions: [] }, { duration: 5, sound: true, isMultiShot: true, shotCount: 2, shotIndex: 0 }, 'a barista steams milk');

    expect(providerPromptRule('kling-o3')?.shotMaxLength).toBe(512);
    expect(prompt.length).toBeLessThanOrEqual(512);
  });
});

describe('review: a shot label is dropped only where the compiler owns the labels, and only a label', () => {
  const withStart = (model: string, startState: string) => compile(model, {
    ...SEEDANCE_PLAN,
    dialogue: '',
    shots: [{ ...SEEDANCE_PLAN.shots[0], startState, camera: 'Close-up.' }],
  }, { duration: 5, sound: false });

  it.each(['kling-o3', 'seedance-1.5-pro'])('%s, whose own rules ask for labels in the text, keeps the planner\'s', (model) => {
    expect(withStart(model, 'Shot 1 (2s): A barista steams milk. Cut to Shot 2 (3s): She pours a leaf into the cup.'))
      .toContain('Shot 1 (2s): A barista steams milk. Cut to Shot 2 (3s): She pours a leaf into the cup.');
    expect(buildEnhancerSystemPrompt('video', model, { duration: 5 }, 'a barista')).not.toContain('"Shot 1:" label');
  });

  it('LTX 2.5 is asked for cuts as sentences, never numbered shots (Lightricks\' guides; paid test T6)', () => {
    const system = buildEnhancerSystemPrompt('video', 'ltx-2.5-fast', { duration: 8 }, 'a noodle stall in the rain, three shots');

    expect(system).toContain('name how it cuts in ("hard cut", "match cut", "dissolve")');
    expect(system).toContain('two to four when the creator asks for cuts');
    expect(system).toContain('Never number the shots ("Shot 1:", "Shot 2:")');
    expect(system).not.toContain('for deliberate cuts write "Shot 1:"');
    expect(system).not.toContain('"Shot 1:" label');
  });

  it('LTX 2.5 compiles one paragraph: the shot, the scene and light, action, camera, then the sound with no label', () => {
    const plan = {
      ...SEEDANCE_PLAN,
      dialogue: '',
      shots: [{
        ...SEEDANCE_PLAN.shots[0],
        startState: 'A wide shot finds the counter in morning light.',
        actionBeat: 'The barista sets a cup down. A hard cut to a close-up of the cup as steam rises from it.',
        endState: '',
        camera: 'Static frame, then a slow push-in on the close-up.',
      }],
    };
    const prompt = compile('ltx-2.5-fast', plan, { duration: 8 });

    expect(prompt.startsWith('A wide shot finds the counter in morning light. A modern, sunlit coffee shop interior with warm wooden accents.')).toBe(true);
    expect(prompt.indexOf('Warm natural morning light')).toBeLessThan(prompt.indexOf('The barista sets a cup down.'));
    expect(prompt).toContain('A hard cut to a close-up of the cup as steam rises from it.');
    expect(prompt.indexOf('A hard cut')).toBeLessThan(prompt.indexOf('Static frame, then a slow push-in'));
    expect(prompt).not.toMatch(/Audio:|Shot \d/);
    expect(prompt.endsWith('Gentle espresso machine hum and soft cafe murmur in the background.')).toBe(true);
  });

  it('LTX 2.5 writes every planned shot in order, each with its cut, camera and line', () => {
    const plan = {
      ...SEEDANCE_PLAN,
      sceneGoal: '',
      subjectAction: '',
      environment: 'A narrow noodle stall on a rainy night under red paper lanterns.',
      ambience: 'Warm lantern light against the blue street.',
      cameraMovement: '',
      audioCue: 'Rain drums on the canvas awning and a pot bubbles.',
      dialogue: 'The chef: "Coming right up!"',
      shots: [
        { index: 1, title: '', startState: 'A wide shot of the stall with umbrellas passing in front.', actionBeat: 'Steam rolls out under the lanterns.', endState: '', camera: 'Static frame.', transition: '', dialogue: '' },
        { index: 2, title: '', startState: 'A close-up of the chef\'s hands.', actionBeat: 'He stretches a rope of noodles until it whips through the steam.', endState: '', camera: 'The camera holds still.', transition: 'hard cut', dialogue: 'The chef: "Coming right up!"' },
        { index: 3, title: '', startState: 'The customer in a yellow raincoat sits at the counter.', actionBeat: 'She lifts the first bite and closes her eyes.', endState: '', camera: 'A slow push-in.', transition: 'Match cut', dialogue: '' },
      ],
    };
    const prompt = compile('ltx-2.5-fast', plan, { duration: 8 });

    // Lightricks' order: the shot's scale and viewpoint, then the scene and its light.
    expect(prompt.startsWith('A wide shot of the stall with umbrellas passing in front. A narrow noodle stall on a rainy night')).toBe(true);
    const order = [
      'Warm lantern light against the blue street.',
      'Steam rolls out under the lanterns.',
      'Static frame.',
      'A hard cut to a close-up of the chef\'s hands.',
      'The camera holds still.',
      // The line said in the middle shot stays in it, before the next cut.
      'The chef: "Coming right up!"',
      // A sentence is never joined to its cut: "A match cut to the customer … sits" says nothing.
      'A match cut. The customer in a yellow raincoat sits at the counter.',
      'She lifts the first bite and closes her eyes.',
      'A slow push-in.',
      'Rain drums on the canvas awning and a pot bubbles.',
    ].map((text) => prompt.indexOf(text));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(prompt.split('Coming right up').length - 1).toBe(1);
    expect(prompt).not.toMatch(/Audio:|Shot \d/);
  });

  it('LTX 2.5 keeps an opening that names its own cut, and names a missing one a hard cut', () => {
    const shots = (second: Record<string, string>) => ({
      ...SEEDANCE_PLAN,
      dialogue: '',
      shots: [
        { ...SEEDANCE_PLAN.shots[0], startState: 'A wide shot of the counter.', actionBeat: 'The barista sets a cup down.', camera: 'Static frame.' },
        { index: 2, title: '', startState: '', actionBeat: 'Steam curls up from the cup.', endState: '', camera: 'Macro, still.', transition: '', dialogue: '', ...second },
      ],
    });
    expect(compile('ltx-2.5-fast', shots({ startState: 'Cut to a macro of the cup.' }), { duration: 8 })).toContain('Cut to a macro of the cup. Steam curls up');
    expect(compile('ltx-2.5-fast', shots({ startState: 'A close-up of the cup.' }), { duration: 8 })).toContain('A hard cut to a close-up of the cup.');
    expect(compile('ltx-2.5-fast', shots({ startState: 'The barista leans in.' }), { duration: 8 })).toContain('A hard cut. The barista leans in.');
    expect(compile('ltx-2.5-fast', shots({ startState: 'Macro detail, cup rim.', transition: 'A slow dissolve' }), { duration: 8 })).toContain('A slow dissolve. Macro detail, cup rim.');
    // A framing too long to join opens its own sentence on a capital; a transition standing alone drops its "to".
    expect(compile('ltx-2.5-fast', shots({ startState: 'a close-up of the barista\'s flour-dusted hands' }), { duration: 8 }))
      .toContain('A hard cut. A close-up of the barista\'s flour-dusted hands.');
    expect(compile('ltx-2.5-fast', shots({ startState: 'A close-up of the cup.', transition: 'whip pan to' }), { duration: 8 }))
      .toContain('Whip pan. A close-up of the cup.');
    expect(compile('ltx-2.5-fast', shots({ startState: 'A close-up of the cup.', transition: 'dissolve into' }), { duration: 8 }))
      .toContain('A dissolve to a close-up of the cup.');
    expect(compile('ltx-2.5-fast', shots({ startState: 'The barista leans in.', transition: 'dissolve into' }), { duration: 8 }))
      .toContain('A dissolve. The barista leans in.');
    // An action that opens on its own cut is not cut into twice; "the cut flowers" is no cut.
    const cutInAction = compile('ltx-2.5-fast', shots({ actionBeat: 'Cut to the steam curling up from the cup.' }), { duration: 8 });
    expect(cutInAction).toContain('Static frame. Cut to the steam curling up from the cup.');
    expect(cutInAction).not.toMatch(/hard cut/i);
    expect(compile('ltx-2.5-fast', shots({ startState: 'The cut flowers sit in a jar.' }), { duration: 8 }))
      .toContain('A hard cut. The cut flowers sit in a jar.');
  });

  it('LTX 2.5 gives a clip with no sound written a quiet bed, never silence', () => {
    const prompt = compile('ltx-2.5-fast', { ...SEEDANCE_PLAN, dialogue: '', audioCue: '' }, { duration: 8 });

    expect(prompt.endsWith('Natural ambient sound only, with no music.')).toBe(true);
    expect(prompt).not.toMatch(/no audio|silen/i);
  });

  it('a field that holds a sequence of its own keeps every label', () => {
    expect(withStart('seedance-2-mini', 'Shot 1: She walks into the cafe. Shot 2: close-up of the cup. Shot 3: she smiles at the camera.'))
      .toContain('Shot 1: She walks into the cafe. Shot 2: close-up of the cup.');
  });

  it.each([
    ['Shot 50-200mm zoom from across the street.', 'Shot 50-200mm zoom from across the street.'],
    ['Shot 24-70mm, handheld, at counter height.', 'Shot 24-70mm, handheld, at counter height.'],
    ['Shot 1-2 seconds after the bell rings above the door.', 'Shot 1-2 seconds after the bell rings above the door.'],
    ['Shot 1 - The barista stands behind the counter.', 'The barista stands behind the counter.'],
    ['Shot 1 (5s): The barista stands behind the counter.', 'The barista stands behind the counter.'],
  ])('%s', (startState, expected) => {
    const prompt = withStart('seedance-2-mini', startState);

    expect(prompt.startsWith(expected)).toBe(true);
  });
});

describe('review: what the first test file left unpinned', () => {
  const silent = { ...SEEDANCE_PLAN, dialogue: '' };

  it('"No watermark" is not written against a creator who asks for one', () => {
    const prompt = compile('seedance-2-mini', silent, { duration: 5, sound: false }, 'A barista waves, with my watermark in the corner');

    expect(prompt).not.toMatch(/no watermark/i);
  });

  it('an exclusion that opens on "without" or "avoid" keeps its own opener', () => {
    const prompt = compile('kling-3.0-video', { ...KLING_PLAN, dialogue: '', exclusions: ['Without any logos', 'avoid lens flare'] }, { duration: 5, sound: false }, 'a runner at sunrise without any logos, avoid lens flare');

    expect(prompt.endsWith('Without any logos, avoid lens flare.')).toBe(true);
  });

  it('six exclusions are written and a seventh is not', () => {
    const things = ['text', 'logos', 'people', 'cars', 'music', 'rain', 'birds'];
    const prompt = compile('kling-3.0-video', { ...KLING_PLAN, dialogue: '', exclusions: things.map((thing) => `no ${thing}`) }, { duration: 5, sound: false }, `a runner at sunrise, ${things.map((thing) => `no ${thing}`).join(', ')}`);

    expect(prompt.endsWith('No text, no logos, no people, no cars, no music, no rain.')).toBe(true);
  });

  it.each(['subjectAction', 'environment', 'startState', 'actionBeat'])('a label at the head of %s is dropped', (field) => {
    const sentence = 'Shot 1: The barista wipes the counter with a cloth.';
    const scene = field === 'subjectAction' || field === 'environment';
    const plan = {
      ...silent,
      ...(scene ? { [field]: sentence } : {}),
      shots: [{ ...SEEDANCE_PLAN.shots[0], ...(scene ? {} : { [field]: sentence }), ...(field === 'subjectAction' ? { actionBeat: '' } : {}) }],
    };
    const prompt = compile('seedance-2-mini', plan, { duration: 5, sound: false });

    expect(prompt).toContain('barista wipes the counter with a cloth');
    expect(prompt).not.toMatch(/Shot 1/);
  });
});

describe('review: the start-frame rule', () => {
  it('does not forbid the words its own example ends on', () => {
    const system = buildEnhancerSystemPrompt('video', 'seedance-2-mini', { duration: 5, hasStartImage: true }, 'make it move');

    expect(system).toContain('stays as pictured');
    expect(system).not.toContain('never write that something is "as pictured"');
  });

  it('is for the shot the frame starts, not for a later shot of a multi-shot run', () => {
    const shot = (shotIndex: number) => buildEnhancerSystemPrompt('video', 'kling-3.0-video', { duration: 5, hasStartImage: true, isMultiShot: true, shotCount: 3, shotIndex }, 'the waiter walks out');

    expect(shot(0)).toContain('leave startState and environment empty');
    expect(shot(1)).not.toContain('leave startState and environment empty');
  });
});

/**
 * From the re-check of the review's fixes (2026-12-15, the same reviewer, at 732707658).
 */
describe('re-check: a shot that fits as compiled keeps its line and exclusions when a safeguard appends', () => {
  const context: EnhancerContext = {
    duration: 5,
    sound: false,
    isMultiShot: true,
    shotCount: 3,
    shotIndex: 0,
    elementReferences: [{ handle: '@mia', displayName: 'Mia' }, { handle: '@serum', displayName: 'Serum' }],
  };
  // The plan names @mia and leaves @serum out, so the safeguard writes @serum back.
  const plan = {
    ...KLING_PLAN,
    environment: 'A bright bathroom with white tiles and a round mirror.',
    ambience: 'Soft daylight.',
    pacing: '',
    continuityAnchors: [],
    dialogue: 'Mia (softly): "Three drops, every morning."',
    shots: [{
      ...KLING_PLAN.shots[0],
      startState: '@mia sits at the vanity facing the mirror.',
      actionBeat: 'She presses three drops onto her cheek and smooths them upward with her fingertips.',
      endState: 'She smiles at her reflection as the light catches her skin.',
      camera: 'Slow push-in from a medium shot to a close-up of her face.',
      transition: '',
    }],
  };
  const request = '@mia applies @serum at the vanity and says "Three drops, every morning.", no text on screen, no logos';
  const counted = (text: string) => countedPromptLength(text, 37, ['@mia', '@serum']);

  it('the compiled shot is inside the cap, and over it with what the safeguard appends', () => {
    const compiled = buildPromptEnhancementArtifacts('video', 'kling-3.0-video', JSON.stringify(plan), context, request).compiledPrompt;
    const guarded = applyPromptEnhancementSafeguardsWithMetadata(request, compiled, context).enhancedPrompt;

    expect(counted(compiled)).toBeLessThanOrEqual(500);
    expect(guarded).toContain('Preserve the named reference elements @serum exactly as referenced.');
  });

  it('the line, the exclusions and the handle are all in the shot the creator is given, inside the cap', () => {
    const prompt = compile('kling-3.0-video', plan, context, request);

    expect(counted(prompt)).toBeLessThanOrEqual(500);
    expect(prompt).toContain('Mia (softly): "Three drops, every morning."');
    expect(prompt).toContain('No on-screen text, no logos.');
    expect(prompt).toContain('Preserve the named reference elements @serum exactly as referenced.');
  });

  it('a prompt cut at its cap is cut between a closing quote and the next sentence', () => {
    const sequence: EnhancerContext = { duration: 10, sound: true, isMultiShot: true, shotCount: 2 };
    const long = {
      ...KLING_PLAN,
      shots: KLING_PLAN.shots.map((shot) => ({ ...shot, actionBeat: 'She says "Almost ready." '.repeat(60) })),
    };
    const held = compile('kling-3.0-video', long, sequence, 'a barista steams milk');

    expect(held.length).toBeLessThanOrEqual(2500);
    expect(held).toMatch(/["”.]$/);
  });

  it('the hold after the safeguards is for the Kling shot models: another model\'s budget is not a limit', () => {
    const compiled = `${'A quiet street at dawn with long shadows. '.repeat(23)}`.trim();
    const request = 'a quiet street with a sign reading "OPEN"';
    const withModel = applyPromptEnhancementSafeguardsWithMetadata(request, compiled, {}, 'z-image').enhancedPrompt;

    expect(withModel).toBe(applyPromptEnhancementSafeguardsWithMetadata(request, compiled, {}).enhancedPrompt);
    expect(withModel).toContain('Include the exact text "OPEN" verbatim.');
  });
});

describe('re-check: a list after one negation is kept whole', () => {
  const written = (userPrompt: string, exclusions: string[]) => (
    compile('kling-3.0-video', { ...KLING_PLAN, dialogue: '', exclusions }, { duration: 5, sound: false }, userPrompt)
  );

  it.each([
    ['a runner at sunrise, no text, logos or watermarks', ['no text', 'no logos', 'no watermarks'], 'No text, no logos, no watermarks.'],
    ['a runner at sunrise. No text, logos, or people in the background', ['no text', 'no logos', 'no people in the background'], 'No text, no logos, no people in the background.'],
    ['a runner at sunrise without text, logos or music', ['no text', 'no logos', 'no music'], 'No text, no logos, no music.'],
    ['a runner at sunrise, no text or logos', ['no text', 'no logos'], 'No text, no logos.'],
    ['a runner at sunrise, no text, no logos, no people', ['no text', 'no logos', 'no people'], 'No text, no logos, no people.'],
  ] as Array<[string, string[], string]>)('%s', (userPrompt, exclusions, closing) => {
    expect(written(userPrompt, exclusions).endsWith(closing)).toBe(true);
  });

  it.each([
    ['a man in a red jacket, no hat, red scarf', ['no red scarf'], /red scarf\.$/],
    ['a man with no hat, smiling and waving at the camera', ['no waving', 'no camera'], /No waving|no camera/i],
    ['a woman at a market, not without her cap', ['no cap'], /No cap/],
  ] as Array<[string, string[], RegExp]>)('what follows a comma is no list unless it closes as one: %s', (userPrompt, exclusions, planners) => {
    expect(written(userPrompt, exclusions)).not.toMatch(planners);
  });
});

describe('re-check: the creator\'s own ban is read however it is worded', () => {
  const silent = { ...SEEDANCE_PLAN, dialogue: '', exclusions: [] };
  const closingOf = (userPrompt: string, plan: Record<string, unknown> = silent) => (
    /[^.]*\.$/.exec(compile('seedance-2-mini', plan, { duration: 5, sound: true }, userPrompt))?.[0].trim()
  );

  it.each([
    ['A barista waves, without a watermark', 'No watermark.'],
    ['A barista waves, don\'t add a watermark', 'No watermark.'],
    ['A barista waves, no visible watermark', 'No watermark.'],
    ['A barista waves, avoid subtitles', 'No subtitles, no watermark.'],
    ['A barista waves, I don\'t want subtitles', 'No subtitles, no watermark.'],
    ['A barista waves, no burned-in subtitles', 'No subtitles, no watermark.'],
    ['A barista waves, no English subtitles', 'No subtitles, no watermark.'],
    ['A barista waves, never any subtitles', 'No subtitles, no watermark.'],
    ['A barista waves, no text', 'No on-screen text, no watermark.'],
    ['A barista waves, don\'t show any text', 'No on-screen text, no watermark.'],
    ['A barista waves, no subtitles or watermark', 'No subtitles, no watermark.'],
    ['A barista waves, no watermark or subtitles', 'No subtitles, no watermark.'],
  ])('%s', (userPrompt, closing) => {
    expect(closingOf(userPrompt)).toBe(closing);
  });

  it('"no logo or watermark in the corner" bans the watermark', () => {
    expect(compile('seedance-2-mini', silent, { duration: 5, sound: true }, 'A barista waves, no logo or watermark in the corner'))
      .toMatch(/no watermark\.$/i);
  });

  it('"text" in a story is not a ban on words on the picture', () => {
    expect(closingOf('A barista waits by the window with no text message from her friend yet')).toBe('No watermark.');
  });

  it('the creator\'s wording and the app\'s wording of one ban are written once', () => {
    const prompt = compile('seedance-2-mini', { ...silent, exclusions: ['no text on screen'] }, { duration: 5, sound: true }, 'A barista waves, no text on screen');

    expect(prompt).toMatch(/No text on screen, no watermark\.$/);
  });
});

describe('re-check: the word list that clears a talking clip for "No subtitles" is English', () => {
  const closingOf = (userPrompt: string) => (
    /[^.]*\.$/.exec(compile('seedance-2-mini', SEEDANCE_PLAN, { duration: 5, sound: true }, userPrompt))?.[0].trim()
  );

  it.each([
    'una barista dice "Here you go, enjoy." con texto en pantalla',
    'ek barista bolti hai "Here you go, enjoy." aur screen par uska naam likha aaye',
    'seorang barista berkata "Here you go, enjoy." dengan teks di layar',
    'eine Barista sagt "Here you go, enjoy." mit Schrift im Bild',
  ])('a prompt that does not read as English gets no ban of the app\'s: %s', (userPrompt) => {
    expect(closingOf(userPrompt)).toBe('No watermark.');
  });

  it.each([
    'a baker says "Here you go, enjoy."',
    'woman says "Here you go, enjoy."',
    'she whispers "Here you go, enjoy."',
  ])('a short English prompt with a verb of speech is English: %s', (userPrompt) => {
    expect(closingOf(userPrompt)).toBe('No subtitles, no watermark.');
  });

  it('an English prompt with an accented word is still English', () => {
    expect(closingOf('a barista in a café hands over a coffee and says "Here you go, enjoy."')).toBe('No subtitles, no watermark.');
  });
});

/**
 * From the last look at the re-check's fixes (2026-12-15, the same reviewer, at fba723221).
 */
describe('last look: what a creator asks for after "and" is not ruled out with what came before it', () => {
  const silent = { ...SEEDANCE_PLAN, dialogue: '', exclusions: [] };
  const closing = (userPrompt: string) => compile('seedance-2-mini', silent, { duration: 5, sound: true }, userPrompt);

  it.each([
    'A barista waves, no music and add subtitles',
    'A barista waves, no voiceover and add captions',
    'A barista waves, without makeup and with subtitles',
    'A barista waves, no sound and subtitles on',
    'A barista waves, no hat, and subtitles in English at the bottom',
    'A barista waves, no music, add subtitles',
    'A barista waves, no music but add subtitles',
  ])('%s', (userPrompt) => {
    expect(closing(userPrompt)).not.toMatch(/no (?:subtitles|captions)/i);
    expect(closing(userPrompt)).toMatch(/No watermark\.$/);
  });

  it('"no cuts and put my watermark in the corner" bans no watermark', () => {
    expect(closing('A barista waves, no cuts and put my watermark in the corner')).not.toMatch(/no watermark/i);
  });

  it.each([
    ['A barista waves, no subtitles and watermarks', 'No subtitles, no watermark.'],
    ['A barista waves, no text and logos', 'No on-screen text, no watermark.'],
    ['A barista waves, no text please', 'No on-screen text, no watermark.'],
    ['A barista waves, no text at all', 'No on-screen text, no watermark.'],
    ['A barista waves, no text anywhere', 'No on-screen text, no watermark.'],
  ])('"and" still carries a ban to a bare name, and plain wordings are read: %s', (userPrompt, expected) => {
    expect(/[^.]*\.$/.exec(closing(userPrompt))?.[0].trim()).toBe(expected);
  });

  it('"no English text" is not a ban on every word on the picture', () => {
    expect(closing('A shop sign in Hindi lettering behind a barista, no English text')).not.toMatch(/no on-screen text/i);
  });

  it.each([
    [['no text'], 'A barista waves, no text', 'No text, no watermark.'],
    [['no subs'], 'A barista waves, no subs', 'No subs, no watermark.'],
  ] as Array<[string[], string, string]>)('the planner\'s echo %j and the app\'s wording of it are one ban', (exclusions, userPrompt, expected) => {
    const prompt = compile('seedance-2-mini', { ...silent, exclusions }, { duration: 5, sound: true }, userPrompt);

    expect(/[^.]*\.$/.exec(prompt)?.[0].trim()).toBe(expected);
  });

  it.each([
    ['a runner at sunrise, no text, logos, watermarks', ['no text', 'no logos', 'no watermarks'], 'No text, no logos, no watermarks.'],
    ['a runner at sunrise, no people and bright morning light', ['no people', 'no bright light'], 'No people.'],
  ] as Array<[string, string[], string]>)('lists on Kling: %s', (userPrompt, exclusions, expected) => {
    const prompt = compile('kling-3.0-video', { ...KLING_PLAN, dialogue: '', exclusions }, { duration: 5, sound: false }, userPrompt);

    expect(prompt.endsWith(expected)).toBe(true);
  });
});

/**
 * From the look at the last-look fix (2026-12-15, the same reviewer, at d75a1bbc2).
 */
describe('look: an ask that follows a negation with no "and" before it is not ruled out', () => {
  const silent = { ...SEEDANCE_PLAN, dialogue: '', exclusions: [] };
  const closing = (userPrompt: string) => compile('seedance-2-mini', silent, { duration: 5, sound: true }, userPrompt);

  it.each([
    'A barista waves, no music with subtitles',
    'A barista waves, no music add subtitles',
    'A barista waves, no voiceover just captions',
    'A barista waves, no sound only subtitles',
    'A barista waves, no talking with subtitles instead',
    'A barista waves, no music, add subtitles or captions',
    'A barista waves, no voiceover, just captions and music',
    'A barista waves, no music, with subtitles, and a logo',
    'A barista waves, no cuts, show subtitles or captions',
    'A barista waves, no voiceover, captions',
    'A barista waves, no music, subtitles',
  ])('%s', (userPrompt) => {
    expect(closing(userPrompt)).not.toMatch(/no (?:subtitles|captions)/i);
    expect(closing(userPrompt)).toMatch(/No watermark\.$/);
  });

  it('"no filters plus a watermark" bans no watermark', () => {
    expect(closing('A barista waves, no filters plus a watermark')).not.toMatch(/no watermark/i);
  });

  it.each([
    ['A barista waves, no subtitles or captions', 'No subtitles, no captions, no watermark.'],
    ['A barista waves, no logo but my watermark', null],
    ['A barista waves, no subtitles, captions or watermark', 'No subtitles, no captions, no watermark.'],
    ['A barista waves, no subtitles and watermarks', 'No subtitles, no watermark.'],
  ] as Array<[string, string | null]>)('the bans that must stay bans do: %s', (userPrompt, expected) => {
    if (expected === null) {
      expect(closing(userPrompt)).not.toMatch(/no watermark/i);
    } else {
      expect(/[^.]*\.$/.exec(closing(userPrompt))?.[0].trim()).toBe(expected);
    }
  });

  it('a list of single words needs two of them after the first thing', () => {
    const written = (userPrompt: string, exclusions: string[]) => (
      compile('kling-3.0-video', { ...KLING_PLAN, dialogue: '', exclusions }, { duration: 5, sound: false }, userPrompt)
    );

    expect(written('a runner at sunrise, no text, logos, watermarks', ['no text', 'no logos', 'no watermarks']).endsWith('No text, no logos, no watermarks.')).toBe(true);
    expect(written('a runner at sunrise, no music, birdsong', ['no music', 'no birdsong']).endsWith('No music.')).toBe(true);
  });
});
