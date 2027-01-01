import { describe, expect, it } from 'vitest';

import { VIDEO_EDIT_RATES, editTime, type VideoEditDoc } from '@/lib/video-edit-doc';
import { addLayer, addShots, addSound, addText, setJoin, setShot, setSound, setText, trimShot } from '@/lib/video-edit-ops';
import { putPlace } from '@/lib/video-edit-moments';
import {
  DUCKED_VOLUME,
  editClock,
  filmPicture,
  fitRow,
  framePlaceAt,
  layOutRow,
  layerOpacityAt,
  pictureStep,
  planOnPictures,
  planVideoEdit,
  rowFrom,
  screenAt,
  shotAt,
  shotVolumeAt,
  snapMarks,
  snapTime,
  soundVolumeAt,
  sourceTime,
  LEAST_SHOT_WIDTH,
  SEAM_WIDTH,
} from '@/lib/video-edit-time';

import { creationId, editOf, made, picture } from './video-edit-test-support';

const joined = (kind: 'fade' | 'black', seconds = 1): VideoEditDoc => {
  const doc = editOf(5, 6, 4);
  return made(setJoin(doc, doc.shots[1].id, { kind, seconds }));
};
const music = { role: 'music' as const, source: { kind: 'creation' as const, id: creationId(30) }, name: 'Theme', seconds: 60 };

describe('a film on whole pictures', () => {
  /** The shot each picture of the film shows, as the file has it. */
  const shown = (doc: VideoEditDoc, rate: number) => {
    const plan = planOnPictures(planVideoEdit(doc), rate);
    return Array.from({ length: Math.round(plan.length * rate) }, (_, picture) => screenAt(plan, picture / rate));
  };

  it.each([24, 30, 60])('changes shots on the picture the cut is on, at %i a second, however many cuts there are', (rate) => {
    // Cuts at every kind of place between two pictures.
    const pictures = [16, 25, 7, 31, 50, 13, 2, 40, 29, 11, 23, 5];
    const doc = editOf(...pictures.map((count) => count / rate));
    const each = shown(doc, rate).map(({ shots }) => shots[0].placed.index);
    expect(pictures.map((_, index) => each.filter((shot) => shot === index).length)).toEqual(pictures);
  });

  it('shows the first picture of a shot on its cut and never one that was cut away', () => {
    const rate = 30;
    const doc = editOf(1 / 3, 2 / 3, 1 / 3, 1);
    const plan = planOnPictures(planVideoEdit(doc), rate);
    plan.shots.forEach((placed) => {
      expect(sourceTime(placed, placed.start)).toBe(0);
      expect(sourceTime(placed, placed.end - 1 / rate) * rate).toBeCloseTo(Math.round((placed.end - placed.start) * rate) - 1, 1);
    });
  });

  it('keeps a transition as long as it is, and lets go of the shot before when it is over', () => {
    let doc = editOf(5, 6);
    doc = made(setJoin(doc, doc.shots[1].id, { kind: 'fade', seconds: 0.5 }));
    const both = shown(doc, 24).filter(({ shots }) => shots.length === 2);
    expect(both).toHaveLength(12);
    expect(both[0].shots[1].come).toBe(0);
    // Its sound keeps the times it had: it is not made of pictures.
    const plan = planVideoEdit(made(addSound(doc, 1.237, { role: 'voice', source: { kind: 'creation', id: creationId(3) }, name: 'Line', seconds: 1 })));
    expect(planOnPictures(plan, 24).sounds).toEqual(plan.sounds);
  });
});

describe('where an edit stands in time', () => {
  it('lays shots one after the other, and a join over both', () => {
    expect(planVideoEdit(editOf(5, 6, 4)).shots.map(({ start, end }) => [start, end])).toEqual([[0, 5], [5, 11], [11, 15]]);
    const plan = planVideoEdit(joined('fade'));
    expect(plan.shots.map(({ start, end }) => [start, end])).toEqual([[0, 5], [4, 10], [10, 14]]);
    expect(plan.length).toBe(14);
    expect(planVideoEdit(joined('black')).length).toBe(15);
  });

  it('never lets a join take more than half of either shot', () => {
    let doc = editOf(5, 1);
    doc = made(setJoin(doc, doc.shots[1].id, { kind: 'fade', seconds: 2 }));
    expect(planVideoEdit(doc).shots[1]).toMatchObject({ start: 4.5, end: 5.5, join: 0.5 });
  });

  it('knows the shot at a moment and the place in its source', () => {
    let doc = editOf(5, 6);
    doc = made(trimShot(doc, doc.shots[1].id, { in: 2 }));
    doc = made(setShot(doc, doc.shots[1].id, { speed: 2 }));
    const plan = planVideoEdit(doc);
    expect(plan.length).toBe(7);
    const second = shotAt(plan, 6)!;
    expect(second.index).toBe(1);
    expect(sourceTime(second, 6)).toBe(4);
    // The last picture that is used, and not the first that was cut away.
    expect(sourceTime(second, 99)).toBe(5.996);
    expect(shotAt(plan, 5)!.index).toBe(1);
    expect(shotAt(plan, 4.999)!.index).toBe(0);
    expect(shotAt(planVideoEdit(editOf()), 0)).toBeNull();
  });

  it('shows both shots through a fade, and one shot and a colour through a dip', () => {
    const fade = planVideoEdit(joined('fade'));
    expect(screenAt(fade, 3.9).shots.map((shot) => shot.placed.index)).toEqual([0]);
    const half = screenAt(fade, 4.5);
    expect(half.shots.map((shot) => [shot.placed.index, shot.come])).toEqual([[0, 1], [1, 0.5]]);
    expect(half.dip).toBeNull();
    const dip = planVideoEdit(joined('black'));
    expect(screenAt(dip, 5).dip).toEqual({ ink: '#000000', amount: 1 });
    expect(screenAt(dip, 4.75).dip?.amount).toBeCloseTo(0.5);
    expect(screenAt(dip, 5.25).dip?.amount).toBeCloseTo(0.5);
    expect(screenAt(dip, 4.4).dip).toBeNull();
    expect(screenAt(dip, 4.75).shots.map((shot) => shot.placed.index)).toEqual([0]);
  });

  it('fades sound with its picture: never two shots at full, never a gap', () => {
    const plan = planVideoEdit(joined('fade'));
    for (const time of [4, 4.25, 4.5, 4.75, 4.999]) {
      expect(shotVolumeAt(plan, plan.shots[0], time) + shotVolumeAt(plan, plan.shots[1], time)).toBeCloseTo(1);
    }
    let doc = editOf(5);
    doc = made(setShot(doc, doc.shots[0].id, { fadeIn: 1, fadeOut: 2, volume: 0.5 }));
    const one = planVideoEdit(doc);
    expect(shotVolumeAt(one, one.shots[0], 0.5)).toBeCloseTo(0.25);
    expect(shotVolumeAt(one, one.shots[0], 2)).toBeCloseTo(0.5);
    expect(shotVolumeAt(one, one.shots[0], 4)).toBeCloseTo(0.25);
    doc = made(setShot(doc, doc.shots[0].id, { muted: true }));
    expect(shotVolumeAt(planVideoEdit(doc), planVideoEdit(doc).shots[0], 2)).toBe(0);
  });

  it('brings music down under a voice and back again', () => {
    let doc = made(addSound(editOf(10, 10), 0, music));
    doc = made(addSound(doc, 5, { ...music, role: 'voice', name: 'Line', seconds: 2 }));
    doc = made(setSound(doc, doc.sounds[0].id, { volume: 1, fadeOut: 0 }));
    const plan = planVideoEdit(doc);
    const theme = plan.sounds[0];
    expect(soundVolumeAt(plan, theme, 2)).toBeCloseTo(1);
    expect(soundVolumeAt(plan, theme, 6)).toBeCloseTo(DUCKED_VOLUME);
    expect(soundVolumeAt(plan, theme, 4.85)).toBeGreaterThan(DUCKED_VOLUME);
    expect(soundVolumeAt(plan, theme, 9)).toBeCloseTo(1);
    const loud = planVideoEdit(made(setSound(doc, doc.sounds[0].id, { duck: false })));
    expect(soundVolumeAt(loud, loud.sounds[0], 6)).toBeCloseTo(1);
  });

  it('stops what hangs from a shot at the end of the film, and moves it when the shot moves', () => {
    let doc = made(addText(editOf(5, 6), 10, 'The end'));
    doc = made(setText(doc, doc.texts[0].id, { seconds: 8 }));
    expect(planVideoEdit(doc).texts[0]).toMatchObject({ start: 10, end: 11 });
    doc = made(trimShot(doc, doc.shots[0].id, { out: 3 }));
    expect(planVideoEdit(doc).texts[0]).toMatchObject({ start: 8, end: 9 });
    const layered = made(addLayer(editOf(5), 1, picture(8, 2)));
    const placed = planVideoEdit(layered).layers[0];
    expect([placed.start, placed.end]).toEqual([1, 3]);
    expect(layerOpacityAt({ ...placed, item: { ...placed.item, fade: 1 } }, 1.5)).toBeCloseTo(0.5);
  });
});

describe('the row of shots in pixels', () => {
  const plan = planVideoEdit(joined('fade'));
  const row = layOutRow(plan, 30);

  it('leaves room between shots, and goes there and back', () => {
    expect(row.tiles.map(({ x, width }) => [x, width])).toEqual([[0, 150], [194, 180], [418, 120]]);
    expect(row.width).toBe(538);
    for (const time of [0, 1.234, 3.5, 4.8, 7, 9.9, 12, 14]) expect(row.timeAt(row.xAt(time))).toBeCloseTo(time, 1);
  });

  it('ends what ends at a cut with the shot before it, not past the room after it', () => {
    const cuts = layOutRow(planVideoEdit(editOf(5, 6, 4)), 30);
    expect([cuts.endAt(5), cuts.xAt(5)]).toEqual([150, 194]);
    expect(cuts.endAt(15)).toBe(cuts.width);
    // Anywhere else it ends where it is.
    for (const time of [1, 4.5, 7, 12]) expect(Math.abs(cuts.endAt(time) - cuts.xAt(time))).toBeLessThanOrEqual(0.6);
    expect(layOutRow(planVideoEdit(editOf()), 30).endAt(3)).toBe(0);
  });

  it('only ever moves forward', () => {
    let last = -1;
    for (let time = 0; time <= plan.length; time += 0.05) {
      const x = row.xAt(time);
      expect(x).toBeGreaterThanOrEqual(last);
      last = x;
    }
  });

  it('keeps a short shot wide enough to press, and reads inside it', () => {
    let doc = editOf(5, 5);
    doc = made(trimShot(doc, doc.shots[0].id, { out: 0.2 }));
    const short = layOutRow(planVideoEdit(doc), 20);
    expect(short.tiles[0].width).toBe(44);
    expect(short.timeAt(22)).toBeCloseTo(0.1);
  });

  /** The row as "Show all of it" has it. */
  const fitted = (film: VideoEditDoc, width: number) => {
    const all = planVideoEdit(film);
    const view = fitRow(all, width);
    return { view, row: layOutRow(all, view.scale, view) };
  };

  it('fits a short film to a width with a finger’s room between its shots, and no nearer than can be read', () => {
    const { view, row: whole } = fitted(joined('fade'), 1000);
    expect(view).toMatchObject({ seam: SEAM_WIDTH, least: LEAST_SHOT_WIDTH });
    expect(whole.width).toBe(1000);
    expect(fitRow(planVideoEdit(editOf(1)), 4000).scale).toBe(80);
    expect(fitRow(planVideoEdit(editOf()), 1000).scale).toBe(40);
  });

  it.each([
    ['a long shot among many short ones', [14.5, ...Array.from({ length: 21 }, (_, index) => 0.6 + (index % 5) * 0.7)]],
    ['a hundred cuts', Array.from({ length: 100 }, (_, index) => 0.4 + (index % 7) * 0.9)],
    ['as many shots as an edit holds', Array.from({ length: 250 }, (_, index) => 0.5 + (index % 3))],
    ['three shots of three minutes', [180, 200, 170]],
  ])('has the whole film in the width, whatever it is made of: %s', (_name, seconds) => {
    const { row: whole, view } = fitted(editOf(...seconds), 889);
    expect(whole.tiles).toHaveLength(seconds.length);
    expect(whole.width).toBeLessThanOrEqual(889);
    expect(whole.width).toBeGreaterThan(885);
    // None is lost, none lies on another, and a longer one is never drawn narrower than a shorter one.
    whole.tiles.forEach(({ x, width }, index) => {
      expect(width).toBeGreaterThanOrEqual(1);
      if (index > 0) expect(x).toBeGreaterThanOrEqual(whole.tiles[index - 1].x + whole.tiles[index - 1].width);
      seconds.forEach((long, other) => {
        if (long >= seconds[index] + 0.5) expect(whole.tiles[other].width).toBeGreaterThanOrEqual(width - 1);
      });
    });
    expect(view.seam).toBeLessThanOrEqual(SEAM_WIDTH);
    for (const time of [0, 7.3, 14.9]) expect(Math.abs(whole.timeAt(whole.xAt(time)) - time)).toBeLessThan(0.002 + 1 / view.scale);
  });

  it('gives the room back as the row is looked at from nearer, and never less than when all of it is seen', () => {
    const many = fitRow(planVideoEdit(editOf(...Array.from({ length: 22 }, () => 2))), 889);
    expect(many.seam).toBeLessThan(12);
    expect(rowFrom(many, many.scale)).toEqual(many);
    expect(rowFrom(many, many.scale / 2)).toEqual({ ...many, scale: many.scale / 2 });
    const nearer = rowFrom(many, many.scale * 2);
    expect(nearer.seam).toBeCloseTo(many.seam * 2);
    expect(nearer.least).toBeCloseTo(many.least * 2);
    expect(rowFrom(many, 240)).toEqual({ scale: 240, seam: SEAM_WIDTH, least: LEAST_SHOT_WIDTH });
  });

  it('snaps to a cut that is near and to nothing that is not', () => {
    const marks = snapMarks(plan);
    expect(marks).toEqual([0, 4, 5, 10, 14]);
    expect(snapTime(4.06, marks, 0.1)).toBe(4);
    expect(snapTime(7, marks, 0.1)).toBe(7);
    expect(snapMarks(planVideoEdit(made(addText(editOf(5), 1, 'Hi'))), undefined)).toContain(1);
  });

  it('writes a clock to the tenth', () => {
    expect([editClock(0), editClock(7.44), editClock(59.96), editClock(125.3)]).toEqual(['0:00.0', '0:07.4', '1:00.0', '2:05.3']);
  });
});

describe('the pictures of a film', () => {
  it.each([...VIDEO_EDIT_RATES])('are stepped through one after another at %i a second, and none is counted twice', (rate) => {
    let time = 0;
    for (let picture = 1; picture <= rate * 4; picture++) {
      expect(filmPicture(time, rate)).toBe(picture);
      // As the arrow key does it. The player holds a moment to a thousandth of a second.
      time = editTime(picture / rate);
    }
  });

  it('change on every second one in a shot that is drawn on twos, wherever it begins', () => {
    const doc = editOf(3.042, 5);
    const [, placed] = planVideoEdit(made(setShot(doc, doc.shots[1].id, { drawn: 12 }))).shots;
    expect(Array.from({ length: 8 }, (_, index) => pictureStep(placed, (73 + index) / 24))).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
    expect(Array.from({ length: 8 }, (_, index) => pictureStep(placed, editTime((73 + index) / 24)))).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
  });

  it('move in steps over a still picture that is told to, and only there', () => {
    const doc = made(addShots(editOf(5), [picture(8)]));
    const [film, still] = doc.shots.map(({ id }) => id);
    const moving = (id: string) => made(setShot(doc, id, { drawn: 12, frame: { move: 'in', pace: 'even' } }));
    const parts = (each: VideoEditDoc, from: number) => Array.from({ length: 6 }, (_, index) => Math.round(screenAt(planVideoEdit(each), from + index / 24).shots[0].part * 1000) / 1000);
    // Four seconds of it: each step is a twelfth of a second, held for two pictures.
    expect(parts(moving(still), 5)).toEqual([0, 0, 0.021, 0.021, 0.042, 0.042]);
    // A clip's own drawings go by steps, and the camera over it as smoothly as ever.
    expect(new Set(parts(moving(film), 0)).size).toBe(6);
    const placed = made(putPlace(made(putPlace(moving(still), still, 5)), still, 7, { zoom: 2 }));
    const zooms = Array.from({ length: 4 }, (_, index) => framePlaceAt(planVideoEdit(placed).shots[1], 6 + index / 24).zoom);
    expect(zooms[0]).toBe(zooms[1]);
    expect(zooms[2]).toBe(zooms[3]);
    expect(zooms[2]).toBeGreaterThan(zooms[0]);
  });
});
