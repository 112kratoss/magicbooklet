/**
 * A crowd: 2 to 600 simple people who are one thing in a layout, so that marks, riding, labels and
 * removal work on it as on anything else. Who stands where, and how each of them holds their body, is
 * worked out from the crowd's settings alone, so the same crowd is the same people every time.
 *
 * No three.js: the drawing is layout-crowd-models.ts. Metres and radians, on the crowd's own axes: its
 * people face -z.
 */

import type { Entity, GaitId, V3 } from '@/vendor/blockout/engine/types';

import { footAt } from './layout-creatures';
import { seededRun } from './layout-seeded';

export const LAYOUT_CROWD_ASSET_ID = 'crowd.people';
export const CROWD_ARRANGEMENTS = ['block', 'rows', 'ring', 'line', 'scattered'] as const;
export type CrowdArrangement = (typeof CROWD_ARRANGEMENTS)[number];
export const CROWD_DOINGS = ['stand', 'cheer', 'clap', 'dance', 'sit', 'kneel'] as const;
export type CrowdDoing = (typeof CROWD_DOINGS)[number];
/** `scene`: how many a scene's crowds may have between them, which is about as much to draw as a scene of forty dragons. */
export const CROWD_COUNT = { least: 2, most: 600, scene: 2_000 } as const;
export const CROWD_SIDE_M = { least: 0.5, most: 500 } as const;

export interface LayoutCrowd {
  count: number;
  arrangement: CrowdArrangement;
  widthM: number;
  depthM: number;
  doing: CrowdDoing;
}

export const isLayoutCrowd = ({ assetId }: Pick<Entity, 'assetId'>): boolean => assetId === LAYOUT_CROWD_ASSET_ID;
/** The settings of a crowd, which are its `params`, or null for anything else. */
export const crowdOf = (entity: Pick<Entity, 'assetId' | 'params'>): LayoutCrowd | null => (isLayoutCrowd(entity) && entity.params ? (entity.params as unknown as LayoutCrowd) : null);

/** How many people a scene's crowds have between them. */
export const peopleInCrowds = (entities: readonly Pick<Entity, 'assetId' | 'params'>[]): number => entities.reduce((sum, entity) => sum + (crowdOf(entity)?.count ?? 0), 0);

export type CrowdDetail = 'fine' | 'plain' | 'plainest';
/** How finely each person is drawn, by how many a scene's crowds have between them: thirteen crowds of 150 cost what one of 1,950 would. */
export const crowdDetail = (people: number): CrowdDetail => (people <= 150 ? 'fine' : people <= CROWD_COUNT.most ? 'plain' : 'plainest');

/** What is wrong with how many people a scene's crowds have between them, or null when it is right. */
export function crowdsFault(entities: readonly Pick<Entity, 'assetId' | 'params'>[]): string | null {
  const people = peopleInCrowds(entities);
  return people > CROWD_COUNT.scene ? `the crowds of a scene are at most ${CROWD_COUNT.scene.toLocaleString('en-US')} people between them, and this would be ${people.toLocaleString('en-US')}` : null;
}

/* ----------------------------------------- who stands where ----------------------------------------- */

/** The least room one person takes: shoulder to shoulder, and one behind another. */
const [ACROSS, BEHIND] = [0.5, 0.6];
const FILE = 0.8;
const LOOSE = 0.7;
const TAU = Math.PI * 2;

export interface CrowdPerson {
  x: number;
  z: number;
  /** Their own turn from the way the crowd faces. */
  turn: number;
  /** Their height, against the figure's. */
  tall: number;
  /** 0 to 1: how far they are ahead of the others in whatever they do. */
  phase: number;
  /** Rows go in step, as an army does. */
  inStep: boolean;
}

const fits = (room: number, each: number): number => Math.max(1, Math.floor(room / each + 1e-6));

/** The rings of a ring, from the edge inwards: how wide and long each is, and how many it holds. */
function ringsOf(widthM: number, depthM: number, spacing: number): { a: number; b: number; holds: number }[] {
  const rings = [];
  const empty = Math.max(0.6, Math.min(widthM, depthM) * 0.25);
  for (let a = widthM / 2 - 0.3, b = depthM / 2 - 0.3; Math.min(a, b) >= empty; a -= Math.max(BEHIND, spacing), b -= Math.max(BEHIND, spacing)) {
    const round = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
    rings.push({ a, b, holds: Math.max(1, Math.floor(round / spacing)) });
  }
  return rings;
}

const heldBy = (rings: readonly { holds: number }[]): number => rings.reduce((sum, ring) => sum + ring.holds, 0);

/** How many people there is room for. */
export function crowdRoom({ arrangement, widthM, depthM }: Pick<LayoutCrowd, 'arrangement' | 'widthM' | 'depthM'>): number {
  if (arrangement === 'ring') return heldBy(ringsOf(widthM, depthM, ACROSS));
  if (arrangement === 'line') return fits(widthM, FILE) * fits(depthM, BEHIND);
  if (arrangement === 'scattered') return fits(widthM, LOOSE) * fits(depthM, LOOSE);
  return fits(widthM, ACROSS) * fits(depthM, BEHIND);
}

/** The room a crowd takes when none is given, in the shape it stands in. */
export function crowdSize(count: number, arrangement: CrowdArrangement, given: { widthM?: number; depthM?: number } = {}): { widthM: number; depthM: number } {
  const tidy = (value: number): number => Math.min(CROWD_SIDE_M.most, Math.max(CROWD_SIDE_M.least, Math.ceil(value * 10) / 10));
  if (arrangement === 'line') {
    const widthM = given.widthM ?? 0.9;
    return { widthM, depthM: given.depthM ?? tidy(Math.ceil(count / fits(widthM, FILE)) * 0.9) };
  }
  if (arrangement === 'ring') {
    const deep = count > 90 ? 3 : count > 30 ? 2 : 1;
    const across = tidy(Math.max(3, ((count / deep) * 0.85) / Math.PI + deep * 1.1));
    return { widthM: given.widthM ?? given.depthM ?? across, depthM: given.depthM ?? given.widthM ?? across };
  }
  const area = count * (arrangement === 'scattered' ? 5 : arrangement === 'rows' ? 1 : 1.2);
  const widthM = given.widthM ?? tidy(given.depthM ? Math.max(1, area / given.depthM) : Math.max(1.6, Math.sqrt(area * 1.5)));
  return { widthM, depthM: given.depthM ?? tidy(Math.max(1.2, area / widthM)) };
}

/** What is wrong with a crowd, by its field, in words that say what to send; null when it is right. */
export function crowdFault(crowd: Readonly<Record<string, unknown>>): { field: string; message: string } | null {
  const { count, arrangement, widthM, depthM, doing } = crowd;
  if (!Number.isInteger(count) || (count as number) < CROWD_COUNT.least || (count as number) > CROWD_COUNT.most) return { field: 'count', message: `must be a whole number, ${CROWD_COUNT.least} to ${CROWD_COUNT.most} people` };
  if (!(CROWD_ARRANGEMENTS as readonly unknown[]).includes(arrangement)) return { field: 'arrangement', message: `must be one of ${CROWD_ARRANGEMENTS.join(', ')}` };
  for (const [field, value] of [['widthM', widthM], ['depthM', depthM]] as const) {
    if (typeof value !== 'number' || !(value >= CROWD_SIDE_M.least && value <= CROWD_SIDE_M.most)) return { field, message: `must be ${CROWD_SIDE_M.least} to ${CROWD_SIDE_M.most} metres` };
  }
  if (!(CROWD_DOINGS as readonly unknown[]).includes(doing)) return { field: 'doing', message: `must be one of ${CROWD_DOINGS.join(', ')}` };
  const room = crowdRoom(crowd as unknown as LayoutCrowd);
  if ((count as number) > room) {
    const natural = crowdSize(count as number, arrangement as CrowdArrangement);
    return { field: 'widthM', message: `${widthM} by ${depthM} metres has room for ${room} people in this arrangement, not ${count}: leave out widthM and depthM, or send about ${natural.widthM} by ${natural.depthM}` };
  }
  return null;
}

function placePeople({ count, arrangement, widthM, depthM }: LayoutCrowd): CrowdPerson[] {
  const random = seededRun(count * 7919 + CROWD_ARRANGEMENTS.indexOf(arrangement));
  const people: CrowdPerson[] = [];
  const stand = (x: number, z: number, turn: number): void => void people.push({ x, z, turn, tall: 0.93 + random() * 0.13, phase: random(), inStep: arrangement === 'rows' });
  const either = (most: number): number => (random() * 2 - 1) * Math.max(0, most);

  if (arrangement === 'ring') {
    let spacing = 1.15;
    while (spacing > ACROSS && heldBy(ringsOf(widthM, depthM, spacing)) < count) spacing = Math.max(ACROSS, spacing - 0.05);
    let left = count;
    for (const { a, b, holds } of ringsOf(widthM, depthM, spacing)) {
      const here = Math.min(left, holds);
      if (here === 0) break;
      left -= here;
      // Evenly along the edge, which on a long ring is not evenly by angle.
      const around = [0];
      for (let i = 1; i <= 256; i++) around.push(around[i - 1]! + Math.hypot(a * (Math.cos((i / 256) * TAU) - Math.cos(((i - 1) / 256) * TAU)), b * (Math.sin((i / 256) * TAU) - Math.sin(((i - 1) / 256) * TAU))));
      const first = random();
      for (let i = 0, at = 0; i < here; i++) {
        const along = ((i + first) / here) * around[256]!;
        while (at < 255 && around[at + 1]! < along) at++;
        const angle = ((at + (along - around[at]!) / (around[at + 1]! - around[at]!)) / 256) * TAU;
        const [x, z] = [a * Math.cos(angle), b * Math.sin(angle)];
        stand(x, z, Math.atan2(x, z) + either(0.12));
      }
    }
    return people;
  }
  if (arrangement === 'scattered') {
    let cell = Math.max(LOOSE, Math.sqrt((widthM * depthM) / (count * 1.7)));
    while (cell > LOOSE && fits(widthM, cell) * fits(depthM, cell) < count) cell = Math.max(LOOSE, cell * 0.96);
    const [columns, rows] = [fits(widthM, cell), fits(depthM, cell)];
    const cells = Array.from({ length: columns * rows }, (_, index) => index);
    for (let i = 0; i < count; i++) {
      const pick = i + Math.floor(random() * (cells.length - i));
      [cells[i], cells[pick]] = [cells[pick]!, cells[i]!];
    }
    const [wide, deep] = [widthM / columns, depthM / rows];
    for (const index of cells.slice(0, count)) stand(((index % columns) + 0.5) * wide - widthM / 2 + either((wide - ACROSS) / 2), (Math.floor(index / columns) + 0.5) * deep - depthM / 2 + either((deep - BEHIND) / 2), random() * TAU);
    return people;
  }
  const mostRows = fits(depthM, BEHIND);
  const columns = arrangement === 'line' ? Math.min(count, fits(widthM, FILE)) : Math.min(count, fits(widthM, ACROSS), Math.max(Math.ceil(count / mostRows), Math.round(Math.sqrt((count * widthM) / depthM))));
  const rows = Math.ceil(count / columns);
  const [wide, deep] = [widthM / columns, depthM / rows];
  for (let row = 0, left = count; row < rows; row++, left -= columns) {
    const here = Math.min(left, columns);
    // A drawn-up block is loose and its rows are staggered; rows and lines are straight.
    const loose = arrangement === 'block' && columns > 1;
    for (let i = 0; i < here; i++) {
      const x = (i - (here - 1) / 2) * wide + (loose ? (row % 2 ? 0.2 : -0.2) * wide : 0);
      const z = (row + 0.5) * deep - depthM / 2;
      stand(x + (loose ? either(Math.min(0.3, (wide - ACROSS) / 2)) : 0), z + (loose ? either(Math.min(0.3, (deep - BEHIND) / 2)) : 0), loose ? either(0.25) : 0);
    }
  }
  return people;
}

const placed = new Map<string, CrowdPerson[]>();
/** Everyone in a crowd. Asked for on every frame and by every line of a report, so the last few are kept. */
export function crowdPeople(crowd: LayoutCrowd): readonly CrowdPerson[] {
  const key = `${crowd.count} ${crowd.arrangement} ${crowd.widthM} ${crowd.depthM}`;
  const known = placed.get(key);
  if (known) return known;
  const people = placePeople(crowd);
  if (placed.size >= 32) placed.delete(placed.keys().next().value!);
  placed.set(key, people);
  return people;
}

/** How tall the figure is drawn, and how high it is while seated or on its knees. */
export const FIGURE_M = 1.75;
export const LOW_FIGURE_M = 1.34;
const isLow = (doing: CrowdDoing): boolean => doing === 'sit' || doing === 'kneel';

/** The box everyone stands in, at the crowd's scale 1. */
export function crowdBox(crowd: LayoutCrowd): { min: V3; max: V3 } {
  const people = crowdPeople(crowd);
  const min = { x: Infinity, y: 0, z: Infinity };
  const max = { x: -Infinity, y: 0, z: -Infinity };
  for (const { x, z, tall } of people) {
    min.x = Math.min(min.x, x - 0.3);
    max.x = Math.max(max.x, x + 0.3);
    min.z = Math.min(min.z, z - 0.3);
    max.z = Math.max(max.z, z + 0.3);
    max.y = Math.max(max.y, tall * (isLow(crowd.doing) ? LOW_FIGURE_M : FIGURE_M));
  }
  return { min, max };
}

/** Where everyone's chest is in the scene, for whether they are in the picture. */
export function crowdChests(entity: Pick<Entity, 'assetId' | 'params' | 'transform'>, at: V3, heading: number): V3[] {
  const crowd = crowdOf(entity);
  if (!crowd) return [];
  const { scale } = entity.transform;
  const [sin, cos] = [Math.sin(heading) * scale, Math.cos(heading) * scale];
  const up = (isLow(crowd.doing) ? 0.95 : 1.3) * scale;
  return crowdPeople(crowd).map(({ x, z, tall }) => ({ x: at.x + x * cos + z * sin, y: at.y + up * tall, z: at.z - x * sin + z * cos }));
}

/** Whether anyone in the crowd stands within `radius` of a place, on the crowd's own axes at its scale. */
export const crowdStandsAt = (crowd: LayoutCrowd, scale: number, { x, z }: { x: number; z: number }, radius: number): boolean =>
  crowdPeople(crowd).some((person) => Math.hypot(person.x * scale - x, person.z * scale - z) < radius + 0.2 * scale);

/* --------------------------------------- how each of them stands --------------------------------------- */

const [THIGH, SHIN, UPPER_ARM, FOREARM, TORSO] = [0.455, 0.455, 0.29, 0.33, 0.49];
const [HIP_OUT, SHOULDER_OUT, ANKLE] = [0.1, 0.21, 0.07];
/** Nearly as high as the legs are long: lower, and a crowd stands and walks with bent knees. */
const STANDING_HIP = 0.965;

interface Step {
  /** Metres gone in one round of the legs, the share of it a foot is down, and how high it is lifted. */
  stride: number;
  duty: number;
  lift: number;
  /** How high the hips are carried and how far they rise and fall: low enough for a leg to reach its foot. */
  hip: number;
  bob: number;
  lean: number;
  /** How far the hands swing, and how far they are raised. */
  hands: number;
  raised: number;
}

const GAITS: Readonly<Record<'walk' | 'jog' | 'run', Step>> = {
  walk: { stride: 1.2, duty: 0.6, lift: 0.1, hip: 0.9, bob: 0.012, lean: 0.04, hands: 0.22, raised: 0 },
  jog: { stride: 2.1, duty: 0.4, lift: 0.2, hip: 0.86, bob: 0.03, lean: 0.12, hands: 0.24, raised: 0.26 },
  run: { stride: 2.9, duty: 0.32, lift: 0.3, hip: 0.83, bob: 0.04, lean: 0.2, hands: 0.32, raised: 0.3 },
};

export interface CrowdMoment {
  gait: GaitId;
  speed: number;
  distance: number;
  time: number;
  scale?: number;
}

export interface CrowdFigure {
  /** Their turn from the way the crowd faces, now. */
  turn: number;
  hips: V3;
  neck: V3;
  head: V3;
  /** From the hip or the shoulder, over the knee or the elbow, to the ankle or the hand; left, then right. */
  legs: [V3, V3, V3][];
  arms: [V3, V3, V3][];
  /** The seat under someone who sits, 0 to 1: gone once they are up. */
  seated: number;
}

/** Where the ends of a body are; the knees and elbows follow. Left is -x. */
interface Ends {
  hips: V3;
  lean: number;
  nod: number;
  feet: [V3, V3];
  hands: [V3, V3];
}

const v = (x: number, y: number, z: number): V3 => ({ x, y, z });
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const mixed = (a: V3, b: V3, t: number): V3 => v(mix(a.x, b.x, t), mix(a.y, b.y, t), mix(a.z, b.z, t));
const smooth = (t: number): number => t * t * (3 - 2 * t);
const both = (of: (side: -1 | 1) => V3): [V3, V3] => [of(-1), of(1)];

function resting(doing: CrowdDoing, time: number, phase: number): Ends {
  const own = phase * TAU;
  const sway = Math.sin(time * 0.8 + own) * 0.012;
  const tempo = 0.85 + ((phase * 7.31) % 1) * 0.3;
  const standing: Ends = {
    hips: v(sway, STANDING_HIP, 0),
    lean: 0.01 * Math.sin(time * 1.1 + own),
    nod: 0,
    feet: both((side) => v(side * 0.12, ANKLE, side * 0.03)),
    hands: both((side) => v(side * 0.29, 0.84, -0.06 + 0.01 * Math.sin(time + own))),
  };
  switch (doing) {
    case 'cheer': {
      // Half of them jump; all of them have their arms up, and not all in time.
      const beat = Math.abs(Math.sin(Math.PI * (time * 1.6 * tempo + phase)));
      const up = phase < 0.5 ? 0.16 * beat : 0;
      return {
        ...standing,
        hips: v(sway, STANDING_HIP - 0.05 + 0.04 * beat + up, 0),
        nod: -0.15,
        feet: both((side) => v(side * 0.13, ANKLE + up * 0.95, side * 0.03)),
        hands: both((side) => v(side * (0.3 + 0.08 * Math.sin(time * 5 * tempo + own)), 1.86 + 0.08 * beat + up, -0.12 - 0.08 * Math.sin(time * 5 * tempo + own + side))),
      };
    }
    case 'clap': {
      const apart = Math.abs(Math.sin(Math.PI * (time * 2.1 * tempo + phase)));
      return { ...standing, hands: both((side) => v(side * (0.035 + 0.15 * apart), 1.24, -0.36)) };
    }
    case 'dance': {
      // One beat for everyone, two a second, each a little off it.
      const beat = time * 2 + (phase - 0.5) * 0.16;
      const swing = Math.sin(Math.PI * beat);
      return {
        hips: v(0.07 * swing, STANDING_HIP - 0.07 + 0.035 * Math.cos(TAU * beat), 0),
        lean: 0.05,
        nod: 0.1 * Math.cos(TAU * beat),
        feet: both((side) => v(side * 0.15, ANKLE + 0.05 * Math.max(0, -side * swing), side * 0.04)),
        hands: both((side) => v(side * 0.36 + 0.05 * swing, 1.2 + (phase < 0.35 ? 0.5 : 0.12) * (0.6 + 0.4 * side * swing), -0.28)),
      };
    }
    case 'sit':
      return { hips: v(sway * 0.5, 0.5, 0.12), lean: -0.04, nod: 0.02, feet: both((side) => v(side * 0.13, ANKLE, -0.32)), hands: both((side) => v(side * 0.15, 0.6, -0.25)) };
    case 'kneel':
      return { hips: v(0, 0.5, 0.05), lean: 0.18, nod: 0.3, feet: both((side) => v(side * 0.11, ANKLE, 0.43)), hands: both((side) => v(side * 0.15, 0.55, -0.18)) };
    default:
      return standing;
  }
}

/** `longer` is how much longer a stride is taken to keep step with someone taller. */
function going(gait: keyof typeof GAITS, distance: number, phase: number, longer: number): Ends {
  const { hip, bob, lean, hands, raised, stride, ...foot } = GAITS[gait];
  const shape = { ...foot, stride: stride * longer };
  const round = distance / shape.stride + phase;
  const feet = both((side) => {
    const { y, z } = footAt(round + (side < 0 ? 0 : 0.5), shape);
    return v(side * 0.09, ANKLE + y, z);
  });
  return {
    hips: v(0, hip - bob * Math.cos(TAU * 2 * round), 0),
    lean,
    nod: 0,
    feet,
    // Each hand goes against the leg on its side.
    hands: both((side) => v(side * 0.27, 0.86 + raised, -0.06 - raised * 0.6 + hands * Math.sin(TAU * (round + (side < 0 ? 0.25 : 0.75))))),
  };
}

/** The joint between two bones, on the side of `towards`; the end is brought in where they do not reach. */
function bent(top: V3, end: V3, a: number, b: number, towards: V3): [V3, V3, V3] {
  const [dx, dy, dz] = [end.x - top.x, end.y - top.y, end.z - top.z];
  const far = Math.hypot(dx, dy, dz) || 1e-6;
  const reach = Math.min(Math.max(far, Math.abs(a - b) + 1e-3), a + b - 1e-4);
  const [ux, uy, uz] = [dx / far, dy / far, dz / far];
  const along = (a * a - b * b + reach * reach) / (2 * reach);
  const out = Math.sqrt(Math.max(0, a * a - along * along));
  const on = towards.x * ux + towards.y * uy + towards.z * uz;
  const side = v(towards.x - on * ux, towards.y - on * uy, towards.z - on * uz);
  const by = out / (Math.hypot(side.x, side.y, side.z) || 1);
  return [top, v(top.x + ux * along + side.x * by, top.y + uy * along + side.y * by, top.z + uz * along + side.z * by), v(top.x + ux * reach, top.y + uy * reach, top.z + uz * reach)];
}

/** What a mark's gait has the crowd do: standing at a mark, they do what the crowd does. */
export const crowdDoingAt = (doing: CrowdDoing, gait: GaitId): CrowdDoing => (gait === 'lie' || gait === 'fall' ? 'stand' : gait === 'sit' ? 'sit' : gait === 'crouch' ? 'kneel' : gait === 'gesture' ? 'cheer' : doing);

/** One person's body at a moment, on their own axes and at the figure's height: they face -z. */
export function crowdFigure({ turn, tall, phase, inStep }: CrowdPerson, doing: CrowdDoing, moment: CrowdMoment): CrowdFigure {
  const size = (moment.scale ?? 1) * tall;
  const now = crowdDoingAt(doing, moment.gait);
  const moving = moment.gait === 'lie' || moment.gait === 'fall' ? 0 : smooth(Math.min(1, moment.speed / size / 0.7));
  let ends = resting(now, moment.time, phase);
  if (moving > 0) {
    const gait = moment.gait === 'jog' || moment.gait === 'run' ? moment.gait : 'walk';
    const step = inStep ? going(gait, moment.distance / size, 0, 1 / tall) : going(gait, moment.distance / size, phase, 1);
    ends = {
      hips: mixed(ends.hips, step.hips, moving),
      lean: mix(ends.lean, step.lean, moving),
      nod: mix(ends.nod, step.nod, moving),
      feet: [mixed(ends.feet[0], step.feet[0], moving), mixed(ends.feet[1], step.feet[1], moving)],
      hands: [mixed(ends.hands[0], step.hands[0], moving), mixed(ends.hands[1], step.hands[1], moving)],
    };
  }
  const { hips, lean, nod, feet, hands } = ends;
  const up = (y: number, x = 0): V3 => v(hips.x + x, hips.y + y * Math.cos(lean), hips.z - y * Math.sin(lean));
  const neck = up(TORSO);
  const figure: CrowdFigure = {
    turn: turn * (1 - moving),
    hips,
    neck,
    head: v(neck.x, neck.y + 0.19 * Math.cos(lean + nod), neck.z - 0.19 * Math.sin(lean + nod)),
    legs: feet.map((foot, i) => bent(v(hips.x + (i === 0 ? -HIP_OUT : HIP_OUT), hips.y, hips.z), foot, THIGH, SHIN, v(0, 0, -1))),
    arms: hands.map((hand, i) => bent(up(TORSO - 0.05, i === 0 ? -SHOULDER_OUT : SHOULDER_OUT), hand, UPPER_ARM, FOREARM, v(i === 0 ? -0.6 : 0.6, -0.5, 1))),
    seated: now === 'sit' ? 1 - moving : 0,
  };
  if (moment.gait !== 'lie' && moment.gait !== 'fall') return figure;
  // On their back, their head the way they came.
  const laid = ({ x, y, z }: V3): V3 => v(x, 0.13 - z, y - STANDING_HIP);
  const limb = (joints: [V3, V3, V3]): [V3, V3, V3] => [laid(joints[0]), laid(joints[1]), laid(joints[2])];
  return { ...figure, hips: laid(hips), neck: laid(neck), head: laid(figure.head), legs: figure.legs.map(limb), arms: figure.arms.map(limb), seated: 0 };
}
