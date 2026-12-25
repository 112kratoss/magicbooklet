'use client';

import { useMemo } from 'react';

import { Button, Text } from '@/components/DesignSystem';
import { LAYOUT_LIMITS } from '@/lib/layout-doc-limits';
import { EFFECT_PARTS, effectFamilies, effectFamily, effectFollows, effectKind, effectReaches, type EffectFamily, type EffectPart, type LayoutEffect } from '@/lib/layout-effects';
import { landedBlows } from '@/lib/layout-effects-blows';
import { subjectName } from '@/lib/layout-studio-controller';
import { effectName, lengthFrom } from '@/lib/layout-studio-effects';
import { shotDuration } from '@/lib/layout-studio-store';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { useLayoutStudio, useLayoutStudioActions } from '@/lib/use-layout-studio';
import { isKitAsset, sceneOf } from '@/lib/layout-view-host';

import { STUDIO_PAIR_STYLE } from './layout-studio-styles';
import { StudioNumberField, StudioSelect, StudioSlider } from './LayoutStudioFields';

const PART_OPTIONS = EFFECT_PARTS.map((part) => ({ value: part, label: LAYOUT_STUDIO_WORDS.effect.parts[part] }));

/** The choice of a place in a list of people: no id of a layout holds a space. */
const A_PLACE = 'a place';

/** The one selected effect, as fields: when it is, how much of it, and where or on whom. */
export default function LayoutEffectInspector({ effect }: { effect: LayoutEffect }) {
  const { controller } = useLayoutStudioActions();
  const scene = useLayoutStudio(sceneOf);
  const duration = useLayoutStudio(shotDuration);
  const words = LAYOUT_STUDIO_WORDS.effect;
  const common = LAYOUT_STUDIO_WORDS.inspector;
  const id = effect.id;
  const kind = effectKind(effect.kind);
  const host = effectFollows(effect);
  const own = effect.at && !('entityId' in effect.at) ? effect.at : null;
  const target = effectReaches(effect);
  const toPlace = effect.to && !('entityId' in effect.to) ? effect.to : null;
  const families = effectFamilies(effect.kind);
  const blows = useMemo(() => (scene ? landedBlows(scene).map((blow) => ({ ...blow, key: `${blow.by}|${blow.atS}` })) : []), [scene]);
  const percent = Math.round(effect.strength * 100);
  const subjects = (scene?.entities ?? []).filter((entity) => !isKitAsset(entity.assetId)).map((entity) => ({ value: entity.id, label: subjectName(scene, entity.id) }));

  return (
    <>
      <Text variant="label">{effectName(scene, id)}</Text>
      <StudioNumberField
        label={words.starts}
        value={effect.start}
        min={0}
        max={duration}
        step={0.1}
        onCommit={(startS) => controller.updateEffect(id, { startS: Math.max(0, startS) })}
        dataName="effect-start"
      />
      <StudioNumberField
        label={words.lasts}
        value={effect.length ?? Math.max(0, duration - effect.start)}
        min={LAYOUT_LIMITS.effectLengthMinS}
        step={0.1}
        onCommit={(typed) => controller.updateEffect(id, { lengthS: lengthFrom(effect, typed, duration) })}
        dataName="effect-length"
      />
      {effect.length === undefined ? <Text variant="bodySm">{words.untilEnd}</Text> : null}
      <StudioSlider
        label={words.strength}
        value={percent}
        min={0}
        max={100}
        valueText={words.strengthValue(percent)}
        onChange={(value) => controller.updateEffect(id, { strength: value / 100 }, true)}
        dataName="effect-strength"
      />
      {kind.sizeIs ? (
        <StudioNumberField
          label={words[kind.sizeIs]}
          value={effect.size ?? kind.size}
          min={LAYOUT_LIMITS.effectSizeMinM}
          max={LAYOUT_LIMITS.effectSizeMaxM}
          step={0.1}
          onCommit={(sizeM) => controller.updateEffect(id, { sizeM })}
          dataName="effect-size"
        />
      ) : null}
      {kind.weather ? (
        <Text variant="bodySm">{words.weather}</Text>
      ) : (
        <StudioSelect
          label={words.follows}
          value={host ?? ''}
          // Nothing goes from somebody to themself.
          options={subjects.filter((subject) => subject.value !== target)}
          placeholder={kind.onSomebody ? undefined : words.ownPlace}
          onChange={(entityId) => controller.updateEffect(id, { at: entityId ? { entityId } : null })}
          dataName="effect-follows"
        />
      )}
      {host !== null && effect.at && 'part' in effect.at ? (
        <StudioSelect
          label={words.part}
          value={effect.at.part}
          options={PART_OPTIONS}
          onChange={(part) => controller.updateEffect(id, { at: { entityId: host, part: part as EffectPart } })}
          dataName="effect-part"
        />
      ) : null}
      {own ? (
        <>
          <StudioNumberField label={common.x} value={own.x} step={0.1} onCommit={(x) => controller.updateEffect(id, { at: { x } })} dataName="effect-x" />
          <StudioNumberField label={common.z} value={own.z} step={0.1} onCommit={(z) => controller.updateEffect(id, { at: { z } })} dataName="effect-z" />
          <StudioNumberField label={common.y} value={own.y} min={0} step={0.1} onCommit={(y) => controller.updateEffect(id, { at: { y } })} dataName="effect-y" />
        </>
      ) : null}
      {kind.to ? (
        <StudioSelect
          label={words.goesTo}
          value={target ?? (toPlace ? A_PLACE : '')}
          options={[...subjects.filter((subject) => subject.value !== host), { value: A_PLACE, label: words.aPlace }]}
          placeholder={kind.to === 'may' ? words.nowhere : undefined}
          onChange={(to) => controller.updateEffect(id, { to: to === '' ? null : to === A_PLACE ? {} : { entityId: to } })}
          dataName="effect-to"
        />
      ) : null}
      {toPlace ? (
        <>
          <StudioNumberField label={words.toX} value={toPlace.x} step={0.1} onCommit={(x) => controller.updateEffect(id, { to: { x } })} dataName="effect-to-x" />
          <StudioNumberField label={words.toZ} value={toPlace.z} step={0.1} onCommit={(z) => controller.updateEffect(id, { to: { z } })} dataName="effect-to-z" />
          <StudioNumberField label={words.toY} value={toPlace.y} min={0} step={0.1} onCommit={(y) => controller.updateEffect(id, { to: { y } })} dataName="effect-to-y" />
        </>
      ) : null}
      {blows.length > 0 && !kind.weather && !kind.onSomebody && kind.to !== 'must' ? (
        <StudioSelect
          label={words.onBlow}
          value={effect.blow ? (blows.find((blow) => blow.by === effect.blow!.by && Math.abs(blow.atS - effect.start) < 0.05)?.key ?? '') : ''}
          options={blows.map((blow) => ({ value: blow.key, label: words.blow(subjectName(scene, blow.by), subjectName(scene, blow.on), String(Math.round(blow.atS * 100) / 100)) }))}
          placeholder={words.chooseBlow}
          onChange={(key) => {
            const blow = blows.find((candidate) => candidate.key === key);
            if (blow) controller.updateEffect(id, { onBlow: { by: blow.by, atS: blow.atS } });
          }}
          dataName="effect-blow"
        />
      ) : null}
      {families.length > 1 ? (
        <StudioSelect
          label={words.colour}
          value={effectFamily(effect)}
          options={families.map((family) => ({ value: family, label: words.families[family] }))}
          onChange={(family) => controller.updateEffect(id, { family: family as EffectFamily })}
          dataName="effect-family"
        />
      ) : null}
      <div style={STUDIO_PAIR_STYLE}>
        <Button variant="secondary" onClick={() => controller.duplicateSelected()}>
          {common.duplicate}
        </Button>
        <Button variant="ghost" onClick={() => controller.removeSelected()}>
          {common.remove}
        </Button>
      </div>
    </>
  );
}
