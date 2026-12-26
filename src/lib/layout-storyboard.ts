// A film on one sheet: a frame of every cut with its number, when it is on screen, its shot, its
// lens and who is in it. The words and the places are worked out from the document alone; the
// pictures come from the 3D view's clean-frame source, as a clip's do. No React.
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';

import type { LayoutDoc } from './layout-doc-limits';
import { layoutClipSize, type LayoutExportPlan } from './layout-export-plan';
import { layoutFilmFrames, layoutShotById } from './layout-film-frames';
import { buildLayoutFilmReport, type LayoutFilmCutReport } from './layout-film-report';
import type { LayoutCleanFrameSource } from './layout-view-host';

export interface LayoutStoryboardCell {
  number: number;
  sceneId: string;
  shotId: string;
  /** The moment of the shot its picture is of. */
  time: number;
  /** "1 · 1A" */
  title: string;
  /** "0 to 2.5 s · 35 mm" */
  when: string;
  /** Who is in it, and how it comes in and plays where that is not plain. */
  what: string;
}

export interface LayoutStoryboard {
  title: string;
  /** "8 cuts · 7.25 s · 16:9" */
  line: string;
  aspect: LayoutExportPlan['aspect'];
  cells: LayoutStoryboardCell[];
}

const seconds = (value: number): string => `${Math.round(value * 100) / 100}`;

function whatOf(cut: LayoutFilmCutReport): string {
  const { speed } = cut;
  return [
    cut.shows.slice(0, 3).map((seen) => seen.label).join(', '),
    cut.in.kind === 'cut' ? '' : `${cut.in.kind === 'fade' ? 'fades in' : 'dissolves in'} over ${seconds(cut.in.s)} s`,
    !speed ? '' : speed.slowest < 1 ? `slows to ${speed.slowest}×` : `speeds to ${speed.fastest}×`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Null where the layout has no such film. */
export function layoutStoryboard(doc: LayoutDoc, filmId: string): LayoutStoryboard | null {
  const film = layoutFilmFrames(doc, filmId);
  const report = buildLayoutFilmReport(doc, filmId);
  if (!film || !report) return null;
  const evaluators = new Map<string, ShotEvaluator>();
  const lensOf = (shotId: string, at: number): number => {
    const { scene, shot } = layoutShotById(doc, shotId)!;
    let evaluator = evaluators.get(shotId);
    if (!evaluator) evaluators.set(shotId, (evaluator = new ShotEvaluator(scene, shot)));
    return Math.round(evaluator.evaluate(at).camera.focalLength);
  };
  const cells = film.plan.cuts.map((placed, index): LayoutStoryboardCell => {
    const cut = report.cuts[index]!;
    const middle = placed.startFrame + Math.floor(placed.frameCount / 2);
    // The frame nearest its middle that is this cut's alone: not half of a dissolve, nor half black.
    let best = middle;
    let away = Infinity;
    for (let frame = placed.startFrame; frame < placed.startFrame + placed.frameCount; frame++) {
      const candidate = film.frames[frame];
      if (!candidate || candidate.mix || candidate.shotId !== placed.shotId || Math.abs(frame - middle) >= away) continue;
      best = frame;
      away = Math.abs(frame - middle);
    }
    const shown = film.frames[Math.min(best, film.frames.length - 1)]!;
    // A cut that is all transition is drawn at its own middle.
    const time = shown.shotId === placed.shotId ? shown.time : (cut.fromS + cut.toS) / 2;
    const [first, last] = [lensOf(placed.shotId, cut.fromS), lensOf(placed.shotId, cut.toS)];
    return {
      number: placed.number,
      sceneId: placed.sceneId,
      shotId: placed.shotId,
      time,
      title: `${placed.number} · ${cut.shotName}`,
      when: `${seconds(cut.startS)} to ${seconds(cut.startS + cut.lengthS)} s · ${first === last ? first : `${first} to ${last}`} mm`,
      what: whatOf(cut),
    };
  });
  return {
    title: report.name,
    line: `${cells.length === 1 ? '1 cut' : `${cells.length} cuts`} · ${seconds(report.durationS)} s · ${report.aspect}`,
    aspect: film.plan.aspect,
    cells,
  };
}

/* -------------------------------------------- the sheet -------------------------------------------- */

/** A cell's picture fits in this; a tall one is as tall and narrower, and its words keep a width they can be read at. */
const PICTURE = { width: 480, height: 360, leastCell: 240 };
const GAP = 24;
const HEAD = 84;
const WORDS = 76;

export interface LayoutStoryboardSheet {
  width: number;
  height: number;
  cell: { width: number; height: number };
  picture: { width: number; height: number };
  /** The top left corner of each cell, in the film's order. */
  places: { x: number; y: number }[];
}

export function layoutStoryboardSheet(board: Pick<LayoutStoryboard, 'aspect' | 'cells'>): LayoutStoryboardSheet {
  const clip = layoutClipSize(board.aspect);
  const scale = Math.min(PICTURE.width / clip.width, PICTURE.height / clip.height);
  const picture = { width: Math.round(clip.width * scale), height: Math.round(clip.height * scale) };
  const cell = { width: Math.max(PICTURE.leastCell, picture.width), height: picture.height + WORDS };
  const count = board.cells.length;
  const columns = Math.min(count, clip.width >= clip.height ? 4 : 6);
  const rows = Math.ceil(count / columns);
  return {
    // Two cells wide at least, so the film's name has room.
    width: GAP + Math.max(2, columns) * (cell.width + GAP),
    height: HEAD + rows * (cell.height + GAP),
    cell,
    picture,
    places: board.cells.map((_, index) => ({ x: GAP + (index % columns) * (cell.width + GAP), y: HEAD + Math.floor(index / columns) * (cell.height + GAP) })),
  };
}

function fitted(context: CanvasRenderingContext2D, text: string, most: number): string {
  if (context.measureText(text).width <= most) return text;
  // By what a reader calls a letter: a name cut inside one shows a box, or another word.
  const letters = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map(({ segment }) => segment);
  while (letters.length > 1 && context.measureText(`${letters.join('')}…`).width > most) letters.pop();
  return `${letters.join('').trimEnd()}…`;
}

/**
 * Draws the sheet, all of it in one turn of the page, and leaves the view on the studio's own shot.
 * Null where the browser gives no canvas.
 */
export function drawLayoutStoryboard(
  board: LayoutStoryboard,
  source: LayoutCleanFrameSource,
  { font = 'system-ui, sans-serif', makeCanvas = () => document.createElement('canvas') }: { font?: string; makeCanvas?: () => HTMLCanvasElement } = {},
): HTMLCanvasElement | null {
  const sheet = layoutStoryboardSheet(board);
  const canvas = makeCanvas();
  canvas.width = sheet.width;
  canvas.height = sheet.height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.imageSmoothingQuality = 'high';
  const say = (text: string, x: number, y: number, most: number, look: string, colour: string): void => {
    context.font = `${look} ${font}`;
    context.fillStyle = colour;
    context.fillText(fitted(context, text, most), x, y);
  };
  // Paper: it is printed as often as it is looked at.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, sheet.width, sheet.height);
  say(board.title, GAP, 40, sheet.width - 2 * GAP, '600 26px', '#111111');
  say(board.line, GAP, 64, sheet.width - 2 * GAP, '400 15px', '#555555');
  const clip = layoutClipSize(board.aspect);
  try {
    // Scene by scene, then shot by shot: the view builds a scene anew each time it is given another.
    const order = board.cells.map((cell, index) => ({ cell, at: sheet.places[index]!, key: `${cell.sceneId}/${cell.shotId}` })).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    for (const { cell, at: { x, y } } of order) {
      if (!source.showShot({ sceneId: cell.sceneId, shotId: cell.shotId })) throw new Error(`the view has no shot "${cell.shotId}" to draw`);
      source.draw(cell.time, clip.width, clip.height);
      context.drawImage(source.canvas, x, y, sheet.picture.width, sheet.picture.height);
      const under = y + sheet.picture.height;
      say(cell.title, x, under + 22, sheet.cell.width, '600 16px', '#111111');
      say(cell.when, x, under + 43, sheet.cell.width, '400 14px', '#333333');
      say(cell.what, x, under + 62, sheet.cell.width, '400 13px', '#666666');
    }
  } finally {
    source.showShot(null);
  }
  return canvas;
}
