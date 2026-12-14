import { describe, expect, it } from 'vitest';

import { ENHANCER_PLAYBOOKS, getEnhancerPlaybookById } from '@/lib/prompt-enhancer-playbooks';
import { SCORECARD_CASES } from '../../scripts/ops/enhancer-scorecard-cases';
import {
  median,
  scoreAnswer,
  summarize,
  type CheckResult,
  type ScorecardCase,
  type ScorecardRow,
} from '../../scripts/ops/enhancer-scorecard-checks';

/**
 * The scorecard (`npm run eval:enhancer:scorecard`) scores a fixed prompt set by code. These
 * hold the scoring itself: a check that passes everything, or fails a good prompt, makes every
 * comparison the scorecard is run for worthless.
 */

const playbook = (model: string) => getEnhancerPlaybookById(model)!;

function failed(results: CheckResult[]): string[] {
  return results.filter((result) => !result.passed).map((result) => result.check);
}

function score(evalCase: ScorecardCase, prompt: string, rawPlan = prompt, required: string[] = []): CheckResult[] {
  return scoreAnswer(evalCase, playbook(evalCase.model), { rawPlan, prompt }, required);
}

describe('the fixed prompt set', () => {
  it('gives every case an id of its own and a model with a playbook', () => {
    const ids = SCORECARD_CASES.map((evalCase) => evalCase.id);

    expect(new Set(ids).size).toBe(ids.length);
    for (const evalCase of SCORECARD_CASES) {
      expect(getEnhancerPlaybookById(evalCase.model), evalCase.id).not.toBeNull();
      expect(getEnhancerPlaybookById(evalCase.model)?.medium, evalCase.id).toBe(evalCase.medium);
    }
  });

  it('has a case for every playbook', () => {
    const covered = new Set(SCORECARD_CASES.map((evalCase) => getEnhancerPlaybookById(evalCase.model)?.modelId));

    expect(Object.keys(ENHANCER_PLAYBOOKS).filter((id) => !covered.has(id))).toEqual([]);
  });

  it('expects only what the creator\'s own prompt holds', () => {
    for (const evalCase of SCORECARD_CASES) {
      for (const text of [...(evalCase.expect?.keeps ?? []), ...(evalCase.expect?.speaks ?? [])]) {
        expect(evalCase.prompt.toLowerCase(), `${evalCase.id}: "${text}"`).toContain(text.toLowerCase());
      }
      // A silent case is one whose run makes no sound: its model has a switch and it is off.
      if (evalCase.expect?.silent) {
        expect(getEnhancerPlaybookById(evalCase.model)?.audioBehavior, evalCase.id).toBe('optional');
        expect(evalCase.context?.sound, evalCase.id).toBe(false);
      }
    }
  });

  it('declares every handle a case writes, so the scorecard can tell an invented one', () => {
    for (const evalCase of SCORECARD_CASES) {
      const written = [...evalCase.prompt.matchAll(/@[a-z0-9_]+/gi)].map((match) => match[0]);
      const declared = (evalCase.context?.elementReferences ?? []).map((element) => element.handle);

      expect(written.filter((handle) => !declared.includes(handle)), evalCase.id).toEqual([]);
    }
  });
});

describe('the checks every case gets', () => {
  const plain: ScorecardCase = { id: 'x/plain', medium: 'video', model: 'seedance-2', prompt: 'a dog runs on a beach', context: { duration: 5, sound: true } };

  it('pass a prompt with nothing wrong', () => {
    expect(failed(score(plain, 'A dog runs along a wide beach. Slow tracking shot.'))).toEqual([]);
  });

  it('fail an empty prompt, and a handle nobody declared', () => {
    expect(failed(score(plain, '   '))).toContain('prompt_not_empty');
    expect(failed(score(plain, '@Dog runs along a wide beach.'))).toContain('invents_no_handle');
  });

  it('fail a prompt far past the playbook\'s word target, and one past its character cap', () => {
    const [, most] = playbook('seedance-2').budget.targetWords;
    expect(failed(score(plain, Array.from({ length: Math.round(most * 1.6) + 1 }, () => 'word').join(' '))))
      .toContain('within_word_budget');

    const capped: ScorecardCase = { id: 'x/cap', medium: 'image', model: 'z-image', prompt: 'a hall' };
    expect(failed(score(capped, 'x'.repeat(playbook('z-image').budget.maxChars! + 1)))).toContain('within_character_cap');
  });

  it('read a structured plan against the fields its schema requires', () => {
    expect(failed(score(plain, 'A dog runs.', '{"sceneGoal":"a","shots":[]}', ['sceneGoal', 'shots']))).not.toContain('plan_follows_schema');
    expect(failed(score(plain, 'A dog runs.', '{"sceneGoal":"a"}', ['sceneGoal', 'shots']))).toContain('plan_follows_schema');
    expect(failed(score(plain, 'A dog runs.', 'Here is your plan: a dog runs.', ['sceneGoal']))).toContain('plan_follows_schema');
    expect(failed(score(plain, 'A dog runs.', '```json\n{"sceneGoal":"a"}\n```', ['sceneGoal']))).not.toContain('plan_follows_schema');
    // A model whose writer returns the prompt itself has no plan to read.
    expect(score(plain, 'A dog runs.').map((result) => result.check)).not.toContain('plan_follows_schema');
  });
});

describe('what a case expects', () => {
  it('exact text must survive, whatever its case', () => {
    const evalCase: ScorecardCase = { id: 'x/text', medium: 'image', model: 'gpt-image-2', prompt: 'a poster with "GLOW FASTER"', expect: { keeps: ['GLOW FASTER'] } };

    expect(failed(score(evalCase, 'Text: "Glow Faster" at the top.'))).not.toContain('keeps_exact_text');
    expect(failed(score(evalCase, 'A poster with a bold headline.'))).toContain('keeps_exact_text');
  });

  it('a spoken line must be there once: lost and doubled both fail', () => {
    const evalCase: ScorecardCase = {
      id: 'x/line', medium: 'video', model: 'seedance-2', prompt: 'she says "here you go"', context: { duration: 5, sound: true }, expect: { speaks: ['here you go'] },
    };

    expect(failed(score(evalCase, 'She smiles. Barista: "Here you go."'))).not.toContain('spoken_line_once');
    expect(failed(score(evalCase, 'She smiles and speaks.'))).toContain('spoken_line_once');
    expect(failed(score(evalCase, 'She says "here you go". Barista: "Here you go."'))).toContain('spoken_line_once');
  });

  it('a handle must survive, and one of the run\'s own elements may be written', () => {
    const evalCase: ScorecardCase = {
      id: 'x/handles', medium: 'video', model: 'kling-3.0-video', prompt: '@hero lifts @serum',
      context: { duration: 5, elementReferences: [{ handle: '@hero', displayName: 'Creator' }, { handle: '@serum', displayName: 'Serum' }, { handle: '@desk', displayName: 'Desk' }] },
    };

    expect(failed(score(evalCase, '@hero lifts @serum from @desk.'))).toEqual([]);
    expect(failed(score(evalCase, '@hero lifts the bottle.'))).toContain('keeps_handles');
    expect(failed(score(evalCase, '@hero lifts @serum beside @friend.'))).toContain('invents_no_handle');
  });

  it('what was asked for must be named, in any of its wordings', () => {
    const evalCase: ScorecardCase = { id: 'x/asked', medium: 'image', model: 'nano-banana-2', prompt: 'a nook, no people', expect: { mentions: [['nook'], ['no people', 'empty']] } };

    expect(failed(score(evalCase, 'An empty reading nook by a window.'))).not.toContain('keeps_what_was_asked');
    expect(failed(score(evalCase, 'A reading nook by a window.'))).toContain('keeps_what_was_asked');
  });

  it('no words for the picture may be added where none were asked for', () => {
    const evalCase: ScorecardCase = { id: 'x/notext', medium: 'image', model: 'nano-banana-2', prompt: 'a nook', expect: { addsNoText: true } };

    expect(failed(score(evalCase, 'A reading nook by a window.'))).not.toContain('adds_no_text');
    expect(failed(score(evalCase, 'A reading nook with a sign reading "Quiet please".'))).toContain('adds_no_text');
  });

  it('a silent run may say nothing of sound', () => {
    const evalCase: ScorecardCase = { id: 'x/silent', medium: 'video', model: 'seedance-2', prompt: 'a dog runs', context: { duration: 5, sound: false }, expect: { silent: true } };

    expect(failed(score(evalCase, 'A dog runs along a beach.'))).not.toContain('silent_run_has_no_sound');
    expect(failed(score(evalCase, 'A dog runs along a beach. Audio cues: waves, no BGM.'))).toContain('silent_run_has_no_sound');
  });

  it('an edit is held to its own length', () => {
    const evalCase: ScorecardCase = { id: 'x/edit', medium: 'image', model: 'nano-banana-2', prompt: 'make her jacket red', context: { referenceImageCount: 1 }, expect: { maxWords: 12 } };

    expect(failed(score(evalCase, 'Change her jacket to red. Keep everything else the same.'))).not.toContain('within_word_budget');
    expect(failed(score(evalCase, 'A cinematic portrait of a woman in a red jacket standing in soft window light with gentle bokeh.'))).toContain('within_word_budget');
  });
});

describe('each model\'s own grammar, read from its playbook', () => {
  const grammar = (evalCase: ScorecardCase, prompt: string) => score(evalCase, prompt).find((result) => result.check === 'model_grammar')!;

  it('Veo: no line in straight quotes, which it draws as a subtitle', () => {
    const evalCase: ScorecardCase = { id: 'x/veo', medium: 'video', model: 'veo-3.1', prompt: 'she says "hi there"', context: { duration: 8, sound: true } };

    expect(grammar(evalCase, 'Creator says: hi there. (no subtitles)').passed).toBe(true);
    expect(grammar(evalCase, 'Creator says "hi there".').passed).toBe(false);
  });

  it('Hailuo: a bracket camera command', () => {
    const evalCase: ScorecardCase = { id: 'x/hailuo', medium: 'video', model: 'hailuo-2.3', prompt: 'she turns', context: { duration: 6, hasStartImage: true } };

    expect(grammar(evalCase, 'She turns her head. [Push in]').passed).toBe(true);
    expect(grammar(evalCase, 'She turns her head as the camera pushes in.').passed).toBe(false);
  });

  it('a timeline: beats from 0 that touch each other and end on the clip\'s length', () => {
    const evalCase: ScorecardCase = { id: 'x/timeline', medium: 'video', model: 'seedance-2-5', prompt: 'a reveal', context: { duration: 10, sound: false } };

    expect(grammar(evalCase, 'A reveal.\n0-5s: A hand lifts the bottle.\n5-10s: It turns to the light.').passed).toBe(true);
    expect(grammar(evalCase, 'A reveal.\n0-5s: A hand lifts the bottle.\n6-10s: It turns.').detail).toMatch(/does not start where/);
    expect(grammar(evalCase, 'A reveal.\n0-5s: A hand lifts the bottle.\n5-9s: It turns.').detail).toMatch(/the clip is 10s/);
    expect(grammar(evalCase, 'A hand lifts the bottle and turns it.').detail).toMatch(/no "0-3s:" beat/);
  });

  it('a single clip carries no shot label', () => {
    const evalCase: ScorecardCase = { id: 'x/single', medium: 'video', model: 'seedance-2-mini', prompt: 'a barista', context: { duration: 5, sound: true } };

    expect(grammar(evalCase, 'The barista hands over a cup. Slow push-in.').passed).toBe(true);
    expect(grammar(evalCase, 'The barista hands over a cup. Shot 1: Close-up with a slow push-in.').passed).toBe(false);
  });

  it('a voice script leaves the voice no digits, currency signs or web addresses', () => {
    const evalCase: ScorecardCase = { id: 'x/tts', medium: 'audio', model: 'text-to-speech-turbo-2-5', prompt: 'It is $4.99 at glow.com' };

    expect(grammar(evalCase, 'It is four dollars ninety-nine at glow dot com.').passed).toBe(true);
    expect(grammar(evalCase, 'It is $4.99 at glow.com.').passed).toBe(false);
  });
});

describe('the summary', () => {
  const row = (overrides: Partial<ScorecardRow>): ScorecardRow => ({
    caseId: 'veo/line', profile: 'veo', writer: 'gemini-3.6-flash', repeat: 1, status: 'ok', latencyMs: 9000, results: [{ check: 'model_grammar', passed: true }], ...overrides,
  });

  it('counts an ask with no answer as a failure of its writer, never as a skipped case', () => {
    const summary = summarize([
      row({}),
      row({ caseId: 'veo/two', status: 'body_500', latencyMs: 8000, results: [] }),
      row({ writer: 'gpt-6.1-terra', latencyMs: 6000 }),
    ]);

    expect(summary).toContain('| gemini-3.6-flash | 2 | 1 | 1 (1 body_500) | 9.0 s |');
    expect(summary).toContain('| gpt-6.1-terra | 1 | 1 | 0 | 6.0 s |');
    expect(summary).toContain('- veo/two (gemini-3.6-flash, run 1): body_500');
  });

  it('lists each failed check with what was found', () => {
    const summary = summarize([row({ results: [{ check: 'model_grammar', passed: false, detail: 'a line in straight quotes' }] })]);

    expect(summary).toContain('| model_grammar | 0 of 1 |');
    expect(summary).toContain('| veo | 0 of 1 |');
    expect(summary).toContain('- veo/line (gemini-3.6-flash, run 1): model_grammar: a line in straight quotes');
  });

  it('takes the middle answer time', () => {
    expect(median([9000, 3000, 6000])).toBe(6000);
    expect(median([4000, 6000])).toBe(5000);
    expect(median([])).toBeNull();
  });
});
