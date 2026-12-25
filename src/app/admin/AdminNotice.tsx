'use client';

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import clsx from 'clsx';

export type AdminNotice = {
  text: string;
  /** Opens what the action was taken on, or what it leaves to look at. */
  link?: { href: string; label: string };
  /** The id of the post or creation the action changed. Left out when it changed neither. */
  about?: string;
  /** The posts, or the creation, it still asks to look at. Left out when it asks for more than that. */
  waitsFor?: string[];
  /** The posts the action took down, or the creation it restored: what an earlier notice may wait for. */
  dealtWith?: string[];
};

/** Null when an action begins: the answer to the one before it is not this one's. */
type Say = (notice: AdminNotice | null) => void;

const SayContext = createContext<Say>(() => undefined);

/** Says what an action did, in the corner of the console. */
export const useAdminNotice = () => useContext(SayContext);

/** "ACTION STILL REQUIRED" and "STILL ON SHOW": the case is not closed. */
const isUnfinished = (notice: AdminNotice) => /\bSTILL (REQUIRED|ON SHOW)\b/.test(notice.text);

/**
 * The console's corner notice. An action often takes its own row off the page:
 * a decided report leaves the queue, a restored post leaves the Hidden list.
 * Said in the row, the answer left with it, the line that names what is still
 * to be done included. Here it stays, from page to page, until the next action
 * begins, and one that still asks for something until it is closed, or another
 * action does what it asks, or changes the same post or creation and says how
 * that stands now.
 */
export function AdminNoticeHost({ children }: { children: ReactNode }) {
  const [notices, setNotices] = useState<Array<AdminNotice & { id: number }>>([]);
  const lastId = useRef(0);
  const say = useCallback<Say>((notice) => {
    lastId.current += 1;
    const id = lastId.current;
    setNotices((current) => [
      ...current.flatMap((earlier) => {
        if (!isUnfinished(earlier) || (notice?.about && earlier.about === notice.about)) return [];
        if (!earlier.waitsFor?.length) return [earlier];
        const waitsFor = earlier.waitsFor.filter((each) => !notice?.dealtWith?.includes(each));
        return waitsFor.length > 0 ? [{ ...earlier, waitsFor }] : [];
      }),
      ...(notice ? [{ ...notice, id }] : []),
    ]);
  }, []);

  return (
    <SayContext.Provider value={say}>
      {children}
      {notices.length > 0 ? (
        <div className="fixed inset-x-4 bottom-4 z-50 ml-auto max-h-[60svh] max-w-sm overflow-y-auto rounded-2xl border border-[var(--ui-border-default)] bg-[var(--ui-surface-raised)] shadow-[0_18px_60px_rgba(0,0,0,0.55)]">
          {notices.map((notice, index) => (
            <div
              key={notice.id}
              className={clsx('flex items-start gap-2 py-2 pl-4 pr-2', index > 0 && 'border-t border-[var(--ui-border-subtle)]')}
            >
              <p
                role="status"
                className={clsx('min-w-0 flex-1 break-words py-1.5 text-sm font-semibold', isUnfinished(notice) ? 'text-[#ffc46b]' : 'text-[#5ee9a4]')}
              >
                {notice.text}
                {notice.link ? <> <Link href={notice.link.href} className="underline">{notice.link.label}</Link></> : null}
              </p>
              <button
                type="button"
                onClick={() => setNotices((current) => current.filter((other) => other.id !== notice.id))}
                aria-label="Close this notice"
                className="ui-focus-ring flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--ui-text-muted)] hover:text-[var(--ui-text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </SayContext.Provider>
  );
}
