/**
 * What the effects of a shot say in a prompt: "An explosion bursts", each with its time, and who
 * appears or is gone. For the handoff's ACTION part, as a provider of moments: it is written to
 * the interface of layout-handoff-moments.ts, asks for no more than that gives, and goes at the end
 * of `LAYOUT_MOMENT_PROVIDERS`.
 */

import { ASPECT_RATIOS } from '@/vendor/blockout/engine/camera';
import type { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { EntityState, ShotState } from '@/vendor/blockout/engine/types';

import { presenceAt } from './layout-presence';
import type { LayoutDoc, LayoutFilm, LayoutScene, LayoutShot } from './layout-doc-limits';
import { EFFECT_FAMILIES, effectFamily, effectFollows, effectMoment, effectReaches, effectTimes, type EffectFamily, type EffectHosts, type EffectPart, type LayoutEffect } from './layout-effects';
import { sceneHosts } from './layout-effects-hosts';
import { EffectWatch, effectPromptWords, shotWalk } from './layout-effects-report';
import { layoutShotViewer, viewLayoutShot } from './layout-handoff-view';
import { allAtOnce, type InSteps } from './layout-in-steps';
import { projectPoint } from './layout-shot-report';

/** The part of the handoff's request this reads. */
interface MomentRequest {
  view: {
    scene: LayoutScene;
    shot: LayoutShot;
    /** Where the view begins: later than 0 in a cut of a film. */
    from: number;
    at(time: number): ShotState;
    stateOf(entityId: string, time: number): EntityState | undefined;
    /** How the picture has somebody at a time. */
    seen(entityId: string, time: number): { inFrame: boolean } | undefined;
    nameOf(entityId: string): string;
    evaluator?: ShotEvaluator;
  };
  withNumbers: boolean;
}
interface Moment {
  atS: number;
  lengthS: number;
  who: string | null;
  words: string;
  short?: string;
  weight: number;
}

/** As `LAYOUT_MOMENT_WEIGHT`: what the shot is about, what moves in it, and a detail. */
const WEIGHT = { story: 100, move: 60, detail: 20 } as const;

/** A fade quicker than this is seen as a cut, seconds. */
const SHOWS_S = 0.3;

const ON_PART: Record<EffectPart, string> = { feet: 'at the feet of', middle: 'on', head: 'at the head of', front: 'in front of' };

const howMuch = (strength: number, little: string, much: string): string => (strength < 0.35 ? `${little} ` : strength > 0.75 ? `${much} ` : '');
const metres = (size: number): string => `${Math.round(size * 10) / 10} m`;

/** Kinds that have words of their own for when they are there from the start. */
const OPENS: ReadonlySet<LayoutEffect['kind']> = new Set(['fire', 'smoke', 'snow', 'rain', 'fog', 'aura', 'trail']);

/** An explosion is a burst for this long, and then what it leaves in the air. */
const BURST_S = 0.5;
const AFTER_BURST = { words: 'Smoke and the last burning pieces of an explosion hang in the air', weight: WEIGHT.move };

/** The sentence of one effect, with no time and no full stop, and how much it matters. */
function said(effect: LayoutEffect, nameOf: (id: string) => string, withNumbers: boolean, opening: boolean): { words: string; weight: number } {
  const on = effectFollows(effect);
  const to = effectReaches(effect);
  const where = on !== null && effect.at && 'entityId' in effect.at ? ` ${ON_PART[effect.at.part]} ${nameOf(on)}` : '';
  const from = on !== null ? ` from ${nameOf(on)}` : '';
  const target = to !== null ? ` ${nameOf(to)}` : '';
  const family = effectFamily(effect);
  const glow = family === 'hot' ? 'burning' : family === 'energy' ? 'glowing' : EFFECT_FAMILIES[family].word;
  const size = withNumbers && effect.size !== undefined ? `, ${metres(effect.size)} ${effect.kind === 'fire' || effect.kind === 'smoke' ? 'high' : 'wide'}` : '';
  // The fight tells who strikes whom, so what is on a blow of theirs is only what it looks like.
  const blow = effect.blow ? ` where the blow of ${nameOf(effect.blow.by)} lands` : where;
  switch (effect.kind) {
    case 'fire':
      return { words: `${opening ? 'A fire burns' : 'A fire catches'}${where}${size}`, weight: opening ? WEIGHT.move : WEIGHT.story };
    case 'smoke':
      return { words: `Smoke rises${where}${size}`, weight: WEIGHT.detail };
    case 'explosion':
      return { words: `An explosion bursts${blow}${size}, throws burning pieces out and leaves smoke`, weight: WEIGHT.story };
    case 'snow':
      return { words: opening ? `${howMuch(effect.strength, 'Light', 'Driving') || 'Falling '}snow fills the air` : 'It begins to snow', weight: WEIGHT.move };
    case 'rain':
      return { words: opening ? `${howMuch(effect.strength, 'Light', 'Pouring') || 'Steady '}rain falls` : 'It begins to rain', weight: WEIGHT.move };
    case 'fog':
      return { words: opening ? `${howMuch(effect.strength, 'Thin', 'Thick') || 'White '}fog hangs over everything` : 'Fog rolls in', weight: WEIGHT.move };
    case 'beam':
      return { words: `A ${glow} beam shoots${from} ${target ? `into${target}` : 'across the scene'}`, weight: WEIGHT.story };
    case 'projectile':
      return { words: `A ${family === 'hot' ? 'burning' : 'glowing'} shot flies${from} ${target ? `and hits${target}` : 'across the scene'}`, weight: WEIGHT.story };
    case 'muzzle_flash':
      return { words: `A muzzle flash bursts${where}`, weight: WEIGHT.story };
    case 'impact_flash':
      return { words: `${family === 'hot' ? 'Orange' : 'Blue'} light and sparks burst${blow}`, weight: effect.blow ? WEIGHT.move : WEIGHT.story };
    case 'shockwave':
      return { words: `A shockwave rings out over the ground${on !== null ? ` from under ${nameOf(on)}` : effect.blow ? blow : ''}`, weight: WEIGHT.story };
    case 'dust':
      return { words: `Dust kicks up${blow} and settles`, weight: WEIGHT.detail };
    case 'aura':
      return { words: `A ${glow} aura ${opening ? 'surrounds' : 'flares up around'} ${nameOf(on ?? '')}`, weight: WEIGHT.story };
    case 'trail':
      return { words: `${nameOf(on ?? '')} leaves a ${family === 'earth' ? 'trail of dust' : `${glow} streak`} behind`, weight: WEIGHT.move };
    case 'lightning':
      return { words: `Lightning strikes${target ? `${from} to${target}` : where || ' the ground'}`, weight: WEIGHT.story };
  }
}

/** An effect that is in the picture at some moment it is there, and the time of the shot it is there in. Weather is all round the camera. */
interface SeenEffect {
  effect: LayoutEffect;
  from: number;
  to: number;
}

/**
 * Those the report has in the picture: it is the report's own walk through the shot (`shotWalk`),
 * asked no further than the first moment that sees each, so the prompt never leaves out what the
 * report says is in the clip.
 */
function seenEffects({ scene, shot, from: begins, at, evaluator }: MomentRequest['view']): SeenEffect[] {
  const effects = scene.effects ?? [];
  if (effects.length === 0) return [];
  const entities = new Map(scene.entities.map((entity) => [entity.id, entity]));
  const watch = new EffectWatch(effects, shot.duration);
  const past = sceneHosts(scene, shot, undefined, evaluator);
  const look = (t: number, ids: readonly string[]): void => {
    const { camera, entities: states } = at(t);
    const hostOf: EffectHosts = (id, when = t) => {
      if (when !== t) return past(id, when);
      const [entity, state] = [entities.get(id), states.find(({ entityId }) => entityId === id)];
      return entity && state ? { entity, position: state.position, heading: state.heading, posed: () => state } : null;
    };
    for (const id of ids) watch.look(t, { hostOf, camera: camera.position, project: (point) => projectPoint(camera, ASPECT_RATIOS[shot.aspect], point), subjects: [] }, id);
  };
  for (const t of begins > 0 ? [begins, ...shotWalk(shot.duration).filter((time) => time > begins)] : shotWalk(shot.duration)) {
    const wanted = effects.filter((effect) => !watch.hasSeen(effect.id) && effectMoment(effect, t).playing);
    if (wanted.length > 0) look(t, wanted.map(({ id }) => id));
  }
  for (const { t, effectId } of watch.missed()) if (t >= begins) look(t, [effectId]);
  return effects.flatMap((effect): SeenEffect[] => {
    const times = watch.hasSeen(effect.id) ? effectTimes(effect, shot.duration, (id) => entities.get(id)?.presence) : null;
    return times ? [{ effect, ...times }] : [];
  });
}

const partOfClip = ({ effect }: SeenEffect) => ({ kind: effect.kind, family: effectFamily(effect) });

/** What the colours of a shot's effects are, for the prompt that goes with its clip: of what the clip shows, and no more. '' where it shows none. */
export function shotEffectPromptWords(doc: LayoutDoc, shotId: string): string {
  if (!doc.scenes.some((scene) => scene.effects && scene.shots.some((shot) => shot.id === shotId))) return '';
  return effectPromptWords(seenEffects(viewLayoutShot(doc, shotId)).map(partOfClip));
}

/** The same for a film's clip: of what its cuts show. */
export const filmEffectPromptWords = (doc: LayoutDoc, film: LayoutFilm): string => allAtOnce(filmEffectPromptWordsInSteps(doc, film));

/** The same, a cut at a time: for the studio, which draws in between. */
export function* filmEffectPromptWordsInSteps(doc: LayoutDoc, film: LayoutFilm): InSteps<string> {
  if (!doc.scenes.some((scene) => scene.effects)) return '';
  const view = layoutShotViewer(doc);
  const parts: Array<ReturnType<typeof partOfClip>> = [];
  for (const { shotId, from, to } of film.cuts) {
    parts.push(...seenEffects(view(shotId, { from, to })).map(partOfClip));
    yield;
  }
  return effectPromptWords(parts);
}

export const effectMoments = {
  id: 'effects',
  momentsOf({ view, withNumbers }: MomentRequest): { moments: Moment[]; unseen?: boolean } {
    const { scene, shot, nameOf } = view;
    const end = shot.duration;
    const seen = seenEffects(view).sort((a, b) => a.from - b.from);
    const presenceOf = (id: string) => scene.entities.find((entity) => entity.id === id)?.presence;
    // A model that is shown the clip is told once what each colour in it stands for.
    const told = new Set<EffectFamily>();
    const moments: Moment[] = seen.map(({ effect: whole, from, to }) => {
      // Nothing flies at somebody who is not there.
      const target = effectReaches(whole);
      const effect = target !== null && presenceAt(presenceOf(target), (from + to) / 2) <= 0 ? { ...whole, to: undefined } : whole;
      const family = effectFamily(effect);
      const isOver = effect.kind === 'explosion' && effect.start < view.from - BURST_S;
      const { words, weight } = isOver ? AFTER_BURST : said(effect, nameOf, withNumbers, effect.start <= view.from);
      const short = isOver ? words : said(effect, nameOf, false, effect.start <= view.from).words;
      const key = withNumbers || told.has(family) ? '' : ` (${EFFECT_FAMILIES[family].word} in the clip)`;
      told.add(family);
      // What burst or struck before a cut of a film begins does not do so again in it.
      const ends = `${key}${effect.start < view.from && !OPENS.has(effect.kind) && !isOver ? ', already under way' : ''}`;
      return {
        atS: from,
        lengthS: to - from,
        who: effectFollows(effect),
        words: `${words}${ends}`,
        ...(short !== words ? { short: `${short}${ends}` } : {}),
        weight,
      };
    });
    // Whoever comes or goes: a prompt that names them from the start would have them there from the start.
    // Of those the picture has when they do: told of somebody out of it, it would bring them in.
    let away = false;
    for (const entity of scene.entities) {
      const isShown = (time: number): boolean => {
        const shown = [time, time + SHOWS_S].some((at) => view.seen(entity.id, Math.min(end, Math.max(view.from, at)))?.inFrame);
        away ||= !shown;
        return shown;
      };
      for (const span of entity.presence ?? []) {
        const [slowIn, slowOut] = [span.fadeIn >= SHOWS_S, span.fadeOut >= SHOWS_S];
        // Cut in at the first frame they are simply there; faded in from it, or still fading as a cut of a film begins, that is seen.
        if ((span.from > view.from || (slowIn && span.from + span.fadeIn - view.from >= SHOWS_S)) && span.from < end && isShown(span.from + span.fadeIn)) {
          moments.push({ atS: span.from, lengthS: Math.min(span.fadeIn, end - span.from), who: entity.id, words: `${nameOf(entity.id)} ${slowIn ? 'slowly fades into view' : 'appears'}`, weight: WEIGHT.story });
        }
        const stillThere = span.to === undefined ? 0 : Math.max(span.from, span.to - span.fadeOut - SHOWS_S);
        if (span.to !== undefined && span.to > view.from && span.to < end && presenceAt(entity.presence, span.to) === 0) {
          if (!isShown(stillThere)) continue;
          moments.push({ atS: span.to - span.fadeOut, lengthS: span.fadeOut, who: entity.id, words: `${nameOf(entity.id)} ${slowOut ? 'fades away' : 'is gone'}`, weight: WEIGHT.story });
        } else if (span.to !== undefined && slowOut && span.to >= end && end - (span.to - span.fadeOut) >= SHOWS_S && isShown(stillThere)) {
          // The most usual end of all: they fade as the shot does, or have only begun to.
          const start = span.to - span.fadeOut;
          moments.push({ atS: start, lengthS: end - start, who: entity.id, words: `${nameOf(entity.id)} ${span.to > end ? 'begins to fade away' : 'fades away'}`, weight: WEIGHT.story });
        }
      }
    }
    const unseen = away || ((scene.effects ?? []).some((effect) => effect.start < end) && seen.length === 0);
    return { moments: moments.sort((a, b) => a.atS - b.atS), ...(unseen ? { unseen } : {}) };
  },
};
