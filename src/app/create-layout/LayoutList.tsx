'use client';

import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import Link from 'next/link';
import { Pencil, Trash2, TriangleAlert } from 'lucide-react';

import { useAuth } from '@/components/AuthProvider';
import { Button, StatusCallout, Text } from '@/components/DesignSystem';
import { pushToast } from '@/components/feedback-state';
import { useConfirmation } from '@/components/useConfirmation';
import {
  checkLayoutTitle,
  LAYOUT_TITLE_MAX_LENGTH,
  layoutAge,
  layoutListIsFull,
  layoutStudioAddress,
  withLayoutRenamed,
  withoutLayout,
  type LayoutListItem,
  type LayoutListPage,
} from '@/lib/layout-list';
import { createLayoutListApi, type LayoutListApi } from '@/lib/layout-list-client';
import { createLayoutSessionFetch } from '@/lib/layout-session-fetch';
import { layoutSavesSettled } from '@/lib/layout-saves-pending';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';

const words = LAYOUT_STUDIO_WORDS.layouts;

// One-off looks, as styles: a utility class this page alone uses would be sent with every signed-in
// page (route-style-two-sheet-order.test.ts caps that sheet).
const PAGE_STYLE: CSSProperties = { maxWidth: '48rem', margin: '0 auto', padding: '2.5rem 1.5rem 4rem' };
const HEAD_STYLE: CSSProperties = { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: '1rem' };
const LIST_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '1.5rem' };
const ROW_STYLE: CSSProperties = { display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem 0.75rem 0.5rem 0' };
const ROW_LINK_STYLE: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  minWidth: 0,
  flex: '1 1 0%',
  padding: '0.5rem 0.5rem 0.5rem 1.25rem',
  borderRadius: 'var(--ui-radius-xl)',
};
const RENAME_STYLE: CSSProperties = { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '0.5rem', flex: '1 1 0%', minWidth: 0, padding: '0.5rem 0 0.5rem 1.25rem' };
const NAME_FIELD_STYLE: CSSProperties = {
  height: '2.75rem',
  width: '100%',
  minWidth: 0,
  borderRadius: 'var(--ui-radius-md)',
  border: '1px solid var(--ui-border-default)',
  backgroundColor: 'var(--ui-surface-inset)',
  color: 'var(--ui-text-primary)',
  padding: '0 0.75rem',
  fontSize: '1rem',
};
const NAME_COLUMN_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '0.25rem', flex: '1 1 14rem', minWidth: 0 };
const PROBLEM_STYLE: CSSProperties = { color: 'var(--ui-accent-danger)' };
const GHOST_ROW_STYLE: CSSProperties = { height: '4.25rem', borderRadius: 'var(--ui-radius-2xl)', backgroundColor: 'var(--ui-surface-1)' };
const BUSY_STYLE: CSSProperties = { opacity: 0.5 };

type Load = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; page: LayoutListPage; readAt: number };

/** How long the first read waits for a save a studio sent as it was left. */
const SAVES_WAIT_MS = 4000;
/** A list looked at again is read again if its last read is older than this. */
const STALE_AFTER_MS = 15_000;

const without = (set: ReadonlySet<string>, id: string): ReadonlySet<string> => new Set([...set].filter((member) => member !== id));

function editedLine(updatedAt: string, now: number): string {
  const age = layoutAge(updatedAt, now);
  switch (age.unit) {
    case 'now':
      return words.edited.now;
    case 'minutes':
    case 'hours':
    case 'days':
      return words.edited[age.unit](age.n);
    case 'date':
      return words.edited.date(age.at.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }));
    case 'unknown':
      return '';
  }
}

function problemLine(why: 'empty' | 'tooLong' | 'notPlain'): string {
  return why === 'tooLong' ? words.nameProblems.tooLong(LAYOUT_TITLE_MAX_LENGTH) : words.nameProblems[why];
}

/** How a rename ended: the name the server took, a layout that is gone, or nothing changed. */
type RenameOutcome = { title: string; docVersion: number; updatedAt: string } | 'gone' | null;

function RenameForm({
  layout,
  onDone,
  rename,
}: {
  layout: LayoutListItem;
  onDone: (outcome: RenameOutcome) => void;
  rename: LayoutListApi['rename'];
}) {
  const [typed, setTyped] = useState(layout.title);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const fieldId = useId();
  const problemId = useId();
  const fieldRef = useRef<HTMLInputElement | null>(null);

  // The name is there to be typed over.
  useEffect(() => fieldRef.current?.select(), []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    const checked = checkLayoutTitle(typed);
    if (!checked.ok) {
      setProblem(problemLine(checked.why));
      fieldRef.current?.focus();
      return;
    }
    if (checked.title === layout.title) {
      onDone(null);
      return;
    }
    setSending(true);
    const answer = await rename(layout.id, { docVersion: layout.docVersion, title: checked.title });
    if (answer.ok) {
      onDone(answer);
      return;
    }
    if (answer.reason === 'missing') {
      onDone('gone');
      return;
    }
    setSending(false);
    // The route's own sentences are written for whoever calls it: the list says it in its words.
    setProblem(
      answer.reason !== 'refused'
        ? words.renameFailed
        : answer.code === 'LAYOUT_REQUEST_INVALID'
          ? words.renameRefused(LAYOUT_TITLE_MAX_LENGTH)
          : words.renameNotPossible,
    );
    fieldRef.current?.focus();
  };

  return (
    <form
      style={RENAME_STYLE}
      onSubmit={(event) => void submit(event)}
      onKeyDown={(event) => {
        // While an input method composes the name, Escape is its own: it closes the candidates.
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === 'Escape' && !sending) onDone(null);
      }}
      data-layout-rename
    >
      <div style={NAME_COLUMN_STYLE}>
        <label htmlFor={fieldId}>
          <Text as="span" variant="label">
            {words.nameLabel}
          </Text>
        </label>
        <input
          ref={fieldRef}
          id={fieldId}
          type="text"
          value={typed}
          maxLength={LAYOUT_TITLE_MAX_LENGTH}
          autoComplete="off"
          autoFocus
          className="ui-focus-ring"
          style={NAME_FIELD_STYLE}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? problemId : undefined}
          onChange={(event) => {
            setTyped(event.currentTarget.value);
            setProblem(null);
          }}
        />
        {problem ? (
          <div id={problemId} role="alert">
            <Text as="p" variant="bodySm">
              <span style={PROBLEM_STYLE}>{problem}</span>
            </Text>
          </div>
        ) : null}
      </div>
      <Button type="submit" variant="primary" pending={sending}>
        {words.save}
      </Button>
      <Button variant="ghost" disabled={sending} onClick={() => onDone(null)}>
        {words.cancel}
      </Button>
    </form>
  );
}

/**
 * The creator's layouts: open one, rename it, delete it, or start another. What the page shows
 * when its address names no layout. It reads the list after it has drawn, so the server sends the
 * page's frame at once and the rows arrive in it.
 */
export default function LayoutList({ api: givenApi }: { api?: LayoutListApi }) {
  const accessToken = useAuth().session?.access_token ?? null;
  const [session] = useState(() => createLayoutSessionFetch(accessToken));
  useEffect(() => session.hold(accessToken), [session, accessToken]);
  const [api] = useState(() => givenApi ?? createLayoutListApi(session.fetch));
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // Each row keeps its own: a second rename or delete does not take the first one's place.
  const [renaming, setRenaming] = useState<ReadonlySet<string>>(() => new Set());
  const [removing, setRemoving] = useState<ReadonlySet<string>>(() => new Set());
  const confirm = useConfirmation();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const renameButtons = useRef(new Map<string, HTMLButtonElement>());
  const removeButtons = useRef(new Map<string, HTMLButtonElement>());

  // The first read waits for a save a studio sent as it was left (Back to this list, in the
  // middle of a save): read in the same moment, the list would not hold the layout just made, or
  // would hold it as it was. A save that hangs is not waited for long: the list is read, and read
  // again when the save lands.
  useEffect(() => {
    let live = true;
    const read = async (inPlace: boolean): Promise<void> => {
      const answer = await api.list();
      if (!live) return;
      if (answer.ok) setLoad({ status: 'ready', page: answer.page, readAt: Date.now() });
      // A read in place that fails leaves what is shown.
      else if (!inPlace) setLoad({ status: 'failed' });
    };
    void layoutSavesSettled(SAVES_WAIT_MS).then(async (settled) => {
      if (!live) return;
      await read(false);
      if (!settled && live) void layoutSavesSettled().then(() => (live ? read(true) : undefined));
    });
    return () => {
      live = false;
    };
  }, [api, attempt]);

  // A list left open does not hear of a layout made, renamed or deleted in another tab. It is
  // read again, in place, when the page is looked at again after a while.
  const readAtRef = useRef(0);
  useEffect(() => {
    if (load.status === 'ready') readAtRef.current = load.readAt;
  }, [load]);
  useEffect(() => {
    let live = true;
    const onShown = () => {
      if (document.visibilityState !== 'visible' || readAtRef.current === 0 || Date.now() - readAtRef.current < STALE_AFTER_MS) return;
      // Marked as read now, so two events in a row ask once.
      readAtRef.current = Date.now();
      void api.list().then((answer) => {
        if (live && answer.ok) setLoad({ status: 'ready', page: answer.page, readAt: Date.now() });
      });
    };
    document.addEventListener('visibilitychange', onShown);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onShown);
    };
  }, [api]);

  const change = (next: (page: LayoutListPage) => LayoutListPage) =>
    setLoad((current) => (current.status === 'ready' ? { ...current, page: next(current.page), readAt: Date.now() } : current));

  const finishRename = (layout: LayoutListItem, renamed: RenameOutcome) => {
    setRenaming((open) => without(open, layout.id));
    if (renamed === 'gone') {
      change((page) => withoutLayout(page, layout.id));
      pushToast({ tone: 'error', message: words.gone });
      headingRef.current?.focus();
      return;
    }
    if (renamed) {
      change((page) => withLayoutRenamed(page, { id: layout.id, ...renamed }));
      pushToast({ tone: 'success', message: words.renamed(renamed.title) });
    }
    // The focus goes back to the button that opened the field, once the row is drawn again,
    // unless the creator is typing in another row's field by then.
    requestAnimationFrame(() => {
      // `closest` is an Element's: the focus is asked as it is, not narrowed first.
      if (document.activeElement?.closest('[data-layout-rename]')) return;
      renameButtons.current.get(layout.id)?.focus();
    });
  };

  const remove = async (layout: LayoutListItem) => {
    const yes = await confirm({
      title: words.removeConfirm.title(layout.title),
      message: words.removeConfirm.message,
      confirmLabel: words.removeConfirm.confirm,
      cancelLabel: words.removeConfirm.cancel,
      tone: 'danger',
    });
    if (!yes) return;
    setRemoving((out) => new Set([...out, layout.id]));
    const answer = await api.remove(layout.id);
    setRemoving((out) => without(out, layout.id));
    if (!answer.ok) {
      pushToast({ tone: 'error', message: words.removeFailed });
      // The dialog gave the focus back to this button, which was disabled while the request ran
      // and lost it: it is given back once the button can take it.
      requestAnimationFrame(() => removeButtons.current.get(layout.id)?.focus());
      return;
    }
    change((page) => withoutLayout(page, layout.id));
    pushToast({ tone: 'success', message: words.removed(layout.title) });
    // The row and its buttons are gone: the focus goes to the page's heading, not to nowhere.
    headingRef.current?.focus();
  };

  const page = load.status === 'ready' ? load.page : null;
  // Ages are said as of the moment the list was read or last changed, not of each render.
  const readAt = load.status === 'ready' ? load.readAt : 0;
  const full = page ? layoutListIsFull(page) : false;
  const empty = page !== null && page.layouts.length === 0;

  return (
    <div className="ui-page min-h-screen" data-layout-list={load.status}>
      <div style={PAGE_STYLE}>
        <header style={HEAD_STYLE}>
          <div className="min-w-0">
            <Text as="h1" variant="sectionTitle">
              <span ref={headingRef} tabIndex={-1} className="outline-none">
                {words.title}
              </span>
            </Text>
            <Text variant="bodySm" className="mt-2">
              {words.intro}
            </Text>
          </div>
          {full || empty ? null : (
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label={words.newTitle} data-layout-new>
              <Button variant="secondary" href={layoutStudioAddress({ kind: 'new', from: 'sample' })} prefetch={false}>
                {words.newSample}
              </Button>
              <Button variant="primary" href={layoutStudioAddress({ kind: 'new', from: 'blank' })} prefetch={false}>
                {words.newBlank}
              </Button>
            </div>
          )}
        </header>

        {load.status === 'loading' ? (
          <div style={LIST_STYLE} role="status" aria-label={words.loading}>
            <div style={GHOST_ROW_STYLE} aria-hidden />
            <div style={GHOST_ROW_STYLE} aria-hidden />
            <div style={GHOST_ROW_STYLE} aria-hidden />
          </div>
        ) : null}

        {load.status === 'failed' ? (
          <StatusCallout
            tone="danger"
            icon={TriangleAlert}
            title={words.loadFailed.title}
            body={words.loadFailed.body}
            action={
              <Button
                variant="primary"
                onClick={() => {
                  setLoad({ status: 'loading' });
                  setAttempt((n) => n + 1);
                }}
              >
                {words.loadFailed.retry}
              </Button>
            }
            className="mt-6"
          />
        ) : null}

        {empty ? (
          <StatusCallout
            title={words.empty.title}
            body={words.empty.body}
            action={
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label={words.newTitle} data-layout-new>
                <Button variant="primary" href={layoutStudioAddress({ kind: 'new', from: 'sample' })} prefetch={false}>
                  {words.newSample}
                </Button>
                <Button variant="secondary" href={layoutStudioAddress({ kind: 'new', from: 'blank' })} prefetch={false}>
                  {words.newBlank}
                </Button>
              </div>
            }
            className="mt-6"
          />
        ) : null}

        {page && !empty ? (
          <>
            {full ? (
              <div role="status" data-layout-full>
                <Text variant="bodySm" className="mt-6">
                  {words.full(page.limit)}
                </Text>
              </div>
            ) : null}
            <ul style={LIST_STYLE} aria-label={words.title}>
              {page.layouts.map((layout) => {
                const busy = removing.has(layout.id);
                return (
                  <li key={layout.id} className="ui-card" style={busy ? { ...ROW_STYLE, ...BUSY_STYLE } : ROW_STYLE} data-layout-row={layout.id} aria-busy={busy || undefined}>
                    {renaming.has(layout.id) ? (
                      <RenameForm layout={layout} rename={api.rename} onDone={(renamed) => finishRename(layout, renamed)} />
                    ) : (
                      <>
                        <Link href={layoutStudioAddress({ kind: 'layout', id: layout.id })} prefetch={false} className="ui-focus-ring" style={ROW_LINK_STYLE}>
                          <Text as="span" variant="cardTitle" className="truncate text-base leading-6">
                            {layout.title}
                          </Text>
                          <Text as="span" variant="bodySm" className="truncate">
                            {[words.facts(layout), editedLine(layout.updatedAt, readAt)].filter(Boolean).join(' · ')}
                          </Text>
                        </Link>
                        <button
                          ref={(element) => {
                            if (element) renameButtons.current.set(layout.id, element);
                            else renameButtons.current.delete(layout.id);
                          }}
                          type="button"
                          className="ui-icon-button ui-focus-ring"
                          aria-label={words.rename(layout.title)}
                          title={words.rename(layout.title)}
                          disabled={busy}
                          onClick={() => setRenaming((open) => new Set([...open, layout.id]))}
                        >
                          <Pencil className="h-4 w-4" aria-hidden />
                        </button>
                        <button
                          ref={(element) => {
                            if (element) removeButtons.current.set(layout.id, element);
                            else removeButtons.current.delete(layout.id);
                          }}
                          type="button"
                          className="ui-icon-button ui-focus-ring"
                          aria-label={words.remove(layout.title)}
                          title={words.remove(layout.title)}
                          disabled={busy}
                          onClick={() => void remove(layout)}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden />
                        </button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
            {page.limit > 0 ? (
              <div data-layout-count>
                <Text variant="caption" className="mt-3 tabular-nums">
                  {words.count(page.layouts.length, page.limit)}
                </Text>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
