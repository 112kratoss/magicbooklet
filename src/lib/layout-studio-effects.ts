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

/** What `lengthS` a typed length means: null, to the end, where it reaches the end of the shot. A burst is always as long as it is, and one already set to last past this shot's end (another shot of the scene is longer) keeps its own figure. */
export function lengthFrom(effect: Pick<LayoutEffect, 'kind' | 'start' | 'length'>, typed: number, shotLength: number): number | null {
  const length = Math.max(LAYOUT_LIMITS.effectLengthMinS, typed);
  const past = effect.length !== undefined && effect.start + effect.length > shotLength + 1e-6;
  return !effectKind(effect.kind).bursts && !past && effect.start + length >= shotLength - 1e-6 ? null : length;
}

/* ---------------------------------------- the times somebody is there ---------------------------------------- */

export interface PresenceFields {
  /** Seconds; 0 is from the start. */
  appears: number;
  /** Seconds; the end of the shot where they stay. */
  goes: number;
  /** Seconds they take to come; null where they are there from the start, and there is nothing to come. */
  fadeIn: number | null;
  /** Seconds they take to go; null where they stay. */
  fadeOut: number | null;
}

/** What the fields show, or null for somebody who comes and goes more than once, which they cannot say. */
export function presenceFields(spans: readonly LayoutPresenceSpan[] | undefined, shotLength: number): PresenceFields | null {
  if (!spans || spans.length === 0) return { appears: 0, goes: shotLength, fadeIn: null, fadeOut: null };
  if (spans.length > 1) return null;
  const span = spans[0]!;
  return {
    appears: span.from,
    goes: Math.min(shotLength, span.to ?? shotLength),
    fadeIn: span.from > 0 || span.fadeIn > 0 ? span.fadeIn : null,
    fadeOut: span.to !== undefined && span.to <= shotLength ? span.fadeOut : null,
  };
}

/** The least time somebody is there for, seconds: a time typed past the other end stops short of it. */
const THERE_AT_LEAST_S = 0.1;
const milli = (seconds: number): number => Math.floor((seconds + 1e-9) * 1000) / 1000;

/**
 * The operation's spans with the one field that was changed, and everything else of theirs as it
 * was, whether a field shows it or not: an end after this shot's is still the end in a longer one.
 * The fades alone are cut, to the time there is, so that no order of typing is refused for them.
 */
export function presenceSpansWith(spans: readonly LayoutPresenceSpan[] | undefined, change: Partial<Record<keyof PresenceFields, number>>, shotLength: number): { fromS?: number; toS?: number; fadeInS?: number; fadeOutS?: number }[] {
  const was: LayoutPresenceSpan = spans?.[0] ?? { from: 0, fadeIn: 0, fadeOut: 0 };
  const next = { ...was };
  if (change.appears !== undefined) next.from = Math.max(0, Math.min(change.appears, (was.to === undefined ? shotLength : Math.min(shotLength, was.to)) - THERE_AT_LEAST_S));
  if (change.goes !== undefined) {
    if (change.goes >= shotLength) delete next.to;
    else next.to = Math.max(next.from + THERE_AT_LEAST_S, change.goes);
  }
  if (change.fadeIn !== undefined) next.fadeIn = Math.max(0, change.fadeIn);
  if (change.fadeOut !== undefined) next.fadeOut = Math.max(0, change.fadeOut);
  if (next.from <= 0 && change.appears !== undefined) next.fadeIn = 0;
  if (next.to === undefined) next.fadeOut = 0;
  if (next.to !== undefined) {
    const room = next.to - next.from;
    // The one just typed gives way last.
    const first = change.fadeOut !== undefined ? 'fadeOut' : 'fadeIn';
    const other = first === 'fadeIn' ? 'fadeOut' : 'fadeIn';
    next[first] = milli(Math.min(next[first], room));
    next[other] = milli(Math.min(next[other], room - next[first]));
  }
  if (next.from <= 0 && next.to === undefined && next.fadeIn === 0) return [];
  return [
    {
      ...(next.from > 0 ? { fromS: milli(next.from) } : {}),
      ...(next.to !== undefined ? { toS: milli(next.to) } : {}),
      ...(next.fadeIn > 0 ? { fadeInS: next.fadeIn } : {}),
      ...(next.fadeOut > 0 ? { fadeOutS: next.fadeOut } : {}),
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
