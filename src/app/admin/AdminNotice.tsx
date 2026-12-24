'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import clsx from 'clsx';

export type AdminNotice = { text: string; link?: { href: string; label: string } };

const SayContext = createContext<(notice: AdminNotice) => void>(() => undefined);

/** Says what an action did, in the corner of the console. */
export const useAdminNotice = () => useContext(SayContext);

/**
 * The console's corner notice. An action often takes its own row off the page:
 * a decided report leaves the queue, a restored post leaves the Hidden list.
 * Said in the row, the answer left with it, the line that names what is still
 * to be done included. Here it stays, from page to page, until it is closed or
 * the next action's takes its place.
 */
export function AdminNoticeHost({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<AdminNotice | null>(null);
  // "ACTION STILL REQUIRED" and "STILL ON SHOW": the case is not closed.
  const unfinished = notice ? /\bSTILL (REQUIRED|ON SHOW)\b/.test(notice.text) : false;

  return (
    <SayContext.Provider value={setNotice}>
      {children}
      {notice ? (
        <div className="fixed inset-x-4 bottom-4 z-50 flex items-start gap-2 rounded-2xl border border-[var(--ui-border-default)] bg-[var(--ui-surface-raised)] py-3 pl-4 pr-2 shadow-[0_18px_60px_rgba(0,0,0,0.55)] sm:left-auto sm:w-[400px]">
          <p
            role="status"
            className={clsx('max-h-[40vh] flex-1 overflow-y-auto pt-1.5 text-sm font-semibold', unfinished ? 'text-[#ffc46b]' : 'text-[#5ee9a4]')}
          >
            {notice.text}
            {notice.link ? <> <Link href={notice.link.href} className="underline">{notice.link.label}</Link></> : null}
          </p>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Close this notice"
            className="ui-focus-ring flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--ui-text-muted)] hover:text-[var(--ui-text-primary)]"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
      ) : null}
    </SayContext.Provider>
  );
}
