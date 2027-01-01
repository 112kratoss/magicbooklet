import { describe, expect, it } from 'vitest';

import {
  applyPromptEnhancementSafeguardsWithMetadata,
  buildEnhancerSystemPrompt,
  buildPromptEnhancementArtifacts,
  type EnhancerContext,
} from '@/lib/prompt-enhancer';
import { getEnhancerPlaybookById } from '@/lib/prompt-enhancer-playbooks';

/**
 * MAGI-2 as a shot script (2026-12-24, docs/model-api-references/magi-2.md): Kie's page for it and
 * Runware's guides write numbered shots whose seconds add up to the clip, spoken lines in quotes,
 * the sound under a label of its own; Runware's end on what to leave out.
 */

function enhanced(plan: Record<string, unknown>, context: EnhancerContext, userPrompt: string): string {
  const compiled = buildPromptEnhancementArtifacts('video', 'magi-2', JSON.stringify(plan), context, userPrompt)
    .compiledPrompt;
  return applyPromptEnhancementSafeguardsWithMetadata(userPrompt, compiled, context, 'magi-2').enhancedPrompt;
}

const REQUEST = 'a bike shop owner fixes a wheel, then tells us "Bring yours by.", no music';

const shot = (overrides: Record<string, unknown>) => ({
  index: 1,
  title: '',
  startState: '',
  actionBeat: 'Close-up of his hands truing a wheel on the stand.',
  endState: '',
  camera: 'Locked-off camera at bench height.',
  transition: '',
  dialogue: '',
  ...overrides,
});

const PLAN = {
  sceneGoal: 'A testimonial for a neighborhood bike shop, whose owner is a man in his fifties with a gray beard and a canvas apron.',
  subjectAction: 'The owner fixes a wheel and speaks to us.',
  environment: 'A small workshop lined with frames.',
  cameraMovement: 'Slow push in to his face.',
  continuityAnchors: ['the canvas apron'],
  ambience: 'Warm workshop light.',
  audioCue: 'Sound: the freewheel clicking as he spins it.',
  pacing: '',
  dialogue: 'The bearded man (warm, unhurried): "Bring yours by."',
  durationBudget: '10s',
  exclusions: ['no music'],
  shots: [
    shot({ transition: 'Hard cut to his face.' }),
    shot({
      index: 2,
      actionBeat: 'Medium shot as he looks up into the lens and smiles.',
      camera: 'Slow push in to his face.',
      dialogue: 'The bearded man (warm, unhurried): "Bring yours by."',
    }),
  ],
};

const ONE_BEAT_PLAN = {
  ...PLAN,
  dialogue: '',
  durationBudget: '5s',
  shots: [shot({})],
};

describe('a MAGI-2 clip of more than one shot', () => {
  const prompt = enhanced(PLAN, { duration: 10, sound: true }, REQUEST);
  const lines = prompt.split('\n');

  it('opens on what holds for the whole clip, then numbers each shot with its seconds, which add up to the clip', () => {
    expect(lines[0]).toMatch(/^A testimonial for a neighborhood bike shop/);
    expect(lines[1]).toMatch(/^Shot 1 \(0-5s\): Close-up of his hands truing a wheel/);
    expect(lines[2]).toMatch(/^Shot 2 \(5-10s\): Hard cut to his face\. Medium shot as he looks up/);
  });

  it('says the line once, in straight quotes, in the shot it is said in', () => {
    expect(lines[2]).toContain('"Bring yours by."');
    expect(prompt.split('Bring yours by.')).toHaveLength(2);
  });

  it('writes the sound under one label, and what the creator ruled out after it', () => {
    const sound = lines.findIndex((line) => line.startsWith('Sound: '));
    expect(lines[sound]).toBe('Sound: The freewheel clicking as he spins it.');
    expect(prompt.match(/sound:/gi)).toHaveLength(1);
    expect(lines.findIndex((line) => /no music/i.test(line))).toBeGreaterThan(sound);
  });
});

describe('a MAGI-2 clip of one beat', () => {
  it('is one take with no label', () => {
    const prompt = enhanced(ONE_BEAT_PLAN, { duration: 5, sound: true }, 'a man trues a bike wheel');
    expect(prompt).toMatch(/^One continuous shot, no cuts\. /);
    expect(prompt).not.toMatch(/Shot \d/);
  });

  it('says that nobody speaks where the creator asks for no dialogue', () => {
    const prompt = enhanced(ONE_BEAT_PLAN, { duration: 5, sound: true }, 'a man trues a bike wheel, no dialogue');
    expect(prompt).toContain('Sound: The freewheel clicking as he spins it. No voices.');
  });

  it('writes nothing about sound for a run with its sound off', () => {
    const prompt = enhanced(ONE_BEAT_PLAN, { duration: 5, sound: false }, 'a man trues a bike wheel');
    expect(prompt).not.toMatch(/sound|freewheel/i);
  });
});

describe('what the MAGI-2 planner is told', () => {
  it('sizes the words to the clip, and holds them under Kie’s 15,000 characters', () => {
    expect(getEnhancerPlaybookById('magi-2')?.budget.maxChars).toBe(14500);
    const system = (duration: number) => buildEnhancerSystemPrompt('video', 'magi-2', { duration }, 'a baker opens her shop');
    expect(system(5)).toContain('Target length: 50–130 words for a 5-second clip.');
    expect(system(30)).toContain('Target length: 200–400 words for a 30-second clip.');
  });

  it('asks for one camera move a shot with an end point, at a speed an operator could follow', () => {
    const system = buildEnhancerSystemPrompt('video', 'magi-2', { duration: 15, sound: true }, 'a chase through a market');
    expect(system).toContain('give the move an end point');
    expect(system).toContain('a camera operator could follow');
  });

  it('describes a recurring character once, then picks them out the same way in every shot', () => {
    const system = buildEnhancerSystemPrompt('video', 'magi-2', { duration: 15, sound: true }, 'a baker opens her shop');
    expect(system).toContain('describe a recurring character there once');
    expect(system).toContain('In every shot call them by their @name, or by the same two or three details');
  });
});
