import { describe, expect, it } from 'vitest';

import { facesRefusedLately, faceToTurnAwayFirst, readFilmTries, withOwnNames, type FilmTry } from '@/lib/film-refusal-memory';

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

  it('does not take one of a family for another, in whatever order their names stand', () => {
    const elder = { screenName: 'THE ELDER', sourceNames: ['Kaede Mori', 'Mori'], look: 'A scar across her cheek.', marks: '' };
    const younger = { screenName: 'THE YOUNGER', sourceNames: ['Shun Mori', 'Shun', 'Mori'], look: 'Freckles.', marks: '' };
    const alone = (names: readonly string[]) => [film(true, [names, true])];
    expect(facesRefusedLately([elder, heron], [alone(younger.sourceNames), alone(younger.sourceNames)])).toEqual([]);
    expect(facesRefusedLately([younger, heron], [alone(['Mori Shun', 'Mori']), alone(['Mori Shun'])])).toEqual(['THE YOUNGER']);
    // A film that knew them by that one name alone may be of either.
    expect(facesRefusedLately([elder, heron], [alone(['Mori']), alone(['Mori'])])).toEqual(['THE ELDER']);
  });

  it.each([
    [['Kaede Mohri', 'Kaede', 'Mohri'], ['Kaede Mori', 'Kaede', 'Mori']],
    [['Goro Satou', 'Goro'], ['Sato Goro', 'Goro']],
    [['Mira D. Vance', 'Mira', 'Vance'], ['Mira Vance', 'Mira', 'Vance']],
    [['Mira Vance', 'Mira'], ['Captain Mira Vance', 'Mira']],
    [['Yūji Mori', 'Yūji', 'Mori'], ['Yuuji Mori', 'Yuuji', 'Mori']],
  ])('knows %j and %j for one character, whose full name is only spelled in two ways', (stored, listed) => {
    const refused = [film(true, [stored, true])];
    expect(facesRefusedLately([{ ...monk, sourceNames: listed }, heron], [refused, refused])).toEqual(['THE STRIPED MONK']);
  });

  it.each([
    [['Maki Mori', 'Mori'], ['Mai Mori', 'Mori']],
    [['Rin Mori', 'Mori'], ['Ren Mori', 'Mori']],
    [['Kaede Mohri', 'Mohri'], ['Shun Mohri', 'Mohri']],
    [['Mori Mori'], ['Mori Kaede']],
    [['Soldier 11'], ['Soldier 1']],
    [['King Goro II'], ['King Goro III']],
    [['Goro Sato'], ['Goro Sato Jr.']],
    [['Kaede Mori', 'Captain Mori'], ['Captain Shun Mori', 'Shun']],
    [['Goro', 'The King'], ['Ren', 'King of the Sea']],
    [['Tora Bozu', 'Fire Demon'], ['Aoi Sagi', 'Fire Demon Lord']],
  ])('does not know %j and %j for one character, however alike they are', (stored, listed) => {
    const refused = [film(true, [stored, true])];
    expect(facesRefusedLately([{ ...monk, sourceNames: listed }, heron], [refused, refused])).toEqual([]);
  });

  it('blames nobody by name while somebody it has no name for was to be seen as well', () => {
    const stranger = { ...monk, sourceNames: [] };
    const beside = (named: boolean, nameless: boolean, refused = true) => film(refused, [heron.sourceNames, named], [[], nameless]);
    const seen = [beside(true, true)];
    expect(facesRefusedLately([heron, stranger], [seen, seen])).toEqual([]);
    expect(faceToTurnAwayFirst([heron, stranger], [[...seen, ...seen]])).toBe('THE STRIPED MONK');
    // Refused again with only the stranger hidden, it was the other; with only the other hidden, it was not.
    const hidden = [...seen, beside(true, false)];
    expect(facesRefusedLately([heron, stranger], [hidden, hidden])).toEqual(['THE HERON']);
    const left = [...seen, beside(false, true)];
    expect(facesRefusedLately([heron, stranger], [left, left])).toEqual([]);
  });

  it('clears those it has no name for once as many of them passed', () => {
    const three = (refused: boolean, ...faces: boolean[]) => film(refused, [monk.sourceNames, faces[0]], [[], faces[1]], [[], faces[2]]);
    const passed = [three(true, true, true, true), three(false, false, true, true)];
    expect(facesRefusedLately(cast, [passed, passed])).toEqual(['THE STRIPED MONK']);
    // Of two, one was hidden as well when it passed: it may have been that one.
    const fewer = [three(true, true, true, true), three(false, false, true, false)];
    expect(facesRefusedLately(cast, [fewer, fewer])).toEqual([]);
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

  it('is not the one whose face has passed before, however marked, beside one it knows nothing of', () => {
    const stranger = { ...heron, screenName: 'THE STRANGER', sourceNames: [] };
    const passed = [film(false, [monk.sourceNames, true])];
    const own = [film(true, [monk.sourceNames, true], [[], true])];
    expect(faceToTurnAwayFirst([monk, stranger], [passed, own])).toBe('THE STRANGER');
    expect(faceToTurnAwayFirst([monk, stranger], [own])).toBe('THE STRIPED MONK');
  });
});

describe('the names a character has of their own', () => {
  const named = (...lists: string[][]) => lists.map((sourceNames, index) => ({ ...cast[index], sourceNames }));

  it('are not their series\', nor one that two of them bear', () => {
    expect(withOwnNames(named(['Storm Harbour', 'Aoi Sagi'], ['storm-harbour']), ['Storm Harbour']).map(({ sourceNames }) => sourceNames)).toEqual([['Aoi Sagi'], []]);
    expect(withOwnNames(named(['Shun Mori', 'Mori'], ['Kaede Mori', 'MORI']), []).map(({ sourceNames }) => sourceNames)).toEqual([['Shun Mori'], ['Kaede Mori']]);
    // A series named after its hero leaves them the rest of their name.
    expect(withOwnNames(named(['Aoi Sagi', 'Aoi'], ['Tora Bozu']), ['Aoi']).map(({ sourceNames }) => sourceNames)).toEqual([['Aoi Sagi'], ['Tora Bozu']]);
  });

  it('are none for two who are listed by the same ones: one person in two forms, or two strangers by their series', () => {
    // The series may be worded differently where it is listed, so the two cannot be told apart from here.
    expect(withOwnNames(named(['Storm Harbour'], ['Storm Harbour']), ['Storm Harbour Season 2']).map(({ sourceNames }) => sourceNames)).toEqual([[], []]);
    expect(withOwnNames([...named(['Aoi Sagi'], ['Aoi  Sagi']), { ...monk }], []).map(({ sourceNames }) => sourceNames)).toEqual([[], [], monk.sourceNames]);
    // The third is not blamed for them.
    const refused = [film(true, [[], true], [[], true], [monk.sourceNames, true])];
    expect(facesRefusedLately(cast, [refused, refused])).toEqual([]);
  });

  it('are all that a refusal is remembered by: nobody is hidden for another of their series', () => {
    const strangers = withOwnNames(named(['Storm Harbour'], ['Storm Harbour']), ['Storm Harbour']);
    const refused = [film(true, [['Storm Harbour'], true])];
    expect(facesRefusedLately(strangers, [refused, refused])).toEqual([]);
    // The run's own film still has somebody turn away: the one with the most to recognise.
    expect(faceToTurnAwayFirst(strangers, [refused, refused])).toBe('THE STRIPED MONK');
  });
});

describe('the tries a run stored', () => {
  it('reads what is well formed and leaves out the rest', () => {
    expect(readFilmTries([both(true), null, 3, { refused: 'yes' }, { at: 'x', refused: false, characters: [{ names: ['A', 4], face: true }, 'b'] }]))
      .toEqual([both(true), { at: 'x', refused: false, characters: [{ names: ['A'], face: true }] }]);
    expect(readFilmTries(undefined)).toEqual([]);
  });
});
