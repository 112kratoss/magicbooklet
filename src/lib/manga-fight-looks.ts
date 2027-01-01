/**
 * Each fight panel of a Manga to anime film looked at by itself, more than once, before its script is written.
 *
 * Told only who is in each panel, the script's writers turned round who strikes whom in one to three of nine
 * panels on every try at pages 162 to 165 (six tries, 2026-12-27), however strong the writer: a page shows a
 * tangle of limbs small, and two fighters dressed alike from the waist down. Shown one panel cut out of its page
 * and asked one narrow question, the same models read the knee of pages 125 and 126 right eleven times in eleven
 * (2026-12-26). So every filmed panel with somebody in it is looked at alone by two models that do not
 * know of each other, and by a third when they differ; what most of them saw goes to the script's writer as how
 * it is, and a panel they could not agree on goes as the accounts it has, for the writer to look at itself.
 *
 * Nothing in this file calls a model, reads the database or spends a credit.
 */

import { MANGA_PANEL_LOOK_PROMPT, MANGA_PANEL_LOOK_SCHEMA, STRIKE_RESULTS, type StrikeResult } from '@/lib/manga-close-look';
import { namesIn, spellScreenNames } from '@/lib/manga-film-direction';
import type { MangaMoment } from '@/lib/manga-page-reading';

/** Kie takes twenty requests in ten seconds of the whole account: two looks at eight panels are sixteen. */
export const MOST_FIGHT_PANELS = 8;

/** A panel's look, by the moment it is filmed in (from 0). */
export type FightLook = Readonly<{ moment: number; answer: Readonly<Record<string, unknown>> }>;

/** What the looks at one panel came to. */
export type FightReading = Readonly<{
  moment: number;
  /** How many looks saw what is told here, of how many there were. */
  agree: number;
  of: number;
  /** Who strikes, pushes, pins or throws, and at whom, by screen name; "" for nobody. */
  striker: string;
  target: string;
  result: StrikeResult;
  /** What happens in it, as a look that saw this told it. */
  seen: string;
  /** Where the two bodies meet or come nearest, as that same look told it, where one of them acts on the other. */
  meets?: string;
  /** What the looks that saw it otherwise told. */
  otherwise: readonly string[];
  /** Of a panel nobody strikes in, which is all its looks agree on: how the others of them told it. */
  also?: readonly string[];
}>;

const TEXT = { type: 'string' } as const;

/** The panel look, with who acts on whom at its end: what is counted, once the limbs are followed home. */
export const MANGA_FIGHT_LOOK_SCHEMA: Record<string, unknown> = {
  ...MANGA_PANEL_LOOK_SCHEMA,
  required: [...(MANGA_PANEL_LOOK_SCHEMA.required as string[]), 'gStriker', 'hTarget'],
  properties: { ...(MANGA_PANEL_LOOK_SCHEMA.properties as Record<string, unknown>), gStriker: TEXT, hTarget: TEXT },
};

export const MANGA_FIGHT_LOOK_PROMPT = [
  MANGA_PANEL_LOOK_PROMPT.replace(/\nAnswer with JSON in the given schema\.$/, ''),
  'gStriker: the name of whoever strikes, kicks, pushes, pins, holds down or throws in it, as fMoment tells it; "" when nobody does.',
  'hTarget: the name of whoever that is aimed at or done to; "" when nobody.',
  'Answer with JSON in the given schema.',
].join('\n');

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.replace(/["“”]/g, '').replace(/\s+/g, ' ').trim() : '';
}

/**
 * The moments whose panels are looked at alone: those with a place on their page and somebody in them, the largest
 * share of the clip first, in the order they are filmed. One the reader saw a single person in is looked at too:
 * the knee of page 164 was drawn as one fighter on his back and the other's head at the edge, read as him alone,
 * and the script's writer lost the blow (2026-12-29). A moment stored before who was read is looked at as well.
 */
export function fightMomentsToLookAt(moments: readonly MangaMoment[], most = MOST_FIGHT_PANELS): number[] {
  return moments
    .map((moment, index) => ({ moment, index }))
    .filter(({ moment }) => moment.box !== null && !moment.leaveOut && moment.who?.length !== 0)
    .sort((one, other) => other.moment.seconds - one.moment.seconds || one.index - other.index)
    .slice(0, most)
    .map(({ index }) => index)
    .sort((one, other) => one - other);
}

/** Who a look named, by screen name, however it spelled them; "" for nobody, or for somebody not in the cast. */
function castName(value: unknown, cast: ReadonlyArray<{ screenName: string }>): string {
  const told = textOf(value);
  if (!told) return '';
  return cast.find(({ screenName }) => screenName.toLowerCase() === told.toLowerCase())?.screenName
    ?? namesIn(spellScreenNames(told, cast), cast)[0]?.screenName ?? '';
}

function verdictOf(answer: Readonly<Record<string, unknown>>, cast: ReadonlyArray<{ screenName: string }>) {
  const result = STRIKE_RESULTS.find((one) => one === answer.eResult) ?? 'no strike';
  const striker = castName(answer.gStriker, cast);
  const target = castName(answer.hTarget, cast);
  return { striker, target, result, key: `${striker}>${target}:${result}`, seen: spellScreenNames(textOf(answer.fMoment), cast), meets: spellScreenNames(textOf(answer.bNearest), cast) };
}

/** What the looks at each panel came to, by its moment, in order. */
export function settleFightLooks(looks: readonly FightLook[], cast: ReadonlyArray<{ screenName: string }>): FightReading[] {
  const moments = [...new Set(looks.map(({ moment }) => moment))].sort((one, other) => one - other);
  return moments.flatMap((moment): FightReading[] => {
    const verdicts = looks.filter((look) => look.moment === moment).map(({ answer }) => verdictOf(answer, cast)).filter(({ seen }) => seen);
    if (!verdicts.length) return [];
    const counted = new Map<string, number>();
    for (const { key } of verdicts) counted.set(key, (counted.get(key) ?? 0) + 1);
    // The first look's account wins a tie: one that is no majority goes to the writer beside the others anyway.
    const most = Math.max(...counted.values());
    const told = verdicts.find(({ key }) => counted.get(key) === most)!;
    const also = told.striker || told.target || told.result !== 'no strike' ? [] : verdicts.filter((one) => one !== told && one.key === told.key).map(({ seen }) => seen);
    return [{
      moment,
      agree: most,
      of: verdicts.length,
      striker: told.striker,
      target: told.target,
      result: told.result,
      seen: told.seen,
      ...(told.meets && told.striker && told.target ? { meets: told.meets } : {}),
      otherwise: verdicts.filter(({ key }) => key !== told.key).map(({ seen }) => seen),
      ...(also.length ? { also } : {}),
    }];
  });
}

/** Settled: more than half of two looks or more saw the same. */
export function isFightSettled({ agree, of }: Pick<FightReading, 'agree' | 'of'>): boolean {
  return of >= 2 && agree * 2 > of;
}

/** The moments a third look settles: two looks that differ, or one where the other failed. */
export function fightMomentsToLookAtAgain(readings: readonly FightReading[], asked: readonly number[]): number[] {
  return asked.filter((moment) => {
    const reading = readings.find((one) => one.moment === moment);
    return reading !== undefined && reading.of < 3 && !isFightSettled(reading);
  });
}

const RESULT_TOLD: Record<StrikeResult, string> = {
  lands: 'it lands',
  'blocked or caught': 'it is stopped and does not land',
  misses: 'it hits nothing but air',
  'thrown or knocked away': 'the body is sent flying',
  'no strike': '',
};

/** What the script's writer is told of a moment's panel beside it; "" for one nobody looked at. */
export function fightLookTold(reading: FightReading | undefined): string {
  if (!reading) return '';
  const who = reading.striker && reading.target
    ? ` ${reading.striker} acts on ${reading.target}${RESULT_TOLD[reading.result] ? `, and ${RESULT_TOLD[reading.result]}` : ''}.`
    : '';
  const accounts = [reading.seen, ...(reading.also ?? []), ...reading.otherwise].map((seen) => `"${seen.replace(/[.\s]*$/, '')}"`).join('; another: ');
  if (isFightSettled(reading) && !reading.striker && !reading.target && reading.result === 'no strike') {
    return `Looked at alone by ${reading.of} others, ${reading.agree === reading.of ? 'who all saw' : `${reading.agree} of whom saw`} nobody strike. One saw: ${accounts}. Where they take one for the other, see for yourself whose body each is, by what is on its torso.`;
  }
  if (isFightSettled(reading)) {
    return `Looked at alone by ${reading.of} others, ${reading.agree === reading.of ? 'who all saw' : `${reading.agree} of whom saw`}: ${reading.seen.replace(/[.\s]*$/, '.')}${who}${reading.meets ? ` Where they meet, as one of them saw it: "${reading.meets.replace(/[.\s]*$/, '')}".` : ''}`;
  }
  return `Looked at alone by ${reading.of === 1 ? 'one other, not checked' : `${reading.of} others, who do not agree`}. One saw: ${accounts}. See for yourself which the drawing shows, following each limb from the hand or the foot to its body.`;
}
