import 'server-only';

import * as THREE from 'three';

import { ASPECT_RATIOS } from '@/vendor/blockout/engine/camera';

import sharp from './image-decoder';
import { layoutKitId } from './layout-doc';
import type { LayoutDoc, LayoutScene, LayoutShot } from './layout-doc-limits';
import { pictureEffectWords, planEffectWords } from './layout-effects-picture';
import { layoutEntityBox } from './layout-entity-size';
import { isInThePicture, subjectsAShotIsAbout } from './layout-hidden';
import { layoutFilmById, layoutFilmFrame, planLayoutFilm } from './layout-film-frames';
import { LETTER_HEIGHT, LETTER_WIDTH, drawLine, fillBox, write, writingWidth, type Canvas, type Tone } from './layout-picture-letters';
import { PictureOverBudget, drawPicture, type PictureFrame } from './layout-picture-raster';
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
  /**
   * What drawing may cost, in samples visited (`PictureFrame.work`): about 150,000 of them are a
   * millisecond here, and half that on a slow server. One frame and one plan hold this process
   * without a break, so each has a limit; and an answer has one for all its frames together, which
   * leaves off the frames that would pass it. Work and not time: what other calls are doing takes
   * nothing from a picture, and the same layout gives the same one every time.
   */
  frameWork: 20_000_000,
  planWork: 40_000_000,
  work: 150_000_000,
  /**
   * What of `planWork` may go to posing everyone along the paths, and what a pose costs in the same
   * samples: so much a subject, and so much more for each mark it has in the shot. As measured, or
   * a little over. It gives way to other calls every so many moments.
   */
  poseWork: 10_000_000,
  poseSubjectWork: 100,
  poseMarkWork: 2,
  posesATurn: 50,
  /** What moving one sculpted head costs in a frame, in the same samples: a body's joints cost next to nothing. */
  headWork: 25_000,
  /** Names written in one frame. */
  names: 12,
  /** The most lines of what is hidden, and the least hidden that is worth one. */
  seen: 8,
  seenHidden: 0.25,
  /** Hidden this much, a subject is lost to sight, and said to be whoever it is. */
  lost: 0.97,
  /** Seconds between two points of a path on a plan, beside its marks. */
  pathStepS: 0.2,
  /** Seconds a mark must be from the moments a path already goes through to have one of its own. */
  pathGapS: 0.04,
} as const;

/** `about`: subjects named by whoever asks, which count as the ones a shot is about, beside those with a label. */
export type LayoutPictureRequest =
  /** Frames across one shot, at these moments or evenly from its start to its end. */
  | { kind: 'shot'; shotId: string; at?: readonly number[]; about?: readonly string[] }
  /** One shot's plan. */
  | { kind: 'above'; shotId: string; about?: readonly string[] }
  /** The start and the end of each of these shots. */
  | { kind: 'shots'; shotIds: readonly string[] }
  /** Frames across a film, at these moments of it or evenly from its start to its end, each through the shot that is on screen then. */
  | { kind: 'film'; filmId: string; at?: readonly number[] };

/** A subject of which much is behind something else at a moment drawn. */
export interface HiddenSubject {
  shot_id: string;
  entity_id: string;
  at_s: number;
  /** Of what is inside the frame of it. */
  hidden_percent: number;
  /** What hides the most of it: an entity's id, an effect's, or 'set'. */
  behind: string;
  /** How much that alone hides. */
  behind_percent: number;
}

export interface LayoutPictures {
  image: McpImageContentBlock;
  width: number;
  height: number;
  /** The moments drawn, by shot, in the order they stand in the sheet; of a film, with its own second too. */
  drawn: { shot_id: string; at_s: number; film_at_s?: number }[];
  /** Shots or moments that were asked for and are not in it. */
  notDrawn: string[];
  hidden: HiddenSubject[];
  /** Moments drawn with fewer samples, since so much fills them. */
  coarse: { shot_id: string; at_s: number }[];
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

const whatItIs = (added: string): string =>
  `Drawn on the server from the studio's own models, in the plain look the exported clip has, with ${added} added. It is not the clip. Both are evenly lit: the set's light and fog, its lamps, and a main light that was moved or coloured show in neither.`;

/** As it is told, and as it may be sent back: rounded down, so the end of a shot is never past its end. */
const seconds = (time: number): number => Math.floor(time * 100 + 1e-6) / 100;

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

type Plate = { left: number; top: number; right: number; bottom: number };

/**
 * Puts a name on a plate where there is room for it: over its place, or higher with a line down to
 * it, so that names in a crowd stand over the crowd and not on it.
 */
function writeName(canvas: Canvas, name: string, middle: number, top: number, taken: Plate[]): boolean {
  const width = writingWidth(name, 1) + 4;
  const height = LETTER_HEIGHT + 4;
  const left = Math.round(Math.min(canvas.width - width - 1, Math.max(1, middle - width / 2)));
  const lowest = Math.round(Math.min(canvas.height - height - 1, Math.max(1, top - height - 1)));
  // Upward first; under its place only where the page ends above it.
  for (const line of [0, 1, 2, 3, 4, 5, 6, -1, -2, -3]) {
    const y = lowest - line * (height + 1);
    if (y < 1 || y + height > canvas.height - 1) continue;
    const plate = { left, top: y, right: left + width, bottom: y + height };
    if (taken.some((other) => plate.left < other.right && other.left < plate.right && plate.top < other.bottom && other.top < plate.bottom)) continue;
    taken.push(plate);
    if (line > 0) fillBox(canvas, Math.min(canvas.width - 1, Math.max(0, middle)), plate.bottom, 1, top - plate.bottom, PLATE, 0.6);
    fillBox(canvas, left, y, width, height, PLATE, 0.78);
    write(canvas, name, left + 2, y + 2, INK);
    return true;
  }
  return false;
}

/** The aids over one frame: the thirds, and the id of each subject that can be seen in it. Answers how many have none. */
function dress(frame: PictureFrame, scene: LayoutScene, about: ReadonlySet<string>): number {
  const { width, height, subjects } = frame;
  for (const share of [1 / 3, 2 / 3]) {
    fillBox(frame, width * share, 0, 1, height, INK, 0.3);
    fillBox(frame, 0, height * share, width, 1, INK, 0.3);
  }
  const kit = layoutKitId(scene.id);
  const taken: Plate[] = [];
  // The ones the shot is about are named first, and the larger before the smaller.
  const seen = [...subjects]
    .filter(([id, { hidden }]) => id !== kit && hidden < LAYOUT_PICTURE_LIMITS.lost)
    .sort(([a, one], [b, other]) => Number(about.has(b)) - Number(about.has(a)) || other.covers - one.covers);
  const named = seen.slice(0, LAYOUT_PICTURE_LIMITS.names).filter(([id, { box }]) => writeName(frame, id, ((box.left + box.right) / 2) * width, box.top * height, taken));
  return seen.length - named.length;
}

/** Someone hidden at a moment, with what decides whether that is told: whether the shot is about them, and how much of the frame is lost. */
type Hiding = HiddenSubject & { first: boolean; area: number };

function hiddenIn(frame: PictureFrame, scene: LayoutScene, shotId: string, time: number, about: ReadonlySet<string>): Hiding[] {
  const kit = layoutKitId(scene.id);
  const { seenHidden, lost } = LAYOUT_PICTURE_LIMITS;
  return [...frame.subjects].flatMap(([id, { covers, hidden, hiddenBy, within }]) => {
    const first = about.has(id);
    // Anybody lost to sight is told of, and of the ones the shot is about anybody much hidden.
    if (id === kit || hidden < (first ? seenHidden : lost)) return [];
    if (!isInThePicture({ covers, within })) return [];
    const [most] = hiddenBy;
    return [{
      shot_id: shotId,
      entity_id: id,
      at_s: seconds(time),
      hidden_percent: Math.round(hidden * 100),
      behind: most!.id === kit ? 'set' : most!.id,
      behind_percent: Math.round(most!.share * 100),
      first,
      area: covers * hidden,
    }];
  });
}

/** Of each subject behind each thing in each shot, the moment the most of the frame is lost by it, those that matter most first. */
function worstOf(hidden: readonly Hiding[]): { told: HiddenSubject[]; more: number } {
  const worst = new Map<string, Hiding>();
  for (const one of hidden) {
    const key = `${one.shot_id} ${one.entity_id} ${one.behind}`;
    if (!worst.has(key) || worst.get(key)!.area < one.area) worst.set(key, one);
  }
  const ranked = [...worst.values()].sort((a, b) => Number(b.first) - Number(a.first) || b.area - a.area);
  const told = ranked.slice(0, LAYOUT_PICTURE_LIMITS.seen);
  return {
    told: told.map(({ shot_id, entity_id, at_s, hidden_percent, behind, behind_percent }) => ({ shot_id, entity_id, at_s, hidden_percent, behind, behind_percent })),
    more: ranked.length - told.length,
  };
}

type Taken = { frame: PictureFrame; shotId: string; time: number; filmTime?: number };

/** A frame's caption in the room it has: the seconds are kept whole, and an id too long is cut short. */
function writeCaption(sheet: Canvas, { shotId, time }: Taken, left: number, top: number, room: number): void {
  const when = ` ${seconds(time)} s`;
  const whole = shotId + when;
  if (writingWidth(whole, 2) <= room) return write(sheet, whole, left, top, INK, 2);
  const letters = Math.floor((room + 1) / LETTER_WIDTH) - when.length;
  write(sheet, shotId.length <= letters ? whole : `${shotId.slice(0, Math.max(1, letters - 2))}..${when}`, left, top, INK, 1);
}

/** Frames in rows on one sheet, each under its caption. They need not be of one shape. */
function sheetOf(frames: readonly Taken[], columns: number): Canvas {
  const rows: Taken[][] = [];
  for (let first = 0; first < frames.length; first += columns) rows.push(frames.slice(first, first + columns));
  const cell = Math.max(...frames.map(({ frame }) => frame.width));
  const heights = rows.map((row) => Math.max(...row.map(({ frame }) => frame.height)) + CAPTION + PAD);
  const sheet = blank(Math.min(columns, frames.length) * (cell + PAD) + PAD, heights.reduce((sum, height) => sum + height, PAD));
  let top = PAD;
  rows.forEach((row, index) => {
    row.forEach((taken, column) => {
      const left = PAD + column * (cell + PAD);
      writeCaption(sheet, taken, left, top + 2, cell);
      paste(sheet, taken.frame, left, top + CAPTION);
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

const WEDGE: Tone = [214, 120, 20];

const toneOf = (colour: string | undefined): Tone => {
  const { r, g, b } = new THREE.Color(colour ?? '#5a5f68').convertLinearToSRGB();
  // Darkened, so a path in a pale colour is seen on the pale floor.
  return [r * 190, g * 190, b * 190];
};

interface PathTimes {
  times: number[];
  /** What posing everyone at all of them costs. */
  work: number;
  /** Marks with no moment of their own, and how near each is to one that is there, in seconds. */
  marksLeftOut: number;
  gapS: number;
}

/**
 * The moments a plan's paths go through: every mark, and between them often enough for a quick run
 * in a long shot. Marks that crowd together share a moment, and the more so the more it would cost.
 */
function pathTimes(scene: LayoutScene, shot: LayoutShot, subjects: number): PathTimes {
  const { pathStepS, pathGapS, poseWork, poseSubjectWork, poseMarkWork } = LAYOUT_PICTURE_LIMITS;
  const steps = Math.max(1, Math.ceil(shot.duration / pathStepS));
  const evenly = Array.from({ length: steps + 1 }, (_, index) => (index / steps) * shot.duration);
  const take = scene.blocking.find((candidate) => candidate.id === shot.blockingTakeId);
  const marks = [...(take?.tracks ?? []).flatMap((track) => track.marks), ...shot.camera.marks]
    .map((mark) => mark.time)
    .filter((time) => time > 0 && time < shot.duration)
    .sort((a, b) => a - b);
  const each = subjects * poseSubjectWork + marks.length * poseMarkWork;
  for (let gapS: number = pathGapS; ; gapS *= 2) {
    const own = [0];
    for (const time of marks) if (time - own.at(-1)! >= gapS && shot.duration - time >= gapS) own.push(time);
    // The even moments fill what the marks leave open. Both lists are in order.
    const times: number[] = [];
    let next = 0;
    for (const time of [...evenly.slice(1, -1), shot.duration]) {
      while (next < own.length && own[next]! <= time) times.push(own[next++]!);
      const near = Math.min(time - times.at(-1)!, (own[next] ?? Infinity) - time);
      if (time === shot.duration || near >= pathGapS) times.push(time);
    }
    const work = times.length * each;
    // The even moments alone always fit: three hundred of them, of the most marks a scene may hold.
    if (work > poseWork && gapS < shot.duration) continue;
    const there = new Set(times);
    return { times, work, marksLeftOut: marks.filter((time) => !there.has(time)).length, gapS };
  }
}

/** What the camera takes in on the ground, as the directions of its two edges, whichever way up it is held. */
function wedgeOf(camera: THREE.PerspectiveCamera): { left: THREE.Vector3; right: THREE.Vector3 } {
  const up = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const turned = (x: number, y: number) => new THREE.Vector3(x * up * camera.aspect, y * up, -1).applyEuler(camera.rotation);
  const ahead = turned(0, 0);
  const heading = Math.atan2(ahead.x, ahead.z);
  // Of the frame's four corners, the two that reach farthest to either side of straight ahead.
  const aside = [turned(-1, -1), turned(-1, 1), turned(1, -1), turned(1, 1)].map(({ x, z }) => {
    const turn = Math.atan2(x, z) - heading;
    return turn - Math.round(turn / (2 * Math.PI)) * 2 * Math.PI;
  });
  const along = (turn: number) => new THREE.Vector3(Math.sin(heading + turn), 0, Math.cos(heading + turn));
  return { left: along(Math.max(...aside)), right: along(Math.min(...aside)) };
}

interface Plan {
  canvas: PictureFrame;
  metres: number;
  hidden: Hiding[];
  path: PathTimes;
  /** Subjects that stand outside the page and never come onto it. */
  outside: string[];
  boxed: readonly string[];
}

/** The scene from straight above as the shot starts, with where everyone goes and what the camera takes in. */
async function planOf(scene: LayoutScene, shot: LayoutShot, about: ReadonlySet<string>): Promise<Plan> {
  // The way the camera goes and not how it is shaken on the way: a shake would be a scribble on the page.
  const stage = new PictureStage(scene, shot);
  const kit = layoutKitId(scene.id);
  const actors = stage.subjects.filter(({ id }) => id !== kit);
  const paths = new Map<string, THREE.Vector3[]>(actors.map(({ id }) => [id, []]));
  const cameraPath: { at: THREE.Vector3; left: THREE.Vector3; right: THREE.Vector3 }[] = [];
  const path = pathTimes(scene, shot, actors.length);
  for (const [index, time] of path.times.entries()) {
    if (index % LAYOUT_PICTURE_LIMITS.posesATurn === 0) await turn();
    stage.placeAt(time);
    for (const { id, root } of actors) paths.get(id)!.push(root.position.clone());
    cameraPath.push({ at: stage.camera.position.clone(), ...wedgeOf(stage.camera) });
  }
  await turn();

  // What the plan must hold: the camera, and the subjects the shot is about.
  const bounds = new THREE.Box3();
  for (const { at } of cameraPath) bounds.expandByPoint(at);
  stage.poseAt(0);
  for (const { id, root } of actors) {
    if (!about.has(id)) continue;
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
  // Over everything that stands there, so that nothing tall is cut open.
  const tops = scene.entities.map((entity) => layoutEntityBox(entity).max.y + entity.transform.position.y);
  const over = Math.max(200, bounds.max.y + 50, ...tops.map((top) => top + 50));
  const eye = new THREE.OrthographicCamera(-metresWide / 2, metresWide / 2, metresHigh / 2, -metresHigh / 2, 0.1, 5000);
  eye.position.set(middle.x, over, middle.z);
  // Straight down, with -z up the page and +x to the right.
  eye.rotation.set(-Math.PI / 2, 0, 0);
  const canvas = drawPicture({ scene: stage.scene, subjects: stage.subjects, camera: eye, width, height, floor: true, cutAbove: { height: PLAN_CUT_M, ids: new Set([kit]) }, budget: LAYOUT_PICTURE_LIMITS.planWork - path.work - stage.heads * LAYOUT_PICTURE_LIMITS.headWork });
  // Looked for before anything of ours is drawn over it.
  const hidden = hiddenIn(canvas, scene, shot.id, 0, about);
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

  const taken: Plate[] = [];
  writeName(canvas, 'camera', cx, cy - 8, taken);
  stage.poseAt(0);
  const outside: string[] = [];
  const isOnPage = ([x, y]: readonly [number, number]): boolean => x >= 0 && x <= width && y >= 0 && y <= height;
  for (const { id, root } of actors) {
    const [x, y] = onPage(paths.get(id)![0]!);
    // From above a person is a dot: a stroke says which way each thing faces (heading 0 is -z).
    const long = 18 + (0.5 * width) / metresWide;
    drawLine(canvas, [x, y], [x - Math.sin(root.rotation.y) * long, y - Math.cos(root.rotation.y) * long], PLATE, 2);
    // Named where it stands, or where its path ends if it only comes onto the page later.
    const end = onPage(paths.get(id)!.at(-1)!);
    if (isOnPage([x, y])) writeName(canvas, id, x, y - 8, taken);
    else if (isOnPage(end)) writeName(canvas, id, end[0], end[1] - 8, taken);
    else if (!paths.get(id)!.some((point) => isOnPage(onPage(point)))) outside.push(id);
  }
  // A length to measure by, in the corner.
  const metres = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].filter((length) => length <= metresWide / 4).at(-1) ?? 1;
  const long = Math.round((metres / metresWide) * width);
  fillBox(canvas, 10, height - 14, long, 4, PLATE);
  write(canvas, `${metres} m`, 10, height - 32, PLATE, 2);
  return { canvas, metres, hidden, path, outside, boxed: stage.boxed };
}

/* ---------------------------------- the answer ---------------------------------- */

const list = (items: readonly (string | number)[]): string => items.join(', ');

/** Some of a list, and how many more there are. */
const someOf = (items: readonly string[], most = 8): string => (items.length <= most ? list(items) : `${list(items.slice(0, most))} and ${items.length - most} more`);

/** Lets the other calls this server is answering have their turn. */
const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** What is hidden, in words, and of whom that is said: an agent that reads no picture must not be told all is well. */
function hiddenWords({ told, more }: { told: readonly HiddenSubject[]; more: number }, fromAbove = false): string {
  const covers = 'This is of the labelled subjects and report_on, or of everyone where that is nobody, and of anyone wholly hidden but the very small.';
  if (told.length === 0) return `SEEN: nobody is a quarter hidden or more ${fromAbove ? 'from above' : 'at the moments drawn'}. ${covers}`;
  const lines = told.map((one) => {
    const by = one.behind === 'set' ? 'the set' : one.behind;
    const how = one.hidden_percent - one.behind_percent <= 1 ? `${one.hidden_percent}% hidden by ${by}` : `${one.hidden_percent}% hidden, the most of it by ${by} (${one.behind_percent}%)`;
    return `${one.entity_id} is ${how}${fromAbove ? '' : ` at ${one.at_s} s in ${one.shot_id}`}`;
  });
  return `SEEN${fromAbove ? ' from above' : ', each at its worst moment drawn'}: ${lines.join('; ')}${more > 0 ? `; and ${more} more like these` : ''}. ${covers}`;
}

const boxedWords = (boxed: Iterable<string>): string => {
  const ids = [...new Set(boxed)];
  return ids.length ? `Drawn as a plain box, since its own model could not be made: ${someOf(ids)}.` : '';
};

/** The moments of a film a sheet shows: which shot is on screen at each, and the shot's own second. In a dissolve, the one there is more of. */
function filmMoments(doc: LayoutDoc, filmId: string, asked?: readonly number[]): { aspect: LayoutShot['aspect']; moments: { at: number; shotId: string; time: number }[] } {
  const film = layoutFilmById(doc, filmId);
  const plan = film && planLayoutFilm(doc, film);
  if (!film || !plan) throw new Error(`no film "${filmId}"`);
  const { shotFrames } = LAYOUT_PICTURE_LIMITS;
  const times = asked ? [...new Set(asked)] : Array.from({ length: shotFrames }, (_, index) => (index / (shotFrames - 1)) * plan.durationS);
  return {
    aspect: plan.aspect,
    moments: times.map((at) => {
      const { shotId, time, mix } = layoutFilmFrame(film, plan, Math.floor(at * plan.fps + 1e-6));
      return mix?.kind === 'shot' && mix.share > 0.5 ? { at, shotId: mix.shotId, time: mix.time } : { at, shotId, time };
    }),
  };
}

/** Draws what is asked for. Throws where nothing can be drawn, a `PictureOverBudget` where there is too much to draw: whoever asked says there is no picture, and why. */
export async function drawLayoutPictures(doc: LayoutDoc, request: LayoutPictureRequest): Promise<LayoutPictures> {
  if (request.kind === 'above') {
    const { scene, shot } = findShot(doc, request.shotId);
    const { canvas, metres, hidden, path, outside, boxed } = await planOf(scene, shot, subjectsAShotIsAbout(scene, request.about));
    const worst = worstOf(hidden);
    const drawn = [{ shot_id: shot.id, at_s: 0 }];
    return {
      image: await encode(canvas),
      width: canvas.width,
      height: canvas.height,
      drawn,
      notDrawn: [],
      hidden: worst.told,
      coarse: canvas.coarse ? drawn : [],
      words: [
        `PICTURE: shot ${shot.id} from straight above, as it starts: -z is up the page and +x to the right. The short black stroke on a subject is the way it faces; a line is where it goes, ending in a square. Orange is the camera, its path and the edges of what it takes in, fainter at the shot's end. The bar is ${metres} m. A ceiling is left off, and what is under a roof, a shelf or a tree is covered by it. ${whatItIs('a floor grid (1 m), paths and entity ids')}`,
        hiddenWords(worst, true),
        planEffectWords(scene),
        outside.length ? `Outside this page: ${someOf(outside)}.` : '',
        canvas.coarse ? 'Drawn coarse, since so much stands on this page.' : '',
        // Marks nearer than the least gap are one moment on any page: only what a limit left out is told.
        path.gapS > LAYOUT_PICTURE_LIMITS.pathGapS ? `Not in the paths: ${path.marksLeftOut} marks, each less than ${path.gapS} s from a moment that is. A plan has a limit to how much it works out.` : '',
        boxedWords(boxed),
      ].filter(Boolean).join('\n'),
    };
  }

  const several = request.kind === 'shots';
  const film = request.kind === 'film' ? filmMoments(doc, request.filmId, request.at) : null;
  const shotIds = several ? request.shotIds.slice(0, LAYOUT_PICTURE_LIMITS.shots) : film ? film.moments.map((moment) => moment.shotId) : [(request as { shotId: string }).shotId];
  const notDrawn = several ? request.shotIds.slice(LAYOUT_PICTURE_LIMITS.shots) : [];
  const frames: Taken[] = [];
  const hidden: Hiding[] = [];
  const coarse: LayoutPictures['coarse'] = [];
  const boxed: string[] = [];
  let unnamed = 0;
  let tall = true;
  let left: number = LAYOUT_PICTURE_LIMITS.work;
  /** Moments with more in the frame than one may cost, however coarse: they are the same if asked for again. */
  const tooFull: string[] = [];
  /** The moments of a shot after two of those, one after the other: not looked at. */
  const untried: string[] = [];
  /** How many of a shot's were too full since one was not. */
  const refused = new Map<string, number>();
  // A film goes back and forth between its shots: each is staged once.
  const stages = new Map<string, PictureStage>();
  for (const [index, shotId] of shotIds.entries()) {
    const { scene, shot: stored } = findShot(doc, shotId);
    // A film has one shape, its first cut's, and every shot of it is seen in that.
    const shot = film ? { ...stored, aspect: film.aspect } : stored;
    const about = subjectsAShotIsAbout(scene, request.kind === 'shot' ? request.about : []);
    const times = several
      ? [0, shot.duration]
      : film
        ? [film.moments[index]!.time]
        : (request.kind === 'shot' && request.at ? [...new Set(request.at)] : Array.from({ length: LAYOUT_PICTURE_LIMITS.shotFrames }, (_, index) => (index / (LAYOUT_PICTURE_LIMITS.shotFrames - 1)) * shot.duration));
    const size = sizeOf(shot, several ? 300 : 400);
    tall &&= size.height > size.width;
    let stage = stages.get(shotId) ?? null;
    for (const [step, time] of times.entries()) {
      const here = `${shotId} at ${seconds(time)} s`;
      // The camera may look elsewhere at the next moment. After two in a row it is taken not to.
      if ((refused.get(shotId) ?? 0) >= 2) {
        untried.push(here);
        continue;
      }
      // Other calls this server is answering get their turn between two frames.
      await turn();
      let frame: PictureFrame;
      let budget = Math.min(left, LAYOUT_PICTURE_LIMITS.frameWork);
      try {
        if (budget <= 0) throw new PictureOverBudget(0);
        if (!stage) {
          stages.set(shotId, (stage = new PictureStage(scene, shot)));
          boxed.push(...stage.boxed);
        }
        left -= stage.heads * LAYOUT_PICTURE_LIMITS.headWork;
        budget = Math.max(0, Math.min(left, LAYOUT_PICTURE_LIMITS.frameWork));
        frame = stage.frameAt(time, { ...size, floor: true, budget });
      } catch (error) {
        if (!(error instanceof PictureOverBudget)) throw error;
        // Finding out that a frame is too full is work too, and is charged as the frame would have been.
        left -= budget;
        if (budget < LAYOUT_PICTURE_LIMITS.frameWork) {
          notDrawn.push(here, ...times.slice(step + 1).map((one) => `${shotId} at ${seconds(one)} s`));
          break;
        }
        tooFull.push(here);
        refused.set(shotId, (refused.get(shotId) ?? 0) + 1);
        continue;
      }
      refused.delete(shotId);
      left -= frame.work;
      hidden.push(...hiddenIn(frame, scene, shotId, time, about));
      if (frame.coarse) coarse.push({ shot_id: shotId, at_s: seconds(time) });
      unnamed = Math.max(unnamed, dress(frame, scene, about));
      frames.push({ frame, shotId, time, ...(film ? { filmTime: film.moments[index]!.at } : {}) });
    }
  }
  if (frames.length === 0) throw new PictureOverBudget(LAYOUT_PICTURE_LIMITS.work - left);
  const drawn = frames.map(({ shotId, time, filmTime }) => ({ shot_id: shotId, at_s: seconds(time), ...(filmTime === undefined ? {} : { film_at_s: seconds(filmTime) }) }));
  const sheet = sheetOf(frames, several ? (shotIds.length === 1 ? 2 : tall ? 6 : 4) : tall ? 6 : 3);
  const worst = worstOf(hidden);
  const which = several
    ? `the start and the end of ${shotIds.length === 1 ? 'shot' : 'shots'} ${list([...new Set(drawn.map((one) => one.shot_id))])}`
    : request.kind === 'film'
      ? `film ${request.filmId} at ${list(drawn.map((one) => `${one.film_at_s} s (${one.shot_id} at ${one.at_s} s)`))}, each the shot on screen then, with no dissolve and no fade`
      : `shot ${request.shotId} at ${list(drawn.map((one) => one.at_s))} s`;
  return {
    image: await encode(sheet),
    width: sheet.width,
    height: sheet.height,
    drawn,
    notDrawn: [...tooFull, ...untried, ...notDrawn],
    hidden: worst.told,
    coarse,
    words: [
      `PICTURE: ${which}, through ${film ? 'its' : 'the'} shot's camera. ${whatItIs('a floor grid (1 m), thirds and entity ids')}`,
      hiddenWords(worst),
      pictureEffectWords([...new Set(shotIds.map((id) => findShot(doc, id).scene))]),
      tooFull.length ? `Too full to draw at this moment: ${someOf(tooFull, 12)}. Asking for the same moment again gives the same; the studio shows it.` : '',
      untried.length ? `Not tried after two of those: ${someOf(untried, 12)}. Ask for one by itself where the camera looks elsewhere by then.` : '',
      notDrawn.length ? `Not in the picture: ${someOf(notDrawn, 12)}. One picture holds ${LAYOUT_PICTURE_LIMITS.shots} shots, and has a limit to how much it draws: ask for these by themselves.` : '',
      coarse.length ? `Drawn coarse, since so much fills them: ${someOf(coarse.map((one) => `${one.shot_id} at ${one.at_s} s`))}.` : '',
      unnamed > 0 ? `Up to ${unnamed} of the subjects in a frame have no name on it, for want of room.` : '',
      boxedWords(boxed),
    ].filter(Boolean).join('\n'),
  };
}
