import { describe, expect, it } from 'vitest';

import { facesRefusedLately, faceToTurnAwayFirst, readFilmTries, type FilmTry } from '@/lib/film-refusal-memory';

const heron = { screenName: 'THE HERON', sourceNames: ['Aoi Sagi', 'Sagi'], look: 'Tall, with white hair.', marks: 'white hair' };
const monk = { screenName: 'THE STRIPED MONK', sourceNames: ['Tora Bozu', '虎坊主'], look: 'Broad. Dark lines cross his forehead and cheeks.', marks: 'black facial lines; bare arms' };
const cast = [heron, monk];
const film = (refused: boolean, ...shown: ReadonlyArray<readonly [readonly string[], boolean]>): FilmTry => ({
  at: '2026-12-26T00:00:00.000Z', refused, characters: shown.map(([names, face]) => ({ names, face })),
});
const both = (refused: boolean) => film(refused, [heron.sourceNames, true], [monk.sourceNames, true]);

const withoutMonk = (refused: boolean) => film(refused, [heron.sourceNames, true], [monk.sourceNames, false]);
const withoutFaces = (refused: boolean) => film(refused, [heron.sourceNames, false], [monk.sourceNames, false]);

describe('whose face was refused lately', () => {
  it('blames nobody without two films refused with their face in them', () => {
    expect(facesRefusedLately(cast, [])).toEqual([]);
    expect(facesRefusedLately(cast, [[both(true)]])).toEqual([]);
    expect(facesRefusedLately(cast, [[both(true)], [film(true, [monk.sourceNames, false])]])).toEqual([]);
  });

  it('never judges by one person\'s run alone, however often its film was refused', () => {
    expect(facesRefusedLately(cast, [[both(true), both(true)]])).toEqual([]);
    expect(facesRefusedLately(cast, [[both(true), both(true), withoutMonk(true), withoutFaces(true)]])).toEqual([]);
    // Four of seven films passed when they were sent again unchanged, so one that passed without him proves little.
    expect(facesRefusedLately(cast, [[both(true), both(true), withoutMonk(false)]])).toEqual([]);
    expect(facesRefusedLately(cast, [[both(true), both(true), withoutMonk(false)], [both(true)]])).toEqual(['THE STRIPED MONK']);
  });

  it('clears whoever was hidden when the film was refused again', () => {
    const own = [both(true), both(true), withoutMonk(true), withoutFaces(false)];
    expect(facesRefusedLately(cast, [own, own])).toEqual(['THE HERON']);
  });

  it('blames no face for a film refused without one', () => {
    const own = [both(true), both(true), withoutMonk(true), withoutFaces(true)];
    expect(facesRefusedLately(cast, [own, own, own])).toEqual([]);
    // Of a film's cast only the known are kept: here somebody else was still to be seen.
    const beside = [film(true, [monk.sourceNames, true]), film(true, [monk.sourceNames, false]), film(false, [monk.sourceNames, false])];
    expect(facesRefusedLately(cast, [beside, beside])).toEqual([]);
  });

  it('clears whoever has passed with their face shown, and blames the other', () => {
    expect(facesRefusedLately(cast, [[both(true)], [both(true)], [withoutMonk(false)]])).toEqual(['THE STRIPED MONK']);
    // Passed unchanged on the second try, it was chance.
    expect(facesRefusedLately(cast, [[both(true), both(false)], [both(true), both(false)]])).toEqual([]);
  });

  it('knows a character by any of their names, however they are written', () => {
    const older = film(true, [['tora  bozu'], true]);
    expect(facesRefusedLately([monk], [[older], [older]])).toEqual([]);
    expect(facesRefusedLately(cast, [[older], [older]])).toEqual(['THE STRIPED MONK']);
    expect(facesRefusedLately(cast, [[film(true, [['虎坊主'], true])], [film(true, [['虎坊主'], true])]])).toEqual(['THE STRIPED MONK']);
  });

  it('lets a face back in once it passes more than now and then', () => {
    const alone = (refused: boolean) => [film(refused, [monk.sourceNames, true])];
    expect(facesRefusedLately(cast, [alone(true), alone(true), alone(false)])).toEqual([]);
    expect(facesRefusedLately(cast, [alone(true), alone(true), alone(true), alone(true), alone(false)])).toEqual(['THE STRIPED MONK']);
  });

  it('never keeps everybody\'s face away from the start', () => {
    expect(facesRefusedLately(cast, [[both(true)], [both(true)]])).toEqual(['THE STRIPED MONK']);
  });
});

describe('whose face is turned away first after a refusal', () => {
  it('is the one with a history, then the one whose face is most marked, then the first', () => {
    const alone = [film(true, [heron.sourceNames, true])];
    expect(faceToTurnAwayFirst(cast, [alone, alone])).toBe('THE HERON');
    // One film is enough here: this run's own was refused, and somebody has to turn away.
    expect(faceToTurnAwayFirst(cast, [alone])).toBe('THE HERON');
    expect(faceToTurnAwayFirst(cast, [])).toBe('THE STRIPED MONK');
    expect(faceToTurnAwayFirst([heron, { ...monk, look: 'Broad.', marks: '' }], [])).toBe('THE HERON');
    expect(faceToTurnAwayFirst([], [])).toBeNull();
  });
});

describe('the tries a run stored', () => {
  it('reads what is well formed and leaves out the rest', () => {
    expect(readFilmTries([both(true), null, 3, { refused: 'yes' }, { at: 'x', refused: false, characters: [{ names: ['A', 4], face: true }, 'b'] }]))
      .toEqual([both(true), { at: 'x', refused: false, characters: [{ names: ['A'], face: true }] }]);
    expect(readFilmTries(undefined)).toEqual([]);
  });
});
