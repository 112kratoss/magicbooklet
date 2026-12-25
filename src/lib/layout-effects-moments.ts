/**
 * What the effects of a shot say in a prompt: "An explosion bursts", each with its time, and who
 * appears or is gone. For the handoff's ACTION part, as a provider of moments: it is written to
 * the interface of layout-handoff-moments.ts, asks for no more than that gives, and goes at the end
 * of `LAYOUT_MOMENT_PROVIDERS`.
 */

import { ASPECT_RATIOS } from '@/vendor/blockout/engine/camera';
import type { EntityState, ShotState } from '@/vendor/blockout/engine/types';

import { presenceAt } from './layout-presence';
import type { LayoutDoc, LayoutScene, LayoutShot } from './layout-doc-limits';
import { EFFECT_FAMILIES, effectFamily, effectFollows, effectReaches, effectTimes, type EffectFamily, type EffectHosts, type EffectPart, type LayoutEffect } from './layout-effects';
import { EffectWatch, effectPromptWords } from './layout-effects-report';
import { viewLayoutShot } from './layout-handoff-view';
import { projectPoint } from './layout-shot-report';

/** The part of the handoff's request this reads. */
interface MomentRequest {
  view: {
    scene: LayoutScene;
    shot: LayoutShot;
    at(time: number): ShotState;
    stateOf(entityId: string, time: number): EntityState | undefined;
    nameOf(entityId: string): string;
  };
  withNumbers: boolean;
}
interface Moment {
  atS: number;
  lengthS: number;
  who: string | null;
  words: string;
  weight: number;
}

/** As `LAYOUT_MOMENT_WEIGHT`: what the shot is about, what moves in it, and a detail. */
const WEIGHT = { story: 100, move: 60, detail: 20 } as const;

const ON_PART: Record<EffectPart, string> = { feet: 'at the feet of', middle: 'on', head: 'at the head of', front: 'in front of' };

const howMuch = (strength: number, little: string, much: string): string => (strength < 0.35 ? `${little} ` : strength > 0.75 ? `${much} ` : '');
const metres = (size: number): string => `${Math.round(size * 10) / 10} m`;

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

/** Moments of an effect that are looked at for whether the camera sees it, as shares of the time it plays. */
const LOOKS = [0.02, 0.25, 0.5, 0.75, 0.98];

/** An effect that is in the picture at some moment it is there, and the time of the shot it is there in. Weather is all round the camera. */
interface SeenEffect {
  effect: LayoutEffect;
  from: number;
  to: number;
}

function seenEffects({ scene, shot, at, stateOf }: MomentRequest['view']): SeenEffect[] {
  const entities = new Map(scene.entities.map((entity) => [entity.id, entity]));
  const playing = (scene.effects ?? []).flatMap((effect): SeenEffect[] => {
    const times = effectTimes(effect, shot.duration, (id) => entities.get(id)?.presence);
    return times ? [{ effect, ...times }] : [];
  });
  const watch = new EffectWatch(playing.map(({ effect }) => effect), shot.duration);
  for (const { effect, from, to } of playing) {
    for (const share of LOOKS) {
      const t = from + (to - from) * share;
      const hostOf: EffectHosts = (id, then = t) => {
        const [entity, state] = [entities.get(id), stateOf(id, then)];
        return entity && state ? { entity, position: state.position, heading: state.heading, posed: () => state } : null;
      };
      const { camera } = at(t);
      watch.look(t, { hostOf, camera: camera.position, project: (point) => projectPoint(camera, ASPECT_RATIOS[shot.aspect], point), subjects: [] }, effect.id);
    }
  }
  const seen = new Set(watch.report().filter((effect) => effect.inFrameShare > 0).map((effect) => effect.id));
  return playing.filter(({ effect }) => seen.has(effect.id));
}

/** What the colours of a shot's effects are, for the prompt that goes with its clip: of what the clip shows, and no more. '' where it shows none. */
export function shotEffectPromptWords(doc: LayoutDoc, shotId: string): string {
  if (!doc.scenes.some((scene) => scene.effects && scene.shots.some((shot) => shot.id === shotId))) return '';
  return effectPromptWords(seenEffects(viewLayoutShot(doc, shotId)).map(({ effect }) => ({ kind: effect.kind, family: effectFamily(effect) })));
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
      const { words, weight } = said(effect, nameOf, withNumbers, effect.start === 0);
      const key = withNumbers || told.has(family) ? '' : ` (${EFFECT_FAMILIES[family].word} in the clip)`;
      told.add(family);
      return {
        atS: from,
        lengthS: to - from,
        who: effectFollows(effect),
        words: `${words}${key}`,
        weight,
      };
    });
    // Whoever comes or goes: a prompt that names them from the start would have them there from the start.
    for (const entity of scene.entities) {
      for (const span of entity.presence ?? []) {
        const [slowIn, slowOut] = [span.fadeIn >= 0.3, span.fadeOut >= 0.3];
        if (span.from > 0 && span.from < end) {
          moments.push({ atS: span.from, lengthS: span.fadeIn, who: entity.id, words: `${nameOf(entity.id)} ${slowIn ? 'slowly fades into view' : 'appears'}`, weight: WEIGHT.story });
        }
        if (span.to !== undefined && span.to < end && presenceAt(entity.presence, span.to) === 0) {
          moments.push({ atS: span.to - span.fadeOut, lengthS: span.fadeOut, who: entity.id, words: `${nameOf(entity.id)} ${slowOut ? 'fades away' : 'is gone'}`, weight: WEIGHT.story });
        }
      }
    }
    const unseen = (scene.effects ?? []).some((effect) => effect.start < end) && seen.length === 0;
    return { moments: moments.sort((a, b) => a.atS - b.atS), ...(unseen ? { unseen } : {}) };
  },
};
