// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { LAYOUT_KIT_IDS } from '@/lib/layout-doc-limits';
import { LAYOUT_ONWARD_SETS } from '@/lib/layout-set-onward';
import { layoutSetPlaces, layoutSetWords } from '@/lib/layout-set-places';
import { isLayoutStage } from '@/lib/layout-stages';

import { measureSet } from './layout-set-measure';

// What stands in a set is known only to the code that draws it. The server draws nothing where an
// agent asks, so it reads two tables, and this holds them to the drawn sets. When a set changes, or a
// new one comes, look at what it says and write the tables again:
//   npx vitest run src/__tests__/layout-set-places.test.ts -u

const sets = [...LAYOUT_KIT_IDS].filter((id) => !isLayoutStage(id));
const table = (rows: Record<string, unknown>): string => `{\n${Object.entries(rows).map(([id, row]) => `  ${JSON.stringify(id)}: ${JSON.stringify(row)}`).join(',\n')}\n}\n`;

describe('what stands in every set', () => {
  it('is what the studio draws', async () => {
    const measured = Object.fromEntries(sets.map((id) => [id, measureSet(id)] as const).filter(([, set]) => set));
    const raised = Object.entries(measured).filter(([, set]) => set!.floors.length > 1);
    await expect(table(Object.fromEntries(raised.map(([id, set]) => [id, set!.floors.slice(1)])))).toMatchFileSnapshot('../lib/layout-set-levels.json');
    await expect(table(Object.fromEntries(Object.entries(measured).map(([id, set]) => {
      const { sides, blocks, called, people, cameras } = set!;
      return [id, { sides, blocks, ...(called ? { called } : {}), people, cameras }];
    })))).toMatchFileSnapshot('../lib/layout-set-places.json');
  });

  it('is told of all but the sky, in a few hundred characters each', () => {
    expect(sets.filter((id) => !layoutSetPlaces(id))).toEqual(['env.sky']);
    for (const id of sets.filter((one) => one !== 'env.sky')) expect(layoutSetWords(id)!.length, id).toBeLessThan(id === 'env.home' ? 1250 : 850);
  });

  it('says of a stage how high it is, and of a street how far it goes on', () => {
    expect(layoutSetWords('env.stage')).toContain('1 m up at x -6 to 6, z -1 to 7');
    expect(layoutSetWords('env.downtown')).toContain('0.2 m up at x -8.5 to -4.5');
    for (const [id, { goesOnM }] of Object.entries(LAYOUT_ONWARD_SETS)) expect(layoutSetWords(id), id).toContain(`goes on to z -${goesOnM} and ${goesOnM}`);
    expect(layoutSetWords('env.parkingLot')).toContain('Past the floor there is nothing');
  });
});
