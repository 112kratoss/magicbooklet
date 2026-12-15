import { describe, expect, it, vi } from 'vitest';

import * as enhancer from '@/lib/prompt-enhancer';
import { countedPromptLength } from '../../ugc-mobile/lib/model-catalog/provider-prompt-limits';
import { promptsFromPlan, readSecondWriterAnswer } from '../../scripts/ops/enhancer-scorecard-answer';
import { SCORECARD_CASES } from '../../scripts/ops/enhancer-scorecard-cases';

// The safeguards run as they are; the stand-in only records how the scorecard calls them.
vi.mock('@/lib/prompt-enhancer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/prompt-enhancer')>();
  return {
    ...actual,
    applyPromptEnhancementSafeguardsWithMetadata: vi.fn(actual.applyPromptEnhancementSafeguardsWithMetadata),
  };
});

/**
 * The scorecard (`npm run eval:enhancer:scorecard`) scores what a creator would get. These hold
 * the two steps it shares with the app: the prompt a plan becomes, and how the second writer's
 * answer is read.
 */

const KLING_SHOT = SCORECARD_CASES.find((evalCase) => evalCase.id === 'kling-3.0-video/one-shot-of-three')!;

const KLING_PLAN = JSON.stringify({
  sceneGoal: 'A waiter carries pasta out of a busy kitchen.',
  subjectAction: 'A waiter in a black vest carries a white pasta bowl.',
  environment: 'A warm, busy trattoria at dinner time.',
  cameraMovement: 'Tracking shot following the waiter.',
  continuityAnchors: ['black vest', 'white pasta bowl'],
  ambience: 'Warm candlelight.',
  audioCue: 'Clatter of plates and lively chatter.',
  pacing: 'Brisk.',
  dialogue: 'Waiter (briskly): "coming through"',
  durationBudget: '5s',
  exclusions: [],
  shots: [1, 2, 3].map((index) => ({
    index,
    title: `Shot ${index}`,
    startState: 'The waiter stands at the pass, the bowl ready under the heat lamp.',
    actionBeat: 'The waiter pushes through the swinging door with one shoulder, the bowl high on his palm, and weaves between the crowded tables.',
    endState: 'He sets the bowl down in front of a guest at the corner table.',
    camera: 'Handheld tracking shot at shoulder height, following him from behind.',
    transition: '',
  })),
});

describe('the prompt a plan becomes', () => {
  it('passes the case\'s model to the safeguards, as the service does, so a Kling shot is held to Kie\'s cap', () => {
    const safeguards = vi.mocked(enhancer.applyPromptEnhancementSafeguardsWithMetadata);
    safeguards.mockClear();

    const { compiledPrompt, prompt } = promptsFromPlan(KLING_SHOT, KLING_PLAN);

    expect(safeguards).toHaveBeenCalledTimes(1);
    expect(safeguards).toHaveBeenCalledWith(KLING_SHOT.prompt, compiledPrompt, KLING_SHOT.context, 'kling-3.0-video');
    expect(countedPromptLength(prompt, 37, [])).toBeLessThanOrEqual(500);
  });

  it('is the compiled prompt with the safeguards applied, and the compiled prompt is read before them', () => {
    const { compiledPrompt, prompt } = promptsFromPlan(KLING_SHOT, KLING_PLAN);
    const expected = enhancer.buildPromptEnhancementArtifacts('video', 'kling-3.0-video', KLING_PLAN, KLING_SHOT.context, KLING_SHOT.prompt);

    expect(compiledPrompt).toBe(expected.compiledPrompt);
    expect(prompt).toBe(enhancer.applyPromptEnhancementSafeguardsWithMetadata(KLING_SHOT.prompt, compiledPrompt, KLING_SHOT.context, 'kling-3.0-video').enhancedPrompt);
  });
});

describe('the second writer\'s answer, read as the app reads it', () => {
  const message = (...parts: string[]) => ({ type: 'message', content: parts.map((text) => ({ type: 'output_text', text })) });

  it('joins a message\'s parts with nothing, so a plan cut inside a string reads whole', () => {
    expect(readSecondWriterAnswer('ok', { status: 'completed', output: [message('{"sceneGoal":"a red', ' car"}')] }))
      .toEqual({ status: 'ok', text: '{"sceneGoal":"a red car"}' });
  });

  it('puts two messages on two lines and leaves out a reasoning item', () => {
    const data = { status: 'completed', output: [{ type: 'reasoning', summary: [] }, message('first'), message('second')] };

    expect(readSecondWriterAnswer('ok', data)).toEqual({ status: 'ok', text: 'first\nsecond' });
  });

  it('fails an answer with an error object beside its text, as the app does', () => {
    const data = { status: 'completed', error: { code: 'server_error' }, output: [message('{"sceneGoal":"x"}')] };

    expect(readSecondWriterAnswer('ok', data).status).toBe('error');
  });

  it('calls an answer cut short incomplete, and one with no text empty', () => {
    expect(readSecondWriterAnswer('ok', { status: 'incomplete', output: [message('{"scene')] }).status).toBe('incomplete');
    expect(readSecondWriterAnswer('ok', { status: 'completed', output: [] }).status).toBe('empty');
    expect(readSecondWriterAnswer('ok', null).status).toBe('empty');
  });

  it('keeps a failure of the request as it was', () => {
    expect(readSecondWriterAnswer('http_500', null)).toEqual({ status: 'http_500', text: '' });
    expect(readSecondWriterAnswer('timeout', { output: [message('late')] })).toEqual({ status: 'timeout', text: '' });
  });

  it('takes exactly the answers the app takes (judgeFallbackAnswer)', () => {
    const answers = [
      { status: 'completed', output: [message('ok')] },
      { status: 'completed', error: { message: 'x' }, output: [message('ok')] },
      { status: 'in_progress', output: [message('ok')] },
      { status: 'completed', output: [message('   ')] },
      { output: [message('no status')] },
    ];
    for (const data of answers) {
      const app = enhancer.judgeFallbackAnswer(data);
      expect(readSecondWriterAnswer('ok', data).status === 'ok', JSON.stringify(data)).toBe(app.failure === null);
    }
  });
});
