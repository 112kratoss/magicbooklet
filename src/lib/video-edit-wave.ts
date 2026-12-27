/**
 * A sound drawn along its strip in the row: bars side by side, each as tall as the loudest of the part
 * it stands for, after the volume there. So what is seen is what is heard. Pure.
 */
export interface EditSoundPeaks {
  /** The loudest of each even part of a stretch of the source, 0 to 1. None where it has no sound. */
  values: readonly number[];
  /** Where in the source the stretch begins, and how long it is. */
  from: number;
  seconds: number;
}

/** Below this a file is silent from end to end: some models put an empty track in every clip. */
const LEAST_HEARD = 0.003;
export const isHeard = ({ values }: EditSoundPeaks): boolean => values.some((peak) => peak > LEAST_HEARD);

/** Speech is a tenth as loud as a blow, and drawn a tenth as tall it is a line: quiet is drawn taller than it is. */
export const waveHeight = (loud: number): number => Math.sqrt(Math.min(1, Math.max(0, loud)));

/**
 * `count` bars of a source. `momentAt` is asked which moment of it stands at a bar's edge (bar 0 is between
 * 0 and 1), and `volumeAt` how loud it is there. Between two shots the row has room where no time goes by,
 * and what lies over it has no bar there.
 */
export function waveBars({ values, from: begins, seconds }: EditSoundPeaks, count: number, momentAt: (edge: number) => number, volumeAt: (edge: number) => number): number[] {
  const placeOf = (moment: number) => Math.max(0, Math.floor(((moment - begins) / seconds) * values.length));
  return Array.from({ length: Math.max(0, count) }, (_, index) => {
    const from = momentAt(index);
    const to = momentAt(index + 1);
    if (to <= from) return 0;
    const last = Math.min(values.length, Math.max(placeOf(from) + 1, placeOf(to)));
    let loudest = 0;
    for (let place = placeOf(from); place < last; place++) loudest = Math.max(loudest, values[place]);
    return waveHeight(loudest * volumeAt(index + 0.5));
  });
}
