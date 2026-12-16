import { describe, expect, it } from 'vitest';

import {
  applyPromptEnhancementSafeguardsWithMetadata,
  buildEnhancerSystemPrompt,
  buildPromptEnhancementArtifacts,
  type EnhancerContext,
} from '@/lib/prompt-enhancer';

/**
 * How a video plan reads once compiled. The plans below have the shape the planner really
 * returns (read from a live run of `npm run eval:enhancer` on 2026-12-14): each field a full,
 * capitalised sentence, and the spoken line written into the action as well as into `dialogue`.
 * Compiled as they were, a prompt read "…behind the counter, The barista glides…" and said its
 * line two or three times, which a video model may speak as often.
 */

const LINE = 'Here you go, enjoy.';

const SPOKEN_PLAN = {
  sceneGoal: 'A barista hands a coffee to a customer',
  subjectAction: 'The barista slides the cup across the counter and speaks',
  environment: 'A cozy, dimly lit modern coffee shop with exposed brick in the background and a dark wood counter.',
  cameraMovement: 'Eye-level medium shot making a subtle continuous push-in towards the mug',
  continuityAnchors: ['the dark apron', 'the ceramic cup'],
  ambience: 'Warm ambient light with soft shadows across the counter',
  audioCue: 'The soft clink of the ceramic mug touching the wood counter,',
  pacing: 'Smooth, steady, natural motion',
  dialogue: `Barista says: "${LINE}"`,
  durationBudget: '5s',
  shots: [{
    index: 1,
    title: 'Hand-off',
    startState: 'Barista holding a coffee cup behind the wooden counter, starting to move it forward',
    actionBeat: `The barista gracefully glides the coffee cup forward across the counter, smiling warmly while saying '${LINE}'`,
    endState: 'The coffee cup rests near the front of the frame with steam gently rising',
    camera: 'Eye-level medium shot making a subtle continuous push-in towards the mug',
    transition: '',
  }],
};

function compile(model: string, plan: Record<string, unknown>, context: EnhancerContext = { duration: 5, sound: true }): string {
  return buildPromptEnhancementArtifacts('video', model, JSON.stringify(plan), context, 'barista hands over a coffee')
    .compiledPrompt;
}

function count(text: string, needle: string): number {
  return text.toLowerCase().split(needle.toLowerCase()).length - 1;
}

/**
 * The timeline compiler's one user since Seedance 2.5 took a shot list (2026-12-16): a MiniMax H3
 * run from a frame, whose three fields are written only for a clip from text alone.
 */
const FROM_A_FRAME: EnhancerContext = { duration: 10, sound: true, hasStartImage: true };

describe.each([
  'kling-3.0-turbo',
  'seedance-2',
  'seedance-2-5',
  'kling-3.0-video',
  'kling-4.0',
  'veo-3.1',
])('a compiled %s prompt', (model) => {
  const prompt = compile(model, SPOKEN_PLAN);

  it('says the spoken line once', () => {
    expect(count(prompt, 'Here you go, enjoy')).toBe(1);
  });

  it('ends each planner sentence instead of splicing it to the next with a comma', () => {
    expect(prompt).not.toMatch(/, (The barista|The coffee cup|A cozy)/);
    expect(prompt).toContain('starting to move it forward. The barista gracefully glides');
    expect(prompt).toContain('The coffee cup rests near the front of the frame with steam gently rising.');
  });

  it('leaves no comma or colon hanging before a full stop', () => {
    expect(prompt).not.toMatch(/[,;:]\s*\./);
  });
});

describe('a line the planner also wrote into the audio cue', () => {
  it.each(['seedance-2', 'kling-3.0-turbo', 'seedance-2-5', 'kling-4.0'])('is spoken once by %s, and the rest of the cue stays', (model) => {
    const prompt = compile(model, {
      ...SPOKEN_PLAN,
      audioCue: `Barista speaking cheerfully: "${LINE}" Gentle cafe murmur and a quiet espresso machine.`,
    });

    expect(count(prompt, 'Here you go, enjoy')).toBe(1);
    expect(prompt).toContain('Gentle cafe murmur and a quiet espresso machine.');
  });

  it('is written once from dialogue when nothing else carries it', () => {
    const prompt = compile('seedance-2', {
      ...SPOKEN_PLAN,
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: 'The barista glides the coffee cup forward across the counter and smiles' }],
    });

    expect(prompt).toContain(`Barista says: "${LINE}"`);
    expect(count(prompt, 'Here you go, enjoy')).toBe(1);
  });
});

describe('the line where the narrative speaks it', () => {
  it.each(['kling-3.0-turbo', 'seedance-2', 'seedance-2-5', 'kling-3.0-video', 'kling-4.0'])('%s reads it in double quotes', (model) => {
    expect(compile(model, SPOKEN_PLAN)).toContain(`while saying "${LINE}"`);
  });

  it('Veo reads it in no quotes, and is told to draw no subtitles', () => {
    const prompt = compile('veo-3.1', SPOKEN_PLAN);

    expect(prompt).toContain(`while saying ${LINE}`);
    expect(prompt).not.toMatch(/["'“”]Here you go/);
    expect(prompt).toContain('(no subtitles)');
  });

  it('leaves an apostrophe and another quotation alone', () => {
    const prompt = compile('seedance-2', {
      ...SPOKEN_PLAN,
      environment: "The cafe's chalkboard reads 'Fresh today' above the barista's counter in warm morning light",
    });

    expect(prompt).toContain("The cafe's chalkboard reads 'Fresh today' above the barista's counter");
  });
});

describe('what a compiled prompt leaves out', () => {
  it.each(['kling-3.0-turbo', 'seedance-2', 'kling-3.0-video', 'veo-3.1'])('%s has no sentence that is only the clip length', (model) => {
    expect(compile(model, SPOKEN_PLAN)).not.toMatch(/(^|\. )5s\./);
    expect(compile(model, { ...SPOKEN_PLAN, durationBudget: '5 seconds' })).not.toContain('5 seconds.');
    expect(compile(model, { ...SPOKEN_PLAN, durationBudget: '5-second clip' })).not.toMatch(/5-second clip/i);
  });

  it('a Kling shot does not open on the shot\'s title', () => {
    const prompt = compile('kling-3.0-video', SPOKEN_PLAN);

    expect(prompt).not.toContain('Hand-off');
    expect(prompt.startsWith('Barista holding a coffee cup')).toBe(true);
  });
});

describe('a field that opens on a reference handle', () => {
  it('is a sentence like any other', () => {
    const prompt = compile('kling-3.0-video', {
      ...SPOKEN_PLAN,
      dialogue: '',
      shots: [{
        index: 1,
        title: '',
        startState: '@hero stands behind a sleek vanity with @serum resting on the marble',
        actionBeat: '@hero lifts @serum into frame while turning to smile into the camera',
        endState: '@hero holds @serum steadily near shoulder height',
        camera: 'Medium close-up slow push-in',
        transition: '',
      }],
    }, {
      duration: 5,
      sound: false,
      elementReferences: [{ handle: '@hero', displayName: 'Creator' }, { handle: '@serum', displayName: 'Serum' }],
    });

    expect(prompt).toContain('resting on the marble. @hero lifts @serum into frame while turning to smile into the camera. @hero holds @serum steadily near shoulder height.');
  });
});

describe('a bracket camera command (Hailuo 2.3)', () => {
  it('stands as its own sentence, apart from the ambience', () => {
    const prompt = compile('hailuo-2.3', {
      ...SPOKEN_PLAN,
      dialogue: '',
      ambience: 'Soft ambient light subtle shifts',
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: 'The barista glides the coffee cup forward across the counter', camera: '[Push in]' }],
    }, { duration: 6, hasStartImage: true });

    expect(prompt).toContain('[Push in]. Soft ambient light subtle shifts.');
  });
});

describe('short lowercase fragments', () => {
  it('are still joined with commas, as a hand-written prompt is', () => {
    const prompt = compile('kling-3.0-turbo', {
      sceneGoal: 'creator demo in a kitchen',
      subjectAction: 'a creator lifts the frother and shows it to camera',
      environment: 'inside a bright modern kitchen',
      cameraMovement: 'steady medium shot',
      ambience: 'warm daylight',
      pacing: 'clear and paced',
      durationBudget: '5-second clip',
    });

    expect(prompt).toContain('a creator lifts the frother and shows it to camera, inside a bright modern kitchen.');
    expect(prompt).toContain('steady medium shot, warm daylight, clear and paced, 5-second clip.');
  });
});

describe('a timeline prompt (MiniMax H3 from a frame)', () => {
  const BEATS = {
    ...SPOKEN_PLAN,
    dialogue: '',
    audioCue: 'silk rustling',
    shots: [
      { index: 1, title: '', startState: '', actionBeat: 'A perfume bottle lies half hidden in burgundy silk', endState: '', camera: 'Close-up, static', transition: '' },
      { index: 2, title: '', startState: '', actionBeat: 'A hand lifts the bottle clear of the fabric', endState: '', camera: 'Slow tilt up', transition: '' },
      { index: 3, title: '', startState: '', actionBeat: 'The bottle turns into a beam of light', endState: '', camera: 'Hold', transition: '' },
    ],
  };

  it('gives each beat its own time window', () => {
    const prompt = compile('minimax-h3', BEATS, { ...FROM_A_FRAME, duration: 9 });

    expect(prompt).toContain('0-3s: A perfume bottle lies half hidden in burgundy silk');
    expect(prompt).toContain('3-6s: A hand lifts the bottle clear of the fabric');
    expect(prompt).toContain('6-9s: The bottle turns into a beam of light');
  });

  it('drops the time stamps a planner wrote inside a beat, so none is nested in ours', () => {
    const prompt = compile('minimax-h3', {
      ...BEATS,
      shots: [{
        index: 1,
        title: '',
        startState: '0-3s: Close-up on burgundy silk with a bottle half hidden in the folds',
        actionBeat: '3-7s: A hand lifts the perfume bottle into the clear air above the silk',
        endState: '7 - 10 s: The bottle turns toward a bright key light',
        camera: 'Close-up, panning upward',
        transition: '',
      }],
    }, FROM_A_FRAME);

    expect(prompt).toContain('0-10s: Close-up on burgundy silk');
    expect(prompt).not.toMatch(/\d+\s*-\s*\d+\s*s:.*\d+\s*-\s*\d+\s*s:/);
    expect(prompt).not.toContain('3-7s');
  });

  it.each(['seedance-2-5', 'kling-4.0', 'minimax-h3'])('asks the %s planner for one shot per beat, without time stamps', (model) => {
    const system = buildEnhancerSystemPrompt('video', model, { duration: 10, sound: true }, 'a perfume reveal');

    expect(system).toContain('one entry in shots per beat');
    expect(system).not.toContain('use at most one detailed shot entry');
    expect(system).toContain('Write no time stamps');
  });
});

describe('what the planner is told about its fields', () => {
  it('a single clip keeps the spoken line in dialogue alone', () => {
    const system = buildEnhancerSystemPrompt('video', 'kling-3.0-turbo', { duration: 5 }, 'she says "hi"');

    expect(system).toContain('Field rules:');
    expect(system).toContain('only in dialogue');
    expect(system).toContain('audioCue is sound other than speech');
  });

  it('a multi-shot run is not told to move its lines out of their shots', () => {
    const system = buildEnhancerSystemPrompt(
      'video',
      'kling-3.0-video',
      { duration: 10, isMultiShot: true, shotCount: 2 },
      'shot one she says "hi", shot two he waves',
    );

    expect(system).toContain('Field rules:');
    expect(system).not.toContain('only in dialogue');
  });

  it('an image plan is told nothing about video fields', () => {
    // It has field rules of its own (prompt-enhancer-image-compile.test.ts).
    const system = buildEnhancerSystemPrompt('image', 'gpt-image-2', {}, 'a product still');

    expect(system).not.toContain('audioCue');
    expect(system).not.toContain('Write no time stamps');
    expect(system).not.toContain('only in dialogue');
  });
});

/**
 * From the review of this change (2026-12-14): the ways a line was lost, left in the wrong
 * quotes, or written a second time by the safeguard that holds a creator's quoted words.
 */
describe('a line whose words also occur where nobody says them', () => {
  const HELLO = {
    ...SPOKEN_PLAN,
    dialogue: 'She says: "Hello!"',
    shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: 'She waves hello to the camera with a bright, easy smile' }],
  };

  it.each(['veo-3.1', 'seedance-2', 'kling-3.0-video', 'seedance-2-5', 'kling-3.0-turbo', 'kling-4.0'])('%s still writes the line', (model) => {
    const prompt = compile(model, HELLO);

    expect(prompt).toMatch(/She says: "?Hello!/);
    expect(prompt).toContain('She waves hello to the camera');
  });

  it('a chalkboard that reads the words is not someone saying them', () => {
    const prompt = compile('seedance-2', {
      ...SPOKEN_PLAN,
      dialogue: 'Barista says: "Thank you!"',
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: 'The barista wipes the counter under a chalkboard that reads "Thank you!" in pink chalk' }],
    });

    expect(prompt).toContain('a chalkboard that reads "Thank you!"');
    expect(prompt).toContain('Barista says: "Thank you!"');
  });
});

describe('a line beside or holding an apostrophe', () => {
  it('is requoted where the sentence before it has one', () => {
    const plan = {
      ...SPOKEN_PLAN,
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: `The barista's hand slides the cup across the counter while saying '${LINE}'` }],
    };

    expect(compile('seedance-2', plan)).toContain(`The barista's hand slides the cup across the counter while saying "${LINE}"`);
    expect(compile('veo-3.1', plan)).toContain(`while saying ${LINE} The coffee cup rests`);
    expect(compile('veo-3.1', plan)).not.toMatch(/'Here you go/);
  });

  it('is requoted where the line has its own', () => {
    const line = "I can't believe it's this good.";
    const plan = {
      ...SPOKEN_PLAN,
      dialogue: `Barista says: "${line}"`,
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: `The barista tastes the coffee and says '${line}'` }],
    };

    expect(compile('seedance-2', plan)).toContain(`and says "${line}"`);
    expect(count(compile('seedance-2', plan), "believe it's this good")).toBe(1);
    expect(compile('veo-3.1', plan)).toContain(`and says ${line}`);
    expect(compile('veo-3.1', plan)).not.toContain(`"${line}"`);
  });
});

describe('a line the planner punctuated its own way in the action', () => {
  const request = 'a barista hands over a coffee and says "here you go, enjoy"';
  const plan = {
    ...SPOKEN_PLAN,
    dialogue: 'Barista says: "here you go, enjoy"',
    shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: "The barista glides the cup forward across the counter while saying 'Here you go. Enjoy!'" }],
  };

  it.each(['veo-3.1', 'seedance-2', 'kling-3.0-turbo', 'kling-3.0-video'])('%s writes it as the creator did, so the safeguard has nothing to add', (model) => {
    const compiled = buildPromptEnhancementArtifacts('video', model, JSON.stringify(plan), { duration: 5, sound: true }, request).compiledPrompt;
    const held = applyPromptEnhancementSafeguardsWithMetadata(request, compiled, { duration: 5, sound: true });

    expect(count(compiled, 'here you go, enjoy')).toBe(1);
    expect(held.appliedSafeguards).toEqual([]);
    expect(held.enhancedPrompt).not.toContain('Include the exact text');
  });
});

describe('a cue sentence that speaks the line and names a sound', () => {
  it('keeps the sound', () => {
    const prompt = compile('seedance-2', {
      ...SPOKEN_PLAN,
      audioCue: `The barista says "${LINE}" over a gentle cafe murmur and the hiss of an espresso machine`,
    });

    expect(count(prompt, 'Here you go, enjoy')).toBe(1);
    expect(prompt).toContain('Audio cues: Over a gentle cafe murmur and the hiss of an espresso machine.');
  });
});

describe('time stamps a planner wrote inside a timeline beat', () => {
  const beat = (startState: string, actionBeat: string, endState = '') => compile('minimax-h3', {
    ...SPOKEN_PLAN,
    dialogue: '',
    shots: [{ index: 1, title: '', startState, actionBeat, endState, camera: 'Close-up', transition: '' }],
  }, FROM_A_FRAME);

  it('are dropped mid-field and in their other forms', () => {
    const midField = beat('', 'A bottle lies in burgundy silk. 3-7s: A hand lifts it clear of the fabric. 7-10s: It turns to the light');
    const bracketed = beat('[0-5s] A bottle lies half hidden in burgundy silk', '5s-10s: A hand lifts it clear of the fabric');

    for (const prompt of [midField, bracketed]) {
      expect(prompt.match(/\d+\s*s?\s*-\s*\d+\s*s\]?:?/g)).toEqual(['0-10s:']);
    }
    expect(midField).toContain('A bottle lies in burgundy silk. A hand lifts it clear of the fabric. It turns to the light.');
  });

  it('are kept where they are the planner\'s prose', () => {
    expect(beat('', 'The bottle turns slowly over 3-5 seconds as the light sweeps across its glass')).toContain('over 3-5 seconds as the light');
  });

  it('a short beat is not spliced to its camera', () => {
    expect(beat('', 'A hand lifts the bottle')).toContain('0-10s: A hand lifts the bottle. Close-up.');
  });

  it.each([
    ['seedance-2-5', 'The app writes the shot list'],
    ['kling-4.0', 'The app writes each segment'],
    // MiniMax H3 reads cut times, not ranges: the app writes those too.
    ['minimax-h3', 'the shot marks and the cut times'],
  ])('the %s planner is told once who writes the stamps', (model, told) => {
    const system = buildEnhancerSystemPrompt('video', model, { duration: 10, sound: true }, 'a perfume reveal');

    expect(system).not.toMatch(/Timestamps are required|carries a timestamp|as "0-5s: …" beats/);
    expect(system).toContain(told);
  });
});

describe('short fields that open on a capital', () => {
  it('each start a sentence, and the clip length beside them is left out', () => {
    const prompt = compile('seedance-2', {
      ...SPOKEN_PLAN,
      dialogue: '',
      cameraMovement: '',
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: 'The barista slides the cup across the counter', camera: 'Slow push-in' }],
      ambience: 'Warm, rustic, cinematic café vibe',
      pacing: 'Smooth and natural motion',
      durationBudget: '5 seconds',
    });

    expect(prompt).toContain('Slow push-in. Warm, rustic, cinematic café vibe. Smooth and natural motion. Audio cues:');
  });

  it('a lowercase field joins the sentence before it', () => {
    const prompt = compile('seedance-2', {
      ...SPOKEN_PLAN,
      dialogue: '',
      cameraMovement: '',
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: 'The barista slides the cup across the counter', camera: 'Slow push-in' }],
      ambience: 'warm café light',
      pacing: 'unhurried',
    });

    expect(prompt).toContain('Slow push-in, warm café light, unhurried.');
  });

  it('the planner is asked for full sentences', () => {
    const system = buildEnhancerSystemPrompt('video', 'seedance-2', { duration: 5, sound: true }, 'a barista');

    expect(system).toContain('as one full sentence that opens on a capital letter');
    expect(system).toContain("durationBudget is the clip's length and nothing more");
  });
});

describe('capitals and closing punctuation', () => {
  it('a sentence that opens on a word with a capital of its own keeps it', () => {
    const prompt = compile('kling-3.0-turbo', {
      ...SPOKEN_PLAN,
      dialogue: '',
      cameraMovement: '',
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: 'The barista slides the cup across the counter', camera: 'iPhone front-camera selfie framing with slight handheld sway' }],
    });

    expect(prompt).toContain('iPhone front-camera selfie framing');
    expect(prompt).not.toContain('IPhone');
  });

  it('a field that closes inside its quotes gets no second full stop', () => {
    const prompt = compile('kling-3.0-turbo', {
      ...SPOKEN_PLAN,
      dialogue: '',
      environment: 'A corner cafe whose window sticker reads "Fresh today."',
    });

    expect(prompt).toContain('reads "Fresh today."');
    expect(prompt).not.toContain('"Fresh today.".');
  });

  it('Hailuo\'s ambience opens on a capital after the camera command', () => {
    const prompt = compile('hailuo-2.3', {
      ...SPOKEN_PLAN,
      dialogue: '',
      ambience: 'soft light',
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: 'The barista glides the cup forward', camera: '[Push in], [Pan left]' }],
    }, { duration: 6, hasStartImage: true });

    expect(prompt).toContain('[Push in], [Pan left]. Soft light.');
  });
});

/**
 * From the re-check of the review fixes (2026-12-14). The line is now taken as already said only
 * where the narrative quotes it whole, and that quoted copy is what is rewritten: a search for
 * its words rewrote innocent words after another clause's verb, and left a line's own edge
 * character beside the new copy ("says '¡"¡Hola, amigos!" with a wave").
 */
describe('a line that opens or ends on something other than a letter', () => {
  it.each([
    '¡Hola, amigos!',
    '¿Qué tal?',
    'नमस्ते',
    'വളരെ നന്ദി',
    'Love it 😍',
    'Only five dollars (really)',
    '$5 only!',
    'Now 50%',
  ])('%s is written once, whole, in the quotes the model reads', (line) => {
    const plan = {
      ...SPOKEN_PLAN,
      dialogue: `Barista says: "${line}"`,
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: `The barista slides the cup across the counter and says '${line}' with a wave` }],
    };

    const seedance = compile('seedance-2', plan);
    expect(seedance).toContain(`and says "${line}" with a wave`);
    expect(count(seedance, line)).toBe(1);

    const veo = compile('veo-3.1', plan);
    expect(veo).toContain(`and says ${line} with a wave`);
    expect(count(veo, line)).toBe(1);
  });
});

describe('words of the line that the narrative does not quote', () => {
  it('after another clause\'s verb of speech are left alone, and the line is still written', () => {
    const plan = {
      ...SPOKEN_PLAN,
      dialogue: 'Customer says: "Thank you!"',
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: 'The customer asks for the bill and nods a quick thank you to the barista' }],
    };

    for (const model of ['veo-3.1', 'seedance-2', 'kling-3.0-turbo']) {
      const prompt = compile(model, plan);
      expect(prompt, model).toContain('asks for the bill and nods a quick thank you to the barista');
      expect(prompt, model).toMatch(/Customer says: "?Thank you!/);
    }
  });

  it('a chalkboard that reads the line, in a sentence where someone "says nothing", is not the line', () => {
    const plan = {
      ...SPOKEN_PLAN,
      dialogue: 'Barista says: "Fresh today"',
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: 'The barista says nothing while the chalkboard behind reads "Fresh today" in pink chalk' }],
    };

    const veo = compile('veo-3.1', plan);
    expect(veo).toContain('reads "Fresh today" in pink chalk');
    expect(veo).toContain('Barista says: Fresh today');
  });
});

describe('a line the narrative quotes twice', () => {
  it('is rewritten in both places', () => {
    const veo = compile('veo-3.1', {
      ...SPOKEN_PLAN,
      shots: [{
        ...SPOKEN_PLAN.shots[0],
        actionBeat: `The barista glides the cup forward while saying '${LINE}'`,
        endState: `The barista smiles after saying '${LINE}'`,
      }],
    });

    expect(veo).not.toMatch(/['"]Here you go/);
    expect(count(veo, 'Here you go, enjoy')).toBe(2);
  });
});

describe('a cue that names its sound before the line', () => {
  it('keeps the sound', () => {
    const prompt = compile('seedance-2', {
      ...SPOKEN_PLAN,
      audioCue: `Soft cafe murmur while the barista says "${LINE}"`,
    });

    expect(count(prompt, 'Here you go, enjoy')).toBe(1);
    expect(prompt).toContain('Audio cues: Soft cafe murmur.');
  });
});

describe('a beat that opens on a number range of its own', () => {
  const beat = (actionBeat: string) => compile('minimax-h3', {
    ...SPOKEN_PLAN,
    dialogue: '',
    shots: [{ index: 1, title: '', startState: '', actionBeat, endState: '', camera: 'Close-up', transition: '' }],
  }, FROM_A_FRAME);

  it.each([
    '2-3 steps forward bring the hand to the bottle',
    '1-2 sips later the cup is empty on the counter',
    '3-5 seconds of stillness, then a hand lifts the bottle',
  ])('"%s" keeps its head', (actionBeat) => {
    expect(beat(actionBeat)).toContain(`0-10s: ${actionBeat}.`);
  });

  it.each([
    '(0-3s) A bottle lies half hidden in burgundy silk',
    '0:00-0:03: A bottle lies half hidden in burgundy silk',
    '[0:00-0:03] A bottle lies half hidden in burgundy silk',
    '0-3 seconds: A bottle lies half hidden in burgundy silk',
  ])('"%s" loses its stamp', (actionBeat) => {
    expect(beat(actionBeat)).toContain('0-10s: A bottle lies half hidden in burgundy silk.');
  });
});

describe('the sentence rule beside a model\'s own openers', () => {
  it('says a bracket command or an @handle may open a field', () => {
    const system = buildEnhancerSystemPrompt('video', 'hailuo-2.3', { duration: 6, hasStartImage: true }, 'she smiles');

    expect(system).toContain('or on the @handle or bracket command');
  });
});

/**
 * From the third pass (2026-12-14). A quoted copy of the line is the line being said only where
 * a verb of speech leads straight into it and the one "saying" it is not a thing that carries
 * writing: "a sign that says …", "a mug that says …" and a neon "Open late" are the picture's
 * text, and taking them for speech dropped the creator's "X says:" sentence.
 */
describe('words on a thing that "says" them', () => {
  it.each([
    ['a sign', 'The barista wipes the counter beside a sign that says "Fresh today" in pink chalk'],
    ['a mug', 'She lifts a mug that says "Fresh today" and grins at the camera'],
    ['a shirt', 'Her shirt says "Fresh today" in bold white letters as she turns'],
    ['a neon with no verb at all', 'A neon "Fresh today" glows above the door as the barista looks up'],
  ])('%s: the spoken line is still written', (_thing, actionBeat) => {
    const plan = {
      ...SPOKEN_PLAN,
      dialogue: 'Barista says: "Fresh today"',
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat }],
    };

    for (const model of ['veo-3.1', 'seedance-2', 'kling-3.0-turbo']) {
      const prompt = compile(model, plan);
      expect(prompt, model).toContain('"Fresh today"');
      expect(prompt, model).toMatch(/Barista says: "?Fresh today/);
    }
  });

  it('a speaker\'s label before the quote is speech', () => {
    const prompt = compile('seedance-2', {
      ...SPOKEN_PLAN,
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: `The barista slides the cup forward. Barista (warmly): '${LINE}'` }],
    });

    expect(count(prompt, 'Here you go, enjoy')).toBe(1);
    expect(prompt).toContain(`Barista (warmly): "${LINE}"`);
  });

  it.each([['“', '”'], ['«', '»'], ['「', '」']])('a copy in %s…%s is read as a quotation', (open, close) => {
    const prompt = compile('seedance-2', {
      ...SPOKEN_PLAN,
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: `The barista slides the cup forward and says ${open}${LINE}${close}` }],
    });

    expect(count(prompt, 'Here you go, enjoy')).toBe(1);
    expect(prompt).toContain(`and says "${LINE}"`);
  });
});

describe('an audio cue that speaks the line, against the planner\'s rule', () => {
  const cue = (audioCue: string) => compile('seedance-2', { ...SPOKEN_PLAN, audioCue });

  it.each([
    [`Soft rain while she says "${LINE}" Thunder in the distance.`, 'Audio cues: Soft rain. Thunder in the distance.'],
    [`Barista (warmly): "${LINE}" Soft cafe murmur.`, 'Audio cues: Soft cafe murmur.'],
    [`The barista says "${LINE}" Then, softer, she repeats "${LINE}" Cups clink.`, 'Audio cues: Cups clink.'],
    // Nothing of the sound is left: the quiet the model is asked for where a cue names none.
    [`A cheerful barista with a bright tone says "${LINE}"`, 'Audio cues: natural room tone only, no BGM.'],
    [`The barista says "Here you go, enjoy" to camera`, 'Audio cues: natural room tone only, no BGM.'],
    [`She says "Here you go, enjoy" and again "Here you go, enjoy" over the hiss of steam`, 'Audio cues: Over the hiss of steam.'],
  ])('%s', (audioCue, written) => {
    const prompt = cue(audioCue);

    expect(prompt).toContain(written);
    expect(count(prompt, 'Here you go, enjoy')).toBe(1);
  });
});

describe('a line with an inch mark in it', () => {
  it('is read whole from the dialogue field and written once', () => {
    const line = `It's 6" wide and fits anywhere`;
    const plan = {
      ...SPOKEN_PLAN,
      dialogue: `Barista says: "${line}"`,
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: `The barista holds up the tray and says '${line}' to the lens` }],
    };

    const seedance = compile('seedance-2', plan);
    expect(seedance).toContain(`and says "${line}" to the lens`);
    expect(count(seedance, 'wide and fits anywhere')).toBe(1);
  });
});

describe('a time stamp that leads a beat, and numbers that do not', () => {
  const beat = (actionBeat: string) => compile('minimax-h3', {
    ...SPOKEN_PLAN,
    dialogue: '',
    shots: [{ index: 1, title: '', startState: '', actionBeat, endState: '', camera: 'Close-up', transition: '' }],
  }, FROM_A_FRAME);

  it.each([
    'Between 2-3 seconds: nothing moves, then the hand lifts the bottle',
    'At 3-5s: the hand lifts the bottle clear of the silk',
    'Opening hours 10:30-11:00: a queue forms by the door',
    'A sign on the door lists the hours (9:00-17:00) in gold paint',
  ])('"%s" is the planner\'s prose and stays whole', (actionBeat) => {
    expect(beat(actionBeat)).toContain(`0-10s: ${actionBeat}.`);
  });

  it('a stamp with neither colon nor bracket still goes where it leads the beat', () => {
    expect(beat('0-3s A bottle lies half hidden in burgundy silk')).toContain('0-10s: A bottle lies half hidden in burgundy silk.');
  });

  it('a bracketed stamp that leads a later sentence leaves no gap', () => {
    const prompt = beat('A bottle lies in burgundy silk. [3-7s] A hand lifts it clear of the fabric');

    expect(prompt).toContain('A bottle lies in burgundy silk. A hand lifts it clear of the fabric.');
  });
});

/**
 * From the fourth pass (2026-12-14). Speech is the thing to prove: a quoted copy of the line is
 * the line being said only where its speaker says it, the speaker the dialogue field names, a
 * "she" or "he", or a voice. Captions usually repeat the spoken line, and with a list of things
 * that carry writing as the only test, any label or thing not on the list was a speaker, and
 * the creator's "X says:" sentence was dropped for it.
 */
describe('the line as on-screen text, in a form no list would name', () => {
  const plan = (actionBeat: string) => ({
    ...SPOKEN_PLAN,
    dialogue: 'Barista says: "Fresh today"',
    shots: [{ ...SPOKEN_PLAN.shots[0], startState: '', endState: '', actionBeat }],
  });

  it.each([
    'The barista pours the milk. Captions: "Fresh today"',
    'The barista pours the milk. Bold captions: "Fresh today"',
    'The barista pours the milk. Onscreen: "Fresh today"',
    'The barista pours the milk. Lower third: "Fresh today"',
    'The barista pours the milk. Written in chalk: "Fresh today"',
    'The barista pours the milk. Behind her: "Fresh today"',
    'The sign behind her says "Fresh today" as she pours the milk',
    'A sign above the counter says "Fresh today" in pink chalk',
    'The mug in her hand says "Fresh today" in looping script',
    'The captions say "Fresh today" across the lower third',
    'Big bold letters say "Fresh today" over the shot',
    'Bold words appear saying "Fresh today" over the shot',
  ])('%s: the spoken line is still written', (actionBeat) => {
    const veo = compile('veo-3.1', plan(actionBeat));

    expect(veo).toContain('"Fresh today"');
    expect(veo).toContain('Barista says: Fresh today');
  });

  it.each([
    'The barista slides the cup forward and says "Fresh today" with a grin',
    'She says "Fresh today" and slides the cup forward',
    'The barista smiles while saying "Fresh today" to the customer',
    'The barista pours the milk. Barista (warmly): "Fresh today"',
    'The barista pours the milk. VO: "Fresh today"',
    'The barista pours the milk as the voiceover says "Fresh today"',
  ])('%s: the speaker says it, so it is written once', (actionBeat) => {
    const seedance = compile('seedance-2', plan(actionBeat));

    expect(count(seedance, 'Fresh today')).toBe(1);
    expect(seedance).toContain('"Fresh today"');
  });

  it('a speaker the narrative names otherwise is not proven, so the line is written twice, never lost', () => {
    const seedance = compile('seedance-2', plan('The woman slides the cup forward and says "Fresh today" with a grin'));

    expect(seedance).toContain('Barista says: "Fresh today"');
  });
});

describe('a line that ends on an inch mark', () => {
  it('is replaced whole', () => {
    const line = 'It is only 6"';
    const seedance = compile('seedance-2', {
      ...SPOKEN_PLAN,
      dialogue: `Barista says: "${line}"`,
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: `The barista holds up the tray and says '${line}' to the lens` }],
    });

    expect(seedance).toContain(`and says "${line}" to the lens`);
    expect(count(seedance, 'It is only 6')).toBe(1);
  });
});

describe('time stamps the planner sets off without a full stop', () => {
  const beat = (actionBeat: string) => compile('minimax-h3', {
    ...SPOKEN_PLAN,
    dialogue: '',
    shots: [{ index: 1, title: '', startState: '', actionBeat, endState: '', camera: 'Close-up', transition: '' }],
  }, FROM_A_FRAME);

  it('on lines of their own', () => {
    const prompt = beat('0-3s: A bottle lies in silk\n3-7s: A hand lifts it\n7-10s: It turns to the light');

    expect(prompt.match(/\d+\s*-\s*\d+\s*s:/g)).toEqual(['0-10s:']);
    expect(prompt).toContain('A bottle lies in silk');
    expect(prompt).toContain('It turns to the light');
  });

  it('after a comma or a semicolon', () => {
    const prompt = beat('A bottle lies in silk, 3-7s: a hand lifts it; 7-10s: it turns to the light');

    expect(prompt).toContain('0-10s: A bottle lies in silk, a hand lifts it; it turns to the light.');
  });

  it.each([
    '10:30-11:00: the morning rush builds at the counter',
    '2-3s later the cup is empty on the counter',
  ])('"%s" at the head of a beat is prose and stays', (actionBeat) => {
    expect(beat(actionBeat)).toContain(`0-10s: ${actionBeat}.`);
  });
});

describe('a cue that speaks the line and then names no sound', () => {
  it('"with a warm smile" is manner, not sound', () => {
    const prompt = compile('seedance-2', { ...SPOKEN_PLAN, audioCue: 'The barista says "Here you go, enjoy" with a warm smile' });

    expect(prompt).toContain('Audio cues: natural room tone only, no BGM.');
    expect(prompt).not.toContain('With a warm smile');
  });
});


/**
 * From the fifth pass (2026-12-14). A verb of speech near the speaker's name is not the speaker
 * speaking: a caption can sit in the speaker's sentence ("The barista pours as bold captions
 * appear saying …"), a thing can stand beside the speaker ("The sign behind the barista says
 * …"), and a label can merely hold the speaker's name ("Barista's apron: …"). Speech is proven
 * by the speaker being the verb's own subject, or the whole of a label, in a sentence that
 * names nothing words are written on before the verb. Everything else writes the line twice.
 */
describe('a verb of speech beside the speaker that is not the speaker speaking', () => {
  const plan = (actionBeat: string, dialogue = 'Barista says: "Fresh today"') => ({
    ...SPOKEN_PLAN,
    dialogue,
    shots: [{ ...SPOKEN_PLAN.shots[0], startState: '', endState: '', actionBeat }],
  });

  it.each([
    // A caption in the speaker's sentence, its verb joined on.
    'The barista pours as bold captions appear saying "Fresh today"',
    'The barista smiles while a banner unfurls saying "Fresh today"',
    'The barista pours as a caption fades in saying "Fresh today"',
    'The barista looks up while on-screen text pops up saying "Fresh today"',
    'The barista points to the wall where big letters appear, saying "Fresh today"',
    'The barista smiles, and the caption underneath then says "Fresh today"',
    'The barista pours while a title animates in and says "Fresh today"',
    'Captions pop up beside the barista and they say "Fresh today"',
    'She pours the milk as captions pop up and they say "Fresh today"',
    'Subtitles appear. They say "Fresh today"',
    'The barista stands under a neon that glows, saying "Fresh today"',
    // A clause or a label that only holds the speaker's name, or a voice word.
    'Behind the barista hangs a chalkboard: "Fresh today"',
    'The barista stands under a banner: "Fresh today"',
    'Next to the barista, the sign: "Fresh today"',
    'Barista\'s shirt: "Fresh today"',
    'Barista\'s apron: "Fresh today"',
    'Barista apron text: "Fresh today"',
    'Text on the barista\'s apron: "Fresh today"',
    'Narration text: "Fresh today"',
    'Announcer board: "Fresh today"',
    'VO caption: "Fresh today"',
    'Voiceover subtitle: "Fresh today"',
    // A thing whose last word before the verb is the speaker.
    'The sign behind the barista says "Fresh today"',
    'The mug held by the barista says "Fresh today"',
    'A mug sits beside the barista and says "Fresh today"',
    'The barista smiles, and the mug beside her then says "Fresh today"',
    'The barista holds a mug in her hand saying "Fresh today"',
    'The barista\'s mug sits on the counter, saying "Fresh today"',
    // A thing no list names: the rule asks who the subject is, not what a noun is.
    'A napkin beside the barista says "Fresh today"',
    'A napkin flutters beside the barista and says "Fresh today"',
    'The barista wears an apron saying "Fresh today"',
    'The barista\'s napkin sits on the counter, saying "Fresh today"',
    'The barista ties on an apron that glitters and says "Fresh today"',
    'The barista flips the napkin over and it says "Fresh today"',
    'The barista smiles and the apron then says "Fresh today"',
    'The barista pours as the apron says "Fresh today"',
    'The barista waits until the napkin flutters and says "Fresh today"',
    'A napkin near the narrator says "Fresh today"',
    'The barista pours the milk. Apron: "Fresh today"',
    'The barista pours the milk. Barista apron: "Fresh today"',
    // Another person's clause takes the verb.
    'The barista pours as the customer smiles and says "Fresh today"',
    'The barista pours the milk, and the customer smiles and says "Fresh today"',
    'The barista asks the customer, who says "Fresh today"',
    'The barista greets the customer and the customer says "Fresh today"',
    'The barista sings along as the radio says "Fresh today"',
    'The barista says hello as "Fresh today" appears on screen',
    'The barista holds up a card and says the words "Fresh today"',
    // Speech, then writing, in one sentence.
    'She says hi, onscreen: "Fresh today"',
    'She says it reads "Fresh today"',
    'She says and holds up "Fresh today"',
    'She says hello with "Fresh today" on her cup',
  ])('%s: the spoken line is still written', (actionBeat) => {
    const veo = compile('veo-3.1', plan(actionBeat));

    expect(veo).toContain('"Fresh today"');
    expect(veo).toContain('Barista says: Fresh today');
  });

  it.each([
    ['Woman holding a sign says: "Fresh today"', 'Sign: "Fresh today"'],
    ['Woman holding the product box says: "Fresh today"', 'Text on the box: "Fresh today"'],
    ['Woman holding the product box says: "Fresh today"', 'Product: "Fresh today"'],
  ])('with the dialogue %s, the label %s is the thing she holds', (dialogue, label) => {
    const veo = compile('veo-3.1', plan(`The woman turns to the lens. ${label}`, dialogue));

    expect(veo).toContain(`${label.split(':')[0]}: "Fresh today"`);
    expect(veo).toContain(`${dialogue.split(':')[0]}: Fresh today`);
  });

  it.each([
    'She says: \'Fresh today\' and slides the cup forward',
    'The barista softly says "Fresh today"',
    'The barista leans in, saying "Fresh today"',
    'The barista slides the cup forward, grinning widely while saying "Fresh today"',
    'The barista\'s shirt reads "Sale" and she says "Fresh today"',
    'The barista warmly says to the lens, "Fresh today"',
    'The barista says in Spanish "Fresh today"',
    'The barista smiles after saying "Fresh today"',
    'The customer nods, and the barista says "Fresh today"',
    'The customer nods as the barista says "Fresh today"',
    'The barista pours the milk, then she says "Fresh today"',
    'Her hand slides the cup forward while saying "Fresh today"',
    'The barista lifts the mug and then says "Fresh today"',
    'The barista says to the customer, "Fresh today"',
    'The barista pours the milk. Barista says: "Fresh today"',
    'The barista pours the milk. The barista: "Fresh today"',
    'The barista pours the milk. Narrator: "Fresh today"',
  ])('%s: the speaker says it, so it is written once', (actionBeat) => {
    const seedance = compile('seedance-2', plan(actionBeat));

    expect(count(seedance, 'Fresh today')).toBe(1);
    expect(seedance).toContain('"Fresh today"');
  });

  it.each([
    'The barista leans in saying "Fresh today"',
    'The barista lifts a mug, saying "Fresh today"',
    'Smiling, the barista lifts the cup and says "Fresh today"',
    'Behind the counter, the barista smiles and says "Fresh today"',
    'The barista, who smiles, says "Fresh today"',
    'The barista pours as she smiles and says "Fresh today"',
    'The barista lifts the cup, takes a sip and says "Fresh today"',
    'The barista leans on the counter, saying "Fresh today"',
    'The barista serves hot drinks and says "Fresh today"',
    'The barista watches the customer and says "Fresh today"',
    'The barista sees the customer wave and says "Fresh today"',
  ])('%s: speech in a shape the proof does not take is written twice, never lost', (actionBeat) => {
    const seedance = compile('seedance-2', plan(actionBeat));

    expect(seedance).toContain('Barista says: "Fresh today"');
  });
});

/**
 * From the sixth pass (2026-12-14). Reading the sentence as clauses still gave the speaker a
 * verb whose subject the reading did not see: after a joiner it did not know ("then the screen
 * behind her flashes and says"), a subject with no article ("and bright stickers pop up and
 * say"), a place that names the speaker ("Behind the barista a screen lights up and says"), or
 * one word of the speaker's description ("The bakery says" for "Bakery owner says:"). The
 * grammar could be widened for ever. The proof is now three exact shapes, and anything else
 * writes the line twice, which is what was shipped before:
 *
 * - a label that is the speaker and nothing else;
 * - the speaker, a "she" or "he" or a voice standing right before the verb, at the head of the
 *   sentence or of a clause;
 * - a sentence that opens on the speaker and has one clause, then "and says", "while saying" or
 *   ", saying".
 */
describe('a verb of speech whose subject is not in one of the three shapes', () => {
  const plan = (actionBeat: string, dialogue = 'Barista says: "Fresh today"') => ({
    ...SPOKEN_PLAN,
    dialogue,
    shots: [{ ...SPOKEN_PLAN.shots[0], startState: '', endState: '', actionBeat }],
  });

  it.each([
    // A subject after a joiner the clause reading did not know.
    'The barista sets down the cup, then the screen behind her flashes and says "Fresh today"',
    'The barista pours, then the customer smiles and says "Fresh today"',
    'The barista pours so the speaker crackles and says "Fresh today"',
    'The barista pours, yet the kettle whistles and says "Fresh today"',
    'The barista pours plus a drone hovers and says "Fresh today"',
    'The barista pours or the radio crackles and says "Fresh today"',
    'The barista pours with a robot beside her that rolls in and says "Fresh today"',
    'The barista pours — a regular walks in and says "Fresh today"',
    'The barista pours - a regular walks in and says "Fresh today"',
    'The barista pours: a regular walks in and says "Fresh today"',
    // A subject with no article.
    'The barista smiles and bright stickers pop up and say "Fresh today"',
    'The barista smiles and bright stickers pop up and says "Fresh today"',
    'The barista smiles, suddenly a mug appears and says "Fresh today"',
    'The barista pours and customers cheer and say "Fresh today"',
    'The barista smiles, shimmering stickers popping up and saying "Fresh today"',
    'The barista smiles, smiling sticker appears and says "Fresh today"',
    // A bare verb is someone else's: "watches a robot roll in and say".
    'She watches a robot roll in and say "Fresh today"',
    'The barista lets the robot roll in and say "Fresh today"',
    'She watches the barista say "Fresh today"',
    // A place that names the speaker.
    'Behind the barista a screen lights up and says "Fresh today"',
    'Near the barista the monitor flickers and says "Fresh today"',
    'Above the barista a foil balloon bobs and says "Fresh today"',
    'For the barista a card pops up, saying "Fresh today"',
    'Beside her a robot rolls in and says "Fresh today"',
    // The speaker's name as part of a thing's.
    'The barista mug sits on the counter and says "Fresh today"',
    'The barista apron hangs by the door, saying "Fresh today"',
    'The coffee barista robot says "Fresh today"',
    'The barista bots dance, saying "Fresh today"',
    'The barista bots roll in while saying "Fresh today"',
    'The napkin with a doodle of the customer and the barista says "Fresh today"',
    'The customer nods and the barista says "Fresh today"',
    // The quote is shown, whatever leads into it.
    'She says: "Fresh today" flashes on the screen behind her',
    'The barista says "Fresh today" in bold chalk on the wall',
    'The kettle whistles after saying "Fresh today"',
    'The barista watches the kettle, whistling loudly while saying "Fresh today"',
    'The barista watches the screen saver, glowing softly while saying "Fresh today"',
    'The barista holds up a card, saying "Fresh today"',
  ])('%s: the spoken line is still written', (actionBeat) => {
    for (const model of ['veo-3.1', 'seedance-2', 'kling-3.0-video']) {
      const prompt = compile(model, plan(actionBeat));

      expect(prompt, model).toMatch(/Barista says: "?Fresh today/);
    }
  });

  it.each([
    ['Bakery owner says: "Fresh today"', 'The bakery says "Fresh today" on its window'],
    ['Store clerk says: "Fresh today"', 'The store says "Fresh today" in the doorway'],
    ['Brand founder says: "Fresh today"', 'The brand says "Fresh today" in every shot'],
    ['Coffee guy says: "Fresh today"', 'The camera holds on the cup. Coffee: "Fresh today"'],
    ['Product reviewer says: "Fresh today"', 'The camera holds on the box. Product: "Fresh today"'],
    ['Model says: "Fresh today"', 'The new model says "Fresh today" on its box'],
    ['Guide says: "Fresh today"', 'The printed guide says "Fresh today"'],
    ['Anna and Ben say: "Fresh today"', 'Stickers pop up. They say "Fresh today"'],
    ['Anna and Ben say: "Fresh today"', 'The two friends raise their cups and they say "Fresh today"'],
    ['Chef, in her forties, says: "Fresh today"', 'The forties playlist says "Fresh today"'],
    ['Customer says: "Fresh today"', 'The customer reviews pop up, saying "Fresh today"'],
  ])('with the dialogue %s, "%s" is not the speaker speaking', (dialogue, actionBeat) => {
    const veo = compile('veo-3.1', plan(actionBeat, dialogue));

    expect(veo).toContain(`${dialogue.split(' says:')[0].split(' say:')[0]} ${dialogue.includes(' say:') ? 'say' : 'says'}: Fresh today`);
  });

  it.each([
    ['Bakery owner says: "Fresh today"', 'The owner says "Fresh today"'],
    ['Bakery owner says: "Fresh today"', 'The bakery owner slides the tray forward and says "Fresh today"'],
    ['Bakery owner says: "Fresh today"', 'The tray lands. Bakery owner (proudly): "Fresh today"'],
    ['Bakery owner says: "Fresh today"', 'The tray lands. Owner: "Fresh today"'],
    ['Anna and Ben say: "Fresh today"', 'Anna and Ben say "Fresh today" together'],
    ['Chef, in her forties, says: "Fresh today"', 'The chef plates the dish and says "Fresh today"'],
  ])('with the dialogue %s, "%s" is the speaker speaking, written once', (dialogue, actionBeat) => {
    const seedance = compile('seedance-2', plan(actionBeat, dialogue));

    expect(count(seedance, 'Fresh today')).toBe(1);
  });
});

describe('a copy of the line with another quotation after it', () => {
  it('ends at its own closing mark', () => {
    const seedance = compile('seedance-2', {
      ...SPOKEN_PLAN,
      shots: [{ ...SPOKEN_PLAN.shots[0], actionBeat: 'The barista slides the cup forward and says “Here you go, enjoy.” — “Thank you!” the customer replies' }],
    });

    expect(seedance).toContain(`and says "${LINE}" — “Thank you!” the customer replies`);
    expect(count(seedance, 'Here you go')).toBe(1);
  });
});

describe('a length of time before a colon that is not a stamp', () => {
  const beat = (actionBeat: string) => compile('minimax-h3', {
    ...SPOKEN_PLAN,
    dialogue: '',
    shots: [{ index: 1, title: '', startState: '', actionBeat, endState: '', camera: 'Close-up', transition: '' }],
  }, FROM_A_FRAME);

  it.each([
    'Over the next 2-3s: The light sweeps across the bottle',
    'A slow turn lasting 2-3s: The label comes into view',
    'The cafe is busiest 1:00-1:30: A queue forms at the door',
  ])('"%s" stays as written', (actionBeat) => {
    expect(beat(actionBeat)).toContain(`0-10s: ${actionBeat}.`);
  });

  it('a clip clock on a line of its own is still a stamp', () => {
    const prompt = beat('0:00-0:03: A bottle lies in silk\n0:03-0:07: A hand lifts it');

    expect(prompt).toContain('0-10s: A bottle lies in silk. A hand lifts it.');
  });
});

/**
 * From the seventh pass (2026-12-14), which found no ordinary sentence that loses the line and
 * one narrow shape that does: a clause inside the speaker's one clause ("notices the tablet
 * lights up and says"). With it, the two readings a form cannot settle are closed toward
 * writing the line twice: ", saying" after anything the speaker holds, and a "she" or "he"
 * after someone else's clause. Two shapes of plain speech that the three shapes left out are
 * taken back: one describing word before the speaker, and "with a smile".
 */
describe('the three shapes, at their edges', () => {
  const plan = (actionBeat: string) => ({
    ...SPOKEN_PLAN,
    dialogue: 'Barista says: "Fresh today"',
    shots: [{ ...SPOKEN_PLAN.shots[0], startState: '', endState: '', actionBeat }],
  });

  it.each([
    // A clause inside the speaker's clause.
    'The barista notices the tablet lights up and says "Fresh today"',
    'The barista ensures the screen turns on and says "Fresh today"',
    'The barista checks the display wakes and says "Fresh today"',
    'The barista notices the tablet is glowing and says "Fresh today"',
    'The barista sees the robot wakes and says "Fresh today"',
    'The barista reveals the tablet is glowing and says "Fresh today"',
    'The barista proves the mug is alive and says "Fresh today"',
    'The barista shows the robots are awake and says "Fresh today"',
    // ", saying" after a thing the speaker holds.
    'The barista holds up a napkin, saying "Fresh today"',
    'The barista unrolls a paper scroll, saying "Fresh today"',
    // A "she" or "he" after someone else's clause, and a pronoun as a label.
    'The customer leans in and he says "Fresh today"',
    'The customer nods and she says "Fresh today"',
    'A robot rolls in and she says "Fresh today"',
    'The camera cuts to a chat window. You: "Fresh today"',
    'The camera cuts to a chat window. She: "Fresh today"',
    // A describing word is one word, and not a thing.
    'A napkin for the young barista says "Fresh today"',
    'The mug barista slides forward and says "Fresh today"',
    'The big robot barista arm slides the cup forward and says "Fresh today"',
    // "the other barista" is a second person.
    'The other barista slides a cup over and says "Fresh today"',
    'The older barista slides a cup over and says "Fresh today"',
    'The same barista doll slides forward and says "Fresh today"',
  ])('%s: the spoken line is still written', (actionBeat) => {
    for (const model of ['veo-3.1', 'seedance-2-5']) {
      expect(compile(model, plan(actionBeat), { duration: 10, sound: true }), model).toMatch(/Barista says: "?Fresh today/);
    }
  });

  it.each([
    'The barista smiles warmly, saying "Fresh today"',
    'A smiling barista slides the cup forward and says "Fresh today"',
    'The young barista slides the cup forward and says "Fresh today"',
    'The customer nods as the young barista says "Fresh today"',
    'The barista slides the cup forward with a smile and says "Fresh today"',
    'The barista slides the cup forward with a warm smile and says "Fresh today"',
    'The barista wipes her hands and says "Fresh today"',
    'The barista slides the cups forward and says "Fresh today"',
    'The barista slides the cup forward and she says "Fresh today"',
  ])('%s: the speaker says it, so it is written once', (actionBeat) => {
    const seedance = compile('seedance-2', plan(actionBeat));

    expect(count(seedance, 'Fresh today')).toBe(1);
    expect(seedance).toContain('"Fresh today"');
  });
});

describe('a describing word before a speaker whose name is also a thing\'s', () => {
  it.each([
    ['Model says: "Fresh today"', 'The old model says "Fresh today" on its box'],
    ['Guide says: "Fresh today"', 'The old guide says "Fresh today"'],
    ['Coach says: "Fresh today"', 'The tall coach says "Fresh today" on its side'],
  ])('with the dialogue %s, "%s" is the thing', (dialogue, actionBeat) => {
    const veo = compile('veo-3.1', {
      ...SPOKEN_PLAN,
      dialogue,
      shots: [{ ...SPOKEN_PLAN.shots[0], startState: '', endState: '', actionBeat }],
    });

    expect(veo).toContain(`${dialogue.split(' says:')[0]} says: Fresh today`);
  });
});
