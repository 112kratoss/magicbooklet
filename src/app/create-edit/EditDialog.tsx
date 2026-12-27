'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

import { isRazorpayCheckout } from '@/components/razorpay-checkout-element';
import { useInertPageBeneath } from '@/components/useInertPageBeneath';
import { useModalQuestion } from '@/components/useModalQuestion';
import { getFocusableElements } from '@/lib/focusable-elements';

/** The editor's dialogs: a title, what is in it, and what can be done, over the page. */
export default function EditDialog({ title, about, closeLabel, onClose, stays = false, tall = false, footer, children, name }: {
  title: string;
  about?: string;
  closeLabel: string;
  /** Null while it may not be put away: something is under way that would be lost. */
  onClose: (() => void) | null;
  /** Put away by its own button and nothing else: what is in it would be gone with it. */
  stays?: boolean;
  /** One height from loading to loaded, so nothing under the hand moves. */
  tall?: boolean;
  footer?: ReactNode;
  children: ReactNode;
  name: string;
}) {
  const titleId = useId();
  const overlay = useRef<HTMLDivElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  /** Whether the press that is ending began beside the dialog: words chosen in it by a hand that lets go outside are no press on the page. */
  const beside = useRef(false);
  useEffect(() => {
    // Over a film in full screen nothing else is drawn, and the page would only seem to have stopped.
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }, []);
  // Credits can be bought from a dialog of the editor, and a checkout from before would be put out with the page.
  useInertPageBeneath(overlay, { spare: isRazorpayCheckout });
  useModalQuestion({
    questionId: 1,
    dialogRef: panel,
    // What a hand goes to first, where the dialog has such a thing.
    initialFocus: () => panel.current?.querySelector<HTMLElement>('[data-edit-first]') ?? panel.current,
    focusables: () => getFocusableElements(panel.current),
    onCancel: () => (stays ? undefined : onClose?.()),
  });
  return createPortal(
    <div
      ref={overlay}
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 sm:items-center sm:p-6"
      onPointerDown={(event) => {
        beside.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && beside.current && !stays) onClose?.();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-edit-dialog={name}
        style={tall ? { height: '86dvh', maxWidth: '56rem' } : { maxWidth: '30rem' }}
        className="ui-enter flex w-full flex-col overflow-hidden rounded-t-3xl border border-[var(--ui-border-default)] bg-[var(--ui-surface-raised)] outline-none sm:rounded-3xl"
      >
        <div className="flex items-start justify-between gap-4 p-4 sm:p-6">
          <div className="min-w-0">
            <h2 id={titleId} className="text-xl font-semibold tracking-tight text-[var(--ui-text-primary)]">{title}</h2>
            {about ? <p className="mt-1 text-sm text-[var(--ui-text-muted)]">{about}</p> : null}
          </div>
          {onClose ? (
            <button type="button" onClick={onClose} aria-label={closeLabel} title={closeLabel} className="ui-icon-button ui-focus-ring shrink-0">
              <X className="h-4 w-4" aria-hidden />
            </button>
          ) : null}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 sm:px-6">{children}</div>
        {footer ? <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--ui-border-subtle)] p-4 sm:px-6">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
