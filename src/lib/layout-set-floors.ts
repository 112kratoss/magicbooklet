/**
 * How large the floor of each set is, and where its road runs, in the layout's own axes (metres;
 * a set stands at the origin and no operation moves it).
 *
 * The sets are drawn by the vendored viewport, which is the only code that knows their shape and
 * loads three.js, so the server cannot ask it. These are its measures written down, and
 * `layout-set-floors.test.ts` builds every set and holds this table to what is drawn. A set's
 * `footprint` in the engine's catalogue is a rough radius and is not its floor.
 *
 * What is not here, because no test measures it: pavements, walls, and what stands in a set.
 */

export interface LayoutSetFloor {
  x: readonly [number, number];
  z: readonly [number, number];
  /** The asphalt of a street: it runs the whole floor along this axis, centred at this place on the other. */
  road?: { along: 'x' | 'z'; centre: number; width: number };
}

const floor = (width: number, depth: number, roadWidth?: number): LayoutSetFloor => ({
  x: [-width / 2, width / 2],
  z: [-depth / 2, depth / 2],
  ...(roadWidth === undefined ? {} : { road: { along: 'z', centre: 0, width: roadWidth } }),
});

/** By the set's asset id; null for the sky, which has no floor to stand on. */
export const LAYOUT_SET_FLOORS: Readonly<Record<string, LayoutSetFloor | null>> = {
  'env.houseInterior': floor(20, 20),
  'env.houseExterior': floor(20, 20),
  'env.cityStreet': floor(30, 30, 8),
  'env.store': floor(20, 20),
  'env.nightclub': floor(20, 20),
  'env.office': floor(20, 20),
  'env.warehouse': floor(24, 24),
  'env.carInterior': floor(1.8, 3.2),
  'env.busInterior': floor(2.5, 11),
  'env.planeCabin': floor(3.2, 12),
  'env.field': floor(30, 30),
  'env.desert': floor(30, 30),
  'env.parkingLot': floor(20, 20),
  'env.alley': floor(5, 20),
  'env.rooftop': floor(12, 12),
  'env.restaurant': floor(20, 20),
  'env.hospitalRoom': floor(16, 16),
  'env.classroom': floor(20, 20),
  'env.gym': floor(20, 20),
  'env.courtroom': floor(20, 20),
  'env.subwayPlatform': floor(20, 30),
  'env.beach': floor(30, 30),
  'env.forest': floor(30, 30),
  'env.bar': floor(20, 20),
  'env.stage': floor(20, 20),
  'env.trainInterior': floor(3, 16),
  'env.boatInterior': floor(4, 10),
  'env.postOffice': floor(16, 16),
  'env.supermarket': floor(24, 24),
  'env.movieTheater': floor(20, 20),
  'env.indoorMall': floor(28, 28),
  'env.hotelLobby': floor(20, 20),
  'env.hotelRoom': floor(16, 16),
  'env.diner': floor(16, 16),
  'env.coffeeShop': floor(16, 16),
  'env.policeStation': floor(20, 20),
  'env.church': floor(22, 22),
  'env.schoolHallway': floor(5, 20),
  'env.airportTerminal': floor(30, 30),
  'env.casino': floor(20, 20),
  'env.parkingGarage': floor(28, 28),
  'env.stripMall': floor(40, 40),
  'env.outdoorMall': floor(36, 36),
  'env.residentialStreet': floor(36, 36, 7),
  'env.downtown': floor(36, 36, 9),
  'env.trainStation': floor(20, 30),
  'env.gasStation': floor(24, 24),
  'env.park': floor(32, 32),
  'env.playgroundPark': floor(22, 22),
  'env.backyard': floor(24, 24),
  'env.constructionSite': floor(26, 26),
  'env.cemetery': floor(26, 26),
  'env.stadium': floor(30, 30),
  'env.sky': null,
  'env.houseFull': floor(16, 12),
  'env.home': { x: [-8, 7], z: [-4, 4] },
};

/** A floor in words: "x -15 to 15 and z -15 to 15". */
export const layoutFloorWords = ({ x, z }: LayoutSetFloor): string => `x ${x[0]} to ${x[1]} and z ${z[0]} to ${z[1]}`;
