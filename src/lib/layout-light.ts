/**
 * The light of a scene: which way the main light comes from, its colour, and up to four lamps. What
 * the document holds of it, how a side of the picture becomes a direction, and the words the report
 * and the handoff say it in.
 *
 * The exported clip stays evenly lit, on purpose: its role line tells the model to take no lighting
 * from it. So light reaches a model in words, which are made here.
 *
 * One light direction a scene, shared by its shots, as its set is.
 */

import type { CameraState, EntityState, LightingPresetId, SceneEnvironment, V3 } from '@/vendor/blockout/engine/types';

/** A small light of the scene's own: a street lamp, a neon sign, a car's headlight. */
export interface LayoutLamp {
  id: string;
  /** Where it is, metres. With `on`, measured from that entity as it stands: x its right, y up, z behind it. */
  x: number;
  y: number;
  z: number;
  color: string;
  /** How strong it is, 0 to 1. */
  level: number;
  /** The entity it is on, and moves with. */
  on?: string;
}

// The engine's own type file stays as it came: these are Magic Booklet's fields beside its four.
// Both are optional and never added on load, so a layout that has neither is stored as it was.
// LAYOUT FEATURE DECLARATION: "light" is used where environment.sunColor or environment.lamps is set.
declare module '@/vendor/blockout/engine/types' {
  interface SceneEnvironment {
    /** The main light's colour. Without it, the lighting preset's own. */
    sunColor?: string;
    lamps?: LayoutLamp[];
  }
}

export const LAYOUT_LAMPS_PER_SCENE = 4;
/** How far from the entity it is on a lamp may be, and how high any may hang, metres. */
export const LAYOUT_LAMP_REACH_M = 20;
export const LAYOUT_LAMP_DEFAULTS = { color: '#ffd9a0', level: 0.6 } as const;

/** Where a new scene's light comes from (`defaultLayoutEnvironment`). Nobody chose it, so nothing is said of it. */
const DEFAULT_AZIMUTH = 0.8;
const DEFAULT_ELEVATION = 0.9;

const DEG = Math.PI / 180;
const turn = (degrees: number): number => {
  const once = ((degrees % 360) + 360) % 360;
  return once > 180 ? once - 360 : once;
};

/* ----------------------------------------- directions ----------------------------------------- */

/**
 * The sides light can come from, as the picture shows them, each as an angle from straight ahead,
 * counter-clockwise from above. "front" is the camera's own side; "back" is beyond the subjects,
 * shining at the lens.
 */
const SIDE_ANGLES = { back: 0, back_left: 45, left: 90, front_left: 135, front: 180, front_right: -135, right: -90, back_right: -45 } as const;
export type LayoutLightSide = keyof typeof SIDE_ANGLES;
export const LAYOUT_LIGHT_SIDES = ['front', 'front_left', 'left', 'back_left', 'back', 'back_right', 'right', 'front_right'] as const satisfies readonly LayoutLightSide[];

/** The stored direction for a light standing at a heading (0 is -Z, 90 is -X). The engine measures its own from +X toward +Z. */
export const sunAzimuthFromHeading = (headingDeg: number): number => {
  const azimuth = Math.round(turn(-90 - headingDeg) * 1e6) / 1e6;
  return azimuth * DEG;
};
/** The heading the main light stands at, degrees. */
export const sunHeadingDeg = (environment: SceneEnvironment): number => turn(-90 - environment.sunAzimuth / DEG);
/** The heading of a side of a picture, for a camera with this pan (radians). */
export const headingOfSide = (side: LayoutLightSide, pan: number): number => turn(pan / DEG + SIDE_ANGLES[side]);

export function sideOfHeading(headingDeg: number, pan: number): LayoutLightSide {
  const from = turn(headingDeg - pan / DEG);
  return LAYOUT_LIGHT_SIDES.reduce((best, side) => (Math.abs(turn(SIDE_ANGLES[side] - from)) < Math.abs(turn(SIDE_ANGLES[best] - from)) ? side : best));
}

const same = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
/** Whether anyone set where the light comes from. */
export const lightDirectionIsSet = (environment: SceneEnvironment): boolean =>
  !same(environment.sunAzimuth, DEFAULT_AZIMUTH) || !same(environment.sunElevation, DEFAULT_ELEVATION);

/** Where a lamp is, given where the entity it is on stands. */
export function lampPosition(lamp: LayoutLamp, on?: Pick<EntityState, 'position' | 'heading'>): V3 {
  if (!lamp.on || !on) return { x: lamp.x, y: lamp.y, z: lamp.z };
  const [cos, sin] = [Math.cos(on.heading), Math.sin(on.heading)];
  return { x: on.position.x + lamp.x * cos + lamp.z * sin, y: on.position.y + lamp.y, z: on.position.z - lamp.x * sin + lamp.z * cos };
}

/* ------------------------------------------- words -------------------------------------------- */

const HUES: ReadonlyArray<readonly [number, string]> = [[15, 'red'], [42, 'orange'], [68, 'yellow'], [160, 'green'], [198, 'teal'], [250, 'blue'], [290, 'purple'], [340, 'pink'], [360, 'red']];

function hueOf(hex: string): { hue: number; high: number; spread: number } {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  const spread = high - low;
  if (spread === 0) return { hue: 0, high, spread };
  const sixth = high === r ? (g - b) / spread : high === g ? 2 + (b - r) / spread : 4 + (r - g) / spread;
  return { hue: (sixth * 60 + 360) % 360, high, spread };
}

/** A colour's plain name: "red", "grey". */
export function colourWord(hex: string): string {
  const { hue, high, spread } = hueOf(hex);
  if (spread < 0.12) return high > 0.85 ? 'white' : high < 0.2 ? 'black' : 'grey';
  return HUES.find(([below]) => hue <= below)![1];
}

/** A light's colour as film crews say it: "warm", "cool", "white", or its name where it is a strong colour. */
export function lightColourWord(hex: string): string {
  const { hue, high, spread } = hueOf(hex);
  const strength = high === 0 ? 0 : spread / high;
  if (strength < 0.08) return 'white';
  if (strength < 0.72 && hue >= 12 && hue <= 62) return 'warm';
  if (strength < 0.5 && hue >= 170 && hue <= 255) return 'cool';
  return strength < 0.35 ? `pale ${colourWord(hex)}` : HUES.find(([below]) => hue <= below)![1];
}

const PRESET_WORDS: Record<LightingPresetId, string> = {
  day: 'daylight',
  goldenHour: 'golden hour, warm low sun',
  night: 'night',
  interiorWarm: 'warm light indoors',
  interiorCool: 'cool light indoors',
  club: 'a dark club with coloured lights',
  middaySky: 'midday sun under a clear sky',
  goldenHourSky: 'golden hour, warm low sun in an open sky',
  blueHourSky: 'blue hour, just after sunset',
};

const SIDE_WORDS: Record<LayoutLightSide, string> = {
  front: 'from the camera, full on what we see',
  front_left: 'from the camera side, on the left',
  left: 'from the left',
  back_left: 'from behind the scene, on the left',
  back: 'from behind the scene, toward the camera',
  back_right: 'from behind the scene, on the right',
  right: 'from the right',
  front_right: 'from the camera side, on the right',
};
const isBehind = (side: LayoutLightSide): boolean => side.startsWith('back');

function heightWord(elevation: number): string {
  const degrees = elevation / DEG;
  return degrees < 8 ? 'very low' : degrees < 32 ? 'low' : degrees > 62 ? 'high' : '';
}

/** Straight down, no side is worth saying. */
const isOverhead = (elevation: number): boolean => elevation / DEG > 80;

export interface LayoutLightFacts {
  lighting: LightingPresetId;
  /** The main light, where anyone set it. */
  main: { colour: string | null; height: string; heightDeg: number; overhead: boolean; from: LayoutLightSide | null; endsFrom: LayoutLightSide | null } | null;
  lamps: Array<{ id: string; colour: string; strength: string; place: string; near: string | null; on: string | null }>;
}

export interface LayoutLightScene {
  environment: SceneEnvironment;
  /** The camera as the shot begins and as it ends. */
  first: CameraState;
  last: CameraState;
  stateOf(entityId: string): EntityState | undefined;
  /** What to call each subject the text may say a lamp lights, by id. */
  names: ReadonlyMap<string, string>;
  /** What to call whatever a lamp is on. */
  nameOf(entityId: string): string;
}

/** A subject this near a lamp is said to be lit by it, metres. */
const NEAR_LAMP_M = 3;

function lampPlace(at: V3, camera: CameraState): string {
  const away = { x: at.x - camera.position.x, z: at.z - camera.position.z };
  const from = turn(Math.atan2(-away.x, -away.z) / DEG - camera.pan / DEG);
  if (Math.abs(from) > 100) return 'behind the camera';
  return Math.abs(from) < 6 ? 'in the middle' : from > 0 ? 'on the left' : 'on the right';
}

/** What a scene's light is, as one shot sees it. */
export function layoutLightFacts({ environment, first, last, stateOf, names, nameOf }: LayoutLightScene): LayoutLightFacts {
  const directed = lightDirectionIsSet(environment);
  const heading = sunHeadingDeg(environment);
  const overhead = isOverhead(environment.sunElevation);
  const [from, to] = [sideOfHeading(heading, first.pan), sideOfHeading(heading, last.pan)];
  return {
    lighting: environment.lighting,
    main:
      directed || environment.sunColor
        ? {
            colour: environment.sunColor ? lightColourWord(environment.sunColor) : null,
            height: directed ? heightWord(environment.sunElevation) : '',
            heightDeg: Math.round(environment.sunElevation / DEG),
            overhead: directed && overhead,
            from: directed && !overhead ? from : null,
            endsFrom: directed && !overhead && to !== from ? to : null,
          }
        : null,
    lamps: (environment.lamps ?? []).map((lamp) => {
      const at = lampPosition(lamp, lamp.on ? stateOf(lamp.on) : undefined);
      let near: { name: string; metres: number } | null = null;
      for (const [id, name] of names) {
        const state = id === lamp.on ? undefined : stateOf(id);
        if (!state) continue;
        const metres = Math.hypot(state.position.x - at.x, state.position.z - at.z);
        if (metres <= NEAR_LAMP_M && (near === null || metres < near.metres)) near = { name, metres };
      }
      return {
        id: lamp.id,
        colour: lightColourWord(lamp.color),
        strength: lamp.level <= 0.3 ? 'dim' : lamp.level >= 0.85 ? 'strong' : '',
        place: lampPlace(at, first),
        near: near?.name ?? null,
        on: lamp.on ? nameOf(lamp.on) : null,
      };
    }),
  };
}

const capital = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

/** The light as a prompt says it: "Night. The main light is cool, low, from behind the scene, on the left, so people are backlit. ..." */
export function lightPromptWords({ lighting, main, lamps }: LayoutLightFacts): string {
  const lines = [PRESET_WORDS[lighting]];
  if (main) {
    const from = main.overhead ? 'from straight above' : main.from ? `${SIDE_WORDS[main.from]}${isBehind(main.from) ? ', so people are backlit' : ''}` : '';
    const turned = main.endsFrom ? `; as the camera turns it comes ${SIDE_WORDS[main.endsFrom]}` : '';
    lines.push(`the main light is ${[main.colour, main.overhead ? '' : main.height, from].filter(Boolean).join(', ')}${turned}`);
  }
  for (const lamp of lamps) {
    const what = [lamp.strength, lamp.colour].filter(Boolean).join(' ');
    const lights = lamp.near ? `, lighting ${lamp.near}` : '';
    lines.push(`${what.startsWith('o') ? 'an' : 'a'} ${what} lamp ${lamp.on ? `on ${lamp.on}` : lamp.place}${lights}`);
  }
  return lines.map((line) => `${capital(line)}.`).join(' ');
}

/** What the report's LIGHT line says, or null where nobody set more than the preset, which the layout's view already names. */
export function lightReportLine({ lighting, main, lamps }: LayoutLightFacts): string | null {
  if (!main && lamps.length === 0) return null;
  const parts: string[] = [lighting];
  if (main) {
    const from = main.overhead ? 'from above' : main.from ? `from ${main.from}${main.endsFrom ? `, ${main.endsFrom} at the end` : ''} ${main.heightDeg}° up` : '';
    parts.push(`main ${[main.colour, from].filter(Boolean).join(' ')}`);
  }
  if (lamps.length > 0) {
    parts.push(`lamps ${lamps.map((lamp) => `${lamp.id} (${lamp.colour}, ${lamp.on ? `on ${lamp.on}` : lamp.place}${lamp.near ? `, by ${lamp.near}` : ''})`).join(', ')}`);
  }
  return parts.join('; ');
}

/* ---------------------------------------- a face in shadow -------------------------------------- */

/** Past this angle between where a face looks and where the light stands, the light is behind the head. */
const FACE_UNLIT_DEG = 105;

/**
 * Whether a face looking `heading` (radians) is turned from the light with no lamp before it. False
 * where nobody set the light's direction: then there is nothing anyone meant by it.
 */
export function faceIsInShadow(environment: SceneEnvironment, person: Pick<EntityState, 'position' | 'heading'>, stateOf: LayoutLightScene['stateOf']): boolean {
  if (!lightDirectionIsSet(environment) || isOverhead(environment.sunElevation)) return false;
  const facing = person.heading / DEG;
  if (Math.abs(turn(sunHeadingDeg(environment) - facing)) <= FACE_UNLIT_DEG) return false;
  return !(environment.lamps ?? []).some((lamp) => {
    const at = lampPosition(lamp, lamp.on ? stateOf(lamp.on) : undefined);
    const away = { x: at.x - person.position.x, z: at.z - person.position.z };
    if (Math.hypot(away.x, away.z) > NEAR_LAMP_M * 2) return false;
    return Math.abs(turn(Math.atan2(-away.x, -away.z) / DEG - facing)) <= FACE_UNLIT_DEG;
  });
}
