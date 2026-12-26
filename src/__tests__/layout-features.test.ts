// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import {
  LAYOUT_ASPECT_IDS,
  LAYOUT_ASSET_IDS,
  LAYOUT_GAIT_IDS,
  LAYOUT_JOINT_KEYS,
  LAYOUT_LIGHTING_IDS,
  LAYOUT_LIMITS,
  LAYOUT_RIG_IDS,
  LAYOUT_SENSOR_IDS,
  type LayoutDoc,
} from '@/lib/layout-doc-limits';
import { LAYOUT_FEATURES, layoutFeaturesOf, unknownLayoutFeatures, withLayoutFeatures, type LayoutFeature } from '@/lib/layout-features';
import { FIGHT_MOVE_IDS, FIGHT_OUTCOMES, FIGHT_REGIONS } from '@/lib/layout-fight-moves';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildSampleLayout } from '@/lib/layout-studio-sample-scene';

import vocabulary from './fixtures/layout-doc-vocabulary.json';
import savedFight from './fixtures/layout-fight-before-beats.json';

const FEATURES: Readonly<Record<string, LayoutFeature>> = LAYOUT_FEATURES;

/** Two people and a fight between them, set the way an agent sets one. */
function fightDoc(): LayoutDoc {
  const applied = applyLayoutOps(createLayoutDoc(), [
    { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: 'person.man', x: -1, z: 0 },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'b', assetId: 'person.woman', x: 1, z: 0 },
    { op: 'choreograph_entities', shotId: 'sh1', entityIds: ['a', 'b'], kind: 'fight', seed: 2 },
  ]);
  if (!applied.ok) throw new Error(JSON.stringify(applied));
  return applied.doc;
}

describe('the features a layout uses', () => {
  it('names a fight told beat by beat, and nothing in a layout from before there was one', () => {
    expect(layoutFeaturesOf(fightDoc())).toEqual(['fight', 'footwork', 'groundedPoses', 'cameraPath']);
    expect(layoutFeaturesOf(savedFight)).toEqual([]);
    // Its street goes on, as every street chosen now does; one that was saved before does not. Its orbit follows
    // somebody, with a lock that composes its picture. And every shot made now flows, which a page from before
    // that would play as halting: so it is told.
    expect([createLayoutDoc(), buildSampleLayout()].map((doc) => layoutFeaturesOf(doc))).toEqual([['cameraPath'], ['onwardSets', 'composedAim', 'cameraPath']]);
  });

  it('reads the fields and the values of the document, never the words its creator wrote', () => {
    const registry = { smoke: { values: { assetId: ['fx.smoke'] } }, mood: { keys: ['mood'] }, tags: { values: { tags: ['wet'] } } };
    const doc = createLayoutDoc();
    expect(layoutFeaturesOf({ ...doc, name: 'mood fx.smoke hit' }, registry)).toEqual([]);
    expect(layoutFeaturesOf({ scenes: [{ entities: [{ assetId: 'fx.smoke' }] }] }, registry)).toEqual(['smoke']);
    expect(layoutFeaturesOf({ scenes: [{ mood: null, tags: ['dry', 'wet'] }] }, registry)).toEqual(['mood', 'tags']);
    // In the registry's order, once each, however often it is used.
    expect(layoutFeaturesOf([{ mood: 1 }, { assetId: 'fx.smoke' }, { mood: 2 }], registry)).toEqual(['smoke', 'mood']);
  });

  it('names a motion that puts a body on the floor by that, and not as a fight', () => {
    const applied = applyLayoutOps(createLayoutDoc(), [
      { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: 'person.man', x: 0, z: 0 },
      { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['a'], presetId: 'sit-down' },
    ]);
    if (!applied.ok) throw new Error(JSON.stringify(applied));
    expect(layoutFeaturesOf(applied.doc)).toEqual(['footwork', 'groundedPoses', 'cameraPath']);
  });

  it('names a film, a shake and who is in focus, each where the layout has one', () => {
    const add = { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: 'person.man', x: 0, z: 0 };
    const with_ = (...ops: Record<string, unknown>[]) => {
      const applied = applyLayoutOps(createLayoutDoc(), [add, ...ops]);
      if (!applied.ok) throw new Error(JSON.stringify(applied));
      return layoutFeaturesOf(applied.doc);
    };
    expect(with_({ op: 'set_film', filmId: 'f', cuts: [{ shotId: 'sh1' }] })).toEqual(['cameraPath', 'film']);
    expect(with_({ op: 'set_camera_shakes', shotId: 'sh1', shakes: [{ atS: 1 }] })).toEqual(['cameraPath', 'cameraShakes']);
    expect(with_({ op: 'set_focus', shotId: 'sh1', pulls: [{ atS: 0, on: 'a' }] })).toEqual(['cameraPath', 'focus']);
    expect(with_({ op: 'set_camera_options', shotId: 'sh1', path: 'stops' })).toEqual([]);
    // Taken away again, a layout asks nothing of a page.
    expect(with_({ op: 'set_film', filmId: 'f', cuts: [{ shotId: 'sh1' }] }, { op: 'set_film', filmId: 'f', cuts: [] })).toEqual(['cameraPath']);
  });

  it('names things in metres, stand-ins, stages and crowds, each by itself', () => {
    const of = (...ops: Record<string, unknown>[]) => {
      const applied = applyLayoutOps(createLayoutDoc(), ops);
      if (!applied.ok) throw new Error(JSON.stringify(applied));
      // Every shot made now flows (above).
      return layoutFeaturesOf(applied.doc).filter((feature) => feature !== 'cameraPath');
    };
    const add = (assetId: string, more: Record<string, unknown> = {}) => ({ op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId, x: 0, z: 0, ...more });
    expect(of(add('person.man', { heightM: 2.1 }), { op: 'set_environment', sceneId: 'sc1', kit: 'env.field' })).toEqual([]);
    expect(of(add('person.man', { heightM: 30 }))).toEqual(['realSizes']);
    expect(of(add('prim.cube', { size: { x: 4 } }))).toEqual(['realSizes']);
    expect(of({ op: 'build_object', sceneId: 'sc1', entityId: 'b', x: 0, z: 0, parts: [{ shape: 'box', size: { x: 1, y: 1, z: 1 } }] })).toEqual(['realSizes']);
    expect(of(add('animal.dragon'))).toEqual(['standIns']);
    expect(of({ op: 'set_environment', sceneId: 'sc1', kit: 'env.room' })).toContain('stages');
    expect(of({ op: 'add_crowd', sceneId: 'sc1', entityId: 'c', count: 40, x: 0, z: 0 })).toContain('crowds');
  });

  it('names a number beyond what a field could hold before, and none within it', () => {
    const registry = { realSizes: { beyond: { scale: [0.25, 4] as const } } };
    const sized = (scale: number) => layoutFeaturesOf({ scenes: [{ entities: [{ transform: { scale } }] }] }, registry);
    expect([0.25, 1, 4].map(sized)).toEqual([[], [], []]);
    expect([0.17, 56].map(sized)).toEqual([['realSizes'], ['realSizes']]);
  });

  it('are named beside the document in an answer, which the document itself never holds', () => {
    const doc = fightDoc();
    const before = JSON.stringify(doc);
    const body = { layout: { id: 'layout-1', doc }, replayed: true };
    expect(withLayoutFeatures(body)).toEqual({ layout: { id: 'layout-1', doc, features: ['fight', 'footwork', 'groundedPoses', 'cameraPath'] }, replayed: true });
    expect(JSON.stringify(doc)).toBe(before);
    expect(body.layout).not.toHaveProperty('features');
    for (const other of [{ layouts: [] }, { layout: null }, { layout: { id: 'layout-1', docVersion: 2 } }, { error: 'No.' }]) expect(withLayoutFeatures(other)).toBe(other);
  });

  it('are unknown to a page whose code does not list them', () => {
    expect(unknownLayoutFeatures(['fight', 'from-tomorrow', 'toString'])).toEqual(['from-tomorrow', 'toString']);
    expect(unknownLayoutFeatures(['fight'], {})).toEqual(['fight']);
    // A server from before the names, or an answer that is not what it should be.
    for (const told of [undefined, null, 'fight', {}, []]) expect(unknownLayoutFeatures(told)).toEqual([]);
  });
});

/**
 * Every list of fields the validator holds an object of the document to, read from its source:
 * each call of `issues.keys(value, at, field, required, optional)`, in every layout module.
 */
function objectsOfTheDocument(): Array<{ where: string; required: string[]; optional: string[] }> {
  const lib = path.join(process.cwd(), 'src/lib');
  const found: Array<{ where: string; required: string[]; optional: string[] }> = [];
  for (const file of readdirSync(lib).filter((name) => /^layout-.*\.ts$/u.test(name))) {
    const source = ts.createSourceFile(file, readFileSync(path.join(lib, file), 'utf8'), ts.ScriptTarget.ESNext, true);
    const lists = new Map<string, ts.Expression>();
    const bare = (node: ts.Expression): ts.Expression => (ts.isAsExpression(node) ? bare(node.expression) : node);
    const words = (node: ts.Expression | undefined, where: string): string[] => {
      if (!node) return [];
      const list = bare(ts.isIdentifier(node) ? (lists.get(node.text) ?? node) : node);
      if (!ts.isArrayLiteralExpression(list) || !list.elements.every(ts.isStringLiteralLike)) {
        throw new Error(`${where}: write the fields out as a list of strings, so that this test can read them`);
      }
      return list.elements.map((element) => (element as ts.StringLiteral).text);
    };
    const visit = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) lists.set(node.name.text, node.initializer);
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'keys' && node.arguments.length >= 4) {
        const where = `${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
        found.push({ where, required: words(node.arguments[3], where), optional: words(node.arguments[4], where) });
      }
      node.forEachChild(visit);
    };
    visit(source);
  }
  return found;
}

// What a page that knows no feature by name can show: `layout-doc-vocabulary.json`, the document as
// it was before the first feature, and the words of the features since. Anything else the document
// may hold has a line in LAYOUT_FEATURES, or open tabs from before it play it wrongly.
describe('a field or a value new to the document is a feature with a name', () => {
  const keysNamed = new Set(Object.values(FEATURES).flatMap((feature) => feature.keys ?? []));
  const sorted = (words: readonly string[]): string => [...words].sort().join(' ');

  it('every field', () => {
    const problems: string[] = [];
    const objects = objectsOfTheDocument();
    expect(objects.length).toBeGreaterThanOrEqual(vocabulary.objects.length);
    for (const { where, required, optional } of objects) {
      const known = vocabulary.objects.find((object) => sorted(object.required) === sorted(required));
      if (!known) {
        problems.push(`${where}: a new object (${required.join(', ')}). Name the field that holds it in LAYOUT_FEATURES, and add the object to fixtures/layout-doc-vocabulary.json`);
        continue;
      }
      for (const key of optional) {
        // It holds nothing of its own: whatever object is in it has its line above, and its fields a name.
        if (key === 'params') continue;
        if (!(known.optional as string[]).includes(key) && !keysNamed.has(key)) problems.push(`${where}: "${key}" is a new field. Name it in LAYOUT_FEATURES`);
      }
    }
    for (const joint of LAYOUT_JOINT_KEYS) {
      if (!vocabulary.joints.includes(joint) && !keysNamed.has(joint)) problems.push(`"${joint}" is a new joint. Name it in LAYOUT_FEATURES`);
    }
    expect(problems).toEqual([]);
  });

  it('every value', () => {
    const now: Record<keyof typeof vocabulary.values, readonly string[]> = {
      assetId: [...LAYOUT_ASSET_IDS],
      gait: LAYOUT_GAIT_IDS,
      lighting: LAYOUT_LIGHTING_IDS,
      rig: LAYOUT_RIG_IDS,
      sensorId: LAYOUT_SENSOR_IDS,
      aspect: LAYOUT_ASPECT_IDS,
      move: FIGHT_MOVE_IDS,
      at: FIGHT_REGIONS,
      outcome: FIGHT_OUTCOMES,
    };
    const problems: string[] = [];
    for (const [field, values] of Object.entries(now)) {
      const named = Object.values(FEATURES).flatMap((feature) => feature.values?.[field] ?? []);
      for (const value of values) {
        if (!(vocabulary.values[field as keyof typeof now] as string[]).includes(value) && !named.includes(value)) {
          problems.push(`${field} "${value}" is new. Name it in LAYOUT_FEATURES: { values: { ${field}: ['${value}'] } }`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('every number a field may now hold that it could not before', () => {
    const { scale } = vocabulary.numbers;
    const named = Object.values(FEATURES).some((feature) => feature.beyond?.scale);
    const wider = LAYOUT_LIMITS.scaleMin < scale[0]! || LAYOUT_LIMITS.scaleMax > scale[1]!;
    expect(wider && !named ? 'a scale may go beyond 0.25 to 4: name it in LAYOUT_FEATURES: { beyond: { scale: [0.25, 4] } }' : null).toBeNull();
  });

  it('and no name is given to what every layout may already hold, which would ask old pages to reload for nothing', () => {
    const old = new Set([...vocabulary.joints, ...vocabulary.objects.filter((object) => !object.required.some((key) => ['outcome', 'sizeX', 'goesOnM'].includes(key))).flatMap((object) => [...object.required, ...object.optional])]);
    expect([...keysNamed].filter((key) => old.has(key))).toEqual([]);
    for (const [name, feature] of Object.entries(FEATURES)) {
      expect((feature.keys ?? []).length + Object.keys(feature.values ?? {}).length + Object.keys(feature.beyond ?? {}).length, name).toBeGreaterThan(0);
      for (const [field, values] of Object.entries(feature.values ?? {})) {
        const held = (vocabulary.values as Record<string, string[]>)[field] ?? [];
        expect(values.filter((value) => held.includes(value)), name).toEqual([]);
      }
    }
  });
});
