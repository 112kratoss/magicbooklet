/**
 * An edit in the words an agent works with: every shot, sound and line with its id, the part of its clip
 * that is used and when it is on in the film. Only what somebody changed is said beside that, so a film of
 * a hundred plain cuts is a hundred short rows. Portable.
 */
import { cardInk, type VideoEditDoc, type VideoEditLayer, type VideoEditShot, type VideoEditSound, type VideoEditSource, type VideoEditText } from './video-edit-doc';
import { VIDEO_EDIT_CAPTION, VIDEO_EDIT_TITLE } from './video-edit-ops';
import { planVideoEdit, type PlacedShot } from './video-edit-time';

const round = (value: number): number => Math.round(value * 1000) / 1000;

/** What something is played from. A file is on the creator's own computer: the server has never had it. */
function sourceOf(source: VideoEditSource): Record<string, unknown> {
  const back = source.back ? { plays_backwards: true } : {};
  switch (source.kind) {
    case 'creation': return { generation_id: source.id, ...back };
    case 'file': return { file_on_their_computer: source.name, ...back };
    case 'card': return { plain_colour: cardInk(source) };
    case 'stock': return { stock: source.id.replace(/^stock-/u, ''), ...back };
  }
}

/** A clip that is played backwards is kept by the seconds of its turned copy. An agent is told, and tells, the seconds as they were filmed. */
export const filmedMoment = ({ source, long }: { source: VideoEditSource; long: number }, moment: number): number => (source.back ? round(long - moment) : moment);
export const filmedPart = (item: { source: VideoEditSource; in: number; out: number; long: number }): { in: number; out: number } => (
  item.source.back ? { in: filmedMoment(item, item.out), out: filmedMoment(item, item.in) } : { in: item.in, out: item.out }
);

/** What a creation in an edit is where it cannot be played: nothing is said of one that can. */
export type EditCreationState = 'filming' | 'failed' | 'gone';
type States = ReadonlyMap<string, EditCreationState>;
const stateOf = (source: VideoEditSource, states: States): Record<string, unknown> => {
  const state = source.kind === 'creation' ? states.get(source.id) : undefined;
  return state ? { state } : {};
};

/** Without what is as it is on any shot. */
const said = (fields: Record<string, unknown>, plain: Record<string, unknown>): Record<string, unknown> => (
  Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== undefined && value !== plain[key]))
);

function viewShot({ shot, index, start, end, join, from, to }: PlacedShot, states: States): Record<string, unknown> {
  const isPicture = shot.media === 'picture';
  const { frame, look } = shot;
  return {
    shot_id: shot.id,
    number: index + 1,
    ...sourceOf(shot.source),
    ...stateOf(shot.source, states),
    // A picture held in a clip that is turned round keeps no length to turn its moment back by.
    ...(shot.of === undefined ? {} : shot.source.back ? { held_from_a_clip: true } : { held_at: shot.of }),
    ...(isPicture ? { kind: 'picture', stay: shot.out } : { kind: 'clip', ...filmedPart(shot), clip_seconds: shot.long }),
    starts_at: start,
    ends_at: end,
    ...(index > 0 && shot.join.kind !== 'cut' ? { transition: shot.join.kind, transition_seconds: round(join) } : {}),
    // Its sound, where it does not begin and end with its picture.
    ...(from !== start ? { sound_from: from } : {}),
    ...(to !== end ? { sound_to: to } : {}),
    ...said(
      { speed: shot.speed, volume: shot.volume, muted: shot.muted, fade_in: shot.fadeIn, fade_out: shot.fadeOut, fit: frame.fit, zoom: frame.zoom, x: frame.x, y: frame.y, move: frame.move, turn: frame.turn, flip: frame.flip, light: look.light, contrast: look.contrast, colour: look.colour, warmth: look.warmth },
      { speed: 1, volume: 1, muted: false, fade_in: 0, fade_out: 0, fit: 'fill', zoom: 1, x: 0, y: 0, move: 'none', turn: 0, flip: false, light: 0, contrast: 0, colour: 0, warmth: 0 },
    ),
    ...(moreOn(shot).length > 0 ? { also_set: moreOn(shot) } : {}),
  };
}

/** What was set in the editor that no operation here speaks of, by name, so it is not taken for a plain shot. */
function moreOn(shot: VideoEditShot): string[] {
  const { frame, look } = shot;
  const has: Array<[string, unknown]> = [
    ['speed that changes on the way', shot.ramp], ['pictures a second', shot.drawn], ['pitch', shot.pitch], ['sound effect', shot.effect], ['volume along it', shot.levels],
    ['places along it', shot.places], ['shake', frame.shake], ['lines, dust or rain', shot.air], ['colour swap', look.swap], ['colour in one area', look.area], ['colour that comes or goes', look.comes ?? look.goes],
    ['shadows and highlights', look.shadows ?? look.middle ?? look.highlights],
  ];
  return named(has);
}

const named = (has: Array<[string, unknown]>): string[] => has.filter(([, value]) => value !== undefined).map(([name]) => name);
const also = (has: Array<[string, unknown]>): Record<string, unknown> => (named(has).length > 0 ? { also_set: named(has) } : {});

const viewSound = (sound: VideoEditSound, start: number | null, end: number | null, states: States): Record<string, unknown> => ({
  sound_id: sound.id,
  role: sound.role,
  name: sound.name,
  ...sourceOf(sound.source),
  ...stateOf(sound.source, states),
  ...filmedPart(sound),
  sound_seconds: sound.long,
  starts_at: start,
  ends_at: end,
  ...(sound.shotId === undefined ? {} : { moves_with_shot_id: sound.shotId }),
  ...said({ volume: sound.volume, fade_in: sound.fadeIn, fade_out: sound.fadeOut, duck: sound.duck, speed: sound.speed }, { volume: 1, fade_in: 0, fade_out: 0, duck: false }),
  ...(sound.beats ? { beats: sound.beats.length } : {}),
  ...also([['pitch', sound.pitch], ['sound effect', sound.effect], ['volume along it', sound.levels]]),
});

const viewLayer = (layer: VideoEditLayer, start: number | null, end: number | null, states: States): Record<string, unknown> => ({
  item_id: layer.id, ...sourceOf(layer.source), ...stateOf(layer.source, states), starts_at: start, ends_at: end, x: layer.x, y: layer.y, width: layer.width,
  ...also([['places along it', layer.places]]),
});

/** Words by what an operation can set, where that is not as new words, or new captions, have it. */
function viewText(text: VideoEditText, start: number | null, end: number | null): Record<string, unknown> {
  const plain = text.caption ? VIDEO_EDIT_CAPTION : VIDEO_EDIT_TITLE;
  const style = ({ face, ink, back, backInk, align, arrive, width }: typeof plain) => ({ face, ink, back, back_ink: backInk, align, arrive, width });
  return {
    text_id: text.id, words: text.words, starts_at: start, ends_at: end, ...(text.caption ? { caption: true } : {}), x: text.x, y: text.y, size: text.size,
    ...said(style(text), style(plain)),
    ...also([['places along it', text.places], ['a second colour', text.accent]]),
  };
}

export interface EditAgentView {
  aspect: string;
  length_seconds: number;
  shot_count: number;
  pictures_a_second?: number;
  /** The film's own look: what of it is not plain. */
  look?: Record<string, unknown>;
  /** Of a film too large for one answer, or one that was asked for in part: which seconds of it are here, and where the next part begins. */
  shown?: { from: number; to: number; more_from?: number; past_the_end_not_listed?: number };
  shots: Record<string, unknown>[];
  sounds: Record<string, unknown>[];
  words: Record<string, unknown>[];
  over_the_film: Record<string, unknown>[];
}

/** The answer's fields that hold the creator's own words. */
export const EDIT_CREATOR_WORDS = ['title', 'name', 'words', 'file_on_their_computer'] as const;

export function viewVideoEdit(doc: VideoEditDoc, states: States = new Map()): EditAgentView {
  const plan = planVideoEdit(doc);
  /** All there are, also those past the film's end, which nobody sees or hears: they can only be taken out by somebody who knows of them. */
  const all = <Item extends { id: string }>(items: readonly Item[], placed: ReadonlyArray<{ item: Item; start: number; end: number }>, view: (item: Item, start: number | null, end: number | null) => Record<string, unknown>) => {
    const on = new Map(placed.map((one) => [one.item.id, one]));
    return items.map((item) => view(item, on.get(item.id)?.start ?? null, on.get(item.id)?.end ?? null));
  };
  const { finish } = doc;
  return {
    aspect: doc.aspect,
    length_seconds: plan.length,
    shot_count: doc.shots.length,
    ...(doc.rate ? { pictures_a_second: doc.rate } : {}),
    ...(finish ? { look: said({ grain: finish.grain, dark_edges: finish.edges, faded: finish.faded, bars: finish.bars }, { grain: 0, dark_edges: 0, faded: 0, bars: false }) } : {}),
    shots: plan.shots.map((placed) => viewShot(placed, states)),
    sounds: all(doc.sounds, plan.sounds, (sound, start, end) => viewSound(sound, start, end, states)),
    words: all(doc.texts, plan.texts, viewText),
    over_the_film: all(doc.layers, plan.layers, (layer, start, end) => viewLayer(layer, start, end, states)),
  };
}

/** The most an answer holds of a film. The words around it, and what an operation says it did, come on top. */
export const EDIT_VIEW_CHARACTERS = 60_000;
/** Past the film's end nothing says where one of them belongs, so they come with the first part, this many at most. */
const PAST_THE_END = 50;

/** As much of a film as one answer holds, from a moment on. A film that fits, and is wanted whole, is as it was. */
export function fittingEditView(view: EditAgentView, from = 0, to = view.length_seconds): EditAgentView {
  const size = (part: EditAgentView) => JSON.stringify(part).length;
  if (from <= 0 && to >= view.length_seconds && size(view) <= EDIT_VIEW_CHARACTERS) return view;
  const begins = Math.min(Math.max(0, from), view.length_seconds);
  const pastTheEnd = [...view.sounds, ...view.words, ...view.over_the_film].filter((row) => row.starts_at === null).length;
  const notListed = begins === 0 ? Math.max(0, pastTheEnd - PAST_THE_END) : pastTheEnd;
  const part = (until: number): EditAgentView => {
    let past = 0;
    const on = (row: Record<string, unknown>): boolean => (
      row.starts_at === null ? begins === 0 && ++past <= PAST_THE_END : (row.starts_at as number) < until && (row.ends_at as number) > begins
    );
    return {
      ...view,
      shown: { from: begins, to: until, ...(until < view.length_seconds ? { more_from: until } : {}), ...(notListed > 0 ? { past_the_end_not_listed: notListed } : {}) },
      shots: view.shots.filter(on), sounds: view.sounds.filter(on), words: view.words.filter(on), over_the_film: view.over_the_film.filter(on),
    };
  };
  let until = Math.min(Math.max(to, begins), view.length_seconds);
  let shown = part(until);
  // Halved until it fits. A tenth of a second holds no more than lies over one picture.
  while (size(shown) > EDIT_VIEW_CHARACTERS && until - begins > 0.1) {
    until = round(begins + (until - begins) / 2);
    shown = part(until);
  }
  return shown;
}

const STATE_WORDS: Record<EditCreationState, string> = { filming: 'still being made', failed: 'its run failed, so there is no clip', gone: 'its file is gone' };

/** The film as lines, for a client that reads no structured answer: ids and seconds, with no creator's words. */
export function outlineVideoEdit(view: EditAgentView): string {
  const clock = (row: Record<string, unknown>) => (row.starts_at === null ? 'past the film\'s end, so not in it' : `film ${row.starts_at} to ${row.ends_at} s`);
  const notThere = (row: Record<string, unknown>) => (row.state ? `, ${STATE_WORDS[row.state as EditCreationState]}` : '');
  const source = (row: Record<string, unknown>) => `${row.generation_id ?? row.stock ?? row.plain_colour ?? 'a file on their computer'}${row.plays_backwards ? ', played backwards' : ''}${notThere(row)}`;
  const { shown } = view;
  return [
    `${view.shot_count} shots, ${view.length_seconds} s, ${view.aspect}.`,
    ...(shown ? [`Here are ${shown.from} to ${shown.to} s of it.${shown.more_from === undefined ? '' : ` get_edit with from ${shown.more_from} gives what comes next.`}`] : []),
    ...(shown && shown.from >= view.length_seconds ? [`The film ends at ${view.length_seconds} s, so nothing is on from there.`] : []),
    ...(shown?.past_the_end_not_listed ? [`${shown.past_the_end_not_listed} more sounds, words or layers lie past the film's end and are not listed here. get_edit from 0 lists the first ${PAST_THE_END}, and the next once those are taken out.`] : []),
    ...view.shots.map((shot) => `${shot.number}. ${shot.shot_id} ${shot.kind} ${source(shot)}, ${shot.kind === 'clip' ? `${shot.in} to ${shot.out} of ${shot.clip_seconds} s` : `stays ${shot.stay} s`}, ${clock(shot)}${shot.transition ? `, comes in by ${shot.transition}` : ''}${shot.sound_to !== undefined || shot.sound_from !== undefined ? `, its sound ${shot.sound_from ?? shot.starts_at} to ${shot.sound_to ?? shot.ends_at} s` : ''}`),
    ...view.sounds.map((sound) => `sound ${sound.sound_id} ${sound.role} ${source(sound)}, ${clock(sound)}`),
    ...view.words.map((text) => `words ${text.text_id}, ${clock(text)}`),
    ...view.over_the_film.map((layer) => `over the film ${layer.item_id}, ${clock(layer)}`),
  ].join('\n');
}
