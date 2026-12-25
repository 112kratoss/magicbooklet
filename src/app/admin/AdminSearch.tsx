'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import clsx from 'clsx';

import type { AdminSearchAnswer, AdminSearchHit } from '@/lib/admin-search-service';
import { readJsonResponse } from '@/lib/read-json-response';

const GROUPS: Array<{ key: keyof AdminSearchAnswer; label: string }> = [
  { key: 'people', label: 'People' },
  { key: 'posts', label: 'Posts' },
  { key: 'generations', label: 'Generations' },
];

const MIN_LETTERS = 2;
const TYPING_PAUSE_MS = 250;
const LIST_ID = 'admin-search-results';

type Answer = { term: string; hits: AdminSearchAnswer | null; error: string | null };

/** Every result, in the order the list draws them. */
function allHits(hits: AdminSearchAnswer): AdminSearchHit[] {
  return GROUPS.flatMap((group) => hits[group.key]);
}

function optionId(hit: AdminSearchHit): string {
  return `admin-search-${hit.id}`;
}

function SearchDialog({ onClosed }: { onClosed: () => void }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [term, setTerm] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState(0);
  /** Enter was pressed on these words before their answer came: it opens the first result when it does. */
  const enterWaits = useRef(false);
  const wanted = term.trim();
  const asks = wanted.length >= MIN_LETTERS;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }, []);

  function close() {
    const dialog = dialogRef.current;
    if (dialog?.open && typeof dialog.close === 'function') dialog.close();
    else onClosed();
  }

  function open(hit: AdminSearchHit) {
    close();
    router.push(hit.href);
  }

  const takeAnswer = useEffectEvent((next: Answer) => {
    setAnswer(next);
    setSelected(0);
    const [first] = next.hits ? allHits(next.hits) : [];
    if (enterWaits.current && first) open(first);
    enterWaits.current = false;
  });

  useEffect(() => {
    if (!asks) return undefined;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/admin/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ term: wanted }),
          signal: controller.signal,
        });
        const body = await readJsonResponse<AdminSearchAnswer & { error?: string }>(response);
        if (controller.signal.aborted) return;
        const read = response.ok && Array.isArray(body.people);
        takeAnswer({ term: wanted, hits: read ? body : null, error: read ? null : body.error ?? 'Search failed. Try again.' });
      } catch {
        if (!controller.signal.aborted) {
          takeAnswer({ term: wanted, hits: null, error: 'Search failed. Check your connection.' });
        }
      }
    }, TYPING_PAUSE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [asks, wanted, attempt]);

  // The last answer stays up while the next is on its way, but Enter waits for
  // the one that is for these words.
  const waiting = asks && answer?.term !== wanted;
  const hits = asks ? answer?.hits ?? null : null;
  const flat = hits ? allHits(hits) : [];
  const active = flat[selected];

  /** A failure answers nothing. The count asks again where the words themselves have not changed. */
  function askAgain() {
    setAnswer(null);
    setAttempt((count) => count + 1);
  }

  function move(step: number) {
    if (flat.length === 0) return;
    const next = (selected + step + flat.length) % flat.length;
    setSelected(next);
    document.getElementById(optionId(flat[next]))?.scrollIntoView?.({ block: 'nearest' });
  }

  return (
    <dialog
      ref={dialogRef}
      aria-label="Search the console"
      onClose={onClosed}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
      className="mx-auto mt-20 w-[min(calc(100%-2rem),32rem)] rounded-2xl border border-[var(--ui-border-default)] bg-[var(--ui-bg-app)] p-0 text-[var(--ui-text-primary)] backdrop:bg-black/70"
    >
      <div className="flex items-center gap-2.5 border-b border-[var(--ui-border-subtle)] px-4">
        {waiting
          ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--ui-text-faint)]" aria-hidden />
          : <Search className="h-4 w-4 shrink-0 text-[var(--ui-text-faint)]" aria-hidden />}
        <input
          autoFocus
          type="text"
          role="combobox"
          aria-label="Search people, posts and generations"
          aria-autocomplete="list"
          aria-expanded={flat.length > 0}
          aria-controls={flat.length > 0 ? LIST_ID : undefined}
          aria-activedescendant={active ? optionId(active) : undefined}
          value={term}
          onChange={(event) => {
            enterWaits.current = false;
            if (answer?.error) askAgain();
            setTerm(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              move(event.key === 'ArrowDown' ? 1 : -1);
            } else if (event.key === 'Enter' && waiting) {
              event.preventDefault();
              enterWaits.current = true;
            } else if (event.key === 'Enter' && asks && answer?.error) {
              event.preventDefault();
              enterWaits.current = true;
              askAgain();
            } else if (event.key === 'Enter' && active) {
              event.preventDefault();
              open(active);
            }
          }}
          placeholder="Name, username, email, post title or any ID"
          autoComplete="off"
          spellCheck={false}
          className="h-14 w-full bg-transparent text-base text-[var(--ui-text-primary)] outline-none placeholder:text-[var(--ui-text-faint)]"
        />
      </div>

      <div className="max-h-[60svh] overflow-y-auto p-2">
        <div role="status" className={clsx(flat.length > 0 && 'sr-only')}>
          {!asks ? (
            <p className="px-3 py-6 text-center text-sm text-[var(--ui-text-muted)]">Type at least two letters.</p>
          ) : waiting && !hits ? (
            <p className="px-3 py-6 text-center text-sm text-[var(--ui-text-muted)]">Searching…</p>
          ) : !waiting && answer?.error ? (
            <p className="px-3 py-6 text-center text-sm text-[var(--ui-text-secondary)]">{answer.error}</p>
          ) : !waiting && flat.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-[var(--ui-text-muted)]">Nothing found for “{wanted}”.</p>
          ) : flat.length > 0 ? (
            `${flat.length} result${flat.length === 1 ? '' : 's'}`
          ) : null}
        </div>

        {flat.length > 0 && hits ? (
          <div role="listbox" id={LIST_ID} aria-label="Results">
            {GROUPS.filter((group) => hits[group.key].length > 0).map((group) => (
              <div key={group.key} role="group" aria-label={group.label} className="pb-1">
                <div aria-hidden className="px-3 pb-1 pt-2 text-xs font-semibold text-[var(--ui-text-muted)]">{group.label}</div>
                {hits[group.key].map((hit) => {
                  const index = flat.indexOf(hit);
                  return (
                    <div
                      key={hit.id}
                      id={optionId(hit)}
                      role="option"
                      aria-selected={index === selected}
                      // The field keeps the focus, and with it the arrow keys.
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => open(hit)}
                      onMouseMove={() => { if (index !== selected) setSelected(index); }}
                      className={clsx(
                        'flex cursor-pointer items-baseline justify-between gap-4 rounded-xl px-3 py-2.5',
                        index === selected && 'bg-[var(--ui-surface-3)]',
                      )}
                    >
                      <span className="min-w-0 truncate text-sm font-semibold">{hit.title}</span>
                      <span className="max-w-[60%] shrink-0 truncate text-xs text-[var(--ui-text-muted)]">{hit.detail}</span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </dialog>
  );
}

/** The console's search, from any page: the button in the menu, or ⌘K (Ctrl K). */
export function AdminSearch() {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setIsOpen(true);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K"
        className="ui-focus-ring flex w-full items-center gap-2.5 rounded-xl border border-[var(--ui-border-default)] bg-[var(--ui-surface-inset)] px-3 py-2.5 text-sm text-[var(--ui-text-muted)] hover:text-[var(--ui-text-secondary)]"
      >
        <Search className="h-4 w-4 shrink-0" aria-hidden />
        <span className="flex-1 text-left">Search</span>
        <span className="hidden text-xs lg:inline" aria-hidden>⌘K</span>
      </button>
      {isOpen ? <SearchDialog onClosed={() => setIsOpen(false)} /> : null}
    </>
  );
}
