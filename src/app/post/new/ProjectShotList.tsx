'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { GripVertical, Image as ImageIcon, Play, X } from 'lucide-react';

import { ModelTile } from '@/app/showcase/CreationRail';
import { OptimizedPreviewImage } from '@/components/OptimizedPreviewImage';
import { TYPED_INPUT_PROPS } from '@/lib/typed-before-hydration';
import { useTypedBeforeHydration } from '@/lib/use-typed-before-hydration';

import { creationItemLabel } from '../../../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import {
  PROJECT_WORDS,
  SHOT_TITLE_MAX_LENGTH,
  shotFrame,
  shotName,
  shotPlaceLabel,
  type ShotFrame,
} from '../../../../ugc-mobile/lib/post-project-policy/post-project-policy';
import type { ProjectDraftShot } from '../../../../ugc-mobile/lib/post-project-policy/project-draft';

/**
 * A project's shots in its editor (owner, 2026-12-23), in play order, one to a row: its number and
 * picture, a title to write, what made it. A row is moved by its handle, which follows the hand and
 * scrolls the page at its edges, or by the arrow keys on it (Home and End for the ends); the rows it
 * passes slide out of its way. Enter in a title goes on to the next one's.
 */

/** A shot's picture in its row, whole in the shape most of the shots have. */
const PICTURE_SIZES: Record<ShotFrame, { width: number; height: number }> = {
  wide: { width: 88, height: 50 },
  tall: { width: 42, height: 56 },
  square: { width: 56, height: 56 },
};

/** A hand this close to the top of the window, or to what covers its foot, scrolls the page, faster the closer it is. */
const SCROLL_EDGE = 120;
/** The most it scrolls in a sixtieth of a second. */
const SCROLL_FASTEST = 20;
const SIXTIETH = 1000 / 60;
/** The first place and the last come to rest this clear of what covers the window there: less than what stands beside the list is away. */
const SCROLL_REST = 8;
const SLIDE: KeyframeAnimationOptions = { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' };

function slide(row: HTMLElement, from: number) {
  if (from === 0 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  row.animate?.([{ transform: `translateY(${from}px)` }, { transform: 'none' }], SLIDE);
}

/** This far past the line half-way to the next place, so that a hand resting on the line does not set the rows flicking. */
const PLACE_SLACK = 4;

/** The place in the list a row held at `top` belongs in: the one it is nearest to, its own until it is well on its way. */
export function placeOfHeldRow(rows: ReadonlyArray<{ top: number; height: number }>, held: number, top: number): number {
  const middle = top + rows[held]!.height / 2;
  const middleOf = (index: number) => rows[index]!.top + rows[index]!.height / 2;
  const halfwayAfter = (index: number) => (middleOf(index) + middleOf(index + 1)) / 2;
  let place = held;
  while (place > 0 && middle < halfwayAfter(place - 1) - PLACE_SLACK) place -= 1;
  while (place < rows.length - 1 && middle > halfwayAfter(place) + PLACE_SLACK) place += 1;
  return place;
}

type Span = { top: number; bottom: number };

/**
 * How far the page scrolls in `ms` under a hand at `y`, up being negative. A hand that took hold
 * inside an edge (`from`) scrolls from there on, not at once. The page goes on only while the end of
 * the `list` on that side is out of the part of the window nothing covers (`open`): the held shot
 * stops with its list, and a page that went on carried it away from the hand and out of the window.
 */
export function heldScroll(y: number, from: number, ms: number, list: Span, open: Span): number {
  const head = Math.min(SCROLL_EDGE, from);
  const foot = Math.max(open.bottom - SCROLL_EDGE, from);
  const into = y < head ? y - head : y > foot ? y - foot : 0;
  const by = Math.min(Math.max(into / 8, -SCROLL_FASTEST), SCROLL_FASTEST) * Math.min(ms / SIXTIETH, 3);
  return by < 0
    ? Math.max(by, Math.min(list.top - open.top - SCROLL_REST, 0))
    : Math.min(by, Math.max(list.bottom - open.bottom + SCROLL_REST, 0));
}

/** A shot's title, drawn by the server where the editor opens on shots: one typed before the page's script ran is kept. */
function ShotTitleField({ value, label, disabled, onChange, onEnter }: {
  value: string;
  label: string;
  disabled: boolean;
  onChange: (title: string) => void;
  onEnter: () => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  useTypedBeforeHydration(inputRef, { drawn: value, enabled: true, onTyped: onChange });
  return (
    <input
      ref={inputRef}
      {...TYPED_INPUT_PROPS}
      value={value}
      maxLength={SHOT_TITLE_MAX_LENGTH}
      disabled={disabled}
      placeholder={PROJECT_WORDS.shotTitlePlaceholder}
      aria-label={label}
      data-shot-title=""
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        onEnter();
      }}
      className="ui-focus-ring w-full min-w-0 rounded-lg bg-transparent px-2 py-1.5 text-sm font-semibold text-[var(--ui-text-primary)] transition placeholder:text-[var(--ui-text-faint)] hover:bg-white/[0.04]"
    />
  );
}

type Held = {
  key: string;
  /** The finger or the mouse that holds it: another finger scrolls the page meanwhile. */
  pointerId: number;
  /** Where it was taken from, for Escape. */
  from: number;
  /** The hand: how far down the row it holds, where in the window it took hold, and where it is. */
  grip: number;
  startY: number;
  y: number;
  frame: number;
};

export default function ProjectShotList({ shots, disabled, footRef, reveal = null, onMove, onTitle, onRemove }: {
  shots: readonly ProjectDraftShot[];
  disabled: boolean;
  /** What covers the foot of the window: the editor's save bar. */
  footRef?: RefObject<HTMLElement | null>;
  /** The key of a shot just added, brought into view: a long list ends far below its Add button. */
  reveal?: string | null;
  /** Named by its key: a hand moves on before the last move is drawn, and the same move twice is one. */
  onMove: (key: string, to: number) => void;
  onTitle: (key: string, title: string) => void;
  onRemove: (key: string) => void;
}) {
  const pictureSize = PICTURE_SIZES[shotFrame(shots)];
  const listRef = useRef<HTMLOListElement | null>(null);
  const heldRef = useRef<Held | null>(null);
  const [heldKey, setHeldKey] = useState<string | null>(null);
  const [announced, setAnnounced] = useState('');
  // Where each row stood before a move, and the button that has the focus once the list is drawn again.
  const beforeRef = useRef<Map<string, number> | null>(null);
  const focusRef = useRef<{ key: string; button: 'handle' | 'remove' } | null>(null);

  const rowsOf = useCallback(() => Array.from(listRef.current?.children ?? []) as HTMLElement[], []);
  const move = useCallback((key: string, to: number) => {
    beforeRef.current = new Map(rowsOf().map((row) => [row.dataset.shotRow ?? '', row.offsetTop]));
    onMove(key, to);
  }, [onMove, rowsOf]);

  /** Puts the held row under the hand, and moves it on in the list once it has passed another. */
  const follow = useCallback(() => {
    const held = heldRef.current;
    const list = listRef.current;
    if (!held || !list) return;
    const rows = rowsOf();
    const index = rows.findIndex((row) => row.dataset.shotRow === held.key);
    const row = rows[index];
    if (!row) return;
    const lowest = list.offsetHeight - row.offsetHeight;
    const top = Math.min(Math.max(held.y - list.getBoundingClientRect().top - held.grip, 0), lowest);
    row.style.transform = `translateY(${top - row.offsetTop}px)`;
    const place = placeOfHeldRow(rows.map(({ offsetTop, offsetHeight }) => ({ top: offsetTop, height: offsetHeight })), index, top);
    if (place !== index) move(held.key, place);
  }, [move, rowsOf]);

  useLayoutEffect(() => {
    const before = beforeRef.current;
    beforeRef.current = null;
    if (before) {
      for (const row of rowsOf()) {
        const key = row.dataset.shotRow ?? '';
        if (key !== heldRef.current?.key) slide(row, (before.get(key) ?? row.offsetTop) - row.offsetTop);
      }
    }
    follow();
    // An element that is moved in the page loses the focus, and one that is taken out drops it.
    const focused = focusRef.current;
    focusRef.current = null;
    if (focused) {
      listRef.current?.querySelector<HTMLElement>(`[data-shot-row="${focused.key}"] [data-shot-${focused.button}]`)?.focus({ preventScroll: true });
    }
  }, [follow, rowsOf, shots]);

  useEffect(() => {
    const row = reveal ? rowsOf().find((candidate) => candidate.dataset.shotRow === reveal) : null;
    if (!row) return;
    const { top, bottom } = row.getBoundingClientRect();
    if (top > SCROLL_EDGE && bottom < window.innerHeight - SCROLL_EDGE) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    row.scrollIntoView({ block: 'center', behavior: still ? 'instant' : 'smooth' });
  }, [reveal, rowsOf]);

  // The hand is heard on the window: the held row's own element is moved in the page as it goes,
  // and a pointer it had captured would be let go of there.
  useEffect(() => {
    if (heldKey === null) return undefined;
    let last = window.performance.now();
    const scroll = (now: number) => {
      const held = heldRef.current;
      const list = listRef.current;
      if (!held || !list) return;
      const by = heldScroll(held.y, held.startY, now - last, list.getBoundingClientRect(), {
        top: document.querySelector('.app-shell-header')?.getBoundingClientRect().bottom ?? 0,
        bottom: footRef?.current?.getBoundingClientRect().top ?? window.innerHeight,
      });
      if (by !== 0) {
        window.scrollBy({ top: by, behavior: 'instant' });
        follow();
      }
      last = now;
      held.frame = window.requestAnimationFrame(scroll);
    };
    const letGo = () => {
      const held = heldRef.current;
      heldRef.current = null;
      if (held) window.cancelAnimationFrame(held.frame);
      const rows = rowsOf();
      const row = rows.find((candidate) => candidate.dataset.shotRow === heldKey);
      if (row) {
        const from = Number(/translateY\((-?[\d.]+)px\)/.exec(row.style.transform)?.[1] ?? 0);
        row.style.transform = '';
        slide(row, from);
        setAnnounced(shotPlaceLabel(rows.indexOf(row), rows.length));
      }
      setHeldKey(null);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerId !== heldRef.current?.pointerId) return;
      heldRef.current.y = event.clientY;
      follow();
    };
    const onPointerGone = (event: PointerEvent) => {
      if (event.pointerId === heldRef.current?.pointerId) letGo();
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || !heldRef.current) return;
      event.preventDefault();
      const { key, from } = heldRef.current;
      letGo();
      move(key, from);
    };
    if (heldRef.current) heldRef.current.frame = window.requestAnimationFrame(scroll);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerGone);
    window.addEventListener('pointercancel', onPointerGone);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      const frame = heldRef.current?.frame;
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerGone);
      window.removeEventListener('pointercancel', onPointerGone);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [follow, footRef, heldKey, move, rowsOf]);

  const take = (event: ReactPointerEvent<HTMLElement>, key: string, index: number) => {
    if (disabled || heldRef.current || event.button !== 0 || shots.length < 2) return;
    const row = event.currentTarget.closest<HTMLElement>('[data-shot-row]');
    if (!row) return;
    heldRef.current = {
      key,
      pointerId: event.pointerId,
      from: index,
      grip: event.clientY - row.getBoundingClientRect().top,
      startY: event.clientY,
      y: event.clientY,
      frame: 0,
    };
    setHeldKey(key);
  };

  const onHandleKey = (event: KeyboardEvent, key: string, index: number) => {
    const last = shots.length - 1;
    const places: Record<string, number> = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: last };
    if (!(event.key in places) || event.altKey || event.ctrlKey || event.metaKey || disabled) return;
    event.preventDefault();
    const to = Math.min(Math.max(places[event.key]!, 0), last);
    if (to === index) return;
    focusRef.current = { key, button: 'handle' };
    move(key, to);
    setAnnounced(shotPlaceLabel(to, shots.length));
  };

  const takeOut = (key: string, index: number) => {
    const next = shots[index + 1] ?? shots[index - 1];
    focusRef.current = next ? { key: next.key, button: 'remove' } : null;
    onRemove(key);
  };

  return (
    <>
      <ol ref={listRef} data-testid="project-shot-list" className="relative mt-3 grid grid-cols-1 gap-2">
        {shots.map((shot, index) => {
          const label = shot.creation ? creationItemLabel(shot.creation) : null;
          const name = shotName(shot.title, index);
          return (
            <li
              key={shot.key}
              data-shot-row={shot.key}
              className={`relative flex items-center gap-2 rounded-2xl border bg-[var(--ui-surface-1)] py-2 pr-1 transition-colors duration-150 ${
                heldKey === shot.key ? 'z-50 border-[var(--ui-primary)] shadow-ui-panel' : 'border-[var(--ui-border-subtle)]'
              }`}
            >
              <button
                type="button"
                data-shot-handle=""
                disabled={disabled}
                aria-label={`Move ${name}`}
                title="Drag to move, or use the arrow keys"
                onPointerDown={(event) => take(event, shot.key, index)}
                onKeyDown={(event) => onHandleKey(event, shot.key, index)}
                className="ui-focus-ring inline-flex h-14 w-9 shrink-0 cursor-grab touch-none select-none flex-col items-center justify-center gap-1 rounded-xl text-[var(--ui-text-muted)] transition hover:text-[var(--ui-text-primary)] active:cursor-grabbing"
              >
                <span aria-hidden="true" className="text-xs font-bold tabular-nums">{index + 1}</span>
                <GripVertical className="h-4 w-4" aria-hidden="true" />
              </button>
              <span
                style={pictureSize}
                className="relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--ui-surface-inset)] text-[var(--ui-text-muted)]"
              >
                {shot.previewUrl ? (
                  <OptimizedPreviewImage previewSrc={shot.previewUrl} alt="" sizes={`${pictureSize.width}px`} className="object-cover" />
                ) : shot.mediaKind === 'video' ? (
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                ) : (
                  <ImageIcon className="h-4 w-4" aria-hidden="true" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <ShotTitleField
                  value={shot.title}
                  label={`Title of ${shotPlaceLabel(index, shots.length).toLowerCase()}`}
                  disabled={disabled}
                  onChange={(title) => onTitle(shot.key, title)}
                  onEnter={() => listRef.current?.querySelectorAll<HTMLInputElement>('[data-shot-title]')[index + 1]?.focus()}
                />
                <p className="flex min-w-0 items-center gap-1.5 px-2 text-xs text-[var(--ui-text-muted)]">
                  {label ? (
                    <>
                      <ModelTile label={label.name} size={20} />
                      <span className="truncate tabular-nums">{label.text}</span>
                    </>
                  ) : shot.isDeleted ? PROJECT_WORDS.deletedShot : null}
                </p>
              </div>
              <button
                type="button"
                data-shot-remove=""
                onClick={() => takeOut(shot.key, index)}
                disabled={disabled}
                aria-label={`Remove ${name}`}
                title={PROJECT_WORDS.removeShot}
                className="ui-focus-ring inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--ui-text-muted)] transition hover:bg-[var(--ui-surface-3)] hover:text-[var(--ui-text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ol>
      <p aria-live="polite" className="sr-only">{announced}</p>
    </>
  );
}
