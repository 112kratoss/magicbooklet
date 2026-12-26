/**
 * Draws one moment of an edit on a canvas. The player and the export both draw through here, at their
 * own sizes, so the film that is watched is the film that is saved.
 */
import type { VideoEditLayer, VideoEditShot, VideoEditText } from './video-edit-doc';
import { faceFont, joinEffect, layOutWords, lookIsPlain, placeLayer, placeShot, wordsComing, type Placed, type Size, type WordBlock } from './video-edit-frame';
import type { EditLookMaker } from './video-edit-look';
import { itemsAt, layerOpacityAt, screenAt, type PlacedItem, type ShotOnScreen, type VideoEditPlan } from './video-edit-time';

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

export interface EditPainter {
  /** Draws the moment, and says how much of what belongs in it had not arrived. */
  paint(context: CanvasRenderingContext2D, plan: VideoEditPlan, time: number, stage: Size, pictures: EditPictures): { missing: number };
  dispose(): void;
}

function drawPlaced(context: CanvasRenderingContext2D, image: CanvasImageSource, placed: Placed, round = 0): void {
  context.save();
  context.translate(placed.x, placed.y);
  if (placed.turn !== 0) context.rotate(placed.turn);
  if (placed.flip) context.scale(-1, 1);
  if (round > 0) {
    context.beginPath();
    context.roundRect(-placed.width / 2, -placed.height / 2, placed.width, placed.height, (round * Math.min(placed.width, placed.height)) / 2);
    context.clip();
  }
  context.drawImage(image, -placed.width / 2, -placed.height / 2, placed.width, placed.height);
  context.restore();
}

/** A text as it stands on the stage, for drawing it and for the box around it while it is held. */
export function placeWords(context: CanvasRenderingContext2D, text: VideoEditText, stage: Size, siteFamily?: string): WordBlock & { x: number; y: number } {
  const pixels = text.size * Math.min(stage.width, stage.height);
  context.save();
  context.font = faceFont(text.face, pixels, siteFamily);
  const block = layOutWords(text, stage, (words) => context.measureText(words).width);
  context.restore();
  return { ...block, x: text.x * stage.width, y: text.y * stage.height };
}

function drawWords(context: CanvasRenderingContext2D, placed: PlacedItem<VideoEditText>, time: number, stage: Size, siteFamily: string | undefined, held: boolean): void {
  const text = placed.item;
  const coming = wordsComing(held ? { arrive: 'none' } : text, time - placed.start, placed.end - time);
  if (coming.opacity <= 0) return;
  const block = placeWords(context, text, stage, siteFamily);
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
  let letters = coming.letters;
  for (const line of block.lines) {
    if (letters <= 0) break;
    const said = letters >= line.words.length ? line.words : line.words.slice(0, letters);
    letters -= line.words.length;
    if (text.back === 'edge') {
      context.strokeStyle = text.backInk;
      context.lineWidth = block.pixels * 0.16;
      context.strokeText(said, line.x, line.y);
    }
    context.fillStyle = text.ink;
    context.fillText(said, line.x, line.y);
  }
  context.restore();
}

export function createEditPainter(looks: EditLookMaker, siteFamily?: string): EditPainter {
  // One shot drawn by itself, so a fade takes it whole with its bars; and a small copy that is blurred by being stretched.
  let alone: HTMLCanvasElement | null = null;
  let small: HTMLCanvasElement | null = null;

  const coloured = (picture: EditPicture, shot: VideoEditShot): CanvasImageSource => (
    lookIsPlain(shot.look) ? picture.image : looks.apply(picture.image, picture, shot.look) ?? picture.image
  );

  const drawShot = (context: CanvasRenderingContext2D, on: ShotOnScreen, picture: EditPicture, stage: Size) => {
    const { shot } = on.placed;
    const image = coloured(picture, shot);
    context.fillStyle = '#000000';
    context.fillRect(0, 0, stage.width, stage.height);
    context.save();
    context.beginPath();
    context.rect(0, 0, stage.width, stage.height);
    context.clip();
    if (shot.frame.fit === 'blur') {
      small ??= document.createElement('canvas');
      const across = 28;
      small.width = across;
      small.height = Math.max(2, Math.round((across * stage.height) / stage.width));
      const tiny = small.getContext('2d');
      if (tiny) {
        tiny.imageSmoothingQuality = 'high';
        drawPlaced(tiny, image, placeShot({ ...shot.frame, zoom: 1.12, x: 0, y: 0, move: 'none' }, picture, small, 0, true));
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';
        context.drawImage(small, 0, 0, stage.width, stage.height);
        context.fillStyle = 'rgba(0, 0, 0, 0.34)';
        context.fillRect(0, 0, stage.width, stage.height);
      }
    }
    drawPlaced(context, image, placeShot(shot.frame, picture, stage, on.part));
    context.restore();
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
      screen.shots.forEach((on, index) => {
        const picture = pictures.shot(on);
        if (!picture || picture.width < 1 || picture.height < 1) {
          missing += 1;
          return;
        }
        if (!joining) {
          drawShot(context, on, picture, stage);
          return;
        }
        const effect = joinEffect(joining.placed.shot.join.kind, index === 0 ? 'out' : 'in', joining.come);
        if (effect.opacity <= 0 || effect.reveal <= 0) return;
        alone ??= document.createElement('canvas');
        if (alone.width !== stage.width || alone.height !== stage.height) {
          alone.width = stage.width;
          alone.height = stage.height;
        }
        const by = alone.getContext('2d');
        if (!by) return;
        by.imageSmoothingQuality = 'high';
        drawShot(by, on, picture, stage);
        context.save();
        context.globalAlpha = effect.opacity;
        if (effect.reveal < 1) {
          context.beginPath();
          context.rect(0, 0, stage.width * effect.reveal, stage.height);
          context.clip();
        }
        const width = stage.width * effect.scale;
        const height = stage.height * effect.scale;
        context.drawImage(alone, (stage.width - width) / 2 + effect.x * stage.width, (stage.height - height) / 2, width, height);
        context.restore();
      });
      if (screen.dip) {
        context.globalAlpha = screen.dip.amount;
        context.fillStyle = screen.dip.ink;
        context.fillRect(0, 0, stage.width, stage.height);
        context.globalAlpha = 1;
      }

      for (const placed of itemsAt(plan.layers, time)) {
        const picture = pictures.layer(placed, placed.item.media === 'picture' ? 0 : placed.item.in + (time - placed.start));
        if (!picture || picture.width < 1 || picture.height < 1) {
          missing += 1;
          continue;
        }
        context.save();
        context.globalAlpha = placed.item.id === pictures.held ? placed.item.opacity : layerOpacityAt(placed, time);
        drawPlaced(context, picture.image, placeLayer(placed.item, picture, stage), placed.item.round);
        context.restore();
      }
      for (const placed of itemsAt(plan.texts, time)) drawWords(context, placed, time, stage, siteFamily, placed.item.id === pictures.held);
      context.restore();
      return { missing };
    },
    dispose() {
      looks.dispose();
      alone = null;
      small = null;
    },
  };
}
