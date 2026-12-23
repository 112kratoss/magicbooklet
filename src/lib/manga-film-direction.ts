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

import { mangaSpeechSeconds, type MangaClipShape, type MangaLine, type MangaMoment } from '@/lib/manga-page-reading';
import { ANIME_STUDIO_VIDEO_MODEL_ID } from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';
import { startPromptMaxLength } from '../../ugc-mobile/lib/model-catalog/provider-prompt-limits';

/** A character as the film's brief needs them. */
export type DirectedCastMember = Readonly<{
  screenName: string;
  look: string;
  /** What nobody may change about them, in a few words each. */
  marks?: string;
  voice?: string;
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
}>;

export type MangaFilmPlan = Readonly<{
  /** A fight, a chase or a disaster, which is cut fast; anything else is acted. */
  action: boolean;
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
/** The longest a shot of an action film runs when nobody speaks in it, which one of them may. */
const LONGEST_SILENT_SHOT = 3.5;
/** The longest the rest of them run: longer drags, however much is asked for. */
const LONGEST_FAST_SHOT = 2.2;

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

/** The models fill an answer in the order of its fields' names, so what decides the shots sorts before them. */
export const MANGA_DIRECTION_SCHEMA: Record<string, unknown> = record({
  actionFilm: { type: 'boolean' },
  approach: TEXT,
  audio: TEXT,
  cameraLife: TEXT,
  firstFrame: TEXT,
  geography: TEXT,
  movement: { type: 'array', items: record({ screenName: TEXT, moves: TEXT }) },
  physics: TEXT,
  shots: { type: 'array', items: record({ act: TEXT, atMoment: NUMBER, camera: TEXT, says: { type: 'array', items: NUMBER }, seconds: NUMBER }) },
  worldRules: TEXT,
});

/** The fewest and the most shots an action film of this length is cut into. */
export function mangaShotCount(durationSeconds: number): { least: number; most: number } {
  // A shot every 1.5 to 2 seconds, as in the fights that were studied (2026-12-17); a long film's a
  // little longer, so that its director still answers in time.
  const slowest = durationSeconds > 15 ? 2.3 : 2;
  const fastest = durationSeconds > 15 ? 1.9 : 1.4;
  return { least: Math.max(2, Math.round(durationSeconds / slowest)), most: Math.max(3, Math.round(durationSeconds / fastest)) };
}

/** Every line the film says, in order, each with the moment it belongs to (from 0). */
export function filmLines(moments: readonly MangaMoment[]): ReadonlyArray<MangaLine & { moment: number }> {
  return moments.flatMap((moment, index) => moment.lines.filter((line) => line.spoken).map((line) => ({ ...line, moment: index })));
}

/** How long a shot must be for what is said in it: the model takes up to a second to start a line. */
function speechRoom(lines: readonly Pick<MangaLine, 'spoken'>[]): number {
  return lines.length ? 0.8 + lines.reduce((all, line) => all + mangaSpeechSeconds(line.spoken), 0) : 0;
}

export function buildMangaDirectionPrompt(input: Readonly<{ durationSeconds: number; opensOnPicture: boolean }>): string {
  const { durationSeconds, opensOnPicture } = input;
  const { least, most } = mangaShotCount(durationSeconds);
  const long = durationSeconds > 15;
  return [
    'You are the action director of a prestige anime studio: storyboard artist, fight choreographer and camera operator in one. You are given a short story in moments. A video model films exactly what you write, so what you leave out does not move.',
    `Direct it as a ${durationSeconds}-second film in the most exciting way it can be shot, without changing the story. Answer with JSON in the given schema.`,
    '',
    'THE STORY IS FIXED',
    '- Every moment is in the film, in order, and is the key pose of its shot: same limbs, same result, same winner. It is hit in full motion and gone again, never posed.',
    '- Between two moments you invent the movement that carries the bodies from one to the next: footwork, feints, slips, parries, blocked counters, a grab that is torn loose, a chase along a wall. Whatever you invent is blocked, dodged, parried or glances off. No blow lands that the moments do not show, and nobody gains an upper hand they do not have there.',
    '- Name characters only by the screen names you are given, spelled exactly so. Never describe their face, hair or clothes: that is already written, and must not be told twice.',
    '',
    'actionFilm: true for a fight, a chase, a battle or a disaster; false for a talk, a joke, a quiet or a romantic scene.',
    'approach: two sentences: the one idea that makes this film exciting, and where it peaks.',
    '',
    'SHOTS OF AN ACTION FILM',
    `- ${least} to ${most} shots for these ${durationSeconds} seconds. Most run 0.8 to 1.8 seconds. One may be a continuous take of 2.5 to 3.5 seconds for the densest exchange, the camera flying with it. Nothing else is longer, unless a line needs it.`,
    '- Full speed. Never write slow motion, slowly, floats, lingers, holds, pauses, poses or faces off. The one still beat allowed is a dead stop of up to 0.4 seconds just before the biggest hit.',
    `- act: at most ${long ? 28 : 48} words, present tense, no filler: three to six distinct moves in the order they happen, each with the limb, its direction and what meets it. "They trade blows" is not a move. A good act reads like this one, from another film: "THE COOK snaps two jabs, THE WAITER slips both and hooks a tray at his ribs; THE COOK drops an elbow on it, the tray folds, he spins off the rebound into a back kick that THE WAITER catches on crossed forearms, skidding two metres through the plates."`,
    '- Every move starts from where the last one left the bodies, on the other foot, off the wall, out of the skid. A strike has its whip of a wind-up, a smear, the contact and what it does: heads snap, feet leave the ground, asphalt cracks, dust jumps. Whoever is hit is thrown and tumbles.',
    '- A blow that misses must be seen to miss. The target has left its path before it comes through: say how far away they already are and what it tears instead, hair, dust, the ground. Shoot it from the side, with open air between the fist and the face.',
    '- The fighters move differently, and the fight travels: walls, kerbs, rails, wreckage and height are used, and what breaks stays broken.',
    '- Blows are shown by flashes, shockwaves, debris and torn cloth, never by blood or wounds.',
    '',
    'SHOTS OF ANY OTHER FILM',
    '- Shots of 1.5 to 3.5 seconds. Acting in small steps in order: a glance, a breath, a hand that stops, a turn. Something moves in every shot, and the camera has a reason to be where it is.',
    '',
    'EVERY SHOT',
    '- atMoment: the moment it films or leads into, from 1. Every moment has at least one shot.',
    `- camera: at most ${long ? 10 : 18} words: how close, from where, how it moves, and how it cuts in from the shot before (on a fist, through a flash, a whip pan). A view from the front is front-on, never full frontal. Never the same view twice running, and never two people side by side seen from the front.`,
    '- How a moment is drawn is a still picture: take its angle and its force, not what stands in front of it. No limb, foot or object covers the face that matters or fills the picture: one drawn towards the reader whips past the lens in a shot of its own, before the face.',
    '- A shot with a line is close on the speaker\'s face and upper body, seen clearly, and no longer than the line needs. Whatever happens before it has its own shot.',
    '- says: the numbers of the lines said in it. Every line is said once, in its own moment, in a shot where the speaker\'s mouth is seen and which is long enough for it: the seconds are given beside each line. Never write the words themselves.',
    `- seconds: its length. All of them add up to ${durationSeconds}.`,
    '- The last shot ends on an act or a change in a face, still moving when the film stops.',
    '',
    'AROUND THE SHOTS',
    'movement: for each character, under their screen name: how they fight or move, in at most 15 words, so that no two move alike.',
    'cameraLife: at most 35 words: the camera as an operator who is in it: orbits, tracks at ankle height, whip pans that overshoot, crash zooms, a jolt on every impact.',
    'geography: at most 35 words: who holds which side of the screen, which way the action runs, where it travels to.',
    opensOnPicture
      ? 'firstFrame: "" : the film opens on a picture that is given, and the first shot moves out of it.'
      : 'firstFrame: at most 45 words: the first picture, already in motion: lens height, tilt, who is on which third, the line of action, what is blurred in front.',
    'physics: at most 40 words: what the blows and the place do to each other: dust, glass, cloth, hair, water, cracks that stay.',
    'worldRules: at most 40 words: how any power or weapon in the story looks and behaves. "" when there is none.',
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

/** Shares the clip's seconds out by what was asked, no shot shorter or longer than it may be. */
function timeShots(shots: ReadonlyArray<Readonly<{ asked: number; least: number; most: number }>>, total: number): number[] {
  const seconds = shots.map(({ least }) => least);
  const sum = () => seconds.reduce((all, shot) => all + shot, 0);
  // What one shot may not take goes to the others, until all of it is given.
  for (let left = total - sum(); left > 0.01; left = total - sum()) {
    const open = shots.flatMap(({ most }, index) => (seconds[index] < most - 0.001 ? [index] : []));
    if (open.length === 0) break;
    const wants = open.map((index) => Math.max(0.1, shots[index].asked - shots[index].least));
    const wanted = wants.reduce((all, want) => all + want, 0);
    open.forEach((index, at) => {
      seconds[index] = Math.min(shots[index].most, seconds[index] + (wants[at] / wanted) * left);
    });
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

/**
 * A shot somebody speaks in, with nothing in front of their face. A panel drawn with a sole towards
 * the reader was filmed so for its line's three seconds, sole and all (the paid clip of 2026-12-23),
 * and a director told of it wrote the sole back in.
 */
function seenSpeaking(act: string, camera: string, says: readonly MangaLine[]): Pick<MangaShot, 'act' | 'camera'> {
  const speaker = says.find((line) => line.kind === 'speech' && line.speaker)?.speaker;
  if (!speaker) return { act, camera };
  const clear = act.split(/(?<=[.;,])\s+/).filter((part) => !LIMB_AT_THE_LENS.test(part)).join(' ').replace(/[;,\s]+$/, '');
  return {
    act: clear || `${speaker}'s face changes`,
    camera: !camera || CAMERA_PAST_A_LIMB.test(camera) || LIMB_AT_THE_LENS.test(camera) ? `Close on ${speaker}'s face and upper body, seen clearly, pushing in` : camera,
  };
}

/**
 * Reads the director's answer into a plan that can be filmed: its shots in the story's order, timed to
 * the clip, every line said once in a shot of its own moment. Null when there is nothing to film.
 */
export function readMangaFilmPlan(answer: Readonly<Record<string, unknown>>, film: Pick<DirectedFilm, 'cast' | 'moments' | 'durationSeconds'>): MangaFilmPlan | null {
  const { cast, moments, durationSeconds } = film;
  const told = (value: unknown) => spellScreenNames(textOf(value), cast);
  const lines = filmLines(moments);
  let reached = 0;
  const shots = records(answer.shots).flatMap((shot) => {
    const act = told(shot.act);
    if (!act) return [];
    const at = Math.round(Number(shot.atMoment)) - 1;
    // The story never runs backwards, whatever number a shot was given.
    reached = Number.isFinite(at) ? Math.min(moments.length - 1, Math.max(reached, at)) : reached;
    const seconds = Number(shot.seconds);
    const says = Array.isArray(shot.says) ? shot.says.map((number) => Math.round(Number(number)) - 1) : [];
    return [{ act, camera: told(shot.camera), at: reached, seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : 1.5, says }];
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
  const silent = shots.flatMap((shot, index) => (said[index].length ? [] : [shot.seconds]));
  const longTake = shots.findIndex((shot, index) => said[index].length === 0 && shot.seconds === Math.max(...silent));
  // A long film is cut a little slower (`mangaShotCount`).
  const fast = Math.max(LONGEST_FAST_SHOT, (1.2 * durationSeconds) / shots.length);
  const seconds = timeShots(shots.map((shot, index) => {
    const least = speechRoom(said[index].map((at) => lines[at]));
    // A shot with a line is as long as the line and a breath: what is left over belongs to the action.
    if (least > 0) return { asked: shot.seconds, least, most: least + 0.5 };
    return { asked: shot.seconds, least: 0.5, most: !action ? Infinity : index === longTake ? LONGEST_SILENT_SHOT : Math.min(fast, LONGEST_SILENT_SHOT) };
  }), durationSeconds);
  return {
    action,
    audio: told(answer.audio),
    cameraLife: told(answer.cameraLife),
    firstFrame: told(answer.firstFrame),
    geography: told(answer.geography),
    movement: new Map(records(answer.movement).map((entry) => [told(entry.screenName).toUpperCase(), told(entry.moves)])),
    physics: told(answer.physics),
    shots: shots.map(({ act, camera }, index) => (
      { ...seenSpeaking(act, camera, said[index].map((at) => lines[at])), seconds: seconds[index], says: said[index] }
    )),
    worldRules: told(answer.worldRules),
  };
}

const SLOW = /\b(?:slow[- ]?mo(?:tion)?|slowly|in slow|lingers?|lingering|hangs? motionless|frozen|freezes?|stands? still|holds? (?:still|steady|(?:the|their|his|her|its) (?:pose|stance))|faces? off)\b/i;
/** A hold is a grip in what the fighters do, and a dead shot in what the camera does. */
const STILL_CAMERA = /\b(?:holds?|holding|static|locked[- ]off)\b/i;

/**
 * What makes a plan slow, in the words its director is asked again with; empty for a plan to film.
 * Moments that no shot reached are named too: the story is not told without them.
 */
export function slownessOf(answer: Readonly<Record<string, unknown>>, plan: MangaFilmPlan, film: Pick<DirectedFilm, 'moments' | 'durationSeconds'>): string[] {
  const reached = new Set(records(answer.shots).map((shot) => Math.round(Number(shot.atMoment))));
  const missed = film.moments.map((_, index) => index + 1).filter((moment) => !reached.has(moment));
  const problems = missed.length ? [`No shot films moment ${missed.join(', ')}.`] : [];
  if (!plan.action) return problems;
  const { least } = mangaShotCount(film.durationSeconds);
  if (plan.shots.length < least) problems.push(`Only ${plan.shots.length} shots: cut it into at least ${least}.`);
  const slow = plan.shots.flatMap(({ act, camera }, index) => (SLOW.test(`${act} ${camera}`) || STILL_CAMERA.test(camera) ? [index + 1] : []));
  if (slow.length) problems.push(`Shot ${slow.join(', ')} slows down or stands still: play it at full speed.`);
  const long = plan.shots.flatMap(({ seconds, says }, index) => (says.length === 0 && seconds > LONGEST_SILENT_SHOT + 0.2 ? [index + 1] : []));
  if (long.length) problems.push(`Shot ${long.join(', ')} is too long: split it.`);
  return problems;
}

// ---------------------------------------------------------------------------------------------
// The review
// ---------------------------------------------------------------------------------------------

/** What shows a fault sorts before it, and the fault before the act that puts it right. */
export const MANGA_REVIEW_SCHEMA: Record<string, unknown> = record({
  faults: { type: 'array', items: record({ evidence: TEXT, fault: TEXT, repairedAct: TEXT, shot: NUMBER }) },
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
  'Movement that joins two acts, and blows that are blocked, dodged or glance off, are the director\'s to add and are never a fault. Neither is a camera, a timing, a small detail of a pose, or a matter of taste.',
  'evidence: the words of the story and the words of the shot that contradict each other. fault: what is wrong, in at most fifteen words.',
  'shot: the number of the shot to put right; for an act no shot shows, the shot it belongs in. One entry for each shot: when several things are wrong with it, its one repairedAct puts them all right.',
  'repairedAct: the whole of what happens in that shot, written again with the fault put right and everything else kept, at most 45 words, in the present tense and at full speed. Characters only by the names in the story, spelled exactly so, with nothing of how they look. No camera, no times, no spoken words, nothing in quotation marks.',
  'An empty list is the usual answer. Answer with JSON in the given schema.',
].join('\n');

export function mangaReviewRequest(story: string, film: Pick<DirectedFilm, 'moments' | 'durationSeconds' | 'language'>, plan: MangaFilmPlan): string {
  return `The story:\n${story}\n\nThe shots:\n${shotLines(film, plan).map((line, index) => `Shot ${index + 1}. ${line}`).join('\n')}`;
}

/** The plan with the acts the reviewer put right, what was wrong with them, and what a second look is `left` for. */
export function repairMangaPlan(
  plan: MangaFilmPlan,
  answer: Readonly<Record<string, unknown>>,
  film: Pick<DirectedFilm, 'cast' | 'moments'>,
): { plan: MangaFilmPlan; faults: string[]; left: string[] } {
  const lines = filmLines(film.moments);
  const repaired = new Map<number, string>();
  const left: string[] = [];
  const faults = records(answer.faults).flatMap((entry) => {
    const at = Math.round(Number(entry.shot)) - 1;
    const act = spellScreenNames(textOf(entry.repairedAct), film.cast);
    if (!act || !plan.shots[at]) return [];
    const said = `Shot ${at + 1}: ${textOf(entry.fault)}`;
    // Two whole acts for one shot cannot both be its act.
    if (repaired.has(at)) {
      left.push(said);
      return [];
    }
    repaired.set(at, act);
    return [said];
  });
  return {
    faults,
    left,
    plan: {
      ...plan,
      shots: plan.shots.map((shot, index) => (repaired.has(index) ? { ...shot, ...seenSpeaking(repaired.get(index)!, shot.camera, shot.says.map((at) => lines[at])) } : shot)),
    },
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

function spokenLine(line: MangaLine, language: string): string {
  const speaker = line.speaker || (line.kind === 'narration' ? 'A NARRATOR' : 'A VOICE OFF SCREEN');
  const how = line.kind === 'thought' ? 'inner voice, lips closed, ' : line.kind === 'narration' || !line.speaker ? 'off screen, ' : '';
  return `${speaker} (${how}in ${language}): "${line.spoken.replace(/"/g, '\'')}"`;
}

function characterSheet(member: DirectedCastMember, moves: string | undefined, speaks: boolean, language: string): string {
  return `${member.screenName}: ${join(member.look, moves, member.voice && `${speaks ? `Speaks ${language}` : 'Heard only straining and shouting without words'}: ${member.voice}`)}`;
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

/** The shots as the film model reads them: by the clock, each with its lines word for word. */
function shotLines(film: Pick<DirectedFilm, 'moments' | 'durationSeconds' | 'language'>, plan: MangaFilmPlan): string[] {
  const lines = filmLines(film.moments);
  let from = 0;
  return plan.shots.map(({ act, camera, seconds, says }, index) => {
    const start = from;
    from = index === plan.shots.length - 1 ? film.durationSeconds : from + seconds;
    return `${clock(start)}-${clock(from)}s: ${[join(camera, act), ...says.map((at) => spokenLine(lines[at], film.language))].join(' ')}`;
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

  const sections: ReadonlyArray<readonly [string, string]> = [
    ['SCENE', join(`A ${film.durationSeconds}-second ${wide}2D anime ${plan.action ? 'action film, fast and dynamic from the first frame to the last' : 'film'}`, !without.includes('GIST') && film.gist, film.outcome)],
    ['STYLE', join(FILM_STYLE, plan.action && ACTION_STYLE, film.tvLook, film.tvMotion, 'No text, no subtitles')],
    ...(plan.action ? [['PACE', ACTION_PACE] as const] : []),
    ['LIGHTING', join(film.light, film.colours, 'Every face is clearly lit and readable, never a silhouette')],
    ['CHARACTERS', film.cast.map((member) => characterSheet(member, plan.movement.get(member.screenName), speakers.has(member.screenName), film.language)).join('\n')],
    ['LOCATION', asSentence(film.place)],
    ['GEOGRAPHY', asSentence(plan.geography)],
    ['WORLD RULES', asSentence(plan.worldRules)],
    ['CAMERA', asSentence(plan.cameraLife)],
    ['FIRST FRAME', asSentence(film.givenFrame ?? plan.firstFrame)],
    ['SHOTS', shotLines(film, plan).join('\n')],
    ['PHYSICS', asSentence(plan.physics)],
    ['AUDIO', join(plan.audio, 'No music', lines.length ? 'Every spoken line is clear and close, and no two overlap' : 'Nobody speaks')],
    ['QUALITY', FILM_QUALITY],
    ['POSITIVE CONSTRAINTS', join(
      ...(inAction.length ? inAction : film.cast).filter(({ marks }) => marks).map(({ screenName, marks }) => `${screenName} looks the same in every shot and never changes clothes: ${marks}`),
      // Said only while it is true of everybody described: one the film only speaks of may yet be seen.
      names.length > 1 && names.length === film.cast.length && `Only ${names.slice(0, -1).join(', ')} and ${names.at(-1)} are in the action`,
      lines.length > 0 && `Exactly ${lines.length === 1 ? 'one spoken line' : `${lines.length} spoken lines`}, word for word, in ${film.language}`,
      'Hard cuts between shots. Nobody bleeds. No written words, letters, speech balloons, lettered sound effects or logos anywhere',
    )],
  ];

  return sections.filter(([title, text]) => text && !without.includes(title)).map(([title, text]) => `${title}:\n${text}`).join('\n\n');
}
