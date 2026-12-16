import { describe, expect, it } from 'vitest';

import { buildPromptEnhancementArtifacts } from '@/lib/prompt-enhancer';
import { getEnhancerPlaybookById } from '@/lib/prompt-enhancer-playbooks';

/**
 * Kling 4.5 Preview's playbook (docs/model-api-references/kling-4-5-preview.md, "Prompting"): the
 * timeline compiler's timed brief, closed on one line of what to leave out. The planner answers are
 * shaped like the ones the live eval got on 2026-12-16 (scripts/ops/enhancer-eval.ts, "kling 4.5").
 */

const USER_PROMPT = 'a street noodle chef at night pulls fresh noodles, tosses them into a bowl and tells the camera "best in the city", no background music';

function plan(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    sceneGoal: 'Capture a street noodle chef at night preparing fresh noodles and addressing the camera.',
    subjectAction: 'The chef pulls noodles, tosses them into a bowl and speaks to the camera.',
    environment: 'A night street noodle stall lit by its working lights.',
    cameraMovement: 'Handheld at chest height.',
    continuityAnchors: [],
    ambience: '',
    audioCue: 'Street ambience and cooking sounds tied to the noodle preparation, with no background music.',
    pacing: '',
    dialogue: 'The street noodle chef tells the camera, "best in the city"',
    durationBudget: '15 seconds',
    exclusions: ['no background music'],
    shots: [
      { index: 1, title: '', startState: '', actionBeat: 'The chef pulls and stretches the noodles.', endState: '', camera: 'The camera moves with his hands.', transition: '' },
      { index: 2, title: '', startState: '', actionBeat: 'The chef tosses the noodles into the bowl.', endState: '', camera: 'The camera follows them down.', transition: '' },
      { index: 3, title: '', startState: '', actionBeat: 'The chef looks into the lens and says, "best in the city".', endState: '', camera: 'A gentle push in to his face.', transition: '' },
    ],
    ...overrides,
  });
}

function compiled(raw: string, context: Record<string, unknown> = { duration: 15 }, model = 'kling-4.5-preview') {
  return buildPromptEnhancementArtifacts('video', model, raw, context, USER_PROMPT).compiledPrompt;
}

describe('Kling 4.5 Preview enhancer playbook', () => {
  it('is its own playbook on the timeline compiler, taking the creator\'s exclusions', () => {
    const playbook = getEnhancerPlaybookById('kling-4.5-preview');
    expect(playbook?.modelId).toBe('kling-4.5-preview');
    expect(playbook?.compilerProfile).toBe('timeline');
    expect(playbook?.audioBehavior).toBe('always');
    expect(playbook?.inlineExclusions).toBe(true);
    expect(playbook?.budget.maxChars).toBe(19000);
  });

  it('writes timed beats, an Audio line and closes on what to leave out', () => {
    const prompt = compiled(plan());
    expect(prompt).toMatch(/^0-5s: /m);
    expect(prompt).toMatch(/^10-15s: /m);
    expect(prompt).toMatch(/^Audio: /m);
    expect(prompt.split('\n').at(-1)).toMatch(/^No subtitles, no watermark\.$/);
  });

  it('leaves out of the closing line a ban the prompt already states', () => {
    // The Audio line already says "with no background music" (review of #1104, finding 3).
    const prompt = compiled(plan());
    expect(prompt.match(/no background music/gi)).toHaveLength(1);
    expect(prompt.split('\n').at(-1)).not.toMatch(/background music/i);
  });

  it('closes on the creator\'s ban when nothing else states it', () => {
    const prompt = compiled(plan({ audioCue: 'Street ambience and cooking sounds tied to the noodle preparation.' }));
    expect(prompt.match(/no background music/gi)).toHaveLength(1);
    expect(prompt.split('\n').at(-1)).toBe('No background music, no subtitles, no watermark.');
  });

  it('speaks the creator\'s line once when a beat already says it', () => {
    const prompt = compiled(plan());
    expect(prompt.match(/best in the city/gi)).toHaveLength(1);
  });

  it('knows the speaker an -ing word describes, so the line is spoken once', () => {
    // "singing" is a speech verb, and the speaker is not the words before it (review of #1104, finding 2).
    const prompt = compiled(plan({ dialogue: 'The singing chef says, "best in the city"' }));
    expect(prompt.match(/best in the city/gi)).toHaveLength(1);
  });

  it('still writes the line in the Audio line when no beat says it', () => {
    const shots = JSON.parse(plan()).shots.map((shot: { actionBeat: string }, index: number) => (
      index === 2 ? { ...shot, actionBeat: 'The chef looks into the lens and grins.' } : shot
    ));
    const prompt = compiled(plan({ shots }));
    expect(prompt.match(/best in the city/gi)).toHaveLength(1);
    expect(prompt).toMatch(/^Audio: .*"best in the city"/m);
  });

  it('names the cut into each later beat, and the pacing, as the playbook asks the planner for them', () => {
    // Review of #1104, gap sweep: the timeline wrote neither, so the cuts asked for were lost.
    const shots = JSON.parse(plan()).shots.map((shot: Record<string, string>, index: number) => (
      index === 1 ? { ...shot, transition: 'hard cut', startState: 'A medium shot of the bowl' } : shot
    ));
    const prompt = compiled(plan({ shots, pacing: 'Quick, with a beat of stillness before the line.' }));
    expect(prompt).toMatch(/^5-10s: A hard cut to a medium shot of the bowl\. /m);
    expect(prompt.split('\n')[0]).toContain('Quick, with a beat of stillness before the line.');
  });

  it('writes one continuous take as the pacing says it', () => {
    const prompt = compiled(plan({ pacing: 'One continuous shot, no cuts.' }));
    expect(prompt.split('\n')[0]).toContain('One continuous shot, no cuts.');
    expect(prompt).not.toMatch(/\bhard cut\b/i);
  });

  // Seedance 2.5, the other timeline when this test was written, writes a shot list since PR 1099.
  it('leaves a timeline whose playbook takes no exclusions (MiniMax H3 from a frame) without a leave-out line', () => {
    const prompt = compiled(plan(), { duration: 15, sound: true, hasStartImage: true }, 'minimax-h3');
    expect(prompt).toMatch(/^0-5s: /m);
    expect(prompt).not.toMatch(/no watermark/i);
  });
});
