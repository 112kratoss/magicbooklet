import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog, quoteGenerationModel } from '@/lib/generation-model-catalog';
import { buildCodeGenerationModelOperations } from '@/lib/generation-model-runtime';
import {
  parsePresetManifest,
  presetManifestHash,
  readPresetVersionRow,
  type PresetManifest,
} from '@/lib/generation-preset-manifest';
import {
  buildPresetRunRequest,
  presetBoxBounds,
  presetLengthForClip,
  presetProbeLengths,
  presetPublicSummary,
  presetSamplePriceWith,
  presetStartRequestBody,
  PresetRequestError,
  readPresetRunBody,
  type PresetRunRequest,
} from '@/lib/generation-preset-run';
import {
  presetReleaseProblem,
  presetVersionFromManifest,
  validatePresetManifest,
  validatePresetVersion,
  type PresetValidationCatalog,
} from '@/lib/generation-preset-validation';
import { parseUnifiedGenerationRequest } from '@/lib/unified-generation-start-service';
import { catalogRunQuoteInput } from '../../ugc-mobile/lib/model-catalog/protocol';

const example = JSON.parse(readFileSync('config/generation-presets/example.json', 'utf8')) as Record<string, unknown>;

function manifest(overrides: Record<string, unknown> = {}): PresetManifest {
  const parsed = parsePresetManifest({ ...example, ...overrides });
  if (!parsed.manifest) throw new Error(parsed.issues.join('; '));
  return parsed.manifest;
}

const catalog: PresetValidationCatalog = {
  catalog: buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 }),
  operations: new Map(buildCodeGenerationModelOperations().map((entry) => [entry.modelId, entry])),
};

function descriptor(id: string, kind: 'video' | 'motion' = 'video') {
  const found = catalog.catalog.models.find((model) => model.id === id && model.kind === kind);
  if (!found) throw new Error(`no ${kind} model ${id} in the code catalog`);
  return found;
}

const omni = manifest();
const seedance = manifest({
  slug: 'dance-swap',
  model: { kind: 'video', id: 'seedance-2' },
  settings: { aspectRatio: '9:16', resolution: '480p', referenceMode: 'elements' },
  boxes: [
    { ...(example.boxes as Record<string, unknown>[])[0], handle: null },
    (example.boxes as Record<string, unknown>[])[1],
  ],
});
const motion = manifest({
  slug: 'dance-motion',
  model: { kind: 'motion', id: 'kling-2.6' },
  settings: { resolution: '720p', characterOrientation: 'video' },
  boxes: [
    { ...(example.boxes as Record<string, unknown>[])[0], slot: 'characterImage', handle: null },
    { ...(example.boxes as Record<string, unknown>[])[1], slot: 'referenceVideo' },
  ],
  rules: {},
});

const files = (clipSeconds: number) => [
  { box: 'photo', url: 'https://project.supabase.co/storage/v1/object/sign/uploads/user-1/me.jpg?token=t', storagePath: 'user-1/me.jpg', durationSeconds: null },
  { box: 'clip', url: 'https://project.supabase.co/storage/v1/object/sign/uploads/user-1/clip.mp4?token=t', storagePath: 'user-1/clip.mp4', durationSeconds: clipSeconds },
];

function quote(version: ReturnType<typeof presetVersionFromManifest>, clipSeconds: number) {
  const run = buildPresetRunRequest(version, files(clipSeconds), {
    descriptor: descriptor(version.modelId, version.modelKind === 'motion' ? 'motion' : 'video'),
    catalogRevision: catalog.catalog.revision,
  });
  return quoteGenerationModel(catalogRunQuoteInput(run), catalog).costCredits;
}

describe('a preset manifest', () => {
  it('reads the example, and hashes the same whatever order its keys were written in', () => {
    const reordered = Object.fromEntries(Object.entries(example).reverse());
    const parsed = parsePresetManifest(reordered);
    expect(parsed.manifest).not.toBeNull();
    expect(presetManifestHash(parsed.manifest!)).toBe(presetManifestHash(omni));
    expect(presetManifestHash(manifest({ prompt: 'another prompt' }))).not.toBe(presetManifestHash(omni));
  });

  it('lists everything wrong at once', () => {
    const parsed = parsePresetManifest({
      ...example,
      slug: 'Not A Slug',
      boxes: [
        { key: 'photo', kind: 'image', slot: 'imageReferences', handle: 'me', label: 'A' },
        { key: 'photo', kind: 'gif', slot: 'imageReferences', label: 'B' },
      ],
      rules: { lengthFromBox: 'photo' },
      settings: { resolution: { nested: true } },
      tagline: 'x'.repeat(161),
    });
    expect(parsed.manifest).toBeNull();
    expect(parsed.issues).toEqual(expect.arrayContaining([
      expect.stringContaining('slug'),
      expect.stringContaining('handle must look like @name'),
      expect.stringContaining('"photo" is used twice'),
      expect.stringContaining('kind must be image or video'),
      expect.stringContaining('rules.lengthFromBox'),
      expect.stringContaining('settings.resolution'),
      expect.stringContaining('tagline'),
    ]));
  });

  it('refuses a box for a track until both clients draw one', () => {
    const parsed = parsePresetManifest({
      ...example,
      boxes: [...(example.boxes as Record<string, unknown>[]), { key: 'music', kind: 'audio', slot: 'audioReferences', label: 'Music' }],
    });
    expect(parsed.issues).toEqual(['boxes[2].kind must be image or video.']);
  });

  it('takes no optional box until both clients price and draw an empty one', () => {
    const parsed = parsePresetManifest({
      ...example,
      boxes: [(example.boxes as Record<string, unknown>[])[0], { ...(example.boxes as Record<string, unknown>[])[1], required: false }],
    });
    expect(parsed.issues).toEqual(['boxes[1].required must be true: every box is required for now.']);
    expect(manifest().boxes.every((box) => box.required)).toBe(true);
  });

  it('reads a stored version back, and nothing from a row that does not hold together', () => {
    const row = {
      id: 'version-1', preset_id: 'preset-1', version: 2, name: omni.name, tagline: null, description: null,
      output_kind: 'video', boxes: omni.boxes, demo: { before: [{ kind: 'image', path: 'a/v2/before-1.jpg' }], after: null },
      model_kind: 'video', model_id: omni.model.id, settings: omni.settings, prompt: omni.prompt, rules: omni.rules,
    };
    const record = readPresetVersionRow(row, 'example-transition');
    expect(record).toMatchObject({ id: 'version-1', version: 2, modelId: 'gemini-omni-video', demo: { before: [{ path: 'a/v2/before-1.jpg', posterPath: null }] } });
    expect(readPresetVersionRow({ ...row, model_kind: 'audio' }, 'x')).toBeNull();
    expect(readPresetVersionRow({ ...row, boxes: [] }, 'x')).toBeNull();
  });
});

describe('a preset run, built on the server', () => {
  it('follows the clip\'s length with the longest length the model allows that the clip covers', () => {
    expect(presetLengthForClip(descriptor('gemini-omni-video'), 9.97)).toBe(10);
    expect(presetLengthForClip(descriptor('gemini-omni-video'), 7.4)).toBe(6);
    expect(presetLengthForClip(descriptor('gemini-omni-video'), 25)).toBe(10);
    expect(presetLengthForClip(descriptor('gemini-omni-video'), 3)).toBeNull();
    expect(presetLengthForClip(descriptor('seedance-2'), 12.3)).toBe(12);
  });

  it('bounds a clip by its slot and by the shortest length the output can follow', () => {
    const version = presetVersionFromManifest(omni);
    expect(presetBoxBounds(version, version.boxes[1], descriptor('gemini-omni-video'))).toEqual({ minSeconds: 4, maxSeconds: 30 });
    expect(presetBoxBounds(version, version.boxes[0], descriptor('gemini-omni-video'))).toEqual({ minSeconds: null, maxSeconds: null });
    const dance = presetVersionFromManifest(seedance);
    expect(presetBoxBounds(dance, dance.boxes[1], descriptor('seedance-2'))).toEqual({ minSeconds: 4, maxSeconds: 15 });
  });

  it('puts each file on its slot with its handle, and the hidden prompt and settings around them', () => {
    const version = presetVersionFromManifest(omni);
    const run = buildPresetRunRequest(version, files(12.4), { descriptor: descriptor('gemini-omni-video'), catalogRevision: 'rev-1' });
    expect(run).toMatchObject({
      kind: 'video',
      modelId: 'gemini-omni-video',
      catalogRevision: 'rev-1',
      prompt: omni.prompt,
      settings: { aspectRatio: '9:16', resolution: '720p', referenceMode: 'elements', duration: 10 },
    });
    expect(run.inputs.map((input) => [input.slot, input.kind, input.handle, input.durationSeconds]))
      .toEqual([['imageReferences', 'image', '@me', null], ['videoReferences', 'video', null, 12.4]]);
  });

  it('refuses every box\'s problem at once, before any price', () => {
    const version = presetVersionFromManifest(omni);
    const build = (inputs: Parameters<typeof buildPresetRunRequest>[1]) => buildPresetRunRequest(version, inputs, {
      descriptor: descriptor('gemini-omni-video'), catalogRevision: 'rev-1',
    });
    try {
      build([{ box: 'clip', url: null, storagePath: null, durationSeconds: 31 }, { box: 'music', url: null, storagePath: null, durationSeconds: null }]);
      throw new Error('expected a refusal');
    } catch (error) {
      expect(error).toBeInstanceOf(PresetRequestError);
      expect(error).toMatchObject({
        status: 422,
        code: 'INVALID_PRESET_INPUTS',
        fieldErrors: {
          'inputs.photo': 'Add a file here.',
          'inputs.clip': 'Use a clip of 30 seconds or less.',
          'inputs.music': 'This template has no such box.',
        },
      });
    }
    expect(() => build([files(10)[0], { ...files(10)[1], durationSeconds: null }])).toThrow(PresetRequestError);
  });

  it('gives a motion run its clip\'s length, as the start does from the measured clip', () => {
    const version = presetVersionFromManifest(motion);
    const run = buildPresetRunRequest(version, files(9.2), { descriptor: descriptor('kling-2.6', 'motion'), catalogRevision: 'rev-1' });
    expect(run.settings.duration).toBe(10);
    expect(run.inputs.map((input) => input.slot)).toEqual(['characterImage', 'referenceVideo']);
  });

  it('hands the creators\' start a body it reads as a creator\'s run', () => {
    const version = presetVersionFromManifest(omni);
    const run = buildPresetRunRequest(version, files(12.4), { descriptor: descriptor('gemini-omni-video'), catalogRevision: 'rev-1' });
    const parsed = parseUnifiedGenerationRequest(presetStartRequestBody(run, 168));
    expect(parsed).toMatchObject({
      kind: 'video',
      modelId: 'gemini-omni-video',
      catalogRevision: 'rev-1',
      prompt: omni.prompt,
      expectedCostCredits: 168,
      sourceGenerationId: null,
    });
    expect(parsed.inputs).toEqual([
      expect.objectContaining({ slot: 'imageReferences', kind: 'image', handle: '@me', storagePath: 'user-1/me.jpg', label: 'Your photo' }),
      expect.objectContaining({ slot: 'videoReferences', kind: 'video', durationSeconds: 12.4, storagePath: 'user-1/clip.mp4' }),
    ]);
  });

  it('reads a start\'s body strictly and a quote\'s with lengths alone', () => {
    expect(readPresetRunBody({ version: 3, inputs: [{ box: 'clip', durationSeconds: 9 }] }, { forStart: false }))
      .toEqual({ version: 3, inputs: [{ box: 'clip', url: null, storagePath: null, durationSeconds: 9 }], expectedCostCredits: null });
    expect(() => readPresetRunBody({ version: 3, inputs: [{ box: 'clip', durationSeconds: 9 }] }, { forStart: true }))
      .toThrow(PresetRequestError);
    expect(() => readPresetRunBody({ version: 0, inputs: [] }, { forStart: false })).toThrow(PresetRequestError);
    expect(() => readPresetRunBody({ version: 1, inputs: [{ box: 'clip' }, { box: 'clip' }] }, { forStart: false })).toThrow(PresetRequestError);
    expect(() => readPresetRunBody({ version: 1, inputs: [], expectedCostCredits: 1.5 }, { forStart: false })).toThrow(PresetRequestError);
  });

  it('starts nothing without the price the page showed', () => {
    const inputs = files(10);
    expect(readPresetRunBody({ version: 3, inputs, expectedCostCredits: 168 }, { forStart: true }).expectedCostCredits).toBe(168);
    for (const expectedCostCredits of [undefined, null]) {
      try {
        readPresetRunBody({ version: 3, inputs, expectedCostCredits }, { forStart: true });
        throw new Error('read a start with no price');
      } catch (error) {
        expect(error).toBeInstanceOf(PresetRequestError);
        expect((error as PresetRequestError).fieldErrors).toEqual({ expectedCostCredits: 'expectedCostCredits must be the price the page showed.' });
      }
    }
  });

  it('prices each model family the way its start charges', () => {
    expect(quote(presetVersionFromManifest(omni), 12)).toBe(168);
    expect(quote(presetVersionFromManifest(omni), 25)).toBe(168);
    // (output + clip seconds) × 11.5 at 480p.
    expect(quote(presetVersionFromManifest(seedance), 10)).toBe(230);
    expect(quote(presetVersionFromManifest(seedance), 12)).toBe(276);
    // 12.6 credits a second at 720p, the clip's length rounded up.
    expect(quote(presetVersionFromManifest(motion), 9.2)).toBe(126);
  });

  it('tells a page nothing of the model, settings, prompt or slots', () => {
    const version = { ...presetVersionFromManifest(omni), demo: { before: [{ kind: 'image' as const, path: 'x/v1/before-1.jpg', posterPath: null }], after: null } };
    const summary = presetPublicSummary(version, {
      descriptor: descriptor('gemini-omni-video'),
      price: { credits: 168, followsLength: false, sampleSeconds: null },
      publicMediaUrl: (path) => `https://cdn.test/${path}`,
      staged: false,
    });
    const text = JSON.stringify(summary);
    expect(text).not.toContain(omni.prompt);
    expect(text).not.toContain('gemini-omni-video');
    expect(text).not.toContain('imageReferences');
    expect(text).not.toContain('@me');
    expect(text).not.toContain('referenceMode');
    expect(summary).toMatchObject({ aspectRatio: '9:16', demo: { before: [{ url: 'https://cdn.test/x/v1/before-1.jpg' }] } });
  });
});

describe('the price a page shows before it measures a clip', () => {
  // A model whose output is 5, 10 or 15 s long and priced by that length: a 10 s sample and a
  // 12 s clip both make a 10 s video, so a probe two seconds away saw a flat price (#988's review).
  const stepped = presetVersionFromManifest(omni);
  const steppedModel = {
    controls: [{ key: 'duration', type: 'choice', options: [{ value: '5' }, { value: '10' }, { value: '15' }] }],
    inputModes: [{ slots: [
      { key: 'imageReferences', kind: 'image' },
      { key: 'videoReferences', kind: 'video', minDurationSeconds: 3, maxDurationSeconds: 20 },
    ] }],
  } as unknown as Parameters<typeof presetSamplePriceWith>[1];
  const byOutputLength = (run: PresetRunRequest) => Number(run.settings.duration) * 10;

  it('tries every whole second a clip box takes, and its bounds', () => {
    expect(presetProbeLengths({ minSeconds: 4, maxSeconds: 8 })).toEqual([4, 5, 6, 7, 8]);
    expect(presetProbeLengths({ minSeconds: 3.5, maxSeconds: 6.2 })).toEqual([3.5, 4, 5, 6, 6.2]);
    const open = presetProbeLengths({ minSeconds: null, maxSeconds: null });
    expect(open[0]).toBe(1);
    expect(open[open.length - 1]).toBe(600);
    expect(open.length).toBeLessThanOrEqual(122);
  });

  it('finds a price that moves in steps the sample\'s neighbours share', () => {
    expect(presetSamplePriceWith(stepped, steppedModel, 'rev-1', byOutputLength)).toEqual({ credits: 100, followsLength: true, sampleSeconds: 10 });
  });

  it('calls a price flat only when every length gives it, and a length that does not quote a change', () => {
    expect(presetSamplePriceWith(stepped, steppedModel, 'rev-1', () => 168)).toEqual({ credits: 168, followsLength: false, sampleSeconds: null });
    const refusesLong = (run: PresetRunRequest) => {
      if (Number(run.settings.duration) > 10) throw new Error('too long for this model');
      return 168;
    };
    expect(presetSamplePriceWith(stepped, steppedModel, 'rev-1', refusesLong)).toMatchObject({ credits: 168, followsLength: true });
  });

  it('keeps the real catalog\'s flat and length-priced models as they are', () => {
    expect(validatePresetManifest(omni, { web: catalog }).prices.web).toEqual({ credits: 168, followsLength: false, sampleSeconds: null });
    expect(validatePresetManifest(seedance, { web: catalog }).prices.web).toEqual({ credits: 230, followsLength: true, sampleSeconds: 10 });
    expect(validatePresetManifest(motion, { web: catalog }).prices.web).toMatchObject({ followsLength: true });
  });
});

describe('validating a manifest before it is staged', () => {
  it('prices a valid manifest on each platform it names', () => {
    const result = validatePresetManifest(omni, { web: catalog });
    expect(result).toEqual({ issues: [], prices: { web: { credits: 168, followsLength: false, sampleSeconds: null } } });
    expect(validatePresetManifest(seedance, { web: catalog }).prices.web).toEqual({ credits: 230, followsLength: true, sampleSeconds: 10 });
  });

  it('refuses a prompt the gate refuses, a slot the model lacks, a handle a slot cannot take, and a missing catalog', () => {
    const result = validatePresetManifest(manifest({
      prompt: 'Make it more seductive',
      boxes: [
        { key: 'photo', kind: 'image', slot: 'startFrame', handle: null, label: 'Your photo' },
        { key: 'clip', kind: 'video', slot: 'videoReferences', handle: null, label: 'Clip', sampleSeconds: 10 },
      ],
      availability: { web: true, mobile: true },
    }), { web: catalog });
    expect(result.issues).toEqual(expect.arrayContaining([
      expect.stringContaining('prompt gate'),
      expect.stringContaining('slot startFrame'),
      expect.stringContaining('No mobile catalog'),
    ]));
    // A frame is the run's first picture by its place, and has no name.
    const framed = validatePresetManifest(manifest({
      model: { kind: 'video', id: 'seedance-2' },
      settings: { aspectRatio: '9:16', resolution: '480p', referenceMode: 'frames' },
      boxes: [{ key: 'photo', kind: 'image', slot: 'startFrame', handle: '@me', label: 'Your photo' }],
      rules: {},
    }), { web: catalog });
    expect(framed.issues).toEqual([expect.stringContaining('slot startFrame takes no @handle')]);
  });

  it('takes a clip the hidden prompt names by its handle', () => {
    const named = manifest({
      prompt: 'Replace the dancer of @clip with the person of @me.',
      boxes: (example.boxes as Record<string, unknown>[]).map((box) => (box.key === 'clip' ? { ...box, handle: '@clip' } : box)),
    });
    expect(validatePresetManifest(named, { web: catalog })).toEqual(validatePresetManifest(omni, { web: catalog }));
  });
});

describe('a live template held to a new catalog release', () => {
  const version = presetVersionFromManifest(omni);
  const models = new Set(catalog.catalog.models.map((model) => `${model.kind}:${model.id}`));
  const release = { revision: 'rev-2', models, catalogs: { web: catalog, mobile: catalog } };
  const webOnly = { web: true, mobile: false };

  it('stays live on a release that still runs it', () => {
    expect(presetReleaseProblem(version, webOnly, release)).toBeNull();
    expect(validatePresetVersion(version, ['web'], { web: catalog })).toEqual({ issues: [], prices: { web: { credits: 168, followsLength: false, sampleSeconds: null } } });
  });

  it('stops when its model left the release', () => {
    expect(presetReleaseProblem(version, webOnly, { ...release, models: new Set(['video:seedance-2']) }))
      .toBe('Model video:gemini-omni-video left catalog release rev-2.');
  });

  it('stops when the release still lists the model but its version no longer holds there', () => {
    // A release that took away the resolution this template sets: the model is there, every start refused.
    const without720 = {
      ...catalog,
      catalog: {
        ...catalog.catalog,
        models: catalog.catalog.models.map((model) => (model.id !== 'gemini-omni-video' ? model : {
          ...model,
          controls: model.controls.map((control) => (control.key !== 'resolution' || control.type !== 'choice' ? control : {
            ...control,
            options: control.options.filter((option) => option.value !== '720p'),
          })),
        })),
      },
    } as PresetValidationCatalog;
    const problem = presetReleaseProblem(version, webOnly, { ...release, catalogs: { web: without720 } });
    expect(problem).toMatch(/^Catalog release rev-2: web: the sample run does not quote/);
  });

  it('leaves it alone on a platform the release does not offer the model on: the reads leave it out there', () => {
    const noMobileModel = { ...catalog, catalog: { ...catalog.catalog, models: catalog.catalog.models.filter((model) => model.id !== 'gemini-omni-video') } };
    expect(presetReleaseProblem(version, { web: false, mobile: true }, { ...release, catalogs: { web: catalog, mobile: noMobileModel } })).toBeNull();
  });
});
