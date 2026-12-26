// What the layout studio's 3D view has to build again when the document changes.
//
// Every committed edit gives the view a new document object, and a new object for every entity in
// it. Upstream's viewport compared those by identity (`existing.entity.params !== entity.params`),
// so one edit anywhere rebuilt every person that had parameters, drew every label's canvas again and
// rebuilt every mark and path. These keys compare by value instead: two entities that say the same
// thing give the same key, whichever objects hold them. Pure: no three.js, so it is tested in node.
import type { Entity, Scene, SceneEnvironment, Shot } from '@/vendor/blockout/engine/types';

import { crowdDetail, isLayoutCrowd } from './layout-crowd';

/** A value's text with object keys in one order, so two equal values never differ by key order. */
function stableText(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
  if (Array.isArray(value)) return `[${value.map(stableText).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableText(record[key])}`).join(',')}}`;
}

/**
 * An entity's built geometry depends on its asset, its parameters and its parts, and a crowd's on how
 * finely the scene's people are drawn (`scenePeople`, how many its crowds have between them). On nothing else.
 */
export function entityVisualKey(entity: Pick<Entity, 'assetId' | 'params' | 'parts'>, scenePeople = 0): string {
  return `${entity.assetId}|${stableText(entity.params ?? null)}${entity.parts ? `|${stableText(entity.parts)}` : ''}${isLayoutCrowd(entity) ? `|${crowdDetail(scenePeople)}` : ''}`;
}

/** A label's sprite depends on its words and its colour. No label and an empty label are one key. */
export function entityLabelKey(entity: Pick<Entity, 'label'>): string {
  const label = entity.label;
  return label && label.text ? `${label.text}|${label.color}` : '';
}

export function environmentKey(environment: SceneEnvironment | undefined): string {
  return stableText(environment ?? null);
}

/**
 * The floor marks and path lines of a shot: its take's tracks, its camera keys, and what of each
 * entity a path is drawn from (where it stands, which way it faces, what it is attached to, its
 * label's colour). A label's words are not part of it, so renaming a subject rebuilds no mark.
 */
export function overlayKey(scene: Scene | null, shot: Shot | null): string {
  if (!scene || !shot) return '';
  const take = scene.blocking.find((candidate) => candidate.id === shot.blockingTakeId);
  return stableText({
    // The marks alone: a face over them draws no mark and no path.
    tracks: (take?.tracks ?? []).map((track) => [track.entityId, track.marks]),
    camera: shot.camera,
    duration: shot.duration,
    entities: scene.entities.map((entity) => [
      entity.id,
      entity.transform,
      entity.label?.color ?? null,
      entity.attachedTo ?? null,
      entity.attachedLocal ?? null,
    ]),
  });
}
