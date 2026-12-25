// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { landedBlows } from '@/lib/layout-effects-blows';
import { buildLayoutHandoff } from '@/lib/layout-handoff';
import { layoutHandoffModel } from '@/lib/layout-handoff-model';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';

import saved from './fixtures/layout-fight-older-before-stoop.json';

// A fight of a man and an older person, staged and stored before an older person stooped ahead
// (2026-12-25), with what the code of that day said of it. Its blows were aimed for a back that
// leaned the other way: nobody changed them since, so nobody may be told that they miss.
const doc = saved.doc as unknown as LayoutDoc;
const MUSE = layoutHandoffModel(buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models.find((model) => model.id === 'muse-video-2.0')!)!;
/** Whatever joins a blow and what comes of it: that is the prompt's wording, not how the fight reads. */
const blows = (action?: string) => action?.replace(/, and (?=the )/gu, '; ');
const misses = (of: LayoutDoc) => buildLayoutShotReport(of, 'sh1').problems.filter((problem) => problem.kind === 'blow_misses');

describe('a fight with an older person, saved before they stooped ahead', () => {
  it('reads as it did, in the report and in the prompt', () => {
    expect(buildLayoutShotReport(doc, 'sh1').problems.map((problem) => problem.message)).toEqual(saved.problems);
    // Each blow by its own words, in the same order: how many of them a long prompt has room for is not how the fight reads.
    const told = blows(buildLayoutHandoff(doc, 'sh1', { ...MUSE, wordsFor: () => ({ fewest: 1, most: 5000 }) }).parts.action)!;
    const places = blows(saved.action)!.split(/(?<=\.) (?=\d)/u).map((words) => told.indexOf(words));
    expect(places.length).toBeGreaterThan(1);
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it('takes an effect on each blow that the report has land, and keeps it there', () => {
    const { hits } = buildLayoutShotReport(doc, 'sh1');
    const landed = hits.filter((hit) => hit.outcome !== 'dodged' && hit.outcome !== 'ducked');
    expect(landed.length).toBeGreaterThan(1);
    expect(landedBlows(doc.scenes[0]!).map((blow) => [blow.by, blow.on, blow.move])).toEqual(landed.map((hit) => [hit.by, hit.on, hit.move]));
  });

  it('is still told of a blow that no longer reaches, once somebody is moved', () => {
    const [a] = doc.scenes[0]!.blocking[0]!.tracks;
    const hit = a!.marks.find((mark) => (mark as { hit?: object }).hit)!;
    const moved = applyLayoutOps(doc, [{ op: 'update_mark', shotId: 'sh1', entityId: a!.entityId, markId: hit.id, x: hit.position.x + 1.5 }]);
    if (!moved.ok) throw new Error(JSON.stringify(moved.errors));
    expect(misses(moved.doc)).not.toEqual([]);
  });
});
