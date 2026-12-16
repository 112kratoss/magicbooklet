import { describe, expect, it } from 'vitest';

import {
  applyPromptEnhancementSafeguardsWithMetadata,
  buildEnhancerSystemPrompt,
  buildPromptEnhancementArtifacts,
  type EnhancerContext,
} from '@/lib/prompt-enhancer';
import { getEnhancerPlaybookById } from '@/lib/prompt-enhancer-playbooks';

/**
 * What Enhance writes about sound has to follow what the run does with sound.
 *
 * Kling 3.0 Turbo was written as a silent route, so Enhance took a creator's spoken line out of
 * the prompt and told the writer to show speech "visually". Kie's two Turbo pages say "Output
 * videos always include an audio track; there is no option to turn it off"
 * (docs/model-api-references/kling-3-0-turbo.md, read 2026-12-14).
 *
 * The Seedance 2 family was written as always making audio, so Enhance scripted a soundscape, or
 * "no BGM", into a run whose sound the creator had switched off. Sound there is a request field
 * (`generate_audio`, docs/model-api-references/bytedance/seedance-2), which the start sends from
 * the creator's switch and reads as off where a request does not say.
 *
 * With sound off the audio line goes and the creator's spoken line stays: it is theirs, and left
 * out, the safeguard that holds quoted words put it back as "Include the exact text … verbatim",
 * which a video model draws on the picture.
 */

const LINE = 'here you go, enjoy';

const PLAN = {
  sceneGoal: 'a barista hands a coffee across the counter',
  subjectAction: 'a barista slides a cup across the counter and smiles',
  environment: 'inside a small corner cafe',
  cameraMovement: 'slow push-in',
  ambience: 'warm morning light',
  audioCue: 'milk steaming and a soft door chime',
  pacing: 'one unhurried beat',
  durationBudget: '5-second clip',
  dialogue: `Barista says: "${LINE}"`,
};

const QUIET_PLAN = { ...PLAN, audioCue: '', dialogue: '' };

/** The same run with the line where the planner often puts it too: in a shot's action. */
const NARRATED_PLAN = {
  ...PLAN,
  shots: [{
    index: 1,
    title: '',
    startState: 'The barista stands behind the counter holding a fresh coffee',
    actionBeat: `The barista slides the cup across the counter while saying '${LINE}'`,
    endState: 'The cup rests at the front of the counter',
    camera: 'Slow push-in at eye level',
    transition: '',
  }],
};

const REQUEST = `a barista hands over a coffee and says "${LINE}"`;

function compile(model: string, context: EnhancerContext, plan: Record<string, unknown> = PLAN): string {
  return buildPromptEnhancementArtifacts('video', model, JSON.stringify(plan), context, REQUEST).compiledPrompt;
}

/** The prompt a creator is given: compiled, then held to their quoted words. */
function enhanced(model: string, context: EnhancerContext, plan: Record<string, unknown> = PLAN) {
  return applyPromptEnhancementSafeguardsWithMetadata(REQUEST, compile(model, context, plan), context);
}

function count(text: string, needle: string): number {
  return text.toLowerCase().split(needle.toLowerCase()).length - 1;
}

const AUDIO_LINE = /\baudio\b|\bBGM\b|\bmusic\b|room tone|ambient sound/i;

describe('Kling 3.0 Turbo, which always returns an audio track', () => {
  it('keeps the spoken line and writes the sound', () => {
    const prompt = compile('kling-3.0-turbo', { duration: 5 });

    expect(prompt).toContain('a barista slides a cup across the counter and smiles');
    expect(prompt).toContain(LINE);
    expect(prompt).toContain('milk steaming and a soft door chime');
  });

  it('asks for room tone and no music when the plan names no sound', () => {
    expect(compile('kling-3.0-turbo', { duration: 5 }, QUIET_PLAN)).toContain('Audio: natural ambient sound only, no music.');
  });

  it('tells the writer the model makes audio, not that the route is silent', () => {
    const system = buildEnhancerSystemPrompt('video', 'kling-3.0-turbo', { duration: 5 }, REQUEST);

    expect(getEnhancerPlaybookById('kling-3.0-turbo')?.audioBehavior).toBe('always');
    expect(system).toContain('generates audio unconditionally');
    expect(system).not.toContain('silent video');
    expect(system).not.toContain('This route has no audio');
    expect(system).not.toContain('mouths the words');
  });
});

describe.each(['seedance-2', 'seedance-2-fast', 'seedance-2-mini', 'seedance-2-5'])('%s, whose sound is a switch', (model) => {
  it('is an optional-sound model', () => {
    expect(getEnhancerPlaybookById(model)?.audioBehavior).toBe('optional');
  });

  it.each([
    ['off', { duration: 5, sound: false }],
    // An agent's enhance_prompt sends no sound setting, and the start then runs with sound off.
    ['left unsaid', { duration: 5 }],
  ] as Array<[string, EnhancerContext]>)('with sound %s: no audio line, and the creator\'s line once, as speech', (_state, context) => {
    for (const plan of [PLAN, NARRATED_PLAN]) {
      const result = enhanced(model, context, plan);

      expect(result.enhancedPrompt).not.toMatch(AUDIO_LINE);
      expect(result.enhancedPrompt).not.toContain('milk steaming');
      expect(count(result.enhancedPrompt, LINE)).toBe(1);
      // Not put back by the safeguard as words to draw on the picture.
      expect(result.enhancedPrompt).not.toContain('Include the exact text');
      expect(result.appliedSafeguards).toEqual([]);
    }
  });

  it('with sound on: the line once and the sound', () => {
    for (const plan of [PLAN, NARRATED_PLAN]) {
      const prompt = compile(model, { duration: 5, sound: true }, plan);

      expect(count(prompt, LINE)).toBe(1);
      // Seedance 2.5's shot script opens the cue on a capital, as a sentence of its own.
      expect(prompt.toLowerCase()).toContain('milk steaming and a soft door chime');
    }
  });

  it('with sound on and no sound in the plan, still asks for quiet, so no score is added', () => {
    expect(compile(model, { duration: 5, sound: true }, QUIET_PLAN)).toMatch(/no (BGM|music)/);
  });

  it('tells the writer when sound is off, to keep the line, and never that audio is unconditional', () => {
    const off = buildEnhancerSystemPrompt('video', model, { duration: 5, sound: false }, REQUEST);
    const unsaid = buildEnhancerSystemPrompt('video', model, { duration: 5 }, REQUEST);
    const on = buildEnhancerSystemPrompt('video', model, { duration: 5, sound: true }, REQUEST);

    for (const system of [off, unsaid]) {
      expect(system).toContain('Sound is off for this run');
      expect(system).toContain('still goes in dialogue');
      // Not at odds with the rule that a quoted string goes in dialogue.
      expect(system).not.toMatch(/leave[^.]*\bdialogue empty/i);
    }
    expect(on).not.toContain('Sound is off for this run');
    for (const system of [off, unsaid, on]) {
      expect(system).not.toContain('generates audio unconditionally');
      expect(system).not.toContain('Audio generates by default');
    }
  });
});

describe('the other models with a sound switch', () => {
  // The shared compilers: none of these changed what it writes for a run that says nothing of sound.
  it.each(['seedance-1.5-pro', 'kling-3.0-video', 'kling-o3', 'wan-3.0', 'pixverse-v6', 'vidu-q4', 'happywan'])('%s with sound left unsaid writes the line once and no audio line', (model) => {
    expect(getEnhancerPlaybookById(model)?.audioBehavior).toBe('optional');
    const result = enhanced(model, { duration: 5 }, NARRATED_PLAN);

    expect(count(result.enhancedPrompt, LINE)).toBe(1);
    expect(result.enhancedPrompt).not.toContain('milk steaming');
    expect(result.enhancedPrompt).not.toMatch(/Audio cues?:|room tone|no BGM/);
    expect(result.enhancedPrompt).not.toContain('Include the exact text');
  });
});

describe('models whose sound stays on at the provider', () => {
  it.each(['minimax-h3', 'veo-3.1', 'wan-2.7'])('%s still scripts the sound, whatever the request says', (model) => {
    const prompt = compile(model, { duration: 8, sound: false });

    expect(getEnhancerPlaybookById(model)?.audioBehavior).toBe('always');
    // MiniMax H3's soundscape field opens on a capital.
    expect(prompt.toLowerCase()).toContain('milk steaming and a soft door chime');
  });
});

describe('a spoken line in a run whose sound is off', () => {
  it('is not written as a sentence where the sound is switched off (review of PR 1092)', () => {
    const plan = JSON.stringify({
      subjectAction: 'A street magician makes a coin vanish in front of a laughing kid.',
      environment: 'A sunny sidewalk.',
      cameraMovement: 'A slow push-in on his hands.',
      dialogue: 'The magician: "Gone!"',
      audioCue: 'Street ambience.',
      shots: [],
    });
    const off = buildPromptEnhancementArtifacts('video', 'pixverse-v6', plan, { duration: 5, sound: false }, 'a magician').compiledPrompt;
    const on = buildPromptEnhancementArtifacts('video', 'pixverse-v6', plan, { duration: 5, sound: true }, 'a magician').compiledPrompt;

    expect(off).not.toContain('Gone');
    expect(off).not.toContain('Audio:');
    expect(on).toContain('Gone!');
    // An agent's enhance_prompt says nothing of the sound: the creator's line is kept.
    const unsaid = buildPromptEnhancementArtifacts('video', 'pixverse-v6', plan, { duration: 5 }, 'a magician').compiledPrompt;
    expect(unsaid).toContain('Gone!');
  });
});

