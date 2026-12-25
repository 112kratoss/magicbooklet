/**
 * A layout as an agent reads it: what is in it, the ids an operation names, and what the camera
 * sees, in the operations' own units (metres, degrees, seconds) and small enough to answer.
 *
 * A document can hold 2.5 MB. What an agent is given is bounded in characters whatever the
 * document holds: the marks of a layout that has few of them, or of the subjects and shots it
 * asked for, up to a budget; and, where a layout is very large, the whole of one scene and the
 * counts of the others. Whatever is left out is said, with how to get it.
 *
 * Names, labels, titles and notes are in it as they are stored: they are the creator's words
 * (LAYOUT_CREATOR_WORDS), and who shows them to a model says so.
 */

import { entityHeight } from '@/vendor/blockout/engine/assets';

import { logBackendError } from './backend-logger';
import { layoutKitId } from './layout-doc';
import { givenPart, isSizedThing, storedSize } from './layout-entity-size';
import { layoutFaceBeats, type LayoutDoc, type LayoutEntity, type LayoutScene, type LayoutShot } from './layout-doc-limits';
import type { LayoutEffect, LayoutEffectAnchor } from './layout-effects';
import { hiddenByEffectsLines } from './layout-effects-report';
import { lightDirectionIsSet, sunHeadingDeg } from './layout-light';
import type { LayoutHiddenFinder } from './layout-hidden';
import type { LayoutFinishedLook } from './layout-look';
import { faceBeatInputs, type FaceBeat } from './layout-face';
import { shotsWrittenByFilms } from './layout-film-view';
import type { LayoutOp } from './layout-op-schemas';
import { crowdOf } from './layout-crowd';
import { goesOn } from './layout-set-onward';
import { stageOf } from './layout-stages';
import { layoutEntityPlace } from './layout-ops';
import { LAYOUT_HITS_PER_REPORT, LAYOUT_PROBLEMS_PER_REPORT, buildLayoutShotReport, layoutProblemSubject, layoutProblemsAndWarnings, layoutReportLineNames, renderLayoutShot, type LayoutProblem, type LayoutShotHit, type LayoutShotReport } from './layout-shot-report';

/**
 * The fields of an agent's view that hold a person's words, by the names the view gives them. A
 * problem's `message` is a sentence of ours with people's labels in it.
 */
export const LAYOUT_CREATOR_WORDS = ['title', 'name', 'label', 'notes', 'report', 'message', 'text', 'delivery', 'words'] as const;

/** A layout with this many marks or fewer, camera keys included, is given with all of them. */
export const LAYOUT_VIEW_MARKS_INLINE = 120;
/** The most characters of marks one view holds, whatever was asked for. */
export const LAYOUT_VIEW_MARKS_CHARACTERS = 36_000;
/** And of what built things are made of. One left out has its `part_count` alone. */
export const LAYOUT_VIEW_PARTS_CHARACTERS = 8_000;
/** Past this many characters a view with no scene asked for gives the first scene whole and counts the rest. */
export const LAYOUT_VIEW_CHARACTERS = 60_000;
/** Shots one answer reports on. */
export const LAYOUT_REPORTS_PER_ANSWER = 4;
/**
 * No report is begun once an answer has spent this long on them, so a layout built to be slow holds
 * the server for one report past it at most. The heaviest scene the engine stages by itself takes
 * about an eighth of a second a report; one at every cap, several times that.
 */
export const LAYOUT_REPORT_TIME_MS = 250;

const DEGREES = 180 / Math.PI;
const metres = (value: number): number => Math.round(value * 1000) / 1000 || 0;
/** Radians to degrees in (-180, 180], to a tenth: what an operation takes back. */
function degrees(radians: number): number {
  const turned = (((radians * DEGREES) % 360) + 360) % 360;
  return Math.round((turned > 180 ? turned - 360 : turned) * 10) / 10 || 0;
}
/** A lean or a roll, which is not wrapped. */
const lean = (radians: number): number => Math.round(radians * DEGREES * 10) / 10 || 0;

type View = Record<string, unknown>;

/** What a new mark or key is given when no easing is sent (layout-ops.ts): only another value is told. */
const DEFAULT_EASE = { mark: 0.25, key: 0.3 } as const;
const easeOf = ({ easeIn, easeOut }: { easeIn: number; easeOut: number }, usual: number): View => ({
  ...(easeIn !== usual ? { ease_in: metres(easeIn) } : {}),
  ...(easeOut !== usual ? { ease_out: metres(easeOut) } : {}),
});

/** The frame of a mounted camera's keys, which is not the scene's (`keyInWorld` in layout-ops.ts). */
const MOUNTED_KEYS_WORDS =
  'From the vehicle, not the scene: x, y and z are offsets from it that turn with it, and pan_deg is added to its heading (0 looks the way it faces).';

/** Takes marks into the answer until the budget is spent, and counts what it could not. */
class MarkBudget {
  private left = LAYOUT_VIEW_MARKS_CHARACTERS;
  private partsLeft = LAYOUT_VIEW_PARTS_CHARACTERS;
  omitted = 0;
  /** Whether any mark given has a pose, a fight's or its own, or easing of its own. */
  holdMore = false;

  /** What a built thing is made of, as `build_object` takes it, its scale beside it where it has one: all of it, or nothing. */
  parts(entity: LayoutScene['entities'][number]): View {
    if (!entity.parts) return {};
    // As stored: a part of a thing made small is thinner than one may be given.
    const parts = entity.parts.map((part) => givenPart(part));
    const { scale } = entity.transform;
    const size = JSON.stringify(parts).length;
    if (size > this.partsLeft) return {};
    this.partsLeft -= size;
    return { parts, ...(scale !== 1 ? { scale } : {}) };
  }

  take(marks: View[]): View[] {
    const taken: View[] = [];
    for (const mark of marks) {
      const size = JSON.stringify(mark).length + 1;
      if (size > this.left) {
        // Marks are in time order: what is given is always the beginning of a list.
        this.left = 0;
        this.omitted += marks.length - taken.length;
        break;
      }
      this.left -= size;
      taken.push(mark);
      if ('posed' in mark || 'fight' in mark || 'ease_in' in mark || 'ease_out' in mark) this.holdMore = true;
    }
    return taken;
  }
}

const viaOf = (via: { x: number; y: number; z: number }[] | undefined): View =>
  via && via.length > 0 ? { via: via.map((point) => ({ x: metres(point.x), y: metres(point.y), z: metres(point.z) })) } : {};

/** What was set of a scene's light beyond its preset, by the names set_light takes it under. */
function lightView(environment: LayoutScene['environment']): View {
  const light = {
    ...(lightDirectionIsSet(environment) ? { from: { heading_deg: metres(sunHeadingDeg(environment)) }, elevation_deg: degrees(environment.sunElevation) } : {}),
    ...(environment.sunColor ? { color: environment.sunColor } : {}),
    ...(environment.lamps ? { lamps: environment.lamps.map(({ id, ...lamp }) => ({ lamp_id: id, ...lamp })) } : {}),
  };
  return Object.keys(light).length > 0 ? { light } : {};
}

const lookView = (look: LayoutFinishedLook | undefined): View =>
  look ? { look: { ...(look.words ? { words: look.words } : {}), ...(look.generationId ? { generation_id: look.generationId } : {}) } } : {};
/** A face in `perform_face`'s own fields, so that the list can be changed and sent back. */
const faceView = (beats: readonly FaceBeat[]): View[] =>
  faceBeatInputs(beats).map((beat) => ({ ...beat, atS: metres(beat.atS), ...(beat.overS !== undefined ? { overS: metres(beat.overS) } : {}) }));

/** When something is there, as `set_presence` takes it. */
const presenceView = ({ presence }: LayoutEntity): View =>
  presence
    ? {
        there: presence.map((span) => ({
          from_s: metres(span.from),
          ...(span.to !== undefined ? { to_s: metres(span.to) } : {}),
          ...(span.fadeIn ? { fade_in_s: metres(span.fadeIn) } : {}),
          ...(span.fadeOut ? { fade_out_s: metres(span.fadeOut) } : {}),
        })),
      }
    : {};

const anchorView = (at: LayoutEffectAnchor): View =>
  'entityId' in at ? { on: at.entityId, part: at.part } : { x: metres(at.x), ...(at.y ? { y: metres(at.y) } : {}), z: metres(at.z) };

function effectView(effect: LayoutEffect): View {
  return {
    effect_id: effect.id,
    kind: effect.kind,
    ...(effect.at ? anchorView(effect.at) : {}),
    ...(effect.to ? { to: anchorView(effect.to) } : {}),
    ...(effect.family ? { family: effect.family } : {}),
    ...(effect.blow ? { on_blow_by: effect.blow.by } : {}),
    start_s: metres(effect.start),
    ...(effect.length !== undefined ? { length_s: metres(effect.length) } : {}),
    ...(effect.size !== undefined ? { size_m: metres(effect.size) } : {}),
    strength: metres(effect.strength),
  };
}

/** A thing's own size in metres, as an operation takes it back: what it is drawn at, its scale included. */
function sizeOf(entity: LayoutScene['entities'][number]): View {
  const { scale } = entity.transform;
  const size = storedSize(entity.params);
  // Said in metres alone: with a scale beside it, one sent back would be of the other.
  if (size && !entity.parts) return { size: { x: metres(size.x * scale), y: metres(size.y * scale), z: metres(size.z * scale) } };
  const crowd = crowdOf(entity);
  if (crowd) return { crowd };
  if (isSizedThing(entity)) return { ...(entity.parts ? { part_count: entity.parts.length } : {}), height_m: metres(entityHeight(entity.assetId, scale, entity.params)) };
  return scale !== 1 ? { scale } : {};
}

/** How far a street or an alley goes on. One chosen before they did ends with its floor, until its set is chosen again. */
function onwardView(kit: LayoutScene['entities'][number] | undefined): View {
  const onward = kit ? goesOn(kit) : null;
  return onward ? { set_goes_on_to_z: [-onward.goesOnM, onward.goesOnM] } : {};
}

/** A stage of the creator's own size, in the fields `set_environment` takes. */
function stageView(kit: LayoutScene['entities'][number] | undefined): View {
  const stage = kit ? stageOf(kit) : null;
  return stage ? { stage } : {};
}

function sceneView(scene: LayoutScene, wanted: ReadonlySet<string> | null, budget: MarkBudget): View {
  const kitId = layoutKitId(scene.id);
  const tracks = new Map((scene.blocking[0]?.tracks ?? []).map((track) => [track.entityId, track.marks]));
  const faces = new Map((scene.blocking[0]?.tracks ?? []).map((track) => [track.entityId, track.layers?.face ?? []]));
  const shows = (id: string) => wanted === null || wanted.has(id);
  // Footwork is a fight's for those who are in one: a crawl of the motion library beside it is posed, and no fight.
  const fighters = new Set([...tracks].flatMap(([entityId, marks]) => marks.flatMap((mark) => (mark.hit ? [entityId, mark.hit.on] : []))));
  return {
    scene_id: scene.id,
    name: scene.name,
    set: scene.entities.find((entity) => entity.id === kitId)?.assetId ?? null,
    ...lookView(scene.look),
    ...stageView(scene.entities.find((entity) => entity.id === kitId)),
    ...onwardView(scene.entities.find((entity) => entity.id === kitId)),
    lighting: scene.environment.lighting,
    ...lightView(scene.environment),
    entities: scene.entities
      .filter((entity) => entity.id !== kitId)
      .map((entity) => {
        const marks = tracks.get(entity.id) ?? [];
        // Where it is placed, which for what rides something is its seat: a layout stored before
        // riders went with their vehicles can hold one whose stored place is somewhere else.
        const { position, rotationY } = layoutEntityPlace(scene, entity);
        const face = faces.get(entity.id) ?? [];
        return {
          entity_id: entity.id,
          asset_id: entity.assetId,
          ...(entity.label ? { label: entity.label.text } : {}),
          ...lookView(entity.look),
          x: metres(position.x),
          ...(position.y !== 0 ? { y: metres(position.y) } : {}),
          z: metres(position.z),
          heading_deg: degrees(rotationY),
          ...sizeOf(entity),
          ...(shows(entity.id) ? budget.parts(entity) : {}),
          ...(entity.attachedTo ? { rides: entity.attachedTo } : {}),
          ...presenceView(entity),
          mark_count: marks.length,
          ...(marks.length > 0 && shows(entity.id)
            ? {
                marks: budget.take(
                  marks.map((mark) => ({
                    mark_id: mark.id,
                    time: metres(mark.time),
                    x: metres(mark.position.x),
                    ...(mark.position.y !== 0 ? { y: metres(mark.position.y) } : {}),
                    z: metres(mark.position.z),
                    // A fight's own steps: how they are posed, turned and eased is the fight's, and
                    // there are five a second of them.
                    ...(mark.fallen === 'rises'
                      ? { getting_up: true }
                      : fighters.has(entity.id) && mark.keepFacing && !mark.fallen
                      ? { fight: true }
                      : {
                          gait: mark.fallen ? 'lie' : mark.gait,
                          ...(mark.hold ? { hold_s: metres(mark.hold) } : {}),
                          ...(mark.arriveHeading !== undefined ? { face_heading_deg: degrees(mark.arriveHeading) } : {}),
                          ...viaOf(mark.via),
                          ...easeOf(mark, DEFAULT_EASE.mark),
                          ...(mark.joints && !mark.fallen ? { posed: true } : {}),
                        }),
                  })),
                ),
              }
            : {}),
          ...(face.length > 0 ? { face: shows(entity.id) ? budget.take(faceView(face)) : `${face.length} beats` } : {}),
        };
      }),
    ...(scene.effects ? { effects: scene.effects.map(effectView) } : {}),
    shots: scene.shots.map((shot) => shotView(shot, shows(shot.id), budget)),
  };
}

function shotView(shot: LayoutShot, withKeys: boolean, budget: MarkBudget): View {
  const { camera } = shot;
  return {
    shot_id: shot.id,
    name: shot.name,
    ...(shot.notes ? { notes: shot.notes } : {}),
    ...(shot.cues ? { cues: shot.cues.map(({ id, at, length, ...cue }) => ({ cue_id: id, at_s: metres(at), ...(length ? { length_s: metres(length) } : {}), ...cue })) } : {}),
    duration_s: shot.duration,
    fps: shot.fps,
    aspect: shot.aspect,
    camera: {
      rig: camera.rig,
      sensor: camera.sensorId,
      path: camera.path ?? 'stops',
      ...(camera.shakes ? { shakes: camera.shakes.map((shake) => ({ atS: metres(shake.time), durationS: metres(shake.duration), strength: metres(shake.strength), feel: shake.feel })) } : {}),
      ...(camera.focus ? { focus: camera.focus.map((pull) => ({ atS: metres(pull.time), on: pull.entityId, overS: metres(pull.duration) })) } : {}),
      ...(camera.mountEntityId ? { mounted_on: camera.mountEntityId } : {}),
      ...(camera.mountEntityId && camera.rig === 'carMount' ? { keys_are: MOUNTED_KEYS_WORDS } : {}),
      ...(camera.trackEntityId ? { aim_locked_on: camera.trackEntityId } : {}),
      key_count: camera.marks.length,
      ...(camera.marks.length > 0 && withKeys
        ? {
            keys: budget.take(
              camera.marks.map((mark) => ({
                mark_id: mark.id,
                time: metres(mark.time),
                x: metres(mark.position.x),
                y: metres(mark.position.y),
                z: metres(mark.position.z),
                pan_deg: degrees(mark.pan),
                tilt_deg: lean(mark.tilt),
                ...(mark.roll ? { roll_deg: lean(mark.roll) } : {}),
                focal_length_mm: Math.round(mark.focalLength * 10) / 10,
                ...(mark.hold ? { hold_s: metres(mark.hold) } : {}),
                ...easeOf(mark, DEFAULT_EASE.key),
              })),
            ),
          }
        : {}),
    },
  };
}

const marksOf = (doc: LayoutDoc): number =>
  doc.scenes.reduce(
    (total, scene) =>
      total +
      scene.blocking.reduce((sum, take) => sum + take.tracks.reduce((n, track) => n + track.marks.length + (track.layers?.face?.length ?? 0), 0), 0) +
      scene.shots.reduce((sum, shot) => sum + shot.camera.marks.length, 0),
    0,
  );

/** What a view that counts a list of expressions says of them, or nothing where nobody has any: the list is replaced whole. */
export const countedFacesWords = (doc: LayoutDoc): string =>
  layoutFaceBeats(doc) > 0 ? ' Expressions (face) are counted with them, and perform_face replaces a person\'s whole list: read theirs before you change one.' : '';

export interface LayoutView {
  scenes: View[];
  /** Marks that were asked for, or would have been given, and did not fit. */
  marksOmitted: number;
  /** Whether marks were left out because the layout has many and none were asked for. */
  marksOnRequest: boolean;
  /** Whether a mark given has a pose, or easing of its own: what a replaced list would lose. */
  marksHoldMore: boolean;
  /** The scenes given as counts, because the layout is too large to give whole. */
  scenesShortened: string[];
}

/**
 * The view of a document. `marksOf` names the entities and shots whose marks and camera keys to
 * give; without it, a small layout gives all of them and a large one none. `sceneId` gives one
 * scene alone.
 */
export function viewLayout(doc: LayoutDoc, options: { sceneId?: string; marksOf?: readonly string[] } = {}): LayoutView {
  const scenes = options.sceneId ? doc.scenes.filter((scene) => scene.id === options.sceneId) : doc.scenes;
  const asked = options.marksOf ? new Set(options.marksOf) : null;
  const small = marksOf(doc) <= LAYOUT_VIEW_MARKS_INLINE;
  const wanted = asked ?? (small ? null : new Set<string>());
  const budget = new MarkBudget();
  const views = scenes.map((scene) => sceneView(scene, wanted, budget));
  const shortened: string[] = [];
  if (views.length > 1 && JSON.stringify(views).length > LAYOUT_VIEW_CHARACTERS) {
    // A scene with marks that were asked for stays whole; without any, the first does.
    const keep = scenes.findIndex(
      (scene) => asked !== null && (scene.entities.some((entity) => asked.has(entity.id)) || scene.shots.some((shot) => asked.has(shot.id))),
    );
    scenes.forEach((scene, index) => {
      if (index === Math.max(0, keep)) return;
      shortened.push(scene.id);
      views[index] = { scene_id: scene.id, name: scene.name, entity_count: scene.entities.length, shot_count: scene.shots.length };
    });
  }
  return {
    scenes: views,
    marksOmitted: budget.omitted,
    marksOnRequest: asked === null && !small,
    marksHoldMore: budget.holdMore,
    scenesShortened: shortened,
  };
}

/** Every place of a document an id names: what `marksOf` and a report may be asked for. */
export function layoutIds(doc: LayoutDoc): { scenes: Set<string>; shots: Set<string>; entities: Set<string>; films: Set<string> } {
  return {
    scenes: new Set(doc.scenes.map((scene) => scene.id)),
    shots: new Set(doc.scenes.flatMap((scene) => scene.shots.map((shot) => shot.id))),
    entities: new Set(doc.scenes.flatMap((scene) => scene.entities.map((entity) => entity.id))),
    films: new Set((doc.films ?? []).map((film) => film.id)),
  };
}

/**
 * The shots a batch changed, the ones it names first and then the other shots of the scenes it
 * changed (shots of a scene film the same people), as the document has them after it. A subject
 * that was removed is in no scene any more: its scene is the one `before`, the document the batch
 * was applied to, has it in. Without that document, or for a removal it does not explain, every
 * scene's shots count.
 */
export function shotsChangedBy(ops: readonly LayoutOp[], doc: LayoutDoc, before?: LayoutDoc): string[] {
  const named = new Set<string>();
  for (const op of ops) {
    for (const [key, value] of Object.entries(op)) {
      if (key === 'op') continue;
      if (typeof value === 'string') named.add(value);
      else if (Array.isArray(value)) for (const item of value) if (typeof item === 'string') named.add(item);
    }
  }
  for (const shotId of shotsWrittenByFilms(ops)) named.add(shotId);
  // What a batch took away is in no scene of the document after it, so its scene cannot be told
  // from that document. The document from before says where it stood, and the batch itself names
  // the scene of what it placed and took away again. A removal neither explains may have been in
  // any scene, and every scene counts.
  const there = new Set(doc.scenes.flatMap((scene) => scene.entities.map((entity) => entity.id)));
  const placed = new Set(ops.flatMap((op) => (op.op === 'add_entity' ? [op.entityId] : [])));
  let tookAway = false;
  for (const op of ops) {
    if (op.op !== 'remove_entity') continue;
    // Where it stood comes first: a subject taken away and placed again under the same id may be
    // in another scene now, and the scene it left is changed all the same.
    const stoodIn = before?.scenes.find((scene) => scene.entities.some((entity) => entity.id === op.entityId));
    if (stoodIn) {
      const stillThere = doc.scenes.some((scene) => scene.id === stoodIn.id && scene.entities.some((entity) => entity.id === op.entityId));
      if (!stillThere) named.add(stoodIn.id);
      continue;
    }
    if (there.has(op.entityId)) continue;
    if (!before || !placed.has(op.entityId)) tookAway = true;
  }
  // A routine or a fight names only the shot it is staged in, and moves people of the whole scene.
  const staged = new Set(ops.flatMap((op) => (op.op === 'stage_routine' || op.op === 'perform_fight' ? [op.shotId] : [])));
  const direct: string[] = [];
  const beside: string[] = [];
  // The scenes that count only because something was taken away from one of them, nobody can say
  // which. They come last: a report holds a few shots, and the ones known to be changed go first.
  const maybe: string[] = [];
  for (const scene of doc.scenes) {
    const inScene = named.has(scene.id) || scene.entities.some((entity) => named.has(entity.id)) || scene.effects?.some((effect) => named.has(effect.id)) || scene.shots.some((shot) => staged.has(shot.id));
    for (const shot of scene.shots) (named.has(shot.id) ? direct : inScene ? beside : tookAway ? maybe : []).push(shot.id);
  }
  return [...direct, ...beside, ...maybe];
}

/**
 * The shots to report on after a batch: the ones it changed, or the first shot where it changed none
 * that is still here. For one that only cut films, none: a film has a report of its own.
 */
export function shotsTouchedBy(ops: readonly LayoutOp[], doc: LayoutDoc, before?: LayoutDoc): string[] {
  const changed = shotsChangedBy(ops, doc, before);
  if (changed.length === 0 && ops.length > 0 && ops.every((op) => op.op === 'set_film')) return [];
  return changed.length > 0 ? changed : doc.scenes[0]!.shots.slice(0, 1).map((shot) => shot.id);
}

export interface LayoutAgentReport {
  shot_id: string;
  /** What the camera sees, in plain text (`renderLayoutShot`). Holds names and labels. */
  report: string;
  /** What the text calls PROBLEMS: what is wrong, and to be fixed. */
  problems: LayoutAgentProblem[];
  /** What the text calls WARNINGS: advice. */
  warnings: LayoutAgentProblem[];
  /** The moves of a fight in time order, where the shot has one: at most LAYOUT_HITS_PER_REPORT. */
  hits?: LayoutShotHit[];
  hits_per_second?: number;
  /** The ids of the labelled subjects the text had no room for, when there are any. */
  not_shown?: string[];
  /** The names of the features' lines it had no room for (layout-report-lines.ts), when there are any. */
  lines_not_shown?: string[];
}

export type LayoutAgentProblem = Pick<LayoutProblem, 'kind' | 'severity' | 'message'>;

const saidOf = (found: readonly LayoutProblem[]): LayoutAgentProblem[] =>
  found.slice(0, LAYOUT_PROBLEMS_PER_REPORT).map(({ kind, severity, message }) => ({ kind, severity, message }));

export interface ReportShotsOptions {
  now?: () => number;
  /** Report on these subjects, labelled or not, and on no other; and on these lines, by name. */
  reportOn?: readonly string[];
  /** The groups of operations just used: their lines are the last to be left out. */
  first?: readonly string[];
  /** How the reader asks for the subjects a shot's text leaves out (`renderLayoutShot`). */
  askWords?: (shotId: string) => string;
  /** Who is hidden behind something (`loadLayoutHidden`), asked once for all of these shots: whoever reads a report as the last word on a shot gives this. */
  hidden?: LayoutHiddenFinder;
}

/**
 * What finds who is hidden, for the reports of one answer. It draws the shots small, so it brings
 * three.js and is loaded here, when a report is made. Never throws: where it cannot be had or fails,
 * the report says that it is not known.
 */
export async function loadLayoutHidden(load: () => Promise<Pick<typeof import('./layout-hidden'), 'findLayoutHidden'>> = () => import('./layout-hidden')): Promise<LayoutHiddenFinder> {
  const unknown = (error: unknown, shotIds: readonly string[]): ReadonlyMap<string, LayoutProblem[]> => {
    logBackendError('layout_hidden_failed', { error });
    // In the words of the module, which may be what could not be had.
    return new Map(shotIds.map((shotId) => [shotId, [{ kind: 'hidden_unknown', severity: 'warning', message: 'who is hidden could not be worked out: look at the shot' }]]));
  };
  try {
    const { findLayoutHidden } = await load();
    return (doc, shotIds, asked) => {
      try {
        return findLayoutHidden(doc, shotIds, asked);
      } catch (error) {
        return unknown(error, shotIds);
      }
    };
  } catch (error) {
    return (_doc, shotIds) => unknown(error, shotIds);
  }
}

/** The names a report on this shot can be asked for in `reportOn`, beside its subjects' ids: `FIGHT`, `EFFECTS`. */
export const reportLineNamesOf = (doc: LayoutDoc, shotId: string): string[] => layoutReportLineNames(buildLayoutShotReport(doc, shotId));

/** A report with who is behind something solid at its head. Whoever is among those is not told of again as behind smoke or in fog. */
function withTheHidden(doc: LayoutDoc, built: LayoutShotReport, hidden: readonly LayoutProblem[]): LayoutShotReport {
  const told = new Set(hidden.flatMap(({ entityIds = [] }) => entityIds));
  const isOfEffects = ({ kind }: LayoutProblem): boolean => kind === 'effect_hides_subject' || kind === 'fog_hides_subject';
  const at = built.problems.findIndex(isOfEffects);
  if (told.size === 0 || at < 0 || !built.hiddenByEffects) return { ...built, problems: [...hidden, ...built.problems] };
  const entities = new Map(doc.scenes.flatMap((scene) => scene.entities.map((entity) => [entity.id, entity] as const)));
  const lines = hiddenByEffectsLines(built.hiddenByEffects, (id) => layoutProblemSubject(entities.get(id), id), told);
  const others = built.problems.filter((problem) => !isOfEffects(problem));
  return { ...built, problems: [...hidden, ...others.slice(0, at), ...lines, ...others.slice(at)] };
}

/**
 * The reports of the first few of these shots, each short text with its problems beside it: at most
 * four, and fewer where they are slow to make (LAYOUT_REPORT_TIME_MS). Always the first ones asked
 * for, in order, so whoever asked can say which were left out.
 */
export function reportShots(
  doc: LayoutDoc,
  shotIds: readonly string[],
  { now = () => performance.now(), reportOn, askWords, first, hidden }: ReportShotsOptions = {},
): LayoutAgentReport[] {
  const began = now();
  const made: LayoutShotReport[] = [];
  for (const shotId of shotIds.slice(0, LAYOUT_REPORTS_PER_ANSWER)) {
    if (made.length > 0 && now() - began >= LAYOUT_REPORT_TIME_MS) break;
    made.push(buildLayoutShotReport(doc, shotId, { includeUnlabelled: reportOn !== undefined }));
  }
  const whoIsHidden = hidden?.(doc, made.map(({ shotId }) => shotId), reportOn);
  return made.map((built) => {
    const { shotId } = built;
    // First of its problems, so it is the last a report too long for them leaves out.
    const report = whoIsHidden ? withTheHidden(doc, built, whoIsHidden.get(shotId) ?? []) : built;
    // The report is given all the same, and only here is there somebody who can put the fault right.
    for (const line of report.lines) if (line.error !== undefined) logBackendError('layout_report_line_failed', { error: line.error, group: line.group, line: line.name });
    const { text, notShown, linesNotShown } = renderLayoutShot(report, { only: reportOn, askWords: askWords?.(shotId), first });
    const { problems, warnings } = layoutProblemsAndWarnings(report);
    return {
      shot_id: shotId,
      report: text,
      problems: saidOf(problems),
      warnings: saidOf(warnings),
      ...(report.hits.length ? { hits: report.hits.slice(0, LAYOUT_HITS_PER_REPORT), hits_per_second: report.hitsPerSecond } : {}),
      ...(notShown.length ? { not_shown: notShown } : {}),
      ...(linesNotShown.length ? { lines_not_shown: linesNotShown } : {}),
    };
  });
}
