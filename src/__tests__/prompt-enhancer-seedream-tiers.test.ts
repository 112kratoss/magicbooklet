import { describe, expect, it } from 'vitest';

import { buildEnhancerSystemPrompt, buildPromptEnhancementArtifacts } from '@/lib/prompt-enhancer';
import { getEnhancerPromptLimit, normalizeEnhancerModelId } from '@/lib/prompt-enhancer-model-limits';
import { getEnhancerPlaybookById } from '@/lib/prompt-enhancer-playbooks';
import { inspectPromptQuality } from '@/lib/prompt-quality';
import { providerPromptRule } from '../../ugc-mobile/lib/model-catalog/provider-prompt-limits';

/**
 * Seedream 5 Flash and Seedream 5.5 were aliases of Seedream 5 Lite's playbook. ByteDance's own
 * guide gives Seedream 5.0 Pro and Flash one prompt grammar, and its 5.5 tutorial says 5.5 is
 * written as they are; no ByteDance page covers Lite's prompting at all. Through the alias the
 * two were told Lite's rules (among them that coordinate tags are Pro's alone, which no source
 * says), were cut at Lite's 2,900 characters where Kie takes 5,000 from them, and a creator's
 * long prompt was warned about under Lite's name.
 */
const TIERS = [
  ['seedream-5-flash', 'Seedream 5 Flash'],
  ['seedream-5.5', 'Seedream 5.5'],
] as const;

describe.each(TIERS)('%s', (model, label) => {
  it('has a playbook of its own, under its own name', () => {
    expect(normalizeEnhancerModelId(model)).toBe(model);
    expect(getEnhancerPlaybookById(model)).toMatchObject({ modelId: model, label, medium: 'image' });
  });

  it('has an agent and a workflow rule under its own id', () => {
    const playbook = getEnhancerPlaybookById(model)!;

    expect(playbook.agent).toMatchObject({ id: `${model.replace(/\./g, '-')}-designer`, label: `${label} designer` });
    expect(playbook.workflowRules).toEqual([
      `If stillImageModel is ${model}, write a production-ready layered brief with format, subject, composition, lighting, and style.`,
    ]);
    expect(playbook.strategyRules[0]).toContain(label);
  });

  it('is held inside the 5,000 characters Kie takes from it, not Lite\'s 2,995', () => {
    expect(getEnhancerPromptLimit(model)).toEqual({ label, maxChars: 4800 });
    expect(getEnhancerPlaybookById(model)?.budget.maxChars).toBe(4800);
    expect(providerPromptRule(model)?.maxLength).toBe(5000);
  });

  it('a compiled prompt longer than Lite\'s cap is not cut at it', () => {
    const plan = {
      subject: `A ceramic teapot on a linen cloth. ${'The glaze pools in a deep celadon green along the foot of the pot and thins to a pale ivory at the rim. '.repeat(34)}`,
      setting: 'A north-facing studio table.',
      composition: 'Centered, three-quarter view.',
      cameraFraming: 'Medium close-up at table height.',
      lighting: 'Soft window light from the left.',
      materialDetail: '',
      finish: '',
      exactText: [],
    };
    const compiled = buildPromptEnhancementArtifacts('image', model, JSON.stringify(plan), {}, 'a celadon teapot, very detailed').compiledPrompt;

    expect(compiled.length).toBeGreaterThan(2995);
    expect(compiled.length).toBeLessThanOrEqual(4800);
  });

  it('a creator\'s long prompt is warned about at its own cap, under its own name', () => {
    const inspect = (length: number) => inspectPromptQuality({ medium: 'image', selectedModel: model, prompt: 'a '.repeat(length / 2) })
      .warnings.filter((warning) => warning.code === 'over_model_length_cap');

    expect(inspect(3500)).toEqual([]);
    expect(inspect(4900)).toHaveLength(1);
    expect(inspect(4900)[0].message).toBe(`This prompt exceeds the 4800-character limit for ${label}.`);
  });

  it('is briefed with the grammar ByteDance gives Pro and Flash together, not with Lite\'s rules', () => {
    const system = buildEnhancerSystemPrompt('image', model, {}, 'a celadon teapot on a linen cloth');
    const pro = getEnhancerPlaybookById('seedream-5-pro')!;

    expect(system).toContain(`Build an ImagePromptSpec for ${label}`);
    expect(system).not.toContain('Seedream 5 Lite');
    expect(system).not.toContain('Seedream 5 Pro');
    // Coordinate tags are documented for Pro and Flash; "Pro-only" had no source.
    expect(system).not.toContain('Never emit coordinate tags');
    expect(system).toContain('Pass any coordinate tags in the user prompt through untouched.');
    // One image a run at Kie: the rule that asks for a set of four is not carried over.
    expect(system).not.toContain('Generate four images');
    for (const rule of pro.strategyRules.slice(1)) {
      expect(system).toContain(rule);
    }
  });
});

describe('Seedream 5 Lite and Pro', () => {
  it('are as they were', () => {
    expect(getEnhancerPromptLimit('seedream-5-lite')).toEqual({ label: 'Seedream 5 Lite', maxChars: 2900 });
    expect(getEnhancerPromptLimit('seedream-5-pro')).toEqual({ label: 'Seedream 5 Pro', maxChars: 4800 });
    expect(buildEnhancerSystemPrompt('image', 'seedream-5-lite', {}, 'a teapot')).toContain('Never emit coordinate tags');
    expect(getEnhancerPlaybookById('seedream-5-pro')?.strategyRules[0]).toMatch(/^Treat Seedream 5 Pro as/);
  });
});
