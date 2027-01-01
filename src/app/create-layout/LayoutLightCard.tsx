'use client';

import { useMemo } from 'react';

import { Button, Surface, Text } from '@/components/DesignSystem';
import { LAYOUT_LIGHTING_IDS } from '@/lib/layout-doc-limits';
import { LAYOUT_LAMPS_PER_SCENE, LAYOUT_LIGHT_SIDES, lightDirectionIsSet, sideOfHeading, sunHeadingDeg, type LayoutLamp, type LayoutLightSide } from '@/lib/layout-light';
import type { LayoutOp } from '@/lib/layout-op-schemas';
import { subjectName } from '@/lib/layout-studio-controller';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { isKitAsset, sceneOf, shotOf } from '@/lib/layout-view-host';
import { useLayoutStudio, useLayoutStudioActions } from '@/lib/use-layout-studio';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { LightingPresetId } from '@/vendor/blockout/engine/types';

import { STUDIO_PAIR_STYLE, STUDIO_SECTION_STYLE } from './layout-studio-styles';
import { StudioNumberField, StudioSectionTitle, StudioSelect } from './LayoutStudioFields';

const words = LAYOUT_STUDIO_WORDS.light;
const DEG = Math.PI / 180;

const TIMES = LAYOUT_LIGHTING_IDS.map((id) => ({ value: id, label: words.times[id] }));
const SIDES = LAYOUT_LIGHT_SIDES.map((side) => ({ value: side, label: words.sides[side] }));
const COLOURS = Object.entries(words.colours).map(([value, label]) => ({ value, label }));
const LEVELS = Object.entries(words.levels).map(([value, label]) => ({ value, label }));

/** The colour a select shows, with a colour nobody offers here (an agent's) as a choice of its own. */
const colourOptions = (colour: string) => (words.colours[colour] ? COLOURS : [{ value: colour, label: words.ownColour(colour) }, ...COLOURS]);
const levelOf = (level: number): string => Object.keys(words.levels).reduce((best, one) => (Math.abs(Number(one) - level) < Math.abs(Number(best) - level) ? one : best));

type Change = Omit<Extract<LayoutOp, { op: 'set_light' }>, 'op' | 'sceneId'>;

/**
 * The light of the scene: time of day, where the main light comes from in this shot's picture, its
 * colour, and the lamps. The clip stays evenly lit, so it says that light goes into the prompt.
 */
export default function LayoutLightCard() {
  const { controller } = useLayoutStudioActions();
  const scene = useLayoutStudio(sceneOf);
  const shot = useLayoutStudio(shotOf);
  const environment = scene?.environment;
  // The side is read in the picture as the shot begins, where a lock or a car may be turning the camera.
  const side = useMemo(
    () => (scene && shot && lightDirectionIsSet(scene.environment) ? sideOfHeading(sunHeadingDeg(scene.environment), new ShotEvaluator(scene, shot).evaluate(0).camera.pan) : null),
    [scene, shot],
  );
  if (!scene || !shot || !environment) return null;
  const lamps = environment.lamps ?? [];
  const change = (fields: Change) => controller.setLight(fields);
  const lamp = (one: LayoutLamp, fields: Partial<NonNullable<Change['lamps']>[number]>) => change({ lamps: [{ lampId: one.id, ...fields }] });
  const things = scene.entities.filter((entity) => !isKitAsset(entity.assetId)).map((entity) => ({ value: entity.id, label: subjectName(scene, entity.id) }));

  return (
    <Surface variant="panel" padding="sm" className="rounded-3xl">
      <StudioSectionTitle>{words.title}</StudioSectionTitle>
      <div style={STUDIO_SECTION_STYLE} data-layout-studio-light>
        <Text variant="bodySm">{words.about}</Text>
        <StudioSelect label={words.time} value={environment.lighting} options={TIMES} onChange={(lighting) => controller.setTimeOfDay(lighting as LightingPresetId)} dataName="light-time" />
        <StudioSelect
          label={words.from}
          value={side ?? ''}
          options={SIDES}
          placeholder={side ? undefined : words.notSet}
          onChange={(chosen) => chosen && change({ from: { shotId: shot.id, side: chosen as LayoutLightSide } })}
          dataName="light-from"
        />
        <StudioNumberField
          label={words.height}
          // Whole degrees: a new layout's light stands at 51.57, which nobody chose.
          value={Math.round(environment.sunElevation / DEG)}
          min={0}
          max={90}
          step={5}
          onCommit={(elevationDeg) => change({ elevationDeg })}
          dataName="light-height"
        />
        <StudioSelect
          label={words.colour}
          value={environment.sunColor ?? ''}
          options={colourOptions(environment.sunColor ?? '#ffffff')}
          placeholder={words.presetColour}
          onChange={(color) => change({ color: color || 'preset' })}
          dataName="light-colour"
        />
        {lamps.map((one, index) => (
          <div key={one.id} role="group" aria-label={words.lamp(index + 1)} className="flex flex-col gap-2 pt-2" data-layout-studio-lamp={one.id}>
            <Text variant="label" as="p">
              {words.lamp(index + 1)}
            </Text>
            <div style={STUDIO_PAIR_STYLE}>
              <StudioSelect label={words.colour} value={one.color} options={colourOptions(one.color)} onChange={(color) => lamp(one, { color })} dataName="lamp-colour" />
              <StudioSelect label={words.level} value={levelOf(one.level)} options={LEVELS} onChange={(level) => lamp(one, { level: Number(level) })} dataName="lamp-level" />
            </div>
            <StudioSelect label={words.on} value={one.on ?? ''} options={things} placeholder={words.onNothing} onChange={(on) => controller.putLampOn(one.id, on || null)} dataName="lamp-on" />
            <div style={STUDIO_PAIR_STYLE}>
              <StudioNumberField label={words.x} value={one.x} step={0.5} onCommit={(x) => lamp(one, { x })} dataName="lamp-x" />
              <StudioNumberField label={words.z} value={one.z} step={0.5} onCommit={(z) => lamp(one, { z })} dataName="lamp-z" />
            </div>
            <StudioNumberField label={words.y} value={one.y} min={0} step={0.5} onCommit={(y) => lamp(one, { y })} dataName="lamp-y" />
            <Button variant="ghost" onClick={() => change({ removeLamps: [one.id] })}>
              {words.removeLamp(index + 1)}
            </Button>
          </div>
        ))}
        {lamps.length < LAYOUT_LAMPS_PER_SCENE ? (
          <Button variant="secondary" onClick={() => controller.addLamp()}>
            {words.addLamp}
          </Button>
        ) : null}
      </div>
    </Surface>
  );
}
