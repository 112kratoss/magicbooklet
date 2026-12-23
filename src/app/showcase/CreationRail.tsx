'use client';

import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Image as ImageIcon, Play } from 'lucide-react';

import { OptimizedPreviewImage } from '@/components/OptimizedPreviewImage';
import { railScrollLeftToShow } from '@/lib/creation-rail-scroll';
import type { ShowcaseMediaItem } from '@/lib/showcase';

import {
  creationChipLabel,
  creationItemLabel,
  MULTI_CREATION_WORDS,
  type PostMediaCreation,
} from '../../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import { sourceToolBrand } from '../../../ugc-mobile/lib/source-tool-brand/source-tool-brand';

/**
 * A multi-creation post's creations, named (owner, 2026-12-22: "the design the ui ux should be
 * great"). One control is the pager, the label and the Remix target: the rail under the media
 * names each creation by its model, the line under it says what the one in view was made with,
 * and the page's Remix names that model. So nobody has to work out which creation a button means.
 *
 * The ring slides from cell to cell rather than jumping, and reduced motion makes it an instant
 * change, as the sheet does for every transition.
 */

/** The creation of the item in view, or null where that item has none. */
export function creationInView(
  items: readonly ShowcaseMediaItem[],
  activeIndex: number,
): PostMediaCreation | null {
  return items[activeIndex]?.creation ?? null;
}

/** A model's tile: its initials on a colour picked from its name, the same every time. */
export function ModelTile({ label, size = 24 }: { label: string; size?: 20 | 24 }) {
  const brand = sourceToolBrand({ label });
  const style: CSSProperties = brand.kind === 'monogram'
    ? { backgroundColor: brand.fill, color: brand.ink }
    : {};
  return (
    <span
      aria-hidden="true"
      style={style}
      className={`inline-flex shrink-0 items-center justify-center rounded-lg text-[11px] font-bold leading-none ${
        size === 20 ? 'h-5 w-5' : 'h-6 w-6'
      } ${brand.kind === 'app' ? 'bg-[var(--ui-primary)] text-[var(--ui-primary-on)]' : ''}`}
    >
      {brand.kind === 'monogram' ? brand.letters : 'M'}
    </span>
  );
}

function RailThumb({ item }: { item: ShowcaseMediaItem }) {
  const picture = item.mediaKind === 'video' ? item.previewUrl ?? null : item.previewUrl ?? item.url;
  return (
    <span className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[var(--ui-surface-inset)] text-[var(--ui-text-muted)]">
      {picture ? (
        <OptimizedPreviewImage
          previewSrc={picture}
          fallbackSrc={item.mediaKind === 'video' ? undefined : item.url}
          alt=""
          sizes="44px"
          className="object-cover"
        />
      ) : item.mediaKind === 'video' ? (
        <Play className="h-4 w-4 fill-current" aria-hidden="true" />
      ) : (
        <ImageIcon className="h-4 w-4" aria-hidden="true" />
      )}
    </span>
  );
}

/**
 * The rail: one cell per item of the post, the one in view ringed in coral. Pressing a cell shows
 * its item, and the arrow keys move along the row. An item with no creation (one deleted since)
 * keeps its cell, named by its kind.
 */
export function CreationRail({
  items,
  activeIndex,
  onSelect,
}: {
  items: readonly ShowcaseMediaItem[];
  activeIndex: number;
  onSelect: (index: number) => void;
}) {
  const cells = useRef<Array<HTMLButtonElement | null>>([]);
  const [ring, setRing] = useState<{ left: number; width: number } | null>(null);

  // Where the cell in view sits, measured after layout: the ring is drawn there and slides to the
  // next. Measured again when the row's width changes, as a rotated phone's does.
  useLayoutEffect(() => {
    const measure = () => {
      const cell = cells.current[activeIndex];
      if (!cell) return;
      setRing((current) => (
        current && current.left === cell.offsetLeft && current.width === cell.offsetWidth
          ? current
          : { left: cell.offsetLeft, width: cell.offsetWidth }
      ));
    };
    measure();
    const cell = cells.current[activeIndex];
    // The row is moved, never the page: on a phone the cells run past the side, and the one in
    // view is brought whole into the row. The page stays where the reader has it.
    const scroller = cell?.parentElement?.parentElement;
    if (cell && scroller) {
      const left = railScrollLeftToShow({
        scrollLeft: scroller.scrollLeft,
        viewWidth: scroller.clientWidth,
        cellLeft: cell.offsetLeft,
        cellWidth: cell.offsetWidth,
      });
      if (left !== null) scroller.scrollLeft = left;
    }
    if (typeof ResizeObserver === 'undefined') return undefined;
    const row = cell?.parentElement;
    if (!row) return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [activeIndex, items.length]);

  const moveBy = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    const next = Math.min(Math.max(activeIndex + step, 0), items.length - 1);
    if (next === activeIndex) return;
    event.preventDefault();
    onSelect(next);
    cells.current[next]?.focus();
  };

  return (
    <div className="mt-3 overflow-x-auto pb-1">
      <div
        role="group"
        aria-label={MULTI_CREATION_WORDS.rail}
        data-testid="creation-rail"
        onKeyDown={moveBy}
        className="relative flex w-full gap-2"
      >
        {ring ? (
          <span
            aria-hidden="true"
            data-creation-rail-ring=""
            style={{ transform: `translateX(${ring.left}px)`, width: ring.width }}
            className="pointer-events-none absolute inset-y-0 left-0 rounded-2xl border-2 border-[var(--ui-primary)] bg-[var(--ui-primary)]/10 transition-all duration-200 ease-out motion-reduce:transition-none"
          />
        ) : null}
        {items.map((item, index) => {
          const active = index === activeIndex;
          const creation = item.creation ?? null;
          const kind = item.mediaKind === 'video' ? 'Video' : 'Image';
          const spoken = creation
            ? creationChipLabel(creation, index, items.length).spoken
            : `${kind} ${index + 1} of ${items.length}`;
          return (
            <button
              key={item.id}
              ref={(element) => { cells.current[index] = element; }}
              type="button"
              aria-pressed={active}
              aria-label={`Show ${spoken}`}
              tabIndex={active ? 0 : -1}
              onClick={() => onSelect(index)}
              className={`ui-focus-ring relative flex min-h-14 w-40 shrink-0 items-center gap-2.5 rounded-2xl border-2 p-2 text-left transition-colors duration-150 sm:w-auto sm:min-w-0 sm:flex-1 ${
                active
                  ? 'border-transparent'
                  : 'border-transparent bg-[var(--ui-surface-1)] hover:bg-[var(--ui-surface-raised)]'
              }`}
            >
              <RailThumb item={item} />
              <span className="min-w-0">
                <span className={`block truncate text-sm font-semibold ${active ? 'text-[var(--ui-text-primary)]' : 'text-[var(--ui-text-secondary)]'}`}>
                  {creation?.modelLabel ?? kind}
                </span>
                <span className="block truncate text-[11px] font-medium text-[var(--ui-text-muted)]">
                  {creation ? kind : `${index + 1} of ${items.length}`}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * What the creation in view was made with, on one line: its model's tile and name, then the
 * settings its creator chose and what the run cost ("16:9 · 1080P · 143 credits"). Figures are
 * tabular, and the caller keys the line by the creation, so a change of item fades the new words
 * in without moving anything beside it. `stacked` puts the settings on a line of their own, for a
 * column too narrow for both: wrapped, the second line would begin with the dot between them.
 */
export function CreationItemLine({ creation, stacked = false }: { creation: PostMediaCreation; stacked?: boolean }) {
  const label = creationItemLabel(creation);
  return (
    <p
      data-testid="creation-item-line"
      className="ui-enter mt-3 flex min-h-6 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm"
    >
      <span className="sr-only">{label.spoken}</span>
      <ModelTile label={label.name} />
      <span aria-hidden="true" className="font-semibold text-[var(--ui-text-primary)]">{label.name}</span>
      {label.detail ? (
        <span aria-hidden="true" className={`tabular-nums text-[var(--ui-text-muted)] ${stacked ? 'w-full' : ''}`}>
          {stacked ? label.detail : `· ${label.detail}`}
        </span>
      ) : null}
    </p>
  );
}

/**
 * The chip a feed card draws on the item in view: the model's tile and name, and where the item
 * sits in the post ("1/3"). The card gives it to the carousel's footer slot.
 */
export function CreationChip({
  creation,
  index,
  total,
}: {
  creation: PostMediaCreation;
  index: number;
  total: number;
}) {
  const label = creationChipLabel(creation, index, total);
  return (
    <span
      data-testid="creation-chip"
      className="ui-enter inline-flex min-w-0 items-center gap-1.5 rounded-full border border-white/10 bg-black/65 p-1 pr-3 text-xs font-semibold text-white backdrop-blur-md"
    >
      <span className="sr-only">{label.spoken}</span>
      <ModelTile label={label.name} size={20} />
      <span aria-hidden="true" className="truncate">{label.name}</span>
      <span aria-hidden="true" className="tabular-nums text-white/65">{label.position}</span>
    </span>
  );
}
