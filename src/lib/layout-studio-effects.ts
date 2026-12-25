// What the studio's panels need to know of effects and of the times somebody is there: names, the
// selected effect, the fields' figures, and the bars on the timeline. Pure, so each is tested
// without a page.
import type { LayoutEntity, LayoutScene } from './layout-doc-limits';
import { LAYOUT_LIMITS } from './layout-doc-limits';
import { EFFECT_FAMILIES, EFFECT_KINDS, effectFamily, effectKind, type EffectKindSpec, type LayoutEffect, type LayoutEffectKind } from './layout-effects';
import type { LayoutPresenceSpan } from './layout-presence';
import { isKitAsset, sceneOf, shotOf, type ViewportHostState } from './layout-view-host';

/** An effect in the library, and in the place tool, goes by an id shaped as an asset's: "effect.fire". */
const LIBRARY_PREFIX = 'effect.';
export const effectLibraryId = (kind: LayoutEffectKind): string => `${LIBRARY_PREFIX}${kind}`;

/** The effect a library id stands for, or null for an asset's. */
export function libraryEffect(assetId: string): (EffectKindSpec & { id: LayoutEffectKind }) | null {
  return assetId.startsWith(LIBRARY_PREFIX) ? (EFFECT_KINDS.find((kind) => effectLibraryId(kind.id) === assetId) ?? null) : null;
}

export function effectOf(state: Pick<ViewportHostState, 'doc' | 'sceneId'>, effectId: string): LayoutEffect | null {
  return sceneOf(state)?.effects?.find((effect) => effect.id === effectId) ?? null;
}

export function selectedEffect(state: Pick<ViewportHostState, 'doc' | 'sceneId' | 'selection'>): LayoutEffect | null {
  return state.selection?.kind === 'effect' ? effectOf(state, state.selection.effectId) : null;
}

/** "Fire", or "Fire 2" where the scene has more than one. */
export function effectName(scene: LayoutScene | null, effectId: string): string {
  const effect = scene?.effects?.find((candidate) => candidate.id === effectId);
  if (!effect) return effectId;
  const alike = scene!.effects!.filter((candidate) => candidate.kind === effect.kind);
  const name = effectKind(effect.kind).name;
  return alike.length > 1 ? `${name} ${alike.indexOf(effect) + 1}` : name;
}

/** What `lengthS` a typed length means: null, to the end, where it reaches the end of the shot. A burst is always as long as it is. */
export function lengthFrom(effect: Pick<LayoutEffect, 'kind' | 'start'>, typed: number, shotLength: number): number | null {
  const length = Math.max(LAYOUT_LIMITS.effectLengthMinS, typed);
  return !effectKind(effect.kind).bursts && effect.start + length >= shotLength - 1e-6 ? null : length;
}

/* ---------------------------------------- the times somebody is there ---------------------------------------- */

export interface PresenceFields {
  /** Seconds; 0 is from the start. */
  appears: number;
  /** Seconds; the end of the shot where they stay. */
  goes: number;
  fade: number;
}

/** What the three fields show, or null for somebody who comes and goes more than once, which three fields cannot say. */
export function presenceFields(spans: readonly LayoutPresenceSpan[] | undefined, shotLength: number): PresenceFields | null {
  if (!spans || spans.length === 0) return { appears: 0, goes: shotLength, fade: 0 };
  if (spans.length > 1) return null;
  const [span] = spans;
  return { appears: span!.from, goes: span!.to ?? shotLength, fade: Math.max(span!.fadeIn, span!.fadeOut) };
}

/** The operation's spans for what the fields say. The fade is cut to the room there is, so typing the times in any order is never refused for it. */
export function presenceSpansFrom(fields: PresenceFields, shotLength: number): { fromS?: number; toS?: number; fadeInS?: number; fadeOutS?: number }[] {
  const comes = fields.appears > 0;
  const goes = fields.goes < shotLength;
  if (!comes && !goes) return [];
  const room = fields.goes - fields.appears;
  const fade = Math.floor((Math.max(0, Math.min(fields.fade, room / (comes && goes ? 2 : 1))) + 1e-9) * 1000) / 1000;
  return [
    {
      ...(comes ? { fromS: fields.appears } : {}),
      ...(goes ? { toS: fields.goes } : {}),
      ...(comes && fade > 0 ? { fadeInS: fade } : {}),
      ...(goes && fade > 0 ? { fadeOutS: fade } : {}),
    },
  ];
}

/* ---------------------------------------- bars on the timeline ---------------------------------------- */

export interface TimedBar {
  key: string;
  of: { kind: 'effect'; effectId: string } | { kind: 'entity'; entityId: string };
  name: string;
  from: number;
  to: number;
  colour: string;
  /** Which row it is drawn in, from 0: bars that overlap in time are one under the other. */
  row: number;
}

const NOBODYS_COLOUR = '#8a93a3';
const subjectOf = (entity: LayoutEntity): string => entity.label?.text || entity.name;

/** Every effect of the scene, and everyone who comes or goes, as bars over the open shot. */
export function timedBars(state: Pick<ViewportHostState, 'doc' | 'sceneId' | 'shotId'>): { bars: TimedBar[]; rows: number } {
  const scene = sceneOf(state);
  const end = shotOf(state)?.duration ?? 0;
  const found: Omit<TimedBar, 'row'>[] = [];
  for (const effect of scene?.effects ?? []) {
    found.push({
      key: effect.id,
      of: { kind: 'effect', effectId: effect.id },
      name: effectName(scene, effect.id),
      from: effect.start,
      to: Math.min(end, effect.length === undefined ? end : effect.start + effect.length),
      colour: EFFECT_FAMILIES[effectFamily(effect)].colour,
    });
  }
  for (const entity of scene?.entities ?? []) {
    if (isKitAsset(entity.assetId)) continue;
    entity.presence?.forEach((span, index) => {
      found.push({
        key: `${entity.id}:${index}`,
        of: { kind: 'entity', entityId: entity.id },
        name: subjectOf(entity),
        from: span.from,
        to: Math.min(end, span.to ?? end),
        colour: entity.label?.color ?? NOBODYS_COLOUR,
      });
    });
  }
  const until: number[] = [];
  const bars = found
    // A shorter shot of the scene may be over before it begins.
    .filter((bar) => bar.from < end && bar.to > bar.from)
    .sort((a, b) => a.from - b.from || b.to - a.to)
    .map((bar): TimedBar => {
      const free = until.findIndex((time) => time <= bar.from);
      const row = free === -1 ? until.length : free;
      until[row] = bar.to;
      return { ...bar, row };
    });
  return { bars, rows: until.length };
}
