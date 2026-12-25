'use client';

import { X } from 'lucide-react';
import { useState } from 'react';

import { Button, Text } from '@/components/DesignSystem';
import { FACE_EXPRESSIONS, faceExpression } from '@/lib/layout-face';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { takeOf } from '@/lib/layout-view-host';
import { useLayoutStudio, useLayoutStudioActions, useLayoutStudioStore } from '@/lib/use-layout-studio';

import { STUDIO_FIELD_WITH_BUTTON_STYLE, STUDIO_LIST_STYLE } from './layout-studio-styles';
import { StudioIconButton, StudioSelect } from './LayoutStudioFields';

const EXPRESSION_OPTIONS = FACE_EXPRESSIONS.map((expression) => ({ value: expression.id, label: expression.name }));

const seconds = (time: number): string => String(Math.round(time * 100) / 100);

/**
 * What the face of a stand-in that has one does: an expression set at the playhead lasts until the
 * next. It lies over the marks, so nothing here changes where they go or how they move.
 */
export default function LayoutFaceFields({ entityId }: { entityId: string }) {
  const store = useLayoutStudioStore();
  const { controller } = useLayoutStudioActions();
  // The stored list itself: the same array while the document is the same.
  const beats = useLayoutStudio((state) => takeOf(state)?.tracks.find((track) => track.entityId === entityId)?.layers?.face ?? null);
  const [chosen, setChosen] = useState('');
  const words = LAYOUT_STUDIO_WORDS.face;

  return (
    <div data-layout-studio-face className="flex flex-col gap-2">
      <div style={STUDIO_FIELD_WITH_BUTTON_STYLE}>
        <StudioSelect label={words.title} value={chosen} options={EXPRESSION_OPTIONS} placeholder={words.choose} onChange={setChosen} dataName="face" />
        <Button variant="secondary" disabled={!chosen} onClick={() => controller.setFace(entityId, chosen)}>
          {words.set}
        </Button>
      </div>
      {beats ? (
        <ul style={STUDIO_LIST_STYLE} aria-label={words.list}>
          {beats.map((beat) => {
            const name = faceExpression(beat.expression)?.name ?? beat.expression;
            const at = seconds(beat.time);
            return (
              <li key={beat.time} className="flex items-center justify-between gap-2" data-face-beat={at}>
                <button
                  type="button"
                  className="ui-focus-ring min-h-11 min-w-0 flex-1 truncate rounded-xl px-3 text-left text-sm"
                  onClick={() => store.setState({ time: beat.time, playing: false })}
                >
                  {words.beat(at, name)}
                </button>
                <StudioIconButton label={words.remove(at, name)} icon={X} onClick={() => controller.removeFace(entityId, beat.time)} />
              </li>
            );
          })}
        </ul>
      ) : (
        <Text variant="bodySm" className="text-[var(--ui-text-muted)]">
          {words.none}
        </Text>
      )}
    </div>
  );
}
