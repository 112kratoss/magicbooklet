import { describe, expect, it } from 'vitest';

import {
  buildMangaDirectionPrompt,
  composeMangaBrief,
  MANGA_BRIEF_MAX_LENGTH,
  MANGA_DIRECTION_SCHEMA,
  MANGA_REVIEW_PROMPT,
  MANGA_REVIEW_SCHEMA,
  mangaDirectionRequest,
  mangaLeastHits,
  mangaLongTakes,
  mangaReviewRequest,
  mangaShotCount,
  mangaSpokenSeconds,
  readMangaFilmPlan,
  repairMangaPlan,
  replacesTheCast,
  slownessOf,
  spellScreenNames,
  type DirectedFilm,
} from '@/lib/manga-film-direction';
import type { MangaLine, MangaMoment } from '@/lib/manga-page-reading';
import { ANIME_STUDIO_VIDEO_MODEL_ID } from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';
import { startPromptMaxLength } from '../../ugc-mobile/lib/model-catalog/provider-prompt-limits';

const said = (speaker: string, spoken: string, kind: MangaLine['kind'] = 'speech'): MangaLine => ({ kind, speaker, words: spoken, spoken });
const moment = (text: string, lines: MangaLine[] = []): MangaMoment => ({
  page: 1, box: null, moment: text, camera: 'a wide shot', lines, sounds: [], weight: 5, leaveOut: false, seconds: 5,
});
const FILM: DirectedFilm = {
  cast: [
    { screenName: 'THE RED HAIRED COOK', look: 'Broad and barrel-chested. Cropped red hair, green eyes. A white apron over a black shirt.', marks: 'cropped red hair; the white apron', voice: 'a deep growl' },
    { screenName: 'THE WAITER', look: 'Thin and quick. Slicked silver hair. A burgundy waistcoat.', marks: 'silver hair; the burgundy waistcoat', voice: 'light and amused' },
  ],
  moments: [moment('THE RED HAIRED COOK charges.'), moment('THE WAITER trips him.', [said('THE WAITER', 'Mind the step.')]), moment('He crashes through the pass.')],
  language: 'English', place: 'A steel kitchen.', light: 'Hard white light.', colours: 'Steel and flame.',
  durationSeconds: 15, aspectRatio: '16:9', givenFrame: null,
};
const shot = (atMoment: number, act: string, change: Record<string, unknown> = {}) => ({ act, atMoment, camera: 'Tracking low.', says: [], seconds: 1.5, ...change });
const SHOTS = [
  shot(1, 'The red-haired cook hurls a pan and charges.'), shot(1, 'THE WAITER ducks it, the pan dents the wall.'), shot(1, 'The cook swings left, right; both glance off a tray.'),
  shot(2, 'THE WAITER slides over the counter and hooks the ankle.'), shot(2, 'He grins.', { says: [1], camera: 'Close on the face.' }),
  shot(3, 'THE RED HAIRED COOK flies.'), shot(3, 'He tears the pass off its bolts.'), shot(3, 'Plates burst around him.'),
];
const answer = (change: Record<string, unknown> = {}) => ({
  actionFilm: true, approach: '', audio: 'Clanging steel.', cameraLife: 'Chases them.', firstFrame: 'A pan fills the air.', geography: 'The cook drives right.',
  movement: [{ screenName: 'the red-haired cook', moves: 'Straight lines, all weight.' }], physics: 'Steel dents.', worldRules: '', shots: SHOTS, ...change,
});
const plan = (change: Record<string, unknown> = {}, film = FILM) => readMangaFilmPlan(answer(change), film)!;
const total = (shots: ReadonlyArray<{ seconds: number }>) => shots.reduce((all, { seconds }) => all + seconds, 0);

describe('a director who puts others in the place of the cast', () => {
  it('is known by what it says, as the strong model said it of known characters', () => {
    // From its own plans of 2026-12-26, and the last from the brief of a finished film with the wrong person in it.
    for (const worldRules of [
      'Use original designs: a crystalline duelist and an angular obsidian commander.',
      'Retain the screen names as production labels only.',
      'Original adult fighters with distinct silhouettes and graphic identities.',
      'Use two original adult fighters with distinct new character designs, consistent throughout.',
      'Unarmed combat only. Use original character identities and consistent model sheets.',
      'Original supernatural fighters: a ceramic-masked aerial adept and a stone automaton.',
      'Original character models with distinct silhouettes and graphic motifs, consistent throughout.',
    ]) expect(replacesTheCast(answer({ worldRules }), FILM), worldRules).toBe(true);
    expect(replacesTheCast(answer({ approach: 'Use an original quartet rather than recreating the recognizable copyrighted characters.' }), FILM)).toBe(true);
  });

  it('is known by the names, when it gave everybody another', () => {
    const renamed = SHOTS.map((entry) => ({ ...entry, act: 'THE KITE catches THE MILL\'s blade and ducks THE MANTLE.' }));
    const movement = [{ screenName: 'THE KITE', moves: 'Glides.' }, { screenName: 'THE MILL', moves: 'Turns.' }];
    expect(replacesTheCast(answer({ shots: renamed, movement }), FILM)).toBe(true);
    // Told as "he" and "she" they are still themselves, and a film of nobody in particular has nobody to replace.
    expect(replacesTheCast(answer({ shots: [shot(1, 'He slides past her and swings.')] }), FILM)).toBe(false);
    expect(replacesTheCast(answer({ shots: renamed, movement }), { ...FILM, moments: [moment('The bridge falls.')] })).toBe(false);
  });

  it('is known when it renames one of two, and not for a short name or a crowd', () => {
    const acts = (...own: string[]) => own.map((act) => shot(1, act));
    const two = { ...FILM, moments: [moment('THE RED HAIRED COOK charges THE WAITER.'), moment('THE WAITER trips THE RED HAIRED COOK.')] };
    expect(replacesTheCast(answer({ shots: acts('THE RED HAIRED COOK swings at THE KITE.', 'THE KITE trips him.') }), two)).toBe(true);
    expect(replacesTheCast(answer({ shots: acts('THE COOK swings, THE WAITER ducks.', 'THE CROWD scatters.') }), two)).toBe(false);
    expect(replacesTheCast(answer({ shots: acts('THE COOK swings at him.', 'He trips over THE PASS.') }), { ...two, gist: 'He crashes through THE PASS.' })).toBe(false);
    // A reviewer has only the acts it puts right.
    expect(replacesTheCast({ faults: [{ shot: 1, repairedAct: 'THE KITE trips THE MILL.' }] }, two)).toBe(true);
    expect(replacesTheCast({ faults: [{ shot: 1, repairedAct: 'THE COOK stumbles over the rail.' }] }, two)).toBe(false);
  });

  it('is known however much of a name it keeps, and by whole names only', () => {
    const duel = { ...FILM, cast: [{ ...FILM.cast[0], screenName: 'THE WHITE HAIRED FIGHTER' }, { ...FILM.cast[1], screenName: 'THE HORNED KING' }],
      moments: [moment('THE WHITE HAIRED FIGHTER kicks THE HORNED KING in the dark.'), moment('THE HORNED KING falls.')] };
    const film = (...acts: string[]) => answer({ movement: [], shots: acts.map((act) => shot(1, act)) });
    for (const act of ['THE SILVER FIGHTER kicks THE OBSIDIAN KING.', 'THE WHITE HAIRED FIGHTER kicks THE CRYSTAL KING.', 'THE DARK DUELIST trips THE HORNED KING.', 'THE KÖNIG kicks THE WHITE HAIRED FIGHTER.']) {
      expect(replacesTheCast(film(act), duel), act).toBe(true);
    }
    for (const act of ['THE WHITE FIGHTER kicks THE KING through THE CROWD.', 'THE WHITE HAIRED FIGHTER kicks the king through THE RAIL.', 'WHF kicks KING through THE RAIL.']) {
      expect(replacesTheCast(film(act), duel), act).toBe(false);
    }
    const repaired = (repairedAct: string) => ({ faults: [{ shot: 1, repairedAct }] });
    expect(replacesTheCast(repaired('THE CRYSTAL KING falls.'), duel)).toBe(true);
    expect(replacesTheCast(repaired('THE HORNED KING crashes through THE CROWD.'), duel, 'THE CROWD scatters.')).toBe(false);
    const owner = { ...duel, cast: [...duel.cast, { ...FILM.cast[0], screenName: 'THE CAFÉ OWNER' }] };
    expect(replacesTheCast(repaired('THE CAFÉ OWNER ducks.'), owner)).toBe(false);
    for (const worldRules of ['The film features original adult fighters.', 'Wholly original fighters clash.', 'Use original model sheets.', 'It has an entirely original cast.']) {
      expect(replacesTheCast(answer({ worldRules }), FILM), worldRules).toBe(true);
    }
  });

  it('is not one who only speaks of the world', () => {
    expect(replacesTheCast(answer(), FILM)).toBe(false);
    // A story of clones has an original of its own.
    const clones = { ...FILM, gist: 'Copies of THE WAITER surround the original.' };
    expect(replacesTheCast(answer({ worldRules: 'Copies fade; use original figures as the anchor.' }), clones)).toBe(false);
    for (const worldRules of ['The original blade returns to its sheath.', 'Each new figure of smoke fades in a second.', 'The design on the floor lights up.', 'Two distinct shockwaves cross.', 'He wears his trademark grin.', 'The door swings back to its original place as two figures collide.', 'The original fighter bursts through.']) {
      expect(replacesTheCast(answer({ worldRules }), FILM), worldRules).toBe(false);
    }
  });

  it('is told beforehand that the looks are not theirs to choose', () => {
    expect(buildMangaDirectionPrompt({ durationSeconds: 15, opensOnPicture: false })).toMatch(/worldRules: .*looks are settled/);
  });
});

describe('who a shot names', () => {
  it('is written out in full: the film model is told of nobody called WHF', () => {
    const cast = [{ ...FILM.cast[0], screenName: 'THE WHITE HAIRED FIGHTER' }, { ...FILM.cast[1], screenName: 'THE MARKED RITUALIST' }];
    const full = (act: string, own = cast) => readMangaFilmPlan(answer({ shots: [shot(1, act)] }), { ...FILM, cast: own })!.shots[0].act;
    expect(full('RITUALIST\'s knee meets WHF\'s crossed forearms, and THE RITUALIST skids.'))
      .toBe('THE MARKED RITUALIST\'s knee meets THE WHITE HAIRED FIGHTER\'s crossed forearms, and THE MARKED RITUALIST skids.');
    expect(full('The white-haired fighter ducks THE MARKED RITUALIST.')).toBe('THE WHITE HAIRED FIGHTER ducks THE MARKED RITUALIST.');
    // A name of theirs, a word of the story, a cry and a camera's shorthand are nobody's initials.
    const named = (...screenNames: string[]) => screenNames.map((screenName) => ({ ...FILM.cast[0], screenName }));
    for (const [own, act] of [
      [named('THE DJ', 'THE DARK JUDGE'), 'THE DJ kicks THE DARK JUDGE.'],
      [named('THE MASKED MAN', 'THE MUTE ARMED NUN'), 'THE MASKED MAN sweeps THE MUTE ARMED NUN.'],
      [named('THE TWR GUARD', 'THE TALL WHITE RIDER'), 'THE TWR GUARD ducks THE TALL WHITE RIDER.'],
      [named('THE BIG ANGRY MAN', 'THE SILENT HOODED HUNTER'), 'BAM, a fist lands. SHH, and SFX of a door.'],
      [named('THE PALE OLD VETERAN', 'THE LONE SAMURAI'), 'POV of the blade, LS, racing round.'],
    ] as const) expect(full(act, [...own]), act).toBe(act);
    const story = { ...FILM, cast: named('THE BLACK KNIGHT TYRANT', 'THE WAITER'), moments: [moment('THE WAITER slams the door of the BKT van.')] };
    expect(readMangaFilmPlan(answer({ shots: [shot(1, 'THE WAITER kicks the BKT door.')] }), story)!.shots[0].act).toBe('THE WAITER kicks the BKT door.');
    const camera = (words: string) => readMangaFilmPlan(answer({ shots: [shot(1, 'WHF turns.', { camera: words })] }), { ...FILM, cast })!.shots[0].camera;
    expect(camera('WHF on the left, close on RITUALIST.')).toBe('WHF on the left, close on THE MARKED RITUALIST.');
    // A name just written is not read again.
    expect(full('KNT kicks RIDER.', named('THE KNIGHT OF THORNS RIDER', 'THE KIND NIGHT TAILOR'))).toBe('THE KIND NIGHT TAILOR kicks THE KNIGHT OF THORNS RIDER.');
    // A word two of them share is nobody's, and neither are initials two of them share.
    const both = [cast[0], { ...FILM.cast[1], screenName: 'THE WELL HIDDEN FIGHTER' }];
    expect(full('FIGHTER trips WHF.', both)).toBe('FIGHTER trips WHF.');
    expect(buildMangaDirectionPrompt({ durationSeconds: 15, opensOnPicture: false })).toMatch(/in full every time, never by initials/);
  });
});

describe('a caption in a fight', () => {
  it('has no speaker to stand still', () => {
    const film = { ...FILM, moments: [moment('THE RED HAIRED COOK charges.', [said('', 'That night, the kitchen fell.', 'narration')]), moment('THE WAITER trips him.', [said('THE WAITER', 'Mind the step.')])] };
    const shots = [shot(1, 'THE RED HAIRED COOK charges.', { says: [1], aHits: [] }), shot(2, 'THE WAITER hooks the ankle.', { says: [2], aHits: ['hook'] })];
    const direction = answer({ shots });
    expect(slownessOf(direction, readMangaFilmPlan(direction, film)!, film).join(' ')).not.toMatch(/speaker stands still/);
    const mute = answer({ shots: [shots[0], shot(2, 'THE WAITER grins.', { says: [2], aHits: [] })] });
    expect(slownessOf(mute, readMangaFilmPlan(mute, film)!, film).join(' ')).toMatch(/Shot 2: the speaker stands still/);
  });
});

describe('asking for the direction', () => {
  it('asks for a fight in shots that hold several hits, at full speed', () => {
    expect(mangaShotCount(15)).toEqual({ least: 7, most: 10 });
    expect(mangaShotCount(5).least).toBeGreaterThanOrEqual(3);
    const prompt = buildMangaDirectionPrompt({ durationSeconds: 15, opensOnPicture: false });
    expect(prompt).toContain('7 to 10 shots for these 15 seconds');
    expect(prompt).toContain('Never write slow motion');
    for (const field of MANGA_DIRECTION_SCHEMA.required as string[]) expect(prompt).toMatch(new RegExp(field));
  });

  it('asks for the hits by number, more of them the longer nobody speaks', () => {
    // 1.3 big moves a second and more are what came out fast in the finished films, and a director
    // writes the least it is asked for (2026-12-24).
    expect(mangaLeastHits(15, 0)).toBe(29);
    expect(mangaLeastHits(15, 1.8)).toBe(25);
    expect(mangaLeastHits(5, 0)).toBe(10);
    expect(mangaLeastHits(45, 0)).toBe(54);
    expect(mangaLeastHits(15, 15)).toBe(0);
    expect(buildMangaDirectionPrompt({ durationSeconds: 15, opensOnPicture: false, spokenSeconds: 1.8 })).toContain('at least 25 hits');
    expect(buildMangaDirectionPrompt({ durationSeconds: 15, opensOnPicture: false })).toContain('at least 29 hits');
  });

  it('has the hits of a shot listed before the shot is written', () => {
    // The models fill an answer in the order of its fields' names.
    const shots = (MANGA_DIRECTION_SCHEMA.properties as { shots: { items: { required: string[] } } }).shots.items.required;
    expect([...shots].sort((a, b) => (a < b ? -1 : 1))[0].toLowerCase()).toBe('ahits');
    expect([...shots].sort((a, b) => a.localeCompare(b))[1]).toBe('aHits');
  });

  it('tells it that small steps are what looks slow, and that no blow comes twice running', () => {
    const prompt = buildMangaDirectionPrompt({ durationSeconds: 15, opensOnPicture: false });
    expect(prompt).toMatch(/Never describe what a wrist, fingers, eyes, a breath or a weight shift do/);
    expect(prompt).toMatch(/Never the same kind of hit twice running/);
    expect(prompt).toMatch(/both bodies head to foot, one continuous take/);
    // What flies about after a blow was counted as hits, and a blow of the story was filmed twice.
    expect(prompt).toMatch(/Debris, dust, a flash, a stagger or a limb flung by the blow are none/);
    expect(prompt).toMatch(/What a moment shows happens once/);
    expect(prompt).toMatch(/who strikes, by name/);
    expect(prompt).toMatch(/Up to 2 are continuous takes/);
    expect(buildMangaDirectionPrompt({ durationSeconds: 5, opensOnPicture: false })).toMatch(/One is a continuous take/);
    expect([5, 10, 15, 30, 45].map(mangaLongTakes)).toEqual([1, 1, 2, 4, 6]);
    // Five seconds full of speech have no room for one.
    expect(mangaLongTakes(1)).toBe(0);
    expect(buildMangaDirectionPrompt({ durationSeconds: 5, opensOnPicture: false, spokenSeconds: 4 })).not.toMatch(/continuous takes? of/);
  });

  it('gives each line its number, its moment and the time it needs, and never its words twice', () => {
    expect(mangaDirectionRequest('The story.', FILM.moments)).toMatch(/1\. In moment 2, THE WAITER: at least \d\.\d seconds\.$/);
    expect(mangaDirectionRequest('The story.', [FILM.moments[0]])).toContain('There are no lines.');
  });
});

describe('reading the direction', () => {
  it('spells a screen name as the cast does, however the director wrote it', () => {
    expect(spellScreenNames('The red-haired cook meets the Red Haired  Cook.', FILM.cast)).toBe('THE RED HAIRED COOK meets THE RED HAIRED COOK.');
    // A longer name is not taken for the shorter one inside it, nor a word for part of a name.
    expect(spellScreenNames('the waiters', FILM.cast)).toBe('the waiters');
    expect(plan().shots[0].act).toMatch(/^THE RED HAIRED COOK hurls/);
    expect(plan().movement.get('THE RED HAIRED COOK')).toBe('Straight lines, all weight.');
  });

  it('fills the clip exactly, and lets no shot of a fight drag', () => {
    const { shots } = plan({ shots: SHOTS.map((entry, index) => ({ ...entry, seconds: index === 3 ? 9 : 1 + index / 10 })) });
    expect(total(shots)).toBeCloseTo(15, 5);
    // One long take, and everything else over in a little more than two seconds.
    const longest = shots.filter(({ says }) => !says.length).map(({ seconds }) => seconds).sort((a, b) => b - a);
    expect(longest[0]).toBeLessThanOrEqual(3.5 + 1e-6);
    expect(longest[1]).toBeLessThanOrEqual(2.25 + 1e-6);
    expect(total(plan({ shots: SHOTS.map((entry) => ({ ...entry, seconds: 60 })) }).shots)).toBeCloseTo(15, 5);
    expect(total(plan({ shots: [SHOTS[0]] }).shots)).toBeCloseTo(15, 5);
  });

  const hitting = (counts: readonly number[], change: (index: number) => Record<string, unknown> = () => ({})) => plan({
    shots: SHOTS.map((entry, index) => ({ ...entry, aHits: Array.from({ length: counts[index] }, (_, hit) => `hit ${hit + 1}`), ...change(index) })),
  }).shots;

  it('gives the long takes to the shots with the most hits in them, two in fifteen seconds', () => {
    // Asked for as long as each other: what is in them decides, not what they ask.
    const shots = hitting([6, 1, 2, 5, 0, 1, 1, 1], () => ({ seconds: 9 }));
    expect(total(shots)).toBeCloseTo(15, 5);
    expect(shots[0].seconds).toBeGreaterThan(2.3);
    expect(shots[3].seconds).toBeGreaterThan(2.3);
    for (const index of [1, 2, 5, 6, 7]) expect(shots[index].seconds).toBeLessThanOrEqual(2.2 + 1e-6);
    expect(shots.map(({ hits }) => hits)).toEqual([6, 1, 2, 5, 0, 1, 1, 1]);
  });

  it('stretches the shots between the takes, never a take or a line, when the hits do not fill the clip', () => {
    // PR 1177's review: thirty seconds in thirteen shots with every hit asked for made four takes of 3.94 s, which went back as too long.
    const film = { ...FILM, durationSeconds: 30, moments: [moment('She runs.'), moment('He falls.')] };
    const counts = [5, 1, 1, 5, 1, 1, 5, 1, 1, 5, 4, 3, 3];
    const given = answer({ shots: counts.map((count, index) => shot(index < 7 ? 1 : 2, 'THE WAITER kicks the tray.', { aHits: Array.from({ length: count }, () => 'kick into tray') })) });
    const { shots } = readMangaFilmPlan(given, film)!;
    expect(total(shots)).toBeCloseTo(30, 5);
    expect(Math.max(...shots.map(({ seconds }) => seconds))).toBeLessThanOrEqual(3.5 + 1e-6);
    expect(slownessOf(given, readMangaFilmPlan(given, film)!, film)).toEqual([]);
    // A line keeps its length: what is left over is the action's.
    const spoken = hitting([2, 2, 2, 2, 0, 2, 2, 2]);
    expect(total(spoken)).toBeCloseTo(15, 5);
    expect(spoken[4].seconds).toBeLessThanOrEqual(mangaSpokenSeconds(FILM.moments) + 0.5 + 1e-6);
  });

  it('lets no shot without a hit run on', () => {
    const shots = hitting([6, 0, 3, 5, 0, 3, 0, 3], () => ({ seconds: 3 }));
    expect(total(shots)).toBeCloseTo(15, 5);
    expect(shots[1].seconds).toBeLessThanOrEqual(1.2 + 1e-6);
    expect(shots[6].seconds).toBeLessThanOrEqual(1.2 + 1e-6);
  });

  it('says every line once, in its own moment, in a shot long enough for it', () => {
    for (const says of [[1], [], [1, 1, 7]]) {
      const { shots } = plan({ shots: SHOTS.map((entry) => ({ ...entry, says })) });
      expect(shots.flatMap((entry) => entry.says)).toEqual([0]);
      const speaking = shots.find((entry) => entry.says.length)!;
      expect(shots.indexOf(speaking)).toBeGreaterThanOrEqual(3);
      expect(shots.indexOf(speaking)).toBeLessThanOrEqual(4);
      expect(speaking.seconds).toBeGreaterThan(1.3);
    }
  });

  it('shows the face of whoever speaks, never a foot in front of it', () => {
    // The last three seconds of the paid clip of 2026-12-23 were the sole of a sandal.
    const speaking = (change: Record<string, unknown>) => plan({ shots: SHOTS.map((entry, index) => (index === 4 ? { ...entry, ...change } : entry)) }).shots[4];
    expect(speaking({ camera: 'Tilted, past the foreshortened sandal and leg.', act: 'He folds forward; the sole swings past the lens, and his eyes widen.' })).toMatchObject({
      camera: 'Close on THE WAITER\'s face and upper body, seen clearly, pushing in', act: 'He folds forward; and his eyes widen.',
    });
    expect(speaking({ act: 'His boot fills the frame.' }).act).toBe('THE WAITER\'s face changes');
    expect(speaking({ act: 'He plants his foot and grins.' })).toMatchObject({ act: 'He plants his foot and grins.', camera: 'Close on the face.' });
    // In a shot nobody speaks in, a boot at the lens is what it should be.
    expect(plan({ shots: [shot(1, 'A boot whips past the lens.'), ...SHOTS] }).shots[0].act).toBe('A boot whips past the lens.');
  });

  it('keeps every act that only passes a limb by', () => {
    const speaking = (act: string) => plan({ shots: SHOTS.map((entry, index) => (index === 4 ? { ...entry, act } : entry)) }).shots[4].act;
    for (const act of [
      'THE WAITER is lifted off the ground by a rising knee.',
      'THE WAITER hooks an arm around the cook\'s leg and slams him down.',
      'THE WAITER leaps over a low kick and lands on one knee.',
      'His heel splinters the door frame.',
      'THE WAITER drives his foot through the paper screen.',
      'His knee smashes the phone screen.',
      'His boot kicks the security camera off its bracket.',
    ]) expect(speaking(act)).toBe(act);
    for (const act of ['His boot swings into frame, and THE WAITER grins.', 'A sandal looms large in frame, and THE WAITER grins.', 'A heel fills the frame, and THE WAITER grins.', 'His sole stops at the camera, and THE WAITER grins.']) {
      expect(speaking(act)).toBe('and THE WAITER grins.');
    }
  });

  it('says the lines of a moment in the order they are lettered, whatever shots were asked for', () => {
    const film = { ...FILM, moments: [FILM.moments[0], moment('They talk.', [said('THE WAITER', 'First.'), said('THE RED HAIRED COOK', 'Second.')]), FILM.moments[2]] };
    for (const [first, second] of [[[2], [1]], [[2], []], [[1, 2], []], [[], [1]]]) {
      const { shots } = plan({ shots: SHOTS.map((entry, index) => ({ ...entry, says: index === 3 ? first : index === 4 ? second : [] })) }, film);
      expect(shots.flatMap((entry) => entry.says)).toEqual([0, 1]);
    }
  });

  it('never runs the story backwards, and is nothing without a shot', () => {
    const { shots } = plan({ shots: [shot(3, 'He crashes.'), shot(1, 'He charges.'), shot(0, 'He runs.')] });
    expect(shots).toHaveLength(3);
    expect(readMangaFilmPlan(answer({ shots: [] }), FILM)).toBeNull();
    expect(readMangaFilmPlan(answer({ shots: 'none' }), FILM)).toBeNull();
  });
});

describe('what makes a direction slow', () => {
  const problems = (change: Record<string, unknown> = {}) => slownessOf(answer(change), plan(change), FILM).join(' ');

  it('is nothing in a fight that moves', () => {
    expect(problems()).toBe('');
  });

  it('is too few shots, slowed or still ones, and a moment nobody films', () => {
    expect(problems({ shots: SHOTS.slice(0, 5) })).toMatch(/No shot films moment 3\. Only 5 shots/);
    for (const act of ['He falls in slow motion.', 'She slowly turns.', 'They face off.', 'He holds his stance.']) {
      expect(problems({ shots: [shot(1, act), ...SHOTS] })).toContain('Shot 1 slows down');
    }
    expect(problems({ shots: [shot(1, 'He charges.', { camera: 'Hold on the wide.' }), ...SHOTS] })).toContain('Shot 1 slows down');
    // A grip is not a hold of the camera.
    expect(problems({ shots: [shot(1, 'He holds the wrist and throws him.'), ...SHOTS] })).toBe('');
  });

  it('is too few hits, when the director has listed them', () => {
    const listed = (each: number, change: Record<string, unknown> = {}) => answer({ ...change, shots: SHOTS.map((entry) => ({ ...entry, aHits: Array.from({ length: each }, () => 'fist into guard') })) });
    const problems = (given: Record<string, unknown>) => slownessOf(given, readMangaFilmPlan(given, FILM)!, FILM);
    // Eight shots, one of them a line's: what a speaker does under it is no hit of the fight's.
    expect(problems(listed(1)).join(' ')).toMatch(/^Only 7 hits: this film needs at least 2\d\./);
    expect(problems(listed(2)).join(' ')).toMatch(/^Only 14 hits/);
    expect(problems(listed(3))).toEqual([]);
    // A hit or two short is not worth asking again for.
    const short = answer({ shots: SHOTS.map((entry, index) => ({ ...entry, aHits: Array.from({ length: index < 7 ? 3 : 2 }, () => 'fist into guard') })) });
    expect(mangaLeastHits(15, mangaSpokenSeconds(FILM.moments))).toBeGreaterThan(22);
    expect(problems(short)).toEqual([]);
    // A talk has none, and an answer that listed none is judged by the rest.
    expect(problems(listed(0, { actionFilm: false }))).toEqual([]);
    expect(problems(answer())).toEqual([]);
  });

  it('is a speaker who stands still, in a film that lists its hits', () => {
    // Half of a paid clip was two fighters posing under their lines (2026-12-26).
    const speech = (aHits: string[]) => answer({ shots: SHOTS.map((entry, index) => ({ ...entry, aHits: index === 4 ? aHits : ['hook into guard', 'knee into guard', 'elbow into guard', 'low sweep'] })) });
    const problems = (given: Record<string, unknown>) => slownessOf(given, readMangaFilmPlan(given, FILM)!, FILM).join(' ');
    expect(problems(speech([]))).toMatch(/^Shot 5: the speaker stands still\./);
    expect(problems(speech(['skids backwards']))).toBe('');
    const prompt = buildMangaDirectionPrompt({ durationSeconds: 15, opensOnPicture: false });
    expect(prompt).toContain('In an action film nobody stands to speak');
    // A camera sliding back as fast as the speaker filmed a man standing still for four seconds (2026-12-27).
    expect(prompt).toMatch(/A line is said as its shot opens[\s\S]*A camera that rides along at their speed/);
  });

  it('is counted in moves, and fewer of them, where nobody strikes', () => {
    const chase = (each: number, change: Record<string, unknown> = {}) => answer({ actionKind: 'chase or disaster', ...change, shots: SHOTS.map((entry, index) => ({ ...entry, aHits: Array.from({ length: index < 4 ? each + 1 : each }, () => 'leap over cart') })) });
    const problems = (given: Record<string, unknown>) => slownessOf(given, readMangaFilmPlan(given, FILM)!, FILM);
    // Twelve leaps and near misses in fifteen seconds are a chase, and no slow fist fight.
    expect(problems(chase(1))).toEqual([]);
    expect(problems(chase(1, { actionKind: 'fight' })).join(' ')).toMatch(/^Only 11 hits/);
    expect(problems(chase(0)).join(' ')).toMatch(/^Only 4 moves: this film needs at least 1\d/);
    const brief = composeMangaBrief(FILM, plan({ actionKind: 'chase or disaster', shots: SHOTS.map((entry, index) => ({ ...entry, aHits: Array.from({ length: index === 0 ? 5 : 1 }, () => 'leap') })) }));
    expect(brief).toMatch(/One continuous take, 5 moves in [\d.]+ seconds/);
    const prompt = buildMangaDirectionPrompt({ durationSeconds: 15, opensOnPicture: false });
    expect(prompt).toMatch(/A chase or a disaster, where nobody strikes, is measured in moves/);
    expect(prompt).toContain('at least 15 moves');
  });

  it('is not looked for in a scene that is no fight', () => {
    expect(slownessOf(answer({ actionFilm: false }), plan({ actionFilm: false, shots: SHOTS.slice(0, 6) }), FILM)).toEqual([]);
  });
});

describe('the review', () => {
  it('is shown the shots as they will be filmed, by number, and explains every field it asks for', () => {
    expect(mangaReviewRequest('The story.', FILM, plan())).toMatch(/^The story:\nThe story\.\n\nThe shots:\nShot 1\. 0-[\d.]+s: Tracking low\. THE RED HAIRED COOK hurls/);
    const fault = (MANGA_REVIEW_SCHEMA as { properties: { faults: { items: { required: string[] } } } }).properties.faults.items.required;
    for (const field of fault) expect(MANGA_REVIEW_PROMPT).toMatch(new RegExp(`${field}:`));
    // The models fill an answer in the order of its fields' names: what shows a fault comes before what is said of it.
    expect([...fault].sort()).toEqual(fault);
  });

  it('puts right the act of the shot it names, keeps its place, its time and its line, and leaves the rest alone', () => {
    const before = plan();
    const { plan: after, faults } = repairMangaPlan(before, { faults: [
      { shot: 5, evidence: '', fault: 'the wrong one speaks', repairedAct: 'the red haired cook gapes; his boot swings past the lens.' },
      { shot: 99, evidence: '', fault: 'no such shot', repairedAct: 'He runs.' },
      { shot: 2, evidence: '', fault: 'nothing to put in its place', repairedAct: '' },
    ] }, FILM);
    expect(faults).toEqual(['Shot 5: the wrong one speaks']);
    // The second thing wrong with a shot is left for another look: two whole acts cannot both be its act.
    const twice = repairMangaPlan(before, { faults: [
      { shot: 1, evidence: '', fault: 'a', repairedAct: 'THE WAITER runs.' }, { shot: 1, evidence: '', fault: 'b', repairedAct: 'He stops.' },
    ] }, FILM);
    expect(twice.plan.shots[0].act).toBe('THE WAITER runs.');
    expect(twice.left).toEqual(['Shot 1: b']);
    expect(after.shots[4]).toEqual({ ...before.shots[4], act: 'THE RED HAIRED COOK gapes' });
    expect(after.shots.filter((_, index) => index !== 4)).toEqual(before.shots.filter((_, index) => index !== 4));
  });

  it('takes no blow out of a fight: what the director added is no fault, and a repair with fewer hits is not made', () => {
    const fight = plan({ shots: SHOTS.map((entry) => ({ ...entry, aHits: ['jab into tray', 'sweep jumped over', 'elbow into guard', 'knee into tray'] })) });
    const fault = (change: Record<string, unknown>) => ({ evidence: '', fault: 'x', hits: ['a', 'b', 'c', 'd'], kind: 'wrong one', repairedAct: 'THE WAITER trips him.', shot: 1, ...change });
    const reviewed = (...faults: unknown[]) => repairMangaPlan(fight, { faults }, FILM);
    // A paid film's reviewer called an exchange of six blows "attacks beyond the story" and left one (2026-12-24).
    for (const refused of [fault({ kind: 'something added' }), fault({ hits: ['a'] }), fault({ hits: [] })]) {
      expect(reviewed(refused).plan.shots[0]).toEqual(fight.shots[0]);
      expect(reviewed(refused).faults).toEqual([]);
    }
    expect(reviewed(fault({ hits: ['a', 'b', 'c'] })).plan.shots[0]).toMatchObject({ act: 'THE WAITER trips him.', hits: 3 });
    expect(reviewed(fault({}), fault({ kind: 'something added', shot: 2 })).faults).toHaveLength(1);
    // It is asked for again with them, and then the story comes before the pace.
    expect(reviewed(fault({ hits: ['a'] })).left).toEqual(['Shot 1: x']);
    expect(repairMangaPlan(fight, { faults: [fault({ hits: ['a'] })] }, FILM, { last: true }).plan.shots[0]).toMatchObject({ act: 'THE WAITER trips him.', hits: 1 });
    // A shot of three is no exchange to lose.
    const short = plan({ shots: SHOTS.map((entry) => ({ ...entry, aHits: ['jab', 'sweep', 'elbow'] })) });
    expect(repairMangaPlan(short, { faults: [fault({ hits: ['a'] })] }, FILM).plan.shots[0].hits).toBe(1);
    // What is left of it does not run as long as the exchange did.
    const full = plan({ shots: SHOTS.map((entry, index) => ({ ...entry, aHits: Array.from({ length: index === 0 ? 6 : 3 }, () => 'jab into tray') })) });
    const emptied = repairMangaPlan(full, { faults: [fault({ hits: ['a'] })] }, FILM, { last: true }).plan;
    expect(full.shots[0].seconds).toBeGreaterThan(2.4);
    expect(emptied.shots[0].seconds).toBeLessThan(1.5);
    expect(total(emptied.shots)).toBeCloseTo(15, 5);
    expect(MANGA_REVIEW_PROMPT).toMatch(/A blow the director added that lands is "lands or misses wrongly"/);
    // One refused leaves the shot open to the next that names it.
    expect(reviewed(fault({ kind: 'something added' }), fault({})).plan.shots[0].act).toBe('THE WAITER trips him.');
  });
});

describe('a film that never shows a face', () => {
  const [cook, waiter] = FILM.cast;
  // As the writer hands it over: the look says nothing of the face any more.
  const HIDDEN: DirectedFilm = { ...FILM, cast: [{ ...cook, look: 'Broad and barrel-chested. Cropped red hair. A white apron over a black shirt.', faceAway: true }, waiter] };
  const NOBODY: DirectedFilm = { ...FILM, cast: HIDDEN.cast.map((member) => ({ ...member, faceAway: true as const })) };
  const FACES = [
    shot(1, 'THE RED HAIRED COOK grins and hurls a pan at THE WAITER.', { camera: "Close on THE RED HAIRED COOK's face." }),
    shot(1, 'THE WAITER\'s knee snaps up into THE RED HAIRED COOK\'s jaw.', { camera: 'Side view, both whole, circling them.' }),
    shot(2, 'THE WAITER smiles over the tray.', { camera: "Over THE RED HAIRED COOK's shoulder onto THE WAITER.", says: [1] }),
    shot(3, 'THE RED HAIRED COOK\'s eyes widen.', { camera: 'Extreme close-up.' }),
  ];

  it('tells the director before the shots, and asks for the other fighter\'s face instead', () => {
    const prompt = buildMangaDirectionPrompt({ durationSeconds: 15, opensOnPicture: false, facesAway: [cook.screenName] });
    expect(prompt.indexOf('THE FACE THAT IS NEVER SEEN')).toBeGreaterThan(-1);
    expect(prompt.indexOf('THE FACE THAT IS NEVER SEEN')).toBeLessThan(prompt.indexOf('SHOTS OF AN ACTION FILM'));
    expect(prompt).toContain('with the other one facing us');
    expect(buildMangaDirectionPrompt({ durationSeconds: 15, opensOnPicture: false, facesAway: HIDDEN.cast.map(({ screenName }) => screenName), everybodyAway: true })).toContain('Nobody\'s face is in any shot');
    expect(buildMangaDirectionPrompt({ durationSeconds: 15, opensOnPicture: false })).not.toMatch(/NEVER SEEN|never seen/);
  });

  it('films none of it, whatever the director wrote, and asks for it to be staged again', () => {
    const directed = plan({ shots: FACES, firstFrame: 'THE RED HAIRED COOK glares from the pass.' }, HIDDEN);
    expect(directed.shots.map(({ camera, act }) => [camera, act])).toEqual([
      ['From behind THE RED HAIRED COOK, low, past the shoulder', 'THE RED HAIRED COOK hurls a pan at THE WAITER.'],
      ['Both whole, THE RED HAIRED COOK with the back to the lens', 'THE WAITER\'s knee snaps up into THE RED HAIRED COOK\'s head.'],
      ["Over THE RED HAIRED COOK's shoulder onto THE WAITER.", 'THE WAITER smiles over the tray.'],
      // Nothing was left of the act but the eyes, so it is of the hands, and as close as it was asked for.
      ['Extreme close-up, THE RED HAIRED COOK with the back to the lens', 'THE RED HAIRED COOK\'s hands close into fists'],
    ]);
    expect(directed.firstFrame).not.toMatch(/glares/);
    const cameraLife = 'Orbits the fight, tracks at ankle height, a jolt on every impact.';
    expect(plan({ shots: FACES, cameraLife }, HIDDEN).cameraLife).toBe('Tracks at ankle height, a jolt on every impact.');
    expect(plan({ shots: FACES, cameraLife }).cameraLife).toBe(cameraLife);
    const asked = (facesAway: string[]) => /cameraLife: .*/.exec(buildMangaDirectionPrompt({ durationSeconds: 15, opensOnPicture: false, facesAway }))![0];
    expect(asked([])).toContain('orbits');
    expect(asked([cook.screenName])).not.toContain('orbits');
    const problems = slownessOf(answer({ shots: FACES }), directed, HIDDEN);
    expect(problems.join(' ')).toContain('Shot 1, 2, 4 would show the face of THE RED HAIRED COOK');
    expect(slownessOf(answer({ shots: FACES }), plan({ shots: FACES }), FILM).join(' ')).not.toContain('would show the face');
  });

  it('holds a repair of the reviewer to it too', () => {
    const directed = plan({ shots: FACES }, HIDDEN);
    const { plan: put } = repairMangaPlan(directed, { faults: [{ shot: 1, kind: 'wrong one', fault: 'x', evidence: 'x', hits: [], repairedAct: 'THE RED HAIRED COOK sneers and kicks the tray at THE WAITER.' }] }, HIDDEN);
    expect(put.shots[0].act).toBe('THE RED HAIRED COOK kicks the tray at THE WAITER.');
  });

  it('says so in the brief, and asks for clear faces only of those who are seen', () => {
    const brief = composeMangaBrief(HIDDEN, plan({ shots: FACES }, HIDDEN));
    expect(brief).toContain('THE RED HAIRED COOK: Broad and barrel-chested. Cropped red hair. A white apron over a black shirt. Seen only from behind, by the hands and feet, from above or far off.');
    expect(brief).toContain('The face of THE RED HAIRED COOK is never shown.');
    expect(brief).toContain('Every face that is seen is clearly lit and readable.');
    expect(brief).not.toContain('never a silhouette');
    const none = composeMangaBrief(NOBODY, plan({ shots: FACES }, NOBODY));
    expect(none).toContain('The faces of THE RED HAIRED COOK and THE WAITER are never shown.');
    expect(none).toContain('THE WAITER (already heard as the shot opens, the face unseen, in English): "Mind the step."');
    expect(none.replace(/The faces of[^.]*never shown/, '').replace('the face unseen', '')).not.toMatch(/\bfaces?\b|intense expressions|detailed eyes/);
  });

  it('changes nothing in the brief of any other film', () => {
    expect(composeMangaBrief(FILM, plan())).toContain('Every face is clearly lit and readable, never a silhouette');
    expect(composeMangaBrief(FILM, plan())).not.toMatch(/never shown|Seen only/);
  });
});

describe('the brief', () => {
  it('holds every character word for word, the lines as lettered, and the shots by the clock', () => {
    const brief = composeMangaBrief(FILM, plan());
    for (const { screenName, look, marks } of FILM.cast) {
      expect(brief).toContain(`${screenName}: ${look}`);
      expect(brief).toContain(`${screenName} looks the same in every shot and never changes clothes: ${marks}.`);
    }
    expect(brief.match(/"[^"]*"/g)).toEqual(['"Mind the step."']);
    expect(brief).toMatch(/SHOTS:\n0-[\d.]+s: Tracking low\. THE RED HAIRED COOK hurls a pan and charges\./);
    expect(brief).toMatch(/-15s: .*Plates burst/);
    expect(brief).toContain('No slow motion');
    expect(brief).toContain('FIRST FRAME:\nA pan fills the air.');
  });

  it('has a line said as its shot opens, before what is done, with the place moving behind whoever says it', () => {
    // Told after the act, seven words that take 1.6 seconds began 2.4 seconds into their shot, over a face in still dust (2026-12-27).
    const spoken = (film = FILM, change: Record<string, unknown> = {}) => composeMangaBrief(film, plan(change, film)).split('\n').find((line) => line.includes('Mind the step'))!;
    expect(spoken()).toMatch(/Close on the face\. THE WAITER \(already speaking as the shot opens, in English\): "Mind the step\." He grins\. Behind THE WAITER the place sweeps past from the first word to the last\.$/);
    // Somebody down or pinned is not carried past anything.
    for (const act of ['THE WAITER lies flat on his back and lifts his head.', 'THE WAITER, pinned by the throat, grins.', 'THE WAITER rises from the ground.']) {
      const down = spoken(FILM, { shots: SHOTS.map((entry, index) => (index === 4 ? { ...entry, act } : entry)) });
      expect(down).toMatch(/Everything loose around THE WAITER keeps moving from the first word to the last\.$/);
      expect(down).not.toContain('sweeps past');
    }
    // The reviewer writes acts, and would write it into one.
    expect(mangaReviewRequest('The story.', FILM, plan())).not.toMatch(/sweeps past|Everything loose/);
    // Acted, not fought: the place stays where it is.
    expect(spoken(FILM, { actionFilm: false })).toMatch(/"Mind the step\." He grins\.$/);
    // Only the first line of a shot opens it, and nobody is seen saying a caption.
    const two = { ...FILM, moments: [FILM.moments[0], moment('THE WAITER trips him.', [said('THE WAITER', 'Mind the step.'), said('THE RED HAIRED COOK', 'Again?')]), FILM.moments[2]] };
    expect(spoken(two, { shots: SHOTS.map((entry, index) => (index === 4 ? { ...entry, says: [1, 2] } : entry)) })).toMatch(/THE RED HAIRED COOK \(in English\): "Again\?" He grins\./);
    const caption = { ...FILM, moments: [FILM.moments[0], moment('THE WAITER trips him.', [said('', 'Mind the step.', 'narration')]), FILM.moments[2]] };
    expect(spoken(caption)).toMatch(/A NARRATOR \(already heard as the shot opens, off screen, in English\): "Mind the step\." He grins\.$/);
  });

  it('says how many hits a long take holds and in what time, by the clock it is filmed to', () => {
    const shots = SHOTS.map((entry, index) => ({ ...entry, seconds: index === 0 ? 3.5 : 1.5, aHits: Array.from({ length: index === 0 ? 7 : 2 }, () => 'fist into guard') }));
    const shown = (act: string, change: Record<string, unknown> = {}) => {
      const directed = plan({ shots: shots.map((entry, index) => (index === 0 ? { ...entry, act } : entry)), ...change });
      const line = composeMangaBrief(FILM, directed).split('SHOTS:\n')[1].split('\n')[0];
      return { line, seconds: Math.round(directed.shots[0].seconds * 10) / 10 };
    };
    const { line, seconds } = shown('Fist against tray, a sweep jumped over.');
    expect(seconds).toBeGreaterThan(2.4);
    expect(line).toBe(`0-${seconds}s: Tracking low. One continuous take, 7 hits in ${seconds} seconds: Fist against tray, a sweep jumped over.`);
    // The director's own count was made before the shots were timed: it said six in 3.3 seconds of a shot of 2.2.
    for (const act of [
      'One continuous take: Fist against tray, a sweep jumped over.',
      'One continuous take: six blows in 3.3 seconds across the paving. Fist against tray, a sweep jumped over.',
      'Seven hits in 3 seconds: Fist against tray, a sweep jumped over.',
    ]) expect(shown(act).line).toMatch(/seconds: (?:across the paving\. )?Fist against tray, a sweep jumped over\.$/);
    // More than can be filmed is not promised.
    expect(composeMangaBrief(FILM, plan({ shots: shots.map((entry, index) => (index === 0 ? { ...entry, aHits: Array.from({ length: 12 }, () => 'jab') } : entry)) }))).toMatch(/One continuous take: THE RED HAIRED COOK hurls/);
    expect(shown('She turns.', { actionFilm: false }).line).not.toMatch(/continuous take/);
    // Only what stands before the hits is a count of ours: words inside an act are the act.
    for (const act of ['THE WAITER blocks two blows in one second, then sweeps.', 'THE WAITER fires one continuous shot of flame that melts the tray.', 'A continuous shot of steam blinds THE WAITER.']) {
      expect(shown(act).line).toContain(act);
    }
    expect(shown('One continuous take of six hits: Fist against tray.').line).toMatch(/seconds: Fist against tray\.$/);
    // A short shot is not a take, and says nothing of it.
    expect(composeMangaBrief(FILM, plan({ shots })).match(/continuous take/g)).toHaveLength(1);
  });

  it('acts a quiet scene instead of fighting it, and says so when nobody speaks', () => {
    const film = { ...FILM, moments: [FILM.moments[0]], givenFrame: 'The given picture' };
    const brief = composeMangaBrief(film, plan({ actionFilm: false }, film));
    expect(brief).not.toMatch(/Sakuga-level action|PACE:/);
    expect(brief).toContain('Nobody speaks.');
    expect(brief).toContain('FIRST FRAME:\nThe given picture.');
  });

  it('gives up what is said twice before it shortens a single shot', () => {
    const acts = SHOTS.map((entry, index) => ({ ...entry, act: `${entry.act} ${Array.from({ length: 40 }, (_, at) => `move${index}${at}`).join(' ')}.` }));
    const film = { ...FILM, gist: 'g '.repeat(600), tvLook: 'l '.repeat(600), tvMotion: 'm '.repeat(300) };
    const brief = composeMangaBrief(film, readMangaFilmPlan(answer({ shots: acts }), film)!);
    expect(brief.length).toBeLessThanOrEqual(MANGA_BRIEF_MAX_LENGTH);
    for (const { act } of acts) expect(brief).toContain(act.split(' ').slice(-20).join(' '));
  });

  it('says everything there is to say of a film of the usual size', () => {
    // The film model takes 20,480 characters. Held to half of that, a 15-second fight of two lost its
    // physics, its camera and its geography for nothing (the review of PR 1168).
    const words = (count: number) => Array.from({ length: count }, (_, index) => `word${index}`).join(' ');
    const film: DirectedFilm = { ...FILM, cast: FILM.cast.map((member) => ({ ...member, look: words(100), marks: words(35) })), gist: words(80), tvLook: words(50), tvMotion: words(50), place: words(50) };
    const full = answer({ physics: words(40), cameraLife: words(35), geography: words(35), worldRules: words(40), audio: words(35), shots: SHOTS.map((entry) => ({ ...entry, act: words(48), camera: words(18) })) });
    const brief = composeMangaBrief(film, readMangaFilmPlan(full, film)!);
    for (const section of ['PHYSICS', 'CAMERA', 'GEOGRAPHY', 'WORLD RULES', 'AUDIO', 'LOCATION', 'QUALITY']) expect(brief).toContain(`${section}:\n`);
    expect(brief.match(/never changes clothes/g)).toHaveLength(2);
    expect(brief.length).toBeLessThanOrEqual(startPromptMaxLength(ANIME_STUDIO_VIDEO_MODEL_ID, { kind: 'video' }));
  });

  it('never outgrows what the film model takes, and shortens the characters last', () => {
    const long = (words: number) => Array.from({ length: words }, (_, index) => `word${index % 90}${index % 9 === 8 ? ',' : ''}`).join(' ');
    const film = (people: number): DirectedFilm => ({
      ...FILM,
      cast: Array.from({ length: people }, (_, index) => ({ screenName: `THE GUEST NUMBER ${index + 1}`, look: `Guest ${index + 1}. ${long(95)}.`, marks: long(30), voice: long(12) })),
      moments: Array.from({ length: 12 }, () => moment(long(30), [said('THE GUEST NUMBER 1', long(9))])),
      place: long(50), light: long(30), colours: long(30), gist: long(80), outcome: long(30), tvLook: long(50), tvMotion: long(50), durationSeconds: 45,
    });
    const shots = Array.from({ length: 24 }, (_, index) => shot(Math.floor(index / 2) + 1, long(48), { camera: long(18) }));
    const written = (people: number) => composeMangaBrief(film(people), readMangaFilmPlan(answer({ shots, audio: long(35), physics: long(40), cameraLife: long(35), geography: long(35), worldRules: long(40) }), film(people))!);
    for (const people of [2, 4, 8]) expect(written(people).length).toBeLessThanOrEqual(MANGA_BRIEF_MAX_LENGTH);
    for (const { screenName, look } of film(2).cast) expect(written(2)).toContain(`${screenName}: ${look}`);
    for (const { screenName } of film(8).cast) expect(written(8)).toContain(`${screenName}: Guest`);
    // What is told shorter ends where one of its parts did: "his left fist at his" is a broken act.
    const told = written(8).match(/^[\d.]+-[\d.]+s: .*$/gm)!;
    expect(told).toHaveLength(24);
    for (const line of told) expect(line.replace(/ THE GUEST.*$/, '')).toMatch(/word(?:8|17|26|35)\.$/);
  });
});
