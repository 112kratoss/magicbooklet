'use client';

import Link from 'next/link';
import { useCallback, useMemo, useState } from 'react';
import { Check, Layers } from 'lucide-react';

import { OptimizedPreviewImage } from '@/components/OptimizedPreviewImage';

import {
  MULTI_CREATION_MAX_ITEMS,
  MULTI_CREATION_WORDS,
  multiCreationSelectionState,
} from '../../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';

/**
 * Studio's "Post together" (owner, 2026-12-22): Select turns each finished creation's tile into a
 * choice, numbered in the order it was chosen, which is the order the post shows them in; a bar
 * rises along the bottom with what is chosen and the way on to the composer. Two to five go in a
 * post (`multi-creation-post-policy`). The server checks every creation again at publish.
 */

export interface PostTogetherSelection {
  /** Selecting is on: tiles choose instead of opening. */
  active: boolean;
  /** The chosen creations, in the order chosen. */
  ids: readonly string[];
  start: () => void;
  cancel: () => void;
  toggle: (id: string) => void;
  /** Stores a whole new list of picks (`keepAvailablePicks`, once one has left the library). */
  replace: (ids: string[]) => void;
  /** 1 for the first chosen, 2 for the second…; null for a creation not chosen. */
  positionOf: (id: string) => number | null;
  /** Whether one more can be chosen. */
  canAdd: boolean;
}

export function usePostTogetherSelection(): PostTogetherSelection {
  const [active, setActive] = useState(false);
  const [ids, setIds] = useState<string[]>([]);

  const start = useCallback(() => setActive(true), []);
  const cancel = useCallback(() => {
    setActive(false);
    setIds([]);
  }, []);
  const toggle = useCallback((id: string) => {
    setIds((current) => (
      current.includes(id)
        ? current.filter((chosen) => chosen !== id)
        : current.length < MULTI_CREATION_MAX_ITEMS ? [...current, id] : current
    ));
  }, []);

  const replace = useCallback((next: string[]) => setIds(next.slice(0, MULTI_CREATION_MAX_ITEMS)), []);

  return useMemo(() => ({
    active,
    ids,
    start,
    cancel,
    toggle,
    replace,
    positionOf: (id: string) => {
      const index = ids.indexOf(id);
      return index < 0 ? null : index + 1;
    },
    canAdd: ids.length < MULTI_CREATION_MAX_ITEMS,
  }), [active, cancel, ids, replace, start, toggle]);
}

/** The switch over the creation grid: Select, or Cancel while selecting. */
export function PostTogetherToggle({ selection }: { selection: PostTogetherSelection }) {
  return (
    <button
      type="button"
      onClick={selection.active ? selection.cancel : selection.start}
      aria-pressed={selection.active}
      data-testid="post-together-toggle"
      className="ui-focus-ring inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-4 text-sm font-semibold text-zinc-100 transition hover:border-white/20 hover:bg-white/[0.08]"
    >
      {selection.active ? null : <Layers className="h-4 w-4" aria-hidden="true" />}
      {selection.active ? MULTI_CREATION_WORDS.cancel : MULTI_CREATION_WORDS.postTogether}
    </button>
  );
}

/**
 * The mark on a creation's tile while selecting: an empty ring, or the creation's number in the
 * post. A creation that cannot go in such a post is dimmed and says why; so is any other once five
 * are chosen. The whole tile chooses too (the page gives the frame the same press).
 */
export function CreationSelectMark({
  position,
  refusal,
  canAdd,
  name,
  onToggle,
}: {
  position: number | null;
  /** Why this creation cannot be chosen, or null. */
  refusal: string | null;
  canAdd: boolean;
  /** The creation as a screen reader names it. */
  name: string;
  onToggle: () => void;
}) {
  const chosen = position !== null;
  const full = !chosen && !canAdd;
  const blocked = Boolean(refusal) || full;
  const reason = refusal ?? (full ? `A post holds up to ${MULTI_CREATION_MAX_ITEMS} creations` : null);
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        if (!blocked) onToggle();
      }}
      aria-pressed={chosen}
      aria-disabled={blocked}
      aria-label={chosen ? `Take ${name} out, number ${position}` : reason ? `${name}: ${reason}` : `Choose ${name}`}
      title={reason ?? undefined}
      data-testid="creation-select-mark"
      className={`ui-focus-ring absolute right-1.5 top-1.5 z-[2] inline-flex h-11 w-11 items-center justify-center rounded-full ${blocked ? 'cursor-not-allowed' : ''}`}
    >
      {chosen ? (
        <span
          // Keyed by its number, so it pops again when an earlier one is taken out and it moves up.
          key={position}
          className="ui-enter-pop inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--ui-primary)] text-sm font-bold tabular-nums text-[var(--ui-primary-on)]"
        >
          {position}
        </span>
      ) : (
        <span
          className={`inline-flex h-7 w-7 items-center justify-center rounded-full border-2 bg-black/45 backdrop-blur-sm ${
            blocked ? 'border-white/20' : 'border-white'
          }`}
        />
      )}
    </button>
  );
}

/** The veil over a tile that cannot be chosen, with its reason, while selecting. */
export function CreationSelectVeil({ reason }: { reason: string }) {
  return (
    <span className="pointer-events-none absolute inset-0 z-[1] flex items-end bg-black/55 p-3 text-xs font-medium text-zinc-200">
      {reason}
    </span>
  );
}

/**
 * The bar along the bottom while selecting: the chosen creations as a stack, how many, and Post
 * together, which opens the composer on them in this order. It sticks to the bottom of the view
 * inside the grid's own column (so it is centred under the creations, clear of the shell's
 * sidebar), above the shell's bottom navigation, and rests under the grid once that is passed.
 */
export function PostTogetherBar({
  chosen,
  composerHref,
  onCancel,
}: {
  chosen: ReadonlyArray<{ id: string; thumbUrl: string | null }>;
  /** The composer on the chosen creations; null while fewer than two are chosen. */
  composerHref: string | null;
  onCancel: () => void;
}) {
  const state = multiCreationSelectionState(chosen.length);
  return (
    <div
      role="region"
      aria-label={MULTI_CREATION_WORDS.postTogether}
      data-testid="post-together-bar"
      className="ui-enter sticky bottom-[calc(var(--app-shell-bottom-nav-space,0px)+0.75rem)] z-40 mx-auto mt-4 flex w-full max-w-xl items-center gap-3 rounded-full border border-[var(--ui-border-default)] bg-[var(--ui-surface-raised)] py-2 pl-3 pr-2 shadow-ui-panel"
    >
      {chosen.length > 0 ? (
        // From the first medium width: on a phone the stack, the count and the two buttons ran
        // past the bar's side from four picks, and each tile already carries its number.
        <span aria-hidden="true" className="hidden shrink-0 pl-2 sm:flex">
          {chosen.map((item, index) => (
            <span
              key={item.id}
              className={`ui-enter-pop relative inline-flex h-8 w-8 items-center justify-center overflow-hidden rounded-lg border-2 border-zinc-800 bg-[var(--ui-surface-inset)] text-[var(--ui-text-muted)] ${index > 0 ? '-ml-2.5' : ''}`}
            >
              {item.thumbUrl
                ? <OptimizedPreviewImage previewSrc={item.thumbUrl} alt="" sizes="32px" className="object-cover" />
                : <Check className="h-3.5 w-3.5" />}
            </span>
          ))}
        </span>
      ) : null}
      {/* Two short lines on a phone, where one line was cut to its first words. Written with
          utilities the signed-in sheet already holds: it is within a hundred bytes of its ceiling
          (`route-style-two-sheet-order.test.ts`), and a variant of its own for each width put it over. */}
      <span aria-live="polite" className="line-clamp-2 min-w-0 flex-1 pl-2 text-[13px] font-medium leading-4 tabular-nums text-[var(--ui-text-secondary)] sm:text-sm">
        {state.hint}
      </span>
      <button
        type="button"
        onClick={onCancel}
        className="ui-focus-ring inline-flex min-h-11 shrink-0 items-center rounded-full px-3 text-sm font-semibold text-[var(--ui-text-muted)] transition hover:text-[var(--ui-text-primary)]"
      >
        {MULTI_CREATION_WORDS.cancel}
      </button>
      {state.canPost && composerHref ? (
        <Link
          href={composerHref}
          prefetch={false}
          data-testid="post-together-continue"
          className="ui-focus-ring inline-flex min-h-11 shrink-0 items-center rounded-full bg-[var(--ui-primary)] px-5 text-sm font-extrabold text-[var(--ui-primary-on)] transition hover:bg-[var(--ui-primary-strong)]"
        >
          {MULTI_CREATION_WORDS.postTogether}
        </Link>
      ) : (
        <span
          aria-disabled="true"
          className="inline-flex min-h-11 shrink-0 cursor-not-allowed items-center rounded-full bg-[var(--ui-surface-3)] px-5 text-sm font-extrabold text-[var(--ui-text-faint)]"
        >
          {MULTI_CREATION_WORDS.postTogether}
        </span>
      )}
    </div>
  );
}
