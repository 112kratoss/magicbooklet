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

import { layoutKitId } from './layout-doc';
import type { LayoutDoc, LayoutScene, LayoutShot } from './layout-doc-limits';
import type { LayoutOp } from './layout-op-schemas';
import { buildLayoutShotReport, renderLayoutReport, type LayoutProblem } from './layout-shot-report';

/**
 * The fields of an agent's view that hold a person's words, by the names the view gives them. A
 * problem's `message` is a sentence of ours with people's labels in it.
 */
export const LAYOUT_CREATOR_WORDS = ['title', 'name', 'label', 'notes', 'report', 'message'] as const;

/** A layout with this many marks or fewer, camera keys included, is given with all of them. */
export const LAYOUT_VIEW_MARKS_INLINE = 120;
/** The most characters of marks one view holds, whatever was asked for. */
export const LAYOUT_VIEW_MARKS_CHARACTERS = 36_000;
/** Past this many characters a view with no scene asked for gives the first scene whole and counts the rest. */
export const LAYOUT_VIEW_CHARACTERS = 60_000;
/** Shots one answer reports on. A report costs up to an eighth of a second on the heaviest scene. */
export const LAYOUT_REPORTS_PER_ANSWER = 4;
const PROBLEMS_PER_REPORT = 12;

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

/** Takes marks into the answer until the budget is spent, and counts what it could not. */
class MarkBudget {
  private left = LAYOUT_VIEW_MARKS_CHARACTERS;
  omitted = 0;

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
    }
    return taken;
  }
}

const viaOf = (via: { x: number; y: number; z: number }[] | undefined): View =>
  via && via.length > 0 ? { via: via.map((point) => ({ x: metres(point.x), y: metres(point.y), z: metres(point.z) })) } : {};

function sceneView(scene: LayoutScene, wanted: ReadonlySet<string> | null, budget: MarkBudget): View {
  const kitId = layoutKitId(scene.id);
  const tracks = new Map((scene.blocking[0]?.tracks ?? []).map((track) => [track.entityId, track.marks]));
  const shows = (id: string) => wanted === null || wanted.has(id);
  return {
    scene_id: scene.id,
    name: scene.name,
    set: scene.entities.find((entity) => entity.id === kitId)?.assetId ?? null,
    lighting: scene.environment.lighting,
    entities: scene.entities
      .filter((entity) => entity.id !== kitId)
      .map((entity) => {
        const marks = tracks.get(entity.id) ?? [];
        const { position, rotationY, scale } = entity.transform;
        return {
          entity_id: entity.id,
          asset_id: entity.assetId,
          ...(entity.label ? { label: entity.label.text } : {}),
          x: metres(position.x),
          ...(position.y !== 0 ? { y: metres(position.y) } : {}),
          z: metres(position.z),
          heading_deg: degrees(rotationY),
          ...(scale !== 1 ? { scale } : {}),
          ...(entity.attachedTo ? { rides: entity.attachedTo } : {}),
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
                    gait: mark.gait,
                    ...(mark.hold ? { hold_s: metres(mark.hold) } : {}),
                    ...(mark.arriveHeading !== undefined ? { face_heading_deg: degrees(mark.arriveHeading) } : {}),
                    ...viaOf(mark.via),
                    ...(mark.joints ? { posed: true } : {}),
                  })),
                ),
              }
            : {}),
        };
      }),
    shots: scene.shots.map((shot) => shotView(shot, shows(shot.id), budget)),
  };
}

function shotView(shot: LayoutShot, withKeys: boolean, budget: MarkBudget): View {
  const { camera } = shot;
  return {
    shot_id: shot.id,
    name: shot.name,
    ...(shot.notes ? { notes: shot.notes } : {}),
    duration_s: shot.duration,
    fps: shot.fps,
    aspect: shot.aspect,
    camera: {
      rig: camera.rig,
      sensor: camera.sensorId,
      ...(camera.mountEntityId ? { mounted_on: camera.mountEntityId } : {}),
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
      scene.blocking.reduce((sum, take) => sum + take.tracks.reduce((n, track) => n + track.marks.length, 0), 0) +
      scene.shots.reduce((sum, shot) => sum + shot.camera.marks.length, 0),
    0,
  );

export interface LayoutView {
  scenes: View[];
  /** Marks that were asked for, or would have been given, and did not fit. */
  marksOmitted: number;
  /** Whether marks were left out because the layout has many and none were asked for. */
  marksOnRequest: boolean;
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
    scenesShortened: shortened,
  };
}

/** Every place of a document an id names: what `marksOf` and a report may be asked for. */
export function layoutIds(doc: LayoutDoc): { scenes: Set<string>; shots: Set<string>; entities: Set<string> } {
  return {
    scenes: new Set(doc.scenes.map((scene) => scene.id)),
    shots: new Set(doc.scenes.flatMap((scene) => scene.shots.map((shot) => shot.id))),
    entities: new Set(doc.scenes.flatMap((scene) => scene.entities.map((entity) => entity.id))),
  };
}

/**
 * The shots a batch changed, the ones it names first and then the other shots of the scenes it
 * changed (shots of a scene film the same people), as the document has them after it. For a batch
 * that names none, the first shot.
 */
export function shotsTouchedBy(ops: readonly LayoutOp[], doc: LayoutDoc): string[] {
  const named = new Set<string>();
  for (const op of ops) {
    for (const [key, value] of Object.entries(op)) {
      if (key === 'op') continue;
      if (typeof value === 'string') named.add(value);
      else if (Array.isArray(value)) for (const item of value) if (typeof item === 'string') named.add(item);
    }
  }
  const direct: string[] = [];
  const beside: string[] = [];
  for (const scene of doc.scenes) {
    const inScene = named.has(scene.id) || scene.entities.some((entity) => named.has(entity.id));
    for (const shot of scene.shots) (named.has(shot.id) ? direct : inScene ? beside : []).push(shot.id);
  }
  const touched = [...direct, ...beside];
  return touched.length > 0 ? touched : doc.scenes[0]!.shots.slice(0, 1).map((shot) => shot.id);
}

export interface LayoutAgentReport {
  shot_id: string;
  /** What the camera sees, in plain text (`renderLayoutReport`). Holds names and labels. */
  report: string;
  problems: Pick<LayoutProblem, 'kind' | 'severity' | 'message'>[];
}

/** The reports of the first few of these shots, each short text with its problems beside it. */
export function reportShots(doc: LayoutDoc, shotIds: readonly string[]): LayoutAgentReport[] {
  return shotIds.slice(0, LAYOUT_REPORTS_PER_ANSWER).map((shotId) => {
    const report = buildLayoutShotReport(doc, shotId);
    return {
      shot_id: shotId,
      report: renderLayoutReport(report),
      problems: report.problems.slice(0, PROBLEMS_PER_REPORT).map(({ kind, severity, message }) => ({ kind, severity, message })),
    };
  });
}
