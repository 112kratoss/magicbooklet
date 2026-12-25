import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * Release 2026-12-25-model-lists: the order, words and lines of the model lists (owner,
 * 2026-12-25). It re-publishes every model on offer, prices and provider settings with them, so
 * each entry is held to the one the model had before: only its place, word and line may differ.
 * That the newest entry of every model is the code build, its place in the lists included, is
 * generation-model-catalog-drift.test.ts's to hold, through the releases after this one too.
 */

type Entry = Record<string, unknown> & {
  modelId: string;
  webEnabled: boolean;
  mobileEnabled: boolean;
  publicDescriptor: Record<string, unknown>;
};
type Manifest = {
  release: { revision: string; basedOnRevision: string };
  expectedModelIds: string[];
  addsModelIds?: string[];
  defaults: Record<'web' | 'mobile', Record<string, string>>;
  entries: Entry[];
};

const RELEASES = path.resolve(process.cwd(), 'config/generation-model-catalog/releases');
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(RELEASES, file), 'utf8')) as Manifest;
const manifest = read('2026-12-25-model-lists.json');
const base = read('2026-12-25-muse-magi-mobile.json');

/** Each model's newest entry in the releases this one is based on, from its base back to the first. */
const before = (() => {
  const releases = fs.readdirSync(RELEASES).filter((file) => file.endsWith('.json')).map(read);
  const byRevision = new Map(releases.map((release) => [release.release.revision, release]));
  const newest = new Map<string, Entry>();
  for (let next = byRevision.get(manifest.release.basedOnRevision); next; next = byRevision.get(next.release.basedOnRevision)) {
    for (const entry of next.entries) if (!newest.has(entry.modelId)) newest.set(entry.modelId, entry);
  }
  return newest;
})();

const withoutListing = ({ publicDescriptor, ...rest }: Entry) => ({
  ...rest,
  publicDescriptor: { ...publicDescriptor, sortOrder: null, badge: null, recommended: null, description: null },
});

describe('the model lists release', () => {
  it('is based on the release that was live when it was made, and adds and removes no model', () => {
    expect(manifest.release).toMatchObject({
      revision: 'model-lists-20261225', basedOnRevision: 'muse-magi-mobile-20261225',
    });
    expect(manifest.expectedModelIds).toEqual([...base.expectedModelIds].sort());
    expect(manifest.addsModelIds).toBeUndefined();
    expect(manifest.defaults).toEqual(base.defaults);
  });

  it('carries every model the release before it offered on a platform, once', () => {
    const offered = base.expectedModelIds.filter((id) => before.get(id)!.webEnabled || before.get(id)!.mobileEnabled);
    expect(offered).toHaveLength(65);
    expect(manifest.entries.map(({ modelId }) => modelId).sort()).toEqual([...offered].sort());
  });

  it.each(manifest.entries.map((entry) => [entry.modelId, entry] as const))(
    '%s: moves its place, word and line, and nothing else it had',
    (modelId, entry) => {
      expect(withoutListing(entry)).toEqual(withoutListing(before.get(modelId)!));
      expect(entry.publicDescriptor.sortOrder).toEqual(expect.any(Number));
      expect(entry.publicDescriptor.description).toEqual(expect.any(String));
    },
  );

  it('starts each tool on its default and carries New on at most four models', () => {
    const listed = manifest.entries.map(({ publicDescriptor }) => publicDescriptor);
    for (const kind of ['image', 'video', 'motion']) {
      const first = listed.filter((model) => model.kind === kind)
        .reduce((lowest, model) => (Number(model.sortOrder) < Number(lowest.sortOrder) ? model : lowest));
      expect(first).toMatchObject({ id: manifest.defaults.web[kind], sortOrder: 0, badge: 'Start here', recommended: true });
    }
    expect(listed.filter(({ badge }) => badge === 'New').map(({ id }) => id).sort()).toEqual(['ideogram-4.6-dev', 'magi-2', 'seedance-2-6-flash']);
  });
});
