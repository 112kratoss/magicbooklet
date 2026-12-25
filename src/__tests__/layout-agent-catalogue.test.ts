// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  LAYOUT_CATALOGUE_KINDS,
  describeLayoutOperations,
  layoutCatalogueOverview,
  searchLayoutCatalogue,
} from '@/lib/layout-agent-catalogue';
import { isLayoutStage } from '@/lib/layout-stages';
import { createLayoutDoc } from '@/lib/layout-doc';
import { LAYOUT_ASSET_IDS, LAYOUT_CAMERA_MOVE_IDS, LAYOUT_KIT_IDS } from '@/lib/layout-doc-limits';
import { LAYOUT_RETIRED_ASSETS } from '@/lib/layout-creatures';
import { LAYOUT_OPS, LAYOUT_OP_DOCS, LAYOUT_OP_NAMES } from '@/lib/layout-op-schemas';
import { applyLayoutOps } from '@/lib/layout-ops';
import { choreoEndings, choreoStyles } from '@/vendor/blockout/engine/choreography';

// What an agent can name in an operation, given to it a little at a time: the whole catalogue is
// four hundred and fifty names, and the operations' schemas are 18 KB, which nobody should carry
// through a conversation that never opens a layout.

const all = (kind: (typeof LAYOUT_CATALOGUE_KINDS)[number]) => searchLayoutCatalogue({ kind, limit: 1000, offset: 0 }).items;

describe('what a layout can hold, as an agent looks it up', () => {
  it('offers every asset the operations accept, once, in the groups the studio uses', () => {
    const placed = (['people', 'animals', 'vehicles', 'furniture', 'props', 'shapes'] as const).flatMap((kind) => all(kind).map((item) => item.id));
    const sets = all('sets').map((item) => item.id);
    // A built thing is made part by part (`build_object`), never placed from a list.
    const notOffered = ['prim.object', ...Object.keys(LAYOUT_RETIRED_ASSETS)];
    expect(new Set([...placed, ...sets, ...notOffered])).toEqual(LAYOUT_ASSET_IDS);
    expect(placed.length + sets.length).toBe(LAYOUT_ASSET_IDS.size - notOffered.length);
    expect(new Set([...sets, ...notOffered.filter((id) => LAYOUT_KIT_IDS.has(id))])).toEqual(LAYOUT_KIT_IDS);
    expect(new Set(all('camera_moves').map((item) => item.id))).toEqual(LAYOUT_CAMERA_MOVE_IDS);
    expect(all('people')[0]).toEqual({ kind: 'people', id: 'person.man', name: 'Man', height_m: 1.78 });
  });

  it('still takes the two houses it offers no more, from whoever learnt their names', () => {
    for (const kit of ['env.houseInterior', 'env.houseFull']) {
      const chosen = applyLayoutOps(createLayoutDoc(), [{ op: 'set_environment', sceneId: 'sc1', kit }]);
      expect(chosen.ok && chosen.doc.scenes[0]!.entities.map(({ assetId }) => assetId), kit).toEqual([kit]);
    }
  });

  it('gives every set the size of its floor, and a street its road', () => {
    const sets = Object.fromEntries(all('sets').map((item) => [item.id, item]));
    expect(sets['env.cityStreet']).toEqual({
      kind: 'sets',
      id: 'env.cityStreet',
      name: 'City street',
      floor_m: { x: [-15, 15], z: [-15, 15] },
      road: { runs_along: 'z', centre_x: 0, width_m: 8 },
    });
    expect(sets['env.alley']).toEqual({ kind: 'sets', id: 'env.alley', name: 'Alley', floor_m: { x: [-2.5, 2.5], z: [-10, 10] } });
    expect(sets['env.sky']!.floor_m).toBeNull();
// A stage is as large as its layout makes it, so it says what it takes instead.
    for (const item of all('sets')) expect(item, item.id).toHaveProperty(isLayoutStage(item.id) ? 'takes' : 'floor_m');
  });

  it('finds by every word of the search, in a kind or across all of them, and pages', () => {
    const cars = searchLayoutCatalogue({ kind: 'vehicles', search: 'SEDAN', limit: 10, offset: 0 });
    expect(cars.items.map((item) => item.id)).toEqual(['vehicle.sedan']);
    const push = searchLayoutCatalogue({ search: 'push in', limit: 50, offset: 0 });
    expect(push.items.length).toBeGreaterThan(0);
    expect(push.items.some((item) => item.kind === 'camera_moves')).toBe(true);
    expect(searchLayoutCatalogue({ search: 'zeppelin', limit: 10, offset: 0 })).toEqual({ items: [], total: 0, nextOffset: null });

    const first = searchLayoutCatalogue({ kind: 'motions', limit: 100, offset: 0 });
    const second = searchLayoutCatalogue({ kind: 'motions', limit: 100, offset: first.nextOffset! });
    expect(first.items).toHaveLength(100);
    expect(second.nextOffset).toBeNull();
    expect(new Set([...first.items, ...second.items].map((item) => item.id)).size).toBe(first.total);
  });

  it('says in the overview how much there is of each kind, and the short lists whole', () => {
    const overview = layoutCatalogueOverview();
    expect(overview.counts.motions).toBe(all('motions').length);
    expect(Object.keys(overview.counts)).toEqual([...LAYOUT_CATALOGUE_KINDS]);
    expect(overview.words.gaits).toContain('walk');
    expect(overview.words.rigs).toContain('carMount');
    expect(overview.framing.sizes).toMatchObject({ MS: 'Medium', CU: 'Close-Up' });
    // The angles and heights are read off the operation's own schema.
    expect(overview.framing.angles).toContain('over_shoulder');
    expect(overview.framing.heights).toEqual(['eye', 'low', 'high']);
    for (const kind of ['dance', 'fight', 'chase'] as const) {
      expect(overview.routines[kind]).toMatchObject({ styles: choreoStyles(kind).map((s) => s.id), endings: choreoEndings(kind).map((e) => e.id) });
    }
    expect(JSON.stringify(overview).length).toBeLessThan(3_000);
  });
});

describe('the operations, as an agent reads them', () => {
  it('lists every operation with its one line', () => {
    expect(all('operations')).toEqual(LAYOUT_OP_NAMES.map((name) => ({ kind: 'operations', id: name, name, does: LAYOUT_OP_DOCS[name] })));
  });

  it('gives the fields of the ones asked for from the schemas the server parses with', () => {
    const [mark] = describeLayoutOperations(['add_mark']);
    expect(mark).toMatchObject({ op: 'add_mark', does: LAYOUT_OP_DOCS.add_mark, required: ['shotId', 'entityId', 'mark'] });
    const fields = mark!.fields as Record<string, { properties?: Record<string, unknown>; required?: string[] }>;
    expect(Object.keys(fields)).toEqual(['shotId', 'entityId', 'mark']);
    expect(fields.mark!.required).toEqual(['time', 'x', 'z']);
    for (const described of describeLayoutOperations(LAYOUT_OP_NAMES)) {
      expect(new Set(['op', ...Object.keys(described.fields)]), described.op).toEqual(new Set(Object.keys(LAYOUT_OPS[described.op].shape)));
      expect(JSON.stringify(described).length, described.op).toBeLessThan(2_600);
    }
  });

  it('says what a plain schema cannot: where an id comes from, and which fields exclude each other', () => {
    const notes = Object.fromEntries(describeLayoutOperations(LAYOUT_OP_NAMES).map((op) => [op.op, op.notes?.join(' ') ?? '']));
    expect(notes.add_entity).toMatch(/people, animals, vehicles, furniture, props or shapes/);
    expect(notes.set_environment).toMatch(/sets/);
    expect(notes.apply_motion_preset).toMatch(/motions/);
    expect(notes.apply_action_preset).toMatch(/actions/);
    expect(notes.apply_camera_move).toMatch(/camera_moves/);
    for (const op of ['set_camera', 'add_camera_mark', 'set_camera_marks']) expect(notes[op], op).toMatch(/either lookAt or both panDeg and tiltDeg/);
    expect(notes.update_camera_mark).toMatch(/not both/);
    // The words of a gait are a person's: what a vehicle takes is said where the field is.
    for (const described of describeLayoutOperations(['add_mark', 'update_mark', 'set_marks'])) {
      expect(JSON.stringify(described.fields), described.op).toMatch(/person or an animal.*Leave it out for a vehicle or any other thing/u);
    }
    // A list read and sent back would drop what the operation has no field for, or was not sent.
    expect(notes.set_marks).toMatch(/replaces the whole list.*goes back to its default.*a pose is lost.*update_mark, shift_marks .*move_entity/u);
    expect(notes.set_camera_marks).toMatch(/replaces the whole list.*goes back to its default.*without focalLengthMm keeps the lens of the key before it.*update_camera_mark/u);
  });
});

describe('the axes, as the engine has them', () => {
  // Said to agents in words (LAYOUT_AXES_WORDS); upstream's own notes to agents have the turn backwards.
  it('turns counter-clockwise seen from above: heading 90 faces -X, and a person walking to -X ends at 90', () => {
    const result = applyLayoutOps(createLayoutDoc(), [
      { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: 'person.man', x: 0, z: 0, headingDeg: 90 },
    ]);
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    const heading = result.doc.scenes[0]!.entities[0]!.transform.rotationY;
    // The engine's forward for a yaw: (-sin, -cos) in x and z.
    expect(-Math.sin(heading)).toBeCloseTo(-1, 9);
    expect(-Math.cos(heading)).toBeCloseTo(0, 9);
  });
});
