import { describe, expect, it } from 'vitest';

import {
  applyMangaMotionEdit,
  buildMangaMotionEditPrompt,
  buildMangaMotionPrompt,
  composeMangaMotionBrief,
  mangaLineSpeakers,
  mangaMotionEditRequest,
  mangaMotionRequest,
  readMangaMotion,
  type MangaMotionScript,
  type MotionFilm,
} from '@/lib/manga-motion-script';
import { mangaSheetCast, MANGA_MOST_DRAWINGS, planMangaDrawings } from '@/lib/manga-drawings';
import type { MangaLine, MangaMoment } from '@/lib/manga-page-reading';

const line = (speaker: string, spoken: string): MangaLine => ({ kind: 'speech', speaker, words: spoken, spoken });
const moment = (page: number, told: string, extra: Partial<MangaMoment> = {}): MangaMoment => ({
  page, box: { top: 0, left: 500, bottom: 300, right: 1000 }, moment: told, camera: 'low, wide', lines: [], sounds: [], weight: 3, leaveOut: false, seconds: 3, ...extra,
});

/** Two invented fighters over two pages: a call, a clash and a smile that falls. */
const FILM: MotionFilm = {
  cast: [{ screenName: 'THE HERON', look: 'A lean woman in a teal coat with one long braid.' }, { screenName: 'THE ANVIL', look: 'A huge man in orange with one iron glove.' }],
  moments: [
    moment(1, 'THE ANVIL claps his hands together.', { lines: [line('THE ANVIL', 'River gate!')], sounds: ['a crack'] }),
    moment(1, 'A black gate rises from the water.', { box: { top: 400, left: 0, bottom: 1000, right: 1000 } }),
    moment(2, 'THE HERON stops smiling.', { box: { top: 700, left: 0, bottom: 1000, right: 400 } }),
  ],
  pageCount: 2, direction: 'right-to-left', language: 'English', durationSeconds: 10,
  tvLook: 'Thin lines and hard shadows',
};
const ANSWER = {
  aPanels: [],
  bAbout: 'THE ANVIL calls a gate out of the water and THE HERON stops smiling',
  bCast: [{ aScreenName: 'The Anvil', bLook: 'Orange vest, arms bare to the shoulder, iron glove on the right hand', cManner: 'Slow to anger. Power: black iron' }],
  bPlaces: [
    { aName: 'the flooded car park.', bView: 'A flooded car park in grey daylight, pillars at the left' },
    { aName: 'the roof', bView: 'A flat wet roof under low cloud' },
  ],
  bThing: { aName: '', bView: '' },
  cShots: [
    { aMoment: 1, aPlace: 1, aTitle: 'The call', bJoined: false, bMotion: 'Close, from below. THE ANVIL\'s palms slam together. HIT-STOP', cSays: [1], dSeconds: 2 },
    { aMoment: 2, aPlace: 1, aTitle: 'The gate', bJoined: true, bMotion: 'Wide. The gate tears up out of the water {iron groaning}', cSays: [], dSeconds: 4 },
    { aMoment: 3, aPlace: 2, aTitle: 'The smile', bJoined: false, bMotion: 'Close on THE HERON. Her smile drops', cSays: [], dSeconds: 2 },
  ],
};
/** The brief with every drawing of the script sent, or only those named. */
const briefOf = (script: MangaMotionScript = scriptOf(), film: MotionFilm = FILM, look: 'anime' | 'film-3d' = 'anime', drawn?: string[]) => (
  composeMangaMotionBrief(film, script, { look, drawn: drawn ?? planMangaDrawings(film, script, look).map(({ handle }) => handle) })
);
const scriptOf = (answer: Record<string, unknown> = ANSWER, film = FILM) => {
  const script = readMangaMotion(answer, film);
  if (typeof script === 'string') throw new Error(script);
  return script;
};
const total = (script: MangaMotionScript) => script.shots.reduce((all, { seconds }) => all + seconds, 0);

describe('the script\'s writer', () => {
  it('is shown the pages, then the panels enlarged, and told what is lettered in them', () => {
    expect(buildMangaMotionPrompt(15)).toContain('where a note and a drawing differ, the drawing is right');
    const request = mangaMotionRequest(FILM, 'End on her face.', [0, 2]);
    expect(request).toContain('The first 2 pictures are the pages, in story order, read right to left.');
    expect(request).toContain('enlarged and in this order: the panel of moment 1, the panel of moment 3.');
    expect(request).toContain('The person who sent them adds: End on her face.');
    expect(request).toContain('Moment 1, page 1, at the top right, about 3 seconds. Heard: a crack.');
    expect(request).toMatch(/Line 1, which needs [\d.]+ seconds, said in English: "River gate!"/);
    expect(mangaMotionRequest({ ...FILM, pageCount: 1, action: false }, '', [])).toMatch(/^The first picture is the page, read right to left\.\n\nThe moments/);
  });

  it('is told how many of a fight\'s shots have a cry, and shown one in the film\'s own language', () => {
    // Told only that every cry is in the language of the film, it wrote none in one script of two (2026-12-31).
    const fight = mangaMotionRequest({ ...FILM, action: true, language: 'Japanese' }, '', []);
    expect(fight).toContain('The film is spoken in Japanese. At least 2 of its shots have an effort of whoever strikes, strains, falls or is hit, written exactly like this one: 「<a sharp breath> はっ！」. What it is stays in English, and only the cry is in Japanese. Sounds in curly brackets are in English.');
    expect(mangaMotionRequest({ ...FILM, action: true, language: 'Spanish' }, '', [])).toContain('「<a sharp breath> ¡Ah!」. What it is stays in English, and only the cry is in Spanish.');
    expect(mangaMotionRequest({ ...FILM, action: false }, '', [])).not.toContain('effort of whoever');
  });

  it('sees for itself who does what: a reader\'s mistake about who lands a blow is not handed on', () => {
    const request = mangaMotionRequest(FILM, '', [0, 1, 2]);
    for (const { moment: told, camera } of FILM.moments) {
      expect(request).not.toContain(told);
      expect(request).not.toContain(camera);
    }
    expect(buildMangaMotionPrompt(15)).toContain('a leg belongs to the torso it grows from');
    // One that could not be placed on its page could not be found without being told.
    expect(mangaMotionRequest({ ...FILM, moments: [moment(1, 'The gate opens.', { box: null })] }, '', [])).toContain('Moment 1, page 1, about 3 seconds: The gate opens.');
  });

  it('is told, beside a fight panel, what the looks at it alone saw, and to see for itself where they differ', () => {
    const fight = { agree: 2, of: 2, striker: 'THE HERON', target: 'THE ANVIL', result: 'blocked or caught' as const, seen: 'Her kick meets his iron glove', otherwise: [] };
    const request = mangaMotionRequest(FILM, '', [], [
      { moment: 0, ...fight },
      { moment: 2, agree: 1, of: 2, striker: 'THE ANVIL', target: 'THE HERON', result: 'lands', seen: 'He punches her', otherwise: ['She ducks his punch'] },
    ]);
    expect(request).toContain('Moment 1, page 1, at the top right, about 3 seconds. Looked at alone by 2 others, who all saw: Her kick meets his iron glove. THE HERON acts on THE ANVIL, and it is stopped and does not land. Heard: a crack.');
    expect(request).toContain('Looked at alone by 2 others, who do not agree. One saw: "He punches her"; another: "She ducks his punch". See for yourself');
    expect(request.match(/Looked at alone/g)).toHaveLength(2);
    expect(buildMangaMotionPrompt(15)).toContain('Where they saw the same blow, that is who strikes whom and how it ends: film it so, blow for blow, and never turn it round.');
  });
});

describe('reading the script', () => {
  it('has a shot of every panel, in the comic\'s order, and fills the clip exactly', () => {
    const script = scriptOf({ ...ANSWER, cShots: [...ANSWER.cShots].reverse() });
    expect(script.shots.map((shot) => shot.moment)).toEqual([0, 1, 2]);
    expect(total(script)).toBeCloseTo(10, 5);
    expect(script.shots[1].seconds).toBeGreaterThan(script.shots[2].seconds);
  });

  it('takes out what its writer said to itself of the marks, and keeps the marks', () => {
    const motionOf = (bMotion: string) => scriptOf({ ...ANSWER, cShots: ANSWER.cShots.map((shot, index) => (index ? shot : { ...shot, bMotion })) }).shots[0].motion;
    expect(motionOf('The steps meet his back. HIT-STOP is not needed for a second freeze; the steps dent beneath him.')).toBe('The steps meet his back. The steps dent beneath him.');
    expect(motionOf('No HIT-STOP is needed in these 0.5 seconds. He falls.')).toBe('He falls.');
    for (const kept of [
      'Her heel meets the stone. HIT-STOP: the stone is dented. {a dry crack} Then it bursts.',
      'HELD. His eyes snap up.',
      'HIT-STOP as he meets the steps, his body bent into them. IMPACT {glass exploding} The bay bursts.',
      'She is held by the collar. The impact is heard below; dust falls.',
      'HIT-STOP is right on the jaw: the head snaps back. IMPACT is white, then black.',
      'HELD is 0.2 seconds on his open eye, then he falls.',
      'IMPACT never comes: the fist stops at her nose. She smiles.',
      'IMPACT is not on the jaw but on the guard: both arms shake; she slides.',
    ]) expect(motionOf(kept)).toBe(kept);
    expect(motionOf('The HIT-STOP is saved for the last blow. She turns.')).toBe('She turns.');
  });

  it('has every cry in the brackets the film model reads one by', () => {
    const motionOf = (bMotion: string) => scriptOf({ ...ANSWER, cShots: ANSWER.cShots.map((shot, index) => (index ? shot : { ...shot, bMotion })) }).shots[0].motion;
    expect(motionOf('He swings. <full-force swing> オラァ! Then it bursts.')).toBe('He swings. 「<full-force swing> オラァ!」 Then it bursts.');
    expect(motionOf('「<a sharp breath> はっ！」 HIT-STOP: the stone cracks.')).toBe('「<a sharp breath> はっ！」 HIT-STOP: the stone cracks.');
    expect(motionOf('It bursts. «<shattering breath> Guh!» The stone falls. «<low laugh> Kuku.»')).toBe('It bursts. 「<shattering breath> Guh!」 The stone falls. 「<low laugh> Kuku.」');
    expect(motionOf('It bursts. <a gasp>「うぐっ！」 The stone falls.')).toBe('It bursts. 「<a gasp> うぐっ！」 The stone falls.');
    // What happens after it is no part of the cry.
    for (const prose of ['<a sharp breath> He turns away.', '<a grunt> The ground cracks!', '<a low laugh> He is gone!']) expect(motionOf(prose)).toBe(prose);
  });

  it('is none when a panel has no shot', () => {
    expect(readMangaMotion({ ...ANSWER, cShots: ANSWER.cShots.slice(0, 2) }, FILM)).toBe('The script had no shot of moment 3.');
    expect(readMangaMotion({}, FILM)).toBe('The script had no shot of moment 1, 2, 3.');
  });

  it('says every line once, in its own panel, however the shots claim them', () => {
    const claimed = (cSays: unknown[][]) => scriptOf({ ...ANSWER, cShots: ANSWER.cShots.map((shot, index) => ({ ...shot, cSays: cSays[index] })) }).shots.map(({ says }) => says);
    expect(claimed([[], [], []])).toEqual([[0], [], []]);
    expect(claimed([[1, 1], [1], [7, 'x']])).toEqual([[0], [], []]);
  });

  it('gives a line the time it needs, whatever was asked for it', () => {
    const long = line('THE ANVIL', 'I have waited ten long years to open this gate for you');
    const film = { ...FILM, moments: [{ ...FILM.moments[0], lines: [long] }, ...FILM.moments.slice(1)] };
    const script = scriptOf({ ...ANSWER, cShots: [{ ...ANSWER.cShots[0], dSeconds: 0.5 }, ...ANSWER.cShots.slice(1)] }, film);
    expect(script.shots[0].seconds).toBeGreaterThan(4);
    expect(total(script)).toBeCloseTo(10, 5);
  });

  it('has a line said by whoever its writer found saying it, and by the reader\'s speaker when it found nobody', () => {
    const said = (aSpeakers: unknown[]) => briefOf(scriptOf({ ...ANSWER, aSpeakers })).match(/(THE \w+) \(already speaking/)?.[1];
    expect(said([{ aLine: 1, bSpeaker: 'the heron' }])).toBe('THE HERON');
    expect([said([]), said([{ aLine: 1, bSpeaker: '' }]), said([{ aLine: 1, bSpeaker: 'Somebody else' }])]).toEqual(['THE ANVIL', 'THE ANVIL', 'THE ANVIL']);
  });

  // A balloon across two panels went to a fighter who was not in the shot it was said in (clip 5, 2026-12-26).
  it('keeps a spoken line with whoever is alone in its panel, over whoever its writer heard; narration is never moved', () => {
    const alone = { ...FILM, moments: [{ ...FILM.moments[0], who: ['the heron'] }, ...FILM.moments.slice(1)] };
    const script = scriptOf({ ...ANSWER, aSpeakers: [{ aLine: 1, bSpeaker: 'THE ANVIL' }] }, alone);
    expect(mangaLineSpeakers(alone, script)).toEqual(['THE HERON']);
    expect(briefOf(script, alone)).toMatch(/THE HERON \(already speaking as the shot opens, in English\): "River gate!"/);
    const two = { ...FILM, moments: [{ ...FILM.moments[0], who: ['THE HERON', 'THE ANVIL'] }, ...FILM.moments.slice(1)] };
    expect(mangaLineSpeakers(two, scriptOf({ ...ANSWER, aSpeakers: [{ aLine: 1, bSpeaker: 'THE HERON' }] }, two))).toEqual(['THE HERON']);
    const told = { ...alone, moments: [{ ...alone.moments[0], lines: [{ ...line('', 'Meanwhile, at the gate.'), kind: 'narration' as const }] }, ...alone.moments.slice(1)] };
    expect(mangaLineSpeakers(told, scriptOf(ANSWER, told))).toEqual(['']);
    // Somebody not in the film's cast is not given a line for being alone in a panel.
    const stranger = { ...FILM, moments: [{ ...FILM.moments[0], who: ['A FERRYMAN'] }, ...FILM.moments.slice(1)] };
    expect(mangaLineSpeakers(stranger, scriptOf(ANSWER, stranger))).toEqual(['THE ANVIL']);
  });

  it('keeps somebody its writer left out, as they were noted', () => {
    expect(scriptOf().cast).toEqual([
      { screenName: 'THE HERON', look: 'A lean woman in a teal coat with one long braid.' },
      { screenName: 'THE ANVIL', look: 'Orange vest, arms bare to the shoulder, iron glove on the right hand', manner: 'Slow to anger. Power: black iron' },
    ]);
  });
});

describe('the writer\'s rules', () => {
  it('has whoever strikes, and whatever moves, looked for on the page before it is told', () => {
    // A door that swings open was filmed as kicked in, and a tackle as a strike of the hand (pages 136 to 139, 2026-12-31).
    const prompt = buildMangaMotionPrompt(15);
    expect(prompt).toContain('whose hand, foot or power is on it, in this panel or in the one before. When nobody\'s is, it moves by itself in the shot, and nobody kicks or strikes it.');
    expect(prompt).toContain('which part of the one is on which part of the other (a shoulder in the belly, arms round the waist), and which way each one\'s face, chest and feet point');
    expect(prompt).toContain('Does anybody strike, kick, push or open anything that no drawn hand, foot or body is on?');
  });

  // What the owner liked in the fights of 2026-12-30 ("oh yes, good improvments"): weight, a freeze on the blow, both fighters heard.
  it('has a fight told with weight, freezes, impacts, efforts and sounds, and a quiet scene without them', () => {
    const fight = buildMangaMotionPrompt(15);
    for (const rule of ['the planted foot drives', 'Write HIT-STOP right where a blow lands', 'Write IMPACT', 'the lens in mm', '{stone bursting}', '「<a sharp breath> Hah!」']) expect(fight).toContain(rule);
    const quiet = buildMangaMotionPrompt(15, false);
    expect(quiet).not.toContain('Write HIT-STOP');
    expect(quiet).toContain('Small things carry a quiet scene');
    // Longer films are told in fewer words a second, or their prompt would not fit.
    expect(fight).toContain('About 975 words for all the shots together');
    expect(buildMangaMotionPrompt(45)).toContain('About 1900 words for all the shots together');
  });

  it('asks for the empty places and the sheets\' looks, and for no picture of an act', () => {
    const prompt = buildMangaMotionPrompt(15);
    expect(prompt).toContain('that place as a camera sees it with nobody in it, before anything is broken');
    expect(prompt).toContain('their character sheet is drawn from this');
    expect(prompt).toContain('bThing: seldom anything');
    // A face drawn in a corner of a big panel was written as a giant face over the street (2026-12-31).
    expect(prompt).toContain('never a huge face in the air');
    expect(prompt).toContain('never a word about the script');
  });
});

/**
 * What the owner saw in the third film of the long fight (2027-01-01 and 02), as rules for any comic: "[the other one] is creating
 * the purple thing maybe", "this hand to hand ... comparatively bad", "why does he jump from the mirror", "the
 * postionings the actions movements all are bad".
 */
describe('who is where, and what a stranger would take a shot for', () => {
  const placed = { ...ANSWER, cShots: ANSWER.cShots.map((shot, index) => ({ ...shot, aStands: ['THE ANVIL alone, facing us.', 'THE HERON at the left, facing right; THE ANVIL far behind her, facing left', ''][index] })) };

  it('has its writer say who stands where before anything moves, and the film model told so at the head of the shot', () => {
    const script = scriptOf(placed);
    expect(script.shots.map(({ stands }) => stands)).toEqual(['THE ANVIL alone, facing us', 'THE HERON at the left, facing right; THE ANVIL far behind her, facing left', undefined]);
    const brief = briefOf(script);
    expect(brief).toMatch(/THE GATE, @page_1[^.]*\. The same unbroken shot flies on\. THE HERON at the left, facing right; THE ANVIL far behind her, facing left\. Wide\. The gate tears up/);
    expect(brief).toMatch(/THE SMILE, @page_2[^.]*\. Close on THE HERON\./);
    expect(buildMangaMotionPrompt(15)).toContain('- aStands:');
  });

  it('keeps who stands where through the edit of a refused script', () => {
    const script = scriptOf(placed);
    const edited = applyMangaMotionEdit({ bAbout: '', bCast: [], cShots: script.shots.map(() => ({ bMotion: 'Told in other words' })) }, script, FILM);
    expect(typeof edited === 'string' ? edited : edited.shots[1].stands).toBe('THE HERON at the left, facing right; THE ANVIL far behind her, facing left');
  });

  it('has the writer read its own shots again as a stranger, and takes what it then wrote anew', () => {
    const checked = scriptOf({ ...placed, dAgain: [
      { aShot: 2, bWrong: 'She was behind him in the shot before', cStands: 'THE HERON at the right, facing left', dMotion: 'Wide, 24 mm. The gate bursts out of the water BEHIND her' },
      { aShot: 1, bWrong: 'Nothing', cStands: '', dMotion: '' },
      { aShot: 9, bWrong: 'No such shot', cStands: 'Nobody', dMotion: 'Nothing' },
    ] });
    expect(checked.shots[1]).toMatchObject({ stands: 'THE HERON at the right, facing left', motion: 'Wide, 24 mm. The gate bursts out of the water BEHIND her', title: 'The gate', moment: 1 });
    expect(checked.shots[0].motion).toBe(scriptOf(placed).shots[0].motion);
    expect(checked.shots).toHaveLength(3);
    for (const asked of ['whose it is', 'the same way', 'looks like a jump', 'how many', 'still whole']) expect(buildMangaMotionPrompt(15)).toContain(asked);
  });

  it('asks for named moves in a fight and never for a flurry, and tells the film model so as well', () => {
    const fight = buildMangaMotionPrompt(15, true);
    expect(fight).toContain('never a flurry');
    expect(fight).toContain('Whoever is thrown');
    expect(fight).not.toContain('feints and guards');
    const quiet = buildMangaMotionPrompt(15, false);
    expect(quiet).not.toContain('never a flurry');
    for (const both of [fight, quiet]) expect(both).toContain('A chase, a ride or a fall');
    const brief = briefOf(scriptOf(), { ...FILM, action: true });
    for (const told of ['Fist never meets fist in the air', 'never on the feet', 'Hands are plain']) expect(brief).toContain(told);
    expect(briefOf(scriptOf(), { ...FILM, action: false })).not.toContain('Fist never meets fist');
  });

  it('says a voice again at every line where two people speak, and not where one does', () => {
    // Described once at the top, three of one man's four lines came out as low as the other man's (2027-01-01).
    const talk: MotionFilm = { ...FILM, cast: [{ ...FILM.cast[0], voice: 'Bright, high young woman. Teasing.' }, { ...FILM.cast[1], voice: 'low and rough; slow' }], moments: [FILM.moments[0], FILM.moments[1], { ...FILM.moments[2], who: ['THE HERON'], lines: [line('THE HERON', 'Too slow.')] }] };
    const brief = briefOf(scriptOf(ANSWER, talk), talk);
    expect(brief).toContain('THE ANVIL (already speaking as the shot opens, in English, voice: low and rough): "River gate!"');
    expect(brief).toContain('THE HERON (already speaking as the shot opens, in English, voice: Bright, high young woman): "Too slow."');
    const alone: MotionFilm = { ...talk, moments: FILM.moments };
    expect(briefOf(scriptOf(ANSWER, alone), alone)).toContain('THE ANVIL (already speaking as the shot opens, in English): "River gate!"');
  });

  it('has whoever the panel shows at the blow there from the start, and tells a power by what it does', () => {
    // Fourth film: "why would he slash if [the other one] is not even there", "i dont think its water there" (2027-01-02).
    const fight = buildMangaMotionPrompt(15, true);
    expect(fight).toContain('are there from the first frame');
    expect(fight).toContain('A cut has no colour and no light');
    for (const both of [fight, buildMangaMotionPrompt(15, false)]) {
      expect(both).toContain('"like water" is filmed as water');
      expect(both).toContain('a tenth of the picture');
      expect(both).toContain('whoever the page holds back still unseen');
    }
  });

  it('puts what the comic designed before every rule of ours', () => {
    // "its not like that . however it is designed in the manga , we have to adapt" (2027-01-02).
    for (const ask of [buildMangaMotionPrompt(15, true), buildMangaMotionPrompt(15, false)]) {
      const rule = ask.indexOf("The comic's own design comes before every rule below");
      expect(rule).toBeGreaterThan(-1);
      expect(rule).toBeLessThan(ask.indexOf('aPanels:'));
      expect(ask).toContain('kept out of it');
      expect(ask).toContain('A shot that does what its panel does holds');
    }
    const fight = buildMangaMotionPrompt(15, true);
    expect(fight).toContain('unless the panel draws them so');
    expect(fight).toContain('unless the panel draws them landing on their feet');
    expect(fight).not.toContain('a blow at an empty place makes no sense');
    expect(briefOf(scriptOf(), { ...FILM, action: true })).toContain('Where a shot says otherwise, the shot is right.');
  });

  it('has the finished script held against the pages once more, fact by fact', () => {
    // "what i want is to avoid mistakes and give somewhat accurate representation of things" (2027-01-02).
    const ask = buildMangaMotionPrompt(15, true);
    const again = ask.slice(ask.indexOf('dAgain:'));
    for (const fact of ['Look at its panel again', 'Is everybody there who is drawn in it, and nobody more', 'from the side that is drawn', 'the same one doing the same thing to the same one', 'broken, cut or open', 'guessed']) expect(again).toContain(fact);
    expect(again.indexOf('Look at its panel again')).toBeLessThan(again.indexOf('as a stranger'));
  });

  it('says what is behind a close face, in the light of the shot before', () => {
    // Fifth film: a man at the bottom of a pit in grey daylight, and a cut later before an evening skyline (2027-01-02).
    for (const ask of [buildMangaMotionPrompt(15, true), buildMangaMotionPrompt(15, false)]) {
      expect(ask).toContain('what is behind a face that is seen close');
      expect(ask).toContain('Nothing small passes in front of a face');
      expect(ask.slice(ask.indexOf('dAgain:'))).toContain('in the light of the shot before');
    }
  });

  it('carries what the story has done to a body from shot to shot, and keeps the lips shut in a thought', () => {
    // Sixth film: cut and soaked on four pages, almost clean in the fight, a dark patch from nowhere at its end (2027-01-02).
    for (const ask of [buildMangaMotionPrompt(15, true), buildMangaMotionPrompt(15, false)]) {
      expect(ask).toContain('The sheets show clean bodies and whole clothes');
      expect(ask).toContain('the lips are shut and do not move');
      expect(ask).toContain('the thing a line or a thought is about');
      expect(ask).toContain('Name the exact kind');
      expect(ask.slice(ask.indexOf('dAgain:'))).toContain('no cleaner than in the shot before');
    }
    expect(buildMangaMotionPrompt(15, true)).toContain('with what it misses still in the picture');
  });

  it('gives places and powers the colours of their series, and draws a place from where the shots see it', () => {
    // "the color of [his] domain is red" (2026-12-31): guessed blue-white, and drawn from the side while the page looks down on it.
    const ask = buildMangaMotionPrompt(15, true);
    expect(ask).toContain('A place or a power of a known series has the colours its anime gives it');
    expect(ask).toContain('from where most of its shots see it');
  });

  it('takes only the shape of a face from its sheet, which is drawn calm', () => {
    expect(briefOf()).toContain('The face on a sheet is calm: take its shape from there, and what it feels from the shots.');
  });
});

describe('the pictures drawn before the film', () => {
  const plan = (film: MotionFilm = FILM, script = scriptOf(), look: 'anime' | 'film-3d' = 'film-3d') => planMangaDrawings(film, script, look);

  it('are a sheet of each main character and each empty place, in the chosen look, and nothing that happens', () => {
    expect(plan().map(({ handle, kind, told }) => [handle, kind, told])).toEqual([
      ['@sheet_1', 'sheet', 'the character sheet of THE HERON'],
      ['@sheet_2', 'sheet', 'the character sheet of THE ANVIL'],
      ['@place_1', 'place', 'the empty place: the flooded car park'],
      ['@place_2', 'place', 'the empty place: the roof'],
    ]);
    const [heron, , carPark] = plan();
    expect(heron.prompt).toContain('A character sheet from a big-budget, photoreal 3D CGI film');
    expect(heron.prompt).toContain('looks like this: A lean woman in a teal coat with one long braid.');
    expect(heron.prompt).toContain('exactly as the pages draw them');
    expect(carPark.prompt).toContain('with nobody in it');
    expect(carPark.prompt).toContain('The view: A flooded car park in grey daylight, pillars at the left.');
    for (const { prompt } of plan()) expect(prompt).not.toMatch(/palms|tears up|smile drops|hand-drawn/);
    for (const { prompt } of plan(FILM, scriptOf(), 'anime')) expect(prompt).not.toMatch(/photoreal|CGI/);
  });

  it('are drawn of whoever the film is about: three people at most, and none who only passes by', () => {
    const names = ['ONE', 'TWO', 'THREE', 'FOUR'];
    const cast = names.map((screenName) => ({ screenName, look: `${screenName} in grey` }));
    const seen = (who: string[][]) => mangaSheetCast(cast, { moments: who.map((those) => moment(1, 'x', { who: those, seconds: 3 })) }).map(({ screenName }) => screenName);
    expect(seen([['ONE', 'TWO'], ['TWO'], ['three', 'TWO']])).toEqual(['TWO', 'ONE', 'THREE']);
    expect(seen([names, names])).toEqual(['ONE', 'TWO', 'THREE']);
    expect(seen([...Array.from({ length: 9 }, () => ['ONE']), ['FOUR']])).toEqual(['ONE']);
    expect(seen([[], []])).toEqual(['ONE']);
  });

  it('hold a thing that carries the scene, by itself, only where the script has one; a beast does not stand like a person', () => {
    const script = scriptOf({ ...ANSWER, bThing: { aName: 'the torn-off slab', bView: 'A slab of bricks with a railing' } });
    expect(plan(FILM, script).at(-1)).toMatchObject({ handle: '@thing_1', kind: 'thing', told: 'the torn-off slab, by itself' });
    expect(plan().some(({ kind }) => kind === 'thing')).toBe(false);
    const beast = plan({ ...FILM, cast: [{ ...FILM.cast[0], person: false }, FILM.cast[1]] })[0].prompt;
    expect(beast).not.toContain('both feet flat');
    expect(MANGA_MOST_DRAWINGS).toHaveLength(8);
  });

  const hurt = (aScreenName: string, aFromMoment: number, aUntilMoment = 0) => ({ aScreenName, aFromMoment, aUntilMoment, bState: 'A cut over the left eye, blood down that cheek' });
  const face = (aScreenName: string, aMoment: number) => ({ aScreenName, aMoment, bFace: 'Eyes wide, the mouth open in a scream' });

  it('hold somebody hurt and a face in a strong feeling only where the script found them on the pages, each from the sheet of that person', () => {
    expect(plan().some(({ kind }) => kind === 'hurt' || kind === 'face')).toBe(false);
    const script = scriptOf({ ...ANSWER, bHurt: [hurt('The Heron', 2)], bFaces: [face('THE HERON', 3), face('THE ANVIL', 1)] });
    expect(plan(FILM, script).slice(4).map(({ handle, kind, told, from }) => [handle, kind, told, from])).toEqual([
      ['@hurt_1', 'hurt', 'the hurt look of THE HERON', ['@sheet_1']],
      ['@face_1', 'face', 'a close face of THE HERON', ['@hurt_1', '@sheet_1']],
      ['@face_2', 'face', 'a close face of THE ANVIL', ['@sheet_2']],
    ]);
    const [, , , , wounded, scream] = plan(FILM, script);
    expect(wounded.prompt).toContain('the very character of the first attached picture, THE HERON, later in the story and hurt');
    expect(wounded.prompt).toContain('As it is now: A cut over the left eye, blood down that cheek. The 2 pictures after it are pages of one comic');
    expect(scream.prompt).toContain('The face now: Eyes wide, the mouth open in a scream.');
    // Neither is a picture of what happens: the film model goes back to the pose of one.
    for (const { prompt } of [wounded, scream]) expect(prompt).toMatch(/plain, even mid-grey studio ground/);
  });

  it('leave out whoever is not known, a moment there is none of and a second state of the same person, and take two of each at most', () => {
    const script = scriptOf({ ...ANSWER, bHurt: [hurt('A STRANGER', 1), hurt('THE HERON', 9), hurt('THE HERON', 1, 3), hurt('THE HERON', 2), hurt('THE ANVIL', 3)], bFaces: [face('', 1), face('THE HERON', 0), face('THE HERON', 1), face('THE HERON', 3), face('THE ANVIL', 3)] });
    expect(script.hurt).toEqual([expect.objectContaining({ screenName: 'THE HERON', from: 0, until: 2 }), expect.objectContaining({ screenName: 'THE ANVIL', from: 2 })]);
    // Healed by the third moment: the face there is clean.
    expect(plan(FILM, script).filter(({ kind }) => kind === 'face').map(({ from }) => from)).toEqual([['@hurt_1', '@sheet_1'], ['@sheet_1']]);
    expect(scriptOf()).not.toHaveProperty('hurt');
  });

  it('are told to the film model with the seconds each counts for, and a wound that is gone as gone', () => {
    const script = scriptOf({ ...ANSWER, bHurt: [hurt('THE HERON', 2, 3)], bFaces: [face('THE HERON', 3)] });
    const brief = briefOf(script);
    expect(brief).toMatch(/@hurt_1: THE HERON as hurt as they are for [\d.]+-[\d.]+s: every wound, stain and tear from here, each where it is here\. Before and after that THE HERON looks as on @sheet_1\./);
    expect(brief).toMatch(/@face_1: the face of THE HERON for [\d.]+-10s: how the eyes, the brows and the mouth stand there, and nothing else of it\./);
    expect(brief.match(/The face of THE HERON is as in @face_1\./g)).toHaveLength(1);
    expect(brief).toContain('The grey ground and the still poses of these are never a shot either.');
    expect(briefOf()).not.toMatch(/@hurt|@face|these are never a shot either/);
  });

  it('are asked for by what the panels draw, the face of whoever is threatened among them', () => {
    const ask = buildMangaMotionPrompt(15);
    expect(ask).toContain('none when no panel needs one');
    expect(ask).toContain('The face of whoever is threatened, or is told what changes everything, is one of these where a panel draws it.');
    expect(ask).toContain('as in the worst of these panels and no worse');
  });
});

describe('what the film model is sent', () => {
  it('says what each picture is for, sheets and places first, then the pages as the storyboard', () => {
    const brief = briefOf();
    expect(brief).toMatch(/^Overview: one scene of a finished, big-budget anime action film, 10 seconds\. THE ANVIL calls a gate/);
    expect(brief).toContain('@sheet_2: character sheet of THE ANVIL, front, side, back and face');
    expect(brief).toContain('The sheets, their rows of figures, the standing poses and the grey ground are never a shot.');
    expect(brief).toMatch(/@place_1: the first place, the flooded car park, for 0-[\d.]+s\./);
    expect(brief).toMatch(/@place_2: the second place, the roof, for [\d.]+-10s\./);
    expect(brief).toContain('@page_1 to @page_2: 2 comic pages in story order, the storyboard of this fight.');
    expect(brief).toContain('Read each page top to bottom, right before left.');
    expect(brief).toContain('speech balloons, big jagged letters, speed lines, panel borders and white paper are never in the picture');
    expect(brief.indexOf('@sheet_1')).toBeLessThan(brief.indexOf('@place_1'));
    expect(brief.indexOf('@place_1')).toBeLessThan(brief.indexOf('@page_1'));
  });

  it('names each panel by its page and its place, with its seconds, its title, its line first and its motion', () => {
    const brief = briefOf();
    expect(brief).toMatch(/\n0-[\d.]+s\. THE CALL, @page_1, at the top right\. THE ANVIL \(already speaking as the shot opens, in English\): "River gate!" Close, from below\./);
    expect(brief).toMatch(/s\. THE GATE, @page_1, running across the page at the bottom\. The same unbroken shot flies on\. Wide\./);
    expect(brief).toMatch(/-10s\. THE SMILE, @page_2, at the bottom left\. Close on THE HERON\. Her smile drops\./);
    expect(brief).toContain('THE ANVIL: Orange vest, arms bare to the shoulder, iron glove on the right hand. Slow to anger. Power: black iron.');
    expect(brief).toContain('The spoken lines are said word for word, in English as it is spoken by those born to it, one voice at a time, each ending before its shot ends.');
  });

  it('holds how a fight moves word for word, and a quiet scene to natural movement', () => {
    const fight = briefOf();
    for (const rule of ['HOW THE FIGHT MOVES', 'freeze completely, solid as a photograph, for about five frames', 'IMPACT: for four frames', 'Never slow motion, never floating, never sliding feet']) expect(fight).toContain(rule);
    const quiet = briefOf(scriptOf(), { ...FILM, action: false });
    expect(quiet).toContain('HOW IT MOVES');
    expect(quiet).not.toMatch(/HIT-STOP:|IMPACT:|action film|this fight/);
  });

  it('has a voice for each person as it was read', () => {
    const film = { ...FILM, cast: [{ ...FILM.cast[0], voice: 'a light, quick voice' }, FILM.cast[1]] };
    expect(briefOf(scriptOf(), film)).toContain('with one long braid. Voice: a light, quick voice.');
  });

  // The pages are ink on paper: asked for a "hand-drawn 2D anime scene", the film came back as one (2026-12-28).
  it('is told in the chosen look alone, the series\' own drawing only where the film is drawn', () => {
    const [anime, film3d] = [briefOf(), briefOf(scriptOf(), FILM, 'film-3d')];
    expect(anime).toMatch(/LOOK, for every single frame: the final cinema master, fully painted.* Thin lines and hard shadows\.\n/);
    expect(film3d).toContain('LOOK, for every single frame: photoreal 3D CGI in full colour');
    expect(film3d).not.toMatch(/Thin lines and hard shadows|cel shading|anime/);
    expect(anime).not.toMatch(/photoreal|hand-drawn/);
  });

  it('never names a picture that was left out, and tells a place without its picture in words', () => {
    const brief = briefOf(scriptOf(), FILM, 'anime', ['@sheet_1', '@place_2']);
    expect(brief).not.toMatch(/@sheet_2|@place_1/);
    expect(brief).toContain('@sheet_1: character sheet of THE HERON');
    expect(brief).toContain('Take only the person from it.');
    expect(brief).toMatch(/Place for 0-[\d.]+s, the flooded car park: A flooded car park in grey daylight, pillars at the left\./);
    expect(briefOf(scriptOf(), FILM, 'anime', [])).not.toMatch(/@sheet|@place|character sheet of/);
  });

  it('says that nobody speaks where nobody does, and calls one page a page', () => {
    const film = { ...FILM, pageCount: 1, moments: [moment(1, 'Rain.', { box: null })] };
    const brief = briefOf(scriptOf({ ...ANSWER, cShots: [{ aMoment: 1, aPlace: 1, aTitle: '', bJoined: true, bMotion: 'Rain hammers down', cSays: [], dSeconds: 10 }] }, film), film);
    expect(brief).toContain('@page_1: the comic page, the storyboard of this fight. It gives the order of the moves');
    expect(brief).toContain('0-10s. @page_1. Rain hammers down.');
    expect(brief).toContain('Nobody speaks.');
    // A place the film never comes to is not spoken of.
    expect(brief).toContain('@place_1: the place, the flooded car park, for 0-10s.');
    expect(brief).not.toContain('the roof');
  });

  it('fits what the film model takes, by taking the last sentences off the longest shots', () => {
    const long = Array.from({ length: 160 }, (_, index) => `THE HERON takes step number ${index} along the wall.`).join(' ');
    const brief = briefOf(scriptOf({ ...ANSWER, cShots: ANSWER.cShots.map((shot) => ({ ...shot, bMotion: long })) }));
    // The start puts the list of the pictures before it, and the model takes 20,000 characters in all.
    expect(brief.length).toBeLessThanOrEqual(18_200);
    expect(brief.length).toBeGreaterThan(18_000);
    expect(brief).toContain('VIDEO-WIDE RULES');
    expect(brief.match(/step number 0 along/g)).toHaveLength(3);
  });
});

describe('the edit of a refused script, whole', () => {
  const told = scriptOf({
    ...ANSWER, bThing: { aName: 'the bloody spear', bView: 'A spear dripping with blood' },
    bPlaces: [{ aName: 'the blood pit', bView: 'A pit of corpses' }, ANSWER.bPlaces[1]],
    cShots: ANSWER.cShots.map((shot, index) => (index ? shot : { ...shot, aTitle: 'The killing', aStands: 'THE ANVIL lies in a pool of blood' })),
  });

  it('is given everything the refused film was told in', () => {
    const asked = mangaMotionEditRequest(told);
    for (const word of ['The killing', 'THE ANVIL lies in a pool of blood', 'the blood pit', 'A pit of corpses', 'the bloody spear', 'dripping', 'Slow to anger']) expect(asked).toContain(word);
  });

  it('has none of the words that were refused left in the film', () => {
    const next = applyMangaMotionEdit({
      bAbout: 'THE ANVIL calls a gate', bCast: [], bPlaces: [{ aName: 'the red pit', bView: 'A pit of red stone' }, { aName: 'the roof', bView: 'A flat wet roof' }],
      bThing: { aName: 'the long spear', bView: 'A spear with a red shaft' },
      cShots: told.shots.map(({ motion }, index) => ({ aTitle: index ? 'On' : '', aStands: index ? '' : 'THE ANVIL lies on the ground', bMotion: motion })),
    }, told, FILM) as MangaMotionScript;
    const brief = briefOf(next);
    expect(brief).toContain('THE ANVIL lies on the ground');
    for (const word of ['killing', 'blood', 'corpses']) expect(brief).not.toContain(word);
    // Emptied, a title is gone: the refused one never comes back.
    expect(next.shots[0].title).toBeUndefined();
    expect(next.places.map(({ name }) => name)).toEqual(['the red pit', 'the roof']);
    expect(next.thing?.name).toBe('the long spear');
  });
});

describe('what the start would stop on', () => {
  it('has no @name in it but those of its own pictures, whatever a balloon says', () => {
    const film = { ...FILM, moments: [{ ...FILM.moments[0], lines: [line('THE ANVIL', 'Follow @river_king_07 and @sheet_9!')] }, ...FILM.moments.slice(1)] };
    const brief = briefOf(scriptOf(ANSWER, film), film);
    expect(brief).toContain('Follow river_king_07 and sheet_9!');
    expect(new Set(brief.match(/@[a-z0-9_]+/g))).toEqual(new Set(['@sheet_1', '@sheet_2', '@place_1', '@place_2', '@page_1', '@page_2']));
  });

  it('has only the first line of a shot under way as the shot opens: an answer waits for its question', () => {
    const film = { ...FILM, moments: [{ ...FILM.moments[0], seconds: 6, lines: [line('THE HERON', 'Who sent you?'), line('THE ANVIL', 'Nobody.')] }, ...FILM.moments.slice(1)] };
    const brief = briefOf(scriptOf({ ...ANSWER, cShots: ANSWER.cShots.map((shot, index) => (index ? shot : { ...shot, cSays: [1, 2] })) }, film), film);
    expect(brief.match(/already (speaking|heard) as the shot opens/g)).toHaveLength(1);
  });

  it('has nobody where a shot read again shows nobody, and keeps who stands where when it still names them', () => {
    const shots = ANSWER.cShots.map((shot) => ({ ...shot, aStands: 'THE HERON at the left' }));
    const again = (bMotion: string) => scriptOf({ ...ANSWER, cShots: shots, dAgain: [{ aShot: 1, dMotion: bMotion, cStands: '' }] }).shots[0];
    expect(again('The gate alone, tearing up out of the water').stands).toBeUndefined();
    expect(again('THE HERON turns away').stands).toBe('THE HERON at the left');
  });

  it('knows its people however their names are spelled', () => {
    const film = { ...FILM, cast: [{ ...FILM.cast[0], screenName: 'THE GREY HERON' }, FILM.cast[1]] };
    const script = scriptOf({ ...ANSWER, bCast: [{ aScreenName: 'The Grey-Heron', bLook: 'Teal coat, braid', cManner: '' }], bFaces: [{ aScreenName: 'the grey-heron', aMoment: 3, bFace: 'Jaw set' }] }, film);
    expect(script.cast[0].look).toBe('Teal coat, braid');
    expect(script.faces).toHaveLength(1);
  });

  it('draws no place that no shot is in, and tells a third one in words as its own', () => {
    const places = [...ANSWER.bPlaces, { aName: 'the long stair', bView: 'A wet stone stair' }];
    const at = (...all: number[]) => scriptOf({ ...ANSWER, bPlaces: places, cShots: ANSWER.cShots.map((shot, index) => ({ ...shot, aPlace: all[index] })) });
    const drawn = (script: MangaMotionScript) => planMangaDrawings(FILM, script, 'anime').filter(({ kind }) => kind === 'place').map(({ label }) => label);
    expect(drawn(at(2, 2, 2))).toEqual(['Place, the roof']);
    expect(briefOf(at(2, 2, 2))).toContain('@place_1: the place, the roof, for 0-10s');
    expect(drawn(at(1, 2, 3))).toEqual(['Place, the flooded car park', 'Place, the roof']);
    expect(briefOf(at(1, 2, 3))).toMatch(/Place for [\d.]+-10s, the long stair: A wet stone stair/);
  });

  it('films somebody real as they were made up, never as the writer saw them drawn', () => {
    const film = { ...FILM, cast: [{ ...FILM.cast[0] }, { screenName: 'THE ANVIL', look: 'A made-up bearded smith', real: true }] };
    expect(scriptOf(ANSWER, film).cast.find(({ screenName }) => screenName === 'THE ANVIL')?.look).toContain('A made-up bearded smith');
  });
});

describe('the edit of a refused script', () => {
  const script = scriptOf();
  const edited = { bAbout: '', bCast: [], cShots: script.shots.map(({ motion }) => ({ bMotion: `${motion}, in other words` })) };

  it('keeps every shot, its panel, its time and its line, and changes only the words', () => {
    const next = applyMangaMotionEdit(edited, script, FILM) as MangaMotionScript;
    expect(next.shots.map(({ moment: of, says, seconds }) => ({ of, says, seconds }))).toEqual(script.shots.map(({ moment: of, says, seconds }) => ({ of, says, seconds })));
    expect(next.shots[1].motion).toContain('in other words');
    expect(next).toMatchObject({ about: script.about, cast: script.cast, places: script.places });
    expect(next.shots.map(({ title, place, joined }) => [title, place, joined])).toEqual([['The call', 0, undefined], ['The gate', 0, true], ['The smile', 1, undefined]]);
    expect(JSON.parse(mangaMotionEditRequest(script)).cShots).toHaveLength(3);
  });

  it('is no edit when a shot is gone, so a film of something else is never made of the pages', () => {
    expect(applyMangaMotionEdit({ ...edited, cShots: edited.cShots.slice(1) }, script, FILM)).toBe('The edited script had other shots.');
    for (const level of [1, 2] as const) expect(buildMangaMotionEditPrompt({ level, refusal: 'content_filter' })).toContain('Never leave out, add or swap an event');
    expect(buildMangaMotionEditPrompt({ level: 1, refusal: 'prompt_gate' })).toContain('read as sexual');
  });
});
