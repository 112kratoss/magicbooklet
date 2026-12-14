import type { GenerationModelDescriptor } from '@/lib/generation-model-catalog';

/**
 * The code build as it stood before release 2026-12-14-veo-lite-only
 * (veo-lite-only-manifest.test.ts). A release test written before it holds its entries to the
 * code build of its day, so it reads today's build through these and compares like with like.
 * The release leaves Veo 3.1 its Lite tier alone, because Kie retired Fast and Quality on
 * 2026-12-09 (docs/model-api-references/veo-3-1.md): before it the variant control offered all
 * three, the references mode and its quote rule named Lite and Fast, the price branched on
 * Quality and defaulted to Fast, and the provider map carried the three tiers.
 * veo-lite-only-manifest.test.ts holds both functions to production's entry of the day before.
 */

const VEO = 'veo-3.1';
const VARIANTS_BEFORE = [
  { value: 'veo3_lite', label: 'Lite' },
  { value: 'veo3_fast', label: 'Fast' },
  { value: 'veo3', label: 'Quality' },
];
const REFERENCE_VARIANTS_BEFORE = ['veo3_lite', 'veo3_fast'];
const DESCRIPTION_BEFORE = 'Google-class video generation with fast and quality variants';
const REFERENCES_MESSAGE_NOW = 'Reusable references require Veo Lite.';
const REFERENCES_MESSAGE_BEFORE = 'Reusable references require Veo Lite or Fast.';
const LITE_PRICES = { '720p': 30, '1080p': 35, '4k': 150 };
const FAST_PRICES = { '720p': 60, '1080p': 65, '4k': 180 };
const QUALITY_PRICES = { '720p': 250, '1080p': 255, '4k': 370 };

function fail(what: string): never {
  throw new Error(`veo-3.1 is not the build release veo-lite-only-20261214 made: ${what}`);
}

export function descriptorBeforeVeoLiteOnly<T extends GenerationModelDescriptor>(current: T): T {
  const descriptor = JSON.parse(JSON.stringify(current)) as T;
  if (descriptor.id !== VEO) return descriptor;

  descriptor.description = DESCRIPTION_BEFORE;

  const variants = descriptor.controls.find((control) => control.key === 'mode');
  if (!variants || variants.type !== 'choice' || variants.options.map((option) => option.value).join() !== 'veo3_lite') {
    fail('its variant control does not offer Lite alone');
  }
  variants.options = VARIANTS_BEFORE.map((option) => ({ ...option }));

  // Absent on a build read through the fixture of the release that added the gate.
  const gate = (descriptor.inputModes ?? [])
    .find((mode) => mode.key === 'references')
    ?.conditions?.find((condition) => condition.key === 'mode');
  if (gate) gate.value = [...REFERENCE_VARIANTS_BEFORE];

  return descriptor;
}

interface OperationShape {
  modelId: string;
  providerModelMap: Record<string, string>;
  pricingStrategy: string;
  pricingConfig: Record<string, unknown>;
  validationConfig: Record<string, unknown>;
}

export function operationBeforeVeoLiteOnly<T extends OperationShape>(current: T): T {
  const operation = JSON.parse(JSON.stringify(current)) as T;
  if (operation.modelId !== VEO) return operation;

  if (operation.pricingStrategy !== 'lookup' || Object.keys(operation.providerModelMap).sort().join() !== 'default,veo3_lite') {
    fail('its price or provider map is not Lite alone');
  }
  operation.providerModelMap = { default: 'veo3_fast', veo3_lite: 'veo3_lite', veo3_fast: 'veo3_fast', veo3: 'veo3' };
  operation.pricingStrategy = 'conditional';
  operation.pricingConfig = {
    branches: [{
      conditions: [{ source: 'setting', key: 'mode', operator: 'equals', value: 'veo3' }],
      pricing: {
        strategy: 'lookup',
        config: {
          dimensions: [
            { source: 'inputCount', key: 'images', presence: true },
            { source: 'setting', key: 'resolution', defaultValue: '720p' },
          ],
          table: { false: { ...QUALITY_PRICES }, true: { ...QUALITY_PRICES } },
        },
      },
    }],
    fallback: {
      strategy: 'lookup',
      config: {
        dimensions: [
          { source: 'setting', key: 'mode', defaultValue: 'veo3_fast' },
          { source: 'setting', key: 'resolution', defaultValue: '720p' },
        ],
        table: { veo3_lite: { ...LITE_PRICES }, veo3_fast: { ...FAST_PRICES } },
      },
    },
  };

  const rules = (operation.validationConfig.rules ?? []) as Array<{
    message?: string;
    conditions?: Array<{ key: string; value: unknown }>;
  }>;
  const rule = rules.find((candidate) => candidate.message === REFERENCES_MESSAGE_NOW);
  const gate = rule?.conditions?.find((condition) => condition.key === 'mode');
  if (!rule || !gate) fail('its quote has no references rule gated on the variant');
  rule.message = REFERENCES_MESSAGE_BEFORE;
  gate.value = [...REFERENCE_VARIANTS_BEFORE];

  return operation;
}
