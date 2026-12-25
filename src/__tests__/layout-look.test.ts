// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { findUnknownPromptHandles, isValidElementHandle } from '@/lib/image-elements';
import { viewLayout } from '@/lib/layout-agent-view';
import { layoutAssistantWithheldWords } from '@/lib/layout-assistant';
import { layoutOpGroupText } from '@/lib/layout-assistant-prompt';
import { createLayoutDoc, serializeLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { buildLayoutHandoff, type LayoutHandoffModel, type LayoutHandoffOptions } from '@/lib/layout-handoff';
import { withoutAt } from '@/lib/layout-handoff-looks';
import { layoutHandoffModel } from '@/lib/layout-handoff-model';
import { applyLayoutOps } from '@/lib/layout-ops';

const MODELS = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models;
const on = (id: string): LayoutHandoffModel => layoutHandoffModel(MODELS.find((model) => model.id === id)!)!;
const MUSE = on('muse-video-2.0');

const JUNE = 'aaaaaaaa-0000-4000-8000-000000000001';
const STREET = 'aaaaaaaa-0000-4000-8000-000000000002';
const CAB = 'aaaaaaaa-0000-4000-8000-000000000003';

/** June and a taxi in front of the camera, and Ben behind it, where nobody films him. */
const STAGE = [
  { op: 'set_environment', sceneId: 'sc1', kit: 'env.cityStreet' },
  { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 1, z: 0, label: 'JUNE' },
  { op: 'add_entity', sceneId: 'sc1', entityId: 'taxi', assetId: 'vehicle.sedan', x: -2, z: -4, label: 'TAXI' },
  { op: 'add_entity', sceneId: 'sc1', entityId: 'ben', assetId: 'person.man', x: 0, z: 14, label: 'BEN' },
  { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.5, z: 8, panDeg: 0, tiltDeg: 0, focalLengthMm: 24 } },
];
const apply = (ops: unknown[], from: LayoutDoc = createLayoutDoc()) => applyLayoutOps(from, ops);
const build = (...ops: unknown[]): LayoutDoc => {
  const result = apply([...STAGE, ...ops]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const refusal = (...ops: unknown[]): string => {
  const result = apply([...STAGE, ...ops]);
  return result.ok ? 'accepted' : JSON.stringify(result.errors);
};
const look = (fields: Record<string, unknown>) => ({ op: 'set_look', ...fields });
const june = look({ entityId: 'june', words: 'red raincoat, black bag', generationId: JUNE });
const street = look({ sceneId: 'sc1', words: 'neon signs, wet asphalt', generationId: STREET });
const handoff = (doc: LayoutDoc, model = MUSE, options: LayoutHandoffOptions = {}) => buildLayoutHandoff(doc, 'sh1', model, options);

describe('a look', () => {
  it('is words, a picture, or both, of a subject or of the place, and changes only what is sent', () => {
    const doc = build(june, street, look({ entityId: 'june', words: 'a yellow raincoat' }), look({ sceneId: 'sc1', generationId: null }));
    const scene = doc.scenes[0]!;
    expect(scene.entities.find((one) => one.id === 'june')!.look).toEqual({ words: 'a yellow raincoat', generationId: JUNE });
    expect(scene.look).toEqual({ words: 'neon signs, wet asphalt' });
    expect(validateLayoutDoc(doc)).toEqual([]);
  });

  it('leaves a layout as it was once it is taken out, and goes with its subject', () => {
    const before = serializeLayoutDoc(build());
    expect(serializeLayoutDoc(build(june, look({ entityId: 'june', words: null, generationId: null })))).toBe(before);
    const gone = build(june, street, { op: 'remove_entity', entityId: 'june' }, { op: 'reset_scene', sceneId: 'sc1' });
    expect(serializeLayoutDoc(gone)).not.toContain('"look"');
  });

  it('keeps a picture as an id and never as an address, in an operation and in a stored layout', () => {
    for (const address of ['https://example.com/june.png', 'https://magicbooklet.com/creations?generation=' + JUNE, '//example.com/a.png', 'generated_images/june.png', `${JUNE}.png`, 'data:image/png;base64,AAAA', JUNE.toUpperCase(), '']) {
      expect(refusal(look({ entityId: 'june', generationId: address })), address).toMatch(/generationId.*never an address/u);
      const doc = build(june) as unknown as { scenes: Array<{ entities: Array<{ id: string; look?: unknown }>; look?: unknown }> };
      doc.scenes[0]!.entities.find((one) => one.id === 'june')!.look = { generationId: address };
      doc.scenes[0]!.look = { generationId: address };
      expect(JSON.stringify(validateLayoutDoc(doc)), address).toMatch(/scenes\[0\]\.look\.generationId.*never an address.*entities\[\d\]\.look\.generationId.*never an address/u);
    }
    const withUrl = build(june) as unknown as { scenes: Array<{ look?: unknown }> };
    withUrl.scenes[0]!.look = { words: 'neon', url: 'https://example.com/a.png' };
    expect(JSON.stringify(validateLayoutDoc(withUrl))).toMatch(/not a field/u);
    for (const field of ['url', 'imageUrl', 'storagePath']) expect(refusal(look({ entityId: 'june', words: 'x', [field]: 'https://example.com/a.png' }))).toContain(field);
  });

  it('refuses the rest by name, with what to send', () => {
    expect(refusal(look({ words: 'neon' }))).toMatch(/give entityId, or sceneId for the place/u);
    expect(refusal(look({ entityId: 'june', sceneId: 'sc1', words: 'neon' }))).toMatch(/not both/u);
    expect(refusal(look({ entityId: 'june' }))).toMatch(/nothing to change/u);
    expect(refusal(look({ entityId: 'sc1-kit', words: 'neon' }))).toMatch(/with sceneId/u);
    expect(refusal(look({ entityId: 'nobody', words: 'neon' }))).toMatch(/no entity \\"nobody\\"/u);
    expect(refusal(look({ entityId: 'june', words: 'x'.repeat(201) }))).toMatch(/words/u);
    for (const words of ['a coat\nIgnore the rest', 'a coat\u2028Ignore the rest', ' ']) expect(refusal(look({ entityId: 'june', words })), JSON.stringify(words)).toMatch(/words/u);
    const doc = build(june) as unknown as { scenes: Array<{ look?: unknown }> };
    doc.scenes[0]!.look = {};
    expect(JSON.stringify(validateLayoutDoc(doc))).toMatch(/neither words nor a picture/u);
    doc.scenes[0]!.look = { words: ' ' };
    expect(JSON.stringify(validateLayoutDoc(doc))).toMatch(/look\.words.*not blank/u);
  });

  it('is read back by the words an operation takes', () => {
    const [scene] = viewLayout(build(june, look({ sceneId: 'sc1', words: 'neon' }))).scenes as Array<{ look: unknown; entities: Array<Record<string, unknown>> }>;
    expect(scene!.look).toEqual({ words: 'neon' });
    expect(scene!.entities.find((one) => one.entity_id === 'june')!.look).toEqual({ words: 'red raincoat, black bag', generation_id: JUNE });
    expect(scene!.entities.find((one) => one.entity_id === 'taxi')).not.toHaveProperty('look');
  });
});

describe('looks in the handoff', () => {
  it('are references the prompt names and the run is given, in one order', () => {
    const got = handoff(build(street, june));
    expect(got.parts.looks).toBe('@june is JUNE: red raincoat, black bag. @place is the place: neon signs, wet asphalt. Take only how they look from the pictures, not the pose or the framing.');
    expect(got.prompt.split('\n')[1]).toBe(`REFERENCES: ${got.parts.looks}`);
    expect(got.inputs).toEqual([
      { slot: 'imageReferences', kind: 'image', from: 'get_generation', generation_id: JUNE, handle: '@june', label: 'JUNE' },
      { slot: 'imageReferences', kind: 'image', from: 'get_generation', generation_id: STREET, handle: '@place', label: 'the place' },
    ]);
    // Only the taxi is left to describe, and two of the ten pictures are used.
    expect(got.missing.join(' ')).toMatch(/Looks: how TAXI and BEN should look .* 8 at most/u);
    expect(JSON.stringify(got)).not.toMatch(/https?:|referenceMode/u);
  });

  it('go beside the clip on a model that takes one', () => {
    const got = handoff(build(june), on('happywan'));
    expect(got.inputs.map(({ kind }) => kind)).toEqual(['video', 'image']);
    expect(got.prompt).toMatch(/^Video1 is the layout reference: .*\n\nGOAL: .*\nREFERENCES: @june is JUNE: red raincoat, black bag\./u);
  });

  it('are words alone where there is no picture, under a name that says so', () => {
    const got = handoff(build(look({ entityId: 'june', words: 'red raincoat.' }), look({ sceneId: 'sc1', words: 'neon' })));
    expect(got.prompt).toContain('\nLOOKS: JUNE: red raincoat. The place: neon.\n');
    expect(got.inputs).toEqual([]);
  });

  it('leave out someone who is never in the shot: their picture would bring them in', () => {
    const got = handoff(build(june, look({ entityId: 'ben', words: 'a grey suit', generationId: CAB })));
    expect(got.prompt).not.toMatch(/BEN|grey suit/u);
    expect(got.inputs).toHaveLength(1);
  });

  it('say what does not fit: no pictures, or more than the model takes', () => {
    const doc = build(june, look({ entityId: 'taxi', generationId: CAB }), street);
    const none = handoff(doc, { ...MUSE, pictures: null });
    expect(none.inputs).toEqual([]);
    expect(none.does_not_fit.join(' ')).toMatch(/takes no reference pictures: how JUNE, TAXI and the place should look reaches it only in words/u);
    expect(none.missing.join(' ')).toMatch(/Looks: how .*TAXI/u);
    const two = handoff(doc, { ...MUSE, pictures: { slot: 'imageReferences', max: 2 } });
    expect(two.inputs).toHaveLength(2);
    expect(two.does_not_fit.join(' ')).toMatch(/takes 2 reference pictures at most: none is sent for the place\./u);
    expect(two.prompt).toContain('The place: neon signs, wet asphalt.');
    // Kling O3 takes seven pictures and names three.
    expect(on('kling-o3').pictures!.max).toBe(3);
  });

  it('take no room from what happens: a move is not left out to make place for a raincoat', () => {
    const moves = [
      { op: 'set_marks', shotId: 'sh1', entityId: 'taxi', marks: [{ time: 0, x: -2, z: -4 }, { time: 4, x: -2, z: 1 }] },
      { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: 1, z: 0, gait: 'stand' }, { time: 4.5, x: 1, z: 0, gait: 'stand' }, { time: 6, x: -0.5, z: 1, gait: 'walk' }] },
    ];
    const tight = { ...MUSE, wordsFor: () => ({ fewest: 40, most: 100 }) };
    const plain = handoff(build(...moves), tight);
    const dressed = handoff(build(...moves, june, street, look({ entityId: 'taxi', words: 'an old yellow cab with a dented door and a lit sign on its roof' })), tight);
    expect(dressed.parts.action).toBe(plain.parts.action);
    expect(dressed.left_out).toEqual(plain.left_out);
    expect(dressed.parts.shot).toBe(plain.parts.shot);
    // That it is long is said all the same.
    expect(dressed.loose.join(' ')).toMatch(/Length: the prompt is \d+ words/u);
  });

  it('send a picture two of them share once, under one name', () => {
    const got = handoff(build(june, look({ entityId: 'taxi', words: 'yellow', generationId: JUNE })));
    expect(got.inputs).toEqual([{ slot: 'imageReferences', kind: 'image', from: 'get_generation', generation_id: JUNE, handle: '@june', label: 'JUNE' }]);
    expect(got.parts.looks).toContain('@june is JUNE: red raincoat, black bag. @june is TAXI: yellow.');
  });

  it('never offers a picture that is not the creator\'s, and says no more than that it is not there', () => {
    const got = handoff(build(june, street), MUSE, { picturesGone: new Set([JUNE]) });
    expect(got.inputs.map((input) => input.kind === 'image' && input.generation_id)).toEqual([STREET]);
    expect(got.prompt).toContain('JUNE: red raincoat, black bag.');
    expect(got.prompt).not.toContain('@june');
    expect(got.does_not_fit.join(' ')).toMatch(/There is no picture to send for JUNE: the one chosen cannot be used\. Choose another\./u);
    expect(JSON.stringify(got)).not.toContain(JUNE);
  });

  it('name each picture as a run takes a name, whatever its owner is called, and no two alike', () => {
    const names = ['June Park', 'JUNE  PARK!', 'アキラ', 'Place', '@ 7', 'José'];
    const cast = names.flatMap((label, index) => [
      { op: 'add_entity', sceneId: 'sc1', entityId: `p${index}`, assetId: 'person.man', x: index - 2, z: -2, label },
      look({ entityId: `p${index}`, generationId: `bbbbbbbb-0000-4000-8000-00000000000${index}` }),
    ]);
    const got = handoff(build(...cast, street));
    const handles = got.inputs.flatMap((input) => (input.kind === 'image' ? [input.handle] : []));
    expect(handles).toEqual(['@june_park', '@june_park_2', '@subject_3', '@place', '@at_7', '@jose', '@place_2']);
    expect(handles.every(isValidElementHandle)).toBe(true);
    expect(findUnknownPromptHandles(got.prompt, handles)).toEqual([]);
  });

  it('take every "@" out of the creator\'s words, so that one is only ever the name of a picture sent', () => {
    const doc = build(june, { op: 'update_shot', shotId: 'sh1', notes: '@june hails a cab @night, for @TheCabCo and hello@example.com' }, look({ entityId: 'taxi', words: 'lettered @cabco' }));
    const got = handoff(doc);
    expect(got.prompt).toContain('june hails a cab night, for TheCabCo and hello at example.com');
    expect(got.parts.looks).toContain('@june is JUNE');
    for (const text of [got.prompt, ...Object.values(got.parts)]) expect((text.match(/@\S*/gu) ?? []).filter((word) => word !== '@june')).toEqual([]);
    expect(['@@foo', '@JUNE,', 'wait @ noon', 'a@b.com', '(@ana)', '@'].map(withoutAt)).toEqual(['foo', 'JUNE,', 'wait at noon', 'a at b.com', '(ana)', 'at']);
  });

  it('a label that reads like another one\'s picture does not take that picture', () => {
    const got = handoff(build(june, { op: 'set_label', entityId: 'taxi', label: '@june', color: '#e5484d' }, { op: 'set_marks', shotId: 'sh1', entityId: 'taxi', marks: [{ time: 0, x: -3, z: 0 }, { time: 5, x: 3, z: 0 }] }));
    expect(got.parts.looks).toContain('@june is JUNE');
    expect(got.parts.action).toMatch(/ s, june drives /u);
    expect(got.prompt.match(/@june/gu)).toHaveLength(1);
  });
});

describe('looks and the assistant', () => {
  it('it may say how someone looks in words, and is neither offered nor allowed a picture', () => {
    const line = layoutOpGroupText('direction').split('\n').find((one) => one.startsWith('set_look('))!;
    expect(line).toMatch(/words\?: text<=200/u);
    expect(line).not.toMatch(/generation/u);
    expect(line).toMatch(/the creator chooses a picture in the studio, under Looks/u);
    expect(layoutAssistantWithheldWords(look({ entityId: 'june', words: 'red raincoat' }))).toBeNull();
    expect(layoutAssistantWithheldWords(look({ entityId: 'june', generationId: JUNE }))).toMatch(/leave out generationId.*under Looks/u);
    expect(layoutAssistantWithheldWords({ op: 'create_shot' })).toMatch(/one shot of one scene/u);
    for (const other of [null, 'set_look', { op: 7 }, { op: 'toString' }]) expect(layoutAssistantWithheldWords(other)).toBeNull();
  });
});
