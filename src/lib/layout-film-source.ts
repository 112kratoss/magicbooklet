// A film drawn as if it were one long shot: a clean-frame source (layout-view-host.ts) whose time is
// the film's own. Whoever draws a shot's clip draws a film's the same way, frame by frame, and each
// frame is what layout-film-frames.ts says it is: one shot at a moment, or two laid over each other,
// or one with some black over it. No three.js: the pictures come from the 3D view's own source.
import type { LayoutDoc } from './layout-doc-limits';
import { layoutFilmFrames, layoutShotById, type LayoutFilmPlan } from './layout-film-frames';
import type { LayoutExportPlan } from './layout-export-plan';
import { LAYOUT_CLIP_BITRATE, layoutClipSize } from './layout-export-plan';
import type { LayoutCleanFrameSource } from './layout-view-host';

export interface LayoutFilmSource extends LayoutCleanFrameSource {
  plan: LayoutFilmPlan;
  /** Gives the view back to the studio. Always called, however the drawing ended. */
  release(): void;
}

/** What a film's clip will be, as a shot's is planned: its size, its frames, its length. */
export function planLayoutFilmExport(film: LayoutFilmPlan): LayoutExportPlan {
  return {
    ...layoutClipSize(film.aspect),
    fps: film.fps,
    frameCount: film.frameCount,
    durationS: film.durationS,
    // A film ends on its last frame: with a fade that is black, and there is no moment after it.
    endTime: (film.frameCount - 1) / film.fps,
    aspect: film.aspect,
    bitrate: LAYOUT_CLIP_BITRATE,
  };
}

/** Null where the layout has no such film, or the browser gives no canvas to put two pictures together on. */
export function createLayoutFilmSource(
  source: LayoutCleanFrameSource,
  doc: LayoutDoc,
  filmId: string,
  makeCanvas: () => HTMLCanvasElement = () => document.createElement('canvas'),
): LayoutFilmSource | null {
  const film = layoutFilmFrames(doc, filmId);
  if (!film) return null;
  const { plan, frames } = film;
  const canvas = makeCanvas();
  const context = canvas.getContext('2d');
  if (!context) return null;
  /** The first of a dissolve's two pictures, held while the second is drawn. */
  let held: { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } | null = null;
  let before: string | null = null;

  const picture = (shotId: string, time: number, width: number, height: number): void => {
    if (before !== shotId) {
      const at = layoutShotById(doc, shotId);
      if (!at || !source.showShot({ sceneId: at.scene.id, shotId })) throw new Error(`the view has no shot "${shotId}" to draw`);
      before = shotId;
    }
    source.draw(time, width, height);
  };
  const sized = (target: HTMLCanvasElement, width: number, height: number): void => {
    if (target.width !== width) target.width = width;
    if (target.height !== height) target.height = height;
  };
  const lay = (from: CanvasImageSource, share: number, width: number, height: number): void => {
    context.globalAlpha = share;
    context.drawImage(from, 0, 0, width, height);
    context.globalAlpha = 1;
  };

  return {
    canvas,
    plan,
    draw(time, width, height) {
      sized(canvas, width, height);
      const frame = frames[Math.min(Math.max(0, Math.round(time * plan.fps)), frames.length - 1)]!;
      const { mix } = frame;
      if (mix?.kind === 'shot') {
        if (!held) {
          const second = makeCanvas();
          const its = second.getContext('2d');
          if (!its) throw new Error('no canvas for a dissolve');
          held = { canvas: second, context: its };
        }
        sized(held.canvas, width, height);
        // The one the view already shows goes first. Two shots of two scenes would otherwise have
        // each scene built again for every frame of the dissolve, and this halves that.
        const incomingFirst = before === mix.shotId;
        const pictures = [frame, mix] as const;
        const [first, second] = incomingFirst ? [pictures[1], pictures[0]] : pictures;
        picture(first.shotId, first.time, width, height);
        held.context.drawImage(source.canvas, 0, 0, width, height);
        picture(second.shotId, second.time, width, height);
        lay(incomingFirst ? source.canvas : held.canvas, 1, width, height);
        lay(incomingFirst ? held.canvas : source.canvas, mix.share, width, height);
        return;
      }
      picture(frame.shotId, frame.time, width, height);
      lay(source.canvas, 1, width, height);
      if (mix) {
        context.globalAlpha = mix.share;
        context.fillStyle = '#000';
        context.fillRect(0, 0, width, height);
        context.globalAlpha = 1;
      }
    },
    showShot: () => false,
    release() {
      before = null;
      source.showShot(null);
    },
  };
}
