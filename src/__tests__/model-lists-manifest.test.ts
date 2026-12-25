import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildListedGenerationModelCatalog } from '@/lib/model-list-order';
import { emitManifest } from '../../scripts/ops/emit-generation-model-catalog-entries';

/**
 * Release 2026-12-25-model-lists: the order, words and lines of the model lists (owner,
 * 2026-12-25), on every model a platform offers. It re-publishes 65 models, prices and provider
 * settings with them, so it is held to the entries each model already had: only a model's place,
 * word and line may differ.
 */

type Entry = Record<string, unknown> & { modelId: string; publicDescriptor: Record<string, unknown> };
type Manifest = {
  release: { revision: string; basedOnRevision: string; changeNote: string };
  expectedModelIds: string[];
  addsModelIds?: string[];
  defaults: Record<'web' | 'mobile', Record<string, string>>;
  entries: Entry[];
};

const RELEASES = path.resolve(process.cwd(), 'config/generation-model-catalog/releases');
const FILE = '2026-12-25-model-lists.json';
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(RELEASES, file), 'utf8')) as Manifest;
const manifest = read(FILE);
const base = read('2026-12-25-muse-magi-mobile.json');

/** Each model's newest entry in the releases this one is based on, from its base back to the first. */
const before = (() => {
  const releases = fs.readdirSync(RELEASES).filter((file) => file.endsWith('.json') && file !== FILE).map(read);
  const byRevision = new Map(releases.map((release) => [release.release.revision, release]));
  const newest = new Map<string, Entry>();
  for (let next = byRevision.get(manifest.release.basedOnRevision); next; next = byRevision.get(next.release.basedOnRevision)) {
    for (const entry of next.entries) if (!newest.has(entry.modelId)) newest.set(entry.modelId, entry);
  }
  return newest;
})();

const listed = buildListedGenerationModelCatalog({ platform: 'web', schemaVersion: 2 });

describe('the model lists release', () => {
  it('is based on the release that was live when it was made, and adds and removes no model', () => {
    expect(manifest.release).toMatchObject({
      revision: 'model-lists-20261225', basedOnRevision: 'muse-magi-mobile-20261225',
    });
    expect(manifest.expectedModelIds).toEqual([...base.expectedModelIds].sort());
    expect(manifest.addsModelIds).toBeUndefined();
    expect(manifest.defaults).toEqual(base.defaults);
  });

  it('carries every model a platform offers, once', () => {
    expect(manifest.entries.map(({ modelId }) => modelId).sort()).toEqual(listed.models.map(({ id }) => id).sort());
  });

  it('is what the emitter builds from the lists', () => {
    expect(manifest).toEqual(JSON.parse(JSON.stringify(emitManifest({
      models: manifest.entries.map(({ modelId }) => modelId),
      revision: manifest.release.revision,
      basedOn: manifest.release.basedOnRevision,
      changeNote: manifest.release.changeNote,
    }))));
  });

  it.each(manifest.entries.map((entry) => [entry.modelId, entry] as const))(
    '%s: moves its place, word and line, and nothing else it had',
    (modelId, entry) => {
      const had = before.get(modelId)!;
      const withoutListing = ({ publicDescriptor, ...rest }: Entry) => ({
        ...rest,
        publicDescriptor: { ...publicDescriptor, sortOrder: null, badge: null, recommended: null, description: null },
      });
      expect(withoutListing(entry)).toEqual(withoutListing(had));
      const { sortOrder, badge, recommended, description } = listed.models.find(({ id }) => id === modelId)!;
      expect(entry.publicDescriptor).toMatchObject({ sortOrder, badge, recommended, description });
    },
  );
});
