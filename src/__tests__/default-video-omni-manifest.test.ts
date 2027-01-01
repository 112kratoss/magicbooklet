import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog, quoteGenerationModel } from '@/lib/generation-model-catalog';
import type { GenerationModelOperationalConfig } from '@/lib/generation-model-runtime';

/**
 * Release 2026-12-30-default-video-omni: Gemini Omni 1.2 Flash is the default video model on web and
 * mobile, in place of Seedance 2 Mini: the owner asked for a model with fewer restrictions under 25
 * credits (2026-12-25). It opens on 360p for 5 s with sound, 20 credits. At the 6 s it was published with, 24, an
 * Enhance pressed first left a new account's 25 short of the run.
 *
 * The release moves three places in the list, one word and one line, and the length Omni opens on. No
 * price, choice, input or provider setting changes, so each entry is held to the one its model had before. That the newest
 * entry of every model is the code build is generation-model-catalog-drift.test.ts's to hold.
 */

type Entry = Record<string, unknown> & {
  modelId: string;
  kind: 'video';
  webEnabled: boolean;
  mobileEnabled: boolean;
  publicDescriptor: Record<string, unknown> & { controls: Array<{ key: string; defaultValue: string | number | boolean }> };
};
type Manifest = {
  mode: string;
  release: { revision: string; basedOnRevision: string };
  expectedModelIds: string[];
  addsModelIds?: string[];
  defaults: Record<'web' | 'mobile', Record<string, string>>;
  entries: Entry[];
};

const RELEASES = path.resolve(process.cwd(), 'config/generation-model-catalog/releases');
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(RELEASES, file), 'utf8')) as Manifest;
const manifest = read('2026-12-30-default-video-omni.json');
const base = read('2026-12-28-reference-handles.json');

/** Each model's newest entry in the releases this one is based on. */
const before = (() => {
  const byRevision = new Map(fs.readdirSync(RELEASES).filter((file) => file.endsWith('.json')).map(read)
    .map((release) => [release.release.revision, release]));
  const newest = new Map<string, Entry>();
  for (let next = byRevision.get(manifest.release.basedOnRevision); next; next = byRevision.get(next.release.basedOnRevision)) {
    for (const entry of next.entries) if (!newest.has(entry.modelId)) newest.set(entry.modelId, entry);
  }
  return newest;
})();

const entry = (modelId: string) => manifest.entries.find((candidate) => candidate.modelId === modelId)!;
const listing = ({ publicDescriptor: { sortOrder, badge, recommended, description } }: Entry) => ({ sortOrder, badge, recommended, description });
const withoutListing = ({ publicDescriptor, ...rest }: Entry) => ({
  ...rest,
  publicDescriptor: { ...publicDescriptor, sortOrder: null, badge: null, recommended: null, description: null },
});

describe('the default video release', () => {
  it('is based on the release that was live when it was made, and adds and removes no model', () => {
    expect(manifest.mode).toBe('clone-active');
    expect(manifest.release).toMatchObject({
      revision: 'default-video-omni-20261230', basedOnRevision: 'reference-handles-20261228',
    });
    expect(manifest.expectedModelIds).toEqual([...base.expectedModelIds].sort());
    expect(manifest.addsModelIds).toBeUndefined();
  });

  it('makes Gemini Omni 1.2 Flash the default video on both platforms, and changes no other default', () => {
    for (const platform of ['web', 'mobile'] as const) {
      expect(base.defaults[platform].video).toBe('seedance-2-mini');
      expect(manifest.defaults[platform]).toEqual({ ...base.defaults[platform], video: 'gemini-omni-1.2-flash' });
    }
  });

  it('moves the place to start, opens Omni a second shorter, and leaves every price and choice as it was', () => {
    expect(manifest.entries.map((candidate) => [candidate.modelId, listing(candidate)])).toEqual([
      ['gemini-omni-1.2-flash', { sortOrder: 0, badge: 'Start here', recommended: true, description: 'With sound, 3 to 15 s, up to 4K' }],
      ['pixverse-v7', { sortOrder: 40, badge: 'Up to 60 s', recommended: true, description: 'Longest clips, up to 2K' }],
      ['seedance-2-mini', { sortOrder: 19940, badge: null, recommended: false, description: 'Quick clips at a low price' }],
    ]);
    const omniBefore = before.get('gemini-omni-1.2-flash')!;
    const lengthBefore = omniBefore.publicDescriptor.controls.find((control) => control.key === 'duration')!;
    expect(lengthBefore.defaultValue).toBe(6);
    lengthBefore.defaultValue = 5;
    for (const candidate of manifest.entries) {
      expect(withoutListing(candidate), candidate.modelId).toEqual(withoutListing(before.get(candidate.modelId)!));
      expect([candidate.webEnabled, candidate.mobileEnabled], candidate.modelId).toEqual([true, true]);
    }
  });

  it('opens on 360p for 5 s, 20 credits by the release\'s own prices', () => {
    const omni = entry('gemini-omni-1.2-flash');
    const settings = Object.fromEntries(omni.publicDescriptor.controls.map((control) => [control.key, control.defaultValue]));
    expect(settings).toEqual({ aspectRatio: '16:9', resolution: '360p', duration: 5, referenceMode: 'frames' });
    const operations = new Map([[omni.modelId, omni as unknown as GenerationModelOperationalConfig]]);
    const catalog = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 });
    expect(quoteGenerationModel({ modelId: omni.modelId, kind: 'video', settings } as never, { catalog, operations }).costCredits).toBe(20);
  });
});
