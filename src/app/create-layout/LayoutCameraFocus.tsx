'use client';

import { useId } from 'react';

import { Button, Text } from '@/components/DesignSystem';
import type { LayoutOpOf } from '@/lib/layout-op-schemas';
import { subjectName } from '@/lib/layout-studio-controller';
import { snapToFrame } from '@/lib/layout-studio-timeline-math';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { useLayoutStudio, useLayoutStudioActions, useLayoutStudioStore } from '@/lib/use-layout-studio';
import { isKitAsset, sceneOf, selectionSubjectIds, shotOf } from '@/lib/layout-view-host';

import { STUDIO_SECTION_STYLE } from './layout-studio-styles';

const words = LAYOUT_STUDIO_WORDS.focus;

type PullInput = LayoutOpOf<'set_focus'>['pulls'][number];

/** Who the shot is focused on: the one selected, from the playhead on, and each change of it so far. */
export default function LayoutCameraFocus() {
  const store = useLayoutStudioStore();
  const { controller } = useLayoutStudioActions();
  const addId = useId();
  const focus = useLayoutStudio((state) => shotOf(state)?.camera.focus);
  const scene = useLayoutStudio(sceneOf);
  // As the frame above does: the one selected, else the first with a name.
  const chosenId = useLayoutStudio((state) => {
    const subjects = (sceneOf(state)?.entities ?? []).filter((entity) => !isKitAsset(entity.assetId));
    const selected = selectionSubjectIds(state.selection).find((id) => subjects.some((entity) => entity.id === id));
    return selected ?? (subjects.find((entity) => entity.label) ?? subjects[0])?.id ?? null;
  });
  const pulls: PullInput[] = (focus ?? []).map((pull) => ({ atS: pull.time, on: pull.entityId, overS: pull.duration }));
  const send = (label: string, next: PullInput[]) => {
    const open = shotOf(store.getState());
    if (open) controller.commit(label, [{ op: 'set_focus', shotId: open.id, pulls: next }]);
  };

  return (
    <div style={{ ...STUDIO_SECTION_STYLE, padding: 0 }} data-layout-studio-focus={pulls.length}>
      {chosenId ? (
        <Button
          id={addId}
          variant="secondary"
          onClick={() => {
            const state = store.getState();
            const open = shotOf(state);
            if (!open) return;
            const atS = snapToFrame(state.time, open.fps, open.duration);
            send(words.added(subjectName(scene, chosenId)), [...pulls.filter((pull) => Math.abs(pull.atS - atS) > 1e-6), { atS, on: chosenId }]);
          }}
        >
          {words.add(subjectName(scene, chosenId))}
        </Button>
      ) : null}
      {pulls.map((pull, index) => (
        <div key={index} role="group" aria-label={words.one(index + 1)}>
          <Text variant="bodySm">{words.line(subjectName(scene, pull.on), Math.round(pull.atS * 100) / 100)}</Text>
          <Button
            variant="ghost"
            onClick={() => {
              // As a shake's: the last row takes its button with it.
              if (index === pulls.length - 1) document.getElementById(addId)?.focus();
              send(words.removed, pulls.filter((_, at) => at !== index));
            }}
          >
            {words.remove}
          </Button>
        </div>
      ))}
      {pulls.length > 0 ? <Text variant="bodySm">{words.note}</Text> : null}
    </div>
  );
}
