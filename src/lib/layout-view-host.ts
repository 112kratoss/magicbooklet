// What the layout studio's 3D view reads and what it reports. Types and two pure readers only: no
// three.js, no React, so the store, the panels and their tests can import this without the view.
//
// The view (src/vendor/blockout/viewport/SceneManager.ts) is driven through a host it is handed at
// construction. It reads the host's state and subscribes to it. It never writes the document: a
// press, a drop or a finished drag is reported as a gesture, and whoever owns the document decides
// what it becomes. Upstream's viewport imported a module-level store and edited the document in
// eleven places; that is the part of it we replaced.
import type { ProjectDoc, Scene, Shot } from '@/vendor/blockout/engine/types';

export type LayoutStudioMode = 'stage' | 'shoot' | 'deliver';

export type ViewSelection =
  | { kind: 'entity'; entityId: string }
  | { kind: 'entities'; entityIds: string[] }
  | { kind: 'camera' }
  | null;

/** What the next press on the ground does, when it does anything. */
export type ViewTool = { kind: 'place'; assetId: string } | { kind: 'mark' } | null;

export type ViewPreviewSize = 'off' | 'small' | 'medium' | 'large';

export interface ViewportHostState {
  mode: LayoutStudioMode;
  /** True while nothing in the view may change the scene: no gizmo, no tool. Picking still works. */
  readOnly: boolean;
  doc: ProjectDoc | null;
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
  playing: boolean;
  /** Seconds from the start of the shot. */
  time: number;
  /** True starts the shot again at its end; false stops there. */
  loop: boolean;
}

/** A subject's place after a drag, in the document's own units (metres, radians). */
export interface ViewEntityMove {
  entityId: string;
  x: number;
  y: number;
  z: number;
  rotationY: number;
}

export type ViewportGesture =
  /** A press on a subject, the camera or nothing. `additive` is a shift-press. */
  | { kind: 'picked'; target: { kind: 'entity'; entityId: string } | { kind: 'camera' } | null; additive: boolean }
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
  /** The camera's body was dragged at this time. */
  | { kind: 'cameraMoved'; time: number; x: number; y: number; z: number; pan: number; tilt: number; roll: number };

export interface ViewportHost {
  getState(): ViewportHostState;
  subscribe(listener: (state: ViewportHostState, previous: ViewportHostState) => void): () => void;
  /** The view's playback loop moves the clock and stops it at the end of a shot that does not loop. */
  setClock(patch: { time?: number; playing?: boolean }): void;
  report(gesture: ViewportGesture): void;
}

export function sceneOf(state: Pick<ViewportHostState, 'doc' | 'sceneId'>): Scene | null {
  return state.doc?.scenes.find((scene) => scene.id === state.sceneId) ?? null;
}

export function shotOf(state: Pick<ViewportHostState, 'doc' | 'sceneId' | 'shotId'>): Shot | null {
  return sceneOf(state)?.shots.find((shot) => shot.id === state.shotId) ?? null;
}

export function selectedEntityIds(selection: ViewSelection): string[] {
  if (selection?.kind === 'entity') return [selection.entityId];
  if (selection?.kind === 'entities') return selection.entityIds;
  return [];
}
