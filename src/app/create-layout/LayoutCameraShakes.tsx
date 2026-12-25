'use client';

import { useId, useMemo } from 'react';

import { Button, Text } from '@/components/DesignSystem';
import type { LayoutShakeFeel } from '@/lib/layout-doc-limits';
import { feltShakes } from '@/lib/layout-felt-shakes';
import type { LayoutOpOf } from '@/lib/layout-op-schemas';
import { snapToFrame } from '@/lib/layout-studio-timeline-math';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { useLayoutStudio, useLayoutStudioActions, useLayoutStudioStore } from '@/lib/use-layout-studio';
import { sceneOf, shotOf } from '@/lib/layout-view-host';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';

import { STUDIO_PAIR_STYLE, STUDIO_SECTION_STYLE } from './layout-studio-styles';
import { StudioNumberField, StudioSelect } from './LayoutStudioFields';

const words = LAYOUT_STUDIO_WORDS.shakes;

type ShakeInput = NonNullable<LayoutOpOf<'set_camera_shakes'>['shakes']>[number];

/** The shakes the panel offers, by name. One of another strength, from an agent, is shown as the nearest. */
const KINDS: Record<keyof typeof words.kinds, { feel: LayoutShakeFeel; strength: number; durationS: number }> = {
  light: { feel: 'hit', strength: 0.3, durationS: 0.3 },
  hard: { feel: 'hit', strength: 0.7, durationS: 0.5 },
  violent: { feel: 'hit', strength: 1, durationS: 0.8 },
  rumble: { feel: 'rumble', strength: 0.6, durationS: 1.5 },
};
const names = Object.keys(KINDS) as (keyof typeof KINDS)[];
const kindOf = (shake: { feel: LayoutShakeFeel; strength: number }) =>
  names.filter((name) => KINDS[name].feel === shake.feel).reduce((best, name) => (Math.abs(KINDS[name].strength - shake.strength) < Math.abs(KINDS[best].strength - shake.strength) ? name : best));

/**
 * The moments the shot's camera is shaken: one more at the playhead, and each one's time and kind.
 * What is heavy in the scene shakes it by itself: that is said here, with the press that stops it.
 */
export default function LayoutCameraShakes() {
  const store = useLayoutStudioStore();
  const { controller } = useLayoutStudioActions();
  const addId = useId();
  const shot = useLayoutStudio(shotOf);
  const scene = useLayoutStudio(sceneOf);
  const shakes = shot?.camera.shakes;
  const duration = shot?.duration ?? 0;
  const stilled = shakes?.length === 0;
  const byEffects = useMemo(
    () => {
      if (!scene || !shot) return [];
      // Those the camera is near enough to feel, as the report and the prompt have them.
      const free = { ...shot, camera: { ...shot.camera, shakes: undefined } };
      const evaluator = new ShotEvaluator(scene, free);
      return feltShakes(scene, free, (time) => evaluator.evaluate(time, false)).flatMap(({ by, time }) => (by ? [Number(time.toFixed(2))] : []));
    },
    [scene, shot],
  );
  const inputs: ShakeInput[] = (shakes ?? []).map((shake) => ({ atS: shake.time, durationS: shake.duration, strength: shake.strength, feel: shake.feel }));
  const send = (label: string, next: ShakeInput[] | null) => {
    const open = shotOf(store.getState());
    if (open) controller.commit(label, [{ op: 'set_camera_shakes', shotId: open.id, shakes: next }]);
  };
  const change = (index: number, what: Partial<ShakeInput>) => send(words.changed, inputs.map((shake, at) => (at === index ? { ...shake, ...what } : shake)));

  return (
    <div style={{ ...STUDIO_SECTION_STYLE, padding: 0 }} data-layout-studio-shakes={inputs.length}>
      <Button
        id={addId}
        variant="secondary"
        onClick={() => {
          const state = store.getState();
          const open = shotOf(state);
          if (open) send(words.added, [...inputs, { atS: snapToFrame(state.time, open.fps, open.duration), ...KINDS.hard }]);
        }}
      >
        {words.add}
      </Button>
      {inputs.map((shake, index) => (
        // By its place: keyed by its time, a new time drew a new row and the focus fell off the old one.
        <div key={index} role="group" aria-label={words.one(index + 1)}>
          <div style={STUDIO_PAIR_STYLE}>
            <StudioNumberField label={words.at} value={shake.atS} min={0} max={duration} step={0.1} onCommit={(atS) => change(index, { atS })} dataName={`shake-at-${index + 1}`} />
            <StudioSelect
              label={words.kind}
              value={kindOf({ feel: shake.feel ?? 'hit', strength: shake.strength ?? 0.5 })}
              options={names.map((name) => ({ value: name, label: words.kinds[name] }))}
              onChange={(name) => change(index, KINDS[name as keyof typeof KINDS])}
              dataName={`shake-kind-${index + 1}`}
            />
          </div>
          <Button
            variant="ghost"
            onClick={() => {
              // The last row takes its button with it; any other leaves the next one's in its place.
              if (index === inputs.length - 1) document.getElementById(addId)?.focus();
              // With the last of them gone the camera is as it was before the first: an effect may still shake it.
              send(words.removed, inputs.length > 1 ? inputs.filter((_, at) => at !== index) : null);
            }}
          >
            {words.remove}
          </Button>
        </div>
      ))}
      {byEffects.length > 0 ? (
        <div data-layout-studio-shakes-by-effects={stilled ? 'off' : 'on'}>
          <Text variant="bodySm">{stilled ? words.stilled : words.byEffects([...new Set(byEffects)])}</Text>
          {/* Of a camera with shakes of its own they are not stopped alone: an empty list stops them all. */}
          {inputs.length === 0 ? (
            <Button variant="ghost" onClick={() => send(stilled ? words.letWord : words.stillWord, stilled ? null : [])}>
              {stilled ? words.let : words.still}
            </Button>
          ) : null}
        </div>
      ) : null}
      {inputs.length > 0 ? <Text variant="bodySm">{words.note}</Text> : null}
    </div>
  );
}
