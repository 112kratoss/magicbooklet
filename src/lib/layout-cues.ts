/**
 * What is heard in a shot: lines of dialogue, sounds and music, each at a time of the shot. The
 * exported clip has no sound, so cues reach a model in the prompt.
 *
 * A cue's time is the shot's own seconds, as a camera key's is: a second shot of the same scene has
 * cues of its own.
 *
 * The words are the creator's: whoever shows them to a model says so. One line of plain text each.
 */

/** Lines are spoken, sounds happen, music plays under. */
export const LAYOUT_CUE_KINDS = ['line', 'sound', 'music'] as const;
export type LayoutCueKind = (typeof LAYOUT_CUE_KINDS)[number];

export interface LayoutCue {
  id: string;
  kind: LayoutCueKind;
  /** When it begins, seconds of the shot. */
  at: number;
  /** How long it lasts. Without it: a line takes as long as it takes to say, music runs to the end, a sound is a moment. */
  length?: number;
  /** Who says a line. Without it, nobody in the picture: a voice over. */
  by?: string;
  /** The line itself, or what is heard: "steady rain". */
  text: string;
  /** How a line is said: "calling out". */
  delivery?: string;
}

// Beside the engine's own fields, whose type file stays as it came. Optional and never added on
// load, so a layout with no cues is stored as it was.
// LAYOUT FEATURE DECLARATION: "cues" is used where a shot.cues is set.
declare module '@/vendor/blockout/engine/types' {
  interface Shot {
    cues?: LayoutCue[];
  }
}

export const LAYOUT_CUES = { perShot: 24, textLength: 200, deliveryLength: 60, shortestS: 0.1 } as const;

type Timed = Pick<LayoutCue, 'kind' | 'at' | 'length' | 'text'>;

/** An unhurried speaker's words a second, and the same for scripts written without spaces between words. */
const WORDS_A_SECOND = 2.5;
const SIGNS_A_SECOND = 5;
const SHORTEST_LINE_S = 0.6;
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu;

/** How long a line takes to say, unhurried, in tenths of a second. */
export function spokenSeconds(text: string): number {
  const signs = text.match(UNSPACED)?.length ?? 0;
  const words = text.replace(UNSPACED, ' ').split(/\s+/u).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
  return Math.max(SHORTEST_LINE_S, Math.round((words / WORDS_A_SECOND + signs / SIGNS_A_SECOND) * 10) / 10);
}

/** When a cue ends, never past the shot. A sound with no length ends where it begins. */
export function cueEnd(cue: Timed, duration: number): number {
  const length = cue.length ?? (cue.kind === 'line' ? spokenSeconds(cue.text) : cue.kind === 'music' ? duration : 0);
  return Math.min(duration, cue.at + length);
}

/** In the order they are heard, and always the same order. */
export const cuesInOrder = <T extends Pick<LayoutCue, 'at' | 'id'>>(cues: readonly T[]): T[] =>
  [...cues].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));

/* -------------------------------------------- words ------------------------------------------- */

const tenth = (time: number): string => String(Math.round(time * 10) / 10);
/** A quotation inside a line is given single marks, so that no line can end its own. */
const inQuotes = (text: string): string => `“${text.replace(/["“”„«»]([^"“”„«»]*)["“”„«»]/gu, '‘$1’').replace(/["“”„«»]/gu, '’')}”`;
const withoutStop = (text: string): string => text.trim().replace(/[.。]+$/u, '');

/** The cues as a prompt says them: "Throughout, steady rain. 3 s, June, calling out: “Taxi!”" */
export function cuePromptWords(cues: readonly LayoutCue[], duration: number, nameOf: (entityId: string) => string): string {
  return cuesInOrder(cues)
    .map((cue) => {
      const end = cueEnd(cue, duration);
      const whole = cue.at < 0.05 && end > duration - 0.05;
      const when = whole ? 'Throughout' : cue.kind !== 'line' && end - cue.at > 0.05 ? `${tenth(cue.at)} to ${tenth(end)} s` : `${tenth(cue.at)} s`;
      if (cue.kind === 'line') return `${tenth(cue.at)} s, ${cue.by ? nameOf(cue.by) : 'a voice over'}${cue.delivery ? `, ${withoutStop(cue.delivery)}` : ''}: ${inQuotes(cue.text)}`;
      return `${when}, ${cue.kind === 'music' ? 'music: ' : ''}${withoutStop(cue.text)}.`;
    })
    .join(' ');
}

const REPORT_TEXT = 40;
const REPORT_LINE = 320;
const short = (text: string): string => (text.length > REPORT_TEXT ? `${text.slice(0, REPORT_TEXT - 1).trimEnd()}…` : text);

type NameOf = (entityId: string) => string;

function cueInWords(cue: LayoutCue, duration: number, nameOf: NameOf, text: string): string {
  const end = cueEnd(cue, duration);
  const when = end - cue.at > 0.05 ? `${tenth(cue.at)}-${tenth(end)}s` : `${tenth(cue.at)}s`;
  return `${when} ${cue.kind === 'line' ? (cue.by ? nameOf(cue.by) : 'voice over') : cue.kind} "${text}"`;
}

/** Every cue, with all its words. */
export const cuesInWords = (cues: readonly LayoutCue[], duration: number, nameOf: NameOf): string =>
  cuesInOrder(cues)
    .map((cue) => cueInWords(cue, duration, nameOf, cue.text))
    .join(' | ');

/** What the report's AUDIO line says, of a bounded length, or null for a shot with no cues. */
export function cueReportLine(cues: readonly LayoutCue[], duration: number, nameOf: NameOf): string | null {
  if (cues.length === 0) return null;
  const said: string[] = [];
  let used = 0;
  for (const cue of cuesInOrder(cues)) {
    const words = cueInWords(cue, duration, nameOf, short(cue.text));
    used += words.length + 3;
    if (said.length > 0 && used > REPORT_LINE) break;
    said.push(words);
  }
  const left = cues.length - said.length;
  return `${said.join(' | ')}${left > 0 ? ` | and ${left} more` : ''}`;
}

/* ----------------------------------------- what is wrong ----------------------------------------- */

/** A line given less than this share of the time it takes to say cannot be said. */
const TOO_FAST = 0.6;
/** A line that ends this close to the cut is clipped by most models. */
const END_ROOM_S = 0.3;

export interface LayoutCueAdvice {
  kind: 'line_timing' | 'speaker_unseen';
  message: string;
  t: number;
  by?: string;
}

/**
 * Advice on a shot's lines. `seenAt` says how a speaker looks at a moment: out of the frame, or
 * filling it with their back to the camera.
 */
export function cueAdvice(
  cues: readonly LayoutCue[],
  duration: number,
  nameOf: (entityId: string) => string,
  seenAt: (entityId: string, time: number) => 'seen' | 'out_of_frame' | 'back_turned',
): LayoutCueAdvice[] {
  const lines = cuesInOrder(cues.filter((cue) => cue.kind === 'line'));
  const found: LayoutCueAdvice[] = [];
  lines.forEach((line, index) => {
    const who = line.by ? nameOf(line.by) : 'the voice over';
    const needs = spokenSeconds(line.text);
    const [at, t] = [tenth(line.at), line.at];
    const add = (kind: LayoutCueAdvice['kind'], message: string) => found.push({ kind, message, t, ...(line.by ? { by: line.by } : {}) });
    if (line.length !== undefined && line.length < needs * TOO_FAST) add('line_timing', `${who}'s line at ${at}s has ${tenth(line.length)}s and takes about ${tenth(needs)}s to say: give it longer, or fewer words`);
    else if (line.at + (line.length ?? needs) > duration - END_ROOM_S) add('line_timing', `${who}'s line at ${at}s runs to the end of the shot and may be cut off: start it sooner, or make the shot longer`);
    const next = lines[index + 1];
    if (next && next.at < cueEnd(line, duration) - 0.05) add('line_timing', `${who} is still speaking when ${next.by ? nameOf(next.by) : 'the voice over'} starts at ${tenth(next.at)}s: models mix up two voices at once`);
    if (!line.by) return;
    const middle = (line.at + cueEnd(line, duration)) / 2;
    const looks = [seenAt(line.by, line.at), seenAt(line.by, middle)];
    if (looks.every((look) => look === 'out_of_frame')) add('speaker_unseen', `${who} speaks at ${at}s out of frame`);
    else if (looks.every((look) => look !== 'seen')) add('speaker_unseen', `${who} speaks at ${at}s in a close view with their back to the camera`);
  });
  return found;
}

/* -------------------------------------------- the mouth ------------------------------------------- */

const VOWEL_GROUPS = /[aeiouyàâäáãåèéêëìíîïòóôöõùúûüœæ]+/giu;
/** The syllables of a word, by its vowels: near enough for a mouth. A sign of an unspaced script is one each. */
const syllables = (word: string): number => Math.max(1, word.match(UNSPACED)?.length ?? word.match(VOWEL_GROUPS)?.length ?? Math.ceil([...word].length / 3));
/** A word's last share is the lips closing before the next, and never more of it than this much of one syllable: a script with no spaces is one long word. */
const CLOSED_SHARE = 0.18;
const CLOSED_MOST = 0.36;
/** What ends a word for a mouth: a space, or a stop in a script that has none. */
const BETWEEN_WORDS = /[\s、。，！？；：…]+/u;
/** How long a mouth takes from the face it wears to talking, and back, seconds. */
const BEGINS_S = 0.12;

/**
 * How far open someone's mouth is at a moment, 0 shut to 1 wide, from the lines they say: it opens
 * once a syllable and shuts between words. `saying` is 1 while they say one, coming and going with
 * its first and last tenth of a second. Worked out from the cues alone, so the same moment always
 * gives the same mouth; nothing is written to a mark.
 */
export function mouthAt(cues: readonly LayoutCue[], entityId: string, t: number): { open: number; saying: number } {
  let open = 0;
  let saying = 0;
  for (const cue of cues) {
    if (cue.kind !== 'line' || cue.by !== entityId || t <= cue.at) continue;
    const length = cue.length ?? spokenSeconds(cue.text);
    if (t >= cue.at + length) continue;
    saying = Math.max(saying, Math.min(1, (t - cue.at) / BEGINS_S, (cue.at + length - t) / BEGINS_S));
    const words = cue.text.split(BETWEEN_WORDS).filter((word) => /[\p{L}\p{N}]/u.test(word)).map(syllables);
    const total = words.reduce((sum, count) => sum + count, 0);
    if (total === 0) continue;
    // Where in the line this is, counted in syllables.
    let place = ((t - cue.at) / length) * total;
    for (const count of words) {
      if (place >= count) {
        place -= count;
        continue;
      }
      const spoken = count - Math.min(count * CLOSED_SHARE, CLOSED_MOST);
      if (place < spoken) {
        const beat = (place / spoken) * count;
        // Every other syllable is smaller, as stressed and unstressed ones are.
        open = Math.max(open, Math.sin((beat % 1) * Math.PI) * (Math.floor(beat) % 2 === 0 ? 1 : 0.65));
      }
      break;
    }
  }
  return { open: Math.min(1, open), saying };
}
