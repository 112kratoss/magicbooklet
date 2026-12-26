// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { buildLayoutHandoff } from '@/lib/layout-handoff';
import { cameraTold, cameraWords } from '@/lib/layout-handoff-camera';
import { layoutEntityBox } from '@/lib/layout-entity-size';
import { layoutHandoffModel } from '@/lib/layout-handoff-model';
import { viewLayoutShot } from '@/lib/layout-handoff-view';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport, projectPoint } from '@/lib/layout-shot-report';
import { buildSampleLayout } from '@/lib/layout-studio-sample-scene';
import { CAMERA_MOVE_PRESETS } from '@/vendor/blockout/engine/camera-moves';

// A video model drifts and pushes in where nobody tells it to hold, whether it is shown the clip or not.
const { models } = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 });
const build = (ops: unknown[]): LayoutDoc => {
  const result = applyLayoutOps(createLayoutDoc(), ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const handed = (ops: unknown[], modelId: string) => buildLayoutHandoff(build(ops), 'sh1', layoutHandoffModel(models.find((model) => model.id === modelId)!)!);
/** What is said of the camera to a model that is shown the clip, and to one that is not. */
const toldOf = (doc: LayoutDoc) => {
  const view = viewLayoutShot(doc, 'sh1');
  return { clip: cameraWords(view, false), words: cameraWords(view) };
};
const told = (ops: unknown[]) => toldOf(build(ops));
const put = (entityId: string, assetId: string, x: number, z: number, headingDeg: number, extra = {}) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x, z, headingDeg, label: entityId.toUpperCase(), ...extra });
/** Heading 180 faces the camera, which stands on +Z and looks along -Z. */
const JUNE = put('june', 'person.woman', 0, 0, 180);
const still = (mark: Record<string, number> = {}) => ({ op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.5, z: 6, panDeg: 0, tiltDeg: 0, focalLengthMm: 35, ...mark } });
const keys = (...marks: Array<Record<string, number>>) => ({ op: 'set_camera_marks', shotId: 'sh1', marks: marks.map((mark) => ({ x: 0, y: 1.5, z: 6, panDeg: 0, tiltDeg: 0, focalLengthMm: 35, ...mark })) });

describe('a camera on one locked key', () => {
  // A fight on a roof: 28 mm, 0.8 m up, 5.6 m away, both of them whole in the picture.
  const ROOF = [
    { op: 'update_shot', shotId: 'sh1', durationS: 8, notes: 'They settle it on the roof.' },
    put('kai', 'person.man', -0.9, 0, -90),
    put('ren', 'person.man', 0.9, 0, 90),
    { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 1.5, by: 'kai', on: 'ren', move: 'jab', at: 'head', outcome: 'blocked' }, { atS: 4, by: 'ren', on: 'kai', move: 'hook', at: 'head', outcome: 'knocks_down' }] },
    still({ y: 0.8, z: 5.6, tiltDeg: 1, focalLengthMm: 28 }),
  ];

  it.each(['seedance-2-5', 'wan-2.7'])('is told to hold still, with the size, the side and the height, to %s, which is shown the clip', (modelId) => {
    const { parts, prompt } = handed(ROOF, modelId);
    expect(parts.camera).toBe('Wide shot from the side, at hip height. The camera holds still throughout.');
    expect(prompt).toContain(`\nCAMERA: ${parts.camera}\n`);
  });

  it('is told the same with its lens and its metres to a model that is not', () => {
    const { parts } = handed(ROOF, 'muse-video-2.0');
    expect(parts.camera).toBe('Wide shot from the side, 28 mm lens, at hip height (0.8 m). The camera holds still throughout.');
    expect(parts.shot).not.toMatch(/lens|above the ground/u);
  });
});

describe('when a camera is told to hold still', () => {
  it('is until its first move and after its last', () => {
    const { clip, words } = told([JUNE, keys({ time: 0, holdS: 3 }, { time: 5, z: 4 }, { time: 8, z: 4 })]);
    expect(clip).toBe('Opens on a wide shot from the front, at eye level. The camera holds still until 3 s, then moves as in the reference video until 5 s, then holds still.');
    expect(words).toBe('Opens on a wide shot from the front, 35 mm lens, at eye level (1.5 m). The camera holds still until 3 s. Then it pushes forward, 2 m, from 3 to 5 s. Then it holds still.');
  });

  it('is never while it moves, however slowly it sets off or wherever it ends', () => {
    // Out and back by six keys: two moves, and not five.
    const back = told([JUNE, keys({ time: 0 }, { time: 1, z: 5.5 }, { time: 2, z: 5 }, { time: 4, z: 4 }, { time: 6, z: 5 }, { time: 8 })]);
    expect(back.words).toContain('The camera slowly pushes forward, 2 m, from 0 to 4 s. Then it slowly pulls back, 2 m, from 4 to 8 s.');
    expect(back.clip).toBe('Opens on a wide shot from the front, at eye level.');
    // A first second in which it has hardly left is not a second of holding still.
    expect(told([JUNE, keys({ time: 0 }, { time: 1, z: 5.95 }, { time: 8, z: 4 })]).clip).not.toContain('still');
  });

  it('is read off the shot alone, whatever its keys do once it is over', () => {
    const doc = build([JUNE, { op: 'update_shot', shotId: 'sh1', durationS: 14 }, keys({ time: 0 }, { time: 4, z: 4 }, { time: 9, z: 4 }, { time: 12, z: 8 })]);
    // A document may hold a camera key past its shot's end; no edit through the ops leaves one there.
    doc.scenes[0]!.shots[0]!.duration = 7;
    expect(toldOf(doc).clip).toMatch(/The camera moves as in the reference video until 4 s, then holds still\.$/u);
    doc.scenes[0]!.shots[0]!.duration = 11;
    expect(toldOf(doc).clip).toMatch(/The camera moves as in the reference video until 4 s, then holds still until 9 s, then moves again\.$/u);
  });

  it('is through a wait of a second or more between two moves as well', () => {
    const { clip, words } = told([JUNE, keys({ time: 0, z: 7 }, { time: 1 }, { time: 7 }, { time: 8, z: 5 })]);
    expect(clip).toMatch(/The camera moves as in the reference video until 1 s, then holds still until 7 s, then moves again\.$/u);
    expect(words).toMatch(/The camera pushes forward, 1 m, from 0 to 1 s\. Then it holds still until 7 s\. Then it pushes forward, 1 m, from 7 to 8 s\.$/u);
    // A shorter one is part of the moving.
    expect(told([JUNE, keys({ time: 0, z: 7 }, { time: 3 }, { time: 3.9 }, { time: 8, z: 5 })]).clip).not.toMatch(/still|video/u);
    // Of more moves than are told one by one, the waits of a second still are, each in its turn.
    const zigzag = Array.from({ length: 6 }, (_, i) => [{ time: i * 1.4, x: i % 2 }, { time: i * 1.4 + (i === 2 ? 1.1 : 0.3), x: i % 2 }]).flat();
    expect(told([JUNE, keys(...zigzag)]).words).toMatch(/ to 2\.8 s\. Then it holds still until 3\.9 s\. Then it .* to 7 s\. Then it holds still\.$/u);
  });

  it('is of a camera in its place: not one that turns after somebody, shakes in a hand or rides on a car', () => {
    const walks = [put('june', 'person.woman', -3, 0, -90), { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: -3, z: 0, gait: 'walk' }, { time: 7, x: 3, z: 0, gait: 'walk' }] }];
    const aim = { op: 'aim_lock', shotId: 'sh1', subjectId: 'june' };
    expect(told([...walks, still(), aim]).clip).toMatch(/The camera stays in its place throughout\. It keeps JUNE in its aim\.$/u);
    expect(told([...walks, keys({ time: 0, holdS: 4 }, { time: 6, z: 4 }), aim]).clip).toMatch(/The camera stays in its place until 4 s, then moves as in the reference video until 6 s, then stays in its place\.$/u);
    // Its aim is on somebody who goes nowhere, so it never turns.
    expect(told([JUNE, still(), aim]).clip).toMatch(/The camera holds still throughout\.$/u);
    expect(told([JUNE, still(), { op: 'set_camera_options', shotId: 'sh1', rig: 'handheld', rigIntensity: 1 }]).clip).toMatch(/The camera stays in its place throughout\. Handheld, with a natural shake\.$/u);
    // A rig that floats is not called moving, and no hand shakes that is set not to.
    for (const rig of ['steadicam', 'drone', 'crane', 'dolly']) expect(told([JUNE, still(), { op: 'set_camera_options', shotId: 'sh1', rig, rigIntensity: 1 }]).words).toMatch(/The camera (?:holds still|stays in its place) throughout\.$/u);
    expect(told([JUNE, still(), { op: 'set_camera_options', shotId: 'sh1', rig: 'handheld', rigIntensity: 0 }]).clip).toMatch(/The camera holds still throughout\.$/u);
    expect(told([JUNE, still(), { op: 'set_camera_options', shotId: 'sh1', rig: 'handheld', rigIntensity: 0.01 }]).clip).toMatch(/The camera holds still throughout\.$/u);
  });
});

describe('holding still, measured in the picture', () => {
  const at = (focalLengthMm: number, ...rows: number[][]) => keys(...rows.map(([time, holdS, x, z, panDeg]) => ({ time: time!, x: x!, z: z!, panDeg: panDeg!, focalLengthMm, ...(holdS ? { holdS } : {}) })));

  // The first five are of the 339 below: told to hold still throughout, they slid by 5 to 25% of the picture's width.
  it.each([
    ['a 135 mm lens that turns 2.6°', at(135, [0, 1.9, 0, 25.1, 0], [4.9, 1, 0.01, 25.11, -2.6]), 'holds still until 1.9 s. Then it turns 3° to the right, from 1.9 to 4.9 s. Then it holds still.'],
    ['an 85 mm lens that turns 2.2°', at(85, [0, 1, 0, 6.95, 0], [4.4, 0.8, -0.04, 7.04, -2.2]), 'holds still until 1 s. Then it turns 2° to the right, from 1 to 4.4 s. Then it holds still.'],
    ['a 50 mm close-up that moves 10 cm', at(50, [0, 0, 0, 1.79, 0], [0.6, 0, 0, 1.79, 0], [2.3, 1.6, 0.06, 1.71, -0.7]), 'holds still until 0.6 s. Then it slowly pushes forward and slides to the right, 10 cm, from 0.6 to 2.3 s. Then it holds still.'],
    ['a 35 mm lens that turns 2.4°', at(35, [0, 0, 0, 6.62, 0], [1.3, 0, 0, 6.62, 0], [2.4, 0, -0.05, 6.52, 2.4]), 'holds still until 1.3 s. Then it turns 2° to the left, from 1.3 to 2.4 s. Then it holds still.'],
    ['a 24 mm lens that turns 2.5°', at(24, [0, 0.8, 0, 3.45, 0], [3.8, 0.7, 0.02, 3.37, -2.5], [7.3, 0, 0.02, 3.37, -2.5]), 'holds still until 0.8 s. Then it turns 3° to the right, from 0.8 to 3.8 s. Then it holds still.'],
    ['a close-up that creeps in 14 cm', at(35, [0, 0, 0, 0.75, 0], [8, 0, 0, 0.61, 0]), 'slowly pushes forward, 14 cm, over the whole shot.'],
    ['a long lens that turns 2.9° over the shot', at(135, [0, 0, 0, 12, 0], [8, 0, 0, 12, 2.9]), 'turns 3° to the left, over the whole shot.'],
  ])('is not said of %s', (_, camera, does) => {
    const { clip, words } = told([JUNE, camera]);
    expect(clip).not.toMatch(/throughout/u);
    expect(words.endsWith(` The camera ${does}`)).toBe(true);
  });

  it('tells a small move as it goes, and that it comes back only where it does', () => {
    // Between two moves that are seen, a step of 4 cm that is not undone.
    const step = told([JUNE, at(35, [0, 0, 0, 9, 0], [2, 0, 0.6, 9, 0], [4, 0, 0.6, 9, 0], [5, 0, 0.6, 8.96, 0], [6, 0, 0.6, 8.96, 0], [8, 0, 0, 8.96, 0])]).words;
    expect(step).toContain('slowly pushes forward, 4 cm, from 4 to 5 s.');
    expect(step).not.toContain('comes back');
  });

  it('gives a cut made of two keys one time', () => {
    const cut = told([JUNE, keys({ time: 0 }, { time: 4 }, { time: 4.02, z: 3 }, { time: 8, z: 3 })]);
    expect(cut.clip).toMatch(/The camera holds still until 4 s, then jumps to another place at 4 s, as a cut does, then holds still\.$/u);
    expect(cut.words).toMatch(/The camera holds still until 4 s\. Then it jumps to another place at 4 s, as a cut does\. Then it holds still\.$/u);
  });

  it('goes by the lens and the distance, not by the metres and the degrees', () => {
    const does = (camera: unknown) => told([JUNE, camera]).clip.replace(/^.*?\. ?/u, '');
    // Under a degree, on a wide lens and on a long one; 14 cm, at 12 m and at 2 m.
    expect(does(at(24, [0, 0, 0, 6, 0], [8, 0, 0, 6, 0.8]))).toBe('The camera holds still throughout.');
    expect(does(at(135, [0, 0, 0, 6, 0], [8, 0, 0, 6, 0.8]))).toBe('');
    expect(does(at(35, [0, 0, 0, 12, 0], [8, 0, 0, 11.86, 0]))).toBe('The camera holds still throughout.');
    expect(does(at(35, [0, 0, 0, 2, 0], [8, 0, 0, 1.86, 0]))).toBe('');
  });

  // Whoever is looked at stays where they are, and what is behind them, or before them with no label, slides by 7 to 37%.
  const aimedAt = (x: number, z: number) => (Math.atan2(x, z) * 180) / Math.PI;
  const behind = [put('booth', 'prop.phoneBooth', -1.6, -7, 0, { label: undefined }), put('van', 'vehicle.van', 2.4, -9, 90, { label: undefined })];
  it.each([
    ['a drift round somebody, which keeps them in the middle', [JUNE, ...behind, at(85, [0, 0, -0.2, 8, aimedAt(-0.2, 8)], [8, 0, 0.2, 8, aimedAt(0.2, 8)])], 'slowly slides to the right, 0.4 m, over the whole shot.'],
    ['the same under an aim lock', [JUNE, ...behind, at(85, [0, 0, -0.2, 8, 0], [8, 0, 0.2, 8, 0]), { op: 'aim_lock', shotId: 'sh1', subjectId: 'june' }], 'slowly slides to the right, 0.4 m, over the whole shot. It keeps JUNE in its aim.'],
    ['the ground alone behind them', [JUNE, at(135, [0, 0, -0.1, 10, aimedAt(-0.1, 10)], [8, 0, 0.1, 10, aimedAt(0.1, 10)])], 'slowly slides to the right, 0.2 m, over the whole shot.'],
    ['a lamp post nobody labelled, near by', [put('june', 'person.woman', 0, -19, 180), put('post', 'prop.streetlightSingle', 0.3, 4, 0, { label: undefined }), at(35, [0, 0, -0.1, 6, 0], [8, 0, 0.1, 6, 0])], 'slowly slides to the right, 0.2 m, over the whole shot.'],
    ['a bottle on the bar before the lens', [put('june', 'person.woman', 0, -3, 180), put('bottle', 'prop.bottle', 0.05, 5.5, 0, { y: 1.35, label: undefined }), at(35, [0, 0, -0.03, 6, 0], [8, 0, 0.03, 6, 0])], 'slowly slides to the right, 6 cm, over the whole shot.'],
    ['a long bar that it passes, whose middle is out of the picture', [put('june', 'person.woman', 0, -20, 180), put('bar', 'furniture.bar', -0.9, 4.4, 90, { y: 0.3, label: undefined }), at(35, [0, 0, 0, 6, 0], [8, 0, 0, 5.94, 0])], 'slowly pushes forward, 6 cm, over the whole shot.'],
  ])('is not said of %s', (_, ops, does) => {
    const { clip, words } = told(ops);
    expect(clip).not.toMatch(/still/u);
    expect(words.endsWith(` The camera ${does}`)).toBe(true);
  });

  it('is not said of a zoom that a push makes up for on somebody, nor of a sway to and fro that is over 2% from end to end', () => {
    const zoom = keys({ time: 0, z: 6, focalLengthMm: 50 }, { time: 8, z: 5.5, focalLengthMm: 45.8 });
    expect(told([JUNE, zoom]).words).toMatch(/The camera slowly pushes forward, 0\.5 m, zooms out from 50 to 46 mm, over the whole shot\.$/u);
    // 1.5% to one side of where it began, and 1.5% to the other.
    const sway = at(35, [0, 0, 0, 6, 0], [2, 0, 0, 6, 0.55], [6, 0, 0, 6, -0.55], [8, 0, 0, 6, 0]);
    expect(told([JUNE, sway]).clip).not.toMatch(/still/u);
  });

  it('is said of a rig that floats a little only where nothing is so near that it shows', () => {
    const floats = { op: 'set_camera_options', shotId: 'sh1', rig: 'steadicam', rigIntensity: 1 };
    expect(told([JUNE, still(), floats]).clip).toMatch(/The camera holds still throughout\.$/u);
    expect(told([JUNE, put('bottle', 'prop.bottle', 0.03, 5.6, 0, { y: 1.35, label: undefined }), still(), floats]).clip).toMatch(/The camera stays in its place throughout\.$/u);
  });

  it('is never said while anything in the picture slides by more than 2% of the width, near or far, labelled or not', () => {
    let seed = 5;
    const chance = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const [assets, lenses, drifts] = [['prop.bottle', 'prop.tree', 'prop.streetlightSingle', 'vehicle.sedan', 'vehicle.bus', 'furniture.diningTable', 'prop.phoneBooth', 'animal.dog'], [18, 35, 85, 200], [0.002, 0.01, 0.05, 0.3]];
    const one = <T,>(list: readonly T[]): T => list[Math.floor(chance() * list.length)]!;
    let looks = 0;
    const wrong: string[] = [];
    for (let shot = 0; shot < 120; shot++) {
      const [z, lens, drift] = [2 + chance() * 12, one(lenses), one(drifts)];
      const things = Array.from({ length: 4 }, (_, index) => put(`t${index}`, one(assets), (chance() - 0.5) * 8, z - 0.8 - chance() * 25, Math.round(chance() * 300 - 150), { label: undefined }));
      const [x, near] = [(chance() - 0.5) * drift, z + (chance() - 0.5) * drift];
      const view = viewLayoutShot(build([JUNE, ...things, at(lens, [0, 0, 0, z, 0], [8, 0, x, near, chance() < 0.6 ? aimedAt(x, near) : (chance() - 0.5) * drift * 8])]), 'sh1');
      const clip = cameraWords(view, false);
      if (!/holds still throughout/u.test(clip)) continue;
      looks++;
      // The ground at the picture's foot and far off, and every corner of all that is drawn.
      const seen = (time: number, place: { x: number; y: number; z: number }) => projectPoint(view.at(time).camera, 16 / 9, place);
      const corners = view.scene.entities.flatMap((entity) => {
        const { assetId, transform: { position, rotationY } } = entity;
        const { min, max } = layoutEntityBox(entity);
        const [across, along] = assetId.startsWith('person.') ? [0.2, 0.1] : [(max.x - min.x) / 2, (max.z - min.z) / 2];
        const [cos, sin] = [Math.cos(rotationY), Math.sin(rotationY)];
        return [-1, 1].flatMap((right) => [-1, 1].flatMap((before) => [0, 1.4].map((y) => ({ x: position.x + cos * across * right - sin * along * before, y, z: position.z - sin * across * right - cos * along * before }))));
      });
      const ground = [-200, -50, z - 12, z - 8, z - 5].flatMap((far) => [-0.3, 0, 0.3].map((aside) => ({ x: aside * (z - far), y: 0, z: far })));
      for (const place of [...corners, ...ground]) {
        const places = Array.from({ length: 17 }, (_, step) => seen(step / 2, place));
        if (!places.every(({ depth, x: across, y: down }) => depth > 0.05 && across >= 0 && across <= 1 && down >= 0 && down <= 1)) continue;
        const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
        if (Math.hypot(spread(places.map(({ x: across }) => across)), (spread(places.map(({ y: down }) => down)) * 9) / 16) > 0.0201) wrong.push(`${shot}: ${clip}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(looks).toBeGreaterThan(30);
  });

  it('is never said of a stretch that slides by more than 2% of the width, for 339 cameras', () => {
    // Every move on offer, and 300 at random: up to four keys, a wait at some, small moves and large.
    let seed = 11;
    const chance = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const random = Array.from({ length: 300 }, () => {
      const count = 1 + Math.floor(chance() * 4);
      let [time, x, z, pan] = [0, 0, 1 + chance() * 6, 0];
      const lens = [24, 35, 50, 85, 135][Math.floor(chance() * 5)]!;
      z *= lens / 35;
      const rows: number[][] = [];
      for (let key = 0; key < count && time < 7.5; key++) {
        const wait = chance() < 0.4 ? Math.round(chance() * 20) / 10 : 0;
        rows.push([Math.round(time * 10) / 10, time + wait < 7.9 ? wait : 0, Math.round(x * 100) / 100, Math.round(z * 100) / 100, Math.round(pan * 10) / 10]);
        time += wait + 0.5 + chance() * 3;
        if (chance() < 0.6) {
          x += (chance() - 0.5) * (chance() < 0.4 ? 0.28 : 2);
          z += (chance() - 0.5) * (chance() < 0.4 ? 0.28 : 2);
          pan += (chance() - 0.5) * (chance() < 0.5 ? 5 : 30);
        }
      }
      return [at(lens, ...rows)];
    });
    const offered = CAMERA_MOVE_PRESETS.map(({ id }) => [still({ z: 5 }), { op: 'apply_camera_move', shotId: 'sh1', presetId: id, subjectId: 'june' }]);
    let stretches = 0;
    const wrong = [...offered, ...random].flatMap((camera, index) => {
      const view = viewLayoutShot(build([JUNE, ...camera]), 'sh1');
      const clip = cameraWords(view, false);
      // Two places on June, as far as either goes from where it was.
      const slides = (from: number, to: number) =>
        Math.max(
          ...[0, 0.4].flatMap((x) => {
            const seen = (time: number) => projectPoint(view.at(time).camera, 16 / 9, { x, y: 1.4, z: 0 });
            const [a, b] = [seen(from), seen(to)];
            return [Math.abs(a.x - b.x), (Math.abs(a.y - b.y) * 9) / 16];
          }),
        );
      let from = 0;
      return clip.slice(clip.indexOf('The camera')).split(', then ').flatMap((clause) => {
        const to = Number(/until ([\d.]+) s/u.exec(clause)?.[1] ?? 8);
        const [start, end] = [from, to];
        from = to;
        if (!/holds still/u.test(clause)) return [];
        stretches++;
        // Told to a tenth of a second: a twentieth in from either end.
        const inside = Array.from({ length: 81 }, (_, step) => step / 10).filter((time) => time > start + 0.05 && time < end - 0.05);
        return inside.some((time) => slides(start + 0.05, time) > 0.02) ? [`${index}: ${clip}`] : [];
      });
    });
    expect(wrong).toEqual([]);
    expect(stretches).toBeGreaterThan(300);
  });
});

describe('a camera mounted on something', () => {
  const CAB = put('cab', 'vehicle.sedan', 0, 0, 90);
  const DRIVES = { op: 'set_marks', shotId: 'sh1', entityId: 'cab', marks: [{ time: 0, x: 0, z: 0 }, { time: 4, x: -20, z: 0 }, { time: 8, x: -30, z: 20 }] };
  // In front of the car, looking back at it, and at its side.
  const [FRONT, SIDE] = [{ x: 0, y: 1.2, z: -5, panDeg: 180 }, { x: 5, y: 1.2, z: 0, panDeg: 90 }];
  /** The document keeps such a camera's keys as places on what carries it; an operation takes them as places in the scene. */
  const mountedOn = (mountEntityId: string, ops: unknown[], ...places: Array<typeof FRONT & { time: number; hold?: number }>) => {
    const doc = build([...ops, keys(...places.map(({ time }) => ({ time }))), { op: 'set_camera_options', shotId: 'sh1', rig: 'carMount', mountEntityId }]);
    for (const [index, { x, y, z, panDeg, hold = 0 }] of places.entries()) Object.assign(doc.scenes[0]!.shots[0]!.camera.marks[index]!, { position: { x, y, z }, pan: (panDeg * Math.PI) / 180, tilt: 0, hold });
    return doc;
  };
  const on = (...args: Parameters<typeof mountedOn>) => toldOf(mountedOn(...args));

  it('is fixed to it where its keys keep it in one place there', () => {
    const fixed = on('cab', [CAB, DRIVES], { time: 0, ...FRONT }, { time: 8, ...FRONT });
    expect(fixed.clip).toBe('Close-up of CAB from the front, at chest height. The camera is fixed to CAB and rides with it.');
    expect(fixed.words).toMatch(/ The camera is fixed to CAB and rides with it\.$/u);
    expect(on('cab', [CAB, DRIVES], { time: 0, ...FRONT }).clip).toBe(fixed.clip);
  });

  it('is told its way round it where they take it round', () => {
    const round = on('cab', [CAB, DRIVES], { time: 0, ...FRONT }, { time: 8, ...SIDE });
    expect(round.clip).toBe('Opens on a close-up of CAB from the front, at chest height. The camera rides with CAB and moves as in the reference video.');
    expect(round.words).toMatch(/ The camera rides with CAB and circles to the left, 7\.1 m round, over the whole shot\.$/u);
    const waits = on('cab', [CAB, DRIVES], { time: 0, hold: 3, ...FRONT }, { time: 6, ...SIDE });
    expect(waits.clip).toMatch(/ The camera rides with CAB and is fixed to it until 3 s, then moves as in the reference video until 6 s, then is fixed to it\.$/u);
    expect(waits.words).toMatch(/ The camera rides with CAB and is fixed to it until 3 s\. Then it circles to the left, 7\.1 m round, from 3 to 6 s\. Then it is fixed to it\.$/u);
  });

  it('is told as any other where nothing carries it: on a car that stands, or left behind by one that drives off', () => {
    expect(on('cab', [CAB], { time: 0, ...FRONT }, { time: 8, ...FRONT }).clip).toBe('Close-up of CAB from the front, at chest height. The camera holds still throughout.');
    const round = on('cab', [CAB], { time: 0, ...FRONT }, { time: 8, ...SIDE });
    expect(round.clip).toBe('Opens on a close-up of CAB from the front, at chest height.');
    expect(round.words).toMatch(/ The camera circles to the left, 7\.1 m round, over the whole shot\.$/u);
    // An operation keeps each key where it stood in the scene, so this car drives out from under it.
    const off = { ...DRIVES, marks: [{ time: 0, x: 0, z: 0 }, { time: 8, x: -30, z: 0 }] };
    const left = told([CAB, off, keys({ time: 0, z: 8 }, { time: 8, z: 8 }), { op: 'set_camera_options', shotId: 'sh1', rig: 'carMount', mountEntityId: 'cab' }]);
    expect(`${left.clip} ${left.words}`).not.toMatch(/rides|fixed/u);
  });

  // Odd places and headings, where the last digits of what is worked out are not nought.
  const ODD = Array.from({ length: 24 }, (_, index) => ({ x: Math.round(Math.sin(index * 7.3) * 83) / 10, z: Math.round(Math.cos(index * 4.1) * 67) / 10, headingDeg: Math.round(index * 47.7 - 180) % 180 }));
  /** A camera beside the driver's head, with or without an aim on somebody by the road. */
  const besideCab = (car: { x: number; z: number; headingDeg: number }, drives: unknown[], aimed: boolean) => {
    const doc = mountedOn('cab', [put('cab', 'vehicle.sedan', car.x, car.z, car.headingDeg), ...drives, put('june', 'person.woman', car.x + 2, car.z - 5, 180)], { time: 0, x: 1.2, y: 1.3, z: 0.1, panDeg: -90 });
    if (aimed) doc.scenes[0]!.shots[0]!.camera.trackEntityId = 'june';
    return toldOf(doc);
  };

  it.each([[true], [false]])('is no ride on a car that is parked, wherever and whichever way it stands (aimed: %s)', (aimed) => {
    for (const car of ODD) {
      const { clip, words } = besideCab(car, [], aimed);
      expect(`${clip} ${words}`).not.toMatch(/rides|fixed|moves/u);
      expect(clip).toMatch(/The camera (?:holds still|stays in its place) throughout\./u);
    }
  });

  it.each([[true], [false]])('is a ride on every car that drives, past somebody it turns after as well (aimed: %s)', (aimed) => {
    for (const [index, car] of ODD.entries()) {
      const [along, aside] = [6 + index, index % 3 === 0 ? 5 : 0];
      const turned = (car.headingDeg * Math.PI) / 180;
      const marks = [0, 4, 8].map((time) => ({ time, x: car.x - Math.sin(turned) * along * (time / 8) + (time === 8 ? aside : 0), z: car.z - Math.cos(turned) * along * (time / 8) }));
      const { clip, words } = besideCab(car, [{ op: 'set_marks', shotId: 'sh1', entityId: 'cab', marks }], aimed);
      for (const told of [clip, words]) expect(told).toMatch(/The camera is fixed to CAB and rides with it\./u);
    }
    // As a creator puts it there: 20 m past June, 5 m off the road.
    const past = told([put('cab', 'vehicle.sedan', 10, 0, 90), { op: 'set_marks', shotId: 'sh1', entityId: 'cab', marks: [{ time: 0, x: 10, z: 0 }, { time: 8, x: -10, z: 0 }] }, put('june', 'person.woman', 0, -5, 180), keys({ time: 0, x: 10, y: 1.3, z: 1.2 }), { op: 'set_camera_options', shotId: 'sh1', rig: 'carMount', mountEntityId: 'cab' }, ...(aimed ? [{ op: 'aim_lock', shotId: 'sh1', subjectId: 'june' }] : [])]);
    expect(past.clip).toContain(`The camera is fixed to CAB and rides with it.${aimed ? ' It keeps JUNE in its aim.' : ''}`);
  });

  it('is never in its place while it goes somewhere, whatever takes it there', () => {
    // The car drives 12 m in 8 s, and in the first 5 its keys take the camera 12 m back along it: then it is driven on.
    const back = on('cab', [put('cab', 'vehicle.sedan', 0, 0, 0), { op: 'set_marks', shotId: 'sh1', entityId: 'cab', marks: [{ time: 0, x: 0, z: 0 }, { time: 8, x: 0, z: -12 }] }], { time: 0, x: 3, y: 1.3, z: 0, panDeg: 90 }, { time: 5, x: 3, y: 1.3, z: 12, panDeg: 90 });
    expect(`${back.clip} ${back.words}`).not.toMatch(/still|in its place/u);
    expect(back.words).toMatch(/from 0 to 5 s\. Then it .* from 5 to 8 s\.$/u);
    // Turning round in the road it goes 5 m and turns far more, and the camera on its side only turns after June.
    const round = told([put('cab', 'vehicle.sedan', 0, 0, 0), { op: 'set_marks', shotId: 'sh1', entityId: 'cab', marks: [{ time: 0, x: 0, z: 0 }, { time: 3, x: 1.5, z: -2 }, { time: 6, x: 3, z: 0 }] }, put('june', 'person.woman', 1.5, -20, 180), keys({ time: 0, x: 1.2, y: 1.3, z: 0 }), { op: 'set_camera_options', shotId: 'sh1', rig: 'carMount', mountEntityId: 'cab' }, { op: 'aim_lock', shotId: 'sh1', subjectId: 'june' }]);
    expect(round.clip).toMatch(/The camera is fixed to CAB and rides with it\. It keeps JUNE in its aim\.$/u);
  });

  it('looks out from inside a car, at whoever it shows, and is never said to show the car from behind', () => {
    const CAR = put('cab', 'vehicle.sedan', 0, 0, 90);
    const AHEAD = { time: 0, x: 0, y: 1.25, z: 0.6, panDeg: 0 };
    const drives = { op: 'set_marks', shotId: 'sh1', entityId: 'cab', marks: [{ time: 0, x: 0, z: 0 }, { time: 8, x: -8, z: 0 }] };
    const street = mountedOn('cab', [CAR, drives, put('june', 'person.woman', -11, -1.8, 180)], AHEAD);
    expect(toldOf(street).clip).toBe('Opens on an extreme wide shot from the side, from inside CAB, looking out at JUNE, at chest height. The camera is fixed to CAB and rides with it.');
    // Nor in SHOT, where it is named and has no place in the picture.
    const partsFor = (modelId: string, doc = street) => buildLayoutHandoff(doc, 'sh1', layoutHandoffModel(models.find((model) => model.id === modelId)!)!).parts;
    const bonnet = mountedOn('cab', [CAR, drives], { ...AHEAD, z: -1.8 });
    expect(partsFor('wan-2.7', bonnet).shot).toBe('CAB is the blue sedan car that carries the camera.');
    expect(partsFor('wan-2.7').shot).toMatch(/^CAB is the (?:\S+ )?sedan car around the camera\. JUNE is /u);
    expect(partsFor('kling-3.0-turbo').shot).toMatch(/^First frame: CAB around the camera; JUNE /u);
    // It drives, and goes nowhere in the picture.
    for (const modelId of ['wan-2.7', 'kling-3.0-turbo']) expect(partsFor(modelId).action, modelId).toMatch(/^0 to 8 s, CAB drives on, the camera on board\./u);
    // At nobody: which way. On a van as well, and in the back of it.
    expect(on('cab', [CAR, drives], AHEAD).clip).toBe('From inside CAB, looking out ahead, at chest height. The camera is fixed to CAB and rides with it.');
    expect(on('cab', [CAR, drives], { ...AHEAD, panDeg: 90 }).clip).toMatch(/^From inside CAB, looking out to its left, /u);
    expect(on('cab', [CAR, drives], { ...AHEAD, panDeg: -90 }).clip).toMatch(/^From inside CAB, looking out to its right, /u);
    expect(on('cab', [CAR, drives], { ...AHEAD, panDeg: 180 }).clip).toMatch(/^From inside CAB, looking out behind it, /u);
    expect(on('cab', [put('cab', 'vehicle.van', 0, 0, 90), drives], { ...AHEAD, z: 2 }).clip).toMatch(/^From inside CAB, looking out ahead, /u);
    // It is in the car where nothing mounts it there too, and the car is parked.
    expect(told([put('cab', 'vehicle.sedan', 0, 0, 0), put('june', 'person.woman', 0, -9, 180), still({ x: 0.3, y: 1.2, z: 0.5 })]).clip).toBe('Wide shot from the front, from inside CAB, looking out at JUNE, at chest height. The camera holds still throughout.');
    // And where the car then drives off without it, that is only how the shot begins.
    const leaves = { op: 'set_marks', shotId: 'sh1', entityId: 'cab', marks: [{ time: 0, x: 0, z: 0 }, { time: 8, x: -20, z: 0 }] };
    expect(told([put('cab', 'vehicle.sedan', 0, 0, 90), leaves, put('june', 'person.woman', 0, -9, 180), still({ x: 0.3, y: 1.2, z: 0.2 })]).clip).toMatch(/^Opens on a wide shot from the front, from inside CAB, looking out at JUNE, /u);
    // From the dashboard, at who drives; and on the bonnet it is in nothing.
    expect(on('cab', [CAR, put('ravi', 'person.man', 0.2, 0.35, 90)], { time: 0, x: -0.35, y: 1.15, z: -0.9, panDeg: 180 }).clip).toMatch(/^(?:Medium close-up|Close-up) from the front, inside CAB, /u);
    expect(on('cab', [CAR, drives, put('june', 'person.woman', -11, -1.8, 180)], { ...AHEAD, z: -1.6 }).clip).toMatch(/^Opens on a wide shot from the side, at chest height\. The camera is fixed to CAB/u);
    expect(on('cab', [CAR, drives], { ...AHEAD, z: -2, panDeg: 180 }).clip).toBe('At chest height. The camera is fixed to CAB and rides with it.');
  });

  it('is never of what carries it, from its bed or its roof at the height of eyes either, unless it looks down at it', () => {
    const PICKUP = [put('truck', 'vehicle.pickup', 0, 0, 90), { op: 'set_marks', shotId: 'sh1', entityId: 'truck', marks: [{ time: 0, x: 0, z: 0 }, { time: 8, x: -8, z: 0 }] }, put('june', 'person.woman', -14, -2, 180)];
    for (const y of [2.2, 2.7]) expect(on('truck', PICKUP, { time: 0, x: 0, y, z: 0.9, panDeg: 0 }).clip, `${y} m`).toMatch(/shot (?:facing JUNE|from the side|from the front), /u);
    const down = mountedOn('truck', PICKUP, { time: 0, x: 0, y: 3, z: 0.9, panDeg: 0 });
    down.scenes[0]!.shots[0]!.camera.marks[0]!.tilt = (-80 * Math.PI) / 180;
    expect(toldOf(down).clip).toContain(' of TRUCK');
  });

  it('is on board of nothing that drives over it', () => {
    for (const assetId of ['vehicle.train', 'vehicle.bus', 'vehicle.van']) {
      const passes = [put('it', assetId, 0, -40, 180), { op: 'set_marks', shotId: 'sh1', entityId: 'it', marks: [{ time: 0, x: 0, z: -40 }, { time: 8, x: 0, z: 40 }] }, still({ y: 1.2, z: 0 })];
      for (const model of ['wan-2.7', 'kling-3.0-turbo']) expect(handed(passes, model).parts.action, `${assetId}, ${model}`).toMatch(/IT drives toward us/u);
    }
  });

  it('moves with somebody who carries it', () => {
    const walks = { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: 0, z: 0, gait: 'walk' }, { time: 6, x: 0, z: -6, gait: 'walk' }] };
    expect(on('june', [JUNE, walks], { time: 0, x: 0, y: 1.6, z: 0, panDeg: 0 }).clip).toMatch(/The camera is fixed to JUNE and moves with them\.$/u);
  });
});

describe('how the picture is told', () => {
  it('goes round somebody as far as the camera does', () => {
    const round = (presetId: string) => told([JUNE, still({ z: 5 }), { op: 'apply_camera_move', shotId: 'sh1', presetId, subjectId: 'june' }]).words;
    expect(round('orbit-180')).toMatch(/The camera circles to the right, 1\d m round, over the whole shot/u);
    expect(round('orbit-360')).toMatch(/circles to the right, all the way round, over the whole shot/u);
  });

  it('gives the size of a close-up of somebody who lies, whose head is not over their mark', () => {
    for (const angle of ['left', 'right', 'high'] as const) {
      const lying = [JUNE, { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: 0, z: 0, gait: 'lie' }] }];
      const seen = angle === 'high' ? { angle: 'front', height: 'high' } : { angle };
      expect(told([...lying, { op: 'frame_subject', shotId: 'sh1', subjectIds: ['june'], size: 'CU', ...seen }]).clip, angle).toMatch(/^(?:Medium close-up|Close-up|Extreme close-up)/u);
    }
  });

  it('calls the sizes what a film set does', () => {
    const at = (z: number) => told([JUNE, still({ z })]).clip.split(',')[0];
    expect([14, 5.5, 3.4, 1.7, 1.1, 0.7].map(at)).toEqual([
      'Extreme wide shot from the front',
      'Wide shot from the front',
      'Full shot from the front',
      'Medium shot from the front',
      'Medium close-up from the front',
      'Close-up from the front',
    ]);
  });

  it('says how large a car, an animal or a thing is by its share of the picture, the larger of its height and its width', () => {
    const first = (who: unknown[], mark: Record<string, number>) => told([...who, still(mark)]).clip.replace(/, (?:at|from|level) .*$/u, '');
    const side = (id: string, assetId: string) => [put(id, assetId, 0, 0, 90)];
    // Side on they are long and low: a sedan 9 m off takes 80% of the width and a fifth of the height.
    expect(first(side('cab', 'vehicle.sedan'), { z: 9 })).toBe('Close-up of CAB from the side');
    expect(first(side('cab', 'vehicle.sedan'), { z: 15 })).toBe('Medium shot of CAB from the side');
    expect(first(side('cab', 'vehicle.sedan'), { z: 30 })).toBe('Wide shot of CAB from the side');
    expect(first(side('cab', 'vehicle.sedan'), { z: 60 })).toBe('CAB far off in a very wide shot from the side');
    expect(first(side('bus', 'vehicle.bus'), { z: 18 })).toBe('Close-up of BUS from the side');
    expect(first(side('jet', 'vehicle.plane'), { z: 60, y: 3 })).toBe('Medium shot of JET from the side');
    expect(first(side('rex', 'animal.dog'), { z: 4, y: 0.6 })).toBe('Medium shot of REX from the side');
    // As it is drawn: from its end a sedan is as wide as a door.
    expect(first([put('cab', 'vehicle.sedan', 0, 0, 180)], { z: 9 })).toBe('Medium shot of CAB from the front');
    // A bus whose middle is out of the picture that its side fills.
    expect(first([put('bus', 'vehicle.bus', -5, 0, 90)], { z: 5 })).toBe('Close-up of BUS from the side');
    // A thing has a size and no side; with no label it has the name of its kind.
    expect(first([put('perfume', 'prop.bottle', 0, 0, 0, { y: 1.2 })], { y: 1.35, z: 0.9 })).toBe('Close-up of PERFUME');
    expect(first([put('perfume', 'prop.bottle', 0, 0, 0, { y: 1.2 })], { y: 1.35, z: 1.5 })).toBe('Medium shot of PERFUME');
    expect(first([put('cab', 'vehicle.sedan', 0, 0, 90, { label: undefined })], { z: 9 })).toBe('Close-up of the sedan car from the side');
    // From three quarters, two fifths and a seventh of the picture's height, either side of each: a metre high, whose near side is half a metre nearer.
    const box = (share: number) => first([put('box', 'prim.cube', 0, 0, 0)], { y: 0.5, z: 0.5 + 2.5 / share });
    expect([0.77, 0.73, 0.42, 0.38, 0.15, 0.135].map(box)).toEqual(['Close-up of BOX', 'Medium shot of BOX', 'Medium shot of BOX', 'Wide shot of BOX', 'Wide shot of BOX', 'BOX far off in a very wide shot']);
    const comes = { op: 'set_marks', shotId: 'sh1', entityId: 'cab', marks: [{ time: 0, x: 0, z: -60 }, { time: 8, x: 0, z: 0 }] };
    expect(first([put('cab', 'vehicle.sedan', 0, -60, 180), comes], {})).toBe('Opens on CAB far off in a very wide shot from the front');
  });

  it('tells what has a label before what has none, people before what is behind them, and a thing where it stands large before them all', () => {
    const first = (who: unknown[], mark: Record<string, number>) => told([...who, still(mark)]).clip.replace(/, (?:at|from) .*$/u, '');
    const [BOTTLE, MAN] = [put('perfume', 'prop.bottle', 0, 0, 0, { y: 1.35 }), put('leo', 'person.man', 0.4, -8, 180)];
    expect(first([BOTTLE, { ...MAN, label: undefined }], { z: 0.6 })).toBe('Close-up of PERFUME');
    expect(first([BOTTLE, MAN], { z: 0.6 })).toBe('Close-up of PERFUME');
    expect(first([put('june', 'person.woman', 0.5, -4, 180), put('leo', 'person.man', -0.4, 3, 180, { label: undefined })], {})).toBe('Wide shot from the front');
    // Small, or behind her, or before her and not in the middle, it is not what the picture is of.
    expect(first([JUNE, put('booth', 'prop.phoneBooth', -1.3, 2, 0)], {})).toBe('Wide shot from the front');
    expect(first([JUNE, put('perfume', 'prop.bottle', 0.4, 0.3, 0, { y: 1 })], { z: 4 })).toBe('Full shot from the front');
    expect(first([JUNE, put('house', 'prim.cube', 0, -4, 0, { scale: 4 })], {})).toBe('Wide shot from the front');
    expect(first([JUNE, put('train', 'vehicle.train', 0, -4, 90)], {})).toBe('Wide shot facing JUNE');
    expect(first([put('june', 'person.woman', 0, -1.2, 180), put('table', 'furniture.diningTable', 0, 0, 0)], { z: 3, tiltDeg: -10 })).toBe('Full shot from the front');
    // A car that passes close before somebody across the road.
    expect(first([put('june', 'person.woman', 1.5, -14, 180), put('cab', 'vehicle.sedan', 0, 0, 90)], { z: 8 })).toBe('Close-up of CAB from the side');
  });

  it('is of the people in it, whatever small, hollow or hanging thing beside them has a name', () => {
    const TOM = put('tom', 'person.man', 0.8, 0, 180);
    const unnamed = (one: Record<string, unknown>) => ({ ...one, label: undefined });
    const at = (size: string, who: unknown[], subjectIds = ['june']) => told([...who, { op: 'frame_subject', shotId: 'sh1', subjectIds, size, angle: 'front', height: 'eye' }]).clip;
    // In the studio a thing that is given a colour is given its name with it, and people have none until they are named.
    expect(at('MCU', [unnamed(JUNE), put('phone', 'prop.phone', 0.7, -1, 0, { y: 0.8 })])).toMatch(/^Medium close-up from the front, /u);
    expect(at('MS', [unnamed(JUNE), unnamed(TOM), put('booth', 'prop.phoneBooth', 0.4, -3, 0)], ['june', 'tom'])).toMatch(/^(?:Medium|Full) shot from the front, /u);
    // In a door, in a chair, under a roof or a lamp: it is before them, round them or over them, and they are who is seen.
    expect(at('FS', [JUNE, put('door', 'furniture.doorOpen', 0, 0, 0)])).toMatch(/^Full shot from the front, /u);
    expect(at('MS', [JUNE, TOM, put('pavilion', 'prop.gazebo', 0.4, 0, 0)], ['june', 'tom'])).toMatch(/^(?:Medium|Full) shot from the front, /u);
    expect(at('MS', [JUNE, TOM, put('lamp', 'furniture.chandelier', 0.4, 0, 0)], ['june', 'tom'])).toMatch(/^(?:Medium|Full) shot from the front, /u);
    const sits = { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: 0, z: 0, gait: 'sit' }] };
    expect(at('FS', [JUNE, sits, put('wheels', 'furniture.wheelchair', 0, 0, 180)])).not.toContain('WHEELS');
    // Before a bus that fills the width.
    expect(told([JUNE, put('bus', 'vehicle.bus', 0, -4, 90), still({ z: 12 })]).clip).toMatch(/ facing JUNE, /u);
  });

  it('measures the height by whom it shows, and says where it looks up, down, or straight down', () => {
    const at = (who: unknown, mark: Record<string, number>) => told([who, still(mark)]).clip.replace(/^[^,]*, |\. The camera.*$/gu, '');
    expect([0.1, 0.5, 0.9, 1.3, 1.6, 2.2].map((y) => at(JUNE, { y }))).toEqual(['at ground level', 'at knee height', 'at hip height', 'at chest height', 'at eye level', 'from above head height']);
    expect(at(JUNE, { y: 6, tiltDeg: -40 })).toBe('from high above, looking down');
    expect(at(JUNE, { y: 0.4, z: 3, tiltDeg: 18 })).toBe('at knee height, looking up');
    // The same metre is the hip of a man and the eyes of a child.
    expect(at(put('leo', 'person.man', 0, 0, 180), { y: 1 })).toBe('at hip height');
    expect(at(put('mia', 'person.child', 0, 0, 180), { y: 1 })).toBe('at eye level');
    // Of a car or a bus, whoever would stand beside it: a bus is no lower for being tall.
    expect(at(put('bus', 'vehicle.bus', 0, 0, 90), { y: 3, z: 14 })).toBe('from above head height');
    expect(at(put('bus', 'vehicle.bus', 0, 0, 90), { y: 6, z: 14, tiltDeg: -15 })).toBe('from high above, looking down');
    expect(told([JUNE, still({ y: 8, z: 0, tiltDeg: -90 })])).toEqual({
      clip: 'Extreme wide shot from directly above. The camera holds still throughout.',
      words: 'Extreme wide shot from directly above, 35 mm lens, 8 m up. The camera holds still throughout.',
    });
  });

  it('measures the height from what they stand on or fly at, and of nobody from the floor it looks at', () => {
    const at = (who: unknown[], mark: Record<string, number>) => told([...who, still(mark)]).words.replace(/^.*? lens, |\. The camera.*$/gu, '');
    const jet = put('jet', 'vehicle.plane', 0, 0, 90, { y: 80 });
    expect(at([jet], { y: 82, z: 30 })).toBe('level with JET (82 m)');
    expect(at([jet], { y: 1.6, z: 60, tiltDeg: 53 })).toBe('from below (1.6 m), looking up');
    expect(at([jet], { y: 110, z: 40, tiltDeg: -35 })).toBe('from above (110 m), looking down');
    expect(at([put('gull', 'animal.bird', 0, 0, 90, { y: 30 })], { y: 30.35, z: 1 })).toBe('level with GULL (30.4 m)');
    // On a roof or a balcony, by whoever is up there.
    expect(at([put('june', 'person.woman', 0, 0, 180, { y: 20 })], { y: 21.5, z: 5 })).toBe('at eye level (1.5 m)');
    expect(at([put('june', 'person.woman', 0, 0, 180, { y: 3 })], { y: 1.2, z: 5, tiltDeg: 25 })).toBe('from below (1.2 m), looking up');
    // Nobody in view: the top of a block it looks along, or the floor of somebody near by, but no table's.
    const block = put('block', 'prim.cube', 0, 0, 0, { y: 16, scale: 4, label: undefined });
    expect(at([block], { y: 21.5, z: 5 })).toBe('at eye level (1.5 m)');
    expect(at([put('june', 'person.woman', 0, 9, 180, { y: 20 })], { y: 21.5, z: 5 })).toBe('at eye level (1.5 m)');
    expect(at([{ ...block, z: 10 }], { y: 21.5, z: 5, tiltDeg: -30 })).toBe('from high above (21.5 m), looking down');
    expect(at([put('table', 'furniture.diningTable', 0, 0, 0, { label: undefined })], { z: 5 })).toBe('at eye level (1.5 m)');
    // Nor the top of a large tent, a bus shelter or a skip.
    for (const [assetId, scale] of [['prop.tent', 2], ['prop.busShelter', 1], ['prop.dumpster', 2], ['prop.soccerGoal', 1]] as const) {
      expect(at([put('t', assetId, 0, 0, 0, { scale, label: undefined })], { y: 6, z: 3, tiltDeg: -30 })).toBe('from high above (6 m), looking down');
    }
  });

  it('measures the height of a thing or an animal from the floor under whatever holds it', () => {
    const at = (who: unknown[], mark: Record<string, number>) => told([...who, still(mark)]).words.replace(/^.*? lens, |\. The camera.*$/gu, '');
    const held = (assetId: string, y: number) => put('it', assetId, 0, 0, 0, { y });
    const under = (assetId: string, y = 0, extra = {}) => put('under', assetId, 0, 0, 0, { label: undefined, y, ...extra });
    // A bottle on a table, a television on its stand, a picture on a wall, a cat on a counter.
    expect(at([under('furniture.diningTable'), held('prop.bottle', 0.76)], { y: 0.95, z: 1.1, tiltDeg: -2, focalLengthMm: 50 })).toBe('at hip height (1 m)');
    expect(at([under('furniture.sideTable'), held('furniture.tv', 0.6)], { y: 1.1, z: 2.5 })).toBe('at chest height (1.1 m)');
    expect(at([held('prop.pictureFrame', 1.4)], { y: 1.6, z: 1.5 })).toBe('at eye level (1.6 m)');
    expect(at([under('furniture.counter'), held('animal.cat', 0.95)], { y: 1.1, z: 1.5 })).toBe('at chest height (1.1 m)');
    // A plinth holds it like a table does. On a stage 4 m up; and on a roof that nothing is there for but whoever stands on it.
    const STAGE = put('stage', 'prim.cube', 0, 0, 0, { scale: 4, y: 0, label: undefined });
    expect(at([under('prim.cube', 0, { scale: 1.2 }), held('prop.bottle', 1.2)], { y: 1.5, z: 1.1, focalLengthMm: 50 })).toBe('at eye level (1.5 m)');
    expect(at([STAGE, { ...under('furniture.diningTable', 4) }, held('prop.bottle', 4.76)], { y: 5, z: 1.1, focalLengthMm: 50 })).toBe('at hip height (1 m)');
    expect(at([STAGE, held('animal.horse', 4)], { y: 5.5, z: 5 })).toBe('at eye level (1.5 m)');
    expect(at([put('leo', 'person.man', 2, 3, 0, { y: 20, label: undefined }), held('prop.bottle', 20.76)], { y: 21, z: 1.1, focalLengthMm: 50 })).toBe('at hip height (1 m)');
    // Not from a low stage that somebody else stands on near by, but from where its table stands; nor from the crate on the table.
    const [SINGER, CRATE] = [put('ada', 'person.woman', 3, -2, 0, { y: 0.5, label: undefined }), under('prop.crate', 0.76)];
    expect(at([SINGER, under('furniture.diningTable'), held('prop.bottle', 0.76)], { y: 0.95, z: 1.1, focalLengthMm: 50 })).toBe('at hip height (1 m)');
    expect(at([SINGER, { ...under('furniture.diningTable'), entityId: 'table' }, CRATE, held('prop.bottle', 1.56)], { y: 1.6, z: 1.1, focalLengthMm: 50 })).toBe('at eye level (1.6 m)');
    // A car on the stage is driven there.
    expect(at([STAGE, put('cab', 'vehicle.sedan', 0, 0, 90, { y: 4 })], { y: 5.5, z: 8 })).toBe('at eye level (1.5 m)');
  });

  it('takes the size of a person from the shot report, from above too, and says "directly" from 75 degrees', () => {
    const NAMES: Record<string, string> = { EWS: 'extreme wide shot', WS: 'wide shot', FS: 'full shot', MS: 'medium shot', MCU: 'medium close-up', CU: 'close-up', ECU: 'extreme close-up' };
    const lies = { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: 0, z: 0, gait: 'lie' }] };
    const sizes = [
      [JUNE, still({ y: 5, z: 0, tiltDeg: -90 })],
      [JUNE, still({ y: 3.4, z: 0, tiltDeg: -90 })],
      [JUNE, lies, still({ y: 3.4, z: 0, tiltDeg: -90 })],
      [JUNE, lies, still({ y: 2.2, z: 0, tiltDeg: -90 })],
      [JUNE, still({ y: 6, z: 2.6, tiltDeg: -62 })],
    ].map((ops) => {
      const doc = build(ops);
      return [toldOf(doc).clip.toLowerCase().replace(/ (?:from|facing) .*$/u, ''), NAMES[buildLayoutShotReport(doc, 'sh1').subjects[0]!.samples[0]!.size!]];
    });
    for (const [said, reported] of sizes) expect(said).toBe(reported);
    expect(new Set(sizes.map(([said]) => said)).size).toBeGreaterThan(2);

    const from = (tiltDeg: number) => told([JUNE, still({ y: 6, z: 1.4, tiltDeg })]).clip.replace(/^.*?(?=from)|\. The camera.*$/gu, '');
    expect(from(-62)).toBe('from the front, from high above, looking down');
    expect(from(-74)).toBe('from the front, from high above, looking down');
    expect(from(-75)).toBe('from directly above');

    // Nor does the rest of the prompt say which way they face, or how tall they stand in it.
    const above = [JUNE, still({ y: 3.4, z: 0, tiltDeg: -90 })];
    expect(handed(above, 'wan-2.7').parts.shot).toBe('JUNE is the blue figure in the centre.');
    expect(handed(above, 'kling-3.0-turbo').parts.shot).toBe('First frame: JUNE in the centre (50% across).');
    expect(cameraTold(viewLayoutShot(build(above), 'sh1'), true).brief).toBe('35 mm lens, 3.4 m up, looking straight down.');
    // The same straight up: a plane's belly has no front.
    const below = [put('jet', 'vehicle.plane', 0, 0, 90, { y: 60 }), still({ z: 0, tiltDeg: 88 })];
    expect(told(below).words).toBe('Close-up of JET from directly below, 35 mm lens, 1.5 m up. The camera holds still throughout.');
    expect(handed(below, 'wan-2.7').parts.shot).toBe('JET is the blue airplane in the centre.');
    expect(cameraTold(viewLayoutShot(build(below), 'sh1'), true).brief).toBe('35 mm lens, 1.5 m up, looking straight up.');
  });

  it('says that a camera is tipped, to a model that is not shown it', () => {
    const tipped = told([JUNE, still({ rollDeg: 18 })]);
    expect(tipped.words).toBe('Wide shot from the front, 35 mm lens, at eye level (1.5 m), tipped 18° to one side. The camera holds still throughout.');
    expect(tipped.clip).not.toContain('tipped');
  });

  it('says "opens on" wherever the size, the side or the height is another by the end, and only there', () => {
    const goes = (...marks: Array<Record<string, unknown>>) => ({ op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: marks.map((mark) => ({ x: 0, z: 0, ...mark })) });
    // She walks aside and back, as near as she was, and ends with her back to it.
    expect(told([JUNE, goes({ time: 0, gait: 'walk' }, { time: 3, x: 1, z: 1, gait: 'walk' }, { time: 5, x: 1, gait: 'walk' }), still()]).clip).toMatch(/^Opens on a wide shot from the front, /u);
    // She stands up, and the camera is no longer level with her eyes.
    expect(told([JUNE, goes({ time: 0, gait: 'sit' }, { time: 3, z: 0.1, gait: 'stand' }), still({ y: 1.1 })]).clip).toMatch(/^Opens on a wide shot from the front, at eye level\./u);
    expect(told([JUNE, goes({ time: 0, gait: 'stand' }, { time: 3, z: 0.1, gait: 'stand' }), still()]).clip).toMatch(/^Wide shot from the front, /u);
    // She walks away with her back to it, and comes back.
    expect(told([JUNE, goes({ time: 0, gait: 'walk' }, { time: 1, z: 0.5, gait: 'walk' }, { time: 5, z: -0.5, gait: 'walk' }, { time: 8, z: 0.4, gait: 'walk' }), still()]).clip).toMatch(/^Opens on a wide shot from the front, /u);
  });

  it('gives one side for all of them, and names whom it is of where they are turned different ways', () => {
    const pair = (kai: number, ren: number) => told([put('kai', 'person.man', -0.6, 0.6, kai), put('ren', 'person.man', 0.9, 0, ren), still({ z: 7 })]).clip.split(',')[0];
    expect(pair(-90, 90)).toBe('Wide shot from the side');
    expect(pair(0, 0)).toBe('Wide shot from behind');
    expect(pair(0, 180)).toBe('Wide shot from behind KAI');
    expect(pair(180, 0)).toBe('Wide shot facing KAI');
    expect(pair(90, 180)).toBe('Wide shot from the side of KAI');
  });

  it('says how it opens where somebody then comes nearer, and only the height where nobody is in view', () => {
    const walks = [put('june', 'person.woman', 0, -8, 180), { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: 0, z: -8, gait: 'walk' }, { time: 7, x: 0, z: 3.6, gait: 'walk' }] }];
    expect(told([...walks, still()]).clip).toBe('Opens on an extreme wide shot from the front, at eye level. The camera holds still throughout.');
    expect(told([still()])).toEqual({ clip: 'At eye level. The camera holds still throughout.', words: '35 mm lens, at eye level (1.5 m). The camera holds still throughout.' });
  });
});

describe('what the camera costs a long prompt', () => {
  const walk = (index: number) => {
    const [x, z] = [(index % 5) * 1.4, -Math.floor(index / 5) * 2];
    return { op: 'set_marks', shotId: 'sh1', entityId: `p${index}`, marks: [{ time: 0, x: x - 2.8, z, gait: 'walk' }, { time: 3 + index / 2, x: x - 2, z: z + 1, gait: 'walk' }] };
  };
  const FIGHT = [
    { op: 'update_shot', shotId: 'sh1', durationS: 10, notes: 'They settle it on the roof.' },
    put('marco', 'person.man', -1, 0, -90),
    put('lin', 'person.woman', 1, 0, 90),
    { op: 'choreograph_entities', shotId: 'sh1', entityIds: ['marco', 'lin'], kind: 'fight', hitsPerSecond: 1.5, seed: 3 },
  ];
  const WALKERS = [
    { op: 'update_shot', shotId: 'sh1', durationS: 10 },
    ...Array.from({ length: 10 }, (_, index) => put(`p${index}`, index % 2 ? 'person.man' : 'person.woman', (index % 5) * 1.4 - 2.8, -Math.floor(index / 5) * 2, 180)),
    ...Array.from({ length: 10 }, (_, index) => walk(index)),
  ];
  // It waits a second, then makes three moves.
  const MOVES = keys({ time: 0, holdS: 1, y: 1.2, focalLengthMm: 28 }, { time: 3, x: 1, y: 1.2, z: 5, panDeg: 10, focalLengthMm: 28 }, { time: 5, y: 2, z: 5, tiltDeg: -5 }, { time: 7, y: 2, z: 5, tiltDeg: -5 });
  const moments = (action = '') => action.match(/(?:^| )[\d.]+(?: to [\d.]+)? s, /gu)?.length ?? 0;

  // As many as each model was told before a prompt said anything of a camera beside a clip. More is fine.
  const BLOWS: Record<number, string> = {
    15: 'seedance-2 seedance-2-5 seedance-2-6 seedance-2-5-flash seedance-2-6-flash minimax-h3 wan-3.0 wan-3.0-prime happywan magi-2 kling-4.5-preview',
    14: 'kling-4.0 kling-4.0-flash',
    13: 'wan-2.7',
    12: 'kling-o3 happywan-prime ltx-2.5-fast ltx-2.5-pro',
    10: 'kling-3.0-video vidu-q4 pixverse-v7',
    9: 'seedance-2-fast seedance-2-mini',
    8: 'hailuo-2.3',
    7: 'kling-3.0-turbo happyhorse-1.1 gemini-omni-video gemini-omni-1.1-flash gemini-omni-1.2-flash veo-3.1 grok-imagine-video grok-imagine-video-1.5 muse-video-2.0',
    3: 'pixverse-v6 pixverse-v6-max',
  };
  const WALKS: Record<number, string> = {
    8: 'seedance-2 seedance-2-5 seedance-2-6 seedance-2-5-flash seedance-2-6-flash minimax-h3 wan-2.7 wan-3.0 wan-3.0-prime happywan magi-2 kling-4.5-preview',
    6: 'seedance-2-fast seedance-2-mini',
    5: 'kling-4.0 kling-4.0-flash',
    4: 'kling-o3 happywan-prime ltx-2.5-fast ltx-2.5-pro',
    3: 'kling-3.0-video vidu-q4 pixverse-v7 gemini-omni-video gemini-omni-1.1-flash',
    2: 'hailuo-2.3',
    1: 'kling-3.0-turbo happyhorse-1.1 veo-3.1 muse-video-2.0',
  };
  /** The models told fewer than that, or not told when it holds still, whatever else had to go. */
  const short = (ops: unknown[], camera: unknown, before: Record<number, string>, holds: RegExp): string[] => {
    const doc = build([...ops, camera]);
    return Object.entries(before).flatMap(([count, ids]) =>
      ids.split(' ').flatMap((id) => {
        const { parts } = buildLayoutHandoff(doc, 'sh1', layoutHandoffModel(models.find((model) => model.id === id)!)!);
        return moments(parts.action) < Number(count) || !holds.test(parts.camera!) ? [`${id}: ${moments(parts.action)} of ${count}, ${parts.camera}`] : [];
      }),
    );
  };

  it.each([
    ['a blow of a fight', FIGHT, BLOWS],
    ['a walk of ten', WALKERS, WALKS],
  ])('is never %s, on any model', (_, ops, before) => {
    expect(short(ops, MOVES, before, /(?:^|\. )The camera holds still until 1 s\b.*holds still\.$/u)).toEqual([]);
  });

  it('is no blow and no walk for a camera of many keys either, which counted for one move and is told wait by wait', () => {
    const wide = { y: 1.2, focalLengthMm: 28 };
    const six = keys({ time: 0, ...wide, z: 7 }, { time: 1, ...wide }, { time: 4, ...wide }, { time: 5, ...wide, x: 1 }, { time: 8, ...wide, x: 1 }, { time: 9, ...wide, x: 1, z: 5 });
    const waits = /holds still until 4 s\b.*holds still until 8 s\b.*holds still\.$/u;
    expect(short(FIGHT, six, { 14: 'kling-o3 happywan-prime', 11: 'hailuo-2.3', 8: 'kling-3.0-turbo veo-3.1', 7: 'pixverse-v6' }, waits)).toEqual([]);
    expect(short(WALKERS, six, { 5: 'kling-4.0', 2: 'hailuo-2.3', 1: 'kling-3.0-turbo veo-3.1' }, waits)).toEqual([]);
  });

  it('is the size, the side and the height, which give way before a blow does', () => {
    const doc = build([...FIGHT, still({ y: 1.2, focalLengthMm: 28 })]);
    const model = layoutHandoffModel(models.find(({ id }) => id === 'happywan')!)!;
    const roomFor = (most: number) => buildLayoutHandoff(doc, 'sh1', { ...model, wordsFor: () => ({ fewest: 1, most }) });
    const [roomy, tight, short] = [roomFor(300), roomFor(205), roomFor(160)];
    expect(roomy.parts.camera).toBe('Wide shot from the side, at chest height. The camera holds still throughout.');
    expect(roomy.left_out).toEqual([]);
    // No blow is gone yet, and there is no more room.
    expect(tight.parts.camera).toBe('The camera holds still throughout.');
    expect(moments(tight.parts.action)).toBe(moments(roomy.parts.action));
    expect(tight.left_out).toEqual(['Wide shot from the side, at chest height.']);
    expect(tight.prompt).toContain('\nCAMERA: The camera holds still throughout.\n');
    expect(short.parts.camera).toBe('The camera holds still throughout.');
    expect(moments(short.parts.action)).toBeLessThan(moments(roomy.parts.action));
  });
});

describe('of what has a size of its own', () => {
  const box = (x: number, y: number, z: number) => ({ shape: 'box', size: { x, y, z } });
  const built = (entityId: string, parts: object[], extra = {}) => ({ op: 'build_object', sceneId: 'sc1', entityId, x: 0, z: 0, label: entityId.toUpperCase(), parts, ...extra });
  const crowd = (extra: Record<string, unknown> = {}) => ({ op: 'add_crowd', sceneId: 'sc1', entityId: 'fans', count: 200, x: 0, z: -20, label: 'FANS', headingDeg: 180, ...extra });
  const wordsOf = (...ops: unknown[]) => told(ops).words;

  it('a crowd is as large as the nearest of it, and has a side only where all face one way', () => {
    expect(wordsOf(crowd({ arrangement: 'rows' }), still({ y: 2, z: 12, focalLengthMm: 24 }))).toMatch(/^Extreme wide shot from the front, 24 mm lens/u);
    expect(wordsOf(crowd({ count: 60, z: 0 }), still({ y: 1.6, focalLengthMm: 50 }))).toMatch(/^Medium shot from the front, 50 mm lens/u);
    expect(wordsOf(crowd({ count: 120, z: 0, arrangement: 'ring', widthM: 24, depthM: 24 }), still({ y: 1.6, z: 0 }))).toMatch(/^Wide shot, 35 mm lens/u);
  });

  it('a height is over the stage they stand on, built or a shape of its own size', () => {
    const above = { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 2.7, z: 4, panDeg: 0, tiltDeg: 0, focalLengthMm: 35 } };
    const ana = put('ana', 'person.woman', 0, 0, 180, { y: 1.2 });
    expect(wordsOf(ana, built('stage', [box(10, 1.2, 8)]), above)).toContain('at eye level (1.5 m)');
    expect(wordsOf(ana, put('stage', 'prim.cube', 0, 0, 0, { size: { x: 10, y: 1.2, z: 8 } }), above)).toContain('at eye level (1.5 m)');
    // Of a set of steps, the step that is under the camera.
    const steps = built('steps', [box(10, 2.4, 3), { ...box(10, 1.2, 8), z: 0 }]);
    expect(wordsOf(put('ana', 'person.woman', 0, 0, 180, { y: 2.4 }), steps, { ...above, mark: { ...above.mark, y: 3.9 } })).toContain('at eye level (1.5 m)');
  });

  it('a camera in a helicopter looks out of it, and one over its tail does not', () => {
    const helicopter = put('heli', 'vehicle.helicopter', 0, 0, 0);
    expect(wordsOf(helicopter, still({ y: 1.9, z: 0, focalLengthMm: 24 }))).toMatch(/^From inside HELI, looking out ahead/u);
    expect(wordsOf(helicopter, still({ y: 1.9, z: 4, focalLengthMm: 24 }))).not.toContain('inside');
  });
});

describe('what is set at moments of the camera', () => {
  const REN = put('ren', 'person.man', 1.4, -2, 180);
  const shakes = (...list: Array<Record<string, unknown>>) => ({ op: 'set_camera_shakes', shotId: 'sh1', shakes: list });
  const focus = (...pulls: Array<Record<string, unknown>>) => ({ op: 'set_focus', shotId: 'sh1', pulls });

  it('is told with its seconds: a jolt, a rumble, and whom the focus goes to', () => {
    const { words, clip } = told([JUNE, REN, still(), shakes({ atS: 1 }, { atS: 2.5 }, { atS: 3, durationS: 1.5, feel: 'rumble' }), focus({ atS: 0, on: 'june', overS: 0 }, { atS: 3, on: 'ren', overS: 1 })]);
    expect(words).toMatch(/The camera stays in its place throughout\. The camera jolts at 1 and 2\.5 s\. The camera trembles from 3 to 4\.5 s\. The focus is on JUNE, then goes to REN from 3 to 4 s\.$/u);
    // The clip shows the camera shaken and nothing of a focus: beside it both are said.
    expect(clip).toMatch(/The camera stays in its place throughout\. The camera jolts at 1 and 2\.5 s\. The camera trembles from 3 to 4\.5 s\. The focus is on JUNE, then goes to REN from 3 to 4 s\.$/u);
    expect(told([JUNE, still()]).words).not.toMatch(/jolt|focus/u);
    expect(told([JUNE, still(), focus({ atS: 2, on: 'june', overS: 0 })]).words).toMatch(/The focus goes to JUNE at 2 s\.$/u);
    expect(told([JUNE, still(), shakes(...Array.from({ length: 8 }, (_, index) => ({ atS: index * 0.5, durationS: 0.2 })))]).words).toContain('The camera jolts at 0, 0.5, 1, 1.5, 2, 2.5 s and 2 more times.');
  });

  it('is a jump where the camera jumps, and no move of metres in no time', () => {
    const { words } = told([JUNE, keys({ time: 0 }, { time: 2 }, { time: 2.04, x: 4, z: 3, panDeg: 50 }, { time: 5, x: 4, z: 3, panDeg: 50 })]);
    expect(words).toContain('Then it jumps to another place at 2 s, as a cut does.');
    expect(words).not.toMatch(/quickly/u);
  });

  const move = (presetId: string, fromS: number, toS: number) => ({ op: 'apply_camera_move', shotId: 'sh1', subjectId: 'june', presetId, fromS, toS });
  /** What the camera does, without the size of its picture. */
  const does = (...ops: unknown[]) => told([JUNE, still(), ...ops]).words.replace(/^.*? \(1\.5 m\)\. /u, '');

  it('is each move of a shot that has several, and when it holds between them', () => {
    expect(does(move('pedestal-up', 1, 2), move('orbit-90-left', 4, 6))).toMatch(
      /^The camera holds still until 1 s\. Then it (?:slowly |quickly )?rises, [^.]*(?:\.\d[^.]*)*, from 1 to 2 s\. Then it holds still until 4 s\. Then it (?:quickly )?circles to the right, [\d.]+ m round, from 4 to 6 s\. Then it holds still\.$/u,
    );
    // One straight after the other, with nothing between them, are two all the same.
    const both = does(move('slow-push-in', 1, 3), move('orbit-90-left', 3, 5));
    expect(both).toMatch(/Then it pushes forward, .*, from 1 to 3 s\. Then it (?:quickly )?circles to the right, .*, from 3 to 5 s\. Then it holds still\.$/u);
    expect(both.match(/Then it/gu)).toHaveLength(3);
  });

  it('is one move through the many keys it is made of, whole or in a cut of a film', () => {
    const round = build([JUNE, still(), move('orbit-360', 1, 5)]);
    expect(toldOf(round).words).toMatch(/holds still until 1 s\. Then it quickly circles to the right, all the way round, from 1 to 5 s\. Then it holds still\.$/u);
    const cut = cameraWords(viewLayoutShot(round, 'sh1', { from: 2, to: 3.5 }));
    expect(cut).toMatch(/The camera quickly circles to the right, 14 m round, over the whole shot\.$/u);
  });

  it('is a whip pan as one turn, though its first and last keys stand in one frame with the next', () => {
    const doc = build([JUNE, still(), move('whip-pan', 3, 3.4)]);
    const times = doc.scenes[0]!.shots[0]!.camera.marks.map(({ time }) => time);
    expect(times.some((time, index) => index > 0 && time - times[index - 1]! < 0.01)).toBe(true);
    expect(toldOf(doc).words).toMatch(/The camera holds still until 3 s\. Then it whips 90° to the left, from 3 to 3\.4 s\. Then it holds still\.$/u);
  });

  it('is a whole turn in a quarter of a second as that, and not the short way back', () => {
    expect(does(move('orbit-360', 3, 3.25))).toMatch(/Then it quickly circles to the right, all the way round, from 3 to 3\.3 s\./u);
  });

  it('halts at the keys of a camera that stops at each, and is told so', () => {
    const three = [{ op: 'set_camera_options', shotId: 'sh1', path: 'stops' }, keys({ time: 0 }, { time: 4, z: 4 }, { time: 8, z: 2 })];
    expect(told([JUNE, ...three]).words).toMatch(/pushes forward, 2 m, from 0 to 4 s\. Then it slowly pushes forward, 2 m, from 4 to 8 s\.$/u);
    expect(told([JUNE, three[1]!]).words).toMatch(/pushes forward, 4 m, over the whole shot\.$/u);
  });
});

describe('a camera with many moves', () => {
  const walks = (id: string, marks: Array<Record<string, unknown>>) => ({ op: 'set_marks', shotId: 'sh1', entityId: id, marks });
  const does = (...ops: unknown[]) => told([{ op: 'update_shot', shotId: 'sh1', durationS: 12 }, ...ops]).words.replace(/^.*?(?= The camera )/u, '').trim();
  const at = (entityId: string) => ({ lookAt: { entityId } });
  const CORRIDOR = [
    put('eva', 'person.woman', 0.3, -2.5, 0),
    put('shade', 'person.man', -0.7, -10.7, 180),
    walks('eva', [{ time: 0, x: 0.3, z: -2.5, gait: 'stand', faceHeadingDeg: 0, holdS: 0.8, easeOut: 0 }, { time: 9, x: 0.2, z: 4.6, gait: 'walk', faceHeadingDeg: 0, easeIn: 0, holdS: 3 }]),
  ];
  const FACE = { y: 1.55, focalLengthMm: 35, easeIn: 0, easeOut: 0 };
  const WHIPS = { op: 'set_camera_marks', shotId: 'sh1', marks: [{ time: 0, x: 0.7, z: -4.2, ...at('eva'), ...FACE, holdS: 0.8 }, { time: 6, x: 0.63, z: 0.3, ...at('eva'), ...FACE }, { time: 6.35, x: 0.5, z: 0.6, ...at('shade'), ...FACE }, { time: 8.6, x: 0.5, z: 2.4, ...at('shade'), ...FACE }, { time: 8.95, x: 0.6, z: 2.8, ...at('eva'), ...FACE }, { time: 12, x: 0.45, z: 3.4, ...at('eva'), ...FACE }] };

  it('never loses a whip, and says who is in the picture after it', () => {
    const words = does(...CORRIDOR, WHIPS);
    expect(words).toMatch(/Then it whips 1\d\d° to the (?:left|right), to SHADE, from 6 to 6\.4 s\./u);
    expect(words).toMatch(/Then it whips 1\d\d° to the (?:left|right), to EVA, from 8\.6 to 9 s\./u);
    // She walks backwards, her face to it, and it comes after her.
    expect(words).toMatch(/Then it follows EVA, 4\.\d m, from 0\.8 to 6 s\./u);
    // A model that is shown the clip as well: it is a blur there, and nearly a cut.
    expect(told([{ op: 'update_shot', shotId: 'sh1', durationS: 12 }, ...CORRIDOR, WHIPS]).clip).toMatch(/whips .*to SHADE/u);
  });

  it('never loses a whip among a dozen small moves either', () => {
    const marks = Array.from({ length: 13 }, (_, index) => ({ time: index * 0.9, x: index % 2 ? 0.5 : -0.4, z: 6 - (index % 3) * 0.6 }));
    const words = does(JUNE, put('leo', 'person.man', 9, 6, 90), keys(...marks, { time: 11.1, x: marks[12]!.x, z: marks[12]!.z, panDeg: -90 }, { time: 12, x: marks[12]!.x, z: marks[12]!.z, panDeg: -90 }));
    expect(words).toMatch(/whips 90° to the right, to LEO, from 10\.8 to 11\.1 s\./u);
    expect(words.match(/Then it (?!holds|stays)/gu)!.length).toBeLessThanOrEqual(5);
  });

  it('is told as going along with whom it keeps in its aim, in one sentence, on the side of the way they go', () => {
    const RUN = [JUNE, put('leo', 'person.man', 1, -3, 180), walks('june', [{ time: 0, x: 0, z: 0, gait: 'run' }, { time: 12, x: 0, z: 24, gait: 'run' }]), walks('leo', [{ time: 0, x: 1, z: -3, gait: 'run' }, { time: 12, x: 1, z: 21, gait: 'run' }])];
    const ahead = keys({ time: 0, x: 0.5, z: 6 }, { time: 3, x: 1.2, z: 11 }, { time: 5, x: 0.2, z: 16 }, { time: 12, x: 0.4, z: 30 });
    const words = does(...RUN, ahead, { op: 'aim_lock', shotId: 'sh1', subjectId: 'june' });
    expect(words).toMatch(/^The camera (?:quickly )?goes along ahead of JUNE, 2\d m, over the whole shot\. It keeps JUNE in its aim\.$/u);
    // Behind them both, with the one in front in its aim.
    const behind = keys({ time: 0, x: 0.5, z: -9, panDeg: 180 }, { time: 12, x: 0.5, z: 15, panDeg: 180 });
    expect(does(...RUN, behind, { op: 'aim_lock', shotId: 'sh1', subjectId: 'june' })).toMatch(/follows JUNE, 24 m/u);
    // She walks backwards, and shows it her back: it is ahead of her all the same.
    expect(does(...CORRIDOR, keys({ time: 0, x: 0, z: 1.2 }, { time: 1, x: 0, z: 1.2 }, { time: 9, x: 0, z: 8.3 }))).toMatch(/goes along ahead of EVA, 7\.1 m, from 1 to 9 s/u);
    // It passes by somebody who stands, and somebody who goes the other way.
    expect(does(JUNE, keys({ time: 0, z: 9 }, { time: 12, z: 4 }))).toMatch(/pushes forward, 5 m/u);
    expect(does(JUNE, walks('june', [{ time: 0, x: 0, z: -12, gait: 'walk' }, { time: 12, x: 0, z: 0, gait: 'walk' }]), keys({ time: 0, z: 9 }, { time: 12, z: 4 }))).toMatch(/pushes forward, 5 m/u);
  });

  it('goes along with nobody who only steps to and fro, and stays with somebody after it passed them', () => {
    const steps = walks('june', [0, 2, 4, 6, 8, 10, 12].map((time, index) => ({ time, x: 0, z: index % 2 ? -0.9 : 0, gait: 'walk' })));
    const sinks = keys(...[0, 2, 4, 6, 8, 10, 12].map((time, index) => ({ time, y: 7 - index * 0.8, z: index % 2 ? 6.1 : 7 })));
    const beside = does(JUNE, steps, sinks, { op: 'aim_lock', shotId: 'sh1', subjectId: 'june' });
    expect(beside).toContain('sinks');
    expect(beside).not.toMatch(/goes along|follows/u);
    const runs = walks('june', [{ time: 0, x: 0, z: 0, gait: 'run' }, { time: 12, x: 0, z: -30, gait: 'run' }]);
    const over = keys({ time: 0, y: 2.6, z: 6 }, { time: 2, y: 2.6, z: -11 }, { time: 12, y: 2.6, z: -36 });
    expect(does(JUNE, runs, over, { op: 'aim_lock', shotId: 'sh1', subjectId: 'june' })).toMatch(/passes over JUNE, .*\. Then it (?:quickly )?goes along ahead of JUNE, /u);
  });

  it('passes over a head, and circles nobody it goes straight across', () => {
    const over = does(JUNE, keys({ time: 0, x: -4, y: 2.6, z: 0, panDeg: -90, tiltDeg: -20 }, { time: 12, x: 4, y: 2.6, z: 0, panDeg: 90, tiltDeg: -20 }));
    expect(over).toMatch(/^The camera slowly passes over JUNE, 8 m, over the whole shot\.$/u);
    expect(does(JUNE, keys({ time: 0, x: -4, z: 1.2, panDeg: -73 }, { time: 12, x: 4, z: 1.2, panDeg: 73 }))).toMatch(/^The camera slowly pushes forward, 8 m, turns 146° to the left/u);
    // A push into a face that drifts aside is a push.
    expect(does(JUNE, keys({ time: 0, x: -1.4, z: 4, panDeg: -20 }, { time: 12, x: 0.2, z: 1, panDeg: 12 }))).toMatch(/pushes forward(?: and slides to the right)?, 3\.4 m/u);
    // From before a car to beside it is round it.
    expect(does(JUNE, keys({ time: 0, z: 5 }, { time: 12, x: 5, z: 0, panDeg: 90 }))).toMatch(/circles to the right/u);
  });

  it('is one way round, though it comes nearer and draws back on the way, and two where it turns about', () => {
    const at = (time: number, degrees: number, away: number) => ({ time, x: away * Math.sin((degrees * Math.PI) / 180), z: away * Math.cos((degrees * Math.PI) / 180), panDeg: degrees });
    expect(does(JUNE, keys(at(0, 0, 4), at(3, 25, 5.5), at(6, 50, 4), at(9, 75, 5.5), at(12, 100, 4)))).toMatch(/^The camera (?:slowly )?circles to the right, 1?\d(?:\.\d)? m round, over the whole shot\.$/u);
    expect(does(JUNE, keys(at(0, 0, 5), at(6, 60, 5), at(12, 0, 5)))).toMatch(/circles to the right, .*, from 0 to 6 s\. Then it (?:slowly )?circles to the left, .*, from 6 to 12 s\.$/u);
  });

  it('goes round somebody who walks on meanwhile, whatever way that takes it in the scene, and round nobody who walks past it', () => {
    const walks = [JUNE, { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: 0, z: 0, gait: 'stand' }, { time: 12, x: 4, z: 0, gait: 'walk' }] }];
    const at = (time: number, degrees: number) => {
      const away = (degrees * Math.PI) / 180;
      return { time, x: (4 * time) / 12 + 4 * Math.sin(away), z: 4 * Math.cos(away), panDeg: degrees };
    };
    const words = (marks: Array<Record<string, number>>) => {
      const doc = build([{ op: 'update_shot', shotId: 'sh1', durationS: 12 }, ...walks, keys(...marks)]);
      doc.scenes[0]!.shots[0]!.camera.trackEntityId = 'june';
      return cameraWords(viewLayoutShot(doc, 'sh1'));
    };
    const round = [at(0, 0), at(3, -22.5), at(6, -45), at(9, -67.5), at(12, -90)];
    expect(words(round)).toMatch(/circles to the left, \d(?:\.\d)? m round, over the whole shot\. It keeps JUNE in its aim\.$/u);
    // The layout everybody opens first: a quarter of the way round somebody who walks in.
    const sample = buildSampleLayout();
    expect(cameraWords(viewLayoutShot(sample, sample.scenes[0]!.shots[0]!.id))).toMatch(/The camera circles to the left, 6\.5 m round, over the whole shot\. It keeps AMARA in its aim\.$/u);
    const past = [{ time: 0, x: 2, z: 2 }, { time: 12, x: 2, z: 2.8 }];
    expect(words(past)).not.toMatch(/circles/u);
  });

  it('goes round a car that drives and somebody who runs, and follows whom it stays behind, round a corner too', () => {
    const on = (assetId: string, id: string, way: number, off: { x: number; z: number }, presetId: string) => {
      const from = -way / 2;
      const gait = (name: string) => (assetId.startsWith('person') ? { gait: name } : {});
      return does(
        { op: 'update_shot', shotId: 'sh1', durationS: 8 },
        { op: 'add_entity', sceneId: 'sc1', entityId: id, assetId, x: from, z: 0, headingDeg: -90, label: id.toUpperCase() },
        { op: 'set_marks', shotId: 'sh1', entityId: id, marks: [{ time: 0, x: from, z: 0, ...gait('stand') }, { time: 8, x: from + way, z: 0, ...gait('run') }] },
        { op: 'set_camera', shotId: 'sh1', mark: { x: from + off.x, y: 1.6, z: off.z, lookAt: { x: from, y: 1, z: 0 } } },
        { op: 'apply_camera_move', shotId: 'sh1', presetId, subjectId: id },
      );
    };
    expect(on('vehicle.sedan', 'taxi', 90, { x: -9, z: 0 }, 'orbit-180')).toMatch(/^The camera (?:quickly )?circles to the (?:left|right), /u);
    expect(on('person.woman', 'june', 40, { x: 0, z: 5 }, 'orbit-360')).toMatch(/circles to the (?:left|right), all the way round/u);
    // The shortest there is, and one that ends twice as far off as it began.
    expect(on('person.woman', 'june', 10, { x: -3, z: 0 }, 'orbit-45-low')).toMatch(/circles to the/u);
    expect(on('person.woman', 'june', 15, { x: -3, z: 0 }, 'spiral-out-ascend')).toMatch(/circles to the/u);
    expect(on('vehicle.sedan', 'taxi', 90, { x: -9, z: 0 }, 'follow-behind')).toMatch(/follows TAXI/u);
    // Behind a car that turns off to the side it swings round in the scene, and stays behind it.
    const corner = does(
      { op: 'add_entity', sceneId: 'sc1', entityId: 'taxi', assetId: 'vehicle.sedan', x: 0, z: 0, headingDeg: -90, label: 'TAXI' },
      { op: 'set_marks', shotId: 'sh1', entityId: 'taxi', marks: [{ time: 0, x: 0, z: 0 }, { time: 6, x: 40, z: 0 }, { time: 12, x: 40, z: 40 }] },
      { op: 'set_camera_marks', shotId: 'sh1', marks: [[0, -8, 0], [5, 26, 0], [6, 33, 1], [7, 38, 4], [8, 40, 7], [12, 40, 32]].map(([time, x, z]) => ({ time, x, y: 2, z, lookAt: { x: Math.min(40, (40 * time!) / 6), y: 1, z: Math.max(0, (40 * (time! - 6)) / 6) } })) },
      { op: 'aim_lock', shotId: 'sh1', subjectId: 'taxi' },
    );
    expect(corner).toMatch(/^The camera (?:quickly )?follows TAXI, \d\d m, over the whole shot\./u);
  });

  it('goes round nobody it closes in on from far off, though it ends on their other side', () => {
    // She runs 30 m; it comes from `far` behind her to `near` before her.
    const words = (far: number, near: number, degrees: number) => {
      const marks = Array.from({ length: 7 }, (_, index) => {
        const [x, away, round] = [-15 + 5 * index, far + ((near - far) * index) / 6, ((-90 - (degrees * index) / 6) * Math.PI) / 180];
        return { time: 2 * index, x: x + away * Math.sin(round), y: 1.6, z: away * Math.cos(round), lookAt: { x, y: 1.2, z: 0 }, focalLengthMm: 35 };
      });
      const runs = walks('june', [{ time: 0, x: -15, z: 0, gait: 'run', easeOut: 0 }, { time: 12, x: 15, z: 0, gait: 'run', easeIn: 0 }]);
      return does(put('june', 'person.woman', -15, 0, -90), runs, { op: 'set_camera_marks', shotId: 'sh1', marks }, { op: 'aim_lock', shotId: 'sh1', subjectId: 'june' });
    };
    expect(words(12, 3, 120)).not.toMatch(/circles/u);
    expect(words(6, 4, 120)).toMatch(/circles to the left/u);
  });

  it('turns the way it goes, past half way round and all the way', () => {
    const pans = (every: number, ...degrees: number[]) => does(keys(...degrees.map((panDeg, index) => ({ time: 1 + index * every, z: 0, panDeg: ((panDeg + 180) % 360) - 180 }))));
    expect(pans(2, 0, 90, 180, 270)).toMatch(/turns 270° to the left, from 1 to 7 s/u);
    expect(pans(2, 0, 90, 180, 270, 360)).toMatch(/turns 360° to the left, from 1 to 9 s/u);
    expect(pans(2, 0, 85, 170)).toMatch(/turns 170° to the left/u);
    expect(pans(0.25, 0, 90, 180, 270)).toMatch(/whips 270° to the left/u);
    expect(pans(0.25, 0, 90, 180, 270, 360)).toMatch(/whips 360° to the left/u);
  });

  it('passes over nobody who is not there yet', () => {
    const over = keys({ time: 0, x: -4, y: 2.6, z: 0, panDeg: -90, tiltDeg: -20 }, { time: 12, x: 4, y: 2.6, z: 0, panDeg: 90, tiltDeg: -20 });
    expect(does(JUNE, over, { op: 'set_presence', entityId: 'june', spans: [{ fromS: 9 }] })).not.toMatch(/JUNE/u);
    expect(does(JUNE, over, { op: 'set_presence', entityId: 'june', spans: [{ fromS: 4 }] })).toMatch(/passes over JUNE/u);
  });

  it('is a slow push and then a crash, though both go the same way', () => {
    const words = does(JUNE, keys({ time: 0, z: 9 }, { time: 10, z: 6 }, { time: 10.8, z: 2.4 }, { time: 12, z: 2.4 }));
    expect(words).toMatch(/slowly pushes forward, 3 m, from 0 to 10 s\. Then it quickly pushes forward, 3\.6 m, from 10 to 10\.8 s\. Then it holds still\.$/u);
  });

  it('has no move of its own of what is over at once, or a tenth of the way', () => {
    // A nudge aside for a quarter of a second between two pushes, and a hair of a drift at the end.
    const words = does(JUNE, keys({ time: 0, z: 9 }, { time: 5, z: 6.5 }, { time: 5.25, x: 0.2, z: 6.5 }, { time: 11, x: 0.2, z: 3.5 }, { time: 12, x: 0.4, z: 3.5 }));
    expect(words).toMatch(/^The camera slowly pushes forward, 6\.6 m, over the whole shot\.$/u);
  });
});
