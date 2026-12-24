// What the E2E spec holds the layout studio's 3D view by. A 3D canvas tells a test nothing through
// the DOM, so the spec asks this handle what was built and drawn.
//
// It is attached by LayoutViewport.tsx inside a branch that a production build drops
// (`process.env.NODE_ENV !== 'production'`), and only when the E2E flag is on, so neither this file
// nor the global it sets exists in a production build. layout-studio-test-handle.test.ts holds the
// gate. Imports three.js through the stills module: only the studio's lazy chunk may import this.
import type { SceneManager, ViewBuildCounts } from '@/vendor/blockout/viewport/SceneManager';

import type { LayoutStudioController } from './layout-studio-controller';
import type { LayoutStudioState, LayoutStudioStore } from './layout-studio-store';
import type { ViewportGesture } from './layout-view-host';
import type { LayoutLook } from './layout-view-looks';
import { readCleanFrame, renderCleanFrame, type CleanFrameTarget } from './layout-view-stills';

export const LAYOUT_STUDIO_TEST_GLOBAL = '__layoutStudioTest';

export interface CleanFrameReport {
  sha256: string;
  /** How many different colours the frame holds, counted on a sample: 1 means nothing was drawn. */
  colours: number;
  /** The mean of every channel of every pixel, 0 to 255. */
  mean: number;
  /** The frame as a PNG data URL, for a screenshot of what would be exported. */
  png: string;
}

export interface LayoutStudioTestHandle {
  state(): LayoutStudioState;
  setState(patch: Partial<LayoutStudioState>): void;
  counts(): ViewBuildCounts;
  /** The view has stopped drawing: nothing asked for, nothing gliding. What a spec waits for before it counts frames. */
  atRest(): boolean;
  /** Live WebGL contexts the studio holds: the view's, and the clean-frame target's once used. */
  contexts(): number;
  rendererSettings(): { view: RendererFacts; cleanFrame: RendererFacts | null };
  cleanFrame(request: { time: number; width: number; height: number; look: LayoutLook }): Promise<CleanFrameReport>;
  /** Mean absolute difference, 0 to 255, between two clean frames of one size. */
  cleanFrameDifference(
    a: { time: number; look: LayoutLook },
    b: { time: number; look: LayoutLook },
    size: { width: number; height: number },
  ): number;
  /** Runs the view's drop-to-the-ground ray under the selection: upstream issue 8 threw here. */
  snapSelectionToGround(): void;
  /** Where the view has a subject now, on the ground and on the page, and whether the gizmo is on it. */
  /**
   * `page` is where its feet are drawn and `body` a metre above them, in the view that is up:
   * the free view, or the shot's own picture (letterboxed) when the studio looks through it.
   */
  subject(id: string): { x: number; z: number; page: { x: number; y: number }; body: { x: number; y: number }; gizmo: boolean } | null;
  /** The gestures the view has reported that would change the document. */
  gestures(): ViewportGesture[];
  /** Hands the controller a gesture as the view would after a drag or a press the spec cannot aim. */
  gesture(gesture: Exclude<ViewportGesture, { kind: 'picked' }>): void;
}

interface RendererFacts {
  shadows: boolean;
  shadowMapType: number;
  toneMapping: number;
  toneMappingExposure: number;
  outputColorSpace: string;
}

function factsOf(renderer: SceneManager['renderer']): RendererFacts {
  return {
    shadows: renderer.shadowMap.enabled,
    shadowMapType: renderer.shadowMap.type,
    toneMapping: renderer.toneMapping,
    toneMappingExposure: renderer.toneMappingExposure,
    outputColorSpace: renderer.outputColorSpace,
  };
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function createLayoutStudioTestHandle(
  view: SceneManager,
  store: LayoutStudioStore,
  reported: readonly ViewportGesture[],
  controller: Pick<LayoutStudioController, 'gesture'>,
  /** The view's one clean-frame target, made when first asked for: Deliver and the export draw into the same one. */
  targets: { get(): CleanFrameTarget; made(): boolean },
): LayoutStudioTestHandle {
  const cleanTarget = targets.get;
  const draw = (request: { time: number; width: number; height: number; look: LayoutLook }): Uint8Array => {
    renderCleanFrame(view, cleanTarget(), request);
    return readCleanFrame(cleanTarget(), request.width, request.height);
  };
  return {
    state: () => store.getState(),
    setState: (patch) => store.setState(patch),
    counts: () => ({ ...view.counts }),
    atRest: () => view.atRest,
    contexts: () => 1 + (targets.made() ? 1 : 0),
    rendererSettings: () => ({ view: factsOf(view.renderer), cleanFrame: targets.made() ? factsOf(cleanTarget().renderer) : null }),
    async cleanFrame(request) {
      const pixels = draw(request);
      const seen = new Set<number>();
      let sum = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        sum += pixels[index] + pixels[index + 1] + pixels[index + 2];
        if (index % 64 === 0) seen.add((pixels[index] << 16) | (pixels[index + 1] << 8) | pixels[index + 2]);
      }
      return {
        sha256: await sha256Hex(pixels),
        colours: seen.size,
        mean: sum / ((pixels.length / 4) * 3),
        png: cleanTarget().canvas.toDataURL('image/png'),
      };
    },
    cleanFrameDifference(a, b, size) {
      const first = draw({ ...a, ...size });
      const second = draw({ ...b, ...size });
      let total = 0;
      for (let index = 0; index < first.length; index++) total += Math.abs(first[index] - second[index]);
      return total / first.length;
    },
    snapSelectionToGround: () => view.snapSelectionToGround(),
    subject(id) {
      // Private to the view: read here alone, so the vendored class need not open them.
      const root = view['visuals'].get(id)?.root;
      if (!root) return null;
      const canvas = view.renderer.domElement.getBoundingClientRect();
      const through = store.getState().lookThrough;
      const camera = through ? view['shotCam'] : view['freeCam'];
      // The shot's picture is drawn letterboxed in the middle of the canvas.
      let box = { left: canvas.left, top: canvas.top, width: canvas.width, height: canvas.height };
      if (through) {
        const aspect = camera.aspect;
        let width = canvas.width;
        let height = canvas.width / aspect;
        if (height > canvas.height) {
          height = canvas.height;
          width = canvas.height * aspect;
        }
        box = { left: canvas.left + (canvas.width - width) / 2, top: canvas.top + (canvas.height - height) / 2, width, height };
      }
      const drawn = (lift: number) => {
        const seen = root.position.clone().setY(root.position.y + lift).project(camera);
        return { x: box.left + ((seen.x + 1) / 2) * box.width, y: box.top + ((1 - seen.y) / 2) * box.height };
      };
      return {
        x: root.position.x,
        z: root.position.z,
        page: drawn(0),
        body: drawn(1),
        gizmo: view['transform'].object === root,
      };
    },
    gestures: () => reported.map((gesture) => ({ ...gesture })),
    gesture: (gesture) => controller.gesture(gesture),
  };
}
