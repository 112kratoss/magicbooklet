/**
 * What an operation can name, looked up a little at a time: what `list_layout_assets` answers an
 * agent (mcp-layout-tools.ts), and what the in-app assistant can use for the same question.
 *
 * Nothing is written down twice. The assets, motions and moves are read from the vendored
 * engine, and an operation's fields from the zod schema the server parses that operation with
 * (layout-op-schemas.ts), so an answer here cannot promise what `applyLayoutOps` refuses. The
 * notes add the two things a JSON schema of ours cannot say: which list an id comes from, and
 * which fields exclude each other.
 */

import { z } from 'zod';

import { ACTION_PRESETS } from '@/vendor/blockout/engine/action-presets';
import { ASSET_CATALOG } from '@/vendor/blockout/engine/assets';
import { SHOT_SIZES } from '@/vendor/blockout/engine/camera';
import { CAMERA_MOVE_PRESETS } from '@/vendor/blockout/engine/camera-moves';
import { choreoEndings, choreoFormations, choreoStyles } from '@/vendor/blockout/engine/choreography';
import { MOTION_PRESETS } from '@/vendor/blockout/engine/motions';

import {
  LAYOUT_ASPECT_IDS,
  LAYOUT_FPS,
  LAYOUT_GAIT_IDS,
  LAYOUT_LIGHTING_IDS,
  LAYOUT_LIMITS,
  LAYOUT_RIG_IDS,
  LAYOUT_SENSOR_IDS,
} from './layout-doc-limits';
import { LAYOUT_SHAPES } from './layout-entity-size';
import { FIGHT_MOVE_IDS, FIGHT_REGIONS, fightMove } from './layout-fight-moves';
import { EFFECT_FAMILIES, EFFECT_KINDS } from './layout-effects';
import { FACE_ASSET_IDS, FACE_EXPRESSIONS, faceReadout } from './layout-face';
import { LAYOUT_SIZE_NOTE, LAYOUT_STAGE_NOTE } from './layout-make-group';
import { afterMotion } from './layout-motion-once';
import { LAYOUT_OPS, LAYOUT_OP_DOCS, LAYOUT_OP_NAMES, type LayoutOpName } from './layout-op-schemas';
import { LAYOUT_SET_FLOORS } from './layout-set-floors';
import { LAYOUT_CROWD_ASSET_ID } from './layout-crowd';
import { LAYOUT_BACKDROPS, LAYOUT_CEILING_M, LAYOUT_STAGES, LAYOUT_SURFACES } from './layout-stages';
import { LAYOUT_RETIRED_ASSETS } from './layout-creatures';
import { LAYOUT_ASSET_ALIASES, libraryGroupOf } from './layout-studio-library';

/** The kinds of thing to look up, in the order an agent staging a scene wants them. */
export const LAYOUT_CATALOGUE_KINDS = [
  'people',
  'animals',
  'vehicles',
  'furniture',
  'props',
  'shapes',
  'sets',
  'effects',
  'motions',
  'expressions',
  'actions',
  'camera_moves',
  'operations',
] as const;
export type LayoutCatalogueKind = (typeof LAYOUT_CATALOGUE_KINDS)[number];

export type LayoutCatalogueItem = { kind: LayoutCatalogueKind; id: string; name: string } & Record<string, unknown>;

type Entry = { item: LayoutCatalogueItem; words: string };

let entries: Entry[] | null = null;

/** A set's floor, and a street's road, in metres on the layout's axes; `floor_m` null is a set with no floor. */
function setMeasures(assetId: string) {
  const stage = LAYOUT_STAGES[assetId];
  if (stage) {
    const { natural, least, most } = stage;
    return { takes: { widthM: [least, most], depthM: [least, most], ...(natural.heightM ? { heightM: [LAYOUT_CEILING_M.least, LAYOUT_CEILING_M.most] } : {}), surface: LAYOUT_SURFACES, ...(natural.backdrop ? { backdrop: LAYOUT_BACKDROPS } : {}) }, defaults: natural };
  }
  const floor = LAYOUT_SET_FLOORS[assetId];
  if (!floor) return { floor_m: null };
  const { x, z, road } = floor;
  return {
    floor_m: { x, z },
    ...(road ? { road: { runs_along: road.along, [road.along === 'z' ? 'centre_x' : 'centre_z']: road.centre, width_m: road.width } } : {}),
  };
}

/** Every item with the text a search reads, in the kinds' order; built on the first question. */
function catalogue(): Entry[] {
  if (entries) return entries;
  const found: Entry[] = [];
  const add = (item: LayoutCatalogueItem, ...words: string[]) => {
    found.push({ item, words: [item.id, item.name, ...words].join(' ').toLowerCase() });
  };
  for (const asset of ASSET_CATALOG) {
    const kind = libraryGroupOf(asset);
    if (kind === 'sets') add({ kind, id: asset.id, name: asset.name, ...setMeasures(asset.id) }, 'set environment');
    else if (kind) add({ kind, id: asset.id, name: asset.name, height_m: asset.height, ...(asset.id === LAYOUT_CROWD_ASSET_ID ? { made_with: 'add_crowd' } : {}), ...(LAYOUT_SHAPES[asset.id] ? { size_m: LAYOUT_SHAPES[asset.id]!.natural, takes_size: true } : {}) }, asset.promptNoun, LAYOUT_ASSET_ALIASES[asset.id] ?? '');
  }
  for (const effect of EFFECT_KINDS) {
    add(
      {
        kind: 'effects',
        id: effect.id,
        name: effect.name,
        does: effect.does,
        family: effect.family,
        colour: EFFECT_FAMILIES[effect.family].word,
        ...('families' in effect ? { families: effect.families } : {}),
        ...('to' in effect ? { takes_to: effect.to === 'must' ? 'needed' : 'optional' } : {}),
        ...(effect.sizeIs ? { size_is: effect.sizeIs, usual_size_m: effect.size } : {}),
        usual_length_s: effect.length,
      },
      effect.does,
      effect.weather ? 'effect weather' : 'effect',
    );
  }
  for (const preset of MOTION_PRESETS) {
    add(
      { kind: 'motions', id: preset.id, name: preset.name, category: preset.category, duration_s: preset.duration, loops: preset.loop, ...(afterMotion(preset.id) ? { plays: 'once' } : {}) },
      preset.category,
    );
  }
  for (const expression of FACE_EXPRESSIONS) {
    add(
      { kind: 'expressions', id: expression.id, name: expression.name, description: expression.description, face: faceReadout(expression.pose) ?? {} },
      expression.description,
      ...expression.also,
      'face expression',
    );
  }
  for (const preset of ACTION_PRESETS) {
    add(
      { kind: 'actions', id: preset.id, name: preset.name, category: preset.category, description: preset.description, suggested_assets: preset.suggestedAssets.map((id) => LAYOUT_RETIRED_ASSETS[id] ?? id) },
      preset.category,
      preset.description,
    );
  }
  for (const preset of CAMERA_MOVE_PRESETS) {
    add(
      { kind: 'camera_moves', id: preset.id, name: preset.name, category: preset.category, description: preset.description },
      preset.category,
      preset.description,
    );
  }
  for (const name of LAYOUT_OP_NAMES) add({ kind: 'operations', id: name, name, does: LAYOUT_OP_DOCS[name] }, LAYOUT_OP_DOCS[name]);
  entries = found.sort((a, b) => LAYOUT_CATALOGUE_KINDS.indexOf(a.item.kind) - LAYOUT_CATALOGUE_KINDS.indexOf(b.item.kind));
  return entries;
}

/** The items of a kind, or of every kind, whose words hold every word of the search. */
export function searchLayoutCatalogue({
  kind,
  search = '',
  limit,
  offset,
}: {
  kind?: LayoutCatalogueKind;
  search?: string;
  limit: number;
  offset: number;
}): { items: LayoutCatalogueItem[]; total: number; nextOffset: number | null } {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const matching = catalogue().filter(
    (entry) => (kind === undefined || entry.item.kind === kind) && words.every((word) => entry.words.includes(word)),
  );
  const items = matching.slice(offset, offset + limit).map((entry) => entry.item);
  const next = offset + items.length;
  return { items, total: matching.length, nextOffset: items.length > 0 && next < matching.length ? next : null };
}

const FRAME = LAYOUT_OPS.frame_subject.shape;

/** How much there is of each kind, and whole the lists short enough to give at once. */
export function layoutCatalogueOverview() {
  const counts = Object.fromEntries(LAYOUT_CATALOGUE_KINDS.map((kind) => [kind, 0])) as Record<LayoutCatalogueKind, number>;
  for (const entry of catalogue()) counts[entry.item.kind]++;
  const routine = (kind: 'dance' | 'fight' | 'chase') => ({
    styles: choreoStyles(kind).map((style) => style.id),
    endings: choreoEndings(kind).map((ending) => ending.id),
    most_performers: LAYOUT_LIMITS.performers[kind],
  });
  return {
    counts,
    words: {
      gaits: LAYOUT_GAIT_IDS,
      rigs: LAYOUT_RIG_IDS,
      sensors: LAYOUT_SENSOR_IDS,
      aspects: LAYOUT_ASPECT_IDS,
      lighting: LAYOUT_LIGHTING_IDS,
      fps: LAYOUT_FPS,
    },
    framing: {
      sizes: Object.fromEntries(Object.values(SHOT_SIZES).map((size) => [size.id, size.name])),
      angles: FRAME.angle.unwrap().options,
      heights: FRAME.height.unwrap().options,
    },
    face: {
      subjects: [...FACE_ASSET_IDS],
      expressions: FACE_EXPRESSIONS.map(({ id }) => id),
    },
    routines: {
      dance: { ...routine('dance'), formations: choreoFormations().map((formation) => formation.id) },
      fight: routine('fight'),
      chase: routine('chase'),
      car_chase: { styles: ['straight', 'weaving'], endings: [], most_performers: LAYOUT_LIMITS.performers.car_chase },
    },
    limits: {
      operations_per_edit: LAYOUT_LIMITS.opsPerBatch,
      fights_per_edit: LAYOUT_LIMITS.fightsPerBatch,
      scenes: LAYOUT_LIMITS.scenes,
      shots_per_scene: LAYOUT_LIMITS.shotsPerScene,
      entities_per_scene: LAYOUT_LIMITS.entitiesPerScene,
      effects_per_scene: LAYOUT_LIMITS.effectsPerScene,
      shot_seconds: [LAYOUT_LIMITS.shotDurationMinS, LAYOUT_LIMITS.shotDurationMaxS],
    },
  };
}

/** For whatever places somebody (layout-ground.ts). */
const STANDS_NOTE = 'Without y whoever it is stands on what is under them there: the ground, or a stage, a pavement, a platform or stairs, of the set or built. Never on a table, a car or a box: give y for those.';
const AIM_NOTE = 'Give either lookAt or both panDeg and tiltDeg, not both. lookAt is {entityId} or a point {x, y, z}.';
/** For the two operations that replace a whole list: what an agent that sends back what it read would lose. */
const REPLACES_NOTE = 'It replaces the whole list. What you do not send goes back to its default, easing included';
const FIGHT_NOTE = 'hitsPerSecond is for a fight: moves a second, 2 unless you say. A finish needs a shot of 1.2 s or more. To choose the moves yourself use perform_fight.';
/** Where each move goes unless a beat says, read from the moves themselves. */
const USUAL_PLACES = FIGHT_REGIONS.map((region) => `the ${region}: ${FIGHT_MOVE_IDS.filter((id) => fightMove(id).at[0] === region).join(', ')}`).join('; ');
const OP_NOTES: Partial<Record<LayoutOpName, readonly string[]>> = {
  create_scene: ['You choose sceneId and shotId: lowercase letters, digits, "-" or "_", starting with a letter.'],
  create_shot: ['You choose shotId. Without durationS a shot is 8 s; it must be at least as long as the scene\'s last mark.'],
  set_environment: [
    'kit is an id of kind sets, or "none". The set stands at x 0, z 0, and the answer says what stands in it and where. Choose it before you place people: whoever is there already is not raised onto its stage.',
    LAYOUT_STAGE_NOTE,
  ],
  add_entity: ['assetId is an id of kind people, animals, vehicles, furniture, props or shapes. You choose entityId.', STANDS_NOTE, LAYOUT_SIZE_NOTE],
  build_object: [
    'Metres: x across, y tall, z along; it faces -z. A part\'s x and z are its middle and y its lowest point, from the thing\'s own middle on the ground, 0 when left out. turnDeg turns it about its middle: size is as before the turn, y as after. z above 0 leans its top to -x, x to +z; y is counter-clockwise from above. An axle, 0.4 m up: {shape: "cylinder", size: {x: 0.2, y: 2, z: 0.2}, y: 0.4, turnDeg: {z: 90}}. A wedge is high at -z; a ring stands up and faces the front. A part\'s own colour stays in the clip; the others take the label\'s. Parts as a layout gives them go back with their scale.',
  ],
  add_crowd: [
    'x and z are the crowd\'s middle. count is needed the first time. block is a standing audience, rows an army or seats, ring a circle facing in, line a queue from front to back, scattered each their own way. The room is worked out unless given. doing is what they do where they stand; with marks they walk or run together; gait sit, crouch or gesture has them sit, kneel or cheer. Whoever acts is a stand-in beside it.',
  ],
  move_entity: [STANDS_NOTE, LAYOUT_SIZE_NOTE],
  add_mark: ['x and z are where the entity is at that time, not a distance to move. Without y they stand on what is under them there, as add_entity says.'],
  set_marks: [`${REPLACES_NOTE}, and a pose is lost: no field here carries one. To move marks that exist use update_mark, shift_marks (their times) or move_entity (all of them together).`],
  apply_motion_preset: ['presetId is an id of kind motions, and only people perform one. One whose plays is once is done once, and then they stand there; the others go on until the shot ends.'],
  apply_action_preset: ['presetId is an id of kind actions.'],
  perform_face: [
    'entityId is a person.actor; give_face makes one of any other person. The nearest of the sixteen is the one to send: happy is smile, crying is sad, scared is shock, furious is angry or shout, disgusted is snarl.',
    'It lies over the marks: the stand-in can walk, fight or perform a motion under it, and changing those leaves the face. shift_marks does not move it.',
    'overS is how long the change to it takes (0.3 when left out); before the first beat the face is at rest. strength 0 to 1 scales the expression.',
    'headTurnDeg turns the head to its left when positive, as a heading does; headNodDeg lowers the chin; headTiltDeg tilts it to its right. They add to what the body does with the head.',
    'A face is read at MS or closer, from the front or the side: the report gives the best view of each while it lasts, and says under PROBLEMS who is hidden behind something.',
    "The mouth moves by itself with the lines they say (set_cues).",
  ],
  apply_camera_move: ['presetId is an id of kind camera_moves. With fromS or toS the aim lock and the keys outside them stay: the move starts from where the camera is at fromS, or jumps to where its kind starts (a flyover), and after toS the camera goes on to its next key.'],
  stage_routine: ['style, ending and formation come from the overview\'s routines. New entities are named from idPrefix.', FIGHT_NOTE],
  choreograph_entities: ['style and ending come from the overview\'s routines.', FIGHT_NOTE],
  perform_fight: [
    `atS is the moment of contact, not the start. outcome is lands unless you say. Without at a move goes to ${USUAL_PLACES}.`,
    'Two beats that share a fighter: 0.5 s apart is enough, 0.7 s after one of their own high, side, roundhouse or spinning kicks or low_sweep, or after they staggered, ducked or dodged; 2.2 s after they are knocked_down (they get up only for a later beat). The first beat: from 0.5 s. Place them 1 to 2 m apart: one farther off runs in first, one higher up comes down. Two pairs fight each in its own place.',
    'A child reaches a grown person thus: the head with jab, hook or uppercut, the body with those or cross, the legs with roundhouse_kick or low_sweep.',
    'It replaces the whole fight of everyone named, so all of a person\'s beats go in one perform_fight: to change one send all, as the report\'s FIGHT lists them.',
  ],
  set_camera: [AIM_NOTE],
  add_camera_mark: [AIM_NOTE],
  set_camera_marks: [AIM_NOTE, `${REPLACES_NOTE}, but a key without focalLengthMm keeps the lens of the key before it. To change keys that exist use update_camera_mark.`],
  set_light: [
    'from is where the main light stands: a side of that shot\'s picture at 0 s (front is the camera\'s side, back is beyond the subjects, so they are backlit), or a heading. color "preset" is the lighting preset\'s own. Lamps change by lampId, only the ones sent; with on, x, y and z are measured from that entity (x its right, z behind it) and the lamp moves with it. Day, night and the like are set_environment\'s lighting. The clip is evenly lit whatever is set here: light reaches the model in the prompt.',
  ],
  set_cues: [
    'Times are the shot\'s own seconds, as a camera key\'s are. Cues change by cueId, only the ones sent. A line has by, the entity who says it (null or left out: a voice over), and delivery, how ("calling out"); without lengthS it takes as long as it takes to say. A sound without lengthS is a moment, and music runs to the end. text is the words said, or what is heard ("steady rain"). The clip has no sound: cues reach the model in the prompt.',
  ],
  set_look: [
    'entityId for a subject, sceneId for the place. null takes words out. Looks reach the model in the prompt; the stand-ins and the clip stay plain.',
    'generationId is the generation_id of one of the creator\'s finished pictures (list_creations), never an address; get_layout with for_model then gives it as a reference picture with an @name.',
  ],
  set_camera_shakes: [
    'feel: hit (the jolt of a blow or a landing: 0.4 s, full at once, then settles) or rumble (an engine or a quake: 1.5 s, swells and dies away). strength 0.5 is felt, 1 is violent. Send every shake the shot is to have; a blow lands at its time to the frame.',
    'An explosion, a shockwave and lightning shake a camera near them by themselves. shakes [] stops all shaking, theirs too; null leaves only theirs.',
  ],
  set_focus: [
    'The first pull is who the shot opens on, sharp at once; each later one is a rack that takes overS (0.4 s unless you say). The focus is told in the report, for the prompt to say, and is not drawn: the clip stays sharp all through.',
  ],
  set_camera_options: ['In a flow easing counts only at the first and last key and beside a hold.'],
  update_camera_mark: ['Give lookAt or panDeg/tiltDeg, not both.'],
  set_presence: [
    'Each span is {fromS, toS, fadeInS, fadeOutS}: there from fromS (0 when left out) until toS (the end), coming and going over the fades, which are inside the span. A creature that comes out of the white at 6.7 s: spans [{"fromS": 6.7, "fadeInS": 1.5}].',
    'It is kept apart from marks: a motion, a fight or new marks do not change it.',
  ],
  set_effect: [
    'at and to are a point, or somebody it follows; part front: held-out hands, a gun, a car\'s nose. A new one needs kind, at, and sceneId where at names nobody.',
    'beam and projectile need to; a projectile arrives at startS + lengthS. lightning comes from the sky, or from to. aura and trail are on somebody. Weather takes no at or sizeM.',
    'onBlow, in place of at and startS: that fighter\'s blow nearest atS, kept through edits.',
    'From startS 0 it is under way as the shot opens. Fire, smoke, aura, trail and weather run to the end without lengthS.',
    'The clip draws hot orange, energy cyan, air white, earth brown: tell the prompt.',
  ],
  set_film: [
    'You choose filmId. It replaces the film\'s whole list of cuts and its fadeOutS; the name stays unless you send one.',
    'fromS and toS are seconds of the shot and default to all of it. For many views of one action make many shots in one scene, each filming the whole action, and let each cut take its window: a cut that goes on at the second the one before stopped keeps the action whole.',
    'fade comes up from black, and on a later cut the one before goes down to it. dissolve lays the shot over the end of the one before, so the film is that much shorter.',
    'Slow motion slows the action, the camera and the shake together. For time that almost stands still while the camera circles, set the camera keys closer together there too.',
    `aspect and fps are written to every shot the film uses. A film lasts at most ${LAYOUT_LIMITS.filmMaxS} s. A shot a film uses is not deleted, nor cut shorter than its cuts.`,
  ],
};

export interface LayoutOperationDescription {
  op: LayoutOpName;
  does: string;
  /** JSON Schema of each field but `op`. A key that is not here is refused. */
  fields: Record<string, unknown>;
  required: string[];
  notes?: readonly string[];
}

/** The named operations with their fields, as the server's own parser takes them. */
export function describeLayoutOperations(names: readonly LayoutOpName[]): LayoutOperationDescription[] {
  return names.map((op) => {
    const schema = z.toJSONSchema(LAYOUT_OPS[op], { io: 'input' }) as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    const fields = Object.fromEntries(Object.entries(schema.properties ?? {}).filter(([name]) => name !== 'op'));
    return {
      op,
      does: LAYOUT_OP_DOCS[op],
      fields,
      required: (schema.required ?? []).filter((name) => name !== 'op'),
      ...(OP_NOTES[op] ? { notes: OP_NOTES[op] } : {}),
    };
  });
}
