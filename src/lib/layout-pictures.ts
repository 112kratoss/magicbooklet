import 'server-only';

import sharp from 'sharp';
import * as THREE from 'three';

import { ASPECT_RATIOS } from '@/vendor/blockout/engine/camera';

import { layoutKitId } from './layout-doc';
import type { LayoutDoc, LayoutScene, LayoutShot } from './layout-doc-limits';
import { LETTER_HEIGHT, drawLine, fillBox, write, writingWidth, type Canvas, type Tone } from './layout-picture-letters';
import { drawPicture, type PictureFrame } from './layout-picture-raster';
import { PictureStage } from './layout-picture-stage';
import { MCP_IMAGE_BLOCK_MAX_BYTES, type McpImageContentBlock } from './mcp-preview-image';

/**
 * The pictures an agent's layout tools answer with: a sheet of frames through a shot's camera, one
 * of several shots, or a shot's plan from above. Drawn here, on the server, from the studio's own
 * models in the look its clip has (layout-picture-stage.ts), with what a clip has not: the floor's
 * lines and horizon, the thirds of the frame, and each subject's id.
 *
 * Ids and never labels: an id is what an operation names, and is lowercase letters and digits,
 * where a label is the creator's own words, which are given as text and marked as content.
 *
 * Loaded by one lazy import (`McpToolServices.drawLayoutPictures`), since it brings three.js.
 */

export const LAYOUT_PICTURE_LIMITS = {
  /** Frames of one shot's sheet when no moments are named, and the most that may be named. */
  shotFrames: 6,
  /** Shots a sheet of several shows, two frames each. */
  shots: 12,
  /** No frame is begun once an answer has spent this long drawing. */
  timeMs: 1500,
  /** Names written in one frame. */
  names: 12,
  /** The most lines of what is hidden, and the least hidden that is worth one. */
  seen: 8,
  seenHidden: 0.25,
} as const;

export type LayoutPictureRequest =
  /** Frames across one shot, at these moments or evenly from its start to its end. */
  | { kind: 'shot'; shotId: string; at?: readonly number[] }
  /** One shot's plan. */
  | { kind: 'above'; shotId: string }
  /** The start and the end of each of these shots. */
  | { kind: 'shots'; shotIds: readonly string[] };

/** A labelled subject of which much is behind something else at a moment drawn. */
export interface HiddenSubject {
  shot_id: string;
  entity_id: string;
  at_s: number;
  hidden_percent: number;
  /** What is most in front of it: an entity's id, or 'set'. */
  behind: string;
}

export interface LayoutPictures {
  image: McpImageContentBlock;
  width: number;
  height: number;
  /** The moments drawn, by shot, in the order they stand in the sheet. */
  drawn: { shot_id: string; at_s: number }[];
  /** Shots or moments that were asked for and are not in it. */
  notDrawn: string[];
  hidden: HiddenSubject[];
  /** What the picture is and what is in it, in words. Ids and numbers of ours alone. */
  words: string;
}

const PAPER: Tone = [24, 26, 31];
const INK: Tone = [255, 255, 255];
const PLATE: Tone = [16, 18, 22];
const PAD = 6;
const CAPTION = 20;
/** Metres: what hangs above this in a set is taken off a plan. A person's head stays, a ceiling goes. */
const PLAN_CUT_M = 2.2;

const WHAT_IT_IS =
  "Drawn on the server from the studio's own models, in the plain look the exported clip has, with a floor grid (1 m), thirds and entity ids added. It is not the clip. The set's light and fog show in neither.";

const seconds = (time: number): number => Math.round(time * 100) / 100 || 0;

const blank = (width: number, height: number): Canvas => {
  const canvas = { width, height, rgb: new Uint8Array(width * height * 3) };
  fillBox(canvas, 0, 0, width, height, PAPER);
  return canvas;
};

function paste(sheet: Canvas, frame: Canvas, left: number, top: number): void {
  for (let row = 0; row < frame.height; row++) {
    sheet.rgb.set(frame.rgb.subarray(row * frame.width * 3, (row + 1) * frame.width * 3), ((top + row) * sheet.width + left) * 3);
  }
}

function findShot(doc: LayoutDoc, shotId: string): { scene: LayoutScene; shot: LayoutShot } {
  for (const scene of doc.scenes) {
    const shot = scene.shots.find((candidate) => candidate.id === shotId);
    if (shot) return { scene, shot };
  }
  throw new Error('The layout has no such shot.');
}

/** A frame of the shot's shape, its longer side this many pixels, and less for one that is nearly square. */
function sizeOf(shot: LayoutShot, longest: number): { width: number; height: number } {
  const aspect = ASPECT_RATIOS[shot.aspect];
  const wide = longest * (aspect < 1 ? aspect : aspect < 1.5 ? 0.8 : 1);
  return { width: Math.round(wide), height: Math.round(wide / aspect) };
}

const labelled = (scene: LayoutScene): string[] => scene.entities.filter((entity) => entity.label).map((entity) => entity.id);

/** Puts a name on a plate where there is room for it: at its place, or a line or a few below. */
function writeName(canvas: Canvas, name: string, middle: number, top: number, taken: { left: number; top: number; right: number; bottom: number }[]): boolean {
  const width = writingWidth(name, 1) + 4;
  const height = LETTER_HEIGHT + 4;
  const left = Math.round(Math.min(canvas.width - width - 1, Math.max(1, middle - width / 2)));
  for (let line = 0; line < 5; line++) {
    const y = Math.round(Math.min(canvas.height - height - 1, Math.max(1, top - height - 1 + line * (height + 1))));
    const plate = { left, top: y, right: left + width, bottom: y + height };
    if (taken.some((other) => plate.left < other.right && other.left < plate.right && plate.top < other.bottom && other.top < plate.bottom)) continue;
    taken.push(plate);
    fillBox(canvas, left, y, width, height, PLATE, 0.78);
    write(canvas, name, left + 2, y + 2, INK);
    return true;
  }
  return false;
}

/** The aids over one frame: the thirds, and the id of each subject that can be seen in it. */
function dress(frame: PictureFrame, scene: LayoutScene): void {
  const { width, height, subjects } = frame;
  for (const share of [1 / 3, 2 / 3]) {
    fillBox(frame, width * share, 0, 1, height, INK, 0.3);
    fillBox(frame, 0, height * share, width, 1, INK, 0.3);
  }
  const kit = layoutKitId(scene.id);
  const first = new Set(labelled(scene));
  const taken: { left: number; top: number; right: number; bottom: number }[] = [];
  // Those with a label are the ones the shot is about, and the larger the more: they are named first.
  [...subjects]
    .filter(([id, { hidden }]) => id !== kit && hidden < 0.97)
    .sort(([a, one], [b, other]) => Number(first.has(b)) - Number(first.has(a)) || other.covers - one.covers)
    .slice(0, LAYOUT_PICTURE_LIMITS.names)
    .forEach(([id, { box }]) => writeName(frame, id, ((box.left + box.right) / 2) * width, box.top * height, taken));
}

function hiddenIn(frame: PictureFrame, scene: LayoutScene, shotId: string, time: number): HiddenSubject[] {
  const kit = layoutKitId(scene.id);
  return labelled(scene).flatMap((id) => {
    const seen = frame.subjects.get(id);
    if (!seen || seen.hidden < LAYOUT_PICTURE_LIMITS.seenHidden) return [];
    const by = seen.hiddenBy[0]!.id;
    return [{ shot_id: shotId, entity_id: id, at_s: seconds(time), hidden_percent: Math.round(seen.hidden * 100), behind: by === kit ? 'set' : by }];
  });
}

/** Of each subject in each shot, the moment it is hidden the most, the worst first. */
function worstOf(hidden: readonly HiddenSubject[]): HiddenSubject[] {
  const worst = new Map<string, HiddenSubject>();
  for (const one of hidden) {
    const key = `${one.shot_id} ${one.entity_id}`;
    if (!worst.has(key) || worst.get(key)!.hidden_percent < one.hidden_percent) worst.set(key, one);
  }
  return [...worst.values()].sort((a, b) => b.hidden_percent - a.hidden_percent).slice(0, LAYOUT_PICTURE_LIMITS.seen);
}

type Taken = { frame: PictureFrame; caption: string };

/** Frames in rows on one sheet, each under its caption. They need not be of one shape. */
function sheetOf(frames: readonly Taken[], columns: number): Canvas {
  const rows: Taken[][] = [];
  for (let first = 0; first < frames.length; first += columns) rows.push(frames.slice(first, first + columns));
  const cell = Math.max(...frames.map(({ frame }) => frame.width));
  const heights = rows.map((row) => Math.max(...row.map(({ frame }) => frame.height)) + CAPTION + PAD);
  const sheet = blank(Math.min(columns, frames.length) * (cell + PAD) + PAD, heights.reduce((sum, height) => sum + height, PAD));
  let top = PAD;
  rows.forEach((row, index) => {
    row.forEach(({ frame, caption }, column) => {
      const left = PAD + column * (cell + PAD);
      write(sheet, caption, left, top + 2, INK, writingWidth(caption, 2) <= cell ? 2 : 1);
      paste(sheet, frame, left, top + CAPTION);
    });
    top += heights[index]!;
  });
  return sheet;
}

async function encode({ width, height, rgb }: Canvas): Promise<McpImageContentBlock> {
  for (const colours of [256, 64, 16]) {
    const png = await sharp(rgb, { raw: { width, height, channels: 3 } }).png({ palette: true, colours, dither: 0 }).toBuffer();
    if (png.byteLength <= MCP_IMAGE_BLOCK_MAX_BYTES) return { type: 'image', data: png.toString('base64'), mimeType: 'image/png' };
  }
  throw new Error('The picture is larger than an answer may hold.');
}

/* ----------------------------------- the plan ----------------------------------- */

const PATH_SAMPLES = 40;
const WEDGE: Tone = [214, 120, 20];

const toneOf = (colour: string | undefined): Tone => {
  const { r, g, b } = new THREE.Color(colour ?? '#5a5f68').convertLinearToSRGB();
  // Darkened, so a path in a pale colour is seen on the pale floor.
  return [r * 190, g * 190, b * 190];
};

/** The scene from straight above as the shot starts, with where everyone goes and what the camera takes in. */
function planOf(scene: LayoutScene, shot: LayoutShot): { canvas: Canvas; metres: number } {
  const stage = new PictureStage(scene, shot);
  const kit = layoutKitId(scene.id);
  const actors = stage.subjects.filter(({ id }) => id !== kit);
  const times = Array.from({ length: PATH_SAMPLES + 1 }, (_, index) => (index / PATH_SAMPLES) * shot.duration);
  const paths = new Map<string, THREE.Vector3[]>(actors.map(({ id }) => [id, []]));
  const cameraPath: { at: THREE.Vector3; left: THREE.Vector3; right: THREE.Vector3 }[] = [];
  for (const time of times) {
    stage.poseAt(time);
    for (const { id, root } of actors) paths.get(id)!.push(root.position.clone());
    const { camera } = stage;
    const across = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
    const edge = (side: number) => new THREE.Vector3(side * across, 0, -1).applyEuler(camera.rotation).setY(0).normalize();
    cameraPath.push({ at: camera.position.clone(), left: edge(-1), right: edge(1) });
  }

  // What the plan must hold: the camera, and the subjects the shot is about, or all where none has a label.
  const about = new Set(labelled(scene));
  const bounds = new THREE.Box3();
  for (const { at } of cameraPath) bounds.expandByPoint(at);
  stage.poseAt(0);
  for (const { id, root } of actors) {
    if (about.size > 0 && !about.has(id)) continue;
    for (const point of paths.get(id)!) bounds.expandByPoint(point);
    bounds.union(new THREE.Box3().setFromObject(root));
  }
  bounds.expandByScalar(1.5);
  const middle = bounds.getCenter(new THREE.Vector3());
  const need = bounds.getSize(new THREE.Vector3());
  const aspect = Math.min(1.8, Math.max(0.7, need.x / need.z));
  const metresWide = Math.max(8, need.x, need.z * aspect);
  const width = aspect >= 1 ? 900 : Math.round(900 * aspect);
  const height = Math.round(width / aspect);
  const metresHigh = metresWide / aspect;
  const eye = new THREE.OrthographicCamera(-metresWide / 2, metresWide / 2, metresHigh / 2, -metresHigh / 2, 0.1, 5000);
  eye.position.set(middle.x, Math.max(200, bounds.max.y + 50), middle.z);
  // Straight down, with -z up the page and +x to the right.
  eye.rotation.set(-Math.PI / 2, 0, 0);
  const canvas = drawPicture({ scene: stage.scene, subjects: stage.subjects, camera: eye, width, height, floor: true, cutAbove: { height: PLAN_CUT_M, ids: new Set([kit]) } });
  const onPage = ({ x, z }: { x: number; z: number }): [number, number] => [((x - middle.x) / metresWide + 0.5) * width, ((z - middle.z) / metresHigh + 0.5) * height];

  const trace = (points: readonly THREE.Vector3[], tone: Tone): void => {
    const last = points.at(-1)!;
    if (points.every((point) => point.distanceTo(points[0]!) < 0.05)) return;
    points.slice(1).forEach((point, index) => drawLine(canvas, onPage(points[index]!), onPage(point), tone, 2));
    // Where it ends, a square: the subject itself stands at the start.
    const [x, y] = onPage(last);
    fillBox(canvas, x - 4, y - 4, 8, 8, tone);
  };
  for (const { id } of actors) trace(paths.get(id)!, toneOf(scene.entities.find((entity) => entity.id === id)?.label?.color));

  const reach = Math.max(metresWide, metresHigh) * 2;
  const looks = (view: (typeof cameraPath)[number], opacity: number): void => {
    for (const side of [view.left, view.right]) drawLine(canvas, onPage(view.at), onPage(view.at.clone().addScaledVector(side, reach)), WEDGE, 2, opacity);
  };
  looks(cameraPath[0]!, 0.9);
  const [begins, ends] = [cameraPath[0]!, cameraPath.at(-1)!];
  if (begins.at.distanceTo(ends.at) > 0.05 || begins.left.distanceTo(ends.left) > 0.02) looks(ends, 0.35);
  trace(cameraPath.map(({ at }) => at), WEDGE);
  const [cx, cy] = onPage(begins.at);
  fillBox(canvas, cx - 6, cy - 6, 12, 12, WEDGE);

  const taken: { left: number; top: number; right: number; bottom: number }[] = [];
  writeName(canvas, 'camera', cx, cy - 8, taken);
  stage.poseAt(0);
  for (const { id, root } of actors) {
    const [x, y] = onPage(paths.get(id)![0]!);
    // From above a person is a dot: a stroke says which way each thing faces (heading 0 is -z).
    const long = 18 + (0.5 * width) / metresWide;
    drawLine(canvas, [x, y], [x - Math.sin(root.rotation.y) * long, y - Math.cos(root.rotation.y) * long], PLATE, 2);
    if (x >= 0 && x <= width && y >= 0 && y <= height) writeName(canvas, id, x, y - 8, taken);
  }
  // A length to measure by, in the corner.
  const metres = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].filter((length) => length <= metresWide / 4).at(-1) ?? 1;
  const long = Math.round((metres / metresWide) * width);
  fillBox(canvas, 10, height - 14, long, 4, PLATE);
  write(canvas, `${metres} m`, 10, height - 32, PLATE, 2);
  return { canvas, metres };
}

/* ---------------------------------- the answer ---------------------------------- */

const list = (items: readonly (string | number)[]): string => items.join(', ');

const hiddenWords = (hidden: readonly HiddenSubject[]): string =>
  hidden.length === 0
    ? ''
    : `SEEN: ${hidden.map((one) => `${one.entity_id} is ${one.hidden_percent}% hidden by ${one.behind === 'set' ? 'the set' : one.behind} at ${one.at_s} s in ${one.shot_id}`).join('; ')}.`;

/** Draws what is asked for. Throws where nothing can be drawn: whoever asked says there is no picture. */
export async function drawLayoutPictures(doc: LayoutDoc, request: LayoutPictureRequest, now: () => number = () => performance.now()): Promise<LayoutPictures> {
  if (request.kind === 'above') {
    const { scene, shot } = findShot(doc, request.shotId);
    const { canvas, metres } = planOf(scene, shot);
    return {
      image: await encode(canvas),
      width: canvas.width,
      height: canvas.height,
      drawn: [{ shot_id: shot.id, at_s: 0 }],
      notDrawn: [],
      hidden: [],
      words: `PICTURE: shot ${shot.id} from straight above, as it starts: -z is up the page and +x to the right. The short black stroke on a subject is the way it faces; a line is where it goes, ending in a square. Orange is the camera, its path and the edges of what it takes in, fainter at the shot's end. The bar is ${metres} m. A ceiling is left off. ${WHAT_IT_IS}`,
    };
  }

  const began = now();
  const several = request.kind === 'shots';
  const shotIds = several ? request.shotIds.slice(0, LAYOUT_PICTURE_LIMITS.shots) : [request.shotId];
  const notDrawn = several ? request.shotIds.slice(LAYOUT_PICTURE_LIMITS.shots).map((id) => id) : [];
  const frames: Taken[] = [];
  const drawn: LayoutPictures['drawn'] = [];
  const hidden: HiddenSubject[] = [];
  let tall = true;
  for (const shotId of shotIds) {
    const { scene, shot } = findShot(doc, shotId);
    const times = several
      ? [0, shot.duration]
      : (request.at ?? Array.from({ length: LAYOUT_PICTURE_LIMITS.shotFrames }, (_, index) => (index / (LAYOUT_PICTURE_LIMITS.shotFrames - 1)) * shot.duration));
    const size = sizeOf(shot, several ? 300 : 400);
    tall &&= size.height > size.width;
    let stage: PictureStage | null = null;
    for (const time of times) {
      if (frames.length > 0 && now() - began >= LAYOUT_PICTURE_LIMITS.timeMs) {
        notDrawn.push(`${shotId} at ${seconds(time)} s`);
        continue;
      }
      stage ??= new PictureStage(scene, shot);
      // Other calls this server is answering get their turn between two frames.
      await new Promise((resolve) => setImmediate(resolve));
      const frame = stage.frameAt(time, { ...size, floor: true });
      hidden.push(...hiddenIn(frame, scene, shotId, time));
      dress(frame, scene);
      frames.push({ frame, caption: `${shotId} ${seconds(time)} s` });
      drawn.push({ shot_id: shotId, at_s: seconds(time) });
    }
  }
  const sheet = sheetOf(frames, several ? (shotIds.length === 1 ? 2 : tall ? 6 : 4) : tall ? 6 : 3);
  const worst = worstOf(hidden);
  const which = several
    ? `the start and the end of ${shotIds.length === 1 ? 'shot' : 'shots'} ${list([...new Set(drawn.map((one) => one.shot_id))])}`
    : `shot ${request.shotId} at ${list(drawn.map((one) => one.at_s))} s`;
  return {
    image: await encode(sheet),
    width: sheet.width,
    height: sheet.height,
    drawn,
    notDrawn,
    hidden: worst,
    words: [
      `PICTURE: ${which}, through the shot's camera. ${WHAT_IT_IS}`,
      hiddenWords(worst),
      notDrawn.length ? `Not in the picture: ${list(notDrawn)}.` : '',
    ].filter(Boolean).join('\n'),
  };
}
