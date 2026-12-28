import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog, projectGenerationModelDescriptor } from '@/lib/generation-model-catalog';
import { parsePublishedModelDescriptor } from '@/lib/generation-model-descriptor-parser';
import { getVideoInputAffordances } from '@/lib/generation-model-affordances';
import type { VideoModelId } from '@/lib/models';
import { referenceMediaName } from '@/lib/reference-media-names';
import { descriptorBeforeReferenceHandles, REFERENCE_HANDLE_SLOTS } from './fixtures/reference-handles-2026-12-28';

/**
 * Release 2026-12-28-reference-handles (owner, 2026-12-28: "Build for all"): a prompt mentions a
 * reference clip or track by its @handle, as it mentions a picture, on every model that takes one.
 * No provider knows the handle, so the start writes the model's own name in its place
 * (reference-media-names.ts); the code that does so ships before this release is published. It
 * changes one flag on each clip and track slot and nothing else: no price, cap or provider id. That
 * each entry is the code build is generation-model-catalog-drift.test.ts's to hold.
 */

interface ManifestEntry {
  modelId: string;
  kind: 'image' | 'video' | 'motion';
  webEnabled: boolean;
  mobileEnabled: boolean;
  publicDescriptor: Record<string, unknown>;
}

interface Manifest {
  mode: string;
  release: { revision: string; basedOnRevision: string; schemaVersion: number };
  expectedModelIds: string[];
  addsModelIds?: string[];
  defaults: Record<'web' | 'mobile', Record<'image' | 'video' | 'motion', string>>;
  entries: ManifestEntry[];
}

const RELEASES = path.resolve(process.cwd(), 'config/generation-model-catalog/releases');
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(RELEASES, name), 'utf8')) as Manifest;

const manifest = read('2026-12-28-reference-handles.json');
const base = read('2026-12-28-happywan-50-pictures.json');
// Every model's row was last written by model-lists-20261225 but the two HappyWan models', which the base release changed.
const lists = read('2026-12-25-model-lists.json');
const before = (modelId: string) => [base, lists].flatMap((release) => release.entries).find((entry) => entry.modelId === modelId)!;

const modelIds = Object.keys(REFERENCE_HANDLE_SLOTS).sort();

describe('reference-handles-20261228 release', () => {
  it('chains onto the release published before it, and adds, drops and defaults nothing', () => {
    expect(manifest.release).toMatchObject({
      revision: 'reference-handles-20261228', basedOnRevision: 'happywan-50-pictures-20261228', schemaVersion: 2,
    });
    expect(base.release.revision).toBe('happywan-50-pictures-20261228');
    expect(manifest.mode).toBe('clone-active');
    expect(manifest.addsModelIds).toBeUndefined();
    expect([...manifest.expectedModelIds].sort()).toEqual([...base.expectedModelIds, ...(base.addsModelIds ?? [])].sort());
    expect(manifest.defaults).toEqual(base.defaults);
  });

  it('carries every model that takes a reference clip or track, Kling 3.0 apart', () => {
    // Kling 3.0's clips are named elements already, a slot of their own.
    const takers = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2, includeUnavailable: true }).models
      .filter((model) => (model.inputModes ?? []).some((mode) => mode.slots.some((slot) => (
        slot.key === 'videoReferences' || slot.key === 'audioReferences'
      ))))
      .map((model) => model.id)
      .sort();
    expect(takers).toEqual(modelIds);
    expect(manifest.entries.map((entry) => entry.modelId).sort()).toEqual(modelIds);
  });

  it.each(modelIds)("%s differs from production's entry by the names of its clips and tracks alone", (modelId) => {
    const released = manifest.entries.find((entry) => entry.modelId === modelId)!;
    expect({ ...released, publicDescriptor: descriptorBeforeReferenceHandles(released.publicDescriptor as never) })
      .toEqual(before(modelId));
  });

  it.each(modelIds)('%s reads back from the store taking the names the start has words for', (modelId) => {
    const released = manifest.entries.find((entry) => entry.modelId === modelId)!;
    const published = projectGenerationModelDescriptor(parsePublishedModelDescriptor(
      released.publicDescriptor,
      modelId,
      manifest.release.schemaVersion,
      { web: released.webEnabled, mobile: released.mobileEnabled },
    ), 2);
    const { referenceVideos, referenceAudios } = getVideoInputAffordances(published, modelId as VideoModelId, { referenceMode: 'elements' });
    const slots = REFERENCE_HANDLE_SLOTS[modelId];
    expect(referenceVideos.takesNames).toBe(slots.includes('videoReferences'));
    expect(referenceAudios.takesNames).toBe(slots.includes('audioReferences'));
    if (referenceVideos.takesNames) expect(referenceMediaName(modelId, 'video', referenceVideos.max)).toBeTruthy();
    if (referenceAudios.takesNames) expect(referenceMediaName(modelId, 'audio', referenceAudios.max)).toBeTruthy();
  });
});
