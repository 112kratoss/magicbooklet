/**
 * Where someone sits on or in a thing: the seats of a car, the back of a horse, the cushions of a
 * couch. On the thing's own axes, metres from its origin: x across (left is -x), y up, and it faces -z.
 * `y` is the surface sat on, so a sitter's hips are about 0.1 m above it.
 *
 * Measured from what is drawn: `layout-seats.test.ts` holds each open seat to the drawn surface and
 * each seat inside a body to that body. An animal's back rises and falls as it goes by the lift of
 * its belly (`quadrupedPose(...).frames.belly`, layout-creatures.ts).
 */

import type { Entity } from '@/vendor/blockout/engine/types';

export interface LayoutSeat {
  /** How a person names it: 'saddle', 'front-left', 'middle'. */
  name: string;
  x: number;
  y: number;
  z: number;
  /** The way a sitter faces, radians, 0 with the thing itself. */
  heading: number;
  /** Inside a closed body, which hides most of whoever sits there. */
  inside?: true;
}

type Row = readonly [name: string, x: number, y: number, z: number, heading?: number];

const open = (...rows: Row[]): LayoutSeat[] => rows.map(([name, x, y, z, heading = 0]) => ({ name, x, y, z, heading }));
const inside = (...rows: Row[]): LayoutSeat[] => open(...rows).map((seat) => ({ ...seat, inside: true }));
const abreast = (apart: number, y: number, z: number): Row[] => [['left', -apart, y, z], ['middle', 0, y, z], ['right', apart, y, z]];
/** Two in front and two behind, as in a car. The driver's side is whichever the scene has it be. */
const four = (apart: number, y: number, front: number, back: number): LayoutSeat[] =>
  inside(['front-left', -apart, y, front], ['front-right', apart, y, front], ['back-left', -apart, y, back], ['back-right', apart, y, back]);

const SEATS: Readonly<Record<string, readonly LayoutSeat[]>> = {
  'animal.ridingHorse': open(['saddle', 0, 1.55, 0.05], ['behind', 0, 1.64, 0.6]),
  'animal.elephant': open(['saddle', 0, 3, -0.4], ['behind', 0, 2.94, 0.6]),
  'animal.bigCat': open(['saddle', 0, 1.02, 0]),
  'animal.beast': open(['saddle', 0, 2.39, 0.25]),
  'animal.dragon': open(['saddle', 0, 3.27, -0.6]),
  'vehicle.motorcycle': open(['saddle', 0, 1.01, 0.3]),
  'vehicle.bicycle': open(['saddle', 0, 0.92, 0.3]),
  'vehicle.speedboat': open(['helm', 0, 0.99, 0.25], ['back', 0, 0.99, 1.6]),
  'vehicle.boat': open(['front', 0, 1, -2], ['back', 0, 1, 2]),
  'vehicle.sedan': four(0.4, 0.5, -0.25, 0.6),
  'vehicle.suv': four(0.42, 0.75, -0.45, 0.45),
  'vehicle.van': [...four(0.45, 0.9, -1.5, 0), ...inside(['third-left', -0.45, 0.9, 1.1], ['third-right', 0.45, 0.9, 1.1])],
  'vehicle.pickup': [...inside(['front-left', -0.42, 0.75, -1.2], ['front-right', 0.42, 0.75, -1.2]), ...open(['bed', 0, 0.9, 1.2])],
  'vehicle.fighterJet': inside(['cockpit', 0, 1.95, -3.2]),
  'vehicle.helicopter': inside(['front-left', -0.4, 1.4, -1.3], ['front-right', 0.4, 1.4, -1.3], ['back-left', -0.4, 1.4, 0], ['back-right', 0.4, 1.4, 0]),
  'furniture.couch': open(...abreast(0.65, 0.55, -0.02)),
  'furniture.armchair': open(['seat', 0, 0.55, -0.02]),
  'furniture.chair': open(['seat', 0, 0.48, 0]),
  'furniture.stool': open(['seat', 0, 0.65, 0]),
  'furniture.officeChair': open(['seat', 0, 0.7, -0.02]),
  'furniture.wheelchair': open(['seat', 0, 0.54, 0.02]),
  'furniture.toilet': open(['seat', 0, 0.49, 0]),
  'furniture.bed': open(['left-edge', -0.6, 0.55, 0.2, Math.PI / 2], ['right-edge', 0.6, 0.55, 0.2, -Math.PI / 2]),
  'prop.bench': open(...abreast(0.5, 0.48, 0)),
  'prop.hammock': open(['middle', 0, 0.52, 0]),
  'prop.poolLounger': open(['seat', 0, 0.39, 0.1]),
  // Each bench looks over the table to the other.
  'prop.picnicTable': open(['front-left', -0.4, 0.48, -0.62, Math.PI], ['front-right', 0.4, 0.48, -0.62, Math.PI], ['back-left', -0.4, 0.48, 0.62], ['back-right', 0.4, 0.48, 0.62]),
};

/** The seats of a thing at its size, the first being the one to take when none is named; none where nobody sits. */
export function layoutSeats({ assetId, transform: { scale } }: Pick<Entity, 'assetId' | 'transform'>): LayoutSeat[] {
  return (SEATS[assetId] ?? []).map((seat) => ({ ...seat, x: seat.x * scale, y: seat.y * scale, z: seat.z * scale }));
}

/** Every asset someone can sit on or in. */
export const LAYOUT_SEATED_ASSETS: readonly string[] = Object.keys(SEATS);
