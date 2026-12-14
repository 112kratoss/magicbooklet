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
  return applyPromptEnhancementSafeguardsWithMetadata(userPrompt, compiled, context).enhancedPrompt;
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

  it('opens on what holds for the whole clip: the overview, the place and the look', () => {
    expect(lines[0]).toBe(
      'A warm, quiet slice-of-life short: a baker opens her shop at dawn. A narrow cobbled street in pale blue light, the shop shutters half up. Soft dawn light with a warm glow from inside the shop.',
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

  it('is one paragraph with no shot label and no overview in front of the action', () => {
    expect(prompt).not.toContain('\n');
    expect(prompt).not.toMatch(/Shot \d/);
    expect(prompt).toMatch(/^A lone knight in worn steel armour stands on a windswept cliff\./);
  });

  it('closes on the two exclusions its guide lists, where the creator wants no words on screen', () => {
    expect(prompt).toMatch(/No subtitles, no watermark\.$/);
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
    expect(enhanced('wan-3.0', plan, { duration: 5, sound: true }, request)).toMatch(/^Generate single shot\. A lone knight/);
  });

  it('with sound on and nobody speaking, rules dialogue out, as the guide says to', () => {
    expect(enhanced('wan-3.0', plan, { duration: 5, sound: true }, request))
      .toMatch(/Wind and distant surf\. .*No dialogue, no subtitles, no watermark\.$/);
  });

  it('does not rule dialogue out with sound off, nor where the creator has people talk', () => {
    expect(enhanced('wan-3.0', plan, { duration: 5, sound: false }, request)).not.toMatch(/no dialogue/i);
    expect(enhanced('wan-3.0', plan, { duration: 5, sound: true }, 'two knights talk on a cliff at sunset'))
      .not.toMatch(/no dialogue/i);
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
    for (const model of ['seedance-2-5', 'veo-3.1', 'kling-3.0-turbo', 'vidu-q4']) {
      const system = buildEnhancerSystemPrompt('video', model, { duration: 6 }, 'a dog runs');

      expect(system).not.toContain('"music"');
      expect(system).not.toContain('"dialogueLanguage"');
      expect(system).not.toContain('goes in the dialogue of the shot it is said in');
      expect(system).not.toContain('"transition":"","dialogue":""');
      const schema = getPlannerResponseSchema(model) as { properties: { shots: { items: { required: string[] } } } };
      expect(schema.properties.shots.items.required).not.toContain('dialogue');
    }
    expect(buildEnhancerSystemPrompt('video', 'seedance-2-5', { duration: 10 }, 'a dog runs')).not.toContain('has 1.');
  });
});
