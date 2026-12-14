import { describe, expect, it } from 'vitest';

import { buildEnhancerSystemPrompt, buildPromptEnhancementArtifacts, type EnhancerContext } from '@/lib/prompt-enhancer';
import { getEnhancerPlaybookById } from '@/lib/prompt-enhancer-playbooks';

/**
 * What Enhance writes about sound has to follow what the run does with sound.
 *
 * Kling 3.0 Turbo was written as a silent route, so Enhance took a creator's spoken line out of
 * the prompt and told the writer to show speech "visually". Kie's two Turbo endpoints say
 * "Output videos always include an audio track; there is no option to turn it off"
 * (docs.kie.ai/market/kling/v3-turbo-text-to-video, read 2026-12-14).
 *
 * The Seedance 2 family was written as always making audio, so Enhance scripted a soundscape, or
 * "no BGM", into a run whose sound the creator had switched off. Sound there is a request field
 * (`generate_audio`, default true), which the start already sends from the creator's switch.
 */

const PLAN = {
  sceneGoal: 'a barista hands a coffee across the counter',
  subjectAction: 'a barista slides a cup across the counter and smiles',
  environment: 'inside a small corner cafe',
  cameraMovement: 'slow push-in',
  ambience: 'warm morning light',
  audioCue: 'milk steaming and a soft door chime',
  pacing: 'one unhurried beat',
  durationBudget: '5-second clip',
  dialogue: 'Barista says: "Here you go."',
};

const QUIET_PLAN = { ...PLAN, audioCue: '', dialogue: '' };

function compile(model: string, context: EnhancerContext, plan: Record<string, unknown> = PLAN): string {
  return buildPromptEnhancementArtifacts('video', model, JSON.stringify(plan), context, 'barista hands over a coffee')
    .compiledPrompt;
}

describe('Kling 3.0 Turbo, which always returns an audio track', () => {
  it('keeps the spoken line and writes the sound', () => {
    const prompt = compile('kling-3.0-turbo', { duration: 5 });

    expect(prompt).toContain('a barista slides a cup across the counter and smiles');
    expect(prompt).toContain('Here you go.');
    expect(prompt).toContain('milk steaming and a soft door chime');
  });

  it('asks for room tone and no music when the plan names no sound', () => {
    expect(compile('kling-3.0-turbo', { duration: 5 }, QUIET_PLAN)).toContain('Audio: natural ambient sound only, no music.');
  });

  it('tells the writer the model makes audio, not that the route is silent', () => {
    const system = buildEnhancerSystemPrompt('video', 'kling-3.0-turbo', { duration: 5 }, 'barista hands over a coffee');

    expect(getEnhancerPlaybookById('kling-3.0-turbo')?.audioBehavior).toBe('always');
    expect(system).toContain('generates audio unconditionally');
    expect(system).not.toContain('silent video');
    expect(system).not.toContain('This route has no audio');
    expect(system).not.toContain('mouths the words');
  });
});

describe.each(['seedance-2', 'seedance-2-fast', 'seedance-2-mini', 'seedance-2-5'])('%s, whose sound is a switch', (model) => {
  it('writes no line and no sound into a run with sound off', () => {
    const prompt = compile(model, { duration: 5, sound: false });

    expect(prompt).toContain('a barista slides a cup across the counter and smiles');
    expect(prompt).not.toContain('Here you go');
    expect(prompt).not.toContain('milk steaming');
    expect(prompt).not.toMatch(/\baudio\b|\bBGM\b|\bmusic\b|room tone/i);
  });

  it('writes the line and the sound into a run with sound on', () => {
    const prompt = compile(model, { duration: 5, sound: true });

    expect(prompt).toContain('Here you go.');
    expect(prompt).toContain('milk steaming and a soft door chime');
  });

  it('takes a request that does not say as sound on, the provider\'s default', () => {
    // The agents' enhance_prompt tool and a workflow's Enhance send no sound setting.
    const prompt = compile(model, { duration: 5 });

    expect(prompt).toContain('Here you go.');
    expect(prompt).toContain('milk steaming and a soft door chime');
  });

  it('with sound on and no sound in the plan, still asks for quiet, so no score is added', () => {
    expect(compile(model, { duration: 5, sound: true }, QUIET_PLAN)).toMatch(/no (BGM|music)/);
  });

  it('tells the writer when sound is off, and never that audio is unconditional', () => {
    const off = buildEnhancerSystemPrompt('video', model, { duration: 5, sound: false }, 'barista hands over a coffee');
    const on = buildEnhancerSystemPrompt('video', model, { duration: 5, sound: true }, 'barista hands over a coffee');

    expect(getEnhancerPlaybookById(model)?.audioBehavior).toBe('optional');
    expect(off).toContain('Sound is off for this run');
    expect(on).not.toContain('Sound is off for this run');
    for (const system of [off, on]) {
      expect(system).not.toContain('generates audio unconditionally');
      expect(system).not.toContain('Audio generates by default');
    }
  });
});

describe('models whose sound stays on at the provider', () => {
  it.each(['minimax-h3', 'veo-3.1', 'wan-2.7'])('%s still scripts the sound, whatever the request says', (model) => {
    const prompt = compile(model, { duration: 8, sound: false });

    expect(getEnhancerPlaybookById(model)?.audioBehavior).toBe('always');
    expect(prompt).toContain('milk steaming and a soft door chime');
  });
});
