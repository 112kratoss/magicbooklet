import { describe, expect, it } from 'vitest';

import {
  applyPromptEnhancementSafeguardsWithMetadata,
  buildEnhancerSystemPrompt,
  buildPromptEnhancementArtifacts,
  getPlannerResponseSchema,
  type EnhancerContext,
} from '@/lib/prompt-enhancer';
import { getEnhancerPlaybookById } from '@/lib/prompt-enhancer-playbooks';
import { providerPromptRule } from '../../ugc-mobile/lib/model-catalog/provider-prompt-limits';

/**
 * HappyWan, Wan 3.0 and MiniMax H3 each publish a prompt grammar of their own, and until
 * 2026-12-14 all three were written the Wan 2.2 rewriter's single paragraph or a "0-5s:"
 * timeline. The planner still writes the sentences; the labels, the seconds, the marks around a
 * spoken line and the field names are the compiler's, so each model reads its own grammar
 * whatever the planner did.
 */

function enhanced(model: string, plan: Record<string, unknown>, context: EnhancerContext, userPrompt: string): string {
  const compiled = buildPromptEnhancementArtifacts('video', model, JSON.stringify(plan), context, userPrompt)
    .compiledPrompt;
  return applyPromptEnhancementSafeguardsWithMetadata(userPrompt, compiled, context, model).enhancedPrompt;
}

const count = (text: string, needle: string) => text.split(needle).length - 1;

const BAKER_REQUEST = 'a baker opens her shop at dawn and says "Morning, everyone.", warm, no subtitles';

const BAKER_PLAN = {
  sceneGoal: 'A warm, quiet slice-of-life short: a baker opens her shop at dawn.',
  subjectAction: 'A baker opens her shop.',
  environment: 'A narrow cobbled street in pale blue light, the shop shutters half up.',
  cameraMovement: 'Slow push in.',
  continuityAnchors: ['the flour-dusted apron', 'the red shop door'],
  ambience: 'Soft dawn light with a warm glow from inside the shop.',
  audioCue: '{metal shutter rattling} {a single bell chime} Soft piano enters, quieter than the voice.',
  pacing: 'Unhurried.',
  dialogue: 'Baker (softly): "Morning, everyone."',
  durationBudget: '10s',
  exclusions: ['no subtitles', 'no lens flare'],
  shots: [
    {
      index: 1,
      title: 'Shutters',
      startState: '',
      actionBeat: 'Wide shot at eye level: she lifts the shutter and her breath fogs in the cold.',
      endState: '',
      camera: 'Fixed camera.',
      transition: '',
      dialogue: '',
    },
    {
      index: 2,
      title: 'Sign',
      startState: '',
      actionBeat: 'Medium close-up: she flips the sign and turns to the street.',
      endState: '',
      camera: 'Slow push in.',
      transition: '',
      dialogue: 'Baker (softly): "Morning, everyone."',
    },
  ],
};

describe('a HappyWan clip of more than one beat', () => {
  const prompt = enhanced('happywan', BAKER_PLAN, { duration: 10, sound: true }, BAKER_REQUEST);
  const lines = prompt.split('\n');

  it('opens on what holds for the whole clip: the overview, the place, the look and the pace', () => {
    expect(lines[0]).toBe(
      'A warm, quiet slice-of-life short: a baker opens her shop at dawn. A narrow cobbled street in pale blue light, the shop shutters half up. Soft dawn light with a warm glow from inside the shop. Unhurried.',
    );
  });

  it('numbers its shots and gives each its seconds, end to end', () => {
    expect(lines[1]).toMatch(/^Shot 1 \(0-5s\): Wide shot at eye level: she lifts the shutter/);
    expect(lines[2]).toMatch(/^Shot 2 \(5-10s\): Medium close-up: she flips the sign/);
    expect(lines[1]).toContain('Fixed camera.');
  });

  it('writes the spoken line once, in the corner brackets HappyWan reads as speech', () => {
    expect(lines[2]).toMatch(/Slow push in\. Baker \(softly\): 「Morning, everyone\.」$/);
    expect(count(prompt, 'Morning, everyone')).toBe(1);
    expect(prompt).not.toContain('"Morning, everyone."');
  });

  it('writes the sound the planner scripted, effects in their braces', () => {
    expect(prompt).toContain('{metal shutter rattling} {a single bell chime} Soft piano enters, quieter than the voice.');
  });

  it('closes on what the creator ruled out and the watermark, and nothing of the planner\'s', () => {
    expect(lines.at(-1)).toBe('No subtitles, no watermark.');
    expect(prompt).not.toContain('lens flare');
    expect(prompt).toContain('Keep the flour-dusted apron and the red shop door the same in every shot.');
  });

  it('leaves the safeguard nothing to put back', () => {
    expect(prompt).not.toContain('Include the exact text');
  });

  it.each([
    ['off', { duration: 10, sound: false }],
    ['left unsaid', { duration: 10 }],
  ] as Array<[string, EnhancerContext]>)('with sound %s, writes no sound and still the creator\'s line', (_state, context) => {
    const silent = enhanced('happywan', BAKER_PLAN, context, BAKER_REQUEST);

    expect(silent).not.toContain('{');
    expect(silent).not.toContain('piano');
    expect(count(silent, '「Morning, everyone.」')).toBe(1);
  });
});

describe('a HappyWan clip of one beat', () => {
  const plan = {
    ...BAKER_PLAN,
    sceneGoal: 'An epic hand-painted fantasy short of a lone knight at sunset.',
    dialogue: '',
    audioCue: '',
    exclusions: [],
    shots: [{
      index: 1,
      title: '',
      startState: 'A lone knight in worn steel armour stands on a windswept cliff.',
      actionBeat: 'His cloak snaps in the wind as waves break far below.',
      endState: '',
      camera: 'Low angle, slow push in.',
      transition: '',
    }],
  };
  const prompt = enhanced('happywan', plan, { duration: 5, sound: false }, 'a knight on a cliff at sunset, epic');

  it('is one paragraph with no shot label, the overview and then the action', () => {
    expect(prompt).not.toContain('\n');
    expect(prompt).not.toMatch(/Shot \d/);
    // The kind of video is in the overview and nowhere else, so it is written.
    expect(prompt).toMatch(/^An epic hand-painted fantasy short of a lone knight at sunset\. A lone knight in worn steel armour stands on a windswept cliff\./);
  });

  it('closes on the watermark alone where nobody speaks', () => {
    expect(prompt).toMatch(/No watermark\.$/);
    expect(prompt).not.toMatch(/subtitles/i);
  });
});

const CAFE_REQUEST = 'a chat in a cafe: she laughs and says "I almost missed the train", he grins and replies "You always do"';

const CAFE_PLAN = {
  sceneGoal: 'A relaxed two-shot conversation in a cafe.',
  subjectAction: 'Two friends talk at a cafe table.',
  environment: 'A small cafe with window light and a marble table.',
  cameraMovement: 'Fixed shot, camera static.',
  continuityAnchors: [],
  ambience: 'Soft daylight, warm tones.',
  audioCue: 'Soft cafe ambience, cups clinking.',
  pacing: '',
  dialogue: 'Maya says (laughing): "I almost missed the train." Leo says (grinning): "You always do."',
  durationBudget: '8s',
  exclusions: [],
  shots: [
    {
      index: 1,
      title: '',
      startState: 'Medium two-shot of Maya and Leo at the table.',
      actionBeat: 'Maya laughs and leans back in her chair.',
      endState: '',
      camera: 'Fixed shot, camera static.',
      transition: '',
      dialogue: 'Maya says (laughing): "I almost missed the train."',
    },
    {
      index: 2,
      title: '',
      startState: 'Hard cut to a close-up of Leo.',
      actionBeat: 'Leo grins and shakes his head.',
      endState: '',
      camera: 'Fixed shot, camera static.',
      transition: '',
      dialogue: 'Leo says (grinning): "You always do."',
    },
  ],
};

describe('a Wan 3.0 clip of more than one beat', () => {
  const prompt = enhanced('wan-3.0', CAFE_PLAN, { duration: 8, sound: true }, CAFE_REQUEST);

  it('labels its shots as Alibaba\'s guide does', () => {
    expect(prompt).toContain('\nShot 1 [0-4s] Medium two-shot of Maya and Leo at the table.');
    expect(prompt).toContain('\nShot 2 [4-8s] Hard cut to a close-up of Leo.');
  });

  it('keeps each speaker\'s line in straight quotes, once, in its own shot', () => {
    expect(prompt).toMatch(/Shot 1 \[0-4s\][^\n]* Maya says \(laughing\): "I almost missed the train\."/);
    expect(prompt).toMatch(/Shot 2 \[4-8s\][^\n]* Leo says \(grinning\): "You always do\."/);
    expect(count(prompt, 'I almost missed the train')).toBe(1);
    expect(count(prompt, 'You always do')).toBe(1);
  });

  it('asks for lip sync after speech, and not for silence', () => {
    expect(prompt).toContain('Lip sync.');
    expect(prompt).not.toMatch(/no dialogue/i);
  });

  it('writes a line no shot holds after the shots, under its speaker', () => {
    const unspoken = enhanced('wan-3.0', {
      ...CAFE_PLAN,
      shots: [CAFE_PLAN.shots[0], { ...CAFE_PLAN.shots[1], dialogue: '' }],
    }, { duration: 8, sound: true }, CAFE_REQUEST);

    expect(unspoken).toMatch(/\nLeo says \(grinning\): "You always do\." Lip sync\./);
    expect(count(unspoken, 'You always do')).toBe(1);
    expect(count(unspoken, 'I almost missed the train')).toBe(1);
  });

  it('marks a line where the shot already speaks it in a form the speech proof knows, and writes it once', () => {
    const narrated = enhanced('wan-3.0', {
      ...CAFE_PLAN,
      shots: [
        { ...CAFE_PLAN.shots[0], actionBeat: 'Maya says "I almost missed the train." and laughs.' },
        CAFE_PLAN.shots[1],
      ],
    }, { duration: 8, sound: true }, CAFE_REQUEST);

    expect(count(narrated, 'I almost missed the train')).toBe(1);
  });

  it('writes a line twice at worst, never loses it, where the shot speaks it in a form the proof does not know', () => {
    const narrated = enhanced('wan-3.0', {
      ...CAFE_PLAN,
      shots: [
        { ...CAFE_PLAN.shots[0], actionBeat: 'Laughing at the memory, she tells him "I almost missed the train."' },
        CAFE_PLAN.shots[1],
      ],
    }, { duration: 8, sound: true }, CAFE_REQUEST);

    expect(count(narrated, 'I almost missed the train')).toBeGreaterThanOrEqual(1);
    expect(count(narrated, 'I almost missed the train')).toBeLessThanOrEqual(2);
  });
});

describe('a Wan 3.0 clip of one take', () => {
  const plan = {
    ...CAFE_PLAN,
    sceneGoal: 'A brooding fantasy scene at sunset.',
    dialogue: '',
    audioCue: 'Wind and distant surf.',
    shots: [{
      index: 1,
      title: '',
      startState: 'A lone knight stands on a windswept cliff.',
      actionBeat: 'His cloak snaps in the wind.',
      endState: '',
      camera: 'Low angle, slow push in.',
      transition: '',
    }],
  };
  const request = 'a lone knight stands on a windswept cliff at sunset, one continuous shot';

  it('says so on its first line', () => {
    expect(enhanced('wan-3.0', plan, { duration: 5, sound: true }, request))
      .toMatch(/^Generate single shot\. A brooding fantasy scene at sunset\. A lone knight/);
  });

  it('rules dialogue out where the creator asked for none, with sound on', () => {
    expect(enhanced('wan-3.0', plan, { duration: 5, sound: true }, `${request}, no dialogue`))
      .toMatch(/Wind and distant surf\. .*No dialogue, no watermark\.$/);
    expect(enhanced('wan-3.0', plan, { duration: 5, sound: false }, `${request}, no dialogue`).match(/no dialogue/gi) ?? [])
      .toHaveLength(0);
  });

  it.each([
    'a lone knight stands on a windswept cliff at sunset, one continuous shot',
    'Two friends catch up over coffee and laugh',
    'A teacher explains fractions to her class',
    'A podcast host greets the audience and introduces the guest',
    'A news anchor reads the headlines to camera',
    'A couple argues in the kitchen',
    'A vlogger reviews the new phone to camera',
    'A UGC ad: a woman recommends the serum',
    'A comedian does stand-up',
    'Voice over about the history of the lighthouse',
    'Una mujer le dice hola a la cámara',
  ])('does not judge a clip silent by itself: %s', (creatorsPrompt) => {
    expect(enhanced('wan-3.0', plan, { duration: 5, sound: true }, creatorsPrompt)).not.toMatch(/no dialogue/i);
  });
});

const H3_REQUEST = 'a baker opens her shop at sunrise and says "First batch of the day."';

const H3_PLAN = {
  sceneGoal: 'Live-action, a medium-wide shot of a street bakery before sunrise.',
  subjectAction: 'A baker opens her shop.',
  environment: '',
  cameraMovement: 'The camera pushes in with small amplitude at slow speed.',
  continuityAnchors: [],
  ambience: '',
  audioCue: 'Shutters scrape up over a quiet street. Trays clink inside.',
  pacing: '',
  dialogue: 'Baker (S1): "First batch of the day."',
  durationBudget: '6s',
  music: 'A soft acoustic guitar at a moderate tempo with sparse upright bass.',
  dialogueLanguage: 'English',
  shots: [
    {
      index: 1,
      title: '',
      startState: '',
      actionBeat: 'The baker lifts the shutters of her shop.',
      endState: '',
      camera: 'The camera pushes in with small amplitude at slow speed.',
      transition: '',
      dialogue: 'The baker, a calm woman with a slightly raspy voice (S1), says: "First batch of the day."',
    },
    {
      index: 2,
      title: '',
      startState: 'a close-up of the steaming loaf',
      actionBeat: 'Steam rises from a freshly sliced loaf.',
      endState: '',
      camera: 'The camera holds a static shot.',
      transition: '',
      dialogue: '',
    },
  ],
};

describe('a MiniMax H3 clip from text', () => {
  const prompt = enhanced('minimax-h3', H3_PLAN, { duration: 6 }, H3_REQUEST);
  const [description, soundscape, music] = prompt.split('\n\n');

  it('is the three fields of MiniMax\'s own guide, in order', () => {
    expect(description).toMatch(/^integrated_multimodal_description: \[Shot 1\] Live-action, a medium-wide shot of a street bakery before sunrise\./);
    expect(soundscape).toBe('overall_soundscape: Shutters scrape up over a quiet street. Trays clink inside.');
    expect(music).toBe('non_diegetic_music: A soft acoustic guitar at a moderate tempo with sparse upright bass.');
  });

  it('gives the first shot no time and opens each later one on its cut time', () => {
    expect(description).toContain('[Shot 2] At 00:03.000, the camera cuts to a close-up of the steaming loaf. Steam rises from a freshly sliced loaf.');
    expect(description).not.toMatch(/\[Shot 1\] At /);
    expect(prompt).not.toMatch(/\d-\ds:|Audio:/);
  });

  it('writes the line once, in the dialogue mark with its language, in the shot that speaks it', () => {
    expect(description).toContain('at slow speed. The baker, a calm woman with a slightly raspy voice (S1), says: <d>[English] First batch of the day.</d> [Shot 2]');
    expect(count(prompt, 'First batch of the day')).toBe(1);
    expect(prompt).not.toContain('Include the exact text');
  });

  it('tags a line with the language the planner names', () => {
    const spanish = enhanced('minimax-h3', {
      ...H3_PLAN,
      dialogue: 'Chef (S1): "Buen provecho."',
      dialogueLanguage: 'Spanish',
      shots: [{ ...H3_PLAN.shots[0], actionBeat: 'The chef sets the plate down.', dialogue: 'The chef (S1) says: "Buen provecho."' }],
    }, { duration: 6 }, 'un chef presenta un plato y dice "Buen provecho."');

    expect(spanish).toContain('<d>[Spanish] Buen provecho.</d>');
  });

  it('follows the cut with a sentence where the start state is one', () => {
    const sentence = enhanced('minimax-h3', {
      ...H3_PLAN,
      shots: [H3_PLAN.shots[0], { ...H3_PLAN.shots[1], startState: 'The customer sits at a corner table.' }],
    }, { duration: 6 }, H3_REQUEST);

    expect(sentence).toContain('[Shot 2] At 00:03.000, the camera cuts to a new shot. The customer sits at a corner table. Steam rises');
  });

  it('writes N/A for a score nobody asked for, and for the soundscape only on a clip asked to be silent', () => {
    const noScore = { ...H3_PLAN, music: '', audioCue: '' };

    expect(enhanced('minimax-h3', noScore, { duration: 6 }, H3_REQUEST))
      .toMatch(/overall_soundscape: Natural ambient sound of the scene\.\n\nnon_diegetic_music: N\/A$/);
    expect(enhanced('minimax-h3', { ...noScore, dialogue: '', shots: [H3_PLAN.shots[1]] }, { duration: 6 }, 'a silent clip of steam rising from bread'))
      .toMatch(/overall_soundscape: N\/A\n\nnon_diegetic_music: N\/A$/);
  });

  it('holds the prompt inside the 7,000 characters Kie takes', () => {
    expect(getEnhancerPlaybookById('minimax-h3')?.budget.maxChars).toBe(6500);
    expect(providerPromptRule('minimax-h3')?.maxLength).toBe(7000);
  });
});

describe('a MiniMax H3 clip from a frame or from reference files', () => {
  it.each([
    ['a start frame', { duration: 6, hasStartImage: true }],
    ['reference pictures', { duration: 6, referenceImageCount: 2 }],
    ['a reference clip', { duration: 6, hasReferenceVideo: true }],
    ['named elements', { duration: 6, elementReferences: [{ handle: '@baker', displayName: 'Baker' }] }],
  ] as Array<[string, EnhancerContext]>)('with %s keeps the timeline it had', (_what, context) => {
    const prompt = enhanced('minimax-h3', H3_PLAN, context, H3_REQUEST);

    expect(prompt).toMatch(/^Live-action, a medium-wide shot/);
    expect(prompt).toContain('0-3s:');
    expect(prompt).toContain('Audio:');
    expect(prompt).not.toContain('integrated_multimodal_description');
  });
});

describe('what each planner is told', () => {
  it('HappyWan and Wan 3.0 plan one shot per beat, a single take as one, and have a place for exclusions', () => {
    for (const model of ['happywan', 'happywan-prime', 'wan-3.0', 'wan-3.0-prime']) {
      const system = buildEnhancerSystemPrompt('video', model, { duration: 10, sound: true }, BAKER_REQUEST);

      expect(system).toContain('one entry in shots per beat');
      expect(system).toContain('one the creator wants as a single take, has 1');
      expect(system).toContain('"exclusions":[]');
      expect(system).toContain('goes in the dialogue of the shot it is said in');
      expect(system).toContain('"transition":"","dialogue":""}]');
      expect(getEnhancerPlaybookById(model)?.compilerProfile).toBe('shot-script');
      const schema = getPlannerResponseSchema(model) as { required: string[]; properties: { shots: { items: { required: string[] } } } };
      expect(schema.required).toContain('exclusions');
      expect(schema.properties.shots.items.required).toContain('dialogue');
    }
  });

  it('neither is told the Wan 2.2 rewriter\'s rules any more', () => {
    for (const model of ['happywan', 'wan-3.0']) {
      const system = buildEnhancerSystemPrompt('video', model, { duration: 10, sound: true }, BAKER_REQUEST);

      expect(system).not.toMatch(/at most four aesthetic settings|one beat per five seconds|single unbroken scene|legible in-video text|No server-side extender/);
    }
  });

  it('the word target follows the clip\'s length', () => {
    expect(buildEnhancerSystemPrompt('video', 'happywan', { duration: 5 }, 'a knight')).toContain('Target length: 40–90 words for a 5-second clip.');
    expect(buildEnhancerSystemPrompt('video', 'happywan', { duration: 20 }, 'a knight')).toContain('Target length: 200–500 words for a 20-second clip.');
    expect(buildEnhancerSystemPrompt('video', 'wan-3.0', { duration: 12 }, 'a knight')).toContain('Target length: 90–220 words for a 12-second clip.');
    expect(buildEnhancerSystemPrompt('video', 'happywan', {}, 'a knight')).toContain('Target length: 60–240 words.');
  });

  it('MiniMax H3 has a field for the score and one for the line\'s language', () => {
    const system = buildEnhancerSystemPrompt('video', 'minimax-h3', { duration: 6 }, H3_REQUEST);

    expect(system).toContain('"music":"","dialogueLanguage":""');
    expect(system).toContain('music is a score from outside the scene');
    expect((getPlannerResponseSchema('minimax-h3')?.required as string[])).toEqual(expect.arrayContaining(['music', 'dialogueLanguage']));
    expect(system).not.toMatch(/accurate lip sync|honors closing exclusion/);
    // MiniMax's guide: every field in English, the line and on-screen words in their own language.
    expect(system).toContain('Write every field in English');
  });

  it('no other model\'s plan gains a field', () => {
    for (const model of ['veo-3.1', 'kling-3.0-turbo', 'vidu-q4']) {
      const system = buildEnhancerSystemPrompt('video', model, { duration: 6 }, 'a dog runs');

      expect(system).not.toContain('"music"');
      expect(system).not.toContain('"dialogueLanguage"');
      expect(system).not.toContain('goes in the dialogue of the shot it is said in');
      expect(system).not.toContain('"transition":"","dialogue":""');
      const schema = getPlannerResponseSchema(model) as { properties: { shots: { items: { required: string[] } } } };
      expect(schema.properties.shots.items.required).not.toContain('dialogue');
    }
  });

  it('Kling 4.0 and Seedance 2.5, shot scripts since 2026-12-16, gain a shot\'s line and none of H3\'s fields', () => {
    for (const model of ['kling-4.0', 'seedance-2-5']) {
      const system = buildEnhancerSystemPrompt('video', model, { duration: 6 }, 'a dog runs');

      expect(system).not.toContain('"music"');
      expect(system).not.toContain('"dialogueLanguage"');
      expect(system).toContain('goes in the dialogue of the shot it is said in');
    }
  });
});

/**
 * From the review of this change (2026-12-15, one reviewer, hand-made plans beside the base).
 * Each block is one of its findings, on the inputs it was shown with.
 */
const TALK_MODELS = ['happywan', 'wan-3.0', 'minimax-h3'] as const;
const LINE = 'Fresh bread, every morning.';
const shotOf = (overrides: Record<string, unknown>) => ({
  index: 1, title: '', startState: '', actionBeat: 'The baker lifts the shutter of her shop.', endState: '', camera: 'Slow push-in.', transition: '', dialogue: '', ...overrides,
});
const planOf = (overrides: Record<string, unknown>, shots: Array<Record<string, unknown>>) => ({
  sceneGoal: 'A warm slice-of-life short.', subjectAction: 'A baker opens her shop.', environment: 'A cobbled street at dawn.',
  cameraMovement: 'Slow push-in.', continuityAnchors: [], ambience: 'Warm tungsten light.', audioCue: 'A metal shutter rattles.',
  pacing: 'Unhurried.', dialogue: '', durationBudget: '8s', exclusions: [], music: '', dialogueLanguage: '',
  ...overrides,
  shots: shots.map((shot, index) => ({ ...shot, index: index + 1 })),
});
const twoShots = (second: Record<string, unknown>, first: Record<string, unknown> = {}) => [
  shotOf(first),
  shotOf({ actionBeat: 'She sets a tray of loaves in the window.', startState: 'a close-up of the tray', ...second }),
];
const TALK: EnhancerContext = { duration: 8, sound: true };

describe('review: a dialogue field with no line in it is not put in speech marks', () => {
  it.each(TALK_MODELS)('%s: "nobody speaks" in a shot is no line', (model) => {
    for (const field of ['No dialogue.', '(no speech)', 'Silent.', 'None', 'Dialogue: none']) {
      const prompt = enhanced(model, planOf({}, twoShots({ dialogue: field })), TALK, 'a baker opens her shop');

      expect(prompt).not.toMatch(/「|<d>|Lip sync/);
      expect(prompt).not.toMatch(/"(?:No dialogue|\(no speech\)|Silent|None)/i);
      expect(prompt).not.toMatch(/no dialogue|no speech|silent/i);
    }
  });

  it.each(TALK_MODELS)('%s: a sentence with no quotes and no speaker is written as the sentence it is', (model) => {
    const prompt = enhanced(model, planOf({}, twoShots({ dialogue: 'The baker greets the first customer warmly' })), TALK, 'a baker opens her shop');

    expect(prompt).toContain('The baker greets the first customer warmly.');
    expect(prompt).not.toMatch(/[「"]The baker greets|<d>|Lip sync/);
  });

  it('wan-3.0: such a field does not count as someone speaking', () => {
    const prompt = enhanced('wan-3.0', planOf({ dialogue: 'Silent.' }, twoShots({})), TALK, 'a baker opens her shop, no dialogue');

    expect(prompt).not.toContain('Lip sync.');
    expect(prompt).toMatch(/No dialogue, no watermark\.$/);
  });
});

describe('review: words for the picture are not written as speech', () => {
  const request = 'A baker opens her shop, the sign on the door reads "OPEN TODAY"';

  it.each(TALK_MODELS)('%s: a sign the planner put in dialogue stays a sentence in straight quotes', (model) => {
    for (const field of ['The sign on the door reads "OPEN TODAY"', 'On-screen text: "OPEN TODAY"']) {
      const prompt = enhanced(model, planOf({ dialogue: field }, twoShots({})), TALK, request);

      expect(prompt).toContain('"OPEN TODAY"');
      expect(prompt).not.toMatch(/「OPEN TODAY」|<d>[^<]*OPEN TODAY|Lip sync/);
      expect(prompt).not.toContain('Include the exact text');
    }
  });

  it('a speaker who stands by something written still speaks', () => {
    const prompt = enhanced('happywan', planOf({}, twoShots({ dialogue: `The baker at the window says: "${LINE}"` })), TALK, `a baker says "${LINE}"`);

    expect(prompt).toContain(`「${LINE}」`);
  });
});

describe('review: a line narrated at the head of a labelled shot is written once', () => {
  it.each([
    [`Maya says "${LINE}" and laughs.`],
    [`The baker says "${LINE}"`],
    [`Maya smiles and says "${LINE}"`],
    [`Maya: "${LINE}"`],
    [`Maya leans in, saying "${LINE}"`],
  ])('%s', (action) => {
    const speaker = action.startsWith('The baker') ? 'Baker' : 'Maya';
    for (const model of TALK_MODELS) {
      for (const shots of [
        [shotOf({ actionBeat: action, dialogue: `${speaker}: "${LINE}"` }), shotOf({ actionBeat: 'She sets a tray in the window.' })],
        [shotOf({}), shotOf({ actionBeat: action, dialogue: `${speaker}: "${LINE}"` })],
      ]) {
        const prompt = enhanced(model, planOf({ dialogue: `${speaker}: "${LINE}"` }, shots), TALK, `she says "${LINE}"`);

        expect(count(prompt, 'Fresh bread, every morning')).toBe(1);
        if (model === 'happywan') expect(prompt).toContain(`「${LINE}」`);
        if (model === 'minimax-h3') expect(prompt).toContain(`<d>[English] ${LINE}</d>`);
      }
    }
  });
});

describe('review: a line in its own language\'s marks is marked once, without its speaker inside', () => {
  it.each([
    ['店主: 「いらっしゃいませ」', '店主: 「いらっしゃいませ」', '店主: <d>[Japanese] いらっしゃいませ</d>'],
    ['店主：「いらっしゃいませ」', '店主: 「いらっしゃいませ」', '店主: <d>[Japanese] いらっしゃいませ</d>'],
    ['老板说：「欢迎光临」', '老板说: 「欢迎光临」', '老板说: <d>[Chinese] 欢迎光临</d>'],
    ['老板：“欢迎光临”', '老板: 「欢迎光临」', '老板: <d>[Chinese] 欢迎光临</d>'],
    ['Le boulanger : « Du pain frais »', 'Le boulanger: 「Du pain frais」', 'Le boulanger: <d>[English] Du pain frais</d>'],
    ['Bäcker: „Frisches Brot“', 'Bäcker: 「Frisches Brot」', 'Bäcker: <d>[English] Frisches Brot</d>'],
    ["Baker: 'Fresh bread.'", 'Baker: 「Fresh bread.」', 'Baker: <d>[English] Fresh bread.</d>'],
    ['The baker (S1) says: <d>[English] Fresh bread.</d>', 'The baker (S1) says: 「Fresh bread.」', 'The baker (S1) says: <d>[English] Fresh bread.</d>'],
    ['Baker: "Fresh bread', 'Baker: 「Fresh bread」', 'Baker: <d>[English] Fresh bread</d>'],
  ])('%s', (field, happywan, h3) => {
    const plan = planOf({}, twoShots({ dialogue: field }));

    expect(enhanced('happywan', plan, TALK, 'a shopkeeper greets a customer')).toContain(happywan);
    expect(enhanced('happywan', plan, TALK, 'a shopkeeper greets a customer')).not.toMatch(/「「|」」/);
    expect(enhanced('minimax-h3', plan, TALK, 'a shopkeeper greets a customer')).toContain(h3);
    expect(enhanced('minimax-h3', plan, TALK, 'a shopkeeper greets a customer')).not.toMatch(/<d>[^<]*<d>|<d>\[[^\]]*\] [「«„'"]/);
  });

  it('the planner\'s own language tag is the one written, and an unlisted tag of a sentence is not', () => {
    const tagged = (dialogueLanguage: string, line = 'Buen provecho.') => enhanced(
      'minimax-h3', planOf({ dialogueLanguage }, twoShots({ dialogue: `Chef: "${line}"` })), TALK, 'a chef serves a plate',
    );

    expect(tagged('spanish')).toContain('<d>[Spanish] Buen provecho.</d>');
    expect(tagged('The line is in Spanish')).toContain('<d>[Spanish] Buen provecho.</d>');
    expect(tagged('', 'いただきます')).toContain('<d>[Japanese] いただきます</d>');
    expect(tagged('', 'Dinner is served.')).toContain('<d>[English] Dinner is served.</d>');
  });
});

describe('review: a MiniMax H3 run the three fields are not written for', () => {
  const plan = planOf({
    audioCue: 'A metal shutter rattles.',
    music: 'A slow solo piano, sparse and quiet.',
  }, twoShots({}, { dialogue: `The baker, a calm woman with a slightly raspy voice (S1), says: "${LINE}"` }));
  const request = `a baker opens her shop and says "${LINE}", with a slow solo piano`;

  it.each([
    ['a start frame', { duration: 8, hasStartImage: true }],
    ['reference pictures', { duration: 8, referenceImageCount: 2 }],
    ['no stated length', {}],
  ] as Array<[string, EnhancerContext]>)('with %s: the timeline, with the score, the line and no voice id', (_what, context) => {
    const prompt = enhanced('minimax-h3', { ...plan, durationBudget: '' }, context, request);

    expect(prompt).not.toContain('integrated_multimodal_description');
    expect(prompt).toMatch(/Music: a slow solo piano, sparse and quiet\./);
    expect(count(prompt, LINE)).toBe(1);
    expect(prompt).not.toContain('Include the exact text');
    expect(prompt).not.toMatch(/\(S1\)/);
  });

  it('more shots than seconds: the timeline, since two cuts cannot share a second', () => {
    const shots = [1, 2, 3, 4, 5].map((n) => shotOf({ actionBeat: `Beat ${n} of the morning.` }));
    const prompt = enhanced('minimax-h3', planOf({}, shots), { duration: 4 }, 'a baker opens her shop');

    expect(prompt).not.toContain('integrated_multimodal_description');
  });
});

describe('review: fields the planner is asked for reach the prompt', () => {
  it('MiniMax H3 from text writes the light and the look in its first shot', () => {
    const prompt = enhanced('minimax-h3', planOf({}, twoShots({})), TALK, 'a baker opens her shop');

    expect(prompt).toMatch(/\[Shot 1\] A warm slice-of-life short\. A cobbled street at dawn\. Warm tungsten light\./);
  });

  it('MiniMax H3 is told which fields its prompt does not read', () => {
    const system = buildEnhancerSystemPrompt('video', 'minimax-h3', { duration: 8 }, 'a baker opens her shop');

    expect(system).toMatch(/pacing and continuityAnchors are not written/);
    expect(system).toMatch(/startState may be a framing with no verb/);
    expect(system).not.toContain('or explicitly write "no music"');
  });

  it.each(['happywan', 'wan-3.0'])('%s: a clip of more than one shot writes its pace with the overview', (model) => {
    expect(enhanced(model, planOf({}, twoShots({})), TALK, 'a baker opens her shop').split('\n')[0]).toMatch(/Unhurried\.$/);
  });
});

describe('review: a start state is a framing only where the framing ends the phrase', () => {
  const cut = (startState: string) => enhanced('minimax-h3', planOf({}, twoShots({ startState })), TALK, 'a baker opens her shop');

  it.each([
    'A close-up shows the baker\'s hands kneading dough',
    'A wide shot reveals the whole street as the lights come on',
    'The view from the window is grey and wet',
    'A shot of espresso sits on the counter',
    'The shot holds on her face',
    'A detail of the crust cracks as it cools',
  ])('a sentence follows the cut as a sentence: %s', (startState) => {
    expect(cut(startState)).toContain(`the camera cuts to a new shot. ${startState}`);
  });

  it.each([
    ['a close-up of the steaming loaf', 'the camera cuts to a close-up of the steaming loaf.'],
    ['A wide shot', 'the camera cuts to a wide shot.'],
    ['An overhead view, the counter filling the frame', 'the camera cuts to an overhead view, the counter filling the frame.'],
  ])('a framing completes the cut: %s', (startState, expected) => {
    expect(cut(startState)).toContain(expected);
  });
});

describe('review: seconds and cut times are written only where the plan can support them', () => {
  it.each([
    ['happywan', /^Shot 1: /m, /^Shot 2: /m],
    ['wan-3.0', /^Shot 1: /m, /^Shot 2: /m],
  ] as Array<[string, RegExp, RegExp]>)('%s: with no stated length the shots are numbered and given no seconds', (model, first, second) => {
    const prompt = enhanced(model, planOf({ durationBudget: '' }, twoShots({})), { sound: true }, 'a baker opens her shop');

    expect(prompt).toMatch(first);
    expect(prompt).toMatch(second);
    expect(prompt).not.toMatch(/\d-\d+s/);
  });

  it('the plan\'s own length is read where the run states none', () => {
    const prompt = enhanced('happywan', planOf({ durationBudget: '6 sec' }, twoShots({})), { sound: true }, 'a baker opens her shop');

    expect(prompt).toContain('Shot 1 (0-3s):');
    expect(prompt).toContain('Shot 2 (3-6s):');
  });

  it('more shots than seconds get no seconds', () => {
    const shots = [1, 2, 3, 4, 5, 6].map((n) => shotOf({ actionBeat: `Beat ${n} of the morning.` }));
    const prompt = enhanced('happywan', planOf({}, shots), { duration: 5, sound: true }, 'a baker opens her shop');

    expect(prompt).toContain('Shot 6: Beat 6');
    expect(prompt).not.toMatch(/\(\d+-\d+s\)/);
  });

  it.each(TALK_MODELS)('%s: a shot the planner left empty gets no label and no cut', (model) => {
    const shots = [shotOf({}), shotOf({ actionBeat: '', camera: '' }), shotOf({ actionBeat: 'She sets a tray in the window.' })];
    const prompt = enhanced(model, planOf({}, shots), { duration: 9, sound: true }, 'a baker opens her shop');

    expect(prompt).not.toMatch(/Shot 3|\[Shot 3\]/);
    expect(prompt).toMatch(/Shot 2[^\n]*She sets a tray in the window/);
  });
});

describe('review: what follows the compile stays inside the fields, and smaller things', () => {
  it('MiniMax H3: a quoted string the plan lost is asked for in the description, not after the score', () => {
    const prompt = enhanced('minimax-h3', planOf({}, twoShots({})), TALK, 'a baker opens her shop under a sign reading "OPEN TODAY"');
    const [description, , music] = prompt.split('\n\n');

    expect(description).toMatch(/Include the exact text "OPEN TODAY" verbatim\.$/);
    expect(music).toBe('non_diegetic_music: N/A');
  });

  it.each([
    'A silent street at dawn, a baker opens her shop',
    'The crowd falls silent as the baker opens her shop',
    'a baker opens her shop, muted colours',
  ])('MiniMax H3: no soundscape is refused for a prompt that only has the word: %s', (creatorsPrompt) => {
    expect(enhanced('minimax-h3', planOf({ audioCue: '' }, twoShots({})), TALK, creatorsPrompt))
      .toContain('overall_soundscape: Natural ambient sound of the scene.');
  });

  it('MiniMax H3: a creator who asks for no sound gets none, whatever cue the planner wrote', () => {
    expect(enhanced('minimax-h3', planOf({}, twoShots({})), TALK, 'a baker opens her shop, no sound'))
      .toContain('overall_soundscape: N/A');
  });

  it('a line held only in its shot still brings the subtitle ban and takes the line out of the cue', () => {
    const plan = planOf({ audioCue: `A metal shutter rattles. The baker says "${LINE}"` }, twoShots({ dialogue: `Baker: "${LINE}"` }));
    const prompt = enhanced('happywan', plan, TALK, `a baker says "${LINE}"`);

    expect(prompt).toMatch(/No subtitles, no watermark\.$/);
    expect(count(prompt, 'Fresh bread, every morning')).toBe(1);
  });

  it('a line cannot hold the mark that closes it', () => {
    const prompt = enhanced('happywan', planOf({}, twoShots({ dialogue: 'Baker: "Fresh」 bread."' })), TALK, 'a baker opens her shop');

    expect(prompt).toContain('Baker: 「Fresh bread.」');
  });

  it('a shot script whose model takes no exclusions would still have each shot\'s line in its plan', () => {
    // Both shot scripts take exclusions today; the plan's shape does not depend on that.
    const shot = (schema: Record<string, unknown> | null) => (
      ((schema?.properties as Record<string, { items: { properties: Record<string, unknown> } }>).shots.items.properties)
    );

    expect(shot(getPlannerResponseSchema('happywan'))).toHaveProperty('dialogue');
    expect(shot(getPlannerResponseSchema('wan-3.0'))).toHaveProperty('dialogue');
  });
});

/**
 * From the re-check of the review's fixes (2026-12-15, the same reviewer, at 19dc83ba6).
 */
describe('re-check: a person who shows, reads or stands by something written still speaks', () => {
  it.each([
    ['The presenter, showing the bottle to camera, says: "Try it today."', 'Try it today.'],
    ['She shows him the ring and asks: "Will you marry me?"', 'Will you marry me?'],
    ['A mother reads a bedtime story: "Once upon a time."', 'Once upon a time.'],
    ['The anchor reads the headlines: "Markets rallied today."', 'Markets rallied today.'],
    ['The reporter on screen says: "Live from the harbour."', 'Live from the harbour.'],
    ['On-screen host: "Welcome back."', 'Welcome back.'],
    ['The card dealer says: "Place your bets."', 'Place your bets.'],
    ['The board chairman: "We are sold."', 'We are sold.'],
    ['The hat seller: "Two for ten."', 'Two for ten.'],
  ])('%s', (field, line) => {
    const plan = planOf({}, twoShots({ dialogue: field }));

    expect(enhanced('happywan', plan, TALK, 'an ad for a shop')).toContain(`「${line}」`);
    expect(enhanced('wan-3.0', plan, TALK, 'an ad for a shop')).toContain('Lip sync.');
    expect(enhanced('minimax-h3', plan, TALK, 'an ad for a shop')).toContain(`<d>[English] ${line}</d>`);
  });

  it.each([
    'The sign on the door reads "OPEN TODAY"',
    'The sign says "OPEN TODAY"',
    'A caption: "OPEN TODAY"',
    'On-screen text: "OPEN TODAY"',
    'The mug says "OPEN TODAY"',
    'Title card: "OPEN TODAY"',
  ])('and a thing that carries words still shows them: %s', (field) => {
    const prompt = enhanced('happywan', planOf({}, twoShots({ dialogue: field })), TALK, 'a baker opens her shop under a sign reading "OPEN TODAY"');

    expect(prompt).toContain('"OPEN TODAY"');
    expect(prompt).not.toContain('「OPEN TODAY」');
  });
});

describe('re-check: a line with a mark inside it is written whole', () => {
  it.each([
    ['Carpenter: "It\'s 6" wide"', 'Carpenter: 「It\'s 6" wide」'],
    ['Seller: "Only 5\'10" tall"', 'Seller: 「Only 5\'10" tall」'],
    ['店主: 「彼は『行こう』と言った」', '店主: 「彼は『行こう』と言った」'],
    ['老板：“时间：三点”', '老板: 「时间：三点」'],
  ])('%s', (field, written) => {
    const prompt = enhanced('happywan', planOf({}, twoShots({ dialogue: field })), TALK, 'a shop scene');

    expect(prompt).toContain(written);
  });

  it('the creator\'s own full-width colon inside a line is kept, so nothing is asked for as text', () => {
    const prompt = enhanced('happywan', planOf({}, twoShots({ dialogue: '老板：“时间：三点”' })), TALK, '老板说：“时间：三点”');

    expect(prompt).not.toContain('Include the exact text');
  });
});

describe('re-check: the timeline an H3 plan becomes holds each line once', () => {
  const frame: EnhancerContext = { duration: 8, hasStartImage: true };
  const timeline = (dialogue: string, shotDialogue: string) => enhanced(
    'minimax-h3', planOf({ dialogue }, twoShots({ dialogue: shotDialogue })), frame, 'a shop scene',
  );

  it('a second speaker\'s short line is kept beside a longer one that holds its words', () => {
    const prompt = timeline('The baker (S1) says: "Fresh bread, every morning."', 'The customer (S2) says: "Fresh bread"');

    expect(prompt).toContain('"Fresh bread, every morning."');
    expect(prompt).toMatch(/The customer says: "Fresh bread"/);
  });

  it.each([
    ['The baker, a calm woman (S1), says: "Come in"', 'The boy (S2) says: "Calm"', '"Calm"'],
    ['The baker who knows everyone (S1) says: "Morning"', 'The boy (S2) says: "No."', '"No."'],
  ])('a line is compared with lines, not with a speaker\'s description: %s', (dialogue, shotDialogue, kept) => {
    expect(timeline(dialogue, shotDialogue)).toContain(kept);
  });

  it('a line the top-level field already holds is not written a second time', () => {
    const prompt = timeline('Maya (S1) says: "Hi."', 'Maya (S1) says: "Hi." Tom (S2) says: "Hello."');

    expect(count(prompt, '"Hi."')).toBe(1);
    expect(count(prompt, '"Hello."')).toBe(1);
  });
});

describe('re-check: a voice-over ruled out is not dialogue ruled out', () => {
  it.each([
    'Two friends chat over coffee, no voiceover',
    'A teacher explains fractions to her class, no narration',
    'She talks to camera about the serum without any voice-over',
    'An interview at a desk, no voice over, real audio only',
    'A couple argue in whispers, no voices from the crowd',
    'He tells her the news, never speaking above a whisper',
  ])('%s', (creatorsPrompt) => {
    const prompt = enhanced('wan-3.0', planOf({ sceneGoal: 'A quiet scene.' }, [shotOf({})]), { duration: 5, sound: true }, creatorsPrompt);

    expect(prompt).not.toMatch(/no dialogue/i);
  });

  it.each(['two friends on a beach, no talking', 'a walk at dusk, nobody speaks', 'a walk at dusk, no speaking'])('%s still rules it out', (creatorsPrompt) => {
    const prompt = enhanced('wan-3.0', planOf({ sceneGoal: 'A quiet scene.' }, [shotOf({})]), { duration: 5, sound: true }, creatorsPrompt);

    expect(prompt).toMatch(/No dialogue, no watermark\.$/);
  });
});

describe('re-check: smaller things', () => {
  it.each([
    'Dialogue: None in this shot.',
    'Dialogue: no dialogue in this shot',
    'Baker: (silent, smiling)',
    'Baker: —',
    'Baker: ...',
    'Baker: [no line]',
    '[no dialogue]',
    'There is no dialogue in this shot.',
    'Not applicable.',
    'Wordless.',
    '—',
  ])('"nobody speaks" in other words is not spoken: %s', (field) => {
    const prompt = enhanced('wan-3.0', planOf({}, twoShots({ dialogue: field })), TALK, 'a baker opens her shop');

    expect(prompt).not.toContain('Lip sync.');
    expect(prompt).not.toMatch(/"(?:None|no dialogue|\(silent|—|\.\.\.|\[no)/i);
  });

  it('a speaker\'s "Silence!" is a line', () => {
    expect(enhanced('happywan', planOf({}, twoShots({ dialogue: 'Teacher: Silence!' })), TALK, 'a classroom scene'))
      .toContain('Teacher: 「Silence!」');
  });

  it.each(['At 9:30 the baker greets the customer', 'Ratio 16:9, no speech'])('a colon between figures names no speaker: %s', (field) => {
    const prompt = enhanced('happywan', planOf({}, twoShots({ dialogue: field })), TALK, 'a baker opens her shop');

    expect(prompt).not.toContain('「');
  });

  it.each([
    'A close-up of her hands shows flour falling',
    'A wide shot of the street reveals the lights coming on',
    'The POV of the customer walks in and looks around',
  ])('a framing word followed by "of" and a sentence is a sentence: %s', (startState) => {
    expect(enhanced('minimax-h3', planOf({}, twoShots({ startState })), TALK, 'a baker opens her shop'))
      .toContain(`the camera cuts to a new shot. ${startState}`);
  });

  it.each([
    ['a close-up of the baker, who smiles at the camera', 'cuts to a close-up of the baker, who smiles at the camera.'],
    ['A view of the street as it wakes up', 'cuts to a view of the street as it wakes up.'],
  ])('and one followed by a short thing framed completes the cut: %s', (startState, expected) => {
    expect(enhanced('minimax-h3', planOf({}, twoShots({ startState })), TALK, 'a baker opens her shop')).toContain(expected);
  });

  it('a clock time is read as minutes and seconds', () => {
    const shots = [1, 2, 3].map((n) => shotOf({ actionBeat: `Beat ${n} of the morning.` }));

    expect(enhanced('happywan', planOf({ durationBudget: '0:09' }, shots), { sound: true }, 'a shop')).toContain('Shot 3 (6-9s):');
    expect(enhanced('happywan', planOf({ durationBudget: '1:30' }, shots), { sound: true }, 'a shop')).toContain('Shot 3 (60-90s):');
  });

  it.each([
    ['Spanish and English', 'Spanish'],
    ['en-US', 'English'],
    ['es', 'Spanish'],
  ])('the language tag of %j is %s', (dialogueLanguage, tag) => {
    const prompt = enhanced('minimax-h3', planOf({ dialogueLanguage }, twoShots({ dialogue: 'Chef: "Buen provecho."' })), TALK, 'a chef serves a plate');

    expect(prompt).toContain(`<d>[${tag}] Buen provecho.</d>`);
  });

  it('a line the planner already wrote in corner brackets gets no second full stop', () => {
    const prompt = enhanced('happywan', planOf({ dialogue: `Baker: "${LINE}"` }, twoShots({ actionBeat: `The baker says 「${LINE}」`, dialogue: `Baker: "${LINE}"` })), TALK, `a baker says "${LINE}"`);

    expect(prompt).not.toContain('」.');
  });

  it('a creator who asks for no sound gets no score either', () => {
    const prompt = enhanced('minimax-h3', planOf({ music: 'A slow solo piano.' }, twoShots({})), TALK, 'a baker opens her shop, no sound');

    expect(prompt).toMatch(/overall_soundscape: N\/A\n\nnon_diegetic_music: N\/A$/);
  });
});

/**
 * From the last look at the re-check's fixes (2026-12-15, the same reviewer, at ddf1c34a7).
 */
describe('last look: which leads put words on the picture', () => {
  it.each([
    'The news ticker reads "Markets rally"',
    'Graffiti on the wall reads "LOVE"',
    'The scoreboard reads "3-2"',
    'The receipt reads "Total due"',
    'The license plate reads "BAKER 1"',
    'The email on her laptop reads "You got the job"',
    'A speech bubble says "Hi"',
    'Caption below the baker: "Fresh daily"',
    'Storefront lettering: "Boulangerie"',
    'Chalk writing on the wall: "Fresh daily"',
  ])('words on a thing are not spoken: %s', (field) => {
    const prompt = enhanced('wan-3.0', planOf({}, twoShots({ dialogue: field })), TALK, 'a shop scene');

    expect(prompt).not.toContain('Lip sync.');
    expect(enhanced('happywan', planOf({}, twoShots({ dialogue: field })), TALK, 'a shop scene')).not.toContain('「');
  });

  it.each([
    ['A woman holding a mug says: "I love it."', 'I love it.'],
    ['A woman holding the bottle says "I love it"', 'I love it'],
    ['Woman holding a phone: "Hello?"', 'Hello?'],
    ['The boy wearing a red cap says: "Go!"', 'Go!'],
    ['A man carrying a bag asks: "Is this seat taken?"', 'Is this seat taken?'],
    ['Customer holding a menu asks: "What is good here?"', 'What is good here?'],
    ['A creator unboxing the box says: "Look at this."', 'Look at this.'],
    ['The man next to the window says: "It is raining."', 'It is raining.'],
    ['Two friends below a neon sign: "Cheers."', 'Cheers.'],
    ['She reads: "Once upon a time."', 'Once upon a time.'],
    ['The teacher reads: "Once upon a time."', 'Once upon a time.'],
  ])('a person who holds, wears or stands by something written speaks: %s', (field, line) => {
    expect(enhanced('happywan', planOf({}, twoShots({ dialogue: field })), TALK, 'an ad')).toContain(`「${line}」`);
  });

  it.each([
    ['Speaker 1: Welcome to the show', 'Speaker 1: 「Welcome to the show」'],
    ['Baker:Fresh bread every morning', 'Baker: 「Fresh bread every morning」'],
    ['Baker: No talking in my kitchen!', 'Baker: 「No talking in my kitchen!」'],
    ['Baker: [silent beat] You came.', 'Baker: 「You came.」'],
    ['Dialogue: Fresh bread every morning.', '「Fresh bread every morning.」'],
  ])('an unquoted line in more shapes: %s', (field, written) => {
    expect(enhanced('happywan', planOf({}, twoShots({ dialogue: field })), TALK, 'a shop scene')).toContain(written);
  });

  it('a frame\'s shape left in the length is not a clock', () => {
    const shots = [1, 2].map((n) => shotOf({ actionBeat: `Beat ${n} of the morning.` }));
    const prompt = enhanced('happywan', planOf({ durationBudget: '9:16' }, shots), { sound: true }, 'a shop');

    expect(prompt).toContain('Shot 2: Beat 2');
    expect(prompt).not.toMatch(/\(\d+-\d+s\)/);
  });
});
