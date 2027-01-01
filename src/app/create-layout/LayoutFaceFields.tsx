'use client';

import { X } from 'lucide-react';
import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';

import { Button, Text } from '@/components/DesignSystem';
import { FACE_EXPRESSIONS, faceExpression } from '@/lib/layout-face';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { shotOf, takeOf } from '@/lib/layout-view-host';
import { useLayoutStudio, useLayoutStudioActions, useLayoutStudioStore } from '@/lib/use-layout-studio';

import { STUDIO_FIELD_WITH_BUTTON_STYLE, STUDIO_LIST_STYLE } from './layout-studio-styles';
import { StudioIconButton, StudioSelect } from './LayoutStudioFields';

const EXPRESSION_OPTIONS = FACE_EXPRESSIONS.map((expression) => ({ value: expression.id, label: expression.name }));

const seconds = (time: number): string => String(Math.round(time * 100) / 100);

/** Keys that remove what is selected in the studio. On an expression they remove the expression. */
const REMOVES: ReadonlySet<string> = new Set(['Delete', 'Backspace', 'x', 'X']);
const isRemoval = (event: KeyboardEvent<HTMLElement>): boolean => REMOVES.has(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey;

/**
 * What the face of a stand-in does: an expression set at the playhead lasts until the next. It lies
 * over the marks, so nothing here changes where they go or how they move. Somebody whose head is a
 * plain ball is given a face first (`given`), and keeps the rest.
 */
export default function LayoutFaceFields({ entityId, given }: { entityId: string; given: boolean }) {
  const store = useLayoutStudioStore();
  const { controller } = useLayoutStudioActions();
  // The stored list itself: the same array while the document is the same.
  const beats = useLayoutStudio((state) => takeOf(state)?.tracks.find((track) => track.entityId === entityId)?.layers?.face ?? null);
  const [chosen, setChosen] = useState('');
  const words = LAYOUT_STUDIO_WORDS.face;
  const box = useRef<HTMLDivElement>(null);
  /**
   * Where the focus goes once what had it is gone: to the row that took the place of the one
   * removed, or to the list to choose from. On the page a second Delete would remove the person.
   */
  const next = useRef<number | null>(null);
  /**
   * The row that has the focus, or 0 for what else is here. React tells no blur of what it takes
   * away itself, so this stays when an Undo or an agent's edit takes it, and the focus is kept here.
   */
  const at = useRef<number | null>(null);
  useEffect(() => {
    if (next.current === null && at.current !== null && !box.current?.contains(document.activeElement)) next.current = at.current;
    if (next.current === null) return;
    const rows = box.current?.querySelectorAll<HTMLElement>('[data-face-beat] > button:first-child') ?? [];
    const row = rows[Math.min(next.current, rows.length - 1)] ?? box.current?.querySelector<HTMLElement>('select, button');
    next.current = null;
    row?.focus();
  }, [beats, given]);

  const here = {
    ref: box,
    'data-layout-studio-face': true,
    className: 'flex flex-col gap-2',
    onFocus: (event: FocusEvent<HTMLElement>) => {
      const rows = [...(box.current?.querySelectorAll('[data-face-beat]') ?? [])];
      at.current = Math.max(0, rows.findIndex((row) => row.contains(event.target)));
    },
    // A window that is left tells its focused row so, which it still has: only a focus that went elsewhere is gone.
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (document.activeElement !== event.target) at.current = null;
    },
    // Here Delete is of an expression: with none in the focus it is nobody's, and never the person's.
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (!isRemoval(event)) return;
      event.stopPropagation();
      // A list to choose from is typed in.
      if (!(event.target instanceof HTMLSelectElement)) event.preventDefault();
    },
  };

  if (!given) {
    return (
      <div {...here}>
        <Button
          variant="secondary"
          onClick={() => {
            if (controller.giveFace(entityId)) next.current = 0;
          }}
        >
          {words.give}
        </Button>
        <Text variant="bodySm" className="text-[var(--ui-text-muted)]">
          {words.giveNote}
        </Text>
      </div>
    );
  }

  const remove = (index: number, time: number) => {
    // Refused (the assistant is at work), nothing goes and the focus stays where it is.
    if (controller.removeFace(entityId, time)) next.current = index;
  };
  return (
    <div {...here}>
      <div style={STUDIO_FIELD_WITH_BUTTON_STYLE}>
        <StudioSelect label={words.title} value={chosen} options={EXPRESSION_OPTIONS} placeholder={words.choose} onChange={setChosen} dataName="face" />
        <Button variant="secondary" disabled={!chosen} onClick={() => controller.setFace(entityId, chosen)}>
          {words.set}
        </Button>
      </div>
      {beats ? (
        <ul style={STUDIO_LIST_STYLE} aria-label={words.list}>
          {beats.map((beat, index) => {
            const name = faceExpression(beat.expression)?.name ?? beat.expression;
            const at = seconds(beat.time);
            return (
              <li
                key={beat.time}
                className="flex items-center justify-between gap-2"
                data-face-beat={at}
                onKeyDown={(event: KeyboardEvent<HTMLLIElement>) => {
                  if (!isRemoval(event)) return;
                  // The studio's own Delete removes the person who is selected.
                  event.preventDefault();
                  event.stopPropagation();
                  if (!event.repeat) remove(index, beat.time);
                }}
              >
                <button
                  type="button"
                  className="ui-focus-ring min-h-11 min-w-0 flex-1 truncate rounded-xl px-3 text-left text-sm"
                  aria-label={words.goTo(at, name)}
                  // The scene's other shots may be longer than this one, and its faces with them.
                  onClick={() => store.setState({ time: Math.min(beat.time, shotOf(store.getState())?.duration ?? beat.time), playing: false })}
                >
                  {words.beat(at, name)}
                </button>
                <StudioIconButton label={words.remove(at, name)} icon={X} onClick={() => remove(index, beat.time)} />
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
