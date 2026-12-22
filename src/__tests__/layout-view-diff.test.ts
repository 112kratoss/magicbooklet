// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { buildSampleLayout } from '@/lib/layout-studio-sample-scene';
import { entityLabelKey, entityVisualKey, environmentKey, overlayKey } from '@/lib/layout-view-diff';

// Every committed edit hands the 3D view a new document with new objects all the way down. The
// vendored viewport compared them by identity and so rebuilt every person with parameters, every
// label and every mark on every edit. These keys are what it compares now: equal values, equal key.
describe('what the layout view rebuilds', () => {
  const doc = () => buildSampleLayout();
  const scene = (document = doc()) => document.scenes[0];

  it('gives an entity the same key in a copy of the document', () => {
    const original = scene();
    const copy = scene(structuredClone(doc()));
    original.entities.forEach((entity, index) => {
      expect(copy.entities[index]).not.toBe(entity);
      expect(entityVisualKey(copy.entities[index])).toBe(entityVisualKey(entity));
      expect(entityLabelKey(copy.entities[index])).toBe(entityLabelKey(entity));
    });
    expect(overlayKey(copy, copy.shots[0])).toBe(overlayKey(original, original.shots[0]));
    expect(environmentKey(copy.environment)).toBe(environmentKey(original.environment));
  });

  it('keys built geometry by the asset and the value of its parameters, whatever order they were written in', () => {
    const base = { assetId: 'person.woman', params: { height: 1.1, build: 0.9 } };
    expect(entityVisualKey({ assetId: 'person.woman', params: { build: 0.9, height: 1.1 } })).toBe(entityVisualKey(base));
    expect(entityVisualKey({ assetId: 'person.woman', params: { height: 1.2, build: 0.9 } })).not.toBe(entityVisualKey(base));
    expect(entityVisualKey({ assetId: 'person.man', params: base.params })).not.toBe(entityVisualKey(base));
    // No parameters and an absent `params` are the same entity to draw.
    expect(entityVisualKey({ assetId: 'person.man' })).toBe(entityVisualKey({ assetId: 'person.man', params: undefined }));
  });

  it('does not rebuild geometry for a move, a turn or a new label', () => {
    const entity = scene().entities[1];
    const moved = { ...entity, transform: { ...entity.transform, position: { x: 9, y: 0, z: 9 }, rotationY: 1 } };
    expect(entityVisualKey(moved)).toBe(entityVisualKey(entity));
    const relabelled = { ...entity, label: { text: 'OTHER', color: '#000000' } };
    expect(entityVisualKey(relabelled)).toBe(entityVisualKey(entity));
  });

  it("keys a label by its words and colour, and treats an empty label as none", () => {
    const entity = scene().entities[1];
    expect(entityLabelKey({ label: { text: 'AMARA', color: entity.label!.color } })).toBe(entityLabelKey(entity));
    expect(entityLabelKey({ label: { text: 'AMARA B', color: entity.label!.color } })).not.toBe(entityLabelKey(entity));
    expect(entityLabelKey({ label: { text: 'AMARA', color: '#000000' } })).not.toBe(entityLabelKey(entity));
    expect(entityLabelKey({})).toBe('');
    expect(entityLabelKey({ label: { text: '', color: '#ffffff' } })).toBe('');
  });

  it('rebuilds the marks and paths for what they are drawn from, and not for a reworded label', () => {
    const original = scene();
    const key = overlayKey(original, original.shots[0]);

    const reworded = scene();
    reworded.entities[1].label!.text = 'AMARA B';
    expect(overlayKey(reworded, reworded.shots[0])).toBe(key);

    const moved = scene();
    moved.entities[1].transform.position.x += 0.5;
    expect(overlayKey(moved, moved.shots[0])).not.toBe(key);

    const retimed = scene();
    retimed.blocking[0].tracks[0].marks[1].time = 4;
    expect(overlayKey(retimed, retimed.shots[0])).not.toBe(key);

    const recoloured = scene();
    recoloured.entities[1].label!.color = '#000000';
    expect(overlayKey(recoloured, recoloured.shots[0])).not.toBe(key);

    const lensed = scene();
    lensed.shots[0].camera.marks[0].focalLength = 85;
    expect(overlayKey(lensed, lensed.shots[0])).not.toBe(key);

    expect(overlayKey(null, null)).toBe('');
  });

  it('applies the lights again only when the environment says something else', () => {
    const environment = scene().environment;
    expect(environmentKey({ ...environment })).toBe(environmentKey(environment));
    expect(environmentKey({ ...environment, lighting: 'night' })).not.toBe(environmentKey(environment));
    expect(environmentKey(undefined)).toBe('null');
  });
});
