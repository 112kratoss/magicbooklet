// What the layout studio's 3D view reads and what it reports. Types and two pure readers only: no
// three.js, no React, so the store, the panels and their tests can import this without the view.
//
// The view (src/vendor/blockout/viewport/SceneManager.ts) is driven through a host it is handed at
// construction. It reads the host's state and subscribes to it. It never writes the document: a
// press, a drop or a finished drag is reported as a gesture, and whoever owns the document decides
// what it becomes. Upstream's viewport imported a module-level store and edited the document in
// eleven places; that is the part of it we replaced.
import type { LayoutDoc, LayoutScene, LayoutShot } from './layout-doc-limits';

export type LayoutStudioMode = 'stage' | 'shoot' | 'deliver';

export type ViewSelection =
  | { kind: 'entity'; entityId: string }
  | { kind: 'entities'; entityIds: string[] }
  | { kind: 'camera' }
  /** One mark of a subject, or one key of the camera (`entityId: 'camera'`), picked on the timeline. */
  | { kind: 'mark'; entityId: string; markId: string }
  /** One of the scene's effects: a fire, the snow. */
  | { kind: 'effect'; effectId: string }
  | null;

/** What the next press on the ground does, when it does anything. An effect is placed under its library id, "effect.fire". */
export type ViewTool = { kind: 'place'; assetId: string } | { kind: 'mark' } | null;

export type ViewPreviewSize = 'off' | 'small' | 'medium' | 'large';

export interface ViewportHostState {
  mode: LayoutStudioMode;
  /** True while nothing in the view may change the scene: no gizmo, no tool. Picking still works. */
  readOnly: boolean;
  doc: LayoutDoc | null;
  sceneId: string | null;
  shotId: string | null;
  selection: ViewSelection;
  tool: ViewTool;
  /** True draws the shot through its own camera, masked to the shot's shape. */
  lookThrough: boolean;
  /** The corner preview of the shot camera while the free view is up. */
  pipSize: ViewPreviewSize;
  showMarks: boolean;
  showPaths: boolean;
  /**
   * Subjects put out of sight in the free view, to work on what is behind them. An aid of the
   * studio's own and not part of the layout: the shot's camera, its corner preview and every clip
   * draw them as ever, nothing of it is saved, and it is gone with the page.
   */
  hidden: readonly string[];
  playing: boolean;
  /** Seconds from the start of the shot. */
  time: number;
  /** True starts the shot again at its end; false stops there. */
  loop: boolean;
}

/**
 * How far a drag took a subject, in the document's own units (metres, radians). A distance and not
 * a place: a subject with marks is drawn where the shot has it at the playhead, which is not where
 * its own transform says, so only the distance the hand moved it is true of both.
 */
export interface ViewEntityMove {
  entityId: string;
  dx: number;
  dy: number;
  dz: number;
  /** How far it was turned about the vertical, counter-clockwise seen from above. */
  dRotationY: number;
  /** Its size as a ratio of what it was, where a held transform changed it. A gizmo drag leaves it out. */
  scale?: number;
  /** Set where only this side of a shape was sized. */
  sizeAxis?: 'x' | 'y' | 'z';
}

export type ViewportGesture =
  /** A press on a subject, the camera or nothing. `additive` is a shift-press. */
  | { kind: 'picked'; target: { kind: 'entity'; entityId: string } | { kind: 'camera' } | { kind: 'effect'; effectId: string } | null; additive: boolean }
  /** The place tool was pressed on the ground. `keepTool` asks for another of the same. */
  | { kind: 'placed'; assetId: string; x: number; y: number; z: number; keepTool: boolean }
  /** The mark tool was pressed on the ground for the selected subject. */
  | { kind: 'markDropped'; entityId: string; time: number; x: number; z: number }
  /** The mark tool was pressed on the ground for the camera, which keeps its height, aim and lens. */
  | {
      kind: 'cameraMarkDropped';
      time: number;
      x: number;
      y: number;
      z: number;
      pan: number;
      tilt: number;
      focalLength: number;
    }
  /** A gizmo drag ended, or the selection was dropped to the ground. One entry per subject moved. */
  | { kind: 'moved'; moves: ViewEntityMove[] }
  /** An effect that stands in a place of its own was dragged this far, metres. */
  | { kind: 'effectMoved'; effectId: string; dx: number; dy: number; dz: number }
  /** The camera's body was dragged at this time. */
  | { kind: 'cameraMoved'; time: number; x: number; y: number; z: number; pan: number; tilt: number; roll: number };

export interface ViewportHost {
  getState(): ViewportHostState;
  subscribe(listener: (state: ViewportHostState, previous: ViewportHostState) => void): () => void;
  /** The view's playback loop moves the clock and stops it at the end of a shot that does not loop. */
  setClock(patch: { time?: number; playing?: boolean }): void;
  report(gesture: ViewportGesture): void;
}

export function sceneOf(state: Pick<ViewportHostState, 'doc' | 'sceneId'>): LayoutScene | null {
  return state.doc?.scenes.find((scene) => scene.id === state.sceneId) ?? null;
}

export function shotOf(state: Pick<ViewportHostState, 'doc' | 'sceneId' | 'shotId'>): LayoutShot | null {
  return sceneOf(state)?.shots.find((shot) => shot.id === state.shotId) ?? null;
}

export function selectedEntityIds(selection: ViewSelection): string[] {
  if (selection?.kind === 'entity') return [selection.entityId];
  if (selection?.kind === 'entities') return selection.entityIds;
  return [];
}

/** The scene's take that the shot plays: every shot of a scene shares one. */
export function takeOf(state: Pick<ViewportHostState, 'doc' | 'sceneId' | 'shotId'>) {
  const shot = shotOf(state);
  return sceneOf(state)?.blocking.find((take) => take.id === shot?.blockingTakeId) ?? null;
}

/** A set (the street, the room) is an entity too, but it is the place, not a thing put in it. */
export function isKitAsset(assetId: string | undefined): boolean {
  return !!assetId && assetId.startsWith('env.');
}

/**
 * The subjects a panel's action is about: the selected ones, or the one whose mark is selected. The
 * view's own `selectedEntityIds` leaves a mark out, since a mark is not dragged by the gizmo.
 */
export function selectionSubjectIds(selection: ViewSelection): string[] {
  if (selection?.kind === 'mark') return selection.entityId === CAMERA_LANE_ID ? [] : [selection.entityId];
  return selectedEntityIds(selection);
}

/** The id the camera's keys are selected under, where a subject's marks are selected under its own. */
export const CAMERA_LANE_ID = 'camera';

export function selectionIsCamera(selection: ViewSelection): boolean {
  return selection?.kind === 'camera' || (selection?.kind === 'mark' && selection.entityId === CAMERA_LANE_ID);
}

/**
 * What draws a clean frame of the layout, the clip's own picture: handed out by the 3D view while
 * it is mounted. The frame is drawn into `canvas`, which Deliver shows and the export encodes, so
 * what is on screen there is what the clip holds.
 */
export interface LayoutCleanFrameSource {
  canvas: HTMLCanvasElement;
  /** Draws the shot at `time` seconds, through its camera, flat and with no editor aid, at this size. */
  draw(time: number, width: number, height: number): void;
  /**
   * Puts any shot of the layout before the camera, in whichever scene, without opening it: every
   * `draw` after this is of that shot, until another is named or `null` gives the view back. The
   * studio round the view stays where the creator is: the open shot, what is selected, the clock.
   * False, and nothing changed, where the layout has no such shot.
   *
   * While a shot is shown the 3D view shows it too and lets nothing be taken hold of, so a caller
   * that waits between frames asks first whether the creator is busy, and always gives the view
   * back. A shot of the open scene costs next to nothing; one of another scene is built first, so a
   * sheet of many goes scene by scene.
   */
  showShot(place: LayoutShotPlace | null): boolean;
}

export interface LayoutShotPlace {
  sceneId: string;
  shotId: string;
}

/** One frame of any shot, into the source's canvas, with the view given back whatever happens. False where there is no such shot. */
export function drawLayoutShot(source: LayoutCleanFrameSource, place: LayoutShotPlace, time: number, size: { width: number; height: number }): boolean {
  if (!source.showShot(place)) return false;
  try {
    source.draw(time, size.width, size.height);
  } finally {
    source.showShot(null);
  }
  return true;
}
