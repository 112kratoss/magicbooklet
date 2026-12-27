/**
 * Brings one shot's colour to another's: how light each is, how far its light and dark lie apart, how
 * strong its colours are and how warm, and the settings that take the one to the other. Pure: the
 * pixels of two small pictures in, a look out.
 */
import { VIDEO_EDIT_PLAIN_LOOK, type VideoEditLook } from './video-edit-doc';
import { lookNumbers } from './video-edit-frame';

/** What a picture comes to, taken over all of it. */
export interface PictureTone {
  light: number;
  /** How far light and dark lie apart. */
  spread: number;
  colour: number;
  /** Red against blue, 1 where they are even. */
  warm: number;
}

/** `data` is red, green, blue and one more, 0 to 255, as a canvas gives them. */
export function toneOf(data: ArrayLike<number>): PictureTone {
  let [count, sum, squares, colour, red, blue] = [0, 0, 0, 0, 0, 0];
  for (let at = 0; at + 3 < data.length; at += 4) {
    const [r, g, b] = [data[at] / 255, data[at + 1] / 255, data[at + 2] / 255];
    const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // What is black or white all through says nothing of the light a shot was filmed in.
    if (light < 0.015 || light > 0.985) continue;
    count += 1;
    sum += light;
    squares += light * light;
    colour += Math.max(r, g, b) - Math.min(r, g, b);
    red += r;
    blue += b;
  }
  if (count === 0) return { light: 0, spread: 0, colour: 0, warm: 1 };
  const light = sum / count;
  return { light, spread: Math.sqrt(Math.max(0, squares / count - light * light)), colour: colour / count, warm: (red + 0.02 * count) / (blue + 0.02 * count) };
}

const inside = (value: number, most: number): number => Math.round(Math.min(most, Math.max(-most, value))) || 0;
/** How far a match may push the light and the contrast. */
const FAR = 60;

/**
 * The light and the contrast that take a picture's light, and how far it lies apart, to another's. The
 * light is put on first and the contrast then, about the middle: a dark picture that is given more
 * contrast alone comes out darker still. So each contrast is tried with the light that belongs to it,
 * and the pair that comes nearest is taken, the light counting for more.
 */
function lightBetween(from: PictureTone, to: PictureTone): { light: number; contrast: number; gain: number } {
  let best = { away: Number.POSITIVE_INFINITY, light: 0, contrast: 0, gain: 1 };
  for (let contrast = -FAR; contrast <= FAR; contrast++) {
    const wanted = ((to.light - 0.5) / lookNumbers({ ...VIDEO_EDIT_PLAIN_LOOK, contrast }).contrast + 0.5) / from.light;
    // The other way round from what lookNumbers does with it.
    const light = inside(wanted > 0 ? (Math.log2(wanted) / 1.2) * 100 : -FAR, FAR);
    const drawn = lookNumbers({ ...VIDEO_EDIT_PLAIN_LOOK, light, contrast });
    const gain = drawn.gain * drawn.contrast;
    const away = 3 * Math.abs(from.light * gain - 0.5 * drawn.contrast + 0.5 - to.light) + Math.abs(from.spread * gain - to.spread) + Math.abs(contrast) * 1e-5;
    if (away < best.away) best = { away, light, contrast, gain };
  }
  return best;
}

/** The look that makes a shot of one tone read as one of another. Never all the way to an end: a match is a nudge. */
export function lookBetween(from: PictureTone, to: PictureTone): Pick<VideoEditLook, 'light' | 'contrast' | 'colour' | 'warmth'> | null {
  if (from.light < 0.01 || to.light < 0.01) return null;
  const warmth = ((Math.sqrt(to.warm / from.warm) - 1) / 0.22) * 100;
  const { light, contrast, gain } = lightBetween(from, to);
  // Light and contrast both make a colour stronger by as much as they widen the picture.
  const stronger = (to.colour / Math.max(0.01, from.colour * gain) - 1) * 100;
  return { light, contrast, colour: inside(stronger, 70), warmth: inside(warmth, 70) };
}
