// The one writer of a layout's document in Layout Studio.
//
// Panels, keys and the 3D view never touch the document. They call an action here, or the view
// reports a gesture here, and each becomes a batch of the studio's operations (layout-ops.ts):
// applied whole or refused whole, one undo step, one save. A refusal changes nothing, says why, and
// tells the view to put back what a drag had moved. No React and no three.js in this file.
import { assetSpec } from '@/vendor/blockout/engine/assets';
import { SHOT_SIZES } from '@/vendor/blockout/engine/camera';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { AspectId, GaitId, LightingPresetId, ShotSizeId, V3 } from '@/vendor/blockout/engine/types';

import type { LayoutCameraPath, LayoutDoc, LayoutScene } from './layout-doc-limits';
import { LAYOUT_ID_PATTERN, LAYOUT_KIT_IDS, LAYOUT_LIMITS } from './layout-doc-limits';
import type { LayoutCueKind } from './layout-cues';
import { LAYOUT_LAMP_REACH_M, lampPosition } from './layout-light';
import { effectFollows, effectKind, effectPlace, effectReaches, type EffectFamily, type EffectKindSpec, type EffectPart, type LayoutEffectAnchor, type LayoutEffectKind } from './layout-effects';
import { faceBeatInputs, faceExpression } from './layout-face';
import { givenPart, LAYOUT_SHAPES, shapeSize, storedSize } from './layout-entity-size';
import { selectedCutIn } from './layout-film-edit';
import { blowsLostBy } from './layout-fight-reach';
import type { LayoutOp } from './layout-op-schemas';
import { crowdOf, isLayoutCrowd, LAYOUT_CROWD_ASSET_ID, type LayoutCrowd } from './layout-crowd';
import type { LayoutStage } from './layout-stages';
import { applyLayoutOps, layoutEntityHasMarks, layoutEntityPlace } from './layout-ops';
import type { FollowedBlow } from './layout-effects-blows';
import { effectName, effectOf, libraryEffect, presenceSpansWith, type PresenceFields } from './layout-studio-effects';
import {
  amendLayoutEdit,
  EMPTY_LAYOUT_HISTORY,
  layoutPlaceIn,
  recordLayoutEdit,
  redoLayoutEdit,
  undoLayoutEdit,
  type LayoutHistory,
  type LayoutOpened,
} from './layout-studio-history';
import { creatorExportIsDrawing, enterLayoutMode, layoutExportIsDrawing, type LayoutStudioState, type LayoutStudioStore } from './layout-studio-store';
import { snapToFrame } from './layout-studio-timeline-math';
import { LAYOUT_STUDIO_EDITS as EDITS, LAYOUT_STUDIO_WORDS } from './layout-studio-words';
import {
  CAMERA_LANE_ID,
  sceneOf,
  selectedEntityIds,
  selectionIsCamera,
  selectionSubjectIds,
  shotOf,
  takeOf,
  type ViewportGesture,
  type ViewSelection,
} from './layout-view-host';

/** What the controller asks of the 3D view. The view is absent in a unit test and before it mounts. */
export interface LayoutStudioViewPort {
  /** The gizmo has the selection by the pointer, its button down: Undo and Redo wait for it. */
  readonly gizmoHeld: boolean;
  /** Puts every subject back where the document says, after a drag whose move was refused. */
  revertToDocument(): void;
  viewCenterOnGround(): { x: number; z: number; heading: number };
  viewPose(): { x: number; y: number; z: number; pan: number; tilt: number; focalLength: number };
  /** Rests the selection on what is under it, reported back as a move. */
  snapSelectionToGround(): void;
  /** Looks at the view's centre from along an axis. */
  viewFrom(side: LayoutViewSide): void;
  /** Fits the selection, or every subject, into the free view. */
  frameSelection(): void;
  /** Turns the free view about its centre, in radians. */
  orbitBy(azimuth: number, polar: number): void;
  /** Brings the free view nearer its centre (under 1) or takes it farther. */
  zoomBy(factor: number): void;
}

export type LayoutViewSide = 'front' | 'back' | 'left' | 'right' | 'top';

const RAD_TO_DEG = 180 / Math.PI;
// Six decimals: a value read from the document in radians and sent back in degrees must not gain
// digits of float noise on the way, or the same edit would give a different document twice.
const round = (value: number): number => Math.round(value * 1e6) / 1e6;

type Thing = LayoutScene['entities'][number];
const LIMITS_OF = { x: LAYOUT_LIMITS.sizeMaxM, y: LAYOUT_LIMITS.sizeMaxTallM, z: LAYOUT_LIMITS.sizeMaxM } as const;

/** One side of a shape made this many times what it is, in metres and within the layout's sizes. */
function oneSide(thing: Thing, side: 'x' | 'y' | 'z', ratio: number): Partial<V3> {
  const metres = round(shapeSize(thing)[side] * ratio);
  return { [side]: Math.min(LIMITS_OF[side], Math.max(LAYOUT_LIMITS.sizeMinM, metres)) };
}

/** A thing's size as `add_entity` takes it, for a copy of it. */
function sizeAsSent(thing: Thing): { size?: V3; scale?: number } {
  if (storedSize(thing.params)) return { size: shapeSize(thing) };
  return thing.transform.scale !== 1 ? { scale: thing.transform.scale } : {};
}
/** Radians as the operations take a heading: degrees in (-180, 180]. */
export const degrees = (radians: number): number => {
  const turn = round(radians * RAD_TO_DEG) % 360;
  return turn > 180 ? turn - 360 : turn <= -180 ? turn + 360 : turn;
};

type Gesture = Exclude<ViewportGesture, { kind: 'picked' }>;
/** A figure or two of a place, or somebody. */
export type LayoutEffectAim = { x?: number; y?: number; z?: number } | { entityId: string; part?: EffectPart };
/**
 * What the panel changes of an effect. `at` is where it is and `to` where it goes; null puts either
 * down where it is now, or takes `to` away from a kind that need not go anywhere.
 */
export interface LayoutEffectPatch {
  startS?: number;
  lengthS?: number | null;
  sizeM?: number;
  strength?: number;
  at?: LayoutEffectAim | null;
  to?: LayoutEffectAim | null;
  family?: EffectFamily;
  /** The blow of a fight to put it on. */
  onBlow?: { by: string; atS: number };
}
export type LayoutMarkPatch = { time?: number; x?: number; z?: number; gait?: GaitId; holdS?: number };

/** A crowd put down from the library: enough to be one, few enough to be looked round. */
const NEW_CROWD_COUNT = 40;

export interface LayoutStudioController {
  /** Applies a batch as one edit. False, with nothing changed, when the layout's rules refuse it. */
  commit(label: string, ops: LayoutOp[]): boolean;
  /**
   * One step of a control that is being dragged through many values. Every step of one `key` is
   * applied to the document as it was before the first, so the result is always what a single
   * operation with the newest value gives, and the whole drag is one undo step.
   */
  live(key: string, label: string, ops: LayoutOp[]): boolean;
  endLive(): void;
  undo(): void;
  redo(): void;
  /** Takes the last step back as if it had never been made: nothing of it is left to redo. */
  takeBack(): void;
  /**
   * The next step, where it is made from the layout as the last one left it, is part of that one:
   * a copy and the move that takes it out of its original are one step of Undo, or a single Undo
   * would leave the copy standing inside its original.
   */
  joinNext(): void;
  /** Goes to a step. False, with the step as it was, while a clip is being drawn. */
  enterMode(mode: LayoutStudioState['mode']): boolean;
  /** Says something in the studio's one live region that is not an edit: an export finished. */
  announce(text: string, tone?: 'done' | 'refused'): void;
  gesture(gesture: Gesture): void;
  attachView(view: LayoutStudioViewPort | null): void;
  /** The view's handles have something by the pointer: the layout is under the hand, and nothing else may change it. */
  readonly gizmoHeld: boolean;
  /**
   * Takes a document somebody else made of this layout, as one step that Undo takes back. What was
   * selected, the tool and the playhead stay where the new document still has them.
   */
  takeDocument(doc: LayoutDoc, label: string, patch: Partial<LayoutStudioState>): void;
  /** Starts over on another document: a layout that was loaded. Its history is empty. */
  replaceDocument(doc: LayoutDoc, patch: Partial<LayoutStudioState>): void;

  place(assetId: string, at?: { x: number; y?: number; z: number }): void;
  /**
   * Adds an effect and selects it: at a point, on somebody, or (weather) all round. It begins at the
   * playhead, and weather with the shot.
   */
  placeEffect(kind: LayoutEffectKind, at?: { x: number; y?: number; z: number } | { entityId: string }): void;
  updateEffect(effectId: string, patch: LayoutEffectPatch, live?: boolean): void;
  /** When a subject is there: the one field of the panel that was changed, or null for the whole shot. */
  setPresence(entityId: string, change: Partial<Record<keyof PresenceFields, number>> | null): void;
  setSet(kit: string): void;
  setLight(change: Omit<Extract<LayoutOp, { op: 'set_light' }>, 'op' | 'sceneId'>): void;
  setTimeOfDay(lighting: LightingPresetId): void;
  /** A lamp beside what is selected, or by the middle of the floor. */
  addLamp(): void;
  /** Puts a lamp on something, to move with it, or takes it off where it is. */
  putLampOn(lampId: string, entityId: string | null): void;
  /** A cue at the playhead: a line by whoever is selected, else a voice over. False, with the reason said, where it was turned down. */
  addCue(kind: LayoutCueKind, text: string): boolean;
  setCue(cueId: string, change: Omit<NonNullable<Extract<LayoutOp, { op: 'set_cues' }>['cues']>[number], 'cueId'>): boolean;
  removeCue(cueId: string): void;
  /** How a subject is to look in the finished shot, or the place where `entityId` is null. Null takes words or a picture out. */
  setLook(entityId: string | null, change: { words?: string | null; generationId?: string | null }): boolean;
  /** Changes the size, the surface or the backdrop of the stage the scene has. */
  setStage(change: Partial<LayoutStage>): void;
  /** Changes how many people a crowd is, how they stand and what they do. */
  setCrowd(entityId: string, change: Partial<LayoutCrowd>): void;
  removeSelected(): void;
  /** Copies every selected subject and selects the copies: a step aside, or `inPlace` for a copy that is about to be moved. */
  duplicateSelected(options?: { inPlace?: boolean }): boolean;
  /** Puts every selected subject back: to the middle of the floor, to facing 0, or to its own size. */
  clearTransform(what: 'location' | 'rotation' | 'size'): void;
  /** The free view, from along an axis or fitted to the selection. Not edits: nothing is saved or undone. */
  viewFrom(side: LayoutViewSide): void;
  frameSelection(): void;
  /** Turns the free view a step, in degrees, or zooms it by a factor. */
  turnView(azimuthDeg: number, polarDeg: number): void;
  zoomView(factor: number): void;
  setLabel(entityId: string, label: string | null): void;
  setColour(entityId: string, colour: string): void;
  moveEntity(entityId: string, to: { x?: number; y?: number; z?: number; headingDeg?: number; scale?: number; heightM?: number; size?: Partial<V3> }, live?: boolean): void;
  snapToGround(): void;
  addMarkHere(): void;
  /**
   * I: a key of what is selected, as it is at the playhead. A subject gets a mark where the shot
   * has it then, and the camera a key of its own place, aim and lens then (the panel's "Put the
   * camera where this view is" is `setCameraHere`). A moment that has one already is left alone.
   */
  insertKey(): void;
  updateMark(entityId: string, markId: string, patch: LayoutMarkPatch, live?: boolean): void;
  removeMark(entityId: string, markId: string): void;
  /** Sets an expression at the playhead, in place of one that is there; and takes one away by its time. */
  setFace(entityId: string, expressionId: string): void;
  removeFace(entityId: string, time: number): boolean;
  /** False where it was refused, with the reason said. */
  giveFace(entityId: string): boolean;
  applyMotion(presetId: string, presetName: string): void;
  applyCameraMove(presetId: string, presetName: string): void;
  frameSubject(size: ShotSizeId): void;
  setLens(focalLengthMm: number, live?: boolean): void;
  setCameraHere(): void;
  setShot(change: { durationS?: number; aspect?: AspectId; notes?: string | null }): boolean;
  /** Whether the shot's camera flows through its middle keys or stops at each. */
  setCameraPath(path: LayoutCameraPath): void;
}

/** The name a creator knows a subject by: its label, or the name it was placed under. */
export function subjectName(scene: LayoutScene | null, entityId: string): string {
  const entity = scene?.entities.find((candidate) => candidate.id === entityId);
  return entity?.label?.text || entity?.name || entityId;
}

/** A free id for a new entity of an asset: "woman-1", "sedan-2". Lowercase, as the id rule asks. */
export function nextEntityId(doc: LayoutDoc, assetId: string, alsoTaken: Iterable<string> = []): string {
  const base = (assetId.split('.')[1] ?? 'thing').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24) || 'thing';
  const stem = /^[a-z]/.test(base) ? base : `x${base}`;
  // Ids given out for the same batch, which the document does not hold yet.
  const taken = new Set<string>(alsoTaken);
  for (const scene of doc.scenes) {
    taken.add(scene.id);
    for (const take of scene.blocking) taken.add(take.id);
    for (const shot of scene.shots) taken.add(shot.id);
    for (const entity of scene.entities) taken.add(entity.id);
    for (const effect of scene.effects ?? []) taken.add(effect.id);
  }
  for (let number = 1; ; number++) {
    const id = `${stem}-${number}`;
    if (!taken.has(id) && LAYOUT_ID_PATTERN.test(id)) return id;
  }
}

/** Whether two pieces of a layout read the same: plain data, compared without building anything. */
export function sameLayoutData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    if (a.length !== other.length) return false;
    for (let index = 0; index < a.length; index++) if (!sameLayoutData(a[index], other[index])) return false;
    return true;
  }
  const one = a as Record<string, unknown>;
  const other = b as Record<string, unknown>;
  const keys = Object.keys(one).filter((key) => one[key] !== undefined);
  if (keys.length !== Object.keys(other).filter((key) => other[key] !== undefined).length) return false;
  for (const key of keys) if (!sameLayoutData(one[key], other[key])) return false;
  return true;
}

/**
 * The selection held to what a document still has: after an undo or a redo, what was selected may
 * be gone. A group loses its missing members (one left is one subject selected), a mark that is
 * gone falls back to its subject, and a subject that is gone leaves nothing selected. The very
 * selection it was given when nothing is missing.
 */
export function selectionIn(state: Pick<LayoutStudioState, 'doc' | 'sceneId' | 'shotId' | 'selection'>): ViewSelection {
  const selection = state.selection;
  if (!selection || selection.kind === 'camera') return selection;
  if (selection.kind === 'effect') return effectOf(state, selection.effectId) ? selection : null;
  const scene = sceneOf(state);
  const has = (entityId: string): boolean => scene?.entities.some((entity) => entity.id === entityId) ?? false;
  if (selection.kind === 'entity') return has(selection.entityId) ? selection : null;
  if (selection.kind === 'entities') {
    const left = selection.entityIds.filter(has);
    if (left.length === selection.entityIds.length) return selection;
    return left.length === 0 ? null : left.length === 1 ? { kind: 'entity', entityId: left[0] } : { kind: 'entities', entityIds: left };
  }
  if (selection.entityId === CAMERA_LANE_ID) {
    return shotOf(state)?.camera.marks.some((key) => key.id === selection.markId) ? selection : { kind: 'camera' };
  }
  if (!has(selection.entityId)) return null;
  const marks = takeOf(state)?.tracks.find((track) => track.entityId === selection.entityId)?.marks ?? [];
  return marks.some((mark) => mark.id === selection.markId) ? selection : { kind: 'entity', entityId: selection.entityId };
}

export function createLayoutStudioController(store: LayoutStudioStore): LayoutStudioController {
  let history: LayoutHistory = EMPTY_LAYOUT_HISTORY;
  let view: LayoutStudioViewPort | null = null;
  let liveEdit: { key: string; before: LayoutDoc } | null = null;
  let notices = 0;

  const say = (text: string, tone: 'done' | 'refused'): void => {
    store.setState({ notice: { text, tone, n: ++notices } });
  };
  const historyFlags = () => ({ canUndo: history.past.length > 0, canRedo: history.future.length > 0 });
  /**
   * What a step that changed more than the document puts back beside it. The title only where the
   * layout still has the one the step left: a copy kept since has a name of its own.
   */
  const crossing = (from?: LayoutOpened, to?: LayoutOpened): Partial<LayoutOpened> | undefined => {
    if (!from || !to) return undefined;
    const { title, ...place } = to;
    return store.getState().title === from.title ? { ...place, title } : place;
  };
  /** A document that differs from the stored one is unsaved, whether or not it has ever been stored. */
  const changed = (doc: LayoutDoc, opened: Partial<LayoutOpened> = {}): Partial<LayoutStudioState> => {
    // A layout that waits on its creator's answer about a newer copy stays waiting.
    const state = store.getState();
    const waiting = state.saveState === 'conflict';
    // The shot that is open may not be in this document: an undo can cross an agent's change.
    const place = layoutPlaceIn(doc, { sceneId: state.sceneId, shotId: state.shotId, ...opened });
    return {
      doc,
      ...place,
      ...stillHidden({ doc, ...place }),
      ...(opened.title === undefined ? {} : { title: opened.title }),
      time: Math.min(state.time, shotOf({ doc, ...place })?.duration ?? state.time),
      // An undo or a redo may have taken what was selected out of the layout.
      selection: selectionIn({ doc, ...place, selection: state.selection }),
      filmCut: selectedCutIn(state.doc, doc, state.filmCut),
      saveState: waiting ? 'conflict' : 'unsaved',
      // A change is a new try at storing the layout: what was wrong with the last one is no longer said.
      ...(waiting ? {} : { saveProblem: null }),
      ...historyFlags(),
    };
  };

  /**
   * What is out of sight, held to the subjects a document still has: an id that an undo took out
   * of the layout is given to the next subject of its kind, which would be born invisible. Nothing
   * to write where every hidden subject is still there.
   */
  const stillHidden = (open: { doc: LayoutDoc; sceneId: string | null; shotId: string | null }): Partial<LayoutStudioState> => {
    const hidden = store.getState().hidden;
    if (hidden.length === 0) return {};
    const there = new Set((sceneOf(open)?.entities ?? []).map((candidate) => candidate.id));
    const left = hidden.filter((id) => there.has(id));
    return left.length === hidden.length ? {} : { hidden: left };
  };

  /** What the last edit that was applied did to effects on a blow, which nobody pressed. */
  let followed: readonly FollowedBlow[] = [];
  const apply = (from: LayoutDoc, ops: LayoutOp[]): LayoutDoc | null => {
    const result = applyLayoutOps(from, ops);
    followed = result.ok ? (result.followed ?? []) : [];
    if (result.ok) return result.doc;
    say(EDITS.refused(result.errors[0]?.message ?? ''), 'refused');
    view?.revertToDocument();
    return null;
  };

  /**
   * True, with the reason said, while a clip is being drawn: its frames are drawn from the open
   * document one at a time, so a change between two of them would put two layouts in one clip.
   */
  const heldByExport = (): boolean => {
    if (!layoutExportIsDrawing(store.getState())) return false;
    say(creatorExportIsDrawing(store.getState()) ? LAYOUT_STUDIO_WORDS.deliver.waitForExport : LAYOUT_STUDIO_WORDS.agentExport.wait, 'refused');
    return true;
  };
  /**
   * True, with the reason said, while the document may not change: a clip is being drawn, or the
   * assistant is answering, whose answer is a change to exactly the version it was asked about.
   * The step can still be changed while the assistant works: that edits nothing.
   */
  const held = (): boolean => {
    // A layout that was put away (`outdated`) has steps of Undo still: none may bring an old version back over the newer one.
    if (store.getState().loadState === 'outdated') return true;
    if (!store.getState().assistantBusy) return heldByExport();
    say(LAYOUT_STUDIO_WORDS.assistant.waitForAnswer, 'refused');
    return true;
  };

  // The document the last step left and the subjects it made, while the move of those subjects
  // is to be part of it (`joinNext`). Any other step, and any move of something else, ends it.
  let joining: { doc: LayoutDoc; ids: ReadonlySet<string> } | null = null;

  /**
   * The gizmo has something by the pointer: nothing else changes the layout until it is let go.
   * Its drag is told as a distance when it ends, and a step taken back, brought on or made under
   * it would have that distance written from somewhere the hand never held the subject. Said,
   * so a key that does nothing is not taken for broken. The drag's own report comes after the
   * view has let go, so it is never refused here.
   */
  const underTheHand = (): boolean => {
    if (!view?.gizmoHeld) return false;
    say(EDITS.letGoFirst, 'refused');
    return true;
  };

  const commit = (label: string, ops: LayoutOp[], more: { moved?: readonly string[] } = {}): boolean => {
    if (underTheHand()) return false;
    liveEdit = null;
    // Whatever comes next, it is the one step that could have joined: a copy kept where it stood
    // and something else moved afterwards are two steps.
    const waiting = joining;
    joining = null;
    if (held()) return false;
    const before = store.getState().doc;
    if (!before || ops.length === 0) return false;
    const after = apply(before, ops);
    if (!after) return false;
    // An edit that changes nothing (the colour it already has) is no undo step and no save.
    if (sameLayoutData(before, after)) return true;
    const last = history.past[history.past.length - 1];
    // Only a move of the copies themselves, made from the layout as the copy left it, joins the
    // step before it: anything else is a step of its own.
    const joins =
      waiting !== null && waiting.doc === before && last?.after === before && more.moved !== undefined && more.moved.length > 0 && more.moved.every((id) => waiting.ids.has(id));
    history = joins ? amendLayoutEdit(history, after, last!.label) : recordLayoutEdit(history, { label, before, after });
    const names = (gone: boolean) => followed.filter((one) => one.gone === gone).map((one) => effectName(sceneOf({ ...store.getState(), doc: before }), one.effectId));
    const said = EDITS.withBlows(label, names(true), names(false));
    store.setState(changed(after));
    say(said, 'done');
    return true;
  };

  const live = (key: string, label: string, ops: LayoutOp[]): boolean => {
    joining = null;
    if (held()) return false;
    const current = store.getState().doc;
    if (!current || ops.length === 0) return false;
    const starting = liveEdit?.key !== key;
    const before = starting ? current : liveEdit!.before;
    const after = apply(before, ops);
    if (!after) return false;
    // A step that leaves the layout as it is: nothing to record, and nothing to store.
    if (sameLayoutData(current, after)) return true;
    history = starting ? recordLayoutEdit(history, { label, before, after }) : amendLayoutEdit(history, after, label);
    liveEdit = { key, before };
    store.setState(changed(after));
    return true;
  };

  const edit = (isLive: boolean | undefined, key: string, label: string, ops: LayoutOp[]): boolean =>
    isLive ? live(key, label, ops) : commit(label, ops);

  const scene = () => sceneOf(store.getState());
  const shot = () => shotOf(store.getState());
  const entity = (entityId: string) => scene()?.entities.find((candidate) => candidate.id === entityId) ?? null;
  const isKit = (entityId: string): boolean => LAYOUT_KIT_IDS.has(entity(entityId)?.assetId ?? '');
  const name = (entityId: string): string => subjectName(scene(), entityId);
  const faceOf = (entityId: string) => faceBeatInputs(takeOf(store.getState())?.tracks.find((track) => track.entityId === entityId)?.layers?.face ?? []);
  /** What a camera move or a framing is built around: the selection, else the first labelled subject. */
  const subject = (): string | null => {
    const selected = selectionSubjectIds(store.getState().selection).find((id) => !isKit(id));
    if (selected) return selected;
    const subjects = (scene()?.entities ?? []).filter((candidate) => !LAYOUT_KIT_IDS.has(candidate.assetId));
    return (subjects.find((candidate) => candidate.label) ?? subjects[0])?.id ?? null;
  };
  /** The camera key in force at a time: the last at or before it, else the first. */
  const cameraKeyAt = (time: number) => {
    const keys = [...(shot()?.camera.marks ?? [])].sort((a, b) => a.time - b.time);
    let active = keys[0] ?? null;
    for (const key of keys) if (key.time <= time + 1e-6) active = key;
    return active;
  };
  /**
   * The shot's camera at a moment, twice: as the shot films (`full`: on its vehicle, with its rig's
   * shake and its aim lock) and as its keys alone have it (`own`: the figures a key holds, which for
   * a camera on a vehicle are offsets from the vehicle). `heading` is the vehicle's, or 0.
   */
  const cameraAt = (time: number) => {
    const open = shot();
    const current = scene();
    if (!open || !current) return null;
    const full = new ShotEvaluator(current, open).evaluate(time);
    const plain = { ...open, camera: { ...open.camera, rig: 'sticks' as const, rigIntensity: 0, mountEntityId: undefined, trackEntityId: undefined } };
    const own = new ShotEvaluator(current, plain).evaluate(time, false).camera;
    const mounted = open.camera.rig === 'carMount' && open.camera.mountEntityId !== undefined;
    const heading = mounted ? (full.entities.find((candidate) => candidate.entityId === open.camera.mountEntityId)?.heading ?? 0) : 0;
    // As filmed but for the aim lock: where the keys alone would point the camera from its
    // vehicle. A lock's aim says nothing of how the vehicle turns a key's aim.
    const unlocked = open.camera.trackEntityId === undefined ? full.camera : new ShotEvaluator(current, { ...open, camera: { ...open.camera, trackEntityId: undefined } }).evaluate(time).camera;
    return { own, full: full.camera, unlocked, heading, mounted };
  };
  /**
   * A place and an aim in the world as a key of this shot's camera holds them at `time`. On a
   * vehicle a key is an offset from the vehicle, turned with it, so what the view gives (where it
   * stands, or where a mark was dropped) is first brought into that: the keys' own figure at this
   * moment, moved by as far as the place asked for is from where the shot films.
   */
  const asCameraKey = <Pose extends { x: number; y: number; z: number; pan: number; tilt: number }>(time: number, world: Pose): Pose => {
    const at = cameraAt(time);
    if (!at?.mounted) return world;
    const { own, full, unlocked, heading } = at;
    const by = { x: world.x - full.position.x, y: world.y - full.position.y, z: world.z - full.position.z };
    const cos = Math.cos(heading);
    const sin = Math.sin(heading);
    return {
      ...world,
      x: own.position.x + by.x * cos - by.z * sin,
      y: own.position.y + by.y,
      z: own.position.z + by.x * sin + by.z * cos,
      // The aim asked for, less what the vehicle and the rig add to a key's own: read without the
      // aim lock, which overrides a key's aim and would leave a meaningless one stored under it.
      pan: own.pan + world.pan - unlocked.pan,
      // Held to straight up and down, which a rig's shake alone can take a view from above past:
      // the layout turns down a tilt beyond it.
      tilt: Math.min(Math.PI / 2, Math.max(-Math.PI / 2, own.tilt + world.tilt - unlocked.tilt)),
    };
  };
  const frameTime = (): number => {
    const state = store.getState();
    const open = shot();
    return open ? snapToFrame(state.time, open.fps, open.duration) : 0;
  };

  /** Keys the camera where the view is, at the view's own lens or the one given. */
  const cameraHere = (label: string, focalLengthMm?: number): boolean => {
    const open = shot();
    if (!open) return false;
    // The place comes from the 3D view: where that could not start there is none to take.
    if (!view) {
      say(EDITS.needsView, 'refused');
      return false;
    }
    const pose = asCameraKey(frameTime(), view.viewPose());
    return commit(label, [
      {
        op: 'add_camera_mark',
        shotId: open.id,
        mark: {
          time: frameTime(),
          x: round(pose.x),
          y: Math.max(0.1, round(pose.y)),
          z: round(pose.z),
          panDeg: degrees(pose.pan),
          tiltDeg: degrees(pose.tilt),
          focalLengthMm: focalLengthMm ?? round(pose.focalLength),
        },
      },
    ]);
  };

  const controller: LayoutStudioController = {
    get gizmoHeld() {
      return view?.gizmoHeld === true;
    },
    commit,
    live,
    endLive() {
      liveEdit = null;
    },
    undo() {
      // Not under the hand: the gizmo's drag is told as a distance when it ends, and written
      // onto a layout another step had changed meanwhile it put the subject where nobody had.
      // As under a held transform, the key waits for the hand to let go.
      if (underTheHand()) return;
      liveEdit = null;
      joining = null;
      if (held()) return;
      const step = undoLayoutEdit(history);
      if (!step) return;
      history = step.history;
      store.setState(changed(step.entry.before, crossing(step.entry.opened?.after, step.entry.opened?.before)));
      say(EDITS.undid(step.entry.label), 'done');
    },
    joinNext() {
      const last = history.past[history.past.length - 1];
      joining = last ? { doc: last.after, ids: new Set(selectionSubjectIds(store.getState().selection)) } : null;
    },
    takeBack() {
      if (underTheHand()) return;
      liveEdit = null;
      joining = null;
      if (held()) return;
      const step = undoLayoutEdit(history);
      if (!step) return;
      history = { past: step.history.past, future: step.history.future.slice(1) };
      store.setState(changed(step.entry.before, crossing(step.entry.opened?.after, step.entry.opened?.before)));
    },
    redo() {
      if (underTheHand()) return;
      liveEdit = null;
      joining = null;
      if (held()) return;
      const step = redoLayoutEdit(history);
      if (!step) return;
      history = step.history;
      store.setState(changed(step.entry.after, crossing(step.entry.opened?.before, step.entry.opened?.after)));
      say(EDITS.redid(step.entry.label), 'done');
    },
    enterMode(mode) {
      if (heldByExport()) return false;
      store.setState(enterLayoutMode(mode));
      return true;
    },
    announce(text, tone = 'done') {
      say(text, tone);
    },
    attachView(next) {
      view = next;
    },
    takeDocument(doc, label, patch) {
      const state = store.getState();
      liveEdit = null;
      const open = { doc, sceneId: patch.sceneId ?? state.sceneId, shotId: patch.shotId ?? state.shotId };
      if (state.doc) {
        const opened = {
          before: { sceneId: state.sceneId, shotId: state.shotId, title: state.title },
          after: { sceneId: open.sceneId, shotId: open.shotId, title: patch.title ?? state.title },
        };
        history = recordLayoutEdit(history, { label, before: state.doc, after: doc, opened });
      }
      store.setState({
        doc,
        ...stillHidden(open),
        selection: selectionIn({ ...open, selection: state.selection }),
        filmCut: selectedCutIn(state.doc, doc, state.filmCut),
        time: Math.min(state.time, shotOf(open)?.duration ?? 0),
        ...historyFlags(),
        ...patch,
      });
      say(label, 'done');
    },
    replaceDocument(doc, patch) {
      history = EMPTY_LAYOUT_HISTORY;
      liveEdit = null;
      store.setState({ doc, selection: null, filmCut: null, tool: null, hidden: [], time: 0, playing: false, ...historyFlags(), ...patch });
    },

    gesture(gesture) {
      const state = store.getState();
      const open = shot();
      switch (gesture.kind) {
        case 'placed':
          controller.place(gesture.assetId, { x: gesture.x, y: gesture.y, z: gesture.z });
          if (!gesture.keepTool) store.setState({ tool: null });
          return;
        case 'moved': {
          const ops: LayoutOp[] = [];
          const still = (move: (typeof gesture.moves)[number]): boolean => move.dx === 0 && move.dy === 0 && move.dz === 0;
          const sized = (move: (typeof gesture.moves)[number]): boolean => move.scale !== undefined && move.scale !== 1;
          const turnedOnly = gesture.moves.every((move) => still(move) && !sized(move));
          // A hold does one thing. Sized, a group's other members are moved toward its anchor or
          // away from it as well, and that is still a resize.
          const resized = gesture.moves.some(sized);
          // What rides a vehicle that is moved with it is carried by the vehicle, seat and all. A
          // move of its own would seat it again from where it was last placed, which is not where
          // it sits once its vehicle has been anywhere: it would be carried on twice, or thrown off.
          // Not one with marks of its own: it is at its marks, which no vehicle carries, and left
          // out it stayed behind while the hand had taken both.
          const inBatch = new Set(gesture.moves.map((move) => move.entityId));
          for (const move of gesture.moves) {
            const moved = entity(move.entityId);
            if (!moved || LAYOUT_KIT_IDS.has(moved.assetId)) continue;
            const current = scene();
            const carried = moved.attachedTo !== undefined && inBatch.has(moved.attachedTo) && !(current && layoutEntityHasMarks(current, moved.id));
            if (carried) continue;
            // From where it is placed: for a rider that is its seat, which is where the view drew
            // it and the hand took hold of it, whatever a layout stored long ago says of it.
            const from = current ? layoutEntityPlace(current, moved) : moved.transform;
            ops.push({
              op: 'move_entity',
              entityId: moved.id,
              ...(move.dx !== 0 ? { x: round(from.position.x + move.dx) } : {}),
              ...(move.dz !== 0 ? { z: round(from.position.z + move.dz) } : {}),
              ...(move.dy !== 0 ? { y: Math.max(0, round(from.position.y + move.dy)) } : {}),
              ...(move.dRotationY !== 0 ? { headingDeg: degrees(from.rotationY + move.dRotationY) } : {}),
              // Held to the layout's sizes: a hold that went past one ends at it.
              ...(sized(move) && move.sizeAxis ? { size: oneSide(moved, move.sizeAxis, move.scale!) } : sized(move) ? { scale: Math.min(LAYOUT_LIMITS.scaleMax, Math.max(LAYOUT_LIMITS.scaleMin, round(moved.transform.scale * move.scale!))) } : {}),
            });
          }
          // A drag that moved nothing writes nothing; a kit that was grabbed goes back.
          const real = ops.filter((op) => Object.keys(op).length > 2);
          if (real.length === 0) {
            // A hold kept where it began: the copy it was holding is a step by itself.
            joining = null;
            return view?.revertToDocument();
          }
          const first = (real[0] as { entityId: string }).entityId;
          const one = resized ? EDITS.resized(name(first)) : turnedOnly ? EDITS.turned(name(first)) : EDITS.moved(name(first));
          const before = store.getState().doc;
          const written = commit(real.length > 1 ? (resized ? EDITS.resizedSeveral(real.length) : EDITS.movedSeveral(real.length)) : one, real, {
            moved: gesture.moves.map((move) => move.entityId),
          });
          // The view drew the subjects where the hand left them. Where that did not become the
          // layout (the assistant is answering, a clip is being drawn, or it rounds to what the
          // layout already holds) they go back: a size the view kept would be drawn into a clip.
          if (!written || store.getState().doc === before) view?.revertToDocument();
          return;
        }
        case 'effectMoved': {
          const dragged = effectOf(state, gesture.effectId);
          const at = dragged?.at;
          const still = gesture.dx === 0 && gesture.dy === 0 && gesture.dz === 0;
          if (!at || 'entityId' in at || still) return view?.revertToDocument();
          const label = EDITS.moved(effectName(scene(), gesture.effectId));
          const moved = commit(dragged?.blow ? EDITS.offItsBlow(label) : label, [
            {
              op: 'set_effect',
              effectId: gesture.effectId,
              at: { x: round(at.x + gesture.dx), y: Math.max(0, round(at.y + gesture.dy)), z: round(at.z + gesture.dz) },
            },
          ]);
          if (!moved) view?.revertToDocument();
          return;
        }
        case 'markDropped':
          if (!open) return;
          commit(EDITS.markAdded(name(gesture.entityId)), [
            {
              op: 'add_mark',
              shotId: open.id,
              entityId: gesture.entityId,
              mark: { time: snapToFrame(gesture.time, open.fps, open.duration), x: round(gesture.x), z: round(gesture.z), gait: 'walk' },
            },
          ]);
          return;
        case 'cameraMarkDropped': {
          if (!open) return;
          const at = snapToFrame(gesture.time, open.fps, open.duration);
          const dropped = asCameraKey(at, gesture);
          commit(EDITS.cameraKeyAdded, [
            {
              op: 'add_camera_mark',
              shotId: open.id,
              mark: {
                time: at,
                x: round(dropped.x),
                y: round(dropped.y),
                z: round(dropped.z),
                panDeg: degrees(dropped.pan),
                tiltDeg: degrees(dropped.tilt),
                focalLengthMm: round(gesture.focalLength),
              },
            },
          ]);
          return;
        }
        case 'cameraMoved': {
          if (!open) return;
          // The hand moved the camera's body, which is drawn where the shot has the camera: on its
          // vehicle, with its rig's shake. A key holds neither. So what is written is the keys' own
          // figure at this moment, moved by as far as the hand moved the body.
          const { own, full, heading } = cameraAt(state.time)!;
          const by = { x: gesture.x - full.position.x, y: gesture.y - full.position.y, z: gesture.z - full.position.z };
          const cos = Math.cos(heading);
          const sin = Math.sin(heading);
          const pose = {
            x: round(own.position.x + by.x * cos - by.z * sin),
            // As low as it was, where that is beside a toy.
            y: Math.max(Math.min(0.1, own.position.y), round(own.position.y + by.y)),
            z: round(own.position.z + by.x * sin + by.z * cos),
            panDeg: degrees(own.pan + gesture.pan - full.pan),
            // Held to straight up and down, which a rig's shake alone can take it past. A roll past
            // its limit is not held to it: the layout turns that down and the body goes back, where
            // a clamp would leave the camera on its side.
            tiltDeg: Math.min(90, Math.max(-90, degrees(own.tilt + gesture.tilt - full.tilt))),
            rollDeg: degrees(own.roll + gesture.roll - full.roll),
          };
          const key = cameraKeyAt(state.time);
          commit(
            EDITS.cameraMoved,
            key
              ? [{ op: 'update_camera_mark', shotId: open.id, markId: key.id, ...pose }]
              : [{ op: 'add_camera_mark', shotId: open.id, mark: { time: frameTime(), ...pose } }],
          );
          return;
        }
      }
    },

    place(assetId, at) {
      const state = store.getState();
      if (!state.doc || !state.sceneId) return;
      if (LAYOUT_KIT_IDS.has(assetId)) return controller.setSet(assetId);
      const effect = libraryEffect(assetId);
      if (effect) return controller.placeEffect(effect.id, at);
      const spot = at ?? view?.viewCenterOnGround() ?? { x: 0, z: 0 };
      const entityId = nextEntityId(state.doc, assetId);
      const where = { sceneId: state.sceneId, entityId, x: round(spot.x), z: round(spot.z), ...(at?.y ? { y: round(at.y) } : {}) };
      const placed = commit(EDITS.placed(assetName(assetId)), [assetId === LAYOUT_CROWD_ASSET_ID ? { op: 'add_crowd', ...where, count: NEW_CROWD_COUNT } : { op: 'add_entity', ...where, assetId }]);
      if (placed) store.setState({ selection: { kind: 'entity', entityId } });
    },
    placeEffect(kind, at) {
      const state = store.getState();
      const open = shot();
      if (!state.doc || !state.sceneId || !open) return;
      const spec = effectKind(kind);
      // Weather is everywhere already: a second press of it finds the one there is.
      const already = spec.weather ? scene()?.effects?.find((effect) => effect.kind === kind) : undefined;
      if (already) {
        store.setState({ selection: { kind: 'effect', effectId: already.id } });
        return say(EDITS.weatherAlready(spec.name), 'refused');
      }
      const effectId = nextEntityId(state.doc, `effect.${kind}`);
      const others = (scene()?.entities ?? []).filter((candidate) => !LAYOUT_KIT_IDS.has(candidate.assetId)).map((candidate) => candidate.id);
      // An aura is somebody's: the one selected, or the first there is.
      const host = at && 'entityId' in at ? at.entityId : spec.onSomebody ? (selectionSubjectIds(state.selection).find((id) => others.includes(id)) ?? others[0]) : undefined;
      if (spec.onSomebody && host === undefined) return say(EDITS.needsSubject, 'refused');
      const spot = at && !('entityId' in at) ? at : (view?.viewCenterOnGround() ?? { x: 0, z: 0 });
      const point = { x: round(spot.x), y: round(at && 'y' in at ? (at.y ?? 0) : 0), z: round(spot.z) };
      // What goes somewhere goes to the next one along, or five metres on where nobody is.
      const target = others.find((id) => id !== host);
      const to = target !== undefined ? { entityId: target } : { x: round(point.x + 5), y: Math.max(1, point.y), z: point.z };
      // At the very end of the shot there is no time left for it: it begins with the shot.
      const now = frameTime();
      const startS = spec.weather || spec.onSomebody || now >= open.duration - 0.1 ? 0 : now;
      const placed = commit(host !== undefined ? EDITS.effectPutOn(spec.name, name(host)) : EDITS.placed(spec.name), [
        {
          op: 'set_effect',
          sceneId: state.sceneId,
          effectId,
          kind,
          startS,
          ...(spec.weather ? {} : { at: host !== undefined ? { entityId: host } : raised(point, spec) }),
          ...(spec.to === 'must' ? { to } : {}),
        },
      ]);
      if (placed) store.setState({ selection: { kind: 'effect', effectId } });
    },
    updateEffect(effectId, patch, isLive) {
      const effect = effectOf(store.getState(), effectId);
      const open = shot();
      const current = scene();
      if (!effect || !open || !current) return;
      const { at, to, ...rest } = patch;
      const there = new ShotEvaluator(current, open).evaluate(frameTime()).entities;
      const hostOf = (id: string) => {
        const host = entity(id);
        const now = there.find((candidate) => candidate.entityId === id);
        return host ? { entity: host, position: now?.position ?? host.transform.position, heading: now?.heading, posed: () => now ?? null } : null;
      };
      /** Where one goes that went nowhere until now: down out of the sky, or five metres on. */
      const unaimed = () => {
        const { x, y, z } = effectPlace(effect.at, hostOf) ?? { x: 0, y: 0, z: 0 };
        return effect.kind === 'lightning' ? { x, y: y + 12, z } : { x: x + 5, y, z };
      };
      /** An aim as the operation takes it. Figures are laid over where it is at this moment: whom it was on is let go of, and it stays where they had taken it. */
      const aimed = (aim: LayoutEffectAim | null, was: LayoutEffectAnchor | undefined) => {
        if (aim && 'entityId' in aim) return aim;
        const from = effectPlace(was, hostOf) ?? unaimed();
        return { x: round(aim?.x ?? from.x), y: Math.max(0, round(aim?.y ?? from.y)), z: round(aim?.z ?? from.z) };
      };
      const mayGo = effectKind(effect.kind).to === 'may';
      const label = EDITS.effectChanged(effectName(current, effectId));
      const leaves = effect.blow !== undefined && rest.onBlow === undefined && (at !== undefined || rest.startS !== undefined);
      edit(isLive, `effect:${effectId}:${Object.keys(patch).sort().join(',')}`, leaves ? EDITS.offItsBlow(label) : label, [
        {
          op: 'set_effect',
          effectId,
          ...rest,
          ...(at !== undefined ? { at: aimed(at, effect.at) } : {}),
          ...(to !== undefined ? { to: to === null && mayGo ? null : aimed(to, effect.to) } : {}),
        },
      ]);
    },
    setPresence(entityId, change) {
      const open = shot();
      if (!open) return;
      const spans = change === null ? [] : presenceSpansWith(entity(entityId)?.presence, change, open.duration);
      commit(spans.length === 0 ? EDITS.alwaysThere(name(entityId)) : EDITS.presenceChanged(name(entityId)), [{ op: 'set_presence', entityId, spans }]);
    },
    setSet(kit) {
      const sceneId = store.getState().sceneId;
      if (sceneId) commit(EDITS.setChanged, [{ op: 'set_environment', sceneId, kit }]);
    },
    setLight(change) {
      const sceneId = store.getState().sceneId;
      if (sceneId) commit(EDITS.lightChanged, [{ op: 'set_light', sceneId, ...change }]);
    },
    setTimeOfDay(lighting) {
      const sceneId = store.getState().sceneId;
      if (sceneId) commit(EDITS.lightChanged, [{ op: 'set_environment', sceneId, lighting }]);
    },
    addLamp() {
      const state = store.getState();
      const scene = sceneOf(state);
      if (!scene) return;
      const taken = new Set((scene.environment.lamps ?? []).map((lamp) => lamp.id));
      let number = 1;
      while (taken.has(`lamp-${number}`)) number++;
      const beside = scene.entities.find((one) => one.id === selectedEntityIds(state.selection)[0] && !isKit(one.id))?.transform.position ?? { x: 0, z: 0 };
      const lamp = { lampId: `lamp-${number}`, x: round(beside.x + 1.5), y: 2.4, z: round(beside.z) };
      commit(EDITS.lampAdded, [{ op: 'set_light', sceneId: scene.id, lamps: [lamp] }]);
    },
    putLampOn(lampId, entityId) {
      const scene = sceneOf(store.getState());
      const lamp = scene?.environment.lamps?.find((one) => one.id === lampId);
      if (!scene || !lamp) return;
      const was = lamp.on ? entity(lamp.on) : undefined;
      const at = lampPosition(lamp, was ? { position: was.transform.position, heading: was.transform.rotationY } : undefined);
      const within = (value: number, least: number, most: number) => Math.min(most, Math.max(least, round(value)));
      const { coordM } = LAYOUT_LIMITS;
      // On something, it starts above and to the right of it. Taken off, it stays where it was, or as near as a lamp by itself can stand.
      const place = entityId ? { x: 1, y: 2, z: 0 } : { x: within(at.x, -coordM, coordM), y: within(at.y, 0, LAYOUT_LAMP_REACH_M), z: within(at.z, -coordM, coordM) };
      commit(EDITS.lightChanged, [{ op: 'set_light', sceneId: scene.id, lamps: [{ lampId, on: entityId, ...place }] }]);
    },
    addCue(kind, text) {
      const state = store.getState();
      const open = shot();
      if (!open) return false;
      const taken = new Set((open.cues ?? []).map((cue) => cue.id));
      let number = 1;
      while (taken.has(`${kind}-${number}`)) number++;
      const speaker = selectedEntityIds(state.selection).find((id) => ['people', 'animals'].includes(assetSpec(entity(id)?.assetId ?? '').category));
      // At the very end of a shot nothing can be heard: it goes a second before.
      const atS = round(Math.max(0, Math.min(frameTime(), open.duration - 1)));
      return commit(EDITS.soundChanged, [{ op: 'set_cues', shotId: open.id, cues: [{ cueId: `${kind}-${number}`, kind, atS, text, ...(kind === 'line' && speaker ? { by: speaker } : {}) }] }]);
    },
    setCue(cueId, change) {
      const open = shot();
      return open !== null && commit(EDITS.soundChanged, [{ op: 'set_cues', shotId: open.id, cues: [{ cueId, ...change }] }]);
    },
    removeCue(cueId) {
      const open = shot();
      if (open) commit(EDITS.soundChanged, [{ op: 'set_cues', shotId: open.id, remove: [cueId] }]);
    },
    setLook(entityId, change) {
      const sceneId = store.getState().sceneId;
      if (entityId !== null) return commit(EDITS.lookChanged(name(entityId)), [{ op: 'set_look', entityId, ...change }]);
      return sceneId !== null && commit(EDITS.lookChanged(LAYOUT_STUDIO_WORDS.looks.thePlace), [{ op: 'set_look', sceneId, ...change }]);
    },
    setStage(change) {
      const sceneId = store.getState().sceneId;
      if (sceneId) commit(EDITS.setChanged, [{ op: 'set_environment', sceneId, ...change }]);
    },
    setCrowd(entityId, change) {
      const { sceneId } = store.getState();
      const crowd = entity(entityId);
      if (!sceneId || !crowd) return;
      const { x, y, z } = crowd.transform.position;
      // The place as it is held, not rounded: only what is asked for changes.
      commit(EDITS.crowdChanged(name(entityId)), [{ op: 'add_crowd', sceneId, entityId, x, z, ...(y ? { y } : {}), ...change }]);
    },
    removeSelected() {
      const state = store.getState();
      const open = shot();
      if (state.selection?.kind === 'mark' && open) {
        const { entityId, markId } = state.selection;
        const removed =
          entityId === CAMERA_LANE_ID
            ? commit(EDITS.cameraKeyRemoved, [{ op: 'remove_camera_mark', shotId: open.id, markId }])
            : commit(EDITS.markRemoved(name(entityId)), [{ op: 'remove_mark', shotId: open.id, entityId, markId }]);
        if (removed) store.setState({ selection: entityId === CAMERA_LANE_ID ? { kind: 'camera' } : { kind: 'entity', entityId } });
        return;
      }
      if (state.selection?.kind === 'effect') {
        const { effectId } = state.selection;
        if (commit(EDITS.removed(effectName(sceneOf(state), effectId)), [{ op: 'remove_entity', entityId: effectId }])) store.setState({ selection: null });
        return;
      }
      const ids = selectedEntityIds(state.selection).filter((id) => !isKit(id));
      if (ids.length === 0) return say(EDITS.nothingSelected, 'refused');
      // What they say, and the lamps and effects on them, go too, which nobody selected: the notice says so.
      const scene = sceneOf(state);
      const lines = (scene?.shots ?? []).flatMap((one) => one.cues ?? []).filter((cue) => cue.by !== undefined && ids.includes(cue.by)).length;
      const lamps = (scene?.environment.lamps ?? []).filter((lamp) => lamp.on !== undefined && ids.includes(lamp.on)).length;
      const effects = (scene?.effects ?? []).filter((effect) => [effectFollows(effect), effectReaches(effect), effect.blow?.by].some((id) => id != null && ids.includes(id))).length;
      const label = EDITS.removedWith(ids.length > 1 ? EDITS.removedSeveral(ids.length) : EDITS.removed(name(ids[0])), lines, lamps, effects);
      if (commit(label, ids.map((entityId) => ({ op: 'remove_entity', entityId })))) store.setState({ selection: null });
    },
    duplicateSelected(options) {
      const state = store.getState();
      const { doc, sceneId } = state;
      const effect = state.selection?.kind === 'effect' ? effectOf(state, state.selection.effectId) : null;
      if (effect && doc && sceneId) {
        const effectId = nextEntityId(doc, `effect.${effect.kind}`);
        const follows = effectFollows(effect);
        const aside = options?.inPlace ? 0 : 0.8;
        const copied = commit(EDITS.duplicated(effectName(scene(), effect.id)), [
          {
            op: 'set_effect',
            sceneId,
            effectId,
            kind: effect.kind,
            startS: effect.start,
            lengthS: effect.length ?? null,
            strength: effect.strength,
            ...(effect.size !== undefined ? { sizeM: effect.size } : {}),
            ...(effect.at ? { at: follows === null ? movedAside(effect.at as { x: number; y: number; z: number }, aside) : effect.at } : {}),
            ...(effect.to ? { to: effect.to } : {}),
            ...(effect.family ? { family: effect.family } : {}),
          },
        ]);
        if (copied) store.setState({ selection: { kind: 'effect', effectId } });
        return copied;
      }
      const sources = selectionSubjectIds(state.selection)
        .map(entity)
        .filter((candidate): candidate is NonNullable<typeof candidate> => !!candidate && !LAYOUT_KIT_IDS.has(candidate.assetId));
      if (sources.length === 0 || !doc || !sceneId) {
        say(EDITS.nothingSelected, 'refused');
        return false;
      }
      // A step aside, so the copy is seen; none for a copy that is about to be moved by hand.
      const aside = options?.inPlace ? 0 : 0.8;
      const ids: string[] = [];
      const ops: LayoutOp[] = [];
      for (const source of sources) {
        const entityId = nextEntityId(doc, source.assetId, ids);
        ids.push(entityId);
        // From where it is placed, which for a rider is its seat: an older layout can hold one
        // whose stored place is where its vehicle used to be.
        const scene = sceneOf(store.getState());
        const from = { ...(scene ? layoutEntityPlace(scene, source) : source.transform), scale: source.transform.scale };
        const same = {
          sceneId,
          entityId,
          x: round(from.position.x + aside),
          z: round(from.position.z + aside),
          ...(from.position.y > 0 ? { y: round(from.position.y) } : {}),
          headingDeg: degrees(from.rotationY),
        };
        ops.push(
          source.parts
            ? { op: 'build_object', ...same, parts: source.parts.map((part) => givenPart(part)), ...(from.scale !== 1 ? { scale: from.scale } : {}) }
            : isLayoutCrowd(source)
              ? { op: 'add_crowd', ...same, ...crowdOf(source) }
              : { op: 'add_entity', ...same, assetId: source.assetId, ...sizeAsSent(source) },
        );
        // A copy is to look as what it was copied from does. It has no name yet, as before.
        if (source.look) ops.push({ op: 'set_look', entityId, ...source.look });
      }
      const label = sources.length > 1 ? EDITS.duplicatedSeveral(sources.length) : EDITS.duplicated(name(sources[0].id));
      if (!commit(label, ops)) return false;
      store.setState({ selection: ids.length === 1 ? { kind: 'entity', entityId: ids[0] } : { kind: 'entities', entityIds: ids } });
      return true;
    },
    clearTransform(what) {
      const ids = selectedEntityIds(store.getState().selection).filter((id) => !isKit(id));
      if (ids.length === 0) return say(EDITS.nothingSelected, 'refused');
      const to = what === 'location' ? { x: 0, y: 0, z: 0 } : what === 'rotation' ? { headingDeg: 0 } : { scale: 1 };
      const one = what === 'location' ? EDITS.moved(name(ids[0])) : what === 'rotation' ? EDITS.turned(name(ids[0])) : EDITS.resized(name(ids[0]));
      const several = what === 'size' ? EDITS.resizedSeveral(ids.length) : EDITS.movedSeveral(ids.length);
      // A shape's own size is the one its kind has, by every side.
      const own = (entityId: string): { size?: V3 } | typeof to => {
        const thing = what === 'size' ? entity(entityId) : undefined;
        return thing && !thing.parts && storedSize(thing.params) ? { size: LAYOUT_SHAPES[thing.assetId]!.natural } : to;
      };
      commit(ids.length > 1 ? several : one, ids.map((entityId) => ({ op: 'move_entity', entityId, ...own(entityId) })));
    },
    viewFrom(side) {
      view?.viewFrom(side);
    },
    frameSelection() {
      view?.frameSelection();
    },
    turnView(azimuthDeg, polarDeg) {
      view?.orbitBy((azimuthDeg * Math.PI) / 180, (polarDeg * Math.PI) / 180);
    },
    zoomView(factor) {
      view?.zoomBy(factor);
    },
    setLabel(entityId, label) {
      const text = label?.trim() ?? '';
      commit(text ? EDITS.labelled(text) : EDITS.unlabelled(name(entityId)), [{ op: 'set_label', entityId, label: text || null }]);
    },
    setColour(entityId, colour) {
      const current = entity(entityId);
      if (!current) return;
      // A colour is the label's: a subject that has none yet is labelled with its own name.
      commit(EDITS.coloured(name(entityId)), [{ op: 'set_label', entityId, label: current.label?.text || current.name, color: colour }]);
    },
    moveEntity(entityId, to, isLive) {
      const label = to.scale !== undefined || to.heightM !== undefined || to.size !== undefined ? EDITS.resized(name(entityId)) : to.headingDeg !== undefined ? EDITS.turned(name(entityId)) : EDITS.moved(name(entityId));
      edit(isLive, `move:${entityId}:${Object.keys(to).sort().join(',')}`, label, [{ op: 'move_entity', entityId, ...to }]);
    },
    snapToGround() {
      if (selectedEntityIds(store.getState().selection).length === 0) return say(EDITS.nothingSelected, 'refused');
      if (heldByExport()) return;
      view?.snapSelectionToGround();
    },
    addMarkHere() {
      const state = store.getState();
      const open = shot();
      const current = scene();
      if (!open || !current) return;
      if (selectionIsCamera(state.selection)) return controller.setCameraHere();
      const entityId = selectionSubjectIds(state.selection).find((id) => !isKit(id));
      if (!entityId) return say(EDITS.nothingSelected, 'refused');
      const time = frameTime();
      // A mark added at a time that has one takes its place: the way there, the wait and the pose
      // the creator gave it would be lost to a plain walk. It is left, and said.
      const marks = takeOf(state)?.tracks.find((track) => track.entityId === entityId)?.marks ?? [];
      if (marks.some((mark) => mark.fallen !== 'rises' && Math.abs(mark.time - time) < 0.5 / open.fps)) return say(EDITS.markAlreadyHere(name(entityId)), 'refused');
      const at = new ShotEvaluator(current, open).evaluate(time).entities.find((candidate) => candidate.entityId === entityId);
      const from = at?.position ?? entity(entityId)!.transform.position;
      commit(EDITS.markAdded(name(entityId)), [
        { op: 'add_mark', shotId: open.id, entityId, mark: { time, x: round(from.x), z: round(from.z), ...(from.y > 0 ? { y: round(from.y) } : {}), gait: 'walk' } },
      ]);
    },
    insertKey() {
      const state = store.getState();
      const open = shot();
      const current = scene();
      if (!open || !current) return;
      if (!selectionIsCamera(state.selection)) return controller.addMarkHere();
      const time = frameTime();
      if (open.camera.marks.some((key) => Math.abs(key.time - time) < 0.5 / open.fps)) return say(EDITS.cameraKeyAlreadyHere, 'refused');
      // The camera's own figure at this moment, as its keys have it, not the free view's and not
      // the shot's picture of it: on a vehicle a key is an offset from the vehicle, and a rig's
      // shake is added to a key, so either written into one would be counted twice.
      const camera = cameraAt(time)!.own;
      commit(EDITS.cameraKeyAdded, [
        {
          op: 'add_camera_mark',
          shotId: open.id,
          mark: {
            time,
            x: round(camera.position.x),
            y: Math.max(0.1, round(camera.position.y)),
            z: round(camera.position.z),
            panDeg: degrees(camera.pan),
            tiltDeg: Math.min(90, Math.max(-90, degrees(camera.tilt))),
            ...(camera.roll ? { rollDeg: Math.min(90, Math.max(-90, degrees(camera.roll))) } : {}),
            focalLengthMm: round(camera.focalLength),
          },
        },
      ]);
    },
    updateMark(entityId, markId, patch, isLive) {
      const open = shot();
      if (!open) return;
      const fields = Object.keys(patch).sort().join(',');
      if (entityId === CAMERA_LANE_ID) {
        const { time, x, z } = patch;
        edit(isLive, `key:${markId}:${fields}`, EDITS.cameraKeyChanged, [
          { op: 'update_camera_mark', shotId: open.id, markId, ...(time !== undefined ? { time } : {}), ...(x !== undefined ? { x } : {}), ...(z !== undefined ? { z } : {}) },
        ]);
        return;
      }
      edit(isLive, `mark:${markId}:${fields}`, EDITS.markChanged(name(entityId)), [{ op: 'update_mark', shotId: open.id, entityId, markId, ...patch }]);
    },
    removeMark(entityId, markId) {
      store.setState({ selection: { kind: 'mark', entityId, markId } });
      controller.removeSelected();
    },
    setFace(entityId, expressionId) {
      const state = store.getState();
      const open = shot();
      const expression = faceExpression(expressionId);
      if (!open || !expression) return;
      const atS = snapToFrame(state.time, open.fps, open.duration);
      // One set where another is (to a frame or so) is instead of it.
      const others = faceOf(entityId).filter((beat) => Math.abs(beat.atS - atS) > 0.05);
      const beats = [...others, { atS, expression: expressionId }].sort((a, b) => a.atS - b.atS);
      commit(EDITS.faceSet(expression.name, name(entityId), Math.round(atS * 100) / 100), [{ op: 'perform_face', shotId: open.id, entityId, beats }]);
    },
    removeFace(entityId, time) {
      const open = shot();
      const gone = faceOf(entityId).find((beat) => beat.atS === time);
      if (!open || !gone) return false;
      const beats = faceOf(entityId).filter((beat) => beat !== gone && beat.atS !== time);
      return commit(EDITS.faceRemoved(faceExpression(gone.expression)?.name ?? gone.expression, name(entityId)), [{ op: 'perform_face', shotId: open.id, entityId, beats }]);
    },
    giveFace(entityId) {
      const before = sceneOf(store.getState());
      if (!commit(EDITS.faceGiven(name(entityId)), [{ op: 'give_face', entityId }])) return false;
      const after = sceneOf(store.getState());
      const lost = before && after ? blowsLostBy(before, after, entityId) : 0;
      if (lost > 0) say(EDITS.faceGivenAndMisses(name(entityId), lost), 'done');
      return true;
    },
    applyMotion(presetId, presetName) {
      const open = shot();
      const people = selectionSubjectIds(store.getState().selection).filter((id) => entity(id)?.assetId.startsWith('person.'));
      if (!open || people.length === 0) return say(EDITS.needsPerson, 'refused');
      commit(EDITS.motionApplied(presetName, people.length > 1 ? EDITS.movedSeveral(people.length) : name(people[0])), [
        { op: 'apply_motion_preset', shotId: open.id, entityIds: people, presetId },
      ]);
    },
    applyCameraMove(presetId, presetName) {
      const open = shot();
      const subjectId = subject();
      if (!open || !subjectId) return say(EDITS.needsSubject, 'refused');
      // With a cut of this shot selected the move is that cut's: the rest of the shot keeps its camera.
      const { doc, filmCut } = store.getState();
      const cut = doc?.films?.find((film) => film.id === filmCut?.filmId)?.cuts[filmCut!.index];
      const window = cut?.shotId === open.id && (cut.from > 0 || cut.to < open.duration) ? { fromS: cut.from, toS: cut.to } : {};
      commit(EDITS.cameraMoveApplied(presetName), [{ op: 'apply_camera_move', shotId: open.id, presetId, subjectId, ...window }]);
    },
    frameSubject(size) {
      const open = shot();
      const subjectId = subject();
      if (!open || !subjectId) return say(EDITS.needsSubject, 'refused');
      const followed = open.camera.trackEntityId;
      const framed = commit(EDITS.framed(SHOT_SIZES[size].name, name(subjectId)), [{ op: 'frame_subject', shotId: open.id, subjectIds: [subjectId], size }]);
      // A framing of somebody else lets go of the aim a camera move had locked on someone, and
      // the studio has no control that shows it: said, then.
      if (framed && followed !== undefined && shot()?.camera.trackEntityId === undefined) {
        say(EDITS.framedAndLetGo(SHOT_SIZES[size].name, name(subjectId), name(followed)), 'done');
      }
    },
    setLens(focalLengthMm, isLive) {
      const open = shot();
      if (!open) return;
      const keys = open.camera.marks;
      // No key yet: the camera is put where the view is, at the lens that was chosen.
      if (keys.length === 0) return void cameraHere(EDITS.lensChanged(focalLengthMm), focalLengthMm);
      edit(
        isLive,
        'lens',
        EDITS.lensChanged(focalLengthMm),
        keys.map((key) => ({ op: 'update_camera_mark', shotId: open.id, markId: key.id, focalLengthMm }) as LayoutOp),
      );
    },
    setCameraHere() {
      cameraHere(EDITS.cameraKeyAdded);
    },
    setCameraPath(path) {
      const open = shot();
      if (open && (open.camera.path ?? 'stops') !== path) commit(EDITS.cameraPath(path), [{ op: 'set_camera_options', shotId: open.id, path }]);
    },
    setShot(change) {
      const open = shot();
      if (!open) return false;
      const label = change.notes !== undefined ? EDITS.shotNotes : change.durationS !== undefined ? EDITS.shotLength(change.durationS) : EDITS.shotShape(change.aspect ?? open.aspect);
      if (!commit(label, [{ op: 'update_shot', shotId: open.id, ...change }])) return false;
      // A shorter shot may end before the playhead.
      const state = store.getState();
      const length = shotOf(state)?.duration ?? 0;
      if (state.time > length) store.setState({ time: length });
      return true;
    },
  };
  return controller;
}

/** Where a press on the ground puts an effect: a hit, a shot and a beam are at the height of a chest, and the rest on the ground. */
const raised = (at: { x: number; y: number; z: number }, spec: EffectKindSpec) => (spec.part === 'feet' ? at : { ...at, y: round(at.y + 1.2) });
const movedAside = (at: { x: number; y: number; z: number }, by: number) => ({ x: round(at.x + by), y: round(at.y), z: round(at.z + by) });

/** An asset's own name, as the engine's catalogue has it: "Woman", "City street". An effect's by its library id. */
export function assetName(assetId: string): string {
  return libraryEffect(assetId)?.name ?? assetSpec(assetId).name;
}
