/**
 * Draws one moment of an edit on a canvas. The player and the export both draw through here, at their
 * own sizes, so the film that is watched is the film that is saved.
 */
import { airBlend, airMarks } from './video-edit-air';
import type { VideoEditAir, VideoEditFinish, VideoEditFrame, VideoEditLayer, VideoEditText } from './video-edit-doc';
import {
  countedWords, cropped, faceFont, finishNumbers, joinEffect, layOutWords, lookAt, lookIsPlain, placeLayer, placeSeen, placeShot, runsOf, shakeAt, strikeEffect, withoutStars, wordsComing, type JoinEffect, type Placed, type Size, type WordBlock,
} from './video-edit-frame';
import type { EditLookMaker } from './video-edit-look';
import { framePlaceAt, itemsAt, layerOpacityAt, layerPlaceAt, moveTime, screenAt, textPlaceAt, type PlacedItem, type PlacedShot, type ShotOnScreen, type VideoEditPlan } from './video-edit-time';

export interface EditPicture extends Size {
  image: TexImageSource & CanvasImageSource;
}

/** What there is to draw at a moment. Null is a picture that has not arrived. */
export interface EditPictures {
  shot(on: ShotOnScreen): EditPicture | null;
  layer(placed: PlacedItem<VideoEditLayer>, at: number): EditPicture | null;
  /** What is being worked on: drawn as it stands once it has come in, or it could not be seen at its own first moment. */
  held?: string | null;
}

/** How many times a picture is laid over itself where a camera is thrown round. */
const SMEARS = 10;

export interface EditPainter {
  /** Draws the moment, and says how much of what belongs in it had not arrived. */
  paint(context: CanvasRenderingContext2D, plan: VideoEditPlan, time: number, stage: Size, pictures: EditPictures): { missing: number };
  dispose(): void;
}

/** Draws a picture where it stands. With a part of it named, that part alone, where it lies in the whole. */
function drawPlaced(context: CanvasRenderingContext2D, image: CanvasImageSource, placed: Placed, round = 0, seen?: Size & { x: number; y: number }): void {
  const [x, y, width, height] = [-placed.width / 2, -placed.height / 2, placed.width, placed.height];
  context.save();
  context.translate(placed.x, placed.y);
  if (placed.turn !== 0) context.rotate(placed.turn);
  if (placed.flip) context.scale(-1, 1);
  if (round > 0) {
    context.beginPath();
    context.roundRect(x, y, width, height, (round * Math.min(width, height)) / 2);
    context.clip();
  }
  if (seen) context.drawImage(image, seen.x, seen.y, seen.width, seen.height, x, y, width, height);
  else context.drawImage(image, x, y, width, height);
  context.restore();
}

/** Everything drawn after this is closer, about the middle, and off it by parts of the stage's height. */
function moveStage(context: CanvasRenderingContext2D, { scale, x, y }: { scale: number; x: number; y: number }, stage: Size): void {
  context.translate(stage.width / 2 + x * stage.height, stage.height / 2 + y * stage.height);
  context.scale(scale, scale);
  context.translate(-stage.width / 2, -stage.height / 2);
}

/** A text as it stands on the stage, for drawing it and for the box around it while it is held. */
export function placeWords(context: CanvasRenderingContext2D, text: VideoEditText, stage: Size, siteFamily?: string): WordBlock & { x: number; y: number } {
  const pixels = text.size * Math.min(stage.width, stage.height);
  context.save();
  context.font = faceFont(text.face, pixels, siteFamily);
  const block = layOutWords(text, stage, (words) => context.measureText(text.accent ? withoutStars(words) : words).width);
  context.restore();
  return { ...block, x: text.x * stage.width, y: text.y * stage.height };
}

function drawWords(context: CanvasRenderingContext2D, placed: PlacedItem<VideoEditText>, time: number, stage: Size, siteFamily: string | undefined, held: boolean): void {
  const text: VideoEditText = { ...placed.item, ...textPlaceAt(placed, time) };
  const coming = wordsComing(held ? { arrive: 'none' } : text, time - placed.start, placed.end - time, text.words.split(/\s+/u).filter(Boolean).length);
  if (coming.opacity <= 0) return;
  const block = placeWords(context, coming.count < 1 ? { ...text, words: countedWords(text.words, coming.count) } : text, stage, siteFamily);
  const pad = block.pixels * 0.32;
  context.save();
  context.globalAlpha = coming.opacity;
  context.translate(block.x, block.y + coming.down * block.pixels);
  context.scale(coming.scale, coming.scale);
  context.font = faceFont(text.face, block.pixels, siteFamily);
  context.textBaseline = 'middle';
  context.textAlign = 'left';
  context.lineJoin = 'round';
  if (text.back === 'box') {
    context.fillStyle = text.backInk;
    context.beginPath();
    context.roundRect(-block.width / 2 - pad, -block.height / 2 - pad * 0.55, block.width + pad * 2, block.height + pad * 1.1, pad * 0.7);
    context.fill();
  }
  if (text.back === 'shadow') {
    context.shadowColor = text.backInk;
    context.shadowBlur = block.pixels * 0.22;
    context.shadowOffsetY = block.pixels * 0.05;
  }
  let { letters, words } = coming;
  let lit = false;
  for (const line of block.lines) {
    if (letters <= 0 || words <= 0) break;
    const parts: ReturnType<typeof runsOf> = text.accent ? runsOf(line.words, lit) : { runs: [{ words: line.words, lit: false }], lit: false };
    lit = parts.lit;
    // What is not out yet is left off the end, and the rest stands where it will.
    let out = Math.min(letters, words === Number.POSITIVE_INFINITY ? Number.POSITIVE_INFINITY : parts.runs.map((run) => run.words).join('').split(' ').slice(0, words).join(' ').length);
    letters -= parts.runs.reduce((sum, run) => sum + run.words.length, 0);
    words -= line.words.split(' ').filter(Boolean).length;
    let x = line.x;
    const said = parts.runs.flatMap((run) => {
      if (out <= 0) return [];
      const shown = run.words.slice(0, out);
      out -= run.words.length;
      const at = x;
      x += context.measureText(run.words).width;
      return [{ shown, at, ink: run.lit && text.accent ? text.accent : text.ink }];
    });
    if (text.back === 'edge') {
      context.strokeStyle = text.backInk;
      context.lineWidth = block.pixels * 0.16;
      for (const { shown, at } of said) context.strokeText(shown, at, line.y);
    }
    for (const { shown, at, ink } of said) {
      context.fillStyle = ink;
      context.fillText(shown, at, line.y);
    }
  }
  context.restore();
}

/** Makes a blank canvas. A page has its own; the server that makes a film brings one (video-edit-film-make.ts). */
export type EditCanvasMaker = () => HTMLCanvasElement;
const pageCanvas: EditCanvasMaker = () => document.createElement('canvas');

/** One canvas that is kept from picture to picture, at the size it is asked for. */
function keptCanvas(blank: EditCanvasMaker): (size: Size) => CanvasRenderingContext2D | null {
  let canvas: HTMLCanvasElement | null = null;
  return ({ width, height }) => {
    canvas ??= blank();
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    return canvas.getContext('2d');
  };
}

/** How wide the copies are that a blur is made of, each half of the one before. */
const BLUR_STEPS = [448, 224, 112, 56, 28] as const;
const GRAIN = 256;

/** Film grain: a few squares of noise, laid down somewhere else for each picture. The same picture always has the same. */
function grainMaker(blank: EditCanvasMaker): (context: CanvasRenderingContext2D, time: number, stage: Size, much: number, cell: number) => void {
  let tiles: HTMLCanvasElement[] | null = null;
  const make = (): HTMLCanvasElement[] => [7, 11, 13].map((seed) => {
    const tile = blank();
    Object.assign(tile, { width: GRAIN, height: GRAIN });
    const context = tile.getContext('2d');
    const picture = context?.createImageData(GRAIN, GRAIN);
    if (!context || !picture) return tile;
    let state = seed * 7_919;
    const roll = () => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 4_294_967_296;
    };
    for (let at = 0; at < picture.data.length; at += 4) {
      // Three rolls together lie about the middle, as silver does.
      const grey = 255 * ((roll() + roll() + roll()) / 3);
      picture.data.set([grey, grey, grey, 255], at);
    }
    context.putImageData(picture, 0, 0);
    return tile;
  });
  return (context, time, stage, much, cell) => {
    tiles ??= make();
    const picture = Math.floor(time * 24 + 1e-3);
    const pattern = context.createPattern(tiles[picture % tiles.length], 'repeat');
    if (!pattern) return;
    const [x, y] = [(picture * 97) % GRAIN, (picture * 61) % GRAIN];
    context.save();
    context.globalCompositeOperation = 'overlay';
    context.globalAlpha = much;
    context.scale(cell, cell);
    context.translate(-x, -y);
    context.fillStyle = pattern;
    context.fillRect(x, y, stage.width / cell, stage.height / cell);
    context.restore();
  };
}

/** Speed lines, dust, rain: over the shot's own picture and under everything else. By the film's own time, so it goes on evenly where a shot is cut in two or held. */
function drawAir(context: CanvasRenderingContext2D, air: VideoEditAir, time: number, stage: Size): void {
  context.globalCompositeOperation = airBlend(air.kind);
  for (const { x, y, to, wide, alpha, ink } of airMarks(air, time, stage)) {
    if (alpha <= 0) continue;
    context.globalAlpha = Math.min(1, alpha);
    context.fillStyle = ink;
    context.beginPath();
    if (to) {
      const long = Math.hypot(to.x - x, to.y - y) || 1;
      const [across, down] = [((y - to.y) / long) * (wide / 2), ((to.x - x) / long) * (wide / 2)];
      context.moveTo(x + across, y + down);
      context.lineTo(to.x, to.y);
      context.lineTo(x - across, y - down);
      context.closePath();
    } else context.arc(x, y, wide / 2, 0, 2 * Math.PI);
    context.fill();
  }
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'source-over';
}

/** The picture in black and white alone, or that turned about: what a blow is drawn as. */
function drawInk(context: CanvasRenderingContext2D, ink: 'turned' | 'stark', stage: Size): void {
  const lay = (how: GlobalCompositeOperation, colour: string) => {
    context.globalCompositeOperation = how;
    context.fillStyle = colour;
    context.fillRect(0, 0, stage.width, stage.height);
  };
  context.save();
  context.globalAlpha = 1;
  lay('saturation', '#808080');
  lay('color-dodge', '#8a8a8a');
  lay('color-burn', '#6a6a6a');
  if (ink === 'turned') lay('difference', '#ffffff');
  context.restore();
}

export function createEditPainter(looks: EditLookMaker, siteFamily?: string, blank: EditCanvasMaker = pageCanvas): EditPainter {
  // Each shot of a join drawn by itself, so a fade takes it whole with its bars; and a small copy that is blurred by being stretched.
  const alone = [keptCanvas(blank), keptCanvas(blank)];
  const smaller = BLUR_STEPS.map(() => keptCanvas(blank));
  const grain = grainMaker(blank);

  const coloured = (picture: EditPicture, { shot: { look }, start, end }: PlacedShot, time: number, across: number): CanvasImageSource => {
    const much = lookIsPlain(look) ? 0 : lookAt(look, time - start, end - time);
    return much === 0 ? picture.image : looks.apply(picture.image, picture, look, much, across) ?? picture.image;
  };

  /** A picture a few points across: stretched over the stage it is a blur. Made by halves, since what one jump down to it leaves differs from one canvas to another, and jumps about as a clip moves. */
  const blurredCopy = (image: CanvasImageSource, frame: VideoEditFrame, picture: Size, stage: Size): HTMLCanvasElement | null => {
    let copy: HTMLCanvasElement | null = null;
    for (const [index, across] of BLUR_STEPS.entries()) {
      const small: Size = { width: across, height: Math.max(2, Math.round((across * stage.height) / stage.width)) };
      const context = smaller[index](small);
      if (!context) return null;
      // Of a picture with see-through parts the shot before would show through them.
      context.clearRect(0, 0, small.width, small.height);
      context.imageSmoothingQuality = 'high';
      if (copy) context.drawImage(copy, 0, 0, small.width, small.height);
      else drawPlaced(context, image, placeShot({ ...frame, zoom: 1.12, x: 0, y: 0, move: 'none' }, picture, small, 0, true));
      copy = context.canvas;
    }
    return copy;
  };

  const drawShot = (context: CanvasRenderingContext2D, on: ShotOnScreen, picture: EditPicture, stage: Size, time: number) => {
    const { shot } = on.placed;
    const lies = placeShot({ ...shot.frame, ...framePlaceAt(on.placed, time) }, picture, stage, on.part);
    const image = coloured(picture, on.placed, time, Math.max(lies.width, lies.height));
    context.fillStyle = '#000000';
    context.fillRect(0, 0, stage.width, stage.height);
    context.save();
    context.beginPath();
    context.rect(0, 0, stage.width, stage.height);
    context.clip();
    if (shot.frame.fit === 'blur') {
      const tiny = blurredCopy(image, shot.frame, picture, stage);
      if (tiny) {
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';
        context.drawImage(tiny, 0, 0, stage.width, stage.height);
        context.fillStyle = 'rgba(0, 0, 0, 0.34)';
        context.fillRect(0, 0, stage.width, stage.height);
      }
    }
    const shake = shakeAt(shot.frame.shake, moveTime(on.placed, time) - on.placed.start);
    context.save();
    if (shake) moveStage(context, shake, stage);
    drawPlaced(context, image, lies);
    context.restore();
    if (shot.air) drawAir(context, shot.air, time, stage);
    context.restore();
  };

  const drawFinish = (context: CanvasRenderingContext2D, finish: VideoEditFinish, time: number, stage: Size) => {
    const { grain: much, cell, edges, black, white, bar } = finishNumbers(finish, stage);
    const all = (how: GlobalCompositeOperation, fill: string | CanvasGradient) => {
      context.globalCompositeOperation = how;
      context.fillStyle = fill;
      context.fillRect(0, 0, stage.width, stage.height);
    };
    context.save();
    context.globalAlpha = 1;
    if (black > 0) {
      all('lighten', `rgb(${black}, ${black}, ${Math.round(black * 1.12)})`);
      all('darken', `rgb(${white}, ${white}, ${Math.round(white * 0.985)})`);
    }
    if (edges > 0) {
      const [x, y] = [stage.width / 2, stage.height / 2];
      const far = Math.hypot(x, y);
      const dark = context.createRadialGradient(x, y, far * 0.42, x, y, far);
      dark.addColorStop(0, 'rgba(0, 0, 0, 0)');
      dark.addColorStop(0.55, `rgba(0, 0, 0, ${edges * 0.34})`);
      dark.addColorStop(1, `rgba(0, 0, 0, ${edges})`);
      all('source-over', dark);
    }
    context.globalCompositeOperation = 'source-over';
    if (much > 0) grain(context, time, stage, much, cell);
    if (bar > 0) {
      context.fillStyle = '#000000';
      context.fillRect(0, 0, stage.width, bar);
      context.fillRect(0, stage.height - bar, stage.width, bar);
    }
    context.restore();
  };

  /** One of a join's two shots, moved, closer, fainter or cut as the join has it. */
  const drawJoined = (context: CanvasRenderingContext2D, image: CanvasImageSource, effect: JoinEffect, stage: Size, by = 0) => {
    const width = stage.width * effect.scale;
    const height = stage.height * effect.scale;
    context.drawImage(image, (stage.width - width) / 2 + (effect.x + by) * stage.width, (stage.height - height) / 2, width, height);
  };

  return {
    paint(context, plan, time, stage, pictures) {
      let missing = 0;
      context.save();
      context.globalAlpha = 1;
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.fillStyle = '#000000';
      context.fillRect(0, 0, stage.width, stage.height);

      const screen = screenAt(plan, time);
      const joining = screen.shots.length > 1 ? screen.shots[1] : null;
      const strike = screen.strike && strikeEffect(screen.strike.kind, screen.strike.since, screen.strike.seconds);
      const smeared: Array<{ image: HTMLCanvasElement; effect: JoinEffect }> = [];
      screen.shots.forEach((on, index) => {
        const picture = pictures.shot(on);
        if (!picture || picture.width < 1 || picture.height < 1) {
          missing += 1;
          return;
        }
        if (!joining) {
          context.save();
          if (strike && strike.scale !== 1) moveStage(context, strike, stage);
          drawShot(context, on, picture, stage, time);
          context.restore();
          return;
        }
        const effect = joinEffect(joining.placed.shot.join.kind, index === 0 ? 'out' : 'in', joining.come);
        if (effect.opacity <= 0 || effect.reveal <= 0) return;
        const by = alone[index](stage);
        if (!by) return;
        by.imageSmoothingQuality = 'high';
        drawShot(by, on, picture, stage, time);
        if (Math.abs(effect.smear) > 0.004) {
          smeared.push({ image: by.canvas, effect });
          return;
        }
        context.save();
        context.globalAlpha = effect.opacity;
        if (effect.reveal < 1) {
          context.beginPath();
          context.rect(0, 0, stage.width * effect.reveal, stage.height);
          context.clip();
        }
        drawJoined(context, by.canvas, effect, stage);
        context.restore();
      });
      // Both shots together, laid over themselves a little further each time: each time a smaller share, so all count the same.
      for (let turn = 0; turn < SMEARS && smeared.length > 0; turn++) {
        context.globalAlpha = 1 / (turn + 1);
        for (const { image, effect } of smeared) drawJoined(context, image, effect, stage, (effect.smear * turn) / (SMEARS - 1));
      }
      context.globalAlpha = 1;
      if (strike?.ink) drawInk(context, strike.ink, stage);
      if (strike && strike.white > 0) {
        context.globalAlpha = strike.white;
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, stage.width, stage.height);
        context.globalAlpha = 1;
      }
      if (screen.dip) {
        context.globalAlpha = screen.dip.amount;
        context.fillStyle = screen.dip.ink;
        context.fillRect(0, 0, stage.width, stage.height);
        context.globalAlpha = 1;
      }

      if (plan.finish) drawFinish(context, plan.finish, time, stage);

      for (const placed of itemsAt(plan.layers, time)) {
        const picture = pictures.layer(placed, placed.item.media === 'picture' ? 0 : placed.item.in + (time - placed.start));
        if (!picture || picture.width < 1 || picture.height < 1) {
          missing += 1;
          continue;
        }
        const place = layerPlaceAt(placed, time);
        const { crop, blend, round } = placed.item;
        context.save();
        context.globalAlpha = place.opacity * (placed.item.id === pictures.held ? 1 : layerOpacityAt(placed, time));
        if (blend) context.globalCompositeOperation = blend;
        drawPlaced(context, picture.image, placeSeen(placeLayer(place, picture, stage), picture, crop), round, crop && cropped(crop, picture));
        context.restore();
      }
      for (const placed of itemsAt(plan.texts, time)) drawWords(context, placed, time, stage, siteFamily, placed.item.id === pictures.held);
      context.restore();
      return { missing };
    },
    dispose() {
      looks.dispose();
    },
  };
}
