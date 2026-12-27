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
 * Kling 4.0 and Seedance 2.5 as shot scripts (2026-12-16). Each vendor's own guide lays a clip out
 * in timed parts: Kling's 4.0 user guide (kling.ai, 2026-11-04) as a sequence of events in
 * segments of seconds, ByteDance's Seedance 2.5 guide (BytePlus, updated 2026-12-15) as a shot
 * list, "Shot 1 (0-3s):", each shot with its own line. Until then Kling 4.0 was one paragraph and
 * Seedance 2.5 a timeline whose spoken lines were all held for an audio line at its end. Vidu
 * publishes no grammar of shots for Q4, so it keeps its single clip.
 */

function enhanced(model: string, plan: Record<string, unknown>, context: EnhancerContext, userPrompt: string): string {
  const compiled = buildPromptEnhancementArtifacts('video', model, JSON.stringify(plan), context, userPrompt)
    .compiledPrompt;
  return applyPromptEnhancementSafeguardsWithMetadata(userPrompt, compiled, context, model).enhancedPrompt;
}

const count = (text: string, needle: string) => text.split(needle).length - 1;

const REQUEST = 'a baker opens her shop at dawn and says "Morning, everyone.", warm, no subtitles';

const shot = (overrides: Record<string, unknown>) => ({
  index: 1,
  title: '',
  startState: '',
  actionBeat: 'Wide shot at eye level: she lifts the shutter and her breath fogs in the cold.',
  endState: '',
  camera: 'Fixed camera.',
  transition: '',
  dialogue: '',
  ...overrides,
});

const PLAN = {
  sceneGoal: 'A warm, quiet slice-of-life short: a baker opens her shop at dawn.',
  subjectAction: 'A baker opens her shop.',
  environment: 'A narrow cobbled street in pale blue light, the shop shutters half up.',
  cameraMovement: 'Slow push in.',
  continuityAnchors: ['the flour-dusted apron', 'the red shop door'],
  ambience: 'Soft dawn light with a warm glow from inside the shop.',
  audioCue: 'A metal shutter rattles, then a single bell chimes.',
  pacing: 'Unhurried.',
  dialogue: 'Baker (softly): "Morning, everyone."',
  durationBudget: '10s',
  exclusions: ['no subtitles', 'no lens flare'],
  shots: [
    shot({ index: 1 }),
    shot({
      index: 2,
      actionBeat: 'Medium close-up: she flips the sign and turns to the street.',
      camera: 'Slow push in.',
      dialogue: 'Baker (softly): "Morning, everyone."',
    }),
  ],
};

/** Six beats of a 30-second clip. */
const LONG_PLAN = {
  ...PLAN,
  durationBudget: '30s',
  shots: [1, 2, 3, 4, 5, 6].map((index) => shot({
    index,
    actionBeat: `Beat ${index}: the baker sets out tray ${index} of warm loaves.`,
    camera: 'Slow push in.',
    dialogue: index === 6 ? 'Baker (softly): "Morning, everyone."' : '',
  })),
};

const ONE_BEAT_PLAN = {
  ...PLAN,
  durationBudget: '5s',
  shots: [shot({
    actionBeat: 'Medium shot: she lifts the shutter and flips the sign.',
    camera: 'Slow push in.',
    dialogue: 'Baker (softly): "Morning, everyone."',
  })],
};

describe('a shot whose lines and sentences come in turn', () => {
  it('writes them in the order the planner gave them', () => {
    // Every line went behind the last sentence for a while: the sign stood before the words that
    // come before it (review of #1215).
    const shots = [shot({ index: 1, dialogue: 'MIRA: "I am here now"\nThe sign on the door reads "OPEN TODAY"' }), shot({ index: 2 })];
    for (const model of ['kling-4.0', 'seedance-2-5']) {
      const prompt = enhanced(model, { ...PLAN, dialogue: '', shots }, { duration: 10 }, 'a baker opens her shop');
      expect(prompt, model).toContain('I am here now');
      expect(prompt.indexOf('I am here now'), model).toBeLessThan(prompt.indexOf('OPEN TODAY'));
    }
  });
});

describe('a Kling 4.0 clip of more than one beat', () => {
  const prompt = enhanced('kling-4.0', PLAN, { duration: 10 }, REQUEST);
  const lines = prompt.split('\n');

  it('opens on the overall setting, as Kling\'s guide lays a prompt out', () => {
    expect(lines[0]).toBe(
      'A warm, quiet slice-of-life short: a baker opens her shop at dawn. A narrow cobbled street in pale blue light, the shop shutters half up. Soft dawn light with a warm glow from inside the shop. Unhurried.',
    );
  });

  it('writes its sequence of events as segments of seconds, end to end', () => {
    expect(lines[1]).toMatch(/^0-5s: Wide shot at eye level: she lifts the shutter/);
    expect(lines[1]).toContain('Fixed camera.');
    expect(lines[2]).toMatch(/^5-10s: Medium close-up: she flips the sign/);
  });

  it('writes the spoken line once, in the segment it is said in, with who says it and how', () => {
    expect(lines[2]).toMatch(/Slow push in\. Baker \(softly\): "Morning, everyone\."$/);
    expect(count(prompt, 'Morning, everyone')).toBe(1);
  });

  it('closes on the audio, then the creator\'s exclusions and nothing of the planner\'s', () => {
    expect(lines).toContain('Audio: A metal shutter rattles, then a single bell chimes.');
    expect(prompt).toContain('Keep the flour-dusted apron and the red shop door the same in every shot.');
    expect(lines.at(-1)).toBe('No subtitles, no watermark.');
    expect(prompt).not.toContain('lens flare');
  });

  it('says nothing of a single take, since Kling plans the cuts of a sequence itself', () => {
    expect(prompt).not.toContain('One continuous shot');
  });

  it('leaves the safeguard nothing to put back', () => {
    expect(prompt).not.toContain('Include the exact text');
  });

  it('gives the segments of a long clip their seconds to its last', () => {
    const long = enhanced('kling-4.0', LONG_PLAN, { duration: 30 }, REQUEST);

    expect(long).toMatch(/^0-5s: Beat 1:/m);
    expect(long).toMatch(/^25-30s: Beat 6:.*Baker \(softly\): "Morning, everyone\."$/m);
  });

  it('numbers its parts without seconds where the clip\'s length is not stated', () => {
    const unsized = enhanced('kling-4.0', { ...PLAN, durationBudget: '' }, {}, REQUEST);

    expect(unsized).toMatch(/^Shot 1: Wide shot at eye level/m);
    expect(unsized).toMatch(/^Shot 2: Medium close-up/m);
    expect(unsized).not.toMatch(/\d+-\d+s:/);
  });
});

describe('a Kling 4.0 clip of one beat', () => {
  it('is one paragraph that says it is one take, since Kling cuts by itself unless told', () => {
    const prompt = enhanced('kling-4.0', ONE_BEAT_PLAN, { duration: 5 }, REQUEST);

    expect(prompt).toMatch(/^One continuous shot, no cuts\. /);
    expect(prompt).not.toContain('\n');
    expect(prompt).not.toMatch(/\d+-\d+s:|Shot 1/);
    expect(prompt).toContain('Slow push in. Baker (softly): "Morning, everyone."');
    expect(prompt).toContain('Audio: A metal shutter rattles, then a single bell chimes.');
    expect(count(prompt, 'Morning, everyone')).toBe(1);
  });

  it('is not told it is one take where its words name a cut', () => {
    const cut = enhanced('kling-4.0', {
      ...ONE_BEAT_PLAN,
      shots: [shot({ actionBeat: 'Close-up on the sign, then a quick cut to her smiling face.' })],
    }, { duration: 5 }, 'a baker flips her sign, then a quick cut to her smile');

    expect(cut).not.toContain('One continuous shot');
    expect(cut).toContain('a quick cut to her smiling face');
  });

  it.each([
    'a baker flips her sign, cut to her smiling face',
    'a baker flips her sign, then the camera cuts to her smile',
    'a baker flips her sign with no music but a quick cut to her smile',
  ])('is not told it is one take where the creator asks for a cut: "%s"', (request) => {
    expect(enhanced('kling-4.0', ONE_BEAT_PLAN, { duration: 5 }, request)).not.toContain('One continuous shot');
  });
});

describe('a clip of one beat whose words name a cut that is ruled out or is not the film\'s', () => {
  // Review of PR 1099: "no jump cuts" and "the knife cuts to the board" read as cuts asked for, and
  // the one-take line was dropped; Wan 3.0 had written its own on every clip of one beat.
  it.each([
    ['kling-4.0', /^One continuous shot, no cuts\. /],
    ['wan-3.0', /^Generate single shot\. /],
  ])('keeps %s\'s one-take line where the creator asks for no jump cuts', (model, oneTake) => {
    const prompt = enhanced(model, ONE_BEAT_PLAN, { duration: 5, sound: true }, 'a baker flips her sign in one take, no jump cuts');

    expect(prompt).toMatch(oneTake);
  });

  it('keeps it where the words are a line someone says', () => {
    const line = 'Baker (laughing): "Then cut to the chase!"';
    const prompt = enhanced('kling-4.0', {
      ...ONE_BEAT_PLAN,
      dialogue: line,
      shots: [shot({ actionBeat: 'Medium shot: she flips the sign and laughs.', dialogue: line })],
    }, { duration: 5 }, 'a baker flips her sign and says "Then cut to the chase!"');

    expect(prompt).toMatch(/^One continuous shot, no cuts\. /);
  });

  it('keeps it where a knife, not the film, cuts to the board', () => {
    const prompt = enhanced('kling-4.0', {
      ...ONE_BEAT_PLAN,
      shots: [shot({ actionBeat: 'Close-up: the knife cuts to the board in one stroke.' })],
    }, { duration: 5 }, 'a baker slices a warm loaf');

    expect(prompt).toMatch(/^One continuous shot, no cuts\. /);
  });
});

describe('a cut the creator asks Kling 4.0 for', () => {
  // In live runs of "…, then cut to her sprinting…" (2026-12-16) the planner named the cut in the
  // transition of the shot before it ("Cut to the sprint."), a field the shot script did not write.
  const plan = (transition: string) => ({ ...PLAN, shots: [{ ...PLAN.shots[0], transition }, PLAN.shots[1]] });

  it('is written where the next segment starts, as Kling\'s own examples write one', () => {
    const prompt = enhanced('kling-4.0', plan('Cut to the shop sign.'), { duration: 10 }, REQUEST);

    expect(prompt).toMatch(/^5-10s: Cut to the shop sign\. Medium close-up: she flips the sign/m);
    expect(count(prompt, 'Cut to the shop sign')).toBe(1);
  });

  it('is written once where the planner also opened the next shot on it', () => {
    const twice = { ...PLAN, shots: [{ ...PLAN.shots[0], transition: 'Cut to the shop sign.' }, { ...PLAN.shots[1], actionBeat: 'Cut to a close-up: she flips the sign.' }] };
    const prompt = enhanced('kling-4.0', twice, { duration: 10 }, REQUEST);

    expect(prompt).toMatch(/^5-10s: Cut to a close-up: she flips the sign\./m);
    expect(count(prompt, 'Cut to')).toBe(1);
  });

  it('is not written where the transition names no cut', () => {
    const prompt = enhanced('kling-4.0', plan('The movement carries on into the next moment.'), { duration: 10 }, REQUEST);

    expect(prompt).not.toContain('carries on into the next moment');
  });

  it('is not written where the transition is part of the picture, as "the glow fades" is', () => {
    const prompt = enhanced('kling-4.0', plan('The glow fades as she turns to the door.'), { duration: 10 }, REQUEST);

    expect(prompt).not.toContain('The glow fades');
  });

  it('is written where the transition is a dissolve named with where it goes', () => {
    const prompt = enhanced('kling-4.0', plan('Slow dissolve to the shop sign.'), { duration: 10 }, REQUEST);

    expect(prompt).toMatch(/^5-10s: Slow dissolve to the shop sign\. Medium close-up/m);
  });

  it('is left to Seedance 2.5\'s shot list, whose numbered shots are its cuts', () => {
    const prompt = enhanced('seedance-2-5', plan('Cut to the shop sign.'), { duration: 10, sound: true }, REQUEST);

    expect(prompt).not.toContain('Cut to the shop sign');
  });
});

describe('a cut the planner names on the shot it cuts into', () => {
  // Review of PR 1099: LTX's and Kling 4.5 Preview's planners name a cut on the shot it cuts into.
  // Read only from the shot before, such a cut came a segment late, and on a last shot never.
  const sequence = (transitions: [string, string, string]) => ({
    ...PLAN,
    durationBudget: '15s',
    shots: [
      shot({ index: 1, transition: transitions[0] }),
      shot({ index: 2, actionBeat: 'She flips the sign.', transition: transitions[1] }),
      shot({ index: 3, actionBeat: 'She waves to a neighbour.', transition: transitions[2] }),
    ],
  });

  it('opens the segment it cuts into, in a clip of two beats', () => {
    const plan = { ...PLAN, shots: [PLAN.shots[0], { ...PLAN.shots[1], transition: 'Cut to the shop sign.' }] };
    const prompt = enhanced('kling-4.0', plan, { duration: 10 }, REQUEST);

    expect(prompt).toMatch(/^5-10s: Cut to the shop sign\. Medium close-up: she flips the sign/m);
    expect(count(prompt, 'Cut to the shop sign')).toBe(1);
  });

  it.each([
    ['the shot it cuts into', ['', 'Cut to the sign.', 'Cut to the street.']],
    ['the shot before it, as Kling 4.0\'s planner is told', ['Cut to the sign.', 'Cut to the street.', '']],
  ] as Array<[string, [string, string, string]]>)('opens each segment on its cut, named on %s', (_side, transitions) => {
    const prompt = enhanced('kling-4.0', sequence(transitions), { duration: 15 }, REQUEST);

    expect(prompt).toMatch(/^5-10s: Cut to the sign\. She flips the sign\./m);
    expect(prompt).toMatch(/^10-15s: Cut to the street\. She waves to a neighbour\./m);
    expect(prompt).toMatch(/^0-5s: Wide shot/m);
  });

  it('opens the clip on a first shot\'s fade in, and closes it on a last shot\'s fade to black', () => {
    const plan = { ...PLAN, shots: [{ ...PLAN.shots[0], transition: 'Fade in from black.' }, { ...PLAN.shots[1], transition: 'Fade to black.' }] };
    const prompt = enhanced('kling-4.0', plan, { duration: 10 }, REQUEST);

    expect(prompt).toMatch(/^0-5s: Fade in from black\. Wide shot/m);
    expect(prompt).toMatch(/^5-10s: Medium close-up[^\n]*"Morning, everyone\." Fade to black\.$/m);
  });
});

describe('a Kling 4.0 clip whose creator rules out speech', () => {
  // Review of PR 1099: Kling's guide says a clip with none says so in its audio, not among the
  // things to leave out.
  it('says "No dialogue" under Audio, where Kling\'s own example says it', () => {
    const prompt = enhanced('kling-4.0', {
      ...PLAN,
      dialogue: '',
      exclusions: [],
      shots: PLAN.shots.map((each) => ({ ...each, dialogue: '' })),
    }, { duration: 10 }, 'a baker opens her shop at dawn, no dialogue');

    expect(prompt).toMatch(/^Audio: A metal shutter rattles, then a single bell chimes\. No dialogue\.$/m);
    expect(count(prompt.toLowerCase(), 'no dialogue')).toBe(1);
  });
});

describe('what the Kling 4.0 planner is told', () => {
  for (const model of ['kling-4.0', 'kling-4.0-flash']) {
    it(`${model} plans one beat per segment, with each line in its own beat and a place for exclusions`, () => {
      const system = buildEnhancerSystemPrompt('video', model, { duration: 15 }, REQUEST);

      expect(getEnhancerPlaybookById(model)?.compilerProfile).toBe('shot-script');
      expect(system).toContain('one entry in shots per beat');
      expect(system).toContain('one the creator wants as a single take, has 1');
      expect(system).toContain('goes in the dialogue of the shot it is said in');
      expect(system).toContain('"exclusions":[]');
      expect(system).toContain('no "Shot 1:" label at the head of a field');
      const schema = getPlannerResponseSchema(model) as { required: string[]; properties: { shots: { items: { required: string[] } } } };
      expect(schema.required).toContain('exclusions');
      expect(schema.properties.shots.items.required).toContain('dialogue');
    });
  }

  it('is told to name a cut the creator asks for in the transition of the shot before it', () => {
    const system = buildEnhancerSystemPrompt('video', 'kling-4.0', { duration: 15 }, 'she laces her shoes, then cut to her sprinting');

    expect(system).toContain('give the shot before it a transition that says so');
  });

  it('is no longer told the rules of the paragraph it was written as', () => {
    const system = buildEnhancerSystemPrompt('video', 'kling-4.0', { duration: 15 }, REQUEST);

    expect(system).not.toMatch(/one beat per five seconds|\[Speaker, tone\] says|Fold avoidances into positive phrasing/);
  });

  it('is given a word target that follows the clip\'s length', () => {
    expect(buildEnhancerSystemPrompt('video', 'kling-4.0', { duration: 5 }, 'a baker')).toContain('Target length: 40–100 words for a 5-second clip.');
    expect(buildEnhancerSystemPrompt('video', 'kling-4.0', { duration: 30 }, 'a baker')).toContain('Target length: 180–350 words for a 30-second clip.');
    expect(buildEnhancerSystemPrompt('video', 'kling-4.0', { duration: 30 }, 'a baker')).toContain('Hard cap: 7500 characters');
  });
});

describe('a Seedance 2.5 clip of more than one beat', () => {
  const prompt = enhanced('seedance-2-5', PLAN, { duration: 10, sound: true }, REQUEST);
  const lines = prompt.split('\n');

  it('writes ByteDance\'s shot list: each shot numbered with its seconds, end to end', () => {
    expect(lines[0]).toContain('A warm, quiet slice-of-life short: a baker opens her shop at dawn.');
    expect(lines[1]).toMatch(/^Shot 1 \(0-5s\): Wide shot at eye level: she lifts the shutter/);
    expect(lines[2]).toMatch(/^Shot 2 \(5-10s\): Medium close-up: she flips the sign/);
  });

  it('writes the line in its shot in the guide\'s own form, with the emotion beside the speaker', () => {
    expect(lines[2]).toMatch(/Slow push in\. Baker's line \(softly\): "Morning, everyone\."$/);
    expect(count(prompt, 'Morning, everyone')).toBe(1);
    expect(prompt).not.toMatch(/^Audio:/m);
  });

  it('writes the sound, then what stays the same, then the creator\'s exclusions', () => {
    expect(lines).toContain('A metal shutter rattles, then a single bell chimes.');
    expect(prompt).toContain('Keep the flour-dusted apron and the red shop door the same in every shot.');
    expect(lines.at(-1)).toBe('No subtitles, no watermark.');
    expect(prompt).not.toContain('lens flare');
  });

  it('leaves the safeguard nothing to put back', () => {
    expect(prompt).not.toContain('Include the exact text');
  });

  it('gives the shots of a 30-second clip their seconds to its last', () => {
    const long = enhanced('seedance-2-5', LONG_PLAN, { duration: 30, sound: true }, REQUEST);

    expect(long).toMatch(/^Shot 1 \(0-5s\): Beat 1:/m);
    expect(long).toMatch(/^Shot 6 \(25-30s\): Beat 6:.*Baker's line \(softly\): "Morning, everyone\."$/m);
  });
});

describe('a Seedance 2.5 line', () => {
  const lineOf = (dialogue: string) => enhanced('seedance-2-5', {
    ...PLAN,
    dialogue,
    shots: [PLAN.shots[0], { ...PLAN.shots[1], dialogue }],
  }, { duration: 10, sound: true }, REQUEST);

  it('with no emotion is "Dialogue (speaker)", as the guide\'s shot list writes one', () => {
    expect(lineOf('Baker: "Morning, everyone."')).toMatch(/Slow push in\. Dialogue \(Baker\): "Morning, everyone\."$/m);
  });

  it('whose lead already says who speaks and how is written as the planner wrote it', () => {
    const prompt = lineOf('The baker says softly: "Morning, everyone."');

    expect(prompt).toMatch(/Slow push in\. The baker says softly: "Morning, everyone\."$/m);
    expect(prompt).not.toContain('Dialogue (');
  });

  it('spoken by two people in one shot keeps each speaker with their own line', () => {
    const prompt = lineOf('Baker (softly): "Morning, everyone." Customer: "Morning!"');

    expect(prompt).toContain('Baker\'s line (softly): "Morning, everyone."');
    expect(prompt).toContain('Dialogue (Customer): "Morning!"');
  });
});

describe('a Seedance 2.5 clip and its sound switch', () => {
  it.each([
    ['off', { duration: 10, sound: false }],
    ['left unsaid', { duration: 10 }],
  ] as Array<[string, EnhancerContext]>)('with sound %s, writes no sound and still the creator\'s line', (_state, context) => {
    const silent = enhanced('seedance-2-5', PLAN, context, REQUEST);

    expect(silent).not.toContain('shutter rattles');
    expect(silent).not.toMatch(/BGM|music/i);
    expect(count(silent, 'Baker\'s line (softly): "Morning, everyone."')).toBe(1);
  });

  it('with sound on and nothing scripted, asks for the scene\'s own sound and no BGM', () => {
    const quiet = enhanced('seedance-2-5', { ...PLAN, audioCue: '' }, { duration: 10, sound: true }, REQUEST);

    expect(quiet).toContain('Natural ambient sound only, no BGM.');
  });

  // Review of PR 1099: music the planner wrote outside the sound cue, or the creator asked for, was
  // contradicted by "no BGM".
  it.each([
    ['the planner wrote it into the scene', { ...PLAN, audioCue: '', ambience: 'A lo-fi song plays softly from the shop radio.' }, REQUEST],
    ['the creator asked for it', { ...PLAN, audioCue: '' }, `${REQUEST}, with gentle piano music`],
  ])('asks for no BGM nowhere music is called for, as where %s', (_where, plan, request) => {
    const prompt = enhanced('seedance-2-5', plan, { duration: 10, sound: true }, request);

    expect(prompt).not.toMatch(/no BGM/i);
  });

  it('still asks for no BGM where the creator rules music out', () => {
    const prompt = enhanced('seedance-2-5', { ...PLAN, audioCue: '' }, { duration: 10, sound: true }, `${REQUEST}, no music`);

    expect(prompt).toContain('Natural ambient sound only, no BGM.');
  });

  it('still asks for no BGM where only a line someone says names a song', () => {
    const line = 'Baker (softly): "This song was my grandmother\'s."';
    const plan = { ...PLAN, audioCue: '', dialogue: line, shots: [PLAN.shots[0], { ...PLAN.shots[1], dialogue: line }] };
    const prompt = enhanced('seedance-2-5', plan, { duration: 10, sound: true }, 'a baker opens her shop at dawn and says "This song was my grandmother\'s."');

    expect(prompt).toContain('Natural ambient sound only, no BGM.');
  });

  it('asks for no subtitles on a talking clip whose creator did not, ByteDance\'s own fix for burnt-in lines', () => {
    const talking = enhanced('seedance-2-5', { ...PLAN, exclusions: [] }, { duration: 10, sound: true }, 'a baker opens her shop at dawn and says "Morning, everyone."');

    expect(talking.split('\n').at(-1)).toBe('No subtitles, no watermark.');
  });
});

describe('what the Seedance 2.5 planner is told', () => {
  const system = buildEnhancerSystemPrompt('video', 'seedance-2-5', { duration: 15, sound: true }, REQUEST);

  it('plans one shot per beat, with each line in its own shot and a place for exclusions', () => {
    expect(getEnhancerPlaybookById('seedance-2-5')?.compilerProfile).toBe('shot-script');
    expect(system).toContain('one entry in shots per beat');
    expect(system).toContain('goes in the dialogue of the shot it is said in');
    expect(system).toContain('"exclusions":[]');
    expect(system).toContain('no "Shot 1:" label at the head of a field');
    const schema = getPlannerResponseSchema('seedance-2-5') as { required: string[]; properties: { shots: { items: { required: string[] } } } };
    expect(schema.required).toContain('exclusions');
    expect(schema.properties.shots.items.required).toContain('dialogue');
  });

  it('is told the app writes the shot list, and how a line keeps clear of burnt-in subtitles', () => {
    expect(system).toContain('The app writes the shot list');
    expect(system).toContain('never repeat a line\'s words after it');
    expect(system).not.toMatch(/timestamped timeline|optional style exclusion block/);
  });
});

describe('a line its creator wrote without a closing stop', () => {
  // Creators often quote a line with no stop of its own; written as it is, the next sentence ran on
  // from its closing quote: 'Baker: "Morning, everyone" A narrow cobbled street…'.
  const request = 'a baker opens her shop at dawn and says "Morning, everyone"';
  const line = 'Baker (softly): "Morning, everyone"';
  const runOn = /"Morning, everyone"\s+[A-Z]/;

  it.each(['kling-4.0', 'seedance-2-5'])('%s ends it as a sentence in a clip of one beat', (model) => {
    const plan = { ...ONE_BEAT_PLAN, dialogue: line, shots: [{ ...ONE_BEAT_PLAN.shots[0], dialogue: line }] };
    const prompt = enhanced(model, plan, { duration: 5, sound: true }, request);

    expect(prompt).toContain('"Morning, everyone".');
    expect(prompt).not.toMatch(runOn);
  });

  it.each(['kling-4.0', 'seedance-2-5'])('%s ends it as a sentence where no shot holds it', (model) => {
    const plan = { ...PLAN, dialogue: line, shots: PLAN.shots.map((each) => ({ ...each, dialogue: '' })) };
    const prompt = enhanced(model, plan, { duration: 10, sound: true }, request);

    expect(count(prompt, 'Morning, everyone')).toBe(1);
    expect(prompt).toContain('"Morning, everyone".');
    expect(prompt).not.toMatch(runOn);
  });
});

describe('Vidu Q4, whose maker publishes no grammar of shots', () => {
  it('keeps its single clip and its plan', () => {
    expect(getEnhancerPlaybookById('vidu-q4')?.compilerProfile).toBe('single-clip');
    const schema = getPlannerResponseSchema('vidu-q4') as { properties: { shots: { items: { required: string[] } } } };
    expect(schema.properties.shots.items.required).not.toContain('dialogue');
  });
});
