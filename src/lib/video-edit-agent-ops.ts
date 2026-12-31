/**
 * The operations an agent changes an edit by: the editor's own (`video-edit-ops.ts`), as a list of plain
 * objects. Each is read strictly and applied in order, whole or not at all. The editor pulls a hand that
 * goes too far back to the nearest that is possible; an agent sees no picture move, so what cannot be done
 * as it was asked is refused here, with the numbers that can.
 *
 * Portable: it looks nothing up. What the creations it names are, and how long, is handed to it.
 */
import { z } from 'zod';

import type { VideoEditChange, VideoEditRefusal } from './video-edit-change';
import {
  EDIT_TIME_GRAIN, editTime, VIDEO_EDIT_ALIGNS, VIDEO_EDIT_ARRIVALS, VIDEO_EDIT_ASPECTS, VIDEO_EDIT_BACKS, VIDEO_EDIT_FACES, VIDEO_EDIT_FITS, VIDEO_EDIT_JOINS, VIDEO_EDIT_JOIN_LONG, VIDEO_EDIT_LIMITS,
  VIDEO_EDIT_MOVES, VIDEO_EDIT_RATES, VIDEO_EDIT_SOUND_ROLES, VIDEO_EDIT_STOCK, VIDEO_EDIT_TURNS, stockSource, videoEditSeconds,
  type VideoEditAspect, type VideoEditDoc, type VideoEditRate, type VideoEditShot, type VideoEditTurn,
} from './video-edit-doc';
import { nearestAspect } from './video-edit-frame';
import { addCaptions } from './video-edit-moments';
import {
  VIDEO_EDIT_TITLE, addShots, addSound, addText, cutSound, duplicateShot, holdAt, joinForAll, moveHung, moveShot, reachSound, removeItems, removeShots, replaceShot, runSoundUnder,
  setAspect, setFinish, setJoin, setRate, setShot, setSound, setText, splitShotIn, trimShot, type NewVisual,
} from './video-edit-ops';
import { STOCK_SECONDS } from './video-edit-stock';
import { filmTimeOf, planVideoEdit, shotAt, type PlacedShot } from './video-edit-time';

const L = VIDEO_EDIT_LIMITS;
/** Anything this long is taken for music until somebody says otherwise, as in the editor. */
const MUSIC_FROM_S = 15;
export const EDIT_AGENT_OPS_PER_BATCH = 100;
export const EDIT_AGENT_CLIPS_PER_OP = 50;

/** A creation as an edit takes it. */
export interface EditAgentMedia {
  kind: 'clip' | 'picture' | 'sound';
  name: string;
  /** How long it is. 0 for a picture. */
  seconds: number;
  /** Where the library knows them: the first clip of a film gives it its shape. */
  width?: number;
  height?: number;
}

const seconds = z.number().min(0).max(L.sourceS);
const film = z.number().min(0).max(L.lengthS);
const id = z.string().min(1).max(64);
const creation = z.uuid();
/** A name of the agent's own for what an operation makes, so that a later one of the same batch can speak of it. */
const ref = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/iu, 'a name of 1 to 32 letters, digits, - or _');
const colour = z.string().regex(/^#[0-9a-f]{6}$/iu, 'a colour such as #ffffff');
const part = (least: number, most: number) => z.number().min(least).max(most);

const letters = {
  x: part(-0.5, 1.5).optional(), y: part(-0.5, 1.5).optional(), size: part(0.01, 0.5).optional(), width: part(0.05, 1).optional(),
  ink: colour.optional(), back: z.enum(VIDEO_EDIT_BACKS).optional(), back_ink: colour.optional(),
  face: z.enum(VIDEO_EDIT_FACES).optional(), align: z.enum(VIDEO_EDIT_ALIGNS).optional(), arrive: z.enum(VIDEO_EDIT_ARRIVALS).optional(),
};

type Letters = { [Field in keyof typeof letters]?: z.output<(typeof letters)[Field]> };

const SCHEMAS = {
  add_clips: z.strictObject({
    op: z.literal('add_clips'), after: id.optional(),
    clips: z.array(z.strictObject({ generation_id: creation, ref: ref.optional(), in: seconds.optional(), out: seconds.optional(), stay: part(L.shortestS, L.pictureS).optional() })).min(1).max(EDIT_AGENT_CLIPS_PER_OP),
  }),
  remove_shots: z.strictObject({ op: z.literal('remove_shots'), shot_ids: z.array(id).min(1).max(L.shots) }),
  move_shot: z.strictObject({ op: z.literal('move_shot'), shot_id: id, after: id }),
  copy_shot: z.strictObject({ op: z.literal('copy_shot'), shot_id: id, ref: ref.optional() }),
  replace_shot: z.strictObject({ op: z.literal('replace_shot'), shot_id: id, generation_id: creation, in: seconds.optional(), out: seconds.optional() }),
  trim_shot: z.strictObject({ op: z.literal('trim_shot'), shot_id: id, in: seconds.optional(), out: seconds.optional(), stay: part(L.shortestS, L.pictureS).optional() }),
  split_shot: z.strictObject({ op: z.literal('split_shot'), shot_id: id, at: seconds, ref: ref.optional() }),
  hold_shot: z.strictObject({ op: z.literal('hold_shot'), shot_id: id, at: seconds, seconds: part(L.shortestS, L.pictureS), sound_goes_on: z.boolean().optional(), ref: ref.optional() }),
  set_shot: z.strictObject({
    op: z.literal('set_shot'), shot_id: id,
    speed: part(L.speedMin, L.speedMax).optional(), volume: part(0, L.volumeMax).optional(), muted: z.boolean().optional(), fade_in: part(0, L.fadeMaxS).optional(), fade_out: part(0, L.fadeMaxS).optional(),
    fit: z.enum(VIDEO_EDIT_FITS).optional(), zoom: part(1, L.zoomMax).optional(), x: part(-1, 1).optional(), y: part(-1, 1).optional(), move: z.enum(VIDEO_EDIT_MOVES).optional(),
    turn: z.literal([...VIDEO_EDIT_TURNS]).optional(), flip: z.boolean().optional(),
    light: part(-100, 100).optional(), contrast: part(-100, 100).optional(), colour: part(-100, 100).optional(), warmth: part(-100, 100).optional(),
  }),
  set_transition: z.strictObject({ op: z.literal('set_transition'), shot_id: id, kind: z.enum(VIDEO_EDIT_JOINS), seconds: part(L.joinMinS, L.joinMaxS).optional() }),
  reach_sound: z.strictObject({ op: z.literal('reach_sound'), shot_id: id, before: part(-L.pictureS, L.pictureS).optional(), after: z.union([part(-L.pictureS, L.pictureS), z.literal('all')]).optional() }),
  add_sound: z.strictObject({
    op: z.literal('add_sound'), generation_id: creation.optional(), stock: z.enum(VIDEO_EDIT_STOCK).optional(), at: film, ref: ref.optional(), role: z.enum(VIDEO_EDIT_SOUND_ROLES).optional(),
    in: seconds.optional(), out: seconds.optional(), volume: part(0, L.volumeMax).optional(), fade_in: part(0, L.fadeMaxS).optional(), fade_out: part(0, L.fadeMaxS).optional(), duck: z.boolean().optional(),
  }),
  set_sound: z.strictObject({
    op: z.literal('set_sound'), sound_id: id, at: film.optional(), in: seconds.optional(), out: seconds.optional(), role: z.enum(VIDEO_EDIT_SOUND_ROLES).optional(),
    volume: part(0, L.volumeMax).optional(), fade_in: part(0, L.fadeMaxS).optional(), fade_out: part(0, L.fadeMaxS).optional(), duck: z.boolean().optional(), speed: part(L.speedMin, L.speedMax).optional(), moves_with_shot: z.boolean().optional(),
  }),
  add_words: z.strictObject({ op: z.literal('add_words'), words: z.string().min(1).max(L.wordsLength), at: film, seconds: part(L.shortestS, L.lengthS).optional(), ref: ref.optional(), ...letters }),
  set_words: z.strictObject({ op: z.literal('set_words'), text_id: id, words: z.string().min(1).max(L.wordsLength).optional(), at: film.optional(), seconds: part(L.shortestS, L.lengthS).optional(), ...letters }),
  add_captions: z.strictObject({ op: z.literal('add_captions'), captions: z.array(z.strictObject({ from: film, to: film, words: z.string().min(1).max(L.wordsLength) })).min(1).max(L.texts) }),
  remove_items: z.strictObject({ op: z.literal('remove_items'), item_ids: z.array(id).min(1).max(L.sounds + L.texts + L.layers) }),
  set_film: z.strictObject({
    op: z.literal('set_film'), aspect: z.enum(Object.keys(VIDEO_EDIT_ASPECTS) as [VideoEditAspect, ...VideoEditAspect[]]).optional(), pictures_a_second: z.literal([...VIDEO_EDIT_RATES]).optional(),
    grain: part(0, 100).optional(), dark_edges: part(0, 100).optional(), faded: part(0, 100).optional(), bars: z.boolean().optional(),
  }),
} as const;

export type EditAgentOpName = keyof typeof SCHEMAS;
export type EditAgentOp = { [Name in EditAgentOpName]: z.output<(typeof SCHEMAS)[Name]> }[EditAgentOpName];
export const EDIT_AGENT_OP_NAMES = Object.keys(SCHEMAS) as [EditAgentOpName, ...EditAgentOpName[]];
/** The fields of each operation, for the test that holds the words below to them. */
export const EDIT_AGENT_OP_FIELDS = Object.fromEntries(EDIT_AGENT_OP_NAMES.map((name) => [name, Object.keys(SCHEMAS[name].shape).filter((field) => field !== 'op')])) as Record<EditAgentOpName, string[]>;

const either = (values: readonly (string | number)[]): string => values.join('|');

/** The operations in words. Every connected agent carries this once, in `change_edit`. */
export const EDIT_AGENT_OPS_WORDS = [
  `Operations in order, at most ${EDIT_AGENT_OPS_PER_BATCH}, each {op, ...its fields}; ? marks a field that may be left out. in, out and split_shot's and hold_shot's at are seconds of the clip itself, as filmed; at everywhere else is seconds of the film. after is a shot_id, start or end. ref names what an operation makes, and later operations of the same call may use it as an id.`,
  'add_clips {clips:[{generation_id, ref?, in?, out?, stay?}], after?}: puts finished creations in the row, in order, after a shot (default end). in and out take a part of a clip; stay is how long a picture stays (default 4).',
  'remove_shots {shot_ids}. move_shot {shot_id, after}. copy_shot {shot_id, ref?}: the copy comes right after it.',
  'replace_shot {shot_id, generation_id, in?, out?}: another creation in its place.',
  'trim_shot {shot_id, in?, out?, stay?}: which part of the clip is used, to the thousandth of a second. A picture takes stay.',
  'split_shot {shot_id, at, ref?}: cuts it in two; ref is the second part. hold_shot {shot_id, at, seconds, sound_goes_on?, ref?}: freezes the picture there; with sound_goes_on true the clip\'s sound runs on under it and the film gets no longer.',
  `set_shot {shot_id, speed?, volume?, muted?, fade_in?, fade_out?, fit?, zoom?, x?, y?, move?, turn?, flip?, light?, contrast?, colour?, warmth?}: speed ${L.speedMin} to ${L.speedMax}; volume 0 to ${L.volumeMax}, 1 as filmed; the fades are its sound's; fit ${either(VIDEO_EDIT_FITS)}; zoom 1 to ${L.zoomMax} with x and y -1 to 1; move ${either(VIDEO_EDIT_MOVES)}; turn ${either(VIDEO_EDIT_TURNS)}; light to warmth -100 to 100.`,
  `set_transition {shot_id, kind, seconds?}: how a shot comes in from the one before it; shot_id all is every shot. kind ${either(VIDEO_EDIT_JOINS)}.`,
  'reach_sound {shot_id, before?, after?}: its own sound begins so many seconds before its picture and goes on so many after it, over the next shot. after all is to the clip\'s end; 0 puts it back.',
  `add_sound {generation_id or stock, at, ref?, role?, in?, out?, volume?, fade_in?, fade_out?, duck?}: a sound or a clip's sound under the film. role ${either(VIDEO_EDIT_SOUND_ROLES)} (default music from ${MUSIC_FROM_S} s on, else effect); duck lowers music under voices. stock is one of the editor's own: ${either(VIDEO_EDIT_STOCK)}.`,
  'set_sound {sound_id, at?, in?, out?, role?, volume?, fade_in?, fade_out?, duck?, speed?, moves_with_shot?}.',
  `add_words {words, at, seconds?, ref?, x?, y?, size?, width?, ink?, back?, back_ink?, face?, align?, arrive?}: x and y are the middle, 0 to 1 across and down; size is a part of the film's shorter side (default 0.11); face ${either(VIDEO_EDIT_FACES)}; back ${either(VIDEO_EDIT_BACKS)}; align ${either(VIDEO_EDIT_ALIGNS)}; arrive ${either(VIDEO_EDIT_ARRIVALS)}. set_words {text_id, words?, at?, seconds?, and the same}.`,
  'add_captions {captions:[{from, to, words}]}: what is said, low on the picture. remove_items {item_ids}: sounds, words and what lies over the film.',
  `set_film {aspect?, pictures_a_second?, grain?, dark_edges?, faded?, bars?}: aspect ${either(Object.keys(VIDEO_EDIT_ASPECTS))}; pictures_a_second ${either(VIDEO_EDIT_RATES)}; the looks 0 to 100. The first clip of an empty film gives it its aspect.`,
].join('\n');

export interface EditAgentOpError {
  /** Which operation, counted from 0. */
  index: number;
  op: string;
  message: string;
}

export type EditAgentOps = { ok: true; ops: EditAgentOp[] } | { ok: false; errors: EditAgentOpError[] };

const problemOf = (error: z.ZodError): string => error.issues.slice(0, 4).map((issue) => `${issue.path.length > 0 ? `${issue.path.join('.')}: ` : ''}${issue.message}`).join('; ');

/** Reads a batch, and says all that is wrong with it at once. */
export function readEditAgentOps(given: readonly unknown[]): EditAgentOps {
  if (given.length > EDIT_AGENT_OPS_PER_BATCH) return { ok: false, errors: [{ index: EDIT_AGENT_OPS_PER_BATCH, op: '', message: `At most ${EDIT_AGENT_OPS_PER_BATCH} operations a call.` }] };
  const ops: EditAgentOp[] = [];
  const errors: EditAgentOpError[] = [];
  given.forEach((candidate, index) => {
    const name = (candidate as { op?: unknown } | null)?.op;
    if (typeof name !== 'string' || !Object.hasOwn(SCHEMAS, name)) {
      errors.push({ index, op: String(name ?? ''), message: `Not an operation. They are: ${EDIT_AGENT_OP_NAMES.join(', ')}.` });
      return;
    }
    const read = SCHEMAS[name as EditAgentOpName].safeParse(candidate);
    if (read.success) ops.push(read.data as EditAgentOp);
    else errors.push({ index, op: name, message: problemOf(read.error) });
  });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, ops };
}

/** The creations a batch puts into an edit, each once. */
export function creationsOfEditOps(ops: readonly EditAgentOp[]): string[] {
  return [...new Set(ops.flatMap((op) => (
    op.op === 'add_clips' ? op.clips.map((clip) => clip.generation_id) : (op.op === 'replace_shot' || op.op === 'add_sound') && op.generation_id ? [op.generation_id] : []
  )).map((given) => given.toLowerCase()))];
}

export type EditAgentResult =
  | { ok: true; doc: VideoEditDoc; applied: string[]; refs: Record<string, string> }
  | { ok: false; errors: EditAgentOpError[] };

const REFUSED: Record<VideoEditRefusal, string> = {
  too_many: `An edit holds at most ${L.shots} shots, ${L.sounds} sounds and ${L.texts} words.`,
  too_long: `The film would be longer than ${L.lengthS} seconds, which is the most.`,
  too_short: `Too close to an end of the shot: each part must last ${L.shortestS} seconds.`,
  joined: 'The transition there needs that part of the shot. Split it further away, or set its transition to cut first.',
  gone: 'It is not there, or it is a picture, which has no sound.',
  no_shots: 'The film has no shots yet. Add clips first.',
  not_words: 'There are no words in it, or none that fall inside the film.',
  sped: 'Its speed changes on the way.',
  no_beats: 'No beats are marked on it.',
  long_file: 'The file is too long for that.',
};

/** Told as a sentence, and caught where the batch is applied. */
class Refused extends Error {}
const say = (words: string): never => {
  throw new Refused(words);
};
const s = (value: number): string => `${Math.round(value * 1000) / 1000} s`;

/** Applies a batch to an edit. The document handed in is never changed. */
export function applyEditAgentOps(before: VideoEditDoc, ops: readonly EditAgentOp[], creations: ReadonlyMap<string, EditAgentMedia>): EditAgentResult {
  let doc = before;
  const refs = new Map<string, string>();
  const applied: string[] = [];

  const real = (given: string): string => refs.get(given) ?? given;
  const make = (change: VideoEditChange): string[] => {
    if (!change.ok) return say(REFUSED[change.why]);
    doc = change.doc;
    return change.made;
  };
  const call = (name: string | undefined, made: string | undefined) => {
    if (name === undefined || made === undefined) return;
    const taken = refs.has(name) || [...doc.shots, ...doc.layers, ...doc.texts, ...doc.sounds].some((item) => item.id === name);
    if (taken || name === 'start' || name === 'end' || name === 'all') say(`ref ${JSON.stringify(name)} is taken. Choose another.`);
    refs.set(name, made);
  };
  const placedOf = (given: string): PlacedShot => {
    const found = planVideoEdit(doc).shots.find(({ shot }) => shot.id === real(given));
    return found ?? say(`${JSON.stringify(given)} is no shot of this edit. get_edit gives the shot_ids.`);
  };
  const shotOf = (given: string): VideoEditShot => placedOf(given).shot;
  const mediaOf = (given: string): EditAgentMedia => creations.get(given.toLowerCase()) ?? say(`No creation ${given} was found.`);
  /** How many shots stand before a place, in a row that may leave one out. */
  const indexAfter = (after: string, without?: string): number => {
    const row = doc.shots.filter((shot) => shot.id !== without);
    if (after === 'start') return 0;
    if (after === 'end') return row.length;
    const at = row.findIndex((shot) => shot.id === real(after));
    return at < 0 ? say(`after ${JSON.stringify(after)} is no other shot of this edit. Give a shot_id, start or end.`) : at + 1;
  };
  /** The part of a clip or a sound that was asked for, inside what there is of it. */
  const partOf = (long: number, now: { in: number; out: number }, asked: { in?: number; out?: number }): { in: number; out: number } => {
    const next = { in: asked.in ?? now.in, out: asked.out ?? now.out };
    // A length is known to a hundredth: the end as somebody else measured it is the end.
    if (next.out > long + 0.02) say(`out ${s(next.out)} is past its end: it is ${s(long)} long.`);
    next.out = Math.min(next.out, long);
    if (next.out - next.in < L.shortestS) say(`From in ${s(next.in)} to out ${s(next.out)} leaves nothing of it. It is ${s(long)} long.`);
    return next;
  };
  const trim = (shotId: string, asked: { in?: number; out?: number; stay?: number }) => {
    const shot = shotOf(shotId);
    if (shot.media === 'picture') {
      if (asked.in !== undefined || asked.out !== undefined) say('It is a picture, which has no in or out. Give stay, the seconds it stays.');
      if (asked.stay !== undefined) make(trimShot(doc, shot.id, { out: asked.stay }));
      return;
    }
    if (asked.stay !== undefined) say('It is a clip: give in and out. stay is for pictures.');
    if (asked.in === undefined && asked.out === undefined) return;
    const next = partOf(shot.long, shot, asked);
    if ((next.out - next.in) / shot.speed < L.shortestS) say(`At speed ${shot.speed} that lasts less than ${L.shortestS} seconds.`);
    make(trimShot(doc, shot.id, next));
  };
  const visual = (generationId: string): { from: NewVisual; media: EditAgentMedia } => {
    const media = mediaOf(generationId);
    if (media.kind === 'sound') say(`Creation ${generationId} is a sound. add_sound puts it under the film.`);
    return { media, from: { media: media.kind === 'picture' ? 'picture' : 'clip', source: { kind: 'creation', id: generationId.toLowerCase() }, seconds: media.seconds } };
  };
  /** When a sound is heard: one put in the film's last half second is moved up, so that it is. */
  const heard = (soundId: string): string => {
    const placed = planVideoEdit(doc).sounds.find(({ item }) => item.id === soundId);
    return placed ? `${s(placed.start)} to ${s(placed.end)}` : 'nowhere in the film';
  };
  const numberOf = (given: string): number => placedOf(given).index + 1;
  const wordsStyle = ({ back_ink: backInk, x, y, size, width, ink, back, face, align, arrive }: Letters) => (
    Object.fromEntries(Object.entries({ x, y, size, width, ink, back, backInk, face, align, arrive }).filter(([, value]) => value !== undefined))
  );

  const run = (op: EditAgentOp): string => {
    switch (op.op) {
      case 'add_clips': {
        let at = indexAfter(op.after ?? 'end');
        const first = at + 1;
        for (const clip of op.clips) {
          const { from, media } = visual(clip.generation_id);
          if (doc.shots.length === 0 && media.width && media.height) make(setAspect(doc, nearestAspect({ width: media.width, height: media.height })));
          if (from.media === 'picture' && (clip.in !== undefined || clip.out !== undefined)) say(`Creation ${clip.generation_id} is a picture, which has no in or out. Give stay, the seconds it stays.`);
          if (from.media === 'clip' && clip.stay !== undefined) say(`Creation ${clip.generation_id} is a clip: give in and out. stay is for pictures.`);
          const used = from.media === 'picture' ? { in: 0, out: clip.stay ?? 0 } : partOf(from.seconds, { in: 0, out: Math.min(from.seconds, L.lengthS) }, clip);
          // Counted by the part that is used: a long clip is no reason to refuse two seconds of it.
          const [made] = make(addShots(doc, [{ ...from, seconds: used.out - used.in }], at));
          if (from.media === 'clip') doc = { ...doc, shots: doc.shots.map((shot) => (shot.id === made ? { ...shot, long: editTime(from.seconds), in: editTime(used.in), out: editTime(used.out) } : shot)) };
          call(clip.ref, made);
          at += 1;
        }
        return `added ${op.clips.length} ${op.clips.length === 1 ? 'shot' : 'shots'} from number ${first}`;
      }
      case 'remove_shots': {
        const gone = op.shot_ids.map((given) => shotOf(given).id);
        make(removeShots(doc, gone));
        return `took out ${gone.length} ${gone.length === 1 ? 'shot' : 'shots'}`;
      }
      case 'move_shot': {
        const { id: moved } = shotOf(op.shot_id);
        make(moveShot(doc, moved, indexAfter(op.after, moved)));
        return `moved a shot to number ${numberOf(moved)}`;
      }
      case 'copy_shot': {
        const [made] = make(duplicateShot(doc, shotOf(op.shot_id).id));
        call(op.ref, made);
        return `copied a shot to number ${numberOf(made)}`;
      }
      case 'replace_shot': {
        const { id: shotId } = shotOf(op.shot_id);
        const { from } = visual(op.generation_id);
        make(replaceShot(doc, shotId, from));
        trim(shotId, op);
        return `put another creation in shot ${numberOf(shotId)}`;
      }
      case 'trim_shot': {
        if (op.in === undefined && op.out === undefined && op.stay === undefined) say('Give in, out or, for a picture, stay.');
        trim(op.shot_id, op);
        const { shot, index } = placedOf(op.shot_id);
        return shot.media === 'picture' ? `shot ${index + 1} stays ${s(shot.out)}` : `shot ${index + 1} is ${s(shot.in)} to ${s(shot.out)} of its clip`;
      }
      case 'split_shot': {
        const { shot, index } = placedOf(op.shot_id);
        if (op.at <= shot.in || op.at >= shot.out) say(`at ${s(op.at)} is not inside the part that is used, ${s(shot.in)} to ${s(shot.out)}.`);
        const [made] = make(splitShotIn(doc, shot.id, op.at));
        call(op.ref, made);
        return `split shot ${index + 1} at ${s(op.at)}`;
      }
      case 'hold_shot': {
        const placed = placedOf(op.shot_id);
        const { shot, index } = placed;
        if (shot.media === 'picture') say('It is a picture, which stands still already. trim_shot with stay makes it stay longer.');
        if (op.at < shot.in - EDIT_TIME_GRAIN || op.at > shot.out + 0.02) say(`at ${s(op.at)} is not inside the part that is used, ${s(shot.in)} to ${s(shot.out)}.`);
        const time = Math.min(filmTimeOf(placed, op.at), placed.end - 0.001);
        if (shotAt(planVideoEdit(doc), time)?.shot.id !== shot.id) say('That moment lies under the transition into the next shot. Hold it earlier, or set that transition to cut first.');
        const [made] = make(holdAt(doc, time, op.seconds));
        if (op.sound_goes_on) make(runSoundUnder(doc, made));
        call(op.ref, made);
        return `held the picture of shot ${index + 1} for ${s(op.seconds)}`;
      }
      case 'set_shot': {
        const { op: _op, shot_id: given, fade_in: fadeIn, fade_out: fadeOut, speed, volume, muted, light, contrast, colour: strength, warmth, ...frame } = op;
        void _op;
        const { shot, index } = placedOf(given);
        if (speed !== undefined) {
          if (shot.media === 'picture') say('It is a picture, which has no speed. trim_shot with stay sets how long it stays.');
          if ((shot.out - shot.in) / speed < L.shortestS) say(`At speed ${speed} it lasts less than ${L.shortestS} seconds.`);
        }
        make(setShot(doc, shot.id, { speed, volume, muted, fadeIn, fadeOut, frame: { ...frame, turn: frame.turn as VideoEditTurn | undefined }, look: { light, contrast, colour: strength, warmth } }));
        return `set shot ${index + 1}`;
      }
      case 'set_transition': {
        const join = { kind: op.kind, seconds: op.kind === 'cut' ? 0 : op.seconds ?? VIDEO_EDIT_JOIN_LONG[op.kind] };
        if (op.shot_id === 'all') {
          make(joinForAll(doc, join));
          return `every shot comes in by ${op.kind}`;
        }
        const { shot, index } = placedOf(op.shot_id);
        if (index === 0) say('It is the first shot, which comes in from nothing. Give the shot after the cut.');
        make(setJoin(doc, shot.id, join));
        // It takes no more than half of either shot, so it may be shorter than was asked.
        return `shot ${index + 1} comes in by ${op.kind}${op.kind === 'cut' ? '' : ` over ${s(placedOf(shot.id).join)}`}`;
      }
      case 'reach_sound': {
        const { shot, index, start, end, from, to } = placedOf(op.shot_id);
        if (shot.media === 'picture') say('It is a picture, which has no sound of its own.');
        if (op.before === undefined && op.after === undefined) say('Give before, after or both.');
        const [early, late] = [shot.in / shot.speed, (shot.long - shot.out) / shot.speed];
        if (op.before !== undefined && op.before > early + 0.02) say(`Only ${s(early)} of the clip lies before the part that is used, so its sound can begin no sooner than that.`);
        if (typeof op.after === 'number' && op.after > late + 0.02) say(`Only ${s(late)} of the clip is left after the part that is used. after all is that much.`);
        const after = op.after === 'all' ? late : op.after;
        const begins = op.before === undefined ? undefined : start - Math.min(op.before, early);
        const ends = after === undefined ? undefined : end + Math.min(after, late);
        if ((ends ?? to) - (begins ?? from) < L.shortestS) say('That leaves nothing of its sound. set_shot with muted true turns it off.');
        make(reachSound(doc, shot.id, { from: begins }));
        make(reachSound(doc, shot.id, { to: ends }));
        return `the sound of shot ${index + 1} is ${s(placedOf(shot.id).from)} to ${s(placedOf(shot.id).to)} of the film`;
      }
      case 'add_sound': {
        if ((op.generation_id === undefined) === (op.stock === undefined)) say('Give one of generation_id and stock.');
        const media: EditAgentMedia = op.stock ? { kind: 'sound', name: op.stock, seconds: STOCK_SECONDS[op.stock] } : mediaOf(op.generation_id!);
        if (media.kind === 'picture') say(`Creation ${op.generation_id} is a picture, which has no sound.`);
        const length = videoEditSeconds(doc);
        if (doc.shots.length > 0 && op.at >= length) say(`at ${s(op.at)} is past the film's end, ${s(length)}.`);
        const role = op.role ?? (media.seconds >= MUSIC_FROM_S ? 'music' : 'effect');
        const [made] = make(addSound(doc, op.at, { role, name: media.name, seconds: media.seconds, source: op.stock ? stockSource(op.stock) : { kind: 'creation', id: op.generation_id!.toLowerCase() } }));
        const sound = doc.sounds.find((item) => item.id === made)!;
        if (op.in !== undefined || op.out !== undefined) {
          const used = partOf(sound.long, { in: 0, out: sound.long }, op);
          // Music stops with the film, so that its fade is heard.
          make(cutSound(doc, made, role === 'music' && op.out === undefined ? { in: used.in, out: Math.min(used.out, used.in + length - op.at) } : used));
        }
        make(setSound(doc, made, { at: op.at, volume: op.volume, fadeIn: op.fade_in, fadeOut: op.fade_out, duck: op.duck }));
        call(op.ref, made);
        return `added ${role === 'effect' ? 'a sound' : role}, heard ${heard(made)}`;
      }
      case 'set_sound': {
        const sound = doc.sounds.find((item) => item.id === real(op.sound_id)) ?? say(`${JSON.stringify(op.sound_id)} is no sound of this edit. get_edit gives the sound_ids; a clip's own sound is set by set_shot and reach_sound.`);
        if (op.in !== undefined || op.out !== undefined) make(cutSound(doc, sound.id, partOf(sound.long, sound, op)));
        if (op.at !== undefined && op.at >= videoEditSeconds(doc)) say(`at ${s(op.at)} is past the film's end, ${s(videoEditSeconds(doc))}.`);
        make(setSound(doc, sound.id, { at: op.at, role: op.role, volume: op.volume, fadeIn: op.fade_in, fadeOut: op.fade_out, duck: op.duck, speed: op.speed, follows: op.moves_with_shot }));
        return `set a sound, heard ${heard(sound.id)}`;
      }
      case 'add_words': {
        const [made] = make(addText(doc, op.at, op.words, { ...VIDEO_EDIT_TITLE, ...wordsStyle(op), ...(op.seconds === undefined ? {} : { seconds: op.seconds }) }));
        call(op.ref, made);
        return `added words at ${s(op.at)}`;
      }
      case 'set_words': {
        const text = doc.texts.find((item) => item.id === real(op.text_id)) ?? say(`${JSON.stringify(op.text_id)} is no words of this edit. get_edit gives the text_ids.`);
        if (op.at !== undefined) make(moveHung(doc, text.id, op.at));
        make(setText(doc, text.id, { words: op.words, seconds: op.seconds, ...wordsStyle(op) }));
        return 'set words';
      }
      case 'add_captions': {
        const length = videoEditSeconds(doc);
        const off = op.captions.findIndex(({ from, to }) => to <= from || from >= length);
        if (off >= 0 && doc.shots.length > 0) say(`captions.${off} must end after it begins, and begin before the film's end, ${s(length)}.`);
        const made = make(addCaptions(doc, op.captions.map(({ from, to, words }) => ({ start: from, end: to, words }))));
        return `added ${made.length} ${made.length === 1 ? 'caption' : 'captions'}`;
      }
      case 'remove_items': {
        const gone = op.item_ids.map(real);
        const missing = gone.find((item) => ![...doc.sounds, ...doc.texts, ...doc.layers].some((candidate) => candidate.id === item));
        if (missing) say(`${JSON.stringify(missing)} is no sound, words or layer of this edit. remove_shots takes shots out.`);
        make(removeItems(doc, gone));
        return `took out ${gone.length} ${gone.length === 1 ? 'item' : 'items'}`;
      }
      case 'set_film': {
        if (op.aspect) make(setAspect(doc, op.aspect));
        if (op.pictures_a_second) make(setRate(doc, op.pictures_a_second as VideoEditRate));
        if ([op.grain, op.dark_edges, op.faded, op.bars].some((value) => value !== undefined)) make(setFinish(doc, { grain: op.grain, edges: op.dark_edges, faded: op.faded, bars: op.bars }));
        return 'set the film';
      }
    }
  };

  for (const [index, op] of ops.entries()) {
    try {
      applied.push(run(op));
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { ok: false, errors: [{ index, op: op.op, message: error.message }] };
    }
  }
  return { ok: true, doc, applied, refs: Object.fromEntries(refs) };
}
