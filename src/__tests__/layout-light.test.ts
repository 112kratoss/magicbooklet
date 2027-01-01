// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { viewLayout } from '@/lib/layout-agent-view';
import { createLayoutDoc, serializeLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { buildLayoutHandoff } from '@/lib/layout-handoff';
import { layoutHandoffModel } from '@/lib/layout-handoff-model';
import { LAYOUT_LIGHT_SIDES, headingOfSide, lampPosition, lightColourWord, sideOfHeading, sunAzimuthFromHeading, sunHeadingDeg } from '@/lib/layout-light';
import { createLampRig } from '@/lib/layout-light-view';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport, renderLayoutShot } from '@/lib/layout-shot-report';

/** June looks at a camera three metres away, which looks along -Z. */
const CLOSE: unknown[] = [
  { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 0, z: 0, headingDeg: 180, label: 'JUNE' },
  { op: 'add_entity', sceneId: 'sc1', entityId: 'taxi', assetId: 'vehicle.sedan', x: 6, z: -4, headingDeg: 90, label: 'TAXI', color: '#e5484d' },
  { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 2, panDeg: 0, tiltDeg: 0, focalLengthMm: 85 } },
];
const NIGHT = { op: 'set_environment', sceneId: 'sc1', lighting: 'night' };
const light = (fields: Record<string, unknown>) => ({ op: 'set_light', sceneId: 'sc1', ...fields });
const apply = (ops: unknown[], from: LayoutDoc = createLayoutDoc()) => applyLayoutOps(from, ops);
const build = (...ops: unknown[]): LayoutDoc => {
  const result = apply([...CLOSE, ...ops]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const refusal = (...ops: unknown[]): string => {
  const result = apply([...CLOSE, ...ops]);
  expect(result.ok).toBe(false);
  return result.ok ? '' : JSON.stringify(result.errors);
};
const reportOf = (doc: LayoutDoc) => buildLayoutShotReport(doc, 'sh1');
const MUSE = layoutHandoffModel(buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models.find((model) => model.id === 'muse-video-2.0')!)!;
const lightPart = (doc: LayoutDoc) => buildLayoutHandoff(doc, 'sh1', MUSE).parts.light;

describe('where the main light stands', () => {
  it('turns a heading into the stored direction and back, for every heading', () => {
    for (let heading = -179; heading <= 180; heading += 7) {
      const azimuth = sunAzimuthFromHeading(heading);
      expect(sunHeadingDeg({ lighting: 'day', sunAzimuth: azimuth, sunElevation: 0.5, fog: 0 })).toBeCloseTo(heading, 5);
      // The renderer puts the sun at (cos, sin) of the azimuth; heading 0 is -Z and 90 is -X.
      expect(Math.cos(azimuth)).toBeCloseTo(-Math.sin((heading * Math.PI) / 180), 6);
      expect(Math.sin(azimuth)).toBeCloseTo(-Math.cos((heading * Math.PI) / 180), 6);
    }
  });

  it('knows a side again from the heading it gives, whichever way the camera looks', () => {
    for (const pan of [-3, -1, 0, 0.7, 2.5]) for (const side of LAYOUT_LIGHT_SIDES) expect(sideOfHeading(headingOfSide(side, pan), pan)).toBe(side);
  });

  it('is a side of the shot\'s picture, or a heading', () => {
    // The camera looks along -Z: behind the subjects is heading 0, the left of the picture is -X.
    expect(sunHeadingDeg(build(light({ from: { shotId: 'sh1', side: 'back' } })).scenes[0]!.environment)).toBeCloseTo(0, 4);
    expect(sunHeadingDeg(build(light({ from: { shotId: 'sh1', side: 'left' } })).scenes[0]!.environment)).toBeCloseTo(90, 4);
    expect(sunHeadingDeg(build(light({ from: { headingDeg: -90 } })).scenes[0]!.environment)).toBeCloseTo(-90, 4);
  });

  it('refuses two directions at once, and a shot that is not there, by the field\'s name', () => {
    expect(refusal(light({ from: { shotId: 'sh1', side: 'back', headingDeg: 0 } }))).toMatch(/from/u);
    expect(refusal(light({}))).toMatch(/nothing to change/u);
    expect(refusal(light({ from: { shotId: 'sh9', side: 'back' } }))).toMatch(/from\.shotId/u);
  });
});

describe('lamps', () => {
  const door = { lampId: 'door', x: 1, y: 2.4, z: 1, color: '#ffb15a', level: 0.8 };

  it('are added and changed by their ids, only the ones sent', () => {
    const doc = build(light({ lamps: [door, { lampId: 'sign', x: -3, y: 3, z: -2 }] }), light({ lamps: [{ lampId: 'door', level: 0.2 }] }));
    expect(doc.scenes[0]!.environment.lamps).toEqual([
      { id: 'door', x: 1, y: 2.4, z: 1, color: '#ffb15a', level: 0.2 },
      { id: 'sign', x: -3, y: 3, z: -2, color: '#ffd9a0', level: 0.6 },
    ]);
  });

  it('go with what they are on, and go when it goes', () => {
    const on = light({ lamps: [{ lampId: 'head', x: 0.6, y: 0.7, z: -2.2, on: 'taxi' }] });
    expect(build(on).scenes[0]!.environment.lamps![0]!.on).toBe('taxi');
    expect(build(on, { op: 'remove_entity', entityId: 'taxi' }).scenes[0]!.environment).not.toHaveProperty('lamps');
    const removed = applyLayoutOps(build(on), [{ op: 'remove_entity', entityId: 'taxi' }]);
    expect(removed.ok && removed.progress).toEqual(['Removed taxi, with 1 lamp on them']);
    // Turned to face -X, its right is -Z and what is behind it is +X.
    const at = lampPosition({ id: 'l', x: 1, y: 2, z: 3, color: '#ffffff', level: 1, on: 'taxi' }, { position: { x: 10, y: 0, z: 5 }, heading: Math.PI / 2 });
    expect([at.x, at.y, at.z].map((value) => Math.round(value * 1e6) / 1e6)).toEqual([13, 2, 4]);
  });

  it('are refused with what to send instead', () => {
    expect(refusal(light({ lamps: [{ lampId: 'new', x: 1 }] }))).toMatch(/needs x, y and z/u);
    expect(refusal(light({ lamps: [door] }), light({ lamps: [{ lampId: 'door', on: 'taxi' }] }))).toMatch(/give x, y and z with/u);
    expect(refusal(light({ lamps: [{ ...door, on: 'nobody' }] }))).toMatch(/lamps\.0\.on/u);
    expect(refusal(light({ removeLamps: ['door'] }))).toMatch(/no lamp/u);
    const many = [1, 2, 3, 4].map((n) => ({ ...door, lampId: `l${n}` }));
    expect(refusal(light({ lamps: many }), light({ lamps: [door] }))).toMatch(/at most 4 lamps/u);
  });

  it('leave a layout as it was when the last one is taken out', () => {
    const before = build();
    const after = apply([light({ lamps: [door], color: '#9fb6d8' }), light({ removeLamps: ['door'], color: 'preset' })], before);
    expect(after.ok && serializeLayoutDoc(after.doc)).toBe(serializeLayoutDoc(before));
  });

  it('are checked when a stored layout is read', () => {
    const doc = build(light({ lamps: [door] }));
    expect(validateLayoutDoc(doc)).toEqual([]);
    const broken = (lamp: Record<string, unknown>) => {
      const copy = structuredClone(doc);
      copy.scenes[0]!.environment.lamps = [{ ...copy.scenes[0]!.environment.lamps![0]!, ...lamp }] as never;
      return JSON.stringify(validateLayoutDoc(copy));
    };
    expect(broken({ color: 'red' })).toMatch(/lamps\[0\]\.color/u);
    expect(broken({ level: 2 })).toMatch(/lamps\[0\]\.level/u);
    expect(broken({ on: 'nobody' })).toMatch(/lamps\[0\]\.on/u);
    expect(broken({ url: 'x' })).toMatch(/not a field/u);
  });
});

describe('how light is told', () => {
  it('is a line of the report only where a scene has light of its own', () => {
    expect(reportOf(build())).not.toHaveProperty('light');
    expect(renderLayoutShot(reportOf(build())).text).not.toContain('LIGHT');
    const doc = build(NIGHT, light({ from: { shotId: 'sh1', side: 'back_left' }, elevationDeg: 25, color: '#9fb6d8', lamps: [{ lampId: 'door', x: 1, y: 2.4, z: 0.5, color: '#ffb15a' }] }));
    expect(renderLayoutShot(reportOf(doc)).text).toContain('\nLIGHT: night; main cool from back_left 25° up; lamps door (warm, on the right, by JUNE)\n');
    expect(lightPart(doc)).toBe('Night. The main light is cool, low, from behind the scene, on the left, so people are backlit. A warm lamp on the right, lighting JUNE.');
  });

  it('says nothing of a direction nobody set', () => {
    expect(lightPart(build(NIGHT))).toBe('Night.');
    expect(reportOf(build(NIGHT))).not.toHaveProperty('light');
  });

  it('names a lamp of a strong colour by that colour', () => {
    const lamp = (color: string) => lightPart(build(light({ lamps: [{ lampId: 'sign', x: 0, y: 2, z: -4, color }] })));
    expect(lamp('#ff8000')).toContain('An orange lamp in the middle');
    expect(lamp('#ff2020')).toContain('A red lamp in the middle');
  });

  it('names what a lamp is on, whether or not anyone labelled it, and never by its id', () => {
    const doc = build({ op: 'add_entity', sceneId: 'sc1', entityId: 'e_7f3', assetId: 'prop.shoppingCart', x: 2, z: -6 }, light({ lamps: [{ lampId: 'l', x: 0, y: 1, z: -2, on: 'e_7f3' }] }));
    expect(lightPart(doc)).toMatch(/lamp on the shopping cart/u);
    expect(lightPart(doc)).not.toContain('e_7f3');
  });

  it('says where it comes from by the end, when the camera turns', () => {
    const doc = build(
      { op: 'set_camera_marks', shotId: 'sh1', marks: [{ time: 0, x: 0, y: 1.6, z: 4, panDeg: 0, tiltDeg: 0 }, { time: 8, x: 0, y: 1.6, z: 4, panDeg: 90, tiltDeg: 0 }] },
      light({ from: { shotId: 'sh1', side: 'left' } }),
    );
    expect(lightPart(doc)).toMatch(/from the left; as the camera turns it comes from behind the scene, toward the camera/u);
  });

  it('is read back in the words the operation takes', () => {
    const doc = build(light({ from: { headingDeg: -90 }, elevationDeg: 25, lamps: [{ lampId: 'door', x: 1, y: 2, z: 1 }] }));
    expect(viewLayout(doc).scenes[0]).toMatchObject({ lighting: 'day', light: { from: { heading_deg: -90 }, elevation_deg: 25, lamps: [{ lamp_id: 'door', x: 1, y: 2, z: 1 }] } });
    expect(viewLayout(build()).scenes[0]).not.toHaveProperty('light');
  });

  it('names a light\'s colour as film crews do', () => {
    expect(['#ffb15a', '#ffd9a0', '#9fb6d8', '#ffffff', '#e5484d', '#3b82f6'].map(lightColourWord)).toEqual(['warm', 'warm', 'cool', 'white', 'red', 'blue']);
  });
});

describe('a face in shadow', () => {
  const kinds = (doc: LayoutDoc) => reportOf(doc).problems.filter((problem) => problem.kind === 'face_in_shadow');

  it('is warned of in a close view, and not once a lamp is in front', () => {
    const back = light({ from: { shotId: 'sh1', side: 'back' } });
    expect(kinds(build(back))).toMatchObject([{ severity: 'warning', entityIds: ['june'], message: expect.stringMatching(/JUNE's face is in shadow .* set_light/u) }]);
    expect(kinds(build(back, light({ lamps: [{ lampId: 'fill', x: 0.5, y: 1.8, z: 1.5 }] })))).toEqual([]);
    expect(kinds(build(light({ from: { shotId: 'sh1', side: 'front_left' } })))).toEqual([]);
    // Nor of who is not there yet: the shot is over before they come.
    expect(kinds(build(back, { op: 'set_presence', entityId: 'june', spans: [{ fromS: 60 }] }))).toEqual([]);
  });

  it('is never said of a light nobody set', () => {
    expect(kinds(build({ op: 'move_entity', entityId: 'june', headingDeg: 180 }))).toEqual([]);
  });
});

describe('lamps in the 3D view', () => {
  it('are no lights at all until there is one, and are let go of again', () => {
    const [scene, aids] = [new THREE.Scene(), new THREE.Group()];
    const rig = createLampRig(scene, aids);
    rig.set(undefined);
    expect([scene.children.length, aids.children.length]).toEqual([0, 0]);
    rig.set([{ id: 'a', x: 1, y: 2, z: 3, color: '#ff0000', level: 0.5 }, { id: 'b', x: 0, y: 1, z: -2, color: '#ffffff', level: 1, on: 'taxi' }]);
    // The car as it is drawn, turned to face -X: what was behind the lamp's car is now to its +X.
    const car = new THREE.Object3D();
    car.position.set(10, 0, 0);
    car.rotation.y = Math.PI / 2;
    rig.follow((id) => (id === 'taxi' ? car : undefined));
    const lights = scene.children as THREE.PointLight[];
    expect(lights.map((one) => one.position.toArray().map((at) => Math.round(at) + 0))).toEqual([[1, 2, 3], [8, 1, 0]]);
    expect(lights.every((one) => one.isLight && !one.castShadow)).toBe(true);
    // The bulbs are the studio's, never the picture's.
    expect(aids.children).toHaveLength(2);
    rig.set([]);
    expect([scene.children.length, aids.children.length]).toEqual([0, 0]);
  });
});
