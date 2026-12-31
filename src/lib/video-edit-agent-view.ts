/**
 * An edit in the words an agent works with: every shot, sound and line with its id, the part of its clip
 * that is used and when it is on in the film. Only what somebody changed is said beside that, so a film of
 * a hundred plain cuts is a hundred short rows. Portable.
 */
import { cardInk, type VideoEditDoc, type VideoEditLayer, type VideoEditShot, type VideoEditSound, type VideoEditSource } from './video-edit-doc';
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

/** Without what is as it is on any shot. */
const said = (fields: Record<string, unknown>, plain: Record<string, unknown>): Record<string, unknown> => (
  Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== undefined && value !== plain[key]))
);

function viewShot({ shot, index, start, end, join, from, to }: PlacedShot): Record<string, unknown> {
  const isPicture = shot.media === 'picture';
  const { frame, look } = shot;
  return {
    shot_id: shot.id,
    number: index + 1,
    ...sourceOf(shot.source),
    ...(shot.of === undefined ? {} : { held_at: shot.of }),
    ...(isPicture ? { kind: 'picture', stay: shot.out } : { kind: 'clip', in: shot.in, out: shot.out, clip_seconds: shot.long }),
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
  return has.filter(([, value]) => value !== undefined).map(([name]) => name);
}

const viewSound = (sound: VideoEditSound, start: number, end: number): Record<string, unknown> => ({
  sound_id: sound.id,
  role: sound.role,
  name: sound.name,
  ...sourceOf(sound.source),
  in: sound.in,
  out: sound.out,
  sound_seconds: sound.long,
  starts_at: start,
  ends_at: end,
  ...(sound.shotId === undefined ? {} : { moves_with_shot_id: sound.shotId }),
  ...said({ volume: sound.volume, fade_in: sound.fadeIn, fade_out: sound.fadeOut, duck: sound.duck, speed: sound.speed }, { volume: 1, fade_in: 0, fade_out: 0, duck: false }),
});

const viewLayer = (layer: VideoEditLayer, start: number, end: number): Record<string, unknown> => ({ item_id: layer.id, ...sourceOf(layer.source), starts_at: start, ends_at: end, x: layer.x, y: layer.y, width: layer.width });

export interface EditAgentView {
  aspect: string;
  length_seconds: number;
  pictures_a_second?: number;
  shots: Record<string, unknown>[];
  sounds: Record<string, unknown>[];
  words: Record<string, unknown>[];
  over_the_film: Record<string, unknown>[];
}

/** The answer's fields that hold the creator's own words. */
export const EDIT_CREATOR_WORDS = ['title', 'name', 'words', 'file_on_their_computer'] as const;

export function viewVideoEdit(doc: VideoEditDoc): EditAgentView {
  const plan = planVideoEdit(doc);
  return {
    aspect: doc.aspect,
    length_seconds: plan.length,
    ...(doc.rate ? { pictures_a_second: doc.rate } : {}),
    shots: plan.shots.map(viewShot),
    sounds: doc.sounds.map((sound) => {
      const placed = plan.sounds.find(({ item }) => item.id === sound.id);
      return placed ? viewSound(sound, placed.start, placed.end) : { ...viewSound(sound, 0, 0), starts_at: null, ends_at: null };
    }),
    words: plan.texts.map(({ item, start, end }) => ({ text_id: item.id, words: item.words, starts_at: start, ends_at: end, ...(item.caption ? { caption: true } : {}), x: item.x, y: item.y, size: item.size })),
    over_the_film: plan.layers.map(({ item, start, end }) => viewLayer(item, start, end)),
  };
}

/** The film as lines, for a client that reads no structured answer: ids and seconds, with no creator's words. */
export function outlineVideoEdit(view: EditAgentView): string {
  const clock = (row: Record<string, unknown>) => `film ${row.starts_at} to ${row.ends_at} s`;
  return [
    `${view.shots.length} shots, ${view.length_seconds} s, ${view.aspect}.`,
    ...view.shots.map((shot) => `${shot.number}. ${shot.shot_id} ${shot.kind} ${shot.generation_id ?? shot.plain_colour ?? 'a file on their computer'}, ${shot.kind === 'clip' ? `${shot.in} to ${shot.out} of ${shot.clip_seconds} s` : `stays ${shot.stay} s`}, ${clock(shot)}${shot.transition ? `, comes in by ${shot.transition}` : ''}${shot.sound_to || shot.sound_from ? `, its sound ${shot.sound_from ?? shot.starts_at} to ${shot.sound_to ?? shot.ends_at} s` : ''}`),
    ...view.sounds.map((sound) => `sound ${sound.sound_id} ${sound.role} ${sound.generation_id ?? sound.stock ?? 'a file on their computer'}, ${clock(sound)}`),
    ...view.words.map((text) => `words ${text.text_id}, ${clock(text)}`),
    ...view.over_the_film.map((layer) => `over the film ${layer.item_id}, ${clock(layer)}`),
  ].join('\n');
}
