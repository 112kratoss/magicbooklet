'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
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

type Answer = { term: string; hits: AdminSearchAnswer | null; error: string | null };

function SearchDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [term, setTerm] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [selected, setSelected] = useState(0);
  const wanted = term.trim();
  const asks = wanted.length >= MIN_LETTERS;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open && typeof dialog.showModal === 'function') dialog.showModal();
  }, []);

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
        setAnswer({ term: wanted, hits: read ? body : null, error: read ? null : body.error ?? 'Search failed. Try again.' });
        setSelected(0);
      } catch {
        if (!controller.signal.aborted) {
          setAnswer({ term: wanted, hits: null, error: 'Search failed. Check your connection.' });
        }
      }
    }, TYPING_PAUSE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [asks, wanted]);

  // The last answer stays up while the next is on its way; it is only acted on when it is for these words.
  const hits = asks ? answer?.hits ?? null : null;
  const flat: AdminSearchHit[] = hits ? GROUPS.flatMap((group) => hits[group.key]) : [];
  const waiting = asks && answer?.term !== wanted;

  function open(hit: AdminSearchHit) {
    onClose();
    router.push(hit.href);
  }

  return (
    <dialog
      ref={dialogRef}
      aria-label="Search the console"
      onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className="mx-auto mb-auto mt-[12vh] w-[min(620px,calc(100vw-32px))] rounded-2xl border border-[var(--ui-border-default)] bg-[var(--ui-bg-app)] p-0 text-[var(--ui-text-primary)] backdrop:bg-black/60"
    >
      <div className="flex items-center gap-2.5 border-b border-[var(--ui-border-subtle)] px-4">
        {waiting
          ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--ui-text-faint)]" aria-hidden />
          : <Search className="h-4 w-4 shrink-0 text-[var(--ui-text-faint)]" aria-hidden />}
        <input
          autoFocus
          type="text"
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              if (flat.length > 0) {
                setSelected((current) => (current + (event.key === 'ArrowDown' ? 1 : flat.length - 1)) % flat.length);
              }
            } else if (event.key === 'Enter' && !waiting && flat[selected]) {
              event.preventDefault();
              open(flat[selected]);
            }
          }}
          placeholder="Name, username, email, post title or any ID"
          aria-label="Search people, posts and generations"
          aria-controls="admin-search-results"
          autoComplete="off"
          spellCheck={false}
          className="h-14 w-full bg-transparent text-base text-[var(--ui-text-primary)] outline-none placeholder:text-[var(--ui-text-faint)]"
        />
      </div>

      <div id="admin-search-results" aria-live="polite" className="max-h-[56vh] overflow-y-auto p-2">
        {asks && answer?.error && !waiting ? (
          <p role="alert" className="px-3 py-6 text-center text-sm text-[var(--ui-text-secondary)]">{answer.error}</p>
        ) : null}
        {hits && flat.length === 0 && !waiting ? (
          <p className="px-3 py-6 text-center text-sm text-[var(--ui-text-muted)]">Nothing found for “{answer?.term}”.</p>
        ) : null}
        {!asks ? (
          <p className="px-3 py-6 text-center text-sm text-[var(--ui-text-muted)]">Type at least two letters.</p>
        ) : null}
        {hits ? GROUPS.map((group) => (hits[group.key].length > 0 ? (
          <section key={group.key} className="pb-1">
            <h2 className="px-3 pb-1 pt-2 text-xs font-semibold text-[var(--ui-text-muted)]">{group.label}</h2>
            <ul>
              {hits[group.key].map((hit) => {
                const index = flat.indexOf(hit);
                return (
                  <li key={hit.id}>
                    <button
                      type="button"
                      onClick={() => open(hit)}
                      onMouseMove={() => { if (index !== selected) setSelected(index); }}
                      aria-current={index === selected ? 'true' : undefined}
                      className={clsx(
                        'ui-focus-ring flex w-full items-baseline justify-between gap-4 rounded-xl px-3 py-2.5 text-left',
                        index === selected && 'bg-[var(--ui-surface-3)]',
                      )}
                    >
                      <span className="min-w-0 truncate text-sm font-semibold">{hit.title}</span>
                      <span className="shrink-0 truncate text-xs text-[var(--ui-text-muted)]">{hit.detail}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null)) : null}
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
        className="ui-focus-ring flex w-full items-center gap-2.5 rounded-xl border border-[var(--ui-border-default)] bg-[var(--ui-surface-inset)] px-3 py-2.5 text-sm text-[var(--ui-text-muted)] hover:text-[var(--ui-text-secondary)]"
      >
        <Search className="h-4 w-4 shrink-0" aria-hidden />
        <span className="flex-1 text-left">Search</span>
        <kbd className="hidden font-sans text-xs lg:inline">⌘K</kbd>
      </button>
      {isOpen ? <SearchDialog onClose={() => setIsOpen(false)} /> : null}
    </>
  );
}
