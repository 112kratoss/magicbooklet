/**
 * What goes along a shot, a sound, a thing on top or words: volumes, places and beats, and the changes
 * that are made at many moments at once. Moments are given as the film's own; each is kept by what it
 * belongs to (a clip's by the clip), so it stays with its picture whatever is done around it.
 */
import { clamp, held, lean, no, swap, within, yes, type VideoEditChange } from './video-edit-change';
import {
  EDIT_TIME_GRAIN,
  VIDEO_EDIT_LIMITS,
  editTime,
  isVideoEditText,
  joinOverlaps,
  plainVideoEditText,
  type VideoEditDoc,
  type VideoEditFramePlace,
  type VideoEditLayerPlace,
  type VideoEditLevel,
  type VideoEditText,
  type VideoEditTextPlace,
} from './video-edit-doc';
import { VIDEO_EDIT_CAPTION, addText, setLayer, setShot, setText, splitShotIn, trimShot, type FramePatch, type LayerPatch, type TextPatch } from './video-edit-ops';
import { beatsOf, filmTimeOf, framePlaceAt, layerPlaceAt, levelAt, planVideoEdit, soundFilmTimeOf, soundSourceTime, soundTime, textPlaceAt } from './video-edit-time';

const L = VIDEO_EDIT_LIMITS;
/** Two points nearer than this are one. */
const APART_S = 0.02;

/** Puts one among the others, in order, in place of one that stands where it does. */
function put<Item extends { at: number }>(items: readonly Item[] | undefined, item: Item): Item[] {
  return [...(items ?? []).filter((other) => Math.abs(other.at - item.at) > APART_S), item].sort((a, b) => a.at - b.at);
}

/* ------------------------------------------------ volumes ------------------------------------------------ */

type Heard = { levels: VideoEditLevel[] | undefined; long: number; momentAt(time: number): number; timeOf(moment: number): number; save(levels: VideoEditLevel[] | undefined): VideoEditDoc };

/** The volumes along a clip's own sound, or along a sound by itself. */
function heardOf(doc: VideoEditDoc, id: string): Heard | null {
  const plan = planVideoEdit(doc);
  const shot = plan.shots.find((placed) => placed.shot.id === id);
  if (shot) {
    if (shot.shot.media === 'picture') return null;
    const { long } = shot.shot;
    return {
      levels: shot.shot.levels, long,
      momentAt: (time) => editTime(clamp(soundTime(shot, clamp(time, shot.from, shot.to)), 0, long)),
      timeOf: (moment) => filmTimeOf(shot, moment),
      save: (levels) => ({ ...doc, shots: swap(doc.shots, lean({ ...shot.shot, levels })) }),
    };
  }
  const sound = plan.sounds.find((placed) => placed.item.id === id);
  if (!sound) return null;
  const { long } = sound.item;
  return {
    levels: sound.item.levels, long,
    momentAt: (time) => editTime(clamp(soundSourceTime(sound, clamp(time, sound.start, sound.end)), 0, long)),
    timeOf: (moment) => soundFilmTimeOf(sound, moment),
    save: (levels) => ({ ...doc, sounds: swap(doc.sounds, lean({ ...sound.item, levels })) }),
  };
}

/** The volumes along something, each at its moment in the film. */
export function levelsInFilm(doc: VideoEditDoc, id: string): Array<{ time: number; volume: number }> {
  const heard = heardOf(doc, id);
  return heard?.levels?.map(({ at, volume }) => ({ time: heard.timeOf(at), volume })) ?? [];
}

/** Sets how loud something is at a moment. Without a volume, the one it has there now: a point to pull at. */
export function putLevel(doc: VideoEditDoc, id: string, time: number, volume?: number): VideoEditChange {
  const heard = heardOf(doc, id);
  if (!heard) return no('gone');
  const at = heard.momentAt(time);
  const levels = put(heard.levels, { at, volume: within(volume, 0, L.volumeMax, Math.round(levelAt(heard.levels, at) * 1000) / 1000) });
  return levels.length > L.levels ? no('too_many') : yes(heard.save(levels), id);
}

/** Moves one of the volumes along something, no further than the ones on either side of it. */
export function moveLevel(doc: VideoEditDoc, id: string, index: number, to: { time?: number; volume?: number }): VideoEditChange {
  const heard = heardOf(doc, id);
  const level = heard?.levels?.[index];
  if (!heard?.levels || !level) return no('gone');
  const least = index === 0 ? 0 : heard.levels[index - 1].at + APART_S;
  const most = index === heard.levels.length - 1 ? heard.long : heard.levels[index + 1].at - APART_S;
  const next: VideoEditLevel = { at: to.time === undefined ? level.at : editTime(clamp(heard.momentAt(to.time), least, Math.max(least, most))), volume: within(to.volume, 0, L.volumeMax, level.volume) };
  return yes(heard.save(heard.levels.map((other, place) => (place === index ? next : other))), id);
}

export function dropLevel(doc: VideoEditDoc, id: string, index: number): VideoEditChange {
  const heard = heardOf(doc, id);
  if (!heard?.levels?.[index]) return no('gone');
  const left = heard.levels.filter((_, place) => place !== index);
  return yes(heard.save(left.length > 0 ? left : undefined), id);
}

export function clearLevels(doc: VideoEditDoc, id: string): VideoEditChange {
  const heard = heardOf(doc, id);
  return heard ? yes(heard.save(undefined), id) : no('gone');
}

/** How long a sound takes to come down and to come back. */
const DOWN_S = 0.12;

/** Turns a part of a sound down, or up, and leaves the rest as it was. */
export function levelPart(doc: VideoEditDoc, id: string, from: number, to: number, volume: number): VideoEditChange {
  const heard = heardOf(doc, id);
  if (!heard) return no('gone');
  const now = heard.levels;
  const [first, last] = [heard.momentAt(from), heard.momentAt(to)];
  if (last - first < APART_S * 2) return no('too_short');
  const before = heard.momentAt(from - DOWN_S);
  const after = heard.momentAt(to + DOWN_S);
  const rest = (now ?? []).filter((level) => level.at < before - APART_S || level.at > after + APART_S);
  const there = (at: number) => ({ at, volume: Math.round(levelAt(now, at) * 1000) / 1000 });
  const levels = [
    ...rest,
    ...(first - before > APART_S ? [there(before)] : []),
    { at: first, volume: within(volume, 0, L.volumeMax, 1) },
    { at: last, volume: within(volume, 0, L.volumeMax, 1) },
    ...(after - last > APART_S ? [there(after)] : []),
  ].sort((a, b) => a.at - b.at);
  return levels.length > L.levels ? no('too_many') : yes(heard.save(levels), id);
}

/**
 * Makes lines louder, each by its own decibels: a voice by itself, and what a caption writes down by the
 * shots it is said in. `left` counts the lines that stay as they are, for want of room along their sound.
 */
export function raiseLines(doc: VideoEditDoc, lines: ReadonlyArray<{ id: string; start: number; end: number; short: number }>): { change: VideoEditChange; left: number } {
  const plan = planVideoEdit(doc);
  let next = doc;
  let left = 0;
  for (const { id, start, end, short } of lines) {
    const louder = (volume: number) => Math.round(within(volume * 10 ** (short / 20), 0, L.volumeMax, volume) * 1000) / 1000;
    const voice = next.sounds.find((sound) => sound.id === id);
    if (voice) {
      next = { ...next, sounds: swap(next.sounds, { ...voice, volume: louder(voice.volume) }) };
      continue;
    }
    let full = false;
    for (const placed of plan.shots) {
      const [from, to] = [Math.max(start, placed.from), Math.min(end, placed.to)];
      if (placed.shot.media === 'picture' || placed.shot.muted || to - from < 0.1) continue;
      const change = levelPart(next, placed.shot.id, from, to, louder(levelAt(placed.shot.levels, soundTime(placed, (from + to) / 2))));
      if (change.ok) next = change.doc;
      else full ||= change.why === 'too_many';
    }
    if (full) left += 1;
  }
  return { change: next === doc ? no(left > 0 ? 'too_many' : 'gone') : yes(next), left };
}

/* ------------------------------------------------ places ------------------------------------------------ */

const near = (time: number, from: number, to: number): number => clamp(time, from, Math.max(from, to));
const round = (value: number): number => Math.round(value * 10_000) / 10_000;

/** Moves a shot in its shape, a thing on top, or words: at this moment where they move along the film, and all through where they do not. */
export function placeAt(doc: VideoEditDoc, id: string, time: number, patch: { shot?: Pick<FramePatch, 'zoom' | 'x' | 'y'>; layer?: LayerPatch; text?: TextPatch }): VideoEditChange {
  const plan = planVideoEdit(doc);
  const shot = plan.shots.find((placed) => placed.shot.id === id);
  if (shot && patch.shot) {
    if (!shot.shot.places) return setShot(doc, id, { frame: patch.shot });
    return putPlace(doc, id, time, patch.shot);
  }
  const layer = plan.layers.find((placed) => placed.item.id === id);
  if (layer && patch.layer) {
    const { x, y, width, turn, opacity, ...rest } = patch.layer;
    const moving = lean({ x, y, width, turn, opacity });
    if (!layer.item.places || Object.keys(moving).length === 0) return setLayer(doc, id, patch.layer);
    const placed = putPlace(doc, id, time, moving);
    return placed.ok ? setLayer(placed.doc, id, rest) : placed;
  }
  const text = plan.texts.find((placed) => placed.item.id === id);
  if (text && patch.text) {
    const { x, y, size, ...rest } = patch.text;
    const moving = lean({ x, y, size });
    if (!text.item.places || Object.keys(moving).length === 0) return setText(doc, id, patch.text);
    const placed = putPlace(doc, id, time, moving);
    return placed.ok ? setText(placed.doc, id, rest) : placed;
  }
  return no('gone');
}

/** Sets where something stands at a moment. The first of them begins its moving; without a change, it is where it stands now. */
export function putPlace(doc: VideoEditDoc, id: string, time: number, patch: Partial<Omit<VideoEditLayerPlace, 'at'> & Omit<VideoEditFramePlace, 'at'> & Omit<VideoEditTextPlace, 'at'>> = {}): VideoEditChange {
  const plan = planVideoEdit(doc);
  const full = (places: readonly unknown[]) => places.length > L.points;
  const shot = plan.shots.find((placed) => placed.shot.id === id);
  if (shot) {
    const there = near(time, shot.start, shot.end);
    const now = framePlaceAt(shot, there);
    const places = put(shot.shot.places, {
      at: editTime(Math.max(0, soundTime(shot, there))),
      zoom: within(patch.zoom, 1, L.zoomMax, round(now.zoom)), x: within(patch.x, -1, 1, round(now.x)), y: within(patch.y, -1, 1, round(now.y)),
    });
    return full(places) ? no('too_many') : yes({ ...doc, shots: swap(doc.shots, { ...shot.shot, places }) }, id);
  }
  const layer = plan.layers.find((placed) => placed.item.id === id);
  if (layer) {
    const there = near(time, layer.start, layer.end);
    const now = layerPlaceAt(layer, there);
    const places = put(layer.item.places, {
      at: editTime(there - layer.start),
      x: within(patch.x, 0.5 - L.layerOff, 0.5 + L.layerOff, round(now.x)), y: within(patch.y, 0.5 - L.layerOff, 0.5 + L.layerOff, round(now.y)), width: within(patch.width, L.layerWidthMin, L.layerWidthMax, round(now.width)),
      turn: within(patch.turn, -180, 180, round(now.turn)), opacity: within(patch.opacity, 0, 1, round(now.opacity)),
    });
    return full(places) ? no('too_many') : yes({ ...doc, layers: swap(doc.layers, { ...layer.item, places }) }, id);
  }
  const text = plan.texts.find((placed) => placed.item.id === id);
  if (!text) return no('gone');
  const there = near(time, text.start, text.end);
  const now = textPlaceAt(text, there);
  const places = put(text.item.places, {
    at: editTime(there - text.start),
    x: within(patch.x, -0.5, 1.5, round(now.x)), y: within(patch.y, -0.5, 1.5, round(now.y)), size: within(patch.size, 0.01, 0.5, round(now.size)),
  });
  return full(places) ? no('too_many') : yes({ ...doc, texts: swap(doc.texts, { ...text.item, places }) }, id);
}

/** The moments of the film at which something was given a place. */
export function placesInFilm(doc: VideoEditDoc, id: string): number[] {
  const plan = planVideoEdit(doc);
  const shot = plan.shots.find((placed) => placed.shot.id === id);
  if (shot) return shot.shot.places?.map(({ at }) => filmTimeOf(shot, at)) ?? [];
  const other = [...plan.layers, ...plan.texts].find((placed) => placed.item.id === id);
  return other?.item.places?.map(({ at }) => editTime(other.start + at)) ?? [];
}

/** Takes one of the places away; with the last of them, or without an index, it stands still again, as it does at this moment. */
export function dropPlace(doc: VideoEditDoc, id: string, time: number, index?: number): VideoEditChange {
  const plan = planVideoEdit(doc);
  const left = <Place extends { at: number }>(places: Place[] | undefined): Place[] | undefined => {
    const rest = index === undefined ? [] : (places ?? []).filter((_, place) => place !== index);
    return rest.length > 0 ? rest : undefined;
  };
  const shot = plan.shots.find((placed) => placed.shot.id === id);
  if (shot?.shot.places) {
    const places = left(shot.shot.places);
    const still = framePlaceAt(shot, near(time, shot.start, shot.end));
    return yes({ ...doc, shots: swap(doc.shots, lean({ ...shot.shot, places, frame: places ? shot.shot.frame : { ...shot.shot.frame, zoom: round(still.zoom), x: round(still.x), y: round(still.y) } })) }, id);
  }
  const layer = plan.layers.find((placed) => placed.item.id === id);
  if (layer?.item.places) {
    const places = left(layer.item.places);
    const still = layerPlaceAt(layer, near(time, layer.start, layer.end));
    return yes({ ...doc, layers: swap(doc.layers, lean({ ...layer.item, places, ...(places ? {} : { x: round(still.x), y: round(still.y), width: round(still.width), turn: round(still.turn), opacity: round(still.opacity) }) })) }, id);
  }
  const text = plan.texts.find((placed) => placed.item.id === id);
  if (!text?.item.places) return no('gone');
  const places = left(text.item.places);
  const still = textPlaceAt(text, near(time, text.start, text.end));
  return yes({ ...doc, texts: swap(doc.texts, lean({ ...text.item, places, ...(places ? {} : { x: round(still.x), y: round(still.y), size: round(still.size) }) })) }, id);
}

/* ------------------------------------------------- beats ------------------------------------------------- */

/** Says where the beats of a piece of music are, in seconds of the music. None takes them off. */
export function setBeats(doc: VideoEditDoc, id: string, beats: readonly number[]): VideoEditChange {
  const sound = doc.sounds.find((candidate) => candidate.id === id);
  if (!sound) return no('gone');
  const kept: number[] = [];
  for (const beat of [...beats].sort((a, b) => a - b)) {
    const at = editTime(clamp(beat, 0, L.sourceS));
    if (kept.length < L.beats && (kept.length === 0 || at - kept[kept.length - 1] >= 0.05)) kept.push(at);
  }
  return yes({ ...doc, sounds: swap(doc.sounds, lean({ ...sound, beats: kept.length > 0 ? kept : undefined })) }, id);
}

/** Marks a beat at a moment of the film: tapped while the music plays. One that is there already is taken off. */
export function tapBeat(doc: VideoEditDoc, id: string, time: number): VideoEditChange {
  const placed = planVideoEdit(doc).sounds.find((candidate) => candidate.item.id === id);
  if (!placed || time < placed.start || time > placed.end) return no('gone');
  const at = soundSourceTime(placed, time);
  const beats = placed.item.beats ?? [];
  const same = beats.filter((beat) => Math.abs(beat - at) < 0.05);
  return setBeats(doc, id, same.length > 0 ? beats.filter((beat) => !same.includes(beat)) : [...beats, at]);
}

/** No shot is made shorter than this to reach a beat. */
const LEAST_ON_A_BEAT_S = 0.2;

/** Moves every cut to the beat nearest to it: each shot is let run a little longer, or stopped a little sooner. */
export function cutOnBeats(doc: VideoEditDoc, id: string): VideoEditChange {
  const music = planVideoEdit(doc).sounds.find((placed) => placed.item.id === id);
  const beats = music ? beatsOf(music) : [];
  if (beats.length === 0) return no('no_beats');
  let next = doc;
  for (let index = 0; index < doc.shots.length - 1; index++) {
    const plan = planVideoEdit(next);
    const [placed, after] = [plan.shots[index], plan.shots[index + 1]];
    const { shot } = placed;
    // Where two shots lie over each other, it is the middle of that which falls on the beat.
    const share = joinOverlaps(after.shot.join.kind) ? after.join / 2 : 0;
    const longest = shot.media === 'picture' ? L.pictureS : (shot.long - shot.in) / shot.speed;
    const lengthTo = (beat: number) => beat + share - placed.start;
    const fits = beats.filter((beat) => lengthTo(beat) >= LEAST_ON_A_BEAT_S && lengthTo(beat) <= longest + EDIT_TIME_GRAIN);
    if (fits.length === 0) continue;
    const cut = placed.end - share;
    const best = fits.reduce((nearest, beat) => (Math.abs(beat - cut) < Math.abs(nearest - cut) ? beat : nearest));
    const change = trimShot(next, shot.id, { out: shot.in + lengthTo(best) * shot.speed });
    if (change.ok) next = change.doc;
  }
  return held(next, doc);
}

/* ------------------------------------------------- many at once ------------------------------------------------- */

/** Cuts a clip at each of these moments of it: the cuts it was filmed with. */
export function splitAtMoments(doc: VideoEditDoc, id: string, moments: readonly number[]): VideoEditChange {
  let next = doc;
  const made: string[] = [];
  let part = id;
  let refused = no('too_short');
  for (const moment of [...moments].sort((a, b) => a - b)) {
    const placed = planVideoEdit(next).shots.find((candidate) => candidate.shot.id === part);
    if (!placed) break;
    if (moment <= placed.shot.in || moment >= placed.shot.out) continue;
    const change = splitShotIn(next, part, moment);
    if (!change.ok) {
      if (change.why === 'too_many') return made.length > 0 ? yes(next, ...made) : change;
      // Passed over. Where none can be made, a transition in the way is said before an end too near: something can be done about it.
      if (change.why === 'joined') refused = change;
      continue;
    }
    next = change.doc;
    [part] = change.made;
    made.push(part);
  }
  return made.length > 0 ? yes(next, ...made) : refused;
}

/** Sets the volume of many shots at once. */
export function setVolumes(doc: VideoEditDoc, volumes: ReadonlyMap<string, number>): VideoEditChange {
  return yes({ ...doc, shots: doc.shots.map((shot) => (volumes.has(shot.id) ? { ...shot, volume: within(volumes.get(shot.id), 0, L.volumeMax, shot.volume) } : shot)) });
}

export interface CaptionCue {
  start: number;
  end: number;
  words: string;
}

/** Puts captions on the film, each on the shot it begins in. Those after its end are left out. */
export function addCaptions(doc: VideoEditDoc, cues: readonly CaptionCue[]): VideoEditChange {
  const { length } = planVideoEdit(doc);
  if (doc.shots.length === 0) return no('no_shots');
  const said = cues.filter((cue) => cue.start < length && cue.end > cue.start && isVideoEditText(plainVideoEditText(cue.words, L.wordsLength, true), L.wordsLength, true));
  if (said.length === 0) return no('not_words');
  if (doc.texts.length + said.length > L.texts) return no('too_many');
  // Those that are there show how they are wanted.
  const like: VideoEditText | undefined = doc.texts.find((text) => text.caption);
  let next = doc;
  const made: string[] = [];
  for (const cue of said) {
    const style = like ? { ...VIDEO_EDIT_CAPTION, face: like.face, size: like.size, ink: like.ink, back: like.back, backInk: like.backInk, align: like.align, x: like.x, y: like.y, width: like.width, arrive: like.arrive, accent: like.accent } : VIDEO_EDIT_CAPTION;
    const change = addText(next, cue.start, cue.words, lean({ ...style, caption: true as const, seconds: editTime(clamp(Math.min(cue.end, length) - cue.start, L.shortestS, L.lengthS)) }));
    if (!change.ok) continue;
    next = change.doc;
    made.push(...change.made);
  }
  return made.length > 0 ? yes(next, ...made) : no('not_words');
}
