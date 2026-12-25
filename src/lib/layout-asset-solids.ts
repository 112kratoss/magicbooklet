/**
 * What the Library's stand-ins that are mostly air are made of, at scale 1: whoever waits in the bus
 * shelter, stands under the streetlight's arm or walks under a wing is not in it, and whoever climbs
 * the stairs is on a step of them. Everything else is the box it is drawn in
 * (`layout-asset-extents.ts`), or as much of it as is round. The shot report asks who is in what by these.
 *
 * Written down as the extents are, and held to the models by `layout-asset-solids.test.ts`.
 */
import type { LayoutPart } from './layout-entity-size';

type Span = readonly [low: number, high: number];
const solid = (shape: LayoutPart['shape'], [x0, x1]: Span, [y0, y1]: Span, [z0, z1]: Span): LayoutPart => ({
  shape,
  position: { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: (z0 + z1) / 2 },
  size: { x: x1 - x0, y: y1 - y0, z: z1 - z0 },
});
const box = (x: Span, y: Span, z: Span): LayoutPart => solid('box', x, y, z);
const pole = (x: number, z: number, radius: number, y: Span): LayoutPart => solid('cylinder', [x - radius, x + radius], y, [z - radius, z + radius]);
const ball = (x: number, y: number, z: number, radius: number): LayoutPart => solid('sphere', [x - radius, x + radius], [y - radius, y + radius], [z - radius, z + radius]);
/** Turned about the line across it, radians. */
const leaning = (part: LayoutPart, x: number): LayoutPart => ({ ...part, turn: { x, y: 0, z: 0 } });
const either = (make: (side: 1 | -1) => LayoutPart): LayoutPart[] => [make(1), make(-1)];
const beside = (side: 1 | -1, low: number, high: number): Span => (side === 1 ? [low, high] : [-high, -low]);

/** What is drawn round, seen from above: nobody is in the corners of its box. */
export const LAYOUT_ROUND_ASSETS: ReadonlySet<string> = new Set(['barrel', 'campfire', 'firepit', 'fountain', 'hotTub', 'kiddiePool', 'rock', 'trampoline', 'trashcan'].map((id) => `prop.${id}`));

export const LAYOUT_ASSET_SOLIDS: Readonly<Record<string, readonly LayoutPart[]>> = {
  'prop.tree': [pole(0, 0, 0.25, [0, 1.6]), ball(0, 2.2, 0, 1.1), ball(0.4, 2.9, -0.2, 0.85)],
  'prop.streetlightSingle': [pole(0, 0, 0.18, [0, 0.3]), pole(0, 0, 0.1, [0, 3.9]), box([-0.04, 0.04], [3.86, 3.94], [-1.1, 0.1]), box([-0.17, 0.17], [3.74, 3.93], [-1.25, -0.75])],
  'prop.stopSign': [pole(0, 0, 0.05, [0, 2.1]), box([-0.3, 0.3], [1.6, 2.2], [-0.03, 0.03])],
  'prop.trafficLight': [pole(0, 0, 0.13, [0, 3]), box([-0.14, 0.14], [2.4, 3.2], [0.03, 0.29])],
  'furniture.curtain': [box([-0.78, -0.22], [0, 2.4], [0.01, 0.11]), box([-0.28, 0.28], [0, 2.4], [-0.09, -0.03]), box([0.22, 0.78], [0, 2.4], [0.01, 0.11]), box([-0.9, 0.9], [2.39, 2.45], [-0.03, 0.03])],
  'furniture.lamp': [pole(0, 0, 0.22, [0, 0.05]), pole(0, 0, 0.03, [0, 1.4]), pole(0, 0, 0.22, [1.35, 1.65])],
  'prop.flagpole': [pole(0, 0, 0.25, [0, 0.15]), pole(0, 0, 0.09, [0, 6.09]), box([-0.02, 0.02], [5.2, 5.9], [-1.1, 0])],
  'prop.patioUmbrellaTable': [pole(0, 0, 0.6, [0.71, 0.77]), pole(0, 0, 0.06, [0, 2.4]), pole(0, 0, 1.3, [2, 2.5])],
  'prop.busShelter': [box([-1.5, 1.5], [2.3, 2.4], [-0.7, 0.7]), box([-1.5, 1.5], [0.2, 2.2], [0.65, 0.71]), ...either((side) => box(beside(side, 1.47, 1.53), [0.2, 2.2], [-0.7, 0.7])), box([-1.2, 1.2], [0.4, 0.5], [0.2, 0.6])],
  // Its net gives way: a ball that is in it has gone in.
  'prop.soccerGoal': [...either((side) => box(beside(side, 1.77, 1.89), [0, 2.44], [-0.06, 0.06])), box([-1.83, 1.83], [2.38, 2.5], [-0.06, 0.06])],
  'prop.basketballHoop': [pole(0, 0, 0.11, [0, 3.05]), box([-0.6, 0.6], [2.55, 3.25], [-0.43, -0.37]), box([-0.26, 0.26], [2.57, 2.63], [-0.85, -0.35])],
  'prop.gazebo': [
    box([-1.06, 1.06], [0, 0.1], [-1.06, 1.06]),
    box([-1.27, 1.27], [2.2, 3.1], [-1.27, 1.27]),
    ...either((x) => box(beside(x, 0.94, 1.04), [0, 2.2], [0.94, 1.04])),
    ...either((x) => box(beside(x, 0.94, 1.04), [0, 2.2], [-1.04, -0.94])),
    ...[0.45, 0.85].flatMap((y) => [box([-0.99, 0.99], [y - 0.03, y + 0.03], [0.965, 1.015]), ...either((x) => box(beside(x, 0.965, 1.015), [y - 0.03, y + 0.03], [-0.99, 0.99]))]),
  ],
  'prop.swingSet': [
    ...either((x) => leaning(box(beside(x, 0.76, 0.84), [0, 2.3], [0.56, 0.64]), 0.25)),
    ...either((x) => leaning(box(beside(x, 0.76, 0.84), [0, 2.3], [-0.64, -0.56]), -0.25)),
    box([-0.95, 0.95], [2.25, 2.35], [-0.05, 0.05]),
    ...either((x) => box(beside(x, 0.2, 0.6), [0.98, 1.02], [-0.09, 0.09])),
    ...either((x) => box(beside(x, 0.38, 0.42), [1, 2.3], [-0.16, 0.16])),
  ],
  'prop.scaffold': [
    ...either((x) => box(beside(x, 0.96, 1.04), [0, 4], [0.56, 0.64])),
    ...either((x) => box(beside(x, 0.96, 1.04), [0, 4], [-0.64, -0.56])),
    ...[2, 4].map((y) => box([-1, 1], [y - 0.04, y + 0.04], [-0.6, 0.6])),
    ...[3, 5].flatMap((y) => either((side) => box([-1, 1], [y - 0.03, y + 0.03], beside(side, 0.57, 0.63)))),
  ],
  'furniture.showerStall': [box([-0.45, 0.45], [0, 0.1], [-0.45, 0.45]), box([-0.45, 0.45], [0.05, 2.05], [0.41, 0.45]), box([-0.45, -0.41], [0.05, 2.05], [-0.45, 0.45]), box([-0.41, -0.29], [1.87, 1.93], [0.29, 0.41])],
  'furniture.doorOpen': [...either((side) => box(beside(side, 0.4, 0.5), [0, 2.1], [-0.08, 0.08])), box([-0.5, 0.5], [1.98, 2.1], [-0.08, 0.08]), box([-0.43, -0.19], [0, 2], [-0.79, 0.01])],
  'prim.stairs': [1, 2, 3, 4, 5].map((step) => box([-0.6, 0.6], [0, step * 0.4], [0.4 - step * 0.4, 0.8 - step * 0.4])),
  'vehicle.plane': [leaning(pole(0, 0, 1.4, [-7.5, 12.5]), Math.PI / 2), box([-9, 9], [2.3, 2.7], [-0.5, 2.5]), box([-0.15, 0.15], [2.65, 5.15], [7.4, 9.4]), box([-3, 3], [2.65, 2.95], [8, 9.6])],
  'vehicle.helicopter': [
    box([-1, 1], [0.65, 2.85], [-3.1, 1.5]),
    box([-1.12, 1.12], [0, 0.98], [-2.6, 1.6]),
    box([-0.5, 0.5], [2.45, 3.05], [-1.05, 1.25]),
    box([-0.5, 0.5], [1.65, 2.65], [0.7, 7.3]),
    box([-0.06, 0.27], [2.05, 3.8], [6, 7.75]),
    box([-1.1, 1.1], [2.16, 2.24], [5.3, 5.9]),
    pole(0, -0.3, 0.3, [2.85, 3.61]),
    pole(0, -0.3, 5.4, [3.49, 3.55]),
  ],
  'vehicle.fighterJet': [
    box([-0.75, 0.75], [1.32, 2.58], [-5.2, 6.4]),
    box([-0.57, 0.57], [1.4, 2.4], [-8.3, -4.9]),
    box([-0.43, 0.43], [2.1, 3.04], [-4.55, -1.85]),
    box([-1.32, 1.32], [1.36, 2.3], [-2.5, 2.7]),
    box([-5.1, 5.1], [1.88, 2.02], [-2.6, 3.3]),
    box([-2.85, 2.85], [1.85, 1.95], [4.4, 6.7]),
    box([-0.86, 0.86], [1.54, 2.36], [6.1, 7.3]),
    ...either((side) => box(beside(side, 0.7, 1.56), [2.38, 4.64], [3.3, 5.9])),
    box([-0.11, 0.11], [0, 1.5], [-3.9, -3.3]),
    ...either((side) => box(beside(side, 1.01, 1.29), [0, 1.5], [1.04, 1.76])),
  ],
};
