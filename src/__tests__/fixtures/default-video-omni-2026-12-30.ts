import type { GenerationModelCatalog } from '@/lib/generation-model-catalog';

/**
 * The code build as it stood before release 2026-12-30-default-video-omni
 * (default-video-omni-manifest.test.ts), which made Gemini Omni 1.2 Flash the default video model in
 * Seedance 2 Mini's place and had it open on 5 s in place of 6. The catalog marks its default
 * `recommended`, and nothing else of a model moved. A release test written before it holds its entries to the code build of its day, so it reads
 * today's build through this and compares like with like. It fails once the default is another model,
 * so a later change of default is undone by a fixture of its own.
 */
export function catalogBeforeOmniDefault(current: GenerationModelCatalog): GenerationModelCatalog {
  if (current.defaults.video !== 'gemini-omni-1.2-flash') {
    throw new Error(`The default video model is ${current.defaults.video}, not the one release default-video-omni-20261230 set.`);
  }
  const recommended: Record<string, boolean> = { 'seedance-2-mini': true, 'gemini-omni-1.2-flash': false };
  return {
    ...current,
    defaults: { ...current.defaults, video: 'seedance-2-mini' },
    models: current.models.map((model) => ({
      ...model,
      recommended: recommended[model.id] ?? model.recommended,
      controls: model.id !== 'gemini-omni-1.2-flash' ? model.controls : model.controls.map((control) => (
        control.key === 'duration' ? { ...control, defaultValue: 6 } : control
      )),
    })) as GenerationModelCatalog['models'],
  };
}
