// One clean frame of a layout, drawn off screen: what the layout clip is made of, a frame at a time.
// Imports three.js, so only the studio's lazy chunk may import this
// (layout-studio-lazy-boundary.test.ts).
import * as THREE from 'three';

import type { SceneManager } from '@/vendor/blockout/viewport/SceneManager';

import { applyFlatLook, configureRenderer, guardCleanPass, type LayoutLook } from './layout-view-looks';

export interface CleanFrameTarget {
  canvas: HTMLCanvasElement;
  renderer: THREE.WebGLRenderer;
  dispose(): void;
}

/**
 * A renderer on a canvas of its own, off the page. Its drawing buffer is kept after a frame is
 * drawn, so the frame can be read back or handed to an encoder. Device pixel ratio 1: a frame is
 * the size it was asked for on every screen.
 */
export function createCleanFrameTarget(): CleanFrameTarget {
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  return {
    canvas,
    renderer,
    dispose() {
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

export interface CleanFrameRequest {
  /** Seconds from the start of the shot. */
  time: number;
  width: number;
  height: number;
  look: LayoutLook;
}

/**
 * Draws the shot at `time`, through its own camera, into the target, with no editor aid in it: no
 * grid, mark, path, camera body, selection box, gizmo or label. The view is put back as it was. The
 * live view stands down for the moment, since both draw the same scene.
 */
export function renderCleanFrame(view: SceneManager, target: CleanFrameTarget, request: CleanFrameRequest): void {
  const liveWasSuspended = view.suspendLive;
  view.suspendLive = true;
  configureRenderer(target.renderer, request.look);
  const undoLook = request.look === 'flat' ? applyFlatLook({ scene: view.scene, subjects: () => view.subjects() }) : null;
  const undoGuard = guardCleanPass(view.scene);
  try {
    view.renderFrameAt(target.renderer, request.time, request.width, request.height, 'clean', { showLabels: false });
  } finally {
    undoGuard();
    undoLook?.();
    view.suspendLive = liveWasSuspended;
    // The clean pass moved the scene to another moment and look: the live view draws itself again.
    view.requestRender();
  }
}

/** The frame in the target as RGBA bytes, top row last (as WebGL keeps it). */
export function readCleanFrame(target: CleanFrameTarget, width: number, height: number): Uint8Array {
  const pixels = new Uint8Array(width * height * 4);
  const gl = target.renderer.getContext();
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  return pixels;
}
