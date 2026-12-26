// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import { LAYOUT_ASSET_IDS, LAYOUT_KIT_IDS } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';

/** What an id nobody has is refused with, as an asset or as a set. */
const refusal = (op: object): string => {
  const result = applyLayoutOps(createLayoutDoc(), [op]);
  if (result.ok) throw new Error('it was applied');
  return result.errors[0]!.message;
};
const asset = (assetId: string) => refusal({ op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId, x: 0, z: 0 });
const set = (kit: string) => refusal({ op: 'set_environment', sceneId: 'sc1', kit });

describe('an id nobody has', () => {
  it.each(['phone', 'props.phone', 'prop.*phone', 'Prop.Phone', 'prop.phones'])('is said back with the one it was meant for: %s', (id) => {
    expect(asset(id)).toBe(`${JSON.stringify(id)} is not an asset id; did you mean "prop.phone"?`);
  });

  it('is said back with a few like it, or with none', () => {
    const near = [...asset('chair').matchAll(/"([^"]+)"/gu)].map((match) => match[1]!).slice(1);
    expect(near.length).toBeGreaterThan(0);
    expect(near.length).toBeLessThanOrEqual(4);
    for (const id of near) expect(LAYOUT_ASSET_IDS.has(id), id).toBe(true);
    expect(set('houseInterior')).toBe('"houseInterior" is not the id of a set; did you mean "env.houseInterior"?');
    for (const id of ['...', 'zzqx', 'prop.☎']) expect(asset(id)).toBe(`${JSON.stringify(id)} is not an asset id, and none is like it (use one from the catalogue)`);
    expect(asset('x'.repeat(5_000)).length).toBeLessThan(200);
  });

  it('is not taken for another kind of thing, or for a word that only holds it', () => {
    for (const id of ['car', 'kid', 'box', 'street']) for (const [near] of asset(id).matchAll(/"(?:prop|vehicle|person|animal|nature)\.[^"]+"/gu)) expect(near!.replace(/([a-z])([A-Z])/gu, '$1 $2').toLowerCase().split(/[^a-z]+/u), id).toContain(id);
    for (const word of ['shoppingCart', 'kiddiePool', 'tree"']) for (const id of ['car', 'kid', 'street']) expect(asset(id)).not.toContain(word);
    expect(asset('office')).toBe('"office" is not an asset id: "env.office" is a set, which set_environment takes');
    // The inside of a car is no answer to somebody who wants a car; asked for as a set, it is.
    expect(asset('car')).not.toContain('env.');
    expect(asset('interior')).toContain('are sets');
    expect(set('car')).toContain('env.carInterior');
    for (const id of ['bus', 'boat', 'plane', 'house']) expect(asset(id), id).not.toMatch(/Interior|Cabin/u);
    expect(asset('carInterior')).toContain('env.carInterior');
    // Another word of a set's name asks for the set.
    expect(asset('city')).toBe('"city" is not an asset id: "env.cityStreet" is a set, which set_environment takes');
    expect(asset('subway')).toBe('"subway" is not an asset id: "env.subwayPlatform" is a set, which set_environment takes');
    // Whatever is offered can be placed.
    for (const kit of LAYOUT_KIT_IDS) for (const [, id] of asset(kit.split('.').at(-1)!).split('did you mean')[1]?.matchAll(/"([^"]+)"/gu) ?? []) expect(LAYOUT_KIT_IDS.has(id!), kit).toBe(false);
  });

  it('is sent to the operation that makes it, for a crowd and a built thing, and never to a stand-in that is offered no more', () => {
    expect(asset('prop.crowd.people')).toBe('"prop.crowd.people" is not an asset id: a crowd is made with add_crowd');
    expect(asset('people')).toContain('a crowd is made with add_crowd');
    expect(asset('object')).toContain('a built thing is made with build_object');
    expect([asset('crowd.people'), asset('prim.object')]).toEqual(['a crowd is made with add_crowd', 'a built thing is made with build_object']);
    expect(asset('horse')).toBe('"horse" is not an asset id; did you mean "animal.ridingHorse"?');
    expect(asset('prop.helicopters')).toBe('"prop.helicopters" is not an asset id; did you mean "vehicle.helicopter"?');
    expect(set('openground')).not.toContain('prop.');
    // One in a layout or a script from before is taken as it was.
    expect(applyLayoutOps(createLayoutDoc(), [{ op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: 'animal.horse', x: 0, z: 0 }]).ok).toBe(true);
  });

  it('is never one there is', () => {
    for (const id of LAYOUT_KIT_IDS) expect(asset(id)).toBe('environment kits are set with set_environment');
  });
});
