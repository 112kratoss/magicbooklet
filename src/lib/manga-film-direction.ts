/**
 * How a Manga to anime film is directed: the panels say what happens and who comes out on top, and
 * the director here says how it moves, shot by shot, at full speed (owner, 2026-12-23: a first clip
 * that gave each panel one act for two and a half seconds was "slow and sluggish").
 *
 * One model directs and another checks its shots against the story (owner, 2026-12-23: "maybe deviding
 * the work might help"). They write only the shots and what goes with them. Everything that must not change is put into
 * the brief by code, word for word, on every try: each character's look and marks, their lines, the
 * drawing style and the quality wording. That is how the owner's own anime films stay on model
 * (KING OF ANIME, 2026-12-23): one fixed description, never told again in another writer's words.
 *
 * Nothing in this file calls a model, reads the database or spends a credit.
 */

import { cameraKeepingFacesAway, placeKeepingFacesAway, showsFaceOf, textKeepingFacesAway, viewWithoutCircling } from '@/lib/film-face-staging';
import { MANGA_LINE_ONSET_SECONDS, mangaSpeechSeconds, type MangaClipShape, type MangaLine, type MangaMoment } from '@/lib/manga-page-reading';
import { ANIME_STUDIO_VIDEO_MODEL_ID } from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';
import { startPromptMaxLength } from '../../ugc-mobile/lib/model-catalog/provider-prompt-limits';

/** A character as the film's brief needs them. */
export type DirectedCastMember = Readonly<{
  screenName: string;
  look: string;
  /** What nobody may change about them, in a few words each. */
  marks?: string;
  voice?: string;
  /** The film never shows their face: their look and marks say nothing of it (`film-face-staging.ts`). */
  faceAway?: true;
}>;

/** What the brief says besides the shots, as read off the pages. */
export type DirectedFilm = Readonly<{
  cast: readonly DirectedCastMember[];
  moments: readonly MangaMoment[];
  language: string;
  place: string;
  light: string;
  colours: string;
  gist?: string;
  outcome?: string;
  tvLook?: string;
  tvMotion?: string;
  durationSeconds: number;
  aspectRatio: MangaClipShape;
  /** What the film's first frame is, when it is a picture it is given; null when it is made from words. */
  givenFrame: string | null;
  /** Everybody filmed so far, by screen name: in the action whatever the moments call them now. */
  filmed?: readonly string[];
}>;

export type MangaShot = Readonly<{
  /** What moves, in order. */
  act: string;
  camera: string;
  seconds: number;
  /** The lines said in it, by their place in `filmLines`. */
  says: readonly number[];
  /** How many hits its director listed for it; missing when none were listed for the film. */
  hits?: number;
}>;

export type MangaFilmPlan = Readonly<{
  /** A fight, a chase or a disaster, which is cut fast; anything else is acted. */
  action: boolean;
  /** Somebody strikes somebody. A chase and a disaster are action too, and are counted in moves instead of hits. */
  fight: boolean;
  audio: string;
  cameraLife: string;
  firstFrame: string;
  geography: string;
  movement: ReadonlyMap<string, string>;
  physics: string;
  shots: readonly MangaShot[];
  worldRules: string;
}>;

/** The most a brief may hold: what a start takes for the film model, with a little to spare. */
export const MANGA_BRIEF_MAX_LENGTH = startPromptMaxLength(ANIME_STUDIO_VIDEO_MODEL_ID, { kind: 'video' }) - 480;
/** The longest a shot of an action film runs when nobody speaks in it, which its long takes may. */
const LONGEST_SILENT_SHOT = 3.5;
/** A long take has this much at least: the fastest shots that were measured were busy ones of three seconds. */
const SHORTEST_LONG_TAKE = 2.5;
/** The longest the rest of them run: longer drags, however much is asked for. */
const LONGEST_FAST_SHOT = 2.2;
/** From this many hits on, a shot is an exchange. */
const EXCHANGE_HITS = 4;
/** More hits a second than this have not been seen filmed: a take that lists more says no number. */
const MOST_HITS_A_SECOND = 3;
/** A plan with less than this share of the hits it was asked for goes back: one that is a hit or two short is not worth the time. */
const ENOUGH_HITS = 0.8;
/** The longest a shot runs with nothing in it that hits. */
const LONGEST_EMPTY_SHOT = 1.2;
/**
 * What an action film needs of hits for every second nobody speaks in. Of 109 fight shots of finished
 * films, those with 1.3 or more big moves a second moved more than twice as fast on screen as those
 * with fewer than 0.8, and more than two a second added nothing (2026-12-24). A director writes the
 * least it is asked for, and lists a few that nobody else would count: asked for 1.2 a second, four
 * plans came out at 1.1; asked for 1.9, eight came out at 1.3 to 1.9. A long film is asked for fewer,
 * so that its director answers in time.
 */
function hitsASecond(durationSeconds: number, fight = true): number {
  // A chase was not measured: it is asked for a move a second, so that it is not taken for a slow fight.
  if (!fight) return 1;
  return durationSeconds > 15 ? 1.2 : 1.9;
}

// ---------------------------------------------------------------------------------------------
// The wording that never changes
// ---------------------------------------------------------------------------------------------

/** The drawing, word for word as in the owner's own films (KING OF ANIME Part 1, 2026-12-22). */
const FILM_STYLE = 'Modern high-budget TV anime, hand-drawn 2D: very thin precise line art, cel shading with soft gradient shadows, strong rim light, detailed eyes and hair, glowing hand-drawn effects, particles and depth of field. Sharp detailed faces, intense expressions, and real weight in every move. Rich saturated colour with deep clean blacks, never muddy or foggy. No 3D look.';
const ACTION_STYLE = 'Sakuga-level action: smear frames, multiple after-images, speed lines, fists, blades and feet ballooning into the lens in extreme foreshortening, black-and-white and coloured-silhouette impact frames. Every hit has a wind-up, the strike, the impact and the reaction. Animated on twos at 12 drawings a second, bursts on ones.';
const ACTION_PACE = 'Everything plays at full speed, as fast as a real fight or faster. No slow motion, no floating, nobody stands and waits: each move starts before the last one has settled.';
const FILM_QUALITY = 'Crisp thin lines; on-model faces; stable faces, hair and outfits from the first frame to the last; well-drawn hands; consistent colours and screen direction. Every move readable from wind-up to follow-through.';

// ---------------------------------------------------------------------------------------------
// The ask
// ---------------------------------------------------------------------------------------------

const TEXT = { type: 'string' } as const;
const NUMBER = { type: 'number' } as const;

function record(properties: Record<string, unknown>): Record<string, unknown> {
  return { type: 'object', additionalProperties: false, required: Object.keys(properties), properties };
}

/** The kind of action film in which nobody strikes anybody. */
const NOBODY_STRIKES = 'chase or disaster';

/** The models fill an answer in the order of its fields' names, so what decides the shots sorts before them. */
export const MANGA_DIRECTION_SCHEMA: Record<string, unknown> = record({
  actionFilm: { type: 'boolean' },
  actionKind: { type: 'string', enum: ['fight', NOBODY_STRIKES] },
  approach: TEXT,
  audio: TEXT,
  cameraLife: TEXT,
  firstFrame: TEXT,
  geography: TEXT,
  movement: { type: 'array', items: record({ screenName: TEXT, moves: TEXT }) },
  physics: TEXT,
  shots: { type: 'array', items: record({ aHits: { type: 'array', items: TEXT }, act: TEXT, atMoment: NUMBER, camera: TEXT, says: { type: 'array', items: NUMBER }, seconds: NUMBER }) },
  worldRules: TEXT,
});

/** The fewest and the most shots an action film of this length is cut into. */
export function mangaShotCount(durationSeconds: number): { least: number; most: number } {
  // Few enough that some of them can hold a whole exchange: cuts alone do not make a film fast. A long
  // film's are a little longer, so that its director still answers in time.
  const slowest = durationSeconds > 15 ? 2.3 : 2.1;
  const fastest = durationSeconds > 15 ? 1.9 : 1.5;
  return { least: Math.max(3, Math.round(durationSeconds / slowest)), most: Math.max(4, Math.round(durationSeconds / fastest)) };
}

/** How many shots of an action film are long takes, by the seconds in which nobody speaks: two in fifteen, and none where one does not fit. */
export function mangaLongTakes(silentSeconds: number): number {
  return silentSeconds < SHORTEST_LONG_TAKE ? 0 : Math.max(1, Math.round(silentSeconds / 7.5));
}

/** The fewest hits a fight of this length has, or moves where nobody strikes, of which so many seconds are somebody speaking. */
export function mangaLeastHits(durationSeconds: number, spokenSeconds: number, fight = true): number {
  return Math.max(0, Math.round((durationSeconds - spokenSeconds) * hitsASecond(durationSeconds, fight)));
}

/** Every line the film says, in order, each with the moment it belongs to (from 0). */
export function filmLines(moments: readonly MangaMoment[]): ReadonlyArray<MangaLine & { moment: number }> {
  return moments.flatMap((moment, index) => moment.lines.filter((line) => line.spoken).map((line) => ({ ...line, moment: index })));
}

/** How long the shots with a line in them run, all together. */
export function mangaSpokenSeconds(moments: readonly MangaMoment[]): number {
  return filmLines(moments).reduce((all, line) => all + speechRoom([line]), 0);
}

/** How long a shot must be for what is said in it: the model takes up to a second to start a line. */
function speechRoom(lines: readonly Pick<MangaLine, 'spoken'>[]): number {
  return lines.length ? MANGA_LINE_ONSET_SECONDS + lines.reduce((all, line) => all + mangaSpeechSeconds(line.spoken), 0) : 0;
}

/**
 * What decides whether a fight looks fast (measured 2026-12-24, the owner on a clip of six big moves in
 * fifteen seconds: "a slow motion like feel"). These rules did more than any number of extra agents.
 */
function paceRules(durationSeconds: number, spokenSeconds: number): string[] {
  const hits = mangaLeastHits(durationSeconds, spokenSeconds);
  return [
    'PACE OF AN ACTION FILM, WHICH DECIDES EVERYTHING ELSE',
    `- A fight is measured in hits. A hit is a strike that lands, is blocked, is caught or is dodged by a hair, or a body thrown, slammed or driven across the ground. A strike and the guard that stops it are one hit. Debris, dust, a flash, a stagger or a limb flung by the blow are none. An exchange runs at two to three hits a second. A fight of this length has at least ${hits} hits, and never goes a second and a half without one, except under a spoken line.`,
    `- A chase or a disaster, where nobody strikes, is measured in moves: a leap, a vault, a slide, a swerve, a near miss, a crash, a fall. It has at least ${mangaLeastHits(durationSeconds, spokenSeconds, false)} moves, and what is said of hits here and below is said of its moves.`,
    '- The moments do not get equal time, whatever seconds stand beside them. A small one (a flick, a smile, a look) is worth half a second at most and shares its shot with bodies in motion, unless a line is said in it. The time it gives up goes to the exchanges on either side of it.',
    '- Never describe what a wrist, fingers, eyes, a breath or a weight shift do. The animators draw every step they are told, in full, and a film of small steps looks like slow motion. Name whole moves, by what they hit.',
    '- The densest exchanges are seen whole: both bodies head to foot, one continuous take, the camera racing round them. A close-up of a fist or a foot is a flash of 0.4 seconds inside a shot, never a shot of its own.',
    `- Never the same kind of hit twice running, and at least ${Math.min(7, Math.max(2, Math.ceil(hits / 2)))} kinds in the film: straight, hook, elbow, knee, roundhouse, spinning heel kick, low sweep jumped over, shoulder charge, grab and throw, slam, vault or wall run into a strike, a double clash that hurls both apart; in a chase, those of its moves. Four punches into a guard are one hit to a viewer. What a moment shows happens once: a hit you invent is never the same one.`,
    `- The action covers ground: every exchange ends somewhere else than it began, and uses what is there: the rail, the kerb, the wall, the rubble, the height of a leap. At least ${Math.max(1, Math.round(hits / 7))} of the hits leave the ground.`,
  ];
}

/**
 * How a film is staged that never shows these faces. Said before the shots, and over whatever is said
 * of them: "both bodies whole, the camera racing round them" is a view of every face there is.
 */
function facesAwayRules(away: readonly string[], everybody: boolean): string[] {
  if (away.length === 0) return [];
  const who = away.join(' and ');
  const each = away.length > 1 ? 'either' : who;
  return [
    away.length > 1 ? 'THE FACES THAT ARE NEVER SEEN' : 'THE FACE THAT IS NEVER SEEN',
    `- ${everybody ? 'Nobody\'s face is' : `${away.length > 1 ? 'The faces of' : 'The face of'} ${who} ${away.length > 1 ? 'are' : 'is'}`} in any shot, not for a moment and not small: the film service turns the film down for it. This goes before every other rule here.`,
    `- The camera of every shot ${each} is in says from where: from behind, low, past the shoulder; a fist, a hand, a foot or a sash at the lens; straight down from above; far off and tiny; a black shape in an ink drawing for an impact. Never from the front or the side, and never a camera that circles all the way round.`,
    everybody
      ? '- An exchange is seen from behind one of them, whose back hides the other\'s face, from straight above, or as hands, feet and what they strike.'
      : `- An exchange seen whole is seen from behind ${who}, with the other one facing us: their face shows what ${who} ${away.length > 1 ? 'do' : 'does'} to them. A half circle behind the back is as far as the camera goes.`,
    `- Write nothing of the eyes, the mouth, a grin or a look of ${who}. What ${each} feels is in the shoulders, the hands and the speed, and a blow to the face is one to the head. ${away.length > 1 ? 'They are' : `${who} is`} as strong in the film as anybody: a back that fills the frame, a hand that sweeps past the lens.`,
    `- A line ${each} says is heard over a back, a hand or whoever hears it. Nobody is seen saying it.`,
    '',
  ];
}

export function buildMangaDirectionPrompt(input: Readonly<{ durationSeconds: number; opensOnPicture: boolean; spokenSeconds?: number; facesAway?: readonly string[]; everybodyAway?: boolean }>): string {
  const { durationSeconds, opensOnPicture, spokenSeconds = 0, facesAway = [], everybodyAway = false } = input;
  const { least, most } = mangaShotCount(durationSeconds);
  const takes = mangaLongTakes(durationSeconds - spokenSeconds);
  const long = durationSeconds > 15;
  return [
    'You are the action director of a prestige anime studio: storyboard artist, fight choreographer and camera operator in one. You are given a short story in moments. A video model films exactly what you write, so what you leave out does not move.',
    `Direct it as a ${durationSeconds}-second film in the most exciting way it can be shot, without changing the story. Answer with JSON in the given schema.`,
    '',
    'THE STORY IS FIXED',
    '- Every moment is in the film, in order, and is the key pose of its shot: same limbs, same result, same winner. It is hit in full motion and gone again, never posed.',
    '- Between two moments you invent the movement that carries the bodies from one to the next: footwork, feints, slips, parries, blocked counters, a grab that is torn loose, a chase along a wall. Whatever you invent is blocked, dodged, parried or glances off. No blow lands that the moments do not show, and nobody gains an upper hand they do not have there.',
    '- Name characters only by the screen names you are given, spelled exactly so and in full every time, never by initials. Never describe their face, hair or clothes: that is already written, and must not be told twice.',
    '',
    'actionFilm: true for a fight, a chase, a battle or a disaster; false for a talk, a joke, a quiet or a romantic scene.',
    `actionKind: "fight" when anybody strikes anybody, "${NOBODY_STRIKES}" when nobody does.`,
    'approach: two sentences: the one idea that makes this film exciting, and where it peaks.',
    '',
    ...paceRules(durationSeconds, spokenSeconds),
    '',
    ...facesAwayRules(facesAway, everybodyAway),
    'SHOTS OF AN ACTION FILM',
    `- ${least} to ${most} shots for these ${durationSeconds} seconds. ${takes === 0 ? '' : `${takes === 1 ? 'One is a continuous take' : `Up to ${takes} are continuous takes`} of 2.5 to 3.5 seconds holding five to seven hits${takes === 1 ? '' : ' each'}. `}The rest run 0.6 to 1.6 seconds, unless a line needs longer.`,
    '- Full speed. Never write slow motion, slowly, floats, lingers, holds, pauses, poses or faces off. The one still beat allowed is a dead stop of up to 0.4 seconds just before the biggest hit.',
    `- act: at most 45 words${long ? ' in a continuous take and 25 in any other shot' : ''}, present tense: the hits in a run, as a fight choreographer calls them, each in three to eight words: who strikes, by name, with which limb, and what of the other's meets it. "They trade blows" and "a hook meets a guard" are no hits: nobody can tell whose they are. A good act reads like this one, from another film: "One continuous take: THE COOK's tray against THE WAITER's shoe, his spinning heel kick against THE WAITER's crossed forearms, THE WAITER's low sweep jumped over, THE COOK's downward pan stopped by a raised shin, a double clash that throws both apart through the plates."`,
    '- Every move starts from where the last one left the bodies, on the other foot, off the wall, out of the skid. A strike has its whip of a wind-up, a smear, the contact and what it does: heads snap, feet leave the ground, asphalt cracks, dust jumps. Whoever is hit is thrown and tumbles.',
    '- A blow that misses must be seen to miss. The target has left its path before it comes through: say how far away they already are and what it tears instead, hair, dust, the ground. Shoot it from the side, with open air between the fist and the face.',
    '- The fighters move differently, and the fight travels: walls, kerbs, rails, wreckage and height are used, and what breaks stays broken.',
    '- Blows are shown by flashes, shockwaves, debris and torn cloth, never by blood or wounds.',
    '',
    'SHOTS OF ANY OTHER FILM',
    '- Shots of 1.5 to 3.5 seconds. Acting in small steps in order: a glance, a breath, a hand that stops, a turn. Something moves in every shot, and the camera has a reason to be where it is.',
    '',
    'EVERY SHOT',
    `- aHits: write this first: every hit in the shot, one entry each, in ${long ? 'one or two words: the kind it is' : 'at most six words'}; in a shot with a line, the speaker's move. Empty in a film that is no action film.`,
    '- atMoment: the moment it films or leads into, from 1. Every moment has at least one shot.',
    `- camera: at most ${long ? 10 : 18} words: how close, from where, how it moves, and how it cuts in from the shot before (on a fist, through a flash, a whip pan). A view from the front is front-on, never full frontal. Never the same view twice running, and never two people side by side seen from the front.`,
    '- How a moment is drawn is a still picture: take its angle and its force, not what stands in front of it. No limb, foot or object covers the face that matters or fills the picture: one drawn towards the reader whips past the lens in a shot of its own, before the face.',
    `- A shot with a line is close on the speaker's face and upper body, seen clearly, and no longer than the line needs${facesAway.length ? ', unless their face is never seen' : ''}. Whatever happens before it has its own shot.`,
    '- A line is said as its shot opens: act tells what the speaker does while they say it and until the cut, never something they do first.',
    '- In an action film nobody stands to speak, and the fight does not wait for a line: the speaker is in the middle of a move that carries their whole body, a charge, a slide back, a turn out of a guard, a rise from the ground. aHits names that move, and act tells it. A raised fist, a stance, a grin or a power that glows is no move. The move is seen: they come at the lens, cross the frame or are swept past, with the ground, walls or wreckage streaking by behind them. A camera that rides along at their speed, on a face before dust or sky, films somebody standing still.',
    '- says: the numbers of the lines said in it. Every line is said once, in its own moment, in a shot where the speaker\'s mouth is seen, if it ever is, and which is long enough for it: the seconds are given beside each line. Never write the words themselves.',
    `- seconds: its length. All of them add up to ${durationSeconds}.`,
    '- The last shot ends on an act or a change in a face, still moving when the film stops.',
    '',
    'AROUND THE SHOTS',
    'movement: for each character, under their screen name: how they fight or move, in at most 15 words, so that no two move alike.',
    `cameraLife: at most 35 words: the camera as an operator who is in it: ${facesAway.length ? 'half circles behind the back' : 'orbits'}, tracks at ankle height, whip pans that overshoot, crash zooms, a jolt on every impact.`,
    'geography: at most 35 words: who holds which side of the screen, which way the action runs, where it travels to.',
    opensOnPicture
      ? 'firstFrame: "" : the film opens on a picture that is given, and the first shot moves out of it.'
      : 'firstFrame: at most 45 words: the first picture, already in motion: lens height, tilt, who is on which third, the line of action, what is blurred in front.',
    'physics: at most 40 words: what the blows and the place do to each other: dust, glass, cloth, hair, water, cracks that stay.',
    'worldRules: at most 40 words: how any power or weapon in the story looks and behaves. "" when there is none. Nothing here or anywhere of how the characters are designed: their looks are settled and written beside your shots.',
    'audio: at most 35 words: the sounds, in order. No music, and never the words of a line.',
    'Never put anything in quotation marks.',
  ].join('\n');
}

/** What the director is sent: the story in its moments, and its lines by number, each with the seconds it needs. */
export function mangaDirectionRequest(story: string, moments: readonly MangaMoment[]): string {
  const lines = filmLines(moments);
  return [
    story,
    '',
    lines.length ? 'The lines, by number:' : 'There are no lines.',
    ...lines.map((line, index) => `${index + 1}. In moment ${line.moment + 1}, ${line.speaker || 'a voice off screen'}: at least ${speechRoom([line]).toFixed(1)} seconds.`),
  ].join('\n');
}

// ---------------------------------------------------------------------------------------------
// The answer
// ---------------------------------------------------------------------------------------------

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.replace(/["“”]/g, '').replace(/\s+/g, ' ').trim() : '';
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    : [];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * What a director says who puts others in the place of the cast. Shown characters it knows, GPT-6.3 Astra
 * would not have them animated: six of its nine plans for known fights asked for "original fighter designs"
 * among the rules of the world, and one renamed everybody in its shots (2026-12-26). A finished film was made
 * from such a brief: one of its two fighters was somebody else.
 */
const CALLS_THEM_ORIGINAL = /(?<!\b(?:the|his|her|its|their|these|those)\s(?:[\w-]+\s)?)\boriginal\s+(?:[\w-]+\s+){0,2}(?:designs?|characters?|fighters|figures|models?|model sheets?|likenesses|identit(?:y|ies)|cast|duo|pair|trio|quartet)\b/i;
const WILL_NOT_HAVE_THEM = /\b(?:new|distinct|generic|alternative)\s+(?:new\s+)?(?:character|fighter|cast)\s+(?:designs?|models?)\b|\bproduction labels?\b|\bcopyright\w*|\btrademarked\b|\brecogni[sz]able\s+(?:[\w-]+\s+){0,2}(?:characters?|cast|likeness(?:es)?|franchise)\b/i;

/** The words of a name, without its article. */
function nameWords(name: string): string[] {
  return name.toUpperCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word && word !== 'THE');
}

/** Everybody named in capitals, as a screen name is: "THE KITE's blade" names KITE. A cast without articles is named without them. */
function capitalNames(text: string, cast: ReadonlyArray<Pick<DirectedCastMember, 'screenName'>>): string[][] {
  const article = cast.some(({ screenName }) => /^THE\s/i.test(screenName)) ? 'THE\\s+' : '(?:THE\\s+)?';
  const word = '\\p{Lu}[\\p{Lu}\\p{N}]+(?!\\p{Ll})';
  return [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${article}(${word}(?:[\\s-]+${word})*)`, 'gu'))].map(([, name]) => nameWords(name)).filter((words) => words.length > 0);
}

/**
 * Whether an answer about the film is about other people than its cast: it says so somewhere, or it names
 * somebody nobody has heard of where one the story is about is nowhere. Who they are was settled from the
 * person's own pages, so such a direction is none of this film's, and is not used. A review holds only the
 * acts it puts right, and may name whoever `directed`, the shots it was shown, already does.
 */
export function replacesTheCast(answer: Readonly<Record<string, unknown>>, film: Pick<DirectedFilm, 'cast' | 'moments' | 'gist' | 'outcome'>, directed = ''): boolean {
  const { cast, moments } = film;
  const story = [film.gist, film.outcome, ...moments.map(({ moment }) => moment)].join(' . ');
  const texts = (value: unknown): string[] => (typeof value === 'string'
    ? [value]
    : value !== null && typeof value === 'object' ? Object.values(value).flatMap(texts) : []);
  // A story of an original and its copies may speak of them.
  const redraws = (text: string) => WILL_NOT_HAVE_THEM.test(text) || (!/\boriginals?\b/i.test(story) && CALLS_THEM_ORIGINAL.test(text));
  if (texts(answer).some(redraws)) return true;

  const full = (values: readonly unknown[]) => values.map((value) => fullScreenNames(textOf(value), cast, moments)).join(' . ');
  const heard = ` ${`${story} . ${directed}`.toUpperCase().split(/[^\p{L}\p{N}]+/u).join(' ')} `;
  /** Named in capitals, and neither one of the cast, in whole or for short, nor somebody of the story. */
  const namesAnother = (text: string) => capitalNames(text, cast).some((words) => (
    !heard.includes(` ${words.join(' ')} `) && !cast.some(({ screenName }) => words.every((word) => nameWords(screenName).includes(word)))
  ));
  if (!Array.isArray(answer.shots)) return namesAnother(full(records(answer.faults).map(({ repairedAct }) => repairedAct)));

  const acts = full(records(answer.shots).map(({ act }) => act));
  if (!namesAnother(acts)) return false;
  const told = `${acts} . ${full(records(answer.movement).map(({ screenName }) => screenName))}`;
  const inMoments = moments.map(({ moment }) => namesIn(moment, cast));
  const often = cast.map((member) => inMoments.filter((named) => named.includes(member)).length);
  // Whom the story is about: in half its moments and more, or in more of them than anybody else.
  const theirs = cast.filter((_, index) => often[index] > 0 && (often[index] * 2 >= moments.length || often[index] === Math.max(...often)));
  return theirs.some((member) => {
    if (namesIn(told, cast).includes(member)) return false;
    const last = ownLastWord(member, cast);
    const own = nameWords(member.screenName).map(escapeRegExp).join('|');
    return !last || !new RegExp(`(?<![\\p{L}\\p{N}])the\\s+(?:(?:${own})[\\s-]+)*${escapeRegExp(last)}(?![\\p{L}\\p{N}])`, 'iu').test(told);
  });
}

/** The last word of a character's name, when it is in nobody else's: RITUALIST is THE MARKED RITUALIST. */
function ownLastWord({ screenName }: Pick<DirectedCastMember, 'screenName'>, cast: ReadonlyArray<Pick<DirectedCastMember, 'screenName'>>): string | undefined {
  const last = nameWords(screenName).at(-1);
  return last && cast.filter((member) => nameWords(member.screenName).includes(last)).length === 1 ? last : undefined;
}

/** Letters in capitals that are a camera's, a mixer's or a cry, whoever's initials they are. */
const NO_INITIALS = new Set(['FPS', 'SFX', 'VFX', 'MCU', 'MLS', 'MWS', 'BTS', 'BRR', 'GRR', 'HMM', 'PFF', 'PST', 'SHH', 'TCH', 'TSK']);

/**
 * A text with everybody in it named in full. A director short of words wrote "RITUALIST's knee meets WHF's
 * forearms" (2026-12-26), and the film model is told of nobody by those names. Initials are only read in
 * `anAct`, what is done in the film, whose moments are given for their words: a camera's shorthand is no
 * character. They are three letters that make no word, for a name left short is better than a wrong one.
 */
export function fullScreenNames(text: string, cast: ReadonlyArray<Pick<DirectedCastMember, 'screenName'>>, anAct?: DirectedFilm['moments']): string {
  const initialsOf = ({ screenName }: Pick<DirectedCastMember, 'screenName'>) => nameWords(screenName).map((word) => word[0]).join('');
  const words = new Set([...cast.map(({ screenName }) => screenName), ...(anAct ?? []).map(({ moment }) => moment)].flatMap(nameWords));
  const areTheirs = (initials: string) => /^[^AEIOUY]{3,}$/.test(initials) && !NO_INITIALS.has(initials) && !words.has(initials)
    && cast.filter((other) => initialsOf(other) === initials).length === 1;
  const forShort = cast.map((member) => {
    const last = ownLastWord(member, cast);
    const initials = initialsOf(member);
    return [
      ...(last ? [`(?<!\\p{Lu}{2}[\\s-]+)(?:THE\\s+)?(?:(?:${nameWords(member.screenName).map(escapeRegExp).join('|')})[\\s-]+)*${escapeRegExp(last)}(?!\\s+\\p{Lu}{2})`] : []),
      ...(anAct && areTheirs(initials) ? [`(?:THE\\s+)?${initials}`] : []),
    ].join('|') || '(?!)';
  });
  // All of them at once, the names in full before any for short, so that a name just written is not read again.
  const inFull = [...cast].sort((a, b) => b.screenName.length - a.screenName.length);
  const any = [...inFull.map(({ screenName }) => escapeRegExp(screenName)), ...forShort].map((own) => `(${own})`).join('|');
  if (!any) return text;
  const theirs = [...inFull, ...cast];
  return spellScreenNames(text, cast).replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${any})(?![\\p{L}\\p{N}])`, 'gu'), (...found) => (
    theirs[found.slice(1, theirs.length + 1).findIndex((own) => own !== undefined)].screenName
  ));
}

/** A screen name however a writer spelled it: "the white-haired fighter" is THE WHITE HAIRED FIGHTER. */
export function spellScreenNames(text: string, cast: ReadonlyArray<Pick<DirectedCastMember, 'screenName'>>): string {
  return [...cast]
    .sort((a, b) => b.screenName.length - a.screenName.length)
    .reduce((told, { screenName }) => {
      const words = screenName.split(/[\s-]+/).filter(Boolean).map(escapeRegExp);
      if (words.length < 2) return told;
      return told.replace(new RegExp(`(?<![\\p{L}\\p{N}])${words.join('[\\s-]+')}(?![\\p{L}\\p{N}])`, 'giu'), () => screenName);
    }, text);
}

/**
 * Shares the clip's seconds out by what was asked, no shot shorter or longer than it may be. Seconds
 * that nobody may take go to the shots that can stretch, before anything is made longer than it should.
 */
function timeShots(shots: ReadonlyArray<Readonly<{ asked: number; least: number; most: number; stretch?: number }>>, total: number): number[] {
  const seconds = shots.map(({ least }) => least);
  const sum = () => seconds.reduce((all, shot) => all + shot, 0);
  for (const limits of [shots.map(({ most }) => most), shots.map(({ most, stretch }) => Math.max(most, stretch ?? 0))]) {
    // What one shot may not take goes to the others, until all of it is given.
    for (let left = total - sum(); left > 0.01; left = total - sum()) {
      const open = limits.flatMap((most, index) => (seconds[index] < most - 0.001 ? [index] : []));
      if (open.length === 0) break;
      const wants = open.map((index) => Math.max(0.1, shots[index].asked - shots[index].least));
      const wanted = wants.reduce((all, want) => all + want, 0);
      open.forEach((index, at) => {
        seconds[index] = Math.min(limits[index], seconds[index] + (wants[at] / wanted) * left);
      });
    }
  }
  // Too much for the clip even at its shortest, or too few shots to fill it: everything gives alike.
  const given = sum();
  return seconds.map((shot) => (shot / given) * total);
}

const LIMB = '(?:sandals?|foot|feet|soles?|heels?|shoes?|boots?|legs?|knees?|thighs?)';
/** A camera set behind a limb: "past the raised sole". */
const CAMERA_PAST_A_LIMB = new RegExp(`\\b(?:past|behind|beneath|under|through|around|over|by)\\b[^.;]{0,40}\\b${LIMB}\\b`, 'i');
/** A limb brought to the lens: "the sole swings past the lens". One that only strikes something, a screen or a camera among them, is an act. */
const LIMB_AT_THE_LENS = new RegExp(`\\b${LIMB}\\b[^.;]{0,60}\\b(?:foreshortened|foreground|lens|viewer|(?:fills?|filling|into|in|enters?|entering)\\s+(?:the\\s+)?(?:frame|picture)|(?:past|to|towards?|at|by|before|near|nearest)\\s+(?:the\\s+)?(?:frame|picture|camera|screen))\\b`, 'i');

/** Whose faces a film never shows. */
export function facesAwayOf(cast: ReadonlyArray<Pick<DirectedCastMember, 'screenName' | 'faceAway'>>): string[] {
  return cast.filter(({ faceAway }) => faceAway).map(({ screenName }) => screenName);
}

/** A shot that shows none of those faces, whatever its director or its reviewer wrote. */
function keepingFacesAway({ act, camera }: Pick<MangaShot, 'act' | 'camera'>, cast: DirectedFilm['cast']): Pick<MangaShot, 'act' | 'camera'> {
  const away = facesAwayOf(cast);
  if (away.length === 0) return { act, camera };
  const named = namesIn(act, cast).map(({ screenName }) => screenName).find((name) => away.includes(name)) ?? away[0];
  const kept = textKeepingFacesAway(act, away, cast) || `${named}'s hands close into fists`;
  return { act: kept, camera: cameraKeepingFacesAway(camera, kept, away, cast) };
}

/**
 * A shot somebody speaks in, with nothing in front of their face. A panel drawn with a sole towards
 * the reader was filmed so for its line's three seconds, sole and all (the paid clip of 2026-12-23),
 * and a director told of it wrote the sole back in.
 */
function seenSpeaking(act: string, camera: string, says: readonly MangaLine[], cast: DirectedFilm['cast'] = []): Pick<MangaShot, 'act' | 'camera'> {
  const speaker = says.find((line) => line.kind === 'speech' && line.speaker)?.speaker;
  if (!speaker || facesAwayOf(cast).includes(speaker)) return { act, camera };
  const clear = act.split(/(?<=[.;,])\s+/).filter((part) => !LIMB_AT_THE_LENS.test(part)).join(' ').replace(/[;,\s]+$/, '');
  return {
    act: clear || `${speaker}'s face changes`,
    camera: !camera || CAMERA_PAST_A_LIMB.test(camera) || LIMB_AT_THE_LENS.test(camera) ? `Close on ${speaker}'s face and upper body, seen clearly, pushing in` : camera,
  };
}

/** How long each shot runs: by what was asked, by what is said in it, and in an action film by its hits. */
function shotSeconds(
  shots: ReadonlyArray<Pick<MangaShot, 'seconds' | 'says' | 'hits'>>,
  { moments, durationSeconds }: Pick<DirectedFilm, 'moments' | 'durationSeconds'>,
  { action, fight }: Pick<MangaFilmPlan, 'action' | 'fight'>,
): number[] {
  const lines = filmLines(moments);
  const spoken = shots.map(({ says }) => speechRoom(says.map((at) => lines[at])));
  // The long takes are the fullest shots, whatever was asked: a long shot with little in it drags. With
  // no hits listed only one may be long, the one its director asked most for.
  const listed = shots.some(({ hits }) => hits !== undefined);
  const longTakes = shots.map((shot, index) => ({ ...shot, index })).filter(({ index }) => shots[index].says.length === 0)
    .sort((a, b) => (b.hits ?? 0) - (a.hits ?? 0) || b.seconds - a.seconds)
    .slice(0, listed ? mangaLongTakes(durationSeconds - spoken.reduce((all, room) => all + room, 0)) : 1)
    .map(({ index }) => index);
  // A long film is cut a little slower (`mangaShotCount`).
  const fast = Math.max(LONGEST_FAST_SHOT, (1.2 * durationSeconds) / shots.length);
  /** What is left for the long takes when every other shot has the least it needs, shared between them. */
  const roomForTakes = (durationSeconds - spoken.reduce((all, room) => all + (room || 0.5), 0)) / longTakes.length;
  return timeShots(shots.map((shot, index) => {
    // A shot with a line is as long as the line and a breath: what is left over belongs to the action.
    if (spoken[index] > 0) return { asked: shot.seconds, least: spoken[index], most: spoken[index] + 0.5 };
    if (!action) return { asked: shot.seconds, least: 0.5, most: Infinity };
    const isLong = longTakes.includes(index);
    const longest = isLong ? LONGEST_SILENT_SHOT : Math.min(fast, LONGEST_SILENT_SHOT);
    if (shot.hits === undefined) return { asked: shot.seconds, least: 0.5, most: longest };
    const most = Math.min(longest, Math.max(LONGEST_EMPTY_SHOT, shot.hits / hitsASecond(durationSeconds, fight)));
    return { asked: shot.seconds, least: isLong ? Math.max(0.5, Math.min(SHORTEST_LONG_TAKE, most, 0.5 + roomForTakes)) : 0.5, most, stretch: longest };
  }), durationSeconds);
}

/**
 * Reads the director's answer into a plan that can be filmed: its shots in the story's order, timed to
 * the clip, every line said once in a shot of its own moment. Null when there is nothing to film.
 */
export function readMangaFilmPlan(answer: Readonly<Record<string, unknown>>, film: Pick<DirectedFilm, 'cast' | 'moments' | 'durationSeconds'>): MangaFilmPlan | null {
  const { cast, moments } = film;
  const away = facesAwayOf(cast);
  const told = (value: unknown) => textKeepingFacesAway(fullScreenNames(textOf(value), cast), away, cast);
  const done = (value: unknown) => fullScreenNames(textOf(value), cast, moments);
  const lines = filmLines(moments);
  let reached = 0;
  const shots = records(answer.shots).flatMap((shot) => {
    const written = done(shot.act);
    if (!written) return [];
    const { act, camera } = keepingFacesAway({ act: written, camera: fullScreenNames(textOf(shot.camera), cast) }, cast);
    const at = Math.round(Number(shot.atMoment)) - 1;
    // The story never runs backwards, whatever number a shot was given.
    reached = Number.isFinite(at) ? Math.min(moments.length - 1, Math.max(reached, at)) : reached;
    const seconds = Number(shot.seconds);
    const says = Array.isArray(shot.says) ? shot.says.map((number) => Math.round(Number(number)) - 1) : [];
    const hits = Array.isArray(shot.aHits) ? shot.aHits.filter((hit) => textOf(hit)).length : undefined;
    return [{ act, camera, at: reached, seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : 1.5, says, hits }];
  });
  if (shots.length === 0) return null;

  // Each line goes to the first shot of its moment that asked for it, or to that moment's last shot,
  // and never before the line it answers.
  let spokenBy = 0;
  const said = shots.map((): number[] => []);
  lines.forEach((line, index) => {
    const own = shots.map((_, at) => at).filter((at) => shots[at].at === line.moment && at >= spokenBy);
    const asked = own.find((at) => shots[at].says.includes(index));
    const place = asked ?? own.at(-1) ?? shots.reduce((last, shot, at) => (shot.at <= line.moment ? at : last), spokenBy);
    spokenBy = place;
    said[place].push(index);
  });
  const action = answer.actionFilm !== false;
  const fight = answer.actionKind !== NOBODY_STRIKES;
  const seconds = shotSeconds(shots.map((shot, index) => ({ ...shot, says: said[index] })), film, { action, fight });
  return {
    action,
    fight,
    audio: told(answer.audio),
    cameraLife: away.length ? viewWithoutCircling(told(answer.cameraLife)) : told(answer.cameraLife),
    firstFrame: placeKeepingFacesAway(told(answer.firstFrame), away, cast),
    geography: told(answer.geography),
    movement: new Map(records(answer.movement).map((entry) => {
      const name = done(entry.screenName).toUpperCase();
      // Told of them alone, their own moves name nobody.
      const moves = done(entry.moves);
      return [name, away.includes(name) ? textKeepingFacesAway(`${name}: ${moves}`, away, cast).replace(`${name}: `, '') : moves];
    })),
    physics: told(answer.physics),
    shots: shots.map(({ act, camera, hits }, index) => ({
      ...seenSpeaking(act, camera, said[index].map((at) => lines[at]), cast), seconds: seconds[index], says: said[index], ...(hits === undefined ? {} : { hits }),
    })),
    worldRules: told(answer.worldRules),
  };
}

const SLOW = /\b(?:slow[- ]?mo(?:tion)?|slowly|in slow|lingers?|lingering|hangs? motionless|frozen|freezes?|stands? still|holds? (?:still|steady|(?:the|their|his|her|its) (?:pose|stance))|faces? off)\b/i;
/** A hold is a grip in what the fighters do, and a dead shot in what the camera does. */
const STILL_CAMERA = /\b(?:holds?|holding|static|locked[- ]off)\b/i;

/** The hits its director listed, all together; null for a plan that lists none for any shot. */
export function hitsOf(plan: MangaFilmPlan): number | null {
  const listed = plan.shots.flatMap(({ hits }) => (hits === undefined ? [] : [hits]));
  return listed.length ? listed.reduce((all, hits) => all + hits, 0) : null;
}

/** The moments, from 1, that no shot of an answer films: the story is not told without them. */
export function missedMoments(answer: Readonly<Record<string, unknown>>, film: Pick<DirectedFilm, 'moments'>): number[] {
  const reached = new Set(records(answer.shots).map((shot) => Math.round(Number(shot.atMoment))));
  return film.moments.map((_, index) => index + 1).filter((moment) => !reached.has(moment));
}

/**
 * What makes a plan slow, in the words its director is asked again with; empty for a plan to film.
 * Moments that no shot reached are named too: the story is not told without them.
 */
export function slownessOf(answer: Readonly<Record<string, unknown>>, plan: MangaFilmPlan, film: Pick<DirectedFilm, 'cast' | 'moments' | 'durationSeconds'>): string[] {
  const missed = missedMoments(answer, film);
  const problems = missed.length ? [`No shot films moment ${missed.join(', ')}.`] : [];
  // The plan's own shots show none of them by now, but a view its director chose is better than the code's.
  for (const name of facesAwayOf(film.cast)) {
    const seen = records(answer.shots).flatMap((shot, index) => (showsFaceOf(name, { camera: fullScreenNames(textOf(shot.camera), film.cast), act: fullScreenNames(textOf(shot.act), film.cast, film.moments) }, film.cast) ? [index + 1] : []));
    if (seen.length) problems.push(`Shot ${seen.join(', ')} would show the face of ${name}, which is never seen: say in its camera that we are behind ${name}, on a hand or a foot, straight above or far off, a different view from the shots beside it.`);
  }
  if (!plan.action) return problems;
  const { least } = mangaShotCount(film.durationSeconds);
  // What a speaker does under a line is a move, not one of the fight's hits.
  const underLines = plan.shots.reduce((all, { says, hits: own = 0 }) => all + (says.length > 0 ? own : 0), 0);
  const listed = hitsOf(plan);
  const hits = listed === null ? null : listed - underLines;
  const leastHits = mangaLeastHits(film.durationSeconds, mangaSpokenSeconds(film.moments), plan.fight);
  if (hits !== null && hits < leastHits * ENOUGH_HITS) {
    problems.push(`Only ${hits} ${plan.fight ? 'hits' : 'moves'}: this film needs at least ${leastHits}. Give the small acts less time and fill the long takes.`);
  }
  if (plan.shots.length < least) problems.push(`Only ${plan.shots.length} shots: cut it into at least ${least}.`);
  // A caption and a thought have nobody who speaks.
  const lines = filmLines(film.moments);
  const standing = plan.shots.flatMap(({ says, hits: own }, index) => (own === 0 && says.some((line) => lines[line]?.kind === 'speech' && lines[line].speaker) ? [index + 1] : []));
  if (standing.length) problems.push(`Shot ${standing.join(', ')}: the speaker stands still. Give them a move that carries their whole body while they speak.`);
  const slow = plan.shots.flatMap(({ act, camera }, index) => (SLOW.test(`${act} ${camera}`) || STILL_CAMERA.test(camera) ? [index + 1] : []));
  if (slow.length) problems.push(`Shot ${slow.join(', ')} slows down or stands still: play it at full speed.`);
  const long = plan.shots.flatMap(({ seconds, says }, index) => (says.length === 0 && seconds > LONGEST_SILENT_SHOT + 0.2 ? [index + 1] : []));
  if (long.length) problems.push(`Shot ${long.join(', ')} is too long: split it.`);
  return problems;
}

// ---------------------------------------------------------------------------------------------
// The review
// ---------------------------------------------------------------------------------------------

/** What a reviewer may call a blow that the story does not have, which is no fault. */
const ADDED = 'something added';

/**
 * What shows a fault sorts before it, and the fault before the act that puts it right. The kinds hold
 * one for what is no fault: a reviewer with nowhere to put it called an exchange of six blows
 * "attacks beyond the story" and wrote the shot again without them (2026-12-24).
 */
export const MANGA_REVIEW_SCHEMA: Record<string, unknown> = record({
  faults: {
    type: 'array',
    items: record({
      evidence: TEXT,
      fault: TEXT,
      hits: { type: 'array', items: TEXT },
      kind: { type: 'string', enum: ['wrong one', 'lands or misses wrongly', 'not shown', 'wrong winner', ADDED] },
      repairedAct: TEXT,
      shot: NUMBER,
    }),
  },
});

/**
 * The reviewer is asked for one kind of mistake alone. Asked so, it found each of four that were
 * planted in a good shot list and nothing in two good ones (2026-12-23).
 */
export const MANGA_REVIEW_PROMPT = [
  'You check a shot list against the story it films, before it is animated. Report only what would make the film tell another story:',
  '- somebody doing or suffering what the story gives to somebody else;',
  '- a blow that lands where the story has it miss, or misses where the story has it land;',
  '- an act of the story that no shot shows;',
  '- the wrong one with the upper hand at the end.',
  'Movement that joins two acts, and blows that are blocked, dodged or glance off, are the director\'s to add, however many, and are never a fault. Neither is a camera, a timing, a small detail of a pose, or a matter of taste.',
  'evidence: the words of the story and the words of the shot that contradict each other. fault: what is wrong, in at most fifteen words.',
  `kind: which of the four it is, in that order: "wrong one", "lands or misses wrongly", "not shown", "wrong winner". "${ADDED}" when the shot only has more in it than the story: that is wanted, and nothing is changed for it. A blow the director added that lands is "lands or misses wrongly", and one that puts the wrong one on top is "wrong winner".`,
  'hits: every hit in the act as you write it again, one entry each, in at most five words. Keep all the shot has.',
  'shot: the number of the shot to put right; for an act no shot shows, the shot it belongs in. One entry for each shot: when several things are wrong with it, its one repairedAct puts them all right.',
  'repairedAct: the whole of what happens in that shot, written again with the fault put right and everything else kept, every blow of it too, at most 45 words, in the present tense and at full speed. Characters only by the names in the story, spelled exactly so, with nothing of how they look. No camera, no times, no spoken words, nothing in quotation marks.',
  'An empty list is the usual answer. Answer with JSON in the given schema.',
].join('\n');

export function mangaReviewRequest(story: string, film: Pick<DirectedFilm, 'cast' | 'moments' | 'durationSeconds' | 'language'>, plan: MangaFilmPlan, left: readonly string[] = []): string {
  const still = left.length ? `\n\nStill to put right, with every hit of the shot kept:\n${left.map((fault) => `- ${fault}`).join('\n')}` : '';
  return `The story:\n${story}\n\nThe shots:\n${shotLines(film, plan, true).map((line, index) => `Shot ${index + 1}. ${line}`).join('\n')}${still}`;
}

/** An act written again by the reviewer, for the shot at this place (from 0). */
export type MangaRepair = Readonly<{ at: number; act: string; hits?: number }>;

/** The plan with these acts in it. A shot that lost hits is timed again: one kick does not last as long as an exchange. */
export function withRepairs(plan: MangaFilmPlan, repairs: readonly MangaRepair[], film: Pick<DirectedFilm, 'cast' | 'moments' | 'durationSeconds'>): MangaFilmPlan {
  const lines = filmLines(film.moments);
  const repaired = new Map(repairs.map((repair) => [repair.at, repair]));
  const shots = plan.shots.map((shot, index) => {
    const repair = repaired.get(index);
    if (!repair) return shot;
    const hits = shot.hits === undefined || repair.hits === undefined ? {} : { hits: repair.hits };
    const kept = keepingFacesAway({ act: repair.act, camera: shot.camera }, film.cast);
    return { ...shot, ...hits, ...seenSpeaking(kept.act, kept.camera, shot.says.map((at) => lines[at]), film.cast) };
  });
  const lost = shots.map(({ hits }, index) => (hits ?? 0) < (plan.shots[index].hits ?? 0));
  if (!lost.includes(true)) return { ...plan, shots };
  const seconds = shotSeconds(shots.map((shot, index) => (lost[index] ? { ...shot, seconds: Math.min(shot.seconds, LONGEST_EMPTY_SHOT) } : shot)), film, plan);
  return { ...plan, shots: shots.map((shot, index) => ({ ...shot, seconds: seconds[index] })) };
}

/**
 * The plan with the acts the reviewer put right, what was wrong with them, and what a second look is
 * `left` for: `refused` are the repairs that would take an exchange apart, to be used when that look
 * does not come back to their shots, which are the ones it has `named`.
 */
export function repairMangaPlan(
  plan: MangaFilmPlan,
  answer: Readonly<Record<string, unknown>>,
  film: Pick<DirectedFilm, 'cast' | 'moments' | 'durationSeconds'>,
  { last = false }: Readonly<{ last?: boolean }> = {},
): { plan: MangaFilmPlan; faults: string[]; left: string[]; refused: MangaRepair[]; named: number[] } {
  const repaired = new Map<number, MangaRepair>();
  const refused: MangaRepair[] = [];
  const named: number[] = [];
  const left: string[] = [];
  const faults = records(answer.faults).flatMap((entry) => {
    const at = Math.round(Number(entry.shot)) - 1;
    const act = fullScreenNames(textOf(entry.repairedAct), film.cast, film.moments);
    if (!act || !plan.shots[at]) return [];
    const said = `Shot ${at + 1}: ${textOf(entry.fault)}`;
    named.push(at);
    if (entry.kind === ADDED) return [];
    const hits = Array.isArray(entry.hits) ? entry.hits.filter((hit) => textOf(hit)).length : undefined;
    const repair: MangaRepair = { at, act, ...(hits === undefined ? {} : { hits }) };
    // The pace is the hits: putting a story right does not take an exchange out of it. Asked twice, the
    // story comes first.
    const had = plan.shots[at].hits ?? 0;
    if (!last && hits !== undefined && had >= EXCHANGE_HITS && hits < had - 1) {
      left.push(said);
      refused.push(repair);
      return [];
    }
    // Two whole acts for one shot cannot both be its act.
    if (repaired.has(at)) {
      left.push(said);
      return [];
    }
    repaired.set(at, repair);
    return [said];
  });
  return {
    faults,
    left,
    refused: refused.filter(({ at }) => !repaired.has(at)),
    named,
    plan: withRepairs(plan, [...repaired.values()], film),
  };
}

// ---------------------------------------------------------------------------------------------
// The brief
// ---------------------------------------------------------------------------------------------

/** One full stop at the end, whatever the text brought with it. */
export function asSentence(value: string): string {
  const text = value.trim();
  return !text || /[!?…"”.]$/.test(text) ? text : `${text.replace(/[,;:\s]+$/, '')}.`;
}

function join(...parts: ReadonlyArray<string | false | undefined>): string {
  return parts.filter((part): part is string => Boolean(part)).map(asSentence).filter(Boolean).join(' ');
}

/** "0" for 0, "1.2" for 1.2: a tenth of a second is as fine as a shot is cut. */
function clock(seconds: number): string {
  return String(Math.round(seconds * 10) / 10);
}

/** Whether somebody is seen saying a line. */
function isSeenSaid({ kind, speaker }: MangaLine, away: readonly string[]): boolean {
  return kind === 'speech' && speaker !== '' && !away.includes(speaker);
}

/** A line as the film model reads it; one that `opens` its shot says so, or the model has its speaker act first and wait. */
function spokenLine(line: MangaLine, language: string, away: readonly string[], opens = false): string {
  const speaker = line.speaker || (line.kind === 'narration' ? 'A NARRATOR' : 'A VOICE OFF SCREEN');
  const at = opens ? `already ${isSeenSaid(line, away) ? 'speaking' : 'heard'} as the shot opens, ` : '';
  const how = away.includes(line.speaker) ? `${opens ? '' : 'heard, '}the face unseen, ` : line.kind === 'thought' ? 'inner voice, lips closed, ' : line.kind === 'narration' || !line.speaker ? 'off screen, ' : '';
  return `${speaker} (${at}${how}in ${language}): "${line.spoken.replace(/"/g, '\'')}"`;
}

function characterSheet(member: DirectedCastMember, moves: string | undefined, speaks: boolean, language: string): string {
  return `${member.screenName}: ${join(member.look, member.faceAway && 'Seen only from behind, by the hands and feet, from above or far off', moves, member.voice && `${speaks ? `Speaks ${language}` : 'Heard only straining and shouting without words'}: ${member.voice}`)}`;
}

/** What gives way, in this order, when a brief runs too long, before any shot, line or character does. */
const GIVES_WAY = ['PHYSICS', 'CAMERA', 'GIST', 'GEOGRAPHY', 'AUDIO', 'WORLD RULES'];

/** The first words of a text, whole parts of it alone: "a fist at his" is no shorter act, but a broken one. */
function firstWords(text: string, count: number): string {
  if (text.split(' ').length <= count) return text;
  const parts = text.split(/(?<=[.;,])\s+/);
  let short = parts[0];
  for (const part of parts.slice(1)) {
    if (`${short} ${part}`.split(' ').length > count) break;
    short = `${short} ${part}`;
  }
  return short.replace(/[;,]$/, '');
}

/**
 * The brief a film is made from. The characters, their lines and the drawing are written by this
 * code, word for word the same on every try. One too long for the film model loses what matters
 * least first; a character is told shorter only when everything else has been.
 */
export function composeMangaBrief(film: DirectedFilm, plan: MangaFilmPlan): string {
  const acts = (words: number): MangaFilmPlan => ({
    ...plan,
    shots: plan.shots.map((shot) => ({ ...shot, act: firstWords(shot.act, words), camera: firstWords(shot.camera, 8) })),
  });
  // The marks are in the looks already: they are said twice only while there is room.
  const once: DirectedFilm = { ...film, cast: film.cast.map((member) => ({ ...member, marks: '' })) };
  const plain: DirectedFilm = { ...once, tvLook: '', tvMotion: '' };
  const people = (words: number): DirectedFilm => ({ ...plain, cast: plain.cast.map((member) => ({ ...member, look: firstWords(member.look, words) })) });
  const versions: Array<() => string> = [
    ...Array.from({ length: GIVES_WAY.length + 1 }, (_, count) => () => writeBrief(film, plan, GIVES_WAY.slice(0, count))),
    () => writeBrief(once, plan, GIVES_WAY),
    () => writeBrief(plain, plan, GIVES_WAY),
    ...[32, 24, 16, 8].map((words) => () => writeBrief(plain, acts(words), GIVES_WAY)),
    ...[70, 50, 35, 20].map((words) => () => writeBrief(people(words), acts(8), GIVES_WAY)),
  ];
  let brief = '';
  for (const write of versions) {
    brief = write();
    if (brief.length <= MANGA_BRIEF_MAX_LENGTH) break;
  }
  return brief;
}

const COUNT = '(?:\\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
const COUNTED = `${COUNT} (?:\\w+ )?(?:hits|blows|strikes|moves)(?: and \\w+)?`;
/**
 * What a director says of a take before its hits: that it is one, and how many blows fall in what time.
 * Only at the head of an act: further in, "blocks two blows in one second" is the act.
 */
const TAKE_ALREADY_TOLD = new RegExp(`^(?:in )?(?:one|a single|a) (?:single |unbroken )?continuous (?:take|shot)(?:,? (?:of|with) ${COUNTED})?\\s*[:,.;]\\s*`, 'i');
const COUNT_ALREADY_TOLD = new RegExp(`^${COUNTED} in (?:\\d+(?:\\.\\d+)?|${COUNT}|one) seconds?\\b\\s*[:,.;]?\\s*`, 'i');

/**
 * What happens in a shot. A long take of an action film says how many hits fall in how long, which is
 * how the fastest ones were asked for. The numbers are the code's: a director's are from before the
 * shots were timed, and said six in 3.3 seconds of a shot that runs 2.2.
 */
function actOf({ act, hits = 0, seconds, says }: MangaShot, { action, fight }: Pick<MangaFilmPlan, 'action' | 'fight'>): string {
  if (!action) return act;
  const told = act.replace(TAKE_ALREADY_TOLD, '').replace(COUNT_ALREADY_TOLD, '').trim() || act;
  const isTake = says.length === 0 && hits >= EXCHANGE_HITS && seconds > LONGEST_FAST_SHOT;
  if (!isTake) return told;
  return `One continuous take${hits <= seconds * MOST_HITS_A_SECOND ? `, ${hits} ${fight ? 'hits' : 'moves'} in ${clock(seconds)} seconds` : ''}: ${told}`;
}

/** Somebody down, pinned or getting up, who is carried past nothing. */
const STAYS_IN_PLACE = /\b(?:l(?:ies|ying)|flat on|on (?:his|her|their|its|one) (?:back|knees?|side|stomach)|face[- ]down|kneel(?:s|ing)?|sprawl(?:s|ed|ing)?|slump(?:s|ed|ing)?|collaps(?:es|ed|ing)|pin(?:s|ned|ning)|buried|by the throat|against (?:a|an|the) (?:[a-z]+ )?wall|ris(?:es|ing) from|gets? up|climbs? out|sits|sitting|seated)\b/i;

/** What moves while somebody speaks in a fight, so that the picture never stands still for it. */
function aliveBehind(speaker: string, act: string): string {
  const what = STAYS_IN_PLACE.test(act) ? `Everything loose around ${speaker} keeps moving` : `Behind ${speaker} the place sweeps past`;
  return `${what} from the first word to the last`;
}

/**
 * The shots as the film model reads them: by the clock, each with its lines word for word, and those before
 * its act. Told after it, a line of 1.6 s began 2.4 s into its shot, whose speaker slid back with the camera
 * over plain dust: four seconds of a still face (2026-12-27). A reviewer is not shown what is added for that:
 * it is no part of the act they may write again.
 */
function shotLines(film: Pick<DirectedFilm, 'cast' | 'moments' | 'durationSeconds' | 'language'>, plan: MangaFilmPlan, toReview = false): string[] {
  const lines = filmLines(film.moments);
  const away = facesAwayOf(film.cast);
  let from = 0;
  return plan.shots.map((shot, index) => {
    const { camera, seconds, says } = shot;
    const start = from;
    from = index === plan.shots.length - 1 ? film.durationSeconds : from + seconds;
    const speaker = plan.action && !toReview ? says.map((at) => lines[at]).find((line) => isSeenSaid(line, away))?.speaker : undefined;
    return `${clock(start)}-${clock(from)}s: ${[
      join(camera),
      ...says.map((at, place) => spokenLine(lines[at], film.language, away, place === 0)),
      join(actOf(shot, plan), speaker && aliveBehind(speaker, shot.act)),
    ].filter(Boolean).join(' ')}`;
  });
}

/** Whose names are in a text, the longest found first: THE COOK is not in THE COOK MASTER. */
export function namesIn<Member extends Pick<DirectedCastMember, 'screenName'>>(text: string, cast: readonly Member[]): Member[] {
  const found = new Set<string>();
  [...cast].sort((a, b) => b.screenName.length - a.screenName.length).reduce((left, { screenName }) => {
    const without = left.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(screenName)}(?![\\p{L}\\p{N}])`, 'gu'), ' ');
    if (without !== left) found.add(screenName);
    return without;
  }, text.toUpperCase());
  return cast.filter(({ screenName }) => found.has(screenName));
}

/**
 * Who is in the action, whatever a shot calls them ("his rival"): in the moments, the shots or the
 * lines, or filmed before a rewrite. Somebody only the gist or the outcome speaks of is not.
 */
export function castInAction<Member extends DirectedCastMember>(film: Pick<DirectedFilm, 'moments' | 'filmed'> & Readonly<{ cast: readonly Member[] }>, plan: MangaFilmPlan): Member[] {
  return namesIn([
    plan.firstFrame,
    ...plan.shots.map(({ act, camera }) => `${camera} ${act}`),
    ...film.moments.map(({ moment }) => moment),
    ...filmLines(film.moments).map(({ speaker }) => speaker),
    ...(film.filmed ?? []),
  ].join('\n'), film.cast);
}

function writeBrief(film: DirectedFilm, plan: MangaFilmPlan, without: readonly string[]): string {
  const lines = filmLines(film.moments);
  const speakers = new Set(lines.map(({ speaker }) => speaker));
  const inAction = castInAction(film, plan);
  const names = inAction.map(({ screenName }) => screenName);
  const wide = film.aspectRatio === '16:9' ? 'widescreen ' : '';
  const away = facesAwayOf(inAction.length ? inAction : film.cast);
  const nobodySeen = away.length > 0 && away.length === (inAction.length || film.cast.length);
  /** The fixed wording asks for faces: nobody's is in this film. */
  const withoutFaces = (text: string) => (nobodySeen
    ? text.replace(' Sharp detailed faces, intense expressions, and real weight', ' Real weight').replace('detailed eyes and hair', 'detailed hair').replace('on-model faces; stable faces, hair', 'on-model characters; stable hair')
    : text);

  const sections: ReadonlyArray<readonly [string, string]> = [
    ['SCENE', join(`A ${film.durationSeconds}-second ${wide}2D anime ${plan.action ? 'action film, fast and dynamic from the first frame to the last' : 'film'}`, !without.includes('GIST') && film.gist, film.outcome)],
    ['STYLE', join(withoutFaces(FILM_STYLE), plan.action && ACTION_STYLE, film.tvLook, film.tvMotion, 'No text, no subtitles')],
    ...(plan.action ? [['PACE', ACTION_PACE] as const] : []),
    ['LIGHTING', join(film.light, film.colours, away.length === 0 ? 'Every face is clearly lit and readable, never a silhouette' : !nobodySeen && 'Every face that is seen is clearly lit and readable')],
    ['CHARACTERS', film.cast.map((member) => characterSheet(member, plan.movement.get(member.screenName), speakers.has(member.screenName), film.language)).join('\n')],
    ['LOCATION', asSentence(film.place)],
    ['GEOGRAPHY', asSentence(plan.geography)],
    ['WORLD RULES', asSentence(plan.worldRules)],
    ['CAMERA', asSentence(plan.cameraLife)],
    ['FIRST FRAME', asSentence(film.givenFrame ?? plan.firstFrame)],
    ['SHOTS', shotLines(film, plan).join('\n')],
    ['PHYSICS', asSentence(plan.physics)],
    ['AUDIO', join(plan.audio, 'No music', lines.length ? 'Every spoken line is clear and close, and no two overlap' : 'Nobody speaks')],
    ['QUALITY', withoutFaces(FILM_QUALITY)],
    ['POSITIVE CONSTRAINTS', join(
      ...(inAction.length ? inAction : film.cast).filter(({ marks }) => marks).map(({ screenName, marks }) => `${screenName} looks the same in every shot and never changes clothes: ${marks}`),
      away.length > 0 && `The ${away.length > 1 ? 'faces' : 'face'} of ${away.join(' and ')} ${away.length > 1 ? 'are' : 'is'} never shown`,
      // Said only while it is true of everybody described: one the film only speaks of may yet be seen.
      names.length > 1 && names.length === film.cast.length && `Only ${names.slice(0, -1).join(', ')} and ${names.at(-1)} are in the action`,
      lines.length > 0 && `Exactly ${lines.length === 1 ? 'one spoken line' : `${lines.length} spoken lines`}, word for word, in ${film.language}`,
      'Hard cuts between shots. Nobody bleeds. No written words, letters, speech balloons, lettered sound effects or logos anywhere',
    )],
  ];

  return sections.filter(([title, text]) => text && !without.includes(title)).map(([title, text]) => `${title}:\n${text}`).join('\n\n');
}
