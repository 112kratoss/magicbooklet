'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import clsx from 'clsx';

import { getAccentClasses, type UiAccent } from '@/components/DesignSystem';
import {
  MODEL_LIST_TITLES,
  modelListSections,
  olderVersionsLabel,
  olderVersionsOpenFor,
  type ListedModel,
  type ModelListSection,
} from '../../ugc-mobile/lib/model-list-sections/model-list-sections';
import type { ListedPrice } from '@/lib/use-quote-prices';

/** One model in a creator's model list, with the price of the run it would make. */
export type PickerModelRow = ListedModel & {
  name: string;
  /** The word beside the name ("Start here"); null draws nothing there. */
  word: string | null;
  description: string;
  /** The run's price on this model (the price on Generate, for the model in use). */
  price: ListedPrice;
  /** What the price is for: "480P · 5s". */
  summary: string | null;
  /** What the run's references become on this model; null when the run has none. */
  keeps: { words: string; keepsAll: boolean } | null;
};

function priceWords(price: ListedPrice): string {
  if (price.status === 'ready') return `${price.costCredits} ${price.costCredits === 1 ? 'credit' : 'credits'}`;
  return price.status === 'pending' ? '…' : '—';
}

function ModelRow({ row, selected, over, accent, onSelect }: {
  row: PickerModelRow;
  selected: boolean;
  /** Its run costs more than the balance. */
  over: boolean;
  accent: UiAccent;
  onSelect: () => void;
}) {
  const { price } = row;
  const { mark } = getAccentClasses(accent);
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onSelect}
      className={clsx(
        'ui-focus-ring flex w-full items-start gap-3 px-4 py-3 text-left transition-colors',
        selected ? 'bg-white/[0.06]' : 'hover:bg-white/[0.03]',
      )}
    >
      <span className="min-w-0 flex-1">
        <span className={clsx('flex flex-wrap items-baseline gap-x-2 text-sm font-bold', selected ? 'text-white' : 'text-zinc-200')}>
          <span>{row.name}</span>
          {row.word ? <>{' '}<span className={clsx('text-xs font-semibold', mark)}>{row.word}</span></> : null}
        </span>
        <span className="mt-0.5 block text-xs text-zinc-400">{row.description}</span>
        {row.keeps ? (
          <span className={clsx('mt-1.5 flex items-center gap-1 text-xs font-semibold', row.keeps.keepsAll ? 'text-emerald-300' : 'text-amber-300')}>
            {row.keeps.keepsAll ? <Check aria-hidden className="h-3.5 w-3.5 shrink-0" /> : <X aria-hidden className="h-3.5 w-3.5 shrink-0" />}
            {row.keeps.words}
          </span>
        ) : null}
        {price.status === 'refused' ? <span className="mt-1.5 block text-xs text-amber-300">{price.message}</span> : null}
      </span>
      <span className="shrink-0 text-right">
        <span className="flex items-center justify-end gap-1.5">
          {selected ? <Check aria-hidden className={clsx('h-4 w-4 shrink-0', mark)} /> : null}
          <span
            data-testid="model-row-price"
            className={clsx('text-sm font-bold tabular-nums', over ? 'text-zinc-400' : 'text-white')}
          >
            {price.status === 'pending' ? <><span aria-hidden>…</span><span className="sr-only">Pricing</span></> : priceWords(price)}
          </span>
        </span>
        {price.status === 'ready' && row.summary ? (
          <span className="mt-0.5 block text-xs tabular-nums text-zinc-500">{row.summary}</span>
        ) : null}
      </span>
    </button>
  );
}

function RowGroup({ title, children }: { title: string | null; children: ReactNode }) {
  const titleId = useId();
  if (title === null) return children;
  return (
    <div role="group" aria-labelledby={titleId}>
      <div id={titleId} className="px-4 pb-1 pt-3 text-[11px] font-bold uppercase tracking-[0.18em] text-zinc-500">{title}</div>
      {children}
    </div>
  );
}

/**
 * The rows of a creator's model list, each with the price of the run the creator would
 * make on it, the settings that price is for, and what it keeps of the run's references
 * (owner, 2026-10-28). They stand in the catalog's order under its parts, the older
 * versions folded away at the end (owner, 2026-12-25): a price arriving, or one past the
 * balance, moves none of them.
 */
export default function CreatorModelPickerRows({ label, rows, searching, selectedId, balance, accent, onSelect }: {
  /** The list's name: "Video models". */
  label: string;
  rows: readonly PickerModelRow[];
  /** The rows are a search's results: one flat list, the older versions among them. */
  searching: boolean;
  selectedId: string;
  /** What a price is read against: the balance, or a visitor's welcome credits; null dims none. */
  balance: number | null;
  /** The creator's tool accent, for the word beside a name and the mark on the model in use. */
  accent: UiAccent;
  onSelect: (id: string) => void;
}) {
  // Null until the fold is pressed: it follows the model in use, which can be on a page of the catalog still to come.
  const [olderPressed, setOlderPressed] = useState<boolean | null>(null);
  const olderListId = useId();
  const olderListRef = useRef<HTMLDivElement>(null);
  const sections: ModelListSection<PickerModelRow>[] = searching
    ? [{ part: 'all', title: null, models: [...rows] }]
    : modelListSections(rows);
  const older = sections.find((section) => section.part === 'older');
  const olderOpen = olderPressed ?? olderVersionsOpenFor(rows, selectedId);
  // The fold ends the list, so its rows open below what shows: the list goes to them.
  useEffect(() => {
    if (!olderPressed) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    olderListRef.current?.scrollIntoView?.({ block: 'nearest', behavior: still ? 'instant' : 'smooth' });
  }, [olderPressed]);
  const drawRows = (models: readonly PickerModelRow[]) => models.map((row) => (
    <ModelRow
      key={row.id}
      row={row}
      selected={row.id === selectedId}
      over={balance !== null && row.price.status === 'ready' && row.price.costCredits > balance}
      accent={accent}
      onSelect={() => onSelect(row.id)}
    />
  ));

  return (
    <>
      <div role="listbox" aria-label={label}>
        {sections.filter((section) => section !== older).map((section) => (
          <RowGroup key={section.part} title={section.title}>{drawRows(section.models)}</RowGroup>
        ))}
      </div>
      {older ? (
        <>
          <button
            type="button"
            onClick={() => setOlderPressed(!olderOpen)}
            aria-expanded={olderOpen}
            aria-controls={olderListId}
            className="ui-focus-ring flex min-h-11 w-full items-center justify-between gap-3 border-t border-white/8 px-4 py-3 text-left text-sm font-bold text-zinc-200 transition-colors hover:bg-white/[0.03]"
          >
            {olderVersionsLabel(older.models.length)}
            <ChevronDown aria-hidden className={clsx('h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-200', olderOpen && 'rotate-180')} />
          </button>
          {/* The margin keeps the fold's button in view above its first rows. */}
          <div ref={olderListRef} id={olderListId} role="listbox" aria-label={MODEL_LIST_TITLES.older} hidden={!olderOpen} className="scroll-mt-12">
            {olderOpen ? drawRows(older.models) : null}
          </div>
        </>
      ) : null}
    </>
  );
}

/** Under a priced model list, outside its options. */
export function CreatorModelPickerFoot() {
  return (
    <p className="shrink-0 border-t border-white/8 px-4 py-3 text-xs text-zinc-500">
      Each price is for the settings under it. Generate shows your run’s exact price.
    </p>
  );
}
