/**
 * What is drawn over a shot's own picture: the lines an anime draws for speed, and what hangs or falls
 * in the air. Pure: which marks there are at a moment, so the player's small canvas and the export's
 * full one draw the same ones, and the same moment always has the same.
 */
import type { VideoEditAir, VideoEditAirKind } from './video-edit-doc';
import type { Size } from './video-edit-frame';

/** A blade: broad at its first end, nothing at its second. Without a second end it is a dot, `wide` across. */
export interface AirMark {
  x: number;
  y: number;
  to?: { x: number; y: number };
  wide: number;
  alpha: number;
  ink: string;
}

/** Lines are drawn anew this many times a second, as an animator draws them: any faster and they shimmer. */
const DRAWN = 12;

/** 0 to 1, always the same for the same mark, drawing and question. */
function roll(mark: number, drawing: number, question: number): number {
  let state = Math.imul(mark + 1, 374_761_393) ^ Math.imul(drawing + 1, 668_265_263) ^ Math.imul(question + 1, 1_440_662_683);
  state = Math.imul(state ^ (state >>> 13), 1_274_126_177);
  state = Math.imul(state ^ (state >>> 15), 1_103_515_245);
  return ((state ^ (state >>> 16)) >>> 0) / 4_294_967_296;
}

const wrap = (value: number): number => value - Math.floor(value);

/** A speck with light about it, as a lens sees one: rounds that are fainter the wider they are, and a small bright one in them. */
const glowing = (mark: AirMark, wide: number, faint: number, core = mark.ink): AirMark[] => [
  { ...mark, wide: mark.wide * wide, alpha: mark.alpha * faint * 0.4 },
  { ...mark, wide: mark.wide * (1 + (wide - 1) * 0.6), alpha: mark.alpha * faint * 0.6 },
  { ...mark, wide: mark.wide * (1 + (wide - 1) * 0.26), alpha: mark.alpha * faint },
  { ...mark, ink: core },
];

type Maker = (index: number, much: number, time: number, stage: Size, ink: string) => AirMark[];

const MAKERS: Record<VideoEditAirKind, { many: (much: number) => number; make: Maker; ink: string; blend: GlobalCompositeOperation }> = {
  // Blades from outside the picture that point at its middle, which stays clear.
  rush: {
    many: (much) => 30 + much * 1.3,
    ink: '#ffffff',
    blend: 'source-over',
    make: (index, much, time, { width, height }, ink) => {
      const drawing = Math.floor(time * DRAWN + 1e-3);
      const angle = ((index + roll(index, drawing, 0)) / (30 + much * 1.3)) * 2 * Math.PI;
      const inner = 0.56 + roll(index, drawing, 1) * 0.36 - much * 0.0016;
      const at = (far: number) => ({ x: (width / 2) * (1 + Math.cos(angle) * far), y: (height / 2) * (1 + Math.sin(angle) * far) });
      return [{ ...at(1.5), to: at(inner), wide: Math.hypot(width, height) * (0.004 + roll(index, drawing, 2) * 0.007 * (1 + much / 60)), alpha: 0.5 + roll(index, drawing, 3) * 0.45, ink }];
    },
  },
  // Streaks from side to side, fewer across the middle, where the face is.
  streaks: {
    many: (much) => 12 + much * 0.6,
    ink: '#ffffff',
    blend: 'source-over',
    make: (index, _much, time, { width, height }, ink) => {
      const drawing = Math.floor(time * DRAWN + 1e-3);
      const y = height * (0.5 + (roll(index, drawing, 0) < 0.5 ? -1 : 1) * (0.1 + 0.4 * roll(index, drawing, 1)));
      const long = width * (0.2 + roll(index, drawing, 2) * 0.5);
      const middle = roll(index, drawing, 3) * width;
      const mark = { x: middle, y, wide: height * (0.0016 + roll(index, drawing, 4) * 0.006), alpha: 0.35 + roll(index, drawing, 5) * 0.5, ink };
      return [{ ...mark, to: { x: middle - long, y } }, { ...mark, to: { x: middle + long, y } }];
    },
  },
  dust: {
    many: (much) => 16 + much * 0.9,
    ink: '#fff3d6',
    blend: 'screen',
    make: (index, _much, time, { width, height }, ink) => {
      const own = (question: number) => roll(index, 0, question);
      const beat = Math.sin(time * (0.8 + own(5) * 1.6) + own(6) * 6.3);
      // A few hang near the lens: large, and hardly there.
      const near = own(7) ** 4;
      return glowing({
        x: width * wrap(own(0) + (own(1) - 0.35) * 0.05 * time + 0.008 * Math.sin(time * (0.4 + own(2)) + own(3) * 6.3)),
        y: height * wrap(own(4) - (0.006 + own(1) * 0.02) * time),
        wide: height * (0.005 + near * 0.022),
        alpha: (0.45 + own(8) * 0.5) * (0.7 + 0.3 * beat) * (1 - near * 0.6),
        ink,
      }, 2.6, 0.24);
    },
  },
  embers: {
    many: (much) => 14 + much * 0.9,
    ink: '#ff7a1f',
    blend: 'lighter',
    make: (index, _much, time, { width, height }, ink) => {
      const own = (question: number) => roll(index, 0, question);
      const [climb, sway] = [0.1 + own(1) * 0.24, 0.02 + own(2) * 0.03];
      const down = wrap(own(0) - climb * time);
      const turn = time * (1 + own(3) * 2) + own(4) * 6.3;
      const x = width * (wrap(own(5) + 0.02 * time) + sway * Math.sin(turn));
      const y = height * down;
      // It glows less as it climbs, and flickers all the way.
      const alpha = (0.6 + own(6) * 0.4) * Math.min(1, down * 2.4) * (0.75 + 0.25 * Math.sin(time * (9 + own(7) * 8) + own(4) * 6.3));
      const wide = height * (0.004 + own(8) ** 2 * 0.009);
      return [
        ...glowing({ x, y, wide, alpha, ink }, 3.2, 0.26, '#ffd08a'),
        { x, y, to: { x: x - width * sway * Math.cos(turn) * 0.2, y: y + height * climb * 0.14 }, wide: wide * 0.9, alpha: alpha * 0.7, ink },
      ];
    },
  },
  rain: {
    many: (much) => 50 + much * 2.2,
    ink: '#dfe9ff',
    blend: 'screen',
    make: (index, _much, time, { width, height }, ink) => {
      const own = (question: number) => roll(index, 0, question);
      const long = 0.06 + own(1) * 0.07;
      // Each drop comes down somewhere else the next time.
      const fallen = own(0) + (1.5 + own(1) * 0.8) * time;
      const y = wrap(fallen) * (1 + long * 2) - long;
      const x = roll(index, Math.floor(fallen), 2) * 1.2 - 0.1 - y * 0.1;
      return [{ x: width * x, y: height * y, to: { x: width * x + height * long * 0.13, y: height * (y - long) }, wide: height * (0.002 + own(3) * 0.0022), alpha: 0.28 + own(4) * 0.36, ink }];
    },
  },
  snow: {
    many: (much) => 30 + much * 1.5,
    ink: '#ffffff',
    blend: 'source-over',
    make: (index, _much, time, { width, height }, ink) => {
      const own = (question: number) => roll(index, 0, question);
      const near = own(1);
      return glowing({
        x: width * wrap(own(0) + 0.018 * Math.sin(time * (0.6 + own(2)) + own(3) * 6.3) + 0.012 * time),
        y: height * (wrap(own(4) + (0.06 + near * 0.14) * time) * 1.04 - 0.02),
        wide: height * (0.004 + near * near * 0.016),
        alpha: 0.5 + near * 0.4,
        ink,
      }, 1.7, 0.4);
    },
  },
};

/** Whether its colour is somebody's to choose: lines may be drawn in black. */
export const airIsLines = (kind: VideoEditAirKind): boolean => kind === 'rush' || kind === 'streaks';
export const airInk = (air: VideoEditAir): string => (airIsLines(air.kind) && air.ink) || MAKERS[air.kind].ink;
export const airBlend = (kind: VideoEditAirKind): GlobalCompositeOperation => MAKERS[kind].blend;

/** What is drawn at a moment of the film. */
export function airMarks(air: VideoEditAir, time: number, stage: Size): AirMark[] {
  const { many, make } = MAKERS[air.kind];
  const ink = airInk(air);
  return Array.from({ length: Math.round(many(air.much)) }, (_, index) => make(index, air.much, time, stage, ink)).flat();
}
